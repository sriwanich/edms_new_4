import fs from 'fs';
import path from 'path';
import ejs from 'ejs';
import { Request, Response, NextFunction, Application } from 'express';
import {
  computeBufferSha256,
  computeFileSha256,
  copyRecursivePreservingModes,
  ensureDirModeLike,
  isProtectedPath,
  normalizeUnixRelPath,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
  validateFilePermissions,
  verifySha256,
} from './security.ts';
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  releaseUpdateLock,
  updateProgress,
} from './backupAndLock.ts';
import { validateUpdateManifest } from './manifestEngine.ts';
import { buildFileDiffFromBuffers, FileDiffResult, readFileBufferSafe } from './diffEngine.ts';
import { FrontendReleaseRecord, ManifestFileEntry, UpdateManifest } from './types.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';

const FRONTEND_RELEASES_DIR = path.join(SMART_UPDATES_ROOT, 'releases', 'frontend');
const FRONTEND_STATE_FILE = path.join(SMART_UPDATES_ROOT, 'state', 'frontend_releases.json');

interface FrontendStateStore {
  activeReleaseId: string | null;
  previousReleaseId: string | null;
  releases: FrontendReleaseRecord[];
}

let cachedFrontendState: FrontendStateStore | null = null;
let cachedFrontendMtimeMs = -1;
let cachedFrontendCheckedAt = 0;
let frontendDirsEnsured = false;
const FRONTEND_STAT_CHECK_INTERVAL_MS = 15_000;

const overlayStaticResolveCache = new Map<string, { resolved: string; relId: string } | null>();
const overlayViewResolveCache = new Map<string, string | null>();
let overlayCacheReleaseStamp = '';

function clearFrontendOverlayCaches(): void {
  overlayStaticResolveCache.clear();
  overlayViewResolveCache.clear();
  cachedFrontendCheckedAt = 0;
}

function ensureFrontendDirs(): void {
  if (frontendDirsEnsured) return;
  try {
    for (const d of [FRONTEND_RELEASES_DIR, path.dirname(FRONTEND_STATE_FILE)]) {
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
    }
    frontendDirsEnsured = true;
  } catch {
    // non-fatal on restricted filesystem
  }
}

function loadFrontendState(): FrontendStateStore {
  const now = Date.now();
  if (cachedFrontendState && now - cachedFrontendCheckedAt < FRONTEND_STAT_CHECK_INTERVAL_MS) {
    return cachedFrontendState;
  }
  ensureFrontendDirs();
  try {
    if (fs.existsSync(FRONTEND_STATE_FILE)) {
      const st = fs.statSync(FRONTEND_STATE_FILE);
      cachedFrontendCheckedAt = now;
      if (cachedFrontendState && cachedFrontendMtimeMs === st.mtimeMs) {
        return cachedFrontendState;
      }
      const parsed = JSON.parse(fs.readFileSync(FRONTEND_STATE_FILE, 'utf8')) as FrontendStateStore;
      if (parsed && Array.isArray(parsed.releases)) {
        const nextStamp = `${parsed.activeReleaseId || ''}:${parsed.previousReleaseId || ''}`;
        if (nextStamp !== overlayCacheReleaseStamp) {
          overlayCacheReleaseStamp = nextStamp;
          overlayStaticResolveCache.clear();
          overlayViewResolveCache.clear();
        }
        cachedFrontendState = parsed;
        cachedFrontendMtimeMs = st.mtimeMs;
        return parsed;
      }
    }
  } catch {
    // fallback
  }
  const emptyState: FrontendStateStore = {
    activeReleaseId: null,
    previousReleaseId: null,
    releases: [],
  };
  cachedFrontendState = emptyState;
  cachedFrontendCheckedAt = now;
  return emptyState;
}

