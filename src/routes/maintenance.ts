import fs from 'fs';
import os from 'os';
import path from 'path';
import multer from 'multer';
import { Router, Request, Response } from 'express';
import { store } from '../db/store.ts';
import { requirePermission } from '../middleware/auth.ts';
import { BackupFrequency, BackupScope } from '../types.ts';
import { formatThaiDate, formatYMD, getBangkokNow } from '../utils/thai.ts';
import {
  scanDuplicateServerFiles,
  deduplicateDuplicateFiles,
  deleteUnusedUploadFiles,
  ScanScope,
} from '../services/duplicateScannerService.ts';
import {
  BackupAlreadyRunningError,
  createTarBackup,
  deleteSavedBackupArchive,
  EXCLUDED_NODE_AND_SYSTEM_ITEMS,
  getBackupsDir,
  inspectTarBackup,
  isBackupInProgress,
  listSavedBackups,
  resolveSafeBackupArchivePath,
  restoreFromTarBackup,
  runScheduledBackupQueue,
  sanitizeBackupArchiveFilename,
} from '../services/backupService.ts';
import {
  clearGoogleDriveCaches,
  isValidDriveId,
  testGoogleDriveApiConnection,
  listGoogleDriveBackups,
  uploadBackupToGoogleDrive,
  downloadBackupFromGoogleDrive,
  deleteGoogleDriveFile,
} from '../services/googleDriveService.ts';

const router = Router();

const TAR_UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'dpmpry_tar_uploads');
try {
  fs.mkdirSync(TAR_UPLOAD_TMP_DIR, { recursive: true });
} catch {
  // ignore
}

const tarUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        fs.mkdirSync(TAR_UPLOAD_TMP_DIR, { recursive: true });
      } catch {
        // ignore
      }
      cb(null, TAR_UPLOAD_TMP_DIR);
    },
    filename: (_req, file, cb) => {
      const safeName = path
        .basename(file.originalname || 'restore.tar')
        .replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `restore_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${safeName}`);
    },
  }),
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB
  },
  fileFilter: (_req, file, cb) => {
    const lower = String(file.originalname || '').toLowerCase();
    if (lower.endsWith('.tar') || lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
      cb(null, true);
      return;
    }
    cb(new Error('รองรับเฉพาะไฟล์สำรองข้อมูลนามสกุล .tar หรือ .tar.gz / .tgz เท่านั้น'));
  },
});

function getActor(req: Request, res: Response): { username: string; name: string } {
  const user = (res.locals.currentUser || null) as {
    username?: string;
    first_name?: string;
    last_name?: string;
  } | null;
  const username = String(user?.username || req.session?.username || 'admin');
  const fullName = user
    ? `${user.first_name || ''} ${user.last_name || ''}`.trim() || username
    : username;
  return { username, name: fullName };
}

function parseScanScope(raw: unknown): ScanScope {
  const v = String(raw || '').trim();
  if (v === 'web_assets' || v === 'all_web') return v;
  return 'uploads';
}

function parseBackupScope(raw: unknown): BackupScope {
  const v = String(raw || '').trim();
  if (v === 'database_only' || v === 'web_only') return v;
  return 'full';
}

function parseBackupFrequency(raw: unknown): BackupFrequency {
  const v = String(raw || '').trim();
  if (v === 'weekdays' || v === 'weekends' || v === 'weekly') return v;
  return 'daily';
}

function parseBoolFlag(raw: unknown, defaultVal: boolean): boolean {
  if (raw === undefined || raw === null || raw === '') return defaultVal;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

function normalizeTime24h(raw: unknown): string {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) return '02:00';
  const hh = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function safeUnlinkTempFile(filePath: string | undefined): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore
  }
}

function buildConfinedDriveTempPath(rawFileName: string): { path: string; safeName: string } {
  const safeName = sanitizeBackupArchiveFilename(rawFileName, 'gdrive_backup.tar');
  const baseDir = path.resolve(TAR_UPLOAD_TMP_DIR);
  fs.mkdirSync(baseDir, { recursive: true });
  const target = path.resolve(
    baseDir,
    `gdrive_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${safeName}`
  );
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error('เส้นทางไฟล์ชั่วคราวไม่ปลอดภัย');
  }
  return { path: target, safeName };
}

