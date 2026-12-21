import './src/env.ts';
import fs from 'fs';
import path from 'path';
import express, { Request, Response, NextFunction } from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';

import { sessionMiddleware, hydrateSessionsFromMysql, flushSessionsSync } from './src/middleware/session.ts';
import { attachAuthUser, verifyRequestOrigin } from './src/middleware/auth.ts';
import { attachModulePreloadMiddleware } from './src/middleware/modulePreload.ts';
import { store } from './src/db/store.ts';
import { startGoogleOAuthAutoRenewScheduler } from './src/services/googleCalendarService.ts';
import { runDiskHygieneMaintenance } from './src/services/systemHealthAlertService.ts';

import publicRouter from './src/routes/public.ts';
import authRouter from './src/routes/auth.ts';
import apiRouter from './src/routes/api.ts';
import apiV1Router from './src/routes/apiV1.ts';
import apiManagementAdminRouter from './src/routes/apiManagementAdmin.ts';
import integrationsRouter from './src/routes/integrations.ts';
import maintenanceRouter from './src/routes/maintenance.ts';
import smartUpdateRouter from './src/routes/smartUpdate.ts';
import adminRouter from './src/routes/admin.ts';
import { createEdmsRouter } from './src/routes/edms.ts';

import { getSarabanDbStatus } from './src/saraban/server.ts';

// Global crash-prevention listeners for uptime & stability
process.on('uncaughtException', (err: any) => {
  console.error('[ResilienceGuard] Uncaught Exception prevented from crashing server:', err?.message || err);
});
process.on('unhandledRejection', (reason: any) => {
  console.error('[ResilienceGuard] Unhandled Rejection prevented from crashing server:', reason?.message || reason);
});

const appRoot = process.cwd();

// Parse CLI args for --port / -p and --host / -h if passed by platform runner
const args = process.argv.slice(2);
let cliPort: number | null = null;
let cliHost: string | null = null;
for (let i = 0; i < args.length; i++) {
  if ((args[i] === '--port' || args[i] === '-p') && args[i + 1]) {
    const p = Number(args[i + 1]);
    if (Number.isFinite(p) && p > 0) cliPort = p;
    i++;
  } else if ((args[i] === '--host' || args[i] === '-h') && args[i + 1]) {
    cliHost = args[i + 1];
    i++;
  }
}

const PORT = cliPort || Number(process.env.PORT || process.env.DEFAULT_APP_PORT || 3000) || 3000;
const HOST = cliHost || process.env.HOST || '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

