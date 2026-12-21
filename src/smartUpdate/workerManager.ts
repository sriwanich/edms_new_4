import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { spawn, execFile, ChildProcess } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  releaseUpdateLock,
  updateProgress,
} from './backupAndLock.ts';
import {
  computeBufferSha256,
  copyRecursivePreservingModes,
  ensureDirModeLike,
  isProtectedPath,
  normalizeUnixRelPath,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
  verifySha256,
} from './security.ts';
import { validateUpdateManifest } from './manifestEngine.ts';
import { PleskEnvironmentInfo, UpdateManifest, WorkerSlotStatus } from './types.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';
import { store } from '../db/store.ts';

const BACKEND_RELEASES_DIR = path.join(SMART_UPDATES_ROOT, 'releases', 'backend');
const WORKER_STATE_FILE = path.join(SMART_UPDATES_ROOT, 'state', 'workers_state.json');

interface PersistedWorkerState {
  activeSlot: 'A' | 'B';
  slotA: WorkerSlotStatus;
  slotB: WorkerSlotStatus;
  previousReleaseDir: string | null;
  currentReleaseDir: string;
}

function ensureBackendDirs(): void {
  try {
    for (const d of [BACKEND_RELEASES_DIR, path.dirname(WORKER_STATE_FILE)]) {
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
    }
  } catch {
    // non-fatal on read-only / restricted hosting paths
  }
}

export function detectPleskEnvironment(): PleskEnvironmentInfo {
  const isPassenger =
    typeof (globalThis as { PhusionPassenger?: unknown }).PhusionPassenger !== 'undefined' ||
    Boolean(process.env.PASSENGER_APP_ENV || process.env.PASSENGER_BASE_URI);
  const blueGreenSupervisor = process.env.SMART_UPDATE_SUPERVISOR === '1';
  const appRoot = process.cwd();
  const documentRoot = path.join(appRoot, 'public');
  const restartTriggerFile = path.join(appRoot, 'tmp', 'restart.txt');

  let restartTriggerWritable = false;
  try {
    const tmpDir = path.dirname(restartTriggerFile);
    if (fs.existsSync(tmpDir)) {
      fs.accessSync(tmpDir, fs.constants.W_OK);
      restartTriggerWritable = true;
    }
  } catch {
    restartTriggerWritable = false;
  }

  return {
    isPassenger,
    passengerEnv: process.env.PASSENGER_APP_ENV || null,
    passengerBaseUri: process.env.PASSENGER_BASE_URI || null,
    blueGreenSupervisor,
    runtimeMode: blueGreenSupervisor
      ? 'blue-green-supervisor'
      : isPassenger
        ? 'plesk-passenger-rolling'
        : 'standalone-node',
    appRoot,
    documentRoot,
    nodeVersion: process.version,
    npmVersion: process.env.npm_package_version || 'npm',
    restartTriggerFile,
    restartTriggerWritable,
    port: process.env.PORT || 3000,
  };
}

function defaultWorkerState(): PersistedWorkerState {
  const activeSlot = (process.env.SMART_UPDATE_SLOT === 'B' ? 'B' : 'A') as 'A' | 'B';
  const ver = store.getLatestVersion();
  const nowSql = formatDateTimeSQL(getBangkokNow());
  return {
    activeSlot,
    currentReleaseDir: process.cwd(),
    previousReleaseDir: null,
    slotA: {
      slot: 'A',
      role: activeSlot === 'A' ? 'production' : 'standby',
      pid: activeSlot === 'A' ? process.pid : null,
      port: activeSlot === 'A' ? Number(process.env.PORT || 3000) : null,
      releaseId: 'core-active-initial',
      version: ver,
      status: activeSlot === 'A' ? 'healthy' : 'stopped',
      activeConnections: 0,
      startedAt: activeSlot === 'A' ? nowSql : null,
      lastHealthCheckAt: activeSlot === 'A' ? nowSql : null,
      checks: {
        httpHealth: activeSlot === 'A',
        dbConnectivity: activeSlot === 'A',
        apiCompatibility: activeSlot === 'A',
        authSystem: activeSlot === 'A',
      },
    },
    slotB: {
      slot: 'B',
      role: activeSlot === 'B' ? 'production' : 'standby',
      pid: activeSlot === 'B' ? process.pid : null,
      port: activeSlot === 'B' ? Number(process.env.PORT || 3000) : null,
      releaseId: 'standby',
      version: ver,
      status: activeSlot === 'B' ? 'healthy' : 'stopped',
      activeConnections: 0,
      startedAt: activeSlot === 'B' ? nowSql : null,
      lastHealthCheckAt: activeSlot === 'B' ? nowSql : null,
      checks: {
        httpHealth: activeSlot === 'B',
        dbConnectivity: activeSlot === 'B',
        apiCompatibility: activeSlot === 'B',
        authSystem: activeSlot === 'B',
      },
    },
  };
}

