import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { store, createDefaultFlexConfig, createDefaultReplyConfig, mergeLineFlexConfig } from '../db/store.ts';
import { hasPermission, requirePermission } from '../middleware/auth.ts';
import { setIframeCookie, clearIframeCookie } from '../middleware/session.ts';
import { enrichSyncActivityLogs } from '../utils/syncActivityMeta.ts';
import { emitSyncStatusChange, subscribeSyncRealtime } from '../utils/syncRealtimeBus.ts';
import { isCollectivePersonName } from '../utils/personnelGroups.ts';
import { appCache, CACHE_TAGS } from '../cache/index.ts';
import {
  getLineConfigStatus,
  getLineReplyConfig,
  verifyLineSignature,
  replyLineMessage,
  buildLineReplyForText,
  fetchLineSourceDisplayName,
  fetchLineBotProfileAndQuota,
  LineBotProfileDiagnostics,
  previewScheduledLineQueue,
  buildFlexPreviewByKey,
  classifyLineTargetType,
  getAppBaseUrl,
} from '../services/lineService.ts';
import {
  LineDigestScope,
  LineScheduleFrequency,
  LineScheduledQueueItem,
  LineFlexTemplateConfig,
  LineFlexTemplateKey,
  LineFlexTemplateOverride,
  LineReplyAction,
  LineReplyConfig,
  LineReplyRule,
} from '../types.ts';
import { formatThaiDate, formatDateTimeSQL, getBangkokNow, formatYMD } from '../utils/thai.ts';
import { getPushStats, sendWebPushToAll } from '../services/notificationService.ts';
import https from 'https';
import {
  getGoogleCalendarSyncStatus,
  restoreDeletedGoogleCalendarEvents,
  syncAllEventsToGoogleCalendar,
  testGoogleCalendarApiConnection,
  clearGoogleCalendarCaches,
  runGoogleOAuthAutoRenew,
} from '../services/googleCalendarService.ts';
import { clearGoogleDriveCaches } from '../services/googleDriveService.ts';
import { getDriveConfigSummary } from './maintenance.ts';
import { getGithubPublicStatus, syncGithubStateFromMysqlSafe } from '../smartUpdate/githubUpdater.ts';
import { getOrCreateUpdateCsrfToken } from '../smartUpdate/security.ts';

const router = Router();
const MYSQL_MIGRATION_PATH = path.join(process.cwd(), 'data', 'mysql_migration.sql');

const GOOGLE_OAUTH_STATE_COOKIE = 'g_oauth_state_nonce';
const GOOGLE_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const GOOGLE_OAUTH_MAX_PENDING_STATES = 100;
const GOOGLE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/drive.file',
].join(' ');

interface PendingGoogleOAuthState {
  nonceHash: Buffer;
  userId: number;
  username: string;
  actorName: string;
  redirectUri: string;
  codeVerifier: string;
  createdAt: number;
}

const pendingGoogleOAuthStates = new Map<string, PendingGoogleOAuthState>();

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function pruneExpiredGoogleOAuthStates(now = Date.now()): void {
  for (const [key, entry] of pendingGoogleOAuthStates.entries()) {
    if (!entry || now - entry.createdAt > GOOGLE_OAUTH_STATE_TTL_MS) {
      pendingGoogleOAuthStates.delete(key);
    }
  }
  while (pendingGoogleOAuthStates.size >= GOOGLE_OAUTH_MAX_PENDING_STATES) {
    const oldestKey = pendingGoogleOAuthStates.keys().next().value;
    if (!oldestKey) break;
    pendingGoogleOAuthStates.delete(oldestKey);
  }
}

function createGoogleOAuthAuthorization(
  req: Request,
  res: Response,
  clientId: string
): { authUrl: string; redirectUri: string } {
  pruneExpiredGoogleOAuthStates();

  const state = crypto.randomBytes(32).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');

  const baseUrl = getAppBaseUrl(req);
  const redirectUri = `${baseUrl}/auth/google/callback`;
  const actor = res.locals.currentUser;
  const stateKey = crypto.createHash('sha256').update(state, 'utf8').digest('hex');

  pendingGoogleOAuthStates.set(stateKey, {
    nonceHash: sha256Buffer(nonce),
    userId: Number(req.session?.user_id || actor?.id || 0),
    username: String(actor?.username || req.session?.username || 'admin'),
    actorName: actor
      ? `${actor.first_name} ${actor.last_name}`.trim()
      : String(req.session?.username || 'admin'),
    redirectUri,
    codeVerifier,
    createdAt: Date.now(),
  });

  setIframeCookie(
    req,
    res,
    GOOGLE_OAUTH_STATE_COOKIE,
    nonce,
    Math.floor(GOOGLE_OAUTH_STATE_TTL_MS / 1000),
    true
  );

  const authUrl =
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: GOOGLE_OAUTH_SCOPES,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    }).toString();

  return { authUrl, redirectUri };
}

