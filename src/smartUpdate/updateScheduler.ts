import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import {
  appendUpdateLog,
  getUpdateLockState,
  getUpdatePolicy,
  saveUpdatePolicy,
} from './backupAndLock.ts';
import { buildSignedWorkspaceManifest, saveManifestRecord } from './manifestEngine.ts';
import { getActiveFrontendFilesIndex } from './frontendEngine.ts';
import {
  autoCheckGithubRemoteSilent,
  checkGithubRemoteUpdates,
  getGithubPublicStatus,
  loadGithubRepoConfig,
} from './githubUpdater.ts';
import { SMART_UPDATES_ROOT } from './security.ts';
import { formatDateTimeSQL, getBangkokNow, parseTimestampMs } from '../utils/thai.ts';
import { store } from '../db/store.ts';
import { UpdateManifest } from './types.ts';

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let cachedAvailableManifest: UpdateManifest | null = null;
let lastCheckedDiffSignature: string | null = null;

export const smartUpdateAlertEmitter = new EventEmitter();
smartUpdateAlertEmitter.setMaxListeners(100);

function computeChangedFilesSignature(manifest: UpdateManifest): string {
  return manifest.files
    .filter((f) => f.action !== 'unchanged')
    .map((f) => `${f.action}:${f.path}:${f.sha256}`)
    .sort()
    .join('|');
}

