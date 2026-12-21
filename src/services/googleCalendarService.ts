import crypto from 'crypto';
import https from 'https';
import { EventItem, SyncActivityFieldChange } from '../types.ts';
import { store } from '../db/store.ts';
import { formatDutyOfficerForLine } from './lineService.ts';
import { formatThaiShortDate, formatYMD, getBangkokNow } from '../utils/thai.ts';
import { formatChangeSummarySuffix } from '../utils/syncActivityMeta.ts';
import { emitSyncStatusChange } from '../utils/syncRealtimeBus.ts';
import { refreshGoogleDriveAccessToken } from './googleDriveService.ts';

interface TokenResult {
  token: string | null;
  error?: string;
  errorDescription?: string;
}

interface GcalEventTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

interface GcalEventResource {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  created?: string;
  updated?: string;
  start?: GcalEventTime;
  end?: GcalEventTime;
  attendees?: Array<{ email?: string; responseStatus?: string }>;
  extendedProperties?: {
    private?: Record<string, string>;
    shared?: Record<string, string>;
  };
}

interface GcalPayload {
  summary: string;
  description: string;
  location: string;
  status: 'confirmed';
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  attendees: Array<{ email: string }>;
  extendedProperties: {
    private: {
      dpmpryEventId: string;
      dpmprySource: string;
      mysql_id?: string;
      db_id?: string;
    };
  };
}

interface BuiltEventPayload {
  payload: GcalPayload;
  gDate: string;
  startHM: string;
  endHM: string;
  hash: string;
}

interface GcalEventIndex {
  items: GcalEventResource[];
  byId: Map<string, GcalEventResource>;
  byAppEventId: Map<string, GcalEventResource[]>;
  byDate: Map<string, GcalEventResource[]>;
}

interface ActiveEventGuard {
  activeIds: Set<string>;
  activeDateTitleKeys: Set<string>;
  activeGoogleIdsToEventId: Map<string, string>;
  claimedGoogleIds: Set<string>;
}

export interface BatchSyncStatsSnapshot {
  totalEvents: number;
  syncedTotal: number;
  created: number;
  updated: number;
  linked: number;
  duplicateSkipped: number;
  cancelledCount: number;
  postponedCount?: number;
  deleted: number;
  deduped: number;
  skipped: number;
  failed: number;
  alreadySynced: number;
  durationMs: number;
}

export interface BatchGoogleCalendarSyncResult {
  ok: boolean;
  message: string;
  trigger: string;
  totalEvents: number;
  created: number;
  updated: number;
  linked: number;
  duplicateSkipped: number;
  cancelledCount: number;
  postponedCount?: number;
  deleted: number;
  deduped: number;
  skipped: number;
  failed: number;
  alreadySynced: number;
  finishedAt: string;
  dryRun?: boolean;
}

export interface GoogleTokenLifecycleStatus {
  autoRenewEnabled: boolean;
  appMode: 'testing_7d' | 'production';
  hasRefreshToken: boolean;
  authStatus: 'healthy' | 'invalid_grant' | 'missing' | 'untested';
  accessTokenActive: boolean;
  accessTokenExpiresAt: string | null;
  accessTokenExpiresAtMs: number | null;
  accessTokenRemainingSec: number;
  accessTokenTotalSec: number;
  nextAutoRenewAt: string | null;
  nextAutoRenewAtMs: number | null;
  lastRefreshedAt: string | null;
  refreshTokenIssuedAt: string | null;
  refreshTokenExpiresAt: string | null;
  refreshTokenExpiresAtMs: number | null;
  refreshTokenRemainingMs: number | null;
  refreshTokenMaxAgeMs: number;
  renewCount: number;
  autoRenewThresholdSec: number;
  lastAutoRenewResult: {
    ok: boolean;
    message: string;
    at: string;
    rotatedRefreshToken?: boolean;
  } | null;
}

export interface GoogleCalendarSyncStatus {
  configured: boolean;
  rawConfigured?: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  hasRefreshToken: boolean;
  feedEnabled: boolean;
  mandatoryAttendee: string;
  calendarId: string;
  mode: 'realtime_api' | 'unconfigured' | 'auth_expired';
  statusLabel: string;
  clientIdPreview?: string;
  totalEvents: number;
  cancelledEventsCount: number;
  postponedEventsCount?: number;
  syncedEventsCount: number;
  pendingEventsCount: number;
  duplicateSkippedCount: number;
  isSyncing: boolean;
  lastBatchSyncAt: string | null;
  lastBatchSyncSummary: string | null;
  lastBatchStats: BatchSyncStatsSnapshot | null;
  authStatus?: 'healthy' | 'invalid_grant' | 'missing' | 'untested';
  authError?: string | null;
  authErrorMessage?: string | null;
  tokenLifecycle: GoogleTokenLifecycleStatus;
}

export function hasPostponedOrCancelledTag(raw: unknown): boolean {
  const text = String(raw || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  if (!text) return false;
  const stripped = text.replace(/^\[+|\]+$/g, '').trim();
  if (stripped === 'ยกเลิก' || stripped === 'เลื่อน') return true;
  return /\[\s*(?:เลื่อน|ยกเลิก)\s*\]/i.test(text);
}

export function isPostponedEvent(ev?: Pick<EventItem, 'status' | 'title'> | null): boolean {
  if (!ev) return false;
  const st = String(ev.status || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^\[+|\]+$/g, '')
    .trim();
  if (st === 'เลื่อน' || st.includes('เลื่อน')) return true;
  const title = String(ev.title || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  return /\[\s*เลื่อน\s*\]/i.test(title);
}

export function isCancelledEvent(ev?: Pick<EventItem, 'status' | 'title'> | null): boolean {
  if (!ev) return false;
  const st = String(ev.status || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .replace(/^\[+|\]+$/g, '')
    .trim();
  if (st === 'ยกเลิก' || st.includes('ยกเลิก')) return true;
  const title = String(ev.title || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  return /\[\s*ยกเลิก\s*\]/i.test(title);
}

export function isExcludedFromGoogleCalendar(
  ev?: Pick<EventItem, 'status' | 'title' | 'is_deleted'> | null
): boolean {
  if (!ev) return false;
  if (ev.is_deleted) return true;
  return isPostponedEvent(ev) || isCancelledEvent(ev);
}

const EMAIL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
const AUTO_RENEW_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_RENEW_THRESHOLD_MS = 12 * 60 * 1000;
const TESTING_REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let cachedToken: {
  value: string;
  expiresAt: number;
  rawExpiresAt: number;
  issuedAt: number;
  totalSec: number;
  credKey: string;
} | null = null;
let lastOAuthError: { code: string; description: string; credKey: string; failedAt: number } | null = null;
let lastOAuthWarnLogAt = 0;
let lastOAuthWarnedCode = '';
let lastAutoRenewResult: { ok: boolean; message: string; at: string; rotatedRefreshToken?: boolean } | null = null;
let autoRenewTimer: ReturnType<typeof setInterval> | null = null;
let autoRenewStartupTimer: ReturnType<typeof setTimeout> | null = null;
let autoRenewPromise: Promise<{ ok: boolean; message: string; rotatedRefreshToken?: boolean; skipped?: boolean }> | null =
  null;
const inFlightEventSyncs = new Map<number, Promise<void>>();
const lastSyncedHashByEventId = new Map<number, string>();
const failedCooldownUntil = new Map<number, number>();
const loggedDuplicateByEventId = new Map<number, string>();
const duplicateSkippedEventIds = new Set<number>();
let batchSyncPromise: Promise<BatchGoogleCalendarSyncResult> | null = null;
let isBatchSyncRunning = false;
let lastBatchSyncAt: string | null = null;
let lastBatchSyncSummary: string | null = null;
let lastBatchStats: BatchSyncStatsSnapshot | null = null;
let lastFullReconcileAt = 0;

function getGcalFullReconcileIntervalMs(): number {
  const raw = Number(process.env.GCAL_FULL_RECONCILE_INTERVAL_MS || 0);
  if (Number.isFinite(raw) && raw >= 60_000) return raw;
  return 10 * 60 * 1000;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getOAuthCredentials() {
  const eff = store.getEffectiveEnvConfig();
  return {
    clientId: eff.googleClientId,
    clientSecret: eff.googleClientSecret,
    refreshToken: eff.googleRefreshToken,
  };
}

export function getTargetCalendarId(): string {
  return store.getEffectiveEnvConfig().googleCalendarId || 'primary';
}

export function clearEventSyncCooldown(eventId: number): void {
  failedCooldownUntil.delete(eventId);
  lastSyncedHashByEventId.delete(eventId);
  loggedDuplicateByEventId.delete(eventId);
  duplicateSkippedEventIds.delete(eventId);
}

export function getGoogleCalendarCacheStats(): {
  hasCachedToken: boolean;
  hashCacheCount: number;
  cooldownCount: number;
  totalEntries: number;
} {
  const hasCachedToken = Boolean(cachedToken && Date.now() < cachedToken.expiresAt);
  const hashCacheCount = lastSyncedHashByEventId.size;
  const cooldownCount = failedCooldownUntil.size;
  return {
    hasCachedToken,
    hashCacheCount,
    cooldownCount,
    totalEntries: (hasCachedToken ? 1 : 0) + hashCacheCount + cooldownCount,
  };
}

export function clearGoogleCalendarCaches(): { clearedEntries: number } {
  const before = getGoogleCalendarCacheStats().totalEntries;
  cachedToken = null;
  lastOAuthError = null;
  lastOAuthWarnedCode = '';
  lastSyncedHashByEventId.clear();
  failedCooldownUntil.clear();
  lastFullReconcileAt = 0;
  return { clearedEntries: before };
}

async function getAccessToken(forceRefresh = false): Promise<TokenResult> {
  const { clientId, clientSecret, refreshToken } = getOAuthCredentials();
  if (!clientId || !clientSecret || !refreshToken) {
    return {
      token: null,
      error: 'missing_credentials',
      errorDescription: 'Missing client ID, client secret, or refresh token',
    };
  }

  const credKey = `${clientId}:${refreshToken.slice(-8)}:${refreshToken.length}`;
  if (!forceRefresh && cachedToken && cachedToken.credKey === credKey && Date.now() < cachedToken.expiresAt) {
    return { token: cachedToken.value };
  }

  // If credentials changed since last recorded failure, clear the error immediately
  if (lastOAuthError && lastOAuthError.credKey !== credKey) {
    lastOAuthError = null;
    lastOAuthWarnedCode = '';
  }

  // If permanent credential failure (e.g. invalid_grant / invalid_client) and not forceRefresh, fast-fail without hammering Google
  if (
    !forceRefresh &&
    lastOAuthError &&
    (lastOAuthError.code === 'invalid_grant' || lastOAuthError.code === 'invalid_client')
  ) {
    return {
      token: null,
      error: lastOAuthError.code,
      errorDescription: lastOAuthError.description,
    };
  }

  return new Promise((resolve) => {
    const postData = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString();

    const req = https.request(
      {
        hostname: 'oauth2.googleapis.com',
        path: '/token',
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(postData),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          try {
            const parsed = JSON.parse(body);
            if (parsed.access_token) {
              const now = Date.now();
              const expiresSec = Math.max(120, Number(parsed.expires_in) || 3600);
              const rotatedRefreshToken =
                typeof parsed.refresh_token === 'string' &&
                parsed.refresh_token.trim().length > 0 &&
                parsed.refresh_token.trim() !== refreshToken
                  ? parsed.refresh_token.trim()
                  : '';

              let activeCredKey = credKey;
              if (rotatedRefreshToken) {
                activeCredKey = `${clientId}:${rotatedRefreshToken.slice(-8)}:${rotatedRefreshToken.length}`;
                const nowIso = new Date(now).toISOString();
                void store
                  .saveSystemSettingsImmediate({
                    google_refresh_token: rotatedRefreshToken,
                    google_drive_refresh_token: rotatedRefreshToken,
                    google_token_issued_at: nowIso,
                    google_token_last_refreshed_at: nowIso,
                    google_token_renew_count: 1,
                  })
                  .then(() => {
                    emitSyncStatusChange('google_token_rotated');
                  })
                  .catch((err) => {
                    console.warn('[Google OAuth2] Failed to persist rotated refresh token:', err);
                  });
              }

              cachedToken = {
                value: parsed.access_token,
                expiresAt: now + Math.max(60, expiresSec - 90) * 1000,
                rawExpiresAt: now + expiresSec * 1000,
                issuedAt: now,
                totalSec: expiresSec,
                credKey: activeCredKey,
              };
              lastOAuthError = null;
              lastOAuthWarnedCode = '';
              resolve({ token: parsed.access_token });
            } else {
              cachedToken = null;
              const errCode = String(parsed.error || 'token_error');
              const errDesc = String(parsed.error_description || body);
              lastOAuthError = {
                code: errCode,
                description: errDesc,
                credKey,
                failedAt: Date.now(),
              };

              const now = Date.now();
              if (now - lastOAuthWarnLogAt > 15 * 60 * 1000 || lastOAuthWarnedCode !== errCode) {
                lastOAuthWarnLogAt = now;
                lastOAuthWarnedCode = errCode;
                if (errCode === 'invalid_grant') {
                  console.warn(
                    '[Google OAuth2] Refresh Token has expired or been revoked (invalid_grant). Background auto-sync is paused until renewed in Settings.'
                  );
                } else {
                  console.warn('[Google OAuth2] Token request failed:', body);
                }
              }
              resolve({
                token: null,
                error: errCode,
                errorDescription: errDesc,
              });
            }
          } catch (e) {
            cachedToken = null;
            console.warn('[Google OAuth2] Parse error:', body);
            resolve({ token: null, error: 'parse_error', errorDescription: body || String(e) });
          }
        });
      }
    );
    req.on('error', (err) => {
      resolve({ token: null, error: 'network_error', errorDescription: err.message });
    });
    req.setTimeout(15000, () => {
      req.destroy(new Error('OAuth2 token request timed out'));
    });
    req.write(postData);
    req.end();
  });
}

function buildCredKey(clientId: string, refreshToken: string): string {
  return `${clientId}:${refreshToken.slice(-8)}:${refreshToken.length}`;
}

export async function runGoogleOAuthAutoRenew(options?: {
  force?: boolean;
  trigger?: 'auto_scheduler' | 'manual' | 'startup';
}): Promise<{ ok: boolean; message: string; rotatedRefreshToken?: boolean; skipped?: boolean }> {
  if (autoRenewPromise) {
    return autoRenewPromise;
  }

  autoRenewPromise = (async () => {
    const trigger = options?.trigger || 'manual';
    const eff = store.getEffectiveEnvConfig();
    const { googleClientId: clientId, googleClientSecret: clientSecret, googleRefreshToken: refreshToken } = eff;

    if (!clientId || !clientSecret || !refreshToken) {
      return {
        ok: false,
        skipped: trigger !== 'manual',
        message: 'ยังไม่ได้ตั้งค่า Client ID, Client Secret หรือ Refresh Token',
      };
    }

    if (trigger !== 'manual' && !eff.googleAutoRenewEnabled) {
      return {
        ok: true,
        skipped: true,
        message: 'ปิดใช้งานการต่ออายุ Token อัตโนมัติอยู่',
      };
    }

    const credKey = buildCredKey(clientId, refreshToken);
    if (
      trigger !== 'manual' &&
      lastOAuthError &&
      lastOAuthError.credKey === credKey &&
      (lastOAuthError.code === 'invalid_grant' || lastOAuthError.code === 'invalid_client')
    ) {
      return {
        ok: false,
        skipped: true,
        message: lastOAuthError.description || lastOAuthError.code,
      };
    }

    const now = Date.now();
    const accessRemainingMs =
      cachedToken && cachedToken.credKey === credKey ? cachedToken.rawExpiresAt - now : -1;

    if (!options?.force && accessRemainingMs > AUTO_RENEW_THRESHOLD_MS) {
      return {
        ok: true,
        skipped: true,
        message: 'Access Token ยังมีเวลาเหลือเพียงพอ',
      };
    }

    const tokenRes = await getAccessToken(true);
    const completedAt = new Date().toISOString();

    if (tokenRes.token) {
      const updatedEff = store.getEffectiveEnvConfig();
      const rotated = updatedEff.googleRefreshToken !== refreshToken;
      if (!rotated) {
        const patch: Record<string, unknown> = {
          google_token_last_refreshed_at: completedAt,
          google_token_renew_count: updatedEff.googleTokenRenewCount + 1,
        };
        if (!updatedEff.googleTokenIssuedAt) {
          patch.google_token_issued_at = completedAt;
        }
        await store.saveSystemSettingsImmediate(patch as any);
      }

      void refreshGoogleDriveAccessToken(true).catch(() => {
        // Drive refresh is best-effort alongside Calendar token renewal
      });

      const msg = rotated
        ? 'ต่ออายุ Access Token และหมุน Refresh Token ใหม่จาก Google สำเร็จ'
        : trigger === 'auto_scheduler'
          ? 'ต่ออายุ Access Token อัตโนมัติสำเร็จ (รีเซ็ตเวลาใหม่ ~60 นาที)'
          : trigger === 'startup'
            ? 'ตรวจสอบและรีเฟรช Access Token เริ่มต้นสำเร็จ'
            : 'รีเซ็ต Access Token ใหม่สำเร็จ (~60 นาที)';

      lastAutoRenewResult = {
        ok: true,
        message: msg,
        at: completedAt,
        rotatedRefreshToken: rotated,
      };
      emitSyncStatusChange('google_token_renewed');
      return { ok: true, message: msg, rotatedRefreshToken: rotated };
    }

    const errMsg =
      tokenRes.error === 'invalid_grant'
        ? 'Refresh Token หมดอายุหรือถูกเพิกถอน (invalid_grant) กรุณากด "ต่ออายุ Token (1-Click)" เพื่อขออนุญาตใหม่'
        : tokenRes.errorDescription || tokenRes.error || 'ต่ออายุ Access Token ไม่สำเร็จ';

    lastAutoRenewResult = {
      ok: false,
      message: errMsg,
      at: completedAt,
    };
    emitSyncStatusChange('google_token_error');
    return { ok: false, message: errMsg };
  })().finally(() => {
    autoRenewPromise = null;
  });

  return autoRenewPromise;
}

export function startGoogleOAuthAutoRenewScheduler(): void {
  stopGoogleOAuthAutoRenewScheduler();

  autoRenewStartupTimer = setTimeout(() => {
    void runGoogleOAuthAutoRenew({ trigger: 'startup' }).catch((err) => {
      console.warn('[Google OAuth Auto-Renew Startup] Error:', err);
    });
  }, 4500);
  autoRenewStartupTimer.unref();

  autoRenewTimer = setInterval(() => {
    void runGoogleOAuthAutoRenew({ trigger: 'auto_scheduler' }).catch((err) => {
      console.warn('[Google OAuth Auto-Renew] Error:', err);
    });
  }, AUTO_RENEW_CHECK_INTERVAL_MS);
  autoRenewTimer.unref();
}

export function stopGoogleOAuthAutoRenewScheduler(): void {
  if (autoRenewStartupTimer) {
    clearTimeout(autoRenewStartupTimer);
    autoRenewStartupTimer = null;
  }
  if (autoRenewTimer) {
    clearInterval(autoRenewTimer);
    autoRenewTimer = null;
  }
}

async function gcalApiRequest<T = any>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  pathAndQuery: string,
  accessToken: string,
  bodyObj?: unknown,
  attempt = 0
): Promise<{ status: number; data: T | null; raw: string; errorMessage?: string }> {
  const reqData = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;

  const result = await new Promise<{ status: number; data: T | null; raw: string; errorMessage?: string }>((resolve) => {
    const headers: Record<string, string | number> = {
      Authorization: `Bearer ${accessToken}`,
    };
    if (reqData !== null) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      headers['Content-Length'] = Buffer.byteLength(reqData);
    }

    const req = https.request(
      {
        hostname: 'www.googleapis.com',
        path: pathAndQuery,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode || 0;
          let parsed: any = null;
          if (raw) {
            try {
              parsed = JSON.parse(raw);
            } catch {
              parsed = null;
            }
          }
          const errorMessage =
            parsed?.error?.message ||
            parsed?.error_description ||
            (status >= 400 ? raw.slice(0, 240) : undefined);
          resolve({ status, data: parsed as T, raw, errorMessage });
        });
      }
    );

    req.on('error', (err) => {
      resolve({ status: 0, data: null, raw: '', errorMessage: err.message });
    });
    req.setTimeout(20000, () => {
      req.destroy(new Error('Google Calendar API request timed out'));
    });
    if (reqData !== null) {
      req.write(reqData);
    }
    req.end();
  });

  if (result.status === 401 && attempt === 0) {
    const refreshed = await getAccessToken(true);
    if (refreshed.token) {
      return gcalApiRequest<T>(method, pathAndQuery, refreshed.token, bodyObj, 1);
    }
  }

  const isRateLimitOrTransient =
    result.status === 429 ||
    result.status === 500 ||
    result.status === 502 ||
    result.status === 503 ||
    result.status === 504 ||
    result.status === 0 ||
    (result.status === 403 &&
      (result.errorMessage?.toLowerCase().includes('ratelimit') ||
        result.errorMessage?.toLowerCase().includes('user rate limit') ||
        result.errorMessage?.toLowerCase().includes('quota')));

  if (isRateLimitOrTransient && attempt < 4) {
    const backoffMs = Math.min(8000, 500 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
    console.warn(
      `[Google Calendar] Rate limit or transient error (${result.status}), retrying in ${backoffMs}ms (attempt ${attempt + 1}/4)...`
    );
    await sleep(backoffMs);
    return gcalApiRequest<T>(method, pathAndQuery, accessToken, bodyObj, attempt + 1);
  }

  return result;
}