async function getCachedLineBotDiagnostics(forceRefresh = false): Promise<LineBotProfileDiagnostics> {
  const token = String(store.getEffectiveEnvConfig().lineChannelAccessToken || '').trim();
  if (!token) {
    return {
      configured: false,
      ok: false,
      message: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ในหน้าตั้งค่าระบบ (MySQL) หรือ Environment',
    };
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);
  const cacheKey = `line:bot_diagnostics:${tokenHash}`;
  if (!forceRefresh) {
    const cached = await appCache.get<LineBotProfileDiagnostics>(cacheKey);
    if (cached && cached.ok) return cached;
  }

  try {
    const diagnostics = forceRefresh
      ? await fetchLineBotProfileAndQuota()
      : await Promise.race<LineBotProfileDiagnostics>([
          fetchLineBotProfileAndQuota(),
          new Promise<LineBotProfileDiagnostics>((resolve) =>
            setTimeout(
              () =>
                resolve({
                  configured: true,
                  ok: false,
                  message: 'กำลังตรวจสอบข้อมูลบัญชี LINE Official Account (Timeout)',
                }),
              2500
            )
          ),
        ]);
    if (diagnostics.ok) {
      appCache.setSync(cacheKey, diagnostics, 30_000, [CACHE_TAGS.SETTINGS, CACHE_TAGS.SYSTEM_STATUS]);
    }
    return diagnostics;
  } catch (err) {
    return {
      configured: true,
      ok: false,
      message: `ไม่สามารถเชื่อมต่อ LINE API ได้: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

// Admin Integration Center (Google Calendar & LINE Messaging API & MySQL Read-Write)
router.get(['/integrations', '/line_settings', '/google_calendar'], requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const startMs = Date.now();
  const [, lineBotDiagnostics] = await Promise.all([
    syncGithubStateFromMysqlSafe(1200),
    getCachedLineBotDiagnostics(false),
  ]);
  const data = store.getData();
  const today = formatYMD(getBangkokNow());
  const baseUrl = getAppBaseUrl(req);
  const lineStatus = getLineConfigStatus();
  const mysqlStatus = store.getMysqlStatus();
  const gcalSyncStatus = getGoogleCalendarSyncStatus();
  const actorRole = res.locals.currentUser?.role;
  const canManageSmartUpdates =
    actorRole === 'admin' && hasPermission(actorRole, 'manage_system_settings');
  const smartCsrfToken = canManageSmartUpdates ? getOrCreateUpdateCsrfToken(req) : '';
  const githubStatus = getGithubPublicStatus();

  const groupMap = new Map<number, string>();
  for (const g of data.group_options || []) {
    groupMap.set(Number(g.id), g.name);
  }

  const allPersons = data.responsible_persons || [];
  const individualPersons = allPersons.filter((p) => !isCollectivePersonName(p.name));
  const personnelLineList = allPersons
    .filter((p) => !isCollectivePersonName(p.name) || Boolean(String(p.line_target_id || '').trim()))
    .map((p) => {
      const targetId = String(p.line_target_id || '').trim();
      return {
        id: p.id,
        name: p.name,
        position: p.position || '',
        groupName: groupMap.get(Number(p.group ?? 0)) || 'ไม่ระบุฝ่าย',
        isCollective: isCollectivePersonName(p.name),
        line_target_id: targetId,
        targetType: classifyLineTargetType(targetId),
      };
    })
    .sort((a, b) => {
      const aHas = a.line_target_id ? 1 : 0;
      const bHas = b.line_target_id ? 1 : 0;
      if (bHas !== aHas) return bHas - aHas;
      return a.name.localeCompare(b.name, 'th');
    });

  const lineLogsAll = data.line_logs || [];
  const schedulesAll = data.line_schedules || [];
  const lineSummary = {
    totalIndividualPersons: individualPersons.length,
    configuredPersonsCount: individualPersons.filter((p) => Boolean(String(p.line_target_id || '').trim())).length,
    totalSchedulesCount: schedulesAll.length,
    activeSchedulesCount: schedulesAll.filter((s) => s.enabled).length,
    totalLogsCount: lineLogsAll.length,
    sentLogsCount: lineLogsAll.filter((l) => l.status === 'sent').length,
    failedLogsCount: lineLogsAll.filter((l) => l.status === 'failed').length,
    unconfiguredLogsCount: lineLogsAll.filter((l) => l.status === 'unconfigured').length,
  };

  const getEnrichedSyncLogs = (limitCount: number) => {
    const rawLogs = store.getSyncActivityLogs(limitCount);
    return enrichSyncActivityLogs(rawLogs, {
      events: data.events || [],
      categories: data.event_categories || [],
      calendarId: gcalSyncStatus.calendarId,
      mysqlHost: mysqlStatus.host,
      mysqlDatabase: mysqlStatus.database,
    });
  };

  const rawTabQuery = String(req.query.tab || '').trim().toLowerCase();
  const initialWorkspaceTab =
    req.path === '/line_settings'
      ? 'line'
      : req.path === '/google_calendar'
        ? 'calendar'
        : ['calendar', 'line', 'drive', 'mysql', 'github', 'sync'].includes(rawTabQuery)
          ? rawTabQuery
          : String(req.query.drive_tab || '').trim() === 'config'
            ? 'drive'
            : 'calendar';

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.render('integrations', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    initialWorkspaceTab,
    requestPath: req.path,
    settings: data.integration_settings,
    lineStatus,
    lineBotDiagnostics,
    mysqlStatus,
    gcalSyncStatus,
    pushStats: getPushStats(),
    lineSchedules: schedulesAll,
    flexConfig: mergeLineFlexConfig(data.line_flex_config),
    replyConfig: getLineReplyConfig(),
    lineLogs: lineLogsAll.slice(0, 50),
    discoveredTargets: data.line_discovered_targets || [],
    personnelLineList,
    lineSummary,
    syncActivityLogs: getEnrichedSyncLogs(80),
    syncActivitySummary: store.getSyncActivitySummary(),
    canEditEvent: hasPermission(actorRole, 'edit_event'),
    canBackupSystem: hasPermission(actorRole, 'backup_system'),
    canManageSmartUpdates,
    smartCsrfToken,
    githubStatus,
    flashSuccess: req.query.google_success
      ? 'ต่ออายุ Google OAuth Refresh Token สำเร็จเรียบร้อยแล้ว! ระบบพร้อมซิงค์ข้อมูล Google Calendar และ Drive ทันที'
      : undefined,
    flashError: req.query.google_error ? String(req.query.google_error) : undefined,
    driveConfigSummary: getDriveConfigSummary(),
    googleRedirectUri: `${baseUrl}/auth/google/callback`,
    webhookUrl: `${baseUrl}/api/line/webhook`,
    icsFeedUrl: `${baseUrl}/api/calendar-feed.ics`,
    upcomingEvents: data.events
      .filter((e) => !e.is_deleted && e.date && e.date >= today && e.status === 'ปกติ')
      .sort((a, b) => (a.date || '').localeCompare(b.date || ''))
      .slice(0, 15),
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

// Live Google Calendar <-> MySQL sync activity feed (Add / Edit / Delete / Pull Sync)
router.get('/api/integrations/sync-activity', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  const channelFilter = String(req.query.channel || '').trim();
  const opFilter = String(req.query.operation || '').trim();
  const limitRaw = Number(req.query.limit || 60);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 150) : 60;

  let logs = store.getSyncActivityLogs(150);
  if (channelFilter === 'google_calendar' || channelFilter === 'mysql') {
    logs = logs.filter((item) => item.channel === channelFilter);
  }
  if (opFilter === 'create' || opFilter === 'update' || opFilter === 'delete' || opFilter === 'sync') {
    logs = logs.filter((item) => item.operation === opFilter);
  }

  const data = store.getData();
  const mysqlStatus = store.getMysqlStatus();
  const gcalSyncStatus = getGoogleCalendarSyncStatus();
  const enriched = enrichSyncActivityLogs(logs.slice(0, limit), {
    events: data.events || [],
    categories: data.event_categories || [],
    calendarId: gcalSyncStatus.calendarId,
    mysqlHost: mysqlStatus.host,
    mysqlDatabase: mysqlStatus.database,
  });

  res.json({
    success: true,
    logs: enriched,
    summary: store.getSyncActivitySummary(),
    mysqlStatus,
    gcalSyncStatus,
  });
});

// Real-time Server-Sent Events stream for instant Google Calendar <-> MySQL updates (zero refresh)
router.get('/api/integrations/sync-activity/stream', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const buildPayloadSnapshot = () => {
    const data = store.getData();
    const mysqlStatus = store.getMysqlStatus();
    const gcalSyncStatus = getGoogleCalendarSyncStatus();
    const logs = enrichSyncActivityLogs(store.getSyncActivityLogs(80), {
      events: data.events || [],
      categories: data.event_categories || [],
      calendarId: gcalSyncStatus.calendarId,
      mysqlHost: mysqlStatus.host,
      mysqlDatabase: mysqlStatus.database,
    });
    return {
      logs,
      summary: store.getSyncActivitySummary(),
      mysqlStatus,
      gcalSyncStatus,
    };
  };

  const writeSse = (eventName: string, payload: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  writeSse('sync:init', buildPayloadSnapshot());

  const unsubscribe = subscribeSyncRealtime((evt) => {
    if (res.writableEnded) return;
    const mysqlStatus = store.getMysqlStatus();
    const gcalSyncStatus = getGoogleCalendarSyncStatus();
    const summary = store.getSyncActivitySummary();

    if (evt.type === 'activity') {
      const data = store.getData();
      const [enrichedLog] = enrichSyncActivityLogs([evt.log], {
        events: data.events || [],
        categories: data.event_categories || [],
        calendarId: gcalSyncStatus.calendarId,
        mysqlHost: mysqlStatus.host,
        mysqlDatabase: mysqlStatus.database,
      });
      writeSse('sync:activity', {
        log: enrichedLog || evt.log,
        summary,
        mysqlStatus,
        gcalSyncStatus,
      });
      return;
    }

    if (evt.type === 'cleared') {
      writeSse('sync:cleared', {
        cleared: evt.cleared,
        summary,
        mysqlStatus,
        gcalSyncStatus,
      });
      return;
    }

    writeSse('sync:status', {
      reason: evt.reason,
      summary,
      mysqlStatus,
      gcalSyncStatus,
    });
  });

  const keepAlive = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 25000);
  keepAlive.unref();

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

router.delete('/api/integrations/sync-activity', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const cleared = store.clearSyncActivityLogs();
  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'CLEAR_SYNC_ACTIVITY_LOGS',
    'system',
    null,
    `ล้างประวัติการซิงค์ Google Calendar และ MySQL (${cleared} รายการ)`
  );
  await store.flushMysqlAuxWrites();
  res.json({
    success: true,
    cleared,
    summary: store.getSyncActivitySummary(),
    message: 'ล้างประวัติการซิงค์ข้อมูลเรียบร้อยแล้ว',
  });
});

// Test Real-time Google Calendar API connectivity
router.post('/api/google-calendar/test', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const result = await testGoogleCalendarApiConnection();
  const status = getGoogleCalendarSyncStatus();
  res.json({
    success: result.ok,
    message: result.message,
    status,
  });
});

// Get Google OAuth Redirect URI and status
router.get('/api/google/oauth/info', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  const eff = store.getEffectiveEnvConfig();
  const baseUrl = getAppBaseUrl(req);
  const redirectUri = `${baseUrl}/auth/google/callback`;
  const gcalStatus = getGoogleCalendarSyncStatus();
  res.json({
    hasClientId: Boolean(eff.googleClientId),
    hasClientSecret: Boolean(eff.googleClientSecret),
    hasRefreshToken: Boolean(eff.googleRefreshToken),
    redirectUri,
    gcalStatus,
  });
});

// Start Google OAuth flow (JSON response with authUrl)
router.get('/api/google/oauth/start', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const eff = store.getEffectiveEnvConfig();
  if (!eff.googleClientId) {
    return res.status(400).json({
      success: false,
      message: 'ยังไม่ได้ระบุ Google Client ID ในหน้าตั้งค่าระบบ (MySQL)',
    });
  }

  const { authUrl, redirectUri } = createGoogleOAuthAuthorization(req, res, eff.googleClientId);
  res.json({
    success: true,
    authUrl,
    redirectUri,
  });
});

// Direct link to Google OAuth consent screen
router.get('/auth/google', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const eff = store.getEffectiveEnvConfig();
  if (!eff.googleClientId) {
    return res.redirect('/integrations?google_error=' + encodeURIComponent('ยังไม่ได้ระบุ Google Client ID'));
  }

  const { authUrl } = createGoogleOAuthAuthorization(req, res, eff.googleClientId);
  res.redirect(authUrl);
});

// Google OAuth 2.0 authorization code callback
router.get('/auth/google/callback', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');

  const state = String(req.query.state || '').trim();
  const code = String(req.query.code || '').trim();
  const error = String(req.query.error || '').trim();
  const nonceCookie =
    typeof req.cookies?.[GOOGLE_OAUTH_STATE_COOKIE] === 'string'
      ? req.cookies[GOOGLE_OAUTH_STATE_COOKIE].trim()
      : '';

  clearIframeCookie(req, res, GOOGLE_OAUTH_STATE_COOKIE, true);
  pruneExpiredGoogleOAuthStates();

  const stateKey = state ? crypto.createHash('sha256').update(state, 'utf8').digest('hex') : '';
  const pending = stateKey ? pendingGoogleOAuthStates.get(stateKey) : undefined;
  if (stateKey) {
    pendingGoogleOAuthStates.delete(stateKey);
  }

  const rejectOAuthState = (reason: string, userHint?: string) => {
    const actor = res.locals.currentUser;
    store.logAudit(
      actor?.username || userHint || 'anonymous',
      actor ? `${actor.first_name} ${actor.last_name}`.trim() : userHint || 'OAuth Callback',
      'GOOGLE_OAUTH_STATE_REJECTED',
      'system',
      null,
      `ปฏิเสธ Google OAuth Callback เนื่องจาก ${reason}`
    );
    return res.redirect(
      '/integrations?google_error=' +
        encodeURIComponent('การยืนยันความปลอดภัย OAuth (state) ไม่ถูกต้องหรือหมดอายุ กรุณากด "ต่ออายุ Token (1-Click)" ใหม่อีกครั้ง')
    );
  };

  if (!state || !pending) {
    return rejectOAuthState('ไม่พบหรือไม่ตรงกับ state ที่ระบบสร้างขึ้น');
  }
  if (Date.now() - pending.createdAt > GOOGLE_OAUTH_STATE_TTL_MS) {
    return rejectOAuthState('state หมดอายุเกินกำหนด', pending.username);
  }
  if (!nonceCookie) {
    return rejectOAuthState('ไม่พบ cookie ยืนยันเบราว์เซอร์ผู้เริ่มคำขอ', pending.username);
  }
  const cookieNonceHash = sha256Buffer(nonceCookie);
  if (
    cookieNonceHash.length !== pending.nonceHash.length ||
    !crypto.timingSafeEqual(cookieNonceHash, pending.nonceHash)
  ) {
    return rejectOAuthState('cookie ยืนยันเบราว์เซอร์ไม่ตรงกับ state', pending.username);
  }
  const currentSessionUserId = Number(req.session?.user_id || 0);
  if (pending.userId > 0 && currentSessionUserId > 0 && currentSessionUserId !== pending.userId) {
    return rejectOAuthState('บัญชีผู้ใช้ในเซสชันไม่ตรงกับผู้เริ่มคำขอ OAuth', pending.username);
  }

  if (error) {
    return res.redirect('/integrations?google_error=' + encodeURIComponent(`Google OAuth ไม่อนุญาต: ${error}`));
  }
  if (!code) {
    return res.redirect('/integrations?google_error=' + encodeURIComponent('ไม่พบ authorization code จาก Google'));
  }

  const eff = store.getEffectiveEnvConfig();
  if (!eff.googleClientId || !eff.googleClientSecret) {
    return res.redirect('/integrations?google_error=' + encodeURIComponent('ยังไม่ได้ระบุ Client ID หรือ Client Secret ในระบบ'));
  }

  const redirectUri = pending.redirectUri || `${getAppBaseUrl(req)}/auth/google/callback`;

  try {
    const postData = new URLSearchParams({
      code,
      client_id: eff.googleClientId,
      client_secret: eff.googleClientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: pending.codeVerifier,
    }).toString();

    const tokenRes = await new Promise<{ ok: boolean; status: number; data: any; raw: string }>((resolve) => {
      const gReq = https.request(
        {
          hostname: 'oauth2.googleapis.com',
          path: '/token',
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(postData),
          },
        },
        (gRes) => {
          const chunks: Buffer[] = [];
          gRes.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          gRes.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf8');
            try {
              resolve({ ok: gRes.statusCode === 200, status: gRes.statusCode || 200, data: JSON.parse(body), raw: body });
            } catch {
              resolve({ ok: false, status: gRes.statusCode || 500, data: null, raw: body });
            }
          });
        }
      );
      gReq.on('error', (err) => resolve({ ok: false, status: 500, data: null, raw: err.message }));
      gReq.setTimeout(15000, () => gReq.destroy(new Error('OAuth callback timeout')));
      gReq.write(postData);
      gReq.end();
    });

    if (!tokenRes.ok || !tokenRes.data?.refresh_token) {
      const errMsg =
        tokenRes.data?.error_description ||
        tokenRes.data?.error ||
        'Google ไม่ได้ส่ง Refresh Token กลับมา (หากเคยอนุญาตไว้แล้ว กรุณาลบสิทธิ์แอปใน myaccount.google.com/permissions แล้วลองใหม่)';
      return res.redirect('/integrations?google_error=' + encodeURIComponent(`ขอ Refresh Token ไม่สำเร็จ: ${errMsg}`));
    }

    const newRefreshToken = String(tokenRes.data.refresh_token).trim();
    const nowIso = new Date().toISOString();
    await store.saveSystemSettingsImmediate({
      google_refresh_token: newRefreshToken,
      google_drive_refresh_token: newRefreshToken,
      google_token_issued_at: nowIso,
      google_token_last_refreshed_at: nowIso,
      google_token_renew_count: 1,
    });

    clearGoogleCalendarCaches();
    clearGoogleDriveCaches();
    await runGoogleOAuthAutoRenew({ force: true, trigger: 'manual' }).catch(() => {
      // Non-fatal: token was already saved
    });

    const actor = res.locals.currentUser;
    store.logAudit(
      actor?.username || pending.username || 'system',
      actor ? `${actor.first_name} ${actor.last_name}`.trim() : pending.actorName || 'Google OAuth',
      'GOOGLE_OAUTH_RENEW',
      'system',
      null,
      'ต่ออายุ Google OAuth Refresh Token สำเร็จผ่าน 1-Click Authorization Flow (ยืนยัน state & PKCE)'
    );

    res.redirect('/integrations?google_success=1');
  } catch (err: any) {
    res.redirect('/integrations?google_error=' + encodeURIComponent(`เกิดข้อผิดพลาดในการแลกเปลี่ยน Token: ${err?.message || err}`));
  }
});

// Live Google OAuth token lifecycle status (for countdown & auto-renew UI)
router.get('/api/google/oauth/status', requirePermission('manage_integrations'), (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const gcalStatus = getGoogleCalendarSyncStatus();
  res.json({
    success: true,
    gcalStatus,
    tokenLifecycle: gcalStatus.tokenLifecycle,
  });
});

// Manually trigger Access Token renewal immediately (resets ~60-minute access token timer)
router.post('/api/google/oauth/renew-access', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const renewRes = await runGoogleOAuthAutoRenew({ force: true, trigger: 'manual' });
  const gcalStatus = getGoogleCalendarSyncStatus();
  const actor = res.locals.currentUser;
  if (renewRes.ok) {
    store.logAudit(
      actor?.username || 'admin',
      actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
      'GOOGLE_ACCESS_TOKEN_RENEW',
      'system',
      null,
      renewRes.message
    );
    await store.flushMysqlAuxWrites();
  }
  res.json({
    success: renewRes.ok,
    message: renewRes.message,
    rotatedRefreshToken: Boolean(renewRes.rotatedRefreshToken),
    gcalStatus,
    tokenLifecycle: gcalStatus.tokenLifecycle,
  });
});

// Update Google OAuth auto-renewal & app mode (testing_7d vs production)
router.post('/api/google/oauth/settings', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = (req.body || {}) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};

  if (typeof body.autoRenewEnabled === 'boolean') {
    patch.google_auto_renew_enabled = body.autoRenewEnabled;
  }
  if (body.appMode === 'testing_7d' || body.appMode === 'production') {
    patch.google_oauth_app_mode = body.appMode;
  }
  if (body.resetCountdownNow === true) {
    patch.google_token_issued_at = new Date().toISOString();
  }

  if (Object.keys(patch).length > 0) {
    await store.saveSystemSettingsImmediate(patch as any);
    if (patch.google_auto_renew_enabled === true) {
      void runGoogleOAuthAutoRenew({ trigger: 'manual' }).catch(() => {});
    }
    const actor = res.locals.currentUser;
    store.logAudit(
      actor?.username || 'admin',
      actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
      'UPDATE_GOOGLE_OAUTH_LIFECYCLE',
      'system',
      null,
      `อัปเดตตั้งค่าต่ออายุ Token อัตโนมัติ (${JSON.stringify(patch)})`
    );
    await store.flushMysqlAuxWrites();
  }

  const gcalStatus = getGoogleCalendarSyncStatus();
  res.json({
    success: true,
    message: 'บันทึกการตั้งค่าต่ออายุ Token อัตโนมัติเรียบร้อยแล้ว',
    gcalStatus,
    tokenLifecycle: gcalStatus.tokenLifecycle,
  });
});

// Sync all existing & pending MySQL events to Google Calendar with strict deduplication
router.post('/api/google-calendar/sync-all', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
  const dryRun = Boolean(req.body?.dryRun || req.query?.dryRun === '1' || req.query?.dryRun === 'true');
  const result = await syncAllEventsToGoogleCalendar({
    trigger: 'manual',
    forceReconcile: true,
    actorName,
    dryRun,
  });
  const status = getGoogleCalendarSyncStatus();
  if (!dryRun) {
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'GOOGLE_CALENDAR_SYNC_ALL',
      'system',
      null,
      `ซิงค์วาระงานทั้งหมดขึ้น Google Calendar - ${result.message}`
    );
    await store.flushMysqlAuxWrites();
  }
  res.json({
    success: result.ok,
    message: result.message,
    result,
    status,
    syncSummary: store.getSyncActivitySummary(),
  });
});

// Restore deleted events from Google Calendar Trash or missing active MySQL events onto Google Calendar
router.post('/api/google-calendar/restore-deleted', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
  const result = await restoreDeletedGoogleCalendarEvents({ actorName });
  const status = getGoogleCalendarSyncStatus();
  store.logAudit(
    actor?.username || 'admin',
    actorName,
    'GOOGLE_CALENDAR_RESTORE_DELETED',
    'system',
    null,
    `เรียกคืนวาระงานที่ถูกลบใน Google Calendar - ${result.message}`
  );
  await store.flushMysqlAuxWrites();
  res.json({
    success: result.ok,
    message: result.message,
    result,
    status,
    syncSummary: store.getSyncActivitySummary(),
  });
});

// Serve idempotent MySQL/MariaDB migration SQL script for DBA execution
router.get('/api/mysql/migration-sql', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  if (!fs.existsSync(MYSQL_MIGRATION_PATH)) {
    return res.status(404).json({ success: false, message: 'ไม่พบไฟล์สคริปต์ปรับปรุงฐานข้อมูล MySQL' });
  }
  const sql = fs.readFileSync(MYSQL_MIGRATION_PATH, 'utf-8');
  if (req.query.download === '1') {
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mysql_migration.sql"');
    return res.send(sql);
  }
  return res.json({
    success: true,
    filename: 'mysql_migration.sql',
    sql,
    status: store.getMysqlStatus(),
  });
});

// Upgrade MySQL schema safely (idempotent ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS)
router.post('/api/mysql/upgrade-schema', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const result = await store.upgradeMysql();
  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'MYSQL_SCHEMA_UPGRADE',
    'database',
    null,
    `ปรับปรุงโครงสร้างฐานข้อมูล MySQL - ${result.message}`
  );
  res.json({
    success: result.ok,
    message: result.message,
    applied: result.applied,
    status: result.status,
  });
});

// Trigger live pull from external MySQL (Read-Write mode) and push unsynced events to Google Calendar
router.post('/api/mysql/sync', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
  const result = await store.syncFromMysql({ recordActivity: true, actorName });
  if (result.ok) {
    void syncAllEventsToGoogleCalendar({ trigger: 'mysql_sync', actorName });
  }
  store.logAudit(
    actor?.username || 'admin',
    actorName,
    'MYSQL_SYNC_PULL',
    'database',
    null,
    `ซิงค์ข้อมูลจากฐานข้อมูล MySQL (อ่าน-เขียน) - ${result.ok ? 'สำเร็จ' : result.message}`
  );
  res.json({
    success: result.ok,
    message: result.message,
    status: result.status,
    gcalSyncStatus: getGoogleCalendarSyncStatus(),
    syncSummary: store.getSyncActivitySummary(),
  });
});

function parseIntegrationBool(val: unknown): boolean {
  if (Array.isArray(val)) return val.some((item) => parseIntegrationBool(item));
  return val === true || val === 'true' || val === 1 || val === '1' || val === 'on';
}

router.post('/integrations/settings', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const data = store.getData();
  const s = data.integration_settings;
  const formSection = String(req.body.form_section || '').trim().toLowerCase();
  const applyCalendar = !formSection || formSection === 'calendar';
  const applyLine = !formSection || formSection === 'line';

  s.line_auto_notify = false;
  s.line_notify_on_create = false;
  s.line_notify_on_update = false;
  s.line_notify_on_cancel = false;

  if (applyCalendar) {
    s.gcal_feed_enabled = parseIntegrationBool(req.body.gcal_feed_enabled);
    s.gcal_mandatory_attendee = String(req.body.gcal_mandatory_attendee || '').trim();
    if ('gcal_calendar_id' in req.body) {
      s.gcal_calendar_id = String(req.body.gcal_calendar_id || 'primary').trim() || 'primary';
    }
  }

  if (applyLine) {
    if (req.body.line_reply_form_present === '1' || 'line_reply_enabled' in req.body) {
      const replyOn = parseIntegrationBool(req.body.line_reply_enabled);
      s.line_reply_enabled = replyOn;
      if (!data.line_reply_config) data.line_reply_config = createDefaultReplyConfig();
      data.line_reply_config.enabled = replyOn;
    }
    if ('line_default_target' in req.body) {
      s.line_default_target = String(req.body.line_default_target || '').replace(/\s+/g, '').slice(0, 120);
    }
    if ('line_scheduled_time' in req.body) {
      s.line_scheduled_time = String(req.body.line_scheduled_time || '08:00').trim() || '08:00';
    }
    s.line_scheduled_notify_enabled = parseIntegrationBool(req.body.line_scheduled_notify_enabled);
    s.line_notify_today = parseIntegrationBool(req.body.line_notify_today);
    s.line_notify_tomorrow = parseIntegrationBool(req.body.line_notify_tomorrow);
  }

  store.save();
  await store.syncIntegrationSettingsWrite(s);
  if (applyLine && data.line_reply_config) {
    await store.syncLineReplyConfigWrite(data.line_reply_config);
  }

  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
  if (applyCalendar && s.gcal_feed_enabled) {
    void syncAllEventsToGoogleCalendar({ trigger: 'settings', actorName });
  }
  emitSyncStatusChange('settings');
  const successMessage =
    formSection === 'calendar'
      ? 'บันทึกการตั้งค่า Google Calendar เรียบร้อยแล้ว'
      : formSection === 'line'
        ? 'บันทึกการตั้งค่าการแจ้งเตือน LINE เรียบร้อยแล้ว'
        : 'บันทึกการตั้งค่าการเชื่อมต่อ Google Calendar และ LINE เรียบร้อยแล้ว';

  store.logAudit(
    actor?.username || 'admin',
    actorName,
    'UPDATE_INTEGRATIONS',
    'system',
    null,
    successMessage
  );

  const wantsJson =
    req.xhr ||
    String(req.headers.accept || '').includes('application/json') ||
    String(req.headers['x-requested-with'] || '').toLowerCase() === 'xmlhttprequest';
  if (wantsJson) {
    res.json({
      success: true,
      message: successMessage,
      form_section: formSection || 'all',
      settings: s,
      gcalSyncStatus: getGoogleCalendarSyncStatus(),
    });
    return;
  }

  req.session.success = successMessage;
  res.redirect(formSection === 'line' ? '/integrations?tab=line' : '/integrations');
});

const FLEX_TEMPLATE_KEYS: LineFlexTemplateKey[] = [
  'agenda_today',
  'agenda_tomorrow',
  'agenda_week',
  'away_status',
  'source_id',
  'help_menu',
  'fallback',
  'single_event',
  'custom_text',
];

function validateCustomFlexJsonSyntax(rawJson: string, label: string): string | null {
  if (!rawJson.trim()) {
    return `กรุณาระบุ Flex JSON สำหรับ ${label} เมื่อเปิดโหมดกำหนด JSON เอง`;
  }
  try {
    const testSub = rawJson.replace(/\{\{[a-z0-9_]+\}\}/gi, 'ตัวอย่าง');
    const parsed = JSON.parse(testSub);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return `รูปแบบ Flex JSON (${label}) ต้องเป็น Object ที่ถูกต้อง`;
    }
    return null;
  } catch {
    return `รูปแบบ Flex JSON (${label}) ไม่ถูกต้อง กรุณาตรวจสอบเครื่องหมายปีกกาและเครื่องหมายคำพูด`;
  }
}

function sanitizeLineFlexConfig(rawBody: unknown): { config?: LineFlexTemplateConfig; error?: string } {
  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
  const def = createDefaultFlexConfig();
  const hexOr = (val: unknown, fallback: string) => {
    const s = String(val ?? '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : fallback;
  };
  const optionalHex = (val: unknown): string | undefined => {
    if (val === undefined || val === null || val === '') return undefined;
    const s = String(val).trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : undefined;
  };
  const optBool = (val: unknown): boolean | undefined => (typeof val === 'boolean' ? val : undefined);
  const optStr = (val: unknown, maxLen = 500): string | undefined => {
    if (val === undefined || val === null) return undefined;
    return String(val).slice(0, maxLen);
  };
  const clampInt = (val: unknown, min: number, max: number): number | undefined => {
    if (val === undefined || val === null || val === '') return undefined;
    const n = Number(val);
    if (!Number.isFinite(n)) return undefined;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  const enumOr = <T extends string>(val: unknown, allowed: readonly T[], fallback: T): T => {
    const s = String(val ?? '');
    return (allowed as readonly string[]).includes(s) ? (s as T) : fallback;
  };
  const optEnum = <T extends string>(val: unknown, allowed: readonly T[]): T | undefined => {
    if (val === undefined || val === null || val === '') return undefined;
    const s = String(val);
    return (allowed as readonly string[]).includes(s) ? (s as T) : undefined;
  };

  const useCustomJson = Boolean(body.use_custom_json);
  const customJson = String(body.custom_json || '');
  if (useCustomJson) {
    const err = validateCustomFlexJsonSyntax(customJson, 'การ์ดวาระงานหลัก');
    if (err) return { error: err };
  }

  const rawTemplates = (body.templates && typeof body.templates === 'object' ? body.templates : {}) as Record<string, unknown>;
  const sanitizedTemplates: Partial<Record<LineFlexTemplateKey, LineFlexTemplateOverride>> = {};

  for (const key of FLEX_TEMPLATE_KEYS) {
    const defTpl = def.templates?.[key] || {};
    const rawTpl = (rawTemplates[key] && typeof rawTemplates[key] === 'object' ? rawTemplates[key] : {}) as Record<string, unknown>;

    const tplUseCustomJson = Boolean(rawTpl.use_custom_json ?? defTpl.use_custom_json);
    const tplCustomJson = String(rawTpl.custom_json ?? defTpl.custom_json ?? '');
    if (tplUseCustomJson) {
      const err = validateCustomFlexJsonSyntax(tplCustomJson, key);
      if (err) return { error: err };
    }

    const nextTpl: LineFlexTemplateOverride = {
      ...defTpl,
      use_custom_colors: Boolean(rawTpl.use_custom_colors ?? defTpl.use_custom_colors),
      header_bg: optionalHex(rawTpl.header_bg) ?? defTpl.header_bg,
      header_text_color: optionalHex(rawTpl.header_text_color) ?? defTpl.header_text_color,
      section_title_color: optionalHex(rawTpl.section_title_color) ?? defTpl.section_title_color,
      time_color: optionalHex(rawTpl.time_color) ?? defTpl.time_color,
      body_text_color: optionalHex(rawTpl.body_text_color) ?? defTpl.body_text_color,
      title_text_color: optionalHex(rawTpl.title_text_color) ?? defTpl.title_text_color,
      card_bg_color: optionalHex(rawTpl.card_bg_color) ?? defTpl.card_bg_color,
      separator_color: optionalHex(rawTpl.separator_color) ?? defTpl.separator_color,
      button_bg: optionalHex(rawTpl.button_bg) ?? defTpl.button_bg,
      button_text_color: optionalHex(rawTpl.button_text_color) ?? defTpl.button_text_color,
      bubble_size: optEnum(rawTpl.bubble_size, ['kilo', 'mega', 'giga'] as const) ?? defTpl.bubble_size,
      header_align: optEnum(rawTpl.header_align, ['center', 'start', 'end'] as const) ?? defTpl.header_align,
      header_padding: optEnum(rawTpl.header_padding, ['compact', 'normal', 'spacious'] as const) ?? defTpl.header_padding,
      body_spacing: optEnum(rawTpl.body_spacing, ['xs', 'sm', 'md'] as const) ?? defTpl.body_spacing,
      show_separator: optBool(rawTpl.show_separator) ?? defTpl.show_separator,
      button_style: optEnum(rawTpl.button_style, ['primary', 'secondary', 'link'] as const) ?? defTpl.button_style,
      show_footer_button: rawTpl.show_footer_button !== undefined ? Boolean(rawTpl.show_footer_button) : defTpl.show_footer_button,

      header_title: optStr(rawTpl.header_title, 200) ?? defTpl.header_title,
      header_subtitle: optStr(rawTpl.header_subtitle, 200) ?? defTpl.header_subtitle,
      section_heading: optStr(rawTpl.section_heading, 200) ?? defTpl.section_heading,
      item_prefix: optStr(rawTpl.item_prefix, 120) ?? defTpl.item_prefix,
      empty_message: optStr(rawTpl.empty_message, 300) ?? defTpl.empty_message,
      body_intro: optStr(rawTpl.body_intro, 1000) ?? defTpl.body_intro,
      button_label: optStr(rawTpl.button_label, 120) ?? defTpl.button_label,
      button_url: optStr(rawTpl.button_url, 500) ?? defTpl.button_url,
      footer_note: optStr(rawTpl.footer_note, 300) ?? defTpl.footer_note,

      max_events: clampInt(rawTpl.max_events, 1, 20) ?? defTpl.max_events,
      show_time: optBool(rawTpl.show_time) ?? defTpl.show_time,
      show_location: optBool(rawTpl.show_location) ?? defTpl.show_location,
      show_chairman: optBool(rawTpl.show_chairman) ?? defTpl.show_chairman,
      show_dress: optBool(rawTpl.show_dress) ?? defTpl.show_dress,
      show_description: optBool(rawTpl.show_description) ?? defTpl.show_description,
      show_creator: optBool(rawTpl.show_creator) ?? defTpl.show_creator,
      show_department: optBool(rawTpl.show_department) ?? defTpl.show_department,
      show_coordinator: optBool(rawTpl.show_coordinator) ?? defTpl.show_coordinator,

      show_summary_boxes: optBool(rawTpl.show_summary_boxes) ?? defTpl.show_summary_boxes,
      show_leave_section: optBool(rawTpl.show_leave_section) ?? defTpl.show_leave_section,
      show_travel_section: optBool(rawTpl.show_travel_section) ?? defTpl.show_travel_section,
      show_away_position: optBool(rawTpl.show_away_position) ?? defTpl.show_away_position,
      show_away_location: optBool(rawTpl.show_away_location) ?? defTpl.show_away_location,
      show_away_details: optBool(rawTpl.show_away_details) ?? defTpl.show_away_details,
      show_away_upcoming: optBool(rawTpl.show_away_upcoming) ?? defTpl.show_away_upcoming,
      leave_accent_color: optionalHex(rawTpl.leave_accent_color) ?? defTpl.leave_accent_color,
      travel_accent_color: optionalHex(rawTpl.travel_accent_color) ?? defTpl.travel_accent_color,

      show_id_box: optBool(rawTpl.show_id_box) ?? defTpl.show_id_box,
      show_usage_guide: optBool(rawTpl.show_usage_guide) ?? defTpl.show_usage_guide,
      guide_text: optStr(rawTpl.guide_text, 1200) ?? defTpl.guide_text,

      show_rule_cards: optBool(rawTpl.show_rule_cards) ?? defTpl.show_rule_cards,
      show_quick_buttons: optBool(rawTpl.show_quick_buttons) ?? defTpl.show_quick_buttons,
      max_quick_buttons: clampInt(rawTpl.max_quick_buttons, 1, 8) ?? defTpl.max_quick_buttons,
      quick_section_title: optStr(rawTpl.quick_section_title, 200) ?? defTpl.quick_section_title,
      quick_keywords: optStr(rawTpl.quick_keywords, 300) ?? defTpl.quick_keywords,
      always_use_flex: rawTpl.always_use_flex !== undefined ? Boolean(rawTpl.always_use_flex) : defTpl.always_use_flex,

      use_custom_json: tplUseCustomJson,
      custom_json: tplCustomJson,
    };

    sanitizedTemplates[key] = nextTpl;
  }

  const config: LineFlexTemplateConfig = {
    header_bg: hexOr(body.header_bg, def.header_bg),
    header_text_color: hexOr(body.header_text_color, def.header_text_color),
    section_title_color: hexOr(body.section_title_color, def.section_title_color),
    time_color: hexOr(body.time_color, def.time_color),
    body_text_color: hexOr(body.body_text_color, def.body_text_color),
    title_text_color: hexOr(body.title_text_color, def.title_text_color || '#0f172a'),
    card_bg_color: hexOr(body.card_bg_color, def.card_bg_color || '#ffffff'),
    separator_color: hexOr(body.separator_color, def.separator_color || '#e2e8f0'),
    button_bg: hexOr(body.button_bg, def.button_bg),
    button_text_color: hexOr(body.button_text_color, def.button_text_color),
    header_title_prefix: String(body.header_title_prefix ?? def.header_title_prefix).trim() || def.header_title_prefix,
    section_heading: String(body.section_heading ?? def.section_heading).trim() || def.section_heading,
    mission_prefix: String(body.mission_prefix ?? def.mission_prefix).trim() || def.mission_prefix,
    button_label: String(body.button_label ?? def.button_label).trim() || def.button_label,
    button_url: String(body.button_url || '').trim().slice(0, 500),
    footer_note: String(body.footer_note || '').trim().slice(0, 300),
    bubble_size: enumOr(body.bubble_size, ['kilo', 'mega', 'giga'] as const, def.bubble_size),
    header_align: enumOr(body.header_align, ['center', 'start', 'end'] as const, def.header_align || 'center'),
    header_padding: enumOr(body.header_padding, ['compact', 'normal', 'spacious'] as const, def.header_padding || 'normal'),
    body_spacing: enumOr(body.body_spacing, ['xs', 'sm', 'md'] as const, def.body_spacing || 'sm'),
    show_separator: body.show_separator !== false,
    button_style: enumOr(body.button_style, ['primary', 'secondary', 'link'] as const, def.button_style || 'primary'),
    show_footer_button: body.show_footer_button !== false,
    max_events: clampInt(body.max_events, 1, 20) ?? (def.max_events || 8),
    show_time: body.show_time !== false,
    show_location: body.show_location !== false,
    show_chairman: body.show_chairman !== false,
    show_dress: body.show_dress !== false,
    show_description: body.show_description !== false,
    show_creator: body.show_creator !== false,
    show_department: body.show_department === true,
    show_coordinator: body.show_coordinator === true,
    use_custom_json: useCustomJson,
    custom_json: customJson,
    templates: sanitizedTemplates,
  };

  return { config: mergeLineFlexConfig(config) };
}

// Save custom LINE Flex Message template configuration (full 9-template studio)
router.post('/api/line/flex-config', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const result = sanitizeLineFlexConfig(req.body);
  if (!result.config || result.error) {
    res.status(400).json({ success: false, message: result.error || 'ข้อมูลตั้งค่า LINE Flex Message ไม่ถูกต้อง' });
    return;
  }

  const data = store.getData();
  data.line_flex_config = result.config;
  await store.syncLineFlexConfigWrite(data.line_flex_config);
  store.save();

  const customizedCount = FLEX_TEMPLATE_KEYS.filter((k) => {
    const t = result.config?.templates?.[k];
    return Boolean(t?.use_custom_colors || t?.use_custom_json);
  }).length;

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'UPDATE_LINE_FLEX_TEMPLATE',
    'line',
    null,
    `ปรับแต่ง LINE Flex Studio ครอบคลุม ${FLEX_TEMPLATE_KEYS.length} รูปแบบ (กำหนดสี/JSON เฉพาะ ${customizedCount} การ์ด)`
  );
  res.json({ success: true, flexConfig: data.line_flex_config, message: 'บันทึกรูปแบบ LINE Flex Studio เรียบร้อยแล้ว' });
});

// Live server-side Flex preview across all 9 templates (supports draft config & sample/live data)
router.post('/api/line/flex-config/preview', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  const keyRaw = String(req.body?.template_key || 'agenda_today') as LineFlexTemplateKey;
  const templateKey: LineFlexTemplateKey = FLEX_TEMPLATE_KEYS.includes(keyRaw) ? keyRaw : 'agenda_today';
  const useSampleData = req.body?.use_sample_data !== false;

  let flexConfigOverride: LineFlexTemplateConfig | undefined;
  if (req.body?.config && typeof req.body.config === 'object') {
    const sanitized = sanitizeLineFlexConfig(req.body.config);
    if (sanitized.error || !sanitized.config) {
      res.status(400).json({ success: false, message: sanitized.error || 'รูปแบบ JSON ไม่ถูกต้อง' });
      return;
    }
    flexConfigOverride = sanitized.config;
  }

  const preview = buildFlexPreviewByKey({
    templateKey,
    flexConfigOverride,
    useSampleData,
  });

  res.json({
    success: true,
    templateKey,
    flex: preview.flex,
    usedLiveCount: preview.usedLiveCount,
  });
});

// Reset LINE Flex Message template to default
router.post('/api/line/flex-config/reset', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const data = store.getData();
  data.line_flex_config = createDefaultFlexConfig();
  await store.syncLineFlexConfigWrite(data.line_flex_config);
  store.save();

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'RESET_LINE_FLEX_TEMPLATE',
    'line',
    null,
    'คืนค่ารูปแบบ LINE Flex Message ทั้งหมดเป็นค่าเริ่มต้น'
  );
  res.json({ success: true, flexConfig: data.line_flex_config, message: 'คืนค่ารูปแบบ Flex Message ทั้งหมดเป็นค่าเริ่มต้นแล้ว' });
});

// Toggle Daemon Master Switch for Automated 24h LINE Scheduler
router.post('/api/line/schedules/daemon', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const data = store.getData();
  const rawVal = req.body.enabled;
  const enabled = rawVal === true || rawVal === 'true' || rawVal === 1 || rawVal === '1';
  data.integration_settings.line_scheduled_notify_enabled = enabled;
  store.save();
  await store.syncIntegrationSettingsWrite(data.integration_settings);

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'LINE_SCHEDULER_DAEMON',
    'line',
    null,
    `${enabled ? 'เปิด' : 'ปิด'}ระบบ Daemon ตั้งเวลาส่งสรุปงาน LINE อัตโนมัติ`
  );
  res.json({
    success: true,
    enabled,
    message: enabled ? 'เปิดใช้งานตัวตั้งเวลาหลัก (Daemon 24 ชม.) เรียบร้อยแล้ว' : 'พักการทำงานตัวตั้งเวลาหลักชั่วคราวแล้ว'
  });
});

// Create a new 24h LINE scheduled digest queue
router.post('/api/line/schedules', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const data = store.getData();
  if (!Array.isArray(data.line_schedules)) data.line_schedules = [];

  const name = String(req.body.name || '').trim();
  const scopeRaw = String(req.body.scope || 'today').trim();
  const freqRaw = String(req.body.frequency || 'daily').trim();
  const time = String(req.body.time || '').trim();
  const targetId = String(req.body.target_id || '').trim();
  const description = String(req.body.description || '').trim();
  const enabled = req.body.enabled !== false && req.body.enabled !== '0';

  const validScopes: LineDigestScope[] = ['today', 'tomorrow', 'both', 'week'];
  const validFreqs: LineScheduleFrequency[] = ['daily', 'weekdays', 'weekends'];
  const scope: LineDigestScope = validScopes.includes(scopeRaw as LineDigestScope) ? (scopeRaw as LineDigestScope) : 'today';
  const frequency: LineScheduleFrequency = validFreqs.includes(freqRaw as LineScheduleFrequency) ? (freqRaw as LineScheduleFrequency) : 'daily';

  if (!name) {
    res.status(400).json({ success: false, message: 'กรุณาระบุชื่อรายการตั้งเวลา' });
    return;
  }
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(time)) {
    res.status(400).json({ success: false, message: 'รูปแบบเวลา 24 ชั่วโมงไม่ถูกต้อง (HH:mm เช่น 08:00 หรือ 17:30)' });
    return;
  }

  const nowSQL = formatDateTimeSQL(getBangkokNow());
  const item: LineScheduledQueueItem = {
    id: data.nextIds.line_schedule++,
    name,
    scope,
    frequency,
    time,
    target_id: targetId,
    description,
    enabled,
    last_run_at: null,
    last_run_status: null,
    created_at: nowSQL,
  };
  data.line_schedules.push(item);
  await store.syncLineScheduleWrite(item, true);

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'CREATE_LINE_SCHEDULE',
    'line',
    item.id,
    `เพิ่มคิวตั้งเวลาส่งสรุปงาน LINE: ${item.name} (${item.time} น.)`
  );
  res.json({ success: true, schedule: item, message: 'เพิ่มคิวตั้งเวลาส่งสรุปงานอัตโนมัติแล้ว' });
});

// Update an existing 24h LINE scheduled digest queue
router.put('/api/line/schedules/:id', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const data = store.getData();
  const item = (data.line_schedules || []).find((s) => s.id === id);
  if (!item) {
    res.status(404).json({ success: false, message: 'ไม่พบคิวตั้งเวลาที่ต้องการแก้ไข' });
    return;
  }

  const name = String(req.body.name || '').trim();
  const scopeRaw = String(req.body.scope || item.scope).trim();
  const freqRaw = String(req.body.frequency || item.frequency).trim();
  const time = String(req.body.time || '').trim();
  const targetId = String(req.body.target_id || '').trim();
  const description = String(req.body.description || '').trim();
  const enabled = req.body.enabled !== false && req.body.enabled !== '0';

  const validScopes: LineDigestScope[] = ['today', 'tomorrow', 'both', 'week'];
  const validFreqs: LineScheduleFrequency[] = ['daily', 'weekdays', 'weekends'];
  if (!name) {
    res.status(400).json({ success: false, message: 'กรุณาระบุชื่อรายการตั้งเวลา' });
    return;
  }
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(time)) {
    res.status(400).json({ success: false, message: 'รูปแบบเวลา 24 ชั่วโมงไม่ถูกต้อง (HH:mm)' });
    return;
  }

  item.name = name;
  item.scope = validScopes.includes(scopeRaw as LineDigestScope) ? (scopeRaw as LineDigestScope) : item.scope;
  item.frequency = validFreqs.includes(freqRaw as LineScheduleFrequency) ? (freqRaw as LineScheduleFrequency) : item.frequency;
  item.time = time;
  item.target_id = targetId;
  item.description = description;
  item.enabled = enabled;
  await store.syncLineScheduleWrite(item, false);

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'UPDATE_LINE_SCHEDULE',
    'line',
    item.id,
    `แก้ไขคิวตั้งเวลาส่งสรุปงาน LINE: ${item.name} (${item.time} น.)`
  );
  res.json({ success: true, schedule: item, message: 'บันทึกการแก้ไขคิวตั้งเวลาเรียบร้อยแล้ว' });
});

// Toggle a 24h LINE scheduled digest queue ON/OFF
router.patch('/api/line/schedules/:id/toggle', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const data = store.getData();
  const item = (data.line_schedules || []).find((s) => s.id === id);
  if (!item) {
    res.status(404).json({ success: false, message: 'ไม่พบคิวตั้งเวลา' });
    return;
  }
  item.enabled = typeof req.body.enabled === 'boolean' ? req.body.enabled : !item.enabled;
  await store.syncLineScheduleWrite(item, false);

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'TOGGLE_LINE_SCHEDULE',
    'line',
    item.id,
    `${item.enabled ? 'เปิด' : 'ปิด'}คิวตั้งเวลา LINE: ${item.name}`
  );
  res.json({ success: true, schedule: item, message: item.enabled ? 'เปิดใช้งานคิวตั้งเวลาแล้ว' : 'พักการทำงานคิวตั้งเวลาแล้ว' });
});

// Delete a 24h LINE scheduled digest queue
router.delete('/api/line/schedules/:id', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const data = store.getData();
  const idx = (data.line_schedules || []).findIndex((s) => s.id === id);
  if (idx === -1) {
    res.status(404).json({ success: false, message: 'ไม่พบคิวตั้งเวลาที่ต้องการลบ' });
    return;
  }
  const removed = data.line_schedules.splice(idx, 1)[0];
  await store.syncLineScheduleDelete(id);
  store.save();

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'DELETE_LINE_SCHEDULE',
    'line',
    id,
    `ลบคิวตั้งเวลา LINE: ${removed.name}`
  );
  res.json({ success: true, message: 'ลบคิวตั้งเวลาเรียบร้อยแล้ว' });
});

const LINE_SCHEDULER_ONLY_MESSAGE =
  'ระบบอนุญาตให้แจ้งเตือนวาระงานผ่าน LINE เฉพาะระบบตั้งเวลาส่งสรุปงานอัตโนมัติ (24 ชั่วโมง) เท่านั้น ไม่รองรับการส่งแจ้งเอง';

// Read-only LINE Official Account Bot Info & Quota diagnostics (zero messages sent)
router.get('/api/line/bot-info', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const diagnostics = await getCachedLineBotDiagnostics(true);
  res.json({
    success: diagnostics.ok,
    ...diagnostics,
    status: getLineConfigStatus(),
  });
});

// Read-only Dry-Run Preview of what a 24h queue will deliver (zero messages sent)
router.get('/api/line/schedules/:id/preview', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const data = store.getData();
  const item = (data.line_schedules || []).find((s) => s.id === id);
  if (!item) {
    res.status(404).json({ success: false, message: 'ไม่พบคิวตั้งเวลาที่ต้องการจำลองดูข้อความ' });
    return;
  }
  const preview = previewScheduledLineQueue({ scope: item.scope, target_id: item.target_id });
  res.json({
    success: true,
    schedule: item,
    preview,
  });
});

router.get('/api/line/preview', requirePermission('manage_integrations'), (req: Request, res: Response) => {
  const scopeRaw = String(req.query.scope || 'today').trim();
  const validScopes: LineDigestScope[] = ['today', 'tomorrow', 'both', 'week'];
  const scope: LineDigestScope = validScopes.includes(scopeRaw as LineDigestScope) ? (scopeRaw as LineDigestScope) : 'today';
  const targetId = String(req.query.target_id || '').trim();
  const preview = previewScheduledLineQueue({ scope, target_id: targetId });
  res.json({ success: true, preview });
});

// Set a discovered Webhook Target ID as default target
router.post('/api/line/discovered-targets/use-default', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const targetId = String(req.body.target_id || '').replace(/\s+/g, '').slice(0, 120);
  if (!targetId) {
    res.status(400).json({ success: false, message: 'ไม่พบรหัส Target ID ที่ต้องการตั้งค่า' });
    return;
  }
  const data = store.getData();
  data.integration_settings.line_default_target = targetId;
  store.save();
  await store.syncIntegrationSettingsWrite(data.integration_settings);

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'SET_LINE_DEFAULT_TARGET',
    'line',
    null,
    `ตั้งค่า Target ID หลักของ LINE OA เป็น ${targetId}`
  );
  await store.flushMysqlAuxWrites();
  res.json({
    success: true,
    target_id: targetId,
    message: `ตั้งค่ารหัสปลายทางหลักเป็น ${targetId} เรียบร้อยแล้ว`,
  });
});

const VALID_REPLY_ACTIONS: LineReplyAction[] = [
  'agenda_today',
  'agenda_tomorrow',
  'agenda_week',
  'away_status',
  'source_id',
  'help_menu',
  'custom_text',
];

function sanitizeLineReplyConfig(raw: Record<string, unknown>, fallback?: LineReplyConfig): LineReplyConfig {
  const base = fallback || createDefaultReplyConfig();
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled;
  const replyFormatRaw = String(raw.reply_format || base.reply_format);
  const reply_format: 'text' | 'flex' = replyFormatRaw === 'flex' ? 'flex' : 'text';

  const rawRules = Array.isArray(raw.rules) ? raw.rules : base.rules;
  const rules: LineReplyRule[] = rawRules
    .map((item, idx) => {
      const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const id = String(r.id || `rule_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `rule_${idx + 1}`;
      const label = String(r.label || '').trim().slice(0, 120);
      const actionRaw = String(r.action || 'custom_text') as LineReplyAction;
      const action: LineReplyAction = VALID_REPLY_ACTIONS.includes(actionRaw) ? actionRaw : 'custom_text';
      const keywordsRaw = Array.isArray(r.keywords)
        ? r.keywords.map((k) => String(k || '').trim())
        : String(r.keywords || '').split(/[\n,]+/).map((k) => k.trim());
      const keywords = Array.from(new Set(keywordsRaw.filter(Boolean))).slice(0, 20);
      const custom_response = String(r.custom_response || '').trim().slice(0, 1500);
      return {
        id,
        label: label || `คำสั่ง #${idx + 1}`,
        enabled: r.enabled !== false,
        keywords,
        action,
        ...(custom_response ? { custom_response } : {}),
      };
    })
    .filter((r) => r.keywords.length > 0 || r.enabled === false)
    .slice(0, 30);

  return {
    enabled,
    reply_in_private: raw.reply_in_private !== false,
    reply_in_groups: raw.reply_in_groups !== false,
    reply_format,
    header_prefix: String(raw.header_prefix ?? '').trim().slice(0, 300),
    footer_note: String(raw.footer_note ?? '').trim().slice(0, 300),
    fallback_enabled: Boolean(raw.fallback_enabled),
    fallback_message: String(raw.fallback_message ?? base.fallback_message).trim().slice(0, 600),
    rules: Array.isArray(raw.rules) ? rules : base.rules,
  };
}