export function getDriveConfigSummary() {
  const sys = store.getSystemSettings();
  const eff = store.getEffectiveEnvConfig();
  const bk = store.getBackupSettings();
  const mysqlSt = store.getMysqlStatus();

  let tokenSource: 'mysql' | 'env' | 'shared_mysql' | 'shared_env' | 'none' = 'none';
  if (String(sys.google_drive_refresh_token || '').trim()) {
    tokenSource = 'mysql';
  } else if (String(process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim()) {
    tokenSource = 'env';
  } else if (String(sys.google_refresh_token || '').trim()) {
    tokenSource = 'shared_mysql';
  } else if (String(process.env.GOOGLE_REFRESH_TOKEN || '').trim()) {
    tokenSource = 'shared_env';
  }

  let folderSource: 'mysql' | 'env' | 'default' = 'default';
  if (String(sys.google_drive_folder_id || '').trim()) {
    folderSource = 'mysql';
  } else if (String(process.env.GOOGLE_DRIVE_FOLDER_ID || '').trim()) {
    folderSource = 'env';
  }

  return {
    hasClientId: Boolean(eff.googleClientId),
    hasClientSecret: Boolean(eff.googleClientSecret),
    hasRefreshToken: Boolean(eff.googleDriveRefreshToken),
    hasDedicatedDriveToken: Boolean(eff.googleDriveHasDedicatedToken),
    tokenSource,
    folderId: eff.googleDriveFolderId || '',
    folderSource,
    autoUploadDrive: Boolean(bk.auto_upload_drive),
    driveRetentionCount: Number(bk.drive_retention_count ?? 7),
    mysqlConfigured: Boolean(mysqlSt.configured),
    mysqlConnected: Boolean(mysqlSt.connected),
    updatedAt: sys.updated_at || '',
  };
}

// ── 1. Server Duplicate File Inspector Page & APIs ───────────────────────────────────────────────────────────────

router.get(
  ['/duplicate-files', '/duplicate_files', '/server-files'],
  requirePermission('inspect_duplicate_files'),
  (req: Request, res: Response) => {
    const startMs = Date.now();
    const today = formatYMD(getBangkokNow());
    const initialScope = parseScanScope(req.query.scope);
    const initialReport = scanDuplicateServerFiles(initialScope);

    res.render('duplicate_files', {
      pageTitle: 'ตรวจสอบไฟล์ซ้ำในเซิร์ฟเวอร์',
      pageIcon: 'bi-files',
      activeNav: 'duplicate_files',
      currentDateThai: formatThaiDate(today, true, true),
      currentVersion: store.getLatestVersion(),
      initialReport,
      fileMaintenanceLogs: store.getFileMaintenanceLogs(60),
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  }
);

router.get('/api/server-files/scan', requirePermission('inspect_duplicate_files'), (req: Request, res: Response) => {
  try {
    const scope = parseScanScope(req.query.scope);
    const report = scanDuplicateServerFiles(scope);
    if (parseBoolFlag(req.query.log, false)) {
      const actor = getActor(req, res);
      store.recordFileMaintenanceLog({
        action_type: 'scan',
        scope,
        scanned_files: report.totalFiles,
        duplicate_groups: report.duplicateGroupsCount,
        duplicate_extra_files: report.duplicateExtraFilesCount,
        unused_uploads: report.unusedUploadsCount,
        deleted_count: 0,
        reclaimed_bytes: 0,
        relinked_refs: 0,
        actor_username: actor.username,
        actor_name: actor.name,
        detail: `สแกนขอบเขต ${scope}: พบ ${report.totalFiles} ไฟล์, ซ้ำ ${report.duplicateGroupsCount} กลุ่ม (${report.duplicateExtraFilesCount} ไฟล์ส่วนเกิน), ไม่ได้ใช้งาน ${report.unusedUploadsCount} ไฟล์`,
      });
    }
    res.json({ success: true, report, maintenanceLogs: store.getFileMaintenanceLogs(60) });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถสแกนไฟล์ในเซิร์ฟเวอร์ได้',
    });
  }
});

router.post('/api/server-files/deduplicate', requirePermission('cleanup_duplicate_files'), (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawMode = String(body.mode || '').trim();
    const mode: 'group' | 'auto_all' | 'selected' =
      rawMode === 'group' || rawMode === 'selected' ? rawMode : 'auto_all';
    const scope = parseScanScope(body.scope);
    const groupHash = body.groupHash ? String(body.groupHash).trim() : undefined;
    const keepFileKey = body.keepFileKey ? String(body.keepFileKey).trim() : undefined;
    const rawKeepMap =
      body.keepMap && typeof body.keepMap === 'object' && !Array.isArray(body.keepMap)
        ? (body.keepMap as Record<string, unknown>)
        : undefined;
    const keepMap: Record<string, string> | undefined = rawKeepMap
      ? Object.fromEntries(
          Object.entries(rawKeepMap)
            .filter(([k, v]) => typeof k === 'string' && typeof v === 'string' && k && v)
            .map(([k, v]) => [k, String(v)])
        )
      : undefined;
    const fileKeys = Array.isArray(body.fileKeys) ? body.fileKeys.map(String) : undefined;
    const relinkReferences = parseBoolFlag(body.relinkReferences, true);

    const result = deduplicateDuplicateFiles({
      mode,
      scope,
      groupHash,
      keepFileKey,
      keepMap,
      fileKeys,
      relinkReferences,
      actor: getActor(req, res),
    });
    const report = scanDuplicateServerFiles(scope);

    res.json({
      success: true,
      message:
        result.deletedCount > 0
          ? `ลบไฟล์ซ้ำเรียบร้อย ${result.deletedCount} ไฟล์`
          : result.skippedCount > 0
            ? `ข้ามการลบ ${result.skippedCount} ไฟล์เนื่องจากเป็นไฟล์ระบบหรือถูกอ้างอิงอยู่`
            : 'ไม่มีไฟล์ซ้ำที่สามารถลบได้ในรายการที่เลือก',
      result,
      report,
      maintenanceLogs: store.getFileMaintenanceLogs(60),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถลบไฟล์ซ้ำได้',
    });
  }
});

