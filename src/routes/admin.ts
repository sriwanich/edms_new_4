import { verifyPassword, hashPassword, needsPasswordRehash } from '../utils/argon2Helper.ts';
import { Router, Request, Response } from 'express';
import os from 'os';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { store, getPersistPath } from '../db/store.ts';
import {
  getActiveSessionsList,
  terminateSessionById,
  terminateAllOtherSessions,
  updateSessionPresenceHeartbeat,
  presenceEmitter,
} from '../middleware/session.ts';
import { computeEventFieldChanges } from '../utils/syncActivityMeta.ts';
import { getSocialOAuthAdminStatus } from '../services/socialOAuthService.ts';
import {
  requireAuth,
  requirePermission,
  requireAnyPermission,
  hasPermission,
  isEffectiveMobile,
  appendDeviceQuery,
  redirectIfWrongDevice,
  resolveUserAccountDetails,
  getCachedProfileContext,
} from '../middleware/auth.ts';
import {
  PERMISSION_DEFINITIONS,
  cloneDefaultRolePermissions,
  evaluateEffectivePermission,
  getGroupedPermissionModules,
  normalizeRolePermissions,
  resolveEffectiveRolePermissions,
} from '../utils/permissions.ts';
import {
  THAI_MONTHS_SHORT,
  getBangkokNow,
  formatYMD,
  formatHMS,
  formatDateTimeSQL,
  formatThaiDate,
  formatThaiShortDate,
  formatThaiDateTime,
  formatTimeHM,
  getFileIcon,
  getRealFileSize,
  getMobileCategoryColor,
  normalizeCategoryIconClass,
  normalizeCategoryColorHex,
  resolveMobileCategoryIcon,
} from '../utils/thai.ts';
import {
  classifyDutyCategory,
  isDutyStatusActiveNow,
  isDutyStatusCurrentOrUpcoming,
  LEAVE_TYPE_OPTIONS,
  TRAVEL_TYPE_OPTIONS,
} from '../utils/dutyStatus.ts';
import { AuditLogEntry, ChangeType, EventItem, LegalDocumentSection, LegalDocumentType, PermissionKey, RolePermissionsMap, UserRole } from '../types.ts';
import { buildGoogleCalendarTemplateUrl, getLineConfigStatus } from '../services/lineService.ts';
import {
  syncEventToGoogleCalendar,
  deleteEventFromGoogleCalendar,
  getGoogleCalendarSyncStatus,
  clearGoogleCalendarCaches,
  testGoogleCalendarApiConnection,
} from '../services/googleCalendarService.ts';
import { clearGoogleDriveCaches, getGoogleDriveConfigStatus, isValidDriveId } from '../services/googleDriveService.ts';
import { getDriveConfigSummary } from './maintenance.ts';
import {
  notifyEventViaWebPush,
  getPushStats,
  getVapidPublicKey,
  resetVapidConfigCache,
  generateNewVapidKeysPair,
} from '../services/notificationService.ts';
import {
  getSmtpConfigStatus,
  sendPasswordChangeStatusEmail,
  testSmtpConnection,
} from '../services/emailService.ts';
import {
  clearFailedAttemptsImmediate,
  getFail2BanDashboardPayload,
  getNormalizedClientIp,
  manualBanIpImmediate,
  unbanAllIpsImmediate,
  unbanIpImmediate,
  updateFail2BanConfigImmediate,
} from '../services/fail2banService.ts';
import {
  getTotpAdoptionStats,
  getTotpSystemConfig,
  normalizeTotpEnforceMode,
} from '../services/totpService.ts';
import { resetWorkingMysqlHost, testMysqlConnection } from '../db/mysqlSync.ts';
import { clearSystemCaches, formatBytesLabel, getSystemCacheStats, getUploadsSummary } from '../utils/systemCache.ts';
import { getSystemResourceMetrics } from '../utils/systemMetrics.ts';
import {
  buildResponsibleOptionsForForm,
  enrichResponsiblePersons,
  getEffectivePersonPosition,
  getPersonHeadSortRank,
  isCollectivePersonName,
  isFreeChoicePersonOption,
  isHiddenCollectiveOrSummaryPerson,
  resolveCollectiveMembers,
  sortResponsiblePersonsIndividualsFirst,
  stripPostponeNoticeFromDescription,
  syncCollectiveResponsiblePersonsInStore,
} from '../utils/personnelGroups.ts';
import {
  ACTING_ROLE_DEFINITIONS,
  getPersonActingRole,
  resolveActingRoleByPosition,
  resolveAnyHeadRoleByTag,
  resolvePersonsForTag,
} from '../utils/actingRoles.ts';
import { createAssigneeTagResolver } from '../utils/assigneeTags.ts';
import {
  createProfileLookup,
  findLinkedUserForPerson,
  findMatchedPersonForUser,
  resolveActorProfile,
  resolvePersonFullName,
  resolvePersonProfileAvatar,
  resolveUserFullName,
} from '../utils/personProfile.ts';
import { formatChangelogEntryContent, sanitizeChangelogHtml } from '../utils/changelogHtml.ts';
import { normalizeVersionKey } from '../db/appVersions.ts';
import {
  uploadsDir,
  ensureEventAttachmentDir,
  ensureChangelogUploadDir,
  ensurePersonAvatarDir,
  ensurePersonTransferDir,
  ensureProfileAvatarDir,
  ensureBrandingUploadDir,
  ensureManualUploadDir,
  isAvatarFileStillReferenced,
  isPersonTransferFileStillReferenced,
  sanitizeUploadFilename,
  toRelativeUploadPath,
  getUploadUrl,
  getUploadDisplayName,
  getEventAttachments,
  getEventAttachmentSizes,
  removeUnreferencedUploadFile,
} from '../utils/uploads.ts';
import {
  CONVERTIBLE_IMAGE_EXTS,
  convertMulterFileToWebp,
  optimizeUploadedImages,
  saveBase64ImageAsWebp,
} from '../utils/imageProcessor.ts';

const router = Router();

const ALLOWED_IMAGE_UPLOAD_EXTS: readonly string[] = CONVERTIBLE_IMAGE_EXTS;

const ALLOWED_EVENT_ATTACHMENT_EXTS = [
  '.pdf',
  ...CONVERTIBLE_IMAGE_EXTS,
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
];

function isUploadFileStillReferenced(events: EventItem[], filePath: string | null | undefined): boolean {
  if (!filePath) return false;
  return events.some(
    (ev) =>
      getEventAttachments(ev).includes(filePath) ||
      ev.postpone_file_name === filePath ||
      ev.cancel_file_name === filePath
  );
}

function collectMulterFieldFiles(req: Request, fieldNames: string[]): Express.Multer.File[] {
  const collected: Express.Multer.File[] = [];
  if (req.file && fieldNames.includes(req.file.fieldname)) {
    collected.push(req.file);
  }
  if (req.files) {
    if (Array.isArray(req.files)) {
      for (const f of req.files) {
        if (fieldNames.includes(f.fieldname)) collected.push(f);
      }
    } else {
      const map = req.files as Record<string, Express.Multer.File[]>;
      for (const name of fieldNames) {
        if (Array.isArray(map[name])) {
          collected.push(...map[name]);
        }
      }
    }
  }
  return collected;
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const targetDate = String(req.body?.new_date || req.body?.date || '').trim();
    cb(null, ensureEventAttachmentDir(file.fieldname, targetDate));
  },
  filename: (_req, file, cb) => {
    cb(null, sanitizeUploadFilename(file.originalname));
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (
      ALLOWED_EVENT_ATTACHMENT_EXTS.includes(ext) ||
      (mime.startsWith('image/') && !mime.includes('svg'))
    ) {
      cb(null, true);
    } else {
      cb(new Error('รองรับเฉพาะไฟล์ PDF, รูปภาพ (JPG, PNG, WEBP, GIF, HEIC, AVIF), Word, Excel, PowerPoint เท่านั้น'));
    }
  },
});

const profileImageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, ensureProfileAvatarDir()),
    filename: (_req, file, cb) => cb(null, sanitizeUploadFilename(file.originalname, 'avatar_')),
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_IMAGE_UPLOAD_EXTS.includes(ext)) cb(null, true);
    else cb(new Error('รองรับเฉพาะไฟล์รูปภาพ JPG, JPEG, PNG, WEBP, GIF, HEIC, AVIF เท่านั้น'));
  },
});

const personFilesUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      if (file.fieldname === 'transfer_file') {
        const transferDate = String(req.body?.transfer_date || '').trim();
        cb(null, ensurePersonTransferDir(transferDate));
        return;
      }
      cb(null, ensurePersonAvatarDir());
    },
    filename: (_req, file, cb) => {
      const prefix = file.fieldname === 'transfer_file' ? 'transfer_' : 'person_';
      cb(null, sanitizeUploadFilename(file.originalname, prefix));
    },
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (file.fieldname === 'transfer_file') {
      if (
        ALLOWED_EVENT_ATTACHMENT_EXTS.includes(ext) ||
        (mime.startsWith('image/') && !mime.includes('svg'))
      ) {
        cb(null, true);
      } else {
        cb(new Error('เอกสารแนบคำสั่งย้ายรองรับเฉพาะไฟล์ PDF, รูปภาพ, Word, Excel, PowerPoint เท่านั้น'));
      }
      return;
    }
    if (ALLOWED_IMAGE_UPLOAD_EXTS.includes(ext)) cb(null, true);
    else cb(new Error('รองรับเฉพาะไฟล์รูปภาพ JPG, JPEG, PNG, WEBP, GIF, HEIC, AVIF เท่านั้น'));
  },
});

async function optimizePersonUploads(req: Request, _res: Response, next: (err?: unknown) => void): Promise<void> {
  try {
    const filesMap = (req.files && !Array.isArray(req.files) ? req.files : {}) as Record<string, Express.Multer.File[]>;
    const tasks: Promise<unknown>[] = [];
    if (Array.isArray(filesMap.profile_image)) {
      for (const f of filesMap.profile_image) tasks.push(convertMulterFileToWebp(f, 'person'));
    }
    if (Array.isArray(filesMap.transfer_file)) {
      for (const f of filesMap.transfer_file) tasks.push(convertMulterFileToWebp(f, 'attachment'));
    }
    if (tasks.length > 0) await Promise.all(tasks);
    next();
  } catch (err) {
    next(err);
  }
}

const changelogImageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, ensureChangelogUploadDir()),
    filename: (_req, file, cb) => cb(null, sanitizeUploadFilename(file.originalname)),
  }),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_IMAGE_UPLOAD_EXTS.includes(ext)) cb(null, true);
    else cb(new Error('รองรับเฉพาะไฟล์รูปภาพ JPG, JPEG, PNG, WEBP, GIF, HEIC, AVIF เท่านั้น'));
  },
});

const siteLogoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, ensureBrandingUploadDir()),
    filename: (_req, file, cb) => cb(null, sanitizeUploadFilename(file.originalname, 'logo_')),
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_IMAGE_UPLOAD_EXTS.includes(ext)) cb(null, true);
    else cb(new Error('รองรับเฉพาะไฟล์รูปภาพ JPG, JPEG, PNG, WEBP, GIF, HEIC, AVIF เท่านั้น'));
  },
});

const manualScreenshotUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, ensureManualUploadDir()),
    filename: (_req, file, cb) => cb(null, sanitizeUploadFilename(file.originalname, 'manual_')),
  }),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (ALLOWED_IMAGE_UPLOAD_EXTS.includes(ext) || (mime.startsWith('image/') && !mime.includes('svg'))) {
      cb(null, true);
    } else {
      cb(new Error('รองรับเฉพาะไฟล์รูปภาพ JPG, JPEG, PNG, WEBP, GIF, HEIC, AVIF เท่านั้น'));
    }
  },
});

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h} ชม. ${m} น.`;
}

function getSystemAndStats(clientIp?: string) {
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowTime = formatHMS(now);
  const thisMonthPrefix = today.slice(0, 7);
  const thisYearPrefix = today.slice(0, 4);

  let ongoing = 0;
  let completed = 0;
  let upcoming = 0;
  let cancelled = 0;
  let postponed = 0;
  let completedEventsToday = 0;
  let dailyToday = 0;
  let dailyMonth = 0;
  let dailyYear = 0;

  const activeEventsList = (data.events || []).filter((e) => !e.is_deleted);
  const trashedEventsCount = (data.events || []).length - activeEventsList.length;

  const completedByDate = new Map<string, number>();
  const totalByDate = new Map<string, number>();
  for (const ev of activeEventsList) {
    if (ev.date === today) dailyToday++;
    if (ev.date?.startsWith(thisMonthPrefix)) dailyMonth++;
    if (ev.date?.startsWith(thisYearPrefix)) dailyYear++;

    if (ev.status === 'ยกเลิก') {
      cancelled++;
      continue;
    }
    if (ev.status === 'เลื่อน') {
      postponed++;
      continue;
    }
    if (!ev.date) {
      upcoming++;
      continue;
    }
    totalByDate.set(ev.date, (totalByDate.get(ev.date) || 0) + 1);
    if (ev.date < today) {
      completed++;
      completedByDate.set(ev.date, (completedByDate.get(ev.date) || 0) + 1);
    } else if (ev.date > today) {
      upcoming++;
    } else {
      if (ev.time_to && ev.time_to < nowTime) {
        completed++;
        completedEventsToday++;
        completedByDate.set(ev.date, (completedByDate.get(ev.date) || 0) + 1);
      } else {
        ongoing++;
      }
    }
  }

  const completedTrend10Days: Array<{
    date: string;
    label: string;
    shortLabel: string;
    count: number;
    total: number;
    isToday: boolean;
  }> = [];
  for (let offset = 9; offset >= 0; offset--) {
    const dt = new Date(now.getTime());
    dt.setDate(dt.getDate() - offset);
    const ymd = formatYMD(dt);
    const shortThai = `${dt.getDate()} ${THAI_MONTHS_SHORT[dt.getMonth()]}`;
    const fullThai = formatThaiShortDate(ymd);
    completedTrend10Days.push({
      date: ymd,
      label: offset === 0 ? `วันนี้ (${fullThai})` : fullThai,
      shortLabel: offset === 0 ? 'วันนี้' : shortThai,
      count: completedByDate.get(ymd) || 0,
      total: totalByDate.get(ymd) || 0,
      isToday: offset === 0,
    });
  }

  const sysMetrics = getSystemResourceMetrics(clientIp);
  const memPercent = sysMetrics.memPercent;
  const cpuCount = sysMetrics.cpuCount;
  const cpuLoad = sysMetrics.cpuLoad1;
  const cpuLoad5 = sysMetrics.cpuLoad5;
  const cpuLoad15 = sysMetrics.cpuLoad15;
  const cpuModel = sysMetrics.cpuModel;
  const platform = sysMetrics.platform;
  const uptimeFormatted = sysMetrics.osUptimeFormatted;
  const heapUsed = sysMetrics.heapUsedLabel;
  const rssUsed = sysMetrics.rssLabel;

  let storeBytes = 0;
  try {
    const persistPath = getPersistPath();
    if (fs.existsSync(persistPath)) {
      storeBytes = fs.statSync(persistPath).size;
    }
  } catch {
    storeBytes = 0;
  }
  const uploadsSummary = getUploadsSummary();
  const totalAppDataBytes = storeBytes + uploadsSummary.bytes;
  const cacheStats = getSystemCacheStats();
  const mysqlStatus = store.getMysqlStatus();
  const gcalStatus = getGoogleCalendarSyncStatus();
  const gdriveStatus = getGoogleDriveConfigStatus();
  const lineStatus = getLineConfigStatus();
  const pushStats = getPushStats();
  const smtpStatus = getSmtpConfigStatus();
  const backupSettings = store.getBackupSettings();
  const lastBackupLog = store.getBackupLogs(1)[0] || null;
  const githubSync = store.getGithubSyncConfig();
  const githubConfigured = Boolean(githubSync && (githubSync.enabled || githubSync.repo || githubSync.encryptedToken));
  const githubRepo = githubSync?.repo || '-';
  const githubBranch = githubSync?.branch || 'main';
  const githubLastSyncedAt = githubSync?.lastSyncedAt || null;
  const githubLastCommitSha = githubSync?.lastSyncedCommitSha ? githubSync.lastSyncedCommitSha.slice(0, 7) : (githubSync?.lastRemoteCommitSha ? githubSync.lastRemoteCommitSha.slice(0, 7) : null);
  const githubVisibility = githubSync?.lastRepoVisibility || 'unknown';

  const healthScore = Math.max(
    40,
    Math.min(100, Math.round(100 - sysMetrics.cpuUsagePercent * 0.25 - memPercent * 0.2))
  );
  const healthStatus = healthScore >= 75 ? 'healthy' : healthScore >= 50 ? 'warning' : 'critical';
  const healthLabel = healthScore >= 75 ? 'ระบบทำงานปกติ' : healthScore >= 50 ? 'โหลดปานกลาง' : 'โหลดสูง';

  // Top 5 aggregations
  const countTop = (getter: (ev: EventItem) => string) => {
    const map = new Map<string, number>();
    for (const ev of activeEventsList) {
      const k = (getter(ev) || 'ไม่ระบุ').trim();
      map.set(k, (map.get(k) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  };

  // Monthly trend last 12 months (Total vs Completed)
  const monthlyLabels: string[] = [];
  const monthlyValues: number[] = [];
  const monthlyCompletedValues: number[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const prefix = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = `${THAI_MONTHS_SHORT[d.getMonth()]} ${(d.getFullYear() + 543) % 100}`;
    const monthEvents = activeEventsList.filter((ev) => ev.date?.startsWith(prefix));
    const completedInMonth = monthEvents.filter((ev) => {
      if (ev.status === 'ยกเลิก' || ev.status === 'เลื่อน' || !ev.date) return false;
      if (ev.date < today) return true;
      if (ev.date === today && ev.time_to && ev.time_to < nowTime) return true;
      return false;
    }).length;
    monthlyLabels.push(label);
    monthlyValues.push(monthEvents.length);
    monthlyCompletedValues.push(completedInMonth);
  }

  // Stacked Department x Status (Top 6 departments)
  const deptStatusMap = new Map<string, { completed: number; active: number; changed: number }>();
  for (const ev of activeEventsList) {
    const dept = (ev.department || 'ไม่ระบุหน่วยงาน').trim();
    if (!deptStatusMap.has(dept)) deptStatusMap.set(dept, { completed: 0, active: 0, changed: 0 });
    const entry = deptStatusMap.get(dept)!;
    if (ev.status === 'ยกเลิก' || ev.status === 'เลื่อน') {
      entry.changed++;
    } else if (ev.date && (ev.date < today || (ev.date === today && ev.time_to && ev.time_to < nowTime))) {
      entry.completed++;
    } else {
      entry.active++;
    }
  }
  const departmentStatusStats = Array.from(deptStatusMap.entries())
    .map(([label, v]) => ({ label, ...v, total: v.completed + v.active + v.changed }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 6);

  // Category Breakdown
  const catNameMap = new Map<number, { name: string; color: string }>();
  for (const c of data.event_categories || []) {
    catNameMap.set(Number(c.id), { name: c.name, color: c.color || '#1e6fd9' });
  }
  const catCountMap = new Map<string, { label: string; count: number; color: string }>();
  for (const ev of activeEventsList) {
    const cat = ev.category_id ? catNameMap.get(Number(ev.category_id)) : undefined;
    const key = cat ? cat.name : 'ไม่ระบุหมวดหมู่';
    if (!catCountMap.has(key)) {
      catCountMap.set(key, { label: key, count: 0, color: cat?.color || '#64748b' });
    }
    catCountMap.get(key)!.count++;
  }
  const categoryStats = Array.from(catCountMap.values()).sort((a, b) => b.count - a.count);

  // Bubble Chart: Day of week (0=Mon..6=Sun) x Start Hour (6..20)
  const THAI_DAY_SHORT = ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'];
  const bubbleBucketMap = new Map<string, { dayIdx: number; hour: number; count: number }>();
  const weekdayTotals = Array.from({ length: 7 }, (_, idx) => ({
    label: THAI_DAY_SHORT[idx],
    total: 0,
    completed: 0,
  }));

  for (const ev of activeEventsList) {
    if (!ev.date || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) continue;
    const d = new Date(`${ev.date}T12:00:00`);
    if (isNaN(d.getTime())) continue;
    const dayIdx = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
    weekdayTotals[dayIdx].total++;
    const isCompleted = ev.status !== 'ยกเลิก' && ev.status !== 'เลื่อน' &&
      (ev.date < today || (ev.date === today && Boolean(ev.time_to && ev.time_to < nowTime)));
    if (isCompleted) weekdayTotals[dayIdx].completed++;

    const hm = (ev.time_from || '09:00').split(':');
    const rawHour = Number(hm[0]);
    const hour = Number.isFinite(rawHour) ? Math.min(20, Math.max(6, rawHour)) : 9;
    const bKey = `${dayIdx}_${hour}`;
    if (!bubbleBucketMap.has(bKey)) {
      bubbleBucketMap.set(bKey, { dayIdx, hour, count: 0 });
    }
    bubbleBucketMap.get(bKey)!.count++;
  }

  const bubbleOfficePoints: Array<{ x: number; y: number; r: number; count: number; dayLabel: string; timeLabel: string }> = [];
  const bubbleOffPoints: Array<{ x: number; y: number; r: number; count: number; dayLabel: string; timeLabel: string }> = [];
  for (const b of bubbleBucketMap.values()) {
    const pt = {
      x: b.dayIdx + 1,
      y: b.hour,
      r: Math.min(20, 5 + b.count * 3.2),
      count: b.count,
      dayLabel: THAI_DAY_SHORT[b.dayIdx],
      timeLabel: `${String(b.hour).padStart(2, '0')}:00 น.`,
    };
    const isOffice = b.dayIdx < 5 && b.hour >= 8 && b.hour <= 16;
    if (isOffice) bubbleOfficePoints.push(pt);
    else bubbleOffPoints.push(pt);
  }

  // Rayong 8 Districts Spatial Aggregation
  const districtDefs = [
    { key: 'mueang', name: 'อ.เมืองระยอง', re: /เมืองระยอง|ศูนย์ราชการจังหวัดระยอง|ศาลากลางจังหวัดระยอง|มาบตาพุด|เชิงเนิน|ท่าประดู่|ปากน้ำระยอง|ตำบลเพ|บ้านเพ|ตะพง|กะเฉด|ทับมา|น้ำคอก|ห้วยโป่ง|เนินพระ|สำนักทอง|ระยอง/i },
    { key: 'banchang', name: 'อ.บ้านฉาง', re: /บ้านฉาง|พลา|สำนักท้อน|อู่ตะเภา/i },
    { key: 'nikhom', name: 'อ.นิคมพัฒนา', re: /นิคมพัฒนา|มาบข่า|พนานิคม|มะขามคู่/i },
    { key: 'pluakdaeng', name: 'อ.ปลวกแดง', re: /ปลวกแดง|ตาสิทธิ์|แม่น้ำคู้|ละหาร|มาบยางพร/i },
    { key: 'bankhai', name: 'อ.บ้านค่าย', re: /บ้านค่าย|หนองละลอก|หนองตะพาน|ตาขัน|บางบุตร|ชากบก/i },
    { key: 'wangchan', name: 'อ.วังจันทร์', re: /วังจันทร์|ชุมแสง|ป่ายุบใน|พลงตาเอี่ยม/i },
    { key: 'klaeng', name: 'อ.แกลง', re: /อำเภอแกลง|อ\.แกลง|เมืองแกลง|ทางเกวียน|วังหว้า|ชากโดน|ทุ่งควายกิน|ประแส|กองดิน/i },
    { key: 'khaochamao', name: 'อ.เขาชะเมา', re: /เขาชะเมา|น้ำเป็น|ห้วยทับมอญ|เขาน้อย|ชำฆ้อ/i },
  ];
  const districtCountMap: Record<string, number> = {
    mueang: 0, banchang: 0, nikhom: 0, pluakdaeng: 0,
    bankhai: 0, wangchan: 0, klaeng: 0, khaochamao: 0,
  };
  let outsideProvinceCount = 0;

  const rayongByMonth = new Map<string, number>();
  const outsideByMonth = new Map<string, number>();

  for (const ev of activeEventsList) {
    const loc = (ev.location || '').trim();
    if (!loc) continue;
    // Check specific outer districts first before mueang fallback
    const orderedKeys = ['banchang', 'nikhom', 'pluakdaeng', 'bankhai', 'wangchan', 'klaeng', 'khaochamao', 'mueang'];
    let matched = false;
    // If explicitly names another province without Rayong, count as outside province
    const otherProv = /กรุงเทพ|นนทบุรี|ปทุมธานี|ชลบุรี|จันทบุรี|ตราด|สระแก้ว|ปราจีนบุรี|ฉะเชิงเทรา|สมุทรปราการ|เชียงใหม่|ขอนแก่น|นครราชสีมา|ภูเก็ต/i.test(loc) && !/ระยอง/i.test(loc);
    if (!otherProv) {
      for (const dk of orderedKeys) {
        const def = districtDefs.find((x) => x.key === dk);
        if (def && def.re.test(loc)) {
          districtCountMap[dk]++;
          matched = true;
          break;
        }
      }
    }
    const ym = ev.date ? ev.date.slice(0, 7) : '';
    if (matched) {
      if (ym) rayongByMonth.set(ym, (rayongByMonth.get(ym) || 0) + 1);
    } else {
      outsideProvinceCount++;
      if (ym) outsideByMonth.set(ym, (outsideByMonth.get(ym) || 0) + 1);
    }
  }

  const rayongMonthlyTrend6: Array<{
    ym: string;
    label: string;
    inRayong: number;
    outside: number;
    isCurrent: boolean;
  }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    rayongMonthlyTrend6.push({
      ym,
      label: THAI_MONTHS_SHORT[d.getMonth()],
      inRayong: rayongByMonth.get(ym) || 0,
      outside: outsideByMonth.get(ym) || 0,
      isCurrent: i === 0,
    });
  }

  const districtStats = {
    districts: districtDefs.map((d) => ({ key: d.key, name: d.name, count: districtCountMap[d.key] || 0 })),
    outsideProvinceCount,
    monthlyTrend6: rayongMonthlyTrend6,
  };

  return {
    statsData: { ongoing, completed, upcoming, cancelled, postponed },
    completedEventsToday,
    completedTrend10Days,
    trashedEventsCount,
    dailyStats: { today: dailyToday, thisMonth: dailyMonth, thisYear: dailyYear, total: activeEventsList.length },
    systemInfo: {
      cpuLoad,
      cpuLoad5,
      cpuLoad15,
      cpuUsagePercent: sysMetrics.cpuUsagePercent,
      processCpuPercent: sysMetrics.processCpuPercent,
      cpuCores: cpuCount,
      cpuModel,
      memPercent,
      memUsed: sysMetrics.memUsedLabel,
      memTotal: sysMetrics.memTotalLabel,
      memFree: sysMetrics.memFreeLabel,
      processMemPercent: sysMetrics.processMemPercent,
      heapUsed,
      rssUsed,
      diskPercent:
        sysMetrics.disk.totalBytes > 0
          ? sysMetrics.disk.percent
          : Math.min(95, Math.max(1, Math.round((totalAppDataBytes / (100 * 1024 * 1024)) * 100))),
      diskUsed: sysMetrics.disk.usedLabel,
      diskTotal: sysMetrics.disk.totalLabel,
      diskFree: sysMetrics.disk.freeLabel,
      dataSize: formatBytesLabel(storeBytes),
      uploadsSize: uploadsSummary.sizeLabel,
      uploadsFiles: uploadsSummary.files,
      totalStorageSize: formatBytesLabel(totalAppDataBytes),
      nodeVersion: sysMetrics.nodeVersion,
      platform,
      osName: sysMetrics.osName,
      uptimeFormatted,
      processUptimeFormatted: sysMetrics.processUptimeFormatted,
      databaseStatus: mysqlStatus.configured
        ? (mysqlStatus.connected ? 'MySQL Connected' : 'MySQL Configured')
        : 'JSON Store Active',
      mysqlConfigured: mysqlStatus.configured,
      mysqlConnected: mysqlStatus.connected,
      mysqlDatabase: mysqlStatus.database || '-',
      mysqlHost: mysqlStatus.host || '-',
      mysqlLastSync: mysqlStatus.lastWriteAt || mysqlStatus.lastSyncedAt || null,
      mysqlCounts: mysqlStatus.counts,
      gcalConfigured: gcalStatus.configured,
      gcalSynced: gcalStatus.syncedEventsCount,
      gcalTotal: gcalStatus.totalEvents,
      gcalPending: gcalStatus.pendingEventsCount,
      gcalCalendarId: gcalStatus.calendarId,
      lineConfigured: lineStatus.hasAccessToken && lineStatus.hasChannelSecret,
      lineHasTarget: Boolean(lineStatus.targetId),
      lineReplyEnabled: lineStatus.replyEnabled,
      pushSubscriberCount: pushStats.active,
      pushVapidReady: Boolean(getVapidPublicKey()),
      gdriveConfigured: gdriveStatus.configured,
      gdriveHasDedicatedToken: gdriveStatus.hasDedicatedDriveToken,
      gdriveTokenMode: gdriveStatus.tokenMode,
      gdriveAutoUpload: gdriveStatus.autoUploadDrive,
      gdriveRetentionCount: gdriveStatus.driveRetentionCount,
      gdriveFolderId: gdriveStatus.folderId,
      gdriveFolderName: gdriveStatus.folderName,
      gdriveLiveOk: gdriveStatus.liveOk,
      gdriveNeedsReauth: gdriveStatus.needsReauth,
      gdriveUserEmail: gdriveStatus.userEmail,
      gdriveUserName: gdriveStatus.userName,
      gdriveQuotaUsedLabel: gdriveStatus.quotaUsed !== null ? formatBytesLabel(gdriveStatus.quotaUsed) : null,
      gdriveQuotaLimitLabel: gdriveStatus.quotaLimit ? formatBytesLabel(gdriveStatus.quotaLimit) : null,
      gdriveFilesCount: gdriveStatus.driveFilesCount,
      gdriveLastCheckedAt: gdriveStatus.lastCheckedAt,
      gdriveLastUploadAt: gdriveStatus.lastUploadAt,
      gdriveLastArchiveName: gdriveStatus.lastArchiveName,
      gdriveLastError: gdriveStatus.lastError,
      smtpConfigured: smtpStatus.configured,
      smtpHost: smtpStatus.host || '',
      smtpPort: smtpStatus.port,
      smtpSecureMode: smtpStatus.secureMode,
      smtpFromEmail: smtpStatus.fromEmail || '',
      backupAutoEnabled: Boolean(backupSettings.auto_backup_enabled),
      backupLastAt: lastBackupLog ? lastBackupLog.created_at : null,
      backupLastArchive: lastBackupLog ? lastBackupLog.archive_name : null,
      backupLastStatus: lastBackupLog ? lastBackupLog.status : null,
      githubConfigured,
      githubRepo,
      githubBranch,
      githubLastSyncedAt,
      githubLastCommitSha,
      githubVisibility,
      network: sysMetrics.network,
    },
    healthScore,
    healthStatus,
    healthLabel,
    cacheStats,
    descriptionStats: countTop((e) => e.description.split('\n')[0] || 'ไม่ระบุ'),
    departmentStats: countTop((e) => e.department),
    chairmanStats: countTop((e) => e.chairman),
    locationStats: countTop((e) => e.location),
    monthlyLabels,
    monthlyValues,
    monthlyCompletedValues,
    departmentStatusStats,
    categoryStats,
    bubbleSchedulePoints: { office: bubbleOfficePoints, off: bubbleOffPoints },
    weekdayDistribution: weekdayTotals,
    districtStats,
  };
}

async function handleProfileUpdate(req: Request): Promise<{ ok: boolean; msg: string }> {
  const actorUser = req.res?.locals?.currentUser || store.getData().users.find((u) => u.username === req.session.username);
  if (!actorUser || !hasPermission(actorUser.role, 'edit_own_profile')) {
    return { ok: false, msg: 'ไม่มีสิทธิ์แก้ไขข้อมูลส่วนตัวตามที่ผู้ดูแลระบบกำหนด' };
  }
  const user = actorUser;

  const firstName = String(req.body.first_name || '').trim();
  const lastName = String(req.body.last_name || '').trim();
  const hasNicknameInput = req.body.nickname !== undefined;
  const rawNickname = hasNicknameInput ? String(req.body.nickname || '').trim().slice(0, 120) : '';
  const nextNickname = hasNicknameInput ? (rawNickname || null) : undefined;
  const department = String(req.body.department || '').trim();
  const ceremonialTeam = String(req.body.ceremonial_team || '').trim();
  const oldPassword = String(req.body.old_password || '');
  const newPassword = String(req.body.new_password || '');
  const confirmPassword = String(req.body.confirm_password || '');

  const attemptingPasswordChange = Boolean(newPassword || confirmPassword);
  const clientIp = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();

  if (!oldPassword.trim()) {
    if (attemptingPasswordChange) {
      void sendPasswordChangeStatusEmail({
        user,
        success: false,
        reason: 'กรุณากรอกรหัสผ่านปัจจุบันก่อนยืนยันการแก้ไขข้อมูล',
        channel: 'หน้าแก้ไขข้อมูลส่วนตัว',
        ipAddress: clientIp,
      });
    }
    return { ok: false, msg: 'กรุณากรอกรหัสผ่านปัจจุบันก่อนยืนยันการแก้ไขข้อมูล' };
  }
  if (!(await verifyPassword(oldPassword, user.password))) {
    if (attemptingPasswordChange) {
      void sendPasswordChangeStatusEmail({
        user,
        success: false,
        reason: 'รหัสผ่านปัจจุบันไม่ถูกต้อง',
        channel: 'หน้าแก้ไขข้อมูลส่วนตัว',
        ipAddress: clientIp,
      });
    }
    return { ok: false, msg: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' };
  }
  if (attemptingPasswordChange && newPassword.length < 6) {
    void sendPasswordChangeStatusEmail({
      user,
      success: false,
      reason: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร',
      channel: 'หน้าแก้ไขข้อมูลส่วนตัว',
      ipAddress: clientIp,
    });
    return { ok: false, msg: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร' };
  }
  if (newPassword && newPassword !== confirmPassword) {
    void sendPasswordChangeStatusEmail({
      user,
      success: false,
      reason: 'รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน',
      channel: 'หน้าแก้ไขข้อมูลส่วนตัว',
      ipAddress: clientIp,
    });
    return { ok: false, msg: 'รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน' };
  }
  const personsList = store.getData().responsible_persons || [];
  const linkedPerson = findMatchedPersonForUser(user, personsList);

  if (firstName) user.first_name = firstName;
  if (lastName) user.last_name = lastName;
  if (hasNicknameInput) user.nickname = nextNickname ?? null;
  if (req.body.department !== undefined) user.department = department;
  if (req.body.ceremonial_team !== undefined) user.ceremonial_team = ceremonialTeam;

  const oldUserImg = user.profile_image || user.avatar || null;
  let avatarChanged = false;
  // Handle uploaded profile image file or base64 or removal
  if (req.file) {
    const avatarUrl = getUploadUrl(toRelativeUploadPath(req.file.path));
    user.avatar = avatarUrl;
    user.profile_image = avatarUrl;
    avatarChanged = true;
  } else if (req.body.remove_profile_image === '1') {
    user.avatar = null;
    user.profile_image = null;
    avatarChanged = true;
  } else if (req.body.avatar !== undefined && req.body.avatar !== '') {
    let avatarVal = String(req.body.avatar).trim();
    if (avatarVal.startsWith('data:image/')) {
      try {
        const saved = await saveBase64ImageAsWebp(
          avatarVal,
          ensureProfileAvatarDir(),
          `avatar_${user.id}_${Date.now()}`,
          'avatar'
        );
        if (saved) {
          avatarVal = getUploadUrl(toRelativeUploadPath(saved.filePath));
        }
      } catch (err) {
        console.error('Failed to save base64 avatar in handleProfileUpdate:', err);
      }
    }
    user.avatar = avatarVal;
    user.profile_image = avatarVal;
    avatarChanged = true;
  }

  let passwordChanged = false;
  let passwordUpgraded = false;
  if (newPassword) {
    user.password = await hashPassword(newPassword);
    user.remember_token = null;
    user.remember_token_expires = null;
    passwordChanged = true;
  } else if (needsPasswordRehash(user.password)) {
    user.password = await hashPassword(oldPassword);
    passwordUpgraded = true;
  }
  await store.syncUserWrite(user, false);
  const actorName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username;
  if (passwordChanged) {
    store.logAudit(user.username, actorName, 'CHANGE_PASSWORD', 'auth', user.id, 'เปลี่ยนรหัสผ่านผ่านหน้าแก้ไขข้อมูลส่วนตัว (เข้ารหัส Argon2id)');
  } else if (passwordUpgraded) {
    store.logAudit(user.username, actorName, 'UPGRADE_PASSWORD_HASH', 'auth', user.id, 'อัปเกรดการเข้ารหัสรหัสผ่านเป็น Argon2id อัตโนมัติ');
  }
  if (newPassword) {
    void sendPasswordChangeStatusEmail({
      user,
      success: true,
      channel: 'หน้าแก้ไขข้อมูลส่วนตัว',
      ipAddress: clientIp,
    });
  }
  const currentPersonNickname = linkedPerson?.nickname ? String(linkedPerson.nickname).trim() : null;
  const nicknameChanged = Boolean(
    linkedPerson &&
    hasNicknameInput &&
    currentPersonNickname !== nextNickname
  );
  if (nicknameChanged && linkedPerson) {
    linkedPerson.nickname = nextNickname ?? null;
    store.logAudit(
      user.username,
      actorName,
      'UPDATE_PROFILE',
      'auth',
      user.id,
      `อัปเดตชื่อเล่นเป็น "${nextNickname || '-'}" ผ่านหน้าแก้ไขข้อมูลส่วนตัว`
    );
  }
  if (avatarChanged || nicknameChanged) {
    const allUsers = store.getData().users || [];
    const oldPersonImg = linkedPerson ? (linkedPerson.profile_image || linkedPerson.avatar || null) : null;
    if (linkedPerson) {
      if (avatarChanged) {
        linkedPerson.profile_image = user.profile_image || null;
        linkedPerson.avatar = user.profile_image || null;
      }
      await store.syncPersonProfileWrite(linkedPerson, false);
    }
    if (avatarChanged) {
      if (oldUserImg && oldUserImg !== user.profile_image) {
        removeUnreferencedUploadFile(oldUserImg, isAvatarFileStillReferenced(allUsers, personsList, oldUserImg));
      }
      if (oldPersonImg && oldPersonImg !== user.profile_image && oldPersonImg !== oldUserImg) {
        removeUnreferencedUploadFile(oldPersonImg, isAvatarFileStillReferenced(allUsers, personsList, oldPersonImg));
      }
    }
  }
  return { ok: true, msg: 'บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว' };
}

function parseInputDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    let year = Number(slashMatch[3]);
    if (year > 2400) year -= 543;
    return `${year}-${slashMatch[2].padStart(2, '0')}-${slashMatch[1].padStart(2, '0')}`;
  }
  return trimmed;
}

// Desktop Dashboard
router.get(['/dashboard', '/dashboard.php'], requirePermission('view_dashboard'), async (req: Request, res: Response) => {
  if (redirectIfWrongDevice(req, res, 'desktop', '/m_dashboard')) return;
  const startMs = Date.now();
  await store.expireCompletedDutyStatuses();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowTime = formatHMS(now);
  const nowSQL = formatDateTimeSQL(now);
  const reqClientIp = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  const info = getSystemAndStats(reqClientIp);

  const todayAgendaList = data.events
    .filter((ev) => !ev.is_deleted && ev.date === today)
    .sort((a, b) => (a.time_from || '').localeCompare(b.time_from || ''))
    .map((ev) => {
      let stateLabel = 'รอดำเนินการ';
      let stateClass = 'upcoming';
      if (ev.status === 'ยกเลิก') {
        stateLabel = 'ยกเลิก';
        stateClass = 'cancelled';
      } else if (ev.status === 'เลื่อน') {
        stateLabel = 'เลื่อน';
        stateClass = 'postponed';
      } else if (ev.time_to && ev.time_to < nowTime) {
        stateLabel = 'เสร็จสิ้น';
        stateClass = 'completed';
      } else if (ev.time_from && ev.time_from <= nowTime) {
        stateLabel = 'กำลังดำเนินการ';
        stateClass = 'ongoing';
      }
      return {
        ...ev,
        timeLabel: `${formatTimeHM(ev.time_from)} – ${formatTimeHM(ev.time_to)} น.`,
        stateLabel,
        stateClass,
      };
    });

  const activeDutyAwayList = store.getAwayRecords({ nowSQL }).map((p) => {
    const fullName = resolvePersonFullName(p, data.users || [], data.responsible_persons || []) || p.name;
    const resolvedAvatar = resolvePersonProfileAvatar(p, data.users || [], data.responsible_persons || []).avatar;
    return {
      ...p,
      name: fullName,
      avatar: resolvedAvatar,
      dutyCategory: p.status_category,
      startLabel: formatThaiShortDate((p.start_datetime || '').slice(0, 10)),
      endLabel: formatThaiShortDate((p.end_datetime || '').slice(0, 10)),
    };
  });
  const activeLeavesOnly = activeDutyAwayList.filter((p) => p.dutyCategory === 'leave');
  const activeTravelsOnly = activeDutyAwayList.filter((p) => p.dutyCategory === 'travel');

  const deptUsageMap = new Map<string, number>();
  for (const ev of data.events) {
    if (!ev.is_deleted && ev.department) {
      deptUsageMap.set(ev.department, (deptUsageMap.get(ev.department) || 0) + 1);
    }
  }
  const topDepartments = data.department_options
    .map((d) => ({ ...d, eventCount: deptUsageMap.get(d.name) || 0 }))
    .sort((a, b) => b.eventCount - a.eventCount)
    .slice(0, 6);

  const canViewAuditLog = hasPermission(res.locals.currentUser?.role, 'view_audit_log');
  const masterCounts = {
    users: data.users.length,
    persons: data.responsible_persons.filter((p) => !p.is_transferred).length,
    activeLeaves: activeLeavesOnly.length,
    activeTravels: activeTravelsOnly.length,
    departments: data.department_options.length,
    chairmans: data.chairman_options.length,
    positions: data.position_options.length,
    dresses: data.dress_options.length,
    categories: data.event_categories.length,
    ceremonialTeams: (data.ceremonial_teams || []).length,
    changelogs: data.changelog.length,
    audits: canViewAuditLog ? (data.audit_logs || []).length : 0,
  };

  res.render('dashboard', {
    ...info,
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    todayAgendaList,
    activeLeavesList: activeDutyAwayList,
    activeLeavesOnly,
    activeTravelsOnly,
    masterCounts,
    topDepartments,
    departmentOptions: data.department_options,
    recentAuditLogs: canViewAuditLog ? (data.audit_logs || []).slice(0, 8) : [],
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/dashboard', '/dashboard.php'], requireAuth, profileImageUpload.single('profile_image'), optimizeUploadedImages('avatar'), async (req: Request, res: Response) => {
  if (req.body.action && String(req.body.action).startsWith('clear_')) {
    const actor = res.locals.currentUser;
    if (!actor || !hasPermission(actor.role, 'clear_system_cache')) {
      res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์ล้าง Cache ระบบ' });
      return;
    }
    const actorName = `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username;
    const result = await clearSystemCaches({ username: actor.username, name: actorName });
    res.json({
      success: true,
      clearedTargets: result.clearedTargets,
      clearedBytes: result.clearedBytes,
      message: `ล้าง Cache ระบบเรียบร้อยแล้ว (${result.clearedTargets.length} ส่วน, ลดพื้นที่ ${formatBytesLabel(result.clearedBytes)})`,
    });
    return;
  }
  const result = await handleProfileUpdate(req);
  if (result.ok) req.session.success = result.msg;
  else req.session.error = result.msg;
  res.redirect(appendDeviceQuery(req, '/dashboard'));
});

