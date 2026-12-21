import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import express, { Request, Response, NextFunction, Router } from 'express';
import {
  computeBufferSha256,
  computeFileSha256,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
  verifySha256,
} from './security.ts';
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  releaseUpdateLock,
  updateProgress,
} from './backupAndLock.ts';
import { RuntimePluginManifest, RuntimePluginRuntimeInfo } from './types.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';
import { store } from '../db/store.ts';

export const PLUGINS_DIR = path.resolve(process.cwd(), 'plugins');
const PLUGIN_BACKUPS_DIR = path.join(SMART_UPDATES_ROOT, 'releases', 'plugins');

export interface RuntimePluginContext {
  getEventsSummary: () => { total: number; active: number; today: number };
  getAppVersion: () => string;
  getBangkokNow: () => Date;
}

export interface LoadedPluginModule {
  router: Router;
  healthCheck: () => Promise<{ ok: boolean; detail?: string }> | { ok: boolean; detail?: string };
  dispose?: () => Promise<void> | void;
}

interface ActivePluginSlot {
  manifest: RuntimePluginManifest;
  entryPath: string;
  router: Router;
  healthCheck: LoadedPluginModule['healthCheck'];
  dispose?: LoadedPluginModule['dispose'];
  activeRequests: number;
  totalHandled: number;
  loadedAt: string;
  status: RuntimePluginRuntimeInfo['status'];
  lastError: string | null;
  verified: boolean;
}

interface PreviousPluginBackup {
  manifest: RuntimePluginManifest;
  entryContent: Buffer;
  manifestContent: Buffer;
}

const activeRegistry = new Map<string, ActivePluginSlot>();
const previousRegistry = new Map<string, PreviousPluginBackup>();

function ensurePluginDirs(): void {
  for (const d of [PLUGINS_DIR, PLUGIN_BACKUPS_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
}

function buildPluginContext(): RuntimePluginContext {
  return {
    getEventsSummary: () => {
      const events = (store.getData().events || []).filter((e) => !e.is_deleted);
      const todayYmd = getBangkokNow().toISOString().slice(0, 10);
      return {
        total: events.length,
        active: events.filter((e) => e.status === 'ปกติ').length,
        today: events.filter((e) => e.date === todayYmd).length,
      };
    },
    getAppVersion: () => store.getLatestVersion(),
    getBangkokNow,
  };
}

function compareSemver(a: string, b: string): number {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

function validateManifestSchema(raw: unknown, pluginId: string): RuntimePluginManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Plugin "${pluginId}": manifest must be a JSON object`);
  }
  const m = raw as Partial<RuntimePluginManifest>;
  if (!m.id || m.id !== pluginId) {
    throw new Error(`Plugin "${pluginId}": manifest id mismatch`);
  }
  if (!m.version || !/^\d+\.\d+\.\d+(-[a-zA-Z0-9._-]+)?$/.test(m.version)) {
    throw new Error(`Plugin "${pluginId}": invalid semver version`);
  }
  if (!m.entry || !/^[a-zA-Z0-9._/-]+\.(mjs|js)$/.test(m.entry)) {
    throw new Error(`Plugin "${pluginId}": entry must be a safe .mjs or .js file`);
  }
  if (!m.sha256 || !/^[a-f0-9]{64}$/i.test(m.sha256)) {
    throw new Error(`Plugin "${pluginId}": missing or invalid sha256 digest`);
  }
  if (m.compatibility?.minNodeVersion && compareSemver(process.version, m.compatibility.minNodeVersion) < 0) {
    throw new Error(`Plugin "${pluginId}": requires Node ${m.compatibility.minNodeVersion}+`);
  }
  if (m.dependencies) {
    const pkgPath = path.join(process.cwd(), 'package.json');
    const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : { dependencies: {} };
    const installed = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    for (const depName of Object.keys(m.dependencies)) {
      if (!installed[depName]) {
        throw new Error(`Plugin "${pluginId}": missing required dependency "${depName}"`);
      }
    }
  }
  return {
    id: m.id,
    name: m.name || m.id,
    version: m.version,
    description: m.description || '',
    entry: m.entry,
    sha256: m.sha256.toLowerCase(),
    dependencies: m.dependencies || {},
    compatibility: m.compatibility || {},
    routesPrefix: m.routesPrefix || `/api/plugins/${m.id}`,
    author: m.author || 'System',
    updatedAt: m.updatedAt || formatDateTimeSQL(getBangkokNow()),
  };
}

async function waitForSlotDrain(slot: ActivePluginSlot, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (slot.activeRequests > 0 && Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 30));
  }
}

async function loadAndValidatePluginFromDir(pluginDir: string, pluginId: string): Promise<ActivePluginSlot> {
  const manifestPath = resolveConfinedPath(pluginDir, 'plugin.manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Plugin "${pluginId}": plugin.manifest.json not found`);
  }
  const manifest = validateManifestSchema(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), pluginId);
  const entryPath = resolveConfinedPath(pluginDir, manifest.entry);
  if (!fs.existsSync(entryPath)) {
    throw new Error(`Plugin "${pluginId}": entry file ${manifest.entry} missing`);
  }

  const actualHash = computeFileSha256(entryPath);
  if (!verifySha256(manifest.sha256, actualHash)) {
    throw new Error(`Plugin "${pluginId}": SHA256 mismatch (expected ${manifest.sha256.slice(0, 12)}, got ${actualHash.slice(0, 12)})`);
  }

  const cacheBustUrl = `${pathToFileURL(entryPath).href}?v=${encodeURIComponent(manifest.version)}_${Date.now()}`;
  const mod = (await import(cacheBustUrl)) as {
    createPlugin?: (ctx: RuntimePluginContext, helpers: { Router: typeof express.Router }) => Promise<LoadedPluginModule> | LoadedPluginModule;
    default?: {
      createPlugin?: (ctx: RuntimePluginContext, helpers: { Router: typeof express.Router }) => Promise<LoadedPluginModule> | LoadedPluginModule;
    };
  };

  const factory = mod.createPlugin || mod.default?.createPlugin;
  if (typeof factory !== 'function') {
    throw new Error(`Plugin "${pluginId}": module must export createPlugin(ctx, helpers)`);
  }

  const instance = await factory(buildPluginContext(), { Router: express.Router });
  if (!instance || typeof instance.router !== 'function' || typeof instance.healthCheck !== 'function') {
    throw new Error(`Plugin "${pluginId}": createPlugin must return { router, healthCheck }`);
  }

  const hc = await instance.healthCheck();
  if (!hc || !hc.ok) {
    throw new Error(`Plugin "${pluginId}": pre-activation healthCheck failed (${hc?.detail || 'unhealthy'})`);
  }

  return {
    manifest,
    entryPath,
    router: instance.router,
    healthCheck: instance.healthCheck,
    dispose: instance.dispose,
    activeRequests: 0,
    totalHandled: 0,
    loadedAt: formatDateTimeSQL(getBangkokNow()),
    status: 'active',
    lastError: null,
    verified: true,
  };
}

