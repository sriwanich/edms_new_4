import { Router, Request, Response } from 'express';
import multer from 'multer';
import { store } from '../db/store.ts';
import { hasPermission, requireAdmin, requirePermission } from '../middleware/auth.ts';
import {
  getOrCreateUpdateCsrfToken,
  isProtectedPath,
  smartUpdateRateLimit,
  verifyUpdateCsrf,
} from '../smartUpdate/security.ts';
import {
  appendUpdateLog,
  getUpdateLockState,
  getUpdateLogs,
  getUpdatePolicy,
  getUpdateProgress,
  listPreUpdateBackups,
  progressEmitter,
  saveUpdatePolicy,
} from '../smartUpdate/backupAndLock.ts';
import {
  buildSignedWorkspaceManifest,
  listSavedManifests,
  saveManifestRecord,
  validateUpdateManifest,
} from '../smartUpdate/manifestEngine.ts';
import {
  deployFrontendIncrementalRelease,
  getActiveFrontendFilesIndex,
  getFrontendReleaseDetail,
  getFrontendStatus,
  getLocalWorkspaceFileDiff,
  rollbackFrontendRelease,
} from '../smartUpdate/frontendEngine.ts';
import {
  listRuntimePlugins,
  reloadRuntimePlugin,
  rollbackRuntimePlugin,
} from '../smartUpdate/pluginManager.ts';
import {
  deployBackendCoreZeroDowntime,
  detectPleskEnvironment,
  getWorkersOverview,
  rollbackBackendWorker,
} from '../smartUpdate/workerManager.ts';
import {
  getMigrationsOverview,
  rollbackLastMigration,
  runPendingMigrations,
} from '../smartUpdate/migrationManager.ts';
import {
  bumpPatchVersion,
  checkForUpdatesNow,
  getCachedAvailableManifest,
  smartUpdateAlertEmitter,
} from '../smartUpdate/updateScheduler.ts';
import {
  applyMultipleUploadedFiles,
  commitStagedUpdateArchive,
  listEditableWorkspaceFiles,
  readWorkspaceTextFile,
  saveWorkspaceFileAndApply,
  stageUpdateArchivePreview,
} from '../smartUpdate/workspaceEditorAndUpload.ts';
import {
  autoCheckGithubRemoteSilent,
  checkGithubRemoteUpdates,
  configureAndTestGithubRepo,
  disconnectGithubRepo,
  getGithubPublicStatus,
  getGithubStagedFileDiff,
  getLatestGithubStagedPreview,
  githubUpdateEmitter,
  listAccessibleGithubRepositories,
  reconcileGithubStatusBeforeRender,
  stageGithubRepositoryPreview,
  syncAndDeployFromGithub,
  syncGithubStateFromMysqlSafe,
} from '../smartUpdate/githubUpdater.ts';
import { GitHubPublicStatus, GitHubSourceMode, UpdateManifest } from '../smartUpdate/types.ts';
import { formatDateTimeSQL, formatThaiDate, formatYMD, getBangkokNow } from '../utils/thai.ts';

const router = Router();
const smartUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB max per file/package
    files: 30,
  },
});

function getActor(req: Request, res: Response): { username: string; name: string } {
  const user = (res.locals.currentUser || null) as {
    username?: string;
    first_name?: string;
    last_name?: string;
  } | null;
  const username = String(user?.username || req.session?.username || 'admin');
  const fullName = user
    ? `${user.first_name || ''} ${user.last_name || ''}`.trim() || username
    : username;
  return { username, name: fullName };
}

function decodeBase64Utf8(b64: unknown): string | undefined {
  if (typeof b64 !== 'string' || !b64.trim()) return undefined;
  return Buffer.from(b64, 'base64').toString('utf8');
}

function safeSync<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

async function withTimeoutFallback<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function summarizeManifestForDashboard(manifest: UpdateManifest | null) {
  if (!manifest) return null;
  const files = Array.isArray(manifest.files) ? manifest.files : [];
  return {
    ...manifest,
    files: files.slice(0, 60).map((f) => ({
      path: f.path,
      sha256: f.sha256,
      size: f.size,
      action: f.action,
      category: f.category,
      target: f.target,
    })),
    totalFiles: files.length,
    changedFiles: files.filter((f) => f.action !== 'unchanged').length,
  };
}

