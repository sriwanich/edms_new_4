import fs from 'fs';
import path from 'path';
import { getPersistPath, store } from '../db/store.ts';
import { pruneExpiredSessions } from '../middleware/session.ts';
import { getUpdateLockState } from '../smartUpdate/backupAndLock.ts';
import { SMART_UPDATES_ROOT } from '../smartUpdate/security.ts';
import { getLineConfigStatus, sendLinePush } from './lineService.ts';

const ALERT_COOLDOWN_MS = 60 * 60 * 1000;
const STAGING_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const TEMP_FILE_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const MYSQL_FAIL_ALERT_THRESHOLD = 3;

const lastAlertSentAt = new Map<string, number>();
let consecutiveMysqlFailures = 0;

export interface DiskHygieneSummary {
  removedStagingDirs: number;
  removedTempFiles: number;
  prunedSessions: number;
}

export function runDiskHygieneMaintenance(): DiskHygieneSummary {
  const now = Date.now();
  let removedStagingDirs = 0;
  let removedTempFiles = 0;

  // 1. Prune orphaned GitHub/SmartUpdate staging directories older than 12h
  try {
    const stagingDir = path.join(SMART_UPDATES_ROOT, 'staging');
    const lock = getUpdateLockState();
    if (fs.existsSync(stagingDir)) {
      const entries = fs.readdirSync(stagingDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const fullPath = path.join(stagingDir, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          const ageMs = now - stat.mtimeMs;
          const threshold = lock.locked ? STAGING_MAX_AGE_MS * 2 : STAGING_MAX_AGE_MS;
          if (ageMs > threshold) {
            fs.rmSync(fullPath, { recursive: true, force: true });
            removedStagingDirs++;
          }
        } catch {
          // Non-fatal
        }
      }
    }
  } catch {
    // Non-fatal
  }

  // 2. Clean stale *.tmp.* atomic-write remnants in data/ and /tmp
  const cleanupTargets = [path.dirname(getPersistPath()), '/tmp'];
  for (const dirPath of cleanupTargets) {
    try {
      if (!fs.existsSync(dirPath)) continue;
      const files = fs.readdirSync(dirPath);
      for (const fileName of files) {
        const isOurTmp =
          dirPath === '/tmp'
            ? fileName.startsWith('schedule_sessions.json.tmp.')
            : fileName.includes('.tmp.');
        if (!isOurTmp) continue;
        const fullPath = path.join(dirPath, fileName);
        try {
          const st = fs.statSync(fullPath);
          if (st.isFile() && now - st.mtimeMs > TEMP_FILE_MAX_AGE_MS) {
            fs.unlinkSync(fullPath);
            removedTempFiles++;
          }
        } catch {
          // Non-fatal
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // 3. Prune expired sessions from memory + /tmp snapshot
  let prunedSessions = 0;
  try {
    const res = pruneExpiredSessions();
    prunedSessions = res.removed;
  } catch {
    // Non-fatal
  }

  return { removedStagingDirs, removedTempFiles, prunedSessions };
}

export async function notifyAdminOperationFailure(params: {
  key: string;
  title: string;
  detail: string;
  severity?: 'warn' | 'error';
}): Promise<{ notified: boolean; lineSent: boolean; reason?: string }> {
  const key = String(params.key || 'system_failure').trim();
  const title = String(params.title || 'แจ้งเตือนระบบขัดข้อง').trim();
  const detail = String(params.detail || '').trim().slice(0, 500);
  const now = Date.now();
  const prevAt = lastAlertSentAt.get(key) || 0;

  if (now - prevAt < ALERT_COOLDOWN_MS) {
    return { notified: false, lineSent: false, reason: 'cooldown' };
  }
  lastAlertSentAt.set(key, now);

  try {
    store.logAudit('system', 'System Monitor', 'SYSTEM_HEALTH_ALERT', 'system', key, `${title}: ${detail}`);
  } catch {
    // Non-fatal
  }

  let lineSent = false;
  try {
    const lineCfg = getLineConfigStatus();
    if (lineCfg.hasAccessToken && lineCfg.targetId) {
      const icon = params.severity === 'warn' ? '⚠️' : '🚨';
      const msgText = `${icon} [${title}]\n${detail}`;
      const pushRes = await sendLinePush(
        [{ type: 'text', text: msgText.slice(0, 1800) }],
        lineCfg.targetId,
        {
          eventId: null,
          eventTitle: title,
          mode: 'push',
          preview: `${title}: ${detail}`.slice(0, 160),
        }
      );
      lineSent = pushRes.ok;
    }
  } catch {
    lineSent = false;
  }

  return { notified: true, lineSent };
}

export async function recordMysqlSyncOutcome(ok: boolean, detailMessage?: string): Promise<void> {
  if (ok) {
    consecutiveMysqlFailures = 0;
    return;
  }
  consecutiveMysqlFailures += 1;
  if (consecutiveMysqlFailures >= MYSQL_FAIL_ALERT_THRESHOLD) {
    await notifyAdminOperationFailure({
      key: 'mysql_sync_consecutive_failure',
      title: 'การซิงค์ฐานข้อมูล MySQL ขัดข้องต่อเนื่อง',
      detail: detailMessage || `ไม่สามารถเชื่อมต่อ MySQL ได้ติดต่อกัน ${consecutiveMysqlFailures} รอบ (ระบบกำลังใช้ข้อมูลสำรองในเครื่องชั่วคราว)`,
      severity: 'error',
    });
  }
}

export function getStartupSecretWarnings(): string[] {
  const missing: string[] = [];
  if (!String(process.env.SESSION_SECRET || '').trim()) missing.push('SESSION_SECRET');
  if (!String(process.env.TOTP_ENCRYPTION_KEY || '').trim()) missing.push('TOTP_ENCRYPTION_KEY');
  if (!String(process.env.API_KEY_ENCRYPTION_SECRET || '').trim()) missing.push('API_KEY_ENCRYPTION_SECRET');
  if (!String(process.env.SMART_UPDATE_SIGNING_SECRET || '').trim()) missing.push('SMART_UPDATE_SIGNING_SECRET');
  return missing;
}