function toGregorianYMD(rawDate: string | null | undefined): string | null {
  const s = String(rawDate || '').trim().slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  let year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year >= 2400 && year <= 2700) {
    year -= 543;
  }
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseTimeToSeconds(rawTime: string | null | undefined, fallbackSeconds: number): number {
  const s = String(rawTime || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return fallbackSeconds;
  let h = Number(m[1]);
  let min = Number(m[2]);
  let sec = Number(m[3] || 0);
  if (h === 24 && min === 0 && sec === 0) {
    return 23 * 3600 + 59 * 60 + 59;
  }
  if (!Number.isFinite(h) || !Number.isFinite(min) || !Number.isFinite(sec)) {
    return fallbackSeconds;
  }
  h = Math.min(23, Math.max(0, h));
  min = Math.min(59, Math.max(0, min));
  sec = Math.min(59, Math.max(0, sec));
  return h * 3600 + min * 60 + sec;
}

function formatSecondsHMS(totalSec: number): string {
  const clamped = Math.min(86399, Math.max(0, Math.floor(totalSec)));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function extractValidEmails(rawStrings: Array<string | null | undefined>): Array<{ email: string }> {
  const map = new Map<string, { email: string }>();
  for (const raw of rawStrings) {
    const str = String(raw || '').trim();
    if (!str) continue;
    const tokens = str.split(/[\s,;]+/);
    for (let tok of tokens) {
      tok = tok.trim();
      if (!tok) continue;
      const bracketMatch = tok.match(/<([^<>]+)>/);
      if (bracketMatch) tok = bracketMatch[1].trim();
      tok = tok.replace(/^["'<(]+|["'>),.;:]+$/g, '').trim();
      if (EMAIL_RE.test(tok)) {
        const lower = tok.toLowerCase();
        if (!map.has(lower)) {
          map.set(lower, { email: tok });
        }
      }
    }
  }
  return Array.from(map.values());
}

function buildEventPayload(ev: EventItem, mandatoryAttendee: string): BuiltEventPayload | null {
  const gDate = toGregorianYMD(ev.date);
  if (!gDate) return null;

  let startSec = parseTimeToSeconds(ev.time_from, 9 * 3600);
  const parsedEnd = ev.time_to ? parseTimeToSeconds(ev.time_to, -1) : -1;
  let endSec = parsedEnd;
  if (endSec < 0 || endSec <= startSec) {
    if (startSec >= 23 * 3600 + 59 * 60) {
      startSec = 23 * 3600 + 58 * 60;
      endSec = 23 * 3600 + 59 * 60 + 59;
    } else {
      endSec = Math.min(startSec + 3600, 23 * 3600 + 59 * 60 + 59);
    }
  }

  const startHMS = formatSecondsHMS(startSec);
  const endHMS = formatSecondsHMS(endSec);
  const startDateTime = `${gDate}T${startHMS}+07:00`;
  const endDateTime = `${gDate}T${endHMS}+07:00`;

  const duty = formatDutyOfficerForLine(ev.description);
  const detailsParts = [duty.formattedText].filter(Boolean);

  const attendees = extractValidEmails([mandatoryAttendee, ev.attendees]);
  const cleanTitle = String(ev.title || `วาระงาน #${ev.id}`).trim();
  const summary = ev.status === 'ยกเลิก' ? `[ยกเลิก] ${cleanTitle}` : cleanTitle;

  const payload: GcalPayload = {
    summary,
    description: detailsParts.join('\n'),
    location: String(ev.location || '').trim(),
    status: 'confirmed',
    start: { dateTime: startDateTime, timeZone: 'Asia/Bangkok' },
    end: { dateTime: endDateTime, timeZone: 'Asia/Bangkok' },
    attendees,
    extendedProperties: {
      private: {
        dpmpryEventId: String(ev.id),
        dpmprySource: 'dpmpry_schedule',
        mysql_id: String(ev.id),
        db_id: String(ev.id),
      },
    },
  };

  const hash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        summary: payload.summary,
        description: payload.description,
        location: payload.location,
        start: payload.start.dateTime,
        end: payload.end.dateTime,
        attendees: payload.attendees.map((a) => a.email.toLowerCase()).sort(),
      })
    )
    .digest('hex');

  return {
    payload,
    gDate,
    startHM: startHMS.slice(0, 5),
    endHM: endHMS.slice(0, 5),
    hash,
  };
}

function normalizeTitleForDedup(raw: string | null | undefined, stripStatusPrefix: boolean): string {
  let s = String(raw || '')
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  if (stripStatusPrefix) {
    s = s.replace(/^\s*(?:\[(?:ยกเลิก|เลื่อน)\]\s*)+/i, '');
  }
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

function extractBangkokDateAndHM(timeObj?: GcalEventTime): { date: string | null; hm: string | null } {
  if (!timeObj) return { date: null, hm: null };
  if (timeObj.date) {
    return { date: timeObj.date.slice(0, 10), hm: null };
  }
  if (timeObj.dateTime) {
    const dt = new Date(timeObj.dateTime);
    if (Number.isNaN(dt.getTime())) {
      const m = timeObj.dateTime.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
      return { date: m ? m[1] : null, hm: m ? m[2] : null };
    }
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const y = get('year');
    const mo = get('month');
    const da = get('day');
    let hr = get('hour');
    const mi = get('minute');
    if (hr === '24') hr = '00';
    return { date: `${y}-${mo}-${da}`, hm: `${hr}:${mi}` };
  }
  return { date: null, hm: null };
}

function hmToMinutes(hm: string | null): number | null {
  if (!hm) return null;
  const m = hm.match(/^(\d{2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function isGoogleEventUpToDate(gItem: GcalEventResource, built: BuiltEventPayload): boolean {
  const { payload, gDate, startHM, endHM } = built;
  if ((gItem.summary || '').trim() !== payload.summary.trim()) return false;
  if ((gItem.description || '').trim() !== payload.description.trim()) return false;
  if ((gItem.location || '').trim() !== payload.location.trim()) return false;
  const priv = gItem.extendedProperties?.private;
  if (!priv?.mysql_id && priv?.dpmpryEventId !== String(payload.extendedProperties.private.dpmpryEventId)) {
    return false;
  }

  const gStart = extractBangkokDateAndHM(gItem.start);
  const gEnd = extractBangkokDateAndHM(gItem.end);
  if (gStart.date !== gDate || gStart.hm !== startHM) return false;
  if (gEnd.date !== gDate || gEnd.hm !== endHM) return false;

  const gEmails = new Set((gItem.attendees || []).map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean));
  const pEmails = new Set(payload.attendees.map((a) => a.email.toLowerCase()));
  for (const em of pEmails) {
    if (!gEmails.has(em)) return false;
  }
  return true;
}

function computeGoogleEventChanges(
  prevItem: GcalEventResource | undefined,
  built: BuiltEventPayload
): SyncActivityFieldChange[] {
  if (!prevItem) return [];
  const changes: SyncActivityFieldChange[] = [];
  const emptyText = '— (ว่าง)';
  const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

  const oldSummary = norm(prevItem.summary);
  const newSummary = norm(built.payload.summary);
  if (oldSummary !== newSummary) {
    changes.push({
      field: 'summary',
      label: 'หัวข้อกิจกรรม (GCal)',
      before: oldSummary || emptyText,
      after: newSummary || emptyText,
    });
  }

  const gStart = extractBangkokDateAndHM(prevItem.start);
  const gEnd = extractBangkokDateAndHM(prevItem.end);
  const oldDate = gStart.date || '';
  if (oldDate !== built.gDate) {
    changes.push({
      field: 'date',
      label: 'วันที่บน Google Calendar',
      before: oldDate ? (formatThaiShortDate(oldDate) || oldDate) : emptyText,
      after: formatThaiShortDate(built.gDate) || built.gDate,
    });
  }

  const oldTime = gStart.hm ? (gEnd.hm ? `${gStart.hm}–${gEnd.hm} น.` : `${gStart.hm} น.`) : emptyText;
  const newTime = `${built.startHM}–${built.endHM} น.`;
  if (oldTime !== newTime) {
    changes.push({
      field: 'time',
      label: 'เวลาบน Google Calendar',
      before: oldTime,
      after: newTime,
    });
  }

  const oldLoc = norm(prevItem.location);
  const newLoc = norm(built.payload.location);
  if (oldLoc !== newLoc) {
    changes.push({
      field: 'location',
      label: 'สถานที่',
      before: oldLoc || emptyText,
      after: newLoc || emptyText,
    });
  }

  const oldDesc = norm(prevItem.description);
  const newDesc = norm(built.payload.description);
  if (oldDesc !== newDesc) {
    changes.push({
      field: 'description',
      label: 'รายละเอียด / ผู้รับผิดชอบ',
      before: oldDesc || emptyText,
      after: newDesc || emptyText,
    });
  }

  const oldEmails = Array.from(
    new Set((prevItem.attendees || []).map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean))
  ).sort();
  const newEmails = Array.from(
    new Set(built.payload.attendees.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean))
  ).sort();
  if (oldEmails.join(', ') !== newEmails.join(', ')) {
    changes.push({
      field: 'attendees',
      label: 'อีเมลผู้เข้าร่วม (GCal)',
      before: oldEmails.join(', ') || emptyText,
      after: newEmails.join(', ') || emptyText,
    });
  }

  return changes;
}

function buildIndexFromItems(items: GcalEventResource[]): GcalEventIndex {
  const byId = new Map<string, GcalEventResource>();
  const byAppEventId = new Map<string, GcalEventResource[]>();
  const byDate = new Map<string, GcalEventResource[]>();

  for (const item of items) {
    if (!item || !item.id || item.status === 'cancelled') continue;
    byId.set(item.id, item);

    const appId = item.extendedProperties?.private?.dpmpryEventId;
    if (appId) {
      if (!byAppEventId.has(appId)) byAppEventId.set(appId, []);
      byAppEventId.get(appId)!.push(item);
    }

    const { date } = extractBangkokDateAndHM(item.start);
    if (date) {
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date)!.push(item);
    }
  }

  return { items, byId, byAppEventId, byDate };
}

async function fetchGoogleEventsList(
  accessToken: string,
  calendarId: string,
  paramsObj: Record<string, string>
): Promise<{ ok: boolean; items: GcalEventResource[]; error?: string }> {
  const allItems: GcalEventResource[] = [];
  let pageToken = '';

  for (let page = 0; page < 40; page++) {
    const qs = new URLSearchParams({
      maxResults: '250',
      showDeleted: 'false',
      singleEvents: 'false',
      ...paramsObj,
      ...(pageToken ? { pageToken } : {}),
    });
    const res = await gcalApiRequest<{ items?: GcalEventResource[]; nextPageToken?: string }>(
      'GET',
      `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${qs.toString()}`,
      accessToken
    );
    if (res.status < 200 || res.status >= 300 || !res.data) {
      return {
        ok: false,
        items: allItems,
        error: res.errorMessage || `HTTP ${res.status}`,
      };
    }
    if (Array.isArray(res.data.items)) {
      for (const item of res.data.items) {
        if (paramsObj.showDeleted === 'true' || item.status !== 'cancelled') {
          allItems.push(item);
        }
      }
    }
    if (!res.data.nextPageToken) break;
    pageToken = res.data.nextPageToken;
  }

  return { ok: true, items: allItems };
}

function buildActiveEventGuard(events: EventItem[]): ActiveEventGuard {
  const activeIds = new Set<string>();
  const activeDateTitleKeys = new Set<string>();
  const activeGoogleIdsToEventId = new Map<string, string>();
  const claimedGoogleIds = new Set<string>();

  for (const ev of events) {
    if (ev.is_deleted || isExcludedFromGoogleCalendar(ev)) continue;
    const idStr = String(ev.id);
    activeIds.add(idStr);
    if (ev.google_calendar_event_id) {
      activeGoogleIdsToEventId.set(String(ev.google_calendar_event_id).trim(), idStr);
    }
    const gDate = toGregorianYMD(ev.date);
    if (gDate) {
      const baseTitle = normalizeTitleForDedup(ev.title, true);
      if (baseTitle) {
        activeDateTitleKeys.add(`${gDate}|${baseTitle}`);
      }
    }
  }

  return { activeIds, activeDateTitleKeys, activeGoogleIdsToEventId, claimedGoogleIds };
}

function findMatchingGoogleEventInIndex(
  ev: EventItem,
  built: BuiltEventPayload,
  index: GcalEventIndex,
  guard?: ActiveEventGuard
): { match: GcalEventResource | null; extraAppDuplicates: GcalEventResource[] } {
  const eventIdStr = String(ev.id);

  // 1. Exact match by privateExtendedProperty dpmpryEventId
  const tagged = (index.byAppEventId.get(eventIdStr) || []).filter(
    (it) => it.status !== 'cancelled' && !guard?.claimedGoogleIds.has(it.id)
  );
  if (tagged.length > 0) {
    const preferred =
      (ev.google_calendar_event_id ? tagged.find((t) => t.id === ev.google_calendar_event_id) : undefined) || tagged[0];
    const extras = tagged.filter(
      (t) =>
        t.id !== preferred.id &&
        t.extendedProperties?.private?.dpmprySource === 'dpmpry_schedule' &&
        !guard?.claimedGoogleIds.has(t.id)
    );
    return { match: preferred, extraAppDuplicates: extras };
  }

  // 2. Match by existing google_calendar_event_id if present in index and not owned by another active event
  if (ev.google_calendar_event_id) {
    const byExistingId = index.byId.get(ev.google_calendar_event_id);
    if (byExistingId && byExistingId.status !== 'cancelled' && !guard?.claimedGoogleIds.has(byExistingId.id)) {
      const gAppId = byExistingId.extendedProperties?.private?.dpmpryEventId || '';
      const ownerOfExisting = guard?.activeGoogleIdsToEventId.get(byExistingId.id);
      const belongsToOtherActive =
        (gAppId && gAppId !== eventIdStr && guard?.activeIds.has(gAppId)) ||
        (ownerOfExisting && ownerOfExisting !== eventIdStr);
      if (!belongsToOtherActive) {
        return { match: byExistingId, extraAppDuplicates: [] };
      }
    }
  }

  // 3. Content deduplication match on the same Bangkok date
  const sameDayItems = index.byDate.get(built.gDate) || [];
  if (sameDayItems.length === 0) {
    return { match: null, extraAppDuplicates: [] };
  }

  const evNormFull = normalizeTitleForDedup(built.payload.summary, false);
  const evNormBase = normalizeTitleForDedup(ev.title, true);
  const evStartMin = hmToMinutes(built.startHM);
  const evLoc = (ev.location || '').trim().toLowerCase();

  const candidates = sameDayItems.filter((gItem) => {
    if (gItem.status === 'cancelled') return false;
    if (guard?.claimedGoogleIds.has(gItem.id)) return false;

    const gAppId = gItem.extendedProperties?.private?.dpmpryEventId || '';
    if (gAppId && gAppId !== eventIdStr && guard?.activeIds.has(gAppId)) {
      return false;
    }
    const ownerOfId = guard?.activeGoogleIdsToEventId.get(gItem.id);
    if (ownerOfId && ownerOfId !== eventIdStr) {
      return false;
    }

    const gNormFull = normalizeTitleForDedup(gItem.summary, false);
    const gNormBase = normalizeTitleForDedup(gItem.summary, true);
    if (!gNormBase || (gNormFull !== evNormFull && gNormBase !== evNormBase)) {
      return false;
    }

    // Cancelled/postponed events must NEVER delete an untagged calendar copy if an active MySQL event has the same date & title
    if (isExcludedFromGoogleCalendar(ev) && !gAppId && guard?.activeDateTitleKeys.has(`${built.gDate}|${gNormBase}`)) {
      return false;
    }

    const { hm: gHM } = extractBangkokDateAndHM(gItem.start);
    if (gHM === null) return true; // All-day event with exact same title & date
    const gMin = hmToMinutes(gHM);
    if (gMin !== null && evStartMin !== null && Math.abs(gMin - evStartMin) <= 5) {
      return true;
    }
    const gLoc = (gItem.location || '').trim().toLowerCase();
    if (evLoc && gLoc && evLoc === gLoc) {
      return true;
    }
    return false;
  });

  if (candidates.length === 0) {
    return { match: null, extraAppDuplicates: [] };
  }

  // Prefer one already tagged with dpmpryEventId === eventIdStr, or untagged, or earliest created
  const preferred =
    candidates.find((c) => c.extendedProperties?.private?.dpmpryEventId === eventIdStr) ||
    candidates.find((c) => !c.extendedProperties?.private?.dpmpryEventId) ||
    candidates[0];

  const extraAppDuplicates = candidates.filter(
    (c) =>
      c.id !== preferred.id &&
      c.extendedProperties?.private?.dpmprySource === 'dpmpry_schedule' &&
      c.extendedProperties?.private?.dpmpryEventId === eventIdStr
  );

  return { match: preferred, extraAppDuplicates };
}

function findDuplicateGoogleEventForSkip(
  ev: EventItem,
  built: BuiltEventPayload,
  index: GcalEventIndex
): GcalEventResource | null {
  const sameDayItems = index.byDate.get(built.gDate) || [];
  if (sameDayItems.length === 0) return null;

  const eventIdStr = String(ev.id);
  const evNormFull = normalizeTitleForDedup(built.payload.summary, false);
  const evNormBase = normalizeTitleForDedup(ev.title, true);
  const evStartMin = hmToMinutes(built.startHM);
  const evLoc = (ev.location || '').replace(/\s+/g, ' ').trim().toLowerCase();

  for (const gItem of sameDayItems) {
    if (!gItem || gItem.status === 'cancelled') continue;
    // Do not treat this event's own already-tagged Google Calendar item as an external duplicate
    const gAppId = gItem.extendedProperties?.private?.dpmpryEventId || '';
    if (gAppId && gAppId === eventIdStr) continue;
    if (ev.google_calendar_event_id && gItem.id === ev.google_calendar_event_id) continue;

    const gNormFull = normalizeTitleForDedup(gItem.summary, false);
    const gNormBase = normalizeTitleForDedup(gItem.summary, true);
    if (!gNormBase || (gNormFull !== evNormFull && gNormBase !== evNormBase)) {
      continue;
    }

    const { hm: gHM } = extractBangkokDateAndHM(gItem.start);
    if (gHM === null) return gItem; // All-day event with same date & identical title
    const gMin = hmToMinutes(gHM);
    if (gMin !== null && evStartMin !== null && Math.abs(gMin - evStartMin) <= 15) {
      return gItem;
    }
    const gLoc = (gItem.location || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (evLoc && gLoc && evLoc === gLoc) {
      return gItem;
    }
    if (gNormFull === evNormFull) {
      return gItem;
    }
  }
  return null;
}

async function fetchSingleEventLookupIndex(
  accessToken: string,
  calendarId: string,
  ev: EventItem,
  gDate: string
): Promise<GcalEventIndex> {
  const [byPropRes, byDayRes] = await Promise.all([
    fetchGoogleEventsList(accessToken, calendarId, {
      privateExtendedProperty: `dpmpryEventId=${ev.id}`,
    }),
    fetchGoogleEventsList(accessToken, calendarId, {
      timeMin: `${gDate}T00:00:00+07:00`,
      timeMax: `${gDate}T23:59:59+07:00`,
    }),
  ]);

  const mergedMap = new Map<string, GcalEventResource>();
  for (const item of [...byPropRes.items, ...byDayRes.items]) {
    if (item && item.id && item.status !== 'cancelled') {
      mergedMap.set(item.id, item);
    }
  }
  return buildIndexFromItems(Array.from(mergedMap.values()));
}

async function writeGoogleEventWithAttendeeFallback(
  method: 'POST' | 'PUT',
  calendarId: string,
  accessToken: string,
  payload: GcalPayload,
  googleEventId?: string,
  ev?: Pick<EventItem, 'status' | 'title' | 'is_deleted'> | null
): Promise<{ status: number; data: GcalEventResource | null; raw: string; errorMessage?: string }> {
  if (isExcludedFromGoogleCalendar(ev) || hasPostponedOrCancelledTag(payload?.summary)) {
    return {
      status: 403,
      data: null,
      raw: 'blocked_excluded_event',
      errorMessage: 'Blocked writing postponed/cancelled event to Google Calendar',
    };
  }
  const basePath = `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
  const path = method === 'PUT' && googleEventId ? `${basePath}/${encodeURIComponent(googleEventId)}` : basePath;

  let res = await gcalApiRequest<GcalEventResource>(method, path, accessToken, payload);
  if (
    res.status === 400 &&
    payload.attendees.length > 0 &&
    /attendee|invalid|forbidden/i.test(res.errorMessage || res.raw || '')
  ) {
    const fallbackPayload: GcalPayload = { ...payload, attendees: [] };
    res = await gcalApiRequest<GcalEventResource>(method, path, accessToken, fallbackPayload);
  }
  return res;
}

async function cleanupDuplicateAppEvents(
  accessToken: string,
  calendarId: string,
  duplicates: GcalEventResource[],
  index?: GcalEventIndex
): Promise<number> {
  let deleted = 0;
  for (const dup of duplicates) {
    const delRes = await gcalApiRequest(
      'DELETE',
      `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(dup.id)}`,
      accessToken
    );
    if (delRes.status === 204 || delRes.status === 200 || delRes.status === 410) {
      deleted++;
      if (index) {
        index.byId.delete(dup.id);
      }
    }
  }
  return deleted;
}

async function syncSingleEventCore(
  ev: EventItem,
  options: {
    actorName?: string;
    accessToken?: string;
    calendarId?: string;
    index?: GcalEventIndex;
    guard?: ActiveEventGuard;
    suppressSkippedLog?: boolean;
    suppressNoopLog?: boolean;
    forceLogDuplicate?: boolean;
    eventChanges?: SyncActivityFieldChange[];
    dryRun?: boolean;
  } = {}
): Promise<'created' | 'updated' | 'linked' | 'duplicate_skipped' | 'deleted' | 'skipped' | 'failed'> {
  const actor = options.actorName || ev.updated_by || ev.created_by || null;
  const eventTitle = ev.title || `วาระงาน #${ev.id}`;
  if (ev.is_deleted) return 'skipped';
  const settings = store.getData().integration_settings;
  const guard = options.guard || buildActiveEventGuard(store.getData().events || []);

  if (settings && settings.gcal_feed_enabled === false) {
    if (!options.suppressSkippedLog) {
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: isExcludedFromGoogleCalendar(ev) ? 'delete' : ev.google_calendar_event_id ? 'update' : 'create',
        status: 'skipped',
        entity_type: 'event',
        entity_id: ev.id,
        title: eventTitle,
        detail: 'ข้ามการซิงค์ (ปิดใช้งาน Google Calendar Sync ชั่วคราว)',
        google_event_id: ev.google_calendar_event_id || null,
        actor_name: actor,
      });
    }
    return 'skipped';
  }

  const mandatoryAttendee = settings?.gcal_mandatory_attendee || 'natthawut.dpmpry@gmail.com';
  const built = buildEventPayload(ev, mandatoryAttendee);

  // If the event is cancelled ('ยกเลิก') or postponed ('เลื่อน'), delete ONLY its own Google Calendar copy (never an active event's copy)
  if (isExcludedFromGoogleCalendar(ev)) {
    const statusActionLabel = isPostponedEvent(ev) ? 'เลื่อน' : 'ยกเลิก';
    let accessToken = options.accessToken || null;
    if (!accessToken) {
      const tokenRes = await getAccessToken();
      accessToken = tokenRes.token;
      if (!accessToken) {
        const isMissing = tokenRes.error === 'missing_credentials';
        if (!options.suppressSkippedLog || !isMissing) {
          store.recordSyncActivity({
            channel: 'google_calendar',
            operation: 'delete',
            status: isMissing ? 'skipped' : 'failed',
            entity_type: 'event',
            entity_id: ev.id,
            title: eventTitle,
            detail: isMissing
              ? 'ยังไม่ได้ตั้งค่า Google API Secrets (.env)'
              : `ขอ Access Token ไม่สำเร็จ (${tokenRes.error || 'token_error'})`,
            google_event_id: ev.google_calendar_event_id || null,
            actor_name: actor,
          });
        }
        return isMissing ? 'skipped' : 'failed';
      }
    }

    const calendarId = options.calendarId || getTargetCalendarId();
    const existingId = ev.google_calendar_event_id ? String(ev.google_calendar_event_id).trim() : '';

    try {
      let lookupIndex = options.index;
      if (!lookupIndex) {
        if (built) {
          lookupIndex = await fetchSingleEventLookupIndex(accessToken, calendarId, ev, built.gDate);
        } else {
          const taggedRes = await fetchGoogleEventsList(accessToken, calendarId, {
            privateExtendedProperty: `dpmpryEventId=${ev.id}`,
          });
          lookupIndex = buildIndexFromItems(taggedRes.items);
        }
      }

      const idsToDelete = new Set<string>();
      const canDeleteExistingId = (gid: string): boolean => {
        if (!gid) return false;
        if (guard.claimedGoogleIds.has(gid)) return false;
        const ownerByMap = guard.activeGoogleIdsToEventId.get(gid);
        if (ownerByMap && ownerByMap !== String(ev.id)) return false;
        const idxItem = lookupIndex?.byId.get(gid);
        const itemAppId = idxItem?.extendedProperties?.private?.dpmpryEventId || '';
        if (itemAppId && itemAppId !== String(ev.id) && guard.activeIds.has(itemAppId)) {
          return false;
        }
        return true;
      };

      if (existingId && (!options.index || options.index.byId.has(existingId)) && canDeleteExistingId(existingId)) {
        idsToDelete.add(existingId);
      }
      for (const taggedItem of lookupIndex.byAppEventId.get(String(ev.id)) || []) {
        if (taggedItem.id && taggedItem.status !== 'cancelled' && canDeleteExistingId(taggedItem.id)) {
          idsToDelete.add(taggedItem.id);
        }
      }
      if (built) {
        const { match, extraAppDuplicates } = findMatchingGoogleEventInIndex(ev, built, lookupIndex, guard);
        if (match?.id && canDeleteExistingId(match.id)) idsToDelete.add(match.id);
        for (const dup of extraAppDuplicates) {
          if (dup.id && canDeleteExistingId(dup.id)) idsToDelete.add(dup.id);
        }
      }

      if (idsToDelete.size === 0) {
        lastSyncedHashByEventId.delete(ev.id);
        failedCooldownUntil.delete(ev.id);
        if (!options.dryRun && (ev.google_calendar_event_id || ev.synced === 1)) {
          ev.google_calendar_event_id = null;
          ev.synced = 0;
          await store.syncEventGoogleCalendarLink(ev);
        }
        if (!options.dryRun && !options.suppressSkippedLog && !options.suppressNoopLog) {
          store.recordSyncActivity({
            channel: 'google_calendar',
            operation: 'delete',
            status: 'skipped',
            entity_type: 'event',
            entity_id: ev.id,
            title: eventTitle,
            detail: `${statusActionLabel}วาระงานแล้ว (ไม่พบกิจกรรมค้างอยู่ใน Google Calendar)`,
            actor_name: actor,
          });
        }
        return 'skipped';
      }

      if (options.dryRun) {
        console.log(`[DRY-RUN] Would delete ${isPostponedEvent(ev) ? 'postponed' : 'cancelled'} GCal event(s) for #${ev.id}: ${Array.from(idsToDelete).join(', ')}`);
        return 'deleted';
      }

      let removedCount = 0;
      let lastErrStatus = 0;
      let lastErrMsg = '';
      for (const gid of idsToDelete) {
        const delRes = await gcalApiRequest(
          'DELETE',
          `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(gid)}`,
          accessToken
        );
        if (delRes.status === 204 || delRes.status === 200 || delRes.status === 404 || delRes.status === 410) {
          removedCount++;
          guard.claimedGoogleIds.add(gid);
          if (options.index) {
            options.index.items = options.index.items.filter((item) => item.id !== gid);
            options.index.byId.delete(gid);
            const appList = options.index.byAppEventId.get(String(ev.id));
            if (appList) {
              options.index.byAppEventId.set(
                String(ev.id),
                appList.filter((item) => item.id !== gid)
              );
            }
            if (built?.gDate) {
              const dateList = options.index.byDate.get(built.gDate);
              if (dateList) {
                options.index.byDate.set(
                  built.gDate,
                  dateList.filter((item) => item.id !== gid)
                );
              }
            }
          }
        } else {
          lastErrStatus = delRes.status;
          lastErrMsg = delRes.errorMessage || '';
        }
      }

      if (lastErrStatus === 0 && removedCount > 0) {
        ev.google_calendar_event_id = null;
        ev.synced = 0;
        lastSyncedHashByEventId.delete(ev.id);
        failedCooldownUntil.delete(ev.id);
        await store.syncEventGoogleCalendarLink(ev);
        store.recordSyncActivity({
          channel: 'google_calendar',
          operation: 'delete',
          status: 'success',
          entity_type: 'event',
          entity_id: ev.id,
          title: eventTitle,
          detail: `ลบวาระงานที่${statusActionLabel}ออกจาก Google Calendar สำเร็จ`,
          google_event_id: existingId || Array.from(idsToDelete)[0],
          actor_name: actor,
        });
        console.log(`[Google Calendar] Deleted ${isPostponedEvent(ev) ? 'postponed' : 'cancelled'} event: ${eventTitle} (${Array.from(idsToDelete).join(', ')})`);
        return 'deleted';
      }

      failedCooldownUntil.set(ev.id, Date.now() + 5 * 60 * 1000);
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'delete',
        status: 'failed',
        entity_type: 'event',
        entity_id: ev.id,
        title: eventTitle,
        detail: `ลบวาระงานที่${statusActionLabel}ออกจาก Google Calendar ไม่สำเร็จ (HTTP ${lastErrStatus || 'ERR'}${lastErrMsg ? `: ${lastErrMsg}` : ''})`,
        google_event_id: existingId || null,
        actor_name: actor,
      });
      return 'failed';
    } catch (err) {
      failedCooldownUntil.set(ev.id, Date.now() + 5 * 60 * 1000);
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'delete',
        status: 'failed',
        entity_type: 'event',
        entity_id: ev.id,
        title: eventTitle,
        detail: `เกิดข้อผิดพลาดในการลบวาระงานที่${statusActionLabel}: ${err instanceof Error ? err.message : String(err)}`,
        google_event_id: existingId || null,
        actor_name: actor,
      });
      return 'failed';
    }
  }

  if (isExcludedFromGoogleCalendar(ev)) {
    return 'skipped';
  }

  if (!built) {
    if (!options.suppressSkippedLog) {
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: ev.google_calendar_event_id ? 'update' : 'create',
        status: 'skipped',
        entity_type: 'event',
        entity_id: ev.id,
        title: eventTitle,
        detail: 'ข้ามการซิงค์ (วาระงานยังไม่ได้ระบุวันที่หรือรูปแบบวันที่ไม่ถูกต้อง)',
        google_event_id: ev.google_calendar_event_id || null,
        actor_name: actor,
      });
    }
    return 'skipped';
  }

  let accessToken = options.accessToken || null;
  if (!accessToken) {
    const tokenRes = await getAccessToken();
    accessToken = tokenRes.token;
    if (!accessToken) {
      const isMissing = tokenRes.error === 'missing_credentials';
      if (!options.suppressSkippedLog || !isMissing) {
        store.recordSyncActivity({
          channel: 'google_calendar',
          operation: ev.google_calendar_event_id ? 'update' : 'create',
          status: isMissing ? 'skipped' : 'failed',
          entity_type: 'event',
          entity_id: ev.id,
          title: eventTitle,
          detail: isMissing
            ? 'ยังไม่ได้ตั้งค่า Google API Secrets (.env)'
            : `ขอ Access Token ไม่สำเร็จ (${tokenRes.error || 'token_error'})`,
          google_event_id: ev.google_calendar_event_id || null,
          actor_name: actor,
        });
      }
      return isMissing ? 'skipped' : 'failed';
    }
  }

  const calendarId = options.calendarId || getTargetCalendarId();
  let existingEventId = ev.google_calendar_event_id ? String(ev.google_calendar_event_id).trim() : '';

  try {
    // If existingEventId is NOT in options.index.byId, check if another copy already matches on Google Calendar.
    // Otherwise keep existingEventId so PUT with status='confirmed' can restore it directly from Google Calendar Trash if it was deleted!
    if (existingEventId && options.index && !options.index.byId.has(existingEventId)) {
      const { match: existingAltMatch } = findMatchingGoogleEventInIndex(ev, built, options.index, guard);
      if (existingAltMatch) {
        existingEventId = '';
        ev.google_calendar_event_id = null;
      }
    }

    // Try direct PUT if we have an existingEventId
    if (existingEventId) {
      let indexedItem = options.index?.byId.get(existingEventId);
      if (indexedItem && isGoogleEventUpToDate(indexedItem, built)) {
        lastSyncedHashByEventId.set(ev.id, built.hash);
        failedCooldownUntil.delete(ev.id);
        if (ev.synced !== 1) {
          ev.synced = 1;
          await store.syncEventGoogleCalendarLink(ev);
        }
        return 'linked';
      }

      if (!indexedItem && (!options.eventChanges || options.eventChanges.length === 0)) {
        const preRes = await gcalApiRequest<GcalEventResource>(
          'GET',
          `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(existingEventId)}`,
          accessToken
        );
        if (preRes.status === 200 && preRes.data && preRes.data.status !== 'cancelled') {
          indexedItem = preRes.data;
        }
      }

      const gcalChanges = computeGoogleEventChanges(indexedItem, built);
      const mergedChanges: SyncActivityFieldChange[] = [];
      const seenFields = new Set<string>();
      for (const ch of options.eventChanges || []) {
        mergedChanges.push(ch);
        seenFields.add(ch.field);
      }
      for (const gch of gcalChanges) {
        const mappedField = gch.field === 'summary' ? 'title' : gch.field;
        if (!seenFields.has(gch.field) && !seenFields.has(mappedField)) {
          mergedChanges.push(gch);
          seenFields.add(gch.field);
        }
      }

      const putRes = await writeGoogleEventWithAttendeeFallback('PUT', calendarId, accessToken, built.payload, existingEventId, ev);
      if ((putRes.status === 200 || putRes.status === 201) && putRes.data?.id) {
        const wasRestored = Boolean(options.index && !options.index.byId.has(existingEventId));
        ev.google_calendar_event_id = putRes.data.id;
        ev.synced = 1;
        lastSyncedHashByEventId.set(ev.id, built.hash);
        failedCooldownUntil.delete(ev.id);
        duplicateSkippedEventIds.delete(ev.id);
        loggedDuplicateByEventId.delete(ev.id);
        if (options.index) {
          options.index.byId.set(putRes.data.id, putRes.data);
          const appIdStr = String(ev.id);
          if (!options.index.byAppEventId.has(appIdStr)) options.index.byAppEventId.set(appIdStr, []);
          if (!options.index.byAppEventId.get(appIdStr)!.some((it) => it.id === putRes.data!.id)) {
            options.index.byAppEventId.get(appIdStr)!.push(putRes.data);
          }
          if (!options.index.byDate.has(built.gDate)) options.index.byDate.set(built.gDate, []);
          if (!options.index.byDate.get(built.gDate)!.some((it) => it.id === putRes.data!.id)) {
            options.index.byDate.get(built.gDate)!.push(putRes.data);
          }
        }
        await store.syncEventGoogleCalendarLink(ev);
        const baseDetail = wasRestored
          ? 'กู้คืนกิจกรรมจากถังขยะ Google Calendar สำเร็จ'
          : 'แก้ไขกิจกรรมบน Google Calendar สำเร็จ';
        const finalChanges = !wasRestored && mergedChanges.length > 0 ? mergedChanges : undefined;
        store.recordSyncActivity({
          channel: 'google_calendar',
          operation: wasRestored ? 'create' : 'update',
          status: 'success',
          entity_type: 'event',
          entity_id: ev.id,
          title: eventTitle,
          detail: `${baseDetail}${finalChanges ? formatChangeSummarySuffix(finalChanges) : ''}`,
          google_event_id: putRes.data.id,
          actor_name: actor,
          meta: finalChanges ? { changes: finalChanges } : undefined,
        });
        return wasRestored ? 'created' : 'updated';
      }

      if (putRes.status !== 404 && putRes.status !== 410) {
        if (putRes.status === 403) {
          console.warn(`[Google Calendar] Update got 403 Forbidden for event #${ev.id} (ID: ${existingEventId}) — unlinking stale ID to recover/recreate`);
          ev.google_calendar_event_id = null;
        } else {
          failedCooldownUntil.set(ev.id, Date.now() + 5 * 60 * 1000);
          console.warn(`[Google Calendar] Update failed (${putRes.status}):`, putRes.errorMessage || putRes.raw);
          store.recordSyncActivity({
            channel: 'google_calendar',
            operation: 'update',
            status: 'failed',
            entity_type: 'event',
            entity_id: ev.id,
            title: eventTitle,
            detail: `แก้ไขบน Google Calendar ไม่สำเร็จ (HTTP ${putRes.status || 'ERR'}${putRes.errorMessage ? `: ${putRes.errorMessage}` : ''})`,
            google_event_id: existingEventId,
            actor_name: actor,
          });
          return 'failed';
        }
      } else {
        // 404 or 410: Event no longer exists under that ID -> fall through to dedup lookup & re-create
        ev.google_calendar_event_id = null;
      }
    }

    // Deduplication lookup on Google Calendar BEFORE creating/overwriting any event
    const lookupIndex = options.index || (await fetchSingleEventLookupIndex(accessToken, calendarId, ev, built.gDate));

    // Check if an identical event ALREADY exists in Google Calendar
    const { match, extraAppDuplicates } = findMatchingGoogleEventInIndex(ev, built, lookupIndex, guard);
    const existingDuplicate = match ? null : findDuplicateGoogleEventForSkip(ev, built, lookupIndex);

    if (extraAppDuplicates.length > 0 && !options.dryRun) {
      await cleanupDuplicateAppEvents(accessToken, calendarId, extraAppDuplicates, lookupIndex);
    }

    const matchedEvent = match || existingDuplicate;

    // Case B: gcal_id empty or not in GCal, but title + start time matches an event in GCal
    // -> DO NOT duplicate
    // -> Update gcal_id in MySQL to the matched event's ID
    if (matchedEvent) {
      ev.google_calendar_event_id = matchedEvent.id;
      ev.synced = 1;
      lastSyncedHashByEventId.set(ev.id, built.hash);
      failedCooldownUntil.delete(ev.id);
      duplicateSkippedEventIds.delete(ev.id);
      loggedDuplicateByEventId.delete(ev.id);

      if (guard) {
        guard.claimedGoogleIds.add(matchedEvent.id);
      }

      if (options.dryRun) {
        console.log(`[DRY-RUN] Case B: Would link MySQL event #${ev.id} ("${ev.title}") to existing GCal event ${matchedEvent.id}`);
        return 'linked';
      }

      if (isGoogleEventUpToDate(matchedEvent, built)) {
        await store.syncEventGoogleCalendarLink(ev);
        if (!options.suppressNoopLog) {
          store.recordSyncActivity({
            channel: 'google_calendar',
            operation: 'sync',
            status: 'success',
            entity_type: 'event',
            entity_id: ev.id,
            title: eventTitle,
            detail: 'พบกิจกรรมที่ชื่อและเวลาตรงกันใน Google Calendar — บันทึก gcal_id และเชื่อมโยงโดยไม่สร้างซ้ำ',
            google_event_id: matchedEvent.id,
            actor_name: actor,
          });
        }
        return 'linked';
      }

      const updRes = await writeGoogleEventWithAttendeeFallback('PUT', calendarId, accessToken, built.payload, matchedEvent.id, ev);
      if ((updRes.status === 200 || updRes.status === 201) && updRes.data?.id) {
        ev.google_calendar_event_id = updRes.data.id;
        ev.synced = 1;
        if (options.index) {
          options.index.byId.set(updRes.data.id, updRes.data);
        }
        await store.syncEventGoogleCalendarLink(ev);
        store.recordSyncActivity({
          channel: 'google_calendar',
          operation: 'update',
          status: 'success',
          entity_type: 'event',
          entity_id: ev.id,
          title: eventTitle,
          detail: 'เชื่อมโยงและอัปเดตกิจกรรมเดิมใน Google Calendar สำเร็จ (ไม่สร้างซ้ำ)',
          google_event_id: updRes.data.id,
          actor_name: actor,
        });
        return 'updated';
      }

      // Even if PUT failed transiently, persist link so we don't duplicate later
      await store.syncEventGoogleCalendarLink(ev);
      failedCooldownUntil.set(ev.id, Date.now() + 5 * 60 * 1000);
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'update',
        status: 'failed',
        entity_type: 'event',
        entity_id: ev.id,
        title: eventTitle,
        detail: `พบกิจกรรมเดิมแต่แก้ไขไม่สำเร็จ (HTTP ${updRes.status || 'ERR'}${updRes.errorMessage ? `: ${updRes.errorMessage}` : ''})`,
        google_event_id: matchedEvent.id,
        actor_name: actor,
      });
      return 'failed';
    }

    // Case C: No matching event exists in Google Calendar -> Create new event
    if (options.dryRun) {
      console.log(`[DRY-RUN] Case C: Would create new GCal event for MySQL event #${ev.id} ("${ev.title}")`);
      return 'created';
    }
    const createRes = await writeGoogleEventWithAttendeeFallback('POST', calendarId, accessToken, built.payload, undefined, ev);
    if ((createRes.status === 200 || createRes.status === 201) && createRes.data?.id) {
      ev.google_calendar_event_id = createRes.data.id;
      ev.synced = 1;
      lastSyncedHashByEventId.set(ev.id, built.hash);
      failedCooldownUntil.delete(ev.id);
      if (options.index) {
        options.index.byId.set(createRes.data.id, createRes.data);
        const appIdStr = String(ev.id);
        if (!options.index.byAppEventId.has(appIdStr)) options.index.byAppEventId.set(appIdStr, []);
        options.index.byAppEventId.get(appIdStr)!.push(createRes.data);
        if (!options.index.byDate.has(built.gDate)) options.index.byDate.set(built.gDate, []);
        options.index.byDate.get(built.gDate)!.push(createRes.data);
      }
      await store.syncEventGoogleCalendarLink(ev);
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'create',
        status: 'success',
        entity_type: 'event',
        entity_id: ev.id,
        title: eventTitle,
        detail: 'เพิ่มกิจกรรมลง Google Calendar สำเร็จ',
        google_event_id: createRes.data.id,
        actor_name: actor,
      });
      console.log(`[Google Calendar] Created event: ${ev.title} (ID: ${createRes.data.id})`);
      return 'created';
    }

    failedCooldownUntil.set(ev.id, Date.now() + 5 * 60 * 1000);
    console.warn(`[Google Calendar] Insert failed (${createRes.status}):`, createRes.errorMessage || createRes.raw);
    store.recordSyncActivity({
      channel: 'google_calendar',
      operation: 'create',
      status: 'failed',
      entity_type: 'event',
      entity_id: ev.id,
      title: eventTitle,
      detail: `เพิ่มลง Google Calendar ไม่สำเร็จ (HTTP ${createRes.status || 'ERR'}${createRes.errorMessage ? `: ${createRes.errorMessage}` : ''})`,
      actor_name: actor,
    });
    return 'failed';
  } catch (err) {
    failedCooldownUntil.set(ev.id, Date.now() + 5 * 60 * 1000);
    console.warn('[Google Calendar] Realtime sync error:', err);
    store.recordSyncActivity({
      channel: 'google_calendar',
      operation: existingEventId ? 'update' : 'create',
      status: 'failed',
      entity_type: 'event',
      entity_id: ev.id,
      title: eventTitle,
      detail: `เกิดข้อผิดพลาดในการซิงค์: ${err instanceof Error ? err.message : String(err)}`,
      google_event_id: existingEventId || null,
      actor_name: actor,
    });
    return 'failed';
  }
}

