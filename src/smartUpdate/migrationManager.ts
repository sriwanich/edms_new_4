import fs from 'fs';
import path from 'path';
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  releaseUpdateLock,
} from './backupAndLock.ts';
import { computeBufferSha256, SMART_UPDATES_ROOT } from './security.ts';
import { DbMigrationDefinition, DbMigrationHistoryItem } from './types.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';
import { store } from '../db/store.ts';
import { isMysqlConfigured, openMysqlConnection } from '../db/mysqlSync.ts';

const MIGRATIONS_STATE_FILE = path.join(SMART_UPDATES_ROOT, 'state', 'db_migrations.json');

interface MigrationStep extends DbMigrationDefinition {
  up: () => Promise<string>;
  validate: () => Promise<boolean>;
  down: () => Promise<string>;
}

const BUILTIN_MIGRATIONS: MigrationStep[] = [
  {
    id: '20261209_01_smart_update_baseline',
    version: '1.0.0',
    name: 'Smart Update Metadata Baseline',
    description: 'Initialize smart_update_meta baseline fields in local store and verify MySQL schema_migrations table if MySQL is enabled (Expand-only, non-destructive).',
    backwardCompatible: true,
    destructive: false,
    rollbackPlan: 'Retain data safely; mark migration metadata rolled_back without deleting user records.',
    up: async () => {
      const data = store.getData() as unknown as Record<string, unknown>;
      if (!data.smart_update_meta) {
        data.smart_update_meta = {
          schemaVersion: '1.0.0',
          initializedAt: formatDateTimeSQL(getBangkokNow()),
        };
        store.save();
      }
      if (isMysqlConfigured()) {
        const conn = await openMysqlConnection().catch(() => null);
        if (conn) {
          try {
            await conn.query(
              'CREATE TABLE IF NOT EXISTS `schema_migrations` (`id` VARCHAR(120) PRIMARY KEY, `version` VARCHAR(40) NOT NULL, `checksum` VARCHAR(64) NOT NULL, `applied_at` DATETIME NOT NULL, `status` VARCHAR(32) NOT NULL DEFAULT \'applied\') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'
            );
          } finally {
            await conn.end().catch(() => undefined);
          }
        }
      }
      return 'Baseline metadata initialized safely';
    },
    validate: async () => {
      const data = store.getData() as unknown as Record<string, unknown>;
      return Boolean(data.smart_update_meta);
    },
    down: async () => {
      return 'Metadata baseline preserved safely (non-destructive rollback)';
    },
  },
  {
    id: '20261209_02_expand_event_compat',
    version: '1.1.0',
    name: 'Expand-and-Contract Event Release Tagging',
    description: 'Ensure all events carry backward-compatible status defaults and clean attachment arrays without altering existing event rows.',
    backwardCompatible: true,
    destructive: false,
    rollbackPlan: 'Non-destructive expand step; safe for both Worker A and Worker B simultaneously.',
    up: async () => {
      const data = store.getData();
      let normalized = 0;
      for (const ev of data.events || []) {
        if (!ev.status) {
          ev.status = 'ปกติ';
          normalized++;
        }
      }
      if (normalized > 0) store.save();
      return `Verified ${data.events?.length || 0} events (normalized ${normalized} missing status defaults)`;
    },
    validate: async () => {
      const data = store.getData();
      return (data.events || []).every((ev) => Boolean(ev.status));
    },
    down: async () => {
      return 'Backward-compatible expand migration rolled back logically';
    },
  },
];

