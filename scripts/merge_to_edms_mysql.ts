/**
 * EDMS Unified MySQL Merge & Migration Utility
 * ---------------------------------------------------------------------------
 * Merges both subsystems into a single unified MySQL database (`dpmpry_edms`):
 *   - EDMS Core & Schedule subsystem (`users`, `events`, `responsible_persons`, ...)
 *   - Saraban subsystem (all tables, renaming Saraban `users` -> `saraban_users`)
 *
 * Security & Safety:
 *   - Zero hardcoded credentials. Configure everything via environment variables.
 *   - Parameterized SQL inserts with `ON DUPLICATE KEY UPDATE` (safe to re-run).
 *   - Supports `--dry-run` to inspect planned table copies without modifying target DB.
 *
 * Usage:
 *   1. Target DB (required unless --dry-run):
 *      MYSQL_HOST=... MYSQL_PORT=3306 MYSQL_DATABASE=dpmpry_edms MYSQL_USER=... MYSQL_PASSWORD=...
 *
 *   2. Optional Source MySQL DBs (if omitted, falls back to local JSON snapshots):
 *      SOURCE_SCHEDULE_MYSQL_HOST=... SOURCE_SCHEDULE_MYSQL_PORT=3306
 *      SOURCE_SCHEDULE_MYSQL_DATABASE=... SOURCE_SCHEDULE_MYSQL_USER=... SOURCE_SCHEDULE_MYSQL_PASSWORD=...
 *
 *      SOURCE_SARABAN_MYSQL_HOST=... SOURCE_SARABAN_MYSQL_PORT=3306
 *      SOURCE_SARABAN_MYSQL_DATABASE=... SOURCE_SARABAN_MYSQL_USER=... SOURCE_SARABAN_MYSQL_PASSWORD=...
 *
 *   3. Run:
 *      npx tsx scripts/merge_to_edms_mysql.ts --dry-run
 *      npx tsx scripts/merge_to_edms_mysql.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import mysql, { type Connection, type RowDataPacket } from 'mysql2/promise';

dotenv.config();

const isDryRun = process.argv.includes('--dry-run');
const BATCH_SIZE = 200;

interface DbConfig {
  label: string;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

function readDbConfig(prefix: string, label: string): DbConfig | null {
  const host = (process.env[`${prefix}_HOST`] || '').trim();
  const database = (process.env[`${prefix}_DATABASE`] || '').trim();
  const user = (process.env[`${prefix}_USER`] || '').trim();
  const port = parseInt(process.env[`${prefix}_PORT`] || '3306', 10) || 3306;
  const password = process.env[`${prefix}_PASSWORD`] || '';
  if (!host || !database || !user) return null;
  return { label, host, port, database, user, password };
}

function escapeIdent(name: string): string {
  if (!/^[a-zA-Z0-9_]+$/.test(name)) {
    throw new Error(`Unsafe SQL identifier skipped: ${name}`);
  }
  return `\`${name}\``;
}

async function openConn(cfg: DbConfig): Promise<Connection> {
  return mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    charset: process.env.MYSQL_CHARSET || 'utf8mb4',
    connectTimeout: 10_000,
    dateStrings: true,
    multipleStatements: false,
  });
}

async function listTables(conn: Connection): Promise<string[]> {
  const [rows] = await conn.query<RowDataPacket[]>('SHOW TABLES');
  return rows.map((row) => String(Object.values(row)[0] || '')).filter(Boolean);
}

async function listColumns(conn: Connection, table: string): Promise<string[]> {
  const [rows] = await conn.query<RowDataPacket[]>(`SHOW COLUMNS FROM ${escapeIdent(table)}`);
  return rows.map((r) => String(r.Field || '')).filter(Boolean);
}

function serializeValue(val: unknown): unknown {
  if (val === undefined) return null;
  if (val !== null && typeof val === 'object' && !(val instanceof Date) && !Buffer.isBuffer(val)) {
    return JSON.stringify(val);
  }
  return val;
}

async function applyUnifiedSchema(target: Connection): Promise<number> {
  const schemaPath = path.resolve(process.cwd(), 'data', 'edms_unified_mysql.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Schema file not found: ${schemaPath}`);
  }
  const sqlRaw = fs.readFileSync(schemaPath, 'utf8');
  const withoutComments = sqlRaw
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  const statements = withoutComments
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^SET\s+NAMES/i.test(s));

  let applied = 0;
  for (const stmt of statements) {
    if (/^SET\s+FOREIGN_KEY_CHECKS/i.test(stmt)) continue;
    await target.query(stmt);
    applied++;
  }
  return applied;
}

async function copyTableRows(
  target: Connection,
  targetTable: string,
  rows: Record<string, unknown>[],
  label: string
): Promise<number> {
  if (rows.length === 0) return 0;
  const targetCols = new Set(await listColumns(target, targetTable));
  const rowKeys = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r)) {
      if (targetCols.has(k)) rowKeys.add(k);
    }
  }
  const cols = [...rowKeys];
  if (cols.length === 0) {
    console.warn(`  [skip] ${label} -> ${targetTable}: no matching columns`);
    return 0;
  }

  const colSql = cols.map(escapeIdent).join(', ');
  const updateCols = cols.filter((c) => c !== 'id');
  const updateSql = updateCols.length
    ? ` ON DUPLICATE KEY UPDATE ${updateCols.map((c) => `${escapeIdent(c)} = VALUES(${escapeIdent(c)})`).join(', ')}`
    : '';

  let copied = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const placeholders = chunk.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ');
    const params: unknown[] = [];
    for (const row of chunk) {
      for (const col of cols) {
        params.push(serializeValue(row[col]));
      }
    }
    await target.query(
      `INSERT INTO ${escapeIdent(targetTable)} (${colSql}) VALUES ${placeholders}${updateSql}`,
      params
    );
    copied += chunk.length;
  }
  console.log(`  [ok] ${label} -> ${targetTable}: ${copied} rows`);
  return copied;
}

async function copyMysqlDatabase(
  sourceCfg: DbConfig,
  target: Connection,
  tableMap: (srcTable: string) => string
): Promise<void> {
  console.log(`\n→ Copying MySQL source "${sourceCfg.label}" (${sourceCfg.database} @ ${sourceCfg.host}:${sourceCfg.port})`);
  const src = await openConn(sourceCfg);
  try {
    const srcTables = await listTables(src);
    const targetTables = new Set(await listTables(target));
    for (const srcTable of srcTables) {
      const destTable = tableMap(srcTable);
      if (!targetTables.has(destTable)) {
        // Clone missing table structure directly from source
        const [createRows] = await src.query<RowDataPacket[]>(`SHOW CREATE TABLE ${escapeIdent(srcTable)}`);
        const createSqlRaw = String(createRows[0]?.['Create Table'] || '');
        if (createSqlRaw) {
          const safeCreate = createSqlRaw
            .replace(/^CREATE TABLE\s+/i, 'CREATE TABLE IF NOT EXISTS ')
            .replace(new RegExp(`^CREATE TABLE IF NOT EXISTS \`${srcTable}\``, 'i'), `CREATE TABLE IF NOT EXISTS \`${destTable}\``);
          await target.query(safeCreate);
          targetTables.add(destTable);
        } else {
          console.warn(`  [skip] ${srcTable}: could not read schema`);
          continue;
        }
      }
      const [rows] = await src.query<RowDataPacket[]>(`SELECT * FROM ${escapeIdent(srcTable)}`);
      await copyTableRows(target, destTable, rows as Record<string, unknown>[], `${sourceCfg.database}.${srcTable}`);
    }
  } finally {
    await src.end().catch(() => undefined);
  }
}

function loadJsonFile(relPath: string): Record<string, unknown> | null {
  const full = path.resolve(process.cwd(), relPath);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8')) as Record<string, unknown>;
}

async function copyScheduleJsonFallback(target: Connection | null): Promise<void> {
  const data = loadJsonFile('data/schedule_store.json');
  if (!data) {
    console.log('\n→ No local data/schedule_store.json found (skipping Schedule JSON fallback)');
    return;
  }
  const tables = [
    'group_options',
    'responsible_persons',
    'users',
    'event_categories',
    'dress_options',
    'chairman_options',
    'department_options',
    'position_options',
    'ceremonial_teams',
    'events',
    'person_leaves',
    'official_travels',
    'official_travel_members',
    'changelog',
    'thai_holidays',
    'compact_custom_tasks',
    'compact_event_additions',
    'legal_documents',
    'line_schedules',
    'backup_schedules',
  ];

  console.log('\n→ Importing Schedule subsystem snapshot (data/schedule_store.json)');
  const targetTables = target ? new Set(await listTables(target)) : null;
  for (const tbl of tables) {
    const rows = data[tbl];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    if (!target) {
      console.log(`  [dry-run] schedule_store.${tbl} -> ${tbl}: ${rows.length} rows`);
      continue;
    }
    if (!targetTables?.has(tbl)) {
      console.warn(`  [skip] ${tbl}: not present in target schema`);
      continue;
    }
    await copyTableRows(target, tbl, rows as Record<string, unknown>[], `schedule_store.${tbl}`);
  }
}

async function copySarabanJsonFallback(target: Connection | null): Promise<void> {
  const data = loadJsonFile('uploads/db_store.json');
  if (!data) {
    console.log('\n→ No local uploads/db_store.json found (skipping Saraban JSON fallback)');
    return;
  }
  console.log('\n→ Importing Saraban subsystem snapshot (uploads/db_store.json, users -> saraban_users)');
  const targetTables = target ? new Set(await listTables(target)) : null;
  for (const [key, val] of Object.entries(data)) {
    if (!Array.isArray(val) || val.length === 0) continue;
    const destTable = key === 'users' ? 'saraban_users' : key;
    if (!target) {
      console.log(`  [dry-run] db_store.${key} -> ${destTable}: ${val.length} rows`);
      continue;
    }
    if (!targetTables?.has(destTable)) {
      console.warn(`  [skip] db_store.${key} -> ${destTable}: table not in target schema`);
      continue;
    }
    await copyTableRows(target, destTable, val as Record<string, unknown>[], `db_store.${key}`);
  }
}

async function main(): Promise<void> {
  console.log('=== EDMS Unified MySQL Merge Utility ===');
  const targetCfg = readDbConfig('MYSQL', 'EDMS Unified Target');
  const srcScheduleCfg = readDbConfig('SOURCE_SCHEDULE_MYSQL', 'Schedule Source MySQL');
  const srcSarabanCfg = readDbConfig('SOURCE_SARABAN_MYSQL', 'Saraban Source MySQL');

  if (isDryRun) {
    console.log('Mode: DRY-RUN (no writes will be performed)');
    console.log(`Target: ${targetCfg ? `${targetCfg.database} @ ${targetCfg.host}:${targetCfg.port}` : '(MYSQL_* not set)'}`);
    console.log(`Schedule source: ${srcScheduleCfg ? `${srcScheduleCfg.database} @ ${srcScheduleCfg.host}:${srcScheduleCfg.port}` : 'data/schedule_store.json'}`);
    console.log(`Saraban source:  ${srcSarabanCfg ? `${srcSarabanCfg.database} @ ${srcSarabanCfg.host}:${srcSarabanCfg.port}` : 'uploads/db_store.json'}`);
    if (!srcScheduleCfg) await copyScheduleJsonFallback(null);
    if (!srcSarabanCfg) await copySarabanJsonFallback(null);
    return;
  }

  if (!targetCfg) {
    throw new Error(
      'Missing target MySQL env vars. Set MYSQL_HOST, MYSQL_PORT, MYSQL_DATABASE, MYSQL_USER, and MYSQL_PASSWORD.'
    );
  }

  const target = await openConn(targetCfg);
  try {
    console.log(`Connected to target: ${targetCfg.database} @ ${targetCfg.host}:${targetCfg.port}`);
    await target.query('SET FOREIGN_KEY_CHECKS = 0');

    const stmtCount = await applyUnifiedSchema(target);
    console.log(`Unified schema ensured (${stmtCount} statements applied).`);

    if (srcScheduleCfg) {
      await copyMysqlDatabase(srcScheduleCfg, target, (t) => t);
    } else {
      await copyScheduleJsonFallback(target);
    }

    if (srcSarabanCfg) {
      await copyMysqlDatabase(srcSarabanCfg, target, (t) => (t === 'users' ? 'saraban_users' : t));
    } else {
      await copySarabanJsonFallback(target);
    }

    await target.query('SET FOREIGN_KEY_CHECKS = 1');
    console.log('\n✅ Merge completed into unified EDMS database:', targetCfg.database);
  } finally {
    await target.end().catch(() => undefined);
  }
}

main().catch((err: unknown) => {
  console.error('❌ Merge failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