// Quick Master Toggle for LINE Auto-Reply (ON / OFF)
router.post('/api/line/reply-config/toggle', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const data = store.getData();
  const current = getLineReplyConfig();
  const enabled = typeof req.body.enabled === 'boolean' ? req.body.enabled : !current.enabled;

  data.line_reply_config = { ...current, enabled };
  data.integration_settings.line_reply_enabled = enabled;
  store.save();
  await store.syncLineReplyConfigWrite(data.line_reply_config);
  await store.syncIntegrationSettingsWrite(data.integration_settings);

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'LINE_REPLY_TOGGLE',
    'line',
    null,
    `${enabled ? 'เปิด' : 'ปิด'}ระบบตอบกลับข้อความอัตโนมัติ (LINE Reply)`
  );
  res.json({
    success: true,
    enabled,
    replyConfig: data.line_reply_config,
    message: enabled ? 'เปิดใช้งาน LINE Reply อัตโนมัติแล้ว' : 'ปิดใช้งาน LINE Reply แล้ว (ไม่ตอบกลับข้อความ)',
  });
});

// Save customized LINE Reply configuration
router.post('/api/line/reply-config', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const data = store.getData();
  const current = getLineReplyConfig();
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const nextConfig = sanitizeLineReplyConfig(body, current);

  data.line_reply_config = nextConfig;
  data.integration_settings.line_reply_enabled = nextConfig.enabled;
  store.save();
  await store.syncLineReplyConfigWrite(nextConfig);
  await store.syncIntegrationSettingsWrite(data.integration_settings);

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'UPDATE_LINE_REPLY_CONFIG',
    'line',
    null,
    `อัปเดตการปรับแต่ง LINE Reply (${nextConfig.enabled ? 'เปิด' : 'ปิด'}, ${nextConfig.rules.filter((r) => r.enabled).length}/${nextConfig.rules.length} คำสั่ง)`
  );
  res.json({
    success: true,
    replyConfig: nextConfig,
    message: 'บันทึกการตั้งค่าและการปรับแต่ง LINE Reply เรียบร้อยแล้ว',
  });
});