// Mobile Dashboard
router.get(['/m_dashboard', '/dashboard_mobile.php'], requirePermission('view_dashboard'), async (req: Request, res: Response) => {
  if (req.query.action === 'clear_cache') {
    const actor = res.locals.currentUser;
    if (actor && hasPermission(actor.role, 'clear_system_cache')) {
      const actorName = `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username;
      const result = await clearSystemCaches({ username: actor.username, name: actorName });
      req.session.success = `ล้าง Cache ระบบเรียบร้อยแล้ว (${result.clearedTargets.length} ส่วน, ลดพื้นที่ ${formatBytesLabel(result.clearedBytes)})`;
    } else {
      req.session.error = 'ไม่มีสิทธิ์ล้าง Cache ระบบ';
    }
    res.redirect(appendDeviceQuery(req, '/m_dashboard'));
    return;
  }
  if (redirectIfWrongDevice(req, res, 'mobile', '/dashboard')) return;
  const startMs = Date.now();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowTime = formatHMS(now);
  const reqClientIp = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  const info = getSystemAndStats(reqClientIp);
  const todayEvents = store
    .getData()
    .events.filter((ev) => !ev.is_deleted && ev.date === today)
    .sort((a, b) => (a.time_from || '').localeCompare(b.time_from || ''))
    .map((ev) => {
      let statusText = 'รอดำเนินการ';
      let dotClass = 'dot-waiting';
      let badgeClass = 'badge-waiting';
      let statusIcon = 'clock';
      if (ev.status === 'ยกเลิก') {
        statusText = 'ยกเลิก';
        dotClass = 'dot-cancelled';
        badgeClass = 'badge-cancelled';
        statusIcon = 'x-circle';
      } else if (ev.status === 'เลื่อน') {
        statusText = 'เลื่อน';
        dotClass = 'dot-postponed';
        badgeClass = 'badge-postponed';
        statusIcon = 'arrow-right-circle';
      } else if (ev.time_to && ev.time_to < nowTime) {
        statusText = 'เสร็จสิ้น';
        dotClass = 'dot-completed';
        badgeClass = 'badge-completed';
        statusIcon = 'check-circle';
      } else if (ev.time_from && ev.time_from <= nowTime) {
        statusText = 'กำลังดำเนินการ';
        dotClass = 'dot-ongoing';
        badgeClass = 'badge-ongoing';
        statusIcon = 'play-circle';
      }
      return {
        ...ev,
        timeFromLabel: formatTimeHM(ev.time_from),
        timeToLabel: ev.time_to ? formatTimeHM(ev.time_to) : '',
        statusText,
        dotClass,
        badgeClass,
        statusIcon,
      };
    });

  const nowSQL = formatDateTimeSQL(now);
  const storeData = store.getData();
  const activeAwayList = store.getAwayRecords({ nowSQL });
  const activeLeavesCount = activeAwayList.filter((p) => p.status_category === 'leave').length;
  const activeTravelsCount = activeAwayList.filter((p) => p.status_category === 'travel').length;
  const totalPersonsCount = (storeData.responsible_persons || []).filter((p) => !p.is_transferred).length;
  const canViewAuditLog = hasPermission(res.locals.currentUser?.role, 'view_audit_log');
  const allAuditLogs = canViewAuditLog ? (storeData.audit_logs || []) : [];
  res.render('dashboard_mobile', {
    ...info,
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    todayEvents,
    activeLeavesCount,
    activeTravelsCount,
    totalPersonsCount,
    recentAuditLogs: allAuditLogs.slice(0, 4),
    totalAuditLogs: allAuditLogs.length,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/m_dashboard', '/dashboard_mobile.php'], requireAuth, profileImageUpload.single('profile_image'), optimizeUploadedImages('avatar'), async (req: Request, res: Response) => {
  const result = await handleProfileUpdate(req);
  if (result.ok) req.session.success = result.msg;
  else req.session.error = result.msg;
  res.redirect(appendDeviceQuery(req, '/m_dashboard'));
});

router.get('/api/dashboard/agenda-overview', requirePermission('view_dashboard'), (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  store.ensureSynced();
  const info = getSystemAndStats();
  res.json({
    success: true,
    statsData: info.statsData,
    dailyStats: info.dailyStats,
    completedEventsToday: info.completedEventsToday,
    completedTrend10Days: info.completedTrend10Days,
    monthlyLabels: info.monthlyLabels,
    monthlyCompletedValues: info.monthlyCompletedValues,
  });
});

// Manage Desktop
router.get(['/manage', '/manage.php'], requirePermission('view_manage_events'), async (req: Request, res: Response) => {
  if (!req.query.delete && redirectIfWrongDevice(req, res, 'desktop', '/m_manage')) return;
  const startMs = Date.now();
  const data = store.getData();

  if (req.query.delete) {
    if (!hasPermission(res.locals.currentUser?.role, 'delete_event')) {
      req.session.error = 'ไม่มีสิทธิ์ลบวาระงานออกจากระบบตามที่ผู้ดูแลระบบกำหนด';
      res.redirect(appendDeviceQuery(req, isEffectiveMobile(req) ? '/m_manage' : '/manage'));
      return;
    }
    const delId = Number(req.query.delete);
    const targetEv = data.events.find((e) => e.id === delId && !e.is_deleted);
    if (targetEv) {
      const nowSQL = formatDateTimeSQL(getBangkokNow());
      const prevGcalId = targetEv.google_calendar_event_id;
      targetEv.is_deleted = 1;
      targetEv.deleted_at = nowSQL;
      targetEv.google_calendar_event_id = null;
      targetEv.synced = 0;
      targetEv.updated = nowSQL;
      const actor = res.locals.currentUser;
      const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'เจ้าหน้าที่';
      await store.syncEventTrash(delId, targetEv.title, actorName);
      store.logAudit(
        actor?.username || 'user',
        actorName,
        'TRASH_EVENT',
        'event',
        delId,
        `ย้ายวาระงานลงถังขยะ: ${targetEv.title}`
      );
      void deleteEventFromGoogleCalendar(
        prevGcalId,
        { eventId: delId, title: targetEv.title, actorName }
      );
      req.session.success = 'ย้ายวาระงานลงถังขยะเรียบร้อยแล้ว';
    }
    res.redirect(appendDeviceQuery(req, isEffectiveMobile(req) ? '/m_manage' : '/manage'));
    return;
  }

  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowTime = formatHMS(now);
  const allEventsById = new Map<number, EventItem>();
  data.events.forEach((e) => allEventsById.set(Number(e.id), e));

  const { profileLookup: manageProfileLookup } = getCachedProfileContext();
  const manageTagResolver = createAssigneeTagResolver(data, {
    profileLookup: manageProfileLookup,
    includeConflicts: true,
  });

  const upcomingEvents = data.events
    .filter((ev) => {
      if (ev.is_deleted) return false;
      if (!ev.date) return true;
      if (ev.date > today) return true;
      if (ev.date === today) {
        if (ev.status === 'เลื่อน') return true;
        if (ev.status === 'ยกเลิก') {
          const cutoff = ev.time_to || ev.time_from;
          return !cutoff || cutoff >= nowTime;
        }
        return !ev.time_to || ev.time_to >= nowTime;
      }
      return false;
    })
    .sort((a, b) => {
      const da = a.date || '9999-12-31';
      const db = b.date || '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      return (a.time_from || '').localeCompare(b.time_from || '');
    })
    .map((ev) => {
      const attachments = getEventAttachments(ev).map((fp) => ({
        file_name: fp,
        url: getUploadUrl(fp),
        display_name: getUploadDisplayName(fp),
        icon: getFileIcon(fp),
      }));
      const origEv = ev.original_event_id ? allEventsById.get(Number(ev.original_event_id)) : null;
      const postponeFormattedFrom = ev.date
        ? `${formatThaiShortDate(ev.date)}${ev.time_from ? ' (' + formatTimeHM(ev.time_from) + ' น.)' : ''}`
        : '—';
      const postponeFormattedTo = ev.postpone_date
        ? `${formatThaiShortDate(ev.postpone_date)}${ev.postpone_time_from ? ' (' + formatTimeHM(ev.postpone_time_from) + ' น.)' : ''}`
        : 'รอกำหนดการใหม่';
      const postponeLocation = ev.postpone_location ? String(ev.postpone_location).trim() : '';
      const rescheduledFormattedFrom = origEv && origEv.date
        ? `${formatThaiShortDate(origEv.date)}${origEv.time_from ? ' (' + formatTimeHM(origEv.time_from) + ' น.)' : ''}`
        : '';
      const rescheduledFromLocation =
        origEv && origEv.location && String(origEv.location).trim() !== String(ev.location || '').trim()
          ? String(origEv.location).trim()
          : '';
      const tagInfo = manageTagResolver.buildEventTagItems(ev);
      const assigneeSearchText = [
        tagInfo.formattedAssignees,
        tagInfo.cleanDescription,
        ...tagInfo.tagItems.flatMap((t) => [t.tag, t.groupFullName || '', ...t.persons]),
      ]
        .filter(Boolean)
        .join(' ');

      return {
        ...ev,
        attachments,
        isPostponed: ev.status === 'เลื่อน',
        postponeFormattedFrom,
        postponeFormattedTo,
        postponeLocation,
        rescheduledFormattedFrom,
        rescheduledFromLocation,
        hasDirector: tagInfo.hasDirector,
        tagItems: tagInfo.tagItems,
        cleanDescription: tagInfo.cleanDescription,
        assigneeSearchText,
        formattedDateHtml: ev.date
          ? `${formatThaiShortDate(ev.date)}${ev.date === today ? '<br><span class="badge bg-primary">วันนี้</span>' : ''}`
          : '<span class="text-muted">ยังไม่มีกำหนด</span>',
        formattedTime: `${formatTimeHM(ev.time_from)} – ${formatTimeHM(ev.time_to)}`,
        gcalUrl: buildGoogleCalendarTemplateUrl(ev),
      };
    });

  const ongoingCount = data.events.filter(
    (ev) => !ev.is_deleted && ev.date === today && ev.status === 'ปกติ' && (!ev.time_to || ev.time_to >= nowTime)
  ).length;
  const completedTodayCount = data.events.filter(
    (ev) => !ev.is_deleted && ev.date === today && ev.status === 'ปกติ' && ev.time_to && ev.time_to < nowTime
  ).length;
  const trashedCount = data.events.filter((ev) => Boolean(ev.is_deleted)).length;

  res.render('manage', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    events: upcomingEvents,
    ongoingCount,
    completedTodayCount,
    trashedCount,
    formatThaiDate,
    formatThaiShortDate,
    formatTimeHM,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/manage', '/manage.php', '/m_manage', '/manage_mobile.php'], requireAuth, profileImageUpload.single('profile_image'), optimizeUploadedImages('avatar'), async (req: Request, res: Response) => {
  const result = await handleProfileUpdate(req);
  if (result.ok) req.session.success = result.msg;
  else req.session.error = result.msg;
  res.redirect(appendDeviceQuery(req, isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_manage' : '/manage'));
});

// Manage Mobile
router.get(['/m_manage', '/manage_mobile.php'], requirePermission('view_manage_events'), async (req: Request, res: Response) => {
  if (!req.query.delete && redirectIfWrongDevice(req, res, 'mobile', '/manage')) return;
  const startMs = Date.now();
  const data = store.getData();
  if (req.query.delete) {
    if (!hasPermission(res.locals.currentUser?.role, 'delete_event')) {
      req.session.error = 'ไม่มีสิทธิ์ลบวาระงานออกจากระบบตามที่ผู้ดูแลระบบกำหนด';
      res.redirect(appendDeviceQuery(req, '/m_manage'));
      return;
    }
    const delId = Number(req.query.delete);
    const targetEv = data.events.find((e) => e.id === delId && !e.is_deleted);
    if (targetEv) {
      const nowSQL = formatDateTimeSQL(getBangkokNow());
      const prevGcalId = targetEv.google_calendar_event_id;
      targetEv.is_deleted = 1;
      targetEv.deleted_at = nowSQL;
      targetEv.google_calendar_event_id = null;
      targetEv.synced = 0;
      targetEv.updated = nowSQL;
      const actor = res.locals.currentUser;
      const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'เจ้าหน้าที่';
      await store.syncEventTrash(delId, targetEv.title, actorName);
      store.logAudit(
        actor?.username || 'user',
        actorName,
        'TRASH_EVENT',
        'event',
        delId,
        `ย้ายวาระงานลงถังขยะ (มือถือ): ${targetEv.title}`
      );
      void deleteEventFromGoogleCalendar(
        prevGcalId,
        { eventId: delId, title: targetEv.title, actorName }
      );
      req.session.success = 'ย้ายวาระงานลงถังขยะเรียบร้อยแล้ว';
    }
    res.redirect(appendDeviceQuery(req, '/m_manage'));
    return;
  }

  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowTime = formatHMS(now);

  const upcomingEvents = data.events
    .filter((ev) => {
      if (ev.is_deleted) return false;
      if (!ev.date) return true;
      if (ev.date > today) return true;
      if (ev.date === today) {
        if (ev.status === 'เลื่อน') return true;
        if (ev.status === 'ยกเลิก') {
          const cutoff = ev.time_to || ev.time_from;
          return !cutoff || cutoff >= nowTime;
        }
        return !ev.time_to || ev.time_to >= nowTime;
      }
      return false;
    })
    .sort((a, b) => {
      const da = a.date || '9999-12-31';
      const db = b.date || '9999-12-31';
      if (da !== db) return da.localeCompare(db);
      const ta = a.time_from || '';
      const tb = b.time_from || '';
      if (ta !== tb) return ta.localeCompare(tb);
      const ea = a.time_to || '';
      const eb = b.time_to || '';
      if (ea !== eb) return ea.localeCompare(eb);
      return Number(a.id) - Number(b.id);
    });

  const allEventsById = new Map<number, EventItem>();
  data.events.forEach((e) => allEventsById.set(Number(e.id), e));

  const groupMap = new Map<string, EventItem[]>();
  for (const ev of upcomingEvents) {
    const k = ev.date || 'no-date';
    if (!groupMap.has(k)) groupMap.set(k, []);
    groupMap.get(k)!.push(ev);
  }

  const { profileLookup: mobileManageProfileLookup } = getCachedProfileContext();
  const mobileManageTagResolver = createAssigneeTagResolver(data, {
    profileLookup: mobileManageProfileLookup,
    includeConflicts: true,
  });

  const catMap = new Map((data.event_categories || []).map((c: any) => [c.id, c]));
  const groups = Array.from(groupMap.entries()).map(([date, items]) => ({
    date,
    dateLabel: date === 'no-date' ? 'ยังไม่มีกำหนดการแน่นอน' : formatThaiDate(date, true, true),
    isToday: date === today,
    items: items.map((ev) => {
      const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
      const catName = cat?.name || 'อื่นๆ';
      const catColor = cat?.color || getMobileCategoryColor(catName);
      const catIcon = resolveMobileCategoryIcon(cat?.icon, catName);

      const tagInfo = mobileManageTagResolver.buildEventTagItems(ev);

      const attachmentPaths = getEventAttachments(ev);
      const attachments = attachmentPaths.map((fp) => {
        const disp = getUploadDisplayName(fp);
        return {
          file_name: fp,
          url: getUploadUrl(fp),
          display_name: disp,
          base_name: disp ? disp.replace(/\.[^/.]+$/, '') : fp,
        };
      });
      const displayFileName = attachments[0]?.display_name || getUploadDisplayName(ev.file_name);
      const fileBaseName = displayFileName ? displayFileName.replace(/\.[^/.]+$/, '') : '';

      const origEv = ev.original_event_id ? allEventsById.get(Number(ev.original_event_id)) : null;
      const postponeFormattedFrom = ev.date
        ? `${formatThaiShortDate(ev.date)}${ev.time_from ? ' (' + formatTimeHM(ev.time_from) + ' น.)' : ''}`
        : '—';
      const postponeFormattedTo = ev.postpone_date
        ? `${formatThaiShortDate(ev.postpone_date)}${ev.postpone_time_from ? ' (' + formatTimeHM(ev.postpone_time_from) + ' น.)' : ''}`
        : 'รอกำหนดการใหม่';
      const postponeLocation = ev.postpone_location ? String(ev.postpone_location).trim() : '';
      const rescheduledFormattedFrom = origEv && origEv.date
        ? `${formatThaiShortDate(origEv.date)}${origEv.time_from ? ' (' + formatTimeHM(origEv.time_from) + ' น.)' : ''}`
        : '';
      const rescheduledFromLocation =
        origEv && origEv.location && String(origEv.location).trim() !== String(ev.location || '').trim()
          ? String(origEv.location).trim()
          : '';

      const rawCreatedAt = ev.created_at || (ev as any).created || '';
      const hasUpdater = Boolean(ev.updated_by && String(ev.updated_by).trim());
      const rawUpdatedAt = hasUpdater ? ((ev as any).updated_at || (ev as any).updated || '') : '';
      return {
        ...ev,
        attachments,
        isPostponed: ev.status === 'เลื่อน',
        postponeFormattedFrom,
        postponeFormattedTo,
        postponeLocation,
        rescheduledFormattedFrom,
        rescheduledFromLocation,
        created_at: formatThaiDateTime(rawCreatedAt) || rawCreatedAt,
        updated_at: hasUpdater ? (formatThaiDateTime(rawUpdatedAt) || rawUpdatedAt) : '',
        created_at_thai: formatThaiDateTime(rawCreatedAt),
        updated_at_thai: hasUpdater ? formatThaiDateTime(rawUpdatedAt) : '',
        raw_created_at: rawCreatedAt,
        raw_updated_at: rawUpdatedAt,
        updated_by: hasUpdater ? String(ev.updated_by).trim() : '',
        catName,
        catColor,
        catIcon,
        formattedTime: `${formatTimeHM(ev.time_from)}${ev.time_to ? ' – ' + formatTimeHM(ev.time_to) : ''} น.`,
        fmtTimeFrom: ev.time_from ? `${formatTimeHM(ev.time_from)} น.` : '—',
        fmtTimeTo: ev.time_to ? `${formatTimeHM(ev.time_to)} น.` : '',
        rawTimeFrom: formatTimeHM(ev.time_from),
        rawTimeTo: ev.time_to ? formatTimeHM(ev.time_to) : '',
        hasDirector: tagInfo.hasDirector,
        tagItems: tagInfo.tagItems,
        cleanDescription: tagInfo.cleanDescription,
        fileBaseName,
      };
    }),
  }));

  const totalEventsCount = upcomingEvents.length;
  const trashedCount = data.events.filter((ev) => Boolean(ev.is_deleted)).length;

  res.render('manage_mobile', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    groups,
    totalEventsCount,
    trashedCount,
    formatThaiDate,
    formatThaiShortDate,
    formatTimeHM,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

// Old Events (Desktop & Mobile)
async function renderOldEvents(req: Request, res: Response, template: 'old_events' | 'm_old_events') {
  const startMs = Date.now();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowTime = formatHMS(now);
  const user = res.locals.currentUser;

  if (template === 'm_old_events' && req.query.delete) {
    if (!hasPermission(user?.role, 'delete_event')) {
      req.session.error = 'ไม่มีสิทธิ์ลบวาระงานออกจากระบบตามที่ผู้ดูแลระบบกำหนด';
      res.redirect(appendDeviceQuery(req, '/m_old_events'));
      return;
    }
    const delId = Number(req.query.delete);
    const targetEv = data.events.find((e) => e.id === delId && !e.is_deleted);
    if (targetEv) {
      const actorName = user ? `${user.first_name} ${user.last_name}`.trim() : 'เจ้าหน้าที่';
      const nowSQL = formatDateTimeSQL(getBangkokNow());
      const prevGcalId = targetEv.google_calendar_event_id;
      targetEv.is_deleted = 1;
      targetEv.deleted_at = nowSQL;
      targetEv.google_calendar_event_id = null;
      targetEv.synced = 0;
      targetEv.updated = nowSQL;
      await store.syncEventTrash(delId, targetEv.title, actorName);
      store.logAudit(
        user?.username || 'user',
        actorName,
        'TRASH_EVENT',
        'event',
        delId,
        `ย้ายวาระงานย้อนหลังลงถังขยะ: ${targetEv.title}`
      );
      void deleteEventFromGoogleCalendar(
        prevGcalId,
        { eventId: delId, title: targetEv.title, actorName }
      );
      req.session.success = 'ย้ายวาระงานลงถังขยะเรียบร้อยแล้ว';
    }
    res.redirect(appendDeviceQuery(req, '/m_old_events'));
    return;
  }

  const searchKeyword = String(req.query.search || '').trim();
  const filterStart = String(req.query.start_date || '').trim();
  const filterEnd = String(req.query.end_date || '').trim();
  const filterStatus = String(req.query.status || '').trim();

  const pastAll = data.events.filter((ev) => {
    if (ev.is_deleted) return false;
    if (ev.status === 'ยกเลิก' || ev.status === 'เลื่อน') return true;
    if (!ev.date) return false;
    if (ev.date < today) return true;
    if (ev.date === today && ev.time_to && ev.time_to < nowTime) return true;
    return false;
  });

  const totalCancelled = pastAll.filter((e) => e.status === 'ยกเลิก').length;
  const totalPostponed = pastAll.filter((e) => e.status === 'เลื่อน').length;

  const getMobileEventFileIcon = (fileName: string | null | undefined): string => {
    if (!fileName) return 'file-earmark';
    const ext = fileName.split('.').pop()?.toLowerCase() || '';
    if (ext === 'pdf') return 'filetype-pdf';
    if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'file-image';
    if (['doc', 'docx'].includes(ext)) return 'filetype-doc';
    if (['xls', 'xlsx'].includes(ext)) return 'filetype-xlsx';
    return 'file-earmark';
  };

  const filtered = pastAll
    .filter((ev) => {
      if (searchKeyword) {
        const q = searchKeyword.toLowerCase();
        const match =
          ev.title.toLowerCase().includes(q) ||
          (ev.location || '').toLowerCase().includes(q) ||
          (ev.description || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      if (filterStart && (!ev.date || ev.date < filterStart)) return false;
      if (filterEnd && (!ev.date || ev.date > filterEnd)) return false;
      if (filterStatus) {
        const computed = ev.status === 'ยกเลิก' ? 'ยกเลิก' : ev.status === 'เลื่อน' ? 'เลื่อน' : 'เสร็จสิ้น';
        if (computed !== filterStatus) return false;
      }
      return true;
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.time_from || '').localeCompare(a.time_from || ''));

  const recordsPerPage = 15;
  let currentPage = parseInt(String(req.query.page || '1'), 10);
  if (isNaN(currentPage) || currentPage < 1) currentPage = 1;
  const totalRecords = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalRecords / recordsPerPage));
  if (currentPage > totalPages) currentPage = totalPages;
  const offset = (currentPage - 1) * recordsPerPage;

  const catMap = new Map((data.event_categories || []).map((c) => [c.id, c]));
  const groupMap = new Map<number, string>((data.group_options || []).map((g) => [g.id, g.name]));
  const allUsers = data.users || [];
  const allPersons = data.responsible_persons || [];
  const personById = new Map<number, (typeof allPersons)[number]>();
  for (const p of allPersons) {
    if (p.id) personById.set(Number(p.id), p);
  }
  const ceremonialTeamsList = store.getCeremonialTeams().filter((t) => t.is_active !== false);
  const personsByTeam = new Map<string, Array<{ name: string; avatar: string; position: string; initials: string }>>();
  for (const team of ceremonialTeamsList) {
    const members = (team.member_ids || [])
      .map((mid) => personById.get(Number(mid)))
      .filter((p): p is (typeof allPersons)[number] => Boolean(p && !p.is_transferred))
      .map((p) => {
        const displayName = resolvePersonFullName(p, allUsers, allPersons) || p.name;
        const avatar = resolvePersonProfileAvatar(p, allUsers, allPersons).avatar;
        return {
          name: displayName,
          avatar,
          position: getEffectivePersonPosition(p),
          initials: Array.from(displayName).slice(0, 1).join('').toUpperCase(),
        };
      })
      .sort((a, b) => {
        const ra = getPersonHeadSortRank({ name: '', position: a.position });
        const rb = getPersonHeadSortRank({ name: '', position: b.position });
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name, 'th');
      });
    personsByTeam.set(team.name.trim(), members);
  }

  const resolveTagPersonObjects = (
    tag: string
  ): Array<{ name: string; avatar: string; position: string; initials: string }> => {
    const t = tag.trim();
    const directTeam = personsByTeam.get(t);
    if (directTeam && directTeam.length > 0) return directTeam;
    if (isCollectivePersonName(t)) {
      return resolveCollectiveMembers(t, allPersons, groupMap, ceremonialTeamsList).map((m) => {
        const matched = personById.get(Number(m.id)) || { id: m.id, name: m.name, email: m.email };
        const displayName = resolvePersonFullName(matched, allUsers, allPersons) || m.name;
        const avatar = resolvePersonProfileAvatar(matched, allUsers, allPersons).avatar;
        return {
          name: displayName,
          avatar: avatar || '',
          position: m.position || '',
          initials: Array.from(displayName).slice(0, 1).join('').toUpperCase(),
        };
      });
    }
    const actingMatches = resolvePersonsForTag(t, allPersons).filter((p) => !isCollectivePersonName(p.name));
    if (actingMatches.length > 0) {
      return actingMatches.map((single) => {
        const displayName = resolvePersonFullName(single, allUsers, allPersons) || single.name;
        const avatar = resolvePersonProfileAvatar(single, allUsers, allPersons).avatar;
        return {
          name: displayName,
          avatar: avatar || '',
          position: getEffectivePersonPosition(single),
          initials: Array.from(displayName).slice(0, 1).join('').toUpperCase(),
        };
      });
    }
    const tLower = t.toLowerCase();
    const single = allPersons.find((p) => {
      if (p.is_transferred || isCollectivePersonName(p.name)) return false;
      const pName = (p.name || '').trim().toLowerCase();
      const full = (resolvePersonFullName(p, allUsers, allPersons) || '').trim().toLowerCase();
      return pName === tLower || full === tLower || (pName && pName.startsWith(tLower));
    });
    if (single) {
      const displayName = resolvePersonFullName(single, allUsers, allPersons) || single.name;
      const avatar = resolvePersonProfileAvatar(single, allUsers, allPersons).avatar;
      return [{
        name: displayName,
        avatar: avatar || '',
        position: getEffectivePersonPosition(single),
        initials: Array.from(displayName).slice(0, 1).join('').toUpperCase(),
      }];
    }
    return [];
  };

  const rows = filtered.slice(offset, offset + recordsPerPage).map((ev) => {
    const isCancel = ev.status === 'ยกเลิก';
    const isPostpone = ev.status === 'เลื่อน';
    const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
    const catName = cat?.name || 'อื่นๆ';
    const catColor = cat?.color || getMobileCategoryColor(catName);
    const catIcon = resolveMobileCategoryIcon(cat?.icon, catName);

    const rawTags = stripPostponeNoticeFromDescription(ev.description)
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const directorTags = rawTags.filter((t) => t.toLowerCase().includes('หน.ปภ'));
    const otherTags = rawTags.filter((t) => !t.toLowerCase().includes('หน.ปภ'));
    const hasDirector = directorTags.length > 0;
    const excludedNamesLower = new Set<string>();
    const excludedRolePositionsNorm = new Set<string>();
    for (const rTag of rawTags) {
      if (isCollectivePersonName(rTag) || personsByTeam.has(rTag.trim())) continue;
      const headDef = resolveAnyHeadRoleByTag(rTag);
      if (headDef) {
        excludedRolePositionsNorm.add(headDef.position.replace(/\s+/g, '').toLowerCase());
      }
      for (const po of resolveTagPersonObjects(rTag)) {
        if (po.name) excludedNamesLower.add(po.name.trim().toLowerCase());
      }
    }
    const renderTags = hasDirector ? [...directorTags, ...otherTags] : otherTags;
    let firstOtherShown = false;
    const tagItems = renderTags.map((tag) => {
      let showWithPrefix = false;
      if (hasDirector && !firstOtherShown && otherTags.includes(tag)) {
        firstOtherShown = true;
        showWithPrefix = true;
      }
      let personObjects = resolveTagPersonObjects(tag);
      if (isCollectivePersonName(tag) && (excludedNamesLower.size > 0 || excludedRolePositionsNorm.size > 0)) {
        personObjects = personObjects.filter((po) => {
          const nLower = (po.name || '').trim().toLowerCase();
          const posNorm = (po.position || '').trim().replace(/\s+/g, '').toLowerCase();
          if (nLower && excludedNamesLower.has(nLower)) return false;
          for (const rolePosNorm of excludedRolePositionsNorm) {
            if (posNorm && (posNorm === rolePosNorm || posNorm === `รักษาการ${rolePosNorm}`)) {
              return false;
            }
          }
          return true;
        });
      }
      const persons = personObjects.map((p) => p.name);
      return {
        tag,
        showWithPrefix,
        persons,
        personsCsv: persons.join(','),
        personObjects,
      };
    });

    const activeFileName = ev.file_name || (isPostpone ? ev.postpone_file_name : null) || (isCancel ? ev.cancel_file_name : null) || null;
    const displayFileName = getUploadDisplayName(activeFileName);
    const fileExt = displayFileName && displayFileName.includes('.')
      ? (displayFileName.split('.').pop() || '').toUpperCase()
      : 'FILE';

    return {
      ...ev,
      rowClass: isCancel ? 'row-cancelled' : isPostpone ? 'row-postponed' : '',
      cardClass: isCancel ? 'cancelled' : isPostpone ? 'postponed' : '',
      dateMain: ev.date ? formatThaiShortDate(ev.date) : '',
      dateSub: ev.date ? formatThaiDate(ev.date, true, false).split(' ')[0] : '',
      timeDisplay: ev.time_from ? `${formatTimeHM(ev.time_from)} น.` : '—',
      fmtTimeFrom: ev.time_from ? `${formatTimeHM(ev.time_from)} น.` : '—',
      fmtTimeTo: ev.time_to ? `${formatTimeHM(ev.time_to)} น.` : '',
      file_name: activeFileName,
      fileExt,
      fileIcon: getFileIcon(activeFileName),
      mobileFileIcon: getMobileEventFileIcon(displayFileName),
      catName,
      catColor,
      catIcon,
      hasDirector,
      tagItems,
      statusClass: isCancel ? 'status-cancelled' : isPostpone ? 'status-postponed' : 'status-done',
      statusText: isCancel ? 'ยกเลิก' : isPostpone ? 'เลื่อน' : 'เสร็จสิ้น',
    };
  });

  const groupMapByDate = new Map<
    string,
    {
      date: string;
      thaiDateFull: string;
      isToday: boolean;
      events: typeof rows;
    }
  >();
  for (const r of rows) {
    const key = r.date || 'no-date';
    if (!groupMapByDate.has(key)) {
      groupMapByDate.set(key, {
        date: key,
        thaiDateFull: key === 'no-date' ? 'ยังไม่มีกำหนดการ' : formatThaiDate(key, true, false),
        isToday: key === today,
        events: [],
      });
    }
    groupMapByDate.get(key)!.events.push(r);
  }
  const eventGroups = Array.from(groupMapByDate.values());

  const basePath = template === 'm_old_events' ? '/m_old_events' : '/old_events';
  const buildPageUrl = (p: number): string => {
    const params = new URLSearchParams();
    if (searchKeyword) params.set('search', searchKeyword);
    if (filterStart) params.set('start_date', filterStart);
    if (filterEnd) params.set('end_date', filterEnd);
    if (filterStatus) params.set('status', filterStatus);
    params.set('page', String(p));
    return `${basePath}?${params.toString()}`;
  };

  res.render(template, {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    firstName: user?.first_name || '',
    lastName: user?.last_name || '',
    role: user?.role || 'user',
    previousPage: appendDeviceQuery(req, isEffectiveMobile(req) ? '/m_manage' : '/manage'),
    totalRecords,
    totalCancelled,
    totalPostponed,
    searchKeyword,
    filterStart,
    filterEnd,
    filterStatus,
    rows,
    eventGroups,
    offset,
    recordsPerPage,
    currentPage,
    totalPages,
    buildPageUrl,
    currentYear: now.getFullYear(),
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    successMsg: res.locals.flashSuccess,
    errorMsg: res.locals.flashError,
  });
}

router.get(['/old_events', '/old_events.php'], requirePermission('view_old_events'), (req: Request, res: Response) => {
  if (redirectIfWrongDevice(req, res, 'desktop', '/m_old_events')) return;
  return renderOldEvents(req, res, 'old_events');
});
router.post(['/old_events', '/old_events.php'], requirePermission('edit_own_profile'), profileImageUpload.single('profile_image'), optimizeUploadedImages('avatar'), async (req: Request, res: Response) => {
  const result = await handleProfileUpdate(req);
  if (result.ok) req.session.success = result.msg;
  else req.session.error = result.msg;
  res.redirect(appendDeviceQuery(req, isEffectiveMobile(req) ? '/m_old_events' : '/old_events'));
});

router.get(['/m_old_events', '/m_old_events.php'], requirePermission('view_old_events'), (req: Request, res: Response) => {
  if (!req.query.delete && redirectIfWrongDevice(req, res, 'mobile', '/old_events')) return;
  return renderOldEvents(req, res, 'm_old_events');
});
router.post(['/m_old_events', '/m_old_events.php'], requirePermission('edit_own_profile'), profileImageUpload.single('profile_image'), optimizeUploadedImages('avatar'), async (req: Request, res: Response) => {
  const result = await handleProfileUpdate(req);
  if (result.ok) req.session.success = result.msg;
  else req.session.error = result.msg;
  res.redirect(appendDeviceQuery(req, '/m_old_events'));
});

// Event Trash / Recycle Bin (Permission-gated via manage_trash)
function parseTrashIdList(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .flatMap((v) => String(v || '').split(','))
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
      )
    );
  }
  if (raw === undefined || raw === null) return [];
  return Array.from(
    new Set(
      String(raw)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0)
    )
  );
}

router.get(['/trash', '/trash.php'], requirePermission('manage_trash'), (req: Request, res: Response) => {
  const startMs = Date.now();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const catMap = new Map((data.event_categories || []).map((c) => [Number(c.id), c]));

  const trashedEvents = (data.events || [])
    .filter((ev) => Boolean(ev.is_deleted))
    .sort((a, b) => {
      const da = String(a.deleted_at || a.updated || '');
      const db = String(b.deleted_at || b.updated || '');
      if (da !== db) return db.localeCompare(da);
      return Number(b.id) - Number(a.id);
    })
    .map((ev) => {
      const cat = ev.category_id ? catMap.get(Number(ev.category_id)) : undefined;
      const attachments = getEventAttachments(ev).map((fp) => ({
        file_name: fp,
        url: getUploadUrl(fp),
        display_name: getUploadDisplayName(fp),
        icon: getFileIcon(fp),
      }));
      const deletedRef = ev.deleted_at || ev.updated || '';
      return {
        ...ev,
        categoryName: cat?.name || 'ทั่วไป',
        categoryColor: cat?.color || '#1e6fd9',
        categoryIcon: cat?.icon || 'bi-calendar-event',
        attachments,
        formattedDate: ev.date ? formatThaiDate(ev.date, false, true) : 'ยังไม่ระบุวันที่',
        formattedShortDate: ev.date ? formatThaiShortDate(ev.date) : 'ไม่มีวันที่',
        formattedTime: ev.time_from ? `${formatTimeHM(ev.time_from)}${ev.time_to ? ' – ' + formatTimeHM(ev.time_to) : ''} น.` : 'ไม่ระบุเวลา',
        formattedDeletedAt: deletedRef ? formatThaiDateTime(deletedRef) : '-',
      };
    });

  res.render('trash', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    trashedEvents,
    totalTrashed: trashedEvents.length,
    searchQuery: String(req.query.search || '').trim(),
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/trash/restore', '/trash/restore.php'], requirePermission('restore_trash_event'), async (req: Request, res: Response) => {
  const wantsJson =
    String(req.headers.accept || '').includes('application/json') ||
    req.headers['x-requested-with'] === 'XMLHttpRequest';
  const data = store.getData();
  const ids = parseTrashIdList(req.body.event_ids ?? req.body['event_ids[]'] ?? req.body.id);
  const idSet = new Set(ids);
  const targets = (data.events || []).filter((e) => Boolean(e.is_deleted) && idSet.has(e.id));

  if (!targets.length) {
    const msg = 'ไม่พบวาระงานในถังขยะที่ต้องการกู้คืน';
    if (wantsJson) {
      res.status(404).json({ success: false, message: msg });
      return;
    }
    req.session.error = msg;
    res.redirect(appendDeviceQuery(req, '/trash'));
    return;
  }

  const nowSQL = formatDateTimeSQL(getBangkokNow());
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'เจ้าหน้าที่';
  const restoredIds: number[] = [];

  for (const ev of targets) {
    ev.is_deleted = 0;
    ev.deleted_at = null;
    ev.updated = nowSQL;
    restoredIds.push(ev.id);
  }

  if (restoredIds.length === 1) {
    await store.syncEventRestore(restoredIds[0], targets[0].title, actorName);
  } else {
    await store.syncEventsRestore(restoredIds, actorName);
  }

  store.logAudit(
    actor?.username || 'user',
    actorName,
    restoredIds.length === 1 ? 'RESTORE_TRASH_EVENT' : 'RESTORE_TRASH_EVENTS',
    'event',
    restoredIds[0],
    restoredIds.length === 1
      ? `กู้คืนวาระงานจากถังขยะ: ${targets[0].title}`
      : `กู้คืนวาระงานจากถังขยะ ${restoredIds.length} รายการ`
  );

  for (const ev of targets) {
    if (ev.status !== 'ยกเลิก' && ev.status !== 'เลื่อน') {
      void syncEventToGoogleCalendar(ev, actorName);
    }
  }

  const msg = `กู้คืนวาระงานจากถังขยะเรียบร้อยแล้ว (${restoredIds.length} รายการ)`;
  if (wantsJson) {
    res.json({ success: true, restoredCount: restoredIds.length, message: msg });
    return;
  }
  req.session.success = msg;
  res.redirect(appendDeviceQuery(req, '/trash'));
});

router.post(['/trash/delete', '/trash/delete.php'], requirePermission('purge_trash_event'), async (req: Request, res: Response) => {
  const wantsJson =
    String(req.headers.accept || '').includes('application/json') ||
    req.headers['x-requested-with'] === 'XMLHttpRequest';
  const data = store.getData();
  const ids = parseTrashIdList(req.body.event_ids ?? req.body['event_ids[]'] ?? req.body.id);
  const idSet = new Set(ids);
  const targets = (data.events || []).filter((e) => Boolean(e.is_deleted) && idSet.has(e.id));

  if (!targets.length) {
    const msg = 'ไม่พบวาระงานในถังขยะที่เลือกสำหรับลบถาวร';
    if (wantsJson) {
      res.status(404).json({ success: false, message: msg });
      return;
    }
    req.session.error = msg;
    res.redirect(appendDeviceQuery(req, '/trash'));
    return;
  }

  const targetIdSet = new Set(targets.map((e) => e.id));
  data.events = (data.events || []).filter((e) => !targetIdSet.has(e.id));

  for (const removed of targets) {
    for (const fp of getEventAttachments(removed)) {
      removeUnreferencedUploadFile(fp, isUploadFileStillReferenced(data.events, fp));
    }
    removeUnreferencedUploadFile(removed.postpone_file_name, isUploadFileStillReferenced(data.events, removed.postpone_file_name));
    removeUnreferencedUploadFile(removed.cancel_file_name, isUploadFileStillReferenced(data.events, removed.cancel_file_name));
  }

  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'เจ้าหน้าที่';
  const deletedIds = targets.map((e) => e.id);

  if (deletedIds.length === 1) {
    await store.syncEventDelete(deletedIds[0], targets[0].title, actorName);
  } else {
    await store.syncEventsPermanentDelete(deletedIds, actorName);
  }

  store.logAudit(
    actor?.username || 'user',
    actorName,
    deletedIds.length === 1 ? 'PERMANENT_DELETE_EVENT' : 'PERMANENT_DELETE_EVENTS',
    'event',
    deletedIds[0],
    deletedIds.length === 1
      ? `ลบวาระงานถาวรจากถังขยะ: ${targets[0].title}`
      : `ลบวาระงานถาวรจากถังขยะ ${deletedIds.length} รายการ`
  );

  const msg = `ลบวาระงานถาวรเรียบร้อยแล้ว (${deletedIds.length} รายการ)`;
  if (wantsJson) {
    res.json({ success: true, deletedCount: deletedIds.length, message: msg });
    return;
  }
  req.session.success = msg;
  res.redirect(appendDeviceQuery(req, '/trash'));
});

router.post(['/trash/empty', '/trash/empty.php'], requirePermission('purge_trash_event'), async (req: Request, res: Response) => {
  const wantsJson =
    String(req.headers.accept || '').includes('application/json') ||
    req.headers['x-requested-with'] === 'XMLHttpRequest';
  const data = store.getData();
  const targets = (data.events || []).filter((e) => Boolean(e.is_deleted));

  if (!targets.length) {
    const msg = 'ไม่มีรายการวาระงานในถังขยะ';
    if (wantsJson) {
      res.json({ success: true, deletedCount: 0, message: msg });
      return;
    }
    req.session.success = msg;
    res.redirect(appendDeviceQuery(req, '/trash'));
    return;
  }

  data.events = (data.events || []).filter((e) => !e.is_deleted);

  for (const removed of targets) {
    for (const fp of getEventAttachments(removed)) {
      removeUnreferencedUploadFile(fp, isUploadFileStillReferenced(data.events, fp));
    }
    removeUnreferencedUploadFile(removed.postpone_file_name, isUploadFileStillReferenced(data.events, removed.postpone_file_name));
    removeUnreferencedUploadFile(removed.cancel_file_name, isUploadFileStillReferenced(data.events, removed.cancel_file_name));
  }

  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'เจ้าหน้าที่';
  await store.syncEmptyTrash(targets.length, actorName);

  store.logAudit(
    actor?.username || 'user',
    actorName,
    'EMPTY_TRASH',
    'event',
    null,
    `ล้างถังขยะวาระงานทั้งหมด (${targets.length} รายการ)`
  );

  const msg = `ลบวาระงานทั้งหมดในถังขยะเรียบร้อยแล้ว (${targets.length} รายการ)`;
  if (wantsJson) {
    res.json({ success: true, deletedCount: targets.length, message: msg });
    return;
  }
  req.session.success = msg;
  res.redirect(appendDeviceQuery(req, '/trash'));
});

function buildFormAutocompleteOptions(data: ReturnType<typeof store.getData>) {
  const { profileLookup } = getCachedProfileContext();
  const nonDeletedEvents = (data.events || [])
    .filter((ev) => !ev.is_deleted)
    .slice()
    .sort((a, b) => {
      const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (dateCmp !== 0) return dateCmp;
      const updCmp = String(a.updated || a.created_at || '').localeCompare(String(b.updated || b.created_at || ''));
      if (updCmp !== 0) return updCmp;
      return Number(a.id || 0) - Number(b.id || 0);
    });

  const locStats = new Map<string, { label: string; count: number; lastOrder: number }>();
  const coordNameStats = new Map<string, { label: string; count: number; lastOrder: number; isStaff: boolean }>();
  const coordPhoneStats = new Map<string, { label: string; count: number; lastOrder: number; isStaff: boolean }>();
  const coordinatorPhoneMap: Record<string, string> = {};

  const recordStat = <T extends { label: string; count: number; lastOrder: number }>(
    map: Map<string, T>,
    rawVal: unknown,
    orderIdx: number,
    createExtra: () => Omit<T, 'label' | 'count' | 'lastOrder'>
  ): string => {
    const clean = String(rawVal || '').trim();
    if (!clean) return '';
    const key = clean.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      if (orderIdx >= existing.lastOrder) {
        existing.lastOrder = orderIdx;
        existing.label = clean;
      }
    } else {
      map.set(key, {
        label: clean,
        count: 1,
        lastOrder: orderIdx,
        ...createExtra(),
      } as T);
    }
    return clean;
  };

  nonDeletedEvents.forEach((ev, idx) => {
    recordStat(locStats, ev.location, idx, () => ({}));
    if (ev.postpone_location) {
      recordStat(locStats, ev.postpone_location, idx, () => ({}));
    }
    const cName = recordStat(coordNameStats, ev.coordinator_name, idx, () => ({ isStaff: false }));
    const cPhone = recordStat(coordPhoneStats, ev.coordinator_phone, idx, () => ({ isStaff: false }));
    if (cName && cPhone) {
      coordinatorPhoneMap[cName] = cPhone;
      coordinatorPhoneMap[cName.toLowerCase()] = cPhone;
    }
  });

  const staffBaseOrder = nonDeletedEvents.length + 1;
  (data.responsible_persons || []).forEach((p, idx) => {
    if (
      p.is_transferred ||
      isFreeChoicePersonOption(p) ||
      isHiddenCollectiveOrSummaryPerson(p, data.ceremonial_teams) ||
      isCollectivePersonName(p.name)
    ) {
      return;
    }
    const shortName = String(p.name || '').trim();
    const fullName = String(profileLookup.resolvePersonName(p) || shortName).trim();
    const phone = String(p.phone || '').trim();
    if (fullName) {
      const existing = coordNameStats.get(fullName.toLowerCase());
      if (existing) {
        existing.isStaff = true;
      } else {
        coordNameStats.set(fullName.toLowerCase(), {
          label: fullName,
          count: 0,
          lastOrder: staffBaseOrder + idx,
          isStaff: true,
        });
      }
    }
    if (phone) {
      const existingPhone = coordPhoneStats.get(phone.toLowerCase());
      if (existingPhone) {
        existingPhone.isStaff = true;
      } else {
        coordPhoneStats.set(phone.toLowerCase(), {
          label: phone,
          count: 0,
          lastOrder: staffBaseOrder + idx,
          isStaff: true,
        });
      }
      if (fullName) {
        coordinatorPhoneMap[fullName] = phone;
        coordinatorPhoneMap[fullName.toLowerCase()] = phone;
      }
      if (shortName) {
        coordinatorPhoneMap[shortName] = phone;
        coordinatorPhoneMap[shortName.toLowerCase()] = phone;
      }
    }
  });

  const locationOptions = Array.from(locStats.values())
    .sort((a, b) => b.count - a.count || b.lastOrder - a.lastOrder || a.label.localeCompare(b.label, 'th'))
    .map((x) => x.label);

  const coordinatorNameOptions = Array.from(coordNameStats.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (a.isStaff !== b.isStaff) return a.isStaff ? -1 : 1;
      return a.label.localeCompare(b.label, 'th');
    })
    .map((x) => x.label);

  const coordinatorPhoneOptions = Array.from(coordPhoneStats.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (a.isStaff !== b.isStaff) return a.isStaff ? -1 : 1;
      return a.label.localeCompare(b.label, 'th');
    })
    .map((x) => x.label);

  return {
    locationOptions,
    coordinatorNameOptions,
    coordinatorPhoneOptions,
    coordinatorPhoneMap,
  };
}

// Add Event
function renderAddForm(
  req: Request,
  res: Response,
  opts: { status?: string; statusMsg?: string; postData?: Record<string, string> } = {}
) {
  const startMs = Date.now();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const user = res.locals.currentUser;

  const catMap = new Map((data.event_categories || []).map((c) => [Number(c.id), c.name]));
  const upcomingCopyEvents = data.events
    .filter((ev) => !ev.is_deleted && Boolean(ev.date && ev.date >= today))
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time_from || '').localeCompare(b.time_from || ''));
  const pastCopyEvents = data.events
    .filter((ev) => !ev.is_deleted && (!ev.date || ev.date < today))
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.time_from || '').localeCompare(a.time_from || ''));

  const eventsJs = [...upcomingCopyEvents.slice(0, 75), ...pastCopyEvents.slice(0, 75)].map((ev) => {
    const tf = formatTimeHM(ev.time_from);
    const tt = formatTimeHM(ev.time_to);
    return {
      id: ev.id,
      title: ev.title || '',
      date: formatThaiShortDate(ev.date),
      raw_date: ev.date || '',
      thai_date: ev.date ? formatThaiDate(ev.date, true, true) : 'ยังไม่ระบุวันที่',
      time_from: ev.time_from || '',
      time_to: ev.time_to || '',
      time_label: tf !== '--:--' ? `${tf}${tt !== '--:--' ? ` – ${tt}` : ''} น.` : 'ไม่ระบุเวลา',
      location: ev.location || '',
      category_id: ev.category_id || '',
      category_name: ev.category_id ? catMap.get(Number(ev.category_id)) || '' : '',
      Dress: ev.Dress || '',
      department: ev.department || '',
      chairman: ev.chairman || '',
      description: ev.description || '',
      attendees: ev.attendees || '',
      coordinator_name: ev.coordinator_name || '',
      coordinator_phone: ev.coordinator_phone || '',
      status: ev.status || 'ปกติ',
      file_name: ev.file_name || '',
      group: ev.date && ev.date >= today ? 'upcoming' : 'past',
    };
  });

  const {
    locationOptions,
    coordinatorNameOptions,
    coordinatorPhoneOptions,
    coordinatorPhoneMap,
  } = buildFormAutocompleteOptions(data);

  res.render('form', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    firstName: user?.first_name || '',
    lastName: user?.last_name || '',
    role: user?.role || 'user',
    status: opts.status || 'success',
    statusMsg: opts.statusMsg || null,
    postData: opts.postData || {},
    categories: data.event_categories,
    responsiblePersons: buildResponsibleOptionsForForm(
      data.responsible_persons,
      new Map((data.group_options || []).map((g) => [Number(g.id), g.name])),
      data.ceremonial_teams
    ),
    dressOptions: data.dress_options.map((d) => d.name),
    departmentOptions: data.department_options.map((d) => d.name),
    chairmanOptions: data.chairman_options.map((c) => c.name),
    locationOptions,
    coordinatorNameOptions,
    coordinatorPhoneOptions,
    coordinatorPhoneMap,
    eventsJs,
    currentYear: now.getFullYear(),
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
}

router.get(['/addEvent', '/form.php'], requirePermission('create_event'), (req: Request, res: Response) => {
  renderAddForm(req, res, {
    status: 'success',
    statusMsg: res.locals.flashSuccess || undefined,
  });
});

router.post(
  ['/addEvent', '/form.php'],
  requirePermission('create_event'),
  upload.fields([
    { name: 'files', maxCount: 15 },
    { name: 'file', maxCount: 15 },
  ]),
  optimizeUploadedImages('attachment'),
  async (req: Request, res: Response) => {
    const data = store.getData();
    const now = getBangkokNow();
    const nowSQL = formatDateTimeSQL(now);
    const user = res.locals.currentUser;
    const uploadedFiles = collectMulterFieldFiles(req, ['files', 'file']).slice(0, 15);

    const pickFirstNonEmpty = (val: unknown): string => {
      if (Array.isArray(val)) {
        for (const item of val) {
          const s = String(item ?? '').trim();
          if (s) return s;
        }
        return '';
      }
      return String(val ?? '').trim();
    };

    const rawDateInput = pickFirstNonEmpty(req.body.date);
    const rawEndDateInput = pickFirstNonEmpty(req.body.end_date);
    const durationMode = String(req.body.duration_mode || 'single').trim() === 'multi' ? 'multi' : 'single';

    const parseStrictYMD = (raw: unknown): string | null => {
      const parsed = parseInputDate(raw != null ? String(raw) : undefined);
      if (!parsed || !/^\d{4}-\d{2}-\d{2}$/.test(parsed)) return null;
      const [y, m, d] = parsed.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return null;
      return parsed;
    };

    const title = String(req.body.title || '').trim();
    const dateParsed = parseStrictYMD(rawDateInput);
    const endDateParsed = durationMode === 'multi' ? parseStrictYMD(rawEndDateInput) : null;
    const timeFromRaw = pickFirstNonEmpty(req.body.time_from);
    const timeToRaw = pickFirstNonEmpty(req.body.time_to);
    const timeFrom = timeFromRaw.length === 5 ? `${timeFromRaw}:00` : timeFromRaw || '09:00:00';
    const timeTo = timeToRaw.length === 5 ? `${timeToRaw}:00` : timeToRaw || '12:00:00';
    const location = String(req.body.location || '').trim();
    const categoryId = Number(req.body.category_id) || 1;
    const rawRespPersons = req.body['responsible_persons[]'] ?? req.body['responsible_persons'];
    const fallbackRespList = Array.isArray(rawRespPersons)
      ? rawRespPersons.map((v: unknown) => String(v ?? '').trim()).filter(Boolean)
      : rawRespPersons
        ? [String(rawRespPersons).trim()].filter(Boolean)
        : [];
    let description = String(req.body.description || '').trim();
    if (!description && fallbackRespList.length > 0) {
      description = fallbackRespList.join(' ');
    }
    let dress = String(req.body.dress || '').trim();
    const additionalDress = String(req.body.additionalDressInfo || '').trim();
    if (dress === 'ผ้าไทย' && additionalDress) {
      dress = `ผ้าไทย (${additionalDress})`;
    }
    let department = String(req.body.department || '').trim();
    if ((department === 'อื่นๆ' || !department) && req.body.custom_department) {
      department = String(req.body.custom_department).trim();
    }
    let chairman = String(req.body.chairman || '').trim();
    if ((chairman === 'อื่นๆ' || !chairman) && req.body.custom_chairman) {
      chairman = String(req.body.custom_chairman).trim();
    }

    const cleanupUploadedAndRenderError = (msg: string) => {
      for (const f of uploadedFiles) {
        removeUnreferencedUploadFile(toRelativeUploadPath(f.path), false);
      }
      renderAddForm(req, res, {
        status: 'danger',
        statusMsg: msg,
        postData: req.body,
      });
    };

    if (!title || !dateParsed || !location || !dress || !department) {
      cleanupUploadedAndRenderError('กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน');
      return;
    }

    const targetDates: string[] = [];
    if (durationMode === 'multi') {
      if (!endDateParsed) {
        cleanupUploadedAndRenderError('กรุณาเลือกวันสิ้นสุดให้ครบถ้วน');
        return;
      }
      if (endDateParsed <= dateParsed) {
        cleanupUploadedAndRenderError('กรณีมากกว่า 1 วัน กรุณาเลือกวันสิ้นสุดที่มากกว่าวันเริ่มต้น');
        return;
      }
      const [sy, sm, sd] = dateParsed.split('-').map(Number);
      const [ey, em, ed] = endDateParsed.split('-').map(Number);
      const startUtcMs = Date.UTC(sy, sm - 1, sd);
      const endUtcMs = Date.UTC(ey, em - 1, ed);
      const totalDays = Math.floor((endUtcMs - startUtcMs) / 86400000) + 1;
      if (totalDays > 60) {
        cleanupUploadedAndRenderError('สามารถสร้างวาระงานต่อเนื่องได้สูงสุด 60 วันต่อครั้ง');
        return;
      }
      for (let ms = startUtcMs; ms <= endUtcMs; ms += 86400000) {
        const dt = new Date(ms);
        targetDates.push(
          `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
        );
      }
    } else {
      targetDates.push(dateParsed);
    }

    if (department && department !== 'อื่นๆ') {
      const existsDept = data.department_options.some(
        (d) => d.name.trim().toLowerCase() === department.toLowerCase()
      );
      if (!existsDept) {
        if (!data.nextIds.departments) data.nextIds.departments = 10;
        const newDept = { id: data.nextIds.departments++, name: department };
        data.department_options.push(newDept);
        await store.syncSimpleOptionWrite('department_options', newDept, true);
      }
    }
    if (chairman && chairman !== 'อื่นๆ') {
      const existsChair = data.chairman_options.some(
        (c) => c.name.trim().toLowerCase() === chairman.toLowerCase()
      );
      if (!existsChair) {
        if (!data.nextIds.chairmans) data.nextIds.chairmans = 10;
        const newChair = { id: data.nextIds.chairmans++, name: chairman };
        data.chairman_options.push(newChair);
        await store.syncSimpleOptionWrite('chairman_options', newChair, true);
      }
    }

    const selectedNames = (Array.isArray(req.body['responsible_persons[]'])
      ? req.body['responsible_persons[]']
      : req.body['responsible_persons[]']
        ? [req.body['responsible_persons[]']]
        : []
    ).map((v: unknown) => String(v ?? '').trim()).filter(Boolean);
    const attendeeEmails: string[] = [];
    for (const name of selectedNames) {
      const matchedPersons = resolvePersonsForTag(name, data.responsible_persons);
      for (const p of matchedPersons) {
        if (p.email && p.email.trim()) {
          for (const em of p.email.trim().split(/\s+/)) {
            if (em.includes('@')) attendeeEmails.push(em);
          }
        }
      }
    }
    const computedAttendees = Array.from(new Set(attendeeEmails)).join(' ');
    const explicitAttendees = String(req.body.attendees || '').trim();
    const finalAttendees = explicitAttendees || computedAttendees;

    const savedAttachmentPaths: string[] = [];
    const savedAttachmentSizes: number[] = [];
    for (const f of uploadedFiles) {
      const rel = toRelativeUploadPath(f.path);
      if (rel && !savedAttachmentPaths.includes(rel)) {
        savedAttachmentPaths.push(rel);
        savedAttachmentSizes.push(f.size);
      }
    }

    const actorName = user ? `${user.first_name} ${user.last_name}`.trim() : 'ผู้ดูแลระบบ';
    const coordinatorName = String(req.body.coordinator_name || '').trim();
    const coordinatorPhone = String(req.body.coordinator_phone || '').trim();
    const createdEvents: Array<{ ev: EventItem; mysqlSaved: boolean }> = [];

    for (const eventDate of targetDates) {
      const newEvent: EventItem = {
        id: data.nextIds.events++,
        title,
        date: eventDate,
        time_from: timeFrom,
        time_to: timeTo,
        location,
        description,
        Dress: dress,
        department,
        file_name: savedAttachmentPaths[0] || null,
        file_size: savedAttachmentSizes[0] ?? null,
        ...(savedAttachmentPaths.length > 0
          ? { file_names: [...savedAttachmentPaths], file_sizes: [...savedAttachmentSizes] }
          : {}),
        chairman,
        coordinator_name: coordinatorName,
        coordinator_phone: coordinatorPhone,
        attendees: finalAttendees,
        category_id: categoryId,
        status: 'ปกติ',
        created_by: actorName,
        updated_by: null,
        updated: nowSQL,
        created_at: nowSQL,
        notified: 0,
        notified_1hour: 0,
        notified_tomorrow: 0,
      };

      data.events.push(newEvent);
      let allMysqlSaved = true;
      for (const _ev of [newEvent]) {
        const saved = await store.syncEventWrite(_ev, true, { changedBy: _ev.created_by });
        if (!saved) allMysqlSaved = false;
      }
      store.logAudit(
        user?.username || 'user',
        newEvent.created_by,
        'CREATE_EVENT',
        'event',
        newEvent.id,
        targetDates.length > 1
          ? `เพิ่มนัดหมายต่อเนื่อง (${targetDates.length} วัน): ${newEvent.title} (${newEvent.date})`
          : `เพิ่มนัดหมาย: ${newEvent.title} (${newEvent.date})`
      );
      void notifyEventViaWebPush(newEvent, 'create');
      void syncEventToGoogleCalendar(newEvent, newEvent.created_by);
      createdEvents.push({ ev: newEvent, mysqlSaved: allMysqlSaved });
    }

    const createdItems = createdEvents.map((c) => c.ev);
    const anyMysqlFailed = createdEvents.some((c) => !c.mysqlSaved);
    const createdIdSet = new Set(createdItems.map((ev) => Number(ev.id)));
    const autoTravelCount = (store.getData().person_travels || []).filter((t) =>
      createdIdSet.has(Number(t.source_event_id))
    ).length;

    if (anyMysqlFailed) {
      const mysqlErr = store.getMysqlStatus().lastError || 'ไม่สามารถเชื่อมต่อฐานข้อมูล MySQL ได้';
      req.session.error = `บันทึกนัดหมายในเครื่องแล้ว (${createdItems.length} รายการ) แต่ไม่สามารถบันทึกลงฐานข้อมูล MySQL ได้: ${mysqlErr}`;
    } else if (createdItems.length > 1) {
      const rangeLabel = `${formatThaiShortDate(targetDates[0])} – ${formatThaiShortDate(targetDates[targetDates.length - 1])}`;
      req.session.success =
        autoTravelCount > 0
          ? `เพิ่มนัดหมายต่อเนื่อง ${createdItems.length} วันเรียบร้อยแล้ว (${rangeLabel} · เพิ่มข้อมูลไปราชการต่างจังหวัดอัตโนมัติ ${autoTravelCount} รายการ)`
          : `เพิ่มนัดหมายต่อเนื่อง ${createdItems.length} วันเรียบร้อยแล้ว (${rangeLabel})`;
    } else {
      req.session.success =
        autoTravelCount > 0
          ? `เพิ่มนัดหมายเรียบร้อยแล้ว (เพิ่มข้อมูลไปราชการต่างจังหวัดอัตโนมัติ ${autoTravelCount} รายการ)`
          : 'เพิ่มนัดหมายเรียบร้อยแล้ว';
    }
    res.redirect(appendDeviceQuery(req, isEffectiveMobile(req) ? '/m_manage' : '/manage'));
  }
);