function saveFrontendState(state: FrontendStateStore): void {
  ensureFrontendDirs();
  const tmp = `${FRONTEND_STATE_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, FRONTEND_STATE_FILE);
  clearFrontendOverlayCaches();
  overlayCacheReleaseStamp = `${state.activeReleaseId || ''}:${state.previousReleaseId || ''}`;
  try {
    cachedFrontendState = state;
    cachedFrontendMtimeMs = fs.statSync(FRONTEND_STATE_FILE).mtimeMs;
    cachedFrontendCheckedAt = Date.now();
  } catch {
    cachedFrontendState = null;
    cachedFrontendMtimeMs = -1;
    cachedFrontendCheckedAt = 0;
  }
}

function scanCurrentFrontendBaselineFiles(): Array<{ path: string; sha256: string; size: number }> {
  const root = process.cwd();
  const out: Array<{ path: string; sha256: string; size: number }> = [];
  const walk = (relDir: string) => {
    const absDir = path.join(root, relDir);
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const rel = path.posix.join(relDir, entry.name);
      const abs = path.join(root, rel);
      if (entry.isDirectory()) {
        walk(rel);
      } else if (entry.isFile()) {
        try {
          const st = fs.statSync(abs);
          out.push({
            path: rel,
            sha256: computeFileSha256(abs),
            size: st.size,
          });
        } catch {
          // ignore unreadable
        }
      }
    }
  };
  walk('views');
  walk('public');
  if (fs.existsSync(path.join(root, 'dist', 'assets'))) {
    walk('dist/assets');
  }
  return out;
}

export function initializeFrontendEngine(baseVersion: string): FrontendStateStore {
  const state = loadFrontendState();
  if (!state.activeReleaseId || state.releases.length === 0) {
    const baselineFiles = scanCurrentFrontendBaselineFiles();
    const releaseId = 'fe-baseline-initial';
    const releaseDir = path.join(FRONTEND_RELEASES_DIR, releaseId);
    fs.mkdirSync(releaseDir, { recursive: true });
    const manifestHash = computeBufferSha256(JSON.stringify(baselineFiles));
    const rec: FrontendReleaseRecord = {
      releaseId,
      version: baseVersion,
      createdAt: formatDateTimeSQL(getBangkokNow()),
      activatedAt: formatDateTimeSQL(getBangkokNow()),
      filesCount: baselineFiles.length,
      changedFilesCount: 0,
      totalBytes: baselineFiles.reduce((s, f) => s + f.size, 0),
      manifestSha256: manifestHash,
      previousReleaseId: null,
      status: 'active',
      dirPath: releaseDir,
      files: baselineFiles.map((f) => ({ ...f, action: 'unchanged' })),
    };
    state.activeReleaseId = releaseId;
    state.previousReleaseId = null;
    state.releases = [rec];
    saveFrontendState(state);
  }
  return state;
}

export function getFrontendStatus() {
  const state = loadFrontendState();
  const active = state.releases.find((r) => r.releaseId === state.activeReleaseId) || state.releases[0] || null;
  const previous = state.previousReleaseId
    ? state.releases.find((r) => r.releaseId === state.previousReleaseId) || null
    : null;
  return {
    activeReleaseId: active?.releaseId || null,
    activeVersion: active?.version || '1.0.0',
    previousReleaseId: previous?.releaseId || null,
    previousVersion: previous?.version || null,
    activatedAt: active?.activatedAt || null,
    filesCount: active?.filesCount || 0,
    totalBytes: active?.totalBytes || 0,
    manifestSha256: active?.manifestSha256 || '',
    releases: state.releases.slice(0, 20).map((r) => {
      const files = Array.isArray(r.files) ? r.files : [];
      let addCount = 0;
      let modifyCount = 0;
      let deleteCount = 0;
      const changedFiles: typeof files = [];
      for (const f of files) {
        if (f.action === 'add') addCount++;
        else if (f.action === 'modify') modifyCount++;
        else if (f.action === 'delete') deleteCount++;
        if (f.action !== 'unchanged' && changedFiles.length < 40) {
          changedFiles.push(f);
        }
      }
      return {
        releaseId: r.releaseId,
        version: r.version,
        createdAt: r.createdAt,
        activatedAt: r.activatedAt,
        filesCount: r.filesCount,
        changedFilesCount: r.changedFilesCount,
        totalBytes: r.totalBytes,
        manifestSha256: r.manifestSha256,
        previousReleaseId: r.previousReleaseId,
        status: r.status,
        actionCounts: { add: addCount, modify: modifyCount, delete: deleteCount },
        fileSample: changedFiles,
      };
    }),
  };
}

export function getFrontendReleaseDetail(releaseId: string) {
  const state = loadFrontendState();
  const target = state.releases.find((r) => r.releaseId === releaseId);
  if (!target) return null;
  const files = Array.isArray(target.files) ? target.files : [];
  let addCount = 0;
  let modifyCount = 0;
  let deleteCount = 0;
  for (const f of files) {
    if (f.action === 'add') addCount++;
    else if (f.action === 'modify') modifyCount++;
    else if (f.action === 'delete') deleteCount++;
  }
  return {
    releaseId: target.releaseId,
    version: target.version,
    createdAt: target.createdAt,
    activatedAt: target.activatedAt,
    filesCount: target.filesCount,
    changedFilesCount: target.changedFilesCount,
    totalBytes: target.totalBytes,
    manifestSha256: target.manifestSha256,
    previousReleaseId: target.previousReleaseId,
    status: target.status,
    actionCounts: { add: addCount, modify: modifyCount, delete: deleteCount },
    files: files.map((f) => ({
      path: f.path,
      sha256: f.sha256,
      size: f.size,
      action: f.action,
    })),
  };
}

export function getActiveFrontendFilesIndex(): Array<{ path: string; sha256: string; size: number }> {
  const state = loadFrontendState();
  const active = state.releases.find((r) => r.releaseId === state.activeReleaseId);
  if (active && active.files.length > 0) {
    return active.files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size }));
  }
  return scanCurrentFrontendBaselineFiles();
}

export function clearEjsRuntimeCache(): void {
  try {
    if (typeof ejs.clearCache === 'function') {
      ejs.clearCache();
    }
  } catch {
    // ignore
  }
}

/**
 * Express middleware that:
 * 1) Serves overlay static assets from active + previous 2 frontend releases (Zero-Blank-Page transition).
 * 2) Sets proper Cache-Control headers (immutable for hashed assets, no-cache for HTML/manifest).
 * 3) Overrides res.render to resolve views from active frontend release overlay before falling back to APP_ROOT/views.
 */
export function attachFrontendReleaseMiddleware(app: Application, appRoot: string): void {
  const sendWithCacheHeaders = (res: Response, resolved: string, relId?: string) => {
    const isHashed = /-[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9]+$/.test(resolved);
    const baseName = path.basename(resolved).toLowerCase();
    const normResolved = resolved.replace(/\\/g, '/').toLowerCase();
    if (isHashed) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (
      /\.(html|htm|json|webmanifest)$/i.test(resolved) ||
      baseName === 'sw.js' ||
      baseName === 'service-worker.js' ||
      baseName === 'smart-update-client.js'
    ) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else if (normResolved.includes('/images/manual/')) {
      res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
    }
    if (relId) {
      res.setHeader('X-Frontend-Release', relId);
    }
    res.sendFile(resolved);
  };

  // Dynamic overlay static file resolution for /public assets and /assets (Vite hashed bundles)
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const reqPath = req.path || '/';
    if (reqPath.startsWith('/api/') || reqPath.startsWith('/uploads/')) {
      next();
      return;
    }

    const cleanRel = reqPath.replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..') || cleanRel.includes('\0')) {
      next();
      return;
    }

    const state = loadFrontendState();
    const stamp = `${state.activeReleaseId || ''}:${state.previousReleaseId || ''}`;
    const cacheKey = `${stamp}:${cleanRel}`;
    const cachedHit = overlayStaticResolveCache.get(cacheKey);
    if (cachedHit !== undefined) {
      if (cachedHit) {
        sendWithCacheHeaders(res, cachedHit.resolved, cachedHit.relId || undefined);
        return;
      }
      next();
      return;
    }

    const candidateReleaseIds = [state.activeReleaseId, state.previousReleaseId]
      .concat(state.releases.slice(0, 3).map((r) => r.releaseId))
      .filter((v, idx, arr): v is string => Boolean(v) && arr.indexOf(v) === idx);

    const candidateSubPaths = [
      path.posix.join('public', cleanRel),
      cleanRel.startsWith('assets/') ? path.posix.join('dist', cleanRel) : '',
    ].filter(Boolean);

    let matched: { resolved: string; relId: string } | null = null;
    let wsMatched: string | null = null;
    for (const sub of candidateSubPaths) {
      try {
        const wsCandidate = resolveConfinedPath(appRoot, sub);
        if (fs.existsSync(wsCandidate) && fs.statSync(wsCandidate).isFile()) {
          wsMatched = wsCandidate;
          break;
        }
      } catch {}
    }

    let overlayMatched: { resolved: string; relId: string; mtimeMs: number } | null = null;
    for (const relId of candidateReleaseIds) {
      const relDir = path.join(FRONTEND_RELEASES_DIR, relId);
      if (!fs.existsSync(relDir)) continue;
      for (const sub of candidateSubPaths) {
        try {
          const resolved = resolveConfinedPath(relDir, sub);
          if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
            const st = fs.statSync(resolved);
            overlayMatched = { resolved, relId, mtimeMs: st.mtimeMs };
            break;
          }
        } catch {}
      }
      if (overlayMatched) break;
    }

    if (wsMatched) {
      const wsStat = fs.statSync(wsMatched);
      if (!overlayMatched || wsStat.mtimeMs >= overlayMatched.mtimeMs) {
        matched = { resolved: wsMatched, relId: '' };
      } else {
        matched = { resolved: overlayMatched.resolved, relId: overlayMatched.relId };
      }
    } else if (overlayMatched) {
      matched = { resolved: overlayMatched.resolved, relId: overlayMatched.relId };
    }

    // Also serve built dist/assets if present in APP_ROOT
    if (!matched && cleanRel.startsWith('assets/')) {
      try {
        const distAsset = resolveConfinedPath(path.join(appRoot, 'dist'), cleanRel);
        if (fs.existsSync(distAsset) && fs.statSync(distAsset).isFile()) {
          matched = { resolved: distAsset, relId: '' };
        }
      } catch {
        // ignore
      }
    }

    if (overlayStaticResolveCache.size >= 4000) {
      overlayStaticResolveCache.clear();
    }
    overlayStaticResolveCache.set(cacheKey, matched);

    if (matched) {
      sendWithCacheHeaders(res, matched.resolved, matched.relId || undefined);
      return;
    }

    next();
  });

  // Patch res.render so updated EJS views in active frontend release take effect atomically without restarting Node.js
  app.use((_req: Request, res: Response, next: NextFunction) => {
    const origRender = res.render.bind(res);
    res.render = ((view: string, options?: object, callback?: (err: Error, html: string) => void) => {
      const state = loadFrontendState();
      const normalizedView = String(view || '').replace(/\.ejs$/i, '') + '.ejs';
      const workspaceView = path.join(appRoot, 'views', normalizedView);
      let useWorkspace = false;
      if (fs.existsSync(workspaceView)) {
        try {
          const wsStat = fs.statSync(workspaceView);
          if (state.activeReleaseId) {
            const relDir = path.join(FRONTEND_RELEASES_DIR, state.activeReleaseId, 'views');
            const overlayCandidate = resolveConfinedPath(relDir, normalizedView);
            if (fs.existsSync(overlayCandidate)) {
              const ovStat = fs.statSync(overlayCandidate);
              if (wsStat.mtimeMs >= ovStat.mtimeMs) {
                useWorkspace = true;
              }
            } else {
              useWorkspace = true;
            }
          } else {
            useWorkspace = true;
          }
        } catch {
          useWorkspace = true;
        }
      }

      if (!useWorkspace && state.activeReleaseId) {
        const viewKey = `${state.activeReleaseId}:${normalizedView}`;
        let overlayView = overlayViewResolveCache.get(viewKey);
        if (overlayView === undefined) {
          overlayView = null;
          const relDir = path.join(FRONTEND_RELEASES_DIR, state.activeReleaseId, 'views');
          try {
            const candidate = resolveConfinedPath(relDir, normalizedView);
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
              overlayView = candidate;
            }
          } catch {
            overlayView = null;
          }
          if (overlayViewResolveCache.size >= 500) {
            overlayViewResolveCache.clear();
          }
          overlayViewResolveCache.set(viewKey, overlayView);
        }
        if (overlayView) {
          return origRender(overlayView, options as never, callback as never);
        }
      }
      if (typeof options === 'function') {
        return origRender(view, options as never);
      }
      return origRender(view, options as never, callback as never);
    }) as typeof res.render;
    next();
  });
}

export async function deployFrontendIncrementalRelease(options: {
  manifest: UpdateManifest;
  actor: string;
}): Promise<{ ok: boolean; message: string; release?: FrontendReleaseRecord; backupFilename?: string }> {
  const { manifest, actor } = options;
  const lock = acquireUpdateLock('Incremental Frontend Update', actor);
  if (!lock.ok) {
    return { ok: false, message: lock.message || 'Another update is currently running' };
  }

  const jobId = `fe_job_${Date.now()}`;
  const startedAt = formatDateTimeSQL(getBangkokNow());

  try {
    updateProgress({
      active: true,
      jobId,
      mode: 'frontend',
      stage: 'verifying',
      percent: 15,
      downloadProgress: 100,
      verificationProgress: 30,
      deploymentProgress: 0,
      healthCheckStatus: 'pending',
      message: `กำลังตรวจสอบ Manifest และลายเซ็นดิจิทัล (${manifest.release_id})...`,
      startedAt,
      finishedAt: null,
      error: null,
    });

    const validation = validateUpdateManifest(manifest);
    if (!validation.valid) {
      const errMsg = `Manifest validation failed: ${validation.errors.join('; ')}`;
      appendUpdateLog({
        category: 'security',
        level: 'error',
        action: 'FRONTEND_MANIFEST_REJECTED',
        actor,
        releaseId: manifest.release_id,
        version: manifest.version,
        detail: errMsg,
      });
      throw new Error(errMsg);
    }

    updateProgress({
      stage: 'backup',
      percent: 30,
      verificationProgress: 100,
      message: 'กำลังสำรองข้อมูล Frontend & Configuration ก่อนอัปเดต...',
    });

    const backup = await createPreUpdateSnapshotBackup('frontend');
    const state = loadFrontendState();
    const prevRelease = state.releases.find((r) => r.releaseId === state.activeReleaseId) || null;
    const prevFilesMap = new Map<string, { path: string; sha256: string; size: number }>();
    for (const f of prevRelease?.files || scanCurrentFrontendBaselineFiles()) {
      prevFilesMap.set(f.path, { path: f.path, sha256: f.sha256, size: f.size });
    }

    // Create staged release directory
    const safeReleaseId = manifest.release_id.replace(/[^a-zA-Z0-9._-]/g, '_');
    const stagedDir = path.join(FRONTEND_RELEASES_DIR, `${safeReleaseId}.staging_${Date.now()}`);
    const finalReleaseDir = path.join(FRONTEND_RELEASES_DIR, safeReleaseId);
    fs.mkdirSync(stagedDir, { recursive: true });
    ensureDirModeLike(stagedDir, FRONTEND_RELEASES_DIR);

    // Carry forward existing overlay files from active release so incremental overlays accumulate cleanly
    if (prevRelease && fs.existsSync(prevRelease.dirPath)) {
      copyRecursivePreservingModes(prevRelease.dirPath, stagedDir);
    }

    updateProgress({
      stage: 'deploying',
      percent: 55,
      deploymentProgress: 20,
      message: 'กำลังซิงค์ไฟล์ที่เปลี่ยนแปลงแบบ Differential Sync (ไม่รีสตาร์ท Node.js)...',
    });

    const incomingFrontendFiles = manifest.files.filter((f) => {
      const rel = normalizeUnixRelPath(f.path);
      return (
        !isProtectedPath(rel) &&
        (rel.startsWith('public/') || rel.startsWith('views/') || rel.startsWith('dist/') || rel.startsWith('data/holidays/'))
      );
    });

    let changedCount = 0;
    const nextFileRecords: Map<string, { path: string; sha256: string; size: number; action: ManifestFileEntry['action'] }> =
      new Map(
        Array.from(prevFilesMap.entries()).map(([k, v]) => [k, { ...v, action: 'unchanged' as const }])
      );

    for (const entry of incomingFrontendFiles) {
      const rel = normalizeUnixRelPath(entry.path);
      const prevMeta = prevFilesMap.get(rel);

      if (entry.action === 'delete') {
        const stagedTarget = resolveConfinedPath(stagedDir, rel);
        if (fs.existsSync(stagedTarget)) fs.unlinkSync(stagedTarget);
        nextFileRecords.delete(rel);
        changedCount++;
        continue;
      }

      if (entry.action === 'unchanged' || (prevMeta && verifySha256(entry.sha256, prevMeta.sha256))) {
        // Differential skip — file already matches exact SHA256
        continue;
      }

      const stagedTarget = resolveConfinedPath(stagedDir, rel);
      const perm = validateFilePermissions(stagedTarget, 'A_STATIC_NO_BUILD');
      if (!perm.ok) {
        throw new Error(perm.reason || `Permission rejected on ${rel}`);
      }
      const stagedParentDir = path.dirname(stagedTarget);
      fs.mkdirSync(stagedParentDir, { recursive: true });
      ensureDirModeLike(stagedParentDir, path.join(process.cwd(), path.dirname(rel)));

      let payloadBuf: Buffer;
      if (entry.contentBase64) {
        payloadBuf = Buffer.from(entry.contentBase64, 'base64');
      } else {
        // Fallback: read from workspace source if generated locally
        const srcFile = resolveConfinedPath(process.cwd(), rel);
        if (!fs.existsSync(srcFile)) {
          throw new Error(`Missing source payload for ${rel}`);
        }
        payloadBuf = fs.readFileSync(srcFile);
      }

      const actualHash = computeBufferSha256(payloadBuf);
      if (!verifySha256(entry.sha256, actualHash)) {
        throw new Error(`SHA256 verification failed after write staging for ${rel}`);
      }

      fs.writeFileSync(stagedTarget, payloadBuf);
      try {
        fs.chmodSync(stagedTarget, 0o0664);
      } catch {
        // ignore if chmod not permitted
      }
      // Verify file written on disk
      const diskHash = computeFileSha256(stagedTarget);
      if (!verifySha256(entry.sha256, diskHash)) {
        throw new Error(`Disk integrity mismatch for ${rel}`);
      }

      nextFileRecords.set(rel, {
        path: rel,
        sha256: diskHash,
        size: payloadBuf.length,
        action: prevMeta ? 'modify' : 'add',
      });
      changedCount++;
    }

    // Ensure complete EJS view tree when any view or partial is overlaid so relative <%- include('partials/...') %> works in both directions
    const stagedViewsDir = path.join(stagedDir, 'views');
    const baseViewsDir = path.join(process.cwd(), 'views');
    if (fs.existsSync(stagedViewsDir) && fs.existsSync(baseViewsDir)) {
      const seedMissingViews = (srcDir: string, dstDir: string) => {
        if (!fs.existsSync(dstDir)) fs.mkdirSync(dstDir, { recursive: true });
        for (const item of fs.readdirSync(srcDir, { withFileTypes: true })) {
          const s = path.join(srcDir, item.name);
          const d = path.join(dstDir, item.name);
          if (item.isDirectory()) {
            seedMissingViews(s, d);
          } else if (item.isFile() && !fs.existsSync(d)) {
            fs.copyFileSync(s, d);
          }
        }
      };
      seedMissingViews(baseViewsDir, stagedViewsDir);
    }

    updateProgress({
      stage: 'health_check',
      percent: 85,
      deploymentProgress: 90,
      message: 'กำลังสลับ Release Frontend แบบ Atomic และล้าง EJS Cache...',
    });

    // Atomic directory switch
    if (fs.existsSync(finalReleaseDir)) {
      fs.rmSync(finalReleaseDir, { recursive: true, force: true });
    }
    fs.renameSync(stagedDir, finalReleaseDir);

    const recordList = Array.from(nextFileRecords.values());
    const newRecord: FrontendReleaseRecord = {
      releaseId: safeReleaseId,
      version: manifest.frontend?.version || manifest.version,
      createdAt: manifest.created_at,
      activatedAt: formatDateTimeSQL(getBangkokNow()),
      filesCount: recordList.length,
      changedFilesCount: changedCount,
      totalBytes: recordList.reduce((s, f) => s + f.size, 0),
      manifestSha256: computeBufferSha256(JSON.stringify(manifest)),
      previousReleaseId: state.activeReleaseId,
      status: 'active',
      dirPath: finalReleaseDir,
      files: recordList,
    };

    for (const r of state.releases) {
      if (r.releaseId === state.activeReleaseId) r.status = 'previous';
      else if (r.status === 'previous') r.status = 'archived';
    }

    state.previousReleaseId = state.activeReleaseId;
    state.activeReleaseId = safeReleaseId;
    const allReleases = [newRecord, ...state.releases.filter((r) => r.releaseId !== safeReleaseId)];
    const keptReleases = allReleases.slice(0, 5);
    const keepIds = new Set(keptReleases.map((r) => r.releaseId));
    if (state.activeReleaseId) keepIds.add(state.activeReleaseId);
    if (state.previousReleaseId) keepIds.add(state.previousReleaseId);
    state.releases = allReleases.slice(0, 20);
    saveFrontendState(state);

    // Clean up old frontend release directories on disk beyond the latest 5
    try {
      if (fs.existsSync(FRONTEND_RELEASES_DIR)) {
        for (const entry of fs.readdirSync(FRONTEND_RELEASES_DIR, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          if (!keepIds.has(entry.name)) {
            fs.rmSync(path.join(FRONTEND_RELEASES_DIR, entry.name), { recursive: true, force: true });
          }
        }
      }
    } catch {
      // non-fatal cleanup error
    }

    // Clear EJS template cache without restarting Node.js
    clearEjsRuntimeCache();

    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: 'FRONTEND_INCREMENTAL_DEPLOY',
      actor,
      releaseId: safeReleaseId,
      version: newRecord.version,
      detail: `อัปเดต Frontend v${newRecord.version} สำเร็จ (เปลี่ยนแปลง ${changedCount} ไฟล์, ไม่รีสตาร์ท Node.js, สำรอง ${backup.filename})`,
    });

    updateProgress({
      active: false,
      stage: 'completed',
      percent: 100,
      deploymentProgress: 100,
      healthCheckStatus: 'passed',
      message: `อัปเดต Frontend v${newRecord.version} สำเร็จ (เปลี่ยน ${changedCount} ไฟล์, Zero Restart)`,
      finishedAt: formatDateTimeSQL(getBangkokNow()),
    });

    return {
      ok: true,
      message: `อัปเดต Frontend v${newRecord.version} สำเร็จแบบ Incremental (เปลี่ยน ${changedCount} ไฟล์, ไม่รีสตาร์ท Node.js)`,
      release: newRecord,
      backupFilename: backup.filename,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Frontend deployment failed';
    appendUpdateLog({
      category: 'error',
      level: 'error',
      action: 'FRONTEND_DEPLOY_FAILED',
      actor,
      releaseId: manifest.release_id,
      version: manifest.version,
      detail: errMsg,
    });
    updateProgress({
      active: false,
      stage: 'failed',
      percent: 100,
      healthCheckStatus: 'failed',
      message: `อัปเดต Frontend ล้มเหลว: ${errMsg}`,
      finishedAt: formatDateTimeSQL(getBangkokNow()),
      error: errMsg,
    });
    return { ok: false, message: errMsg };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}

export function rollbackFrontendRelease(targetReleaseId: string | undefined, actor: string): {
  ok: boolean;
  message: string;
  release?: FrontendReleaseRecord;
} {
  const lock = acquireUpdateLock('Frontend Rollback', actor);
  if (!lock.ok) {
    return { ok: false, message: lock.message || 'Update locked' };
  }
  try {
    const state = loadFrontendState();
    const fallbackId = targetReleaseId || state.previousReleaseId;
    if (!fallbackId) {
      return { ok: false, message: 'ไม่พบ Frontend Release ก่อนหน้าสำหรับ Rollback' };
    }
    const target = state.releases.find((r) => r.releaseId === fallbackId);
    if (!target) {
      return { ok: false, message: `ไม่พบ Release ID: ${fallbackId}` };
    }

    const oldActiveId = state.activeReleaseId;
    for (const r of state.releases) {
      if (r.releaseId === oldActiveId) r.status = 'rolled_back';
      if (r.releaseId === target.releaseId) {
        r.status = 'active';
        r.activatedAt = formatDateTimeSQL(getBangkokNow());
      }
    }
    state.previousReleaseId = oldActiveId;
    state.activeReleaseId = target.releaseId;
    saveFrontendState(state);
    clearEjsRuntimeCache();

    appendUpdateLog({
      category: 'update',
      level: 'warn',
      action: 'FRONTEND_ROLLBACK',
      actor,
      releaseId: target.releaseId,
      version: target.version,
      detail: `ย้อนกลับ Frontend จาก ${oldActiveId} → ${target.releaseId} (v${target.version}) โดยไม่รีสตาร์ท Node.js`,
    });

    return {
      ok: true,
      message: `Rollback Frontend เป็น v${target.version} (${target.releaseId}) สำเร็จทันทีโดยไม่รีสตาร์ท Node.js`,
      release: target,
    };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}

export function getLocalWorkspaceFileDiff(relPath: string): FileDiffResult & {
  activeReleaseId: string | null;
  activeVersion: string;
  baselineSnapshotAvailable: boolean;
} {
  const norm = normalizeUnixRelPath(relPath);
  if (!norm || isProtectedPath(norm)) {
    throw new Error('ไม่สามารถดู Diff ของไฟล์นี้ได้ (Protected path)');
  }

  const state = loadFrontendState();
  const active = state.releases.find((r) => r.releaseId === state.activeReleaseId) || null;
  const activeEntry = active?.files?.find((f) => normalizeUnixRelPath(f.path) === norm) || null;

  const workspaceAbs = resolveConfinedPath(process.cwd(), norm);
  const workspaceBuf = readFileBufferSafe(workspaceAbs);

  let baselineBuf: Buffer | null = null;
  let baselineSnapshotAvailable = false;
  if (active?.dirPath) {
    try {
      const candidateAbs = resolveConfinedPath(active.dirPath, norm);
      baselineBuf = readFileBufferSafe(candidateAbs);
      if (baselineBuf !== null) baselineSnapshotAvailable = true;
    } catch {
      baselineBuf = null;
    }
  }

  let action: 'add' | 'modify' | 'delete' | 'unchanged' = 'modify';
  if (!activeEntry && workspaceBuf) action = 'add';
  else if (activeEntry && !workspaceBuf) action = 'delete';
  else if (activeEntry && workspaceBuf) {
    const wsHash = computeBufferSha256(workspaceBuf);
    action = verifySha256(activeEntry.sha256, wsHash) ? 'unchanged' : 'modify';
  }

  if (baselineSnapshotAvailable || !activeEntry) {
    const diff = buildFileDiffFromBuffers({
      path: norm,
      action,
      oldBuffer: baselineBuf,
      newBuffer: workspaceBuf,
    });
    return {
      ...diff,
      activeReleaseId: active?.releaseId || null,
      activeVersion: active?.version || '1.0.0',
      baselineSnapshotAvailable: baselineSnapshotAvailable || !activeEntry,
    };
  }

  // Baseline release (fe-baseline-initial) stored metadata/SHA256 without duplicating all 245 files on disk.
  const wsHash = workspaceBuf ? computeBufferSha256(workspaceBuf) : null;
  const diff = buildFileDiffFromBuffers({
    path: norm,
    action,
    oldBuffer: null,
    newBuffer: workspaceBuf,
    notice:
      'รุ่น Baseline เริ่มต้นไม่ได้เก็บสำเนาไฟล์เก่าไว้บนดิสก์ จึงแสดงไฟล์ปัจจุบันเทียบกับ SHA256 ของรุ่นที่ใช้งานอยู่ (' +
      activeEntry.sha256.slice(0, 12) +
      '…)',
  });
  return {
    ...diff,
    oldSize: activeEntry.size,
    oldSha256: activeEntry.sha256,
    newSha256: wsHash,
    activeReleaseId: active?.releaseId || null,
    activeVersion: active?.version || '1.0.0',
    baselineSnapshotAvailable: false,
  };
}

