import mysql, { Connection, RowDataPacket } from 'mysql2/promise';
import {
  CompactCustomTaskItem,
  CompactEventAddition,
  CompactEventSubItem,
  EventItem,
  User,
  UserPasskeyCredential,
  OptionItem,
  EventCategory,
  ResponsiblePerson,
  PersonLeaveRecord,
  ChangelogEntry,
  LegalDocumentRecord,
  LineScheduledQueueItem,
  LineFlexTemplateConfig,
  LineReplyConfig,
  IntegrationSettings,
  StoreData,
  ApiClientRecord,
  ApiKeyRecord,
  ApiUsageLogRecord,
  ApiWebhookRecord,
  ApiWebhookLogRecord,
  RolePermissionsMap,
  UserNotificationPrefs,
  UserNotificationState,
  CeremonialTeam,
  BackupScheduledQueueItem,
  BackupSettings,
  SystemSettings,
  Fail2BanState,
  GitHubPersistedState,
  UserManualConfig,
  AuditLogEntry,
  LastAuditClearRecord,
} from '../types.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';
import { normalizeRolePermissions } from '../utils/permissions.ts';

export interface MysqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectTimeout?: number;
  bypassCircuitBreaker?: boolean;
}

let cachedActiveHost = '';
let mysqlCircuitOpenUntil = 0;
let mysqlLastCircuitError = '';

export function getMysqlConfigFromEnv(custom?: Partial<MysqlConfig>): MysqlConfig {
  const host = custom?.host || process.env.MYSQL_HOST || '';
  const port = Number(custom?.port || process.env.MYSQL_PORT || 3306);
  const user = custom?.user || process.env.MYSQL_USER || '';
  const password = custom?.password !== undefined ? custom.password : (process.env.MYSQL_PASSWORD || '');
  const database = custom?.database || process.env.MYSQL_DATABASE || '';
  return {
    host,
    port: Number.isNaN(port) || port <= 0 ? 3306 : port,
    user,
    password,
    database,
    connectTimeout: custom?.connectTimeout || 8000,
  };
}

export function isMysqlConfigured(custom?: Partial<MysqlConfig>): boolean {
  const cfg = getMysqlConfigFromEnv(custom);
  return Boolean(cfg.host && cfg.user && cfg.database);
}

export function getActiveMysqlHost(): string {
  return cachedActiveHost || process.env.MYSQL_HOST || '';
}

export function resetWorkingMysqlHost(): void {
  cachedActiveHost = '';
  mysqlCircuitOpenUntil = 0;
  mysqlLastCircuitError = '';
}

export async function openMysqlConnection(custom?: Partial<MysqlConfig>): Promise<Connection> {
  const cfg = getMysqlConfigFromEnv(custom);
  if (!cfg.host || !cfg.user || !cfg.database) {
    throw new Error('MySQL is not configured (missing host, user, or database)');
  }
  if (!cfg.bypassCircuitBreaker && Date.now() < mysqlCircuitOpenUntil) {
    throw new Error(mysqlLastCircuitError || 'MySQL unreachable — using local JSON store');
  }
  try {
    const conn = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      connectTimeout: cfg.connectTimeout || 8000,
      charset: 'utf8mb4',
      dateStrings: true,
    });
    cachedActiveHost = cfg.host;
    mysqlCircuitOpenUntil = 0;
    mysqlLastCircuitError = '';
    return conn;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    mysqlLastCircuitError = msg;
    mysqlCircuitOpenUntil = Date.now() + 5 * 60_000;
    throw err;
  }
}

export async function createMysqlConnection(custom?: Partial<MysqlConfig>): Promise<Connection> {
  return openMysqlConnection(custom);
}

export async function testMysqlConnection(cfg: {
  host?: string;
  port?: string | number;
  database?: string;
  user?: string;
  password?: string;
}): Promise<{ ok: boolean; message: string; pingMs?: number; tablesCount?: number; error?: string }> {
  const start = Date.now();
  let conn: Connection | null = null;
  try {
    const config = getMysqlConfigFromEnv({
      host: cfg.host,
      port: Number(cfg.port) || 3306,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
    });
    if (!config.host || !config.user || !config.database) {
      return { ok: false, message: 'ข้อมูลการเชื่อมต่อ MySQL ไม่ครบถ้วน (ต้องระบุ Host, User และ Database)' };
    }
    conn = await mysql.createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      connectTimeout: 7000,
      charset: 'utf8mb4',
      dateStrings: true,
    });
    const [tblRows] = await conn.query<RowDataPacket[]>('SHOW TABLES');
    const pingMs = Date.now() - start;
    return {
      ok: true,
      message: `เชื่อมต่อสำเร็จ (${pingMs} ms) — พบ ${tblRows.length} ตารางในฐานข้อมูล`,
      pingMs,
      tablesCount: tblRows.length,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `ไม่สามารถเชื่อมต่อ MySQL ได้: ${msg}`,
      error: msg,
    };
  } finally {
    if (conn) {
      await conn.end().catch(() => undefined);
    }
  }
}