async function buildFullDashboardStatus() {
  const currentVersion = safeSync(() => store.getLatestVersion(), '1.0.0');
  const fe = safeSync(() => getFrontendStatus(), {
    activeReleaseId: null,
    activeVersion: currentVersion,
    previousReleaseId: null,
    previousVersion: null,
    activatedAt: null,
    filesCount: 0,
    totalBytes: 0,
    manifestSha256: '',
    releases: [],
  });
  const plugins = safeSync(() => listRuntimePlugins(), []);
  const envFallback = safeSync(() => detectPleskEnvironment(), {
    isPassenger: false,
    passengerEnv: null,
    passengerBaseUri: null,
    blueGreenSupervisor: false,
    runtimeMode: 'standalone-node' as const,
    appRoot: process.cwd(),
    documentRoot: `${process.cwd()}/public`,
    nodeVersion: process.version,
    npmVersion: 'npm',
    restartTriggerFile: `${process.cwd()}/tmp/restart.txt`,
    restartTriggerWritable: false,
    port: process.env.PORT || 3000,
  });
  const [workers] = await Promise.all([
    withTimeoutFallback(getWorkersOverview(), 2000, {
      environment: envFallback,
      state: {
        activeSlot: 'A' as const,
        currentReleaseDir: process.cwd(),
        previousReleaseDir: null,
        slotA: {
          slot: 'A' as const,
          role: 'production' as const,
          pid: process.pid,
          port: Number(process.env.PORT || 3000),
          releaseId: 'core-active-initial',
          version: currentVersion,
          status: 'healthy' as const,
          activeConnections: 0,
          startedAt: null,
          lastHealthCheckAt: null,
          checks: { httpHealth: true, dbConnectivity: true, apiCompatibility: true, authSystem: true },
        },
        slotB: {
          slot: 'B' as const,
          role: 'standby' as const,
          pid: null,
          port: null,
          releaseId: 'standby',
          version: currentVersion,
          status: 'stopped' as const,
          activeConnections: 0,
          startedAt: null,
          lastHealthCheckAt: null,
          checks: { httpHealth: false, dbConnectivity: false, apiCompatibility: false, authSystem: false },
        },
      },
    }),
    reconcileGithubStatusBeforeRender(1200).catch(() => getGithubPublicStatus()),
  ]);
  const migrations = safeSync(() => getMigrationsOverview(), {
    items: [],
    history: [],
    pendingCount: 0,
    appliedCount: 0,
  });
  const policy = safeSync(() => getUpdatePolicy(), {
    autoCheckEnabled: true,
    autoApplyFrontend: false,
    autoApplyPlugins: false,
    checkIntervalMinutes: 1,
    maintenanceMode: false,
    maintenanceMessage: 'ระบบกำลังอัปเดตเวอร์ชันแบบ Zero-Downtime กรุณารอสักครู่',
    lastCheckedAt: null,
    latestAvailableVersion: null,
    latestAvailableReleaseId: null,
    manifestFeedUrl: '',
  });
  const lock = safeSync(() => getUpdateLockState(), {
    locked: false,
    lockId: null,
    operation: null,
    lockedBy: null,
    lockedAt: null,
    expiresAt: null,
  });
  const progress = safeSync(() => getUpdateProgress(), {
    active: false,
    jobId: null,
    mode: null,
    stage: 'idle' as const,
    percent: 0,
    downloadProgress: 0,
    verificationProgress: 0,
    deploymentProgress: 0,
    healthCheckStatus: 'pending' as const,
    message: 'พร้อมรับการอัปเดต',
    startedAt: null,
    finishedAt: null,
    error: null,
  });
  const backups = safeSync(() => listPreUpdateBackups(), []);
  const manifests = safeSync(() => listSavedManifests(10), []);
  const allLogs = safeSync(() => getUpdateLogs(undefined, 200), []);
  const cachedManifest = safeSync(() => getCachedAvailableManifest(), null);
  const github = safeSync(() => getGithubPublicStatus(), {
    enabled: false,
    repo: '',
    owner: '',
    name: '',
    branch: 'main',
    sourceMode: 'branch' as const,
    releaseTag: '',
    subPath: '',
    includeCore: false,
    autoDeployOnCheck: false,
    lastCheckedAt: null,
    lastRemoteCommitSha: null,
    lastRemoteCommitMessage: null,
    lastRemoteCommitDate: null,
    lastRemoteAuthor: null,
    lastRemoteReleaseTag: null,
    lastSyncedCommitSha: null,
    lastSyncedReleaseTag: null,
    lastSyncedAt: null,
    lastRepoVisibility: 'unknown' as const,
    lastError: null,
    hasToken: false,
    tokenSource: 'none' as const,
    tokenMasked: null,
    hasPendingUpdate: false,
    storageSource: 'default' as const,
  });

  return {
    currentVersion,
    latestVersion: policy.latestAvailableVersion || currentVersion,
    nodeVersion: process.version,
    nodeUptimeSec: Math.round(process.uptime()),
    frontend: fe,
    plugins,
    workers,
    migrations,
    policy,
    lock,
    progress,
    backups,
    manifests: manifests.map((m) => summarizeManifestForDashboard(m)),
    cachedManifest: summarizeManifestForDashboard(cachedManifest),
    github,
    logs: {
      update: allLogs.filter((l) => l.category === 'update').slice(0, 50),
      deployment: allLogs.filter((l) => l.category === 'deployment').slice(0, 50),
      error: allLogs.filter((l) => l.category === 'error').slice(0, 50),
      security: allLogs.filter((l) => l.category === 'security').slice(0, 50),
    },
    fileCategoriesSummary: [
      { code: 'A', label: 'เปลี่ยนได้โดยไม่ต้อง Build', target: 'public/*, views/*.ejs, dist/assets/*, data/holidays/*', restart: false },
      { code: 'B', label: 'Build ใหม่เฉพาะส่วน', target: 'index.html, src/App.tsx, src/main.tsx, src/index.css', restart: false },
      { code: 'C', label: 'Backend Runtime Reload', target: 'plugins/*/*.mjs, plugin.manifest.json', restart: false },
      { code: 'D', label: 'Backend Core (Worker Switching)', target: 'server.ts, src/routes/*, src/db/*, src/middleware/*, package.json', restart: true },
      { code: 'E', label: 'Configuration Reloadable', target: 'smart-updates/config/*, system_settings, role_permissions', restart: false },
      { code: 'F', label: 'ห้ามแก้ไขอัตโนมัติ (Protected)', target: '.env*, uploads/*, data/schedule_store.json, data/backups/*, keys/*', restart: false },
    ],
  };
}

function buildAdminLocalUpdatePayload() {
  const fe = getFrontendStatus();
  const policy = getUpdatePolicy();
  const cached = getCachedAvailableManifest();
  const changedFilesCount = cached
    ? cached.files.filter((f) => f.action !== 'unchanged').length
    : 0;
  const releaseId = policy.latestAvailableReleaseId || null;
  const version = policy.latestAvailableVersion || null;
  const hasPendingUpdate = Boolean(
    (releaseId && releaseId !== fe.activeReleaseId) || changedFilesCount > 0
  );
  return {
    hasPendingUpdate,
    releaseId: hasPendingUpdate ? releaseId || cached?.release_id || null : null,
    version: hasPendingUpdate ? version || cached?.version || null : null,
    changedFilesCount: hasPendingUpdate ? changedFilesCount : 0,
    lastCheckedAt: policy.lastCheckedAt || null,
  };
}