// Reset LINE Reply configuration to defaults (OFF by default)
router.post('/api/line/reply-config/reset', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const data = store.getData();
  const def = createDefaultReplyConfig();
  data.line_reply_config = def;
  data.integration_settings.line_reply_enabled = false;
  store.save();
  await store.syncLineReplyConfigWrite(def);
  await store.syncIntegrationSettingsWrite(data.integration_settings);

  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'RESET_LINE_REPLY_CONFIG',
    'line',
    null,
    'คืนค่าการตั้งค่า LINE Reply เป็นค่าเริ่มต้น'
  );
  res.json({
    success: true,
    replyConfig: def,
    message: 'คืนค่าการตั้งค่า LINE Reply เป็นค่าเริ่มต้นเรียบร้อยแล้ว',
  });
});

// Read-only Dry-Run Simulator for LINE Reply (zero LINE API calls)
router.post('/api/line/reply-config/simulate', requirePermission('manage_integrations'), async (req: Request, res: Response) => {
  const text = String(req.body.text || '').trim();
  const rawType = String(req.body.source_type || 'user');
  const sourceType: 'user' | 'group' | 'room' = rawType === 'group' ? 'group' : rawType === 'room' ? 'room' : 'user';
  const current = getLineReplyConfig();
  const configOverride =
    req.body.config && typeof req.body.config === 'object'
      ? sanitizeLineReplyConfig(req.body.config as Record<string, unknown>, current)
      : current;

  const result = await buildLineReplyForText({
    text,
    sourceId: sourceType === 'group' ? 'C0123456789abcdef0123456789abcdef' : 'U0123456789abcdef0123456789abcdef',
    sourceType,
    ignoreDisabled: Boolean(req.body.ignore_disabled ?? true),
    configOverride,
  });

  res.json({
    success: true,
    replyEnabled: configOverride.enabled,
    result,
  });
});