export async function syncEventToGoogleCalendar(
  ev: EventItem,
  actorName?: string,
  eventChanges?: SyncActivityFieldChange[]
): Promise<void> {
  clearEventSyncCooldown(ev.id);

  const prevInFlight = inFlightEventSyncs.get(ev.id);
  const runPromise = (prevInFlight ? prevInFlight.catch(() => undefined) : Promise.resolve()).then(async () => {
    await syncSingleEventCore(ev, { actorName, eventChanges });
  });

  inFlightEventSyncs.set(ev.id, runPromise);
  try {
    await runPromise;
  } finally {
    if (inFlightEventSyncs.get(ev.id) === runPromise) {
      inFlightEventSyncs.delete(ev.id);
    }
    emitSyncStatusChange('gcal_event');
  }
}

export async function syncAllEventsToGoogleCalendar(options: {
  trigger?: 'startup' | 'mysql_sync' | 'auto_realtime' | 'manual' | 'settings';
  forceReconcile?: boolean;
  actorName?: string;
  dryRun?: boolean;
} = {}): Promise<BatchGoogleCalendarSyncResult> {
  const trigger = options.trigger || 'manual';
  if (batchSyncPromise) {
    return batchSyncPromise;
  }

  batchSyncPromise = (async (): Promise<BatchGoogleCalendarSyncResult> => {
    isBatchSyncRunning = true;
    emitSyncStatusChange('gcal_batch_start');
    const startedMs = Date.now();
    const nowSQL = `${formatYMD(getBangkokNow())} ${getBangkokNow().toTimeString().slice(0, 8)}`;
    const finish = (partial: Omit<BatchGoogleCalendarSyncResult, 'trigger' | 'finishedAt'>): BatchGoogleCalendarSyncResult => {
      const res: BatchGoogleCalendarSyncResult = {
        ...partial,
        trigger,
        finishedAt: nowSQL,
        dryRun: options.dryRun,
      };
      if (!options.dryRun) {
        lastBatchSyncAt = res.finishedAt;
        lastBatchSyncSummary = res.message;
      }
      return res;
    };

    try {
      const data = store.getData();
      const activeEvents = (data.events || []).filter((e) => !e.is_deleted);
      const settings = data.integration_settings;
      const cancelledCount = activeEvents.filter((e) => isCancelledEvent(e)).length;
      const postponedCount = activeEvents.filter((e) => isPostponedEvent(e)).length;
      if (settings && settings.gcal_feed_enabled === false) {
        return finish({
          ok: false,
          message: 'ปิดใช้งาน Google Calendar Sync อยู่ (กรุณาเปิดสวิตช์ก่อนซิงค์)',
          totalEvents: activeEvents.length,
          created: 0,
          updated: 0,
          linked: 0,
          duplicateSkipped: 0,
          cancelledCount,
          postponedCount,
          deleted: 0,
          deduped: 0,
          skipped: activeEvents.length,
          failed: 0,
          alreadySynced: 0,
        });
      }

      const tokenRes = await getAccessToken();
      if (!tokenRes.token) {
        const msg =
          tokenRes.error === 'missing_credentials'
            ? 'ยังไม่ได้ตั้งค่า Google API Secrets (.env)'
            : `ขอ Access Token ไม่สำเร็จ (${tokenRes.error || 'token_error'})`;
        if (trigger === 'manual') {
          store.recordSyncActivity({
            channel: 'google_calendar',
            operation: 'sync',
            status: tokenRes.error === 'missing_credentials' ? 'skipped' : 'failed',
            entity_type: 'system',
            entity_id: null,
            title: 'ซิงค์วาระงานทั้งหมดขึ้น Google Calendar',
            detail: msg,
            actor_name: options.actorName || null,
          });
        }
        return finish({
          ok: false,
          message: msg,
          totalEvents: activeEvents.length,
          created: 0,
          updated: 0,
          linked: 0,
          duplicateSkipped: 0,
          cancelledCount,
          postponedCount,
          deleted: 0,
          deduped: 0,
          skipped: activeEvents.length,
          failed: 0,
          alreadySynced: 0,
        });
      }

      const accessToken = tokenRes.token;
      const calendarId = getTargetCalendarId();
      const mandatoryAttendee = settings?.gcal_mandatory_attendee || 'natthawut.dpmpry@gmail.com';
      const today = formatYMD(getBangkokNow());

      if (options.forceReconcile || trigger === 'manual') {
        failedCooldownUntil.clear();
      }

      // Collect valid events and any cancelled/postponed events that still retain a Google Calendar ID even without a date
      const candidates: Array<{ ev: EventItem; built: BuiltEventPayload }> = [];
      const excludedDatelessLinked: EventItem[] = [];
      let minDate = '';
      let maxDate = '';
      let skipped = 0;

      for (const ev of activeEvents) {
        const built = buildEventPayload(ev, mandatoryAttendee);
        if (!built) {
          if (isExcludedFromGoogleCalendar(ev) && ev.google_calendar_event_id) {
            excludedDatelessLinked.push(ev);
          } else {
            skipped++;
          }
          continue;
        }
        if (!minDate || built.gDate < minDate) minDate = built.gDate;
        if (!maxDate || built.gDate > maxDate) maxDate = built.gDate;
        candidates.push({ ev, built });
      }

      if (candidates.length === 0 && excludedDatelessLinked.length === 0) {
        return finish({
          ok: true,
          message: 'ไม่มีวาระงานที่มีวันที่สำหรับซิงค์ขึ้น Google Calendar',
          totalEvents: activeEvents.length,
          created: 0,
          updated: 0,
          linked: 0,
          duplicateSkipped: 0,
          cancelledCount,
          postponedCount,
          deleted: 0,
          deduped: 0,
          skipped,
          failed: 0,
          alreadySynced: 0,
        });
      }

      // Quick pre-check during background auto_realtime if hashes match AND full reconcile ran within the configured interval (default 10m)
      const needsPeriodicFullReconcile = Date.now() - lastFullReconcileAt >= getGcalFullReconcileIntervalMs();
      if (trigger === 'auto_realtime' && !options.forceReconcile && !needsPeriodicFullReconcile) {
        const anyNeedsWork =
          excludedDatelessLinked.length > 0 ||
          candidates.some(({ ev, built }) => {
            const coolUntil = failedCooldownUntil.get(ev.id) || 0;
            if (Date.now() < coolUntil) return false;
            if (isExcludedFromGoogleCalendar(ev)) {
              return Boolean(ev.google_calendar_event_id) || ev.synced === 1;
            }
            if (duplicateSkippedEventIds.has(ev.id)) {
              const prevHash = lastSyncedHashByEventId.get(ev.id);
              return prevHash === undefined || prevHash !== built.hash;
            }
            if (!ev.google_calendar_event_id || ev.synced !== 1) return true;
            const prevHash = lastSyncedHashByEventId.get(ev.id);
            return prevHash === undefined || prevHash !== built.hash;
          });
        if (!anyNeedsWork) {
          const dupCountNow = candidates.filter((c) => !isExcludedFromGoogleCalendar(c.ev) && duplicateSkippedEventIds.has(c.ev.id)).length;
          const syncedCountNow = candidates.filter((c) => !isExcludedFromGoogleCalendar(c.ev) && c.ev.synced === 1 && !duplicateSkippedEventIds.has(c.ev.id)).length;
          lastBatchStats = {
            totalEvents: activeEvents.length,
            syncedTotal: syncedCountNow,
            created: 0,
            updated: 0,
            linked: 0,
            duplicateSkipped: dupCountNow,
            cancelledCount,
            postponedCount,
            deleted: 0,
            deduped: 0,
            skipped,
            failed: 0,
            alreadySynced: syncedCountNow,
            durationMs: Math.max(1, Date.now() - startedMs),
          };
          return finish({
            ok: true,
            message: `ข้อมูลตรงกับ Google Calendar แล้ว (ซิงค์ ${syncedCountNow}, ซ้ำข้าม ${dupCountNow}, ยกเลิก ${cancelledCount}${postponedCount ? `, เลื่อน ${postponedCount}` : ''})`,
            totalEvents: activeEvents.length,
            created: 0,
            updated: 0,
            linked: 0,
            duplicateSkipped: dupCountNow,
            cancelledCount,
            postponedCount,
            deleted: 0,
            deduped: 0,
            skipped,
            failed: 0,
            alreadySynced: syncedCountNow,
          });
        }
      }

      let created = 0;
      let updated = 0;
      let linked = 0;
      let duplicateSkipped = 0;
      let deleted = 0;
      let deduped = 0;
      let failed = 0;
      let alreadySynced = 0;

      const guard = buildActiveEventGuard(activeEvents);

      // Remove cancelled/postponed events that lack a date first (guarded so active events' Google IDs are never touched)
      for (const ev of excludedDatelessLinked) {
        const outcome = await syncSingleEventCore(ev, {
          actorName: options.actorName || (trigger === 'manual' ? undefined : 'ระบบอัตโนมัติ'),
          accessToken,
          calendarId,
          guard,
          suppressSkippedLog: true,
          suppressNoopLog: trigger !== 'manual',
          dryRun: options.dryRun,
        });
        if (outcome === 'deleted') deleted++;
        else if (outcome === 'failed') failed++;
        else skipped++;
      }

      // Fetch Google Calendar events across the MySQL date range PLUS all app-tagged events across any date
      const minDt = minDate ? new Date(`${minDate}T00:00:00+07:00`) : getBangkokNow();
      minDt.setDate(minDt.getDate() - 2);
      const maxDt = maxDate ? new Date(`${maxDate}T23:59:59+07:00`) : getBangkokNow();
      maxDt.setDate(maxDt.getDate() + 2);

      const [listRes, taggedAllRes] = await Promise.all([
        candidates.length > 0
          ? fetchGoogleEventsList(accessToken, calendarId, {
              timeMin: minDt.toISOString(),
              timeMax: maxDt.toISOString(),
            })
          : Promise.resolve({ ok: true, items: [] as GcalEventResource[], error: undefined as string | undefined }),
        fetchGoogleEventsList(accessToken, calendarId, {
          privateExtendedProperty: 'dpmprySource=dpmpry_schedule',
        }),
      ]);

      if (!listRes.ok && !taggedAllRes.ok) {
        const errMsg = `ไม่สามารถดึงรายการ Google Calendar เพื่อตรวจสอบข้อมูลซ้ำ: ${listRes.error || taggedAllRes.error || 'unknown'}`;
        store.recordSyncActivity({
          channel: 'google_calendar',
          operation: 'sync',
          status: 'failed',
          entity_type: 'system',
          entity_id: null,
          title: 'ซิงค์วาระงานทั้งหมดขึ้น Google Calendar',
          detail: errMsg,
          actor_name: options.actorName || null,
        });
        return finish({
          ok: false,
          message: errMsg,
          totalEvents: activeEvents.length,
          created: 0,
          updated: 0,
          linked: 0,
          duplicateSkipped: 0,
          cancelledCount,
          postponedCount,
          deleted,
          deduped: 0,
          skipped,
          failed: candidates.length + failed,
          alreadySynced: 0,
        });
      }

      const mergedById = new Map<string, GcalEventResource>();
      for (const item of [...listRes.items, ...taggedAllRes.items]) {
        if (item && item.id && item.status !== 'cancelled') {
          mergedById.set(item.id, item);
        }
      }

      // Step 2: Group events in GCal:
      // byId: gcal_id -> event (mergedById)
      // byKey: (normalizedTitle, startTimeBangkok) -> [events]
      const byKey = new Map<string, GcalEventResource[]>();
      for (const item of mergedById.values()) {
        const normTitle = normalizeTitleForDedup(item.summary, true);
        const gStart = extractBangkokDateAndHM(item.start);
        const key = `${normTitle}|${gStart.date || ''}T${gStart.hm || '00:00'}`;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key)!.push(item);
      }

      // Step 3: Dedup before Insert:
      // If a key has > 1 event, keep 1:
      // Prefer the one whose ID matches any MySQL row's google_calendar_event_id; else keep the first.
      // Delete the remaining duplicates from Google Calendar.
      const mysqlGcalIds = new Set(
        candidates.map((c) => c.ev.google_calendar_event_id).filter(Boolean) as string[]
      );

      for (const [key, gEvents] of byKey.entries()) {
        if (gEvents.length > 1) {
          const keep = gEvents.find((e) => mysqlGcalIds.has(e.id)) || gEvents[0];
          const duplicates = gEvents.filter((e) => e.id !== keep.id);
          for (const dup of duplicates) {
            if (options.dryRun) {
              console.log(`[DRY-RUN] Dedup: Would delete duplicate in GCal -> ID: ${dup.id} ("${dup.summary}")`);
              deduped++;
            } else {
              const delRes = await gcalApiRequest(
                'DELETE',
                `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(dup.id)}`,
                accessToken
              );
              if (delRes.status === 204 || delRes.status === 200 || delRes.status === 404 || delRes.status === 410) {
                deduped++;
                mergedById.delete(dup.id);
              }
              await sleep(60);
            }
          }
          byKey.set(key, [keep]);
        }
      }

      const index = buildIndexFromItems(Array.from(mergedById.values()));

      // Process ACTIVE events FIRST so every active event claims its Google Calendar ID before cancelled/postponed/orphan cleanup
      const activeCandidates = candidates.filter((c) => !isExcludedFromGoogleCalendar(c.ev));
      const excludedCandidates = candidates.filter((c) => isExcludedFromGoogleCalendar(c.ev));

      const upcomingActive = activeCandidates
        .filter((c) => c.built.gDate >= today)
        .sort((a, b) => a.built.gDate.localeCompare(b.built.gDate) || a.built.startHM.localeCompare(b.built.startHM));
      const pastActive = activeCandidates
        .filter((c) => c.built.gDate < today)
        .sort((a, b) => b.built.gDate.localeCompare(a.built.gDate) || b.built.startHM.localeCompare(a.built.startHM));
      const orderedActive = [...upcomingActive, ...pastActive];

      for (const { ev, built } of orderedActive) {
        if (trigger === 'auto_realtime' && !options.forceReconcile && !needsPeriodicFullReconcile) {
          const coolUntil = failedCooldownUntil.get(ev.id) || 0;
          if (Date.now() < coolUntil) {
            if (ev.google_calendar_event_id) guard.claimedGoogleIds.add(ev.google_calendar_event_id);
            skipped++;
            continue;
          }
        }

        // Check if an identical external/other-event copy exists in Google Calendar FIRST
        const dupExisting = findDuplicateGoogleEventForSkip(ev, built, index);
        if (dupExisting && !ev.google_calendar_event_id) {
          const outcome = await syncSingleEventCore(ev, {
            actorName: options.actorName || (trigger === 'manual' ? undefined : 'ระบบอัตโนมัติ'),
            accessToken,
            calendarId,
            index,
            guard,
            suppressSkippedLog: true,
            suppressNoopLog: trigger !== 'manual',
            forceLogDuplicate: trigger === 'manual',
            dryRun: options.dryRun,
          });
          if (outcome === 'duplicate_skipped') duplicateSkipped++;
          else if (outcome === 'failed') failed++;
          else if (outcome === 'created') created++;
          else if (outcome === 'updated') updated++;
          else if (outcome === 'linked') linked++;
          else skipped++;
          continue;
        }

        if (ev.google_calendar_event_id && index.byId.has(ev.google_calendar_event_id)) {
          const existingGcal = index.byId.get(ev.google_calendar_event_id)!;
          duplicateSkippedEventIds.delete(ev.id);
          if (isGoogleEventUpToDate(existingGcal, built)) {
            guard.claimedGoogleIds.add(existingGcal.id);
            lastSyncedHashByEventId.set(ev.id, built.hash);
            if (ev.synced !== 1 && !options.dryRun) {
              ev.synced = 1;
              await store.syncEventGoogleCalendarLink(ev);
            }
            alreadySynced++;
            continue;
          }
          if (!options.forceReconcile && ev.synced === 1 && lastSyncedHashByEventId.get(ev.id) === built.hash) {
            guard.claimedGoogleIds.add(existingGcal.id);
            alreadySynced++;
            continue;
          }
        }

        const outcome = await syncSingleEventCore(ev, {
          actorName: options.actorName || (trigger === 'manual' ? undefined : 'ระบบอัตโนมัติ'),
          accessToken,
          calendarId,
          index,
          guard,
          suppressSkippedLog: true,
          suppressNoopLog: trigger !== 'manual',
          forceLogDuplicate: trigger === 'manual',
          dryRun: options.dryRun,
        });

        if (ev.google_calendar_event_id) {
          guard.claimedGoogleIds.add(ev.google_calendar_event_id);
        }

        if (outcome === 'created') created++;
        else if (outcome === 'updated') updated++;
        else if (outcome === 'linked') linked++;
        else if (outcome === 'duplicate_skipped') duplicateSkipped++;
        else if (outcome === 'failed') failed++;
        else skipped++;

        if (outcome === 'created' || outcome === 'updated') {
          await sleep(85);
        }
      }

      // Now safely process cancelled & postponed MySQL events (guard protects all active events' Google Calendar IDs)
      for (const { ev, built } of excludedCandidates) {
        const hasLinkedId = Boolean(
          ev.google_calendar_event_id &&
            index.byId.has(ev.google_calendar_event_id) &&
            !guard.claimedGoogleIds.has(ev.google_calendar_event_id)
        );
        const hasTagged = (index.byAppEventId.get(String(ev.id)) || []).some(
          (it) => it.status !== 'cancelled' && !guard.claimedGoogleIds.has(it.id)
        );
        const hasDedupMatch = Boolean(findMatchingGoogleEventInIndex(ev, built, index, guard).match);
        if (!hasLinkedId && !hasTagged && !hasDedupMatch) {
          lastSyncedHashByEventId.delete(ev.id);
          duplicateSkippedEventIds.delete(ev.id);
          if (ev.google_calendar_event_id || ev.synced === 1) {
            if (!options.dryRun) {
              ev.google_calendar_event_id = null;
              ev.synced = 0;
              await store.syncEventGoogleCalendarLink(ev);
            }
          }
          skipped++;
          continue;
        }

        const outcome = await syncSingleEventCore(ev, {
          actorName: options.actorName || (trigger === 'manual' ? undefined : 'ระบบอัตโนมัติ'),
          accessToken,
          calendarId,
          index,
          guard,
          suppressSkippedLog: true,
          suppressNoopLog: trigger !== 'manual',
          dryRun: options.dryRun,
        });
        if (outcome === 'deleted') deleted++;
        else if (outcome === 'failed') failed++;
        else skipped++;

        if (outcome === 'deleted') {
          await sleep(85);
        }
      }

      for (const ev of excludedDatelessLinked) {
        const outcome = await syncSingleEventCore(ev, {
          actorName: options.actorName || (trigger === 'manual' ? undefined : 'ระบบอัตโนมัติ'),
          accessToken,
          calendarId,
          index,
          guard,
          suppressSkippedLog: true,
          suppressNoopLog: trigger !== 'manual',
          dryRun: options.dryRun,
        });
        if (outcome === 'deleted') deleted++;
        else if (outcome === 'failed') failed++;
        else skipped++;
      }

      // Finally, remove any orphan dpmpry_schedule events on Google Calendar (whose MySQL row was deleted/cancelled)
      // NEVER deletes anything from MySQL — ONLY cleans up Google Calendar so counts match active MySQL events
      if (taggedAllRes.ok) {
        for (const item of index.items) {
          if (item.status === 'cancelled') continue;
          if (item.extendedProperties?.private?.dpmprySource !== 'dpmpry_schedule') continue;
          if (guard.claimedGoogleIds.has(item.id)) continue;
          const gAppId = item.extendedProperties?.private?.dpmpryEventId || '';

          if (options.dryRun) {
            console.log(`[DRY-RUN] Would delete orphan GCal event -> ID: ${item.id} ("${item.summary}")`);
            if (gAppId && guard.activeIds.has(gAppId)) {
              deduped++;
            } else {
              deleted++;
            }
            continue;
          }

          const delRes = await gcalApiRequest(
            'DELETE',
            `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(item.id)}`,
            accessToken
          );
          if (delRes.status === 204 || delRes.status === 200 || delRes.status === 404 || delRes.status === 410) {
            if (gAppId && guard.activeIds.has(gAppId)) {
              deduped++;
            } else {
              deleted++;
              store.recordSyncActivity({
                channel: 'google_calendar',
                operation: 'delete',
                status: 'success',
                entity_type: 'event',
                entity_id: gAppId ? Number(gAppId) || null : null,
                title: item.summary || 'วาระงานที่ไม่มีในฐานข้อมูล MySQL',
                detail: 'ลบรายการส่วนเกินบน Google Calendar เพื่อให้จำนวนตรงกับ MySQL (ไม่ลบข้อมูลใน MySQL)',
                google_event_id: item.id,
                actor_name: options.actorName || 'ระบบอัตโนมัติ',
              });
            }
            await sleep(85);
          }
        }
      }

      lastFullReconcileAt = Date.now();

      const syncedTotal = created + updated + linked + alreadySynced;
      const durationMs = Math.max(1, Date.now() - startedMs);
      const changedCount = created + updated + linked + deleted + deduped;

      lastBatchStats = {
        totalEvents: activeEvents.length,
        syncedTotal,
        created,
        updated,
        linked,
        duplicateSkipped,
        cancelledCount,
        postponedCount,
        deleted,
        deduped,
        skipped,
        failed,
        alreadySynced,
        durationMs,
      };

      const msgPrefix = options.dryRun ? '【จำลองผล / DRY-RUN】 ' : '';
      const postponedText = postponedCount ? `, เลื่อน ${postponedCount} งาน` : '';
      const msg =
        changedCount > 0 || duplicateSkipped > 0 || failed > 0
          ? `${msgPrefix}ซิงค์ ${syncedTotal} งาน (เพิ่ม/กู้คืน ${created}, อัปเดต ${updated}, ตรงกัน ${linked + alreadySynced}), ซ้ำข้าม ${duplicateSkipped} งาน, ยกเลิก ${cancelledCount} งาน${postponedText}${deleted ? ` (ลบบน GCal ${deleted})` : ''}${deduped ? `, ลบซ้ำค้าง ${deduped}` : ''}${failed ? `, ไม่สำเร็จ ${failed}` : ''}`
          : `${msgPrefix}ข้อมูลตรงกันแล้ว (ซิงค์ ${alreadySynced} งาน, ซ้ำข้าม ${duplicateSkipped} งาน, ยกเลิก ${cancelledCount} งาน${postponedText})`;

      if (!options.dryRun && trigger === 'manual') {
        store.recordSyncActivity({
          channel: 'google_calendar',
          operation: 'sync',
          status: failed > 0 && changedCount === 0 ? 'failed' : 'success',
          entity_type: 'system',
          entity_id: null,
          title: 'ซิงค์วาระงานทั้งหมดขึ้น Google Calendar',
          detail: msg,
          actor_name: options.actorName || null,
          meta: {
            duration_ms: durationMs,
            calendar_id: calendarId,
            batch_stats: { ...lastBatchStats },
          },
        });
      }

      return finish({
        ok: failed === 0 || changedCount > 0,
        message: msg,
        totalEvents: activeEvents.length,
        created,
        updated,
        linked,
        duplicateSkipped,
        cancelledCount,
        postponedCount,
        deleted,
        deduped,
        skipped,
        failed,
        alreadySynced,
      });
    } finally {
      isBatchSyncRunning = false;
      batchSyncPromise = null;
      emitSyncStatusChange('gcal_batch_done');
    }
  })();

  return batchSyncPromise;
}