function buildAdminGithubPayload(req: Request, gh: GitHubPublicStatus) {
  const prog = getUpdateProgress();
  const enabled = Boolean(gh.enabled && gh.repo);
  return {
    enabled,
    hasPendingUpdate: Boolean(enabled && gh.hasPendingUpdate),
    repo: gh.repo || '',
    branch: gh.branch || 'main',
    sourceMode: gh.sourceMode,
    releaseTag: gh.lastRemoteReleaseTag || gh.releaseTag || null,
    commitSha: gh.lastRemoteCommitSha || null,
    shortSha: gh.lastRemoteCommitSha ? gh.lastRemoteCommitSha.slice(0, 7) : null,
    commitMessage: gh.lastRemoteCommitMessage || '',
    commitAuthor: gh.lastRemoteAuthor || '',
    commitDate: gh.lastRemoteCommitDate || '',
    lastSyncedCommitSha: gh.lastSyncedCommitSha || null,
    lastCheckedAt: gh.lastCheckedAt || null,
    includeCore: Boolean(gh.includeCore),
    syncActive: Boolean(prog.active && prog.operation === 'github-sync'),
    csrfToken: enabled && gh.hasPendingUpdate ? getOrCreateUpdateCsrfToken(req) : undefined,
    localUpdate: buildAdminLocalUpdatePayload(),
  };
}

// ── Public Client Version Check (Zero Secrets; Admin gets GitHub + local Smart Update alert) ──────────────────────────────────
router.get('/api/smart-update/client-version', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const fe = getFrontendStatus();
  const policy = getUpdatePolicy();

  const currentUser = (res.locals.currentUser || null) as { role?: string } | null;
  const isAdmin = Boolean(
    req.session?.logged_in &&
    currentUser?.role === 'admin' &&
    hasPermission(currentUser.role, 'manage_smart_updates')
  );

  let githubUpdate: Record<string, unknown> | null = null;
  let localUpdate: ReturnType<typeof buildAdminLocalUpdatePayload> | null = null;
  if (isAdmin) {
    localUpdate = buildAdminLocalUpdatePayload();
    const preGh = getGithubPublicStatus();
    if (preGh.enabled && preGh.repo) {
      if (policy.autoCheckEnabled) {
        const intervalMs = Math.max(1, Math.min(1440, Number(policy.checkIntervalMinutes || 1))) * 60_000;
        void autoCheckGithubRemoteSilent({ minIntervalMs: intervalMs, actor: 'admin-auto-poll' }).catch(() => undefined);
      }
      githubUpdate = buildAdminGithubPayload(req, preGh);
    }
  }

  res.json({
    ok: true,
    appVersion: store.getLatestVersion(),
    frontendReleaseId: fe.activeReleaseId,
    frontendVersion: fe.activeVersion,
    maintenanceMode: Boolean(policy.maintenanceMode),
    maintenanceMessage: policy.maintenanceMessage || '',
    isAdmin,
    githubUpdate,
    localUpdate,
  });
});

// ── Worker B Internal Readiness Probe (Health, DB, API Compatibility, Auth) ──────────────────────────────────────
router.get('/api/smart-update/worker-probe', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const data = store.getData();
  const mysql = store.getMysqlStatus();
  const dbReady = Boolean(data && Array.isArray(data.events) && Array.isArray(data.users));
  const apiReady = Boolean(Array.isArray(data.event_categories) && Array.isArray(data.department_options));
  const authReady = Boolean(data.users && data.users.length > 0 && store.getRolePermissions());
  res.json({
    ok: dbReady && apiReady && authReady,
    pid: process.pid,
    slot: process.env.SMART_UPDATE_SLOT || 'A',
    version: store.getLatestVersion(),
    dbReady,
    apiReady,
    authReady,
    mysqlConfigured: mysql.configured,
    mysqlConnected: mysql.connected,
    eventsCount: data.events?.length || 0,
    usersCount: data.users?.length || 0,
    checkedAt: formatDateTimeSQL(getBangkokNow()),
  });
});

// ── Admin Smart Update Dashboard Page ────────────────────────────────────────────────────────────────────────────
router.get(
  ['/smart-updates', '/smart_updates', '/hot_updates', '/hot-updates', '/m_smart_updates'],
  requireAdmin,
  requirePermission('manage_smart_updates'),
  async (req: Request, res: Response, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      const startMs = Date.now();
      const today = formatYMD(getBangkokNow());
      const status = await buildFullDashboardStatus();
      const csrfToken = getOrCreateUpdateCsrfToken(req);

      res.render(
        'smart_updates',
        {
          pageTitle: 'Enterprise Smart Update Engine',
          pageIcon: 'bi-rocket-takeoff-fill',
          activeNav: 'hot_updates',
          currentDateThai: formatThaiDate(today, true, true),
          currentVersion: store.getLatestVersion(),
          smartStatus: status,
          smartCsrfToken: csrfToken,
          generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
        },
        (renderErr, html) => {
          if (renderErr) {
            next(renderErr);
            return;
          }
          if (!res.headersSent) {
            res.send(html);
          }
        }
      );
    } catch (err) {
      next(err);
    }
  }
);

// ── Admin Protected APIs ─────────────────────────────────────────────────────────────────────────────────────────
router.get(
  '/api/smart-update/status',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const status = await buildFullDashboardStatus();
      res.json({
        ok: true,
        csrfToken: getOrCreateUpdateCsrfToken(req),
        ...status,
      });
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'ไม่สามารถโหลดสถานะระบบได้' });
    }
  }
);