router.post('/api/server-files/delete-unused', requirePermission('cleanup_duplicate_files'), (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const scope = parseScanScope(body.scope);
    const fileKeys = Array.isArray(body.fileKeys) ? body.fileKeys.map(String) : [];
    if (fileKeys.length === 0) {
      res.status(400).json({ success: false, message: 'กรุณาเลือกไฟล์ที่ต้องการลบอย่างน้อย 1 รายการ' });
      return;
    }

    const result = deleteUnusedUploadFiles(fileKeys, getActor(req, res), scope);
    const report = scanDuplicateServerFiles(scope);

    res.json({
      success: true,
      message:
        result.deletedCount > 0
          ? `ลบไฟล์ที่ไม่ได้ใช้งานแล้ว ${result.deletedCount} ไฟล์`
          : 'ไม่พบไฟล์ที่สามารถลบได้ (ไฟล์อาจถูกอ้างอิงอยู่)',
      result,
      report,
      maintenanceLogs: store.getFileMaintenanceLogs(60),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถลบไฟล์ที่ไม่ได้ใช้งานได้',
    });
  }
});

router.delete('/api/server-files/logs', requirePermission('cleanup_duplicate_files'), (_req: Request, res: Response) => {
  const cleared = store.clearFileMaintenanceLogs();
  res.json({ success: true, cleared, maintenanceLogs: [] });
});

// ── 2. Backup & Restore Center (.tar + 24h Scheduler) Page & APIs ────────────────────────────────────────────────

router.get(
  ['/backup', '/backups', '/backup-center'],
  requirePermission('backup_system'),
  async (_req: Request, res: Response) => {
    const startMs = Date.now();
    const today = formatYMD(getBangkokNow());
    const archives = await listSavedBackups();

    res.render('backup_center', {
      pageTitle: 'สำรองและกู้คืนข้อมูล (.tar)',
      pageIcon: 'bi-archive-fill',
      activeNav: 'backup_center',
      currentDateThai: formatThaiDate(today, true, true),
      currentVersion: store.getLatestVersion(),
      backupSettings: store.getBackupSettings(),
      backupSchedules: store.getBackupSchedules(),
      savedBackups: archives,
      backupLogs: store.getBackupLogs(80),
      mysqlStatus: store.getMysqlStatus(),
      driveConfigSummary: getDriveConfigSummary(),
      backupsDir: getBackupsDir(),
      excludedItems: EXCLUDED_NODE_AND_SYSTEM_ITEMS,
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  }
);

router.get('/api/backup/overview', requirePermission('backup_system'), async (_req: Request, res: Response) => {
  try {
    const archives = await listSavedBackups();
    res.json({
      success: true,
      settings: store.getBackupSettings(),
      schedules: store.getBackupSchedules(),
      archives,
      logs: store.getBackupLogs(80),
      mysqlStatus: store.getMysqlStatus(),
      driveConfigSummary: getDriveConfigSummary(),
      backupsDir: getBackupsDir(),
      excludedItems: EXCLUDED_NODE_AND_SYSTEM_ITEMS,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลระบบสำรองได้',
    });
  }
});

router.post('/api/backup/settings', requirePermission('backup_system'), (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const cur = store.getBackupSettings();
    const updated = store.updateBackupSettings({
      auto_backup_enabled:
        body.auto_backup_enabled !== undefined
          ? parseBoolFlag(body.auto_backup_enabled, cur.auto_backup_enabled)
          : cur.auto_backup_enabled,
      default_retention_count:
        body.default_retention_count !== undefined
          ? Number(body.default_retention_count)
          : cur.default_retention_count,
      include_uploads:
        body.include_uploads !== undefined
          ? parseBoolFlag(body.include_uploads, cur.include_uploads)
          : cur.include_uploads,
      include_web_code:
        body.include_web_code !== undefined
          ? parseBoolFlag(body.include_web_code, cur.include_web_code)
          : cur.include_web_code,
      include_sql_dump:
        body.include_sql_dump !== undefined
          ? parseBoolFlag(body.include_sql_dump, cur.include_sql_dump)
          : cur.include_sql_dump,
      auto_upload_drive:
        body.auto_upload_drive !== undefined
          ? parseBoolFlag(body.auto_upload_drive, Boolean(cur.auto_upload_drive))
          : cur.auto_upload_drive,
      drive_retention_count:
        body.drive_retention_count !== undefined
          ? Number(body.drive_retention_count)
          : cur.drive_retention_count,
    });

    const actor = getActor(req, res);
    store.logAudit(
      actor.username,
      actor.name,
      'UPDATE_BACKUP_SETTINGS',
      'system',
      null,
      `อัปเดตตั้งค่าสำรองข้อมูลอัตโนมัติ (auto=${updated.auto_backup_enabled ? 'on' : 'off'}, keep=${updated.default_retention_count}, driveAuto=${updated.auto_upload_drive ? 'on' : 'off'})`
    );

    res.json({ success: true, settings: updated, driveConfigSummary: getDriveConfigSummary() });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'บันทึกตั้งค่าระบบสำรองข้อมูลไม่สำเร็จ',
    });
  }
});

router.post('/api/backup/schedules', requirePermission('backup_system'), (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ success: false, message: 'กรุณาระบุชื่อกำหนดการสำรองข้อมูล' });
      return;
    }

    const id = body.id ? Number(body.id) : undefined;
    const saved = store.saveBackupSchedule({
      id: id && Number.isFinite(id) ? id : undefined,
      name,
      scope: parseBackupScope(body.scope),
      frequency: parseBackupFrequency(body.frequency),
      weekday:
        body.weekday !== undefined && body.weekday !== ''
          ? Math.min(6, Math.max(0, Number(body.weekday)))
          : 0,
      time: normalizeTime24h(body.time),
      retention_count: Number(body.retention_count || store.getBackupSettings().default_retention_count || 14),
      description: String(body.description || '').trim(),
      enabled: parseBoolFlag(body.enabled, true),
    });

    const actor = getActor(req, res);
    store.logAudit(
      actor.username,
      actor.name,
      id ? 'UPDATE_BACKUP_SCHEDULE' : 'CREATE_BACKUP_SCHEDULE',
      'system',
      saved.id,
      `บันทึกกำหนดการสำรองข้อมูล 24 ชม. "${saved.name}" เวลา ${saved.time} น.`
    );

    res.json({
      success: true,
      schedule: saved,
      schedules: store.getBackupSchedules(),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'บันทึกกำหนดการตั้งเวลาไม่สำเร็จ',
    });
  }
});