export async function deleteEventFromGoogleCalendar(
  googleEventId: string | null | undefined,
  meta?: { eventId?: number | null; title?: string; actorName?: string }
): Promise<void> {
  const eventTitle = meta?.title || (meta?.eventId ? `วาระงาน #${meta.eventId}` : 'วาระงาน');
  const actor = meta?.actorName || null;

  if (meta?.eventId) {
    lastSyncedHashByEventId.delete(meta.eventId);
    failedCooldownUntil.delete(meta.eventId);
    duplicateSkippedEventIds.delete(meta.eventId);
    loggedDuplicateByEventId.delete(meta.eventId);
  }

  try {
    const settings = store.getData().integration_settings;
    if (settings && settings.gcal_feed_enabled === false) {
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'delete',
        status: 'skipped',
        entity_type: 'event',
        entity_id: meta?.eventId ?? null,
        title: eventTitle,
        detail: 'ข้ามการลบ (ปิดใช้งาน Google Calendar Sync ชั่วคราว)',
        google_event_id: googleEventId || null,
        actor_name: actor,
      });
      return;
    }

    const tokenRes = await getAccessToken();
    const accessToken = tokenRes.token;
    if (!accessToken) {
      const isMissing = tokenRes.error === 'missing_credentials';
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'delete',
        status: isMissing ? 'skipped' : 'failed',
        entity_type: 'event',
        entity_id: meta?.eventId ?? null,
        title: eventTitle,
        detail: isMissing
          ? 'ยังไม่ได้ตั้งค่า Google API Secrets (.env)'
          : `ขอ Access Token ไม่สำเร็จ (${tokenRes.error || 'token_error'})`,
        google_event_id: googleEventId || null,
        actor_name: actor,
      });
      return;
    }

    const calendarId = getTargetCalendarId();
    const idsToDelete = new Set<string>();
    if (googleEventId) idsToDelete.add(googleEventId);

    // Also locate any app-tagged events by dpmpryEventId so no orphaned copy stays behind
    if (meta?.eventId) {
      const tagged = await fetchGoogleEventsList(accessToken, calendarId, {
        privateExtendedProperty: `dpmpryEventId=${meta.eventId}`,
      });
      for (const item of tagged.items) {
        if (item.id) idsToDelete.add(item.id);
      }
    }

    if (idsToDelete.size === 0) {
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'delete',
        status: 'skipped',
        entity_type: 'event',
        entity_id: meta?.eventId ?? null,
        title: eventTitle,
        detail: 'ไม่มีรหัส Google Event ID ที่เชื่อมโยงอยู่ (ลบเฉพาะในระบบ/MySQL)',
        actor_name: actor,
      });
      return;
    }

    let deletedCount = 0;
    let lastErrStatus = 0;
    let lastErrMsg = '';
    for (const gid of idsToDelete) {
      const delRes = await gcalApiRequest(
        'DELETE',
        `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(gid)}`,
        accessToken
      );
      if (delRes.status === 204 || delRes.status === 200 || delRes.status === 410 || delRes.status === 404) {
        deletedCount++;
      } else {
        lastErrStatus = delRes.status;
        lastErrMsg = delRes.errorMessage || '';
      }
    }

    if (deletedCount > 0) {
      console.log(`[Google Calendar] Deleted event(s): ${Array.from(idsToDelete).join(', ')}`);
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'delete',
        status: 'success',
        entity_type: 'event',
        entity_id: meta?.eventId ?? null,
        title: eventTitle,
        detail: 'ลบกิจกรรมออกจาก Google Calendar สำเร็จ',
        google_event_id: googleEventId || Array.from(idsToDelete)[0],
        actor_name: actor,
      });
    } else {
      console.warn(`[Google Calendar] Delete failed (${lastErrStatus})`);
      store.recordSyncActivity({
        channel: 'google_calendar',
        operation: 'delete',
        status: 'failed',
        entity_type: 'event',
        entity_id: meta?.eventId ?? null,
        title: eventTitle,
        detail: `ลบออกจาก Google Calendar ไม่สำเร็จ (HTTP ${lastErrStatus || 'ERR'}${lastErrMsg ? `: ${lastErrMsg}` : ''})`,
        google_event_id: googleEventId || null,
        actor_name: actor,
      });
    }
  } catch (err) {
    console.warn('[Google Calendar] Delete error:', err);
    store.recordSyncActivity({
      channel: 'google_calendar',
      operation: 'delete',
      status: 'failed',
      entity_type: 'event',
      entity_id: meta?.eventId ?? null,
      title: eventTitle,
      detail: `เกิดข้อผิดพลาดในการลบ: ${err instanceof Error ? err.message : String(err)}`,
      google_event_id: googleEventId || null,
      actor_name: actor,
    });
  } finally {
    emitSyncStatusChange('gcal_delete');
  }
}