export async function ensureCompactCustomTasksTable(conn: Connection): Promise<void> {
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`compact_custom_tasks\` (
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
      PRIMARY KEY (\`id\`),
      INDEX \`idx_compact_custom_tasks_date\` (\`date\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

export async function mysqlSaveCompactCustomTask(
  task: CompactCustomTaskItem,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const [capsRes] = await conn.query<RowDataPacket[]>('SHOW TABLES LIKE "compact_custom_tasks"');
    if (!capsRes.length) {
      await ensureCompactCustomTasksTable(conn);
    }
    await conn.execute(
      `INSERT INTO \`compact_custom_tasks\` (\`id\`, \`date\`, \`time_display\`, \`title\`, \`operator\`, \`location\`, \`action\`, \`note\`, \`created_by\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`date\` = VALUES(\`date\`),
         \`time_display\` = VALUES(\`time_display\`),
         \`title\` = VALUES(\`title\`),
         \`operator\` = VALUES(\`operator\`),
         \`location\` = VALUES(\`location\`),
         \`action\` = VALUES(\`action\`),
         \`note\` = VALUES(\`note\`)`,
      [
        task.id,
        task.date,
        task.time_display || '',
        task.title,
        task.operator || '',
        task.location || '',
        task.action || '',
        task.note || '',
        task.created_by || 'admin',
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveCompactCustomTasksBatch(
  tasks: CompactCustomTaskItem[],
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const [capsRes] = await conn.query<RowDataPacket[]>('SHOW TABLES LIKE "compact_custom_tasks"');
    if (!capsRes.length) {
      await ensureCompactCustomTasksTable(conn);
    }
    await conn.beginTransaction();
    try {
      await conn.execute('DELETE FROM `compact_custom_tasks`');
      for (const task of tasks) {
        await conn.execute(
          `INSERT INTO \`compact_custom_tasks\` (\`id\`, \`date\`, \`time_display\`, \`title\`, \`operator\`, \`location\`, \`action\`, \`note\`, \`created_by\`)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            task.id,
            task.date,
            task.time_display || '',
            task.title,
            task.operator || '',
            task.location || '',
            task.action || '',
            task.note || '',
            task.created_by || 'admin',
          ]
        );
      }
      await conn.commit();
    } catch (txErr) {
      await conn.rollback().catch(() => undefined);
      throw txErr;
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteCompactCustomTask(
  taskId: number,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `compact_custom_tasks` WHERE `id` = ?', [taskId]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function ensureCompactEventAdditionsTable(conn: Connection): Promise<void> {
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`compact_event_additions\` (
      \`event_id\` INT(11) NOT NULL,
      \`sub_items_json\` LONGTEXT NOT NULL,
      \`operator_override\` VARCHAR(500) NULL DEFAULT NULL,
      \`note_override\` TEXT NULL,
      \`updated_by\` VARCHAR(150) NULL DEFAULT NULL,
      \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (\`event_id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

export async function mysqlSaveCompactEventAddition(
  addition: CompactEventAddition,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const [capsRes] = await conn.query<RowDataPacket[]>('SHOW TABLES LIKE "compact_event_additions"');
    if (!capsRes.length) {
      await ensureCompactEventAdditionsTable(conn);
    }
    const hasSubItems = Array.isArray(addition.sub_items) && addition.sub_items.length > 0;
    const hasOp = Boolean((addition.operator_override || '').trim());
    const hasNote = Boolean((addition.note_override || '').trim());
    if (!hasSubItems && !hasOp && !hasNote) {
      await conn.execute('DELETE FROM `compact_event_additions` WHERE `event_id` = ?', [addition.event_id]);
      return;
    }
    await conn.execute(
      `INSERT INTO \`compact_event_additions\` (\`event_id\`, \`sub_items_json\`, \`operator_override\`, \`note_override\`, \`updated_by\`)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`sub_items_json\` = VALUES(\`sub_items_json\`),
         \`operator_override\` = VALUES(\`operator_override\`),
         \`note_override\` = VALUES(\`note_override\`),
         \`updated_by\` = VALUES(\`updated_by\`)`,
      [
        addition.event_id,
        JSON.stringify(addition.sub_items || []),
        (addition.operator_override || '').trim() || null,
        (addition.note_override || '').trim() || null,
        addition.updated_by || 'admin',
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

function toSqlTimeStr(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '00:00:00';
  const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return '00:00:00';
  const hh = String(Math.min(23, Math.max(0, Number(m[1])))).padStart(2, '0');
  const mm = String(Math.min(59, Math.max(0, Number(m[2])))).padStart(2, '0');
  const ss = String(Math.min(59, Math.max(0, Number(m[3] || 0)))).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function toSqlPostponeDateTime(dateVal: unknown, timeOrDtVal: unknown): string | null {
  if (timeOrDtVal === null || timeOrDtVal === undefined || timeOrDtVal === '') return null;
  const s = String(timeOrDtVal).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?/.test(s)) {
    const clean = s.replace('T', ' ');
    return clean.length === 16 ? `${clean}:00` : clean.slice(0, 19);
  }
  const d = toSqlDateStr(dateVal);
  if (d && /^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
    return `${d} ${toSqlTimeStr(s)}`;
  }
  return null;
}

export async function mysqlSaveEvent(
  ev: EventItem,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const existingCols = await ensureEventColumns(conn);
    const nowSql = formatDateTimeSQL(getBangkokNow());
    const dateStr = toSqlDateStr(ev.date) || nowSql.slice(0, 10);
    const createdStr = toSqlDateTimeStr(ev.created_at) || nowSql;
    const updatedStr = toSqlDateTimeStr(ev.updated) || nowSql;
    const postponeDateStr = toSqlDateStr(ev.postpone_date);
    const postponeTimeFrom = toSqlPostponeDateTime(postponeDateStr, ev.postpone_time_from);
    const postponeTimeTo = toSqlPostponeDateTime(postponeDateStr, ev.postpone_time_to);

    const fileNamesJson = Array.isArray(ev.file_names) && ev.file_names.length > 0
      ? JSON.stringify(ev.file_names)
      : (ev.file_name ? JSON.stringify([ev.file_name]) : null);
    const fileSizesJson = Array.isArray(ev.file_sizes) && ev.file_sizes.length > 0
      ? JSON.stringify(ev.file_sizes)
      : (ev.file_size !== null && ev.file_size !== undefined ? JSON.stringify([ev.file_size]) : null);

    const candidateColumns: Array<{ name: string; value: string | number | boolean | null; updateOnDuplicate: boolean }> = [
      { name: 'id', value: Number(ev.id), updateOnDuplicate: false },
      { name: 'title', value: String(ev.title || '').slice(0, 500), updateOnDuplicate: true },
      { name: 'description', value: String(ev.description || ''), updateOnDuplicate: true },
      { name: 'location', value: ev.location ? String(ev.location).slice(0, 500) : null, updateOnDuplicate: true },
      { name: 'date', value: dateStr, updateOnDuplicate: true },
      { name: 'time_from', value: toSqlTimeStr(ev.time_from), updateOnDuplicate: true },
      { name: 'time_to', value: toSqlTimeStr(ev.time_to), updateOnDuplicate: true },
      { name: 'google_calendar_event_id', value: ev.google_calendar_event_id ? String(ev.google_calendar_event_id).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'created', value: createdStr, updateOnDuplicate: false },
      { name: 'created_at', value: createdStr, updateOnDuplicate: false },
      { name: 'file_name', value: ev.file_name ? String(ev.file_name).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'file_names', value: fileNamesJson, updateOnDuplicate: true },
      { name: 'file_size', value: ev.file_size !== null && ev.file_size !== undefined ? Number(ev.file_size) : null, updateOnDuplicate: true },
      { name: 'file_sizes', value: fileSizesJson, updateOnDuplicate: true },
      { name: 'Dress', value: ev.Dress !== undefined && ev.Dress !== null ? String(ev.Dress).slice(0, 255) : '', updateOnDuplicate: true },
      { name: 'department', value: ev.department ? String(ev.department).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'chairman', value: ev.chairman ? String(ev.chairman).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'coordinator_name', value: ev.coordinator_name ? String(ev.coordinator_name).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'coordinator_phone', value: ev.coordinator_phone ? String(ev.coordinator_phone).slice(0, 20) : null, updateOnDuplicate: true },
      { name: 'attendees', value: ev.attendees ? String(ev.attendees) : null, updateOnDuplicate: true },
      { name: 'synced', value: ev.synced ? 1 : 0, updateOnDuplicate: true },
      { name: 'created_by', value: String(ev.created_by || 'admin').slice(0, 255), updateOnDuplicate: false },
      { name: 'updated', value: updatedStr, updateOnDuplicate: true },
      { name: 'updated_by', value: ev.updated_by ? String(ev.updated_by).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'status', value: ev.status || 'ปกติ', updateOnDuplicate: true },
      { name: 'is_private', value: ev.is_private ? 1 : 0, updateOnDuplicate: true },
      { name: 'original_event_id', value: ev.original_event_id ? Number(ev.original_event_id) : null, updateOnDuplicate: true },
      { name: 'cancel_reason', value: ev.cancel_reason ? String(ev.cancel_reason) : null, updateOnDuplicate: true },
      { name: 'cancel_file_name', value: ev.cancel_file_name ? String(ev.cancel_file_name).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'cancelled_by', value: ev.cancelled_by ? String(ev.cancelled_by).slice(0, 120) : null, updateOnDuplicate: true },
      { name: 'cancelled_at', value: ev.cancelled_at ? toSqlDateTimeStr(ev.cancelled_at) || null : null, updateOnDuplicate: true },
      { name: 'postpone_date', value: postponeDateStr, updateOnDuplicate: true },
      { name: 'postpone_time_from', value: postponeTimeFrom, updateOnDuplicate: true },
      { name: 'postpone_time_to', value: postponeTimeTo, updateOnDuplicate: true },
      { name: 'postpone_reason', value: ev.postpone_reason ? String(ev.postpone_reason).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'postpone_file_name', value: ev.postpone_file_name ? String(ev.postpone_file_name).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'postpone_location', value: ev.postpone_location ? String(ev.postpone_location).slice(0, 500) : null, updateOnDuplicate: true },
      { name: 'postpone_description', value: ev.postpone_description ? String(ev.postpone_description) : null, updateOnDuplicate: true },
      { name: 'postpone_chairman', value: ev.postpone_chairman ? String(ev.postpone_chairman).slice(0, 255) : null, updateOnDuplicate: true },
      { name: 'category_id', value: ev.category_id ? Number(ev.category_id) : null, updateOnDuplicate: true },
      { name: 'notified', value: ev.notified ? 1 : 0, updateOnDuplicate: true },
      { name: 'notified_1hour', value: ev.notified_1hour ? 1 : 0, updateOnDuplicate: true },
      { name: 'notified_tomorrow', value: ev.notified_tomorrow ? 1 : 0, updateOnDuplicate: true },
      { name: 'is_deleted', value: ev.is_deleted ? 1 : 0, updateOnDuplicate: true },
      { name: 'deleted_at', value: ev.deleted_at ? toSqlDateTimeStr(ev.deleted_at) || null : null, updateOnDuplicate: true },
    ];

    const activeColumns = existingCols.size > 0
      ? candidateColumns.filter((c) => existingCols.has(c.name.toLowerCase()))
      : candidateColumns.filter((c) => c.name !== 'created_at');

    const colListSql = activeColumns.map((c) => `\`${c.name}\``).join(', ');
    const placeholdersSql = activeColumns.map(() => '?').join(', ');
    const updateClauses = activeColumns
      .filter((c) => c.updateOnDuplicate)
      .map((c) => `\`${c.name}\` = VALUES(\`${c.name}\`)`)
      .join(',\n         ');

    await conn.execute(
      `INSERT INTO \`events\` (
         ${colListSql}
       ) VALUES (${placeholdersSql})
       ON DUPLICATE KEY UPDATE
         ${updateClauses}`,
      activeColumns.map((c) => c.value)
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlTrashEvent(
  id: number,
  deletedAt: string,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await ensureEventColumns(conn);
    if (cols.size > 0 && !cols.has('is_deleted')) return;
    if (cols.size === 0 || cols.has('deleted_at')) {
      await conn.execute('UPDATE `events` SET `is_deleted` = 1, `deleted_at` = ? WHERE `id` = ?', [
        deletedAt,
        Number(id),
      ]);
    } else {
      await conn.execute('UPDATE `events` SET `is_deleted` = 1 WHERE `id` = ?', [Number(id)]);
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlRestoreEvents(
  ids: number[],
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom) || !ids.length) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await ensureEventColumns(conn);
    if (cols.size > 0 && !cols.has('is_deleted')) return;
    const placeholders = ids.map(() => '?').join(',');
    const setClause = cols.size === 0 || cols.has('deleted_at')
      ? '`is_deleted` = 0, `deleted_at` = NULL'
      : '`is_deleted` = 0';
    await conn.execute(
      `UPDATE \`events\` SET ${setClause} WHERE \`id\` IN (${placeholders})`,
      ids.map((id) => Number(id))
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteEvents(
  ids: number[],
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom) || !ids.length) return;
  const conn = await openMysqlConnection(custom);
  try {
    const placeholders = ids.map(() => '?').join(',');
    await conn.execute(
      `DELETE FROM \`events\` WHERE \`id\` IN (${placeholders})`,
      ids.map((id) => Number(id))
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteEventsByOriginal(
  originalId: number,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `events` WHERE `original_event_id` = ?', [Number(originalId)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlEmptyTrash(custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await ensureEventColumns(conn);
    if (cols.size > 0 && !cols.has('is_deleted')) return;
    await conn.execute('DELETE FROM `events` WHERE `is_deleted` = 1');
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlUpdateEventGcalLink(
  eventId: number,
  gcalId: string | null | undefined,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(
      'UPDATE `events` SET `google_calendar_event_id` = ?, `synced` = ? WHERE `id` = ?',
      [gcalId || null, gcalId ? 1 : 0, Number(eventId)]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

function extractColumnNames(cols: RowDataPacket[]): Set<string> {
  const names = new Set<string>();
  for (const c of cols) {
    const raw = c.Field ?? c.COLUMN_NAME ?? Object.values(c)[0];
    const name = String(raw || '').trim().toLowerCase();
    if (name) names.add(name);
  }
  return names;
}

export async function ensureEventColumns(conn: Connection): Promise<Set<string>> {
  try {
    const [cols] = await conn.query<RowDataPacket[]>('SHOW COLUMNS FROM `events`');
    const colNames = extractColumnNames(cols);

    const migrations: Array<{ name: string; ddl: string }> = [
      { name: 'notified_1hour', ddl: 'ALTER TABLE `events` ADD COLUMN `notified_1hour` TINYINT(1) NOT NULL DEFAULT 0' },
      { name: 'notified_tomorrow', ddl: 'ALTER TABLE `events` ADD COLUMN `notified_tomorrow` TINYINT(1) NOT NULL DEFAULT 0' },
      { name: 'file_names', ddl: 'ALTER TABLE `events` ADD COLUMN `file_names` LONGTEXT NULL' },
      { name: 'file_sizes', ddl: 'ALTER TABLE `events` ADD COLUMN `file_sizes` LONGTEXT NULL' },
      { name: 'is_deleted', ddl: 'ALTER TABLE `events` ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0' },
      { name: 'deleted_at', ddl: 'ALTER TABLE `events` ADD COLUMN `deleted_at` DATETIME NULL' },
      { name: 'postpone_location', ddl: 'ALTER TABLE `events` ADD COLUMN `postpone_location` VARCHAR(500) NULL' },
      { name: 'postpone_description', ddl: 'ALTER TABLE `events` ADD COLUMN `postpone_description` TEXT NULL' },
      { name: 'postpone_chairman', ddl: 'ALTER TABLE `events` ADD COLUMN `postpone_chairman` VARCHAR(255) NULL' },
      { name: 'is_private', ddl: 'ALTER TABLE `events` ADD COLUMN `is_private` TINYINT(1) NOT NULL DEFAULT 0' },
      { name: 'cancelled_by', ddl: 'ALTER TABLE `events` ADD COLUMN `cancelled_by` VARCHAR(120) NULL' },
      { name: 'cancelled_at', ddl: 'ALTER TABLE `events` ADD COLUMN `cancelled_at` DATETIME NULL' },
    ];

    const missing = migrations.filter((m) => !colNames.has(m.name));
    if (missing.length === 0) {
      return colNames;
    }

    let attemptedRelaxedMode = false;
    let prevSqlMode: string | null = null;
    try {
      for (const m of missing) {
        try {
          await conn.query(m.ddl);
        } catch (err) {
          if (!attemptedRelaxedMode) {
            attemptedRelaxedMode = true;
            try {
              const [modeRows] = await conn.query<RowDataPacket[]>('SELECT @@SESSION.sql_mode AS mode');
              prevSqlMode = modeRows[0] ? String(modeRows[0].mode ?? '') : null;
              await conn.query("SET SESSION sql_mode = ''");
              await conn.query(m.ddl);
              continue;
            } catch (retryErr) {
              console.warn(`[MySQL] Failed to add column events.${m.name}:`, retryErr instanceof Error ? retryErr.message : retryErr);
              continue;
            }
          }
          console.warn(`[MySQL] Failed to add column events.${m.name}:`, err instanceof Error ? err.message : err);
        }
      }
    } finally {
      if (attemptedRelaxedMode && prevSqlMode !== null) {
        await conn.query('SET SESSION sql_mode = ?', [prevSqlMode]).catch(() => undefined);
      }
    }

    const [updatedCols] = await conn.query<RowDataPacket[]>('SHOW COLUMNS FROM `events`');
    return extractColumnNames(updatedCols);
  } catch {
    return new Set<string>();
  }
}

export async function mysqlMarkEventNotified(
  eventId: number,
  field: '1hour' | 'tomorrow' | 'general',
  custom?: Partial<MysqlConfig>
): Promise<void> {
  await mysqlMarkEventsNotified([eventId], field, custom);
}

export async function mysqlMarkEventsNotified(
  eventIds: number[],
  field: '1hour' | 'tomorrow' | 'general',
  custom?: Partial<MysqlConfig>
): Promise<void> {
  const cleanIds = Array.from(new Set(eventIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)));
  if (!isMysqlConfigured(custom) || cleanIds.length === 0) return;
  const col = field === '1hour' ? 'notified_1hour' : field === 'tomorrow' ? 'notified_tomorrow' : 'notified';
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await ensureEventColumns(conn);
    if (cols.size > 0 && !cols.has(col)) return;
    const placeholders = cleanIds.map(() => '?').join(',');
    await conn.execute(`UPDATE \`events\` SET \`${col}\` = 1 WHERE \`id\` IN (${placeholders})`, cleanIds);
  } catch (err) {
    console.warn(`[MySQL] Failed to update ${col} on events [${cleanIds.join(',')}]:`, err);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSetAppSetting(
  configKey: string,
  value: unknown,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS \`app_settings\` (
        \`config_key\` VARCHAR(100) NOT NULL,
        \`config_json\` LONGTEXT NOT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`config_key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `).catch(() => undefined);
    const jsonStr = JSON.stringify(value);
    await conn.execute(
      `INSERT INTO \`app_settings\` (\`config_key\`, \`config_json\`) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE \`config_json\` = VALUES(\`config_json\`)`,
      [configKey, jsonStr]
    );
  } catch (err) {
    console.warn(`[MySQL] Failed to save app_settings.${configKey}:`, err instanceof Error ? err.message : err);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlGetEventsSignature(custom?: Partial<MysqlConfig>): Promise<string | null> {
  if (!isMysqlConfigured(custom)) return null;
  try {
    const conn = await openMysqlConnection(custom);
    try {
      const cols = await ensureEventColumns(conn);
      const hasDeletedAt = cols.size === 0 || cols.has('deleted_at');
      const [rows] = await conn.query<RowDataPacket[]>(
        hasDeletedAt
          ? 'SELECT COUNT(*) AS cnt, COALESCE(MAX(updated), "") AS max_upd, COALESCE(MAX(deleted_at), "") AS max_del FROM `events`'
          : 'SELECT COUNT(*) AS cnt, COALESCE(MAX(updated), "") AS max_upd, "" AS max_del FROM `events`'
      );
      const r = (rows[0] || {}) as Record<string, any>;
      return `mysql_${r.cnt || 0}_${r.max_upd || ''}_${r.max_del || ''}`;
    } finally {
      await conn.end().catch(() => undefined);
    }
  } catch {
    return null;
  }
}

function toSqlDateStr(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(val).trim();
  if (!s) return null;
  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return s.slice(0, 10);
}

function toSqlDateTimeStr(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    return formatDateTimeSQL(val);
  }
  const s = String(val).trim();
  if (!s) return '';
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      const bkk = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
      const y = bkk.getUTCFullYear();
      const m = String(bkk.getUTCMonth() + 1).padStart(2, '0');
      const d = String(bkk.getUTCDate()).padStart(2, '0');
      const hh = String(bkk.getUTCHours()).padStart(2, '0');
      const mm = String(bkk.getUTCMinutes()).padStart(2, '0');
      const ss = String(bkk.getUTCSeconds()).padStart(2, '0');
      return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
    }
  }
  if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?/.test(s)) {
    const clean = s.replace('T', ' ');
    return clean.length === 16 ? `${clean}:00` : clean.slice(0, 19);
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return formatDateTimeSQL(parsed);
  }
  return s;
}

export async function fetchMysqlSnapshot(custom?: Partial<MysqlConfig>): Promise<Partial<StoreData>> {
  if (!isMysqlConfigured(custom)) return {};
  const conn = await openMysqlConnection(custom);
  const snapshot: Partial<StoreData> = {};
  try {
    const [tablesRaw] = await conn.query<RowDataPacket[]>('SHOW TABLES');
    const tableSet = new Set(tablesRaw.map((r) => Object.values(r)[0] as string));

    if (tableSet.has('compact_custom_tasks')) {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `compact_custom_tasks` ORDER BY id ASC');
      snapshot.compact_custom_tasks = rows.map((r) => ({
        id: Number(r.id),
        date: toSqlDateStr(r.date) || String(r.date || ''),
        time_display: String(r.time_display || ''),
        title: String(r.title || ''),
        operator: String(r.operator || ''),
        location: String(r.location || ''),
        action: String(r.action || ''),
        note: String(r.note || ''),
        created_by: r.created_by ? String(r.created_by) : undefined,
        created_at: r.created_at ? toSqlDateTimeStr(r.created_at) : undefined,
      }));
    }

    if (tableSet.has('compact_event_additions')) {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `compact_event_additions` ORDER BY event_id ASC');
      const map: Record<string, CompactEventAddition> = {};
      for (const r of rows) {
        const eid = Number(r.event_id);
        if (!Number.isFinite(eid) || eid <= 0) continue;
        let subItems: CompactEventSubItem[] = [];
        try {
          const parsed = JSON.parse(String(r.sub_items_json || '[]'));
          if (Array.isArray(parsed)) {
            subItems = parsed
              .filter((x) => x && typeof x === 'object' && String(x.title || '').trim())
              .map((x) => ({
                time_display: String(x.time_display || '').trim(),
                title: String(x.title || '').trim(),
                placement: x.placement === 'after' ? 'after' : 'before',
              }));
          }
        } catch {
          subItems = [];
        }
        map[String(eid)] = {
          event_id: eid,
          sub_items: subItems,
          operator_override: r.operator_override ? String(r.operator_override) : undefined,
          note_override: r.note_override ? String(r.note_override) : undefined,
          updated_by: r.updated_by ? String(r.updated_by) : undefined,
          updated_at: r.updated_at ? toSqlDateTimeStr(r.updated_at) : undefined,
        };
      }
      snapshot.compact_event_additions = map;
    }

    if (tableSet.has('events')) {
      await ensureEventColumns(conn);
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `events` ORDER BY id ASC');
      snapshot.events = rows.map((r) => {
        let fileNames: string[] = [];
        try {
          const parsed = JSON.parse(String(r.file_names || '[]'));
          if (Array.isArray(parsed)) fileNames = parsed.filter(Boolean);
        } catch {
          if (r.file_name) fileNames = [String(r.file_name)];
        }
        if (fileNames.length === 0 && r.file_name) {
          fileNames = [String(r.file_name)];
        }
        let fileSizes: number[] = [];
        try {
          const parsedSizes = JSON.parse(String(r.file_sizes || '[]'));
          if (Array.isArray(parsedSizes)) fileSizes = parsedSizes.map(Number).filter(Number.isFinite);
        } catch {
          if (r.file_size !== null && r.file_size !== undefined) fileSizes = [Number(r.file_size)];
        }
        if (fileSizes.length === 0 && r.file_size !== null && r.file_size !== undefined && Number.isFinite(Number(r.file_size))) {
          fileSizes = [Number(r.file_size)];
        }

        return {
          id: Number(r.id),
          title: String(r.title || ''),
          date: toSqlDateStr(r.date),
          time_from: r.time_from ? String(r.time_from) : null,
          time_to: r.time_to ? String(r.time_to) : null,
          location: String(r.location || ''),
          description: String(r.description || ''),
          Dress: String(r.Dress || ''),
          department: String(r.department || ''),
          file_name: fileNames[0] || (r.file_name ? String(r.file_name) : null),
          file_names: fileNames,
          file_size: fileSizes[0] ?? (r.file_size !== null && r.file_size !== undefined ? Number(r.file_size) : null),
          file_sizes: fileSizes,
          chairman: String(r.chairman || ''),
          coordinator_name: String(r.coordinator_name || ''),
          coordinator_phone: String(r.coordinator_phone || ''),
          attendees: String(r.attendees || ''),
          category_id: r.category_id ? Number(r.category_id) : null,
          status: (r.status as EventItem['status']) || 'ปกติ',
          original_event_id: r.original_event_id ? Number(r.original_event_id) : null,
          cancel_reason: r.cancel_reason ? String(r.cancel_reason) : null,
          cancel_file_name: r.cancel_file_name ? String(r.cancel_file_name) : null,
          cancelled_by: r.cancelled_by ? String(r.cancelled_by) : null,
          cancelled_at: r.cancelled_at ? toSqlDateTimeStr(r.cancelled_at) : null,
          postpone_date: toSqlDateStr(r.postpone_date),
          postpone_time_from: r.postpone_time_from ? toSqlDateTimeStr(r.postpone_time_from) : null,
          postpone_time_to: r.postpone_time_to ? toSqlDateTimeStr(r.postpone_time_to) : null,
          postpone_reason: r.postpone_reason ? String(r.postpone_reason) : null,
          postpone_file_name: r.postpone_file_name ? String(r.postpone_file_name) : null,
          postpone_location: r.postpone_location ? String(r.postpone_location) : null,
          postpone_description: r.postpone_description ? String(r.postpone_description) : null,
          postpone_chairman: r.postpone_chairman ? String(r.postpone_chairman) : null,
          is_private: Boolean(r.is_private),
          created_by: String(r.created_by || ''),
          updated_by: r.updated_by ? String(r.updated_by) : null,
          created_at: toSqlDateTimeStr(r.created || r.created_at),
          updated: toSqlDateTimeStr(r.updated),
          notified: Number(r.notified) ? 1 : 0,
          notified_1hour: Number(r.notified_1hour) ? 1 : 0,
          notified_tomorrow: Number(r.notified_tomorrow) ? 1 : 0,
          google_calendar_event_id: r.google_calendar_event_id ? String(r.google_calendar_event_id) : null,
          synced: Number(r.synced) ? 1 : (r.google_calendar_event_id ? 1 : 0),
          is_deleted: Number(r.is_deleted) ? 1 : 0,
          deleted_at: r.deleted_at ? toSqlDateTimeStr(r.deleted_at) : null,
        };
      });
    }

    if (tableSet.has('app_settings')) {
      try {
        const settingKeys = [
          'webpush_tomorrow_digest_date',
          'role_permissions',
          'system_settings',
          'fail2ban_state',
          'github_sync_config',
          'user_manual',
          'backup_settings',
          'last_audit_clear',
        ];
        const [settingRows] = await conn.query<RowDataPacket[]>(
          `SELECT \`config_key\`, \`config_json\` FROM \`app_settings\` WHERE \`config_key\` IN (${settingKeys.map(() => '?').join(', ')})`,
          settingKeys
        );
        for (const row of settingRows) {
          const cfgKey = String(row.config_key || '');
          const rawJson = row.config_json ? String(row.config_json) : '';
          if (!rawJson) continue;
          let parsed: unknown;
          try {
            parsed = JSON.parse(rawJson);
          } catch {
            continue;
          }
          if (cfgKey === 'webpush_tomorrow_digest_date') {
            if (typeof parsed === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
              snapshot.last_tomorrow_digest_date = parsed;
            }
          } else if (cfgKey === 'role_permissions' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            snapshot.role_permissions = normalizeRolePermissions(parsed as Partial<RolePermissionsMap>);
          } else if (cfgKey === 'system_settings' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            snapshot.system_settings = parsed as SystemSettings;
          } else if (cfgKey === 'fail2ban_state' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            snapshot.fail2ban_state = parsed as Fail2BanState;
          } else if (cfgKey === 'github_sync_config' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            snapshot.github_sync_config = parsed as GitHubPersistedState;
          } else if (cfgKey === 'user_manual' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            snapshot.user_manual = parsed as UserManualConfig;
          } else if (cfgKey === 'backup_settings' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            snapshot.backup_settings = parsed as BackupSettings;
          } else if (cfgKey === 'last_audit_clear' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            snapshot.last_audit_clear = parsed as LastAuditClearRecord;
          }
        }
      } catch {
        // Non-fatal if app_settings cannot be read
      }
    }

    if (tableSet.has('audit_logs')) {
      try {
        await ensureAuditLogsTable(conn);
        const [auditRows] = await conn.query<RowDataPacket[]>(
          'SELECT `id`, `username`, `actor_name`, `action`, `target_type`, `target_id`, `detail`, `created_at` FROM `audit_logs` ORDER BY `created_at` DESC, `id` DESC LIMIT 500'
        );
        snapshot.audit_logs = auditRows.map((r) => ({
          id: Number(r.id) || 0,
          username: String(r.username || ''),
          actor_name: String(r.actor_name || ''),
          action: String(r.action || ''),
          target_type: String(r.target_type || ''),
          target_id: r.target_id !== null && r.target_id !== undefined && String(r.target_id).trim() !== '' ? String(r.target_id) : null,
          detail: String(r.detail || ''),
          created_at: toSqlDateTimeStr(r.created_at),
        }));
      } catch {
        // Non-fatal if audit_logs cannot be read
      }
    }

    if (tableSet.has('user_notification_states')) {
      try {
        const [notifRows] = await conn.query<RowDataPacket[]>(
          'SELECT `username`, `read_ids_json`, `dismissed_ids_json`, `prefs_json`, `updated_at` FROM `user_notification_states`'
        );
        const notifMap: Record<string, UserNotificationState> = {};
        for (const r of notifRows) {
          const uname = String(r.username || '').trim();
          if (!uname) continue;
          let readIds: string[] = [];
          let dismissedIds: string[] = [];
          let prefs: UserNotificationPrefs | undefined;
          try {
            const parsedRead = JSON.parse(String(r.read_ids_json || '[]'));
            if (Array.isArray(parsedRead)) readIds = Array.from(new Set(parsedRead.map(String).filter(Boolean)));
          } catch {
            readIds = [];
          }
          try {
            const parsedDismissed = JSON.parse(String(r.dismissed_ids_json || '[]'));
            if (Array.isArray(parsedDismissed)) dismissedIds = Array.from(new Set(parsedDismissed.map(String).filter(Boolean)));
          } catch {
            dismissedIds = [];
          }
          if (r.prefs_json) {
            try {
              const p = JSON.parse(String(r.prefs_json)) as Record<string, unknown>;
              if (p && typeof p === 'object') {
                prefs = {
                  before1h: p.before1h !== undefined ? Boolean(p.before1h) : true,
                  before15m: p.before15m !== undefined ? Boolean(p.before15m) : true,
                  ongoing: p.ongoing !== undefined ? Boolean(p.ongoing) : true,
                  changes: p.changes !== undefined ? Boolean(p.changes) : true,
                };
              }
            } catch {
              prefs = undefined;
            }
          }
          notifMap[uname] = {
            username: uname,
            read_ids: readIds.slice(-500),
            dismissed_ids: dismissedIds.slice(-500),
            prefs,
            updated_at: r.updated_at ? toSqlDateTimeStr(r.updated_at) : undefined,
          };
        }
        snapshot.user_notification_states = notifMap;
      } catch {
        // Non-fatal if user_notification_states cannot be read
      }
    }

    if (tableSet.has('api_clients')) {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `api_clients` ORDER BY id ASC');
      snapshot.api_clients = rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name || ''),
        description: r.description ? String(r.description) : undefined,
        contact_email: r.contact_email ? String(r.contact_email) : undefined,
        is_active: Boolean(Number(r.is_active)),
        created_at: String(r.created_at || ''),
        updated_at: String(r.updated_at || ''),
      }));
    }

    if (tableSet.has('api_keys')) {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `api_keys` ORDER BY id ASC');
      snapshot.api_keys = rows.map((r) => {
        let scopes: string[] = [];
        try {
          const parsed = JSON.parse(String(r.scopes_json || '[]'));
          if (Array.isArray(parsed)) scopes = parsed.map(String);
        } catch {
          scopes = [];
        }
        let ipAllowlist: string[] | undefined;
        if (r.ip_allowlist_json) {
          try {
            const parsed = JSON.parse(String(r.ip_allowlist_json));
            if (Array.isArray(parsed)) ipAllowlist = parsed.map(String);
          } catch {
            ipAllowlist = undefined;
          }
        }
        return {
          id: Number(r.id),
          client_id: Number(r.client_id),
          name: String(r.name || ''),
          key_prefix: String(r.key_prefix || ''),
          key_hash: String(r.key_hash || ''),
          key_encrypted: r.key_encrypted ? String(r.key_encrypted) : null,
          scopes,
          ip_allowlist: ipAllowlist,
          rate_limit_rpm: Number(r.rate_limit_rpm) || 60,
          expires_at: r.expires_at ? String(r.expires_at) : null,
          is_active: Boolean(Number(r.is_active)),
          last_used_at: r.last_used_at ? String(r.last_used_at) : null,
          created_at: String(r.created_at || ''),
          updated_at: String(r.updated_at || ''),
        };
      });
    }

    if (tableSet.has('api_usage_logs')) {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `api_usage_logs` ORDER BY id DESC LIMIT 2000');
      snapshot.api_usage_logs = rows.map((r) => ({
        id: Number(r.id),
        api_key_id: r.api_key_id ? Number(r.api_key_id) : undefined,
        client_id: r.client_id ? Number(r.client_id) : undefined,
        api_app_name: r.api_app_name ? String(r.api_app_name) : undefined,
        timestamp: String(r.timestamp || ''),
        endpoint: String(r.endpoint || ''),
        method: String(r.method || 'GET'),
        status_code: Number(r.status_code) || 200,
        response_time_ms: Number(r.response_time_ms) || 0,
        ip_address: String(r.ip_address || ''),
        error_details: r.error_details ? String(r.error_details) : undefined,
      }));
    }

    if (tableSet.has('api_webhooks')) {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `api_webhooks` ORDER BY id ASC');
      snapshot.api_webhooks = rows.map((r) => {
        let events: string[] = [];
        try {
          const parsed = JSON.parse(String(r.events_json || '[]'));
          if (Array.isArray(parsed)) events = parsed.map(String);
        } catch {
          events = [];
        }
        return {
          id: Number(r.id),
          name: String(r.name || ''),
          url: String(r.url || ''),
          secret: String(r.secret || ''),
          events,
          is_active: Boolean(Number(r.is_active)),
          retry_count: Number(r.retry_count) || 3,
          created_at: String(r.created_at || ''),
          updated_at: String(r.updated_at || ''),
        };
      });
    }

    if (tableSet.has('api_webhook_logs')) {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `api_webhook_logs` ORDER BY id DESC LIMIT 1000');
      snapshot.api_webhook_logs = rows.map((r) => ({
        id: Number(r.id),
        webhook_id: Number(r.webhook_id),
        event_type: String(r.event_type || ''),
        payload: String(r.payload || ''),
        status_code: Number(r.status_code) || 0,
        response_body: r.response_body ? String(r.response_body) : undefined,
        duration_ms: Number(r.duration_ms) || 0,
        success: Boolean(Number(r.success)),
        attempt: Number(r.attempt) || 1,
        created_at: String(r.created_at || ''),
      }));
    }

    if (tableSet.has('users')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `users` ORDER BY `id` ASC');
        snapshot.users = rows.map((r) => {
          let backupCodes: string[] | null = null;
          if (r.totp_backup_codes) {
            try {
              const parsed = JSON.parse(String(r.totp_backup_codes));
              if (Array.isArray(parsed)) backupCodes = parsed.map(String);
            } catch {
              backupCodes = null;
            }
          }
          let passkeys: UserPasskeyCredential[] | null = null;
          if (r.passkeys) {
            try {
              const parsedPk = typeof r.passkeys === 'string' ? JSON.parse(r.passkeys) : r.passkeys;
              if (Array.isArray(parsedPk)) {
                const cleaned = parsedPk
                  .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
                  .map((item): UserPasskeyCredential | null => {
                    const id = String(item.id || '').trim();
                    const publicKey = String(item.publicKey || '').trim();
                    if (!id || !publicKey) return null;
                    return {
                      id,
                      publicKey,
                      counter: Math.max(0, Number(item.counter) || 0),
                      transports: Array.isArray(item.transports) ? item.transports.map(String) : undefined,
                      deviceType: item.deviceType === 'singleDevice' || item.deviceType === 'multiDevice' ? item.deviceType : undefined,
                      backedUp: typeof item.backedUp === 'boolean' ? item.backedUp : undefined,
                      name: String(item.name || 'Passkey Device').slice(0, 80),
                      rpId: item.rpId ? String(item.rpId) : undefined,
                      aaguid: item.aaguid ? String(item.aaguid) : undefined,
                      created_at: String(item.created_at || ''),
                      last_used_at: item.last_used_at ? String(item.last_used_at) : null,
                    };
                  })
                  .filter((item): item is UserPasskeyCredential => item !== null);
                passkeys = cleaned.length > 0 ? cleaned : [];
              }
            } catch {
              passkeys = null;
            }
          }
          const roleRaw = String(r.role || 'user').toLowerCase();
          const role: User['role'] = roleRaw === 'admin' || roleRaw === 'editor' ? roleRaw : 'user';
          return {
            id: Number(r.id),
            username: String(r.username || ''),
            password: String(r.password || ''),
            first_name: String(r.first_name || ''),
            last_name: String(r.last_name || ''),
            nickname: r.nickname ? String(r.nickname) : null,
            email: String(r.email || ''),
            position: r.position ? String(r.position) : null,
            department: r.department ? String(r.department) : null,
            ceremonial_team: r.ceremonial_team ? String(r.ceremonial_team) : null,
            profile_image: r.profile_image ? String(r.profile_image) : null,
            person_id: r.person_id !== null && r.person_id !== undefined ? Number(r.person_id) : null,
            role,
            report_compact_only: Boolean(Number(r.report_compact_only)),
            remember_token: r.remember_token ? String(r.remember_token) : null,
            remember_token_expires: r.remember_token_expires ? toSqlDateTimeStr(r.remember_token_expires) : null,
            reset_token: r.reset_token ? String(r.reset_token) : null,
            reset_token_expires: r.reset_token_expires ? toSqlDateTimeStr(r.reset_token_expires) : null,
            reset_otp_attempts: r.reset_otp_attempts !== undefined && r.reset_otp_attempts !== null ? Number(r.reset_otp_attempts) : 0,
            reset_otp_last_sent_at: r.reset_otp_last_sent_at ? toSqlDateTimeStr(r.reset_otp_last_sent_at) : null,
            totp_enabled: Boolean(Number(r.totp_enabled)),
            totp_secret: r.totp_secret ? String(r.totp_secret) : null,
            totp_verified_at: r.totp_verified_at ? toSqlDateTimeStr(r.totp_verified_at) : null,
            totp_backup_codes: backupCodes,
            totp_last_used_step: r.totp_last_used_step !== null && r.totp_last_used_step !== undefined ? Number(r.totp_last_used_step) : null,
            passkeys,
            oauth_line_id: r.oauth_line_id ? String(r.oauth_line_id) : null,
            oauth_facebook_id: r.oauth_facebook_id ? String(r.oauth_facebook_id) : null,
            oauth_github_id: r.oauth_github_id ? String(r.oauth_github_id) : null,
            oauth_google_id: r.oauth_google_id ? String(r.oauth_google_id) : null,
            created_at: r.created_at ? toSqlDateTimeStr(r.created_at) : formatDateTimeSQL(getBangkokNow()),
          };
        });
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('responsible_persons')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `responsible_persons` ORDER BY `id` ASC');
        snapshot.responsible_persons = rows.map((r) => {
          const firstName = r.first_name ? String(r.first_name).trim() : null;
          const lastName = r.last_name ? String(r.last_name).trim() : null;
          const composedFull = [firstName, lastName].filter(Boolean).join(' ').trim();
          return {
            id: Number(r.id),
            name: String(r.name || ''),
            first_name: firstName,
            last_name: lastName,
            full_name: composedFull || (r.full_name ? String(r.full_name) : null),
            nickname: r.nickname ? String(r.nickname) : null,
            position: String(r.position || ''),
            acting_position: r.acting_position ? String(r.acting_position) : null,
            acting_group: r.acting_group !== null && r.acting_group !== undefined ? Number(r.acting_group) : null,
            is_transferred: Number(r.is_transferred) ? 1 : 0,
            transfer_date: r.transfer_date ? toSqlDateStr(r.transfer_date) : null,
            transfer_location: r.transfer_location ? String(r.transfer_location) : null,
            transfer_note: r.transfer_note ? String(r.transfer_note) : null,
            transfer_file_name: r.transfer_file_name ? String(r.transfer_file_name) : null,
            email: String(r.email || ''),
            phone: String(r.phone || ''),
            profile_image: r.profile_image ? String(r.profile_image) : undefined,
            line_target_id: r.line_target_id ? String(r.line_target_id) : undefined,
            observance: String(r.observance || ''),
            status_category: r.status_category === 'leave' || r.status_category === 'travel' ? r.status_category : 'normal',
            leave_type: r.leave_type ? String(r.leave_type) : null,
            location: r.location ? String(r.location) : null,
            start_datetime: r.start_datetime ? toSqlDateTimeStr(r.start_datetime) : null,
            end_datetime: r.end_datetime ? toSqlDateTimeStr(r.end_datetime) : null,
            details: r.details ? String(r.details) : null,
            is_office_staff: r.is_office_staff !== undefined ? Number(r.is_office_staff) : 1,
            group: r.group !== undefined && r.group !== null ? Number(r.group) : 1,
          };
        });
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('person_leaves')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `person_leaves` ORDER BY `start_datetime` DESC, `id` DESC');
        snapshot.person_leaves = rows.map((r) => ({
          id: Number(r.id),
          person_id: Number(r.person_id),
          status_category: 'leave',
          leave_type: String(r.leave_type || ''),
          location: r.location ? String(r.location) : null,
          start_datetime: toSqlDateTimeStr(r.start_datetime),
          end_datetime: toSqlDateTimeStr(r.end_datetime),
          details: r.details ? String(r.details) : null,
          created_by: r.created_by ? String(r.created_by) : null,
          created_at: r.created_at ? toSqlDateTimeStr(r.created_at) : undefined,
          mysql_leave_id: Number(r.id),
        }));
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('official_travels') && tableSet.has('official_travel_members')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>(
          `SELECT ot.*, otm.id AS member_row_id, otm.person_id AS member_person_id
           FROM \`official_travels\` ot
           INNER JOIN \`official_travel_members\` otm ON otm.travel_id = ot.id
           ORDER BY ot.start_datetime DESC, ot.id DESC, otm.id ASC`
        );
        snapshot.person_travels = rows.map((r, idx) => ({
          id: Number(r.member_row_id) || idx + 1,
          person_id: Number(r.member_person_id),
          status_category: 'travel',
          leave_type: String(r.travel_type || 'ไปราชการ'),
          location: r.location ? String(r.location) : null,
          start_datetime: toSqlDateTimeStr(r.start_datetime),
          end_datetime: toSqlDateTimeStr(r.end_datetime),
          details: r.details ? String(r.details) : null,
          created_by: r.created_by ? String(r.created_by) : null,
          created_at: r.created_at ? toSqlDateTimeStr(r.created_at) : undefined,
          mysql_travel_id: Number(r.id),
          source_event_id: r.source_event_id !== null && r.source_event_id !== undefined ? Number(r.source_event_id) : null,
        }));
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('ceremonial_teams')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `ceremonial_teams` ORDER BY `sort_order` ASC, `id` ASC');
        snapshot.ceremonial_teams = rows.map((r) => {
          let memberIds: number[] = [];
          try {
            const parsed = JSON.parse(String(r.member_ids || '[]'));
            if (Array.isArray(parsed)) memberIds = parsed.map(Number).filter((n) => Number.isFinite(n) && n > 0);
          } catch {
            memberIds = String(r.member_ids || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
          }
          return {
            id: Number(r.id),
            name: String(r.name || ''),
            description: r.description ? String(r.description) : '',
            leader_id: r.leader_id !== null && r.leader_id !== undefined ? Number(r.leader_id) : null,
            member_ids: memberIds,
            is_active: r.is_active === undefined ? true : Boolean(Number(r.is_active)),
            sort_order: Number(r.sort_order) || 0,
            created_at: r.created_at ? toSqlDateTimeStr(r.created_at) : undefined,
            updated_at: r.updated_at ? toSqlDateTimeStr(r.updated_at) : undefined,
          };
        });
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('event_categories')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `event_categories` ORDER BY `id` ASC');
        snapshot.event_categories = rows.map((r) => ({
          id: Number(r.id),
          name: String(r.name || r.category_name || ''),
          color: String(r.color || '#3498db'),
          icon: String(r.icon || 'bi-calendar-event-fill'),
        }));
      } catch {
        // Non-fatal
      }
    }

    const fetchOptionTable = async (table: string, col: string): Promise<OptionItem[] | null> => {
      if (!tableSet.has(table)) return null;
      try {
        const [rows] = await conn.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY \`id\` ASC`);
        return rows.map((r) => {
          const label = String(r[col] ?? r.name ?? r.Name ?? r.group_name ?? '');
          return {
            id: Number(r.id),
            name: label,
            ...(col === 'group_name' ? { group_name: label } : {}),
          };
        });
      } catch {
        return null;
      }
    };
    const posOpts = await fetchOptionTable('position_options', 'name');
    if (posOpts) snapshot.position_options = posOpts;
    const grpOpts = await fetchOptionTable('group_options', 'group_name');
    if (grpOpts) snapshot.group_options = grpOpts;
    const deptOpts = await fetchOptionTable('department_options', 'name');
    if (deptOpts) snapshot.department_options = deptOpts;
    const chairOpts = await fetchOptionTable('chairman_options', 'name');
    if (chairOpts) snapshot.chairman_options = chairOpts;
    const dressOpts = await fetchOptionTable('dress_options', 'name');
    if (dressOpts) snapshot.dress_options = dressOpts;
    const obsOpts = await fetchOptionTable('observance_options', 'Name');
    if (obsOpts) snapshot.observance_options = obsOpts.map((o) => ({ id: o.id, Name: o.name }));

    if (tableSet.has('changelog')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `changelog` ORDER BY `release_date` DESC, `id` DESC');
        snapshot.changelog = rows.map((r) => ({
          id: Number(r.id),
          version: String(r.version || ''),
          release_date: toSqlDateStr(r.release_date) || '',
          changes: String(r.changes ?? r.description ?? r.title ?? ''),
          change_type: (String(r.change_type || 'added') as ChangelogEntry['change_type']),
          author: String(r.author ?? r.created_by ?? 'admin'),
          created_at: r.created_at ? toSqlDateTimeStr(r.created_at) : '',
          source: 'database' as const,
        }));
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('line_schedules')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `line_schedules` ORDER BY `id` ASC');
        snapshot.line_schedules = rows.map((r) => ({
          id: Number(r.id),
          name: String(r.name || ''),
          scope: (String(r.scope || 'today') as LineScheduledQueueItem['scope']),
          frequency: (String(r.frequency || 'daily') as LineScheduledQueueItem['frequency']),
          time: String(r.time || '08:00').slice(0, 5),
          target_id: String(r.target_id || ''),
          description: r.description ? String(r.description) : '',
          enabled: Boolean(Number(r.enabled)),
          last_run_at: r.last_run_at ? String(r.last_run_at) : null,
          last_run_status: r.last_run_status ? String(r.last_run_status) : null,
          created_at: r.created_at ? toSqlDateTimeStr(r.created_at) : '',
        }));
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('line_flex_config')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT `config_json` FROM `line_flex_config` WHERE `id` = 1 LIMIT 1');
        if (rows[0]?.config_json) {
          snapshot.line_flex_config = JSON.parse(String(rows[0].config_json)) as LineFlexTemplateConfig;
        }
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('line_reply_config')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT `config_json` FROM `line_reply_config` WHERE `id` = 1 LIMIT 1');
        if (rows[0]?.config_json) {
          snapshot.line_reply_config = JSON.parse(String(rows[0].config_json)) as LineReplyConfig;
        }
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('integration_settings')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT `settings_json` FROM `integration_settings` WHERE `id` = 1 LIMIT 1');
        if (rows[0]?.settings_json) {
          snapshot.integration_settings = JSON.parse(String(rows[0].settings_json)) as IntegrationSettings;
        }
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('backup_schedules')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `backup_schedules` ORDER BY `id` ASC');
        snapshot.backup_schedules = rows.map((r) => ({
          id: Number(r.id),
          name: String(r.name || ''),
          scope: (String(r.scope || 'full') as BackupScheduledQueueItem['scope']),
          frequency: (String(r.frequency || 'daily') as BackupScheduledQueueItem['frequency']),
          weekday: Number(r.weekday) || 0,
          time: String(r.time || '02:00').slice(0, 5),
          retention_count: Number(r.retention_count) || 7,
          description: r.description ? String(r.description) : '',
          enabled: Boolean(Number(r.enabled)),
          last_run_at: r.last_run_at ? String(r.last_run_at) : null,
          last_run_status: r.last_run_status ? String(r.last_run_status) : null,
          last_archive_name: r.last_archive_name ? String(r.last_archive_name) : null,
          created_at: r.created_at ? toSqlDateTimeStr(r.created_at) : formatDateTimeSQL(getBangkokNow()),
        }));
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('legal_documents')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `legal_documents`');
        if (rows.length > 0) {
          const docs: Record<string, LegalDocumentRecord> = {};
          for (const r of rows) {
            const dk = String(r.doc_key || '');
            if (!dk) continue;
            let sections = [];
            try {
              sections = JSON.parse(String(r.sections_json || '[]'));
            } catch {
              sections = [];
            }
            docs[dk] = {
              type: dk as LegalDocumentRecord['type'],
              title: String(r.title || ''),
              subtitle: r.subtitle ? String(r.subtitle) : '',
              version: String(r.version || '1.0'),
              effective_date: String(r.effective_date || ''),
              summary: r.summary ? String(r.summary) : '',
              contact_org: r.contact_org ? String(r.contact_org) : '',
              contact_email: r.contact_email ? String(r.contact_email) : '',
              contact_phone: r.contact_phone ? String(r.contact_phone) : '',
              contact_address: r.contact_address ? String(r.contact_address) : '',
              sections: Array.isArray(sections) ? sections : [],
              updated_by: r.updated_by ? String(r.updated_by) : '',
              updated_at: r.updated_at ? String(r.updated_at) : '',
            } as LegalDocumentRecord;
          }
          if (Object.keys(docs).length > 0) {
            snapshot.legal_documents = docs as unknown as StoreData['legal_documents'];
          }
        }
      } catch {
        // Non-fatal
      }
    }

    if (tableSet.has('thai_holidays')) {
      try {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT `holiday_date`, `holiday_name`, `holiday_type` FROM `thai_holidays` ORDER BY `holiday_date` ASC');
        if (rows.length > 0) {
          const hmap: StoreData['thai_holidays'] = {};
          for (const r of rows) {
            const d = toSqlDateStr(r.holiday_date);
            if (!d) continue;
            hmap[d] = {
              holiday_date: d,
              holiday_name: String(r.holiday_name || ''),
              holiday_type: String(r.holiday_type || 'public'),
            };
          }
          snapshot.thai_holidays = hmap;
        }
      } catch {
        // Non-fatal
      }
    }

    return snapshot;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

async function getTableColumns(conn: Connection, tableName: string): Promise<Set<string>> {
  try {
    const [rows] = await conn.query<RowDataPacket[]>(`SHOW COLUMNS FROM \`${tableName}\``);
    return extractColumnNames(rows);
  } catch {
    return new Set<string>();
  }
}

async function addMissingColumns(
  conn: Connection,
  tableName: string,
  migrations: Array<{ name: string; ddl: string }>
): Promise<number> {
  const existing = await getTableColumns(conn, tableName);
  if (existing.size === 0) return 0;
  let added = 0;
  for (const m of migrations) {
    if (existing.has(m.name.toLowerCase())) continue;
    try {
      await conn.query(m.ddl);
      added++;
    } catch (err) {
      console.warn(`[MySQL] Failed to add column ${tableName}.${m.name}:`, err instanceof Error ? err.message : err);
    }
  }
  return added;
}

export async function mysqlSaveAppSettingStrict(
  configKey: string,
  value: unknown,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection({
    ...custom,
    connectTimeout: Math.max(custom?.connectTimeout || 0, 8000),
    bypassCircuitBreaker: true,
  });
  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS \`app_settings\` (
        \`config_key\` VARCHAR(100) NOT NULL,
        \`config_json\` LONGTEXT NOT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`config_key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    const jsonStr = JSON.stringify(value);
    const expectedBytes = Buffer.byteLength(jsonStr, 'utf8');
    const upsertSql = `INSERT INTO \`app_settings\` (\`config_key\`, \`config_json\`) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE \`config_json\` = VALUES(\`config_json\`)`;

    let needsLongTextUpgrade = false;
    try {
      await conn.query(upsertSql, [configKey, jsonStr]);
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string };
      const msg = String(e?.message || '');
      if (e?.code === 'ER_DATA_TOO_LONG' || /data too long/i.test(msg)) {
        needsLongTextUpgrade = true;
      } else {
        throw err;
      }
    }

    if (!needsLongTextUpgrade && expectedBytes > 60_000) {
      const [lenRows] = await conn.query<RowDataPacket[]>(
        'SELECT OCTET_LENGTH(`config_json`) AS byte_len FROM `app_settings` WHERE `config_key` = ? LIMIT 1',
        [configKey]
      );
      const savedLen = Number(lenRows[0]?.byte_len || 0);
      if (savedLen < expectedBytes) {
        needsLongTextUpgrade = true;
      }
    }

    if (needsLongTextUpgrade) {
      await conn.query(
        'ALTER TABLE `app_settings` MODIFY COLUMN `config_json` LONGTEXT NOT NULL'
      );
      await conn.query(upsertSql, [configKey, jsonStr]);
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlPatchAppSettingStrict<T extends object>(
  configKey: string,
  patch: Partial<T>,
  fallbackBase?: Partial<T>,
  custom?: Partial<MysqlConfig>
): Promise<T | null> {
  if (!isMysqlConfigured(custom)) return null;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS \`app_settings\` (
        \`config_key\` VARCHAR(100) NOT NULL,
        \`config_json\` LONGTEXT NOT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`config_key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await conn.beginTransaction();
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT `config_json` FROM `app_settings` WHERE `config_key` = ? LIMIT 1 FOR UPDATE',
      [configKey]
    );
    let remoteObj: Record<string, unknown> = {};
    const raw = rows[0]?.config_json ? String(rows[0].config_json) : '';
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          remoteObj = parsed as Record<string, unknown>;
        }
      } catch {
        remoteObj = {};
      }
    }
    const baseObj =
      fallbackBase && typeof fallbackBase === 'object' && !Array.isArray(fallbackBase)
        ? (fallbackBase as Record<string, unknown>)
        : {};
    const patchObj =
      patch && typeof patch === 'object' && !Array.isArray(patch)
        ? (patch as Record<string, unknown>)
        : {};
    const merged: Record<string, unknown> = {
      ...baseObj,
      ...remoteObj,
    };
    for (const key of Object.keys(merged)) {
      if (!/(secret|password|token|private_key)/i.test(key)) continue;
      if (Object.prototype.hasOwnProperty.call(patchObj, key) && patchObj[key] !== undefined) {
        continue;
      }
      const rv = remoteObj[key];
      const lv = baseObj[key];
      const remoteEmpty = rv === undefined || rv === null || (typeof rv === 'string' && rv.trim() === '');
      const localNonEmpty = typeof lv === 'string' && lv.trim() !== '';
      if (remoteEmpty && localNonEmpty) {
        merged[key] = lv;
      }
    }
    for (const [key, value] of Object.entries(patchObj)) {
      if (value !== undefined) {
        merged[key] = value;
      }
    }
    const jsonStr = JSON.stringify(merged);
    await conn.execute(
      `INSERT INTO \`app_settings\` (\`config_key\`, \`config_json\`) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE \`config_json\` = VALUES(\`config_json\`)`,
      [configKey, jsonStr]
    );
    await conn.commit();
    return merged as T;
  } catch (err) {
    await conn.rollback().catch(() => undefined);
    throw err;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlGetAppSetting<T = unknown>(
  configKey: string,
  custom?: Partial<MysqlConfig>
): Promise<T | null> {
  if (!isMysqlConfigured(custom)) return null;
  const conn = await openMysqlConnection(custom);
  try {
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT `config_json` FROM `app_settings` WHERE `config_key` = ? LIMIT 1',
      [configKey]
    );
    const raw = rows[0]?.config_json ? String(rows[0].config_json) : '';
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlTryClaimBackupSlot(
  slotKey: string,
  meta: Record<string, unknown>,
  cooldownMs = 110_000,
  custom?: Partial<MysqlConfig>
): Promise<boolean> {
  if (!isMysqlConfigured(custom)) return true;
  let conn: Connection | null = null;
  let gotLock = false;
  const lockName = 'dpmpry_backup_slot_claim';
  try {
    conn = await openMysqlConnection(custom);
    const [lockRows] = await conn.query('SELECT GET_LOCK(?, 5) AS acquired', [lockName]);
    const acquired = Number((lockRows as Array<{ acquired?: unknown }>)[0]?.acquired ?? 0);
    if (acquired !== 1) {
      return false;
    }
    gotLock = true;

    await conn.execute(`
      CREATE TABLE IF NOT EXISTS \`app_settings\` (
        \`config_key\` VARCHAR(100) NOT NULL,
        \`config_json\` LONGTEXT NOT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`config_key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const [rows] = await conn.query(
      'SELECT `config_json` FROM `app_settings` WHERE `config_key` = ? LIMIT 1',
      ['backup_schedule_last_slot']
    );
    const row = (rows as Array<{ config_json?: string }>)[0];
    if (row?.config_json) {
      try {
        const parsed = JSON.parse(row.config_json) as { slotKey?: string; claimedAtMs?: number };
        if (parsed.slotKey === slotKey) {
          return false;
        }
        if (Number.isFinite(parsed.claimedAtMs) && Date.now() - Number(parsed.claimedAtMs) < cooldownMs) {
          return false;
        }
      } catch {
        // ignore invalid json and allow overwrite
      }
    }

    const nextPayload = JSON.stringify({
      slotKey,
      claimedAtMs: Date.now(),
      claimedAt: new Date().toISOString(),
      ...meta,
    });
    await conn.execute(
      `INSERT INTO \`app_settings\` (\`config_key\`, \`config_json\`) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE \`config_json\` = VALUES(\`config_json\`)`,
      ['backup_schedule_last_slot', nextPayload]
    );
    return true;
  } catch (err) {
    console.warn('[MySQL] Failed to claim backup slot:', err instanceof Error ? err.message : err);
    return true;
  } finally {
    if (conn) {
      if (gotLock) {
        await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => undefined);
      }
      await conn.end().catch(() => undefined);
    }
  }
}

export async function mysqlSaveUserNotificationState(
  state: UserNotificationState,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const username = String(state?.username || '').trim();
  if (!username) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS \`user_notification_states\` (
        \`username\` VARCHAR(120) NOT NULL,
        \`read_ids_json\` LONGTEXT NOT NULL,
        \`dismissed_ids_json\` LONGTEXT NOT NULL,
        \`prefs_json\` TEXT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`username\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    const readJson = JSON.stringify(Array.isArray(state.read_ids) ? state.read_ids.slice(-500) : []);
    const dismissedJson = JSON.stringify(Array.isArray(state.dismissed_ids) ? state.dismissed_ids.slice(-500) : []);
    const prefsJson = state.prefs ? JSON.stringify(state.prefs) : null;
    const updatedAt = state.updated_at || formatDateTimeSQL(getBangkokNow());
    await conn.execute(
      `INSERT INTO \`user_notification_states\` (\`username\`, \`read_ids_json\`, \`dismissed_ids_json\`, \`prefs_json\`, \`updated_at\`)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`read_ids_json\` = VALUES(\`read_ids_json\`),
         \`dismissed_ids_json\` = VALUES(\`dismissed_ids_json\`),
         \`prefs_json\` = VALUES(\`prefs_json\`),
         \`updated_at\` = VALUES(\`updated_at\`)`,
      [username, readJson, dismissedJson, prefsJson, updatedAt]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveLegalDocument(
  doc: LegalDocumentRecord,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection({
    ...custom,
    connectTimeout: Math.max(custom?.connectTimeout || 0, 8000),
    bypassCircuitBreaker: true,
  });
  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS \`legal_documents\` (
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
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    const sectionsJson = JSON.stringify(doc.sections || []);
    const expectedBytes = Buffer.byteLength(sectionsJson, 'utf8');
    const upsertSql = `INSERT INTO \`legal_documents\` (
         \`doc_key\`, \`title\`, \`subtitle\`, \`version\`, \`effective_date\`,
         \`summary\`, \`contact_org\`, \`contact_email\`, \`contact_phone\`, \`contact_address\`,
         \`sections_json\`, \`updated_by\`, \`updated_at\`
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`title\` = VALUES(\`title\`),
         \`subtitle\` = VALUES(\`subtitle\`),
         \`version\` = VALUES(\`version\`),
         \`effective_date\` = VALUES(\`effective_date\`),
         \`summary\` = VALUES(\`summary\`),
         \`contact_org\` = VALUES(\`contact_org\`),
         \`contact_email\` = VALUES(\`contact_email\`),
         \`contact_phone\` = VALUES(\`contact_phone\`),
         \`contact_address\` = VALUES(\`contact_address\`),
         \`sections_json\` = VALUES(\`sections_json\`),
         \`updated_by\` = VALUES(\`updated_by\`),
         \`updated_at\` = VALUES(\`updated_at\`)`;
    const params = [
      doc.type,
      String(doc.title || '').slice(0, 255),
      doc.subtitle ? String(doc.subtitle).slice(0, 255) : null,
      String(doc.version || '1.0').slice(0, 32),
      String(doc.effective_date || '').slice(0, 20),
      doc.summary ? String(doc.summary) : null,
      doc.contact_org ? String(doc.contact_org).slice(0, 255) : null,
      doc.contact_email ? String(doc.contact_email).slice(0, 255) : null,
      doc.contact_phone ? String(doc.contact_phone).slice(0, 120) : null,
      doc.contact_address ? String(doc.contact_address).slice(0, 500) : null,
      sectionsJson,
      doc.updated_by ? String(doc.updated_by).slice(0, 150) : null,
      doc.updated_at ? String(doc.updated_at).slice(0, 30) : null,
    ];

    let needsLongTextUpgrade = false;
    try {
      await conn.query(upsertSql, params);
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string };
      const msg = String(e?.message || '');
      if (e?.code === 'ER_DATA_TOO_LONG' || /data too long/i.test(msg)) {
        needsLongTextUpgrade = true;
      } else {
        throw err;
      }
    }

    if (!needsLongTextUpgrade && expectedBytes > 60_000) {
      const [lenRows] = await conn.query<RowDataPacket[]>(
        'SELECT OCTET_LENGTH(`sections_json`) AS byte_len FROM `legal_documents` WHERE `doc_key` = ? LIMIT 1',
        [doc.type]
      );
      const savedLen = Number(lenRows[0]?.byte_len || 0);
      if (savedLen < expectedBytes) {
        needsLongTextUpgrade = true;
      }
    }

    if (needsLongTextUpgrade) {
      await conn.query(
        'ALTER TABLE `legal_documents` MODIFY COLUMN `sections_json` LONGTEXT NOT NULL'
      );
      await conn.query(upsertSql, params);
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveUser(user: User, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    let cols = await getTableColumns(conn, 'users');
    if (cols.size === 0) return;
    if (!cols.has('passkeys') && Array.isArray(user.passkeys)) {
      try {
        await conn.query('ALTER TABLE `users` ADD COLUMN `passkeys` LONGTEXT NULL DEFAULT NULL');
        cols = await getTableColumns(conn, 'users');
      } catch {
        // Ignore duplicate/permission error; active filter below prevents bad SQL
      }
    }
    const nowSql = formatDateTimeSQL(getBangkokNow());
    const candidates: Array<{ name: string; value: string | number | null; update: boolean }> = [
      { name: 'id', value: Number(user.id), update: false },
      { name: 'username', value: String(user.username || '').slice(0, 120), update: true },
      { name: 'password', value: String(user.password || ''), update: true },
      { name: 'first_name', value: String(user.first_name || '').slice(0, 150), update: true },
      { name: 'last_name', value: String(user.last_name || '').slice(0, 150), update: true },
      { name: 'nickname', value: user.nickname ? String(user.nickname).slice(0, 120) : null, update: true },
      { name: 'email', value: String(user.email || '').slice(0, 255), update: true },
      { name: 'position', value: user.position ? String(user.position).slice(0, 255) : null, update: true },
      { name: 'department', value: user.department ? String(user.department).slice(0, 255) : null, update: true },
      { name: 'ceremonial_team', value: user.ceremonial_team ? String(user.ceremonial_team).slice(0, 255) : null, update: true },
      { name: 'profile_image', value: (user.profile_image || user.avatar) || null, update: true },
      { name: 'person_id', value: user.person_id ?? null, update: true },
      { name: 'role', value: user.role || 'user', update: true },
      { name: 'report_compact_only', value: user.report_compact_only ? 1 : 0, update: true },
      { name: 'remember_token', value: user.remember_token || null, update: true },
      { name: 'remember_token_expires', value: user.remember_token_expires ? toSqlDateTimeStr(user.remember_token_expires) || null : null, update: true },
      { name: 'reset_token', value: user.reset_token || null, update: true },
      { name: 'reset_token_expires', value: user.reset_token_expires ? toSqlDateTimeStr(user.reset_token_expires) || null : null, update: true },
      { name: 'reset_otp_attempts', value: Number(user.reset_otp_attempts || 0), update: true },
      { name: 'reset_otp_last_sent_at', value: user.reset_otp_last_sent_at ? toSqlDateTimeStr(user.reset_otp_last_sent_at) || null : null, update: true },
      { name: 'totp_enabled', value: user.totp_enabled ? 1 : 0, update: true },
      { name: 'totp_secret', value: user.totp_secret || null, update: true },
      { name: 'totp_verified_at', value: user.totp_verified_at ? toSqlDateTimeStr(user.totp_verified_at) || null : null, update: true },
      { name: 'totp_backup_codes', value: Array.isArray(user.totp_backup_codes) ? JSON.stringify(user.totp_backup_codes) : null, update: true },
      { name: 'totp_last_used_step', value: user.totp_last_used_step ?? null, update: true },
      { name: 'passkeys', value: Array.isArray(user.passkeys) && user.passkeys.length > 0 ? JSON.stringify(user.passkeys) : null, update: true },
      { name: 'oauth_line_id', value: user.oauth_line_id ? String(user.oauth_line_id).slice(0, 128) : null, update: true },
      { name: 'oauth_facebook_id', value: user.oauth_facebook_id ? String(user.oauth_facebook_id).slice(0, 128) : null, update: true },
      { name: 'oauth_github_id', value: user.oauth_github_id ? String(user.oauth_github_id).slice(0, 128) : null, update: true },
      { name: 'oauth_google_id', value: user.oauth_google_id ? String(user.oauth_google_id).slice(0, 128) : null, update: true },
      { name: 'created_at', value: user.created_at ? toSqlDateTimeStr(user.created_at) || nowSql : nowSql, update: false },
    ];
    const active = candidates.filter((c) => cols.has(c.name.toLowerCase()));
    if (active.length === 0) return;
    const colSql = active.map((c) => `\`${c.name}\``).join(', ');
    const phSql = active.map(() => '?').join(', ');
    const updSql = active.filter((c) => c.update).map((c) => `\`${c.name}\` = VALUES(\`${c.name}\`)`).join(', ');
    await conn.execute(
      `INSERT INTO \`users\` (${colSql}) VALUES (${phSql}) ON DUPLICATE KEY UPDATE ${updSql}`,
      active.map((c) => c.value)
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteUser(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `users` WHERE `id` = ?', [Number(id)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSavePerson(person: ResponsiblePerson, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await getTableColumns(conn, 'responsible_persons');
    if (cols.size === 0) return;
    const firstNameVal = person.first_name ? String(person.first_name).trim().slice(0, 150) : null;
    const lastNameVal = person.last_name ? String(person.last_name).trim().slice(0, 150) : null;
    const fullNameVal =
      [firstNameVal, lastNameVal].filter(Boolean).join(' ').trim() ||
      (person.full_name ? String(person.full_name).trim() : null);
    const candidates: Array<{ name: string; value: string | number | null; update: boolean }> = [
      { name: 'id', value: Number(person.id), update: false },
      { name: 'name', value: String(person.name || '').slice(0, 255), update: true },
      { name: 'first_name', value: firstNameVal, update: true },
      { name: 'last_name', value: lastNameVal, update: true },
      { name: 'full_name', value: fullNameVal ? fullNameVal.slice(0, 255) : null, update: true },
      { name: 'nickname', value: person.nickname ? String(person.nickname).slice(0, 120) : null, update: true },
      { name: 'position', value: person.position ? String(person.position).slice(0, 255) : null, update: true },
      { name: 'acting_position', value: person.acting_position ? String(person.acting_position).slice(0, 255) : null, update: true },
      { name: 'acting_group', value: person.acting_group !== null && person.acting_group !== undefined ? Number(person.acting_group) : null, update: true },
      { name: 'is_transferred', value: person.is_transferred ? 1 : 0, update: true },
      { name: 'transfer_date', value: person.transfer_date ? toSqlDateStr(person.transfer_date) : null, update: true },
      { name: 'transfer_location', value: person.transfer_location ? String(person.transfer_location).slice(0, 255) : null, update: true },
      { name: 'transfer_note', value: person.transfer_note ? String(person.transfer_note) : null, update: true },
      { name: 'transfer_file_name', value: person.transfer_file_name ? String(person.transfer_file_name).slice(0, 255) : null, update: true },
      { name: 'email', value: String(person.email || '').slice(0, 180), update: true },
      { name: 'phone', value: person.phone ? String(person.phone).slice(0, 50) : null, update: true },
      { name: 'profile_image', value: (person.profile_image || person.avatar) || null, update: true },
      { name: 'line_target_id', value: person.line_target_id ? String(person.line_target_id).slice(0, 255) : null, update: true },
      { name: 'observance', value: String(person.observance || '').slice(0, 120), update: true },
      { name: 'status_category', value: person.status_category || 'normal', update: true },
      { name: 'leave_type', value: person.leave_type ? String(person.leave_type).slice(0, 120) : null, update: true },
      { name: 'location', value: person.location ? String(person.location).slice(0, 255) : null, update: true },
      { name: 'start_datetime', value: person.start_datetime ? toSqlDateTimeStr(person.start_datetime) || null : null, update: true },
      { name: 'end_datetime', value: person.end_datetime ? toSqlDateTimeStr(person.end_datetime) || null : null, update: true },
      { name: 'details', value: person.details ? String(person.details) : null, update: true },
      { name: 'is_office_staff', value: person.is_office_staff ?? 1, update: true },
      { name: 'group', value: person.group ?? 1, update: true },
    ];
    const active = candidates.filter((c) => cols.has(c.name.toLowerCase()));
    if (active.length === 0) return;
    const colSql = active.map((c) => `\`${c.name}\``).join(', ');
    const phSql = active.map(() => '?').join(', ');
    const updSql = active.filter((c) => c.update).map((c) => `\`${c.name}\` = VALUES(\`${c.name}\`)`).join(', ');
    await conn.execute(
      `INSERT INTO \`responsible_persons\` (${colSql}) VALUES (${phSql}) ON DUPLICATE KEY UPDATE ${updSql}`,
      active.map((c) => c.value)
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeletePerson(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `responsible_persons` WHERE `id` = ?', [Number(id)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlClearPersonDuty(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await getTableColumns(conn, 'responsible_persons');
    if (cols.size === 0) return;
    const sets: string[] = [];
    const params: Array<string | number | null> = [];
    if (cols.has('status_category')) { sets.push('`status_category` = ?'); params.push('normal'); }
    if (cols.has('leave_type')) { sets.push('`leave_type` = NULL'); }
    if (cols.has('location')) { sets.push('`location` = NULL'); }
    if (cols.has('start_datetime')) { sets.push('`start_datetime` = NULL'); }
    if (cols.has('end_datetime')) { sets.push('`end_datetime` = NULL'); }
    if (cols.has('details')) { sets.push('`details` = NULL'); }
    if (sets.length === 0) return;
    params.push(Number(id));
    await conn.execute(`UPDATE \`responsible_persons\` SET ${sets.join(', ')} WHERE \`id\` = ?`, params);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlExpireCompletedDutyStatuses(nowSQL: string, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await getTableColumns(conn, 'responsible_persons');
    if (!cols.has('status_category') || !cols.has('end_datetime')) return;
    await conn.execute(
      `UPDATE \`responsible_persons\`
       SET \`status_category\` = 'normal',
           \`leave_type\` = NULL,
           \`location\` = NULL,
           \`start_datetime\` = NULL,
           \`end_datetime\` = NULL,
           \`details\` = NULL
       WHERE \`status_category\` IN ('leave', 'travel')
         AND \`end_datetime\` IS NOT NULL
         AND \`end_datetime\` < ?`,
      [nowSQL]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveLeaveRecord(record: PersonLeaveRecord, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await getTableColumns(conn, 'person_leaves');
    if (cols.size === 0) return;
    const startDt = toSqlDateTimeStr(record.start_datetime) || formatDateTimeSQL(getBangkokNow());
    const endDt = toSqlDateTimeStr(record.end_datetime) || startDt;
    const remoteLeaveId = Number(record.mysql_leave_id || record.id);
    await conn.execute(
      `INSERT INTO \`person_leaves\` (\`id\`, \`person_id\`, \`leave_type\`, \`location\`, \`start_datetime\`, \`end_datetime\`, \`details\`, \`created_by\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`person_id\` = VALUES(\`person_id\`),
         \`leave_type\` = VALUES(\`leave_type\`),
         \`location\` = VALUES(\`location\`),
         \`start_datetime\` = VALUES(\`start_datetime\`),
         \`end_datetime\` = VALUES(\`end_datetime\`),
         \`details\` = VALUES(\`details\`)`,
      [
        remoteLeaveId,
        Number(record.person_id),
        String(record.leave_type || '').slice(0, 120),
        record.location ? String(record.location).slice(0, 255) : null,
        startDt,
        endDt,
        record.details ? String(record.details) : null,
        record.created_by ? String(record.created_by).slice(0, 100) : null,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteLeaveRecord(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `person_leaves` WHERE `id` = ?', [Number(id)]).catch(() => undefined);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveTravelRecord(record: PersonLeaveRecord, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await getTableColumns(conn, 'official_travels');
    if (cols.size === 0) return;
    const remoteTravelId = Number(record.mysql_travel_id || record.id);
    const startDt = toSqlDateTimeStr(record.start_datetime) || formatDateTimeSQL(getBangkokNow());
    const endDt = toSqlDateTimeStr(record.end_datetime) || startDt;
    if (cols.has('source_event_id')) {
      await conn.execute(
        `INSERT INTO \`official_travels\` (\`id\`, \`travel_type\`, \`location\`, \`start_datetime\`, \`end_datetime\`, \`details\`, \`source_event_id\`, \`created_by\`)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           \`travel_type\` = VALUES(\`travel_type\`),
           \`location\` = VALUES(\`location\`),
           \`start_datetime\` = VALUES(\`start_datetime\`),
           \`end_datetime\` = VALUES(\`end_datetime\`),
           \`details\` = VALUES(\`details\`),
           \`source_event_id\` = VALUES(\`source_event_id\`)`,
        [
          remoteTravelId,
          String(record.leave_type || 'ไปราชการ').slice(0, 120),
          record.location ? String(record.location).slice(0, 255) : null,
          startDt,
          endDt,
          record.details ? String(record.details) : null,
          record.source_event_id ?? null,
          record.created_by ? String(record.created_by).slice(0, 100) : null,
        ]
      );
    } else {
      await conn.execute(
        `INSERT INTO \`official_travels\` (\`id\`, \`travel_type\`, \`location\`, \`start_datetime\`, \`end_datetime\`, \`details\`, \`created_by\`)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           \`travel_type\` = VALUES(\`travel_type\`),
           \`location\` = VALUES(\`location\`),
           \`start_datetime\` = VALUES(\`start_datetime\`),
           \`end_datetime\` = VALUES(\`end_datetime\`),
           \`details\` = VALUES(\`details\`)`,
        [
          remoteTravelId,
          String(record.leave_type || 'ไปราชการ').slice(0, 120),
          record.location ? String(record.location).slice(0, 255) : null,
          startDt,
          endDt,
          record.details ? String(record.details) : null,
          record.created_by ? String(record.created_by).slice(0, 100) : null,
        ]
      );
    }
    const memberCols = await getTableColumns(conn, 'official_travel_members');
    if (memberCols.size > 0 && Number(record.person_id) > 0) {
      await conn.execute(
        'INSERT IGNORE INTO `official_travel_members` (`travel_id`, `person_id`) VALUES (?, ?)',
        [remoteTravelId, Number(record.person_id)]
      );
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteTravelRecord(
  remoteTravelId: number,
  custom?: Partial<MysqlConfig>,
  personId?: number
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const tid = Number(remoteTravelId);
    const memberCols = await getTableColumns(conn, 'official_travel_members');
    if (personId && Number(personId) > 0 && memberCols.size > 0) {
      await conn.execute(
        'DELETE FROM `official_travel_members` WHERE `travel_id` = ? AND `person_id` = ?',
        [tid, Number(personId)]
      ).catch(() => undefined);
      const [cntRows] = await conn.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS cnt FROM `official_travel_members` WHERE `travel_id` = ?',
        [tid]
      ).catch(() => [[] as RowDataPacket[]]);
      const remaining = Number(cntRows[0]?.cnt ?? 0);
      if (remaining > 0) return;
    }
    await conn.execute('DELETE FROM `official_travels` WHERE `id` = ?', [tid]).catch(() => undefined);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveCeremonialTeam(team: CeremonialTeam, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await getTableColumns(conn, 'ceremonial_teams');
    if (cols.size === 0) return;
    await conn.execute(
      `INSERT INTO \`ceremonial_teams\` (\`id\`, \`name\`, \`description\`, \`leader_id\`, \`member_ids\`, \`is_active\`, \`sort_order\`)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`name\` = VALUES(\`name\`),
         \`description\` = VALUES(\`description\`),
         \`leader_id\` = VALUES(\`leader_id\`),
         \`member_ids\` = VALUES(\`member_ids\`),
         \`is_active\` = VALUES(\`is_active\`),
         \`sort_order\` = VALUES(\`sort_order\`)`,
      [
        Number(team.id),
        String(team.name || '').slice(0, 255),
        team.description ? String(team.description).slice(0, 500) : null,
        team.leader_id ?? null,
        JSON.stringify(Array.isArray(team.member_ids) ? team.member_ids : []),
        team.is_active === false ? 0 : 1,
        Number(team.sort_order) || 0,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteCeremonialTeam(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `ceremonial_teams` WHERE `id` = ?', [Number(id)]).catch(() => undefined);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveBackupSchedule(item: BackupScheduledQueueItem, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    const cols = await getTableColumns(conn, 'backup_schedules');
    if (cols.size === 0) return;
    await conn.execute(
      `INSERT INTO \`backup_schedules\` (\`id\`, \`name\`, \`scope\`, \`frequency\`, \`weekday\`, \`time\`, \`retention_count\`, \`description\`, \`enabled\`, \`last_run_at\`, \`last_run_status\`, \`last_archive_name\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`name\` = VALUES(\`name\`),
         \`scope\` = VALUES(\`scope\`),
         \`frequency\` = VALUES(\`frequency\`),
         \`weekday\` = VALUES(\`weekday\`),
         \`time\` = VALUES(\`time\`),
         \`retention_count\` = VALUES(\`retention_count\`),
         \`description\` = VALUES(\`description\`),
         \`enabled\` = VALUES(\`enabled\`),
         \`last_run_at\` = VALUES(\`last_run_at\`),
         \`last_run_status\` = VALUES(\`last_run_status\`),
         \`last_archive_name\` = VALUES(\`last_archive_name\`)`,
      [
        Number(item.id),
        String(item.name || '').slice(0, 255),
        item.scope || 'full',
        item.frequency || 'daily',
        Number(item.weekday) || 0,
        String(item.time || '02:00').slice(0, 5),
        Number(item.retention_count) || 7,
        item.description ? String(item.description) : null,
        item.enabled ? 1 : 0,
        item.last_run_at ? String(item.last_run_at).slice(0, 30) : null,
        item.last_run_status ? String(item.last_run_status).slice(0, 255) : null,
        item.last_archive_name ? String(item.last_archive_name).slice(0, 255) : null,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteBackupSchedule(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `backup_schedules` WHERE `id` = ?', [Number(id)]).catch(() => undefined);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveCategory(cat: EventCategory, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(
      `INSERT INTO \`event_categories\` (\`id\`, \`name\`, \`color\`, \`icon\`)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`name\` = VALUES(\`name\`),
         \`color\` = VALUES(\`color\`),
         \`icon\` = VALUES(\`icon\`)`,
      [Number(cat.id), String(cat.name || '').slice(0, 150), String(cat.color || '#1e6fd9').slice(0, 32), String(cat.icon || 'bi-calendar-event').slice(0, 80)]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteCategory(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `event_categories` WHERE `id` = ?', [Number(id)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

const OPTION_TABLE_MAP: Record<string, { table: string; column: string }> = {
  department_options: { table: 'department_options', column: 'name' },
  chairman_options: { table: 'chairman_options', column: 'name' },
  dress_options: { table: 'dress_options', column: 'name' },
  position_options: { table: 'position_options', column: 'name' },
  group_options: { table: 'group_options', column: 'group_name' },
  observance_options: { table: 'observance_options', column: 'Name' },
};

export async function mysqlSaveSimpleOption(
  type: string,
  item: OptionItem & { Name?: string; group_name?: string },
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const fieldName = type.endsWith('_options') ? type : `${type}_options`;
  const mapping = OPTION_TABLE_MAP[fieldName];
  if (!mapping) return;
  const conn = await openMysqlConnection(custom);
  try {
    const val = String(item.name ?? item.Name ?? item.group_name ?? '').slice(0, 255);
    await conn.execute(
      `INSERT INTO \`${mapping.table}\` (\`id\`, \`${mapping.column}\`)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE \`${mapping.column}\` = VALUES(\`${mapping.column}\`)`,
      [Number(item.id), val]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteSimpleOption(
  type: string,
  id: number,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const fieldName = type.endsWith('_options') ? type : `${type}_options`;
  const mapping = OPTION_TABLE_MAP[fieldName];
  if (!mapping) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(`DELETE FROM \`${mapping.table}\` WHERE \`id\` = ?`, [Number(id)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveChangelog(entry: ChangelogEntry, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(
      `INSERT INTO \`changelog\` (\`id\`, \`version\`, \`release_date\`, \`changes\`, \`change_type\`, \`author\`)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`version\` = VALUES(\`version\`),
         \`release_date\` = VALUES(\`release_date\`),
         \`changes\` = VALUES(\`changes\`),
         \`change_type\` = VALUES(\`change_type\`),
         \`author\` = VALUES(\`author\`)`,
      [
        Number(entry.id),
        String(entry.version || '').slice(0, 64),
        toSqlDateStr(entry.release_date) || formatDateTimeSQL(getBangkokNow()).slice(0, 10),
        String(entry.changes || ''),
        String(entry.change_type || 'added').slice(0, 32),
        String(entry.author || '').slice(0, 120),
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteChangelog(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `changelog` WHERE `id` = ?', [Number(id)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeactivatePushSubscription(endpoint: string, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom) || !endpoint) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('UPDATE `push_subscriptions` SET `is_active` = 0 WHERE `endpoint` = ?', [endpoint]).catch(() => undefined);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveIntegrationSettings(settings: IntegrationSettings, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS \`integration_settings\` (
        \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
        \`settings_json\` LONGTEXT NOT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `).catch(() => undefined);
    await conn.execute(
      `INSERT INTO \`integration_settings\` (\`id\`, \`settings_json\`) VALUES (1, ?)
       ON DUPLICATE KEY UPDATE \`settings_json\` = VALUES(\`settings_json\`)`,
      [JSON.stringify(settings || {})]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveLineSchedule(sched: LineScheduledQueueItem, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(
      `INSERT INTO \`line_schedules\` (\`id\`, \`name\`, \`scope\`, \`frequency\`, \`time\`, \`target_id\`, \`description\`, \`enabled\`, \`last_run_at\`, \`last_run_status\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`name\` = VALUES(\`name\`),
         \`scope\` = VALUES(\`scope\`),
         \`frequency\` = VALUES(\`frequency\`),
         \`time\` = VALUES(\`time\`),
         \`target_id\` = VALUES(\`target_id\`),
         \`description\` = VALUES(\`description\`),
         \`enabled\` = VALUES(\`enabled\`),
         \`last_run_at\` = VALUES(\`last_run_at\`),
         \`last_run_status\` = VALUES(\`last_run_status\`)`,
      [
        Number(sched.id),
        String(sched.name || '').slice(0, 255),
        sched.scope || 'today',
        sched.frequency || 'daily',
        String(sched.time || '08:00').slice(0, 5),
        String(sched.target_id || '').slice(0, 255),
        sched.description || null,
        sched.enabled ? 1 : 0,
        sched.last_run_at ? String(sched.last_run_at).slice(0, 30) : null,
        sched.last_run_status ? String(sched.last_run_status).slice(0, 255) : null,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteLineSchedule(id: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute('DELETE FROM `line_schedules` WHERE `id` = ?', [Number(id)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveLineFlexConfig(cfg: LineFlexTemplateConfig, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS \`line_flex_config\` (
        \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
        \`config_json\` LONGTEXT NOT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `).catch(() => undefined);
    await conn.execute(
      `INSERT INTO \`line_flex_config\` (\`id\`, \`config_json\`) VALUES (1, ?)
       ON DUPLICATE KEY UPDATE \`config_json\` = VALUES(\`config_json\`)`,
      [JSON.stringify(cfg || {})]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveLineReplyConfig(cfg: LineReplyConfig, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS \`line_reply_config\` (
        \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
        \`config_json\` LONGTEXT NOT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `).catch(() => undefined);
    await conn.execute(
      `INSERT INTO \`line_reply_config\` (\`id\`, \`config_json\`) VALUES (1, ?)
       ON DUPLICATE KEY UPDATE \`config_json\` = VALUES(\`config_json\`)`,
      [JSON.stringify(cfg || {})]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function ensureApiManagementTables(conn: Connection): Promise<void> {
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`api_clients\` (
      \`id\` INT(11) NOT NULL AUTO_INCREMENT,
      \`name\` VARCHAR(255) NOT NULL,
      \`description\` TEXT NULL,
      \`contact_email\` VARCHAR(255) NULL,
      \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
      \`created_at\` VARCHAR(30) NULL,
      \`updated_at\` VARCHAR(30) NULL,
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`api_keys\` (
      \`id\` INT(11) NOT NULL AUTO_INCREMENT,
      \`client_id\` INT(11) NOT NULL,
      \`name\` VARCHAR(255) NOT NULL,
      \`key_prefix\` VARCHAR(50) NOT NULL,
      \`key_hash\` VARCHAR(64) NOT NULL,
      \`key_encrypted\` TEXT NULL,
      \`scopes_json\` LONGTEXT NOT NULL,
      \`ip_allowlist_json\` TEXT NULL,
      \`rate_limit_rpm\` INT(11) NOT NULL DEFAULT 60,
      \`expires_at\` VARCHAR(30) NULL,
      \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
      \`last_used_at\` VARCHAR(30) NULL,
      \`created_at\` VARCHAR(30) NULL,
      \`updated_at\` VARCHAR(30) NULL,
      PRIMARY KEY (\`id\`),
      INDEX \`idx_api_keys_hash\` (\`key_hash\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  await conn.execute('ALTER TABLE `api_keys` ADD COLUMN `key_encrypted` TEXT NULL AFTER `key_hash`').catch(() => undefined);
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`api_usage_logs\` (
      \`id\` INT(11) NOT NULL AUTO_INCREMENT,
      \`api_key_id\` INT(11) NULL,
      \`client_id\` INT(11) NULL,
      \`api_app_name\` VARCHAR(255) NULL,
      \`timestamp\` VARCHAR(30) NOT NULL,
      \`endpoint\` VARCHAR(255) NOT NULL,
      \`method\` VARCHAR(10) NOT NULL,
      \`status_code\` INT(11) NOT NULL,
      \`response_time_ms\` INT(11) NOT NULL,
      \`ip_address\` VARCHAR(50) NOT NULL,
      \`error_details\` TEXT NULL,
      PRIMARY KEY (\`id\`),
      INDEX \`idx_api_usage_timestamp\` (\`timestamp\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`api_webhooks\` (
      \`id\` INT(11) NOT NULL AUTO_INCREMENT,
      \`name\` VARCHAR(255) NOT NULL,
      \`url\` TEXT NOT NULL,
      \`secret\` VARCHAR(128) NOT NULL,
      \`events_json\` TEXT NOT NULL,
      \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
      \`retry_count\` INT(11) NOT NULL DEFAULT 3,
      \`created_at\` VARCHAR(30) NULL,
      \`updated_at\` VARCHAR(30) NULL,
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`api_webhook_logs\` (
      \`id\` INT(11) NOT NULL AUTO_INCREMENT,
      \`webhook_id\` INT(11) NOT NULL,
      \`event_type\` VARCHAR(100) NOT NULL,
      \`payload\` LONGTEXT NOT NULL,
      \`status_code\` INT(11) NOT NULL,
      \`response_body\` TEXT NULL,
      \`duration_ms\` INT(11) NOT NULL,
      \`success\` TINYINT(1) NOT NULL,
      \`attempt\` INT(11) NOT NULL,
      \`created_at\` VARCHAR(30) NULL,
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

export async function mysqlSaveApiClient(client: ApiClientRecord, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute(
      `INSERT INTO \`api_clients\` (\`id\`, \`name\`, \`description\`, \`contact_email\`, \`is_active\`, \`created_at\`, \`updated_at\`)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`name\` = VALUES(\`name\`),
         \`description\` = VALUES(\`description\`),
         \`contact_email\` = VALUES(\`contact_email\`),
         \`is_active\` = VALUES(\`is_active\`),
         \`updated_at\` = VALUES(\`updated_at\`)`,
      [
        client.id,
        client.name,
        client.description || null,
        client.contact_email || null,
        client.is_active ? 1 : 0,
        client.created_at,
        client.updated_at,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveApiKey(key: ApiKeyRecord, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute(
      `INSERT INTO \`api_keys\` (
         \`id\`, \`client_id\`, \`name\`, \`key_prefix\`, \`key_hash\`, \`key_encrypted\`,
         \`scopes_json\`, \`ip_allowlist_json\`, \`rate_limit_rpm\`,
         \`expires_at\`, \`is_active\`, \`last_used_at\`, \`created_at\`, \`updated_at\`
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`name\` = VALUES(\`name\`),
         \`key_prefix\` = VALUES(\`key_prefix\`),
         \`key_hash\` = VALUES(\`key_hash\`),
         \`key_encrypted\` = VALUES(\`key_encrypted\`),
         \`scopes_json\` = VALUES(\`scopes_json\`),
         \`ip_allowlist_json\` = VALUES(\`ip_allowlist_json\`),
         \`rate_limit_rpm\` = VALUES(\`rate_limit_rpm\`),
         \`expires_at\` = VALUES(\`expires_at\`),
         \`is_active\` = VALUES(\`is_active\`),
         \`last_used_at\` = VALUES(\`last_used_at\`),
         \`updated_at\` = VALUES(\`updated_at\`)`,
      [
        key.id,
        key.client_id,
        key.name,
        key.key_prefix,
        key.key_hash,
        key.key_encrypted || null,
        JSON.stringify(key.scopes || []),
        key.ip_allowlist ? JSON.stringify(key.ip_allowlist) : null,
        key.rate_limit_rpm || 60,
        key.expires_at || null,
        key.is_active ? 1 : 0,
        key.last_used_at || null,
        key.created_at,
        key.updated_at,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlToggleApiKey(keyId: number, isActive: boolean, updatedAt: string, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute(
      'UPDATE `api_keys` SET `is_active` = ?, `updated_at` = ? WHERE `id` = ?',
      [isActive ? 1 : 0, updatedAt, Number(keyId)]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveApiUsageLog(log: ApiUsageLogRecord, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute(
      `INSERT INTO \`api_usage_logs\` (
         \`id\`, \`api_key_id\`, \`client_id\`, \`api_app_name\`, \`timestamp\`,
         \`endpoint\`, \`method\`, \`status_code\`, \`response_time_ms\`, \`ip_address\`, \`error_details\`
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE \`response_time_ms\` = VALUES(\`response_time_ms\`)`,
      [
        log.id,
        log.api_key_id ?? null,
        log.client_id ?? null,
        log.api_app_name ?? null,
        log.timestamp,
        log.endpoint,
        log.method,
        log.status_code,
        log.response_time_ms,
        log.ip_address,
        log.error_details ?? null,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveApiWebhook(hook: ApiWebhookRecord, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute(
      `INSERT INTO \`api_webhooks\` (\`id\`, \`name\`, \`url\`, \`secret\`, \`events_json\`, \`is_active\`, \`retry_count\`, \`created_at\`, \`updated_at\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         \`name\` = VALUES(\`name\`),
         \`url\` = VALUES(\`url\`),
         \`events_json\` = VALUES(\`events_json\`),
         \`is_active\` = VALUES(\`is_active\`),
         \`retry_count\` = VALUES(\`retry_count\`),
         \`updated_at\` = VALUES(\`updated_at\`)`,
      [
        hook.id,
        hook.name,
        hook.url,
        hook.secret,
        JSON.stringify(hook.events || []),
        hook.is_active ? 1 : 0,
        hook.retry_count || 3,
        hook.created_at,
        hook.updated_at,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveApiWebhookLog(log: ApiWebhookLogRecord, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute(
      `INSERT INTO \`api_webhook_logs\` (
         \`id\`, \`webhook_id\`, \`event_type\`, \`payload\`, \`status_code\`, \`response_body\`, \`duration_ms\`, \`success\`, \`attempt\`, \`created_at\`
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        log.id,
        log.webhook_id,
        log.event_type,
        log.payload,
        log.status_code,
        log.response_body ?? null,
        log.duration_ms,
        log.success ? 1 : 0,
        log.attempt,
        log.created_at,
      ]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteApiKey(keyId: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute('DELETE FROM `api_keys` WHERE `id` = ?', [Number(keyId)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlToggleApiWebhook(hookId: number, isActive: boolean, updatedAt: string, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute(
      'UPDATE `api_webhooks` SET `is_active` = ?, `updated_at` = ? WHERE `id` = ?',
      [isActive ? 1 : 0, updatedAt, Number(hookId)]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteApiWebhook(hookId: number, custom?: Partial<MysqlConfig>): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureApiManagementTables(conn).catch(() => undefined);
    await conn.execute('DELETE FROM `api_webhooks` WHERE `id` = ?', [Number(hookId)]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlUpgradeSchema(
  custom?: Partial<MysqlConfig>
): Promise<{ ok: boolean; message: string; applied: number; status: string }> {
  if (!isMysqlConfigured(custom)) {
    return {
      ok: false,
      message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ MySQL',
      applied: 0,
      status: 'unconfigured',
    };
  }
  const conn = await openMysqlConnection(custom);
  let applied = 0;
  try {
    const [tablesBeforeRaw] = await conn.query<RowDataPacket[]>('SHOW TABLES');
    const tablesBefore = new Set(tablesBeforeRaw.map((r) => String(Object.values(r)[0] || '').toLowerCase()));

    const createStatements: Array<{ name: string; sql: string }> = [
      {
        name: 'api_clients',
        sql: `CREATE TABLE IF NOT EXISTS \`api_clients\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(255) NOT NULL,
          \`description\` TEXT NULL,
          \`contact_email\` VARCHAR(255) NULL,
          \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
          \`created_at\` VARCHAR(30) NULL,
          \`updated_at\` VARCHAR(30) NULL,
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'api_keys',
        sql: `CREATE TABLE IF NOT EXISTS \`api_keys\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`client_id\` INT(11) NOT NULL,
          \`name\` VARCHAR(255) NOT NULL,
          \`key_prefix\` VARCHAR(50) NOT NULL,
          \`key_hash\` VARCHAR(64) NOT NULL,
          \`key_encrypted\` TEXT NULL,
          \`scopes_json\` LONGTEXT NOT NULL,
          \`ip_allowlist_json\` TEXT NULL,
          \`rate_limit_rpm\` INT(11) NOT NULL DEFAULT 60,
          \`expires_at\` VARCHAR(30) NULL,
          \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
          \`last_used_at\` VARCHAR(30) NULL,
          \`created_at\` VARCHAR(30) NULL,
          \`updated_at\` VARCHAR(30) NULL,
          PRIMARY KEY (\`id\`),
          INDEX \`idx_api_keys_hash\` (\`key_hash\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'api_usage_logs',
        sql: `CREATE TABLE IF NOT EXISTS \`api_usage_logs\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`api_key_id\` INT(11) NULL,
          \`client_id\` INT(11) NULL,
          \`api_app_name\` VARCHAR(255) NULL,
          \`timestamp\` VARCHAR(30) NOT NULL,
          \`endpoint\` VARCHAR(255) NOT NULL,
          \`method\` VARCHAR(10) NOT NULL,
          \`status_code\` INT(11) NOT NULL,
          \`response_time_ms\` INT(11) NOT NULL,
          \`ip_address\` VARCHAR(50) NOT NULL,
          \`error_details\` TEXT NULL,
          PRIMARY KEY (\`id\`),
          INDEX \`idx_api_usage_timestamp\` (\`timestamp\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'api_webhooks',
        sql: `CREATE TABLE IF NOT EXISTS \`api_webhooks\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(255) NOT NULL,
          \`url\` TEXT NOT NULL,
          \`secret\` VARCHAR(128) NOT NULL,
          \`events_json\` TEXT NOT NULL,
          \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
          \`retry_count\` INT(11) NOT NULL DEFAULT 3,
          \`created_at\` VARCHAR(30) NULL,
          \`updated_at\` VARCHAR(30) NULL,
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'api_webhook_logs',
        sql: `CREATE TABLE IF NOT EXISTS \`api_webhook_logs\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`webhook_id\` INT(11) NOT NULL,
          \`event_type\` VARCHAR(100) NOT NULL,
          \`payload\` LONGTEXT NOT NULL,
          \`status_code\` INT(11) NOT NULL,
          \`response_body\` TEXT NULL,
          \`duration_ms\` INT(11) NOT NULL,
          \`success\` TINYINT(1) NOT NULL,
          \`attempt\` INT(11) NOT NULL,
          \`created_at\` VARCHAR(30) NULL,
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'app_settings',
        sql: `CREATE TABLE IF NOT EXISTS \`app_settings\` (
          \`config_key\` VARCHAR(100) NOT NULL,
          \`config_json\` LONGTEXT NOT NULL,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`config_key\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'compact_custom_tasks',
        sql: `CREATE TABLE IF NOT EXISTS \`compact_custom_tasks\` (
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
          PRIMARY KEY (\`id\`),
          INDEX \`idx_compact_custom_tasks_date\` (\`date\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'compact_event_additions',
        sql: `CREATE TABLE IF NOT EXISTS \`compact_event_additions\` (
          \`event_id\` INT(11) NOT NULL,
          \`sub_items_json\` LONGTEXT NOT NULL,
          \`operator_override\` VARCHAR(500) NULL DEFAULT NULL,
          \`note_override\` TEXT NULL,
          \`updated_by\` VARCHAR(150) NULL DEFAULT NULL,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`event_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'legal_documents',
        sql: `CREATE TABLE IF NOT EXISTS \`legal_documents\` (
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
      },
      {
        name: 'position_options',
        sql: `CREATE TABLE IF NOT EXISTS \`position_options\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(255) NOT NULL,
          \`sort_order\` INT(11) NOT NULL DEFAULT 0,
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`uq_position_name\` (\`name\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'ceremonial_teams',
        sql: `CREATE TABLE IF NOT EXISTS \`ceremonial_teams\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(255) NOT NULL,
          \`description\` VARCHAR(500) NULL DEFAULT NULL,
          \`leader_id\` INT(11) NULL DEFAULT NULL,
          \`member_ids\` TEXT NULL,
          \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
          \`sort_order\` INT(11) NOT NULL DEFAULT 0,
          \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'thai_holidays',
        sql: `CREATE TABLE IF NOT EXISTS \`thai_holidays\` (
          \`holiday_date\` DATE NOT NULL,
          \`holiday_name\` VARCHAR(255) NOT NULL,
          \`holiday_type\` VARCHAR(50) NOT NULL DEFAULT 'public',
          \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`holiday_date\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'user_notification_states',
        sql: `CREATE TABLE IF NOT EXISTS \`user_notification_states\` (
          \`username\` VARCHAR(120) NOT NULL,
          \`read_ids_json\` LONGTEXT NOT NULL,
          \`dismissed_ids_json\` LONGTEXT NOT NULL,
          \`prefs_json\` TEXT NULL,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`username\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'person_leaves',
        sql: `CREATE TABLE IF NOT EXISTS \`person_leaves\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`person_id\` INT(11) NOT NULL,
          \`leave_type\` VARCHAR(120) NOT NULL,
          \`location\` VARCHAR(255) NULL DEFAULT NULL,
          \`start_datetime\` DATETIME NOT NULL,
          \`end_datetime\` DATETIME NOT NULL,
          \`details\` TEXT NULL,
          \`created_by\` VARCHAR(100) NULL DEFAULT NULL,
          \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`id\`),
          INDEX \`idx_person_leaves_person_date\` (\`person_id\`, \`start_datetime\`, \`end_datetime\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'official_travels',
        sql: `CREATE TABLE IF NOT EXISTS \`official_travels\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`travel_type\` VARCHAR(120) NOT NULL,
          \`location\` VARCHAR(255) NULL DEFAULT NULL,
          \`start_datetime\` DATETIME NOT NULL,
          \`end_datetime\` DATETIME NOT NULL,
          \`details\` TEXT NULL,
          \`source_event_id\` INT(11) NULL DEFAULT NULL,
          \`created_by\` VARCHAR(100) NULL DEFAULT NULL,
          \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`id\`),
          INDEX \`idx_official_travels_dates\` (\`start_datetime\`, \`end_datetime\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'official_travel_members',
        sql: `CREATE TABLE IF NOT EXISTS \`official_travel_members\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`travel_id\` INT(11) NOT NULL,
          \`person_id\` INT(11) NOT NULL,
          \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`uq_travel_member\` (\`travel_id\`, \`person_id\`),
          INDEX \`idx_travel_member_person\` (\`person_id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'line_schedules',
        sql: `CREATE TABLE IF NOT EXISTS \`line_schedules\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(255) NOT NULL,
          \`scope\` ENUM('today', 'tomorrow', 'both', 'week') NOT NULL DEFAULT 'today',
          \`frequency\` ENUM('daily', 'weekdays', 'weekends') NOT NULL DEFAULT 'daily',
          \`time\` CHAR(5) NOT NULL DEFAULT '08:00',
          \`target_id\` VARCHAR(255) NULL DEFAULT '',
          \`description\` TEXT NULL,
          \`enabled\` TINYINT(1) NOT NULL DEFAULT 1,
          \`last_run_at\` VARCHAR(30) NULL DEFAULT NULL,
          \`last_run_status\` VARCHAR(255) NULL DEFAULT NULL,
          \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'line_flex_config',
        sql: `CREATE TABLE IF NOT EXISTS \`line_flex_config\` (
          \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
          \`config_json\` LONGTEXT NOT NULL,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'line_reply_config',
        sql: `CREATE TABLE IF NOT EXISTS \`line_reply_config\` (
          \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
          \`config_json\` LONGTEXT NOT NULL,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'integration_settings',
        sql: `CREATE TABLE IF NOT EXISTS \`integration_settings\` (
          \`id\` INT(11) NOT NULL PRIMARY KEY DEFAULT 1,
          \`settings_json\` LONGTEXT NOT NULL,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'backup_schedules',
        sql: `CREATE TABLE IF NOT EXISTS \`backup_schedules\` (
          \`id\` INT(11) NOT NULL AUTO_INCREMENT,
          \`name\` VARCHAR(255) NOT NULL,
          \`scope\` ENUM('full', 'database_only', 'web_only') NOT NULL DEFAULT 'full',
          \`frequency\` ENUM('daily', 'weekdays', 'weekends', 'weekly') NOT NULL DEFAULT 'daily',
          \`weekday\` TINYINT(1) NOT NULL DEFAULT 0,
          \`time\` CHAR(5) NOT NULL DEFAULT '02:00',
          \`retention_count\` INT(11) NOT NULL DEFAULT 7,
          \`description\` TEXT NULL,
          \`enabled\` TINYINT(1) NOT NULL DEFAULT 1,
          \`last_run_at\` VARCHAR(30) NULL DEFAULT NULL,
          \`last_run_status\` VARCHAR(255) NULL DEFAULT NULL,
          \`last_archive_name\` VARCHAR(255) NULL DEFAULT NULL,
          \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`id\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
      {
        name: 'app_sessions',
        sql: `CREATE TABLE IF NOT EXISTS \`app_sessions\` (
          \`sid\` VARCHAR(128) NOT NULL,
          \`payload_json\` LONGTEXT NOT NULL,
          \`expires_at\` BIGINT NOT NULL,
          \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (\`sid\`),
          INDEX \`idx_app_sessions_expires\` (\`expires_at\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
      },
    ];

    for (const t of createStatements) {
      if (!tablesBefore.has(t.name)) {
        await conn.execute(t.sql);
        applied++;
      }
    }

    if (tablesBefore.has('events')) {
      const colsBefore = await getTableColumns(conn, 'events');
      const colsAfter = await ensureEventColumns(conn);
      if (colsAfter.size > colsBefore.size) {
        applied += colsAfter.size - colsBefore.size;
      }

      const [idxRows] = await conn.query<RowDataPacket[]>('SHOW INDEX FROM `events`');
      const idxNames = new Set(idxRows.map((r) => String(r.Key_name || '').toLowerCase()));
      const indexes: Array<{ name: string; ddl: string }> = [
        { name: 'idx_events_deleted_date', ddl: 'CREATE INDEX `idx_events_deleted_date` ON `events` (`is_deleted`, `date`)' },
        { name: 'idx_events_status_date', ddl: 'CREATE INDEX `idx_events_status_date` ON `events` (`status`, `date`)' },
        { name: 'idx_events_updated', ddl: 'CREATE INDEX `idx_events_updated` ON `events` (`updated`)' },
        { name: 'idx_events_gcal_id', ddl: 'CREATE INDEX `idx_events_gcal_id` ON `events` (`google_calendar_event_id`)' },
      ];
      for (const idx of indexes) {
        if (!idxNames.has(idx.name)) {
          await conn.query(idx.ddl).catch(() => undefined);
          applied++;
        }
      }
    }

    if (tablesBefore.has('responsible_persons')) {
      applied += await addMissingColumns(conn, 'responsible_persons', [
        { name: 'first_name', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `first_name` VARCHAR(150) NULL DEFAULT NULL AFTER `name`' },
        { name: 'last_name', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `last_name` VARCHAR(150) NULL DEFAULT NULL AFTER `first_name`' },
        { name: 'full_name', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `full_name` VARCHAR(255) NULL DEFAULT NULL AFTER `last_name`' },
        { name: 'nickname', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `nickname` VARCHAR(120) NULL DEFAULT NULL' },
        { name: 'position', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `position` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'acting_position', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `acting_position` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'acting_group', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `acting_group` INT(11) NULL DEFAULT NULL' },
        { name: 'is_transferred', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `is_transferred` TINYINT(1) NOT NULL DEFAULT 0' },
        { name: 'transfer_date', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `transfer_date` DATE NULL DEFAULT NULL' },
        { name: 'transfer_location', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `transfer_location` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'transfer_note', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `transfer_note` TEXT NULL' },
        { name: 'transfer_file_name', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `transfer_file_name` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'phone', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `phone` VARCHAR(50) NULL DEFAULT NULL' },
        { name: 'profile_image', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `profile_image` LONGTEXT NULL' },
        { name: 'line_target_id', ddl: 'ALTER TABLE `responsible_persons` ADD COLUMN `line_target_id` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'status_category', ddl: "ALTER TABLE `responsible_persons` ADD COLUMN `status_category` ENUM('normal','leave','travel') NOT NULL DEFAULT 'normal'" },
      ]);
    }

    if (tablesBefore.has('users')) {
      applied += await addMissingColumns(conn, 'users', [
        { name: 'nickname', ddl: 'ALTER TABLE `users` ADD COLUMN `nickname` VARCHAR(120) NULL DEFAULT NULL' },
        { name: 'profile_image', ddl: 'ALTER TABLE `users` ADD COLUMN `profile_image` LONGTEXT NULL' },
        { name: 'person_id', ddl: 'ALTER TABLE `users` ADD COLUMN `person_id` INT(11) NULL DEFAULT NULL' },
        { name: 'department', ddl: 'ALTER TABLE `users` ADD COLUMN `department` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'ceremonial_team', ddl: 'ALTER TABLE `users` ADD COLUMN `ceremonial_team` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'remember_token', ddl: 'ALTER TABLE `users` ADD COLUMN `remember_token` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'remember_token_expires', ddl: 'ALTER TABLE `users` ADD COLUMN `remember_token_expires` DATETIME NULL DEFAULT NULL' },
        { name: 'reset_token', ddl: 'ALTER TABLE `users` ADD COLUMN `reset_token` VARCHAR(255) NULL DEFAULT NULL' },
        { name: 'reset_token_expires', ddl: 'ALTER TABLE `users` ADD COLUMN `reset_token_expires` DATETIME NULL DEFAULT NULL' },
        { name: 'reset_otp_attempts', ddl: 'ALTER TABLE `users` ADD COLUMN `reset_otp_attempts` INT(11) NOT NULL DEFAULT 0' },
        { name: 'reset_otp_last_sent_at', ddl: 'ALTER TABLE `users` ADD COLUMN `reset_otp_last_sent_at` DATETIME NULL DEFAULT NULL' },
        { name: 'report_compact_only', ddl: 'ALTER TABLE `users` ADD COLUMN `report_compact_only` TINYINT(1) NOT NULL DEFAULT 0' },
        { name: 'totp_enabled', ddl: 'ALTER TABLE `users` ADD COLUMN `totp_enabled` TINYINT(1) NOT NULL DEFAULT 0' },
        { name: 'totp_secret', ddl: 'ALTER TABLE `users` ADD COLUMN `totp_secret` TEXT NULL DEFAULT NULL' },
        { name: 'totp_verified_at', ddl: 'ALTER TABLE `users` ADD COLUMN `totp_verified_at` DATETIME NULL DEFAULT NULL' },
        { name: 'totp_backup_codes', ddl: 'ALTER TABLE `users` ADD COLUMN `totp_backup_codes` LONGTEXT NULL DEFAULT NULL' },
        { name: 'totp_last_used_step', ddl: 'ALTER TABLE `users` ADD COLUMN `totp_last_used_step` BIGINT NULL DEFAULT NULL' },
        { name: 'oauth_line_id', ddl: 'ALTER TABLE `users` ADD COLUMN `oauth_line_id` VARCHAR(128) NULL DEFAULT NULL' },
        { name: 'oauth_facebook_id', ddl: 'ALTER TABLE `users` ADD COLUMN `oauth_facebook_id` VARCHAR(128) NULL DEFAULT NULL' },
        { name: 'oauth_github_id', ddl: 'ALTER TABLE `users` ADD COLUMN `oauth_github_id` VARCHAR(128) NULL DEFAULT NULL' },
        { name: 'oauth_google_id', ddl: 'ALTER TABLE `users` ADD COLUMN `oauth_google_id` VARCHAR(128) NULL DEFAULT NULL' },
        { name: 'passkeys', ddl: 'ALTER TABLE `users` ADD COLUMN `passkeys` LONGTEXT NULL DEFAULT NULL' },
      ]);
    }

    if (tablesBefore.has('official_travels')) {
      applied += await addMissingColumns(conn, 'official_travels', [
        { name: 'source_event_id', ddl: 'ALTER TABLE `official_travels` ADD COLUMN `source_event_id` INT(11) NULL DEFAULT NULL' },
      ]);
    }

    if (tablesBefore.has('group_options')) {
      try {
        const [zeroRows] = await conn.query<RowDataPacket[]>('SELECT `id` FROM `group_options` WHERE `id` = 0 LIMIT 1');
        if (zeroRows.length === 0) {
          const [modeRows] = await conn.query<RowDataPacket[]>('SELECT @@SESSION.sql_mode AS m');
          const prevMode = String(modeRows[0]?.m || '');
          const nextMode = [prevMode, 'NO_AUTO_VALUE_ON_ZERO'].filter(Boolean).join(',');
          await conn.query('SET SESSION sql_mode = ?', [nextMode]);
          await conn.execute("INSERT IGNORE INTO `group_options` (`id`, `group_name`) VALUES (0, 'ผู้บริหาร')");
          await conn.query('SET SESSION sql_mode = ?', [prevMode]);
          applied++;
        }
        const [delRes] = await conn.execute(
          `DELETE FROM \`group_options\`
           WHERE \`group_name\` = 'ผู้บริหาร' AND \`id\` <> 0
             AND \`id\` NOT IN (SELECT DISTINCT \`group\` FROM \`responsible_persons\` WHERE \`group\` IS NOT NULL)
             AND \`id\` NOT IN (SELECT DISTINCT \`acting_group\` FROM \`responsible_persons\` WHERE \`acting_group\` IS NOT NULL)`
        );
        if (Number((delRes as { affectedRows?: number })?.affectedRows || 0) > 0) applied++;
      } catch {
        // Non-fatal
      }
    }

    // Migrate legacy or missing role_permissions JSON in app_settings to full Dual-Layer RBAC schema
    try {
      const [permRows] = await conn.query<RowDataPacket[]>(
        'SELECT `config_json` FROM `app_settings` WHERE `config_key` = ? LIMIT 1',
        ['role_permissions']
      );
      if (permRows.length === 0) {
        const defaults = normalizeRolePermissions();
        await conn.execute(
          'INSERT IGNORE INTO `app_settings` (`config_key`, `config_json`) VALUES (?, ?)',
          ['role_permissions', JSON.stringify(defaults)]
        );
        applied++;
      } else if (permRows[0]?.config_json) {
        const rawStr = String(permRows[0].config_json);
        const parsed = JSON.parse(rawStr) as Partial<RolePermissionsMap>;
        const upgraded = normalizeRolePermissions(parsed);
        const upgradedStr = JSON.stringify(upgraded);
        if (upgradedStr !== rawStr) {
          await conn.execute(
            'UPDATE `app_settings` SET `config_json` = ? WHERE `config_key` = ?',
            [upgradedStr, 'role_permissions']
          );
          applied++;
        }
      }
    } catch {
      // Non-fatal if app_settings.role_permissions cannot be upgraded
    }

    return {
      ok: true,
      message:
        applied > 0
          ? `ตรวจสอบและอัปเกรด Schema MySQL เรียบร้อยแล้ว (${applied} รายการ)`
          : 'โครงสร้างฐานข้อมูล MySQL ครบถ้วนและพร้อมใช้งานแล้ว',
      applied,
      status: 'synced',
    };
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlFetchPersonnelAndLookups(
  custom?: Partial<MysqlConfig>
): Promise<Partial<StoreData>> {
  if (!isMysqlConfigured(custom)) return {};
  const conn = await openMysqlConnection(custom);
  const out: Partial<StoreData> = {};
  try {
    const [tablesRaw] = await conn.query<RowDataPacket[]>('SHOW TABLES');
    const tables = new Set(tablesRaw.map((r) => String(Object.values(r)[0] || '').toLowerCase()));

    if (tables.has('responsible_persons')) {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM `responsible_persons` ORDER BY `id` ASC');
      if (rows.length > 0) {
        out.responsible_persons = rows.map((r) => {
          const firstName = r.first_name ? String(r.first_name).trim() : null;
          const lastName = r.last_name ? String(r.last_name).trim() : null;
          const composedFull = [firstName, lastName].filter(Boolean).join(' ').trim();
          return {
          id: Number(r.id),
          name: String(r.name || ''),
          first_name: firstName,
          last_name: lastName,
          full_name: composedFull || (r.full_name ? String(r.full_name) : null),
          nickname: r.nickname ? String(r.nickname) : null,
          position: String(r.position || ''),
          acting_position: r.acting_position ? String(r.acting_position) : null,
          acting_group: r.acting_group !== null && r.acting_group !== undefined ? Number(r.acting_group) : null,
          is_transferred: Number(r.is_transferred) ? 1 : 0,
          transfer_date: r.transfer_date ? toSqlDateStr(r.transfer_date) : null,
          transfer_location: r.transfer_location ? String(r.transfer_location) : null,
          transfer_note: r.transfer_note ? String(r.transfer_note) : null,
          transfer_file_name: r.transfer_file_name ? String(r.transfer_file_name) : null,
          email: String(r.email || ''),
          phone: String(r.phone || ''),
          profile_image: r.profile_image ? String(r.profile_image) : undefined,
          line_target_id: r.line_target_id ? String(r.line_target_id) : undefined,
          observance: String(r.observance || ''),
          status_category: (r.status_category === 'leave' || r.status_category === 'travel' ? r.status_category : 'normal'),
          leave_type: r.leave_type ? String(r.leave_type) : null,
          location: r.location ? String(r.location) : null,
          start_datetime: r.start_datetime ? toSqlDateTimeStr(r.start_datetime) : null,
          end_datetime: r.end_datetime ? toSqlDateTimeStr(r.end_datetime) : null,
          details: r.details ? String(r.details) : null,
          is_office_staff: r.is_office_staff !== undefined ? Number(r.is_office_staff) : 1,
          group: r.group !== undefined ? Number(r.group) : 1,
        };
        });
      }
    }

    const fetchOption = async (table: string, col: string): Promise<OptionItem[] | null> => {
      if (!tables.has(table)) return null;
      const [rows] = await conn.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY \`id\` ASC`);
      if (rows.length === 0) return null;
      return rows.map((r) => {
        const label = String(r[col] ?? r.name ?? r.Name ?? r.group_name ?? '');
        return {
          id: Number(r.id),
          name: label,
          ...(col === 'Name' ? { Name: label } : {}),
          ...(col === 'group_name' ? { group_name: label } : {}),
        };
      });
    };

    const pos = await fetchOption('position_options', 'name');
    if (pos) out.position_options = pos;
    const grp = await fetchOption('group_options', 'group_name');
    if (grp) out.group_options = grp;
    const dept = await fetchOption('department_options', 'name');
    if (dept) out.department_options = dept;
    const chair = await fetchOption('chairman_options', 'name');
    if (chair) out.chairman_options = chair;
    const dress = await fetchOption('dress_options', 'name');
    if (dress) out.dress_options = dress;
    const obs = await fetchOption('observance_options', 'Name');
    if (obs) out.observance_options = obs.map((o) => ({ id: o.id, Name: o.name }));

    return out;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

async function ensureAuditLogsTable(conn: Connection): Promise<void> {
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`audit_logs\` (
      \`id\` INT(11) NOT NULL AUTO_INCREMENT,
      \`username\` VARCHAR(120) NOT NULL DEFAULT '',
      \`actor_name\` VARCHAR(255) NOT NULL DEFAULT '',
      \`action\` VARCHAR(100) NOT NULL DEFAULT '',
      \`target_type\` VARCHAR(64) NOT NULL DEFAULT '',
      \`target_id\` VARCHAR(120) NULL DEFAULT NULL,
      \`detail\` TEXT NULL,
      \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  const [cols] = await conn.query<RowDataPacket[]>('SHOW COLUMNS FROM `audit_logs`');
  const colSet = new Set(cols.map((c) => String(c.Field || '').toLowerCase()));
  const missing: Array<[string, string]> = [
    ['username', "VARCHAR(120) NOT NULL DEFAULT ''"],
    ['actor_name', "VARCHAR(255) NOT NULL DEFAULT ''"],
    ['action', "VARCHAR(100) NOT NULL DEFAULT ''"],
    ['target_type', "VARCHAR(64) NOT NULL DEFAULT ''"],
    ['target_id', 'VARCHAR(120) NULL DEFAULT NULL'],
    ['detail', 'TEXT NULL'],
    ['created_at', 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP'],
  ];
  for (const [colName, colDef] of missing) {
    if (!colSet.has(colName)) {
      await conn.execute(`ALTER TABLE \`audit_logs\` ADD COLUMN \`${colName}\` ${colDef}`).catch(() => undefined);
    }
  }

  // Ensure target_id and detail columns allow NULL if legacy schema had NOT NULL
  for (const col of cols) {
    const colName = String(col.Field || '').toLowerCase();
    if (colName === 'target_id' && String(col.Null || '').toUpperCase() === 'NO') {
      try {
        await conn.execute('ALTER TABLE `audit_logs` MODIFY COLUMN `target_id` VARCHAR(120) NULL DEFAULT NULL');
      } catch (err) {
        console.warn('[MySQL] Could not alter audit_logs.target_id to nullable:', err instanceof Error ? err.message : err);
      }
    }
    if (colName === 'detail' && String(col.Null || '').toUpperCase() === 'NO') {
      try {
        await conn.execute('ALTER TABLE `audit_logs` MODIFY COLUMN `detail` TEXT NULL');
      } catch {
        // non-fatal
      }
    }
  }
}

export async function mysqlInsertAuditLog(
  entry: AuditLogEntry,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureAuditLogsTable(conn);
    const targetIdVal =
      entry.target_id !== null && entry.target_id !== undefined && String(entry.target_id).trim() !== ''
        ? String(entry.target_id).slice(0, 120)
        : null;

    try {
      await conn.execute(
        `INSERT INTO \`audit_logs\` (\`username\`, \`actor_name\`, \`action\`, \`target_type\`, \`target_id\`, \`detail\`, \`created_at\`)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          String(entry.username || '').slice(0, 120),
          String(entry.actor_name || '').slice(0, 255),
          String(entry.action || '').slice(0, 100),
          String(entry.target_type || '').slice(0, 64),
          targetIdVal,
          String(entry.detail || ''),
          String(entry.created_at || formatDateTimeSQL(getBangkokNow())),
        ]
      );
    } catch (insertErr: unknown) {
      const errObj = insertErr as { errno?: number; code?: string; message?: string };
      const errMsg = String(errObj?.message || '');
      if (
        targetIdVal === null &&
        (errObj?.errno === 1048 ||
          errMsg.includes("Column 'target_id' cannot be null") ||
          String(errObj?.code || '').includes('ER_BAD_NULL_ERROR'))
      ) {
        try {
          await conn.execute('ALTER TABLE `audit_logs` MODIFY COLUMN `target_id` VARCHAR(120) NULL DEFAULT NULL');
        } catch {
          // ignore alter failure
        }
        await conn.execute(
          `INSERT INTO \`audit_logs\` (\`username\`, \`actor_name\`, \`action\`, \`target_type\`, \`target_id\`, \`detail\`, \`created_at\`)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            String(entry.username || '').slice(0, 120),
            String(entry.actor_name || '').slice(0, 255),
            String(entry.action || '').slice(0, 100),
            String(entry.target_type || '').slice(0, 64),
            '',
            String(entry.detail || ''),
            String(entry.created_at || formatDateTimeSQL(getBangkokNow())),
          ]
        );
      } else {
        throw insertErr;
      }
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlClearAuditLogsAndRecord(
  clearEntry: AuditLogEntry,
  lastClearMeta: LastAuditClearRecord,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureAuditLogsTable(conn);
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS \`app_settings\` (
        \`config_key\` VARCHAR(100) NOT NULL,
        \`config_json\` LONGTEXT NOT NULL,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`config_key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await conn.beginTransaction();
    try {
      await conn.execute('DELETE FROM `audit_logs`');
      const targetIdVal =
        clearEntry.target_id !== null && clearEntry.target_id !== undefined && String(clearEntry.target_id).trim() !== ''
          ? String(clearEntry.target_id).slice(0, 120)
          : null;

      try {
        await conn.execute(
          `INSERT INTO \`audit_logs\` (\`username\`, \`actor_name\`, \`action\`, \`target_type\`, \`target_id\`, \`detail\`, \`created_at\`)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            String(clearEntry.username || '').slice(0, 120),
            String(clearEntry.actor_name || '').slice(0, 255),
            String(clearEntry.action || 'CLEAR_AUDIT_LOGS').slice(0, 100),
            String(clearEntry.target_type || 'audit').slice(0, 64),
            targetIdVal,
            String(clearEntry.detail || ''),
            String(clearEntry.created_at || formatDateTimeSQL(getBangkokNow())),
          ]
        );
      } catch (insertErr: unknown) {
        const errObj = insertErr as { errno?: number; code?: string; message?: string };
        const errMsg = String(errObj?.message || '');
        if (
          targetIdVal === null &&
          (errObj?.errno === 1048 ||
            errMsg.includes("Column 'target_id' cannot be null") ||
            String(errObj?.code || '').includes('ER_BAD_NULL_ERROR'))
        ) {
          try {
            await conn.execute('ALTER TABLE `audit_logs` MODIFY COLUMN `target_id` VARCHAR(120) NULL DEFAULT NULL');
          } catch {
            // ignore
          }
          await conn.execute(
            `INSERT INTO \`audit_logs\` (\`username\`, \`actor_name\`, \`action\`, \`target_type\`, \`target_id\`, \`detail\`, \`created_at\`)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              String(clearEntry.username || '').slice(0, 120),
              String(clearEntry.actor_name || '').slice(0, 255),
              String(clearEntry.action || 'CLEAR_AUDIT_LOGS').slice(0, 100),
              String(clearEntry.target_type || 'audit').slice(0, 64),
              '',
              String(clearEntry.detail || ''),
              String(clearEntry.created_at || formatDateTimeSQL(getBangkokNow())),
            ]
          );
        } else {
          throw insertErr;
        }
      }
      await conn.execute(
        `INSERT INTO \`app_settings\` (\`config_key\`, \`config_json\`) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE \`config_json\` = VALUES(\`config_json\`)`,
        ['last_audit_clear', JSON.stringify({ ...lastClearMeta, mysql_saved: true })]
      );
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => undefined);
      throw err;
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export interface PersistedSessionRow {
  data: Record<string, unknown>;
  expiresAt: number;
}

async function ensureAppSessionsTable(conn: Connection): Promise<void> {
  await conn.execute(`
    CREATE TABLE IF NOT EXISTS \`app_sessions\` (
      \`sid\` VARCHAR(128) NOT NULL,
      \`payload_json\` LONGTEXT NOT NULL,
      \`expires_at\` BIGINT NOT NULL,
      \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (\`sid\`),
      INDEX \`idx_app_sessions_expires\` (\`expires_at\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

export async function mysqlLoadActiveSessions(
  custom?: Partial<MysqlConfig>
): Promise<Record<string, PersistedSessionRow>> {
  if (!isMysqlConfigured(custom)) return {};
  const conn = await openMysqlConnection(custom);
  try {
    await ensureAppSessionsTable(conn);
    const now = Date.now();
    await conn.execute('DELETE FROM `app_sessions` WHERE `expires_at` <= ?', [now]).catch(() => undefined);
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT `sid`, `payload_json`, `expires_at` FROM `app_sessions` WHERE `expires_at` > ?',
      [now]
    );
    const out: Record<string, PersistedSessionRow> = {};
    for (const row of rows) {
      const sid = String(row.sid || '').trim();
      const expiresAt = Number(row.expires_at);
      if (!sid || !Number.isFinite(expiresAt) || expiresAt <= now) continue;
      try {
        const parsed = JSON.parse(String(row.payload_json || '{}')) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          out[sid] = { data: parsed, expiresAt };
        }
      } catch {
        // Skip malformed row
      }
    }
    return out;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlUpsertSession(
  sid: string,
  entry: PersistedSessionRow,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  const cleanSid = String(sid || '').trim().slice(0, 128);
  if (!cleanSid || !isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureAppSessionsTable(conn);
    await conn.execute(
      `INSERT INTO \`app_sessions\` (\`sid\`, \`payload_json\`, \`expires_at\`)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE \`payload_json\` = VALUES(\`payload_json\`), \`expires_at\` = VALUES(\`expires_at\`)`,
      [cleanSid, JSON.stringify(entry.data || {}), Math.floor(Number(entry.expiresAt) || Date.now())]
    );
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlDeleteSession(
  sid: string,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  const cleanSid = String(sid || '').trim().slice(0, 128);
  if (!cleanSid || !isMysqlConfigured(custom)) return;
  const conn = await openMysqlConnection(custom);
  try {
    await ensureAppSessionsTable(conn);
    await conn.execute('DELETE FROM `app_sessions` WHERE `sid` = ?', [cleanSid]);
  } finally {
    await conn.end().catch(() => undefined);
  }
}

export async function mysqlSaveSessionsBulk(
  sessionsMap: Record<string, PersistedSessionRow>,
  custom?: Partial<MysqlConfig>
): Promise<void> {
  if (!isMysqlConfigured(custom)) return;
  const now = Date.now();
  const entries = Object.entries(sessionsMap || {}).filter(
    ([sid, entry]) => Boolean(sid && entry && entry.expiresAt > now)
  );
  const conn = await openMysqlConnection(custom);
  try {
    await ensureAppSessionsTable(conn);
    await conn.execute('DELETE FROM `app_sessions` WHERE `expires_at` <= ?', [now]).catch(() => undefined);
    for (const [sid, entry] of entries) {
      await conn.execute(
        `INSERT INTO \`app_sessions\` (\`sid\`, \`payload_json\`, \`expires_at\`)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE \`payload_json\` = VALUES(\`payload_json\`), \`expires_at\` = VALUES(\`expires_at\`)`,
        [sid.slice(0, 128), JSON.stringify(entry.data || {}), Math.floor(entry.expiresAt)]
      );
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}


