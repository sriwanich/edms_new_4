import fs from 'fs';
import os from 'os';
import path from 'path';
import { store, getPersistPath } from '../db/store.ts';
import { getSessionCacheStats, pruneExpiredSessions } from '../middleware/session.ts';
import { getGoogleCalendarCacheStats, clearGoogleCalendarCaches } from '../services/googleCalendarService.ts';
import { getActiveMysqlHost, resetWorkingMysqlHost } from '../db/mysqlSync.ts';
import { uploadsDir, getPublicUploadsDir, getUploadsMutationVersion, invalidateUploadLookupCache } from './uploads.ts';
import { appCache } from '../cache/index.ts';
import type { CacheStatsSnapshot } from '../cache/cacheManager.ts';

export interface SystemCacheStats {
  files: number;
  entries: number;
  bytes: number;
  sizeLabel: string;
  details: {
    sessionFileBytes: number;
    activeSessions: number;
    expiredSessions: number;
    gcalCacheEntries: number;
    tempFilesCount: number;
    tempFilesBytes: number;
    mysqlHostCached: string;
    appCache?: CacheStatsSnapshot;
  };
}

export interface ClearSystemCacheResult {
  before: SystemCacheStats;
  after: SystemCacheStats;
  clearedEntries: number;
  clearedBytes: number;
  clearedTargets: string[];
}

export function formatBytesLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getDirectoryStats(dirPath: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  const walk = (dir: string) => {
    try {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          try {
            bytes += fs.statSync(full).size;
            files++;
          } catch {
            // ignore stat error
          }
        }
      }
    } catch {
      // ignore read error
    }
  };
  walk(dirPath);
  return { files, bytes };
}