export async function restoreDeletedGoogleCalendarEvents(options: {
  actorName?: string;
} = {}): Promise<{ ok: boolean; restoredFromTrash: number; recreatedFromMysql: number; message: string }> {
  const tokenRes = await getAccessToken();
  if (!tokenRes.token) {
    return {
      ok: false,
      restoredFromTrash: 0,
      recreatedFromMysql: 0,
      message:
        tokenRes.error === 'missing_credentials'
          ? 'ยังไม่ได้ตั้งค่า Google API Secrets (.env)'
          : `ขอ Access Token ไม่สำเร็จ (${tokenRes.error || 'token_error'})`,
    };
  }

  const accessToken = tokenRes.token;
  const calendarId = getTargetCalendarId();
  const data = store.getData();
  const activeEvents = (data.events || []).filter((e) => !e.is_deleted);
  const guard = buildActiveEventGuard(activeEvents);

  // 1. Reconcile active MySQL events onto Google Calendar (restoring missing active IDs like #1337 from Trash or creating fresh)
  const beforeMissingCount = activeEvents.filter(
    (e) => !isExcludedFromGoogleCalendar(e) && Boolean(toGregorianYMD(e.date)) && (!e.google_calendar_event_id || e.synced !== 1)
  ).length;
  const syncRes = await syncAllEventsToGoogleCalendar({
    trigger: 'manual',
    forceReconcile: true,
    actorName: options.actorName,
  });

  // 2. Also inspect non-app personal/other events in Google Calendar Trash that were deleted (excluding MySQL-cancelled/postponed/trashed ones)
  let restoredFromTrash = 0;
  const trashedListRes = await fetchGoogleEventsList(accessToken, calendarId, {
    showDeleted: 'true',
    timeMin: new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString(),
  });

  if (trashedListRes.ok) {
    const activeItems = trashedListRes.items.filter((i) => i.status !== 'cancelled');
    const activeIdsOnCal = new Set(activeItems.map((i) => i.id));
    const activeAppIdsOnCal = new Set(
      activeItems.map((i) => i.extendedProperties?.private?.dpmpryEventId).filter(Boolean)
    );
    const activeKeysOnCal = new Set(
      activeItems.map((i) => {
        const { date } = extractBangkokDateAndHM(i.start);
        return `${date || ''}|${normalizeTitleForDedup(i.summary, true)}`;
      })
    );

    const trashedItems = trashedListRes.items.filter((i) => i.status === 'cancelled');
    for (const t of trashedItems) {
      if (!t.id || activeIdsOnCal.has(t.id)) continue;
      const appId = t.extendedProperties?.private?.dpmpryEventId || '';
      const isExcludedOrTrashedInMysql =
        Boolean(appId) && (data.events || []).some((e) => String(e.id) === appId && isExcludedFromGoogleCalendar(e));
      // Skip items explicitly marked 'ยกเลิก'/'เลื่อน', '[เลื่อน]'/'[ยกเลิก]', or in Trash in MySQL or already present as active copy on calendar
      if (isExcludedOrTrashedInMysql || hasPostponedOrCancelledTag(t.summary)) continue;
      if (appId && activeAppIdsOnCal.has(appId)) continue;
      const { date } = extractBangkokDateAndHM(t.start);
      const key = `${date || ''}|${normalizeTitleForDedup(t.summary, true)}`;
      if (!t.summary || activeKeysOnCal.has(key)) continue;
      // Only auto-restore items tagged by our app that belong to an active MySQL event (not duplicate copies)
      if (appId && guard.activeIds.has(appId)) {
        const patchRes = await gcalApiRequest<GcalEventResource>(
          'PATCH',
          `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(t.id)}`,
          accessToken,
          { status: 'confirmed' }
        );
        if (patchRes.status === 200) {
          restoredFromTrash++;
          activeIdsOnCal.add(t.id);
          activeAppIdsOnCal.add(appId);
          activeKeysOnCal.add(key);
          const matchedEv = activeEvents.find((e) => String(e.id) === appId);
          if (matchedEv) {
            matchedEv.google_calendar_event_id = t.id;
            matchedEv.synced = 1;
            await store.syncEventGoogleCalendarLink(matchedEv);
          }
          await sleep(85);
        }
      }
    }
  }

  const recreatedFromMysql = syncRes.created;
  const totalRestored = restoredFromTrash + recreatedFromMysql;
  const msg =
    totalRestored > 0
      ? `เรียกคืนวาระงานที่ถูกลบขึ้น Google Calendar สำเร็จ ${totalRestored} รายการ (กู้คืนจากถังขยะ ${restoredFromTrash}, สร้างคืนจาก MySQL ${recreatedFromMysql}${beforeMissingCount ? '' : ''})`
      : `ตรวจสอบและกู้คืนครบถ้วนแล้ว (${syncRes.message})`;

  store.recordSyncActivity({
    channel: 'google_calendar',
    operation: 'sync',
    status: syncRes.ok ? 'success' : 'failed',
    entity_type: 'system',
    entity_id: null,
    title: 'เรียกคืนวาระงานที่ถูกลบจาก Google Calendar',
    detail: msg,
    actor_name: options.actorName || null,
  });

  return {
    ok: syncRes.ok,
    restoredFromTrash,
    recreatedFromMysql,
    message: msg,
  };
}