function loadWorkerState(): PersistedWorkerState {
  ensureBackendDirs();
  try {
    if (fs.existsSync(WORKER_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(WORKER_STATE_FILE, 'utf8')) as PersistedWorkerState;
      if (parsed && parsed.slotA && parsed.slotB) return parsed;
    }
  } catch {
    // ignore
  }
  const initial = defaultWorkerState();
  try {
    saveWorkerState(initial);
  } catch {
    // non-fatal if filesystem is read-only during GET status render
  }
  return initial;
}

function saveWorkerState(state: PersistedWorkerState): void {
  ensureBackendDirs();
  const tmp = `${WORKER_STATE_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, WORKER_STATE_FILE);
}

export async function getWorkersOverview(): Promise<{
  environment: PleskEnvironmentInfo;
  state: PersistedWorkerState;
}> {
  const envInfo = detectPleskEnvironment();
  if (envInfo.blueGreenSupervisor && process.env.SMART_UPDATE_SUPERVISOR_URL) {
    try {
      const supervisorData = await callSupervisorControl('GET', '/__supervisor/status', undefined, 1500);
      if (supervisorData?.ok && supervisorData.state) {
        return { environment: envInfo, state: supervisorData.state as PersistedWorkerState };
      }
    } catch {
      // fallback to local persisted state
    }
  }

  const state = loadWorkerState();
  const activeKey = state.activeSlot === 'B' ? 'slotB' : 'slotA';
  state[activeKey].pid = process.pid;
  state[activeKey].status = 'healthy';
  state[activeKey].lastHealthCheckAt = formatDateTimeSQL(getBangkokNow());
  return { environment: envInfo, state };
}

function findFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function httpGetJson(urlStr: string, timeoutMs = 4000): Promise<{ status: number; body: string; json?: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        const data = Buffer.concat(chunks).toString('utf8');
        let parsed: Record<string, unknown> | undefined;
        try {
          parsed = JSON.parse(data) as Record<string, unknown>;
        } catch {
          parsed = undefined;
        }
        resolve({ status: res.statusCode || 0, body: data, json: parsed });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('HTTP probe timeout'));
    });
  });
}

async function callSupervisorControl(
  method: 'GET' | 'POST',
  ctlPath: string,
  payload?: Record<string, unknown>,
  timeoutMs = 15000
): Promise<Record<string, unknown> | null> {
  const baseUrl = process.env.SMART_UPDATE_SUPERVISOR_URL;
  const token = process.env.SMART_UPDATE_IPC_TOKEN || '';
  if (!baseUrl) return null;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (val: Record<string, unknown> | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolve(val);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      reject(err);
    };

    const u = new URL(ctlPath, baseUrl);
    const bodyStr = payload ? JSON.stringify(payload) : '';
    const req = http.request(
      u,
      {
        method,
        headers: {
          'x-supervisor-token': token,
          'content-type': 'application/json',
          ...(bodyStr ? { 'content-length': Buffer.byteLength(bodyStr) } : {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          const data = Buffer.concat(chunks).toString('utf8');
          try {
            finishResolve(JSON.parse(data) as Record<string, unknown>);
          } catch {
            finishResolve({ ok: false, raw: data });
          }
        });
      }
    );
    const hardTimer = setTimeout(() => {
      req.destroy(new Error(`Supervisor IPC timeout after ${timeoutMs}ms`));
      finishReject(new Error(`Supervisor IPC timeout after ${timeoutMs}ms`));
    }, timeoutMs + 100);
    if (typeof hardTimer.unref === 'function') hardTimer.unref();

    req.on('timeout', () => {
      req.destroy(new Error(`Supervisor IPC socket timeout after ${timeoutMs}ms`));
    });
    req.on('error', (err) => finishReject(err instanceof Error ? err : new Error(String(err))));
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function runFourGateWorkerProbe(baseUrl: string): Promise<{
  ok: boolean;
  checks: WorkerSlotStatus['checks'];
  detail: string;
}> {
  const checks: WorkerSlotStatus['checks'] = {
    httpHealth: false,
    dbConnectivity: false,
    apiCompatibility: false,
    authSystem: false,
  };

  for (let attempt = 0; attempt < 18; attempt++) {
    try {
      const hz = await httpGetJson(`${baseUrl}/healthz`, 1500);
      if (hz.status === 200 && hz.json?.status === 'ok') {
        checks.httpHealth = true;
        break;
      }
    } catch {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  if (!checks.httpHealth) {
    return { ok: false, checks, detail: 'Worker B failed /healthz check' };
  }

  try {
    const probe = await httpGetJson(`${baseUrl}/api/smart-update/worker-probe`, 3000);
    if (probe.status === 200 && probe.json?.ok) {
      checks.dbConnectivity = Boolean(probe.json.dbReady);
      checks.apiCompatibility = Boolean(probe.json.apiReady);
      checks.authSystem = Boolean(probe.json.authReady);
    }
  } catch (err) {
    return {
      ok: false,
      checks,
      detail: `Worker probe failed: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }

  const allOk = checks.httpHealth && checks.dbConnectivity && checks.apiCompatibility && checks.authSystem;
  return {
    ok: allOk,
    checks,
    detail: allOk
      ? 'All 4 readiness gates passed (Health, DB, API Compatibility, Auth)'
      : 'One or more Worker B verification gates failed',
  };
}