router.post('/api/backup/schedules/:id/toggle', requirePermission('backup_system'), (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const existing = store.getBackupSchedules().find((s) => s.id === id);
  if (!existing) {
    res.status(404).json({ success: false, message: 'ไม่พบกำหนดการสำรองข้อมูลที่ระบุ' });
    return;
  }
  const nextEnabled =
    req.body?.enabled !== undefined ? parseBoolFlag(req.body.enabled, !existing.enabled) : !existing.enabled;
  const saved = store.saveBackupSchedule({ ...existing, enabled: nextEnabled });
  res.json({
    success: true,
    schedule: saved,
    schedules: store.getBackupSchedules(),
  });
});

router.delete('/api/backup/schedules/:id', requirePermission('backup_system'), (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const ok = store.deleteBackupSchedule(id);
  if (!ok) {
    res.status(404).json({ success: false, message: 'ไม่พบกำหนดการสำรองข้อมูลที่ต้องการลบ' });
    return;
  }
  res.json({ success: true, schedules: store.getBackupSchedules() });
});

router.post('/api/backup/schedules/:id/run', requirePermission('backup_system'), async (req: Request, res: Response) => {
  req.setTimeout(0);
  res.setTimeout(0);
  const id = Number(req.params.id);
  const existing = store.getBackupSchedules().find((s) => s.id === id);
  if (!existing) {
    res.status(404).json({ success: false, message: 'ไม่พบกำหนดการสำรองข้อมูล' });
    return;
  }
  if (isBackupInProgress()) {
    res.status(409).json({
      success: false,
      message: 'กำลังดำเนินการสำรองข้อมูลอยู่แล้ว กรุณารอสักครู่ให้เสร็จสิ้นก่อน',
    });
    return;
  }
  try {
    const actor = getActor(req, res);
    const runRes = await runScheduledBackupQueue(existing, actor);
    const archives = await listSavedBackups();
    res.json({
      success: runRes.ok,
      message: runRes.ok
        ? `รันสำรองข้อมูลสำเร็จ: ${runRes.archiveName}`
        : `สำรองข้อมูลไม่สำเร็จ: ${runRes.statusMsg}`,
      archiveName: runRes.archiveName,
      schedules: store.getBackupSchedules(),
      archives,
      logs: store.getBackupLogs(80),
    });
  } catch (err) {
    const isBusy = err instanceof BackupAlreadyRunningError || (err as { code?: string })?.code === 'BACKUP_IN_PROGRESS';
    res.status(isBusy ? 409 : 500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถรันสำรองข้อมูลตามกำหนดการได้',
    });
  }
});

router.post('/api/backup/create', requirePermission('backup_system'), async (req: Request, res: Response) => {
  req.setTimeout(0);
  res.setTimeout(0);
  if (isBackupInProgress()) {
    res.status(409).json({
      success: false,
      message: 'กำลังดำเนินการสำรองข้อมูลอยู่แล้ว กรุณารอสักครู่ให้เสร็จสิ้นก่อน',
    });
    return;
  }
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const actor = getActor(req, res);
    const scope = parseBackupScope(body.scope);
    const includeWebCode =
      body.include_web_code !== undefined
        ? parseBoolFlag(body.include_web_code, true)
        : undefined;
    const includeUploads =
      body.include_uploads !== undefined
        ? parseBoolFlag(body.include_uploads, true)
        : undefined;
    const includeSqlDump =
      body.include_sql_dump !== undefined
        ? parseBoolFlag(body.include_sql_dump, true)
        : undefined;

    const uploadToDrive =
      body.uploadToDrive !== undefined
        ? parseBoolFlag(body.uploadToDrive, true)
        : undefined;

    const result = await createTarBackup({
      scope,
      trigger: 'manual',
      includeWebCode,
      includeUploads,
      includeSqlDump,
      uploadToDrive,
      actorName: actor.name,
      actorUsername: actor.username,
    });

    const archives = await listSavedBackups();
    res.json({
      success: true,
      message: result.driveUploaded
        ? `สร้างไฟล์สำรองข้อมูล ${result.archiveName} และอัปโหลดขึ้น Google Drive สำเร็จแล้ว`
        : `สร้างไฟล์สำรองข้อมูล ${result.archiveName} สำเร็จแล้ว`,
      archiveName: result.archiveName,
      archiveSize: result.archiveSize,
      downloadUrl: `/api/backup/download/${encodeURIComponent(result.archiveName)}`,
      manifest: result.manifest,
      driveUploaded: Boolean(result.driveUploaded),
      driveFileId: result.driveFileId,
      warning: result.warning,
      archives,
      logs: store.getBackupLogs(80),
    });
  } catch (err) {
    const isBusy = err instanceof BackupAlreadyRunningError || (err as { code?: string })?.code === 'BACKUP_IN_PROGRESS';
    res.status(isBusy ? 409 : 500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถสร้างไฟล์สำรองข้อมูล .tar ได้',
    });
  }
});