router.get(
  '/api/smart-update/progress/stream',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  (req: Request, res: Response) => {
    req.setTimeout(0);
    res.setTimeout(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let isClosed = false;
    const sendEvent = (payload: unknown) => {
      if (isClosed || res.writableEnded || res.destroyed) return;
      try {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      } catch {
        cleanup();
      }
    };

    const cleanup = () => {
      if (isClosed) return;
      isClosed = true;
      clearInterval(keepalive);
      progressEmitter.off('progress', listener);
    };

    try {
      res.write(': sse connected\n\n');
    } catch {
      return;
    }

    sendEvent(getUpdateProgress());
    const listener = (state: unknown) => sendEvent(state);
    progressEmitter.on('progress', listener);

    const keepalive = setInterval(() => {
      if (isClosed || res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      try {
        res.write(': keepalive\n\n');
      } catch {
        cleanup();
      }
    }, 15000);
    if (typeof keepalive.unref === 'function') keepalive.unref();

    req.on('close', cleanup);
    res.on('close', cleanup);
  }
);

router.get(
  '/api/smart-update/github/stream',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  (req: Request, res: Response) => {
    req.setTimeout(0);
    res.setTimeout(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let isClosed = false;
    let lastPayloadJson = '';

    const pushCurrentStatus = (force = false) => {
      if (isClosed || res.writableEnded || res.destroyed) return;
      try {
        const gh = getGithubPublicStatus();
        const payload = buildAdminGithubPayload(req, gh);
        const serialized = JSON.stringify(payload);
        if (!force && serialized === lastPayloadJson) return;
        lastPayloadJson = serialized;
        res.write(`data: ${serialized}\n\n`);
      } catch {
        cleanup();
      }
    };

    const onGithubStatus = () => pushCurrentStatus(false);
    const onLocalUpdate = () => pushCurrentStatus(false);
    const onProgress = (prog: { operation?: string | null; active?: boolean } | null) => {
      if (prog && prog.operation === 'github-sync') {
        pushCurrentStatus(false);
      }
    };

    const cleanup = () => {
      if (isClosed) return;
      isClosed = true;
      clearInterval(keepalive);
      githubUpdateEmitter.off('status', onGithubStatus);
      smartUpdateAlertEmitter.off('update', onLocalUpdate);
      progressEmitter.off('progress', onProgress);
    };

    try {
      res.write(': github sse connected\n\n');
    } catch {
      return;
    }

    pushCurrentStatus(true);

    const initialGh = getGithubPublicStatus();
    const policy = getUpdatePolicy();
    if (initialGh.enabled && initialGh.repo && policy.autoCheckEnabled) {
      const intervalMs = Math.max(1, Math.min(1440, Number(policy.checkIntervalMinutes || 1))) * 60_000;
      void autoCheckGithubRemoteSilent({ minIntervalMs: intervalMs, actor: 'admin-sse-connect' }).catch(() => undefined);
    }

    githubUpdateEmitter.on('status', onGithubStatus);
    smartUpdateAlertEmitter.on('update', onLocalUpdate);
    progressEmitter.on('progress', onProgress);

    const keepalive = setInterval(() => {
      if (isClosed || res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      try {
        res.write(': keepalive\n\n');
      } catch {
        cleanup();
      }
    }, 15000);
    if (typeof keepalive.unref === 'function') keepalive.unref();

    req.on('close', cleanup);
    res.on('close', cleanup);
  }
);

router.post(
  '/api/smart-update/check',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(30, 60_000),
  verifyUpdateCsrf,
  (req: Request, res: Response) => {
    const actor = getActor(req, res);
    const result = checkForUpdatesNow(actor.username);
    res.json({
      ...result,
      changedFiles: result.manifest.files.filter((f) => f.action !== 'unchanged').slice(0, 100),
    });
  }
);

router.post(
  '/api/smart-update/manifest/generate',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(30, 60_000),
  verifyUpdateCsrf,
  (req: Request, res: Response) => {
    const actor = getActor(req, res);
    const rawScope = String(req.body?.scope || 'frontend');
    const scope = (['frontend', 'plugin', 'core', 'full'].includes(rawScope) ? rawScope : 'frontend') as
      | 'frontend'
      | 'plugin'
      | 'core'
      | 'full';
    const baseVer = store.getLatestVersion().split('-')[0] || '3.2.0';
    const version = String(req.body?.version || bumpPatchVersion(baseVer)).trim();
    const description = String(req.body?.description || `Signed ${scope} release manifest`).trim();
    const includeContentBase64 = Boolean(req.body?.includeContentBase64);

    const manifest = buildSignedWorkspaceManifest({
      version,
      description,
      scope,
      compareAgainstFiles: getActiveFrontendFilesIndex(),
      includeContentBase64,
    });
    saveManifestRecord(manifest);

    appendUpdateLog({
      category: 'security',
      level: 'info',
      action: 'MANIFEST_SIGNED',
      actor: actor.username,
      releaseId: manifest.release_id,
      version: manifest.version,
      detail: `สร้างและลงนาม Update Manifest (${scope}, ${manifest.files.length} ไฟล์)`,
    });

    res.json({ ok: true, manifest });
  }
);

router.post(
  '/api/smart-update/manifest/verify',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(30, 60_000),
  verifyUpdateCsrf,
  (req: Request, res: Response) => {
    const actor = getActor(req, res);
    let manifestObj = req.body?.manifest;
    if (typeof manifestObj === 'string') {
      try {
        manifestObj = JSON.parse(manifestObj);
      } catch {
        res.status(400).json({ ok: false, message: 'JSON Manifest ไม่ถูกต้อง' });
        return;
      }
    }
    const report = validateUpdateManifest(manifestObj as Partial<UpdateManifest>);
    appendUpdateLog({
      category: 'security',
      level: report.valid ? 'success' : 'warn',
      action: 'MANIFEST_VERIFY',
      actor: actor.username,
      releaseId: (manifestObj as Partial<UpdateManifest>)?.release_id || null,
      detail: report.valid
        ? 'ตรวจสอบลายเซ็นดิจิทัลและ SHA256 ผ่านสมบูรณ์'
        : `Manifest ไม่ผ่านการตรวจสอบ: ${report.errors.join('; ')}`,
    });
    res.json({ ok: report.valid, report });
  }
);

router.post(
  '/api/smart-update/deploy/frontend',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(20, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    try {
      const actor = getActor(req, res);
      let manifest: UpdateManifest | null = null;
      if (req.body?.manifest) {
        try {
          manifest = typeof req.body.manifest === 'string' ? JSON.parse(req.body.manifest) : req.body.manifest;
        } catch {
          res.status(400).json({ ok: false, message: 'JSON Manifest ไม่ถูกต้อง' });
          return;
        }
      } else {
        const baseVer = getFrontendStatus().activeVersion.split('-')[0] || '3.2.0';
        const version = String(req.body?.version || bumpPatchVersion(baseVer));
        manifest = buildSignedWorkspaceManifest({
          version,
          description: String(req.body?.description || 'Incremental Frontend Sync (Zero Node Restart)'),
          scope: 'frontend',
          compareAgainstFiles: getActiveFrontendFilesIndex(),
          includeContentBase64: true,
        });
      }

      const result = await deployFrontendIncrementalRelease({
        manifest: manifest!,
        actor: actor.username,
      });
      store.logAudit(actor.username, actor.name, 'SMART_UPDATE_FRONTEND', 'system', result.release?.releaseId || null, result.message);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'อัปเดต Frontend ไม่สำเร็จ' });
    }
  }
);

router.get(
  '/api/smart-update/frontend/release/:releaseId',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const releaseId = String(req.params.releaseId || '').trim();
    if (!releaseId || !/^[a-zA-Z0-9._-]+$/.test(releaseId)) {
      res.status(400).json({ ok: false, message: 'รหัส Release ไม่ถูกต้อง' });
      return;
    }
    const release = getFrontendReleaseDetail(releaseId);
    if (!release) {
      res.status(404).json({ ok: false, message: 'ไม่พบข้อมูล Frontend Release ที่ระบุ' });
      return;
    }
    res.json({ ok: true, release });
  }
);

router.get(
  '/api/smart-update/local-diff/file',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  (req: Request, res: Response) => {
    try {
      const relPath = typeof req.query?.path === 'string' ? req.query.path.trim() : '';
      if (!relPath) {
        res.status(400).json({ ok: false, message: 'กรุณาระบุ path ของไฟล์' });
        return;
      }
      const diff = getLocalWorkspaceFileDiff(relPath);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, diff });
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ไม่สามารถอ่าน Diff ของไฟล์ได้' });
    }
  }
);

