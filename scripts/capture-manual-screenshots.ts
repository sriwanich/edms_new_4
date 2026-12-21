import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express, { Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
import { createRequire } from 'node:module';

import publicRoutes from '../src/routes/public.ts';
import authRoutes from '../src/routes/auth.ts';
import adminRoutes from '../src/routes/admin.ts';
import apiRoutes from '../src/routes/api.ts';
import apiV1Router from '../src/routes/apiV1.ts';
import apiManagementAdminRouter from '../src/routes/apiManagementAdmin.ts';
import integrationsRoutes from '../src/routes/integrations.ts';
import maintenanceRoutes from '../src/routes/maintenance.ts';
import smartUpdateRoutes from '../src/routes/smartUpdate.ts';
import { sessionMiddleware } from '../src/middleware/session.ts';
import { attachAuthUser, verifyRequestOrigin } from '../src/middleware/auth.ts';
import { attachModulePreloadMiddleware } from '../src/middleware/modulePreload.ts';
import { createRuntimePluginsRouter } from '../src/smartUpdate/pluginManager.ts';
import { attachFrontendReleaseMiddleware } from '../src/smartUpdate/frontendEngine.ts';
import { rememberAppBaseUrlFromRequest } from '../src/services/lineService.ts';
import {
  uploadsDir,
  getFallbackUploadsDir,
  getPublicUploadsDir,
  resolveUploadedFilePath,
} from '../src/utils/uploads.ts';
import { store } from '../src/db/store.ts';

const require = createRequire(import.meta.url);
const playwrightCorePath = '/usr/local/share/bun-global/node_modules/playwright-core';
const chromiumExecutable = '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

interface CaptureJob {
  filename: string;
  route: string;
  viewport: 'desktop' | 'mobile';
  auth: boolean;
  waitMs?: number;
  fullPage?: boolean;
  clipViewport?: boolean;
  action?: (page: any) => Promise<void>;
}

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

async function startCaptureServer(): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  const root = process.cwd();
  app.set('view engine', 'ejs');
  app.set('views', path.join(root, 'views'));
  app.set('trust proxy', true);

  app.use('/uploads', express.static(uploadsDir));
  const fallbackDir = getFallbackUploadsDir();
  if (fallbackDir !== uploadsDir) app.use('/uploads', express.static(fallbackDir));
  app.use('/uploads', express.static(getPublicUploadsDir()));
  app.get('/uploads/*', (req, res, next) => {
    const rel = String((req.params as Record<string, unknown>)[0] || '').trim();
    const resolved = rel ? resolveUploadedFilePath(rel) : null;
    if (resolved) {
      res.sendFile(resolved);
      return;
    }
    next();
  });

  attachFrontendReleaseMiddleware(app, root);
  attachModulePreloadMiddleware(app, root);
  app.use(express.static(path.join(root, 'public')));

  app.use((req, _res, next) => {
    rememberAppBaseUrlFromRequest(req);
    next();
  });
  app.use(express.urlencoded({ extended: true, limit: '16mb' }));
  app.use(express.json({ limit: '16mb' }));
  app.use(cookieParser());
  app.use(sessionMiddleware);

  // Ephemeral local capture auth bootstrap (loopback only)
  app.get('/__capture_auth', (req: Request, res: Response) => {
    const users = store.getData().users || [];
    const admin = users.find((u) => u.role === 'admin') || users[0];
    if (!admin) {
      res.status(500).send('No admin user available');
      return;
    }
    req.session.user_id = admin.id;
    req.session.username = admin.username;
    req.session.role = admin.role;
    req.session.logged_in = true;
    req.session.login_at = Date.now();
    req.session.last_active_at = Date.now();
    const sid = req.saveSession ? req.saveSession() : '';
    res.json({ ok: true, username: admin.username, hasSid: Boolean(sid) });
  });

  app.use(verifyRequestOrigin);
  app.use(attachAuthUser);
  app.use((req, res, next) => {
    if (req.query.__capture_standard === '1' && res.locals.currentUser) {
      res.locals.currentUser = { ...res.locals.currentUser, report_compact_only: false };
    }
    const host = String(req.get('host') || '127.0.0.1');
    res.locals.requestOrigin = `http://${host}`;
    res.locals.canonicalUrl = `http://${host}${req.path}`;
    next();
  });

  app.use(publicRoutes);
  app.use(authRoutes);
  app.use(adminRoutes);
  app.use(apiRoutes);
  app.use('/api/v1', apiV1Router);
  app.use(apiManagementAdminRouter);
  app.use(integrationsRoutes);
  app.use(maintenanceRoutes);
  app.use('/api/plugins', createRuntimePluginsRouter());
  app.use(smartUpdateRoutes);

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ success: false, message: 'API route not found' });
      return;
    }
    res.redirect('/');
  });

  return await new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 18080;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function dismissCookieBannerAndStabilize(page: any): Promise<void> {
  await page.evaluate(() => {
    try {
      localStorage.setItem('appTheme', 'light');
      localStorage.setItem('dpmpry_cache_consent', 'accepted');
      localStorage.setItem('dpmpry_cookie_consent_v1', JSON.stringify({ status: 'accepted', ts: Date.now() }));
      document.documentElement.setAttribute('data-theme', 'light');
    } catch {}
    const selectors = [
      '#cacheConsentBanner',
      '.cache-consent-banner',
      '#cookieConsentBanner',
      '.cookie-consent-banner',
      '#smart-update-toast-stack',
      '.smart-update-toast',
    ];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => {
        (el as HTMLElement).style.display = 'none';
      });
    }
    // Replace any broken local /uploads/ avatar images cleanly with crisp initial SVG circles
    document.querySelectorAll('img').forEach((img) => {
      if (img.complete && img.naturalWidth === 0) {
        const src = String(img.getAttribute('src') || '');
        if (src.includes('/uploads/') || img.classList.contains('header-user-avatar') || img.closest('[data-live-user-avatar-box]')) {
          const alt = String(img.getAttribute('alt') || img.closest('[data-initial]')?.getAttribute('data-initial') || 'ผ').trim();
          const ch = (alt.replace(/^รูปโปรไฟล์\s*/i, '').trim()[0] || 'ณ').toUpperCase();
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#18181b"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#fafafa" font-family="sans-serif" font-weight="700" font-size="28">${ch}</text></svg>`;
          img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        }
      }
    });
    // Replace ephemeral loopback port in API Base URL display with canonical domain for clean manual shots
    const baseUrlEl = document.getElementById('baseApiUrlDisplay');
    if (baseUrlEl && String(baseUrlEl.textContent || '').includes('127.0.0.1')) {
      baseUrlEl.textContent = 'https://schedule.dpmpry.online/api/v1';
    }
  });
}