function resolveWorkerEntryForRelease(releaseDir: string): { cmd: string; args: string[] } {
  const distServer = path.join(releaseDir, 'dist', 'server.js');
  if (fs.existsSync(distServer)) {
    return { cmd: process.execPath, args: [distServer] };
  }
  const tsxBin = path.join(releaseDir, 'node_modules', '.bin', 'tsx');
  const tsServer = path.join(releaseDir, 'server.ts');
  if (fs.existsSync(tsxBin) && fs.existsSync(tsServer)) {
    return { cmd: tsxBin, args: [tsServer] };
  }
  return { cmd: process.execPath, args: [path.join(releaseDir, 'app.js')] };
}

function stageIsolatedCoreReleaseDir(releaseId: string, manifest?: UpdateManifest): string {
  ensureBackendDirs();
  const safeId = releaseId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const releaseDir = path.join(BACKEND_RELEASES_DIR, safeId);
  if (fs.existsSync(releaseDir)) {
    fs.rmSync(releaseDir, { recursive: true, force: true });
  }
  fs.mkdirSync(releaseDir, { recursive: true });
  ensureDirModeLike(releaseDir, BACKEND_RELEASES_DIR);

  const root = process.cwd();
  const copyList = [
    'app.js',
    'server.js',
    'server.ts',
    'package.json',
    'tsconfig.json',
    'src',
    'views',
    'public',
    'plugins',
    'dist',
  ];
  for (const item of copyList) {
    const src = path.join(root, item);
    if (fs.existsSync(src)) {
      copyRecursivePreservingModes(src, path.join(releaseDir, item));
    }
  }

  // Symlink shared persistent directories & node_modules into isolated release directory
  for (const shared of ['node_modules', 'data', 'uploads', '.env']) {
    const src = path.join(root, shared);
    const dst = path.join(releaseDir, shared);
    if (fs.existsSync(src) && !fs.existsSync(dst)) {
      fs.symlinkSync(src, dst, fs.statSync(src).isDirectory() ? 'dir' : 'file');
    }
  }

  // Apply core file updates from manifest inside isolated releaseDir ONLY (Worker A untouched!)
  if (manifest && Array.isArray(manifest.files)) {
    for (const entry of manifest.files) {
      const rel = normalizeUnixRelPath(entry.path);
      if (isProtectedPath(rel)) continue;
      if (entry.action === 'unchanged') continue;
      const target = resolveConfinedPath(releaseDir, rel);
      if (entry.action === 'delete') {
        if (fs.existsSync(target)) fs.unlinkSync(target);
        continue;
      }
      if (entry.contentBase64) {
        const buf = Buffer.from(entry.contentBase64, 'base64');
        const actualHash = computeBufferSha256(buf);
        if (!verifySha256(entry.sha256, actualHash)) {
          throw new Error(`SHA256 mismatch staging core file ${rel}`);
        }
        const targetDir = path.dirname(target);
        fs.mkdirSync(targetDir, { recursive: true });
        ensureDirModeLike(targetDir, path.join(root, path.dirname(rel)));
        fs.writeFileSync(target, buf);
        try {
          fs.chmodSync(target, 0o0664);
        } catch {
          // ignore if chmod not permitted
        }
      }
    }
  }

  return releaseDir;
}