// Clear passively discovered webhook targets
router.delete('/api/line/discovered-targets', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const cleared = store.clearLineDiscoveredTargets();
  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'CLEAR_LINE_DISCOVERED_TARGETS',
    'line',
    null,
    `ล้างรายการ Target ID ที่ตรวจพบจาก Webhook (${cleared} รายการ)`
  );
  await store.flushMysqlAuxWrites();
  res.json({ success: true, cleared, message: 'ล้างรายการ Target ID ที่ตรวจพบแล้ว' });
});

// Clear LINE delivery logs
router.delete('/api/line/logs', requirePermission('manage_integrations'), async (_req: Request, res: Response) => {
  const cleared = store.clearLineLogs();
  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'CLEAR_LINE_LOGS',
    'line',
    null,
    `ล้างประวัติการส่ง LINE (${cleared} รายการ)`
  );
  await store.flushMysqlAuxWrites();
  res.json({ success: true, cleared, message: 'ล้างประวัติการส่ง LINE เรียบร้อยแล้ว' });
});

// Disabled manual LINE digest / event / test push endpoints (outbound digests remain 24h scheduler only)
router.post('/api/line/send-today-digest', requirePermission('manage_integrations'), (_req: Request, res: Response) => {
  res.status(403).json({ success: false, message: LINE_SCHEDULER_ONLY_MESSAGE });
});