function buildTokenLifecycleStatus(): GoogleTokenLifecycleStatus {
  const eff = store.getEffectiveEnvConfig();
  const hasCreds = Boolean(eff.googleClientId && eff.googleClientSecret && eff.googleRefreshToken);
  const credKey = hasCreds ? buildCredKey(eff.googleClientId, eff.googleRefreshToken) : '';
  const isInvalidGrant = Boolean(
    lastOAuthError &&
      lastOAuthError.code === 'invalid_grant' &&
      (!credKey || lastOAuthError.credKey === credKey)
  );
  const now = Date.now();

  const accessTokenActive = Boolean(
    hasCreds &&
      !isInvalidGrant &&
      cachedToken &&
      cachedToken.credKey === credKey &&
      now < cachedToken.rawExpiresAt
  );
  const accessTokenExpiresAtMs = accessTokenActive && cachedToken ? cachedToken.rawExpiresAt : null;
  const accessTokenRemainingSec = accessTokenExpiresAtMs
    ? Math.max(0, Math.floor((accessTokenExpiresAtMs - now) / 1000))
    : 0;
  const accessTokenTotalSec = accessTokenActive && cachedToken ? cachedToken.totalSec : 3600;

  const nextAutoRenewAtMs =
    eff.googleAutoRenewEnabled && hasCreds && !isInvalidGrant
      ? accessTokenExpiresAtMs
        ? Math.max(now, accessTokenExpiresAtMs - AUTO_RENEW_THRESHOLD_MS)
        : now + AUTO_RENEW_CHECK_INTERVAL_MS
      : null;

  const issuedAtMs = eff.googleTokenIssuedAt ? Date.parse(eff.googleTokenIssuedAt) : NaN;
  const validIssuedAt = Number.isFinite(issuedAtMs) && issuedAtMs > 0;
  const refreshTokenExpiresAtMs =
    hasCreds && eff.googleOAuthAppMode === 'testing_7d' && validIssuedAt
      ? issuedAtMs + TESTING_REFRESH_TOKEN_TTL_MS
      : null;
  const refreshTokenRemainingMs =
    refreshTokenExpiresAtMs !== null
      ? isInvalidGrant
        ? 0
        : refreshTokenExpiresAtMs - now
      : null;

  const authStatus: 'healthy' | 'invalid_grant' | 'missing' | 'untested' = isInvalidGrant
    ? 'invalid_grant'
    : !hasCreds
      ? 'missing'
      : accessTokenActive
        ? 'healthy'
        : 'untested';

  return {
    autoRenewEnabled: eff.googleAutoRenewEnabled,
    appMode: eff.googleOAuthAppMode,
    hasRefreshToken: Boolean(eff.googleRefreshToken),
    authStatus,
    accessTokenActive,
    accessTokenExpiresAt: accessTokenExpiresAtMs ? new Date(accessTokenExpiresAtMs).toISOString() : null,
    accessTokenExpiresAtMs,
    accessTokenRemainingSec,
    accessTokenTotalSec,
    nextAutoRenewAt: nextAutoRenewAtMs ? new Date(nextAutoRenewAtMs).toISOString() : null,
    nextAutoRenewAtMs,
    lastRefreshedAt: eff.googleTokenLastRefreshedAt || null,
    refreshTokenIssuedAt: validIssuedAt ? new Date(issuedAtMs).toISOString() : null,
    refreshTokenExpiresAt: refreshTokenExpiresAtMs ? new Date(refreshTokenExpiresAtMs).toISOString() : null,
    refreshTokenExpiresAtMs,
    refreshTokenRemainingMs,
    refreshTokenMaxAgeMs: TESTING_REFRESH_TOKEN_TTL_MS,
    renewCount: eff.googleTokenRenewCount,
    autoRenewThresholdSec: Math.floor(AUTO_RENEW_THRESHOLD_MS / 1000),
    lastAutoRenewResult: lastAutoRenewResult ? { ...lastAutoRenewResult } : null,
  };
}