// Edit Event
function renderEditForm(
  req: Request,
  res: Response,
  event: EventItem,
  opts: { status?: string; statusMsg?: string } = {}
) {
  const startMs = Date.now();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const user = res.locals.currentUser;

  let selectedDress = String(event.Dress || '').trim();
  let colorTone = '';
  const matchThai = selectedDress.match(/^ผ้าไทย\s*\((.+)\)$/);
  if (matchThai) {
    selectedDress = 'ผ้าไทย';
    colorTone = matchThai[1].trim();
  } else if (selectedDress.includes('ผ้าไทย')) {
    selectedDress = 'ผ้าไทย';
  }

  const attPaths = getEventAttachments(event);
  const attSizes = getEventAttachmentSizes(event);
  const eventAttachments = attPaths.map((fp, idx) => ({
    file_name: fp,
    url: getUploadUrl(fp),
    display_name: getUploadDisplayName(fp),
    size: getRealFileSize(fp) ?? attSizes[idx] ?? null,
    icon: getFileIcon(fp),
  }));

  const groupMap = new Map((data.group_options || []).map((g) => [Number(g.id), g.name]));
  const cleanEventDescription = stripPostponeNoticeFromDescription(event.description);
  const descTokenSet = new Set(cleanEventDescription.split(/\s+/).filter(Boolean));
  const responsiblePersonsForForm = buildResponsibleOptionsForForm(
    data.responsible_persons,
    groupMap,
    data.ceremonial_teams,
    { includeLegacyTags: descTokenSet }
  );
  const { profileLookup: editProfileLookup } = getCachedProfileContext();
  const nowSQL = formatDateTimeSQL(now);
  const activeAwayMap = new Map<number, 'leave' | 'travel'>();
  for (const away of store.getAwayRecords({ nowSQL })) {
    const pid = Number(away.id || 0);
    if (pid > 0 && (away.status_category === 'leave' || away.status_category === 'travel')) {
      activeAwayMap.set(pid, away.status_category);
    }
  }
  const postponeIndividualOptions = responsiblePersonsForForm
    .filter((p) => !p.isCollective && !p.is_transferred && !p.isLegacyOption && !isHiddenCollectiveOrSummaryPerson(p, data.ceremonial_teams))
    .map((p) => {
      const displayName = p.isActingOption
        ? `${p.name}${p.actingHolderTags?.length ? ` (${p.actingHolderTags.join(', ')})` : ''}`
        : (editProfileLookup.resolvePersonName(p) || p.name);
      const primaryHolder = p.isActingOption ? resolvePersonsForTag(p.name, data.responsible_persons)[0] : p;
      const avatar = editProfileLookup.resolvePersonAvatar(primaryHolder || p).avatar || '';
      const targetId = Number(primaryHolder?.id ?? p.id);
      const activeDuty = activeAwayMap.get(targetId);
      const storedCat = (primaryHolder?.status_category === 'leave' || primaryHolder?.status_category === 'travel')
        ? (isDutyStatusActiveNow(primaryHolder, nowSQL) ? primaryHolder.status_category : 'normal')
        : 'normal';
      const dutyCategory = activeDuty || storedCat;
      const pos = String(p.position || '').trim();
      const isHead = Boolean(p.isActingOption) || Number(p.group ?? 0) === 0 || p.name.startsWith('หน.') || pos.startsWith('หัวหน้า');
      return {
        id: p.id,
        name: p.name,
        displayName,
        position: pos,
        avatar,
        initials: Array.from(displayName).slice(0, 1).join('').toUpperCase() || '?',
        dutyCategory,
        groupId: Number(p.group ?? 0),
        groupName: p.groupName || '',
        isHead,
      };
    });
  const {
    locationOptions,
    coordinatorNameOptions,
    coordinatorPhoneOptions,
    coordinatorPhoneMap,
  } = buildFormAutocompleteOptions(data);

  res.render('edit', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    firstName: user?.first_name || '',
    lastName: user?.last_name || '',
    role: user?.role || 'user',
    event,
    cleanEventDescription,
    eventAttachments,
    isDisabled: event.status === 'ยกเลิก',
    status: opts.status || 'success',
    statusMsg: opts.statusMsg || null,
    postponeDateThai: event.postpone_date ? formatThaiDate(event.postpone_date, true, true) : null,
    eventDateThai: event.date ? formatThaiDate(event.date, true, true) : '',
    categories: data.event_categories,
    responsiblePersons: responsiblePersonsForForm,
    postponeIndividualOptions,
    dressOptions: data.dress_options.map((d) => d.name),
    selectedDress,
    colorTone,
    departmentOptions: data.department_options.map((d) => d.name),
    chairmanOptions: data.chairman_options.map((c) => c.name),
    locationOptions,
    coordinatorNameOptions,
    coordinatorPhoneOptions,
    coordinatorPhoneMap,
    currentYear: now.getFullYear(),
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
}

router.get(['/editEvent', '/edit.php'], requirePermission('edit_event'), (req: Request, res: Response) => {
  const id = Number(req.query.id);
  const event = store.getData().events.find((e) => e.id === id && !e.is_deleted);
  if (!event) {
    req.session.error = 'ไม่พบข้อมูลนัดหมายที่ต้องการแก้ไข';
    res.redirect(appendDeviceQuery(req, isEffectiveMobile(req) ? '/m_manage' : '/manage'));
    return;
  }
  renderEditForm(req, res, event, { status: 'success', statusMsg: res.locals.flashSuccess || undefined });
});

router.post(
  ['/editEvent', '/edit.php'],
  requirePermission('edit_event'),
  upload.fields([
    { name: 'files', maxCount: 15 },
    { name: 'file', maxCount: 15 },
    { name: 'postpone_file', maxCount: 1 },
    { name: 'cancel_file', maxCount: 1 },
  ]),
  optimizeUploadedImages('attachment'),
  async (req: Request, res: Response) => {
    const id = Number(req.query.id || req.body.id);
    const data = store.getData();
    const event = data.events.find((e) => e.id === id && !e.is_deleted);
    const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const uploadedMainFiles = collectMulterFieldFiles(req, ['files', 'file']);
    if (!event) {
      for (const f of [...uploadedMainFiles, ...(files.postpone_file || []), ...(files.cancel_file || [])]) {
        removeUnreferencedUploadFile(toRelativeUploadPath(f.path), false);
      }
      req.session.error = 'ไม่พบข้อมูลนัดหมาย';
      res.redirect(appendDeviceQuery(req, isEffectiveMobile(req) ? '/m_manage' : '/manage'));
      return;
    }

    const nowSQL = formatDateTimeSQL(getBangkokNow());
    const user = res.locals.currentUser;
    const actorName = user ? `${user.first_name} ${user.last_name}`.trim() : 'ผู้ดูแลระบบ';
    const previousStatus = event.status || 'ปกติ';
    const beforeSnapshot: EventItem = {
      ...event,
      ...(Array.isArray(event.file_names) ? { file_names: [...event.file_names] } : {}),
      ...(Array.isArray(event.file_sizes) ? { file_sizes: [...event.file_sizes] } : {}),
    };

    if ((req.body.postpone || req.body.cancel || req.body.restore) && !hasPermission(user?.role, 'postpone_cancel_event')) {
      for (const f of [...uploadedMainFiles, ...(files.postpone_file || []), ...(files.cancel_file || [])]) {
        removeUnreferencedUploadFile(toRelativeUploadPath(f.path), false);
      }
      renderEditForm(req, res, event, {
        status: 'danger',
        statusMsg: 'ไม่มีสิทธิ์เลื่อนหรือยกเลิกนัดหมายตามที่ผู้ดูแลระบบกำหนด',
      });
      return;
    }

    if (req.body.postpone) {
      const noDate = Boolean(req.body.no_date);
      const newDate = noDate ? null : parseInputDate(req.body.new_date);
      const newTimeFrom = req.body.new_time_from ? `${String(req.body.new_time_from).slice(0, 5)}:00` : event.time_from;
      const newTimeTo = req.body.new_time_to ? `${String(req.body.new_time_to).slice(0, 5)}:00` : event.time_to;
      const rawNewLocation = String(req.body.new_location ?? req.body.postpone_location ?? '').trim();
      const origLocation = String(event.location || '').trim();
      const postponeLocation = rawNewLocation && rawNewLocation !== origLocation ? rawNewLocation : null;
      const rawDescArray = req.body['new_description_persons[]'] ?? req.body.new_description_persons;
      const fallbackDescFromArray = Array.isArray(rawDescArray)
        ? rawDescArray.map((s) => String(s || '').trim()).filter(Boolean).join(' ')
        : rawDescArray
          ? String(rawDescArray).trim()
          : '';
      const rawNewDesc = String(req.body.new_description ?? req.body.new_operator ?? req.body.postpone_description ?? fallbackDescFromArray ?? '').trim();
      const origDesc = stripPostponeNoticeFromDescription(event.description);
      const postponeDescription = rawNewDesc && rawNewDesc !== origDesc ? rawNewDesc : null;
      const rawNewChairman = String(req.body.new_chairman ?? req.body.postpone_chairman ?? '').trim();
      const origChairman = String(event.chairman || '').trim();
      const postponeChairman = rawNewChairman && rawNewChairman !== origChairman ? rawNewChairman : null;
      const postponeFile = files.postpone_file?.[0];
      const postponeRelPath = postponeFile ? toRelativeUploadPath(postponeFile.path) : null;
      const oldPostponeFile = event.postpone_file_name;

      if (postponeChairman && postponeChairman !== 'อื่นๆ') {
        const existsChair = data.chairman_options.some(
          (c) => c.name.trim().toLowerCase() === postponeChairman.toLowerCase()
        );
        if (!existsChair) {
          if (!data.nextIds.chairmans) data.nextIds.chairmans = 10;
          const newChair = { id: data.nextIds.chairmans++, name: postponeChairman };
          data.chairman_options.push(newChair);
          await store.syncSimpleOptionWrite('chairman_options', newChair, true);
        }
      }

      event.status = 'เลื่อน';
      event.postpone_date = newDate;
      event.postpone_time_from = noDate ? null : newTimeFrom;
      event.postpone_time_to = noDate ? null : newTimeTo;
      event.postpone_location = postponeLocation;
      event.postpone_description = postponeDescription;
      event.postpone_chairman = postponeChairman;
      if (postponeRelPath) event.postpone_file_name = postponeRelPath;
      event.updated_by = actorName;
      event.updated = nowSQL;

      const postponeChanges = computeEventFieldChanges(beforeSnapshot, event, data.event_categories);
      let postponeMysqlSaved = await store.syncEventWrite(event, true, { previousStatus, changedBy: actorName, changes: postponeChanges });

      if (newDate) {
        const effectiveDesc = postponeDescription || origDesc;

        let clonedAttendees = event.attendees;
        if (postponeDescription) {
          const enrichedResp = enrichResponsiblePersons(
            data.responsible_persons,
            new Map((data.group_options || []).map((g) => [Number(g.id), g.name])),
            data.ceremonial_teams
          );
          const attendeeEmails: string[] = [];
          for (const token of postponeDescription.split(/\s+/).filter(Boolean)) {
            const tokLower = token.toLowerCase();
            const matchedPersons = resolvePersonsForTag(token, data.responsible_persons);
            const fallbackCollective = matchedPersons.length === 0
              ? enrichedResp.filter((item) => item.name.trim().toLowerCase() === tokLower)
              : [];
            for (const p of [...matchedPersons, ...fallbackCollective]) {
              if (p.email && p.email.trim()) {
                for (const em of p.email.trim().split(/\s+/)) {
                  if (em.includes('@')) attendeeEmails.push(em);
                }
              }
            }
          }
          clonedAttendees = Array.from(new Set(attendeeEmails)).join(' ');
        }

        const cloned: EventItem = {
          ...event,
          id: data.nextIds.events++,
          date: newDate,
          time_from: newTimeFrom,
          time_to: newTimeTo,
          location: postponeLocation || event.location,
          chairman: postponeChairman || event.chairman,
          attendees: clonedAttendees,
          status: 'ปกติ',
          original_event_id: event.id,
          description: effectiveDesc,
          postpone_date: null,
          postpone_time_from: null,
          postpone_time_to: null,
          postpone_file_name: null,
          postpone_location: null,
          postpone_description: null,
          postpone_chairman: null,
          cancel_reason: null,
          cancel_file_name: null,
          cancelled_by: null,
          cancelled_at: null,
          google_calendar_event_id: null,
          synced: 0,
          notified: 0,
          notified_1hour: 0,
          notified_tomorrow: 0,
          created_by: actorName,
          updated_by: null,
          file_name: postponeRelPath || event.file_name,
          file_size: postponeFile ? postponeFile.size : event.file_size,
          file_names: postponeRelPath
            ? [postponeRelPath]
            : (Array.isArray(event.file_names) ? [...event.file_names] : undefined),
          file_sizes: postponeFile
            ? [postponeFile.size]
            : (Array.isArray(event.file_sizes) ? [...event.file_sizes] : undefined),
          created_at: nowSQL,
          updated: nowSQL,
        };
        data.events.push(cloned);
        const clonedSaved = await store.syncEventWrite(cloned, true, { changedBy: actorName });
        if (!clonedSaved) postponeMysqlSaved = false;
        void syncEventToGoogleCalendar(cloned, actorName);
      }

      if (postponeRelPath && oldPostponeFile && oldPostponeFile !== postponeRelPath) {
        removeUnreferencedUploadFile(oldPostponeFile, isUploadFileStillReferenced(data.events, oldPostponeFile));
      }

      const auditExtras = [
        postponeLocation ? `สถานที่ใหม่: ${postponeLocation}` : '',
        postponeDescription ? `ผู้ปฏิบัติใหม่: ${postponeDescription}` : '',
        postponeChairman ? `ประธานใหม่: ${postponeChairman}` : '',
      ].filter(Boolean);
      store.logAudit(
        user?.username || 'user',
        actorName,
        'POSTPONE_EVENT',
        'event',
        event.id,
        `เลื่อนนัดหมาย: ${event.title}${newDate ? ' -> ' + newDate : ' (ยังไม่ระบุวันใหม่)'}${auditExtras.length ? ` (${auditExtras.join(', ')})` : ''}`
      );
      void notifyEventViaWebPush(event, 'postpone');
      void syncEventToGoogleCalendar(event, actorName, postponeChanges);
      const postponedClonedAutoCount = newDate
        ? (store.getData().person_travels || []).filter((t) => Number(t.source_event_id) && Number(t.source_event_id) === (data.events.find((e) => e.original_event_id === event.id)?.id || -1)).length
        : 0;
      const postponeTravelNote = postponedClonedAutoCount > 0
        ? ` และอัปเดตไปราชการต่างจังหวัดอัตโนมัติ ${postponedClonedAutoCount} รายการ`
        : '';
      if (!postponeMysqlSaved) {
        const mysqlErr = store.getMysqlStatus().lastError || 'ไม่สามารถเชื่อมต่อฐานข้อมูล MySQL ได้';
        renderEditForm(req, res, event, {
          status: 'warning',
          statusMsg: `บันทึกการเลื่อนนัดหมายในเครื่องแล้ว แต่ไม่สามารถบันทึกลงฐานข้อมูล MySQL ได้: ${mysqlErr}`,
        });
        return;
      }
      renderEditForm(req, res, event, { status: 'warning', statusMsg: `บันทึกการเลื่อนนัดหมายเรียบร้อยแล้ว${postponeTravelNote}` });
      return;
    }

    if (req.body.cancel) {
      const cancelFile = files.cancel_file?.[0];
      const cancelRelPath = cancelFile ? toRelativeUploadPath(cancelFile.path) : null;
      const oldCancelFile = event.cancel_file_name;
      event.status = 'ยกเลิก';
      event.cancel_reason = String(req.body.cancel_reason || '').trim();
      if (cancelRelPath) event.cancel_file_name = cancelRelPath;
      event.cancelled_by = actorName;
      event.cancelled_at = nowSQL;
      event.updated_by = actorName;
      event.updated = nowSQL;
      if (cancelRelPath && oldCancelFile && oldCancelFile !== cancelRelPath) {
        removeUnreferencedUploadFile(oldCancelFile, isUploadFileStillReferenced(data.events, oldCancelFile));
      }
      const cancelChanges = computeEventFieldChanges(beforeSnapshot, event, data.event_categories);
      const cancelMysqlSaved = await store.syncEventWrite(event, true, {
        previousStatus,
        changedBy: actorName,
        reason: event.cancel_reason || undefined,
        changes: cancelChanges,
      });
      store.logAudit(
        user?.username || 'user',
        actorName,
        'CANCEL_EVENT',
        'event',
        event.id,
        `ยกเลิกนัดหมาย: ${event.title}`
      );
      void notifyEventViaWebPush(event, 'cancel');
      void syncEventToGoogleCalendar(event, actorName, cancelChanges);
      if (!cancelMysqlSaved) {
        const mysqlErr = store.getMysqlStatus().lastError || 'ไม่สามารถเชื่อมต่อฐานข้อมูล MySQL ได้';
        renderEditForm(req, res, event, {
          status: 'warning',
          statusMsg: `ยกเลิกนัดหมายในเครื่องแล้ว แต่ไม่สามารถบันทึกลงฐานข้อมูล MySQL ได้: ${mysqlErr}`,
        });
        return;
      }
      renderEditForm(req, res, event, { status: 'danger', statusMsg: 'ยกเลิกนัดหมายเรียบร้อยแล้ว' });
      return;
    }

    if (req.body.restore) {
      const oldPostponeFile = event.postpone_file_name;
      const oldCancelFile = event.cancel_file_name;
      event.status = 'ปกติ';
      event.postpone_date = null;
      event.postpone_time_from = null;
      event.postpone_time_to = null;
      event.postpone_file_name = null;
      event.postpone_location = null;
      event.postpone_description = null;
      event.postpone_chairman = null;
      event.cancel_reason = null;
      event.cancel_file_name = null;
      event.cancelled_by = null;
      event.cancelled_at = null;
      event.updated_by = actorName;
      event.updated = nowSQL;
      const removedClones = data.events.filter((e) => e.original_event_id === event.id);
      data.events = data.events.filter((e) => e.original_event_id !== event.id);
      for (const rc of removedClones) {
        void deleteEventFromGoogleCalendar(rc.google_calendar_event_id, {
          eventId: rc.id,
          title: rc.title,
          actorName,
        });
      }
      removeUnreferencedUploadFile(oldPostponeFile, isUploadFileStillReferenced(data.events, oldPostponeFile));
      removeUnreferencedUploadFile(oldCancelFile, isUploadFileStillReferenced(data.events, oldCancelFile));
      const restoreChanges = computeEventFieldChanges(beforeSnapshot, event, data.event_categories);
      const restoreMysqlSaved = await store.syncEventWrite(event, true, { previousStatus, changedBy: actorName, changes: restoreChanges });
      await store.syncEventsDeleteByOriginal(event.id);
      store.logAudit(
        user?.username || 'user',
        actorName,
        'RESTORE_EVENT',
        'event',
        event.id,
        `คืนสถานะปกตินัดหมาย: ${event.title}`
      );
      void syncEventToGoogleCalendar(event, actorName, restoreChanges);
      if (!restoreMysqlSaved) {
        const mysqlErr = store.getMysqlStatus().lastError || 'ไม่สามารถเชื่อมต่อฐานข้อมูล MySQL ได้';
        renderEditForm(req, res, event, {
          status: 'warning',
          statusMsg: `คืนสถานะปกติในเครื่องแล้ว แต่ไม่สามารถบันทึกลงฐานข้อมูล MySQL ได้: ${mysqlErr}`,
        });
        return;
      }
      renderEditForm(req, res, event, { status: 'success', statusMsg: 'คืนสถานะปกติเรียบร้อยแล้ว' });
      return;
    }

    // Normal update: prepare candidate values to evaluate if any fields actually changed
    const pickFirstNonEmpty = (val: unknown): string => {
      if (Array.isArray(val)) {
        for (const item of val) {
          const s = String(item ?? '').trim();
          if (s) return s;
        }
        return '';
      }
      return String(val ?? '').trim();
    };
    const parseStrictYMD = (raw: unknown): string | null => {
      const parsed = parseInputDate(raw != null ? String(raw) : undefined);
      if (!parsed || !/^\d{4}-\d{2}-\d{2}$/.test(parsed)) return null;
      const [y, m, d] = parsed.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return null;
      return parsed;
    };
    const cleanupUploadedMainAndRenderError = (msg: string) => {
      for (const f of uploadedMainFiles) {
        removeUnreferencedUploadFile(toRelativeUploadPath(f.path), false);
      }
      renderEditForm(req, res, event, {
        status: 'danger',
        statusMsg: msg,
      });
    };

    const durationMode = String(req.body.duration_mode || 'single').trim() === 'multi' ? 'multi' : 'single';
    const rawDateInput = pickFirstNonEmpty(req.body.date);
    const rawEndDateInput = pickFirstNonEmpty(req.body.end_date);
    const dateParsed = parseStrictYMD(rawDateInput) || beforeSnapshot.date;
    const endDateParsed = durationMode === 'multi' ? parseStrictYMD(rawEndDateInput) : null;
    const timeFromRaw = pickFirstNonEmpty(req.body.time_from);
    const timeToRaw = pickFirstNonEmpty(req.body.time_to);

    const extraDates: string[] = [];
    if (durationMode === 'multi') {
      if (!dateParsed) {
        cleanupUploadedMainAndRenderError('กรุณาเลือกวันที่เริ่มต้นให้ครบถ้วน');
        return;
      }
      if (!endDateParsed) {
        cleanupUploadedMainAndRenderError('กรุณาเลือกวันสิ้นสุดให้ครบถ้วน');
        return;
      }
      if (endDateParsed <= dateParsed) {
        cleanupUploadedMainAndRenderError('กรณีมากกว่า 1 วัน กรุณาเลือกวันสิ้นสุดที่มากกว่าวันเริ่มต้น');
        return;
      }
      const [sy, sm, sd] = dateParsed.split('-').map(Number);
      const [ey, em, ed] = endDateParsed.split('-').map(Number);
      const startUtcMs = Date.UTC(sy, sm - 1, sd);
      const endUtcMs = Date.UTC(ey, em - 1, ed);
      const totalDays = Math.floor((endUtcMs - startUtcMs) / 86400000) + 1;
      if (totalDays > 60) {
        cleanupUploadedMainAndRenderError('สามารถสร้างวาระงานต่อเนื่องได้สูงสุด 60 วันต่อครั้ง');
        return;
      }
      for (let ms = startUtcMs + 86400000; ms <= endUtcMs; ms += 86400000) {
        const dt = new Date(ms);
        extraDates.push(
          `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
        );
      }
    }

    const candidate: EventItem = { ...beforeSnapshot };
    candidate.title = String(req.body.title || candidate.title).trim();
    candidate.category_id = Number(req.body.category_id) || candidate.category_id;
    candidate.date = dateParsed || candidate.date;
    if (timeFromRaw) candidate.time_from = timeFromRaw.length === 5 ? `${timeFromRaw}:00` : timeFromRaw;
    if (timeToRaw) candidate.time_to = timeToRaw.length === 5 ? `${timeToRaw}:00` : timeToRaw;
    candidate.location = String(req.body.location || '').trim();

    const rawRespPersons = req.body['responsible_persons[]'] ?? req.body['responsible_persons'];
    const selectedNames = Array.isArray(rawRespPersons)
      ? rawRespPersons.map((v: unknown) => String(v ?? '').trim()).filter(Boolean)
      : rawRespPersons
        ? [String(rawRespPersons).trim()].filter(Boolean)
        : [];
    let descValue = String(req.body.description || '').trim();
    if (!descValue && selectedNames.length > 0) {
      descValue = selectedNames.join(' ');
    }
    candidate.description = descValue;

    let dress = String(req.body.dress ?? candidate.Dress ?? '').trim();
    const additionalDress = String(req.body.additionalDressInfo || '').trim();
    if (dress === 'ผ้าไทย' && additionalDress) {
      dress = `ผ้าไทย (${additionalDress})`;
    } else if (dress.startsWith('ผ้าไทย (') && Object.prototype.hasOwnProperty.call(req.body, 'additionalDressInfo')) {
      dress = additionalDress ? `ผ้าไทย (${additionalDress})` : 'ผ้าไทย';
    }
    candidate.Dress = dress;

    let dept = String(req.body.department || '').trim();
    if ((dept === 'อื่นๆ' || !dept) && req.body.custom_department) dept = String(req.body.custom_department).trim();
    candidate.department = dept;

    let chair = String(req.body.chairman || '').trim();
    if ((chair === 'อื่นๆ' || !chair) && req.body.custom_chairman) chair = String(req.body.custom_chairman).trim();
    candidate.chairman = chair;

    candidate.coordinator_name = String(req.body.coordinator_name || '').trim();
    candidate.coordinator_phone = String(req.body.coordinator_phone || '').trim();

    if (!candidate.title || !candidate.date || !candidate.location || !candidate.Dress || !candidate.department) {
      cleanupUploadedMainAndRenderError('กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน');
      return;
    }

    const attendeeEmails: string[] = [];
    for (const name of selectedNames) {
      const matchedPersons = resolvePersonsForTag(name, data.responsible_persons);
      for (const p of matchedPersons) {
        if (p.email && p.email.trim()) {
          for (const em of p.email.trim().split(/\s+/)) {
            if (em.includes('@')) attendeeEmails.push(em);
          }
        }
      }
    }
    const computedAttendees = Array.from(new Set(attendeeEmails)).join(' ');
    const explicitAttendees = String(req.body.attendees || '').trim();
    const normDescBefore = String(beforeSnapshot.description || '').replace(/\s+/g, ' ').trim();
    const normDescAfter = String(candidate.description || '').replace(/\s+/g, ' ').trim();
    candidate.attendees =
      explicitAttendees ||
      (normDescAfter === normDescBefore && beforeSnapshot.attendees !== undefined
        ? String(beforeSnapshot.attendees || '').trim()
        : computedAttendees);

    const prevFiles = getEventAttachments(beforeSnapshot);
    const prevSizes = getEventAttachmentSizes(beforeSnapshot);
    const removeSet = new Set<string>();
    const rawRemoveFiles = req.body['remove_files[]'] ?? req.body.remove_files;
    if (Array.isArray(rawRemoveFiles)) {
      for (const item of rawRemoveFiles) {
        const s = String(item || '').trim();
        if (s) removeSet.add(s);
      }
    } else if (typeof rawRemoveFiles === 'string' && rawRemoveFiles.trim()) {
      removeSet.add(rawRemoveFiles.trim());
    }
    if (req.body.remove_file === '1') {
      prevFiles.forEach((fp) => removeSet.add(fp));
    }

    const keptFiles: string[] = [];
    const keptSizes: Array<number | null> = [];
    const removedPaths: string[] = [];
    prevFiles.forEach((fp, idx) => {
      if (removeSet.has(fp)) {
        removedPaths.push(fp);
      } else {
        keptFiles.push(fp);
        keptSizes.push(prevSizes[idx] ?? getRealFileSize(fp));
      }
    });

    const newFiles: string[] = [];
    const newSizes: number[] = [];
    for (const f of uploadedMainFiles) {
      const rel = toRelativeUploadPath(f.path);
      if (!rel) continue;
      if (keptFiles.length + newFiles.length >= 15) {
        removeUnreferencedUploadFile(rel, false);
        continue;
      }
      if (!keptFiles.includes(rel) && !newFiles.includes(rel)) {
        newFiles.push(rel);
        newSizes.push(f.size);
      }
    }

    const finalFiles = [...keptFiles, ...newFiles];
    const finalSizes = [...keptSizes, ...newSizes].map((sz) =>
      typeof sz === 'number' && Number.isFinite(sz) ? sz : 0
    );

    if (finalFiles.length > 0) {
      candidate.file_names = finalFiles;
      candidate.file_sizes = finalSizes;
      candidate.file_name = finalFiles[0];
      candidate.file_size = keptFiles.length > 0 ? (keptSizes[0] ?? null) : (newSizes[0] ?? null);
    } else {
      delete candidate.file_names;
      delete candidate.file_sizes;
      candidate.file_name = null;
      candidate.file_size = null;
    }

    if (candidate.date !== beforeSnapshot.date) {
      candidate.notified_1hour = 0;
      candidate.notified_tomorrow = 0;
    }

    const editChanges = computeEventFieldChanges(beforeSnapshot, candidate, data.event_categories);

    // If no fields changed and no extra multi-day events requested, do not save to MySQL database
    if (editChanges.length === 0 && extraDates.length === 0) {
      for (const fp of newFiles) {
        removeUnreferencedUploadFile(fp, false);
      }
      renderEditForm(req, res, event, {
        status: 'info',
        statusMsg: 'ไม่มีข้อมูลที่มีการแก้ไข จึงไม่มีการบันทึกข้อมูลซ้ำลงในฐานข้อมูล MySQL',
      });
      return;
    }

    let mysqlSaved = true;

    if (editChanges.length > 0) {
      // Apply modifications to actual event
      Object.assign(event, candidate);
      if (finalFiles.length === 0) {
        delete event.file_names;
        delete event.file_sizes;
      }

      if (dept && dept !== 'อื่นๆ') {
        const existsDept = data.department_options.some(
          (d) => d.name.trim().toLowerCase() === dept.toLowerCase()
        );
        if (!existsDept) {
          if (!data.nextIds.departments) data.nextIds.departments = 10;
          const newDept = { id: data.nextIds.departments++, name: dept };
          data.department_options.push(newDept);
          await store.syncSimpleOptionWrite('department_options', newDept, true);
        }
      }
      if (chair && chair !== 'อื่นๆ') {
        const existsChair = data.chairman_options.some(
          (c) => c.name.trim().toLowerCase() === chair.toLowerCase()
        );
        if (!existsChair) {
          if (!data.nextIds.chairmans) data.nextIds.chairmans = 10;
          const newChair = { id: data.nextIds.chairmans++, name: chair };
          data.chairman_options.push(newChair);
          await store.syncSimpleOptionWrite('chairman_options', newChair, true);
        }
      }

      for (const oldFp of removedPaths) {
        if (!finalFiles.includes(oldFp)) {
          removeUnreferencedUploadFile(oldFp, isUploadFileStillReferenced(data.events, oldFp));
        }
      }

      event.updated_by = actorName;
      event.updated = nowSQL;

      mysqlSaved = await store.syncEventWrite(event, true, { changedBy: actorName, changes: editChanges });
      store.logAudit(
        user?.username || 'user',
        actorName,
        'UPDATE_EVENT',
        'event',
        event.id,
        `แก้ไขนัดหมาย: ${event.title}`
      );
      void notifyEventViaWebPush(event, 'update');
      void syncEventToGoogleCalendar(event, actorName, editChanges);
    }

    const createdExtraEvents: EventItem[] = [];
    if (extraDates.length > 0) {
      const totalDaysCount = extraDates.length + 1;
      for (const extraDate of extraDates) {
        const extraEv: EventItem = {
          id: data.nextIds.events++,
          title: event.title,
          date: extraDate,
          time_from: event.time_from,
          time_to: event.time_to,
          location: event.location,
          description: event.description,
          Dress: event.Dress,
          department: event.department,
          file_name: finalFiles[0] || null,
          file_size: finalFiles.length > 0 ? (finalSizes[0] ?? null) : null,
          ...(finalFiles.length > 0
            ? { file_names: [...finalFiles], file_sizes: [...finalSizes] }
            : {}),
          chairman: event.chairman,
          coordinator_name: event.coordinator_name,
          coordinator_phone: event.coordinator_phone,
          attendees: event.attendees,
          category_id: event.category_id,
          status: 'ปกติ',
          created_by: actorName,
          updated_by: null,
          updated: nowSQL,
          created_at: nowSQL,
          notified: 0,
          notified_1hour: 0,
          notified_tomorrow: 0,
        };
        data.events.push(extraEv);
        const savedExtra = await store.syncEventWrite(extraEv, true, { changedBy: actorName });
        if (!savedExtra) mysqlSaved = false;
        store.logAudit(
          user?.username || 'user',
          actorName,
          'CREATE_EVENT',
          'event',
          extraEv.id,
          `เพิ่มนัดหมายต่อเนื่องจากการแก้ไข (${totalDaysCount} วัน): ${extraEv.title} (${extraEv.date})`
        );
        void notifyEventViaWebPush(extraEv, 'create');
        void syncEventToGoogleCalendar(extraEv, actorName);
        createdExtraEvents.push(extraEv);
      }
    }

    const affectedIdSet = new Set<number>([
      Number(event.id),
      ...createdExtraEvents.map((ev) => Number(ev.id)),
    ]);
    const updatedAutoTravelCount = (store.getData().person_travels || []).filter((t) =>
      affectedIdSet.has(Number(t.source_event_id))
    ).length;
    if (!mysqlSaved) {
      const mysqlErr = store.getMysqlStatus().lastError || 'ไม่สามารถเชื่อมต่อฐานข้อมูล MySQL ได้';
      renderEditForm(req, res, event, {
        status: 'warning',
        statusMsg: `บันทึกข้อมูลในเครื่องแล้ว แต่ไม่สามารถบันทึกลงฐานข้อมูล MySQL ได้: ${mysqlErr}`,
      });
      return;
    }
    let updateMsg = 'บันทึกข้อมูลเรียบร้อยแล้ว';
    if (createdExtraEvents.length > 0) {
      const rangeLabel = `${formatThaiShortDate(event.date)} – ${formatThaiShortDate(extraDates[extraDates.length - 1])}`;
      updateMsg =
        updatedAutoTravelCount > 0
          ? `บันทึกข้อมูลเรียบร้อยแล้ว (สร้างวาระงานต่อเนื่องรวม ${createdExtraEvents.length + 1} วัน · ${rangeLabel} · ซิงค์ไปราชการต่างจังหวัดอัตโนมัติ ${updatedAutoTravelCount} รายการ)`
          : `บันทึกข้อมูลเรียบร้อยแล้ว (สร้างวาระงานต่อเนื่องรวม ${createdExtraEvents.length + 1} วัน · ${rangeLabel})`;
    } else if (updatedAutoTravelCount > 0) {
      updateMsg = `บันทึกข้อมูลเรียบร้อยแล้ว (ซิงค์ไปราชการต่างจังหวัดอัตโนมัติ ${updatedAutoTravelCount} รายการ)`;
    }
    renderEditForm(req, res, event, { status: 'success', statusMsg: updateMsg });
  }
);

// Role Permissions Management (Dual-Layer Page + Feature RBAC)
router.get(
  ['/permissions', '/permissions.php', '/m_permissions', '/m_permissions.php'],
  requirePermission('page_permissions'),
  (req: Request, res: Response) => {
    if (req.path.toLowerCase().startsWith('/m_')) {
      if (redirectIfWrongDevice(req, res, 'mobile', '/permissions')) return;
    } else {
      if (redirectIfWrongDevice(req, res, 'desktop', '/m_permissions')) return;
    }
    const startMs = Date.now();
    const today = formatYMD(getBangkokNow());
    const rolePermissions = store.getRolePermissions();
    const effectiveRolePermissions: RolePermissionsMap = {
      admin: resolveEffectiveRolePermissions(rolePermissions.admin),
      editor: resolveEffectiveRolePermissions(rolePermissions.editor),
      user: resolveEffectiveRolePermissions(rolePermissions.user),
    };
    const canManagePermissions = hasPermission(res.locals.currentUser?.role, 'manage_permissions');
    res.render('permissions', {
      currentDateThai: formatThaiDate(today, true, true),
      currentVersion: store.getLatestVersion(),
      permissionDefs: PERMISSION_DEFINITIONS,
      permissionModules: getGroupedPermissionModules(),
      rolePermissions,
      effectiveRolePermissions,
      canManagePermissions,
      defaultPermissions: cloneDefaultRolePermissions(),
      isMobile: isEffectiveMobile(req) || req.path.startsWith('/m_'),
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  }
);

router.post(
  ['/permissions', '/permissions.php', '/m_permissions', '/m_permissions.php'],
  requirePermission('manage_permissions'),
  async (req: Request, res: Response) => {
    const actor = res.locals.currentUser;
    const actorIsAdmin = actor?.role === 'admin';
    const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
    const wantsJson =
      req.is('application/json') ||
      String(req.headers.accept || '').includes('application/json') ||
      req.headers['x-requested-with'] === 'XMLHttpRequest';

    const body = (req.body || {}) as Record<string, unknown>;
    const actionStr = String(body.action || '').trim().toLowerCase();
    const isReset = Boolean(body.reset_permissions) || actionStr === 'reset';
    const isSave = Boolean(body.save_permissions) || actionStr === 'save';

    const countDiffs = (before: RolePermissionsMap, after: RolePermissionsMap, rolesToCheck: UserRole[]) => {
      let changes = 0;
      for (const r of rolesToCheck) {
        for (const def of PERMISSION_DEFINITIONS) {
          const prevVal = evaluateEffectivePermission(before[r], def.key);
          const nextVal = evaluateEffectivePermission(after[r], def.key);
          if (prevVal !== nextVal) changes++;
        }
      }
      return changes;
    };

    const currentPerms = store.getRolePermissions();
    let responseMessage = '';

    if (isSave) {
      const jsonPerms =
        body.permissions && typeof body.permissions === 'object' && !Array.isArray(body.permissions)
          ? (body.permissions as Record<string, Record<string, unknown>>)
          : null;
      const singleRoleRaw = String(body.singleRole || '').trim();
      const singleRole: UserRole | null =
        singleRoleRaw === 'admin' || singleRoleRaw === 'editor' || singleRoleRaw === 'user'
          ? singleRoleRaw
          : null;

      if (!actorIsAdmin && singleRole === 'admin') {
        if (wantsJson) {
          res.status(403).json({
            ok: false,
            success: false,
            message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถแก้ไขสิทธิ์ของบทบาท Admin ได้',
          });
          return;
        }
        req.session.error = 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถแก้ไขสิทธิ์ของบทบาท Admin ได้';
        const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_permissions' : '/permissions';
        res.redirect(appendDeviceQuery(req, target));
        return;
      }

      const rolesToUpdate: UserRole[] = singleRole
        ? [singleRole]
        : actorIsAdmin
          ? ['admin', 'editor', 'user']
          : ['editor', 'user'];

      const draft: Partial<RolePermissionsMap> = {
        admin: { ...currentPerms.admin },
        editor: { ...currentPerms.editor },
        user: { ...currentPerms.user },
      };

      for (const r of rolesToUpdate) {
        const record: Record<string, boolean> = {};
        if (jsonPerms) {
          const roleInput = jsonPerms[r] || {};
          for (const def of PERMISSION_DEFINITIONS) {
            const rawVal = roleInput[def.key];
            if (rawVal === undefined) {
              record[def.key] = Boolean(currentPerms[r]?.[def.key]);
            } else {
              record[def.key] = rawVal === true || rawVal === 'on' || rawVal === '1' || rawVal === 'true';
            }
          }
        } else {
          for (const def of PERMISSION_DEFINITIONS) {
            const val = body[`perm_${r}_${def.key}`];
            const checked = Array.isArray(val) ? val[val.length - 1] : val;
            record[def.key] = checked === 'on' || checked === '1' || checked === 'true';
          }
        }
        draft[r] = record as RolePermissionsMap[UserRole];
      }

      const normalized = normalizeRolePermissions(draft);
      const changedCount = countDiffs(currentPerms, normalized, rolesToUpdate);
      store.updateRolePermissions(normalized);
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'UPDATE_PERMISSIONS',
        'system',
        null,
        `อัปเดตสิทธิ์ระดับหน้าและฟังก์ชัน (${rolesToUpdate.join(' / ')}) เปลี่ยนแปลงที่มีผล ${changedCount} รายการ`
      );
      responseMessage =
        changedCount > 0
          ? `บันทึกสิทธิ์การใช้งานเรียบร้อยแล้ว (อัปเดต ${changedCount} รายการ)`
          : 'บันทึกสิทธิ์การใช้งานเรียบร้อยแล้ว';
      if (!wantsJson) req.session.success = responseMessage;
    } else if (isReset) {
      const defaults = cloneDefaultRolePermissions();
      const singleRoleRaw = String(body.singleRole || '').trim();
      const singleRole: UserRole | null =
        singleRoleRaw === 'admin' || singleRoleRaw === 'editor' || singleRoleRaw === 'user'
          ? singleRoleRaw
          : null;

      if (!actorIsAdmin && singleRole === 'admin') {
        if (wantsJson) {
          res.status(403).json({
            ok: false,
            success: false,
            message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถรีเซ็ตสิทธิ์บทบาท Admin ได้',
          });
          return;
        }
        req.session.error = 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถรีเซ็ตสิทธิ์บทบาท Admin ได้';
        const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_permissions' : '/permissions';
        res.redirect(appendDeviceQuery(req, target));
        return;
      }

      const nextPerms = singleRole
        ? normalizeRolePermissions({
            admin: singleRole === 'admin' ? defaults.admin : { ...currentPerms.admin },
            editor: singleRole === 'editor' ? defaults.editor : { ...currentPerms.editor },
            user: singleRole === 'user' ? defaults.user : { ...currentPerms.user },
          })
        : actorIsAdmin
          ? defaults
          : normalizeRolePermissions({
              admin: { ...currentPerms.admin },
              editor: defaults.editor,
              user: defaults.user,
            });
      store.updateRolePermissions(nextPerms);
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'RESET_PERMISSIONS',
        'system',
        null,
        singleRole
          ? `คืนค่าสิทธิ์บทบาท ${singleRole} เป็นค่าเริ่มต้น`
          : actorIsAdmin
            ? 'คืนค่าตารางกำหนดสิทธิ์การใช้งานระบบเป็นค่าเริ่มต้น'
            : 'คืนค่าตารางกำหนดสิทธิ์การใช้งานบทบาท Editor / User เป็นค่าเริ่มต้น'
      );
      responseMessage = singleRole
        ? `คืนค่าสิทธิ์บทบาท ${singleRole.toUpperCase()} เป็นค่าเริ่มต้นแล้ว`
        : 'คืนค่าสิทธิ์การใช้งานตามบทบาทเป็นค่าเริ่มต้นเรียบร้อยแล้ว';
      if (!wantsJson) req.session.success = responseMessage;
    } else {
      if (wantsJson) {
        res.status(400).json({ ok: false, success: false, message: 'คำสั่งไม่ถูกต้อง' });
        return;
      }
    }

    await store.flushMysqlAuxWrites();

    if (wantsJson) {
      const updatedRolePermissions = store.getRolePermissions();
      const updatedEffective: RolePermissionsMap = {
        admin: resolveEffectiveRolePermissions(updatedRolePermissions.admin),
        editor: resolveEffectiveRolePermissions(updatedRolePermissions.editor),
        user: resolveEffectiveRolePermissions(updatedRolePermissions.user),
      };
      res.json({
        ok: true,
        success: true,
        message: responseMessage || 'บันทึกข้อมูลเรียบร้อยแล้ว',
        rolePermissions: updatedRolePermissions,
        effectiveRolePermissions: updatedEffective,
      });
      return;
    }

    const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_permissions' : '/permissions';
    res.redirect(appendDeviceQuery(req, target));
  }
);

// Settings / User & Permission Management
router.get(
  ['/setting', '/settings', '/m_setting', '/setting.php', '/m_setting.php'],
  requirePermission('page_users'),
  async (req: Request, res: Response) => {
    const startMs = Date.now();
    const actorRole = res.locals.currentUser?.role;
    const canViewSystemSettingsPage =
      hasPermission(actorRole, 'page_system_settings') &&
      (hasPermission(actorRole, 'manage_system_settings') ||
        hasPermission(actorRole, 'manage_legal_documents') ||
        hasPermission(actorRole, 'manage_fail2ban') ||
        hasPermission(actorRole, 'manage_system_totp'));
    if (String(req.query.tab || '').trim() === 'system' && canViewSystemSettingsPage) {
      const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_system_settings' : '/system-settings';
      res.redirect(appendDeviceQuery(req, target));
      return;
    }
    if (!req.query.delete_user) {
      if (req.path.toLowerCase().startsWith('/m_')) {
        if (redirectIfWrongDevice(req, res, 'mobile', '/setting')) return;
      } else {
        if (redirectIfWrongDevice(req, res, 'desktop', '/m_setting')) return;
      }
    }
    const data = store.getData();
    const today = formatYMD(getBangkokNow());
    if (req.query.delete_user) {
      const actor = res.locals.currentUser;
      if (!hasPermission(actor?.role, 'manage_users_permissions')) {
        req.session.error = 'ไม่มีสิทธิ์ลบผู้ใช้งานตามที่ผู้ดูแลระบบกำหนด';
        const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_setting' : '/setting';
        res.redirect(appendDeviceQuery(req, target));
        return;
      }
      const delId = Number(req.query.delete_user);
      const actorIsAdmin = actor?.role === 'admin';
      const idx = data.users.findIndex((u) => u.id === delId);
      const targetUser = idx !== -1 ? data.users[idx] : null;
      const adminTotal = data.users.filter((u) => u.role === 'admin').length;
      if (delId === Number(actor?.id || req.session.user_id)) {
        req.session.error = 'ไม่สามารถลบบัญชีที่กำลังใช้งานอยู่ได้';
      } else if (targetUser && targetUser.role === 'admin' && !actorIsAdmin) {
        req.session.error = 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถลบบัญชีผู้ดูแลระบบได้';
      } else if (targetUser && targetUser.role === 'admin' && adminTotal <= 1) {
        req.session.error = 'ไม่สามารถลบบัญชีผู้ดูแลระบบบัญชีสุดท้ายของระบบได้';
      } else if (idx !== -1 && targetUser) {
        const removedUser = targetUser;
        data.users.splice(idx, 1);
        await store.syncUserDelete(delId);
        store.logAudit(
          actor?.username || 'admin',
          actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin',
          'DELETE_USER',
          'user',
          delId,
          `ลบผู้ใช้งาน: ${removedUser.username}`
        );
        req.session.success = 'ลบผู้ใช้งานเรียบร้อยแล้ว';
      }
      const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_setting' : '/setting';
      res.redirect(appendDeviceQuery(req, target));
      return;
    }
    const allUsers = data.users || [];
    const allPersons = (data.responsible_persons || []).filter((p) => !p.is_transferred);
    const groupMap = new Map<number, string>();
    for (const g of (data.group_options || [])) {
      groupMap.set(Number(g.id), g.name);
    }
    const enrichedPersonsForSetting = allPersons.map((p) => {
      const grpId = Number(p.group ?? 0);
      return {
        ...p,
        resolvedAvatar: resolvePersonProfileAvatar(p, allUsers, allPersons).avatar,
        groupName: groupMap.get(grpId) || (grpId === 0 ? 'ผู้บริหาร' : `กลุ่ม ${grpId}`),
      };
    });
    const enrichedUsers = allUsers.map((u) => {
      const details = resolveUserAccountDetails(u);
      const matchedPerson = findMatchedPersonForUser(u, allPersons);
      const personResolvedAvatar = matchedPerson
        ? resolvePersonProfileAvatar(matchedPerson, allUsers, allPersons).avatar
        : '';
      const resolvedAvatar =
        u.profile_image ||
        u.avatar ||
        matchedPerson?.profile_image ||
        matchedPerson?.avatar ||
        personResolvedAvatar ||
        '';
      return {
        ...u,
        password: '',
        remember_token: null,
        totp_secret: undefined,
        totp_backup_codes: undefined,
        totp_enabled: Boolean(u.totp_enabled && u.totp_secret),
        totp_verified_at: u.totp_verified_at || null,
        totp_backup_count: Array.isArray(u.totp_backup_codes) ? u.totp_backup_codes.length : 0,
        position: (u.position && u.position.trim()) || details.position,
        groupName: u.department || details.groupName,
        ceremonialTeam: u.ceremonial_team || details.ceremonialTeam,
        isArgon2id: details.isArgon2id,
        profile_image: resolvedAvatar,
        resolvedAvatar,
      };
    });
    await store.refreshSystemSettingsFromMysql();
    res.render('setting', {
      currentDateThai: formatThaiDate(today, true, true),
      currentVersion: store.getLatestVersion(),
      users: enrichedUsers,
      responsible_persons: enrichedPersonsForSetting,
      rolePermissions: store.getRolePermissions(),
      permissionDefs: PERMISSION_DEFINITIONS,
      isMobile: isEffectiveMobile(req) || req.path.startsWith('/m_'),
      socialOAuthStatus: getSocialOAuthAdminStatus(req),
      canManageSocialLogin:
        hasPermission(actorRole, 'manage_users_permissions') ||
        hasPermission(actorRole, 'manage_system_settings'),
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  }
);

router.post(
  ['/setting', '/settings', '/m_setting', '/setting.php', '/m_setting.php'],
  requireAnyPermission('manage_users_permissions', 'manage_permissions'),
  profileImageUpload.single('profile_image'),
  optimizeUploadedImages('avatar'),
  async (req: Request, res: Response) => {
    const data = store.getData();
    const nowSQL = formatDateTimeSQL(getBangkokNow());
    const actor = res.locals.currentUser;
    const actorIsAdmin = actor?.role === 'admin';
    const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';

    if (req.body.save_permissions) {
      if (!hasPermission(actor?.role, 'manage_permissions')) {
        if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
        req.session.error = 'ไม่มีสิทธิ์แก้ไขตารางกำหนดสิทธิ์ตามบทบาท';
      } else {
        const currentPerms = store.getRolePermissions();
        const roles: UserRole[] = actorIsAdmin ? ['admin', 'editor', 'user'] : ['editor', 'user'];
        const draft: Partial<RolePermissionsMap> = actorIsAdmin ? {} : { admin: { ...currentPerms.admin } };
        for (const r of roles) {
          const record: Record<string, boolean> = {};
          for (const def of PERMISSION_DEFINITIONS) {
            const val = req.body[`perm_${r}_${def.key}`];
            const checked = Array.isArray(val) ? val[val.length - 1] : val;
            record[def.key] = checked === 'on' || checked === '1' || checked === 'true';
          }
          draft[r] = record as RolePermissionsMap[UserRole];
        }
        const normalized = normalizeRolePermissions(draft);
        store.updateRolePermissions(normalized);
        store.logAudit(
          actor?.username || 'admin',
          actorName,
          'UPDATE_PERMISSIONS',
          'system',
          null,
          actorIsAdmin
            ? 'อัปเดตตารางกำหนดสิทธิ์การใช้งานตามบทบาท (Admin / Editor / User)'
            : 'อัปเดตตารางกำหนดสิทธิ์การใช้งานตามบทบาท (Editor / User)'
        );
        req.session.success = 'บันทึกการกำหนดสิทธิ์การใช้งานระบบเรียบร้อยแล้ว';
        await store.flushMysqlAuxWrites();
      }
    } else if (req.body.reset_permissions) {
      if (!hasPermission(actor?.role, 'manage_permissions')) {
        if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
        req.session.error = 'ไม่มีสิทธิ์คืนค่าตารางกำหนดสิทธิ์ตามบทบาท';
      } else {
        const defaults = cloneDefaultRolePermissions();
        const nextPerms = actorIsAdmin
          ? defaults
          : normalizeRolePermissions({
              admin: { ...store.getRolePermissions().admin },
              editor: defaults.editor,
              user: defaults.user,
            });
        store.updateRolePermissions(nextPerms);
        store.logAudit(
          actor?.username || 'admin',
          actorName,
          'RESET_PERMISSIONS',
          'system',
          null,
          actorIsAdmin
            ? 'คืนค่าตารางกำหนดสิทธิ์การใช้งานระบบเป็นค่าเริ่มต้น'
            : 'คืนค่าตารางกำหนดสิทธิ์การใช้งานบทบาท Editor / User เป็นค่าเริ่มต้น'
        );
        req.session.success = 'คืนค่าสิทธิ์การใช้งานตามบทบาทเป็นค่าเริ่มต้นเรียบร้อยแล้ว';
        await store.flushMysqlAuxWrites();
      }
    } else if (req.body.add_user) {
      if (!hasPermission(actor?.role, 'manage_users_permissions')) {
        if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
        req.session.error = 'ไม่มีสิทธิ์เพิ่มบัญชีผู้ใช้งานในระบบ';
        const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_setting' : '/setting';
        res.redirect(appendDeviceQuery(req, target));
        return;
      }
      const username = String(req.body.username || '').trim();
      let firstName = String(req.body.first_name || '').trim();
      let lastName = String(req.body.last_name || '').trim();
      let email = String(req.body.email || '').trim();
      let position = String(req.body.position || '').trim();
      let department = String(req.body.department || '').trim();
      const ceremonialTeam = String(req.body.ceremonial_team || '').trim();
      const password = String(req.body.password || '');
      const confirmPassword = String(req.body.confirm_password || '');
      const role = (['admin', 'editor', 'user'].includes(req.body.role) ? req.body.role : 'user') as UserRole;
      const personId = req.body.person_id ? Number(req.body.person_id) : null;
      const linkedPerson = personId
        ? (data.responsible_persons || []).find((p) => Number(p.id) === personId && !p.is_transferred)
        : undefined;

      if (linkedPerson) {
        const parts = (linkedPerson.name || '').trim().split(/\s+/);
        if (!firstName && parts.length > 0) firstName = parts[0];
        if (!lastName && parts.length > 1) lastName = parts.slice(1).join(' ');
        if (!email && linkedPerson.email) email = linkedPerson.email.trim();
        if (!position && linkedPerson.position) position = linkedPerson.position.trim();
        if (!department && linkedPerson.group !== undefined && linkedPerson.group !== null) {
          const grp = (data.group_options || []).find((g) => Number(g.id) === Number(linkedPerson.group));
          if (grp) department = grp.name;
        }
      }

      if (!actorIsAdmin && role === 'admin') {
        if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
        req.session.error = 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถสร้างบัญชีผู้ดูแลระบบได้';
      } else if (!username || password.length < 6) {
        if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
        req.session.error = !username ? 'กรุณาระบุชื่อผู้ใช้งาน' : 'รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร';
      } else if (password !== confirmPassword) {
        if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
        req.session.error = 'รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน';
      } else if (data.users.some((u) => u.username === username)) {
        if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
        req.session.error = 'ชื่อผู้ใช้งานนี้มีอยู่ในระบบแล้ว';
      } else {
        let avatarUrl: string | null = null;
        if (req.file) {
          avatarUrl = getUploadUrl(toRelativeUploadPath(req.file.path));
        } else if (linkedPerson) {
          const lpResolved = resolvePersonProfileAvatar(linkedPerson, data.users || [], data.responsible_persons || []).avatar;
          avatarUrl = String(linkedPerson.profile_image || linkedPerson.avatar || lpResolved || '').trim() || null;
        }
        const reportCompactOnly =
          req.body.report_compact_only === '1' ||
          req.body.report_compact_only === 'on' ||
          req.body.report_compact_only === 'true';
        const newUser = {
          id: data.nextIds.users++,
          username,
          password: await hashPassword(password),
          first_name: firstName,
          last_name: lastName,
          email,
          position,
          department,
          ceremonial_team: ceremonialTeam,
          profile_image: avatarUrl,
          avatar: avatarUrl,
          person_id: personId,
          role,
          report_compact_only: reportCompactOnly,
          created_at: nowSQL,
        };
        data.users.push(newUser);
        await store.syncUserWrite(newUser, true);
        if (req.file && avatarUrl) {
          const matchedPerson = findMatchedPersonForUser(newUser, data.responsible_persons || []);
          const oldPersonImg = matchedPerson ? (matchedPerson.profile_image || matchedPerson.avatar || null) : null;
          if (matchedPerson) {
            matchedPerson.profile_image = avatarUrl;
            matchedPerson.avatar = avatarUrl;
            await store.syncPersonProfileWrite(matchedPerson, false);
          }
          if (oldPersonImg && oldPersonImg !== avatarUrl) {
            removeUnreferencedUploadFile(oldPersonImg, isAvatarFileStillReferenced(data.users, data.responsible_persons, oldPersonImg));
          }
        }
        store.logAudit(actor?.username || 'admin', actorName, 'CREATE_USER', 'user', newUser.id, `เพิ่มผู้ใช้งาน: ${username} (${role})`);
        req.session.success = 'เพิ่มผู้ใช้งานใหม่เรียบร้อยแล้ว';
      }
    } else if (req.body.edit_user) {
      if (!hasPermission(actor?.role, 'manage_users_permissions')) {
        if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
        req.session.error = 'ไม่มีสิทธิ์แก้ไขข้อมูลบัญชีผู้ใช้งานในระบบ';
        const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_setting' : '/setting';
        res.redirect(appendDeviceQuery(req, target));
        return;
      }
      const id = Number(req.body.id);
      const user = data.users.find((u) => u.id === id);
      if (user) {
        const nextRole = (['admin', 'editor', 'user'].includes(req.body.role) ? req.body.role : user.role) as UserRole;
        const adminTotal = data.users.filter((u) => u.role === 'admin').length;
        const newPw = String(req.body.new_password || '');
        const confirmNewPw = String(req.body.confirm_new_password || '');
        const clientIp = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
        if (!actorIsAdmin && (user.role === 'admin' || nextRole === 'admin')) {
          if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
          req.session.error = 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถแก้ไขหรือกำหนดสิทธิ์เป็นผู้ดูแลระบบได้';
        } else if (user.role === 'admin' && nextRole !== 'admin' && adminTotal <= 1) {
          if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
          req.session.error = 'ไม่สามารถลดสิทธิ์บัญชีผู้ดูแลระบบบัญชีสุดท้ายของระบบได้';
        } else if ((newPw || confirmNewPw) && newPw.length < 6) {
          if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
          void sendPasswordChangeStatusEmail({
            user,
            success: false,
            reason: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร',
            channel: 'การจัดการผู้ใช้งานโดยผู้ดูแลระบบ',
            ipAddress: clientIp,
          });
          req.session.error = 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร';
        } else if ((newPw || confirmNewPw) && newPw !== confirmNewPw) {
          if (req.file) removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
          void sendPasswordChangeStatusEmail({
            user,
            success: false,
            reason: 'รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน',
            channel: 'การจัดการผู้ใช้งานโดยผู้ดูแลระบบ',
            ipAddress: clientIp,
          });
          req.session.error = 'รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน';
        } else {
          const oldUserImg = user.profile_image || user.avatar || null;
          const prevPersonId = user.person_id ? Number(user.person_id) : null;
          const personId = req.body.person_id !== undefined ? (req.body.person_id ? Number(req.body.person_id) : null) : user.person_id;
          const linkedPerson = personId
            ? (data.responsible_persons || []).find((p) => Number(p.id) === Number(personId) && !p.is_transferred)
            : undefined;

          user.username = String(req.body.username || user.username).trim();
          user.first_name = String(req.body.first_name || user.first_name).trim();
          user.last_name = String(req.body.last_name || user.last_name).trim();
          user.email = String(req.body.email || user.email).trim();
          if (req.body.position !== undefined) {
            const posVal = String(req.body.position).trim();
            user.position = posVal === 'ไม่ระบุตำแหน่ง' ? '' : posVal;
          }
          if (linkedPerson && (!user.position || prevPersonId !== personId) && linkedPerson.position) {
            if (!user.position) user.position = linkedPerson.position.trim();
          }
          if (req.body.department !== undefined) {
            const deptVal = String(req.body.department).trim();
            user.department = deptVal === 'ไม่ระบุกลุ่ม / ฝ่าย' ? '' : deptVal;
          }
          if (linkedPerson && !user.department && linkedPerson.group !== undefined && linkedPerson.group !== null) {
            const grp = (data.group_options || []).find((g) => Number(g.id) === Number(linkedPerson.group));
            if (grp) user.department = grp.name;
          }
          if (req.body.ceremonial_team !== undefined) {
            const teamVal = String(req.body.ceremonial_team).trim();
            user.ceremonial_team = teamVal === 'ไม่มีชุดเวรพิธี' ? '' : teamVal;
          }
          user.person_id = personId;
          user.role = nextRole;
          user.report_compact_only =
            req.body.report_compact_only === '1' ||
            req.body.report_compact_only === 'on' ||
            req.body.report_compact_only === 'true';
          let avatarChanged = false;
          if (req.file) {
            const avatarUrl = getUploadUrl(toRelativeUploadPath(req.file.path));
            user.profile_image = avatarUrl;
            user.avatar = avatarUrl;
            avatarChanged = true;
          } else if (req.body.remove_profile_image === '1') {
            user.profile_image = null;
            user.avatar = null;
            avatarChanged = true;
          } else if (linkedPerson && (!user.profile_image || prevPersonId !== personId)) {
            const prevPerson = prevPersonId
              ? (data.responsible_persons || []).find((p) => Number(p.id) === Number(prevPersonId))
              : undefined;
            const prevPersonImg = prevPerson ? String(prevPerson.profile_image || prevPerson.avatar || '').trim() : '';
            const lpResolved = resolvePersonProfileAvatar(linkedPerson, data.users || [], data.responsible_persons || []).avatar;
            const lpImg = String(linkedPerson.profile_image || linkedPerson.avatar || lpResolved || '').trim();
            const canInheritFromNewPerson = !user.profile_image || (prevPersonId !== personId && prevPersonImg && user.profile_image === prevPersonImg);
            if (lpImg && canInheritFromNewPerson) {
              user.profile_image = lpImg;
              user.avatar = lpImg;
            }
          }
          if (newPw) {
            user.password = await hashPassword(newPw);
            user.remember_token = null;
            user.remember_token_expires = null;
          }
          await store.syncUserWrite(user, false);
          if (newPw) {
            void sendPasswordChangeStatusEmail({
              user,
              success: true,
              channel: 'การจัดการผู้ใช้งานโดยผู้ดูแลระบบ',
              ipAddress: clientIp,
            });
          }
          if (avatarChanged) {
            const matchedPerson = findMatchedPersonForUser(user, data.responsible_persons || []);
            const oldPersonImg = matchedPerson ? (matchedPerson.profile_image || matchedPerson.avatar || null) : null;
            if (matchedPerson) {
              matchedPerson.profile_image = user.profile_image || null;
              matchedPerson.avatar = user.profile_image || null;
              await store.syncPersonProfileWrite(matchedPerson, false);
            }
            if (oldUserImg && oldUserImg !== user.profile_image) {
              removeUnreferencedUploadFile(oldUserImg, isAvatarFileStillReferenced(data.users, data.responsible_persons, oldUserImg));
            }
            if (oldPersonImg && oldPersonImg !== user.profile_image && oldPersonImg !== oldUserImg) {
              removeUnreferencedUploadFile(oldPersonImg, isAvatarFileStillReferenced(data.users, data.responsible_persons, oldPersonImg));
            }
          }
          if (Number(user.id) === Number(req.session.user_id)) {
            req.session.username = user.username;
            req.session.role = user.role;
          }
          store.logAudit(actor?.username || 'admin', actorName, 'UPDATE_USER', 'user', id, `แก้ไขผู้ใช้งาน: ${user.username} (${user.role})`);
          req.session.success = 'อัปเดตข้อมูลผู้ใช้งานเรียบร้อยแล้ว';
        }
      } else if (req.file) {
        removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
      }
    } else if (req.file) {
      removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
    }
    const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_setting' : '/setting';
    res.redirect(appendDeviceQuery(req, target));
  }
);

router.post(
  '/api/users/:id/report-compact-only',
  requirePermission('manage_users_permissions'),
  async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const data = store.getData();
    const targetUser = (data.users || []).find((u) => Number(u.id) === id);
    if (!targetUser) {
      res.status(404).json({ ok: false, message: 'ไม่พบบัญชีผู้ใช้งาน' });
      return;
    }
    const actor = res.locals.currentUser;
    const actorIsAdmin = actor?.role === 'admin';
    if (!actorIsAdmin && targetUser.role === 'admin') {
      res.status(403).json({
        ok: false,
        message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถแก้ไขบัญชีผู้ดูแลระบบได้',
      });
      return;
    }
    const rawVal = req.body?.report_compact_only;
    const nextVal = rawVal === true || rawVal === '1' || rawVal === 'true' || rawVal === 'on';
    targetUser.report_compact_only = nextVal;
    store.syncUserWrite(targetUser, false);
    await store.flushMysqlAuxWrites();
    const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'UPDATE_USER_REPORT_MODE',
      'user',
      id,
      `ตั้งค่าเมนูพิมพ์รายงานของ ${targetUser.username}: ${nextVal ? 'เวอร์ชั่นย่อเท่านั้น' : 'ทุกรูปแบบ (A4 และเวอร์ชั่นย่อ)'}`
    );
    res.json({
      ok: true,
      id: targetUser.id,
      report_compact_only: nextVal,
      message: nextVal
        ? `ตั้งค่าให้ ${targetUser.username} แสดงรายงานเฉพาะเวอร์ชั่นย่อเท่านั้นแล้ว`
        : `ตั้งค่าให้ ${targetUser.username} แสดงรายงานได้ทุกรูปแบบแล้ว`,
    });
  }
);

router.post(
  '/api/users/:id/totp-reset',
  requirePermission('manage_users_totp'),
  async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const data = store.getData();
    const targetUser = (data.users || []).find((u) => Number(u.id) === id);
    if (!targetUser) {
      res.status(404).json({ ok: false, message: 'ไม่พบบัญชีผู้ใช้งาน' });
      return;
    }
    const actor = res.locals.currentUser;
    const actorIsAdmin = actor?.role === 'admin';
    if (!actorIsAdmin && targetUser.role === 'admin') {
      res.status(403).json({
        ok: false,
        message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถรีเซ็ต 2FA ของบัญชีผู้ดูแลระบบได้',
      });
      return;
    }

    targetUser.totp_enabled = false;
    targetUser.totp_secret = null;
    targetUser.totp_verified_at = null;
    targetUser.totp_backup_codes = null;
    targetUser.totp_last_used_step = null;
    targetUser.remember_token = null;
    targetUser.remember_token_expires = null;

    await store.syncUserWrite(targetUser, false);
    await store.flushMysqlAuxWrites();

    const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'ADMIN_RESET_USER_2FA',
      'user',
      id,
      `สั่งปิด/รีเซ็ต Google Authenticator (2FA) ของบัญชี ${targetUser.username}`
    );

    res.json({
      ok: true,
      id: targetUser.id,
      totp_enabled: false,
      message: `ปิดและรีเซ็ต Google Authenticator ของ ${targetUser.username} เรียบร้อยแล้ว`,
    });
  }
);

function buildSystemSettingsViewModel(req: Request) {
  const sys = store.getSystemSettings();
  const eff = store.getEffectiveEnvConfig();
  const brand = store.getResolvedBranding();
  const mysqlStatus = store.getMysqlStatus();
  const gcalStatus = getGoogleCalendarSyncStatus();
  const lineStatus = getLineConfigStatus();
  const pushStats = getPushStats();
  const smtpStatus = getSmtpConfigStatus();

  const pickSource = (dbVal: string, envKey: string): 'mysql' | 'env' | 'none' => {
    if (envKey.startsWith('MYSQL_') && String(process.env[envKey] || '').trim()) return 'env';
    if (String(dbVal || '').trim()) return 'mysql';
    if (String(process.env[envKey] || '').trim()) return 'env';
    return 'none';
  };

  return {
    brandingForm: {
      site_logo: sys.site_logo || '/images/logo.webp',
      site_title: sys.site_title || 'ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)',
      site_subtitle: sys.site_subtitle || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
      site_short_subtitle: sys.site_short_subtitle || 'สนง.ปภ.จังหวัดระยอง',
      footer_text: sys.footer_text || brand.footerText,
      session_idle_timeout_minutes: sys.session_idle_timeout_minutes !== undefined ? sys.session_idle_timeout_minutes : 120,
      cache_consent_text: sys.cache_consent_text || 'เว็บไซต์นี้มีการจัดเก็บแคชและคุกกี้เพื่อเพิ่มประสิทธิภาพการใช้งานและความรวดเร็วในการแสดงผล คุณสามารถเลือกกด ยอมรับ เพื่อเปิดใช้งานแคช หรือ ไม่ยอมรับ เพื่อปิดการจัดเก็บแคชได้',
      updated_at: sys.updated_at || '',
    },
    envForm: {
      google_calendar_id: sys.google_calendar_id || '',
      google_client_id: sys.google_client_id || '',
      google_drive_folder_id: sys.google_drive_folder_id || '',
      mysql_host: sys.mysql_host || '',
      mysql_port: sys.mysql_port || '3306',
      mysql_database: sys.mysql_database || '',
      mysql_user: sys.mysql_user || '',
      line_target_id: sys.line_target_id || '',
      vapid_public_key: sys.vapid_public_key || '',
      vapid_subject: sys.vapid_subject || '',
      smtp_host: sys.smtp_host || '',
      smtp_port: sys.smtp_port || '587',
      smtp_secure: sys.smtp_secure || 'auto',
      smtp_user: sys.smtp_user || '',
      smtp_from_name: sys.smtp_from_name || '',
      smtp_from_email: sys.smtp_from_email || '',
    },
    secretsState: {
      google_client_secret: {
        hasValue: Boolean(eff.googleClientSecret),
        source: pickSource(sys.google_client_secret, 'GOOGLE_CLIENT_SECRET'),
      },
      google_refresh_token: {
        hasValue: Boolean(eff.googleRefreshToken),
        source: pickSource(sys.google_refresh_token, 'GOOGLE_REFRESH_TOKEN'),
      },
      google_drive_refresh_token: {
        hasValue: Boolean(
          String(sys.google_drive_refresh_token || '').trim() ||
            String(process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim()
        ),
        source: pickSource(sys.google_drive_refresh_token || '', 'GOOGLE_DRIVE_REFRESH_TOKEN'),
      },
      mysql_password: {
        hasValue: Boolean(eff.mysqlPassword),
        source: pickSource(sys.mysql_password, 'MYSQL_PASSWORD'),
      },
      line_channel_access_token: {
        hasValue: Boolean(eff.lineChannelAccessToken),
        source: pickSource(sys.line_channel_access_token, 'LINE_CHANNEL_ACCESS_TOKEN'),
      },
      line_channel_secret: {
        hasValue: Boolean(eff.lineChannelSecret),
        source: pickSource(sys.line_channel_secret, 'LINE_CHANNEL_SECRET'),
      },
      vapid_private_key: {
        hasValue: Boolean(eff.vapidPrivateKey),
        source: pickSource(sys.vapid_private_key, 'VAPID_PRIVATE_KEY'),
      },
      smtp_password: {
        hasValue: Boolean(eff.smtpPassword),
        source: pickSource(sys.smtp_password, 'SMTP_PASSWORD'),
      },
    },
    fieldSources: {
      google_calendar_id: pickSource(sys.google_calendar_id, 'GOOGLE_CALENDAR_ID'),
      google_client_id: pickSource(sys.google_client_id, 'GOOGLE_CLIENT_ID'),
      google_drive_folder_id: pickSource(sys.google_drive_folder_id || '', 'GOOGLE_DRIVE_FOLDER_ID'),
      mysql_host: pickSource(sys.mysql_host, 'MYSQL_HOST'),
      mysql_port: pickSource(sys.mysql_port, 'MYSQL_PORT'),
      mysql_database: pickSource(sys.mysql_database, 'MYSQL_DATABASE'),
      mysql_user: pickSource(sys.mysql_user, 'MYSQL_USER'),
      line_target_id: pickSource(sys.line_target_id, 'LINE_TARGET_ID'),
      vapid_public_key: pickSource(sys.vapid_public_key, 'VAPID_PUBLIC_KEY'),
      vapid_subject: pickSource(sys.vapid_subject, 'VAPID_SUBJECT'),
      smtp_host: pickSource(sys.smtp_host, 'SMTP_HOST'),
      smtp_port: pickSource(sys.smtp_port, 'SMTP_PORT'),
      smtp_secure: pickSource(sys.smtp_secure, 'SMTP_SECURE'),
      smtp_user: pickSource(sys.smtp_user, 'SMTP_USER'),
      smtp_from_name: pickSource(sys.smtp_from_name, 'SMTP_FROM_NAME'),
      smtp_from_email: pickSource(sys.smtp_from_email, 'SMTP_FROM_EMAIL'),
    },
    mysqlStatus,
    gcalStatus,
    lineStatus,
    pushStats,
    smtpStatus,
    brand,
    legalDocs: store.getLegalDocuments(),
    driveConfigSummary: getDriveConfigSummary(),
    canBackupSystem: hasPermission(req?.session?.role, 'backup_system'),
    cacheConsentStats: store.getCacheConsentStats(),
    cacheConsentRecords: store.getCacheConsentRecords(20),
    fail2banPayload: getFail2BanDashboardPayload(req ? getNormalizedClientIp(req) : ''),
    totpPayload: {
      config: getTotpSystemConfig(),
      stats: getTotpAdoptionStats(),
    },
  };
}

// System Settings (Desktop)
router.get(
  ['/system-settings', '/system_settings', '/system_setting'],
  requirePermission('page_system_settings'),
  requireAnyPermission('manage_system_settings', 'manage_legal_documents', 'manage_fail2ban', 'manage_system_totp'),
  (req: Request, res: Response) => {
    if (redirectIfWrongDevice(req, res, 'desktop', '/m_system_settings')) return;
    const startMs = Date.now();
    const today = formatYMD(getBangkokNow());
    const vm = buildSystemSettingsViewModel(req);
    res.render('system_settings', {
      currentDateThai: formatThaiDate(today, true, true),
      currentVersion: store.getLatestVersion(),
      ...vm,
      isMobile: false,
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  }
);

// System Settings (Mobile)
router.get(
  ['/m_system_settings', '/m_system_setting'],
  requirePermission('page_system_settings'),
  requireAnyPermission('manage_system_settings', 'manage_legal_documents', 'manage_fail2ban', 'manage_system_totp'),
  (req: Request, res: Response) => {
    if (redirectIfWrongDevice(req, res, 'mobile', '/system-settings')) return;
    const startMs = Date.now();
    const today = formatYMD(getBangkokNow());
    const vm = buildSystemSettingsViewModel(req);
    res.render('system_settings', {
      currentDateThai: formatThaiDate(today, true, true),
      currentVersion: store.getLatestVersion(),
      ...vm,
      isMobile: true,
      generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    });
  }
);

router.post(
  ['/system-settings', '/system_settings', '/system_setting', '/m_system_settings', '/m_system_setting'],
  requirePermission('manage_system_settings'),
  (req: Request, res: Response, next) => {
    siteLogoUpload.single('site_logo')(req, res, async (err: unknown) => {
      if (err) {
        req.session.error = err instanceof Error ? err.message : 'อัปโหลดโลโก้ไม่สำเร็จ';
        const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_system_settings' : '/system-settings';
        res.redirect(appendDeviceQuery(req, target));
        return;
      }
      if (req.file) {
        await convertMulterFileToWebp(req.file, 'branding');
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
    const current = store.getSystemSettings();
    const target = isEffectiveMobile(req) || req.path.startsWith('/m_') ? '/m_system_settings' : '/system-settings';

    if (String(req.body.action || '') === 'import_env') {
      const envPatch = {
        google_calendar_id: current.google_calendar_id || String(process.env.GOOGLE_CALENDAR_ID || '').trim(),
        google_client_id: current.google_client_id || String(process.env.GOOGLE_CLIENT_ID || '').trim(),
        google_client_secret: current.google_client_secret || String(process.env.GOOGLE_CLIENT_SECRET || '').trim(),
        google_refresh_token: current.google_refresh_token || String(process.env.GOOGLE_REFRESH_TOKEN || '').trim(),
        google_drive_refresh_token:
          current.google_drive_refresh_token || String(process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim(),
        google_drive_folder_id:
          current.google_drive_folder_id || String(process.env.GOOGLE_DRIVE_FOLDER_ID || '').trim(),
        mysql_host: current.mysql_host || String(process.env.MYSQL_HOST || '').trim(),
        mysql_port: current.mysql_port || String(process.env.MYSQL_PORT || '3306').trim(),
        mysql_database: current.mysql_database || String(process.env.MYSQL_DATABASE || '').trim(),
        mysql_user: current.mysql_user || String(process.env.MYSQL_USER || '').trim(),
        mysql_password: current.mysql_password || String(process.env.MYSQL_PASSWORD || ''),
        line_target_id: current.line_target_id || String(process.env.LINE_TARGET_ID || '').trim(),
        line_channel_access_token: current.line_channel_access_token || String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim(),
        line_channel_secret: current.line_channel_secret || String(process.env.LINE_CHANNEL_SECRET || '').trim(),
        vapid_public_key: current.vapid_public_key || String(process.env.VAPID_PUBLIC_KEY || '').trim(),
        vapid_private_key: current.vapid_private_key || String(process.env.VAPID_PRIVATE_KEY || '').trim(),
        vapid_subject: current.vapid_subject || String(process.env.VAPID_SUBJECT || '').trim(),
        smtp_host: current.smtp_host || String(process.env.SMTP_HOST || '').trim(),
        smtp_port: current.smtp_port || String(process.env.SMTP_PORT || '587').trim(),
        smtp_secure: current.smtp_secure || String(process.env.SMTP_SECURE || 'auto').trim(),
        smtp_user: current.smtp_user || String(process.env.SMTP_USER || '').trim(),
        smtp_password: current.smtp_password || String(process.env.SMTP_PASSWORD || ''),
        smtp_from_name: current.smtp_from_name || String(process.env.SMTP_FROM_NAME || '').trim(),
        smtp_from_email: current.smtp_from_email || String(process.env.SMTP_FROM_EMAIL || '').trim(),
      };
      store.updateSystemSettings(envPatch);
      resetWorkingMysqlHost();
      clearGoogleCalendarCaches();
      clearGoogleDriveCaches();
      resetVapidConfigCache();
      await store.flushMysqlAuxWrites();
      store.logAudit(actor?.username || 'admin', actorName, 'IMPORT_ENV_SETTINGS', 'system', null, 'นำเข้าค่าตั้งค่าจาก .env ลงฐานข้อมูล MySQL');
      req.session.success = 'นำเข้าค่าที่ยังว่างจากไฟล์ .env ลงในฐานข้อมูลเรียบร้อยแล้ว';
      res.redirect(appendDeviceQuery(req, target));
      return;
    }

    const prevLogo = String(current.site_logo || '').trim();
    let nextLogo = prevLogo || '/images/logo.webp';
    if (String(req.body.reset_logo || '') === '1') {
      if (req.file) {
        removeUnreferencedUploadFile(toRelativeUploadPath(req.file.path), false);
      }
      if (prevLogo.startsWith('/uploads/branding/')) {
        removeUnreferencedUploadFile(prevLogo, false);
      }
      nextLogo = '/images/logo.webp';
    } else if (req.file) {
      nextLogo = getUploadUrl(toRelativeUploadPath(req.file.path));
      if (prevLogo.startsWith('/uploads/branding/') && prevLogo !== nextLogo) {
        removeUnreferencedUploadFile(prevLogo, false);
      }
    }

    const resolveSecretField = (fieldKey: keyof typeof current, clearKey: string, stripNewlines = false): string => {
      if (String(req.body[clearKey] || '') === '1') {
        return '';
      }
      const rawVal = String(req.body[fieldKey] || '');
      const cleaned = stripNewlines ? rawVal.trim().replace(/[\r\n]+/g, '') : rawVal.trim();
      if (cleaned) return cleaned;
      return String(current[fieldKey] || '');
    };

    const portNum = Number(String(req.body.mysql_port || '').trim() || '3306');
    const cleanPort = Number.isFinite(portNum) && portNum > 0 && portNum <= 65535 ? String(Math.floor(portNum)) : '3306';
    const smtpPortNum = Number(String(req.body.smtp_port || '').trim() || '587');
    const cleanSmtpPort =
      Number.isFinite(smtpPortNum) && smtpPortNum > 0 && smtpPortNum <= 65535
        ? String(Math.floor(smtpPortNum))
        : '587';
    const rawSmtpSecure = String(req.body.smtp_secure || '').trim().toLowerCase();
    const cleanSmtpSecure = ['auto', 'ssl', 'tls', 'none'].includes(rawSmtpSecure) ? rawSmtpSecure : 'auto';

    const rawDriveFolderId = String(req.body.google_drive_folder_id || '').trim();
    if (rawDriveFolderId && !isValidDriveId(rawDriveFolderId)) {
      req.session.error = 'รูปแบบ Google Drive Folder ID ปลายทางไม่ถูกต้อง';
      res.redirect(appendDeviceQuery(req, target));
      return;
    }

    const idleTimeoutNum = Number(String(req.body.session_idle_timeout_minutes || '').trim() || '120');
    const cleanIdleTimeout = Number.isFinite(idleTimeoutNum) && idleTimeoutNum >= 0 ? Math.floor(idleTimeoutNum) : 120;

    store.updateSystemSettings({
      site_logo: nextLogo,
      site_title: String(req.body.site_title || '').trim() || 'ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)',
      site_subtitle: String(req.body.site_subtitle || '').trim() || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
      site_short_subtitle: String(req.body.site_short_subtitle || '').trim() || 'สนง.ปภ.จังหวัดระยอง',
      footer_text: String(req.body.footer_text || '').trim() || '© {YEAR} สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
      cache_consent_text: String(req.body.cache_consent_text || '').trim() || 'เว็บไซต์นี้มีการจัดเก็บแคชและคุกกี้เพื่อเพิ่มประสิทธิภาพการใช้งานและความรวดเร็วในการแสดงผล คุณสามารถเลือกกด ยอมรับ เพื่อเปิดใช้งานแคช หรือ ไม่ยอมรับ เพื่อปิดการจัดเก็บแคชได้',
      google_calendar_id: String(req.body.google_calendar_id || '').trim(),
      google_client_id: String(req.body.google_client_id || '').trim().replace(/[\r\n]+/g, ''),
      google_client_secret: resolveSecretField('google_client_secret', 'clear_google_client_secret', true),
      google_refresh_token: resolveSecretField('google_refresh_token', 'clear_google_refresh_token', true),
      google_drive_refresh_token: resolveSecretField(
        'google_drive_refresh_token',
        'clear_google_drive_refresh_token',
        true
      ),
      google_drive_folder_id: rawDriveFolderId,
      mysql_host: String(req.body.mysql_host || '').trim(),
      mysql_port: cleanPort,
      mysql_database: String(req.body.mysql_database || '').trim(),
      mysql_user: String(req.body.mysql_user || '').trim(),
      mysql_password: resolveSecretField('mysql_password', 'clear_mysql_password', false),
      line_target_id: String(req.body.line_target_id || '').trim(),
      line_channel_access_token: resolveSecretField('line_channel_access_token', 'clear_line_channel_access_token', true),
      line_channel_secret: resolveSecretField('line_channel_secret', 'clear_line_channel_secret', true),
      vapid_public_key: String(req.body.vapid_public_key || '').trim(),
      vapid_private_key: resolveSecretField('vapid_private_key', 'clear_vapid_private_key', true),
      vapid_subject: String(req.body.vapid_subject || '').trim(),
      smtp_host: String(req.body.smtp_host || '').trim(),
      smtp_port: cleanSmtpPort,
      smtp_secure: cleanSmtpSecure,
      smtp_user: String(req.body.smtp_user || '').trim(),
      smtp_password: resolveSecretField('smtp_password', 'clear_smtp_password', false),
      smtp_from_name: String(req.body.smtp_from_name || '').trim(),
      smtp_from_email: String(req.body.smtp_from_email || '').trim(),
      session_idle_timeout_minutes: cleanIdleTimeout,
    });

    resetWorkingMysqlHost();
    clearGoogleCalendarCaches();
    clearGoogleDriveCaches();
    resetVapidConfigCache();
    await store.flushMysqlAuxWrites();

    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'UPDATE_SYSTEM_SETTINGS',
      'system',
      null,
      `อัปเดตการตั้งค่าระบบ (แบรนด์ & MySQL/.env${req.file ? ' + อัปโหลดโลโก้ใหม่' : ''})`
    );

    req.session.success = 'บันทึกข้อมูลเรียบร้อยแล้ว';
    res.redirect(appendDeviceQuery(req, target));
  }
);

router.post('/api/settings/test-mysql', requirePermission('manage_system_settings'), async (req: Request, res: Response) => {
  const clearPw = String(req.body?.clear_mysql_password || '') === '1';
  const submittedPw = String(req.body?.mysql_password || '');
  const eff = store.getEffectiveEnvConfig();
  const effPw = clearPw ? '' : (submittedPw || eff.mysqlPassword);
  const result = await testMysqlConnection({
    host: String(req.body?.mysql_host || '').trim() || eff.mysqlHost,
    port: String(req.body?.mysql_port || '').trim() || eff.mysqlPort || '3306',
    database: String(req.body?.mysql_database || '').trim() || eff.mysqlDatabase,
    user: String(req.body?.mysql_user || '').trim() || eff.mysqlUser,
    password: effPw,
  });
  res.json(result);
});

router.post('/api/settings/test-gcal', requirePermission('manage_system_settings'), async (_req: Request, res: Response) => {
  const result = await testGoogleCalendarApiConnection();
  res.json(result);
});

router.post('/api/settings/generate-vapid', requirePermission('manage_system_settings'), (_req: Request, res: Response) => {
  const keys = generateNewVapidKeysPair();
  res.json({ ok: true, publicKey: keys.publicKey, privateKey: keys.privateKey });
});

router.post('/api/settings/test-smtp', requirePermission('manage_system_settings'), async (req: Request, res: Response) => {
  const clearPw = String(req.body?.clear_smtp_password || '') === '1';
  const submittedPw = String(req.body?.smtp_password || '');
  const effPw = clearPw ? '' : (submittedPw || store.getEffectiveEnvConfig().smtpPassword);
  const rawSecure = String(req.body?.smtp_secure || '').trim().toLowerCase();
  const secureMode =
    rawSecure === 'ssl' || rawSecure === 'tls' || rawSecure === 'none' || rawSecure === 'auto'
      ? rawSecure
      : undefined;
  const rawPort = Number(String(req.body?.smtp_port || '').trim());
  const result = await testSmtpConnection({
    host: req.body?.smtp_host !== undefined ? String(req.body.smtp_host).trim() : undefined,
    port: Number.isFinite(rawPort) && rawPort > 0 ? rawPort : undefined,
    secureMode,
    user: req.body?.smtp_user !== undefined ? String(req.body.smtp_user).trim() : undefined,
    password: effPw,
    fromName: req.body?.smtp_from_name !== undefined ? String(req.body.smtp_from_name).trim() : undefined,
    fromEmail: req.body?.smtp_from_email !== undefined ? String(req.body.smtp_from_email).trim() : undefined,
    testRecipient: String(req.body?.test_recipient || '').trim(),
  });
  res.json(result);
});

router.post('/api/settings/legal', requirePermission('manage_legal_documents'), async (req: Request, res: Response) => {
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() || actor.username : 'admin';
  const rawType = String(req.body?.type || '').trim().toLowerCase();
  if (rawType !== 'privacy' && rawType !== 'terms' && rawType !== 'cookie') {
    res.status(400).json({ ok: false, message: 'ประเภทเอกสารไม่ถูกต้อง (ต้องเป็น privacy, terms หรือ cookie)' });
    return;
  }
  const docType: LegalDocumentType = rawType as LegalDocumentType;

  const rawSections = Array.isArray(req.body?.sections) ? req.body.sections : [];
  const sections: LegalDocumentSection[] = rawSections
    .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s: Record<string, unknown>, idx: number) => ({
      id: String(s.id || `section-${idx + 1}`).trim(),
      heading: String(s.heading || '').trim(),
      content: String(s.content || '').trim(),
    }))
    .filter((s: LegalDocumentSection) => s.heading || s.content);

  if (sections.length === 0) {
    res.status(400).json({ ok: false, message: 'กรุณาระบุหัวข้อเนื้อหาอย่างน้อย 1 หมวด' });
    return;
  }

  const saved = await store.saveLegalDocumentImmediate(
    docType,
    {
      title: String(req.body?.title || '').trim(),
      subtitle: String(req.body?.subtitle || '').trim(),
      version: String(req.body?.version || '').trim(),
      effective_date: String(req.body?.effective_date || '').trim(),
      summary: String(req.body?.summary || '').trim(),
      contact_org: String(req.body?.contact_org || '').trim(),
      contact_email: String(req.body?.contact_email || '').trim(),
      contact_phone: String(req.body?.contact_phone || '').trim(),
      contact_address: String(req.body?.contact_address || '').trim(),
      sections,
    },
    actorName
  );

  const docTypeNameThai = docType === 'privacy'
    ? 'นโยบายคุ้มครองข้อมูลส่วนบุคคล'
    : docType === 'cookie'
    ? 'ประกาศการใช้คุกกี้'
    : 'ข้อกำหนดการใช้งาน';

  if (saved.mysqlConfigured && !saved.mysqlSaved) {
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'UPDATE_LEGAL_DOCUMENT',
      'legal_documents',
      null,
      `แก้ไขเอกสารสาธารณะไม่สำเร็จ: ${docTypeNameThai} (MySQL Error: ${saved.mysqlError || 'ไม่สามารถเชื่อมต่อได้'})`
    );
    res.status(503).json({
      ok: false,
      mysqlSaved: false,
      mysqlConfigured: true,
      mysqlError: saved.mysqlError || null,
      message: `บันทึกข้อมูลลงฐานข้อมูล MySQL ไม่สำเร็จ: ${saved.mysqlError || 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้'}`,
    });
    return;
  }

  store.logAudit(
    actor?.username || 'admin',
    actorName,
    'UPDATE_LEGAL_DOCUMENT',
    'legal_documents',
    null,
    `แก้ไขเอกสารสาธารณะ: ${docTypeNameThai} (${sections.length} หมวด${saved.mysqlSaved ? ' · บันทึก MySQL แล้ว' : ' · โหมดสำรองในเครื่อง'})`
  );

  res.json({
    ok: true,
    document: saved.document,
    mysqlSaved: saved.mysqlSaved,
    mysqlConfigured: saved.mysqlConfigured,
    mysqlError: saved.mysqlError || null,
    message: saved.mysqlSaved
      ? 'บันทึกข้อมูลลงฐานข้อมูล MySQL เรียบร้อยแล้ว'
      : 'บันทึกข้อมูลเรียบร้อยแล้ว (โหมดสำรองในเครื่อง)',
  });
});

router.post('/api/settings/legal/reset', requirePermission('manage_legal_documents'), async (req: Request, res: Response) => {
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() || actor.username : 'admin';
  const rawType = String(req.body?.type || 'all').trim().toLowerCase();
  const target: LegalDocumentType | 'all' =
    rawType === 'privacy' || rawType === 'terms' || rawType === 'cookie' ? rawType : 'all';

  const result = await store.resetLegalDocumentToDefaultsImmediate(target, actorName);
  if (result.mysqlConfigured && !result.mysqlSaved) {
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'RESET_LEGAL_DOCUMENT',
      'legal_documents',
      null,
      `รีเซ็ตเอกสารสาธารณะไม่สำเร็จ: ${target} (MySQL Error: ${result.mysqlError || 'ไม่สามารถเชื่อมต่อได้'})`
    );
    res.status(503).json({
      ok: false,
      mysqlSaved: false,
      mysqlConfigured: true,
      mysqlError: result.mysqlError || null,
      message: `รีเซ็ตข้อมูลลงฐานข้อมูล MySQL ไม่สำเร็จ: ${result.mysqlError || 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้'}`,
    });
    return;
  }

  store.logAudit(
    actor?.username || 'admin',
    actorName,
    'RESET_LEGAL_DOCUMENT',
    'legal_documents',
    null,
    `สร้างข้อความเริ่มต้นอัตโนมัติสำหรับ ${target === 'all' ? 'Privacy Policy, Terms of Service และ Cookie Policy' : target}${result.mysqlSaved ? ' · บันทึก MySQL แล้ว' : ' · โหมดสำรองในเครื่อง'}`
  );

  res.json({
    ok: true,
    documents: result.documents,
    mysqlSaved: result.mysqlSaved,
    mysqlConfigured: result.mysqlConfigured,
    mysqlError: result.mysqlError || null,
    message: result.mysqlSaved
      ? 'สร้างข้อมูลเริ่มต้นอัตโนมัติและบันทึกลงฐานข้อมูล MySQL เรียบร้อยแล้ว'
      : 'สร้างข้อมูลเริ่มต้นอัตโนมัติเรียบร้อยแล้ว (โหมดสำรองในเครื่อง)',
  });
});

function normalizeOptionText(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

interface DuplicateOptionItemInfo {
  id: number;
  name: string;
  usageCount: number;
  isPrimary: boolean;
}

interface DuplicateOptionGroup {
  normalized: string;
  displayName: string;
  keepId: number;
  items: DuplicateOptionItemInfo[];
  extraIds: number[];
}

interface DuplicateOptionAnalysis {
  total: number;
  duplicateGroupCount: number;
  duplicateExtraCount: number;
  duplicateTotalItemsCount: number;
  groups: DuplicateOptionGroup[];
  byId: Record<number, { groupSize: number; isPrimary: boolean; keepId: number }>;
  usageById: Record<number, number>;
}

function analyzeOptionDuplicates(
  items: Array<{ id: number; name: string }>,
  usageByExactName: Record<string, number>
): DuplicateOptionAnalysis {
  const buckets = new Map<string, Array<{ id: number; name: string }>>();
  const usageById: Record<number, number> = {};

  for (const item of items) {
    const exact = String(item.name || '').trim();
    usageById[item.id] = Number(usageByExactName[exact] || usageByExactName[item.name] || 0);
    const key = normalizeOptionText(item.name);
    if (!key) continue;
    const list = buckets.get(key) || [];
    list.push(item);
    buckets.set(key, list);
  }

  const groups: DuplicateOptionGroup[] = [];
  const byId: Record<number, { groupSize: number; isPrimary: boolean; keepId: number }> = {};
  let duplicateExtraCount = 0;
  let duplicateTotalItemsCount = 0;

  for (const [normalized, bucket] of buckets.entries()) {
    if (bucket.length <= 1) continue;
    // Prefer keeping the item with highest event usage, tie-broken by lowest ID
    const sorted = [...bucket].sort((a, b) => {
      const usageDiff = (usageById[b.id] || 0) - (usageById[a.id] || 0);
      if (usageDiff !== 0) return usageDiff;
      return a.id - b.id;
    });
    const keepId = sorted[0].id;
    const mappedItems: DuplicateOptionItemInfo[] = sorted.map((it) => ({
      id: it.id,
      name: it.name,
      usageCount: usageById[it.id] || 0,
      isPrimary: it.id === keepId,
    }));
    const extraIds = sorted.slice(1).map((it) => it.id);
    for (const it of mappedItems) {
      byId[it.id] = {
        groupSize: mappedItems.length,
        isPrimary: it.isPrimary,
        keepId,
      };
    }
    duplicateExtraCount += extraIds.length;
    duplicateTotalItemsCount += mappedItems.length;
    groups.push({
      normalized,
      displayName: sorted[0].name.trim().replace(/\s+/g, ' '),
      keepId,
      items: mappedItems,
      extraIds,
    });
  }

  return {
    total: items.length,
    duplicateGroupCount: groups.length,
    duplicateExtraCount,
    duplicateTotalItemsCount,
    groups,
    byId,
    usageById,
  };
}

function buildEventFieldUsageMap(events: Array<{ department?: string | null; chairman?: string | null }>, field: 'department' | 'chairman'): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const ev of events) {
    const val = String(ev[field] || '').trim();
    if (val) counts[val] = (counts[val] || 0) + 1;
  }
  return counts;
}