router.post('/api/line/send-tomorrow-digest', requirePermission('manage_integrations'), (_req: Request, res: Response) => {
  res.status(403).json({ success: false, message: LINE_SCHEDULER_ONLY_MESSAGE });
});

router.post('/api/line/send-event/:id', requirePermission('send_line_event'), (_req: Request, res: Response) => {
  res.status(403).json({ success: false, message: LINE_SCHEDULER_ONLY_MESSAGE });
});

router.post('/api/line/send-daily', requirePermission('manage_integrations'), (_req: Request, res: Response) => {
  res.status(403).json({ success: false, message: LINE_SCHEDULER_ONLY_MESSAGE });
});

router.post('/api/line/test', requirePermission('manage_integrations'), (_req: Request, res: Response) => {
  res.status(403).json({ success: false, message: LINE_SCHEDULER_ONLY_MESSAGE });
});

// Admin broadcast Web Push test notification
router.post('/api/push/test-broadcast', requirePermission('send_test_notification'), async (_req: Request, res: Response) => {
  const result = await sendWebPushToAll({
    title: '🔔 ทดสอบแจ้งเตือนระบบ (สนง.ปภ.จ.ระยอง)',
    body: 'ผู้ดูแลระบบได้ทดสอบการส่งข้อความแจ้งเตือนผ่านเบราว์เซอร์ (Web Push) สำเร็จ',
    tag: 'dpmpry-admin-push-test',
    url: '/',
    requireInteraction: false,
  });
  const actor = res.locals.currentUser;
  store.logAudit(
    actor?.username || 'admin',
    actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
    'WEB_PUSH_TEST',
    'system',
    null,
    `ทดสอบส่ง Web Push (${result.sent}/${result.total} อุปกรณ์)`
  );
  res.json({
    success: true,
    ...result,
    stats: getPushStats(),
    message:
      result.total === 0
        ? 'ยังไม่มีอุปกรณ์ที่สมัครรับแจ้งเตือนผ่านเบราว์เซอร์ในขณะนี้'
        : `ส่งแจ้งเตือนทดสอบสำเร็จ ${result.sent} จาก ${result.total} อุปกรณ์${result.deactivated ? ` (ล้างอุปกรณ์หมดอายุ ${result.deactivated} รายการ)` : ''}`,
  });
});