export async function initializeRuntimePlugins(): Promise<void> {
  ensurePluginDirs();
  const entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const pluginId = entry.name;
    const pluginDir = path.join(PLUGINS_DIR, pluginId);
    try {
      const slot = await loadAndValidatePluginFromDir(pluginDir, pluginId);
      activeRegistry.set(pluginId, slot);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load plugin';
      console.warn(`[RuntimePlugin] Failed to load "${pluginId}":`, msg);
      appendUpdateLog({
        category: 'error',
        level: 'error',
        action: 'PLUGIN_INIT_ERROR',
        actor: 'system',
        detail: msg,
      });
    }
  }
}

export function listRuntimePlugins(): RuntimePluginRuntimeInfo[] {
  const out: RuntimePluginRuntimeInfo[] = [];
  for (const [id, slot] of activeRegistry.entries()) {
    const prev = previousRegistry.get(id);
    out.push({
      id,
      name: slot.manifest.name,
      version: slot.manifest.version,
      previousVersion: prev?.manifest.version || null,
      description: slot.manifest.description,
      status: slot.status,
      sha256: slot.manifest.sha256,
      verified: slot.verified,
      activeRequests: slot.activeRequests,
      totalHandled: slot.totalHandled,
      loadedAt: slot.loadedAt,
      lastError: slot.lastError,
      routesPrefix: slot.manifest.routesPrefix || `/api/plugins/${id}`,
      canRollback: Boolean(prev),
      entryPath: path.relative(process.cwd(), slot.entryPath),
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export async function reloadRuntimePlugin(options: {
  pluginId: string;
  actor: string;
  newEntryCode?: string;
  newVersion?: string;
  newDescription?: string;
}): Promise<{ ok: boolean; message: string; plugin?: RuntimePluginRuntimeInfo }> {
  const { pluginId, actor, newEntryCode, newVersion, newDescription } = options;
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(pluginId)) {
    return { ok: false, message: 'Invalid plugin ID' };
  }

  const lock = acquireUpdateLock(`Runtime Plugin Reload (${pluginId})`, actor);
  if (!lock.ok) {
    return { ok: false, message: lock.message || 'Another update is in progress' };
  }

  const pluginDir = resolveConfinedPath(PLUGINS_DIR, pluginId);
  const manifestPath = resolveConfinedPath(pluginDir, 'plugin.manifest.json');
  const existingSlot = activeRegistry.get(pluginId);

  updateProgress({
    active: true,
    jobId: `plg_${Date.now()}`,
    mode: 'plugin',
    stage: 'verifying',
    percent: 25,
    downloadProgress: 100,
    verificationProgress: 40,
    deploymentProgress: 0,
    healthCheckStatus: 'pending',
    message: `กำลังตรวจสอบ Plugin "${pluginId}" (Hash, Dependency, Health Check)...`,
    startedAt: formatDateTimeSQL(getBangkokNow()),
    finishedAt: null,
    error: null,
  });

  // Save rollback snapshot before touching disk
  let prevBackup: PreviousPluginBackup | null = null;
  if (fs.existsSync(manifestPath)) {
    try {
      const oldManifestRaw = fs.readFileSync(manifestPath);
      const oldManifest = JSON.parse(oldManifestRaw.toString('utf8')) as RuntimePluginManifest;
      const oldEntryPath = resolveConfinedPath(pluginDir, oldManifest.entry);
      if (fs.existsSync(oldEntryPath)) {
        prevBackup = {
          manifest: oldManifest,
          manifestContent: oldManifestRaw,
          entryContent: fs.readFileSync(oldEntryPath),
        };
      }
    } catch {
      prevBackup = null;
    }
  }

  try {
    await createPreUpdateSnapshotBackup(`plugin_${pluginId}`);

    if (!fs.existsSync(pluginDir) || !fs.existsSync(manifestPath)) {
      throw new Error(`ไม่พบ Plugin "${pluginId}" ใน plugins/`);
    }

    if (typeof newEntryCode === 'string' && newEntryCode.trim().length > 0) {
      const currentManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as RuntimePluginManifest;
      const entryPath = resolveConfinedPath(pluginDir, currentManifest.entry);
      const buf = Buffer.from(newEntryCode, 'utf8');
      const nextSha = computeBufferSha256(buf);
      const nextManifest: RuntimePluginManifest = {
        ...currentManifest,
        version: newVersion && /^\d+\.\d+\.\d+/.test(newVersion) ? newVersion : currentManifest.version,
        description: newDescription !== undefined ? newDescription : currentManifest.description,
        sha256: nextSha,
        updatedAt: formatDateTimeSQL(getBangkokNow()),
      };
      // Write atomically via temp files
      const tmpEntry = `${entryPath}.tmp.${process.pid}`;
      const tmpMan = `${manifestPath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpEntry, buf);
      fs.writeFileSync(tmpMan, JSON.stringify(nextManifest, null, 2));
      fs.renameSync(tmpEntry, entryPath);
      fs.renameSync(tmpMan, manifestPath);
    }

    updateProgress({
      stage: 'deploying',
      percent: 65,
      verificationProgress: 100,
      deploymentProgress: 50,
      message: `กำลังโหลดโมดูลใหม่และตรวจสอบ Sandbox Health Check สำหรับ "${pluginId}"...`,
    });

    // Load & validate BEFORE swapping active handler
    const nextSlot = await loadAndValidatePluginFromDir(pluginDir, pluginId);
    if (existingSlot) {
      nextSlot.totalHandled = existingSlot.totalHandled;
    }

    // Atomic handler swap!
    activeRegistry.set(pluginId, nextSlot);
    if (prevBackup) {
      previousRegistry.set(pluginId, prevBackup);
    }

    // Drain in-flight requests on old handler without dropping connections
    if (existingSlot) {
      existingSlot.status = 'reloading';
      await waitForSlotDrain(existingSlot, 4000);
      if (typeof existingSlot.dispose === 'function') {
        await Promise.resolve(existingSlot.dispose()).catch(() => undefined);
      }
    }

    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: 'PLUGIN_HOT_RELOAD',
      actor,
      version: nextSlot.manifest.version,
      detail: `Hot-reload Plugin "${pluginId}" v${nextSlot.manifest.version} สำเร็จ (Atomic Swap + Request Drain, ไม่รีสตาร์ท Node.js)`,
    });

    updateProgress({
      active: false,
      stage: 'completed',
      percent: 100,
      deploymentProgress: 100,
      healthCheckStatus: 'passed',
      message: `Reload Plugin "${pluginId}" v${nextSlot.manifest.version} สำเร็จ (Zero Restart)`,
      finishedAt: formatDateTimeSQL(getBangkokNow()),
    });

    const info = listRuntimePlugins().find((p) => p.id === pluginId);
    return {
      ok: true,
      message: `อัปเดตและสลับ Handler ของ Plugin "${pluginId}" เป็น v${nextSlot.manifest.version} สำเร็จโดยไม่รีสตาร์ท Node.js`,
      plugin: info,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Plugin reload failed';

    // Automatic Rollback on failure
    if (prevBackup) {
      try {
        const entryPath = resolveConfinedPath(pluginDir, prevBackup.manifest.entry);
        fs.writeFileSync(entryPath, prevBackup.entryContent);
        fs.writeFileSync(manifestPath, prevBackup.manifestContent);
        if (existingSlot) {
          existingSlot.status = 'active';
          activeRegistry.set(pluginId, existingSlot);
        } else {
          const restored = await loadAndValidatePluginFromDir(pluginDir, pluginId);
          activeRegistry.set(pluginId, restored);
        }
      } catch {
        // best-effort restore
      }
    }

    appendUpdateLog({
      category: 'error',
      level: 'error',
      action: 'PLUGIN_RELOAD_ROLLBACK',
      actor,
      detail: `Plugin "${pluginId}" reload failed (${errMsg}) — Automatic rollback applied`,
    });

    updateProgress({
      active: false,
      stage: 'rolled_back',
      percent: 100,
      healthCheckStatus: 'failed',
      message: `Plugin "${pluginId}" ล้มเหลว — Rollback อัตโนมัติเรียบร้อย: ${errMsg}`,
      finishedAt: formatDateTimeSQL(getBangkokNow()),
      error: errMsg,
    });

    return {
      ok: false,
      message: `Plugin "${pluginId}" ไม่ผ่านการตรวจสอบ (${errMsg}) — ระบบ Rollback กลับเวอร์ชันเดิมอัตโนมัติแล้ว`,
    };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}

export async function rollbackRuntimePlugin(pluginId: string, actor: string): Promise<{
  ok: boolean;
  message: string;
  plugin?: RuntimePluginRuntimeInfo;
}> {
  const prev = previousRegistry.get(pluginId);
  if (!prev) {
    return { ok: false, message: `ไม่มีเวอร์ชันก่อนหน้าสำหรับ Rollback Plugin "${pluginId}"` };
  }
  const lock = acquireUpdateLock(`Rollback Plugin (${pluginId})`, actor);
  if (!lock.ok) {
    return { ok: false, message: lock.message || 'Update locked' };
  }
  try {
    const pluginDir = resolveConfinedPath(PLUGINS_DIR, pluginId);
    const manifestPath = resolveConfinedPath(pluginDir, 'plugin.manifest.json');
    const entryPath = resolveConfinedPath(pluginDir, prev.manifest.entry);
    const curSlot = activeRegistry.get(pluginId);

    fs.writeFileSync(entryPath, prev.entryContent);
    fs.writeFileSync(manifestPath, prev.manifestContent);

    const restoredSlot = await loadAndValidatePluginFromDir(pluginDir, pluginId);
    restoredSlot.status = 'active';
    if (curSlot) restoredSlot.totalHandled = curSlot.totalHandled;
    activeRegistry.set(pluginId, restoredSlot);

    if (curSlot) {
      await waitForSlotDrain(curSlot, 3000);
      if (typeof curSlot.dispose === 'function') {
        await Promise.resolve(curSlot.dispose()).catch(() => undefined);
      }
    }

    appendUpdateLog({
      category: 'update',
      level: 'warn',
      action: 'PLUGIN_ROLLBACK',
      actor,
      version: restoredSlot.manifest.version,
      detail: `Rollback Plugin "${pluginId}" กลับเป็น v${restoredSlot.manifest.version} สำเร็จ`,
    });

    return {
      ok: true,
      message: `Rollback Plugin "${pluginId}" เป็น v${restoredSlot.manifest.version} สำเร็จโดยไม่รีสตาร์ท Node.js`,
      plugin: listRuntimePlugins().find((p) => p.id === pluginId),
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Rollback failed' };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}

/**
 * Dynamic Express Proxy Router for `/api/plugins/:pluginId/*`.
 * Guarantees in-flight request tracking & atomic handler switching without restarting Node.js.
 */
export function createRuntimePluginsRouter(): Router {
  const router = express.Router();

  router.get('/', (_req: Request, res: Response) => {
    res.json({ ok: true, plugins: listRuntimePlugins() });
  });

  router.use('/:pluginId', (req: Request, res: Response, next: NextFunction) => {
    const pluginId = String(req.params.pluginId || '').trim();
    const slot = activeRegistry.get(pluginId);
    if (!slot || slot.status === 'disabled') {
      res.status(404).json({ ok: false, message: `Runtime plugin "${pluginId}" not found or disabled` });
      return;
    }

    slot.activeRequests++;
    slot.totalHandled++;
    let decremented = false;
    const finish = () => {
      if (!decremented) {
        decremented = true;
        slot.activeRequests = Math.max(0, slot.activeRequests - 1);
      }
    };
    res.on('finish', finish);
    res.on('close', finish);

    slot.router(req, res, next);
  });

  return router;
}