async function bootstrapServer() {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(appRoot, 'views'));

  app.use(compression({
    filter: (req, res) => {
      if (req.path === '/api/events' || req.path === '/saraban/api/events') return false;
      if (String(req.headers.accept || '').includes('text/event-stream')) return false;
      return compression.filter(req, res);
    },
  }));
  app.use(cookieParser());
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // Baseline security headers (iframe-compatible: intentionally omits X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Expose unified uploads directory (Schedule + Saraban use distinct subfolders)
  const uploadsDir = path.join(appRoot, 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  app.use('/uploads', express.static(uploadsDir, { maxAge: '7d' }));

  // Serve public assets at both / (Schedule) and /saraban (Saraban SPA)
  const publicDir = path.join(appRoot, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir, { maxAge: isProd ? '7d' : 0 }));
    app.use('/saraban', express.static(publicDir, { maxAge: isProd ? '7d' : 0 }));
  }

  // Health & unified database status endpoint (exposes zero secrets/passwords)
  app.get('/api/platform/status', (_req: Request, res: Response) => {
    const sarabanDb = getSarabanDbStatus();
    const scheduleMysql = store.getMysqlStatus();
    res.json({
      ok: true,
      platform: {
        name: 'Electronic Document Management System (EDMS)',
        nameThai: 'ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)',
        role: 'core',
        mountedAt: '/core',
        coreServices: [
          'unified-sso-auth',
          'rbac-permissions',
          'organization-directory',
          'audit-trail',
          'backup-restore',
          'api-management',
          'smart-update-engine',
        ],
        databaseEnvPrefix: 'MYSQL_*',
        database: scheduleMysql.database || sarabanDb.database,
        host: scheduleMysql.host || sarabanDb.host,
        port: sarabanDb.port,
        configured: scheduleMysql.configured || sarabanDb.configured,
        online: scheduleMysql.connected || sarabanDb.online,
        mode: sarabanDb.online || scheduleMysql.connected ? 'unified_mysql' : 'local_json',
      },
      subsystems: {
        saraban: {
          name: 'ระบบสารบรรณอิเล็กทรอนิกส์',
          role: 'subsystem',
          mountedAt: '/edms',
          mobileMountedAt: '/m_edms',
          apiPrefix: '/saraban/api/*',
          databaseEnvPrefix: 'MYSQL_*',
          database: sarabanDb.database,
          host: sarabanDb.host,
          port: sarabanDb.port,
          configured: sarabanDb.configured,
          online: sarabanDb.online,
          mode: sarabanDb.mode,
          usersOverlayTable: 'saraban_users',
        },
        schedule: {
          name: 'ระบบปฏิทินและนัดหมาย',
          role: 'subsystem',
          mountedAt: '/desktop',
          mobileMountedAt: '/mobile',
          apiPrefix: '/api/*',
          databaseEnvPrefix: 'MYSQL_*',
          database: scheduleMysql.database || sarabanDb.database,
          online: scheduleMysql.connected,
        },
      },
    });
  });

  // ── Unified Session & Auth Middleware (single login across Schedule + Saraban) ──
  attachModulePreloadMiddleware(app, appRoot);
  app.use(sessionMiddleware);
  app.use(attachAuthUser);
  app.use(verifyRequestOrigin);

  // ── Mount Unified Schedule & Saraban EDMS Routers ──
  const distIndexPath = path.join(appRoot, 'dist', 'index.html');
  const useViteDev = process.env.SARABAN_USE_VITE_DEV === '1' || (!isProd && !fs.existsSync(distIndexPath));
  const edmsRouter = await createEdmsRouter({ appRoot, isProd, useViteDev });

  app.use('/api/v1', apiV1Router);
  app.use('/', edmsRouter);
  app.use('/', apiManagementAdminRouter);
  app.use('/', publicRouter);
  app.use('/', authRouter);
  app.use('/', apiRouter);
  app.use('/', integrationsRouter);
  app.use('/', maintenanceRouter);
  app.use('/', smartUpdateRouter);
  app.use('/', adminRouter);

  // Global error handler
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    console.error('[Server Error]', req.method, req.originalUrl, err?.message || err);
    if (res.headersSent) return;
    if (req.path.startsWith('/api/') || req.path.startsWith('/saraban/api/')) {
      res.status(err?.status || 500).json({
        success: false,
        ok: false,
        error: err?.message || 'เกิดข้อผิดพลาดภายในระบบ',
      });
      return;
    }
    res.status(err?.status || 500).send(
      `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>เกิดข้อผิดพลาด</title></head>` +
      `<body style="font-family:'Anuphan',sans-serif;background:#fafafa;color:#0a0a0a;padding:40px;text-align:center;">` +
      `<h2>เกิดข้อผิดพลาดภายในระบบ</h2><p><a href="/core">กลับศูนย์กลางระบบ EDMS</a></p></body></html>`
    );
  });

  // Start background Schedule services gracefully
  void store.getData();
  hydrateSessionsFromMysql().catch(() => undefined);
  startGoogleOAuthAutoRenewScheduler();
  setTimeout(() => {
    try { runDiskHygieneMaintenance(); } catch {}
  }, 30_000).unref?.();

  const server = app.listen(PORT, HOST, () => {
    console.log(`✅ Electronic Document Management System (EDMS Core) running on http://${HOST}:${PORT}`);
    console.log(`   ├─ Database (Unified MySQL)   : ${process.env.MYSQL_DATABASE || 'local_store'} (${process.env.MYSQL_HOST || 'not configured'})`);
    console.log(`   ├─ EDMS Core Portal           : http://${HOST}:${PORT}/core`);
    console.log(`   ├─ Subsystem: Saraban         : http://${HOST}:${PORT}/edms`);
    console.log(`   └─ Subsystem: Schedule        : http://${HOST}:${PORT}/desktop`);
  });

  const gracefulShutdown = () => {
    try { flushSessionsSync(); } catch {}
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', gracefulShutdown);
  process.on('SIGTERM', gracefulShutdown);
}

bootstrapServer().catch((err) => {
  console.error('❌ Fatal server bootstrap error:', err);
  process.exit(1);
});