function parseDuplicateDeleteIds(rawIds: unknown): number[] {
  const arr = Array.isArray(rawIds)
    ? rawIds
    : typeof rawIds === 'string' && rawIds.trim()
      ? rawIds.split(',')
      : [];
  const unique = new Set<number>();
  for (const raw of arr) {
    const n = Number(String(raw).trim());
    if (Number.isInteger(n) && n > 0) unique.add(n);
  }
  return [...unique];
}

// Chairman CRUD
router.get(['/chairman', '/chairman.php'], requirePermission('page_chairman'), (req: Request, res: Response) => {
  const startMs = Date.now();
  const data = store.getData();
  const today = formatYMD(getBangkokNow());
  const searchQuery = String(req.query.search || '').trim();
  const showDuplicatesOnly = String(req.query.dup || '') === '1';

  const usageByExactName = buildEventFieldUsageMap((data.events || []).filter((e) => !e.is_deleted), 'chairman');
  const dupAnalysis = analyzeOptionDuplicates(data.chairman_options || [], usageByExactName);

  let filtered = data.chairman_options || [];
  if (searchQuery) {
    const qLower = searchQuery.toLowerCase();
    filtered = filtered.filter((c) => c.name.toLowerCase().includes(qLower));
  }
  if (showDuplicatesOnly) {
    filtered = filtered.filter((c) => Boolean(dupAnalysis.byId[c.id]));
  }

  res.render('chairman', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    totalChairmans: (data.chairman_options || []).length,
    searchQuery,
    showDuplicatesOnly,
    chairmanList: filtered,
    allChairmans: (data.chairman_options || []).map((c) => ({ id: c.id, name: c.name })),
    duplicateSummary: dupAnalysis,
    actionMessage: res.locals.flashSuccess || res.locals.flashError || null,
    actionType: res.locals.flashError ? 'error' : 'success',
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/chairman', '/chairman.php'], requirePermission('page_chairman'), async (req: Request, res: Response) => {
  const data = store.getData();
  const action = String(req.body.action || '');
  const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
  const id = Number(req.body.id);
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
  const wantsJson =
    String(req.headers.accept || '').includes('application/json') ||
    req.headers['x-requested-with'] === 'XMLHttpRequest' ||
    req.is('application/json');

  if (action === 'check_duplicates') {
    const usageByExactName = buildEventFieldUsageMap((data.events || []).filter((e) => !e.is_deleted), 'chairman');
    const dupAnalysis = analyzeOptionDuplicates(data.chairman_options || [], usageByExactName);
    res.json({
      success: true,
      total: dupAnalysis.total,
      duplicateGroupCount: dupAnalysis.duplicateGroupCount,
      duplicateExtraCount: dupAnalysis.duplicateExtraCount,
      duplicateTotalItemsCount: dupAnalysis.duplicateTotalItemsCount,
      groups: dupAnalysis.groups,
    });
    return;
  }

  if (!hasPermission(actor?.role, 'manage_master_options')) {
    const errMsg = 'ไม่มีสิทธิ์เพิ่ม แก้ไข หรือลบรายชื่อประธานในระบบ';
    if (wantsJson) {
      res.status(403).json({ success: false, message: errMsg });
      return;
    }
    req.session.error = errMsg;
    res.redirect('/chairman');
    return;
  }

  if (action === 'delete_duplicates') {
    const usageByExactName = buildEventFieldUsageMap((data.events || []).filter((e) => !e.is_deleted), 'chairman');
    const dupAnalysis = analyzeOptionDuplicates(data.chairman_options || [], usageByExactName);
    if (dupAnalysis.duplicateExtraCount === 0) {
      const msg = 'ไม่พบรายชื่อประธานที่ซ้ำกันในระบบ';
      if (wantsJson) {
        res.json({ success: true, deletedCount: 0, message: msg });
        return;
      }
      req.session.success = msg;
      res.redirect('/chairman');
      return;
    }

    const mode = String(req.body.mode || 'auto');
    const requestedIds = parseDuplicateDeleteIds(req.body.ids ?? req.body['ids[]']);
    const allowedExtraIds = new Set<number>(dupAnalysis.groups.flatMap((g) => g.extraIds));
    const allDupIds = new Set<number>(Object.keys(dupAnalysis.byId).map(Number));

    let idsToDelete: number[] = [];
    if (mode === 'selected' && requestedIds.length > 0) {
      // Ensure at least 1 item remains in every affected duplicate group
      const requestedSet = new Set(requestedIds.filter((x) => allDupIds.has(x)));
      for (const g of dupAnalysis.groups) {
        const groupSelected = g.items.filter((it) => requestedSet.has(it.id));
        if (groupSelected.length >= g.items.length) {
          // Protect the primary entry if user accidentally selected every item in the group
          idsToDelete.push(...groupSelected.filter((it) => !it.isPrimary).map((it) => it.id));
        } else {
          idsToDelete.push(...groupSelected.map((it) => it.id));
        }
      }
    } else {
      idsToDelete = [...allowedExtraIds];
    }

    const deleteSet = new Set(idsToDelete);
    const removedItems = (data.chairman_options || []).filter((c) => deleteSet.has(c.id));
    if (removedItems.length === 0) {
      const msg = 'ไม่พบรายการซ้ำที่เลือกสำหรับลบ';
      if (wantsJson) {
        res.json({ success: false, deletedCount: 0, message: msg });
        return;
      }
      req.session.error = msg;
      res.redirect('/chairman');
      return;
    }

    data.chairman_options = (data.chairman_options || []).filter((c) => !deleteSet.has(c.id));
    for (const item of removedItems) {
      await store.syncSimpleOptionDelete('chairman_options', item.id);
    }
    store.save();
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'DELETE_DUPLICATE_CHAIRMAN',
      'chairman',
      removedItems[0].id,
      `ลบรายชื่อประธานที่ซ้ำจำนวน ${removedItems.length} รายการ: ${removedItems.map((i) => `#${i.id} ${i.name}`).slice(0, 5).join(', ')}`
    );
    const msg = `ลบรายชื่อประธานที่ซ้ำเรียบร้อยแล้ว (${removedItems.length} รายการ)`;
    if (wantsJson) {
      res.json({ success: true, deletedCount: removedItems.length, message: msg });
      return;
    }
    req.session.success = msg;
    res.redirect('/chairman');
    return;
  }

  if (action === 'add' && name) {
    const norm = normalizeOptionText(name);
    const dup = (data.chairman_options || []).find((c) => normalizeOptionText(c.name) === norm);
    if (dup) {
      req.session.error = `มีรายชื่อประธาน "${name}" อยู่ในระบบแล้ว (ซ้ำกับรหัส #${dup.id})`;
    } else {
      const newItem = { id: data.nextIds.chairmans++, name };
      data.chairman_options.push(newItem);
      await store.syncSimpleOptionWrite('chairman_options', newItem, true);
      store.logAudit(actor?.username || 'admin', actorName, 'CREATE_CHAIRMAN', 'chairman', newItem.id, `เพิ่มประธาน: ${name}`);
      req.session.success = 'เพิ่มข้อมูลประธานเรียบร้อยแล้ว';
    }
  } else if (action === 'edit' && id && name) {
    const item = data.chairman_options.find((c) => c.id === id);
    if (!item) {
      req.session.error = 'ไม่พบข้อมูลประธานที่ต้องการแก้ไข';
    } else {
      const norm = normalizeOptionText(name);
      const dup = (data.chairman_options || []).find((c) => c.id !== id && normalizeOptionText(c.name) === norm);
      if (dup) {
        req.session.error = `มีรายชื่อประธาน "${name}" อยู่ในระบบแล้ว (ซ้ำกับรหัส #${dup.id})`;
      } else {
        item.name = name;
        await store.syncSimpleOptionWrite('chairman_options', item, false);
        store.logAudit(actor?.username || 'admin', actorName, 'UPDATE_CHAIRMAN', 'chairman', id, `แก้ไขประธาน: ${name}`);
        req.session.success = 'แก้ไขข้อมูลประธานเรียบร้อยแล้ว';
      }
    }
  } else if (action === 'delete' && id) {
    const item = data.chairman_options.find((c) => c.id === id);
    data.chairman_options = data.chairman_options.filter((c) => c.id !== id);
    await store.syncSimpleOptionDelete('chairman_options', id);
    store.save();
    store.logAudit(actor?.username || 'admin', actorName, 'DELETE_CHAIRMAN', 'chairman', id, `ลบประธาน: ${item?.name || id}`);
    req.session.success = 'ลบข้อมูลประธานเรียบร้อยแล้ว';
  }
  res.redirect('/chairman');
});