router.post(
  '/api/smart-update/deploy/plugin',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(20, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    try {
      const actor = getActor(req, res);
      const pluginId = String(req.body?.pluginId || '').trim();
      const decodedCode = decodeBase64Utf8(req.body?.codeBase64);
      const newEntryCode = decodedCode !== undefined ? decodedCode : typeof req.body?.code === 'string' ? req.body.code : undefined;
      const newVersion = typeof req.body?.version === 'string' ? req.body.version.trim() : undefined;
      const newDescription = typeof req.body?.description === 'string' ? req.body.description.trim() : undefined;

      if (!pluginId) {
        res.status(400).json({ ok: false, message: 'กรุณาระบุ pluginId' });
        return;
      }

      const result = await reloadRuntimePlugin({
        pluginId,
        actor: actor.username,
        newEntryCode,
        newVersion,
        newDescription,
      });
      store.logAudit(actor.username, actor.name, 'SMART_UPDATE_PLUGIN', 'system', pluginId, result.message);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'Hot-Reload Plugin ไม่สำเร็จ' });
    }
  }
);

router.post(
  '/api/smart-update/deploy/core',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(10, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    try {
      const actor = getActor(req, res);
      let manifest: UpdateManifest | undefined;
      if (req.body?.manifest) {
        try {
          manifest = typeof req.body.manifest === 'string' ? JSON.parse(req.body.manifest) : req.body.manifest;
        } catch {
          res.status(400).json({ ok: false, message: 'JSON Manifest ไม่ถูกต้อง' });
          return;
        }
      } else {
        const baseVer = store.getLatestVersion().split('-')[0] || '3.2.0';
        manifest = buildSignedWorkspaceManifest({
          version: String(req.body?.version || bumpPatchVersion(baseVer)),
          description: 'Zero-Downtime Core Worker B Staging & Switch',
          scope: 'core',
          includeContentBase64: false,
        });
      }

      const result = await deployBackendCoreZeroDowntime({
        manifest,
        actor: actor.username,
      });
      store.logAudit(actor.username, actor.name, 'SMART_UPDATE_CORE', 'system', manifest?.release_id || null, result.message);
      res.status(result.ok ? 200 : 500).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'ปรับใช้ Core Worker B ไม่สำเร็จ' });
    }
  }
);

router.post(
  '/api/smart-update/deploy/full',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(10, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    try {
      const actor = getActor(req, res);
      let manifest: UpdateManifest | null = null;
      if (req.body?.manifest) {
        try {
          manifest = typeof req.body.manifest === 'string' ? JSON.parse(req.body.manifest) : req.body.manifest;
        } catch {
          res.status(400).json({ ok: false, message: 'JSON Manifest ไม่ถูกต้อง' });
          return;
        }
      } else {
        const baseVer = store.getLatestVersion().split('-')[0] || '3.2.0';
        manifest = buildSignedWorkspaceManifest({
          version: bumpPatchVersion(baseVer),
          description: 'Smart Orchestrated Update (Migrations + Frontend + Plugins)',
          scope: 'full',
          compareAgainstFiles: getActiveFrontendFilesIndex(),
          includeContentBase64: true,
        });
      }

      const validation = validateUpdateManifest(manifest!);
      if (!validation.valid) {
        res.status(400).json({ ok: false, message: validation.errors.join('; '), report: validation });
        return;
      }

      const migRes = await runPendingMigrations(actor.username);
      const feRes = await deployFrontendIncrementalRelease({ manifest: manifest!, actor: actor.username });
      const plugins = listRuntimePlugins();
      const pluginResults = [];
      for (const p of plugins) {
        pluginResults.push(await reloadRuntimePlugin({ pluginId: p.id, actor: actor.username }));
      }

      let coreRes: Awaited<ReturnType<typeof deployBackendCoreZeroDowntime>> | null = null;
      if (validation.summary.coreFiles > 0 && manifest!.backend?.strategy !== 'runtime-plugin' && manifest!.backend?.strategy !== 'none') {
        coreRes = await deployBackendCoreZeroDowntime({ manifest: manifest!, actor: actor.username });
      }

      const ok = migRes.ok && feRes.ok && pluginResults.every((r) => r.ok) && (coreRes ? coreRes.ok : true);
      res.status(ok ? 200 : 500).json({
        ok,
        message: ok
          ? 'ดำเนินการ Smart Update สำเร็จครบทุกขั้นตอน'
          : 'มีบางขั้นตอนที่ไม่สำเร็จ (ระบบดำเนินการ Rollback อัตโนมัติแล้ว)',
        migrations: migRes,
        frontend: feRes,
        plugins: pluginResults,
        core: coreRes,
      });
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'Smart Update ล้มเหลว' });
    }
  }
);