function findClearableTempFiles(): Array<{ path: string; size: number }> {
  const results: Array<{ path: string; size: number }> = [];
  const tmpDir = os.tmpdir();
  const persistPath = path.resolve(getPersistPath());
  try {
    if (!fs.existsSync(tmpDir)) return results;
    for (const entry of fs.readdirSync(tmpDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const fullPath = path.resolve(tmpDir, entry.name);
      if (fullPath === persistPath) continue;
      const isAppTemp =
        entry.name.startsWith('dpmpry_') ||
        entry.name.endsWith('.tmp') ||
        (entry.name === 'schedule_store.json' && persistPath !== fullPath);
      if (!isAppTemp) continue;
      try {
        results.push({ path: fullPath, size: fs.statSync(fullPath).size });
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return results;
}

let cachedUploadsSummary: {
  version: number;
  expiresAt: number;
  value: { files: number; bytes: number; sizeLabel: string };
} | null = null;

let cachedSystemCacheStats: {
  expiresAt: number;
  value: SystemCacheStats;
} | null = null;

export function invalidateSystemCacheStatCaches(): void {
  cachedUploadsSummary = null;
  cachedSystemCacheStats = null;
}

export function getUploadsSummary(): { files: number; bytes: number; sizeLabel: string } {
  const now = Date.now();
  const ver = getUploadsMutationVersion();
  if (cachedUploadsSummary && cachedUploadsSummary.version === ver && cachedUploadsSummary.expiresAt > now) {
    return cachedUploadsSummary.value;
  }
  const st1 = getDirectoryStats(uploadsDir);
  const st2 = getDirectoryStats(getPublicUploadsDir());
  const files = st1.files + st2.files;
  const bytes = st1.bytes + st2.bytes;
  const value = {
    files,
    bytes,
    sizeLabel: formatBytesLabel(bytes),
  };
  cachedUploadsSummary = {
    version: ver,
    expiresAt: now + 30000,
    value,
  };
  return value;
}

export function getSystemCacheStats(forceRefresh = false): SystemCacheStats {
  const now = Date.now();
  if (!forceRefresh && cachedSystemCacheStats && cachedSystemCacheStats.expiresAt > now) {
    return cachedSystemCacheStats.value;
  }
  const sessionStats = getSessionCacheStats();
  const gcalStats = getGoogleCalendarCacheStats();
  const tempFiles = findClearableTempFiles();
  const tempFilesBytes = tempFiles.reduce((acc, f) => acc + f.size, 0);
  const mysqlHostCached = getActiveMysqlHost();
  const appCacheStats = appCache.getStats();

  // Estimate in-memory cache bytes (~512B per cached GCal hash/token + session cache file + temp files + appCache)
  const memoryCacheEstimate = gcalStats.totalEntries * 512 + (mysqlHostCached ? 256 : 0) + appCacheStats.estimatedBytes;
  const totalBytes = sessionStats.fileBytes + tempFilesBytes + memoryCacheEstimate;
  const totalFiles = (sessionStats.fileBytes > 0 ? 1 : 0) + tempFiles.length;
  const totalEntries =
    sessionStats.expiredCount +
    gcalStats.totalEntries +
    appCacheStats.entries +
    tempFiles.length +
    (mysqlHostCached ? 1 : 0);

  const value: SystemCacheStats = {
    files: totalFiles,
    entries: totalEntries,
    bytes: totalBytes,
    sizeLabel: formatBytesLabel(totalBytes),
    details: {
      sessionFileBytes: sessionStats.fileBytes,
      activeSessions: sessionStats.activeCount,
      expiredSessions: sessionStats.expiredCount,
      gcalCacheEntries: gcalStats.totalEntries,
      tempFilesCount: tempFiles.length,
      tempFilesBytes,
      mysqlHostCached,
      appCache: appCacheStats,
    },
  };
  cachedSystemCacheStats = {
    expiresAt: now + 15000,
    value,
  };
  return value;
}

export async function clearSystemCaches(actor?: { username?: string; name?: string }): Promise<ClearSystemCacheResult> {
  const before = getSystemCacheStats();
  const clearedTargets: string[] = [];
  let clearedEntries = 0;

  // 1. Prune expired sessions while keeping active user sessions intact
  const sessionPruned = pruneExpiredSessions();
  if (sessionPruned.removed > 0) {
    clearedEntries += sessionPruned.removed;
    clearedTargets.push(`Session หมดอายุ (${sessionPruned.removed} รายการ)`);
  }

  // 2. Clear Google Calendar token & sync hash/cooldown memory caches
  const gcalCleared = clearGoogleCalendarCaches();
  if (gcalCleared.clearedEntries > 0) {
    clearedEntries += gcalCleared.clearedEntries;
    clearedTargets.push(`Google Calendar Cache (${gcalCleared.clearedEntries} รายการ)`);
  }

  // 3. Reset MySQL working host cache
  if (getActiveMysqlHost()) {
    resetWorkingMysqlHost();
    clearedEntries += 1;
    clearedTargets.push('MySQL Connection Host Cache');
  }

  // 4. Delete temporary / orphaned temp files in os.tmpdir()
  const tempFiles = findClearableTempFiles();
  let removedFilesCount = 0;
  for (const tf of tempFiles) {
    try {
      fs.unlinkSync(tf.path);
      removedFilesCount++;
      clearedEntries++;
    } catch {
      // ignore unlink error
    }
  }
  if (removedFilesCount > 0) {
    clearedTargets.push(`ไฟล์ชั่วคราว (${removedFilesCount} ไฟล์)`);
  }

  // 4b. Clear Layer 4 Application Memory/Redis Cache & upload lookup cache
  const clearedAppEntries = appCache.clear();
  invalidateUploadLookupCache();
  if (clearedAppEntries > 0) {
    clearedEntries += clearedAppEntries;
    clearedTargets.push(`Application Cache (${clearedAppEntries} รายการ)`);
  }

  // 5. Reload JSON store from disk, expire completed duty statuses & refresh MySQL lookups
  store.reloadFromDisk();
  await store.expireCompletedDutyStatuses();
  if (store.getMysqlStatus().configured) {
    await store.refreshPersonnelLookupsFromMysql().catch(() => {});
  }
  clearedTargets.push('ข้อมูลหลักและสถานะปฏิบัติราชการในหน่วยความจำ');

  // 6. Hint GC if available
  try {
    const gcFn = (globalThis as { gc?: () => void }).gc;
    if (typeof gcFn === 'function') gcFn();
  } catch {
    // ignore
  }

  if (actor?.username) {
    store.logAudit(
      actor.username,
      actor.name || actor.username,
      'CLEAR_CACHE',
      'system',
      null,
      `ล้าง Cache ระบบ (${clearedTargets.join(', ')})`
    );
  }

  invalidateSystemCacheStatCaches();
  const after = getSystemCacheStats(true);
  const clearedBytes = Math.max(0, before.bytes - after.bytes);

  return {
    before,
    after,
    clearedEntries,
    clearedBytes,
    clearedTargets,
  };
}
