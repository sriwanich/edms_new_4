import { Router, Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { store } from '../db/store.ts';
import {
  appendDeviceQuery,
  hasPermission,
  isEffectiveMobile,
  redirectIfWrongDevice,
  requireAuth,
} from '../middleware/auth.ts';
import { getActiveLoggedInUsersCount } from '../middleware/session.ts';
import { getSarabanCoreSummary, getSarabanDbStatus, getSurveysCoreSummary, initSarabanSubApp } from '../saraban/server.ts';
import { isModuleInstalled, listAllModules, listInstalledModules } from '../services/edmsModuleManager.ts';
import { getOrCreateUpdateCsrfToken } from '../smartUpdate/security.ts';
import { formatThaiShortDate, formatTimeHM, formatYMD, getBangkokNow } from '../utils/thai.ts';

interface ViteManifestEntry {
  file?: string;
  css?: string[];
  imports?: string[];
}

export interface SarabanClientAssets {
  useViteDev: boolean;
  styles: string[];
  scripts: string[];
  preloads: string[];
}

interface EdmsRouterOptions {
  appRoot: string;
  isProd: boolean;
  useViteDev: boolean;
}

const serializeInlineJson = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

export const buildScheduleSsoPayload = (u: any) => {
  if (!u) return null;
  const roleRaw = String(u.role || 'user').toLowerCase();
  const sarabanRole = roleRaw === 'admin' ? 'admin' : roleRaw === 'editor' ? 'moderator' : 'user';
  return {
    id: u.id,
    username: String(u.username || ''),
    email: String(u.email || ''),
    firstName: String(u.first_name || u.firstName || u.username || ''),
    lastName: String(u.last_name || u.lastName || ''),
    position: String(u.position || ''),
    department: String(u.department || ''),
    role: sarabanRole,
    scheduleRole: roleRaw,
    avatar: String(u.profile_image || u.avatar || ''),
    emailNotifications: true,
    ssoSource: 'schedule',
  };
};

export const isSarabanPublicPath = (subPath: string, query: Request['query'] = {}): boolean => {
  const p = (subPath || '/').toLowerCase();
  const viewParam = String(query?.view || '').toLowerCase();
  return Boolean(
    p.startsWith('/survey/') ||
      p.startsWith('/public/survey/') ||
      p.startsWith('/view/survey/') ||
      query?.surveyId !== undefined ||
      query?.survey !== undefined ||
      viewParam === 'survey' ||
      viewParam === 'public_survey'
  );
};

export const isSarabanPublicApi = (subPath: string, method: string): boolean => {
  const p = (subPath || '/').toLowerCase();
  const m = method.toUpperCase();
  if (p === '/api/health' || p === '/api/auth/session' || p === '/api/logout' || p === '/api/login') return true;
  if (
    m === 'GET' &&
    (p === '/api/settings' ||
      p === '/api/visitors' ||
      p === '/api/role-permissions' ||
      p === '/api/departments' ||
      p === '/api/positions')
  ) {
    return true;
  }
  if (m === 'GET' && p.startsWith('/api/public/')) return true;
  if (
    m === 'GET' &&
    /^\/api\/surveys\/[^/]+$/.test(p) &&
    p !== '/api/surveys/stats' &&
    p !== '/api/surveys/question-bank'
  ) {
    return true;
  }
  if (
    m === 'POST' &&
    !p.startsWith('/api/surveys/question-bank') &&
    /^\/api\/surveys\/[^/]+\/(view|responses|verify-access)$/.test(p)
  ) {
    return true;
  }
  return false;
};

function normalizeSarabanPublicUrl(file: string): string {
  const cleaned = String(file || '').replace(/^\/+/, '');
  return `/saraban/${cleaned}`;
}

export async function createEdmsRouter({
  appRoot,
  useViteDev,
}: EdmsRouterOptions): Promise<Router> {
  const router = Router();
  const distDir = path.join(appRoot, 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const manifestPath = path.join(distDir, '.vite', 'manifest.json');

  let cachedManifestMtime = -1;
  let cachedAssets: SarabanClientAssets = {
    useViteDev: false,
    styles: [],
    scripts: [],
    preloads: [],
  };

  let cachedDistHtml = '';
  let cachedDistMtime = 0;

  const getManifestAssets = (): SarabanClientAssets => {
    if (useViteDev) {
      return {
        useViteDev: true,
        styles: [],
        scripts: ['/saraban/src/main.tsx'],
        preloads: [],
      };
    }
    try {
      if (!fs.existsSync(manifestPath)) {
        return { useViteDev: false, styles: [], scripts: [], preloads: [] };
      }
      const stat = fs.statSync(manifestPath);
      if (stat.mtimeMs === cachedManifestMtime && cachedAssets.scripts.length > 0) {
        return cachedAssets;
      }
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as Record<string, ViteManifestEntry>;
      const entry = manifest['index.html'];
      if (!entry?.file) {
        return { useViteDev: false, styles: [], scripts: [], preloads: [] };
      }

      const stylesSet = new Set<string>();
      const preloadsSet = new Set<string>();
      const visited = new Set<string>();

      const collectImports = (chunkKey: string) => {
        if (visited.has(chunkKey)) return;
        visited.add(chunkKey);
        const chunk = manifest[chunkKey];
        if (!chunk) return;
        if (Array.isArray(chunk.css)) {
          for (const cssFile of chunk.css) {
            stylesSet.add(normalizeSarabanPublicUrl(cssFile));
          }
        }
        if (Array.isArray(chunk.imports)) {
          for (const impKey of chunk.imports) {
            const imp = manifest[impKey];
            if (imp?.file) {
              preloadsSet.add(normalizeSarabanPublicUrl(imp.file));
            }
            collectImports(impKey);
          }
        }
      };

      collectImports('index.html');
      const mainScript = normalizeSarabanPublicUrl(entry.file);
      preloadsSet.add(mainScript);

      cachedManifestMtime = stat.mtimeMs;
      cachedAssets = {
        useViteDev: false,
        styles: Array.from(stylesSet),
        scripts: [mainScript],
        preloads: Array.from(preloadsSet),
      };
      return cachedAssets;
    } catch {
      return { useViteDev: false, styles: [], scripts: [], preloads: [] };
    }
  };

  const buildSsoBootstrap = (req: Request, res: Response, unifiedShell: boolean, moduleMode?: 'saraban' | 'surveys') => {
    const ssoUser = buildScheduleSsoPayload(res.locals.currentUser || null);
    if (!ssoUser) return null;
    const sid = req.sessionId || '';
    const yearStr = String(new Date().getFullYear());
    const schedSettings = store.getSystemSettings();
    return {
      authenticated: true,
      unifiedShell,
      ...(moduleMode ? { moduleMode } : {}),
      ssoSource: 'schedule',
      user: ssoUser,
      sid,
      version: String(store.getLatestVersion() || '').trim().replace(/^v/i, ''),
      footerText: String(schedSettings?.footer_text || '').replace(/\{YEAR\}/g, yearStr).trim(),
    };
  };

  const injectBootstrapIntoStandaloneHtml = (html: string, req: Request, res: Response): string => {
    const bootstrapPayload = buildSsoBootstrap(req, res, false);
    if (!bootstrapPayload) return html;
    const scriptTag = `<script>window.__SARABAN_SSO_BOOTSTRAP__=${serializeInlineJson(bootstrapPayload)};</script>`;
    if (html.includes('</head>')) {
      return html.replace('</head>', `${scriptTag}</head>`);
    }
    return html.replace('</body>', `${scriptTag}</body>`);
  };

  // Mount integrated Saraban subsystem backend under /saraban
  // Shares EDMS single verified session (dpmpry_sid) and unified MySQL DB (MYSQL_*).
  try {
    const sarabanApp = await initSarabanSubApp();
    router.use('/saraban', (req: Request, res: Response, next: NextFunction) => {
      const p = req.path || '/';
      const isSarabanBackendRoute =
        p === '/api' ||
        p.startsWith('/api/') ||
        p.startsWith('/uploads/');
      if (!isSarabanBackendRoute) {
        return next();
      }

      const scheduleUser = res.locals.currentUser || null;
      (req as any).__scheduleAuthUser = buildScheduleSsoPayload(scheduleUser);

      // Translate X-HTTP-Method-Override for POST-tunneled PUT/DELETE/PATCH (resilient against proxy/WAF method blocks)
      const overrideHeader = String(req.headers['x-http-method-override'] || '').trim().toUpperCase();
      if (req.method === 'POST' && (overrideHeader === 'PUT' || overrideHeader === 'DELETE' || overrideHeader === 'PATCH')) {
        req.method = overrideHeader;
      }

      if ((p === '/api' || p.startsWith('/api/')) && !isSarabanPublicApi(p, req.method)) {
        if (!scheduleUser) {
          res.status(401).json({
            success: false,
            authenticated: false,
            loginUrl: '/login',
            error: 'กรุณาเข้าสู่ระบบผ่านระบบหลัก EDMS',
          });
          return;
        }
      }

      return sarabanApp(req, res, next);
    });
  } catch (err: any) {
    console.error('[Saraban] Failed to initialize Saraban sub-app:', err?.message || err);
  }

  // Primary EDMS Core Portal Hub (desktop: /core, /edms-core | mobile: /m_core)
  const renderEdmsCorePortal = (expectedDevice: 'desktop' | 'mobile') => async (req: Request, res: Response): Promise<void> => {
    const startMs = Date.now();
    const pairedPath = expectedDevice === 'desktop' ? '/m_core' : '/core';
    if (redirectIfWrongDevice(req, res, expectedDevice, pairedPath)) return;

    await store.ensureSynced().catch(() => undefined);
    const data = store.getData();
    const now = getBangkokNow();
    const today = formatYMD(now);
    const currentUser = res.locals.currentUser || null;
    const canViewPrivate = Boolean(
      currentUser && hasPermission(currentUser.role, 'view_private_live_board')
    );

    const activeEvents = (data.events || []).filter((ev: any) => {
      if (ev.is_deleted) return false;
      if (!canViewPrivate && Number(ev.is_private) === 1) return false;
      return true;
    });
    const todayEventsCount = activeEvents.filter(
      (ev: any) => ev.date === today && ev.status !== 'ยกเลิก' && ev.status !== 'เลื่อน'
    ).length;
    const upcomingEventsCount = activeEvents.filter(
      (ev: any) => (ev.date || '') >= today && ev.status !== 'ยกเลิก' && ev.status !== 'เลื่อน'
    ).length;

    const categoryNameMap = new Map<string, string>();
    for (const cat of data.event_categories || []) {
      if (cat?.id != null) categoryNameMap.set(String(cat.id), String(cat.name || 'ภารกิจ'));
    }

    const upcomingEventsPreview = activeEvents
      .filter((ev: any) => (ev.date || '') >= today && ev.status !== 'ยกเลิก' && ev.status !== 'เลื่อน')
      .sort((a: any, b: any) => {
        const dCmp = String(a.date || '').localeCompare(String(b.date || ''));
        if (dCmp !== 0) return dCmp;
        return String(a.time_from || '').localeCompare(String(b.time_from || ''));
      })
      .slice(0, 8)
      .map((ev: any) => {
        const fromStr = formatTimeHM(ev.time_from);
        const toStr = ev.time_to ? formatTimeHM(ev.time_to) : '';
        const timeStr = toStr && toStr !== '--:--' ? `${fromStr}–${toStr}` : `${fromStr}`;
        return {
          id: ev.id,
          date: String(ev.date || ''),
          dateThai: formatThaiShortDate(ev.date),
          timeStr,
          title: String(ev.title || 'ไม่ระบุวาระงาน'),
          location: String(ev.location || '—'),
          chairman: String(ev.chairman || '—'),
          categoryName: categoryNameMap.get(String(ev.category_id ?? '')) || String(ev.category_name || 'วาระงาน'),
          status: String(ev.status || 'กำลังจะมาถึง'),
          isToday: ev.date === today,
        };
      });

    const sarabanInstalled = isModuleInstalled('saraban');
    const scheduleInstalled = isModuleInstalled('schedule');
    const surveysInstalled = isModuleInstalled('surveys');
    const installedModulesList = listInstalledModules();
    const allModulesList = listAllModules();

    const sarabanSummary = (currentUser && sarabanInstalled)
      ? await getSarabanCoreSummary()
      : {
          inboxCount: 0,
          unreadInboxCount: 0,
          outboxCount: 0,
          adminDocsCount: 0,
          circularCount: 0,
          internalCount: 0,
          totalDocs: 0,
          workflowCount: 0,
          folderCount: 0,
          mode: getSarabanDbStatus().mode,
          recentDocs: [],
        };

    const surveysSummary = (currentUser && surveysInstalled)
      ? await getSurveysCoreSummary()
      : {
          totalSurveys: 0,
          publishedSurveys: 0,
          draftSurveys: 0,
          totalResponses: 0,
          totalViews: 0,
          completionRate: 0,
          rsvpCount: 0,
          satisfactionCount: 0,
          mode: getSarabanDbStatus().mode,
        };

    const scheduleMysql = store.getMysqlStatus();
    const sarabanDb = getSarabanDbStatus();
    const recentChangelogs = [...(data.changelog || [])]
      .sort((a: any, b: any) => String(b.created_at || b.date || '').localeCompare(String(a.created_at || a.date || '')))
      .slice(0, 6)
      .map((log: any) => ({
        id: log.id,
        version: String(log.version || '1.0').replace(/^v/i, ''),
        date: String(log.date || log.created_at || '').slice(0, 10),
        dateThai: formatThaiShortDate(String(log.date || log.created_at || '').slice(0, 10)),
        title: String(log.title || log.description || 'อัปเดตแพลตฟอร์ม EDMS'),
        category: String(log.category || log.type || 'Update'),
      }));
    const activeDutyRecords = [...(data.person_leaves || []), ...(data.person_travels || [])].filter(
      (rec) => String(rec.end_datetime || '').slice(0, 10) >= today
    );

    res.render('edms_core', {
      isMobile: expectedDevice === 'mobile',
      todayIso: today,
      sarabanInstalled,
      scheduleInstalled,
      surveysInstalled,
      installedModules: installedModulesList,
      allModulesCount: allModulesList.length,
      coreStats: {
        personnelCount: (data.responsible_persons || []).length,
        departmentsCount: (data.department_options || []).length,
        usersCount: (data.users || []).length,
        onlineUsersCount: getActiveLoggedInUsersCount(),
        dbMode: scheduleMysql.connected || sarabanDb.online ? 'unified_mysql' : 'local_json',
        dbOnline: Boolean(scheduleMysql.connected || sarabanDb.online),
        dbName: scheduleMysql.database || sarabanDb.database || 'local_store',
        ssoEnabled: true,
      },
      sarabanSummary,
      surveysSummary,
      scheduleSummary: {
        todayEventsCount: scheduleInstalled ? todayEventsCount : 0,
        upcomingEventsCount: scheduleInstalled ? upcomingEventsCount : 0,
        totalEventsCount: scheduleInstalled ? activeEvents.length : 0,
        dutyActiveCount: scheduleInstalled ? activeDutyRecords.length : 0,
      },
      upcomingEventsPreview: scheduleInstalled ? upcomingEventsPreview : [],
      recentChangelogs,
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  };

  router.get(['/core', '/edms-core'], renderEdmsCorePortal('desktop'));
  router.get('/m_core', renderEdmsCorePortal('mobile'));

  // Unified Shell hosting the Saraban Subsystem (desktop: /edms, /saraban-system | mobile: /m_edms)
  const renderUnifiedEdms = (expectedDevice: 'desktop' | 'mobile') => (req: Request, res: Response): void => {
    const startMs = Date.now();
    const pairedPath = expectedDevice === 'desktop' ? '/m_edms' : '/edms';
    if (redirectIfWrongDevice(req, res, expectedDevice, pairedPath)) return;

    // Seamless redirect for legacy bookmarks pointing to /edms?tab=surveys
    if (String(req.query?.tab || '').toLowerCase() === 'surveys') {
      const target = expectedDevice === 'mobile' ? '/m_surveys' : '/surveys';
      res.redirect(302, appendDeviceQuery(req, target));
      return;
    }

    const bootstrapPayload = buildSsoBootstrap(req, res, true, 'saraban');
    const sarabanAssets = getManifestAssets();

    res.render('edms', {
      isMobile: expectedDevice === 'mobile',
      sarabanAssets,
      sarabanBootstrapJson: serializeInlineJson(bootstrapPayload),
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  };

  router.get(['/edms', '/saraban-system'], requireAuth, renderUnifiedEdms('desktop'));
  router.get('/m_edms', requireAuth, renderUnifiedEdms('mobile'));

  // Unified Shell hosting the standalone Surveys & Evaluation Module (desktop: /surveys | mobile: /m_surveys)
  const renderSurveysModule = (expectedDevice: 'desktop' | 'mobile') => (req: Request, res: Response): void => {
    const startMs = Date.now();
    const pairedPath = expectedDevice === 'desktop' ? '/m_surveys' : '/surveys';
    if (redirectIfWrongDevice(req, res, expectedDevice, pairedPath)) return;

    if (!isModuleInstalled('surveys')) {
      const isAdmin = res.locals.currentUser?.role === 'admin';
      res.status(404).render('module_uninstalled', {
        isMobile: expectedDevice === 'mobile',
        moduleId: 'surveys',
        moduleName: 'ระบบแบบสำรวจและประเมินผล',
        moduleDescription: 'โมดูลแบบสำรวจและประเมินผลถูกถอดการติดตั้งออกจากระบบ EDMS Core ชั่วคราว (ข้อมูลเดิมในฐานข้อมูลยังอยู่ครบถ้วน)',
        canReinstall: isAdmin,
        csrfToken: isAdmin ? getOrCreateUpdateCsrfToken(req) : '',
      });
      return;
    }

    const bootstrapPayload = buildSsoBootstrap(req, res, true, 'surveys');
    const sarabanAssets = getManifestAssets();

    res.render('surveys', {
      isMobile: expectedDevice === 'mobile',
      sarabanAssets,
      sarabanBootstrapJson: serializeInlineJson(bootstrapPayload),
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  };

  router.get('/surveys', requireAuth, renderSurveysModule('desktop'));
  router.get('/m_surveys', requireAuth, renderSurveysModule('mobile'));

  // Public survey viewer friendly shortcut (for QR codes & shared links)
  router.get('/public/survey/:id', (req: Request, res: Response) => {
    const id = encodeURIComponent(String(req.params.id || ''));
    const qsIdx = req.originalUrl.indexOf('?');
    const qs = qsIdx >= 0 ? req.originalUrl.slice(qsIdx) : '';
    res.redirect(302, `/saraban/public/survey/${id}${qs}`);
  });

  // Standalone static & public viewer routes under /saraban/*
  const buildWorkspaceRedirectUrl = (req: Request): string => {
    const targetBase = isEffectiveMobile(req) ? '/m_edms' : '/edms';
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(req.query || {})) {
      if (k === 'embed' || k === '_sid' || k === 'sid') continue;
      if (typeof v === 'string') qs.set(k, v);
    }
    const queryStr = qs.toString();
    return appendDeviceQuery(req, queryStr ? `${targetBase}?${queryStr}` : targetBase);
  };

  if (useViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });

    router.use((req: Request, res: Response, next: NextFunction) => {
      const p = req.path || '/';
      const isViteAsset =
        p.startsWith('/saraban/@') ||
        p.startsWith('/saraban/src/') ||
        p.startsWith('/saraban/node_modules/') ||
        p.startsWith('/saraban/assets/') ||
        p.startsWith('/@vite') ||
        p.startsWith('/@react-refresh') ||
        p.startsWith('/src/') ||
        p.startsWith('/node_modules/');
      if (isViteAsset) {
        return vite.middlewares(req, res, next);
      }
      return next();
    });

    const handleSarabanDevRoute = async (req: Request, res: Response, next: NextFunction) => {
      const subPath = (req.path || '/').replace(/^\/saraban(?=\/|$)/, '') || '/';
      if (!isSarabanPublicPath(subPath, req.query)) {
        if (!req.session?.logged_in || !res.locals.currentUser) {
          req.session.redirect_after_login = '/edms';
          res.redirect(302, '/login');
          return;
        }
        res.redirect(302, buildWorkspaceRedirectUrl(req));
        return;
      }
      try {
        const htmlPath = path.join(appRoot, 'index.html');
        let template = fs.readFileSync(htmlPath, 'utf-8');
        template = await vite.transformIndexHtml(req.originalUrl, template);
        template = injectBootstrapIntoStandaloneHtml(template, req, res);
        res.status(200).set({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        }).end(template);
      } catch (e) {
        next(e);
      }
    };

    router.get('/saraban', handleSarabanDevRoute);
    router.get('/saraban/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/saraban/api/')) return next();
      return handleSarabanDevRoute(req, res, next);
    });
  } else if (fs.existsSync(distDir)) {
    router.use('/saraban/assets', express.static(path.join(distDir, 'assets'), {
      maxAge: '1y',
      immutable: true,
    }));
    router.use('/saraban/src/assets', express.static(path.join(distDir, 'src', 'assets'), {
      maxAge: '7d',
    }));

    const handleSarabanDistRoute = (req: Request, res: Response, next: NextFunction) => {
      const subPath = (req.path || '/').replace(/^\/saraban(?=\/|$)/, '') || '/';
      if (!isSarabanPublicPath(subPath, req.query)) {
        if (!req.session?.logged_in || !res.locals.currentUser) {
          req.session.redirect_after_login = '/edms';
          res.redirect(302, '/login');
          return;
        }
        res.redirect(302, buildWorkspaceRedirectUrl(req));
        return;
      }
      try {
        if (!fs.existsSync(distIndexPath)) return next();
        const stat = fs.statSync(distIndexPath);
        if (!cachedDistHtml || cachedDistMtime !== stat.mtimeMs) {
          cachedDistHtml = fs.readFileSync(distIndexPath, 'utf-8');
          cachedDistMtime = stat.mtimeMs;
        }
        const html = injectBootstrapIntoStandaloneHtml(cachedDistHtml, req, res);
        res.status(200).set({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        }).end(html);
      } catch (err) {
        next(err);
      }
    };

    router.get('/saraban', handleSarabanDistRoute);
    router.get('/saraban/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/saraban/api/')) return next();
      return handleSarabanDistRoute(req, res, next);
    });
  }

  return router;
}