// Positions CRUD
router.get(['/positions', '/positions.php'], requirePermission('page_positions'), async (_req: Request, res: Response) => {
  const startMs = Date.now();
  await store.refreshPersonnelLookupsFromMysql();
  const data = store.getData();
  const today = formatYMD(getBangkokNow());
  const usageCounts: Record<string, number> = {};
  for (const person of (data.responsible_persons || [])) {
    if (person.is_transferred) continue;
    const pos = String(person.position || '').trim();
    if (pos) usageCounts[pos] = (usageCounts[pos] || 0) + 1;
  }
  res.render('positions', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    positionList: data.position_options || [],
    positionUsageCounts: usageCounts,
    actionMessage: res.locals.flashSuccess || res.locals.flashError || null,
    actionType: res.locals.flashError ? 'error' : 'success',
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/positions', '/positions.php'], requirePermission('manage_positions'), async (req: Request, res: Response) => {
  const data = store.getData();
  const action = String(req.body.action || '');
  const name = String(req.body.name || '').trim();
  const id = Number(req.body.id);
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';

  if (action === 'add' && name) {
    const duplicate = (data.position_options || []).some(
      (p) => p.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      req.session.error = `มีตำแหน่ง "${name}" อยู่ในระบบแล้ว`;
    } else {
      const nextPosId =
        data.nextIds.positions ||
        (data.position_options || []).reduce((m, p) => Math.max(m, p.id || 0), 0) + 1;
      data.nextIds.positions = nextPosId + 1;
      const newItem = { id: nextPosId, name };
      data.position_options.push(newItem);
      await store.syncSimpleOptionWrite('position_options', newItem, true);
      store.logAudit(actor?.username || 'admin', actorName, 'CREATE_POSITION', 'position', newItem.id, `เพิ่มตำแหน่ง: ${name}`);
      req.session.success = 'เพิ่มข้อมูลตำแหน่งเรียบร้อยแล้ว';
    }
  } else if (action === 'edit' && id && name) {
    const item = (data.position_options || []).find((p) => p.id === id);
    if (!item) {
      req.session.error = 'ไม่พบข้อมูลตำแหน่งที่ต้องการแก้ไข';
    } else {
      const duplicate = (data.position_options || []).some(
        (p) => p.id !== id && p.name.trim().toLowerCase() === name.toLowerCase()
      );
      if (duplicate) {
        req.session.error = `มีตำแหน่ง "${name}" อยู่ในระบบแล้ว`;
      } else {
        const oldName = item.name;
        item.name = name;
        await store.syncSimpleOptionWrite('position_options', item, false);
        store.logAudit(
          actor?.username || 'admin',
          actorName,
          'UPDATE_POSITION',
          'position',
          id,
          `แก้ไขตำแหน่ง: ${oldName} -> ${name}`
        );
        req.session.success = 'แก้ไขข้อมูลตำแหน่งเรียบร้อยแล้ว';
      }
    }
  } else if (action === 'delete' && id) {
    const item = (data.position_options || []).find((p) => p.id === id);
    if (item) {
      data.position_options = data.position_options.filter((p) => p.id !== id);
      await store.syncSimpleOptionDelete('position_options', id);
      store.save();
      store.logAudit(actor?.username || 'admin', actorName, 'DELETE_POSITION', 'position', id, `ลบตำแหน่ง: ${item.name}`);
      req.session.success = 'ลบข้อมูลตำแหน่งเรียบร้อยแล้ว';
    } else {
      req.session.error = 'ไม่พบข้อมูลตำแหน่งที่ต้องการลบ';
    }
  }
  res.redirect('/positions');
});

// Departments CRUD (AJAX JSON POST)
router.get(['/departments', '/departments.php'], requirePermission('page_departments'), (req: Request, res: Response) => {
  const startMs = Date.now();
  const data = store.getData();
  const today = formatYMD(getBangkokNow());
  const searchQuery = String(req.query.search || '').trim();
  const showDuplicatesOnly = String(req.query.dup || '') === '1';

  const usageByExactName = buildEventFieldUsageMap((data.events || []).filter((e) => !e.is_deleted), 'department');
  const dupAnalysis = analyzeOptionDuplicates(data.department_options || [], usageByExactName);

  let filtered = data.department_options || [];
  if (searchQuery) {
    const qLower = searchQuery.toLowerCase();
    filtered = filtered.filter((d) => d.name.toLowerCase().includes(qLower));
  }
  if (showDuplicatesOnly) {
    filtered = filtered.filter((d) => Boolean(dupAnalysis.byId[d.id]));
  }

  res.render('departments', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    totalDepartments: (data.department_options || []).length,
    searchQuery,
    showDuplicatesOnly,
    departments: filtered,
    allDepartments: (data.department_options || []).map((d) => ({ id: d.id, name: d.name })),
    duplicateSummary: dupAnalysis,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/departments', '/departments.php'], requirePermission('page_departments'), async (req: Request, res: Response) => {
  const data = store.getData();
  const action = String(req.body.action || '');
  const name = String(req.body.department_name || '').trim().replace(/\s+/g, ' ');
  const id = Number(req.body.department_id);
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';

  if (action === 'check_duplicates') {
    const usageByExactName = buildEventFieldUsageMap((data.events || []).filter((e) => !e.is_deleted), 'department');
    const dupAnalysis = analyzeOptionDuplicates(data.department_options || [], usageByExactName);
    res.json({
      success: true,
      total: dupAnalysis.total,
      duplicateGroupCount: dupAnalysis.duplicateGroupCount,
      duplicateExtraCount: dupAnalysis.duplicateExtraCount,
      duplicateTotalItemsCount: dupAnalysis.duplicateTotalItemsCount,
      groups: dupAnalysis.groups,
    });
    return;
  }

  if (!hasPermission(actor?.role, 'manage_master_options')) {
    res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เพิ่ม แก้ไข หรือลบข้อมูลหน่วยงาน' });
    return;
  }

  if (action === 'delete_duplicates') {
    const usageByExactName = buildEventFieldUsageMap((data.events || []).filter((e) => !e.is_deleted), 'department');
    const dupAnalysis = analyzeOptionDuplicates(data.department_options || [], usageByExactName);
    if (dupAnalysis.duplicateExtraCount === 0) {
      res.json({ success: true, deletedCount: 0, message: 'ไม่พบหน่วยงานที่มีข้อความซ้ำกันในระบบ' });
      return;
    }

    const mode = String(req.body.mode || 'auto');
    const requestedIds = parseDuplicateDeleteIds(req.body.ids ?? req.body['ids[]']);
    const allowedExtraIds = new Set<number>(dupAnalysis.groups.flatMap((g) => g.extraIds));
    const allDupIds = new Set<number>(Object.keys(dupAnalysis.byId).map(Number));

    let idsToDelete: number[] = [];
    if (mode === 'selected' && requestedIds.length > 0) {
      const requestedSet = new Set(requestedIds.filter((x) => allDupIds.has(x)));
      for (const g of dupAnalysis.groups) {
        const groupSelected = g.items.filter((it) => requestedSet.has(it.id));
        if (groupSelected.length >= g.items.length) {
          idsToDelete.push(...groupSelected.filter((it) => !it.isPrimary).map((it) => it.id));
        } else {
          idsToDelete.push(...groupSelected.map((it) => it.id));
        }
      }
    } else {
      idsToDelete = [...allowedExtraIds];
    }

    const deleteSet = new Set(idsToDelete);
    const removedItems = (data.department_options || []).filter((d) => deleteSet.has(d.id));
    if (removedItems.length === 0) {
      res.json({ success: false, deletedCount: 0, message: 'ไม่พบรายการซ้ำที่เลือกสำหรับลบ' });
      return;
    }

    data.department_options = (data.department_options || []).filter((d) => !deleteSet.has(d.id));
    for (const item of removedItems) {
      await store.syncSimpleOptionDelete('department_options', item.id);
    }
    store.save();
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'DELETE_DUPLICATE_DEPARTMENT',
      'department',
      removedItems[0].id,
      `ลบหน่วยงานที่ซ้ำจำนวน ${removedItems.length} รายการ: ${removedItems.map((i) => `#${i.id} ${i.name}`).slice(0, 5).join(', ')}`
    );
    res.json({
      success: true,
      deletedCount: removedItems.length,
      message: `ลบหน่วยงานที่มีข้อความซ้ำเรียบร้อยแล้ว (${removedItems.length} รายการ)`,
    });
    return;
  }

  if (action === 'add' && name) {
    const norm = normalizeOptionText(name);
    const dup = (data.department_options || []).find((d) => normalizeOptionText(d.name) === norm);
    if (dup) {
      res.json({ success: false, message: `มีหน่วยงาน "${name}" อยู่ในระบบแล้ว (ซ้ำกับรหัส #${dup.id})` });
      return;
    }
    const newDept = { id: data.nextIds.departments++, name };
    data.department_options.push(newDept);
    await store.syncSimpleOptionWrite('department_options', newDept, true);
    store.logAudit(actor?.username || 'admin', actorName, 'CREATE_DEPARTMENT', 'department', newDept.id, `เพิ่มหน่วยงาน: ${name}`);
    res.json({ success: true, message: 'เพิ่มหน่วยงานเรียบร้อยแล้ว' });
    return;
  }
  if (action === 'edit' && id && name) {
    const dept = data.department_options.find((d) => d.id === id);
    if (!dept) {
      res.json({ success: false, message: 'ไม่พบหน่วยงาน' });
      return;
    }
    const norm = normalizeOptionText(name);
    const dup = (data.department_options || []).find((d) => d.id !== id && normalizeOptionText(d.name) === norm);
    if (dup) {
      res.json({ success: false, message: `มีหน่วยงาน "${name}" อยู่ในระบบแล้ว (ซ้ำกับรหัส #${dup.id})` });
      return;
    }
    dept.name = name;
    await store.syncSimpleOptionWrite('department_options', dept, false);
    store.logAudit(actor?.username || 'admin', actorName, 'UPDATE_DEPARTMENT', 'department', id, `แก้ไขหน่วยงาน: ${name}`);
    res.json({ success: true, message: 'แก้ไขหน่วยงานเรียบร้อยแล้ว' });
    return;
  }
  if (action === 'delete' && id) {
    const dept = data.department_options.find((d) => d.id === id);
    data.department_options = data.department_options.filter((d) => d.id !== id);
    await store.syncSimpleOptionDelete('department_options', id);
    store.save();
    store.logAudit(actor?.username || 'admin', actorName, 'DELETE_DEPARTMENT', 'department', id, `ลบหน่วยงาน: ${dept?.name || id}`);
    res.json({ success: true, message: 'ลบหน่วยงานเรียบร้อยแล้ว' });
    return;
  }
  res.json({ success: false, message: 'ข้อมูลไม่ถูกต้อง' });
});

// Dress CRUD (AJAX JSON POST)
router.get(['/dress', '/dress.php'], requirePermission('page_dress'), (_req: Request, res: Response) => {
  const startMs = Date.now();
  const today = formatYMD(getBangkokNow());
  const data = store.getData();
  const dressList = data.dress_options || [];
  const activeEvents = (data.events || []).filter((e) => !e.is_deleted);
  const dressUsageCounts: Record<string, number> = {};
  let totalUsedEvents = 0;
  for (const ev of activeEvents) {
    const dName = String(ev.Dress || '').trim();
    if (dName) {
      totalUsedEvents++;
      dressUsageCounts[dName] = (dressUsageCounts[dName] || 0) + 1;
    }
  }
  const usedTypesCount = dressList.filter((d) => (dressUsageCounts[String(d.name || '').trim()] || 0) > 0).length;
  res.render('dress', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    dressOptions: dressList,
    dressUsageCounts,
    dressUsageStats: {
      usedTypesCount,
      unusedTypesCount: Math.max(0, dressList.length - usedTypesCount),
      totalUsedEvents,
      totalActiveEvents: activeEvents.length,
    },
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/dress', '/dress.php'], requirePermission('page_dress'), async (req: Request, res: Response) => {
  const data = store.getData();
  const action = String(req.body.action || '');
  const id = Number(req.body.id);
  const name = String(req.body.name || '').trim();

  if (action === 'get' && id) {
    const item = data.dress_options.find((d) => d.id === id);
    res.json(item ? { success: true, data: item } : { success: false, message: 'ไม่พบข้อมูล' });
    return;
  }
  if (!hasPermission(res.locals.currentUser?.role, 'manage_master_options')) {
    res.status(403).json({ success: false, message: 'ไม่มีสิทธิ์เพิ่ม แก้ไข หรือลบข้อมูลการแต่งกาย' });
    return;
  }
  if (action === 'add' && name) {
    const newItem = { id: data.nextIds.dresses++, name };
    data.dress_options.push(newItem);
    await store.syncSimpleOptionWrite('dress_options', newItem, true);
    res.json({ success: true, message: 'เพิ่มการแต่งกายเรียบร้อยแล้ว' });
    return;
  }
  if (action === 'edit' && id && name) {
    const item = data.dress_options.find((d) => d.id === id);
    if (!item) {
      res.json({ success: false, message: 'ไม่พบข้อมูล' });
      return;
    }
    item.name = name;
    await store.syncSimpleOptionWrite('dress_options', item, false);
    res.json({ success: true, message: 'แก้ไขการแต่งกายเรียบร้อยแล้ว' });
    return;
  }
  if (action === 'delete' && id) {
    data.dress_options = data.dress_options.filter((d) => d.id !== id);
    await store.syncSimpleOptionDelete('dress_options', id);
    store.save();
    res.json({ success: true, message: 'ลบการแต่งกายเรียบร้อยแล้ว' });
    return;
  }
  res.json({ success: false, message: 'ข้อมูลไม่ถูกต้อง' });
});

// Persons CRUD (Personnel Master Data only — separated from Duty Status)
router.get(['/persons', '/persons.php'], requirePermission('page_persons'), async (req: Request, res: Response) => {
  const startMs = Date.now();
  await store.expireCompletedDutyStatuses();
  const lookups = await store.refreshPersonnelLookupsFromMysql();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowSQL = formatDateTimeSQL(now);
  const search = String(req.query.search || '').trim();
  const filterGroup = String(req.query.group ?? '-1');
  const filterStaffType = String(req.query.staff_type || 'all');

  const groupMap = new Map<number, string>();
  for (const g of lookups.group_options) {
    groupMap.set(Number(g.id), g.name);
  }

  syncCollectiveResponsiblePersonsInStore(data, groupMap);
  store.save();

  const allUsers = data.users || [];
  const allPersonsRaw = data.responsible_persons || [];
  const enrichedPersons = enrichResponsiblePersons(
    allPersonsRaw,
    groupMap,
    data.ceremonial_teams
  );
  const individualPersons = enrichedPersons.filter((p) => {
    if (p.isCollective) return false;
    return !isHiddenCollectiveOrSummaryPerson(p, data.ceremonial_teams);
  });
  const splitLegacyName = (rawFull?: string | null): { first: string; last: string } => {
    const cleaned = String(rawFull || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return { first: '', last: '' };
    const parts = cleaned.split(' ');
    if (parts.length === 1) return { first: parts[0], last: '' };
    return { first: parts[0], last: parts.slice(1).join(' ') };
  };
  const allPersons = individualPersons.map((p) => {
    const cat = classifyDutyCategory(p);
    const active = isDutyStatusActiveNow(p, nowSQL);
    let cleanFirstName = String(p.first_name || '').trim();
    let cleanLastName = String(p.last_name || '').trim();
    if (!cleanFirstName && !cleanLastName && p.full_name) {
      const split = splitLegacyName(p.full_name);
      cleanFirstName = split.first;
      cleanLastName = split.last;
    }
    const cleanFullName = [cleanFirstName, cleanLastName].filter(Boolean).join(' ') || String(p.full_name || '').trim();
    const displayName = cleanFullName || p.name;
    const actingRole = getPersonActingRole(p);
    const actingTag = actingRole?.actingTag || '';
    const actingPositionLabel = actingRole ? actingRole.position : String(p.acting_position || '').trim();
    const actingGroupName = actingRole
      ? (groupMap.get(Number(p.acting_group ?? actingRole.groupId)) || '')
      : '';
    const transferFileRel = String(p.transfer_file_name || '').trim();
    const transferFileUrl = transferFileRel ? getUploadUrl(transferFileRel) : '';
    const transferFileDisplayName = transferFileRel ? getUploadDisplayName(transferFileRel) : '';
    const transferFileIcon = transferFileRel ? getFileIcon(transferFileRel) : '';
    const transferFileSize = transferFileRel ? getRealFileSize(transferFileRel) : null;
    const transferDateThai = p.transfer_date ? formatThaiShortDate(p.transfer_date) : '';

    const avatarInfo = resolvePersonProfileAvatar(p, allUsers, allPersonsRaw);
    const linkedUser = avatarInfo.linkedUser;
    const linkedUserHasImage = Boolean(linkedUser && String(linkedUser.profile_image || linkedUser.avatar || '').trim());
    const linkedUserRole = linkedUser?.role || '';
    const memberList = Array.isArray(p.memberList)
      ? p.memberList.map((m) => {
          const matchedMember = allPersonsRaw.find((rp) => Number(rp.id) === Number(m.id)) || {
            id: m.id,
            name: m.name,
            email: m.email,
          };
          const memberAvatarInfo = resolvePersonProfileAvatar(matchedMember, allUsers, allPersonsRaw);
          return {
            ...m,
            displayName: m.name,
            avatar: memberAvatarInfo.avatar,
            role: memberAvatarInfo.linkedUser?.role || '',
          };
        })
      : [];
    return {
      ...p,
      first_name: cleanFirstName,
      last_name: cleanLastName,
      full_name: cleanFullName,
      displayName,
      actingTag,
      actingPositionLabel,
      actingGroupName,
      is_transferred: Boolean(p.is_transferred),
      transfer_date: p.transfer_date || '',
      transferDateThai,
      transfer_location: p.transfer_location || '',
      transfer_note: p.transfer_note || '',
      transfer_file_name: transferFileRel || '',
      transferFileUrl,
      transferFileDisplayName,
      transferFileIcon,
      transferFileSize,
      resolvedAvatar: avatarInfo.avatar,
      avatarSource: avatarInfo.source,
      linkedUserUsername: linkedUser?.username || '',
      linkedUserRole,
      linkedUserHasImage,
      memberList,
      dutyCategory: active ? cat : 'normal',
    };
  });

  const activeAll = allPersons.filter((p) => !p.is_transferred);
  const transferredAll = allPersons.filter((p) => p.is_transferred);
  const stats = {
    total: activeAll.length,
    allWithTransferred: allPersons.length,
    officeStaff: activeAll.filter((p) => p.is_office_staff !== 0).length,
    externalStaff: activeAll.filter((p) => p.is_office_staff === 0).length,
    normalCount: activeAll.filter((p) => p.dutyCategory === 'normal').length,
    activeLeaveCount: activeAll.filter((p) => p.dutyCategory === 'leave').length,
    activeTravelCount: activeAll.filter((p) => p.dutyCategory === 'travel').length,
    actingCount: activeAll.filter((p) => Boolean(p.actingTag)).length,
    transferredCount: transferredAll.length,
  };

  const filtered = allPersons.filter((p) => {
    if (search) {
      const q = search.toLowerCase();
      const hit =
        p.name.toLowerCase().includes(q) ||
        (p.first_name || '').toLowerCase().includes(q) ||
        (p.last_name || '').toLowerCase().includes(q) ||
        (p.full_name || '').toLowerCase().includes(q) ||
        (p.nickname || '').toLowerCase().includes(q) ||
        (p.position || '').toLowerCase().includes(q) ||
        (p.acting_position || '').toLowerCase().includes(q) ||
        (p.actingTag || '').toLowerCase().includes(q) ||
        (p.transfer_location || '').toLowerCase().includes(q) ||
        (p.transfer_note || '').toLowerCase().includes(q) ||
        (p.groupName || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.line_target_id || '').toLowerCase().includes(q) ||
        (p.linkedUserRole || '').toLowerCase().includes(q);
      if (!hit) return false;
    }
    if (filterGroup !== '-1' && String(p.group ?? 0) !== filterGroup) return false;
    if (filterStaffType === 'office' && (p.is_transferred || p.is_office_staff === 0)) return false;
    if (filterStaffType === 'external' && (p.is_transferred || p.is_office_staff !== 0)) return false;
    if (filterStaffType === 'acting' && (p.is_transferred || !p.actingTag)) return false;
    if (filterStaffType === 'transferred' && !p.is_transferred) return false;
    return true;
  });

  const activePersons = filtered.filter((p) => !p.is_transferred);
  const transferredPersons = filtered.filter((p) => p.is_transferred);

  res.render('persons', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    stats,
    search,
    filterGroup,
    filterStaffType,
    persons: filtered,
    activePersons,
    transferredPersons,
    positionOptions: lookups.position_options,
    groupOptions: lookups.group_options,
    actingRoleOptions: ACTING_ROLE_DEFINITIONS,
    discoveredLineTargets: data.line_discovered_targets || [],
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(
  ['/persons', '/persons.php'],
  requirePermission('manage_persons'),
  personFilesUpload.fields([
    { name: 'profile_image', maxCount: 1 },
    { name: 'transfer_file', maxCount: 1 },
  ]),
  optimizePersonUploads,
  async (req: Request, res: Response) => {
    const data = store.getData();
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
    const wantsJson =
      String(req.headers.accept || '').includes('application/json') ||
      req.headers['x-requested-with'] === 'XMLHttpRequest';
    const filesMap = (req.files && !Array.isArray(req.files) ? req.files : {}) as Record<string, Express.Multer.File[]>;
    const profileImageFile = filesMap.profile_image?.[0] || req.file || undefined;
    const transferDocFile = filesMap.transfer_file?.[0] || undefined;

    const cleanupUploadedPersonFiles = () => {
      if (profileImageFile) removeUnreferencedUploadFile(toRelativeUploadPath(profileImageFile.path), false);
      if (transferDocFile) removeUnreferencedUploadFile(toRelativeUploadPath(transferDocFile.path), false);
    };

    if (req.body.delete_person) {
      cleanupUploadedPersonFiles();
      const id = Number(req.body.person_id);
      const removed = data.responsible_persons.find((p) => p.id === id);
      const oldPersonImg = removed ? (removed.profile_image || removed.avatar || null) : null;
      const oldTransferFile = removed ? (removed.transfer_file_name || null) : null;
      data.responsible_persons = data.responsible_persons.filter((p) => p.id !== id);
      await store.syncPersonDelete(id);
      if (oldPersonImg) {
        removeUnreferencedUploadFile(
          oldPersonImg,
          isAvatarFileStillReferenced(data.users, data.responsible_persons, oldPersonImg)
        );
      }
      if (oldTransferFile) {
        removeUnreferencedUploadFile(
          oldTransferFile,
          isPersonTransferFileStillReferenced(data.responsible_persons, oldTransferFile)
        );
      }
      store.logAudit(actor?.username || 'admin', actorName, 'DELETE_PERSON', 'person', id, `ลบบุคลากร: ${removed?.name || id}`);
      req.session.success = 'ลบข้อมูลบุคลากรเรียบร้อยแล้ว';
      if (wantsJson) {
        res.json({ success: true, redirect: '/persons', message: req.session.success });
        return;
      }
      res.redirect('/persons');
      return;
    }

    if (req.body.save_person) {
      const id = Number(req.body.person_id);
      const rawGroup = Number(req.body.group);
      const rawLineTargetId = String(req.body.line_target_id || '').replace(/\s+/g, '').slice(0, 120);
      const rawNickname = String(req.body.nickname || '').trim().slice(0, 120);
      const rawTagName = String(req.body.name || '').trim().replace(/\s+/g, '');
      const rawFirstName = String(req.body.first_name || '').trim().slice(0, 150);
      const rawLastName = String(req.body.last_name || '').trim().slice(0, 150);
      const rawFullName =
        [rawFirstName, rawLastName].filter(Boolean).join(' ').trim().slice(0, 255) ||
        String(req.body.full_name || '').trim().slice(0, 255);
      const isTransferred = req.body.is_transferred ? 1 : 0;
      const rawActingPos = isTransferred ? '' : String(req.body.acting_position || '').trim();
      const actingRole = rawActingPos ? resolveActingRoleByPosition(rawActingPos) : undefined;
      const actingPosition = actingRole ? actingRole.position : (rawActingPos || null);
      const actingGroup = actingRole ? actingRole.groupId : null;
      const rawTransferDate = parseInputDate(req.body.transfer_date ? String(req.body.transfer_date) : undefined);
      const transferDate = rawTransferDate && /^\d{4}-\d{2}-\d{2}$/.test(rawTransferDate) ? rawTransferDate : null;
      const transferLocation = String(req.body.transfer_location || '').trim().slice(0, 255) || null;
      const transferNote = String(req.body.transfer_note || '').trim().slice(0, 500) || null;

      const profilePayload = {
        name: rawTagName,
        first_name: rawFirstName || null,
        last_name: rawLastName || null,
        full_name: rawFullName || null,
        nickname: rawNickname || null,
        position: String(req.body.position || '').trim(),
        acting_position: actingPosition,
        acting_group: actingGroup,
        is_transferred: isTransferred,
        transfer_date: transferDate,
        transfer_location: transferLocation,
        transfer_note: transferNote,
        email: String(req.body.email || '').trim(),
        phone: String(req.body.phone || '').trim(),
        line_target_id: rawLineTargetId || null,
        is_office_staff: req.body.is_office_staff ? 1 : 0,
        group: Number.isFinite(rawGroup) ? rawGroup : 0,
      };

      if (!profilePayload.name) {
        cleanupUploadedPersonFiles();
        const errMsg = 'กรุณาระบุแท็คบุคลากร';
        if (wantsJson) {
          res.status(400).json({ success: false, message: errMsg });
          return;
        }
        req.session.error = errMsg;
        res.redirect('/persons');
        return;
      }

      const uploadedAvatarUrl = profileImageFile ? getUploadUrl(toRelativeUploadPath(profileImageFile.path)) : null;
      const removeProfileImage = req.body.remove_profile_image === '1';
      const uploadedTransferRelPath = transferDocFile ? toRelativeUploadPath(transferDocFile.path) : null;
      const removeTransferFile = req.body.remove_transfer_file === '1';

      if (id) {
        const existing = data.responsible_persons.find((p) => p.id === id);
        if (existing) {
          const oldPersonImg = existing.profile_image || existing.avatar || null;
          const oldTransferFile = existing.transfer_file_name || null;
          Object.assign(existing, profilePayload);
          if (isTransferred) {
            existing.status_category = 'normal';
            existing.leave_type = null;
            existing.location = null;
            existing.start_datetime = null;
            existing.end_datetime = null;
            existing.details = null;
            // Remove transferred person from active ceremonial teams
            for (const team of [...(data.ceremonial_teams || [])]) {
              const hadMember = Array.isArray(team.member_ids) && team.member_ids.some((mid) => Number(mid) === id);
              const wasLeader = Number(team.leader_id) === id;
              if (hadMember || wasLeader) {
                await store.saveCeremonialTeam({
                  ...team,
                  leader_id: wasLeader ? null : team.leader_id,
                  member_ids: (team.member_ids || []).filter((mid) => Number(mid) !== id),
                });
              }
            }
            // Unlink active user accounts pointing to this transferred person
            for (const u of data.users || []) {
              if (Number(u.person_id) === id) {
                u.person_id = null;
                await store.syncUserWrite(u, false);
              }
            }
          }

          if (uploadedTransferRelPath) {
            existing.transfer_file_name = uploadedTransferRelPath;
          } else if (removeTransferFile) {
            existing.transfer_file_name = null;
          }

          const linkedUser = isTransferred
            ? undefined
            : findLinkedUserForPerson(existing, data.users || [], data.responsible_persons || []);
          const oldUserImg = linkedUser ? (linkedUser.profile_image || linkedUser.avatar || null) : null;
          let avatarChanged = false;
          if (uploadedAvatarUrl) {
            existing.profile_image = uploadedAvatarUrl;
            existing.avatar = uploadedAvatarUrl;
            avatarChanged = true;
            if (linkedUser) {
              linkedUser.profile_image = uploadedAvatarUrl;
              linkedUser.avatar = uploadedAvatarUrl;
              await store.syncUserWrite(linkedUser, false);
            }
          } else if (removeProfileImage) {
            existing.profile_image = null;
            existing.avatar = null;
            avatarChanged = true;
            if (linkedUser) {
              linkedUser.profile_image = null;
              linkedUser.avatar = null;
              await store.syncUserWrite(linkedUser, false);
            }
          }
          await store.syncPersonProfileWrite(existing, false);
          if (avatarChanged) {
            if (oldPersonImg && oldPersonImg !== existing.profile_image) {
              removeUnreferencedUploadFile(
                oldPersonImg,
                isAvatarFileStillReferenced(data.users, data.responsible_persons, oldPersonImg)
              );
            }
            if (oldUserImg && oldUserImg !== existing.profile_image && oldUserImg !== oldPersonImg) {
              removeUnreferencedUploadFile(
                oldUserImg,
                isAvatarFileStillReferenced(data.users, data.responsible_persons, oldUserImg)
              );
            }
          }
          if (oldTransferFile && oldTransferFile !== existing.transfer_file_name) {
            removeUnreferencedUploadFile(
              oldTransferFile,
              isPersonTransferFileStillReferenced(data.responsible_persons, oldTransferFile)
            );
          }
          const actingNote = actingRole ? ` (รักษาการ: ${actingRole.actingTag})` : '';
          const transferStatusNote = isTransferred ? ' [ย้าย/พ้นตำแหน่ง]' : '';
          store.logAudit(
            actor?.username || 'admin',
            actorName,
            'UPDATE_PERSON',
            'person',
            id,
            `อัปเดตข้อมูลบุคลากร: ${profilePayload.full_name || profilePayload.name} (แท็ค ${profilePayload.name})${actingNote}${transferStatusNote}`
          );
          req.session.success = 'อัปเดตข้อมูลบุคลากรเรียบร้อยแล้ว';
        } else {
          cleanupUploadedPersonFiles();
        }
      } else {
        const newPerson = {
          id: data.nextIds.persons++,
          ...profilePayload,
          transfer_file_name: uploadedTransferRelPath || null,
          profile_image: uploadedAvatarUrl,
          avatar: uploadedAvatarUrl,
          observance: 'อิสระ',
          status_category: 'normal' as const,
          leave_type: null,
          location: null,
          start_datetime: null,
          end_datetime: null,
          details: null,
        };
        data.responsible_persons.push(newPerson);
        const linkedUser = isTransferred
          ? undefined
          : findLinkedUserForPerson(newPerson, data.users || [], data.responsible_persons || []);
        const oldUserImg = linkedUser ? (linkedUser.profile_image || linkedUser.avatar || null) : null;
        if (uploadedAvatarUrl && linkedUser) {
          linkedUser.profile_image = uploadedAvatarUrl;
          linkedUser.avatar = uploadedAvatarUrl;
          await store.syncUserWrite(linkedUser, false);
          if (oldUserImg && oldUserImg !== uploadedAvatarUrl) {
            removeUnreferencedUploadFile(
              oldUserImg,
              isAvatarFileStillReferenced(data.users, data.responsible_persons, oldUserImg)
            );
          }
        }
        await store.syncPersonProfileWrite(newPerson, true);
        store.logAudit(
          actor?.username || 'admin',
          actorName,
          'CREATE_PERSON',
          'person',
          newPerson.id,
          `เพิ่มบุคลากร: ${profilePayload.full_name || profilePayload.name} (แท็ค ${profilePayload.name})`
        );
        req.session.success = 'เพิ่มบุคลากรใหม่เรียบร้อยแล้ว';
      }
      const groupMap = new Map<number, string>();
      for (const g of (data.group_options || [])) groupMap.set(Number(g.id), g.name);
      syncCollectiveResponsiblePersonsInStore(data, groupMap);
      store.save();

      if (wantsJson) {
        res.json({
          success: true,
          redirect: '/persons',
          avatarUrl: uploadedAvatarUrl,
          message: req.session.success || 'บันทึกข้อมูลบุคลากรเรียบร้อยแล้ว',
        });
        return;
      }
    } else {
      cleanupUploadedPersonFiles();
    }
    if (wantsJson) {
      res.status(400).json({ success: false, message: 'ไม่พบข้อมูลที่ต้องการบันทึก' });
      return;
    }
    res.redirect('/persons');
  }
);

// Duty Status Management (Separated from Personnel Master Data; splits การลา vs ไปราชการ)
router.get(['/duty-status', '/duty_status', '/leaves'], requirePermission('page_duty_status'), async (req: Request, res: Response) => {
  const startMs = Date.now();
  await store.expireCompletedDutyStatuses();
  const lookups = await store.refreshPersonnelLookupsFromMysql();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowSQL = formatDateTimeSQL(now);
  const rawTab = String(req.query.tab || 'all').trim();
  const activeTab = ['all', 'leave', 'travel', 'normal'].includes(rawTab) ? rawTab : 'all';
  const search = String(req.query.search || '').trim();
  const subType = String(req.query.sub_type || '').trim();
  const filterGroup = String(req.query.group ?? '-1');

  const groupMap = new Map<number, string>();
  for (const g of lookups.group_options) {
    groupMap.set(Number(g.id), g.name);
  }

  const allUsersForDuty = data.users || [];
  const allPersonsForDuty = (data.responsible_persons || []).filter(
    (p) => !p.is_transferred && !isHiddenCollectiveOrSummaryPerson(p, data.ceremonial_teams)
  );
  const enriched = allPersonsForDuty.map((p) => {
    const rawCat = classifyDutyCategory(p);
    const isActive = isDutyStatusCurrentOrUpcoming(p, nowSQL);
    const effectiveCat = rawCat === 'normal' ? 'normal' : (isActive ? rawCat : 'normal');
    const grpId = Number(p.group ?? 0);
    const displayName = resolvePersonFullName(p, allUsersForDuty, allPersonsForDuty) || p.name;
    const avatar = resolvePersonProfileAvatar(p, allUsersForDuty, allPersonsForDuty).avatar;
    return {
      ...p,
      name: displayName,
      rawName: p.name,
      avatar,
      group: grpId,
      groupName: groupMap.get(grpId) || `กลุ่ม ${grpId}`,
      rawCategory: rawCat,
      dutyCategory: effectiveCat,
      isCurrentOrUpcoming: isActive,
      startLabel: p.start_datetime ? formatThaiShortDate(p.start_datetime.slice(0, 10)) : '',
      endLabel: p.end_datetime ? formatThaiShortDate(p.end_datetime.slice(0, 10)) : '',
      startTimeLabel: p.start_datetime ? p.start_datetime.slice(11, 16) : '',
      endTimeLabel: p.end_datetime ? p.end_datetime.slice(11, 16) : '',
    };
  });

  const personMap = new Map<number, (typeof enriched)[number]>();
  for (const p of enriched) {
    personMap.set(p.id, p);
  }

  const allPersonLeaves = store.getPersonLeaves();
  const allPersonTravels = store.getPersonTravels();
  const handledLeavePersonIds = new Set<number>();
  const handledTravelPersonIds = new Set<number>();

  const leaveRecordsRaw = allPersonLeaves
    .filter((l) => personMap.has(l.person_id) && isDutyStatusCurrentOrUpcoming(l, nowSQL))
    .map((l) => {
      const p = personMap.get(l.person_id);
      const grpId = Number(p?.group ?? 0);
      handledLeavePersonIds.add(l.person_id);
      return {
        id: l.id,
        leaveId: l.id,
        person_id: l.person_id,
        name: p?.name || `บุคลากร #${l.person_id}`,
        avatar: p?.avatar || '',
        position: p?.position || '',
        group: grpId,
        groupName: p?.groupName || groupMap.get(grpId) || `กลุ่ม ${grpId}`,
        dutyCategory: 'leave' as const,
        leave_type: l.leave_type,
        location: l.location || '',
        start_datetime: l.start_datetime,
        end_datetime: l.end_datetime,
        details: l.details || '',
        startLabel: l.start_datetime ? formatThaiShortDate(l.start_datetime.slice(0, 10)) : '',
        endLabel: l.end_datetime ? formatThaiShortDate(l.end_datetime.slice(0, 10)) : '',
        startTimeLabel: l.start_datetime ? l.start_datetime.slice(11, 16) : '',
        endTimeLabel: l.end_datetime ? l.end_datetime.slice(11, 16) : '',
        isCurrentOrUpcoming: true,
      };
    });

  // Fallback: include any person with dutyCategory === 'leave' not in person_leaves
  for (const p of enriched) {
    if (p.dutyCategory === 'leave' && !handledLeavePersonIds.has(p.id)) {
      handledLeavePersonIds.add(p.id);
      leaveRecordsRaw.push({
        id: p.id,
        leaveId: p.id,
        person_id: p.id,
        name: p.name,
        avatar: p.avatar || '',
        position: p.position || '',
        group: p.group,
        groupName: p.groupName,
        dutyCategory: 'leave' as const,
        leave_type: p.leave_type || 'ลาพักผ่อน',
        location: p.location || '',
        start_datetime: p.start_datetime || '',
        end_datetime: p.end_datetime || '',
        details: p.details || '',
        startLabel: p.startLabel,
        endLabel: p.endLabel,
        startTimeLabel: p.startTimeLabel,
        endTimeLabel: p.endTimeLabel,
        isCurrentOrUpcoming: true,
      });
    }
  }

  const travelRecordsRaw = allPersonTravels
    .filter((t) => personMap.has(t.person_id) && isDutyStatusCurrentOrUpcoming(t, nowSQL))
    .map((t) => {
      const p = personMap.get(t.person_id);
      const grpId = Number(p?.group ?? 0);
      handledTravelPersonIds.add(t.person_id);
      return {
        id: t.id,
        travelId: t.id,
        person_id: t.person_id,
        name: p?.name || `บุคลากร #${t.person_id}`,
        avatar: p?.avatar || '',
        position: p?.position || '',
        group: grpId,
        groupName: p?.groupName || groupMap.get(grpId) || `กลุ่ม ${grpId}`,
        dutyCategory: 'travel' as const,
        leave_type: t.leave_type,
        location: t.location || '',
        start_datetime: t.start_datetime,
        end_datetime: t.end_datetime,
        details: t.details || '',
        startLabel: t.start_datetime ? formatThaiShortDate(t.start_datetime.slice(0, 10)) : '',
        endLabel: t.end_datetime ? formatThaiShortDate(t.end_datetime.slice(0, 10)) : '',
        startTimeLabel: t.start_datetime ? t.start_datetime.slice(11, 16) : '',
        endTimeLabel: t.end_datetime ? t.end_datetime.slice(11, 16) : '',
        source_event_id: t.source_event_id || null,
        isCurrentOrUpcoming: true,
      };
    });

  // Fallback: include any person with dutyCategory === 'travel' not in person_travels
  for (const p of enriched) {
    if (p.dutyCategory === 'travel' && !handledTravelPersonIds.has(p.id)) {
      handledTravelPersonIds.add(p.id);
      travelRecordsRaw.push({
        id: p.id,
        travelId: p.id,
        person_id: p.id,
        name: p.name,
        avatar: p.avatar || '',
        position: p.position || '',
        group: p.group,
        groupName: p.groupName,
        dutyCategory: 'travel' as const,
        leave_type: p.leave_type || 'ไปราชการ',
        location: p.location || '',
        start_datetime: p.start_datetime || '',
        end_datetime: p.end_datetime || '',
        details: p.details || '',
        startLabel: p.startLabel,
        endLabel: p.endLabel,
        startTimeLabel: p.startTimeLabel,
        endTimeLabel: p.endTimeLabel,
        source_event_id: null,
        isCurrentOrUpcoming: true,
      });
    }
  }

  const leaveCountByPerson = new Map<number, number>();
  for (const r of leaveRecordsRaw) {
    leaveCountByPerson.set(r.person_id, (leaveCountByPerson.get(r.person_id) || 0) + 1);
  }
  const travelCountByPerson = new Map<number, number>();
  for (const r of travelRecordsRaw) {
    travelCountByPerson.set(r.person_id, (travelCountByPerson.get(r.person_id) || 0) + 1);
  }

  const allPersonsWithCounts = enriched.map((p) => ({
    ...p,
    leaveRecordCount: leaveCountByPerson.get(p.id) || 0,
    travelRecordCount: travelCountByPerson.get(p.id) || 0,
  }));

  const matchCommon = (item: {
    name: string;
    position?: string;
    groupName?: string;
    group?: number;
    leave_type?: string | null;
    location?: string | null;
    details?: string | null;
  }) => {
    if (search) {
      const q = search.toLowerCase();
      const hit =
        item.name.toLowerCase().includes(q) ||
        (item.position || '').toLowerCase().includes(q) ||
        (item.groupName || '').toLowerCase().includes(q) ||
        (item.leave_type || '').toLowerCase().includes(q) ||
        (item.location || '').toLowerCase().includes(q) ||
        (item.details || '').toLowerCase().includes(q);
      if (!hit) return false;
    }
    if (filterGroup !== '-1' && String(item.group ?? 0) !== filterGroup) return false;
    if (subType && (item.leave_type || '') !== subType) return false;
    return true;
  };

  const leaveRecords = leaveRecordsRaw
    .map((r) => ({ ...r, personRecordCount: leaveCountByPerson.get(r.person_id) || 1 }))
    .filter(matchCommon)
    .sort((a, b) => (b.start_datetime || '').localeCompare(a.start_datetime || ''));

  const travelRecords = travelRecordsRaw
    .map((r) => ({ ...r, personRecordCount: travelCountByPerson.get(r.person_id) || 1 }))
    .filter(matchCommon)
    .sort((a, b) => (b.start_datetime || '').localeCompare(a.start_datetime || ''));

  const allNormalPersons = allPersonsWithCounts.filter(
    (p) => !handledLeavePersonIds.has(p.id) && !handledTravelPersonIds.has(p.id) && p.dutyCategory === 'normal'
  );
  const normalRecords = allNormalPersons.filter(matchCommon);

  const stats = {
    total: allPersonsWithCounts.length,
    normalCount: allNormalPersons.length,
    leaveCount: leaveRecordsRaw.length,
    travelCount: travelRecordsRaw.length,
  };

  res.render('duty_status', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    activeTab,
    search,
    subType,
    filterGroup,
    stats,
    leaveRecords,
    travelRecords,
    normalRecords,
    allPersons: allPersonsWithCounts,
    groupOptions: lookups.group_options,
    leaveTypeOptions: LEAVE_TYPE_OPTIONS,
    travelTypeOptions: TRAVEL_TYPE_OPTIONS,
    today,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/duty-status', '/duty_status'], requirePermission('manage_duty_status'), async (req: Request, res: Response) => {
  const data = store.getData();
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
  const action = String(req.body.action || '');
  const returnTab = String(req.body.return_tab || 'all').trim();
  const redirectUrl = returnTab && returnTab !== 'all' ? `/duty-status?tab=${encodeURIComponent(returnTab)}` : '/duty-status';

  const normalizeDt = (raw: string | undefined) => {
    const val = String(raw || '').trim();
    if (!val) return null;
    if (val.length === 16) return `${val.replace('T', ' ')}:00`;
    return val.replace('T', ' ');
  };

  if (action === 'clear_status') {
    const personId = Number(req.body.person_id);
    const person = data.responsible_persons.find((p) => p.id === personId);
    if (!person) {
      req.session.error = 'ไม่พบข้อมูลบุคลากรที่เลือก';
      res.redirect(redirectUrl);
      return;
    }
    const allLeaves = store.getPersonLeaves(personId);
    for (const l of allLeaves) {
      await store.deleteLeaveRecord(l.id, actor?.username || actorName);
    }
    const allTravels = store.getPersonTravels(personId);
    for (const t of allTravels) {
      await store.deleteTravelRecord(t.id, actor?.username || actorName);
    }
    person.status_category = 'normal';
    person.leave_type = null;
    person.location = null;
    person.start_datetime = null;
    person.end_datetime = null;
    person.details = null;
    await store.syncPersonDutyClear(personId, formatYMD(getBangkokNow()));
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'CLEAR_PERSON_DUTY_STATUS',
      'person',
      personId,
      `คืนสถานะปฏิบัติราชการปกติ: ${person.name}`
    );
    req.session.success = `อัปเดตสถานะของ ${person.name} เป็นปฏิบัติราชการปกติแล้ว`;
    res.redirect(redirectUrl);
    return;
  }

  if (action === 'delete_leave') {
    const leaveId = Number(req.body.leave_id);
    const leaves = store.getPersonLeaves();
    const targetLeave = leaves.find((l) => l.id === leaveId);
    if (!targetLeave) {
      const person = data.responsible_persons.find((p) => p.id === leaveId);
      if (person && person.status_category === 'leave') {
        person.status_category = 'normal';
        person.leave_type = null;
        person.location = null;
        person.start_datetime = null;
        person.end_datetime = null;
        person.details = null;
        await store.syncPersonDutyClear(person.id, formatYMD(getBangkokNow()));
        req.session.success = `ลบรายการการลาของ ${person.name} เรียบร้อยแล้ว`;
      } else {
        req.session.error = 'ไม่พบรายการข้อมูลการลาที่ต้องการลบ';
      }
      res.redirect(redirectUrl);
      return;
    }
    const person = data.responsible_persons.find((p) => p.id === targetLeave.person_id);
    const personName = person?.name || `บุคลากร #${targetLeave.person_id}`;

    await store.deleteLeaveRecord(leaveId, actor?.username || actorName);
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'DELETE_PERSON_LEAVE',
      'person',
      targetLeave.person_id,
      `ลบรายการการลา: ${personName} (${targetLeave.leave_type})`
    );
    req.session.success = `ลบรายการการลาของ ${personName} เรียบร้อยแล้ว`;
    res.redirect(redirectUrl);
    return;
  }

  if (action === 'delete_travel') {
    const travelId = Number(req.body.travel_id);
    const travels = store.getPersonTravels();
    const targetTravel = travels.find((t) => t.id === travelId);
    if (!targetTravel) {
      const person = data.responsible_persons.find((p) => p.id === travelId);
      if (person && person.status_category === 'travel') {
        person.status_category = 'normal';
        person.leave_type = null;
        person.location = null;
        person.start_datetime = null;
        person.end_datetime = null;
        person.details = null;
        await store.syncPersonDutyClear(person.id, formatYMD(getBangkokNow()));
        req.session.success = `ลบรายการไปราชการของ ${person.name} เรียบร้อยแล้ว`;
      } else {
        req.session.error = 'ไม่พบรายการข้อมูลไปราชการที่ต้องการลบ';
      }
      res.redirect(redirectUrl);
      return;
    }
    const person = data.responsible_persons.find((p) => p.id === targetTravel.person_id);
    const personName = person?.name || `บุคลากร #${targetTravel.person_id}`;

    await store.deleteTravelRecord(travelId, actor?.username || actorName);
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'DELETE_PERSON_TRAVEL',
      'person',
      targetTravel.person_id,
      `ลบรายการไปราชการ: ${personName} (${targetTravel.leave_type})`
    );
    req.session.success = `ลบรายการไปราชการของ ${personName} เรียบร้อยแล้ว`;
    res.redirect(redirectUrl);
    return;
  }

  if (action === 'save_leave') {
    const rawLeaveId = req.body.leave_id ? Number(req.body.leave_id) : undefined;
    const leaveId = rawLeaveId && !Number.isNaN(rawLeaveId) ? rawLeaveId : undefined;
    const subType = String(req.body.leave_type || '').trim();
    const startDt = normalizeDt(req.body.start_datetime);
    const endDt = normalizeDt(req.body.end_datetime);
    const location = String(req.body.location || '').trim() || null;
    const details = String(req.body.details || '').trim() || null;

    if (!subType || !startDt || !endDt) {
      req.session.error = 'กรุณาระบุประเภทการลา และวันเวลาเริ่มต้น-สิ้นสุดให้ครบถ้วน';
      res.redirect(redirectUrl);
      return;
    }

    if (leaveId) {
      const personId = Number(req.body.person_id);
      const person = data.responsible_persons.find((p) => p.id === personId);
      if (!person) {
        req.session.error = 'ไม่พบข้อมูลบุคลากรที่เลือก';
        res.redirect(redirectUrl);
        return;
      }
      await store.saveLeaveRecord(
        {
          id: leaveId,
          person_id: personId,
          leave_type: subType,
          location,
          start_datetime: startDt,
          end_datetime: endDt,
          details,
        },
        actor?.username || actorName
      );
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'UPDATE_PERSON_LEAVE',
        'person',
        personId,
        `แก้ไขการลา: ${person.name} (${subType})`
      );
      req.session.success = `แก้ไขข้อมูลการลาของ ${person.name} เรียบร้อยแล้ว`;
      res.redirect(redirectUrl);
      return;
    }

    const rawSelection = req.body.person_ids ?? req.body['person_ids[]'] ?? req.body.person_id;
    const rawList = Array.isArray(rawSelection) ? rawSelection : rawSelection ? [rawSelection] : [];
    const selectedIds = Array.from(
      new Set(rawList.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
    );
    const targetPersons = data.responsible_persons.filter((p) => selectedIds.includes(p.id));
    if (targetPersons.length === 0) {
      req.session.error = 'กรุณาเลือกบุคลากรอย่างน้อย 1 คน';
      res.redirect(redirectUrl);
      return;
    }

    await store.saveLeaveRecordsBatch(
      targetPersons.map((p) => p.id),
      {
        leave_type: subType,
        location,
        start_datetime: startDt,
        end_datetime: endDt,
        details,
      },
      actor?.username || actorName
    );

    const namesSummary = targetPersons.map((p) => p.name).join(', ');
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'ADD_PERSON_LEAVE',
      'person',
      targetPersons.length === 1 ? targetPersons[0].id : null,
      `บันทึกการลา (${targetPersons.length} ราย): ${namesSummary} (${subType})`
    );
    req.session.success =
      targetPersons.length === 1
        ? `บันทึกข้อมูลการลาของ ${targetPersons[0].name} เรียบร้อยแล้ว`
        : `บันทึกข้อมูลการลาของบุคลากร ${targetPersons.length} ราย เรียบร้อยแล้ว`;
    res.redirect(redirectUrl);
    return;
  }

  if (action === 'save_travel') {
    const rawTravelId = req.body.travel_id ? Number(req.body.travel_id) : undefined;
    const travelId = rawTravelId && !Number.isNaN(rawTravelId) ? rawTravelId : undefined;
    const subType = String(req.body.leave_type || '').trim();
    const startDt = normalizeDt(req.body.start_datetime);
    const endDt = normalizeDt(req.body.end_datetime);
    const location = String(req.body.location || '').trim() || null;
    const details = String(req.body.details || '').trim() || null;

    if (!subType || !startDt || !endDt) {
      req.session.error = 'กรุณาระบุประเภทการไปราชการ และวันเวลาเริ่มต้น-สิ้นสุดให้ครบถ้วน';
      res.redirect(redirectUrl);
      return;
    }

    if (travelId) {
      const personId = Number(req.body.person_id);
      const person = data.responsible_persons.find((p) => p.id === personId);
      if (!person) {
        req.session.error = 'ไม่พบข้อมูลบุคลากรที่เลือก';
        res.redirect(redirectUrl);
        return;
      }
      await store.saveTravelRecord(
        {
          id: travelId,
          person_id: personId,
          leave_type: subType,
          location,
          start_datetime: startDt,
          end_datetime: endDt,
          details,
        },
        actor?.username || actorName
      );
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'UPDATE_PERSON_TRAVEL',
        'person',
        personId,
        `แก้ไขไปราชการ: ${person.name} (${subType})`
      );
      req.session.success = `แก้ไขข้อมูลไปราชการของ ${person.name} เรียบร้อยแล้ว`;
      res.redirect(redirectUrl);
      return;
    }

    const rawSelection = req.body.person_ids ?? req.body['person_ids[]'] ?? req.body.person_id;
    const rawList = Array.isArray(rawSelection) ? rawSelection : rawSelection ? [rawSelection] : [];
    const selectedIds = Array.from(
      new Set(rawList.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
    );
    const targetPersons = data.responsible_persons.filter((p) => selectedIds.includes(p.id));

    if (targetPersons.length === 0) {
      req.session.error = 'กรุณาเลือกบุคลากรอย่างน้อย 1 คน';
      res.redirect(redirectUrl);
      return;
    }

    await store.saveTravelRecordsBatch(
      targetPersons,
      {
        travel_type: subType,
        location,
        start_datetime: startDt,
        end_datetime: endDt,
        details,
      },
      actor?.username || actorName
    );

    const namesSummary = targetPersons.map((p) => p.name).join(', ');
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'ADD_PERSON_TRAVEL',
      'person',
      targetPersons.length === 1 ? targetPersons[0].id : null,
      `บันทึกไปราชการ (${targetPersons.length} ราย): ${namesSummary} (${subType})`
    );
    req.session.success =
      targetPersons.length === 1
        ? `บันทึกข้อมูลไปราชการของ ${targetPersons[0].name} เรียบร้อยแล้ว`
        : `บันทึกข้อมูลไปราชการของบุคลากร ${targetPersons.length} ราย เรียบร้อยแล้ว`;
    res.redirect(redirectUrl);
    return;
  }

  res.redirect(redirectUrl);
});

// Upload image for Changelog rich editor
router.post('/api/changelog/upload-image', requirePermission('manage_changelog'), (req: Request, res: Response) => {
  changelogImageUpload.single('image')(req, res, async (err) => {
    if (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'อัปโหลดรูปภาพไม่สำเร็จ' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ ok: false, message: 'ไม่พบไฟล์รูปภาพ' });
      return;
    }
    await convertMulterFileToWebp(req.file, 'changelog');
    const url = getUploadUrl(toRelativeUploadPath(req.file.path));
    res.json({ ok: true, url, filename: req.file.originalname, size: req.file.size });
  });
});