router.get('/api/backup/download/:filename', requirePermission('backup_system'), (req: Request, res: Response) => {
  const filename = String(req.params.filename || '').trim();
  const resolved = resolveSafeBackupArchivePath(filename);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ success: false, message: 'ไม่พบไฟล์สำรองข้อมูลที่ต้องการดาวน์โหลด' });
    return;
  }
  res.download(resolved, path.basename(resolved));
});

router.delete('/api/backup/archives/:filename', requirePermission('restore_backup'), async (req: Request, res: Response) => {
  const filename = String(req.params.filename || '').trim();
  const deleted = deleteSavedBackupArchive(filename, getActor(req, res));
  if (!deleted) {
    res.status(404).json({ success: false, message: 'ไม่พบไฟล์สำรองข้อมูลที่ต้องการลบ' });
    return;
  }
  const archives = await listSavedBackups();
  res.json({ success: true, archives });
});

router.post(
  '/api/backup/inspect',
  requirePermission('backup_system'),
  tarUpload.single('tar_file'),
  async (req: Request, res: Response) => {
    const uploadedTempPath = req.file?.path;
    try {
      const archiveName = String(req.body?.archiveName || '').trim();
      let targetPath = uploadedTempPath || '';
      let displayName = req.file?.originalname || archiveName;

      if (!targetPath) {
        const resolved = resolveSafeBackupArchivePath(archiveName);
        if (!resolved || !fs.existsSync(resolved)) {
          res.status(400).json({ success: false, message: 'กรุณาอัปโหลดไฟล์ .tar หรือเลือกไฟล์สำรองจากคลัง' });
          return;
        }
        targetPath = resolved;
        displayName = path.basename(resolved);
      }

      const inspection = await inspectTarBackup(targetPath, displayName);
      res.json({ success: true, inspection });
    } catch (err) {
      res.status(400).json({
        success: false,
        message: err instanceof Error ? err.message : 'ไม่สามารถตรวจสอบเนื้อหาไฟล์ .tar ได้',
      });
    } finally {
      safeUnlinkTempFile(uploadedTempPath);
    }
  }
);

router.post(
  '/api/backup/restore',
  requirePermission('restore_backup'),
  tarUpload.single('tar_file'),
  async (req: Request, res: Response) => {
    const uploadedTempPath = req.file?.path;
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const archiveName = String(body.archiveName || '').trim();
      let targetPath = uploadedTempPath || '';
      let displayName = req.file?.originalname || archiveName;

      if (!targetPath) {
        const resolved = resolveSafeBackupArchivePath(archiveName);
        if (!resolved || !fs.existsSync(resolved)) {
          res.status(400).json({ success: false, message: 'กรุณาอัปโหลดไฟล์ .tar หรือเลือกไฟล์สำรองจากคลัง' });
          return;
        }
        targetPath = resolved;
        displayName = path.basename(resolved);
      }

      const actor = getActor(req, res);
      const result = await restoreFromTarBackup(targetPath, {
        archiveDisplayName: displayName,
        restoreWeb: parseBoolFlag(body.restoreWeb, true),
        restoreUploads: parseBoolFlag(body.restoreUploads, true),
        restoreSql: parseBoolFlag(body.restoreSql, true),
        actorName: actor.name,
        actorUsername: actor.username,
      });

      res.json({
        success: true,
        result,
        logs: store.getBackupLogs(80),
        mysqlStatus: store.getMysqlStatus(),
      });
    } catch (err) {
      res.status(500).json({
        success: false,
        message: err instanceof Error ? err.message : 'ไม่สามารถกู้คืนข้อมูลจากไฟล์ .tar ได้',
      });
    } finally {
      safeUnlinkTempFile(uploadedTempPath);
    }
  }
);

router.delete('/api/backup/logs', requirePermission('restore_backup'), (_req: Request, res: Response) => {
  const cleared = store.clearBackupLogs();
  res.json({ success: true, cleared, logs: [] });
});

// ── Google Drive Backup & Restore APIs ────────────────────────────────────────────────────────────

router.get('/api/backup/drive/list', requirePermission('backup_system'), async (_req: Request, res: Response) => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    Pragma: 'no-cache',
    Expires: '0',
    'Surrogate-Control': 'no-store',
  });
  try {
    const result = await listGoogleDriveBackups();
    res.json({
      success: result.ok,
      files: result.files,
      error: result.error,
      needsReauth: Boolean(result.needsReauth),
      currentScopes: result.currentScopes || [],
      folderId: result.folderId,
      folderName: result.folderName,
      configSummary: getDriveConfigSummary(),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถดึงรายการไฟล์จาก Google Drive ได้',
    });
  }
});

router.post('/api/backup/drive/test', requirePermission('backup_system'), async (_req: Request, res: Response) => {
  try {
    const testRes = await testGoogleDriveApiConnection();
    res.json({
      success: testRes.ok,
      ...testRes,
      configSummary: getDriveConfigSummary(),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ทดสอบการเชื่อมต่อ Google Drive ไม่สำเร็จ',
    });
  }
});