export function getGoogleCalendarSyncStatus(): GoogleCalendarSyncStatus {
  const { clientId, clientSecret, refreshToken } = getOAuthCredentials();
  const hasClientId = Boolean(clientId);
  const hasClientSecret = Boolean(clientSecret);
  const hasRefreshToken = Boolean(refreshToken);
  const configured = hasClientId && hasClientSecret && hasRefreshToken;
  const credKey = configured ? buildCredKey(clientId, refreshToken) : '';
  const isInvalidGrant = Boolean(
    lastOAuthError &&
      lastOAuthError.code === 'invalid_grant' &&
      (!credKey || lastOAuthError.credKey === credKey)
  );
  const tokenLifecycle = buildTokenLifecycleStatus();

  const data = store.getData();
  const settings = data.integration_settings;
  const feedEnabled = settings ? settings.gcal_feed_enabled !== false : true;
  const mandatoryAttendee = settings?.gcal_mandatory_attendee || 'natthawut.dpmpry@gmail.com';
  const calendarId = getTargetCalendarId();

  const validEvents = (data.events || []).filter((e) => !e.is_deleted && Boolean(toGregorianYMD(e.date)));
  const activeEvents = validEvents.filter((e) => !isExcludedFromGoogleCalendar(e));
  const cancelledEventsCount = validEvents.filter((e) => isCancelledEvent(e)).length;
  const postponedEventsCount = validEvents.filter((e) => isPostponedEvent(e)).length;
  const duplicateSkippedCount = activeEvents.filter((e) => duplicateSkippedEventIds.has(e.id)).length;
  const syncedEventsCount = activeEvents.filter(
    (e) => Boolean(e.google_calendar_event_id) && e.synced === 1 && !duplicateSkippedEventIds.has(e.id)
  ).length;
  const pendingEventsCount =
    activeEvents.filter((e) => !duplicateSkippedEventIds.has(e.id) && (!e.google_calendar_event_id || e.synced !== 1)).length +
    (data.events || []).filter((e) => !e.is_deleted && isExcludedFromGoogleCalendar(e) && Boolean(e.google_calendar_event_id)).length;

  return {
    configured: configured && !isInvalidGrant,
    rawConfigured: configured,
    hasClientId,
    hasClientSecret,
    hasRefreshToken,
    feedEnabled,
    mandatoryAttendee,
    calendarId,
    mode: isInvalidGrant ? 'auth_expired' : configured ? 'realtime_api' : 'unconfigured',
    statusLabel: isInvalidGrant
      ? 'Token หมดอายุหรือถูกเพิกถอนสิทธิ์ (invalid_grant)'
      : configured
      ? 'พร้อมใช้งาน (Real-time API Sync ออนไลน์)'
      : 'ยังไม่ตั้งค่า Google API Secrets',
    authStatus: tokenLifecycle.authStatus,
    authError: isInvalidGrant ? lastOAuthError?.code || 'invalid_grant' : lastOAuthError?.code || null,
    authErrorMessage: isInvalidGrant
      ? 'Refresh Token หมดอายุหรือถูกเพิกถอนสิทธิ์ (invalid_grant) กรุณาต่ออายุ Token ในหน้าการเชื่อมต่อระบบ'
      : lastOAuthError?.description || null,
    clientIdPreview: hasClientId ? `${clientId.slice(0, 14)}...` : undefined,
    totalEvents: activeEvents.length,
    cancelledEventsCount,
    postponedEventsCount,
    syncedEventsCount,
    pendingEventsCount,
    duplicateSkippedCount,
    isSyncing: isBatchSyncRunning,
    lastBatchSyncAt,
    lastBatchSyncSummary,
    lastBatchStats: lastBatchStats ? { ...lastBatchStats } : null,
    tokenLifecycle,
  };
}