// Sync missing App Versions into MySQL
router.post('/add_changelog/sync-app-versions', requirePermission('manage_changelog'), async (req: Request, res: Response) => {
  const result = await store.syncMissingAppVersionsToMysql();
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
  if (result.ok) {
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'SYNC_APP_CHANGELOG',
      'changelog',
      null,
      result.message
    );
    req.session.success = result.message;
  } else {
    req.session.error = result.message;
  }
  res.redirect('/add_changelog');
});

// Add / Manage Changelog
router.get(['/add_changelog', '/add_changelog.php'], requirePermission('manage_changelog'), (req: Request, res: Response) => {
  const startMs = Date.now();
  const data = store.getData();
  const today = formatYMD(getBangkokNow());
  const editId = Number(req.query.edit);
  const rawEdit = editId ? data.changelog.find((c) => Number(c.id) === editId) || null : null;
  const editData = rawEdit
    ? {
        ...rawEdit,
        changes: sanitizeChangelogHtml(rawEdit.changes),
      }
    : null;

  const search = String(req.query.search || '').trim();
  const filterType = String(req.query.type || '').trim();

  const typeConfig: Record<ChangeType, { label: string; shortLabel: string; icon: string; color: string; hex: string }> = {
    added: { label: 'ฟีเจอร์ใหม่ (Added)', shortLabel: 'ฟีเจอร์ใหม่', icon: 'plus-circle-fill', color: '#10b981', hex: '16,185,129' },
    improved: { label: 'ปรับปรุง (Improved)', shortLabel: 'ปรับปรุง', icon: 'lightning-charge-fill', color: '#0ea5e9', hex: '14,165,233' },
    fixed: { label: 'แก้ไขบั๊ก (Fixed)', shortLabel: 'แก้ไขบั๊ก', icon: 'wrench-adjustable-circle-fill', color: '#f59e0b', hex: '245,158,11' },
    security: { label: 'ความปลอดภัย (Security)', shortLabel: 'ความปลอดภัย', icon: 'shield-check', color: '#8b5cf6', hex: '139,92,246' },
    deprecated: { label: 'เลิกใช้งาน (Deprecated)', shortLabel: 'เลิกใช้งาน', icon: 'exclamation-triangle-fill', color: '#f97316', hex: '249,115,22' },
    removed: { label: 'นำออก (Removed)', shortLabel: 'นำออก', icon: 'trash-fill', color: '#ef4444', hex: '239,68,68' },
  };

  const allSorted = [...data.changelog]
    .sort((a, b) => {
      if (b.release_date !== a.release_date) return b.release_date.localeCompare(a.release_date);
      return Number(b.id) - Number(a.id);
    })
    .map((log) => {
      const formatted = formatChangelogEntryContent(log.changes);
      const cfg = typeConfig[log.change_type] || typeConfig.improved;
      return {
        ...log,
        changesHtml: formatted.textHtml,
        images: formatted.images,
        plainText: formatted.plainText,
        releaseDateThai: formatThaiDate(log.release_date, false, true),
        changeTypeLabel: cfg.shortLabel,
        typeCfg: cfg,
        source: log.source || 'database',
      };
    });

  const statsByType: Record<string, number> = {
    added: 0,
    improved: 0,
    fixed: 0,
    security: 0,
    deprecated: 0,
    removed: 0,
  };
  let totalImagesCount = 0;
  for (const log of allSorted) {
    if (statsByType[log.change_type] !== undefined) {
      statsByType[log.change_type]++;
    }
    totalImagesCount += (log.images || []).length;
  }
  const uniqueVersionCount = new Set(allSorted.map((c) => c.version)).size;
  const latestRelease = allSorted[0]?.releaseDateThai || '-';

  const filtered = allSorted.filter((log) => {
    if (filterType && log.change_type !== filterType) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        log.version.toLowerCase().includes(q) ||
        log.plainText.toLowerCase().includes(q) ||
        (log.author || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const mediaEntryCount = allSorted.filter((c) => c.images.length > 0).length;
  const appPendingSyncCount = allSorted.filter((c) => c.source === 'app').length;
  const mysqlStatus = store.getMysqlStatus();

  res.render('add_changelog', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    today,
    editData,
    changelogs: filtered,
    allLogs: allSorted,
    totalCount: allSorted.length,
    uniqueVersionCount,
    latestRelease,
    totalImagesCount,
    statsByType,
    mediaEntryCount,
    appPendingSyncCount,
    mysqlConnected: mysqlStatus.connected,
    typeConfig,
    search,
    filterType,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/add_changelog', '/add_changelog.php'], requirePermission('manage_changelog'), async (req: Request, res: Response) => {
  const data = store.getData();
  const nowSQL = formatDateTimeSQL(getBangkokNow());
  const action = String(req.body.action || 'add');
  const id = Number(req.body.id);
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';

  if (action === 'delete' && id) {
    const removed = data.changelog.find((c) => Number(c.id) === id);
    data.changelog = data.changelog.filter((c) => Number(c.id) !== id);
    if (removed) {
      store.dismissAppVersion(removed.version);
      if (removed.source !== 'app') {
        await store.syncChangelogDelete(id);
      }
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'DELETE_CHANGELOG',
        'changelog',
        id,
        `ลบบันทึกเวอร์ชัน: v${removed.version}`
      );
    }
    store.save();
    await store.flushMysqlAuxWrites();
    req.session.success = 'ลบบันทึกการเปลี่ยนแปลงเรียบร้อยแล้ว';
    res.redirect('/add_changelog');
    return;
  }

  const version = String(req.body.version || '').trim().replace(/^v+/i, '');
  const releaseDate = String(req.body.release_date || formatYMD(getBangkokNow())).trim();
  const changeType = (String(req.body.change_type || 'added') as ChangeType);
  const author = String(req.body.author || '').trim() || actorName;
  const changes = sanitizeChangelogHtml(String(req.body.changes || '').trim());

  if (!version || !changes) {
    req.session.error = 'กรุณาระบุหมายเลขเวอร์ชันและรายละเอียดการเปลี่ยนแปลง';
    res.redirect(action === 'edit' && id ? `/add_changelog?edit=${id}#changelogFormCard` : '/add_changelog');
    return;
  }

  if (action === 'edit' && id) {
    const item = data.changelog.find((c) => Number(c.id) === id);
    if (item) {
      const duplicate = data.changelog.find(
        (c) => Number(c.id) !== id && normalizeVersionKey(c.version) === normalizeVersionKey(version)
      );
      if (duplicate) {
        req.session.error = `เวอร์ชัน v${version} มีอยู่ในระบบแล้ว กรุณาใช้หมายเลขเวอร์ชันที่ไม่ซ้ำกัน`;
        res.redirect(`/add_changelog?edit=${id}#changelogFormCard`);
        return;
      }
      item.version = version;
      item.release_date = releaseDate;
      item.change_type = changeType;
      item.author = author;
      item.changes = changes;
      item.source = 'database';
      await store.syncChangelogWrite(item, false);
      await store.flushMysqlAuxWrites();
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'UPDATE_CHANGELOG',
        'changelog',
        item.id,
        `แก้ไขบันทึกเวอร์ชัน: v${version}`
      );
      req.session.success = `แก้ไขบันทึกการเปลี่ยนแปลง v${version} เรียบร้อยแล้ว`;
    } else {
      req.session.error = `ไม่พบข้อมูลบันทึกการเปลี่ยนแปลงรหัส #${id}`;
      res.redirect('/add_changelog');
      return;
    }
  } else {
    const duplicate = data.changelog.find(
      (c) => normalizeVersionKey(c.version) === normalizeVersionKey(version)
    );
    if (duplicate) {
      req.session.error = `เวอร์ชัน v${version} มีอยู่ในระบบแล้ว กรุณาแก้ไขรายการเดิมหรือระบุเวอร์ชันใหม่`;
      res.redirect('/add_changelog');
      return;
    }
    const newLog = {
      id: data.nextIds.changelog++,
      version,
      release_date: releaseDate,
      change_type: changeType,
      author,
      changes,
      created_at: nowSQL,
      source: 'database' as const,
    };
    data.changelog.push(newLog);
    await store.syncChangelogWrite(newLog, true);
    await store.flushMysqlAuxWrites();
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'CREATE_CHANGELOG',
      'changelog',
      newLog.id,
      `เพิ่มบันทึกเวอร์ชันใหม่: v${version}`
    );
    req.session.success = 'เพิ่มบันทึกการเปลี่ยนแปลงเรียบร้อยแล้ว';
  }
  res.redirect('/add_changelog');
});

// Event Categories CRUD (Admin)
router.get(['/categories', '/categories.php'], requirePermission('page_categories'), (_req: Request, res: Response) => {
  const startMs = Date.now();
  const data = store.getData();
  const today = formatYMD(getBangkokNow());
  const categoryUsageMap: Record<number, number> = {};
  for (const ev of data.events || []) {
    if (ev.is_deleted) continue;
    const cid = Number(ev.category_id || 0);
    if (cid > 0) {
      categoryUsageMap[cid] = (categoryUsageMap[cid] || 0) + 1;
    }
  }
  res.render('categories', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    categories: data.event_categories,
    categoryUsageMap,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/categories', '/categories.php'], requirePermission('manage_master_options'), async (req: Request, res: Response) => {
  const data = store.getData();
  const action = String(req.body.action || 'add').trim().toLowerCase();
  const id = Number(req.body.id);
  const name = String(req.body.name || '').trim();
  const color = normalizeCategoryColorHex(req.body.color, '#1e6fd9');
  const icon = normalizeCategoryIconClass(req.body.icon, 'bi-calendar-event');
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';

  if (action === 'add') {
    if (!name) {
      req.session.error = 'กรุณาระบุชื่อประเภทภารกิจ';
      res.redirect('/categories');
      return;
    }
    const maxExistingId = (data.event_categories || []).reduce((m, c) => Math.max(m, Number(c.id) || 0), 0);
    const nextId = Math.max(Number(data.nextIds.categories) || 1, maxExistingId + 1);
    data.nextIds.categories = nextId + 1;
    const newCat = { id: nextId, name, color, icon };
    data.event_categories.push(newCat);
    await store.syncCategoryWrite(newCat, true);
    store.logAudit(actor?.username || 'admin', actorName, 'CREATE_CATEGORY', 'category', newCat.id, `เพิ่มประเภทงาน: ${name}`);
    req.session.success = `เพิ่มประเภทงาน "${name}" เรียบร้อยแล้ว`;
  } else if (action === 'edit') {
    if (!Number.isInteger(id) || id <= 0 || !name) {
      req.session.error = 'ข้อมูลสำหรับแก้ไขประเภทภารกิจไม่ครบถ้วน';
      res.redirect('/categories');
      return;
    }
    const cat = data.event_categories.find((c) => Number(c.id) === id);
    if (!cat) {
      req.session.error = 'ไม่พบประเภทภารกิจที่ต้องการแก้ไข';
      res.redirect('/categories');
      return;
    }
    cat.name = name;
    cat.color = color;
    cat.icon = icon;
    await store.syncCategoryWrite(cat, false);
    store.logAudit(actor?.username || 'admin', actorName, 'UPDATE_CATEGORY', 'category', id, `แก้ไขประเภทงาน: ${name}`);
    req.session.success = `แก้ไขประเภทงาน "${name}" เรียบร้อยแล้ว`;
  } else if (action === 'delete') {
    if (!Number.isInteger(id) || id <= 0) {
      req.session.error = 'ไม่พบรหัสประเภทภารกิจที่ต้องการลบ';
      res.redirect('/categories');
      return;
    }
    const cat = data.event_categories.find((c) => Number(c.id) === id);
    if (!cat) {
      req.session.error = 'ไม่พบประเภทภารกิจที่ต้องการลบ';
      res.redirect('/categories');
      return;
    }
    data.event_categories = data.event_categories.filter((c) => Number(c.id) !== id);
    await store.syncCategoryDelete(id);
    store.logAudit(actor?.username || 'admin', actorName, 'DELETE_CATEGORY', 'category', id, `ลบประเภทงาน: ${cat.name || id}`);
    req.session.success = `ลบประเภทงาน "${cat.name || id}" เรียบร้อยแล้ว`;
  } else {
    req.session.error = 'คำสั่งจัดการประเภทภารกิจไม่ถูกต้อง';
  }
  res.redirect('/categories');
});

// Ceremonial Duty Teams (ชุดเวรพิธีการ) CRUD
router.get(['/ceremonial-teams', '/ceremonial_teams', '/ceremonial-teams.php'], requirePermission('page_ceremonial_teams'), async (req: Request, res: Response) => {
  const startMs = Date.now();
  await store.expireCompletedDutyStatuses();
  const lookups = await store.refreshPersonnelLookupsFromMysql();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowSQL = formatDateTimeSQL(now);
  const search = String(req.query.search || '').trim();

  const groupMap = new Map<number, string>();
  for (const g of lookups.group_options) {
    groupMap.set(Number(g.id), g.name);
  }

  const allUsersForTeams = data.users || [];
  const allPersonsForTeams = data.responsible_persons || [];
  const individualPersons = allPersonsForTeams
    .filter((p) => !p.is_transferred && !isCollectivePersonName(p.name))
    .map((p) => {
      const cat = classifyDutyCategory(p);
      const isActiveAway = cat !== 'normal' && isDutyStatusActiveNow(p, nowSQL);
      const grpId = Number(p.group ?? 0);
      const displayName = resolvePersonFullName(p, allUsersForTeams, allPersonsForTeams) || p.name;
      const avatar = resolvePersonProfileAvatar(p, allUsersForTeams, allPersonsForTeams).avatar;
      return {
        ...p,
        name: displayName,
        avatar,
        group: grpId,
        groupName: groupMap.get(grpId) || (grpId === 0 ? 'ผู้บริหาร' : `กลุ่ม ${grpId}`),
        dutyCategory: isActiveAway ? cat : ('normal' as const),
      };
    });

  const personById = new Map<number, (typeof individualPersons)[number]>();
  for (const p of individualPersons) {
    personById.set(p.id, p);
  }

  const allTeams = store.getCeremonialTeams().map((t) => {
    const members = (t.member_ids || [])
      .map((mid) => personById.get(Number(mid)))
      .filter((p): p is (typeof individualPersons)[number] => Boolean(p));
    const leader = t.leader_id ? personById.get(Number(t.leader_id)) || null : null;
    const awayCount = members.filter((m) => m.dutyCategory !== 'normal').length;
    const emailList = Array.from(
      new Set(members.flatMap((m) => (m.email || '').split(/\s+/).filter((e) => e.includes('@'))))
    );
    return {
      ...t,
      leader,
      members,
      memberCount: members.length,
      awayCount,
      availableCount: members.length - awayCount,
      emailCount: emailList.length,
    };
  });

  const filteredTeams = search
    ? allTeams.filter((t) => {
        const q = search.toLowerCase();
        return (
          t.name.toLowerCase().includes(q) ||
          (t.description || '').toLowerCase().includes(q) ||
          (t.leader?.name || '').toLowerCase().includes(q) ||
          t.members.some((m) => m.name.toLowerCase().includes(q) || (m.position || '').toLowerCase().includes(q))
        );
      })
    : allTeams;

  const uniqueAssignedIds = new Set<number>();
  for (const t of allTeams) {
    for (const mid of t.member_ids || []) uniqueAssignedIds.add(Number(mid));
  }

  const stats = {
    totalTeams: allTeams.length,
    activeTeams: allTeams.filter((t) => t.is_active !== false).length,
    totalAssignedMembers: uniqueAssignedIds.size,
  };

  res.render('ceremonial_teams', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    search,
    stats,
    teams: filteredTeams,
    allTeams,
    individualPersons,
    groupOptions: lookups.group_options,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

router.post(['/ceremonial-teams', '/ceremonial_teams', '/ceremonial-teams.php'], requirePermission('manage_ceremonial_teams'), async (req: Request, res: Response) => {
  const actor = res.locals.currentUser;
  const actorName = actor ? `${actor.first_name} ${actor.last_name}`.trim() : 'admin';
  const action = String(req.body.action || 'save');

  if (action === 'delete') {
    const id = Number(req.body.team_id || req.body.id);
    if (!id) {
      req.session.error = 'ไม่พบรหัสชุดเวรพิธีการที่ต้องการลบ';
      res.redirect('/ceremonial-teams');
      return;
    }
    const removed = await store.deleteCeremonialTeam(id);
    if (removed) {
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'DELETE_CEREMONIAL_TEAM',
        'ceremonial_team',
        id,
        `ลบชุดเวรพิธีการ: ${removed.name}`
      );
      req.session.success = `ลบชุดเวรพิธีการ "${removed.name}" เรียบร้อยแล้ว`;
    } else {
      req.session.error = 'ไม่พบชุดเวรพิธีการที่ต้องการลบ';
    }
    res.redirect('/ceremonial-teams');
    return;
  }

  const id = req.body.team_id ? Number(req.body.team_id) : undefined;
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  const leaderId = req.body.leader_id ? Number(req.body.leader_id) : null;
  const sortOrder = req.body.sort_order !== undefined && req.body.sort_order !== '' ? Number(req.body.sort_order) : undefined;
  const rawActive = Array.isArray(req.body.is_active)
    ? req.body.is_active[req.body.is_active.length - 1]
    : req.body.is_active;
  const isActive = rawActive !== undefined ? rawActive === '1' || rawActive === 'on' || rawActive === 'true' : true;

  const rawMembers = req.body.member_ids ?? req.body['member_ids[]'] ?? [];
  const rawList = Array.isArray(rawMembers) ? rawMembers : rawMembers ? [rawMembers] : [];
  const memberIds = Array.from(
    new Set(rawList.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
  );

  if (!name) {
    req.session.error = 'กรุณาระบุชื่อชุดเวรพิธีการ';
    res.redirect('/ceremonial-teams');
    return;
  }

  const saved = await store.saveCeremonialTeam({
    id: id && !Number.isNaN(id) ? id : undefined,
    name,
    description,
    leader_id: leaderId && !Number.isNaN(leaderId) ? leaderId : null,
    member_ids: memberIds,
    is_active: isActive,
    sort_order: sortOrder,
  });

  store.logAudit(
    actor?.username || 'admin',
    actorName,
    id ? 'UPDATE_CEREMONIAL_TEAM' : 'CREATE_CEREMONIAL_TEAM',
    'ceremonial_team',
    saved.id,
    `${id ? 'แก้ไข' : 'เพิ่ม'}ชุดเวรพิธีการ: ${saved.name} (${saved.member_ids.length} ท่าน)`
  );
  req.session.success = `บันทึกชุดเวรพิธีการ "${saved.name}" เรียบร้อยแล้ว`;
  res.redirect('/ceremonial-teams');
});

function renderAuditPage(req: Request, res: Response, template: 'audit' | 'm_audit'): void {
  const startMs = Date.now();
  const data = store.getData();
  const today = formatYMD(getBangkokNow());
  const rawQ = String(req.query.q || '');
  const q = rawQ.trim().toLowerCase();
  const actionFilter = String(req.query.action || '').trim();

  const rawAuditLogs = data.audit_logs || [];
  const allLogs: AuditLogEntry[] = [...rawAuditLogs];

  // Merge historical Saraban activity logs into system audit trail
  try {
    const sarabanDbPath = path.join(process.cwd(), 'uploads', 'db_store.json');
    if (fs.existsSync(sarabanDbPath)) {
      const sRaw = fs.readFileSync(sarabanDbPath, 'utf8');
      const sData = JSON.parse(sRaw);
      if (Array.isArray(sData.system_logs)) {
        sData.system_logs.forEach((sl: any) => {
          const detail = sl.details || sl.detail || '';
          const createdAt = sl.timestamp
            ? formatDateTimeSQL(new Date(sl.timestamp))
            : formatDateTimeSQL(getBangkokNow());
          allLogs.push({
            id: Number(sl.id) || Date.now(),
            username: sl.username || 'saraban',
            actor_name: sl.username || 'งานสารบรรณ',
            action: sl.action || 'SARABAN_ACTION',
            target_type: 'saraban',
            target_id: null,
            detail: sl.ipAddress ? `${detail} [IP: ${sl.ipAddress}]` : detail,
            created_at: createdAt,
          });
        });
      }
    }
  } catch (_) {}

  // Deduplicate and sort descending by created_at
  const seenKey = new Set<string>();
  const unifiedLogs = allLogs.filter(l => {
    const k = `${l.action}_${l.username}_${l.detail}_${l.created_at}`;
    if (seenKey.has(k)) return false;
    seenKey.add(k);
    return true;
  });
  unifiedLogs.sort((a, b) => {
    const tA = new Date(a.created_at || 0).getTime();
    const tB = new Date(b.created_at || 0).getTime();
    if (tB !== tA) return tB - tA;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });

  const filteredLogs = unifiedLogs.filter((log) => {
    if (actionFilter && log.action !== actionFilter) return false;
    if (q) {
      return (
        log.username.toLowerCase().includes(q) ||
        log.actor_name.toLowerCase().includes(q) ||
        log.detail.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const perPage = 30;
  const filteredTotal = filteredLogs.length;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / perPage));
  let currentPage = parseInt(String(req.query.page || '1'), 10);
  if (isNaN(currentPage) || currentPage < 1) currentPage = 1;
  if (currentPage > totalPages) currentPage = totalPages;
  const offset = (currentPage - 1) * perPage;
  const startItem = filteredTotal > 0 ? offset + 1 : 0;
  const endItem = Math.min(offset + perPage, filteredTotal);

  const actionTypes = Array.from(new Set(unifiedLogs.map((l) => l.action)));
  const hasClearableLogs = unifiedLogs.some((l) => l.action !== 'CLEAR_AUDIT_LOGS');
  const lastAuditClear = data.last_audit_clear || null;
  const clearNotice = req.query.cleared === '1'
    ? {
        count: Math.max(0, parseInt(String(req.query.count || '0'), 10) || 0),
        mysqlSaved: req.query.mysql === '1',
        mysqlErr: req.query.mysql_err ? String(req.query.mysql_err).slice(0, 200) : '',
      }
    : null;
  const basePath = template === 'm_audit' ? '/m_audit' : '/audit';
  const buildPageUrl = (p: number): string => {
    const params = new URLSearchParams();
    if (rawQ.trim()) params.set('q', rawQ.trim());
    if (actionFilter) params.set('action', actionFilter);
    if (req.query.vp === 'mobile' && template === 'm_audit') params.set('vp', 'mobile');
    params.set('page', String(p));
    return `${basePath}?${params.toString()}`;
  };

  res.render(template, {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    logs: filteredLogs.slice(offset, offset + perPage),
    totalLogs: allLogs.length,
    hasClearableLogs,
    lastAuditClear,
    clearNotice,
    filteredTotal,
    perPage,
    currentPage,
    totalPages,
    offset,
    startItem,
    endItem,
    buildPageUrl,
    actionTypes,
    q: rawQ,
    actionFilter,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
}

// Audit Trail Page (Desktop)
router.get(['/audit', '/audit.php'], requirePermission('view_audit_log'), (req: Request, res: Response) => {
  if (redirectIfWrongDevice(req, res, 'desktop', '/m_audit')) return;
  renderAuditPage(req, res, 'audit');
});

// Audit Trail Page (Mobile)
router.get(['/m_audit', '/m_audit.php'], requirePermission('view_audit_log'), (req: Request, res: Response) => {
  if (redirectIfWrongDevice(req, res, 'mobile', '/audit')) return;
  renderAuditPage(req, res, 'm_audit');
});

// Clear Audit Logs POST
router.post(['/audit/clear', '/m_audit/clear'], requirePermission('clear_audit_log'), async (req: Request, res: Response) => {
  const user = res.locals.currentUser;
  const username = user?.username || req.session.username || 'system';
  const actorName = user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() : username;
  const result = await store.clearAuditLogsImmediate(username, actorName || username);

  // Also clear Saraban activity logs from db_store.json
  try {
    const sarabanDbPath = path.join(process.cwd(), 'uploads', 'db_store.json');
    if (fs.existsSync(sarabanDbPath)) {
      const sRaw = fs.readFileSync(sarabanDbPath, 'utf8');
      const sData = JSON.parse(sRaw);
      if (Array.isArray(sData.system_logs) && sData.system_logs.length > 0) {
        sData.system_logs = [];
        fs.writeFileSync(sarabanDbPath, JSON.stringify(sData), 'utf8');
      }
    }
  } catch (_) {}

  const isMob = req.body.viewport === 'mobile' || req.headers.referer?.includes('m_audit');
  const params = new URLSearchParams({
    cleared: '1',
    count: String(result.clearedCount),
    mysql: result.mysqlSaved ? '1' : '0',
  });
  if (result.mysqlError) {
    params.set('mysql_err', result.mysqlError.slice(0, 160));
  }
  res.redirect(`${isMob ? '/m_audit' : '/audit'}?${params.toString()}`);
});

function buildOnlineUsersSnapshot(req: Request) {
  const onlineList = getActiveSessionsList();
  const data = store.getData();
  const usersMap = new Map((data.users || []).map((u) => [u.username.toLowerCase(), u]));
  const currentSid = req.sessionId || '';

  const uniqueUsernames = new Set<string>();
  const roleCounts = { admin: 0, editor: 0, user: 0 };
  const statusCounts = { active: 0, idle: 0, away: 0 };
  const deviceCounts = { desktop: 0, mobile: 0, tablet: 0 };
  const hotspotMap = new Map<string, { path: string; label: string; icon: string; count: number }>();

  const onlineUsers = onlineList.map((item) => {
    const uname = (item.username || '').toLowerCase();
    if (uname) uniqueUsernames.add(uname);
    const user = uname ? usersMap.get(uname) : undefined;
    const fullName = user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() : item.username;
    const avatar = user?.profile_image || user?.avatar || null;
    const department = user?.department || '-';
    const position = user?.position || '-';
    const isCurrentSession = Boolean(currentSid && item.fullSessionId === currentSid);

    if (item.role === 'admin') roleCounts.admin++;
    else if (item.role === 'editor') roleCounts.editor++;
    else roleCounts.user++;

    if (item.status === 'active') statusCounts.active++;
    else if (item.status === 'idle') statusCounts.idle++;
    else statusCounts.away++;

    if (item.deviceType === 'mobile') deviceCounts.mobile++;
    else if (item.deviceType === 'tablet') deviceCounts.tablet++;
    else deviceCounts.desktop++;

    const hotspotKey = item.currentPageLabel || item.currentPage || '/';
    const existingHotspot = hotspotMap.get(hotspotKey);
    if (existingHotspot) {
      existingHotspot.count++;
    } else {
      hotspotMap.set(hotspotKey, {
        path: item.currentPage,
        label: item.currentPageLabel,
        icon: item.currentPageIcon,
        count: 1,
      });
    }

    return {
      ...item,
      fullName: fullName || 'ไม่ระบุชื่อ',
      avatar,
      department,
      position,
      isCurrentSession,
    };
  });

  const hotspots = Array.from(hotspotMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    onlineUsers,
    stats: {
      totalSessions: onlineUsers.length,
      uniqueUsers: uniqueUsernames.size,
      activeCount: statusCounts.active,
      idleCount: statusCounts.idle,
      awayCount: statusCounts.away,
      roleCounts,
      deviceCounts,
      hotspots,
    },
  };
}

// Online Users Tracking Page
router.get(['/online-users', '/online_users.php'], requirePermission('view_online_users'), async (req: Request, res: Response) => {
  const startMs = Date.now();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const snapshot = buildOnlineUsersSnapshot(req);
  const role = res.locals.currentUser?.role;

  res.render('online_users', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    onlineUsers: snapshot.onlineUsers,
    totalOnline: snapshot.stats.totalSessions,
    stats: snapshot.stats,
    currentSessionId: req.sessionId || '',
    canKickSessions: hasPermission(role, 'terminate_online_sessions'),
    canViewAudit: hasPermission(role, 'view_audit_log'),
    canManageSystemSettings: hasPermission(role, 'manage_system_settings'),
    updatedTimeHMS: formatHMS(now),
    serverNow: Date.now(),
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

// Real-Time Server-Sent Events (SSE) Stream (Purely Event-Driven)
router.get('/api/online-users/stream', requirePermission('view_online_users'), (req: Request, res: Response) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform, private',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  res.write(': sse connected\n\n');

  let isClosed = false;
  let lastStructuralSig = '';

  const computeSignature = (snapshot: ReturnType<typeof buildOnlineUsersSnapshot>) =>
    snapshot.onlineUsers
      .map((u) => `${u.fullSessionId}|${u.currentPage}|${u.status}|${u.visibilityState}|${u.recentPages?.length || 0}`)
      .join(';');

  const sendSnapshot = (force = false) => {
    if (isClosed || res.writableEnded) return;
    try {
      const now = getBangkokNow();
      const snapshot = buildOnlineUsersSnapshot(req);
      const sig = computeSignature(snapshot);
      if (!force && sig === lastStructuralSig) return false;
      lastStructuralSig = sig;
      const payload = JSON.stringify({
        ok: true,
        updatedAt: formatHMS(now),
        serverNow: Date.now(),
        ...snapshot,
      });
      res.write(`data: ${payload}\n\n`);
      return true;
    } catch {
      return false;
    }
  };

  sendSnapshot(true);

  const onPresenceChange = () => {
    sendSnapshot(false);
  };

  presenceEmitter.on('change', onPresenceChange);

  // Silent keepalive every 20s; pushes data only if a user's active/idle/away status threshold changed
  const keepalive = setInterval(() => {
    if (isClosed || res.writableEnded) return;
    const pushed = sendSnapshot(false);
    if (!pushed) {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // Ignore closed socket
      }
    }
  }, 20000);

  req.on('close', () => {
    isClosed = true;
    clearInterval(keepalive);
    presenceEmitter.off('change', onPresenceChange);
  });
});

// Snapshot API
router.get('/api/online-users', requirePermission('view_online_users'), (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const now = getBangkokNow();
  const snapshot = buildOnlineUsersSnapshot(req);
  res.json({
    ok: true,
    updatedAt: formatHMS(now),
    serverNow: Date.now(),
    ...snapshot,
  });
});

// Presence Heartbeat API
router.post('/api/presence/ping', requireAuth, (req: Request, res: Response) => {
  const sid = req.sessionId || '';
  const visibility = typeof req.body?.visibility === 'string' ? req.body.visibility : 'visible';
  const ok = updateSessionPresenceHeartbeat(sid, visibility);
  res.json({ ok });
});

router.post('/online-users/terminate', requirePermission('terminate_online_sessions'), async (req: Request, res: Response) => {
  const fullSid = String(req.body.session_id || '').trim();
  const wantsJson = String(req.headers.accept || '').includes('application/json') || req.xhr;
  if (!fullSid) {
    if (wantsJson) {
      res.status(400).json({ ok: false, message: 'ไม่พบรหัสเซสชัน' });
      return;
    }
    res.redirect('/online-users');
    return;
  }
  if (req.sessionId && fullSid === req.sessionId) {
    const msg = 'ไม่สามารถตัดการเชื่อมต่อเซสชันที่ท่านกำลังใช้งานอยู่ในขณะนี้ได้';
    if (wantsJson) {
      res.status(400).json({ ok: false, message: msg });
      return;
    }
    req.session.error = msg;
    res.redirect('/online-users');
    return;
  }

  const result = terminateSessionById(fullSid);
  if (result.ok) {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() : 'ผู้ดูแลระบบ';
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'TERMINATE_SESSION',
      'session',
      fullSid.substring(0, 8),
      `ยุติเซสชันผู้ใช้งาน ${result.username ? '@' + result.username + ' ' : ''}(${fullSid.substring(0, 8)}...)`
    );
    if (wantsJson) {
      res.json({ ok: true, message: `ยุติเซสชันของ ${result.username || 'ผู้ใช้งาน'} เรียบร้อยแล้ว` });
      return;
    }
    req.session.success = 'ยุติเซสชันผู้ใช้งานเรียบร้อยแล้ว';
  } else if (wantsJson) {
    res.status(404).json({ ok: false, message: 'เซสชันนี้หมดอายุหรือออกจากระบบไปแล้ว' });
    return;
  }
  res.redirect('/online-users');
});

router.post('/api/online-users/terminate-others', requirePermission('terminate_online_sessions'), async (req: Request, res: Response) => {
  const removed = terminateAllOtherSessions(req.sessionId);
  if (removed > 0) {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() : 'ผู้ดูแลระบบ';
    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'TERMINATE_OTHER_SESSIONS',
      'session',
      null,
      `ยุติเซสชันผู้ใช้งานอื่นทั้งหมดจำนวน ${removed} เซสชัน`
    );
  }
  res.json({
    ok: true,
    removed,
    message: removed > 0
      ? `ยุติเซสชันอื่นทั้งหมด ${removed} เซสชันเรียบร้อยแล้ว`
      : 'ไม่มีเซสชันอื่นที่กำลังเชื่อมต่ออยู่ในขณะนี้',
  });
});

// ── User Manual Admin APIs (Save, Reset Defaults, Upload / Live Capture Screenshot) ──
router.post('/api/manual/save', requirePermission('manage_manual'), async (req: Request, res: Response) => {
  try {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
    if (!body) {
      res.status(400).json({ ok: false, message: 'ข้อมูลคู่มือไม่ถูกต้อง' });
      return;
    }

    const actor = res.locals.currentUser;
    const actorName = actor
      ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username
      : 'admin';

    const result = await store.saveUserManualImmediate(
      {
        title: typeof body.title === 'string' ? body.title : undefined,
        subtitle: typeof body.subtitle === 'string' ? body.subtitle : undefined,
        version: typeof body.version === 'string' ? body.version : undefined,
        intro: typeof body.intro === 'string' ? body.intro : undefined,
        chapters: Array.isArray(body.chapters) ? (body.chapters as never) : undefined,
      },
      actorName
    );

    if (result.mysqlConfigured && !result.mysqlSaved) {
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'UPDATE_USER_MANUAL',
        'user_manual',
        null,
        `อัปเดตคู่มือการใช้งานไม่สำเร็จ (MySQL Error: ${result.mysqlError || 'ไม่สามารถเชื่อมต่อได้'})`
      );
      res.status(503).json({
        ok: false,
        mysqlSaved: false,
        mysqlConfigured: true,
        mysqlError: result.mysqlError || null,
        message: `บันทึกข้อมูลลงฐานข้อมูล MySQL ไม่สำเร็จ: ${result.mysqlError || 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้'}`,
      });
      return;
    }

    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'UPDATE_USER_MANUAL',
      'user_manual',
      null,
      `อัปเดตคู่มือการใช้งาน (${result.manual.chapters.length} หมวด${result.mysqlSaved ? ' · บันทึก MySQL แล้ว' : ' · โหมดสำรองในเครื่อง'})`
    );

    res.json({
      ok: true,
      manual: result.manual,
      mysqlSaved: result.mysqlSaved,
      mysqlConfigured: result.mysqlConfigured,
      mysqlError: result.mysqlError || null,
      message: result.mysqlSaved
        ? 'บันทึกข้อมูลลงฐานข้อมูล MySQL เรียบร้อยแล้ว'
        : 'บันทึกข้อมูลเรียบร้อยแล้ว (โหมดสำรองในเครื่อง)',
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถบันทึกคู่มือได้',
    });
  }
});

router.post('/api/manual/reset', requirePermission('manage_manual'), async (_req: Request, res: Response) => {
  try {
    const actor = res.locals.currentUser;
    const actorName = actor
      ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username
      : 'admin';

    const result = await store.resetUserManualToDefaultsImmediate(actorName);
    if (result.mysqlConfigured && !result.mysqlSaved) {
      store.logAudit(
        actor?.username || 'admin',
        actorName,
        'RESET_USER_MANUAL',
        'user_manual',
        null,
        `รีเซ็ตคู่มือการใช้งานไม่สำเร็จ (MySQL Error: ${result.mysqlError || 'ไม่สามารถเชื่อมต่อได้'})`
      );
      res.status(503).json({
        ok: false,
        mysqlSaved: false,
        mysqlConfigured: true,
        mysqlError: result.mysqlError || null,
        message: `รีเซ็ตคู่มือลงฐานข้อมูล MySQL ไม่สำเร็จ: ${result.mysqlError || 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้'}`,
      });
      return;
    }

    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'RESET_USER_MANUAL',
      'user_manual',
      null,
      `รีเซ็ตคู่มือการใช้งานเป็นค่าเริ่มต้น (${result.manual.chapters.length} หมวด${result.mysqlSaved ? ' · บันทึก MySQL แล้ว' : ' · โหมดสำรองในเครื่อง'})`
    );

    res.json({
      ok: true,
      manual: result.manual,
      mysqlSaved: result.mysqlSaved,
      mysqlConfigured: result.mysqlConfigured,
      mysqlError: result.mysqlError || null,
      message: result.mysqlSaved
        ? 'รีเซ็ตคู่มือการใช้งานและบันทึกลงฐานข้อมูล MySQL เรียบร้อยแล้ว'
        : 'รีเซ็ตคู่มือการใช้งานเป็นค่าเริ่มต้นเรียบร้อยแล้ว (โหมดสำรองในเครื่อง)',
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถรีเซ็ตคู่มือได้',
    });
  }
});

router.post('/api/manual/upload-screenshot', requirePermission('manage_manual'), (req: Request, res: Response) => {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();

  // Case A: JSON Base64 payload (Live iframe capture via html2canvas or Ctrl+V clipboard paste)
  if (contentType.includes('application/json')) {
    (async () => {
      try {
        const body = (req.body || {}) as Record<string, unknown>;
        const rawB64 = String(body.imageBase64 || '').trim();
        if (!rawB64 || !/^data:image\/(png|jpe?g|webp|gif|bmp|avif);base64,/i.test(rawB64)) {
          res.status(400).json({ ok: false, message: 'รูปแบบข้อมูลรูปภาพ Base64 ไม่ถูกต้อง' });
          return;
        }
        if (rawB64.length > 15 * 1024 * 1024) {
          res.status(400).json({ ok: false, message: 'ไฟล์รูปภาพมีขนาดใหญ่เกินกำหนด (สูงสุด 12 MB)' });
          return;
        }
        const rawSlug = String(body.filename || 'capture')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 48) || 'capture';
        const baseName = `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${rawSlug}`;
        const saved = await saveBase64ImageAsWebp(rawB64, ensureManualUploadDir(), baseName, 'manual');
        if (!saved) {
          res.status(400).json({ ok: false, message: 'ไม่สามารถประมวลผลรูปภาพได้' });
          return;
        }
        const url = getUploadUrl(toRelativeUploadPath(saved.filePath));
        res.json({ ok: true, url, filename: saved.fileName, size: saved.size });
      } catch (err) {
        res.status(500).json({
          ok: false,
          message: err instanceof Error ? err.message : 'บันทึกรูปภาพหน้าเว็บไม่สำเร็จ',
        });
      }
    })();
    return;
  }

  // Case B: Multipart File Upload
  manualScreenshotUpload.single('image')(req, res, async (err) => {
    if (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'อัปโหลดรูปภาพไม่สำเร็จ' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ ok: false, message: 'ไม่พบไฟล์รูปภาพ' });
      return;
    }
    try {
      await convertMulterFileToWebp(req.file, 'manual');
      const url = getUploadUrl(toRelativeUploadPath(req.file.path));
      res.json({ ok: true, url, filename: req.file.originalname, size: req.file.size });
    } catch (procErr) {
      res.status(500).json({
        ok: false,
        message: procErr instanceof Error ? procErr.message : 'ประมวลผลรูปภาพไม่สำเร็จ',
      });
    }
  });
});

// ════════════════════════════════════════════════════════════════
// Fail2Ban Security & IP Ban Management API
// ════════════════════════════════════════════════════════════════
router.get('/api/fail2ban', requirePermission('manage_fail2ban'), (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const currentIp = getNormalizedClientIp(req);
  res.json({
    ok: true,
    ...getFail2BanDashboardPayload(currentIp),
  });
});

router.post('/api/fail2ban/config', requirePermission('manage_fail2ban'), async (req: Request, res: Response) => {
  try {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username : 'admin';
    const body = (req.body || {}) as Record<string, unknown>;
    const result = await updateFail2BanConfigImmediate(
      {
        enabled: body.enabled,
        max_attempts: body.max_attempts,
        find_time_minutes: body.find_time_minutes,
        ban_duration_minutes: body.ban_duration_minutes,
        permanent_ban: body.permanent_ban,
        whitelist_ips: body.whitelist_ips,
        log_failed_attempts: body.log_failed_attempts,
      },
      actor?.username || 'admin',
      actorName
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, message: result.message });
      return;
    }
    res.json({
      ok: true,
      mysqlSaved: result.mysqlSaved,
      message: result.message,
      ...getFail2BanDashboardPayload(getNormalizedClientIp(req)),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่า Fail2Ban ได้',
    });
  }
});