router.post('/api/backup/drive/config', requirePermission('backup_system'), async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const currentSys = store.getSystemSettings();
    const sysPatch: Partial<typeof currentSys> = {};

    const clearDriveToken = parseBoolFlag(body.clear_google_drive_refresh_token, false);
    if (clearDriveToken) {
      sysPatch.google_drive_refresh_token = '';
    } else if (body.google_drive_refresh_token !== undefined) {
      const cleanToken = String(body.google_drive_refresh_token || '').trim().replace(/[\r\n\s]+/g, '');
      if (cleanToken) {
        if (cleanToken.length < 20) {
          res.status(400).json({ success: false, message: 'รูปแบบ Google Drive Refresh Token ไม่ถูกต้อง (สั้นเกินไป)' });
          return;
        }
        sysPatch.google_drive_refresh_token = cleanToken;
      }
    }

    if (body.google_drive_folder_id !== undefined) {
      const cleanFolderId = String(body.google_drive_folder_id || '').trim();
      if (cleanFolderId && !isValidDriveId(cleanFolderId)) {
        res.status(400).json({ success: false, message: 'รูปแบบ Google Drive Folder ID ไม่ถูกต้อง' });
        return;
      }
      sysPatch.google_drive_folder_id = cleanFolderId;
    }

    const sysSaveRes = await store.saveSystemSettingsImmediate(sysPatch);
    if (
      sysPatch.google_drive_refresh_token !== undefined ||
      sysPatch.google_drive_folder_id !== undefined
    ) {
      clearGoogleDriveCaches();
    }

    const curBk = store.getBackupSettings();
    const updatedBk = store.updateBackupSettings({
      auto_upload_drive:
        body.auto_upload_drive !== undefined
          ? parseBoolFlag(body.auto_upload_drive, Boolean(curBk.auto_upload_drive))
          : curBk.auto_upload_drive,
      drive_retention_count:
        body.drive_retention_count !== undefined
          ? Number(body.drive_retention_count)
          : curBk.drive_retention_count,
    });

    await store.flushMysqlAuxWrites();

    const actor = getActor(req, res);
    store.logAudit(
      actor.username,
      actor.name,
      'UPDATE_GDRIVE_BACKUP_CONFIG',
      'system',
      null,
      `อัปเดตตั้งค่า Google Drive Backup ลงฐานข้อมูล MySQL (${sysPatch.google_drive_refresh_token ? 'อัปเดต Token ใหม่, ' : ''}${clearDriveToken ? 'ล้าง Token เฉพาะ Drive, ' : ''}folderId=${sysSaveRes.settings.google_drive_folder_id || '(default)'}, autoUpload=${updatedBk.auto_upload_drive ? 'on' : 'off'}, mysqlSaved=${sysSaveRes.mysqlSaved})`
    );

    const diagnostic = await testGoogleDriveApiConnection();
    const mysqlNote = sysSaveRes.mysqlSaved
      ? 'บันทึกลงฐานข้อมูล MySQL แล้ว'
      : sysSaveRes.mysqlError
        ? `บันทึกในเครื่องแล้ว (MySQL: ${sysSaveRes.mysqlError})`
        : 'บันทึกในเครื่องแล้ว';

    res.json({
      success: true,
      mysqlSaved: sysSaveRes.mysqlSaved,
      mysqlError: sysSaveRes.mysqlError || null,
      message: diagnostic.ok
        ? `${mysqlNote} และเชื่อมต่อ Google Drive สำเร็จ (${diagnostic.userEmail || diagnostic.userName || 'OK'})`
        : `${mysqlNote} (${diagnostic.message})`,
      settings: updatedBk,
      configSummary: getDriveConfigSummary(),
      diagnostic,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่า Google Drive ได้',
    });
  }
});

router.post('/api/backup/drive/upload/:filename', requirePermission('backup_system'), async (req: Request, res: Response) => {
  req.setTimeout(0);
  res.setTimeout(0);
  const filename = String(req.params.filename || '').trim();
  const resolved = resolveSafeBackupArchivePath(filename);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ success: false, message: 'ไม่พบไฟล์สำรอง .tar ในเครื่องเซิร์ฟเวอร์ที่ต้องการอัปโหลด' });
    return;
  }
  try {
    const upRes = await uploadBackupToGoogleDrive(resolved, path.basename(resolved));
    if (!upRes.ok) {
      res.status(upRes.needsReauth ? 403 : 500).json({
        success: false,
        needsReauth: Boolean(upRes.needsReauth),
        message: upRes.error || 'อัปโหลดไฟล์ขึ้น Google Drive ไม่สำเร็จ',
      });
      return;
    }
    const baseName = path.basename(resolved);
    if (!upRes.alreadyExists) {
      const actor = getActor(req, res);
      store.logAudit(
        actor.username,
        actor.name,
        'UPLOAD_BACKUP_TO_GDRIVE',
        'system',
        null,
        `อัปโหลดไฟล์สำรอง "${baseName}" ขึ้น Google Drive สำเร็จ (ID: ${upRes.fileId})`
      );
    }
    res.json({
      success: true,
      alreadyExists: Boolean(upRes.alreadyExists),
      message: upRes.alreadyExists
        ? `ไฟล์ "${baseName}" มีอยู่บน Google Drive แล้ว (ข้ามการอัปโหลดซ้ำ)`
        : `อัปโหลดไฟล์ "${baseName}" ขึ้น Google Drive สำเร็จแล้ว`,
      fileId: upRes.fileId,
      fileName: upRes.fileName,
      size: upRes.size,
      folderId: upRes.folderId,
      folderName: upRes.folderName,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการอัปโหลดไฟล์ขึ้น Google Drive',
    });
  }
});