router.post(
  '/api/smart-update/rollback',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(20, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    try {
      const actor = getActor(req, res);
      const target = String(req.body?.target || 'frontend');
      if (target === 'frontend') {
        const result = rollbackFrontendRelease(req.body?.releaseId, actor.username);
        store.logAudit(actor.username, actor.name, 'SMART_ROLLBACK_FRONTEND', 'system', req.body?.releaseId || null, result.message);
        res.status(result.ok ? 200 : 400).json(result);
        return;
      }
      if (target === 'plugin') {
        const pluginId = String(req.body?.pluginId || '').trim();
        const result = await rollbackRuntimePlugin(pluginId, actor.username);
        store.logAudit(actor.username, actor.name, 'SMART_ROLLBACK_PLUGIN', 'system', pluginId || null, result.message);
        res.status(result.ok ? 200 : 400).json(result);
        return;
      }
      if (target === 'core') {
        const result = await rollbackBackendWorker(actor.username);
        store.logAudit(actor.username, actor.name, 'SMART_ROLLBACK_CORE', 'system', null, result.message);
        res.status(result.ok ? 200 : 400).json(result);
        return;
      }
      if (target === 'migration') {
        const result = await rollbackLastMigration(req.body?.migrationId, actor.username);
        res.status(result.ok ? 200 : 400).json(result);
        return;
      }
      res.status(400).json({ ok: false, message: 'Unknown rollback target' });
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'Rollback ไม่สำเร็จ' });
    }
  }
);

router.post(
  '/api/smart-update/migrations/run',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(15, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    try {
      const actor = getActor(req, res);
      const result = await runPendingMigrations(actor.username);
      res.status(result.ok ? 200 : 500).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'รัน Migration ไม่สำเร็จ' });
    }
  }
);

router.post(
  '/api/smart-update/migrations/rollback',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(15, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    try {
      const actor = getActor(req, res);
      const result = await rollbackLastMigration(req.body?.migrationId, actor.username);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'Rollback Migration ไม่สำเร็จ' });
    }
  }
);

router.post(
  '/api/smart-update/policy',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(30, 60_000),
  verifyUpdateCsrf,
  (req: Request, res: Response) => {
    const actor = getActor(req, res);
    const next = saveUpdatePolicy({
      autoCheckEnabled:
        req.body?.autoCheckEnabled !== undefined ? Boolean(req.body.autoCheckEnabled) : undefined,
      autoApplyFrontend:
        req.body?.autoApplyFrontend !== undefined ? Boolean(req.body.autoApplyFrontend) : undefined,
      autoApplyPlugins:
        req.body?.autoApplyPlugins !== undefined ? Boolean(req.body.autoApplyPlugins) : undefined,
      maintenanceMode:
        req.body?.maintenanceMode !== undefined ? Boolean(req.body.maintenanceMode) : undefined,
      maintenanceMessage:
        typeof req.body?.maintenanceMessage === 'string' ? req.body.maintenanceMessage.slice(0, 240) : undefined,
      checkIntervalMinutes:
        req.body?.checkIntervalMinutes !== undefined
          ? Math.max(1, Math.min(1440, Number(req.body.checkIntervalMinutes) || 1))
          : undefined,
    });
    appendUpdateLog({
      category: 'security',
      level: 'info',
      action: 'UPDATE_POLICY_SAVED',
      actor: actor.username,
      detail: `อัปเดตนโยบาย: AutoCheck=${next.autoCheckEnabled}, Maintenance=${next.maintenanceMode}`,
    });
    res.json({ ok: true, policy: next });
  }
);

// ── In-System Workspace File Explorer & Code Editor ──────────────────────────────────────────────────────────────
router.get(
  '/api/smart-update/files/tree',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const files = listEditableWorkspaceFiles();
      res.json({ ok: true, files, total: files.length });
    } catch (err) {
      res.status(500).json({ ok: false, files: [], total: 0, message: err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการไฟล์ได้' });
    }
  }
);

router.get(
  '/api/smart-update/files/read',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const relPath = String(req.query?.path || '').trim();
    if (!relPath) {
      res.status(400).json({ ok: false, message: 'กรุณาระบุ path ของไฟล์' });
      return;
    }
    if (isProtectedPath(relPath)) {
      res.status(403).json({ ok: false, message: 'ไฟล์นี้อยู่ในกลุ่ม F (Protected) ห้ามเข้าถึง' });
      return;
    }
    try {
      const fileData = readWorkspaceTextFile(relPath);
      res.json(fileData);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ไม่สามารถอ่านไฟล์ได้' });
    }
  }
);

router.post(
  '/api/smart-update/files/save',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(40, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    const actor = getActor(req, res);
    const relPath = String(req.body?.path || '').trim();
    const decodedContent = decodeBase64Utf8(req.body?.contentBase64);
    const content = decodedContent !== undefined ? decodedContent : typeof req.body?.content === 'string' ? req.body.content : '';
    const autoApply = req.body?.autoApply !== false;
    const isCreate = Boolean(req.body?.isCreate);
    const version = typeof req.body?.version === 'string' ? req.body.version.trim() : undefined;

    if (!relPath) {
      res.status(400).json({ ok: false, message: 'กรุณาระบุ path ของไฟล์' });
      return;
    }
    if (isProtectedPath(relPath)) {
      res.status(403).json({ ok: false, message: 'ไม่สามารถแก้ไขไฟล์กลุ่ม F (Protected) ได้' });
      return;
    }

    try {
      const result = await saveWorkspaceFileAndApply({
        relPath,
        content,
        actor: actor.username,
        autoApply,
        isCreate,
        version,
      });
      store.logAudit(actor.username, actor.name, isCreate ? 'SMART_FILE_CREATE' : 'SMART_FILE_EDIT', 'system', relPath, result.message);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'บันทึกไฟล์ไม่สำเร็จ' });
    }
  }
);