router.post('/api/fail2ban/ban', requirePermission('manage_fail2ban'), async (req: Request, res: Response) => {
  try {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username : 'admin';
    const body = (req.body || {}) as Record<string, unknown>;
    const currentIp = getNormalizedClientIp(req);
    const result = await manualBanIpImmediate(
      String(body.ip || ''),
      body.duration_minutes,
      body.reason,
      actor?.username || 'admin',
      actorName,
      currentIp
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, message: result.message });
      return;
    }
    res.json({
      ok: true,
      mysqlSaved: result.mysqlSaved,
      message: result.message,
      ...getFail2BanDashboardPayload(currentIp),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถแบน IP ได้',
    });
  }
});

router.post('/api/fail2ban/unban', requirePermission('manage_fail2ban'), async (req: Request, res: Response) => {
  try {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username : 'admin';
    const body = (req.body || {}) as Record<string, unknown>;
    const currentIp = getNormalizedClientIp(req);
    const result = await unbanIpImmediate(String(body.ip || ''), actor?.username || 'admin', actorName);
    if (!result.ok) {
      res.status(400).json({ ok: false, message: result.message });
      return;
    }
    res.json({
      ok: true,
      mysqlSaved: result.mysqlSaved,
      message: result.message,
      ...getFail2BanDashboardPayload(currentIp),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถปลดแบน IP ได้',
    });
  }
});