router.post('/api/backup/drive/inspect', requirePermission('backup_system'), async (req: Request, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const fileId = String(body.fileId || '').trim();
  const rawName = String(body.fileName || 'gdrive_backup.tar').trim();
  if (!isValidDriveId(fileId)) {
    res.status(400).json({ success: false, message: 'Google Drive File ID ไม่ถูกต้อง' });
    return;
  }

  let tmpTarget: { path: string; safeName: string } | null = null;
  try {
    tmpTarget = buildConfinedDriveTempPath(rawName);
    const dlRes = await downloadBackupFromGoogleDrive(fileId, tmpTarget.path);
    if (!dlRes.ok || !fs.existsSync(tmpTarget.path)) {
      res.status(dlRes.needsReauth ? 403 : 500).json({
        success: false,
        needsReauth: Boolean(dlRes.needsReauth),
        message: dlRes.error || 'ดาวน์โหลดไฟล์จาก Google Drive เพื่อตรวจสอบไม่สำเร็จ',
      });
      return;
    }

    const inspection = await inspectTarBackup(tmpTarget.path, tmpTarget.safeName);
    res.json({
      success: true,
      fileId,
      fileName: tmpTarget.safeName,
      inspection,
    });
  } catch (err) {
    res.status(400).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถตรวจสอบเนื้อหาไฟล์ .tar จาก Google Drive ได้',
    });
  } finally {
    safeUnlinkTempFile(tmpTarget?.path);
  }
});

router.post('/api/backup/drive/download-to-vault', requirePermission('backup_system'), async (req: Request, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const fileId = String(body.fileId || '').trim();
  const rawName = String(body.fileName || 'gdrive_backup.tar').trim();
  if (!isValidDriveId(fileId)) {
    res.status(400).json({ success: false, message: 'Google Drive File ID ไม่ถูกต้อง' });
    return;
  }

  const safeName = sanitizeBackupArchiveFilename(rawName, `gdrive_${Date.now()}.tar`);
  let destArchiveName = safeName;
  let destPath = resolveSafeBackupArchivePath(destArchiveName);
  if (!destPath) {
    res.status(400).json({ success: false, message: 'ชื่อไฟล์สำรองไม่ถูกต้อง' });
    return;
  }
  if (fs.existsSync(destPath)) {
    const extMatch = safeName.match(/(\.tar\.gz|\.tgz|\.tar)$/i);
    const ext = extMatch ? extMatch[1] : '.tar';
    const stem = safeName.slice(0, safeName.length - ext.length);
    destArchiveName = `${stem}_drive_${Date.now()}${ext}`;
    destPath = resolveSafeBackupArchivePath(destArchiveName);
    if (!destPath) {
      res.status(400).json({ success: false, message: 'ไม่สามารถกำหนดชื่อไฟล์ปลายทางในคลังได้' });
      return;
    }
  }

  let tmpTarget: { path: string; safeName: string } | null = null;
  try {
    tmpTarget = buildConfinedDriveTempPath(destArchiveName);
    const dlRes = await downloadBackupFromGoogleDrive(fileId, tmpTarget.path);
    if (!dlRes.ok || !fs.existsSync(tmpTarget.path)) {
      res.status(dlRes.needsReauth ? 403 : 500).json({
        success: false,
        needsReauth: Boolean(dlRes.needsReauth),
        message: dlRes.error || 'ดาวน์โหลดไฟล์จาก Google Drive ไม่สำเร็จ',
      });
      return;
    }

    // Verify archive integrity before placing into server vault
    await inspectTarBackup(tmpTarget.path, destArchiveName);
    fs.copyFileSync(tmpTarget.path, destPath);

    const actor = getActor(req, res);
    store.logAudit(
      actor.username,
      actor.name,
      'DOWNLOAD_BACKUP_FROM_GDRIVE',
      'system',
      destArchiveName,
      `ดาวน์โหลดไฟล์สำรองจาก Google Drive เข้าคลังเซิร์ฟเวอร์ (${destArchiveName})`
    );

    const archives = await listSavedBackups();
    res.json({
      success: true,
      message: `ดาวน์โหลด "${destArchiveName}" เข้าคลังเซิร์ฟเวอร์เรียบร้อยแล้ว`,
      archiveName: destArchiveName,
      size: dlRes.size,
      archives,
    });
  } catch (err) {
    safeUnlinkTempFile(destPath);
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถนำเข้าไฟล์จาก Google Drive เข้าคลังได้',
    });
  } finally {
    safeUnlinkTempFile(tmpTarget?.path);
  }
});