// ── In-System Upload (.tar.gz / .tgz Package, Signed .json Manifest, or Multi-File Direct Upload) ─────────────────
router.post(
  '/api/smart-update/upload',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(20, 60_000),
  verifyUpdateCsrf,
  smartUpload.array('files', 30),
  async (req: Request, res: Response) => {
    const actor = getActor(req, res);
    const uploadedFiles = (req.files as Array<{ originalname: string; buffer: Buffer }> | undefined) || [];
    if (uploadedFiles.length === 0) {
      res.status(400).json({ ok: false, message: 'กรุณาเลือกไฟล์ที่ต้องการอัปโหลด' });
      return;
    }

    const uploadKind = String(req.body?.uploadKind || 'auto').trim();
    const targetDir = String(req.body?.targetDir || 'public').trim();
    const autoApply = String(req.body?.autoApply ?? 'true') !== 'false';
    const commitNow = String(req.body?.commitNow ?? 'false') === 'true';
    const version = typeof req.body?.version === 'string' && req.body.version.trim() ? req.body.version.trim() : undefined;

    try {
      // Single JSON manifest upload
      const first = uploadedFiles[0];
      const lowerName = String(first.originalname || '').toLowerCase();
      if (uploadedFiles.length === 1 && (uploadKind === 'manifest' || (uploadKind === 'auto' && lowerName.endsWith('.json') && targetDir === 'manifest'))) {
        const parsed = JSON.parse(first.buffer.toString('utf8')) as UpdateManifest;
        const report = validateUpdateManifest(parsed);
        if (!report.valid) {
          res.status(400).json({ ok: false, message: `Manifest ไม่ผ่านการตรวจสอบ: ${report.errors.join('; ')}`, report });
          return;
        }
        saveManifestRecord(parsed);
        if (!commitNow) {
          res.json({ ok: true, kind: 'manifest-preview', manifest: parsed, report, message: 'ตรวจสอบ Signed Manifest ผ่านสมบูรณ์' });
          return;
        }
        const feRes = await deployFrontendIncrementalRelease({ manifest: parsed, actor: actor.username });
        res.status(feRes.ok ? 200 : 400).json({ ...feRes, kind: 'manifest-applied' });
        return;
      }

      // Single .tar.gz / .tgz update package archive
      if (uploadedFiles.length === 1 && (uploadKind === 'archive' || lowerName.endsWith('.tar.gz') || lowerName.endsWith('.tgz'))) {
        const preview = await stageUpdateArchivePreview({
          archiveBuffer: first.buffer,
          archiveName: first.originalname,
        });
        if (preview.items.length === 0) {
          res.status(400).json({ ok: false, message: 'ไม่พบไฟล์ที่ปลอดภัยและสามารถปรับใช้ได้ในแพ็กเกจนี้', preview });
          return;
        }
        if (!commitNow) {
          res.json({
            ok: true,
            kind: 'archive-preview',
            preview,
            message: `แตกไฟล์และตรวจสอบความปลอดภัยแล้ว (${preview.counts.total} ไฟล์, ถูกบล็อก ${preview.counts.blocked} รายการ)`,
          });
          return;
        }
        const commitRes = await commitStagedUpdateArchive({
          stagingId: preview.stagingId,
          actor: actor.username,
          version,
        });
        store.logAudit(actor.username, actor.name, 'SMART_UPLOAD_PACKAGE', 'system', first.originalname, commitRes.message);
        res.json({ ...commitRes, kind: 'archive-committed', preview });
        return;
      }

      // Multi-file direct upload to target folder
      const result = await applyMultipleUploadedFiles({
        files: uploadedFiles,
        targetDir,
        autoApply,
        actor: actor.username,
        version,
      });
      store.logAudit(actor.username, actor.name, 'SMART_UPLOAD_FILES', 'system', targetDir, result.message);
      res.status(result.ok ? 200 : 400).json({ kind: 'files', ...result });
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'อัปโหลดไฟล์อัปเดตไม่สำเร็จ' });
    }
  }
);

router.post(
  '/api/smart-update/upload/commit',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(15, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    const actor = getActor(req, res);
    const stagingId = String(req.body?.stagingId || '').trim();
    const version = typeof req.body?.version === 'string' && req.body.version.trim() ? req.body.version.trim() : undefined;
    if (!stagingId) {
      res.status(400).json({ ok: false, message: 'กรุณาระบุ stagingId' });
      return;
    }
    try {
      const result = await commitStagedUpdateArchive({ stagingId, actor: actor.username, version });
      store.logAudit(actor.username, actor.name, 'SMART_COMMIT_PACKAGE', 'system', stagingId, result.message);
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ปรับใช้แพ็กเกจไม่สำเร็จ' });
    }
  }
);

// ── GitHub Repository Direct Sync (Public & Private) ─────────────────────────────────────────────────────────────
router.get(
  '/api/smart-update/github/status',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const github = await reconcileGithubStatusBeforeRender(1200).catch(async () => {
      await syncGithubStateFromMysqlSafe(1200);
      return getGithubPublicStatus();
    });
    res.json({ ok: true, github });
  }
);

router.get(
  '/api/smart-update/github/repos',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(25, 60_000),
  async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await listAccessibleGithubRepositories({});
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        message: err instanceof Error ? err.message : 'โหลดรายการ Repository จาก GitHub ไม่สำเร็จ',
        repos: [],
      });
    }
  }
);