router.post('/api/fail2ban/unban-all', requirePermission('manage_fail2ban'), async (req: Request, res: Response) => {
  try {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username : 'admin';
    const currentIp = getNormalizedClientIp(req);
    const result = await unbanAllIpsImmediate(actor?.username || 'admin', actorName);
    res.json({
      ok: true,
      mysqlSaved: result.mysqlSaved,
      removedBans: result.removedBans,
      message: result.message,
      ...getFail2BanDashboardPayload(currentIp),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถปลดแบน IP ทั้งหมดได้',
    });
  }
});

router.post('/api/fail2ban/clear-attempts', requirePermission('manage_fail2ban'), async (req: Request, res: Response) => {
  try {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username : 'admin';
    const body = (req.body || {}) as Record<string, unknown>;
    const targetIp = body.ip ? String(body.ip).trim() : null;
    const currentIp = getNormalizedClientIp(req);
    const result = await clearFailedAttemptsImmediate(targetIp, actor?.username || 'admin', actorName);
    if (!result.ok) {
      res.status(400).json({ ok: false, message: result.message });
      return;
    }
    res.json({
      ok: true,
      mysqlSaved: result.mysqlSaved,
      message: result.message,
      ...getFail2BanDashboardPayload(currentIp),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถล้างตัวนับความผิดพลาดได้',
    });
  }
});

// ════════════════════════════════════════════════════════════════
// Google Authenticator (TOTP 2FA) System Policy API
// ════════════════════════════════════════════════════════════════
router.get('/api/settings/totp', requirePermission('manage_system_totp'), (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    config: getTotpSystemConfig(),
    stats: getTotpAdoptionStats(),
  });
});

router.post('/api/settings/totp', requirePermission('manage_system_totp'), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const actor = res.locals.currentUser;
    const actorName = actor ? `${actor.first_name || ''} ${actor.last_name || ''}`.trim() || actor.username : 'admin';
    const body = (req.body || {}) as Record<string, unknown>;

    const enabled =
      body.totp_system_enabled === true ||
      body.totp_system_enabled === '1' ||
      body.totp_system_enabled === 'true' ||
      body.totp_system_enabled === 'on';
    const enforceMode = normalizeTotpEnforceMode(body.totp_enforce_mode);
    const issuerName = String(body.totp_issuer_name || '')
      .replace(/[:\r\n]+/g, ' ')
      .trim()
      .slice(0, 80);
    const allowBackupCodes =
      body.totp_allow_backup_codes === true ||
      body.totp_allow_backup_codes === '1' ||
      body.totp_allow_backup_codes === 'true' ||
      body.totp_allow_backup_codes === 'on';
    const rawWindow = Number(body.totp_window_steps ?? 1);
    const windowSteps = rawWindow === 0 || rawWindow === 2 ? rawWindow : 1;

    const saveRes = await store.saveSystemSettingsImmediate({
      totp_system_enabled: enabled,
      totp_enforce_mode: enforceMode,
      totp_issuer_name: issuerName,
      totp_allow_backup_codes: allowBackupCodes,
      totp_window_steps: windowSteps,
    });

    const enforceLabels: Record<string, string> = {
      optional: 'ให้ผู้ใช้เลือกเปิดเองได้ตามสมัครใจ',
      admin: 'บังคับเฉพาะ Admin',
      admin_editor: 'บังคับ Admin และ Editor',
      all: 'บังคับผู้ใช้งานทุกคน',
    };

    store.logAudit(
      actor?.username || 'admin',
      actorName,
      'UPDATE_TOTP_SETTINGS',
      'system',
      null,
      `${enabled ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}ฟังก์ชัน Google Authenticator (2FA) · นโยบาย: ${enforceLabels[enforceMode] || enforceMode} · Backup Codes: ${allowBackupCodes ? 'เปิด' : 'ปิด'}`
    );

    res.json({
      ok: true,
      mysqlSaved: saveRes.mysqlSaved,
      config: getTotpSystemConfig(),
      stats: getTotpAdoptionStats(),
      message: enabled
        ? 'บันทึกและเปิดใช้งานระบบ Google Authenticator (2FA) เรียบร้อยแล้ว'
        : 'บันทึกและปิดการใช้งานระบบ Google Authenticator (2FA) เรียบร้อยแล้ว',
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'ไม่สามารถบันทึกการตั้งค่า Google Authenticator ได้',
    });
  }
});

export default router;