router.post('/api/backup/drive/restore', requirePermission('restore_backup'), async (req: Request, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const fileId = String(body.fileId || '').trim();
  const rawName = String(body.fileName || 'gdrive_backup.tar').trim();
  if (!isValidDriveId(fileId)) {
    res.status(400).json({ success: false, message: 'Google Drive File ID ไม่ถูกต้อง' });
    return;
  }

  const restoreWeb = parseBoolFlag(body.restoreWeb, true);
  const restoreUploads = parseBoolFlag(body.restoreUploads, true);
  const restoreSql = parseBoolFlag(body.restoreSql, true);
  const saveToVault = parseBoolFlag(body.saveToVault, false);

  if (!restoreWeb && !restoreUploads && !restoreSql) {
    res.status(400).json({ success: false, message: 'กรุณาเลือกอย่างน้อย 1 ส่วนที่ต้องการกู้คืน' });
    return;
  }

  let tmpTarget: { path: string; safeName: string } | null = null;
  try {
    tmpTarget = buildConfinedDriveTempPath(rawName);
    const dlRes = await downloadBackupFromGoogleDrive(fileId, tmpTarget.path);
    if (!dlRes.ok || !fs.existsSync(tmpTarget.path)) {
      res.status(dlRes.needsReauth ? 403 : 500).json({
        success: false,
        needsReauth: Boolean(dlRes.needsReauth),
        message: dlRes.error || 'ดาวน์โหลดไฟล์จาก Google Drive เพื่อกู้คืนไม่สำเร็จ',
      });
      return;
    }

    const inspection = await inspectTarBackup(tmpTarget.path, tmpTarget.safeName);
    if (!inspection.valid) {
      res.status(400).json({
        success: false,
        message: 'ไฟล์สำรองจาก Google Drive ไม่สมบูรณ์หรือไม่สามารถกู้คืนได้',
      });
      return;
    }

    let savedVaultArchiveName: string | null = null;
    if (saveToVault) {
      let destArchiveName = tmpTarget.safeName;
      let destPath = resolveSafeBackupArchivePath(destArchiveName);
      if (destPath && fs.existsSync(destPath)) {
        const extMatch = destArchiveName.match(/(\.tar\.gz|\.tgz|\.tar)$/i);
        const ext = extMatch ? extMatch[1] : '.tar';
        const stem = destArchiveName.slice(0, destArchiveName.length - ext.length);
        destArchiveName = `${stem}_drive_${Date.now()}${ext}`;
        destPath = resolveSafeBackupArchivePath(destArchiveName);
      }
      if (destPath) {
        fs.copyFileSync(tmpTarget.path, destPath);
        savedVaultArchiveName = destArchiveName;
      }
    }

    const actor = getActor(req, res);
    const result = await restoreFromTarBackup(tmpTarget.path, {
      archiveDisplayName: `${tmpTarget.safeName} (Google Drive)`,
      restoreWeb,
      restoreUploads,
      restoreSql,
      actorName: actor.name,
      actorUsername: actor.username,
    });

    store.logAudit(
      actor.username,
      actor.name,
      'RESTORE_BACKUP_FROM_GDRIVE',
      'system',
      fileId,
      `กู้คืนระบบจากไฟล์ Google Drive "${tmpTarget.safeName}" (web=${restoreWeb ? 1 : 0}, uploads=${restoreUploads ? 1 : 0}, sql=${restoreSql ? 1 : 0}${savedVaultArchiveName ? `, savedVault=${savedVaultArchiveName}` : ''})`
    );

    const archives = await listSavedBackups();
    res.json({
      success: true,
      result,
      savedVaultArchiveName,
      archives,
      logs: store.getBackupLogs(80),
      mysqlStatus: store.getMysqlStatus(),
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถกู้คืนข้อมูลจากไฟล์ Google Drive ได้',
    });
  } finally {
    safeUnlinkTempFile(tmpTarget?.path);
  }
});

async function handleDeleteDriveBackup(req: Request, res: Response, rawFileId: unknown): Promise<void> {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    Pragma: 'no-cache',
    Expires: '0',
  });
  const fileId = String(rawFileId || '').trim();
  if (!isValidDriveId(fileId)) {
    res.status(400).json({ success: false, message: 'Google Drive File ID ไม่ถูกต้อง' });
    return;
  }
  try {
    const delRes = await deleteGoogleDriveFile(fileId);
    if (!delRes.ok) {
      res.status(delRes.needsReauth ? 403 : 500).json({
        success: false,
        needsReauth: Boolean(delRes.needsReauth),
        message: delRes.error || 'ลบไฟล์จาก Google Drive ไม่สำเร็จ',
      });
      return;
    }
    const actor = getActor(req, res);
    if (!delRes.alreadyDeleted) {
      store.logAudit(
        actor.username,
        actor.name,
        'DELETE_BACKUP_FROM_GDRIVE',
        'system',
        fileId,
        delRes.trashedOnly
          ? `ย้ายไฟล์สำรองไปถังขยะใน Google Drive (ID: ${fileId})`
          : `ลบไฟล์สำรองออกจาก Google Drive (ID: ${fileId})`
      );
    }
    res.json({
      success: true,
      trashedOnly: Boolean(delRes.trashedOnly),
      alreadyDeleted: Boolean(delRes.alreadyDeleted),
      message: delRes.alreadyDeleted
        ? 'ไฟล์นี้ถูกลบออกจาก Google Drive ไปแล้ว (อัปเดตรายการล่าสุดให้แล้ว)'
        : delRes.trashedOnly
          ? 'ย้ายไฟล์ไปที่ถังขยะใน Google Drive เรียบร้อยแล้ว'
          : 'ลบไฟล์ออกจาก Google Drive เรียบร้อยแล้ว',
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการลบไฟล์จาก Google Drive',
    });
  }
}

router.post('/api/backup/drive/delete', requirePermission('restore_backup'), async (req: Request, res: Response) => {
  const body = (req.body || {}) as Record<string, unknown>;
  await handleDeleteDriveBackup(req, res, body.fileId || body.id);
});

router.delete('/api/backup/drive/:fileId', requirePermission('restore_backup'), async (req: Request, res: Response) => {
  await handleDeleteDriveBackup(req, res, req.params.fileId);
});

export default router;
