import fs from 'fs';
import os from 'os';
import path from 'path';
import * as tar from 'tar';
import { openMysqlConnection } from '../db/mysqlSync.ts';
import { getPersistPath, store } from '../db/store.ts';
import {
  BackupLogItem,
  BackupScheduledQueueItem,
  BackupScope,
} from '../types.ts';
import { formatDateTimeSQL, formatYMD, getBangkokNow } from '../utils/thai.ts';
import {
  APP_ROOT,
  getFallbackUploadsDir,
  getPublicUploadsDir,
  invalidateUploadLookupCache,
  uploadsDir,
} from '../utils/uploads.ts';
import { invalidateSystemCacheStatCaches } from '../utils/systemCache.ts';
import {
  getGoogleDriveConfigStatus,
  listGoogleDriveBackups,
  pruneGoogleDriveBackups,
  uploadBackupToGoogleDrive,
} from './googleDriveService.ts';
import { notifyAdminOperationFailure } from './systemHealthAlertService.ts';

export interface BackupManifest {
  version: string;
  app: string;
  createdAt: string;
  scope: BackupScope;
  includeWebCode: boolean;
  includeUploads: boolean;
  includeSqlDump: boolean;
  webFilesCount: number;
  uploadsFilesCount: number;
  sqlFilePath: string | null;
  sqlTablesCount: number;
  sqlRowsCount: number;
  sqlSource: 'mysql' | 'local_store' | 'none';
  excludedNodeJsFiles: string[];
}

export interface SavedBackupArchive {
  filename: string;
  size: number;
  createdAt: string;
  mtimeMs: number;
  manifest: Partial<BackupManifest> | null;
}

export interface TarInspectionResult {
  valid: boolean;
  archiveName: string;
  archiveSize: number;
  isGzipped: boolean;
  hasManifest: boolean;
  manifest: Partial<BackupManifest> | null;
  sqlFiles: Array<{ path: string; size: number }>;
  webFilesCount: number;
  uploadsFilesCount: number;
  totalEntries: number;
  sampleEntries: string[];
  excludedOrSkippedCount: number;
}

export interface RestoreResult {
  ok: boolean;
  message: string;
  restoredWebFiles: number;
  restoredUploadFiles: number;
  executedSqlStatements: number;
  sqlTablesHint: number;
  sqlSource: 'mysql' | 'local_store' | 'none';
  archiveName: string;
  warnings: string[];
}

export const EXCLUDED_NODE_AND_SYSTEM_ITEMS = [
  'node_modules',
  'dist',
  'data/backups',
  'data/tmp',
  'smart-updates/backups',
  'smart-updates/releases',
  'smart-updates/staging',
  'smart-updates/downloads',
  'smart-updates/tmp',
  'smart-updates/cache',
  '.git',
  'tmp',
];

const EXCLUDED_NAMES_SET = new Set([
  'node_modules',
  '.git',
  '.aistudio',
  '.cache',
  '.npm',
  '.pnpm-store',
  '.yarn',
  '.next',
  '.vite',
  '.parcel-cache',
]);

const manifestCache = new Map<string, { sig: string; manifest: Partial<BackupManifest> | null }>();

function tryEnsureDir(dirPath: string, probe = false): boolean {
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
    if (probe) {
      const p = path.join(dirPath, `.write_probe_${process.pid}_${Date.now()}`);
      fs.writeFileSync(p, '');
      fs.unlinkSync(p);
    }
    return true;
  } catch {
    return false;
  }
}

export function getBackupsDir(): string {
  const primary = path.join(APP_ROOT, 'data', 'backups');
  if (tryEnsureDir(primary, true)) return primary;
  const fallback = path.join(os.tmpdir(), 'dpmpry_backups');
  tryEnsureDir(fallback, false);
  return fallback;
}

export function isValidBackupFilename(filename: string): boolean {
  const base = path.basename(String(filename || '').trim());
  if (!base || base !== String(filename || '').trim()) return false;
  return /^[a-zA-Z0-9._-]+\.(tar|tar\.gz|tgz)$/i.test(base);
}

export function resolveSafeBackupArchivePath(filename: string): string | null {
  const raw = String(filename || '').trim();
  if (!isValidBackupFilename(raw)) return null;
  const dir = path.resolve(getBackupsDir());
  const resolved = path.resolve(dir, raw);
  if (!resolved.startsWith(dir + path.sep)) return null;
  return resolved;
}

export function sanitizeBackupArchiveFilename(rawName: string, fallback = 'gdrive_backup.tar'): string {
  const base = path.basename(String(rawName || '').trim()).replace(/[^a-zA-Z0-9._-]/g, '_');
  let clean = base.replace(/^\.+/, '');
  if (!clean) clean = fallback;
  if (!/\.(tar|tar\.gz|tgz)$/i.test(clean)) {
    clean += '.tar';
  }
  return clean.slice(0, 180);
}

function isTempOrExcludedName(name: string): boolean {
  if (!name) return true;
  if (EXCLUDED_NAMES_SET.has(name)) return true;
  if (name.startsWith('.write_probe_')) return true;
  if (name.endsWith('.tmp') || name.includes('.webp_tmp_')) return true;
  return false;
}

const EXCLUDED_WEB_REL_PREFIXES = [
  'dist',
  'data/backups',
  'data/tmp',
  'backups',
  'uploads',
  'public/uploads',
  'smart-updates/backups',
  'smart-updates/releases',
  'smart-updates/staging',
  'smart-updates/downloads',
  'smart-updates/tmp',
  'smart-updates/cache',
  'tmp',
];

function isExcludedArchiveFilename(name: string): boolean {
  return /\.(tar|tar\.gz|tgz|zip)$/i.test(name);
}

function isExcludedWebRelPath(relUnix: string): boolean {
  const clean = relUnix.replace(/^\/+|\/+$/g, '');
  if (!clean) return false;
  for (const prefix of EXCLUDED_WEB_REL_PREFIXES) {
    if (clean === prefix || clean.startsWith(`${prefix}/`)) return true;
  }
  const parts = clean.split('/');
  return parts.some((seg) => isTempOrExcludedName(seg));
}

function copyAppRootForBackup(appRoot: string, destWebDir: string): number {
  if (!fs.existsSync(appRoot)) return 0;
  let copied = 0;
  fs.mkdirSync(destWebDir, { recursive: true });

  const walk = (curSrc: string, relUnixPrefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curSrc, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (isTempOrExcludedName(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;
      const nextRel = relUnixPrefix ? `${relUnixPrefix}/${entry.name}` : entry.name;
      if (isExcludedWebRelPath(nextRel)) continue;

      const sPath = path.join(curSrc, entry.name);
      const dPath = path.join(destWebDir, nextRel);
      if (entry.isDirectory()) {
        fs.mkdirSync(dPath, { recursive: true });
        walk(sPath, nextRel);
      } else if (entry.isFile()) {
        if (isExcludedArchiveFilename(entry.name)) continue;
        fs.mkdirSync(path.dirname(dPath), { recursive: true });
        fs.copyFileSync(sPath, dPath);
        copied++;
      }
    }
  };

  walk(appRoot, '');
  return copied;
}

function copyUploadsForBackup(destUploadsDir: string): number {
  fs.mkdirSync(destUploadsDir, { recursive: true });
  let count = 0;
  const seenRel = new Set<string>();
  const visitedRealDirs = new Set<string>();
  const uploadRoots = Array.from(
    new Set([
      path.resolve(uploadsDir),
      path.resolve(getFallbackUploadsDir()),
      path.resolve(getPublicUploadsDir()),
      path.resolve(path.join(APP_ROOT, 'uploads')),
      path.resolve(path.join(process.cwd(), 'uploads')),
      path.resolve(path.join(APP_ROOT, 'public', 'uploads')),
      path.resolve(path.join(process.cwd(), 'public', 'uploads')),
    ])
  );

  for (const root of uploadRoots) {
    if (!fs.existsSync(root)) continue;
    const walk = (dir: string) => {
      try {
        const realDir = fs.realpathSync(dir);
        if (visitedRealDirs.has(realDir)) return;
        visitedRealDirs.add(realDir);
      } catch {
        return;
      }
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (isTempOrExcludedName(entry.name)) continue;
        const abs = path.join(dir, entry.name);
        let st: fs.Stats;
        try {
          st = fs.statSync(abs);
        } catch {
          continue;
        }
        if (st.isDirectory()) {
          walk(abs);
        } else if (st.isFile()) {
          const rel = path.relative(root, abs).split(path.sep).join('/');
          if (!rel || rel.startsWith('..') || seenRel.has(rel)) continue;
          const target = path.resolve(destUploadsDir, rel);
          if (!target.startsWith(path.resolve(destUploadsDir))) continue;
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(abs, target);
          seenRel.add(rel);
          count++;
        }
      }
    };
    walk(root);
  }
  return count;
}

function escapeSqlIdentifier(ident: string): string {
  return '`' + String(ident).replace(/`/g, '``') + '`';
}

function formatSqlValue(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : 'NULL';
  }
  if (typeof val === 'bigint') {
    return val.toString();
  }
  if (typeof val === 'boolean') {
    return val ? '1' : '0';
  }
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return 'NULL';
    return `'${formatDateTimeSQL(val)}'`;
  }
  if (Buffer.isBuffer(val)) {
    return `X'${val.toString('hex')}'`;
  }
  if (typeof val === 'object') {
    return formatSqlValue(JSON.stringify(val));
  }
  const str = String(val)
    .replace(/\\/g, '\\\\')
    .replace(/\u0000/g, '\\0')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\u001a/g, '\\Z')
    .replace(/'/g, "\\'");
  return `'${str}'`;
}

function buildInsertBatchesSql(
  tableName: string,
  columns: string[],
  rows: Array<Record<string, unknown>>,
  chunkSize = 100
): string {
  if (!rows.length || !columns.length) return '';
  const quotedCols = columns.map(escapeSqlIdentifier).join(', ');
  const parts: string[] = [];
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const valuesSql = slice
      .map((row) => `(${columns.map((c) => formatSqlValue(row[c])).join(', ')})`)
      .join(',\n  ');
    parts.push(`INSERT INTO ${escapeSqlIdentifier(tableName)} (${quotedCols}) VALUES\n  ${valuesSql};`);
  }
  return parts.join('\n') + '\n';
}