function loadLastSavedDiffSignature(releaseId: string | null | undefined): string | null {
  try {
    const manifestsDir = path.join(SMART_UPDATES_ROOT, 'manifests');
    if (releaseId) {
      const safeId = String(releaseId).replace(/[^a-zA-Z0-9._-]/g, '_');
      const filePath = path.join(manifestsDir, `${safeId}.json`);
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as UpdateManifest;
        if (parsed && Array.isArray(parsed.files)) {
          return computeChangedFilesSignature(parsed);
        }
      }
    }
    // Fallback to most recently modified manifest on disk so restarts do not re-emit identical diffs
    if (fs.existsSync(manifestsDir)) {
      const latest = fs
        .readdirSync(manifestsDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          const full = path.join(manifestsDir, f);
          try {
            return { full, mtimeMs: fs.statSync(full).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter((x): x is { full: string; mtimeMs: number } => Boolean(x))
        .sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
      if (latest) {
        const parsed = JSON.parse(fs.readFileSync(latest.full, 'utf8')) as UpdateManifest;
        if (parsed && Array.isArray(parsed.files)) {
          return computeChangedFilesSignature(parsed);
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

function getEffectiveCheckIntervalMs(checkIntervalMinutes?: number | null): number {
  const mins = Math.max(1, Math.min(1440, Number(checkIntervalMinutes || 1)));
  return mins * 60_000;
}

function isTimestampDue(rawTimestamp: string | null | undefined, intervalMs: number): boolean {
  const lastMs = parseTimestampMs(rawTimestamp, 'bangkok');
  return !Number.isFinite(lastMs) || Date.now() - lastMs >= intervalMs;
}

export function bumpPatchVersion(ver: string): string {
  const clean = String(ver || '1.0.0').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  parts[2] += 1;
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

export function checkForUpdatesNow(actor = 'system'): {
  ok: boolean;
  hasUpdates: boolean;
  currentVersion: string;
  latestVersion: string;
  changedFilesCount: number;
  manifest: UpdateManifest;
} {
  const currentVersion = store.getLatestVersion().split('-')[0] || '3.2.0';
  const activeFrontendIndex = getActiveFrontendFilesIndex();
  const isAuto = actor === 'auto-scheduler';
  const diffManifest = buildSignedWorkspaceManifest({
    version: bumpPatchVersion(currentVersion),
    description: 'Incremental workspace synchronization check',
    scope: 'frontend',
    compareAgainstFiles: activeFrontendIndex,
    includeContentBase64: false,
    ignoreGeneratedPaths: true,
  });

  // Also detect files present in active release index that were removed from workspace
  const seenPaths = new Set(diffManifest.files.map((f) => f.path));
  for (const prevItem of activeFrontendIndex) {
    if (seenPaths.has(prevItem.path)) continue;
    // Ignore volatile generated assets and legacy duplicate dist/assets records
    if (prevItem.path.startsWith('public/assets/aistudio/') || prevItem.path.startsWith('dist/assets/')) {
      continue;
    }
    diffManifest.files.push({
      path: prevItem.path,
      sha256: prevItem.sha256,
      size: prevItem.size,
      action: 'delete',
      category: 'A_STATIC_NO_BUILD',
      target: 'frontend',
    });
  }

  const changedCount = diffManifest.files.filter((f) => f.action !== 'unchanged').length;
  const hasUpdates = changedCount > 0;
  const latestVersion = hasUpdates ? diffManifest.version : currentVersion;
  const prevPolicy = getUpdatePolicy();

  const currentSig = hasUpdates ? computeChangedFilesSignature(diffManifest) : '';
  const prevSig =
    lastCheckedDiffSignature !== null
      ? lastCheckedDiffSignature
      : loadLastSavedDiffSignature(prevPolicy.latestAvailableReleaseId);
  const samePendingSet = Boolean(hasUpdates && prevSig && currentSig === prevSig);

  if (hasUpdates) {
    if (!samePendingSet) {
      cachedAvailableManifest = diffManifest;
      saveManifestRecord(diffManifest);
      lastCheckedDiffSignature = currentSig;
    } else if (!cachedAvailableManifest) {
      cachedAvailableManifest = diffManifest;
      lastCheckedDiffSignature = currentSig;
    }
  } else {
    cachedAvailableManifest = null;
    lastCheckedDiffSignature = '';
  }

  const resolvedReleaseId = hasUpdates
    ? samePendingSet && prevPolicy.latestAvailableReleaseId
      ? prevPolicy.latestAvailableReleaseId
      : diffManifest.release_id
    : null;

  saveUpdatePolicy({
    lastCheckedAt: formatDateTimeSQL(getBangkokNow()),
    latestAvailableVersion: latestVersion,
    latestAvailableReleaseId: resolvedReleaseId,
  });

  if (!isAuto || (hasUpdates && !samePendingSet)) {
    appendUpdateLog({
      category: 'update',
      level: 'info',
      action: 'CHECK_FOR_UPDATES',
      actor,
      releaseId: resolvedReleaseId || diffManifest.release_id,
      version: latestVersion,
      detail: hasUpdates
        ? `พบไฟล์เปลี่ยนแปลง ${changedCount} ไฟล์ (Release ${resolvedReleaseId || diffManifest.release_id})`
        : 'ระบบเป็นเวอร์ชันล่าสุดตรงกับไฟล์ปัจจุบันทั้งหมด',
    });
  }

  const prevReleaseId = prevPolicy.latestAvailableReleaseId || null;
  if (resolvedReleaseId !== prevReleaseId || !samePendingSet || !isAuto) {
    try {
      smartUpdateAlertEmitter.emit('update', {
        hasUpdates,
        latestVersion,
        releaseId: resolvedReleaseId,
        changedFilesCount: changedCount,
        actor,
        emittedAt: Date.now(),
      });
    } catch {
      // ignore listener errors
    }
  }

  return {
    ok: true,
    hasUpdates,
    currentVersion,
    latestVersion,
    changedFilesCount: changedCount,
    manifest: diffManifest,
  };
}

export function getCachedAvailableManifest(): UpdateManifest | null {
  return cachedAvailableManifest;
}

let startupGithubTimer: ReturnType<typeof setTimeout> | null = null;
let githubWatcherTimer: ReturnType<typeof setInterval> | null = null;

export function startSmartUpdateScheduler(): void {
  if (schedulerTimer) return;

  if (!startupGithubTimer) {
    startupGithubTimer = setTimeout(() => {
      startupGithubTimer = null;
      try {
        const policy = getUpdatePolicy();
        if (!policy.autoCheckEnabled) return;
        const ghCfg = loadGithubRepoConfig();
        const intervalMs = getEffectiveCheckIntervalMs(policy.checkIntervalMinutes);
        if (ghCfg.enabled && ghCfg.repo && isTimestampDue(ghCfg.lastCheckedAt, intervalMs)) {
          void autoCheckGithubRemoteSilent({ minIntervalMs: intervalMs, actor: 'startup-watcher' }).catch(() => {});
        }
      } catch {
        // ignore startup check errors
      }
    }, 2_500);
    if (typeof startupGithubTimer.unref === 'function') {
      startupGithubTimer.unref();
    }
  }

  if (!githubWatcherTimer) {
    githubWatcherTimer = setInterval(() => {
      try {
        const policy = getUpdatePolicy();
        if (!policy.autoCheckEnabled) return;
        const lock = getUpdateLockState();
        if (lock.locked) return;
        const ghCfg = loadGithubRepoConfig();
        const intervalMs = getEffectiveCheckIntervalMs(policy.checkIntervalMinutes);
        if (ghCfg.enabled && ghCfg.repo && isTimestampDue(ghCfg.lastCheckedAt, intervalMs)) {
          void autoCheckGithubRemoteSilent({ minIntervalMs: intervalMs, actor: 'auto-watcher' }).catch(() => {});
        }
      } catch {
        // ignore watcher background errors
      }
    }, 20_000);
    if (typeof githubWatcherTimer.unref === 'function') {
      githubWatcherTimer.unref();
    }
  }

  schedulerTimer = setInterval(() => {
    try {
      const policy = getUpdatePolicy();
      if (!policy.autoCheckEnabled) return;
      const lock = getUpdateLockState();
      if (lock.locked) return;

      const ghCfg = loadGithubRepoConfig();
      const intervalMs = getEffectiveCheckIntervalMs(policy.checkIntervalMinutes);
      if (isTimestampDue(policy.lastCheckedAt, intervalMs)) {
        checkForUpdatesNow('auto-scheduler');
        const ghSt = getGithubPublicStatus();
        const canAutoCheck =
          ghCfg.enabled &&
          ghCfg.repo &&
          isTimestampDue(ghCfg.lastCheckedAt, intervalMs) &&
          (ghSt.hasToken || (ghCfg.lastRepoVisibility !== 'private' && !ghSt.hasStoredEncryptedToken));
        if (canAutoCheck) {
          void checkGithubRemoteUpdates('auto-scheduler').catch(() => {});
        }
      }
    } catch {
      // ignore scheduler background errors
    }
  }, 20_000);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

export function stopSmartUpdateScheduler(): void {
  if (startupGithubTimer) {
    clearTimeout(startupGithubTimer);
    startupGithubTimer = null;
  }
  if (githubWatcherTimer) {
    clearInterval(githubWatcherTimer);
    githubWatcherTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