function getJobs(sampleEventId: number): CaptureJob[] {
  return [
    // Chapter 1: Public PC & Mobile
    { filename: 'ch01_desktop.webp', route: '/desktop', viewport: 'desktop', auth: false, waitMs: 700 },
    { filename: 'ch01_calendar.webp', route: '/calendar', viewport: 'desktop', auth: false, waitMs: 700 },
    { filename: 'ch01_cards.webp', route: '/cards', viewport: 'desktop', auth: false, waitMs: 600 },
    { filename: 'ch01_shows.webp', route: '/shows', viewport: 'desktop', auth: false, waitMs: 700 },
    { filename: 'ch01_login.webp', route: '/login', viewport: 'desktop', auth: false, waitMs: 700 },
    { filename: 'ch01_privacy.webp', route: '/privacy', viewport: 'desktop', auth: false, waitMs: 600 },
    { filename: 'ch01_mobile.webp', route: '/mobile', viewport: 'mobile', auth: false, waitMs: 700 },
    { filename: 'ch01_calendar_mobile.webp', route: '/calendar', viewport: 'mobile', auth: false, waitMs: 700 },
    { filename: 'ch01_cards_mobile.webp', route: '/cards', viewport: 'mobile', auth: false, waitMs: 600 },
    { filename: 'ch01_login_mobile.webp', route: '/login', viewport: 'mobile', auth: false, waitMs: 700 },

    // Chapter 2: Profile, Passkey, Recovery & Mobile Mode
    {
      filename: 'ch02_profile_edit.webp',
      route: '/dashboard?open_profile=1',
      viewport: 'desktop',
      auth: true,
      waitMs: 900,
      action: async (page) => {
        await page.evaluate(() => {
          const body = document.querySelector('#profileModal .modal-body-custom') as HTMLElement | null;
          if (body) {
            body.scrollTop = 95;
          }
        });
        await page.waitForTimeout(250);
      },
    },
    { filename: 'ch02_forgot_password.webp', route: '/forgot_password', viewport: 'desktop', auth: false, waitMs: 600 },
    { filename: 'ch02_mobile.webp', route: '/mobile', viewport: 'mobile', auth: true, waitMs: 700 },
    {
      filename: 'ch02_mobile_drawer.webp',
      route: '/mobile',
      viewport: 'mobile',
      auth: true,
      waitMs: 700,
      action: async (page) => {
        await page.evaluate(() => {
          if (typeof (window as any).openMobileDrawer === 'function') {
            (window as any).openMobileDrawer();
          } else {
            const tab = document.querySelector('.mobile-edge-tab') as HTMLElement | null;
            if (tab) tab.click();
          }
        });
        await page.waitForTimeout(450);
      },
    },
    {
      filename: 'ch02_profile_edit_mobile.webp',
      route: '/m_dashboard?open_profile=1',
      viewport: 'mobile',
      auth: true,
      waitMs: 900,
      action: async (page) => {
        await page.evaluate(() => {
          const body = document.querySelector('#profileModal .modal-body') as HTMLElement | null;
          if (body) {
            body.scrollTop = 185;
          }
        });
        await page.waitForTimeout(250);
      },
    },
    { filename: 'ch02_forgot_password_mobile.webp', route: '/forgot_password', viewport: 'mobile', auth: false, waitMs: 600 },

    // Chapter 3: Dashboard (PC & Mobile), System Health & Reboot, & Private Board
    { filename: 'ch03_dashboard.webp', route: '/dashboard', viewport: 'desktop', auth: true, waitMs: 1100 },
    {
      filename: 'ch03_dashboard_system.webp',
      route: '/dashboard',
      viewport: 'desktop',
      auth: true,
      waitMs: 1000,
      action: async (page) => {
        await page.evaluate(() => {
          const footer = document.querySelector('#dRebootServerBtn')?.closest('.dash-section-wrap') as HTMLElement | null;
          if (footer) footer.scrollIntoView({ block: 'end', behavior: 'instant' as ScrollBehavior });
        });
        await page.waitForTimeout(300);
      },
    },
    { filename: 'ch03_shows_private.webp', route: '/shows', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch03_dashboard_mobile.webp', route: '/m_dashboard', viewport: 'mobile', auth: true, waitMs: 1100 },
    {
      filename: 'ch03_dashboard_system_mobile.webp',
      route: '/m_dashboard',
      viewport: 'mobile',
      auth: true,
      waitMs: 1000,
      action: async (page) => {
        await page.evaluate(() => {
          const footer = document.querySelector('#mRebootServerBtn')?.closest('section') as HTMLElement | null;
          if (footer) footer.scrollIntoView({ block: 'end', behavior: 'instant' as ScrollBehavior });
        });
        await page.waitForTimeout(300);
      },
    },

    // Chapter 4: Manage Events, Add/Edit, Trash, Old Events
    { filename: 'ch04_manage.webp', route: '/manage', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch04_addevent.webp', route: '/addEvent', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch04_editevent.webp', route: `/editEvent?id=${sampleEventId}`, viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch04_trash.webp', route: '/trash', viewport: 'desktop', auth: true, waitMs: 600 },
    { filename: 'ch04_oldevents.webp', route: '/old_events', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch04_manage_mobile.webp', route: '/m_manage', viewport: 'mobile', auth: true, waitMs: 700 },
    { filename: 'ch04_addevent_mobile.webp', route: '/addEvent', viewport: 'mobile', auth: true, waitMs: 700 },
    { filename: 'ch04_oldevents_mobile.webp', route: '/m_old_events', viewport: 'mobile', auth: true, waitMs: 700 },

    // Chapter 5: Reports A4 & Compact 7-day (PC & Mobile)
    { filename: 'ch05_report.webp', route: '/report?__capture_standard=1', viewport: 'desktop', auth: true, waitMs: 800 },
    { filename: 'ch05_report_compact.webp', route: '/report?format=compact', viewport: 'desktop', auth: true, waitMs: 800 },
    { filename: 'ch05_report_mobile.webp', route: '/report?__capture_standard=1', viewport: 'mobile', auth: true, waitMs: 800 },
    { filename: 'ch05_report_compact_mobile.webp', route: '/report?format=compact', viewport: 'mobile', auth: true, waitMs: 800 },

    // Chapter 6: Personnel, Positions, Duty Status, Ceremonial Teams
    { filename: 'ch06_persons.webp', route: '/persons', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch06_positions.webp', route: '/positions', viewport: 'desktop', auth: true, waitMs: 600 },
    { filename: 'ch06_dutystatus.webp', route: '/duty-status', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch06_ceremonial.webp', route: '/ceremonial-teams', viewport: 'desktop', auth: true, waitMs: 600 },
    { filename: 'ch06_persons_mobile.webp', route: '/persons', viewport: 'mobile', auth: true, waitMs: 700 },
    { filename: 'ch06_dutystatus_mobile.webp', route: '/duty-status', viewport: 'mobile', auth: true, waitMs: 700 },

    // Chapter 7: Master Data
    { filename: 'ch07_departments.webp', route: '/departments', viewport: 'desktop', auth: true, waitMs: 600 },
    { filename: 'ch07_chairman.webp', route: '/chairman', viewport: 'desktop', auth: true, waitMs: 600 },
    { filename: 'ch07_dress.webp', route: '/dress', viewport: 'desktop', auth: true, waitMs: 600 },
    { filename: 'ch07_categories.webp', route: '/categories', viewport: 'desktop', auth: true, waitMs: 600 },
    { filename: 'ch07_departments_mobile.webp', route: '/departments', viewport: 'mobile', auth: true, waitMs: 600 },

    // Chapter 8: Integrations Hub
    { filename: 'ch08_integrations.webp', route: '/integrations', viewport: 'desktop', auth: true, waitMs: 800 },
    { filename: 'ch08_integrations_line.webp', route: '/integrations?tab=line', viewport: 'desktop', auth: true, waitMs: 900 },
    { filename: 'ch08_integrations_drive.webp', route: '/integrations?tab=drive', viewport: 'desktop', auth: true, waitMs: 800 },
    { filename: 'ch08_integrations_sync.webp', route: '/integrations?tab=sync', viewport: 'desktop', auth: true, waitMs: 800 },
    { filename: 'ch08_integrations_mobile.webp', route: '/integrations', viewport: 'mobile', auth: true, waitMs: 800 },

    // Chapter 9: Enterprise API & Webhooks
    { filename: 'ch09_api_management.webp', route: '/api-management', viewport: 'desktop', auth: true, waitMs: 800 },
    {
      filename: 'ch09_api_keys.webp',
      route: '/api-management',
      viewport: 'desktop',
      auth: true,
      waitMs: 700,
      action: async (page) => {
        await page.evaluate(() => {
          const btn = document.querySelector('#tab-btn-keys') as HTMLElement | null;
          if (btn) btn.click();
          const nav = document.querySelector('.api-nav-row');
          if (nav) nav.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
        });
        await page.waitForTimeout(450);
      },
    },
    {
      filename: 'ch09_api_webhooks.webp',
      route: '/api-management',
      viewport: 'desktop',
      auth: true,
      waitMs: 700,
      action: async (page) => {
        await page.evaluate(() => {
          const btn = document.querySelector('#tab-btn-webhooks') as HTMLElement | null;
          if (btn) btn.click();
          const nav = document.querySelector('.api-nav-row');
          if (nav) nav.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
        });
        await page.waitForTimeout(450);
      },
    },
    {
      filename: 'ch09_api_docs_tester.webp',
      route: '/api-management',
      viewport: 'desktop',
      auth: true,
      waitMs: 700,
      action: async (page) => {
        await page.evaluate(() => {
          const btn = document.querySelector('#tab-btn-docs') as HTMLElement | null;
          if (btn) btn.click();
          const nav = document.querySelector('.api-nav-row');
          if (nav) nav.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
        });
        await page.waitForTimeout(450);
      },
    },
    { filename: 'ch09_api_mobile.webp', route: '/m_api_management', viewport: 'mobile', auth: true, waitMs: 800 },

    // Chapter 10: Users, Passkey/Social, RBAC Permissions, Online Users, Audit
    { filename: 'ch09_setting.webp', route: '/setting', viewport: 'desktop', auth: true, waitMs: 800 },
    { filename: 'ch09_permissions.webp', route: '/permissions', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch09_onlineusers.webp', route: '/online-users', viewport: 'desktop', auth: true, waitMs: 900 },
    { filename: 'ch09_audit.webp', route: '/audit', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch10_setting_mobile.webp', route: '/m_setting', viewport: 'mobile', auth: true, waitMs: 800 },
    { filename: 'ch10_audit_mobile.webp', route: '/m_audit', viewport: 'mobile', auth: true, waitMs: 700 },

    // Chapter 11: System Settings (7 tabs), Fail2Ban, 2FA, Backup, Duplicate Files, Smart Updates, Changelogs, Manual
    { filename: 'ch10_systemsettings.webp', route: '/system-settings', viewport: 'desktop', auth: true, waitMs: 800 },
    {
      filename: 'ch10_systemsettings_fail2ban.webp',
      route: '/system-settings',
      viewport: 'desktop',
      auth: true,
      waitMs: 800,
      action: async (page) => {
        await page.evaluate(() => {
          const btn = document.querySelector('#btn-tab-fail2ban') as HTMLElement | null;
          if (btn) btn.click();
          else if (typeof (window as any).switchSysTab === 'function') (window as any).switchSysTab('tab-fail2ban');
          const nav = document.querySelector('#btn-tab-fail2ban')?.parentElement;
          if (nav) nav.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
        });
        await page.waitForTimeout(550);
      },
    },
    {
      filename: 'ch10_systemsettings_totp.webp',
      route: '/system-settings',
      viewport: 'desktop',
      auth: true,
      waitMs: 800,
      action: async (page) => {
        await page.evaluate(() => {
          const btn = document.querySelector('#btn-tab-totp') as HTMLElement | null;
          if (btn) btn.click();
          else if (typeof (window as any).switchSysTab === 'function') (window as any).switchSysTab('tab-totp');
          const nav = document.querySelector('#btn-tab-totp')?.parentElement;
          if (nav) nav.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
        });
        await page.waitForTimeout(550);
      },
    },
    { filename: 'ch10_backup.webp', route: '/backup', viewport: 'desktop', auth: true, waitMs: 800 },
    { filename: 'ch10_duplicatefiles.webp', route: '/duplicate-files', viewport: 'desktop', auth: true, waitMs: 800 },
    {
      filename: 'ch10_smartupdates.webp',
      route: '/smart-updates',
      viewport: 'desktop',
      auth: true,
      waitMs: 900,
      action: async (page) => {
        await page.evaluate(() => {
          const lb = document.getElementById('suLiveBar');
          if (lb && String(lb.textContent || '').includes('คีย์เข้ารหัสไม่ตรงกับเครื่องนี้')) {
            lb.style.display = 'none';
          }
        });
      },
    },
    { filename: 'ch10_changelogs.webp', route: '/changelogs', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch10_add_changelog.webp', route: '/add_changelog', viewport: 'desktop', auth: true, waitMs: 700 },
    { filename: 'ch10_manual_studio.webp', route: '/manual', viewport: 'desktop', auth: true, waitMs: 800 },
    {
      filename: 'ch10_manual_editor.webp',
      route: '/manual',
      viewport: 'desktop',
      auth: true,
      waitMs: 800,
      action: async (page) => {
        await page.evaluate(() => {
          if (typeof (window as any).openManualEditorModal === 'function') {
            (window as any).openManualEditorModal(undefined, 'screenshots');
          }
        });
        await page.waitForTimeout(600);
      },
    },
    { filename: 'ch11_systemsettings_mobile.webp', route: '/m_system_settings', viewport: 'mobile', auth: true, waitMs: 800 },
    { filename: 'ch11_backup_mobile.webp', route: '/backup', viewport: 'mobile', auth: true, waitMs: 800 },
    { filename: 'ch11_manual_mobile.webp', route: '/manual', viewport: 'mobile', auth: true, waitMs: 800 },
  ];
}

async function run(): Promise<void> {
  const { chromium } = require(playwrightCorePath);
  const outDir = path.resolve(process.cwd(), 'public', 'images', 'manual');
  fs.mkdirSync(outDir, { recursive: true });

  const events = store.getData().events || [];
  const sampleEventId =
    events.find((e) => Number(e.id) === 1377)?.id ||
    events[0]?.id ||
    1377;

  // In-memory only: temporarily allow admin capture session to render Standard A4 report cleanly
  const users = store.getData().users || [];
  const admin = users.find((u) => u.role === 'admin') || users[0];
  const prevCompactOnly = admin ? admin.report_compact_only : undefined;
  if (admin) admin.report_compact_only = false;

  const { server, baseUrl } = await startCaptureServer();
  const browser = await chromium.launch({
    executablePath: chromiumExecutable,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const guestDesktopCtx = await browser.newContext({
      viewport: { width: 1360, height: 840 },
      deviceScaleFactor: 1,
      userAgent: DESKTOP_UA,
    });
    const guestMobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      userAgent: MOBILE_UA,
    });
    const adminDesktopCtx = await browser.newContext({
      viewport: { width: 1360, height: 840 },
      deviceScaleFactor: 1,
      userAgent: DESKTOP_UA,
    });
    const adminMobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      userAgent: MOBILE_UA,
    });

    // Bootstrap authenticated cookies on admin contexts
    for (const ctx of [adminDesktopCtx, adminMobileCtx]) {
      const p = await ctx.newPage();
      await p.goto(`${baseUrl}/__capture_auth`, { waitUntil: 'networkidle' });
      await p.evaluate(() => {
        localStorage.setItem('appTheme', 'light');
        localStorage.setItem('dpmpry_cache_consent', 'accepted');
        localStorage.setItem('dpmpry_cookie_consent_v1', JSON.stringify({ status: 'accepted', ts: Date.now() }));
      });
      await p.close();
    }
    for (const ctx of [guestDesktopCtx, guestMobileCtx]) {
      const p = await ctx.newPage();
      await p.goto(`${baseUrl}/healthz`, { waitUntil: 'domcontentloaded' });
      await p.evaluate(() => {
        localStorage.setItem('appTheme', 'light');
        localStorage.setItem('dpmpry_cache_consent', 'accepted');
        localStorage.setItem('dpmpry_cookie_consent_v1', JSON.stringify({ status: 'accepted', ts: Date.now() }));
      });
      await p.close();
    }

    const onlyArg = process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length) || '';
    const allJobs = getJobs(sampleEventId);
    const jobs = onlyArg ? allJobs.filter((j) => j.filename.includes(onlyArg) || j.route.includes(onlyArg)) : allJobs;
    console.log(`Capturing ${jobs.length} manual screenshots (PC & Mobile)...`);

    let okCount = 0;
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      const ctx = job.auth
        ? job.viewport === 'mobile'
          ? adminMobileCtx
          : adminDesktopCtx
        : job.viewport === 'mobile'
          ? guestMobileCtx
          : guestDesktopCtx;

      const page = await ctx.newPage();
      try {
        await page.goto(`${baseUrl}${job.route}`, { waitUntil: 'networkidle', timeout: 20000 }).catch(async () => {
          await page.waitForLoadState('domcontentloaded');
        });
        await dismissCookieBannerAndStabilize(page);
        if (job.waitMs) await page.waitForTimeout(job.waitMs);
        if (job.action) {
          await job.action(page);
          await dismissCookieBannerAndStabilize(page);
        }

        const pngBuf: Buffer = await page.screenshot({
          type: 'png',
          fullPage: Boolean(job.fullPage),
        });

        const targetWidth = job.viewport === 'mobile' ? 460 : 1280;
        const outPath = path.join(outDir, job.filename);
        await sharp(pngBuf)
          .resize({ width: targetWidth, withoutEnlargement: true })
          .webp({ quality: 86, effort: 4 })
          .toFile(outPath);

        const stat = fs.statSync(outPath);
        okCount++;
        console.log(`  [${String(i + 1).padStart(2, '0')}/${jobs.length}] ${job.filename} (${job.viewport}, ${(stat.size / 1024).toFixed(1)} KB)`);
      } finally {
        await page.close();
      }
    }

    console.log(`Completed ${okCount}/${jobs.length} screenshots cleanly.`);
    await guestDesktopCtx.close();
    await guestMobileCtx.close();
    await adminDesktopCtx.close();
    await adminMobileCtx.close();
  } finally {
    if (admin && prevCompactOnly !== undefined) {
      admin.report_compact_only = prevCompactOnly;
    }
    await browser.close();
    server.close();
  }
}

void run().catch((err) => {
  console.error('Capture failed:', err);
  process.exit(1);
});