export async function generateFullMysqlSqlDump(): Promise<{
  sql: string;
  tablesCount: number;
  rowsCount: number;
  source: 'mysql' | 'local_store';
  warning?: string;
}> {
  const nowStr = formatDateTimeSQL(getBangkokNow());

  if (store.getMysqlStatus().configured) {
    let conn: Awaited<ReturnType<typeof openMysqlConnection>> | null = null;
    try {
      conn = await openMysqlConnection();
      const [dbRows] = await conn.query('SELECT DATABASE() AS db_name');
      const dbName = String((dbRows as Array<{ db_name?: string }>)[0]?.db_name || 'dpmpry_edms');

      const [tableListRaw] = await conn.query('SHOW FULL TABLES');
      const tableEntries = (tableListRaw as Array<Record<string, string>>).map((r) => {
        const vals = Object.values(r);
        return { name: String(vals[0] || ''), type: String(vals[1] || 'BASE TABLE') };
      });

      const baseTables = tableEntries.filter((t) => t.name && t.type.toUpperCase() !== 'VIEW');
      const viewTables = tableEntries.filter((t) => t.name && t.type.toUpperCase() === 'VIEW');

      const chunks: string[] = [
        `-- ============================================================================`,
        `-- EDMS Unified Full MySQL Database Backup (.sql)`,
        `-- Database: ${dbName}`,
        `-- Generated At (Asia/Bangkok): ${nowStr}`,
        `-- Tables: ${baseTables.length}, Views: ${viewTables.length}`,
        `-- ============================================================================`,
        ``,
        `SET NAMES utf8mb4;`,
        `SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';`,
        `SET FOREIGN_KEY_CHECKS = 0;`,
        ``,
      ];

      let totalRows = 0;

      for (const tbl of baseTables) {
        const escapedName = escapeSqlIdentifier(tbl.name);
        const [createRes] = await conn.query(`SHOW CREATE TABLE ${escapedName}`);
        const createRow = (createRes as Array<Record<string, string>>)[0] || {};
        const createSql = createRow['Create Table'] || Object.values(createRow)[1] || '';
        if (!createSql) continue;

        chunks.push(`-- --------------------------------------------------------`);
        chunks.push(`-- Table structure & data for ${escapedName}`);
        chunks.push(`-- --------------------------------------------------------`);
        chunks.push(`DROP TABLE IF EXISTS ${escapedName};`);
        chunks.push(`${createSql};`);
        chunks.push(``);

        const [colsRes] = await conn.query(`SHOW COLUMNS FROM ${escapedName}`);
        const cols = (colsRes as Array<{ Field: string }>).map((c) => c.Field);
        if (cols.length === 0) continue;

        const batchLimit = 400;
        let offset = 0;
        while (true) {
          const [rowsRes] = await conn.query(
            `SELECT * FROM ${escapedName} LIMIT ${batchLimit} OFFSET ${offset}`
          );
          const rows = rowsRes as Array<Record<string, unknown>>;
          if (!rows.length) break;
          chunks.push(buildInsertBatchesSql(tbl.name, cols, rows, 80));
          totalRows += rows.length;
          if (rows.length < batchLimit) break;
          offset += batchLimit;
        }
        chunks.push(``);
      }

      for (const vw of viewTables) {
        const escapedName = escapeSqlIdentifier(vw.name);
        try {
          const [createRes] = await conn.query(`SHOW CREATE VIEW ${escapedName}`);
          const createRow = (createRes as Array<Record<string, string>>)[0] || {};
          const createSql = createRow['Create View'] || Object.values(createRow)[1] || '';
          if (createSql) {
            chunks.push(`DROP VIEW IF EXISTS ${escapedName};`);
            chunks.push(`${createSql};`);
            chunks.push(``);
          }
        } catch {
          // ignore view errors
        }
      }

      chunks.push(`SET FOREIGN_KEY_CHECKS = 1;`);
      chunks.push(`-- End of MySQL backup`);

      return {
        sql: chunks.join('\n'),
        tablesCount: baseTables.length,
        rowsCount: totalRows,
        source: 'mysql',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const localDump = generateSqlDumpFromLocalStore(nowStr, `Fallback from MySQL error: ${msg}`);
      return {
        ...localDump,
        warning: `ไม่สามารถเชื่อมต่อ MySQL ได้ (${msg}) — ส่งออกไฟล์ .sql จาก Local Store แทน`,
      };
    } finally {
      if (conn) {
        await conn.end().catch(() => {});
      }
    }
  }

  return generateSqlDumpFromLocalStore(nowStr);
}

function generateSqlDumpFromLocalStore(
  nowStr: string,
  note = 'Generated from Local Store (schedule_store.json)'
): {
  sql: string;
  tablesCount: number;
  rowsCount: number;
  source: 'local_store';
} {
  const data = store.getData();
  let tablesCount = 0;
  let rowsCount = 0;

  const chunks: string[] = [
    `-- ============================================================================`,
    `-- DPMPRY Schedule Complete SQL Backup (${note})`,
    `-- Generated At (Asia/Bangkok): ${nowStr}`,
    `-- ============================================================================`,
    ``,
    `SET NAMES utf8mb4;`,
    `SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';`,
    `SET FOREIGN_KEY_CHECKS = 0;`,
    ``,
  ];

  const emitTable = (
    name: string,
    ddl: string,
    cols: string[],
    rows: Array<Record<string, unknown>>
  ) => {
    tablesCount++;
    chunks.push(`-- Table: ${name} (${rows.length} rows)`);
    chunks.push(`DROP TABLE IF EXISTS ${escapeSqlIdentifier(name)};`);
    chunks.push(ddl);
    if (rows.length > 0) {
      chunks.push(buildInsertBatchesSql(name, cols, rows, 80));
      rowsCount += rows.length;
    }
    chunks.push(``);
  };

  emitTable(
    'users',
    `CREATE TABLE IF NOT EXISTS \`users\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`username\` VARCHAR(100) NOT NULL,
  \`password\` VARCHAR(255) NOT NULL,
  \`first_name\` VARCHAR(120) NOT NULL DEFAULT '',
  \`last_name\` VARCHAR(120) NOT NULL DEFAULT '',
  \`email\` VARCHAR(180) NOT NULL DEFAULT '',
  \`position\` VARCHAR(255) NULL DEFAULT NULL,
  \`department\` VARCHAR(255) NULL DEFAULT NULL,
  \`ceremonial_team\` VARCHAR(255) NULL DEFAULT NULL,
  \`profile_image\` LONGTEXT NULL,
  \`person_id\` INT(11) NULL DEFAULT NULL,
  \`role\` ENUM('admin','editor','user') NOT NULL DEFAULT 'user',
  \`report_compact_only\` TINYINT(1) NOT NULL DEFAULT 0,
  \`remember_token\` VARCHAR(255) NULL DEFAULT NULL,
  \`remember_token_expires\` DATETIME NULL DEFAULT NULL,
  \`reset_token\` VARCHAR(255) NULL DEFAULT NULL,
  \`created_at\` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_username\` (\`username\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    [
      'id',
      'username',
      'password',
      'first_name',
      'last_name',
      'email',
      'position',
      'department',
      'ceremonial_team',
      'profile_image',
      'person_id',
      'role',
      'report_compact_only',
      'remember_token',
      'remember_token_expires',
      'reset_token',
      'created_at',
    ],
    (data.users || []).map((u) => ({
      id: u.id,
      username: u.username,
      password: u.password,
      first_name: u.first_name || '',
      last_name: u.last_name || '',
      email: u.email || '',
      position: u.position || null,
      department: u.department || null,
      ceremonial_team: u.ceremonial_team || null,
      profile_image: u.profile_image || u.avatar || null,
      person_id: u.person_id ?? null,
      role: u.role || 'user',
      report_compact_only: u.report_compact_only ? 1 : 0,
      remember_token: u.remember_token || null,
      remember_token_expires: u.remember_token_expires || null,
      reset_token: u.reset_token || null,
      created_at: u.created_at || nowStr,
    }))
  );

  const emitOptionTable = (
    tbl: string,
    colName: string,
    items: Array<{ id: number; name?: string; Name?: string }>
  ) => {
    emitTable(
      tbl,
      `CREATE TABLE IF NOT EXISTS ${escapeSqlIdentifier(tbl)} (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  ${escapeSqlIdentifier(colName)} VARCHAR(255) NOT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      ['id', colName],
      items.map((x) => ({ id: x.id, [colName]: x.name ?? x.Name ?? '' }))
    );
  };

  emitOptionTable('department_options', 'name', data.department_options || []);
  emitOptionTable('chairman_options', 'name', data.chairman_options || []);
  emitOptionTable('dress_options', 'name', data.dress_options || []);
  emitOptionTable('position_options', 'name', data.position_options || []);
  emitOptionTable('group_options', 'group_name', data.group_options || []);
  emitOptionTable('observance_options', 'Name', data.observance_options || []);

  emitTable(
    'event_categories',
    `CREATE TABLE IF NOT EXISTS \`event_categories\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`name\` VARCHAR(150) NOT NULL,
  \`color\` VARCHAR(32) NOT NULL DEFAULT '#1e6fd9',
  \`icon\` VARCHAR(80) NOT NULL DEFAULT 'bi-calendar-event',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'name', 'color', 'icon'],
    (data.event_categories || []).map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color || '#1e6fd9',
      icon: c.icon || 'bi-calendar-event',
    }))
  );

  emitTable(
    'responsible_persons',
    `CREATE TABLE IF NOT EXISTS \`responsible_persons\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`name\` VARCHAR(255) NOT NULL,
  \`first_name\` VARCHAR(150) NULL DEFAULT NULL,
  \`last_name\` VARCHAR(150) NULL DEFAULT NULL,
  \`full_name\` VARCHAR(255) NULL DEFAULT NULL,
  \`nickname\` VARCHAR(120) NULL DEFAULT NULL,
  \`position\` VARCHAR(255) NULL DEFAULT NULL,
  \`acting_position\` VARCHAR(255) NULL DEFAULT NULL,
  \`acting_group\` INT(11) NULL DEFAULT NULL,
  \`is_transferred\` TINYINT(1) NOT NULL DEFAULT 0,
  \`transfer_date\` DATE NULL DEFAULT NULL,
  \`transfer_location\` VARCHAR(255) NULL DEFAULT NULL,
  \`transfer_note\` TEXT NULL,
  \`transfer_file_name\` VARCHAR(255) NULL DEFAULT NULL,
  \`email\` VARCHAR(180) NULL DEFAULT '',
  \`phone\` VARCHAR(50) NULL DEFAULT NULL,
  \`profile_image\` LONGTEXT NULL,
  \`line_target_id\` VARCHAR(255) NULL DEFAULT NULL,
  \`observance\` VARCHAR(120) NULL DEFAULT '',
  \`status_category\` ENUM('normal','leave','travel') NOT NULL DEFAULT 'normal',
  \`leave_type\` VARCHAR(120) NULL DEFAULT NULL,
  \`location\` VARCHAR(255) NULL DEFAULT NULL,
  \`start_datetime\` DATETIME NULL DEFAULT NULL,
  \`end_datetime\` DATETIME NULL DEFAULT NULL,
  \`details\` TEXT NULL,
  \`is_office_staff\` TINYINT(1) NOT NULL DEFAULT 1,
  \`group\` INT(11) NOT NULL DEFAULT 1,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    [
      'id',
      'name',
      'first_name',
      'last_name',
      'full_name',
      'nickname',
      'position',
      'acting_position',
      'acting_group',
      'is_transferred',
      'transfer_date',
      'transfer_location',
      'transfer_note',
      'transfer_file_name',
      'email',
      'phone',
      'profile_image',
      'line_target_id',
      'observance',
      'status_category',
      'leave_type',
      'location',
      'start_datetime',
      'end_datetime',
      'details',
      'is_office_staff',
      'group',
    ],
    (data.responsible_persons || []).map((p) => {
      const firstName = p.first_name ? String(p.first_name).trim() : null;
      const lastName = p.last_name ? String(p.last_name).trim() : null;
      const fullName = [firstName, lastName].filter(Boolean).join(' ').trim() || (p.full_name ? String(p.full_name).trim() : null);
      return {
      id: p.id,
      name: p.name,
      first_name: firstName,
      last_name: lastName,
      full_name: fullName,
      nickname: p.nickname ? String(p.nickname).trim() : null,
      position: p.position || null,
      acting_position: p.acting_position || null,
      acting_group: p.acting_group ?? null,
      is_transferred: p.is_transferred ? 1 : 0,
      transfer_date: p.transfer_date || null,
      transfer_location: p.transfer_location || null,
      transfer_note: p.transfer_note || null,
      transfer_file_name: p.transfer_file_name || null,
      email: p.email || '',
      phone: p.phone || null,
      profile_image: p.profile_image || p.avatar || null,
      line_target_id: p.line_target_id || null,
      observance: p.observance || '',
      status_category: p.status_category || 'normal',
      leave_type: p.leave_type || null,
      location: p.location || null,
      start_datetime: p.start_datetime || null,
      end_datetime: p.end_datetime || null,
      details: p.details || null,
      is_office_staff: p.is_office_staff ?? 1,
      group: p.group ?? 1,
    };
    })
  );

  emitTable(
    'person_leaves',
    `CREATE TABLE IF NOT EXISTS \`person_leaves\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`person_id\` INT(11) NOT NULL,
  \`leave_type\` VARCHAR(120) NOT NULL,
  \`location\` VARCHAR(255) NULL DEFAULT NULL,
  \`start_datetime\` DATETIME NOT NULL,
  \`end_datetime\` DATETIME NOT NULL,
  \`details\` TEXT NULL,
  \`created_by\` VARCHAR(100) NULL DEFAULT NULL,
  \`created_at\` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'person_id', 'leave_type', 'location', 'start_datetime', 'end_datetime', 'details', 'created_by', 'created_at'],
    (data.person_leaves || []).map((l) => ({
      id: l.id,
      person_id: l.person_id,
      leave_type: l.leave_type,
      location: l.location || null,
      start_datetime: l.start_datetime,
      end_datetime: l.end_datetime,
      details: l.details || null,
      created_by: l.created_by || null,
      created_at: l.created_at || nowStr,
    }))
  );

  emitTable(
    'official_travels',
    `CREATE TABLE IF NOT EXISTS \`official_travels\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`travel_type\` VARCHAR(120) NOT NULL,
  \`location\` VARCHAR(255) NULL DEFAULT NULL,
  \`start_datetime\` DATETIME NOT NULL,
  \`end_datetime\` DATETIME NOT NULL,
  \`details\` TEXT NULL,
  \`source_event_id\` INT(11) NULL DEFAULT NULL,
  \`created_by\` VARCHAR(100) NULL DEFAULT NULL,
  \`created_at\` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  INDEX \`idx_official_travels_source_event\` (\`source_event_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'travel_type', 'location', 'start_datetime', 'end_datetime', 'details', 'source_event_id', 'created_by', 'created_at'],
    (data.person_travels || []).map((t) => ({
      id: t.id,
      travel_type: t.leave_type,
      location: t.location || null,
      start_datetime: t.start_datetime,
      end_datetime: t.end_datetime,
      details: t.details || null,
      source_event_id: t.source_event_id ?? null,
      created_by: t.created_by || null,
      created_at: t.created_at || nowStr,
    }))
  );

  emitTable(
    'ceremonial_teams',
    `CREATE TABLE IF NOT EXISTS \`ceremonial_teams\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`name\` VARCHAR(255) NOT NULL,
  \`description\` VARCHAR(500) NULL DEFAULT NULL,
  \`leader_id\` INT(11) NULL DEFAULT NULL,
  \`member_ids\` TEXT NULL,
  \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
  \`sort_order\` INT(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'name', 'description', 'leader_id', 'member_ids', 'is_active', 'sort_order'],
    (data.ceremonial_teams || []).map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description || null,
      leader_id: t.leader_id ?? null,
      member_ids: JSON.stringify(t.member_ids || []),
      is_active: t.is_active !== false ? 1 : 0,
      sort_order: t.sort_order ?? 0,
    }))
  );

  emitTable(
    'events',
    `CREATE TABLE IF NOT EXISTS \`events\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`title\` VARCHAR(500) NOT NULL,
  \`date\` DATE NULL DEFAULT NULL,
  \`time_from\` VARCHAR(16) NULL DEFAULT NULL,
  \`time_to\` VARCHAR(16) NULL DEFAULT NULL,
  \`location\` VARCHAR(500) NULL DEFAULT '',
  \`description\` TEXT NULL,
  \`Dress\` VARCHAR(255) NULL DEFAULT '',
  \`department\` VARCHAR(255) NULL DEFAULT '',
  \`file_name\` VARCHAR(500) NULL DEFAULT NULL,
  \`file_names\` LONGTEXT NULL,
  \`file_size\` INT(11) NULL DEFAULT NULL,
  \`file_sizes\` LONGTEXT NULL,
  \`chairman\` VARCHAR(255) NULL DEFAULT '',
  \`coordinator_name\` VARCHAR(255) NULL DEFAULT '',
  \`coordinator_phone\` VARCHAR(100) NULL DEFAULT '',
  \`attendees\` TEXT NULL,
  \`category_id\` INT(11) NULL DEFAULT NULL,
  \`status\` VARCHAR(32) NOT NULL DEFAULT 'ปกติ',
  \`is_private\` TINYINT(1) NOT NULL DEFAULT 0,
  \`original_event_id\` INT(11) NULL DEFAULT NULL,
  \`postpone_date\` DATE NULL DEFAULT NULL,
  \`postpone_time_from\` VARCHAR(16) NULL DEFAULT NULL,
  \`postpone_time_to\` VARCHAR(16) NULL DEFAULT NULL,
  \`postpone_file_name\` VARCHAR(500) NULL DEFAULT NULL,
  \`postpone_location\` VARCHAR(500) NULL DEFAULT NULL,
  \`postpone_description\` TEXT NULL,
  \`postpone_chairman\` VARCHAR(255) NULL DEFAULT NULL,
  \`cancel_reason\` TEXT NULL,
  \`cancel_file_name\` VARCHAR(500) NULL DEFAULT NULL,
  \`cancelled_by\` VARCHAR(120) NULL DEFAULT NULL,
  \`cancelled_at\` DATETIME NULL DEFAULT NULL,
  \`created_by\` VARCHAR(120) NULL DEFAULT '',
  \`updated_by\` VARCHAR(120) NULL DEFAULT NULL,
  \`updated\` DATETIME NULL DEFAULT NULL,
  \`created_at\` DATETIME NULL DEFAULT NULL,
  \`notified\` TINYINT(1) NOT NULL DEFAULT 0,
  \`notified_1hour\` TINYINT(1) NOT NULL DEFAULT 0,
  \`notified_tomorrow\` TINYINT(1) NOT NULL DEFAULT 0,
  \`google_calendar_event_id\` VARCHAR(255) NULL DEFAULT NULL,
  \`synced\` TINYINT(1) NOT NULL DEFAULT 0,
  \`is_deleted\` TINYINT(1) NOT NULL DEFAULT 0,
  \`deleted_at\` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    [
      'id',
      'title',
      'date',
      'time_from',
      'time_to',
      'location',
      'description',
      'Dress',
      'department',
      'file_name',
      'file_names',
      'file_size',
      'file_sizes',
      'chairman',
      'coordinator_name',
      'coordinator_phone',
      'attendees',
      'category_id',
      'status',
      'is_private',
      'original_event_id',
      'postpone_date',
      'postpone_time_from',
      'postpone_time_to',
      'postpone_file_name',
      'postpone_location',
      'postpone_description',
      'postpone_chairman',
      'cancel_reason',
      'cancel_file_name',
      'cancelled_by',
      'cancelled_at',
      'created_by',
      'updated_by',
      'updated',
      'created_at',
      'notified',
      'notified_1hour',
      'notified_tomorrow',
      'google_calendar_event_id',
      'synced',
      'is_deleted',
      'deleted_at',
    ],
    (data.events || []).map((ev) => ({
      id: ev.id,
      title: ev.title,
      date: ev.date || null,
      time_from: ev.time_from || null,
      time_to: ev.time_to || null,
      location: ev.location || '',
      description: ev.description || '',
      Dress: ev.Dress || '',
      department: ev.department || '',
      file_name: ev.file_name || null,
      file_names: Array.isArray(ev.file_names) && ev.file_names.length > 0
        ? JSON.stringify(ev.file_names)
        : (ev.file_name ? JSON.stringify([ev.file_name]) : null),
      file_size: ev.file_size ?? null,
      file_sizes: Array.isArray(ev.file_sizes) && ev.file_sizes.length > 0
        ? JSON.stringify(ev.file_sizes)
        : (ev.file_size !== null && ev.file_size !== undefined ? JSON.stringify([ev.file_size]) : null),
      chairman: ev.chairman || '',
      coordinator_name: ev.coordinator_name || '',
      coordinator_phone: ev.coordinator_phone || '',
      attendees: ev.attendees || '',
      category_id: ev.category_id ?? null,
      status: ev.status || 'ปกติ',
      is_private: ev.is_private ? 1 : 0,
      original_event_id: ev.original_event_id ?? null,
      postpone_date: ev.postpone_date || null,
      postpone_time_from: ev.postpone_time_from || null,
      postpone_time_to: ev.postpone_time_to || null,
      postpone_file_name: ev.postpone_file_name || null,
      postpone_location: ev.postpone_location || null,
      postpone_description: ev.postpone_description || null,
      postpone_chairman: ev.postpone_chairman || null,
      cancel_reason: ev.cancel_reason || null,
      cancel_file_name: ev.cancel_file_name || null,
      cancelled_by: ev.cancelled_by || null,
      cancelled_at: ev.cancelled_at || null,
      created_by: ev.created_by || '',
      updated_by: ev.updated_by || null,
      updated: ev.updated || null,
      created_at: ev.created_at || null,
      notified: ev.notified ? 1 : 0,
      notified_1hour: ev.notified_1hour ? 1 : 0,
      notified_tomorrow: ev.notified_tomorrow ? 1 : 0,
      google_calendar_event_id: ev.google_calendar_event_id || null,
      synced: ev.synced ? 1 : 0,
      is_deleted: ev.is_deleted ? 1 : 0,
      deleted_at: ev.deleted_at || null,
    }))
  );

  emitTable(
    'changelog',
    `CREATE TABLE IF NOT EXISTS \`changelog\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`version\` VARCHAR(64) NOT NULL,
  \`release_date\` DATE NOT NULL,
  \`changes\` LONGTEXT NOT NULL,
  \`change_type\` VARCHAR(32) NOT NULL DEFAULT 'added',
  \`author\` VARCHAR(120) NOT NULL DEFAULT '',
  \`created_at\` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'version', 'release_date', 'changes', 'change_type', 'author', 'created_at'],
    (data.changelog || []).map((c) => ({
      id: c.id,
      version: c.version,
      release_date: c.release_date,
      changes: c.changes,
      change_type: c.change_type || 'added',
      author: c.author || '',
      created_at: c.created_at || nowStr,
    }))
  );

  emitTable(
    'push_subscriptions',
    `CREATE TABLE IF NOT EXISTS \`push_subscriptions\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`endpoint\` TEXT NOT NULL,
  \`p256dh\` VARCHAR(512) NOT NULL,
  \`auth\` VARCHAR(255) NOT NULL,
  \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
  \`created_at\` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'endpoint', 'p256dh', 'auth', 'is_active', 'created_at'],
    (data.push_subscriptions || []).map((p) => ({
      id: p.id,
      endpoint: p.endpoint,
      p256dh: p.p256dh,
      auth: p.auth,
      is_active: p.is_active ? 1 : 0,
      created_at: p.created_at || nowStr,
    }))
  );

  emitTable(
    'line_schedules',
    `CREATE TABLE IF NOT EXISTS \`line_schedules\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`name\` VARCHAR(255) NOT NULL,
  \`scope\` ENUM('today','tomorrow','both','week') NOT NULL DEFAULT 'today',
  \`frequency\` ENUM('daily','weekdays','weekends') NOT NULL DEFAULT 'daily',
  \`time\` CHAR(5) NOT NULL DEFAULT '08:00',
  \`target_id\` VARCHAR(255) NULL DEFAULT '',
  \`description\` TEXT NULL,
  \`enabled\` TINYINT(1) NOT NULL DEFAULT 1,
  \`last_run_at\` VARCHAR(30) NULL DEFAULT NULL,
  \`last_run_status\` VARCHAR(255) NULL DEFAULT NULL,
  \`created_at\` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'name', 'scope', 'frequency', 'time', 'target_id', 'description', 'enabled', 'last_run_at', 'last_run_status', 'created_at'],
    (data.line_schedules || []).map((q) => ({
      id: q.id,
      name: q.name,
      scope: q.scope,
      frequency: q.frequency,
      time: q.time,
      target_id: q.target_id || '',
      description: q.description || null,
      enabled: q.enabled ? 1 : 0,
      last_run_at: q.last_run_at || null,
      last_run_status: q.last_run_status || null,
      created_at: q.created_at || nowStr,
    }))
  );

  emitTable(
    'line_flex_config',
    `CREATE TABLE IF NOT EXISTS \`line_flex_config\` (
  \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  \`config_json\` LONGTEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'config_json'],
    [{ id: 1, config_json: JSON.stringify(data.line_flex_config || {}) }]
  );

  emitTable(
    'line_reply_config',
    `CREATE TABLE IF NOT EXISTS \`line_reply_config\` (
  \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  \`config_json\` LONGTEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'config_json'],
    [{ id: 1, config_json: JSON.stringify(data.line_reply_config || {}) }]
  );

  emitTable(
    'integration_settings',
    `CREATE TABLE IF NOT EXISTS \`integration_settings\` (
  \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
  \`settings_json\` LONGTEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'settings_json'],
    [{ id: 1, settings_json: JSON.stringify(data.integration_settings || {}) }]
  );

  emitTable(
    'line_logs',
    `CREATE TABLE IF NOT EXISTS \`line_logs\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`event_id\` INT(11) NULL DEFAULT NULL,
  \`event_title\` VARCHAR(500) NOT NULL DEFAULT '',
  \`mode\` VARCHAR(32) NOT NULL DEFAULT 'daily',
  \`target_id\` VARCHAR(255) NOT NULL DEFAULT '',
  \`status\` VARCHAR(32) NOT NULL DEFAULT 'sent',
  \`message_preview\` TEXT NULL,
  \`detail\` TEXT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'event_id', 'event_title', 'mode', 'target_id', 'status', 'message_preview', 'detail', 'created_at'],
    (data.line_logs || []).map((l) => ({
      id: l.id,
      event_id: l.event_id ?? null,
      event_title: l.event_title || '',
      mode: l.mode || 'daily',
      target_id: l.target_id || '',
      status: l.status || 'sent',
      message_preview: l.message_preview || null,
      detail: l.detail || null,
      created_at: l.created_at || nowStr,
    }))
  );

  emitTable(
    'line_discovered_targets',
    `CREATE TABLE IF NOT EXISTS \`line_discovered_targets\` (
  \`target_id\` VARCHAR(128) NOT NULL,
  \`source_type\` VARCHAR(24) NOT NULL DEFAULT 'user',
  \`display_name\` VARCHAR(255) NOT NULL DEFAULT '',
  \`last_event_type\` VARCHAR(64) NOT NULL DEFAULT 'webhook',
  \`last_seen_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`event_count\` INT(11) NOT NULL DEFAULT 1,
  PRIMARY KEY (\`target_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['target_id', 'source_type', 'display_name', 'last_event_type', 'last_seen_at', 'event_count'],
    (data.line_discovered_targets || []).map((t) => ({
      target_id: t.target_id,
      source_type: t.source_type || 'user',
      display_name: t.display_name || '',
      last_event_type: t.last_event_type || 'webhook',
      last_seen_at: t.last_seen_at || nowStr,
      event_count: t.event_count ?? 1,
    }))
  );

  emitTable(
    'sync_activity_logs',
    `CREATE TABLE IF NOT EXISTS \`sync_activity_logs\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`channel\` VARCHAR(32) NOT NULL DEFAULT 'mysql',
  \`operation\` VARCHAR(32) NOT NULL DEFAULT 'sync',
  \`status\` VARCHAR(32) NOT NULL DEFAULT 'success',
  \`entity_type\` VARCHAR(32) NOT NULL DEFAULT 'event',
  \`entity_id\` VARCHAR(64) NULL DEFAULT NULL,
  \`title\` VARCHAR(500) NOT NULL DEFAULT '',
  \`detail\` TEXT NULL,
  \`google_event_id\` VARCHAR(255) NULL DEFAULT NULL,
  \`actor_name\` VARCHAR(255) NULL DEFAULT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'channel', 'operation', 'status', 'entity_type', 'entity_id', 'title', 'detail', 'google_event_id', 'actor_name', 'created_at'],
    (data.sync_activity_logs || []).map((s) => ({
      id: s.id,
      channel: s.channel,
      operation: s.operation,
      status: s.status,
      entity_type: s.entity_type,
      entity_id: s.entity_id ?? null,
      title: s.title,
      detail: s.detail || null,
      google_event_id: s.google_event_id || null,
      actor_name: s.actor_name || null,
      created_at: s.created_at || nowStr,
    }))
  );

  emitTable(
    'audit_logs',
    `CREATE TABLE IF NOT EXISTS \`audit_logs\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`username\` VARCHAR(120) NOT NULL DEFAULT '',
  \`actor_name\` VARCHAR(255) NOT NULL DEFAULT '',
  \`action\` VARCHAR(100) NOT NULL DEFAULT '',
  \`target_type\` VARCHAR(64) NOT NULL DEFAULT '',
  \`target_id\` VARCHAR(64) NULL DEFAULT NULL,
  \`detail\` TEXT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'username', 'actor_name', 'action', 'target_type', 'target_id', 'detail', 'created_at'],
    (data.audit_logs || []).map((a) => ({
      id: a.id,
      username: a.username || '',
      actor_name: a.actor_name || '',
      action: a.action || '',
      target_type: a.target_type || '',
      target_id: a.target_id !== null && a.target_id !== undefined ? String(a.target_id) : null,
      detail: a.detail || null,
      created_at: a.created_at || nowStr,
    }))
  );

  emitTable(
    'backup_schedules',
    `CREATE TABLE IF NOT EXISTS \`backup_schedules\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`name\` VARCHAR(255) NOT NULL,
  \`scope\` ENUM('full','database_only','web_only') NOT NULL DEFAULT 'full',
  \`frequency\` ENUM('daily','weekdays','weekends','weekly') NOT NULL DEFAULT 'daily',
  \`weekday\` TINYINT(1) NOT NULL DEFAULT 0,
  \`time\` CHAR(5) NOT NULL DEFAULT '02:00',
  \`retention_count\` INT(11) NOT NULL DEFAULT 7,
  \`description\` TEXT NULL,
  \`enabled\` TINYINT(1) NOT NULL DEFAULT 1,
  \`last_run_at\` VARCHAR(30) NULL DEFAULT NULL,
  \`last_run_status\` VARCHAR(255) NULL DEFAULT NULL,
  \`last_archive_name\` VARCHAR(255) NULL DEFAULT NULL,
  \`created_at\` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'name', 'scope', 'frequency', 'weekday', 'time', 'retention_count', 'description', 'enabled', 'last_run_at', 'last_run_status', 'last_archive_name', 'created_at'],
    (data.backup_schedules || []).map((q) => ({
      id: q.id,
      name: q.name,
      scope: q.scope || 'full',
      frequency: q.frequency || 'daily',
      weekday: q.weekday ?? 0,
      time: q.time || '02:00',
      retention_count: q.retention_count || 7,
      description: q.description || null,
      enabled: q.enabled ? 1 : 0,
      last_run_at: q.last_run_at || null,
      last_run_status: q.last_run_status || null,
      last_archive_name: q.last_archive_name || null,
      created_at: q.created_at || nowStr,
    }))
  );

  emitTable(
    'backup_logs',
    `CREATE TABLE IF NOT EXISTS \`backup_logs\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`operation\` ENUM('backup','restore') NOT NULL DEFAULT 'backup',
  \`trigger_type\` ENUM('manual','scheduled') NOT NULL DEFAULT 'manual',
  \`status\` ENUM('success','failed') NOT NULL DEFAULT 'success',
  \`archive_name\` VARCHAR(255) NOT NULL DEFAULT '',
  \`archive_size\` BIGINT(20) NOT NULL DEFAULT 0,
  \`web_files_count\` INT(11) NOT NULL DEFAULT 0,
  \`sql_tables_count\` INT(11) NOT NULL DEFAULT 0,
  \`sql_source\` VARCHAR(32) NOT NULL DEFAULT 'mysql',
  \`actor_name\` VARCHAR(255) NULL DEFAULT NULL,
  \`detail\` TEXT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'operation', 'trigger_type', 'status', 'archive_name', 'archive_size', 'web_files_count', 'sql_tables_count', 'sql_source', 'actor_name', 'detail', 'created_at'],
    (data.backup_logs || []).map((b) => ({
      id: b.id,
      operation: b.operation || 'backup',
      trigger_type: b.trigger || 'manual',
      status: b.status || 'success',
      archive_name: b.archive_name || '',
      archive_size: b.archive_size || 0,
      web_files_count: b.web_files_count || 0,
      sql_tables_count: b.sql_tables_count || 0,
      sql_source: b.sql_source || 'local_store',
      actor_name: b.actor_name || null,
      detail: b.detail || null,
      created_at: b.created_at || nowStr,
    }))
  );

  emitTable(
    'server_file_maintenance_logs',
    `CREATE TABLE IF NOT EXISTS \`server_file_maintenance_logs\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`action_type\` ENUM('scan','deduplicate','delete_unused') NOT NULL DEFAULT 'scan',
  \`scope\` VARCHAR(32) NOT NULL DEFAULT 'uploads',
  \`scanned_files\` INT(11) NOT NULL DEFAULT 0,
  \`duplicate_groups\` INT(11) NOT NULL DEFAULT 0,
  \`duplicate_extra_files\` INT(11) NOT NULL DEFAULT 0,
  \`unused_uploads\` INT(11) NOT NULL DEFAULT 0,
  \`deleted_count\` INT(11) NOT NULL DEFAULT 0,
  \`reclaimed_bytes\` BIGINT(20) NOT NULL DEFAULT 0,
  \`relinked_refs\` INT(11) NOT NULL DEFAULT 0,
  \`actor_username\` VARCHAR(120) NULL DEFAULT NULL,
  \`actor_name\` VARCHAR(255) NULL DEFAULT NULL,
  \`detail\` TEXT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'action_type', 'scope', 'scanned_files', 'duplicate_groups', 'duplicate_extra_files', 'unused_uploads', 'deleted_count', 'reclaimed_bytes', 'relinked_refs', 'actor_username', 'actor_name', 'detail', 'created_at'],
    (data.server_file_maintenance_logs || []).map((m) => ({
      id: m.id,
      action_type: m.action_type || 'scan',
      scope: m.scope || 'uploads',
      scanned_files: m.scanned_files || 0,
      duplicate_groups: m.duplicate_groups || 0,
      duplicate_extra_files: m.duplicate_extra_files || 0,
      unused_uploads: m.unused_uploads || 0,
      deleted_count: m.deleted_count || 0,
      reclaimed_bytes: m.reclaimed_bytes || 0,
      relinked_refs: m.relinked_refs || 0,
      actor_username: m.actor_username || null,
      actor_name: m.actor_name || null,
      detail: m.detail || null,
      created_at: m.created_at || nowStr,
    }))
  );

  const appSettingRows: Array<{ config_key: string; config_json: string }> = [
    { config_key: 'role_permissions', config_json: JSON.stringify(data.role_permissions || {}) },
    { config_key: 'system_settings', config_json: JSON.stringify(data.system_settings || {}) },
    { config_key: 'backup_settings', config_json: JSON.stringify(data.backup_settings || {}) },
    { config_key: 'dismissed_app_versions', config_json: JSON.stringify(data.dismissed_app_versions || []) },
    ...(data.fail2ban_state ? [{ config_key: 'fail2ban_state', config_json: JSON.stringify(data.fail2ban_state) }] : []),
    ...(data.github_sync_config ? [{ config_key: 'github_sync_config', config_json: JSON.stringify(data.github_sync_config) }] : []),
    ...(data.user_manual ? [{ config_key: 'user_manual', config_json: JSON.stringify(data.user_manual) }] : []),
    ...(data.last_tomorrow_digest_date ? [{ config_key: 'webpush_tomorrow_digest_date', config_json: JSON.stringify(data.last_tomorrow_digest_date) }] : []),
  ];
  emitTable(
    'app_settings',
    `CREATE TABLE IF NOT EXISTS \`app_settings\` (
  \`config_key\` VARCHAR(100) NOT NULL,
  \`config_json\` LONGTEXT NOT NULL,
  PRIMARY KEY (\`config_key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['config_key', 'config_json'],
    appSettingRows
  );

  if (data.legal_documents) {
    const allDocsList = [data.legal_documents.privacy, data.legal_documents.terms, data.legal_documents.cookie].filter(
      (d): d is NonNullable<typeof d> => Boolean(d)
    );
    const legalRows = allDocsList.map((doc) => ({
      doc_key: doc.type,
      title: doc.title,
      subtitle: doc.subtitle || '',
      version: doc.version || '1.0',
      effective_date: doc.effective_date || nowStr.slice(0, 10),
      summary: doc.summary || '',
      contact_org: doc.contact_org || '',
      contact_email: doc.contact_email || '',
      contact_phone: doc.contact_phone || '',
      contact_address: doc.contact_address || '',
      sections_json: JSON.stringify(doc.sections || []),
      updated_by: doc.updated_by || 'system',
      updated_at: doc.updated_at || nowStr,
    }));
    emitTable(
      'legal_documents',
      `CREATE TABLE IF NOT EXISTS \`legal_documents\` (
  \`doc_key\` VARCHAR(32) NOT NULL,
  \`title\` VARCHAR(255) NOT NULL,
  \`subtitle\` VARCHAR(255) NULL DEFAULT NULL,
  \`version\` VARCHAR(32) NOT NULL DEFAULT '1.0',
  \`effective_date\` VARCHAR(20) NOT NULL,
  \`summary\` TEXT NULL,
  \`contact_org\` VARCHAR(255) NULL DEFAULT NULL,
  \`contact_email\` VARCHAR(255) NULL DEFAULT NULL,
  \`contact_phone\` VARCHAR(120) NULL DEFAULT NULL,
  \`contact_address\` VARCHAR(500) NULL DEFAULT NULL,
  \`sections_json\` LONGTEXT NOT NULL,
  \`updated_by\` VARCHAR(150) NULL DEFAULT NULL,
  \`updated_at\` VARCHAR(30) NULL DEFAULT NULL,
  PRIMARY KEY (\`doc_key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      ['doc_key', 'title', 'subtitle', 'version', 'effective_date', 'summary', 'contact_org', 'contact_email', 'contact_phone', 'contact_address', 'sections_json', 'updated_by', 'updated_at'],
      legalRows
    );
  }

  emitTable(
    'compact_custom_tasks',
    `CREATE TABLE IF NOT EXISTS \`compact_custom_tasks\` (
  \`id\` INT(11) NOT NULL AUTO_INCREMENT,
  \`date\` VARCHAR(20) NOT NULL,
  \`time_display\` VARCHAR(50) NOT NULL DEFAULT '',
  \`title\` TEXT NOT NULL,
  \`operator\` VARCHAR(255) NULL DEFAULT NULL,
  \`location\` VARCHAR(255) NULL DEFAULT NULL,
  \`action\` TEXT NULL,
  \`note\` TEXT NULL,
  \`created_by\` VARCHAR(150) NULL DEFAULT NULL,
  \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['id', 'date', 'time_display', 'title', 'operator', 'location', 'action', 'note', 'created_by', 'created_at'],
    (data.compact_custom_tasks || []).map((t) => ({
      id: t.id,
      date: t.date,
      time_display: t.time_display || '',
      title: t.title,
      operator: t.operator || null,
      location: t.location || null,
      action: t.action || null,
      note: t.note || null,
      created_by: t.created_by || 'admin',
      created_at: t.created_at || nowStr,
    }))
  );

  const additionRows = Object.values(data.compact_event_additions || {}).map((a) => ({
    event_id: a.event_id,
    sub_items_json: JSON.stringify(a.sub_items || []),
    operator_override: a.operator_override || null,
    note_override: a.note_override || null,
    updated_by: a.updated_by || 'admin',
  }));
  emitTable(
    'compact_event_additions',
    `CREATE TABLE IF NOT EXISTS \`compact_event_additions\` (
  \`event_id\` INT(11) NOT NULL,
  \`sub_items_json\` LONGTEXT NOT NULL,
  \`operator_override\` VARCHAR(500) NULL DEFAULT NULL,
  \`note_override\` TEXT NULL,
  \`updated_by\` VARCHAR(150) NULL DEFAULT NULL,
  \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`event_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['event_id', 'sub_items_json', 'operator_override', 'note_override', 'updated_by'],
    additionRows
  );

  const holidayRows = Object.entries(data.thai_holidays || {}).map(([dateKey, h]) => ({
    holiday_date: h.holiday_date || dateKey,
    holiday_name: h.holiday_name || '',
    holiday_type: h.holiday_type || 'public',
  }));
  emitTable(
    'thai_holidays',
    `CREATE TABLE IF NOT EXISTS \`thai_holidays\` (
  \`holiday_date\` DATE NOT NULL,
  \`holiday_name\` VARCHAR(255) NOT NULL,
  \`holiday_type\` VARCHAR(50) NOT NULL DEFAULT 'public',
  PRIMARY KEY (\`holiday_date\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['holiday_date', 'holiday_name', 'holiday_type'],
    holidayRows
  );

  const notifStateRows = Object.values(data.user_notification_states || {}).map((st) => ({
    username: st.username,
    read_ids_json: JSON.stringify(st.read_ids || []),
    dismissed_ids_json: JSON.stringify(st.dismissed_ids || []),
    prefs_json: st.prefs ? JSON.stringify(st.prefs) : null,
  }));
  emitTable(
    'user_notification_states',
    `CREATE TABLE IF NOT EXISTS \`user_notification_states\` (
  \`username\` VARCHAR(120) NOT NULL,
  \`read_ids_json\` LONGTEXT NOT NULL,
  \`dismissed_ids_json\` LONGTEXT NOT NULL,
  \`prefs_json\` TEXT NULL,
  \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`username\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
    ['username', 'read_ids_json', 'dismissed_ids_json', 'prefs_json'],
    notifStateRows
  );

  chunks.push(`SET FOREIGN_KEY_CHECKS = 1;`);
  chunks.push(`-- End of backup`);

  return {
    sql: chunks.join('\n'),
    tablesCount,
    rowsCount,
    source: 'local_store',
  };
}

function buildArchiveTimestampSlug(): string {
  const d = getBangkokNow();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function pruneOldBackups(maxKeepCount: number): number {
  const keep = Math.max(1, Math.min(200, Math.round(Number(maxKeepCount) || 14)));
  const dir = getBackupsDir();
  if (!fs.existsSync(dir)) return 0;
  const files = fs
    .readdirSync(dir)
    .filter((f) => isValidBackupFilename(f))
    .map((f) => {
      const full = path.join(dir, f);
      try {
        const st = fs.statSync(full);
        return { name: f, full, mtimeMs: st.mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((x): x is { name: string; full: string; mtimeMs: number } => Boolean(x))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  let removed = 0;
  for (let i = keep; i < files.length; i++) {
    try {
      fs.unlinkSync(files[i].full);
      manifestCache.delete(files[i].name);
      removed++;
    } catch {
      // ignore
    }
  }
  return removed;
}

export class BackupAlreadyRunningError extends Error {
  public readonly code = 'BACKUP_IN_PROGRESS';
  constructor(message = 'กำลังดำเนินการสำรองข้อมูลอยู่แล้ว กรุณารอสักครู่ให้เสร็จสิ้นก่อน') {
    super(message);
    this.name = 'BackupAlreadyRunningError';
  }
}

export class DuplicateBackupSkippedError extends Error {
  public readonly code = 'BACKUP_DUPLICATE_SKIPPED';
  constructor(message = 'มีการสำรองข้อมูลในรอบเวลานี้ไปแล้ว (ข้ามการสร้างไฟล์ซ้ำ)') {
    super(message);
    this.name = 'DuplicateBackupSkippedError';
  }
}

const BACKUP_RUN_LOCK_NAME = '.backup_run.lock';
const BACKUP_LOCK_STALE_MS = 25 * 60 * 1000;
const SCHED_CLAIM_MAX_AGE_MS = 48 * 60 * 60 * 1000;
let inProcessBackupBusy = false;

function isLocalPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

function getBackupLockPath(): string {
  return path.join(getBackupsDir(), BACKUP_RUN_LOCK_NAME);
}

function tryAcquireCrossProcessBackupLock(meta: { trigger: string; scope: string }): (() => void) | null {
  const lockPath = getBackupLockPath();
  const payload = JSON.stringify({
    pid: process.pid,
    hostname: os.hostname(),
    startedAt: Date.now(),
    trigger: meta.trigger,
    scope: meta.scope,
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, payload, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return () => {
        try {
          if (fs.existsSync(lockPath)) {
            const raw = fs.readFileSync(lockPath, 'utf8');
            const parsed = JSON.parse(raw) as { pid?: number; hostname?: string };
            if (parsed.pid === process.pid && parsed.hostname === os.hostname()) {
              fs.unlinkSync(lockPath);
            }
          }
        } catch {
          try {
            fs.unlinkSync(lockPath);
          } catch {
            // ignore
          }
        }
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EEXIST') return null;

      // Check if existing lock is stale or belongs to a dead local process
      let shouldRemoveStale = false;
      try {
        const st = fs.statSync(lockPath);
        const ageMs = Date.now() - st.mtimeMs;
        const raw = fs.readFileSync(lockPath, 'utf8');
        const info = JSON.parse(raw) as { pid?: number; hostname?: string; startedAt?: number };
        const startedAt = Number(info.startedAt || st.mtimeMs);
        if (Date.now() - startedAt > BACKUP_LOCK_STALE_MS || ageMs > BACKUP_LOCK_STALE_MS) {
          shouldRemoveStale = true;
        } else if (info.hostname === os.hostname() && typeof info.pid === 'number' && !isLocalPidAlive(info.pid)) {
          shouldRemoveStale = true;
        }
      } catch {
        // Corrupt or unreadable lock file older than 5 seconds -> clear it
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > 5000) shouldRemoveStale = true;
        } catch {
          shouldRemoveStale = true;
        }
      }

      if (shouldRemoveStale) {
        try {
          fs.unlinkSync(lockPath);
          continue;
        } catch {
          return null;
        }
      }
      return null;
    }
  }
  return null;
}

export function isBackupInProgress(): boolean {
  if (inProcessBackupBusy) return true;
  const lockPath = getBackupLockPath();
  if (!fs.existsSync(lockPath)) return false;
  try {
    const st = fs.statSync(lockPath);
    if (Date.now() - st.mtimeMs > BACKUP_LOCK_STALE_MS) return false;
    const info = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number; hostname?: string };
    if (info.hostname === os.hostname() && typeof info.pid === 'number' && !isLocalPidAlive(info.pid)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function acquireBackupExecutionLock(trigger: 'manual' | 'scheduled', scope: string): Promise<() => void> {
  // Never queue a scheduled backup behind an active backup — waiting would create a duplicate backup right after it finishes
  if (!inProcessBackupBusy) {
    inProcessBackupBusy = true;
    const releaseFileLock = tryAcquireCrossProcessBackupLock({ trigger, scope });
    if (releaseFileLock) {
      return () => {
        releaseFileLock();
        inProcessBackupBusy = false;
      };
    }
    inProcessBackupBusy = false;
  }

  throw new BackupAlreadyRunningError();
}

function cleanupOldScheduleClaimFiles(backupsDir: string): void {
  try {
    const now = Date.now();
    for (const entry of fs.readdirSync(backupsDir)) {
      if ((!entry.startsWith('.sched_claim_') && !entry.startsWith('.sched_slot_')) || !entry.endsWith('.lock')) continue;
      const full = path.join(backupsDir, entry);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs > SCHED_CLAIM_MAX_AGE_MS) {
          fs.unlinkSync(full);
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

function hasScheduledBackupAlreadyForSlot(dateStr: string, hmStr: string, backupsDir: string): boolean {
  const cleanDateRaw = String(dateStr || '').trim();
  const cleanHmColon = String(hmStr || '').trim();
  const ymdCompact = cleanDateRaw.replace(/[^0-9]/g, '');
  const hmCompact = cleanHmColon.replace(/[^0-9]/g, '');

  // 1. Check existing .tar archive on disk for this exact YYYYMMDD_HHMM minute
  if (ymdCompact.length === 8 && hmCompact.length === 4) {
    const archivePrefix = `dpmpry_backup_${ymdCompact}_${hmCompact}`;
    try {
      const existing = fs.readdirSync(backupsDir).some(
        (name) => name.startsWith(archivePrefix) && isValidBackupFilename(name)
      );
      if (existing) return true;
    } catch {
      // ignore
    }
  }

  // 2. Check recent scheduled success logs in store (and on disk persist file in case another worker updated it)
  const checkLogs = (logs: BackupLogItem[] | undefined): boolean => {
    if (!Array.isArray(logs)) return false;
    const nowBangkokMs = getBangkokNow().getTime();
    for (const l of logs.slice(0, 40)) {
      if (l.operation !== 'backup' || l.trigger !== 'scheduled' || l.status !== 'success') continue;
      const createdAt = String(l.created_at || '');
      if (cleanDateRaw && createdAt.startsWith(`${cleanDateRaw} `)) {
        return true;
      }
      if (ymdCompact.length === 8 && String(l.archive_name || '').startsWith(`dpmpry_backup_${ymdCompact}_`)) {
        return true;
      }
      const parsedMs = Date.parse(createdAt.replace(' ', 'T'));
      if (Number.isFinite(parsedMs) && Math.abs(nowBangkokMs - parsedMs) < 90_000) {
        return true;
      }
    }
    return false;
  };

  if (checkLogs(store.getBackupLogs(25))) return true;

  try {
    const persistFile = getPersistPath();
    if (persistFile && fs.existsSync(persistFile)) {
      const raw = fs.readFileSync(persistFile, 'utf8');
      const parsed = JSON.parse(raw) as { backup_logs?: BackupLogItem[] };
      if (checkLogs(parsed.backup_logs)) return true;
    }
  } catch {
    // ignore
  }

  return false;
}

export function claimBackupScheduleSlot(scheduleId: number, dateStr: string, hmStr: string, scope?: string): boolean {
  const backupsDir = getBackupsDir();
  cleanupOldScheduleClaimFiles(backupsDir);
  const cleanDate = String(dateStr || '').replace(/[^0-9-]/g, '');
  const cleanHm = String(hmStr || '').replace(/[^0-9]/g, '');

  if (hasScheduledBackupAlreadyForSlot(dateStr, hmStr, backupsDir)) {
    return false;
  }

  // Global per-minute slot lock across ALL schedule IDs and local worker processes
  const globalSlotPath = path.join(backupsDir, `.sched_slot_${cleanDate}_${cleanHm}.lock`);
  const payload = JSON.stringify({
    scheduleId,
    scope: scope || 'full',
    dateStr,
    hmStr,
    pid: process.pid,
    hostname: os.hostname(),
    claimedAt: new Date().toISOString(),
  });

  try {
    const fdGlobal = fs.openSync(globalSlotPath, 'wx');
    try {
      fs.writeFileSync(fdGlobal, payload, 'utf8');
    } finally {
      fs.closeSync(fdGlobal);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return false;
    }
    if (fs.existsSync(globalSlotPath)) {
      return false;
    }
  }

  const claimPath = path.join(backupsDir, `.sched_claim_${Number(scheduleId)}_${cleanDate}_${cleanHm}.lock`);
  try {
    const fd = fs.openSync(claimPath, 'wx');
    try {
      fs.writeFileSync(fd, payload, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return false;
    }
    return !fs.existsSync(claimPath);
  }
}

export async function claimBackupScheduleSlotAsync(
  scheduleId: number,
  dateStr: string,
  hmStr: string,
  scope?: string
): Promise<boolean> {
  if (!claimBackupScheduleSlot(scheduleId, dateStr, hmStr, scope)) {
    return false;
  }

  const slotKey = `${String(dateStr || '').trim()} ${String(hmStr || '').trim()}`;
  const mysqlClaimed = await store.tryClaimDistributedBackupSlot(
    slotKey,
    {
      scheduleId,
      scope: scope || 'full',
      pid: process.pid,
      hostname: os.hostname(),
    },
    110_000
  );
  if (!mysqlClaimed) {
    return false;
  }

  // Also guard against isolated containers uploading a second backup to the same Google Drive folder
  try {
    const backupSettings = store.getBackupSettings();
    const driveConfig = getGoogleDriveConfigStatus();
    if (driveConfig.configured && backupSettings.auto_upload_drive !== false) {
      const ymdCompact = String(dateStr || '').replace(/[^0-9]/g, '');
      const hmCompact = String(hmStr || '').replace(/[^0-9]/g, '');
      if (ymdCompact.length === 8) {
        const minutePrefix = hmCompact.length === 4 ? `dpmpry_backup_${ymdCompact}_${hmCompact}` : '';
        const dayPrefix = `dpmpry_backup_${ymdCompact}_`;
        const driveList = await listGoogleDriveBackups();
        if (
          driveList.ok &&
          driveList.files.some((f) => {
            const name = String(f.name || '');
            const desc = String(f.description || '');
            if (minutePrefix && name.startsWith(minutePrefix)) return true;
            if (name.startsWith(dayPrefix) && /Auto 24h/i.test(desc)) return true;
            return false;
          })
        ) {
          return false;
        }
      }
    }
  } catch {
    // non-fatal if Drive list fails
  }

  return true;
}

export async function createTarBackup(params: {
  scope?: BackupScope;
  trigger?: 'manual' | 'scheduled';
  includeWebCode?: boolean;
  includeUploads?: boolean;
  includeSqlDump?: boolean;
  retentionCount?: number;
  uploadToDrive?: boolean;
  actorName?: string;
  actorUsername?: string;
}): Promise<{
  ok: boolean;
  archiveName: string;
  archivePath: string;
  archiveSize: number;
  manifest: BackupManifest;
  log: BackupLogItem;
  prunedCount: number;
  driveUploaded?: boolean;
  driveFileId?: string;
  warning?: string;
}> {
  const scope: BackupScope = params.scope || 'full';
  const trigger = params.trigger || 'manual';
  const releaseBackupLock = await acquireBackupExecutionLock(trigger, scope);
  try {
    store.flushPendingSave();
    const backupSettings = store.getBackupSettings();
    const backupsDir = getBackupsDir();
    const nowBkk = getBangkokNow();
    const curDate = formatYMD(nowBkk);
    const curHM = `${String(nowBkk.getHours()).padStart(2, '0')}:${String(nowBkk.getMinutes()).padStart(2, '0')}`;

    if (trigger === 'scheduled' && hasScheduledBackupAlreadyForSlot(curDate, curHM, backupsDir)) {
      throw new DuplicateBackupSkippedError();
    }

  const includeWebCode =
    scope === 'database_only'
      ? false
      : typeof params.includeWebCode === 'boolean'
        ? params.includeWebCode
        : backupSettings.include_web_code;
  const includeUploads =
    scope === 'database_only'
      ? false
      : typeof params.includeUploads === 'boolean'
        ? params.includeUploads
        : backupSettings.include_uploads;
  const includeSqlDump =
    scope === 'web_only'
      ? false
      : typeof params.includeSqlDump === 'boolean'
        ? params.includeSqlDump
        : backupSettings.include_sql_dump;

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpmpry_bk_stage_'));
  const slug = buildArchiveTimestampSlug();
  let archiveName = `dpmpry_backup_${slug}_${scope}.tar`;
  let archivePath = path.join(backupsDir, archiveName);
  if (fs.existsSync(archivePath)) {
    let seq = 2;
    while (fs.existsSync(path.join(backupsDir, `dpmpry_backup_${slug}_${seq}_${scope}.tar`))) {
      seq++;
    }
    archiveName = `dpmpry_backup_${slug}_${seq}_${scope}.tar`;
    archivePath = path.join(backupsDir, archiveName);
  }

  let webFilesCount = 0;
  let uploadsFilesCount = 0;
  let sqlFileRel: string | null = null;
  let sqlTablesCount = 0;
  let sqlRowsCount = 0;
  let sqlSource: 'mysql' | 'local_store' | 'none' = 'none';
  let warning: string | undefined;

  try {
    if (includeWebCode || includeUploads) {
      const webStage = path.join(stageDir, 'web');
      fs.mkdirSync(webStage, { recursive: true });

      if (includeWebCode) {
        webFilesCount += copyAppRootForBackup(APP_ROOT, webStage);
        // Always include live persist store inside web/data/schedule_store.json when persisted outside APP_ROOT
        const livePersist = path.resolve(getPersistPath());
        const targetPersist = path.join(webStage, 'data', 'schedule_store.json');
        if (fs.existsSync(livePersist) && !fs.existsSync(targetPersist)) {
          fs.mkdirSync(path.dirname(targetPersist), { recursive: true });
          fs.copyFileSync(livePersist, targetPersist);
          webFilesCount++;
        }
      }

      if (includeUploads) {
        uploadsFilesCount = copyUploadsForBackup(path.join(webStage, 'uploads'));
      }
    }

    if (includeSqlDump) {
      const dump = await generateFullMysqlSqlDump();
      const dbDir = path.join(stageDir, 'database');
      fs.mkdirSync(dbDir, { recursive: true });
      sqlFileRel = 'database/dpmpry_mysql_backup.sql';
      fs.writeFileSync(path.join(stageDir, sqlFileRel), dump.sql, 'utf8');
      sqlTablesCount = dump.tablesCount;
      sqlRowsCount = dump.rowsCount;
      sqlSource = dump.source;
      warning = dump.warning;
    }

    const manifest: BackupManifest = {
      version: '1.0',
      app: 'dpmpry_edms',
      createdAt: formatDateTimeSQL(getBangkokNow()),
      scope,
      includeWebCode,
      includeUploads,
      includeSqlDump,
      webFilesCount,
      uploadsFilesCount,
      sqlFilePath: sqlFileRel,
      sqlTablesCount,
      sqlRowsCount,
      sqlSource,
      excludedNodeJsFiles: [...EXCLUDED_NODE_AND_SYSTEM_ITEMS],
    };

    fs.writeFileSync(
      path.join(stageDir, 'backup-manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8'
    );

    const topEntries = fs.readdirSync(stageDir);
    await tar.c(
      {
        gzip: false,
        portable: true,
        cwd: stageDir,
        file: archivePath,
      },
      topEntries
    );

    const st = fs.statSync(archivePath);
    manifestCache.set(archiveName, {
      sig: `${st.mtimeMs}:${st.size}`,
      manifest,
    });

    const retention = params.retentionCount ?? backupSettings.default_retention_count;
    const prunedCount = trigger === 'scheduled' ? pruneOldBackups(retention) : 0;

    let driveUploaded = false;
    let driveFileId: string | undefined;
    const driveConfig = getGoogleDriveConfigStatus();
    const autoUploadEnabled = backupSettings.auto_upload_drive !== false;
    const shouldUploadDrive =
      params.uploadToDrive === true ||
      (params.uploadToDrive !== false && autoUploadEnabled && driveConfig.configured);

    if (shouldUploadDrive) {
      try {
        const upRes = await uploadBackupToGoogleDrive(archivePath, archiveName, {
          description: `${trigger === 'scheduled' ? 'Auto 24h' : 'Manual'} DPMPRY Backup (${scope})`,
        });
        if (upRes.ok) {
          driveUploaded = true;
          driveFileId = upRes.fileId;
          if (trigger === 'scheduled' || autoUploadEnabled) {
            const driveKeep = Math.max(1, Number(backupSettings.drive_retention_count ?? retention) || retention || 7);
            await pruneGoogleDriveBackups(driveKeep, upRes.folderId).catch(() => 0);
          }
        } else {
          const driveWarn = `อัปโหลดขึ้น Google Drive ไม่สำเร็จ: ${upRes.error || 'unknown error'}`;
          warning = warning ? `${warning} · ${driveWarn}` : driveWarn;
          if (trigger === 'scheduled') {
            void notifyAdminOperationFailure({
              key: 'scheduled_backup_drive_upload_failed',
              title: 'อัปโหลดไฟล์สำรองข้อมูลขึ้น Google Drive ไม่สำเร็จ',
              detail: `${archiveName}: ${upRes.error || 'unknown error'}`,
              severity: 'warn',
            });
          }
        }
      } catch (driveErr) {
        const errText = driveErr instanceof Error ? driveErr.message : String(driveErr);
        const driveWarn = `อัปโหลดขึ้น Google Drive ไม่สำเร็จ: ${errText}`;
        warning = warning ? `${warning} · ${driveWarn}` : driveWarn;
        if (trigger === 'scheduled') {
          void notifyAdminOperationFailure({
            key: 'scheduled_backup_drive_upload_failed',
            title: 'อัปโหลดไฟล์สำรองข้อมูลขึ้น Google Drive ไม่สำเร็จ',
            detail: `${archiveName}: ${errText}`,
            severity: 'warn',
          });
        }
      }
    }

    const detailMsg = [
      `ขอบเขต ${scope}`,
      includeWebCode ? `ไฟล์เว็บและระบบทั้งหมด ${webFilesCount} ไฟล์` : null,
      includeUploads ? `ไฟล์อัปโหลด ${uploadsFilesCount} ไฟล์` : null,
      includeSqlDump ? `MySQL .sql (${sqlTablesCount} ตาราง / ${sqlRowsCount} แถว · ${sqlSource})` : null,
      `ยกเว้น node_modules`,
      driveUploaded ? `อัปโหลดขึ้น Google Drive สำเร็จ` : null,
      prunedCount > 0 ? `ลบไฟล์เก่าตาม retention ${prunedCount} ไฟล์` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    const log = store.recordBackupLog({
      operation: 'backup',
      trigger,
      status: 'success',
      archive_name: archiveName,
      archive_size: st.size,
      web_files_count: webFilesCount + uploadsFilesCount,
      sql_tables_count: sqlTablesCount,
      sql_source: sqlSource,
      actor_name: params.actorName || (trigger === 'scheduled' ? '24h Auto Scheduler' : 'Admin'),
      detail: warning ? `${detailMsg} (${warning})` : detailMsg,
    });

    if (params.actorUsername) {
      store.logAudit(
        params.actorUsername,
        params.actorName || params.actorUsername,
        'CREATE_TAR_BACKUP',
        'system',
        archiveName,
        `สร้างไฟล์สำรองข้อมูล ${archiveName} (${(st.size / 1024).toFixed(1)} KB)${driveUploaded ? ' + อัปโหลดขึ้น Google Drive' : ''}`
      );
    }

    return {
      ok: true,
      archiveName,
      archivePath,
      archiveSize: st.size,
      manifest,
      log,
      prunedCount,
      driveUploaded,
      driveFileId,
      warning,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    store.recordBackupLog({
      operation: 'backup',
      trigger,
      status: 'failed',
      archive_name: archiveName,
      archive_size: 0,
      web_files_count: 0,
      sql_tables_count: 0,
      sql_source: 'none',
      actor_name: params.actorName || 'System',
      detail: `สำรองข้อมูลล้มเหลว: ${msg}`,
    });
    throw err;
  } finally {
    try {
      fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
  } finally {
    releaseBackupLock();
  }
}

function isGzippedFile(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(2);
      const bytes = fs.readSync(fd, buf, 0, 2, 0);
      return bytes >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

async function readManifestFromTarQuick(archivePath: string): Promise<Partial<BackupManifest> | null> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpmpry_bk_meta_'));
  try {
    let foundManifest = false;
    await tar.x({
      file: archivePath,
      cwd: tmpDir,
      filter: (entryPath, statLike) => {
        const clean = String(entryPath || '').replace(/^\.\//, '');
        const t = (statLike as { type?: string } | undefined)?.type;
        if (t === 'SymbolicLink' || t === 'Link') return false;
        if (clean === 'backup-manifest.json') {
          foundManifest = true;
          return true;
        }
        return false;
      },
    });
    const manifestPath = path.join(tmpDir, 'backup-manifest.json');
    if (foundManifest && fs.existsSync(manifestPath)) {
      return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<BackupManifest>;
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export async function listSavedBackups(): Promise<SavedBackupArchive[]> {
  const dir = getBackupsDir();
  if (!fs.existsSync(dir)) return [];

  const names = fs.readdirSync(dir).filter((f) => isValidBackupFilename(f));
  const items: SavedBackupArchive[] = [];

  for (const name of names) {
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      const sig = `${st.mtimeMs}:${st.size}`;
      let manifest: Partial<BackupManifest> | null = null;
      const cached = manifestCache.get(name);
      if (cached && cached.sig === sig) {
        manifest = cached.manifest;
      } else {
        manifest = await readManifestFromTarQuick(full);
        manifestCache.set(name, { sig, manifest });
      }
      items.push({
        filename: name,
        size: st.size,
        createdAt: formatDateTimeSQL(new Date(st.mtimeMs)),
        mtimeMs: st.mtimeMs,
        manifest,
      });
    } catch {
      // ignore unreadable
    }
  }

  items.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return items;
}

export function deleteSavedBackupArchive(
  filename: string,
  actor?: { username: string; name: string }
): boolean {
  const resolved = resolveSafeBackupArchivePath(filename);
  if (!resolved || !fs.existsSync(resolved)) return false;
  fs.unlinkSync(resolved);
  manifestCache.delete(path.basename(resolved));
  if (actor) {
    store.logAudit(
      actor.username,
      actor.name,
      'DELETE_TAR_BACKUP',
      'system',
      path.basename(resolved),
      `ลบไฟล์สำรองข้อมูล ${path.basename(resolved)}`
    );
  }
  return true;
}

function isSafeTarEntryPath(entryPath: string): boolean {
  const norm = String(entryPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) return false;
  if (
    norm === 'data/backups' ||
    norm.startsWith('data/backups/') ||
    norm === 'web/data/backups' ||
    norm.startsWith('web/data/backups/')
  ) {
    return false;
  }
  const parts = norm.split('/').filter(Boolean);
  for (const seg of parts) {
    if (seg === '..' || seg === '.') return false;
    if (EXCLUDED_NAMES_SET.has(seg)) return false;
  }
  return true;
}

async function safeExtractTar(tarFilePath: string, targetDir: string): Promise<{ skippedCount: number }> {
  let skippedCount = 0;
  await tar.x({
    file: tarFilePath,
    cwd: targetDir,
    preservePaths: false,
    filter: (entryPath, entry) => {
      if (!isSafeTarEntryPath(entryPath)) {
        skippedCount++;
        return false;
      }
      const statLike = entry as { type?: string } | undefined;
      if (
        statLike?.type === 'SymbolicLink' ||
        statLike?.type === 'Link' ||
        statLike?.type === 'BlockDevice' ||
        statLike?.type === 'CharacterDevice' ||
        statLike?.type === 'FIFO'
      ) {
        skippedCount++;
        return false;
      }
      return true;
    },
  });
  return { skippedCount };
}

export async function inspectTarBackup(tarFilePath: string, displayName?: string): Promise<TarInspectionResult> {
  if (!fs.existsSync(tarFilePath)) {
    throw new Error('ไม่พบไฟล์ .tar ที่ต้องการตรวจสอบ');
  }
  const st = fs.statSync(tarFilePath);
  const gzipped = isGzippedFile(tarFilePath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpmpry_bk_inspect_'));

  try {
    const { skippedCount } = await safeExtractTar(tarFilePath, tmpDir);

    let manifest: Partial<BackupManifest> | null = null;
    const manifestPath = path.join(tmpDir, 'backup-manifest.json');
    const hasManifest = fs.existsSync(manifestPath);
    if (hasManifest) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<BackupManifest>;
      } catch {
        manifest = null;
      }
    }

    const sqlFiles: Array<{ path: string; size: number }> = [];
    let webFilesCount = 0;
    let uploadsFilesCount = 0;
    let totalEntries = 0;
    const sampleEntries: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(tmpDir, full).split(path.sep).join('/');
          totalEntries++;
          if (sampleEntries.length < 30 && rel !== 'backup-manifest.json') {
            sampleEntries.push(rel);
          }
          if (rel.toLowerCase().endsWith('.sql')) {
            sqlFiles.push({ path: rel, size: fs.statSync(full).size });
          } else if (rel.startsWith('web/uploads/') || rel.startsWith('uploads/') || rel.startsWith('public/uploads/') || rel.includes('/uploads/')) {
            uploadsFilesCount++;
          } else if (rel !== 'backup-manifest.json') {
            webFilesCount++;
          }
        }
      }
    };
    walk(tmpDir);

    return {
      valid: totalEntries > 0,
      archiveName: displayName || path.basename(tarFilePath),
      archiveSize: st.size,
      isGzipped: gzipped,
      hasManifest,
      manifest,
      sqlFiles,
      webFilesCount,
      uploadsFilesCount,
      totalEntries,
      sampleEntries,
      excludedOrSkippedCount: skippedCount,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export function splitSqlStatements(sqlText: string): string[] {
  const statements: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  const len = sqlText.length;
  for (let i = 0; i < len; i++) {
    const ch = sqlText[i];
    const next = i + 1 < len ? sqlText[i + 1] : '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        cur += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (!inSingle && !inDouble && !inBacktick) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === '#') {
        inLineComment = true;
        continue;
      }
      if (ch === '/' && next === '*') {
        // Keep conditional MySQL comments /*!40101 ... */ intact; strip plain /* ... */
        if (i + 2 < len && sqlText[i + 2] === '!') {
          cur += ch;
          continue;
        }
        inBlockComment = true;
        i++;
        continue;
      }
    }

    if (ch === '\\' && (inSingle || inDouble)) {
      cur += ch;
      if (i + 1 < len) {
        cur += sqlText[i + 1];
        i++;
      }
      continue;
    }

    if (ch === "'" && !inDouble && !inBacktick) {
      if (inSingle && next === "'") {
        cur += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
      cur += ch;
      continue;
    }

    if (ch === '"' && !inSingle && !inBacktick) {
      inDouble = !inDouble;
      cur += ch;
      continue;
    }

    if (ch === '`' && !inSingle && !inDouble) {
      inBacktick = !inBacktick;
      cur += ch;
      continue;
    }

    if (ch === ';' && !inSingle && !inDouble && !inBacktick) {
      const trimmed = cur.trim();
      if (trimmed) {
        statements.push(trimmed);
      }
      cur = '';
      continue;
    }

    cur += ch;
  }

  const tail = cur.trim();
  if (tail) {
    statements.push(tail);
  }
  return statements;
}

function copyDirectoryWithConfinement(
  srcDir: string,
  destRootDir: string,
  options?: { skipRelPrefixes?: string[] }
): number {
  if (!fs.existsSync(srcDir)) return 0;
  const resolvedDestRoot = path.resolve(destRootDir);
  let count = 0;

  const walk = (curSrc: string, curRel: string) => {
    for (const entry of fs.readdirSync(curSrc, { withFileTypes: true })) {
      if (isTempOrExcludedName(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;

      const sPath = path.join(curSrc, entry.name);
      const nextRel = curRel ? `${curRel}/${entry.name}` : entry.name;
      if (
        options?.skipRelPrefixes?.some(
          (prefix) => nextRel === prefix || nextRel.startsWith(`${prefix}/`)
        )
      ) {
        continue;
      }

      const dPath = path.resolve(resolvedDestRoot, nextRel);
      if (!dPath.startsWith(resolvedDestRoot + path.sep)) continue;

      if (entry.isDirectory()) {
        fs.mkdirSync(dPath, { recursive: true });
        walk(sPath, nextRel);
      } else if (entry.isFile()) {
        fs.mkdirSync(path.dirname(dPath), { recursive: true });
        fs.copyFileSync(sPath, dPath);
        count++;
      }
    }
  };

  walk(srcDir, '');
  return count;
}

export async function restoreFromTarBackup(
  tarFilePath: string,
  options: {
    archiveDisplayName?: string;
    restoreWeb?: boolean;
    restoreUploads?: boolean;
    restoreSql?: boolean;
    actorName?: string;
    actorUsername?: string;
  }
): Promise<RestoreResult> {
  if (!fs.existsSync(tarFilePath)) {
    throw new Error('ไม่พบไฟล์ .tar สำหรับกู้คืนข้อมูล');
  }

  const restoreWeb = options.restoreWeb !== false;
  const restoreUploads = options.restoreUploads !== false;
  const restoreSql = options.restoreSql !== false;
  const displayName = options.archiveDisplayName || path.basename(tarFilePath);
  const warnings: string[] = [];

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpmpry_bk_restore_'));
  let restoredWebFiles = 0;
  let restoredUploadFiles = 0;
  let executedSqlStatements = 0;
  let sqlTablesHint = 0;
  let sqlSource: 'mysql' | 'local_store' | 'none' = 'none';
  let restoredJsonStore = false;

  try {
    await safeExtractTar(tarFilePath, tmpDir);

    const webStage = fs.existsSync(path.join(tmpDir, 'web')) ? path.join(tmpDir, 'web') : tmpDir;

    if (restoreWeb && fs.existsSync(webStage)) {
      restoredWebFiles += copyDirectoryWithConfinement(webStage, APP_ROOT, {
        skipRelPrefixes: [
          'uploads',
          'public/uploads',
          'data/backups',
          'backups',
          'smart-updates/backups',
          'smart-updates/releases',
          'smart-updates/staging',
          'smart-updates/keys',
          '.git',
          'tmp',
          'database',
          'backup-manifest.json',
        ],
      });
      const stagedPersist = path.join(webStage, 'data', 'schedule_store.json');
      if (fs.existsSync(stagedPersist)) {
        const livePersist = path.resolve(getPersistPath());
        const appDataPersist = path.resolve(APP_ROOT, 'data', 'schedule_store.json');
        if (livePersist !== appDataPersist) {
          fs.mkdirSync(path.dirname(livePersist), { recursive: true });
          fs.copyFileSync(stagedPersist, livePersist);
        }
        restoredJsonStore = true;
      }
    }

    if (restoreUploads) {
      const uploadsCandidates = [
        path.join(webStage, 'uploads'),
        path.join(webStage, 'public', 'uploads'),
        path.join(tmpDir, 'uploads'),
        path.join(tmpDir, 'public', 'uploads'),
        path.join(webStage, 'web', 'uploads'),
      ];
      for (const srcUp of uploadsCandidates) {
        if (fs.existsSync(srcUp)) {
          restoredUploadFiles += copyDirectoryWithConfinement(srcUp, uploadsDir);
          restoredUploadFiles += copyDirectoryWithConfinement(srcUp, getPublicUploadsDir());
        }
      }
    }

    if (restoreSql) {
      const sqlFilePaths: string[] = [];
      const findSql = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (entry.name !== 'web') findSql(full);
          } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.sql')) {
            sqlFilePaths.push(full);
          }
        }
      };
      findSql(tmpDir);

      if (sqlFilePaths.length > 0) {
        const mainSqlPath = sqlFilePaths[0];
        const sqlContent = fs.readFileSync(mainSqlPath, 'utf8');
        const statements = splitSqlStatements(sqlContent);
        sqlTablesHint = (sqlContent.match(/CREATE TABLE/gi) || []).length;

        if (store.getMysqlStatus().configured) {
          let conn: Awaited<ReturnType<typeof openMysqlConnection>> | null = null;
          try {
            conn = await openMysqlConnection();
            await conn.query('SET FOREIGN_KEY_CHECKS = 0');
            for (const stmt of statements) {
              const trimmed = stmt.trim();
              if (!trimmed) continue;
              if (/^SET\s+FOREIGN_KEY_CHECKS\s*=/i.test(trimmed)) continue;
              await conn.query(trimmed);
              executedSqlStatements++;
            }
            await conn.query('SET FOREIGN_KEY_CHECKS = 1');
            sqlSource = 'mysql';
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            warnings.push(`เกิดข้อผิดพลาดขณะนำเข้า .sql ไปยัง MySQL: ${msg}`);
          } finally {
            if (conn) {
              await conn.end().catch(() => {});
            }
          }
        } else {
          sqlSource = 'local_store';
          warnings.push('ไม่ได้ตั้งค่า MySQL — ข้ามการรันคำสั่ง SQL บน MySQL และกู้คืนจาก Local Store แทน');
        }
      }
    }

    if (restoredJsonStore) {
      store.reloadFromDisk();
    }
    if (restoreSql && sqlSource === 'mysql') {
      await store.syncFromMysql({ recordActivity: false });
    }
    store.bumpDataVersion();
    invalidateUploadLookupCache();
    invalidateSystemCacheStatCaches();

    const stSize = fs.statSync(tarFilePath).size;
    const summaryParts = [
      restoredWebFiles > 0 ? `กู้คืนไฟล์เว็บ ${restoredWebFiles} ไฟล์` : null,
      restoredUploadFiles > 0 ? `กู้คืนไฟล์อัปโหลด ${restoredUploadFiles} ไฟล์` : null,
      executedSqlStatements > 0 ? `รันคำสั่ง .sql บน MySQL ${executedSqlStatements} คำสั่ง` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    store.recordBackupLog({
      operation: 'restore',
      trigger: 'manual',
      status: 'success',
      archive_name: displayName,
      archive_size: stSize,
      web_files_count: restoredWebFiles + restoredUploadFiles,
      sql_tables_count: sqlTablesHint,
      sql_source: sqlSource,
      actor_name: options.actorName || 'Admin',
      detail: summaryParts || 'กู้คืนข้อมูลจากไฟล์ .tar สำเร็จ',
    });

    if (options.actorUsername) {
      store.logAudit(
        options.actorUsername,
        options.actorName || options.actorUsername,
        'RESTORE_TAR_BACKUP',
        'system',
        displayName,
        `กู้คืนระบบจากไฟล์ ${displayName} (${summaryParts || 'สำเร็จ'})`
      );
    }

    return {
      ok: true,
      message: summaryParts ? `กู้คืนข้อมูลสำเร็จ (${summaryParts})` : 'กู้คืนข้อมูลจากไฟล์ .tar เรียบร้อยแล้ว',
      restoredWebFiles,
      restoredUploadFiles,
      executedSqlStatements,
      sqlTablesHint,
      sqlSource,
      archiveName: displayName,
      warnings,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    store.recordBackupLog({
      operation: 'restore',
      trigger: 'manual',
      status: 'failed',
      archive_name: displayName,
      archive_size: fs.existsSync(tarFilePath) ? fs.statSync(tarFilePath).size : 0,
      web_files_count: restoredWebFiles + restoredUploadFiles,
      sql_tables_count: sqlTablesHint,
      sql_source: sqlSource,
      actor_name: options.actorName || 'Admin',
      detail: `กู้คืนล้มเหลว: ${msg}`,
    });
    throw err;
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

export async function runScheduledBackupQueue(
  queue: BackupScheduledQueueItem,
  actor?: { username?: string; name?: string },
  options?: { preClaimedSlot?: boolean }
): Promise<{ ok: boolean; statusMsg: string; archiveName?: string; skipped?: boolean }> {
  const isManualScheduleRun = Boolean(actor && (actor.username || actor.name));
  const nowBangkok = getBangkokNow();
  const nowDate = formatYMD(nowBangkok);
  const nowHM = `${String(nowBangkok.getHours()).padStart(2, '0')}:${String(nowBangkok.getMinutes()).padStart(2, '0')}`;

  if (!isManualScheduleRun) {
    if (isBackupInProgress()) {
      return { ok: true, statusMsg: 'backup_already_in_progress', skipped: true };
    }
    if (!options?.preClaimedSlot) {
      if (queue.last_run_at && String(queue.last_run_at).startsWith(`${nowDate} ${nowHM}`)) {
        return { ok: true, statusMsg: 'already_ran_this_minute', skipped: true };
      }
      const claimed = await claimBackupScheduleSlotAsync(queue.id, nowDate, nowHM, queue.scope);
      if (!claimed) {
        return { ok: true, statusMsg: 'claimed_by_another_worker', skipped: true };
      }
    }
  }

  // Stamp running state immediately so concurrent checks or restarts see it right away
  queue.last_run_at = formatDateTimeSQL(nowBangkok);
  queue.last_run_status = 'running...';
  store.saveBackupSchedule(queue);

  try {
    const res = await createTarBackup({
      scope: queue.scope || 'full',
      trigger: 'scheduled',
      retentionCount: queue.retention_count,
      actorName: actor?.name || `ตารางอัตโนมัติ: ${queue.name}`,
      actorUsername: actor?.username,
    });
    const statusMsg = `success (${res.archiveName})`;
    queue.last_run_at = formatDateTimeSQL(getBangkokNow());
    queue.last_run_status = statusMsg;
    queue.last_archive_name = res.archiveName;
    store.saveBackupSchedule(queue);
    return { ok: true, statusMsg, archiveName: res.archiveName };
  } catch (err) {
    if (
      err instanceof DuplicateBackupSkippedError ||
      (!isManualScheduleRun && err instanceof BackupAlreadyRunningError)
    ) {
      return { ok: true, statusMsg: err.message, skipped: true };
    }
    const msg = err instanceof Error ? err.message : String(err);
    queue.last_run_at = formatDateTimeSQL(getBangkokNow());
    queue.last_run_status = `failed: ${msg.slice(0, 120)}`;
    store.saveBackupSchedule(queue);
    void notifyAdminOperationFailure({
      key: `scheduled_backup_failed_${queue.id}`,
      title: `สำรองข้อมูลอัตโนมัติ "${queue.name}" ล้มเหลว`,
      detail: msg,
      severity: 'error',
    });
    return { ok: false, statusMsg: msg };
  }
}