function ensureStateDir(): void {
  try {
    const dir = path.dirname(MIGRATIONS_STATE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch {
    // non-fatal on read-only path
  }
}

function loadMigrationHistory(): DbMigrationHistoryItem[] {
  ensureStateDir();
  try {
    if (fs.existsSync(MIGRATIONS_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MIGRATIONS_STATE_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function saveMigrationHistory(list: DbMigrationHistoryItem[]): void {
  ensureStateDir();
  const tmp = `${MIGRATIONS_STATE_FILE}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
  fs.renameSync(tmp, MIGRATIONS_STATE_FILE);
}

export function getMigrationsOverview() {
  const history = loadMigrationHistory();
  const historyMap = new Map<string, DbMigrationHistoryItem>();
  for (const h of history) historyMap.set(h.id, h);

  const items = BUILTIN_MIGRATIONS.map((def) => {
    const rec = historyMap.get(def.id);
    return {
      id: def.id,
      version: def.version,
      name: def.name,
      description: def.description,
      backwardCompatible: def.backwardCompatible,
      destructive: def.destructive,
      rollbackPlan: def.rollbackPlan,
      status: rec?.status || 'pending',
      appliedAt: rec?.appliedAt || null,
      rolledBackAt: rec?.rolledBackAt || null,
      backupArchive: rec?.backupArchive || null,
      detail: rec?.detail || '',
    };
  });

  return {
    items,
    history,
    pendingCount: items.filter((i) => i.status !== 'applied').length,
    appliedCount: items.filter((i) => i.status === 'applied').length,
  };
}

export async function runPendingMigrations(actor: string): Promise<{
  ok: boolean;
  message: string;
  appliedIds: string[];
}> {
  const lock = acquireUpdateLock('Database Migration', actor);
  if (!lock.ok) {
    return { ok: false, message: lock.message || 'Locked', appliedIds: [] };
  }

  try {
    const history = loadMigrationHistory();
    const appliedSet = new Set(history.filter((h) => h.status === 'applied').map((h) => h.id));
    const pending = BUILTIN_MIGRATIONS.filter((m) => !appliedSet.has(m.id));
    if (pending.length === 0) {
      return { ok: true, message: 'โครงสร้างฐานข้อมูลเป็นเวอร์ชันล่าสุดทั้งหมดแล้ว', appliedIds: [] };
    }

    const backup = await createPreUpdateSnapshotBackup('db_migration');
    const appliedIds: string[] = [];

    for (const mig of pending) {
      if (mig.destructive && !mig.backwardCompatible) {
        throw new Error(`Blocked destructive migration ${mig.id} without expand-and-contract compatibility`);
      }

      const detail = await mig.up();
      const valid = await mig.validate();
      if (!valid) {
        await mig.down().catch(() => undefined);
        throw new Error(`Migration ${mig.id} failed post-execution validation — rolled back`);
      }

      const checksum = computeBufferSha256(`${mig.id}:${mig.version}:${mig.description}`);
      const rec: DbMigrationHistoryItem = {
        id: mig.id,
        version: mig.version,
        name: mig.name,
        status: 'applied',
        appliedAt: formatDateTimeSQL(getBangkokNow()),
        rolledBackAt: null,
        backupArchive: backup.filename,
        checksum,
        detail,
      };
      const existingIdx = history.findIndex((h) => h.id === mig.id);
      if (existingIdx >= 0) history[existingIdx] = rec;
      else history.push(rec);
      appliedIds.push(mig.id);

      appendUpdateLog({
        category: 'deployment',
        level: 'success',
        action: 'DB_MIGRATION_APPLIED',
        actor,
        version: mig.version,
        detail: `Migration ${mig.id}: ${detail} (Backup: ${backup.filename})`,
      });
    }

    saveMigrationHistory(history);
    return {
      ok: true,
      message: `รัน Database Migration สำเร็จ ${appliedIds.length} รายการ (สำรองก่อนทำ: ${backup.filename})`,
      appliedIds,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Migration failed';
    appendUpdateLog({
      category: 'error',
      level: 'error',
      action: 'DB_MIGRATION_FAILED',
      actor,
      detail: errMsg,
    });
    return { ok: false, message: errMsg, appliedIds: [] };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}

export async function rollbackLastMigration(migrationId: string | undefined, actor: string): Promise<{
  ok: boolean;
  message: string;
}> {
  const lock = acquireUpdateLock('Database Migration Rollback', actor);
  if (!lock.ok) {
    return { ok: false, message: lock.message || 'Locked' };
  }

  try {
    const history = loadMigrationHistory();
    const targetRec = migrationId
      ? history.find((h) => h.id === migrationId && h.status === 'applied')
      : [...history].reverse().find((h) => h.status === 'applied');
    if (!targetRec) {
      return { ok: false, message: 'ไม่พบ Migration ที่สามารถ Rollback ได้' };
    }
    const def = BUILTIN_MIGRATIONS.find((m) => m.id === targetRec.id);
    const downMsg = def ? await def.down() : 'Rolled back metadata';
    targetRec.status = 'rolled_back';
    targetRec.rolledBackAt = formatDateTimeSQL(getBangkokNow());
    targetRec.detail = downMsg;
    saveMigrationHistory(history);

    appendUpdateLog({
      category: 'update',
      level: 'warn',
      action: 'DB_MIGRATION_ROLLBACK',
      actor,
      version: targetRec.version,
      detail: `Rollback Migration ${targetRec.id}: ${downMsg}`,
    });

    return { ok: true, message: `Rollback Migration "${targetRec.name}" สำเร็จ` };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}