// LINE Official Account Webhook — Always captures Target ID silently; Replies ONLY when customizable LINE Reply is enabled
router.post('/api/line/webhook', async (req: Request, res: Response) => {
  const secret = store.getEffectiveEnvConfig().lineChannelSecret;
  if (!secret) {
    res.status(503).json({ error: 'LINE_CHANNEL_SECRET is not configured on server' });
    return;
  }

  const signature = String(req.headers['x-line-signature'] || '');
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!verifyLineSignature(rawBody, signature)) {
    res.status(401).json({ error: 'Invalid LINE signature' });
    return;
  }

  const events = Array.isArray(req.body?.events) ? req.body.events : [];
  const existingTargets = new Map(
    (store.getData().line_discovered_targets || []).map((t) => [t.target_id, t])
  );
  const replyCfg = getLineReplyConfig();
  let captured = 0;
  let replied = 0;

  for (const event of events) {
    const source = event?.source as { type?: string; groupId?: string; roomId?: string; userId?: string } | undefined;
    const sourceId = String(source?.groupId || source?.roomId || source?.userId || '').trim();
    const sourceType: 'user' | 'group' | 'room' = source?.groupId
      ? 'group'
      : source?.roomId
        ? 'room'
        : 'user';

    if (sourceId) {
      const prev = existingTargets.get(sourceId);
      let displayName = prev?.display_name || '';
      if (!displayName) {
        displayName = await fetchLineSourceDisplayName(sourceType, sourceId);
      }

      const recorded = store.recordLineDiscoveredTarget({
        target_id: sourceId,
        source_type: sourceType,
        display_name: displayName,
        last_event_type: String(event?.type || 'webhook'),
      });
      if (recorded) {
        existingTargets.set(sourceId, recorded);
        captured++;
      }
    }

    if (
      replyCfg.enabled &&
      event?.type === 'message' &&
      event?.message?.type === 'text' &&
      event?.replyToken
    ) {
      const text = String(event.message.text || '').trim();
      const replyToken = String(event.replyToken || '').trim();
      const resolution = await buildLineReplyForText({
        text,
        sourceId,
        sourceType,
        configOverride: replyCfg,
      });

      if (resolution.shouldReply && resolution.messages.length > 0) {
        const replyRes = await replyLineMessage(replyToken, resolution.messages);
        if (replyRes.ok) replied++;
        store.logLineDelivery({
          event_id: null,
          event_title: `ตอบกลับ (${resolution.ruleLabel}): ${text}`,
          mode: 'reply',
          target_id: sourceId || 'webhook',
          status: replyRes.ok
            ? 'sent'
            : store.getEffectiveEnvConfig().lineChannelAccessToken
              ? 'failed'
              : 'unconfigured',
          message_preview: resolution.previewText,
          detail: replyRes.detail || `ตอบกลับข้อความ LINE (${text})`,
        });
      }
    }
  }

  await store.flushMysqlAuxWrites();
  res.status(200).json({ ok: true, replyEnabled: replyCfg.enabled, captured, replied });
});

export default router;