router.post(
  '/api/smart-update/github/repos',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(25, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    try {
      const result = await listAccessibleGithubRepositories({
        token: typeof req.body?.token === 'string' ? req.body.token : undefined,
        saveToken: Boolean(req.body?.saveToken),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        message: err instanceof Error ? err.message : 'โหลดรายการ Repository จาก GitHub ไม่สำเร็จ',
        repos: [],
      });
    }
  }
);

router.post(
  '/api/smart-update/github/connect',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(20, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    const actor = getActor(req, res);
    try {
      const sourceMode: GitHubSourceMode = req.body?.sourceMode === 'release' ? 'release' : 'branch';
      const result = await configureAndTestGithubRepo({
        repo: String(req.body?.repo || '').trim(),
        branch: typeof req.body?.branch === 'string' ? req.body.branch.trim() : undefined,
        sourceMode,
        releaseTag: typeof req.body?.releaseTag === 'string' ? req.body.releaseTag.trim() : undefined,
        subPath: typeof req.body?.subPath === 'string' ? req.body.subPath.trim() : '',
        includeCore: Boolean(req.body?.includeCore),
        autoDeployOnCheck: Boolean(req.body?.autoDeployOnCheck),
        token: typeof req.body?.token === 'string' ? req.body.token : undefined,
        clearToken: Boolean(req.body?.clearToken),
        actor: actor.username,
      });
      store.logAudit(
        actor.username,
        actor.name,
        'SMART_GITHUB_CONNECT',
        'system',
        result.repoInfo.fullName,
        result.message
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        message: err instanceof Error ? err.message : 'เชื่อมต่อ GitHub Repository ไม่สำเร็จ',
        github: getGithubPublicStatus(),
      });
    }
  }
);

router.post(
  '/api/smart-update/github/check',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(30, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    const actor = getActor(req, res);
    try {
      const result = await checkGithubRemoteUpdates(actor.username);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        message: err instanceof Error ? err.message : 'ตรวจสอบอัปเดตจาก GitHub ไม่สำเร็จ',
        github: getGithubPublicStatus(),
      });
    }
  }
);

router.post(
  '/api/smart-update/github/stage',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(15, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    const actor = getActor(req, res);
    try {
      const preview = await stageGithubRepositoryPreview(actor.username);
      res.json({
        ok: true,
        preview,
        github: getGithubPublicStatus(),
        message:
          preview.items.length > 0
            ? `พบไฟล์เปลี่ยนแปลงบน GitHub ${preview.items.length} ไฟล์ (ตรงกันแล้ว ${preview.unchangedCount} ไฟล์)`
            : `ไฟล์ทั้งหมด ${preview.unchangedCount} ไฟล์ตรงกับ GitHub ล่าสุดแล้ว`,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        message: err instanceof Error ? err.message : 'ดึงข้อมูลเปรียบเทียบจาก GitHub ไม่สำเร็จ',
        github: getGithubPublicStatus(),
      });
    }
  }
);

router.get(
  '/api/smart-update/github/stage/latest',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const preview = getLatestGithubStagedPreview();
      res.json({ ok: true, preview });
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูล Staging ล่าสุดได้' });
    }
  }
);

router.get(
  '/api/smart-update/github/diff-file',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  (req: Request, res: Response) => {
    try {
      const stagingId = typeof req.query?.stagingId === 'string' ? req.query.stagingId.trim() : '';
      const relPath = typeof req.query?.path === 'string' ? req.query.path.trim() : '';
      if (!stagingId || !relPath) {
        res.status(400).json({ ok: false, message: 'กรุณาระบุ stagingId และ path ของไฟล์' });
        return;
      }
      const diff = getGithubStagedFileDiff(stagingId, relPath);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, diff });
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'ไม่สามารถอ่าน Diff ของไฟล์จาก GitHub ได้' });
    }
  }
);

router.post(
  '/api/smart-update/github/sync',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(10, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    const actor = getActor(req, res);
    try {
      const selectedPaths = Array.isArray(req.body?.selectedPaths)
        ? req.body.selectedPaths.map((p: unknown) => String(p || '')).filter(Boolean)
        : undefined;
      const result = await syncAndDeployFromGithub({
        actor: actor.username,
        stagingId: typeof req.body?.stagingId === 'string' && req.body.stagingId.trim() ? req.body.stagingId.trim() : undefined,
        selectedPaths,
        includeCore: req.body?.includeCore !== undefined ? Boolean(req.body.includeCore) : undefined,
        version: typeof req.body?.version === 'string' && req.body.version.trim() ? req.body.version.trim() : undefined,
      });
      store.logAudit(
        actor.username,
        actor.name,
        'SMART_GITHUB_SYNC',
        'system',
        result.commitSha.slice(0, 12),
        result.message
      );
      res.status(result.ok ? 200 : 500).json({
        ...result,
        github: getGithubPublicStatus(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        message: err instanceof Error ? err.message : 'อัปเดตจาก GitHub ไม่สำเร็จ',
        github: getGithubPublicStatus(),
      });
    }
  }
);

router.post(
  '/api/smart-update/github/disconnect',
  requireAdmin,
  requirePermission('manage_smart_updates'),
  smartUpdateRateLimit(15, 60_000),
  verifyUpdateCsrf,
  async (req: Request, res: Response) => {
    const actor = getActor(req, res);
    try {
      const clearToken = req.body?.clearToken !== false;
      const github = await disconnectGithubRepo(clearToken, actor.username);
      store.logAudit(actor.username, actor.name, 'SMART_GITHUB_DISCONNECT', 'system', null, 'ยกเลิกการเชื่อมต่อ GitHub Repository');
      res.json({ ok: true, github, message: 'ยกเลิกการเชื่อมต่อ GitHub Repository แล้ว' });
    } catch (err) {
      res.status(400).json({
        ok: false,
        message: err instanceof Error ? err.message : 'ยกเลิกการเชื่อมต่อ GitHub Repository ไม่สำเร็จ',
        github: getGithubPublicStatus(),
      });
    }
  }
);

export default router;

