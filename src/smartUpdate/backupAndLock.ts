import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import * as tar from 'tar';
import {
  UpdateLockState,
  UpdateLogItem,
  UpdatePolicyConfig,
  UpdateProgressState,
} from './types.ts';
import { SMART_UPDATES_ROOT } from './security.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';

const STATE_DIR = path.join(SMART_UPDATES_ROOT, 'state');
const LOGS_DIR = path.join(SMART_UPDATES_ROOT, 'logs');
const BACKUPS_DIR = path.join(SMART_UPDATES_ROOT, 'backups');
const CONFIG_DIR = path.join(SMART_UPDATES_ROOT, 'config');

const LOGS_FILE = path.join(LOGS_DIR, 'smart_update_logs.json');
const POLICY_FILE = path.join(CONFIG_DIR, 'update-policy.json');
const LOCK_FILE = path.join(STATE_DIR, 'update.lock.json');

export const progressEmitter = new EventEmitter();
progressEmitter.setMaxListeners(100);

function ensureDirs(): void {
  try {
    for (const dir of [SMART_UPDATES_ROOT, STATE_DIR, LOGS_DIR, BACKUPS_DIR, CONFIG_DIR]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
  } catch {
    // non-fatal on restricted filesystem
  }
}

let currentProgress: UpdateProgressState = {
  active: false,
  jobId: null,
  mode: null,
  operation: null,
  stage: 'idle',
  percent: 0,
  downloadProgress: 0,
  verificationProgress: 0,
  deploymentProgress: 0,
  healthCheckStatus: 'pending',
  message: 'พร้อมรับการอัปเดต',
  stepDetail: null,
  startedAt: null,
  finishedAt: null,
  error: null,
};

let activeProgressOwnerJobId: string | null = null;

export function setProgressOwner(jobId: string | null): void {
  activeProgressOwnerJobId = jobId;
}

function clampPct(val: number | undefined, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function getUpdateProgress(): UpdateProgressState {
  return { ...currentProgress };
}

export function updateProgress(
  patch: Partial<UpdateProgressState>,
  ownerJobId?: string
): UpdateProgressState {
  if (activeProgressOwnerJobId && ownerJobId !== activeProgressOwnerJobId) {
    return { ...currentProgress };
  }

  const isNewJob = Boolean(patch.jobId && patch.jobId !== currentProgress.jobId);
  const next: UpdateProgressState = {
    ...currentProgress,
    ...(isNewJob ? { operation: null, stepDetail: null } : {}),
    ...patch,
  };

  next.percent = clampPct(next.percent, currentProgress.percent);
  next.downloadProgress = clampPct(next.downloadProgress, currentProgress.downloadProgress);
  next.verificationProgress = clampPct(next.verificationProgress, currentProgress.verificationProgress);
  next.deploymentProgress = clampPct(next.deploymentProgress, currentProgress.deploymentProgress);

  currentProgress = next;
  progressEmitter.emit('progress', { ...currentProgress });
  return { ...currentProgress };
}

function readLogsFromDisk(): UpdateLogItem[] {
  ensureDirs();
  try {
    if (fs.existsSync(LOGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore corrupt log file
  }
  return [];
}

function writeLogsToDisk(items: UpdateLogItem[]): void {
  ensureDirs();
  const trimmed = items.slice(0, 400);
  const tmp = `${LOGS_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), 'utf8');
  fs.renameSync(tmp, LOGS_FILE);
}

export function appendUpdateLog(entry: Omit<UpdateLogItem, 'id' | 'createdAt'>): UpdateLogItem {
  const existing = readLogsFromDisk();
  const nextId = existing.length > 0 ? Math.max(...existing.map((x) => Number(x.id) || 0)) + 1 : 1;
  const item: UpdateLogItem = {
    id: nextId,
    createdAt: formatDateTimeSQL(getBangkokNow()),
    ...entry,
  };
  existing.unshift(item);
  writeLogsToDisk(existing);
  return item;
}

export function getUpdateLogs(category?: UpdateLogItem['category'], limit = 100): UpdateLogItem[] {
  const all = readLogsFromDisk();
  const filtered = category ? all.filter((item) => item.category === category) : all;
  return filtered.slice(0, limit);
}

const DEFAULT_POLICY: UpdatePolicyConfig = {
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
};

export function getUpdatePolicy(): UpdatePolicyConfig {
  ensureDirs();
  try {
    if (fs.existsSync(POLICY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(POLICY_FILE, 'utf8'));
      return { ...DEFAULT_POLICY, ...parsed };
    }
  } catch {
    // fallback default
  }
  return { ...DEFAULT_POLICY };
}

export function saveUpdatePolicy(patch: Partial<UpdatePolicyConfig>): UpdatePolicyConfig {
  ensureDirs();
  const next: UpdatePolicyConfig = { ...getUpdatePolicy(), ...patch };
  const tmp = `${POLICY_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, POLICY_FILE);
  return next;
}

export function getUpdateLockState(): UpdateLockState {
  ensureDirs();
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')) as UpdateLockState;
      if (parsed.locked && parsed.expiresAt && new Date(parsed.expiresAt).getTime() > Date.now()) {
        return parsed;
      }
      // Auto-release stale lock
      try {
        fs.unlinkSync(LOCK_FILE);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return {
    locked: false,
    lockId: null,
    operation: null,
    lockedBy: null,
    lockedAt: null,
    expiresAt: null,
  };
}

export function acquireUpdateLock(operation: string, actor: string, ttlMs = 5 * 60_000): { ok: boolean; lockId?: string; message?: string } {
  const current = getUpdateLockState();
  if (current.locked) {
    return {
      ok: false,
      message: `ระบบกำลังดำเนินการ "${current.operation}" โดย ${current.lockedBy || 'admin'} อยู่ กรุณารอให้เสร็จสิ้นก่อน`,
    };
  }
  const lockId = `lock_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date();
  const state: UpdateLockState = {
    locked: true,
    lockId,
    operation,
    lockedBy: actor,
    lockedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
  };
  ensureDirs();
  fs.writeFileSync(LOCK_FILE, JSON.stringify(state, null, 2), 'utf8');
  return { ok: true, lockId };
}

export function releaseUpdateLock(lockId?: string): void {
  try {
    if (!fs.existsSync(LOCK_FILE)) return;
    if (lockId) {
      const cur = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')) as UpdateLockState;
      if (cur.lockId && cur.lockId !== lockId) return;
    }
    fs.unlinkSync(LOCK_FILE);
  } catch {
    // ignore
  }
}

export interface SmartBackupInfo {
  filename: string;
  size: number;
  createdAt: string;
  scope: string;
}

export async function createPreUpdateSnapshotBackup(scopeTag: string): Promise<SmartBackupInfo> {
  ensureDirs();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeTag = scopeTag.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `pre_update_${safeTag}_${stamp}.tar.gz`;
  const outPath = path.join(BACKUPS_DIR, filename);

  const root = process.cwd();
  const targets = ['views', 'public', 'plugins', 'data/schedule_store.json', 'package.json'].filter((rel) =>
    fs.existsSync(path.join(root, rel))
  );

  await tar.c(
    {
      gzip: true,
      file: outPath,
      cwd: root,
    },
    targets
  );

  const st = fs.statSync(outPath);
  pruneOldPreUpdateBackups(8);
  return {
    filename,
    size: st.size,
    createdAt: formatDateTimeSQL(getBangkokNow()),
    scope: scopeTag,
  };
}

function pruneOldPreUpdateBackups(maxKeep = 8): void {
  try {
    if (!fs.existsSync(BACKUPS_DIR)) return;
    const files = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => f.endsWith('.tar.gz') || f.endsWith('.tar'))
      .map((f) => {
        const full = path.join(BACKUPS_DIR, f);
        try {
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { full: string; mtimeMs: number } => Boolean(x))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (let i = maxKeep; i < files.length; i++) {
      try {
        fs.unlinkSync(files[i].full);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

export function listPreUpdateBackups(): SmartBackupInfo[] {
  ensureDirs();
  try {
    if (!fs.existsSync(BACKUPS_DIR)) return [];
    const entries = fs.readdirSync(BACKUPS_DIR);
    const out: SmartBackupInfo[] = [];
    for (const f of entries) {
      if (!f.endsWith('.tar.gz') && !f.endsWith('.tar')) continue;
      try {
        const st = fs.statSync(path.join(BACKUPS_DIR, f));
        const m = f.match(/^pre_update_([a-zA-Z0-9_-]+?)_\d{4}-/);
        out.push({
          filename: f,
          size: st.size,
          createdAt: new Date(st.mtimeMs).toISOString().slice(0, 19).replace('T', ' '),
          scope: m?.[1] || 'system',
        });
      } catch {
        // skip unreadable/in-flight file
      }
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30);
  } catch {
    return [];
  }
}