async function ensureReleaseDependenciesInstalled(releaseDir: string): Promise<{
  installed: boolean;
  missingPackages: string[];
  detail: string;
}> {
  const releasePkgPath = path.join(releaseDir, 'package.json');
  if (!fs.existsSync(releasePkgPath)) {
    return { installed: false, missingPackages: [], detail: 'no-package-json' };
  }

  let releaseDeps: Record<string, string> = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(releasePkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    releaseDeps = parsed?.dependencies && typeof parsed.dependencies === 'object' ? parsed.dependencies : {};
  } catch {
    return { installed: false, missingPackages: [], detail: 'invalid-package-json' };
  }

  const appRoot = process.cwd();
  const missingEntries: Array<{ name: string; version: string }> = [];
  for (const [pkgName, pkgVer] of Object.entries(releaseDeps)) {
    if (pkgName.startsWith('@types/')) continue;
    const pkgSegments = pkgName.split('/').filter(Boolean);
    if (pkgSegments.length === 0 || pkgSegments.length > 2) continue;
    const installedPkgJson = path.join(appRoot, 'node_modules', ...pkgSegments, 'package.json');
    if (!fs.existsSync(installedPkgJson)) {
      missingEntries.push({ name: pkgName, version: String(pkgVer || '') });
    }
  }

  if (missingEntries.length === 0) {
    return { installed: false, missingPackages: [], detail: 'all-dependencies-present' };
  }

  const missingNames = missingEntries.map((m) => m.name);
  const pkgNameRegex = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
  const safeSpecs: string[] = [];
  for (const entry of missingEntries) {
    if (!pkgNameRegex.test(entry.name)) {
      throw new Error(`Invalid package dependency name: ${entry.name}`);
    }
    const cleanVer = entry.version.trim();
    if (cleanVer && cleanVer.length <= 64 && !/[\s;&|`$<>\\]/.test(cleanVer)) {
      safeSpecs.push(`${entry.name}@${cleanVer}`);
    } else {
      safeSpecs.push(entry.name);
    }
  }

  let rootHasAllMissing = false;
  try {
    const rootPkgPath = path.join(appRoot, 'package.json');
    if (fs.existsSync(rootPkgPath)) {
      const rootParsed = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
      };
      const rootDeps = rootParsed?.dependencies || {};
      rootHasAllMissing = missingEntries.every(
        (m) => typeof rootDeps[m.name] === 'string' && rootDeps[m.name] === m.version
      );
    }
  } catch {
    rootHasAllMissing = false;
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npmArgs = rootHasAllMissing
    ? ['install', '--omit=dev', '--no-audit', '--no-fund', '--prefer-offline']
    : ['install', '--no-save', '--omit=dev', '--no-audit', '--no-fund', '--prefer-offline', ...safeSpecs];

  try {
    await execFileAsync(npmCmd, npmArgs, {
      cwd: appRoot,
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
      shell: process.platform === 'win32',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `ไม่สามารถติดตั้งแพ็กเกจที่จำเป็น (${missingNames.join(', ')}) อัตโนมัติได้: ${msg} — กรุณารัน "npm install --omit=dev" บนเซิร์ฟเวอร์`
    );
  }

  const stillMissing = missingEntries
    .filter((m) => !fs.existsSync(path.join(appRoot, 'node_modules', ...m.name.split('/'), 'package.json')))
    .map((m) => m.name);
  if (stillMissing.length > 0) {
    throw new Error(
      `ติดตั้งแพ็กเกจยังไม่ครบ (${stillMissing.join(', ')}) — กรุณารัน "npm install --omit=dev" บนเซิร์ฟเวอร์`
    );
  }

  return {
    installed: true,
    missingPackages: missingNames,
    detail: `installed ${missingNames.join(', ')}`,
  };
}

async function rebuildBackendBundleInRelease(
  releaseDir: string,
  manifest?: UpdateManifest
): Promise<{ rebuilt: boolean; detail: string }> {
  const serverTs = path.join(releaseDir, 'server.ts');
  const distDir = path.join(releaseDir, 'dist');
  const distServer = path.join(distDir, 'server.js');
  // Only rebuild if server.ts exists and dist/server.js is the active runtime or exists in workspace
  if (!fs.existsSync(serverTs) || (!fs.existsSync(distServer) && !fs.existsSync(path.join(process.cwd(), 'dist', 'server.js')))) {
    return { rebuilt: false, detail: 'skip-no-dist-bundle' };
  }
  const esbuildBin = path.join(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
  if (!fs.existsSync(esbuildBin)) {
    if (manifest && Array.isArray(manifest.files)) {
      const modifiedSourceWithoutDist =
        manifest.files.some((f) => {
          const rel = normalizeUnixRelPath(f.path);
          return f.action !== 'unchanged' && (rel === 'server.ts' || rel.startsWith('src/'));
        }) &&
        !manifest.files.some((f) => normalizeUnixRelPath(f.path) === 'dist/server.js' && f.action !== 'unchanged');

      if (modifiedSourceWithoutDist && fs.existsSync(distServer)) {
        throw new Error(
          'พบการแก้ไขไฟล์ TypeScript (server.ts/src/) โดยไม่มี dist/server.js ใหม่ และเครื่องนี้ไม่มี esbuild สำหรับคอมไพล์ — กรุณาแนบไฟล์ dist/server.js หรือติดตั้ง devDependencies'
        );
      }
    }
    return { rebuilt: false, detail: 'esbuild-not-installed' };
  }

  fs.mkdirSync(distDir, { recursive: true });
  await execFileAsync(
    esbuildBin,
    ['server.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--outfile=dist/server.js'],
    { cwd: releaseDir, timeout: 45_000, maxBuffer: 8 * 1024 * 1024 }
  );

  const supTs = path.join(releaseDir, 'src', 'smartUpdate', 'clusterSupervisor.ts');
  if (fs.existsSync(supTs)) {
    await execFileAsync(
      esbuildBin,
      ['src/smartUpdate/clusterSupervisor.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--outfile=dist/clusterSupervisor.js'],
      { cwd: releaseDir, timeout: 45_000, maxBuffer: 8 * 1024 * 1024 }
    );
  }
  return { rebuilt: true, detail: 'dist/server.js rebuilt with esbuild' };
}

function syncVerifiedDistBundleToAppRoot(releaseDir: string): void {
  const appRoot = process.cwd();
  if (path.resolve(releaseDir) === path.resolve(appRoot)) {
    return;
  }
  const rootDist = path.join(appRoot, 'dist');
  for (const fname of ['server.js', 'clusterSupervisor.js']) {
    const src = path.join(releaseDir, 'dist', fname);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(rootDist, fname);
    const tmp = `${dst}.tmp.${process.pid}`;
    try {
      fs.mkdirSync(rootDist, { recursive: true });
      fs.accessSync(rootDist, fs.constants.W_OK);
      fs.copyFileSync(src, tmp);
      fs.renameSync(tmp, dst);
    } catch (err) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'EACCES' || code === 'EPERM') {
        const uid = typeof process.getuid === 'function' ? process.getuid() : 'node';
        throw new Error(
          `ไม่มีสิทธิ์เขียนไฟล์ใน "${rootDist}" (${code}) — Process ปัจจุบัน (uid=${uid}) ไม่สามารถอัปเดต ${fname} ได้ ` +
            `มักเกิดจากการรัน npm run build ด้วยสิทธิ์ root บน Plesk; กรุณารันคำสั่งแก้ Owner ใน SSH: ` +
            `chown -R $(stat -c '%U:%G' "${appRoot}") "${rootDist}" "${path.join(appRoot, 'tmp')}" "${path.join(appRoot, 'smart-updates')}"`
        );
      }
      throw err;
    }
  }
}

export function triggerPassengerRollingRestart(): { ok: boolean; path: string } {
  const tmpDir = path.join(process.cwd(), 'tmp');
  const restartFile = path.join(tmpDir, 'restart.txt');
  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    const now = new Date();
    fs.writeFileSync(restartFile, `restart_at=${now.toISOString()}\n`, 'utf8');
    fs.utimesSync(restartFile, now, now);
    return { ok: true, path: restartFile };
  } catch {
    return { ok: false, path: restartFile };
  }
}

function pruneOldBackendReleases(state: PersistedWorkerState, maxKeep = 3): void {
  try {
    if (!fs.existsSync(BACKEND_RELEASES_DIR)) return;
    const keepPaths = new Set<string>();
    if (state.currentReleaseDir) keepPaths.add(path.resolve(state.currentReleaseDir));
    if (state.previousReleaseDir) keepPaths.add(path.resolve(state.previousReleaseDir));
    const dirs = fs
      .readdirSync(BACKEND_RELEASES_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const full = path.resolve(BACKEND_RELEASES_DIR, d.name);
        try {
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { full: string; mtimeMs: number } => Boolean(x))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (let i = 0; i < dirs.length; i++) {
      if (i < maxKeep || keepPaths.has(dirs[i].full)) continue;
      fs.rmSync(dirs[i].full, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup errors
  }
}

export async function deployBackendCoreZeroDowntime(options: {
  manifest?: UpdateManifest;
  actor: string;
  targetVersion?: string;
}): Promise<{
  ok: boolean;
  message: string;
  mode: string;
  checks?: WorkerSlotStatus['checks'];
  releaseDir?: string;
}> {
  const { manifest, actor, targetVersion } = options;
  const lock = acquireUpdateLock('Zero-Downtime Backend Core Deployment', actor);
  if (!lock.ok) {
    return { ok: false, message: lock.message || 'Another update is in progress', mode: 'locked' };
  }

  const releaseId = manifest?.release_id || `core-${Date.now().toString(36)}`;
  const version = manifest?.backend?.version || manifest?.version || targetVersion || store.getLatestVersion();
  const envInfo = detectPleskEnvironment();
  let probeChild: ChildProcess | null = null;

  try {
    updateProgress({
      active: true,
      jobId: `core_${Date.now()}`,
      mode: 'core',
      stage: 'verifying',
      percent: 15,
      downloadProgress: 100,
      verificationProgress: 35,
      deploymentProgress: 0,
      healthCheckStatus: 'pending',
      message: `กำลังตรวจสอบ Manifest และสำรอง Worker A ก่อนสร้าง Worker B (${releaseId})...`,
      startedAt: formatDateTimeSQL(getBangkokNow()),
      finishedAt: null,
      error: null,
    });

    if (manifest) {
      const validation = validateUpdateManifest(manifest);
      if (!validation.valid) {
        throw new Error(`Manifest validation failed: ${validation.errors.join('; ')}`);
      }
    }

    await createPreUpdateSnapshotBackup('backend_core');

    updateProgress({
      stage: 'deploying',
      percent: 40,
      verificationProgress: 100,
      deploymentProgress: 30,
      message: `กำลังสร้าง Isolated Release Directory สำหรับ Worker B (${releaseId})...`,
    });

    const releaseDir = stageIsolatedCoreReleaseDir(releaseId, manifest);

    const depResult = await ensureReleaseDependenciesInstalled(releaseDir);
    if (depResult.installed) {
      appendUpdateLog({
        category: 'deployment',
        level: 'info',
        action: 'NPM_DEPENDENCIES_INSTALLED',
        actor,
        releaseId,
        version,
        detail: `ติดตั้งแพ็กเกจใหม่จาก package.json อัตโนมัติ: ${depResult.missingPackages.join(', ')}`,
      });
      updateProgress({
        stage: 'deploying',
        percent: 48,
        deploymentProgress: 38,
        message: `ติดตั้งแพ็กเกจเพิ่มเติม (${depResult.missingPackages.join(', ')}) สำเร็จ — กำลังคอมไพล์ Backend Bundle...`,
      });
    }

    try {
      const rebuildRes = await rebuildBackendBundleInRelease(releaseDir, manifest);
      if (rebuildRes.rebuilt) {
        updateProgress({
          stage: 'deploying',
          percent: 55,
          deploymentProgress: 45,
          message: 'คอมไพล์ Backend Bundle (dist/server.js) ใน Worker B สำเร็จ — กำลังตรวจ 4 Readiness Gates...',
        });
      }
    } catch (buildErr) {
      throw new Error(
        `คอมไพล์ Backend Bundle (dist/server.js) ไม่สำเร็จ: ${buildErr instanceof Error ? buildErr.message : String(buildErr)}`
      );
    }

    // If running inside Blue-Green Cluster Supervisor, instruct supervisor to spawn & switch Worker B!
    if (envInfo.blueGreenSupervisor && process.env.SMART_UPDATE_SUPERVISOR_URL) {
      updateProgress({
        stage: 'health_check',
        percent: 70,
        deploymentProgress: 70,
        message: 'กำลังสตาร์ท Worker B และตรวจสอบ 4 Readiness Gates ผ่าน Blue-Green Supervisor...',
      });

      const switchRes = await callSupervisorControl('POST', '/__supervisor/switch', {
        releaseId,
        version,
        releaseDir,
      });

      if (!switchRes?.ok) {
        throw new Error(String(switchRes?.message || 'Supervisor failed to switch to Worker B'));
      }

      appendUpdateLog({
        category: 'deployment',
        level: 'success',
        action: 'BLUE_GREEN_WORKER_SWITCH',
        actor,
        releaseId,
        version,
        detail: `สลับ Traffic ไปยัง Worker B (${releaseId}) สำเร็จ, Drain Worker A และสำรองไว้สำหรับ Rollback`,
      });

      updateProgress({
        active: false,
        stage: 'completed',
        percent: 100,
        deploymentProgress: 100,
        healthCheckStatus: 'passed',
        message: `สลับ Worker A → Worker B (${releaseId}) สำเร็จแบบ Zero-Downtime`,
        finishedAt: formatDateTimeSQL(getBangkokNow()),
      });

      return {
        ok: true,
        message: `Zero-Downtime Worker Switching สำเร็จ (Release ${releaseId})`,
        mode: 'blue-green-supervisor',
        releaseDir,
      };
    }

    // Standalone or Plesk Passenger mode: run real isolated Worker B verification probe on ephemeral loopback port
    updateProgress({
      stage: 'health_check',
      percent: 65,
      deploymentProgress: 60,
      message: 'กำลังทดสอบสตาร์ท Worker B ในกระบวนการแยก (Isolated Probe) และตรวจ Health / DB / API / Auth...',
    });

    const probePort = await findFreeLoopbackPort();
    const entry = resolveWorkerEntryForRelease(releaseDir);
    probeChild = spawn(entry.cmd, entry.args, {
      cwd: releaseDir,
      env: {
        ...process.env,
        PORT: String(probePort),
        SMART_UPDATE_PROBE: '1',
        SMART_UPDATE_SLOT: 'B',
      },
      stdio: 'ignore',
    });

    const probeResult = await runFourGateWorkerProbe(`http://127.0.0.1:${probePort}`);

    // Cleanly stop ephemeral probe worker
    if (probeChild && !probeChild.killed) {
      probeChild.kill('SIGTERM');
    }

    if (!probeResult.ok) {
      try {
        fs.rmSync(releaseDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
      throw new Error(`Worker B verification failed (${probeResult.detail}) — Worker A remained untouched`);
    }

    syncVerifiedDistBundleToAppRoot(releaseDir);

    const state = loadWorkerState();
    const nowSql = formatDateTimeSQL(getBangkokNow());
    state.previousReleaseDir = state.currentReleaseDir;
    state.currentReleaseDir = releaseDir;
    state.slotB = {
      slot: 'B',
      role: envInfo.isPassenger ? 'production' : 'standby',
      pid: null,
      port: probePort,
      releaseId,
      version,
      status: 'healthy',
      activeConnections: 0,
      startedAt: nowSql,
      lastHealthCheckAt: nowSql,
      checks: probeResult.checks,
    };
    saveWorkerState(state);
    pruneOldBackendReleases(state);

    let modeMsg = '';
    if (envInfo.isPassenger) {
      const passengerRestart = triggerPassengerRollingRestart();
      modeMsg = passengerRestart.ok
        ? 'คอมไพล์ dist/server.js ใหม่, ตรวจสอบ Worker B ผ่านทั้ง 4 ด่านและส่งสัญญาณ Rolling Restart (tmp/restart.txt) ให้ Plesk Passenger แล้ว'
        : 'คอมไพล์ dist/server.js ใหม่และตรวจสอบ Worker B ผ่านทั้ง 4 ด่าน (ไม่สามารถเขียน tmp/restart.txt ได้อัตโนมัติ)';
    } else {
      modeMsg =
        'คอมไพล์ dist/server.js ใหม่และตรวจสอบ Worker B (Isolated Process) ผ่านครบทั้ง 4 ด่าน (Health, DB, API, Auth) พร้อมใช้งานแล้ว';
    }

    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: envInfo.isPassenger ? 'PASSENGER_ROLLING_DEPLOY' : 'WORKER_B_VERIFIED_STAGED',
      actor,
      releaseId,
      version,
      detail: modeMsg,
    });

    updateProgress({
      active: false,
      stage: 'completed',
      percent: 100,
      deploymentProgress: 100,
      healthCheckStatus: 'passed',
      message: modeMsg,
      finishedAt: formatDateTimeSQL(getBangkokNow()),
    });

    return {
      ok: true,
      message: modeMsg,
      mode: envInfo.runtimeMode,
      checks: probeResult.checks,
      releaseDir,
    };
  } catch (err) {
    if (probeChild && !probeChild.killed) {
      try {
        probeChild.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    const errMsg = err instanceof Error ? err.message : 'Backend core deployment failed';
    appendUpdateLog({
      category: 'error',
      level: 'error',
      action: 'WORKER_B_ROLLBACK_ABORT',
      actor,
      releaseId,
      version,
      detail: `${errMsg} — Worker A ยังคงให้บริการปกติ (Zero Downtime)`,
    });
    updateProgress({
      active: false,
      stage: 'rolled_back',
      percent: 100,
      healthCheckStatus: 'failed',
      message: `Worker B ล้มเหลวและถูกยกเลิกอัตโนมัติ (Worker A ยังทำงานปกติ): ${errMsg}`,
      finishedAt: formatDateTimeSQL(getBangkokNow()),
      error: errMsg,
    });
    return {
      ok: false,
      message: errMsg,
      mode: envInfo.runtimeMode,
    };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}

export async function rollbackBackendWorker(actor: string): Promise<{ ok: boolean; message: string }> {
  const envInfo = detectPleskEnvironment();
  if (envInfo.blueGreenSupervisor && process.env.SMART_UPDATE_SUPERVISOR_URL) {
    const res = await callSupervisorControl('POST', '/__supervisor/rollback', { actor });
    if (res?.ok) {
      appendUpdateLog({
        category: 'update',
        level: 'warn',
        action: 'BLUE_GREEN_WORKER_ROLLBACK',
        actor,
        detail: String(res.message || 'Rolled back to previous worker slot'),
      });
      return { ok: true, message: String(res.message || 'Rollback Worker สำเร็จ') };
    }
    return { ok: false, message: String(res?.message || 'Supervisor rollback unavailable') };
  }

  const state = loadWorkerState();
  if (!state.previousReleaseDir) {
    return { ok: false, message: 'ไม่มี Release ก่อนหน้าของ Worker สำหรับ Rollback' };
  }
  const prevDir = state.previousReleaseDir;
  if (fs.existsSync(path.join(prevDir, 'dist', 'server.js'))) {
    syncVerifiedDistBundleToAppRoot(prevDir);
  }
  state.previousReleaseDir = state.currentReleaseDir;
  state.currentReleaseDir = prevDir;
  saveWorkerState(state);

  if (envInfo.isPassenger) {
    triggerPassengerRollingRestart();
  }

  appendUpdateLog({
    category: 'update',
    level: 'warn',
    action: 'WORKER_RELEASE_ROLLBACK',
    actor,
    detail: `ย้อนกลับ Backend Core pointer ไปยัง ${prevDir}`,
  });

  return {
    ok: true,
    message: envInfo.isPassenger
      ? 'Rollback Backend Core และสั่ง Plesk Passenger Rolling Restart เรียบร้อย'
      : 'Rollback Backend Core Release pointer กลับเวอร์ชันก่อนหน้าเรียบร้อย',
  };
}