export async function testGoogleCalendarApiConnection(): Promise<{ ok: boolean; message: string }> {
  const { clientId, clientSecret, refreshToken } = getOAuthCredentials();

  if (!clientId || !clientSecret || !refreshToken) {
    return {
      ok: false,
      message: 'ยังไม่ได้ระบุ GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET หรือ GOOGLE_REFRESH_TOKEN ในหน้าตั้งค่าระบบ (MySQL) หรือ Environment',
    };
  }

  try {
    const tokenRes = await getAccessToken(true);
    if (!tokenRes.token) {
      const errCode = tokenRes.error;
      const errDesc = tokenRes.errorDescription;
      let detailedReason = '';

      if (errCode === 'invalid_client') {
        detailedReason = '❌ [invalid_client]: Client ID หรือ Client Secret ไม่ถูกต้อง\n👉 ตรวจสอบว่าคัดลอก Client ID และ Client Secret จาก Google Cloud Console มาถูกต้อง ไม่มีช่องว่างเกินมา (Whitespace)';
      } else if (errCode === 'invalid_grant') {
        detailedReason = '❌ [invalid_grant]: Refresh Token ไม่ถูกต้อง, หมดอายุ หรือถูกเพิกถอน\n👉 สาเหตุ:\n1. Refresh Token นี้อาจออกโดย Client ID / Client Secret คนละชุดกัน\n2. โปรเจกต์ใน Google Cloud อยู่ในโหมด "Testing" ซึ่ง Refresh Token จะหมดอายุอัตโนมัติใน 7 วัน\n3. ผู้ใช้กดเพิกถอนสิทธิ์ หรือเปลี่ยนรหัสผ่าน Google Account\n👉 วิธีแก้ไข: สร้าง Refresh Token ใหม่ผ่าน OAuth Playground หรือ OAuth Flow ให้ตรงกับ Client ID/Secret ปัจจุบัน';
      } else if (errCode === 'unauthorized_client') {
        detailedReason = '❌ [unauthorized_client]: แอปพลิเคชันไม่ได้รับอนุญาตให้ขอ Token ด้วยวิธีนี้';
      } else {
        detailedReason = `❌ [Google OAuth2 Error: ${errCode}]\nรายละเอียด: ${errDesc || 'ไม่ทราบสาเหตุ'}`;
      }

      return {
        ok: false,
        message: `ไม่สามารถขอ Access Token จาก Google OAuth2 ได้\n\n${detailedReason}`,
      };
    }

    const calendarId = getTargetCalendarId();
    const calRes = await gcalApiRequest<{ id?: string; summary?: string; timeZone?: string }>(
      'GET',
      `/calendar/v3/calendars/${encodeURIComponent(calendarId)}`,
      tokenRes.token
    );

    if (calRes.status < 200 || calRes.status >= 300 || !calRes.data) {
      return {
        ok: false,
        message: `ขอ Access Token ได้แล้ว แต่เข้าถึงปฏิทิน "${calendarId}" ไม่สำเร็จ (HTTP ${calRes.status || 'ERR'})\nรายละเอียด: ${calRes.errorMessage || 'กรุณาตรวจสอบว่าเปิด Google Calendar API และให้สิทธิ์ Scope calendar แล้ว'}`,
      };
    }

    const status = getGoogleCalendarSyncStatus();
    return {
      ok: true,
      message: `เชื่อมต่อ Google Calendar API สำเร็จ (${calRes.data.summary || calendarId}, TimeZone: ${calRes.data.timeZone || 'Asia/Bangkok'}) · ซิงค์แล้ว ${status.syncedEventsCount}/${status.totalEvents} วาระงาน`,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: `เกิดข้อผิดพลาดในการเชื่อมต่อ: ${err?.message || err}`,
    };
  }
}
