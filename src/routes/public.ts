import { Router, Request, Response } from 'express';
import { store } from '../db/store.ts';
import {
  THAI_MONTHS_FULL,
  THAI_MONTHS_SHORT,
  getBangkokNow,
  formatYMD,
  formatHMS,
  formatDateTimeSQL,
  formatThaiDate,
  formatThaiShortDate,
  formatTimeHM,
  getFileIcon,
  formatFileSize,
  getRealFileSize,
  resolveMobileCategoryIcon,
} from '../utils/thai.ts';
import { classifyDutyCategory, isDutyStatusCurrentOrUpcoming } from '../utils/dutyStatus.ts';
import { formatChangelogEntryContent } from '../utils/changelogHtml.ts';
import { formatLegalContentToHtml } from '../utils/legalDefaults.ts';
import {
  CAPTURABLE_APP_ROUTES,
  MANUAL_CATEGORY_META,
  ManualDeviceMode,
  ManualPreviewScope,
  adaptManualTextForDevice,
  filterManualChaptersForUser,
} from '../utils/manualDefaults.ts';
import { PERMISSION_DEFINITIONS } from '../utils/permissions.ts';
import { appendDeviceQuery, enforceLoggedInPermission, getCachedProfileContext, hasPermission, isEffectiveMobile, isMobileOrTablet, redirectIfWrongDevice, requireAnyPermission } from '../middleware/auth.ts';
import {
  findMatchingCeremonialTeam,
  getEffectivePersonPosition,
  getPersonHeadSortRank,
  isCollectivePersonName,
  stripPostponeNoticeFromDescription,
} from '../utils/personnelGroups.ts';
import { AssigneeTagItem, createAssigneeTagResolver } from '../utils/assigneeTags.ts';
import { createCompactOperatorResolver } from '../utils/personProfile.ts';
import { getEventAttachmentSizes, getEventAttachments, getUploadDisplayName, getUploadUrl } from '../utils/uploads.ts';
import { buildNotificationsFeed } from '../services/notificationService.ts';
import { getGoogleCalendarSyncStatus } from '../services/googleCalendarService.ts';
import { getSystemResourceMetrics } from '../utils/systemMetrics.ts';
import { ChangeType, EventItem, LegalDocumentType, ResponsiblePerson } from '../types.ts';
import { appCache, CACHE_TAGS } from '../cache/index.ts';

function getGcalSyncedIdsPublicSet(): Set<number> {
  const data = store.getData();
  const cv = store.getContentVersion();
  const logLen = (data.sync_activity_logs || []).length;
  return appCache.getOrSetSync<Set<number>>(
    `idx:pubGcalSynced:v${cv}:${logLen}`,
    60_000,
    () => {
      const gcalSyncedIds = new Set<number>();
      for (const log of data.sync_activity_logs || []) {
        if (log.channel === 'google_calendar' && log.status === 'success' && log.entity_type === 'event' && log.entity_id) {
          gcalSyncedIds.add(Number(log.entity_id));
        }
      }
      return gcalSyncedIds;
    },
    { tags: [CACHE_TAGS.EVENTS] }
  );
}

function buildEventAttachmentItems(ev: EventItem) {
  const files = getEventAttachments(ev);
  const sizes = getEventAttachmentSizes(ev);
  return files.map((fp, idx) => {
    const displayName = getUploadDisplayName(fp);
    const realSize = getRealFileSize(fp);
    const effectiveSize = realSize ?? sizes[idx] ?? null;
    const ext =
      displayName && displayName.includes('.')
        ? (displayName.split('.').pop() || '').toUpperCase()
        : 'FILE';
    return {
      file_name: fp,
      file_url: getUploadUrl(fp),
      file_display_name: displayName,
      file_icon: getFileIcon(fp),
      mobile_file_icon: getMobileFileIcon(displayName),
      file_ext: ext || 'FILE',
      file_size: effectiveSize,
      formatted_size: formatFileSize(effectiveSize),
    };
  });
}

const router = Router();

const MOBILE_THAI_HOLIDAYS_FALLBACK: Record<string, string> = {
  '2025-01-01': 'วันปีใหม่',
  '2025-02-12': 'วันมาฆบูชา',
  '2025-04-06': 'วันจักรี',
  '2025-04-13': 'วันสงกรานต์',
  '2025-04-14': 'วันสงกรานต์',
  '2025-04-15': 'วันสงกรานต์',
  '2025-05-01': 'วันแรงงาน',
  '2025-05-05': 'วันฉัตรมงคล',
  '2025-05-11': 'วันวิสาขบูชา',
  '2025-06-03': 'วันเฉลิมพระชนมพรรษา ส.ก.',
  '2025-07-10': 'วันอาสาฬหบูชา',
  '2025-07-11': 'วันเข้าพรรษา',
  '2025-07-28': 'วันเฉลิมพระชนมพรรษา ร.10',
  '2025-08-12': 'วันแม่แห่งชาติ',
  '2025-10-13': 'วันสวรรคต ร.9',
  '2025-10-23': 'วันปิยมหาราช',
  '2025-12-05': 'วันพ่อแห่งชาติ',
  '2025-12-10': 'วันรัฐธรรมนูญ',
  '2025-12-31': 'วันสิ้นปี',
  '2026-01-01': 'วันปีใหม่',
  '2026-03-03': 'วันมาฆบูชา',
  '2026-04-06': 'วันจักรี',
  '2026-04-13': 'วันสงกรานต์',
  '2026-04-14': 'วันสงกรานต์',
  '2026-04-15': 'วันสงกรานต์',
  '2026-05-01': 'วันแรงงาน',
  '2026-05-05': 'วันฉัตรมงคล',
  '2026-05-31': 'วันวิสาขบูชา',
  '2026-06-03': 'วันเฉลิมพระชนมพรรษา ส.ก.',
  '2026-07-28': 'วันเฉลิมพระชนมพรรษา ร.10',
  '2026-07-29': 'วันอาสาฬหบูชา',
  '2026-07-30': 'วันเข้าพรรษา',
  '2026-08-12': 'วันแม่แห่งชาติ',
  '2026-10-13': 'วันสวรรคต ร.9',
  '2026-10-23': 'วันปิยมหาราช',
  '2026-12-05': 'วันพ่อแห่งชาติ',
  '2026-12-10': 'วันรัฐธรรมนูญ',
  '2026-12-31': 'วันสิ้นปี',
};

function getMobileCategoryColor(name: string): string {
  const map: Array<[string, string]> = [
    ['ประชุม', '#1e6fa8'],
    ['ตรวจราชการ', '#0d7a5a'],
    ['อบรม', '#c07b00'],
    ['สัมมนา', '#c0392b'],
    ['กิจกรรม', '#1a7a8a'],
    ['ปฏิบัติการ', '#4a5568'],
    ['ฉุกเฉิน', '#9b2c2c'],
    ['รับรอง', '#553c7b'],
    ['เดินทาง', '#2c5f8a'],
  ];
  for (const [k, color] of map) {
    if (name.includes(k)) return color;
  }
  return '#3a5a7a';
}

function getMobileFileIcon(fileName: string | null | undefined): string {
  if (!fileName) return 'file-earmark';
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'pdf') return 'filetype-pdf';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'file-image';
  if (['doc', 'docx'].includes(ext)) return 'filetype-doc';
  if (['xls', 'xlsx'].includes(ext)) return 'filetype-xlsx';
  return 'file-earmark';
}

function countWorkdays(startYmd: string, endYmd: string): number {
  if (!startYmd || !endYmd) return 0;
  const sp = startYmd.split('-').map(Number);
  const ep = endYmd.split('-').map(Number);
  if (sp.length !== 3 || ep.length !== 3) return 0;
  const cur = new Date(sp[0], sp[1] - 1, sp[2]);
  const end = new Date(ep[0], ep[1] - 1, ep[2]);
  if (isNaN(cur.getTime()) || isNaN(end.getTime())) return 0;
  let days = 0;
  while (cur <= end && days < 3660) {
    const dow = cur.getDay();
    if (dow >= 1 && dow <= 5) days++;
    cur.setDate(cur.getDate() + 1);
  }
  return days;
}

function formatLeaveDateRange(startDt: string | null | undefined, endDt: string | null | undefined): string {
  const fmtPart = (dt: string | null | undefined) => {
    if (!dt) return { ymd: '', label: '—' };
    const clean = dt.trim().replace('T', ' ');
    const ymd = clean.slice(0, 10);
    const parts = ymd.split('-').map(Number);
    if (parts.length !== 3) return { ymd, label: dt };
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    if (isNaN(d.getTime())) return { ymd, label: dt };
    const mShort = THAI_MONTHS_SHORT[d.getMonth()] || '';
    const dateLabel = `${d.getDate()} ${mShort} ${d.getFullYear() + 543}`;
    return { ymd, label: dateLabel };
  };
  const s = fmtPart(startDt);
  const e = fmtPart(endDt);
  if (!endDt || s.ymd === e.ymd) return s.label;
  return `${s.label} – ${e.label}`;
}

function hmsToSeconds(hms: string | null | undefined): number | null {
  if (!hms) return null;
  const parts = hms.split(':').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return null;
  return parts[0] * 3600 + parts[1] * 60 + (parts[2] || 0);
}

let lastDutyExpireCheckMs = 0;

function getActiveLeaves(_today: string): Array<
  ResponsiblePerson & {
    status_category: 'normal' | 'leave' | 'travel';
    leave_id?: number;
    travel_id?: number;
    avatar?: string;
    is_upcoming?: boolean;
  }
> {
  const nowMs = Date.now();
  if (nowMs - lastDutyExpireCheckMs > 30000) {
    lastDutyExpireCheckMs = nowMs;
    if (store.expireCompletedDutyStatusesSync() > 0) {
      void store.expireCompletedDutyStatusesMySql();
    }
  }
  const nowSQL = formatDateTimeSQL(getBangkokNow());
  const records = store.getAwayRecords({ nowSQL, alertMode: true });
  const { profileLookup: lookup } = getCachedProfileContext();
  return records.map((rec) => {
    const fullName = lookup.resolvePersonName(rec) || rec.name;
    const avatar = lookup.resolvePersonAvatar(rec).avatar;
    const startNorm = String(rec.start_datetime || '').trim().replace('T', ' ').slice(0, 19);
    const is_upcoming = Boolean(startNorm && startNorm > nowSQL);
    return { ...rec, name: fullName, avatar, is_upcoming };
  });
}

function isPublicEventPrivate(ev: { is_private?: boolean | number; title?: string; description?: string }): boolean {
  if (ev.is_private === true || ev.is_private === 1) return true;
  const t = String(ev.title || '').trim().toLowerCase();
  const d = String(ev.description || '').trim().toLowerCase();
  return (
    t.startsWith('[ลับ]') ||
    t.startsWith('[ภายใน]') ||
    t.startsWith('[private]') ||
    d.includes('#private') ||
    d.includes('#ลับ') ||
    d.includes('#ภายใน')
  );
}

function getActiveUpcomingEvents(today: string, nowTime: string, includePrivate = false): EventItem[] {
  const data = store.getData();
  return data.events
    .filter((ev) => {
      if (ev.is_deleted) return false;
      if (!ev.date) return false;
      if (ev.status === 'เลื่อน' || ev.status === 'ยกเลิก') return false;
      if (!includePrivate && isPublicEventPrivate(ev)) return false;
      if (ev.date > today) return true;
      if (ev.date === today) {
        return !ev.time_to || ev.time_to >= nowTime;
      }
      return false;
    })
    .sort((a, b) => {
      const da = a.date || '';
      const db = b.date || '';
      if (da !== db) return da.localeCompare(db);
      return (a.time_from || '').localeCompare(b.time_from || '');
    });
}

function getCompletedTodayCount(today: string, nowTime: string, includePrivate = false): number {
  const data = store.getData();
  return data.events.filter((ev) => {
    if (ev.is_deleted) return false;
    if (!includePrivate && isPublicEventPrivate(ev)) return false;
    if (ev.date !== today) return false;
    if (ev.status === 'เลื่อน' || ev.status === 'ยกเลิก') return false;
    return Boolean(ev.time_to && ev.time_to < nowTime);
  }).length;
}

// SEO: robots.txt & sitemap.xml
router.get('/robots.txt', (_req: Request, res: Response) => {
  const origin = String(res.locals.requestOrigin || '').replace(/\/+$/, '');
  const lines = [
    'User-agent: *',
    'Allow: /',
    'Allow: /core',
    'Allow: /schedule',
    'Allow: /desktop',
    'Allow: /m_schedule',
    'Allow: /calendar',
    'Allow: /cards',
    'Allow: /shows',
    'Allow: /manual',
    'Allow: /privacy',
    'Allow: /terms',
    'Disallow: /api/',
    'Disallow: /login',
    'Disallow: /logout',
    'Disallow: /dashboard',
    'Disallow: /m_dashboard',
    'Disallow: /manage',
    'Disallow: /m_manage',
    'Disallow: /setting',
    'Disallow: /m_setting',
    'Disallow: /permissions',
    'Disallow: /m_permissions',
    'Disallow: /system-settings',
    'Disallow: /m_system_settings',
    'Disallow: /audit',
    'Disallow: /m_audit',
    'Disallow: /trash',
    'Disallow: /backup',
    'Disallow: /integrations',
    'Disallow: /smart-updates',
    'Disallow: /online-users',
    'Disallow: /old_events',
    'Disallow: /m_old_events',
    ...(origin ? ['', `Sitemap: ${origin}/sitemap.xml`] : []),
  ];
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('text/plain; charset=utf-8').send(lines.join('\n') + '\n');
});

router.get('/sitemap.xml', (_req: Request, res: Response) => {
  const origin = String(res.locals.requestOrigin || '').replace(/\/+$/, '');
  const today = formatYMD(getBangkokNow());
  const urls: Array<{ path: string; changefreq: string; priority: string }> = [
    { path: '/', changefreq: 'daily', priority: '1.0' },
    { path: '/core', changefreq: 'daily', priority: '1.0' },
    { path: '/schedule', changefreq: 'hourly', priority: '0.9' },
    { path: '/desktop', changefreq: 'hourly', priority: '0.9' },
    { path: '/m_schedule', changefreq: 'hourly', priority: '0.9' },
    { path: '/calendar', changefreq: 'daily', priority: '0.8' },
    { path: '/cards', changefreq: 'daily', priority: '0.8' },
    { path: '/shows', changefreq: 'hourly', priority: '0.8' },
    { path: '/manual', changefreq: 'weekly', priority: '0.6' },
    { path: '/privacy', changefreq: 'monthly', priority: '0.4' },
    { path: '/terms', changefreq: 'monthly', priority: '0.4' },
  ];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((u) => {
      const loc = `${origin}${u.path}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `  <url><loc>${loc}</loc><lastmod>${today}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`;
    }),
    '</urlset>',
  ].join('\n');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/xml; charset=utf-8').send(xml + '\n');
});

// Splash / entry router (routes into EDMS Core portal)
router.get(['/', '/index', '/index.php'], (req: Request, res: Response) => {
  res.render('index', {
    versionText: 'v' + store.getLatestVersion(),
    isMobile: isMobileOrTablet(req),
  });
});

// Desktop public schedule view (supports both /schedule and /desktop identically)
router.get(['/schedule', '/desktop', '/index_desktop.php'], enforceLoggedInPermission('page_home'), async (req: Request, res: Response) => {
  if (redirectIfWrongDevice(req, res, 'desktop', '/m_schedule')) return;
  await store.ensureSynced();
  const startMs = Date.now();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const canViewPrivate = Boolean(
    res.locals.currentUser && hasPermission(res.locals.currentUser.role, 'view_private_live_board')
  );
  const bucket30s = Math.floor(Date.now() / 30_000);
  const cacheKey = `vm:desktop:v${store.getContentVersion()}:${canViewPrivate ? 'priv' : 'pub'}:${today}:b${bucket30s}`;

  const vm = appCache.getOrSetSync(
    cacheKey,
    30_000,
    () => {
      const tomorrowDate = new Date(now.getTime() + 86400000);
      const tomorrowYmd = formatYMD(tomorrowDate);
      const nowTime = formatHMS(now);
      const currentDateThai = formatThaiDate(today, true, true);
      const currentVersion = store.getLatestVersion();

      const allData = store.getData();
      const { profileLookup } = getCachedProfileContext();
      const catMap = new Map(allData.event_categories.map((c) => [c.id, c]));
      const gcalSyncedIds = getGcalSyncedIdsPublicSet();
      const compactAdditionsMap = store.getCompactEventAdditions();

      const upcomingEvents = getActiveUpcomingEvents(today, nowTime, canViewPrivate).map((ev) => {
        const actor = profileLookup.resolveActor(ev.created_by);
        const rawUpdatedBy = String(ev.updated_by || '').trim();
        const updater = rawUpdatedBy ? profileLookup.resolveActor(rawUpdatedBy) : { fullName: '', avatar: '' };
        const isGcalSynced = Boolean(ev.google_calendar_event_id || ev.synced === 1 || gcalSyncedIds.has(ev.id));
        const attachments = buildEventAttachmentItems(ev);
        const primaryFile = attachments[0] || null;
        const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
        const categoryName = cat?.name || 'ทั่วไป';
        const categoryColor = cat?.color || getMobileCategoryColor(categoryName);
        const tf = formatTimeHM(ev.time_from);
        const tt = formatTimeHM(ev.time_to);
        const timeStr = tf ? (tt && tt !== tf ? `${tf} – ${tt} น.` : `${tf} น.`) : '—';
        const compactAdd = compactAdditionsMap[String(ev.id)];
        const compactSubItems = Array.isArray(compactAdd?.sub_items) ? compactAdd.sub_items : [];
        return {
          ...ev,
          coordinator_name: canViewPrivate ? (ev.coordinator_name || '') : '',
          coordinator_phone: canViewPrivate ? (ev.coordinator_phone || '') : '',
          description: stripPostponeNoticeFromDescription(ev.description),
          attachments,
          file_url: primaryFile ? primaryFile.file_url : getUploadUrl(ev.file_name),
          created_by_name: actor.fullName || ev.created_by || '',
          created_by_avatar: actor.avatar || '',
          updated_by_name: rawUpdatedBy ? (updater.fullName || rawUpdatedBy) : '',
          updated_by_avatar: rawUpdatedBy ? (updater.avatar || '') : '',
          gcal_synced: isGcalSynced,
          category_name: categoryName,
          category_color: categoryColor,
          timeFromShort: tf || '—',
          timeToShort: tt || '',
          timeStr,
          compact_sub_items: compactSubItems,
          compact_operator_override: (compactAdd?.operator_override || '').trim(),
          compact_note_override: (compactAdd?.note_override || '').trim(),
        };
      });
      const totalEvents = upcomingEvents.filter((ev) => ev.date === today).length;
      const completedEvents = getCompletedTodayCount(today, nowTime, canViewPrivate);
      const ongoingEventsCount = upcomingEvents.filter(
        (ev) => ev.date === today && Boolean(ev.time_from && ev.time_from <= nowTime) && (!ev.time_to || ev.time_to >= nowTime)
      ).length;

      const thaiHolidays: Record<string, string> = { ...MOBILE_THAI_HOLIDAYS_FALLBACK };
      for (const [d, info] of Object.entries(allData.thai_holidays || {})) {
        if (info && info.holiday_name) thaiHolidays[d] = info.holiday_name;
      }

      const groupedMap = new Map<string, typeof upcomingEvents>();
      for (const ev of upcomingEvents) {
        const key = ev.date || 'no-date';
        if (!groupedMap.has(key)) groupedMap.set(key, []);
        groupedMap.get(key)!.push(ev);
      }

      const groupedEvents = Array.from(groupedMap.entries()).map(([date, evs]) => {
        const dateParts = date.split('-').map(Number);
        const hasValidParts = dateParts.length === 3 && !Number.isNaN(dateParts[0]) && !Number.isNaN(dateParts[1]) && !Number.isNaN(dateParts[2]);
        return {
          date,
          formattedDate: formatThaiDate(date, true, true),
          dayNum: hasValidParts ? dateParts[2] : null,
          shortMonth: hasValidParts ? (THAI_MONTHS_SHORT[dateParts[1] - 1] || '') : '',
          isToday: date === today,
          isTomorrow: date === tomorrowYmd,
          holidayName: thaiHolidays[date] || '',
          events: evs.map((ev) => {
            const primaryAtt = ev.attachments[0] || null;
            const realSize = primaryAtt ? primaryAtt.file_size : getRealFileSize(ev.file_name);
            const effectiveSize = realSize ?? ev.file_size;
            return {
              ...ev,
              real_file_size: effectiveSize,
              isPast: date === today && Boolean(ev.time_from && ev.time_from <= nowTime),
              fileIcon: primaryAtt ? primaryAtt.file_icon : getFileIcon(ev.file_name),
              formattedFileSize: primaryAtt ? primaryAtt.formatted_size : formatFileSize(effectiveSize),
              gcal_synced: Boolean(ev.gcal_synced || ev.google_calendar_event_id || ev.synced === 1 || gcalSyncedIds.has(ev.id)),
            };
          }),
        };
      });

      const calYear = now.getFullYear();
      const calMonth = now.getMonth() + 1;
      const calPrefix = `${calYear}-${String(calMonth).padStart(2, '0')}`;
      const calTotalDays = new Date(calYear, calMonth, 0).getDate();
      const calFirstDow = new Date(calYear, calMonth - 1, 1).getDay();
      const upcomingCountByDate = new Map<string, number>();
      for (const ev of upcomingEvents) {
        if (ev.date) {
          upcomingCountByDate.set(ev.date, (upcomingCountByDate.get(ev.date) || 0) + 1);
        }
      }
      const calDays = Array.from({ length: calTotalDays }, (_, idx) => {
        const day = idx + 1;
        const dateStr = `${calPrefix}-${String(day).padStart(2, '0')}`;
        const dow = new Date(calYear, calMonth - 1, day).getDay();
        return {
          day,
          date: dateStr,
          dow,
          isToday: dateStr === today,
          isPast: dateStr < today,
          holidayName: thaiHolidays[dateStr] || '',
          eventCount: upcomingCountByDate.get(dateStr) || 0,
        };
      });
      const miniCalendar = {
        year: calYear,
        yearBE: calYear + 543,
        month: calMonth,
        thaiMonthName: THAI_MONTHS_FULL[calMonth - 1] || '',
        firstDayOfWeek: calFirstDow,
        days: calDays,
      };

      const leaves = getActiveLeaves(today)
        .filter((lv) => canViewPrivate || lv.status_category === 'travel')
        .map((lv) => ({
          ...lv,
          dateRangeLabel: formatLeaveDateRange(lv.start_datetime, lv.end_datetime),
        }));
      const leaveOnlyCount = canViewPrivate ? leaves.filter((l) => l.status_category === 'leave').length : 0;
      const travelOnlyCount = leaves.filter((l) => l.status_category === 'travel').length;

      return {
        currentDateThai,
        currentVersion,
        totalEvents,
        completedEvents,
        ongoingEventsCount,
        todayYmd: today,
        tomorrowYmd,
        groupedEvents,
        upcomingEvents,
        categories: allData.event_categories,
        miniCalendar,
        leaveCount: leaves.length,
        leaveOnlyCount,
        travelOnlyCount,
        initialLeaves: leaves,
        currentYear: now.getFullYear(),
        nodeVersion: process.version,
      };
    },
    { tags: [CACHE_TAGS.PUBLIC_VIEWS, CACHE_TAGS.EVENTS, CACHE_TAGS.PERSONNEL] }
  );

  const generationTime = ((Date.now() - startMs) / 1000).toFixed(3);
  res.render('index_desktop', {
    ...vm,
    currentUser: res.locals.currentUser,
    generationTime,
  });
});

// Official A4 Government Briefing & 7-Day Compact Report
router.get(['/report', '/report.php'], requireAnyPermission('view_report', 'view_report_compact'), async (req: Request, res: Response) => {
  const startMs = Date.now();
  const currentUser = res.locals.currentUser;
  const compactOnlyUser = Boolean(currentUser && currentUser.report_compact_only);
  const roleCanStandard = Boolean(currentUser && hasPermission(currentUser.role, 'view_report'));
  const roleCanCompact = Boolean(currentUser && hasPermission(currentUser.role, 'view_report_compact'));
  const canViewStandardReport = roleCanStandard && !compactOnlyUser;
  const canViewCompactReport = roleCanCompact;
  if (!canViewStandardReport && !canViewCompactReport) {
    req.session.error = 'บัญชีของคุณไม่มีสิทธิ์เข้าถึงรูปแบบรายงานที่เปิดใช้งานในขณะนี้';
    const fallback = hasPermission(currentUser?.role, 'view_dashboard')
      ? appendDeviceQuery(req, isEffectiveMobile(req) ? '/m_dashboard' : '/dashboard')
      : isEffectiveMobile(req)
        ? '/m_schedule'
        : '/schedule';
    res.redirect(fallback);
    return;
  }
  const canViewPrivate = Boolean(currentUser && hasPermission(currentUser.role, 'view_private_live_board'));
  await store.ensureSynced();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const nowTime = formatHMS(now);
  const range = String(req.query.range || 'upcoming');
  const requestedCompact = String(req.query.format || 'standard').toLowerCase() === 'compact';
  const reportFormat: 'standard' | 'compact' =
    canViewStandardReport && canViewCompactReport
      ? (requestedCompact ? 'compact' : 'standard')
      : canViewCompactReport
        ? 'compact'
        : 'standard';
  const executiveName = String(req.query.executive || 'นายวิชิต สุทธโส').trim() || 'นายวิชิต สุทธโส';
  const fromQuery = String(req.query.from || '').trim();
  const toQuery = String(req.query.to || '').trim();
  const deptFilter = String(req.query.department || '').trim();
  const catFilter = req.query.category_id ? Number(req.query.category_id) : 0;
  const statusFilter = String(req.query.status || '').trim();

  const plusDays = (days: number) => {
    const d = new Date(now.getTime() + days * 86400000);
    return formatYMD(d);
  };

  const addDaysYmd = (baseYmd: string, offsetDays: number): string => {
    const m = baseYmd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return baseYmd;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + offsetDays));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  };

  const todayUtc = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dowToday = todayUtc.getUTCDay();
  const diffToMon = dowToday === 0 ? -6 : 1 - dowToday;
  const currentWeekMonday = addDaysYmd(today, diffToMon);

  let fromDate = '';
  let toDate = '';
  let rangeTitle = 'กำหนดการปฏิบัติงานทั้งหมดที่กำลังจะมาถึง';

  let compactDayCount = 7;

  if (reportFormat === 'compact') {
    fromDate = /^\d{4}-\d{2}-\d{2}$/.test(fromQuery) ? fromQuery : today;
    const defaultCompactTo = addDaysYmd(fromDate, 6);
    const rawTo = /^\d{4}-\d{2}-\d{2}$/.test(toQuery) ? toQuery : defaultCompactTo;
    const parseUtcMs = (ymd: string) => {
      const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : 0;
    };
    const rawDiffDays = Math.round((parseUtcMs(rawTo) - parseUtcMs(fromDate)) / 86400000);
    compactDayCount = rawDiffDays >= 0 ? Math.min(90, rawDiffDays + 1) : 1;
    toDate = addDaysYmd(fromDate, compactDayCount - 1);
    rangeTitle = `เวอร์ชั่นย่อ ${compactDayCount} วัน (${formatThaiDate(fromDate, false, false)} – ${formatThaiDate(toDate, false, true)})`;
  } else if (range === 'today') {
    fromDate = today;
    toDate = today;
    rangeTitle = `วาระงานประจำวันที่ ${formatThaiDate(today, true, true)}`;
  } else if (range === 'week') {
    fromDate = today;
    toDate = plusDays(7);
    rangeTitle = `วาระงานรายสัปดาห์ (${formatThaiDate(fromDate, false, false)} – ${formatThaiDate(toDate, false, true)})`;
  } else if (range === 'month') {
    fromDate = `${today.slice(0, 7)}-01`;
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    toDate = `${today.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`;
    rangeTitle = `แผนปฏิบัติงานประจำเดือน ${THAI_MONTHS_FULL[now.getMonth()]} พ.ศ. ${now.getFullYear() + 543}`;
  } else if (range === 'custom') {
    fromDate = fromQuery || today;
    toDate = toQuery || plusDays(30);
    rangeTitle = `รายงานวาระงานระหว่างวันที่ ${formatThaiDate(fromDate, false, false)} ถึง ${formatThaiDate(toDate, false, true)}`;
  } else if (range === 'upcoming') {
    fromDate = today;
  }

  const catMap = new Map(data.event_categories.map((c) => [c.id, c]));
  const reportEvents = data.events
    .filter((ev) => {
      if (ev.is_deleted) return false;
      if (!canViewPrivate && isPublicEventPrivate(ev)) return false;
      if (fromDate && (!ev.date || ev.date < fromDate)) return false;
      if (toDate && (!ev.date || ev.date > toDate)) return false;
      if (reportFormat === 'compact') {
        if (!ev.date) return false;
        const cutoffTime = ev.time_to || ev.time_from;
        if (!fromQuery && !toQuery && ev.date === today && cutoffTime && cutoffTime < nowTime) return false;
      }
      if (deptFilter && ev.department !== deptFilter) return false;
      if (catFilter && ev.category_id !== catFilter) return false;
      if (statusFilter && ev.status !== statusFilter) return false;
      return true;
    })
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time_from || '').localeCompare(b.time_from || ''))
    .map((ev) => {
      const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
      return {
        ...ev,
        coordinator_name: canViewPrivate ? (ev.coordinator_name || '') : '',
        coordinator_phone: canViewPrivate ? (ev.coordinator_phone || '') : '',
        thaiDate: ev.date ? formatThaiDate(ev.date, false, true) : 'ยังไม่กำหนด',
        timeLabel: `${formatTimeHM(ev.time_from)} – ${formatTimeHM(ev.time_to)} น.`,
        categoryName: cat?.name || 'ทั่วไป',
      };
    });

  const DAY_BANNER_COLORS: Record<number, string> = {
    0: '#fca5a5', // อาทิตย์
    1: '#fff200', // จันทร์
    2: '#ff9ec6', // อังคาร
    3: '#78f078', // พุธ
    4: '#f5b07e', // พฤหัสบดี
    5: '#cbe6ff', // ศุกร์
    6: '#d8b4fe', // เสาร์
  };

  const resolveCompactOperators = createCompactOperatorResolver(data);
  const compactStart = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : today;
  const additionsMap = store.getCompactEventAdditions();
  const compactDays = Array.from({ length: compactDayCount }, (_, offset) => {
    const ymd = addDaysYmd(compactStart, offset);
    const [yy, mm, dd] = ymd.split('-').map(Number);
    const dow = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    const isPublicHoliday = Boolean(data.thai_holidays?.[ymd] || MOBILE_THAI_HOLIDAYS_FALLBACK[ymd]);
    const isHoliday = isWeekend || isPublicHoliday;
    const dayEvents = reportEvents
      .filter((ev) => ev.date === ymd)
      .map((ev) => {
        const tf = ev.time_from ? formatTimeHM(ev.time_from) : '';
        const timeCompact = tf && tf !== '--:--' ? `${tf.replace(':', '.')} น.` : '-';
        const defaultOperatorDisplay = resolveCompactOperators(ev.description);
        let defaultNoteDisplay = '-';
        if (ev.status === 'ยกเลิก') {
          defaultNoteDisplay = ev.cancel_reason ? `ยกเลิก (${ev.cancel_reason})` : 'ยกเลิก';
        } else if (ev.status === 'เลื่อน') {
          const extraNotes = [
            ev.postpone_location ? `สถานที่: ${ev.postpone_location}` : '',
            ev.postpone_description ? `ผู้ปฏิบัติ: ${ev.postpone_description}` : '',
            ev.postpone_chairman ? `ประธาน: ${ev.postpone_chairman}` : '',
          ].filter(Boolean);
          const extraSuffix = extraNotes.length ? (ev.postpone_date ? ` / ${extraNotes.join(' / ')}` : extraNotes.join(' / ')) : '';
          defaultNoteDisplay = ev.postpone_date
            ? `เลื่อน (${formatThaiShortDate(ev.postpone_date)}${extraSuffix})`
            : extraSuffix
              ? `เลื่อน (${extraSuffix})`
              : 'เลื่อน';
        }
        const rawAction = String(ev.Dress || '').trim();
        const actionDisplay = rawAction
          ? rawAction
              .replace(/\s*(\([^)]+\))/g, '\n$1')
              .replace(/^\n+/, '')
              .trim()
          : '-';

        const addition = additionsMap[String(ev.id)];
        const subItems = Array.isArray(addition?.sub_items) ? addition.sub_items : [];
        const beforeLines = subItems
          .filter((s) => s.placement !== 'after')
          .map((s) => ({
            time_display: s.time_display || '-',
            title: s.title,
            isMain: false,
          }));
        const afterLines = subItems
          .filter((s) => s.placement === 'after')
          .map((s) => ({
            time_display: s.time_display || '-',
            title: s.title,
            isMain: false,
          }));
        const compactLines = [
          ...beforeLines,
          { time_display: timeCompact, title: ev.title, isMain: true },
          ...afterLines,
        ];
        const operatorDisplay = (addition?.operator_override || '').trim() || defaultOperatorDisplay;
        const noteDisplay = (addition?.note_override || '').trim() || defaultNoteDisplay;

        return {
          ...ev,
          timeCompact,
          defaultOperatorDisplay,
          defaultNoteDisplay,
          operatorDisplay,
          actionDisplay,
          noteDisplay,
          compactLines,
          hasAdditions: subItems.length > 0 || Boolean((addition?.operator_override || '').trim()) || Boolean((addition?.note_override || '').trim()),
          additionCount: subItems.length,
        };
      });
    const customTasksForDay = store.getCompactCustomTasks().filter((t) => t.date === ymd);
    const customEventItems = customTasksForDay.map((ct) => ({
      id: 900000 + Number(ct.id),
      title: ct.title,
      timeCompact: ct.time_display || '09.30 น.',
      defaultOperatorDisplay: ct.operator || 'ฝ่ายป้องกันฯ',
      defaultNoteDisplay: ct.note || '-',
      operatorDisplay: ct.operator || 'ฝ่ายป้องกันฯ',
      location: ct.location || '-',
      actionDisplay: ct.action || '-',
      noteDisplay: ct.note || '-',
      compactLines: [{ time_display: ct.time_display || '09.30 น.', title: ct.title, isMain: true }],
      hasAdditions: false,
      additionCount: 0,
      isCustomCompactTask: true,
      customTaskId: ct.id,
    }));

    const combinedDayEvents = [...dayEvents, ...customEventItems];

    if (isHoliday && combinedDayEvents.length === 0) {
      return null;
    }
    return {
      date: ymd,
      thaiDateFull: formatThaiDate(ymd, true, false),
      bannerBg: DAY_BANNER_COLORS[dow] || '#e2e8f0',
      events: combinedDayEvents,
    };
  }).filter((d): d is NonNullable<typeof d> => Boolean(d));

  const activeLeaves = getActiveLeaves(today)
    .filter((lv) => canViewPrivate || lv.status_category === 'travel')
    .map((lv) => ({
      ...lv,
      startLabel: formatThaiDate((lv.start_datetime || '').slice(0, 10), false, false),
      endLabel: formatThaiDate((lv.end_datetime || '').slice(0, 10), false, true),
    }));
  const activeLeaveRecords = canViewPrivate ? activeLeaves.filter((lv) => lv.status_category === 'leave') : [];
  const activeTravelRecords = activeLeaves.filter((lv) => lv.status_category === 'travel');

  res.render('report', {
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    currentYear: now.getFullYear(),
    currentYearBE: now.getFullYear() + 543,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    today,
    currentWeekMonday,
    reportFormat,
    compactOnlyUser,
    canViewStandardReport,
    canViewCompactReport,
    compactDayCount,
    executiveName,
    compactDays,
    compactCustomTasks: store.getCompactCustomTasks(),
    compactEventAdditions: additionsMap,
    mysqlConnected: store.getMysqlStatus().connected,
    range,
    fromDate,
    toDate,
    deptFilter,
    catFilter,
    statusFilter,
    rangeTitle,
    reportEvents,
    activeLeaves,
    activeLeaveRecords,
    activeTravelRecords,
    departments: data.department_options,
    categories: data.event_categories,
  });
});

// Legacy /mobile redirect -> /m_schedule (preserves query string)
router.get('/mobile', (req: Request, res: Response) => {
  const qsIndex = req.originalUrl.indexOf('?');
  const qs = qsIndex !== -1 ? req.originalUrl.slice(qsIndex) : '';
  const targetBase = isEffectiveMobile(req) ? '/m_schedule' : '/schedule';
  res.redirect(301, `${targetBase}${qs}`);
});

// Mobile public schedule view
router.get(['/m_schedule', '/index_mobile.php'], enforceLoggedInPermission('page_home'), async (req: Request, res: Response) => {
  if (redirectIfWrongDevice(req, res, 'mobile', '/schedule')) return;
  await store.ensureSynced();
  const startMs = Date.now();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const bucket30s = Math.floor(Date.now() / 30_000);

  const reqCurrentUser = res.locals.currentUser || null;
  const reqIsLoggedIn = Boolean(reqCurrentUser);
  const reqUserRole = reqCurrentUser?.role;
  const reqCanViewStats = !reqIsLoggedIn || hasPermission(reqUserRole, 'view_stats');
  const reqCanViewOldEvents = reqIsLoggedIn && hasPermission(reqUserRole, 'view_old_events');
  const reqCanViewPrivateStats = reqIsLoggedIn && hasPermission(reqUserRole, 'view_private_live_board');
  const reqCanViewServerStatus = reqIsLoggedIn && hasPermission(reqUserRole, 'view_server_status');
  const reqCanManageDuty = reqIsLoggedIn && hasPermission(reqUserRole, 'manage_duty_status');
  const reqCanViewDashboard = reqIsLoggedIn && hasPermission(reqUserRole, 'view_dashboard');
  const accessScopeKey = `${!reqIsLoggedIn ? 'public' : (reqUserRole || 'user')}:${Number(reqCanViewStats)}:${Number(reqCanViewOldEvents)}:${Number(reqCanViewPrivateStats)}:${Number(reqCanViewServerStatus)}:${Number(reqCanManageDuty)}:${Number(reqCanViewDashboard)}`;
  const mobileCacheKey = `vm:mobile:v${store.getContentVersion()}:${today}:b${bucket30s}:${accessScopeKey}`;

  const cachedMobileVm = appCache.getOrSetSync(
    mobileCacheKey,
    30_000,
    () => {
  const data = store.getData();
  const nowTime = formatHMS(now);
  const nowSec = hmsToSeconds(nowTime) ?? 0;

  const currentDateThai = formatThaiDate(today, true, false);
  const currentVersion = store.getLatestVersion();
  const catMap = new Map(data.event_categories.map((c) => [c.id, c]));

  const categoriesList = data.event_categories.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color || getMobileCategoryColor(c.name),
    icon: resolveMobileCategoryIcon(c.icon, c.name),
  }));

  const calJsonData: Record<string, string[]> = {};
  const calEventItems: Record<string, Array<{ color: string; timeFrom: string; timeTo: string }>> = {};
  const validFutureOrTodayEvents = data.events
    .filter((ev) => {
      if (ev.is_deleted) return false;
      if (!reqCanViewPrivateStats && isPublicEventPrivate(ev)) return false;
      if (!ev.date || ev.date < today) return false;
      if (ev.status === 'ยกเลิก' || ev.status === 'เลื่อน') return false;
      return true;
    })
    .sort((a, b) => {
      const da = a.date || '';
      const db = b.date || '';
      if (da !== db) return da.localeCompare(db);
      return (a.time_from || '').localeCompare(b.time_from || '');
    });

  for (const ev of validFutureOrTodayEvents) {
    if (!ev.date) continue;
    if (ev.date === today) {
      const fromSec = hmsToSeconds(ev.time_from);
      const endSec = hmsToSeconds(ev.time_to);
      const isOvernight = fromSec !== null && endSec !== null && endSec < fromSec;
      if (!isOvernight && endSec !== null && nowSec > endSec) {
        continue;
      }
    }
    const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
    const catName = cat?.name || 'อื่นๆ';
    const color = cat?.color || getMobileCategoryColor(catName);
    if (!calJsonData[ev.date]) calJsonData[ev.date] = [];
    calJsonData[ev.date].push(color);
    if (!calEventItems[ev.date]) calEventItems[ev.date] = [];
    calEventItems[ev.date].push({
      color,
      timeFrom: ev.time_from || '',
      timeTo: ev.time_to || '',
    });
  }

  // Upcoming events list (today not past +10m grace period, plus all future events)
  const upcomingEventsRaw = validFutureOrTodayEvents.filter((ev) => {
    if (ev.date !== today) return true;
    const endSec = hmsToSeconds(ev.time_to);
    if (endSec === null) return true;
    return nowSec <= endSec + 600;
  });

  const totalEvents = validFutureOrTodayEvents.filter((ev) => {
    if (ev.date !== today) return false;
    const endSec = hmsToSeconds(ev.time_to);
    return endSec === null || endSec > nowSec;
  }).length;
  const completedEvents = getCompletedTodayCount(today, nowTime, reqCanViewPrivateStats);

  const todayEventsCount = upcomingEventsRaw.filter((e) => e.date === today).length;
  const futureEventsCount = upcomingEventsRaw.filter((e) => (e.date || '') > today).length;
  const upcomingCnt = futureEventsCount;

  // Group responsible persons by Ceremonial Teams registry (ทะเบียนชุดเวรพิธีการ) & attach avatars + full names
  const groupMap = new Map<number, string>(data.group_options.map((g) => [Number(g.id), g.name]));
  const allPersons = data.responsible_persons || [];
  const { profileLookup: mobileProfileLookup, personById } = getCachedProfileContext();

  const ceremonialTeamsList = store.getCeremonialTeams().filter((t) => t.is_active !== false);
  const observanceGroups = ceremonialTeamsList.map((team, idx) => {
    const memberItems = (team.member_ids || [])
      .map((mid) => personById.get(Number(mid)))
      .filter((p): p is ResponsiblePerson => Boolean(p && !p.is_transferred))
      .map((p) => {
        const displayName = mobileProfileLookup.resolvePersonName(p) || p.name;
        const avatar = mobileProfileLookup.resolvePersonAvatar(p).avatar;
        return {
          name: displayName,
          shortName: p.name,
          initials: Array.from(displayName).slice(0, 1).join('').toUpperCase(),
          avatar,
          position: getEffectivePersonPosition(p),
        };
      })
      .sort((a, b) => {
        const ra = getPersonHeadSortRank({ name: a.shortName, position: a.position });
        const rb = getPersonHeadSortRank({ name: b.shortName, position: b.position });
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name, 'th');
      });

    return {
      id: team.id || idx + 1,
      uid: `obs-team-${team.id || idx + 1}`,
      name: team.name,
      persons: memberItems,
    };
  });

  const compactAdditionsMap = store.getCompactEventAdditions();

  const mobileTagResolver = createAssigneeTagResolver(data, {
    ceremonialTeams: ceremonialTeamsList,
    profileLookup: mobileProfileLookup,
    includeConflicts: true,
  });

  // Enrich events and group by date
  const groupMapByDate = new Map<
    string,
    {
      date: string;
      thaiDateFull: string;
      isToday: boolean;
      events: Array<{
        id: number;
        title: string;
        date: string;
        thaiDateFull: string;
        status: string;
        description: string;
        timeFromShort: string;
        timeToShort: string;
        fmtTimeFrom: string;
        fmtTimeTo: string;
        location: string;
        Dress: string;
        department: string;
        chairman: string;
        coordinator_name: string;
        coordinator_phone: string;
        file_name: string | null;
        fileExt: string;
        fileIcon: string;
        attachments: ReturnType<typeof buildEventAttachmentItems>;
        catName: string;
        catColor: string;
        catIcon: string;
        statusState: '' | 'upcoming' | 'ongoing' | 'done';
        countdownLabel: string;
        fireLevel: number;
        hasDirector: boolean;
        tagItems: AssigneeTagItem[];
        compact_sub_items: Array<{ time_display: string; title: string; placement?: string }>;
        compact_operator_override: string;
        compact_note_override: string;
      }>;
    }
  >();

  for (const ev of upcomingEventsRaw) {
    const evDate = ev.date || '';
    const isToday = evDate === today;
    const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
    const catName = cat?.name || 'อื่นๆ';
    const catColor = cat?.color || getMobileCategoryColor(catName);
    const catIcon = resolveMobileCategoryIcon(cat?.icon, catName);

    const tFrom = ev.time_from || '';
    const tTo = ev.time_to || '';
    const fromSec = hmsToSeconds(tFrom);
    const toSec = hmsToSeconds(tTo);

    let statusState: '' | 'upcoming' | 'ongoing' | 'done' = '';
    let countdownLabel = '';
    let fireLevel = 0;
    if (isToday && fromSec !== null) {
      if (nowSec < fromSec) {
        const diffSec = fromSec - nowSec;
        const diffMin = diffSec / 60;
        const hrs = Math.floor(diffSec / 3600);
        const mins = Math.floor((diffSec % 3600) / 60);
        countdownLabel = hrs > 0 ? `จะเริ่มในอีก ${hrs} ชม. ${mins} นาที` : `จะเริ่มในอีก ${mins} นาที`;
        statusState = 'upcoming';
        if (diffMin <= 5) fireLevel = 5;
        else if (diffMin <= 20) fireLevel = 4;
        else if (diffMin <= 45) fireLevel = 3;
        else if (diffMin <= 90) fireLevel = 2;
        else if (diffMin <= 180) fireLevel = 1;
        else fireLevel = 0;
      } else if (toSec !== null && nowSec >= fromSec && nowSec <= toSec) {
        statusState = 'ongoing';
      } else if (toSec !== null && nowSec > toSec) {
        statusState = 'done';
      }
    }

    const { hasDirector, tagItems } = mobileTagResolver.buildEventTagItems(ev);
    const compactAdd = compactAdditionsMap[String(ev.id)];
    const compactSubItems = Array.isArray(compactAdd?.sub_items) ? compactAdd.sub_items : [];

    const attachments = buildEventAttachmentItems(ev);
    const primaryAtt = attachments[0] || null;
    const displayFileName = primaryAtt ? primaryAtt.file_display_name : getUploadDisplayName(ev.file_name);
    const ext = primaryAtt
      ? primaryAtt.file_ext
      : displayFileName && displayFileName.includes('.')
        ? (displayFileName.split('.').pop() || '').toUpperCase()
        : '';

    if (!groupMapByDate.has(evDate)) {
      groupMapByDate.set(evDate, {
        date: evDate,
        thaiDateFull: formatThaiDate(evDate, true, false),
        isToday,
        events: [],
      });
    }
    groupMapByDate.get(evDate)!.events.push({
      id: ev.id,
      title: ev.title,
      date: evDate,
      thaiDateFull: formatThaiDate(evDate, true, true),
      status: ev.status || 'ปกติ',
      description: stripPostponeNoticeFromDescription(ev.description),
      timeFromShort: tFrom ? formatTimeHM(tFrom) : '00:00',
      timeToShort: tTo ? formatTimeHM(tTo) : '',
      fmtTimeFrom: tFrom ? `${formatTimeHM(tFrom)} น.` : '—',
      fmtTimeTo: tTo ? `${formatTimeHM(tTo)} น.` : '',
      location: ev.location || '',
      Dress: ev.Dress || '',
      department: ev.department || '',
      chairman: ev.chairman || '',
      coordinator_name: reqCanViewPrivateStats ? (ev.coordinator_name || '') : '',
      coordinator_phone: reqCanViewPrivateStats ? (ev.coordinator_phone || '') : '',
      file_name: primaryAtt ? primaryAtt.file_name : ev.file_name,
      fileExt: ext || 'FILE',
      fileIcon: getMobileFileIcon(displayFileName),
      attachments,
      catName,
      catColor,
      catIcon,
      statusState,
      countdownLabel,
      fireLevel,
      hasDirector,
      tagItems,
      compact_sub_items: compactSubItems,
      compact_operator_override: (compactAdd?.operator_override || '').trim(),
      compact_note_override: (compactAdd?.note_override || '').trim(),
    });
  }

  const eventGroups = Array.from(groupMapByDate.values());

  // Permission & access tier resolution for Stats tab
  const currentUser = res.locals.currentUser || null;
  const isLoggedIn = Boolean(currentUser);
  const userRole = currentUser?.role;
  const canViewStats = !isLoggedIn || hasPermission(userRole, 'view_stats');
  const canViewOldEvents = isLoggedIn && hasPermission(userRole, 'view_old_events');
  const canViewPrivateStats = isLoggedIn && hasPermission(userRole, 'view_private_live_board');
  const canViewServerStatus = isLoggedIn && hasPermission(userRole, 'view_server_status');
  const canManageDuty = isLoggedIn && hasPermission(userRole, 'manage_duty_status');
  const canViewDashboard = isLoggedIn && hasPermission(userRole, 'view_dashboard');

  const isPrivateEv = (ev: EventItem): boolean => {
    if (ev.is_private === true || ev.is_private === 1) return true;
    const t = String(ev.title || '').trim().toLowerCase();
    const d = String(ev.description || '').trim().toLowerCase();
    return (
      t.startsWith('[ลับ]') ||
      t.startsWith('[ภายใน]') ||
      t.startsWith('[private]') ||
      d.includes('#private') ||
      d.includes('#ลับ') ||
      d.includes('#ภายใน')
    );
  };

  // Active leave / travel data (private leave records require view_private_live_board)
  const leaveData = getActiveLeaves(today)
    .filter((lv) => canViewPrivateStats || lv.status_category === 'travel')
    .map((lv) => {
      const startYmd = (lv.start_datetime || '').slice(0, 10);
      const endYmd = (lv.end_datetime || '').slice(0, 10);
      return {
        ...lv,
        leaveDays: countWorkdays(startYmd, endYmd),
        dateRangeLabel: formatLeaveDateRange(lv.start_datetime, lv.end_datetime),
      };
    });

  // Thai holidays merged (fallback + store JSON files)
  const thaiHolidays: Record<string, string> = { ...MOBILE_THAI_HOLIDAYS_FALLBACK };
  for (const [d, info] of Object.entries(data.thai_holidays)) {
    thaiHolidays[d] = info.holiday_name;
  }

  const canIncludeCompletedHistory = !isLoggedIn || canViewOldEvents;
  const isCompletedEv = (ev: EventItem): boolean => {
    if (ev.is_deleted || !ev.date) return false;
    if (ev.status === 'เลื่อน' || ev.status === 'ยกเลิก') return false;
    if (ev.date < today) return true;
    if (ev.date === today && ev.time_to && ev.time_to < nowTime) return true;
    return false;
  };

  // Stats-safe event lists (excludes private/internal events unless logged in with view_private_live_board)
  const statsUpcomingEvents = upcomingEventsRaw.filter((ev) => canViewPrivateStats || !isPrivateEv(ev));
  const statsTodayEventsCount = statsUpcomingEvents.filter((ev) => ev.date === today).length;
  const statsFutureEventsCount = statsUpcomingEvents.filter((ev) => (ev.date || '') > today).length;
  const statsOngoingNowCount = statsUpcomingEvents.filter((ev) => {
    if (ev.date !== today) return false;
    const fromSec = hmsToSeconds(ev.time_from);
    const toSec = hmsToSeconds(ev.time_to);
    return fromSec !== null && nowSec >= fromSec && (toSec === null || nowSec <= toSec);
  }).length;
  const statsUpcomingLaterTodayCount = Math.max(0, statsTodayEventsCount - statsOngoingNowCount);
  const statsCompletedTodayCount = data.events.filter((ev) => {
    if (ev.is_deleted) return false;
    if (!canViewPrivateStats && isPrivateEv(ev)) return false;
    if (ev.date !== today) return false;
    if (ev.status === 'เลื่อน' || ev.status === 'ยกเลิก') return false;
    return Boolean(ev.time_to && ev.time_to < nowTime);
  }).length;

  const thisMonthPrefix = today.slice(0, 7);
  const thisYearPrefix = today.slice(0, 4);

  const completedAllEvents = canIncludeCompletedHistory
    ? data.events.filter((ev) => (canViewPrivateStats || !isPrivateEv(ev)) && isCompletedEv(ev))
    : [];
  const completedPastEventsCount = completedAllEvents.filter((ev) => (ev.date || '') < today).length;
  const completedAllCount = canIncludeCompletedHistory ? completedAllEvents.length : statsCompletedTodayCount;
  const completedThisMonthCount = canIncludeCompletedHistory
    ? completedAllEvents.filter((ev) => (ev.date || '').startsWith(thisMonthPrefix)).length
    : statsCompletedTodayCount;
  const completedThisYearCount = canIncludeCompletedHistory
    ? completedAllEvents.filter((ev) => (ev.date || '').startsWith(thisYearPrefix)).length
    : statsCompletedTodayCount;

  const combinedStatsMap = new Map<number, EventItem>();
  for (const ev of completedAllEvents) combinedStatsMap.set(ev.id, ev);
  for (const ev of statsUpcomingEvents) combinedStatsMap.set(ev.id, ev);
  const combinedStatsEvents = Array.from(combinedStatsMap.values());

  const buildCatBreakdown = (list: EventItem[]) => {
    const m = new Map<string, { count: number; color: string }>();
    for (const ev of list) {
      const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
      const name = cat?.name || 'อื่นๆ';
      const color = cat?.color || getMobileCategoryColor(name);
      const existing = m.get(name);
      if (existing) existing.count += 1;
      else m.set(name, { count: 1, color });
    }
    const total = list.length;
    return Array.from(m.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .map(([name, info]) => ({
        name,
        count: info.count,
        color: info.color,
        pct: total > 0 ? Math.round((info.count / total) * 100) : 0,
      }));
  };

  const catBreakdownUpcoming = buildCatBreakdown(statsUpcomingEvents);
  const catBreakdownCompleted = buildCatBreakdown(completedAllEvents);
  const catBreakdownAll = buildCatBreakdown(combinedStatsEvents);
  const catBreakdown = canIncludeCompletedHistory && catBreakdownAll.length > 0 ? catBreakdownAll : catBreakdownUpcoming;
  const totalStatsEvCount = statsUpcomingEvents.length;

  // Completed monthly summary (last 6 months with completed tasks)
  const completedMonthMap = new Map<string, number>();
  for (const ev of completedAllEvents) {
    if (!ev.date || ev.date.length < 7) continue;
    const ym = ev.date.slice(0, 7);
    completedMonthMap.set(ym, (completedMonthMap.get(ym) || 0) + 1);
  }
  const completedMonthlyRaw = Array.from(completedMonthMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 6);
  const maxCompletedMonth = Math.max(1, ...completedMonthlyRaw.map(([, c]) => c));
  const completedMonthlyRecent = completedMonthlyRaw.map(([ym, count]) => {
    const [yr, mo] = ym.split('-').map(Number);
    const mLabel = THAI_MONTHS_SHORT[(mo || 1) - 1] || '';
    const yrShort = yr ? String((yr + 543) % 100) : '';
    return {
      ym,
      label: `${mLabel} ${yrShort}`.trim(),
      count,
      pct: Math.round((count / maxCompletedMonth) * 100),
    };
  });

  // 7-day workload window (public-safe + private if permitted)
  const weekdayShortTh = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
  const next7End = formatYMD(new Date(now.getTime() + 6 * 86400000));
  const weekEventsCount = statsUpcomingEvents.filter((ev) => {
    const d = ev.date || '';
    return d >= today && d <= next7End;
  }).length;
  const monthUpcomingCount = statsUpcomingEvents.filter((ev) => (ev.date || '').startsWith(thisMonthPrefix)).length;

  const next7Days = Array.from({ length: 7 }, (_, idx) => {
    const dt = new Date(now.getTime() + idx * 86400000);
    const ymd = formatYMD(dt);
    const count = statsUpcomingEvents.filter((ev) => ev.date === ymd).length;
    const hName = thaiHolidays[ymd] || '';
    return {
      date: ymd,
      dayLabel: idx === 0 ? 'วันนี้' : weekdayShortTh[dt.getDay()],
      dayNum: dt.getDate(),
      isToday: idx === 0,
      isHoliday: Boolean(hName) || dt.getDay() === 0,
      holidayName: hName,
      count,
    };
  });

  // Authenticated & granularly permissioned analytics (only computed & serialized if permitted)
  let workforceStats: {
    totalStaff: number;
    readyCount: number;
    awayTotal: number;
    leaveCount: number;
    travelCount: number;
    readinessPct: number;
  } | null = null;
  let periodStats: {
    thisMonthTotal: number;
    thisYearTotal: number;
    allTotal: number;
    completedTotal: number;
    ongoingOrUpcomingTotal: number;
    postponedCount: number;
    cancelledCount: number;
    privateUpcomingCount: number;
    topDepartments: Array<{ name: string; count: number; pct: number }>;
    topLocations: Array<{ name: string; count: number; pct: number }>;
    topChairmans: Array<{ name: string; count: number; pct: number }>;
  } | null = null;
  let historyStats: {
    monthly6m: Array<{ label: string; total: number; completed: number; changed: number }>;
    weekdayDist: Array<{ label: string; count: number }>;
    completionRatePct: number;
  } | null = null;
  let systemHealthStats: {
    serverMs: number;
    cpuPercent: number;
    memPercent: number;
    memUsed: string;
    memTotal: string;
    mysqlConnected: boolean;
    mysqlDatabase: string;
    gcalConfigured: boolean;
    gcalSynced: number;
    gcalTotal: number;
    gcalPending: number;
    gcalSyncPct: number;
    lineAutoNotify: boolean;
  } | null = null;

  if (isLoggedIn && canViewStats) {
    const individualStaff = allPersons.filter((p) => !isCollectivePersonName(p.name));
    const totalStaff = individualStaff.length;
    const awayNowIds = new Set<number>();
    for (const lv of leaveData) {
      if (!lv.is_upcoming) {
        awayNowIds.add(Number(lv.id));
      }
    }
    const awayTotalNow = awayNowIds.size;
    const readyCount = Math.max(0, totalStaff - Math.min(totalStaff, awayTotalNow));
    workforceStats = {
      totalStaff,
      readyCount,
      awayTotal: leaveData.length,
      leaveCount: leaveData.filter((l) => l.status_category === 'leave').length,
      travelCount: leaveData.filter((l) => l.status_category === 'travel').length,
      readinessPct: totalStaff > 0 ? Math.round((readyCount / totalStaff) * 100) : 100,
    };

    const scopedEvents = data.events.filter((ev) => {
      if (ev.is_deleted) return false;
      if (!canViewPrivateStats && isPrivateEv(ev)) return false;
      if (!canViewOldEvents && (!ev.date || ev.date < today)) return false;
      return true;
    });

    const activeMonthEvents = scopedEvents.filter((ev) => (ev.date || '').startsWith(thisMonthPrefix));
    const activeYearEvents = scopedEvents.filter((ev) => (ev.date || '').startsWith(thisYearPrefix));
    let postponedCount = 0;
    let cancelledCount = 0;
    let completedTotal = 0;
    let ongoingOrUpcomingTotal = 0;
    for (const ev of scopedEvents) {
      if (ev.status === 'เลื่อน') {
        postponedCount++;
      } else if (ev.status === 'ยกเลิก') {
        cancelledCount++;
      } else if (ev.date && (ev.date < today || (ev.date === today && ev.time_to && ev.time_to < nowTime))) {
        completedTotal++;
      } else {
        ongoingOrUpcomingTotal++;
      }
    }

    const buildTopList = (getter: (ev: EventItem) => string) => {
      const mCount = new Map<string, number>();
      const sourceList = canViewOldEvents ? scopedEvents : statsUpcomingEvents;
      for (const ev of sourceList) {
        if (ev.status === 'ยกเลิก') continue;
        const val = (getter(ev) || '').trim();
        if (!val || val === '-' || val === 'ไม่ระบุ') continue;
        mCount.set(val, (mCount.get(val) || 0) + 1);
      }
      const denom = Math.max(1, Array.from(mCount.values()).reduce((s, v) => s + v, 0));
      return Array.from(mCount.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, count]) => ({
          name,
          count,
          pct: Math.round((count / denom) * 100),
        }));
    };

    periodStats = {
      thisMonthTotal: activeMonthEvents.length,
      thisYearTotal: activeYearEvents.length,
      allTotal: scopedEvents.length,
      completedTotal,
      ongoingOrUpcomingTotal,
      postponedCount,
      cancelledCount,
      privateUpcomingCount: canViewPrivateStats
        ? statsUpcomingEvents.filter((ev) => isPrivateEv(ev)).length
        : 0,
      topDepartments: buildTopList((ev) => ev.department || ''),
      topLocations: buildTopList((ev) => ev.location || ''),
      topChairmans: buildTopList((ev) => ev.chairman || ''),
    };

    if (canViewOldEvents) {
      const monthly6m: Array<{ label: string; total: number; completed: number; changed: number }> = [];
      for (let i = 5; i >= 0; i--) {
        const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const prefix = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const label = `${THAI_MONTHS_SHORT[dt.getMonth()]}`;
        const monthEvs = scopedEvents.filter((ev) => (ev.date || '').startsWith(prefix));
        let mComp = 0;
        let mChg = 0;
        for (const ev of monthEvs) {
          if (ev.status === 'ยกเลิก' || ev.status === 'เลื่อน') mChg++;
          else if (ev.date && (ev.date < today || (ev.date === today && ev.time_to && ev.time_to < nowTime))) mComp++;
        }
        monthly6m.push({ label, total: monthEvs.length, completed: mComp, changed: mChg });
      }

      const wdCounts = [0, 0, 0, 0, 0, 0, 0];
      for (const ev of scopedEvents) {
        if (!ev.date || ev.status === 'ยกเลิก') continue;
        const pts = ev.date.split('-').map(Number);
        if (pts.length !== 3) continue;
        const dObj = new Date(pts[0], pts[1] - 1, pts[2]);
        if (!isNaN(dObj.getTime())) wdCounts[dObj.getDay()] += 1;
      }
      const weekdayDist = weekdayShortTh.map((label, idx) => ({ label, count: wdCounts[idx] }));
      const eligible = completedTotal + ongoingOrUpcomingTotal;
      historyStats = {
        monthly6m,
        weekdayDist,
        completionRatePct: eligible > 0 ? Math.round((completedTotal / eligible) * 100) : 0,
      };
    }

    if (canViewServerStatus) {
      const sysMetrics = getSystemResourceMetrics();
      const mysqlStatus = store.getMysqlStatus();
      const gcalStatus = getGoogleCalendarSyncStatus();
      const gcalTotal = gcalStatus.totalEvents || 0;
      const gcalSynced = gcalStatus.syncedEventsCount || 0;
      systemHealthStats = {
        serverMs: Math.max(1, Math.round(Date.now() - startMs)),
        cpuPercent: sysMetrics.cpuUsagePercent ?? sysMetrics.cpuLoad1 ?? 0,
        memPercent: sysMetrics.memPercent ?? 0,
        memUsed: sysMetrics.memUsedLabel || '',
        memTotal: sysMetrics.memTotalLabel || '',
        mysqlConnected: Boolean(mysqlStatus.connected),
        mysqlDatabase: mysqlStatus.database || 'Local Store',
        gcalConfigured: Boolean(gcalStatus.configured),
        gcalSynced,
        gcalTotal,
        gcalPending: gcalStatus.pendingEventsCount || 0,
        gcalSyncPct: gcalTotal > 0 ? Math.round((gcalSynced / gcalTotal) * 100) : 0,
        lineAutoNotify: Boolean(data.integration_settings?.line_auto_notify),
      };
    }
  }

  const thaiMonthsFull = Array.from({ length: 12 }, (_, idx) => THAI_MONTHS_FULL[idx] || '');
  const elapsedMs = Date.now() - startMs;
  const serverMs = Math.max(1, Math.round(elapsedMs));
  const generationTime = (elapsedMs / 1000).toFixed(3);
  if (systemHealthStats) {
    systemHealthStats.serverMs = serverMs;
  }

  const mobileStats = {
    accessTier: !isLoggedIn ? 'public' : (currentUser?.role || 'user'),
    permissions: {
      isLoggedIn,
      canViewStats,
      canViewOldEvents,
      canIncludeCompletedHistory,
      canViewPrivateStats,
      canViewServerStatus,
      canManageDuty,
      canViewDashboard,
    },
    publicSummary: {
      todayCount: statsTodayEventsCount,
      ongoingNowCount: statsOngoingNowCount,
      upcomingLaterTodayCount: statsUpcomingLaterTodayCount,
      completedTodayCount: statsCompletedTodayCount,
      completedPastCount: completedPastEventsCount,
      completedAllCount,
      completedThisMonthCount,
      completedThisYearCount,
      completedMonthlyRecent,
      futureCount: statsFutureEventsCount,
      weekCount: weekEventsCount,
      monthUpcomingCount,
      totalUpcomingCount: totalStatsEvCount,
      totalCombinedCount: combinedStatsEvents.length,
      ceremonialTeamsCount: ceremonialTeamsList.length,
      ceremonialMembersCount: observanceGroups.reduce((s, g) => s + g.persons.length, 0),
      next7Days,
    },
    catScopes: {
      all: { total: combinedStatsEvents.length, items: catBreakdownAll },
      completed: { total: completedAllEvents.length, items: catBreakdownCompleted },
      upcoming: { total: statsUpcomingEvents.length, items: catBreakdownUpcoming },
    },
    workforce: workforceStats,
    period: periodStats,
    history: historyStats,
    systemHealth: systemHealthStats,
  };

  return {
    currentVersion,
    currentDateThai,
    currentYear: now.getFullYear(),
    currentYearBE: now.getFullYear() + 543,
    totalEvents,
    completedEvents,
    upcomingCnt,
    todayEventsCount,
    futureEventsCount,
    upcomingEvents: upcomingEventsRaw,
    eventGroups,
    observanceGroups,
    catBreakdown,
    leaveData,
    calJsonData,
    calEventItems,
    categoriesList,
    thaiMonthsFull,
    thaiHolidays,
    mobileStats,
  };
    },
    { tags: [CACHE_TAGS.PUBLIC_VIEWS, CACHE_TAGS.EVENTS, CACHE_TAGS.PERSONNEL] }
  );

  const smartNotifCount = buildNotificationsFeed(null, { includePrivate: reqCanViewPrivateStats }).alerts.length;
  const elapsedMs = Math.max(1, Date.now() - startMs);
  const generationTime = (elapsedMs / 1000).toFixed(3);

  res.render('index_mobile', {
    ...cachedMobileVm,
    smartNotifCount,
    serverMs: reqCanViewServerStatus ? elapsedMs : null,
    generationTime,
  });
});

// Calendar view
router.get(['/calendar', '/calendar.php'], enforceLoggedInPermission('page_calendar'), (req: Request, res: Response) => {
  const startMs = Date.now();
  const now = getBangkokNow();
  const todayStr = formatYMD(now);
  const todayMonth = now.getMonth() + 1;
  const todayYear = now.getFullYear();
  const canViewPrivate = Boolean(
    res.locals.currentUser && hasPermission(res.locals.currentUser.role, 'view_private_live_board')
  );

  let month = parseInt(String(req.query.month || todayMonth), 10);
  let year = parseInt(String(req.query.year || todayYear), 10);
  if (isNaN(month) || month < 1 || month > 12) month = todayMonth;
  if (isNaN(year) || year < 1970 || year > 2100) year = todayYear;

  const bucket60s = Math.floor(Date.now() / 60_000);
  const calKey = `vm:calendar:v${store.getContentVersion()}:${canViewPrivate ? 'priv' : 'pub'}:${year}-${month}:${todayStr}:b${bucket60s}`;

  const calVm = appCache.getOrSetSync(
    calKey,
    60_000,
    () => {
      const data = store.getData();
      let prevMonth = month - 1;
      let prevYear = year;
      if (prevMonth < 1) {
        prevMonth = 12;
        prevYear -= 1;
      }
      let nextMonth = month + 1;
      let nextYear = year;
      if (nextMonth > 12) {
        nextMonth = 1;
        nextYear += 1;
      }

      const totalDays = new Date(year, month, 0).getDate();
      const firstDayOfWeek = new Date(year, month - 1, 1).getDay();
      const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
      const catMap = new Map(data.event_categories.map((c) => [c.id, c]));

      const eventsByDate: Record<string, Array<EventItem & { category_name: string; category_color: string }>> = {};
      for (const ev of data.events) {
        if (ev.is_deleted) continue;
        if (!canViewPrivate && isPublicEventPrivate(ev)) continue;
        if (!ev.date || !ev.date.startsWith(monthPrefix)) continue;
        if (ev.status === 'ยกเลิก' || ev.status === 'เลื่อน') continue;
        const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
        if (!eventsByDate[ev.date]) eventsByDate[ev.date] = [];
        eventsByDate[ev.date].push({
          ...ev,
          coordinator_name: canViewPrivate ? (ev.coordinator_name || '') : '',
          coordinator_phone: canViewPrivate ? (ev.coordinator_phone || '') : '',
          category_name: cat?.name || 'ทั่วไป',
          category_color: cat?.color || '#1e6fd9',
        });
      }

      const monthHolidays: Record<string, { name: string }> = {};
      for (const [d, info] of Object.entries(data.thai_holidays)) {
        if (d.startsWith(monthPrefix)) {
          monthHolidays[d] = { name: info.holiday_name };
        }
      }

      const cells: Array<{
        day: number;
        date: string;
        classes: string[];
        clickable: boolean;
        holiday: { name: string } | null;
        events: Array<EventItem & { category_name: string; category_color: string }>;
      }> = [];

      for (let day = 1; day <= totalDays; day++) {
        const dateStr = `${monthPrefix}-${String(day).padStart(2, '0')}`;
        const dow = new Date(year, month - 1, day).getDay();
        const holiday = monthHolidays[dateStr] || null;
        const dayEvents = eventsByDate[dateStr] || [];
        const clickable = dayEvents.length > 0 || Boolean(holiday);
        const classes = ['cal-cell'];
        if (dateStr === todayStr) classes.push('today');
        else if (dateStr < todayStr) classes.push('past');
        if (dow === 0) classes.push('sunday');
        if (dow === 6) classes.push('saturday');
        if (holiday) classes.push('holiday');
        if (clickable) classes.push('clickable');
        cells.push({ day, date: dateStr, classes, clickable, holiday, events: dayEvents });
      }

      const totalEventsMonth = Object.values(eventsByDate).reduce((sum, arr) => sum + arr.length, 0);
      const daysWithEvents = Object.keys(eventsByDate).length;
      const holidaysThisMonth = Object.keys(monthHolidays).length;

      const upcomingSlice = getActiveUpcomingEvents(todayStr, formatHMS(now), canViewPrivate)
        .slice(0, 5)
        .map((ev) => {
          const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
          const parts = (ev.date || '').split('-');
          const mIdx = Number(parts[1] || 1) - 1;
          return {
            ...ev,
            coordinator_name: canViewPrivate ? (ev.coordinator_name || '') : '',
            coordinator_phone: canViewPrivate ? (ev.coordinator_phone || '') : '',
            category_color: cat?.color || '#1e6fd9',
            dayNum: Number(parts[2] || 1),
            shortMon: THAI_MONTHS_SHORT[mIdx] || '',
            timeStr: ev.time_from ? `${formatTimeHM(ev.time_from)} น.` : '',
          };
        });

      return {
        currentVersion: store.getLatestVersion(),
        prevMonth,
        prevYear,
        nextMonth,
        nextYear,
        thaiMonthName: THAI_MONTHS_FULL[month - 1] || '',
        currentYear: year,
        todayMonth,
        todayYear,
        totalEventsMonth,
        daysWithEvents,
        holidaysThisMonth,
        totalDays,
        categories: data.event_categories,
        upcomingSlice,
        firstDayOfWeek,
        cells,
        eventsByDate,
        monthHolidays,
        nodeVersion: process.version,
      };
    },
    { tags: [CACHE_TAGS.PUBLIC_VIEWS, CACHE_TAGS.EVENTS] }
  );

  const generationTime = ((Date.now() - startMs) / 1000).toFixed(3);
  res.render('calendar', {
    ...calVm,
    generationTime,
  });
});

// Card view
router.get(['/cards', '/cardview.php'], enforceLoggedInPermission('page_cards'), (_req: Request, res: Response) => {
  const now = getBangkokNow();
  const today = formatYMD(now);
  const canViewPrivate = Boolean(
    res.locals.currentUser && hasPermission(res.locals.currentUser.role, 'view_private_live_board')
  );
  const bucket30s = Math.floor(Date.now() / 30_000);
  const cardsKey = `vm:cards:v${store.getContentVersion()}:${canViewPrivate ? 'priv' : 'pub'}:${today}:b${bucket30s}`;
  const cardsVm = appCache.getOrSetSync(
    cardsKey,
    30_000,
    () => {
      const nowTime = formatHMS(now);
      const todayThai = formatThaiDate(today, true, true);
      const upcomingEvents = getActiveUpcomingEvents(today, nowTime, canViewPrivate);
      const todayEventsCount = upcomingEvents.filter((ev) => ev.date === today).length;
      const completedEvents = getCompletedTodayCount(today, nowTime, canViewPrivate);

      const groupedMap = new Map<string, EventItem[]>();
      for (const ev of upcomingEvents) {
        const key = ev.date || 'no-date';
        if (!groupedMap.has(key)) groupedMap.set(key, []);
        groupedMap.get(key)!.push(ev);
      }

      const groupedEvents = Array.from(groupedMap.entries()).map(([date, evs]) => ({
        formattedDate: formatThaiDate(date, true, true),
        events: evs.map((ev) => {
          const attachments = buildEventAttachmentItems(ev);
          return {
            ...ev,
            coordinator_name: canViewPrivate ? (ev.coordinator_name || '') : '',
            coordinator_phone: canViewPrivate ? (ev.coordinator_phone || '') : '',
            attachments,
            timeStr: `${formatTimeHM(ev.time_from)} - ${formatTimeHM(ev.time_to)} น.`,
            persons: (ev.description || '')
              .split(/[\n\s]+/)
              .map((s) => s.trim())
              .filter(Boolean),
            fileIcon: attachments[0]?.file_icon || getFileIcon(ev.file_name),
          };
        }),
      }));

      return {
        todayThai,
        todayEventsCount,
        completedEvents,
        groupedEvents,
        currentYear: now.getFullYear(),
      };
    },
    { tags: [CACHE_TAGS.PUBLIC_VIEWS, CACHE_TAGS.EVENTS] }
  );

  res.render('cardview', cardsVm);
});

// Display board (/shows, supports ?embed=1&kpi=1|0&theme=auto|light|dark)
router.get(['/shows', '/previews', '/preview.php'], enforceLoggedInPermission('page_shows'), (req: Request, res: Response) => {
  const startMs = Date.now();
  const isEmbed = String(req.query.embed || '') === '1' || String(req.query.embed || '').toLowerCase() === 'true';
  const embedShowKpi = String(req.query.kpi ?? '1') !== '0';
  const rawTheme = String(req.query.theme || '').toLowerCase();
  const embedTheme: 'auto' | 'light' | 'dark' =
    rawTheme === 'light' || rawTheme === 'dark' ? rawTheme : 'auto';

  const currentUser = res.locals.currentUser;
  const isLoggedIn = Boolean(currentUser);

  const now = getBangkokNow();
  const today = formatYMD(now);
  const bucket30s = Math.floor(Date.now() / 30_000);
  const showsKey = `vm:shows:v${store.getContentVersion()}:${today}:b${bucket30s}`;

  const showsVm = appCache.getOrSetSync(
    showsKey,
    30_000,
    () => {
      const data = store.getData();
      const nowTime = formatHMS(now);
      const catMap = new Map(data.event_categories.map((c) => [c.id, c]));

      const isEventPrivate = (ev: EventItem): boolean => {
        if (ev.is_private === true || ev.is_private === 1) return true;
        const title = (ev.title || '').trim().toLowerCase();
        const desc = (ev.description || '').trim().toLowerCase();
        if (title.startsWith('[ลับ]') || title.startsWith('[ภายใน]') || title.startsWith('[private]')) return true;
        if (desc.includes('#private') || desc.includes('#ลับ') || desc.includes('#ภายใน')) return true;
        return false;
      };

      const todayValid = data.events.filter((ev) => {
        if (ev.is_deleted) return false;
        if (ev.date !== today || ev.status === 'ยกเลิก' || ev.status === 'เลื่อน') return false;
        if (isEventPrivate(ev)) return false;
        return true;
      });

      let completedCount = 0;
      let ongoingCount = 0;
      let upcomingCount = 0;
      for (const ev of todayValid) {
        if (ev.time_to && ev.time_to < nowTime) completedCount++;
        else if (ev.time_from && ev.time_from <= nowTime && (!ev.time_to || ev.time_to >= nowTime)) ongoingCount++;
        else upcomingCount++;
      }
      const todayTotal = Math.max(1, completedCount + ongoingCount + upcomingCount);
      const pctCompleted = Math.round((completedCount / todayTotal) * 100);
      const pctOngoing = Math.round((ongoingCount / todayTotal) * 100);
      const pctUpcoming = Math.round((upcomingCount / todayTotal) * 100);

      const upcomingEvents = getActiveUpcomingEvents(today, nowTime).filter(
        (ev) => !isEventPrivate(ev)
      );

      const groupedMap = new Map<string, EventItem[]>();
      for (const ev of upcomingEvents) {
        const key = ev.date || 'no-date';
        if (!groupedMap.has(key)) groupedMap.set(key, []);
        groupedMap.get(key)!.push(ev);
      }

      const groupedEvents = Array.from(groupedMap.entries()).map(([date, evs]) => ({
        formattedDate: formatThaiDate(date, true, true),
        isToday: date === today,
        events: evs.map((ev) => {
          const cat = ev.category_id ? catMap.get(ev.category_id) : undefined;
          let state: 'ongoing' | 'upcoming' | 'completed' = 'upcoming';
          if (date === today) {
            if (ev.time_to && ev.time_to < nowTime) state = 'completed';
            else if (ev.time_from && ev.time_from <= nowTime) state = 'ongoing';
          }
          const tf = ev.time_from ? formatTimeHM(ev.time_from) : '';
          const startTimeHM = tf && tf !== '--:--' ? tf : '';
          const timeStr = startTimeHM ? `${startTimeHM} น.` : 'ไม่ระบุเวลา';
          const rawTags = (ev.description || '')
            .split(/\s+/)
            .map((s) => s.trim())
            .filter(Boolean);
          const directorTags = rawTags.filter((t) => t.toLowerCase().includes('หน.ปภ'));
          const otherTags = rawTags.filter((t) => !t.toLowerCase().includes('หน.ปภ'));
          const hasDirector = directorTags.length > 0;
          const renderTags = hasDirector ? [...directorTags, ...otherTags] : otherTags;
          let firstOtherShown = false;
          const personTags = renderTags.map((tag) => {
            let showWithPrefix = false;
            if (hasDirector && !firstOtherShown && otherTags.includes(tag)) {
              firstOtherShown = true;
              showWithPrefix = true;
            }
            return { tag, showWithPrefix };
          });

          return {
            id: ev.id,
            title: ev.title,
            date: ev.date,
            time_from: ev.time_from,
            time_to: ev.time_to,
            location: ev.location || '',
            department: ev.department || '',
            chairman: ev.chairman || '',
            Dress: ev.Dress || '',
            status: ev.status,
            category_id: ev.category_id,
            startTimeHM,
            timeStr,
            state,
            category_name: cat?.name || 'ทั่วไป',
            category_color: cat?.color || '#0a9396',
            hasDirector,
            personTags,
            persons: renderTags,
          };
        }),
      }));

      const todayThai = formatThaiDate(today, true, true);

      const allLeaves = getActiveLeaves(today);
      const leaves = allLeaves.filter((l) => l.status_category === 'travel');
      const travelOnlyCount = leaves.length;

      return {
        currentVersion: store.getLatestVersion(),
        completedCount,
        ongoingCount,
        upcomingCount,
        pctCompleted,
        pctOngoing,
        pctUpcoming,
        groupedEvents,
        todayThai,
        leaves,
        allLeavesCount: leaves.length,
        travelOnlyCount,
      };
    },
    { tags: [CACHE_TAGS.PUBLIC_VIEWS, CACHE_TAGS.EVENTS, CACHE_TAGS.PERSONNEL] }
  );

  res.render('preview', {
    ...showsVm,
    renderMs: Math.max(1, Date.now() - startMs),
    isEmbed,
    embedShowKpi,
    embedTheme,
    isLoggedIn,
  });
});

// Public changelog timeline
router.get(['/changelogs', '/changelog.php'], enforceLoggedInPermission('page_changelogs'), (req: Request, res: Response) => {
  const startMs = Date.now();
  const data = store.getData();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const search = String(req.query.search || '').trim();
  const filterType = String(req.query.type || '').trim();
  const filterSeries = String(req.query.series || '').trim();
  const onlyMedia = String(req.query.media || '').trim() === '1';
  const showAll = String(req.query.all || '').trim() === '1';
  const perPage = showAll ? 100 : 12;
  let page = parseInt(String(req.query.page || '1'), 10);
  if (isNaN(page) || page < 1) page = 1;

  const typeConfig: Record<ChangeType, { label: string; icon: string; color: string; hex: string }> = {
    added: { label: 'ฟีเจอร์ใหม่', icon: 'plus-circle-fill', color: '#10b981', hex: '16,185,129' },
    improved: { label: 'ปรับปรุง', icon: 'lightning-charge-fill', color: '#0ea5e9', hex: '14,165,233' },
    fixed: { label: 'แก้ไขบั๊ก', icon: 'wrench-adjustable-circle-fill', color: '#f59e0b', hex: '245,158,11' },
    security: { label: 'ความปลอดภัย', icon: 'shield-check', color: '#8b5cf6', hex: '139,92,246' },
    deprecated: { label: 'เลิกใช้งาน', icon: 'exclamation-triangle-fill', color: '#f97316', hex: '249,115,22' },
    removed: { label: 'นำออก', icon: 'trash-fill', color: '#ef4444', hex: '239,68,68' },
  };

  const getVersionSeries = (ver: string): string => {
    const clean = String(ver || '').trim().replace(/^v/i, '');
    const major = clean.split('.')[0];
    if (major === '3' || major === '2' || major === '1') return major;
    return 'other';
  };

  const sortedAll = [...data.changelog]
    .sort((a, b) => {
      if (b.release_date !== a.release_date) return b.release_date.localeCompare(a.release_date);
      return b.id - a.id;
    })
    .map((log) => {
      const formatted = formatChangelogEntryContent(log.changes);
      return {
        ...log,
        changesHtml: formatted.textHtml,
        images: formatted.images,
        plainText: formatted.plainText,
        series: getVersionSeries(log.version),
        releaseDateThai: formatThaiDate(log.release_date, false, true),
        releaseDateShort: formatThaiDate(log.release_date, false, false),
        timeHM: log.created_at && log.created_at.length >= 16 ? log.created_at.slice(11, 16) : '09:00',
        source: log.source || 'database',
      };
    });

  const statsByType: Record<string, number> = {};
  const seriesCounts: Record<string, number> = { '3': 0, '2': 0, '1': 0 };
  const versionsSet = new Set<string>();
  let mediaEntryCount = 0;
  let totalImagesCount = 0;

  for (const log of sortedAll) {
    versionsSet.add(log.version);
    statsByType[log.change_type] = (statsByType[log.change_type] || 0) + 1;
    if (log.series === '3' || log.series === '2' || log.series === '1') {
      seriesCounts[log.series] = (seriesCounts[log.series] || 0) + 1;
    }
    if (log.images.length > 0) {
      mediaEntryCount++;
      totalImagesCount += log.images.length;
    }
  }

  const filtered = sortedAll.filter((log) => {
    if (filterType && log.change_type !== filterType) return false;
    if (filterSeries && log.series !== filterSeries) return false;
    if (onlyMedia && log.images.length === 0) return false;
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

  const totalRows = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / perPage));
  if (page > totalPages) page = totalPages;
  const offset = (page - 1) * perPage;
  const pageLogs = filtered.slice(offset, offset + perPage);

  const buildPageUrl = (p: number): string => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (filterType) params.set('type', filterType);
    if (filterSeries) params.set('series', filterSeries);
    if (onlyMedia) params.set('media', '1');
    if (showAll) params.set('all', '1');
    params.set('page', String(p));
    return `/changelogs?${params.toString()}`;
  };

  const versionIndex = sortedAll.map((log, idx) => ({
    id: log.id,
    version: log.version,
    releaseDateShort: log.releaseDateShort,
    change_type: log.change_type,
    hasImages: log.images.length > 0,
    pageNum: Math.floor(idx / perPage) + 1,
    source: log.source,
  }));

  res.render('changelog', {
    currentVersion: store.getLatestVersion(),
    todayThai: formatThaiDate(today, true, true),
    totalChanges: sortedAll.length,
    uniqueVersionCount: versionsSet.size,
    mediaEntryCount,
    totalImagesCount,
    seriesCounts,
    typeConfig,
    statsByType,
    latestRelease: sortedAll[0] ? sortedAll[0].releaseDateThai : '—',
    latestAuthor: sortedAll[0]?.author || 'ทีมพัฒนา สนง.ปภ.จ.ระยอง',
    search,
    filterType,
    filterSeries,
    onlyMedia,
    showAll,
    totalRows,
    changelogs: pageLogs,
    versionIndex,
    isFirstPage: page === 1,
    totalPages,
    page,
    buildPageUrl,
    currentYearBE: now.getFullYear() + 543,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

async function renderPublicLegalPage(req: Request, res: Response, docType: LegalDocumentType): Promise<void> {
  const startMs = Date.now();
  await store.ensureSynced();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const doc = store.getLegalDocument(docType);
  const allDocs = store.getLegalDocuments();
  const mysqlSt = store.getMysqlStatus();

  const renderedSections = (doc.sections || []).map((sec, idx) => ({
    id: sec.id || `section-${idx + 1}`,
    heading: sec.heading,
    contentHtml: formatLegalContentToHtml(sec.content),
  }));

  const effectiveDateThai = /^\d{4}-\d{2}-\d{2}/.test(doc.effective_date || '')
    ? formatThaiDate(doc.effective_date.slice(0, 10), false, true)
    : (doc.effective_date || formatThaiDate(today, false, true));

  const updatedYmd = /^\d{4}-\d{2}-\d{2}/.test(doc.updated_at || '')
    ? doc.updated_at.slice(0, 10)
    : today;
  const updatedTimeHM = (doc.updated_at || '').length >= 16 ? doc.updated_at.slice(11, 16) : '';
  const updatedAtThai = formatThaiDate(updatedYmd, false, true) + (updatedTimeHM ? ` เวลา ${updatedTimeHM} น.` : '');

  const canEditLegal = Boolean(
    res.locals.currentUser && hasPermission(res.locals.currentUser.role, 'manage_legal_documents')
  );

  res.render('legal_document', {
    docType,
    doc,
    allDocs,
    renderedSections,
    effectiveDateThai,
    updatedAtThai,
    canEditLegal,
    mysqlConnected: Boolean(mysqlSt.connected),
    currentVersion: store.getLatestVersion(),
    todayThai: formatThaiDate(today, true, true),
    currentYearBE: now.getFullYear() + 543,
    isMobile: isMobileOrTablet(req),
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
}

// Public Privacy Policy
router.get(['/privacy', '/privacy-policy', '/privacy.html', '/privacy.php'], async (req: Request, res: Response) => {
  await renderPublicLegalPage(req, res, 'privacy');
});

// Public Terms of Service
router.get(['/terms', '/terms-of-service', '/terms.html', '/terms.php'], async (req: Request, res: Response) => {
  await renderPublicLegalPage(req, res, 'terms');
});

// Public Cookie Policy
router.get(['/cookie', '/cookies', '/cookie-policy', '/cookie.html', '/cookie.php'], async (req: Request, res: Response) => {
  await renderPublicLegalPage(req, res, 'cookie');
});

// Public JSON endpoint for legal documents
router.get('/api/legal/:type', async (req: Request, res: Response) => {
  const rawType = String(req.params.type || '').trim().toLowerCase();
  if (rawType !== 'privacy' && rawType !== 'terms' && rawType !== 'cookie') {
    res.status(404).json({ ok: false, error: 'ไม่พบประเภทเอกสารที่ระบุ (รองรับ privacy, terms หรือ cookie)' });
    return;
  }
  await store.ensureSynced();
  const doc = store.getLegalDocument(rawType as LegalDocumentType);
  res.json({ ok: true, document: doc });
});

function resolveManualPreviewScope(raw: unknown): ManualPreviewScope {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'public' || s === 'user' || s === 'editor' || s === 'admin' || s === 'all') {
    return s;
  }
  return 'actual';
}

function resolveManualDeviceMode(req: Request): {
  deviceMode: ManualDeviceMode;
  hasExplicitDevice: boolean;
} {
  const rawDevice = String(req.query.device || req.query.capture_vp || req.query.vp || '').trim().toLowerCase();
  if (rawDevice === 'mobile') {
    return { deviceMode: 'mobile', hasExplicitDevice: true };
  }
  if (rawDevice === 'desktop' || rawDevice === 'pc') {
    return { deviceMode: 'desktop', hasExplicitDevice: true };
  }
  return {
    deviceMode: isMobileOrTablet(req) ? 'mobile' : 'desktop',
    hasExplicitDevice: false,
  };
}

// Role & Permission-aware Interactive User Manual
router.get(['/manual', '/guide', '/help', '/manual.php'], enforceLoggedInPermission('page_manual'), async (req: Request, res: Response) => {
  const startMs = Date.now();
  await store.ensureSynced();
  const now = getBangkokNow();
  const today = formatYMD(now);
  const currentUser = res.locals.currentUser || null;
  const canEditManual = Boolean(
    currentUser && hasPermission(currentUser.role, 'manage_manual')
  );
  const requestedPreview = resolveManualPreviewScope(req.query.preview);
  const previewScope: ManualPreviewScope = canEditManual ? requestedPreview : 'actual';
  const { deviceMode, hasExplicitDevice } = resolveManualDeviceMode(req);

  const manualConfig = store.getUserManualConfig();
  const rolePermissions = store.getRolePermissions();
  const filtered = filterManualChaptersForUser(manualConfig, currentUser, rolePermissions, {
    previewScope,
    allowPreview: canEditManual,
    includeDisabledForAdmin: canEditManual,
    deviceMode,
  });

  const mysqlSt = store.getMysqlStatus();
  const isMob = deviceMode === 'mobile';
  const manualSubtitleText = adaptManualTextForDevice(manualConfig.subtitle, deviceMode);
  const manualIntroText = adaptManualTextForDevice(manualConfig.intro, deviceMode);

  const updatedYmd = /^\d{4}-\d{2}-\d{2}/.test(manualConfig.updated_at || '')
    ? manualConfig.updated_at.slice(0, 10)
    : today;
  const updatedHM = (manualConfig.updated_at || '').length >= 16 ? manualConfig.updated_at.slice(11, 16) : '';
  const updatedAtThai = formatThaiDate(updatedYmd, false, true) + (updatedHM ? ` เวลา ${updatedHM} น.` : '');

  res.render('manual', {
    pageTitle: 'คู่มือการใช้งานระบบ',
    pageIcon: 'bi-book-half',
    activeNav: 'manual',
    manualConfig,
    manualSubtitleText,
    manualIntroText,
    manualChapters: filtered.chapters,
    totalChaptersCount: filtered.totalChaptersCount,
    effectiveScopeLabel: filtered.effectiveScopeLabel,
    effectiveRole: filtered.effectiveRole,
    grantedPermissionKeys: filtered.grantedPermissionKeys,
    deviceMode,
    deviceModeLabel: filtered.deviceLabel,
    hasExplicitDevice,
    previewScope,
    canEditManual,
    updatedAtThai,
    categoryMeta: MANUAL_CATEGORY_META,
    allPermissionDefs: PERMISSION_DEFINITIONS,
    capturableRoutes: CAPTURABLE_APP_ROUTES,
    mysqlConnected: Boolean(mysqlSt.connected),
    currentVersion: store.getLatestVersion(),
    todayThai: formatThaiDate(today, true, true),
    currentDateThai: formatThaiDate(today, true, true),
    currentYearBE: now.getFullYear() + 543,
    isMobile: isMob,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
  });
});

// Permission-filtered User Manual JSON API
router.get('/api/manual', enforceLoggedInPermission('page_manual'), async (req: Request, res: Response) => {
  await store.ensureSynced();
  const currentUser = res.locals.currentUser || null;
  const canEditManual = Boolean(
    currentUser && hasPermission(currentUser.role, 'manage_manual')
  );
  const requestedPreview = resolveManualPreviewScope(req.query.preview);
  const previewScope: ManualPreviewScope = canEditManual ? requestedPreview : 'actual';
  const rawDeviceQuery = String(req.query.device || '').trim().toLowerCase();
  const deviceModeParam: ManualDeviceMode | 'all' =
    rawDeviceQuery === 'all' ? 'all' : resolveManualDeviceMode(req).deviceMode;

  const manualConfig = store.getUserManualConfig();
  const rolePermissions = store.getRolePermissions();
  const filtered = filterManualChaptersForUser(manualConfig, currentUser, rolePermissions, {
    previewScope,
    allowPreview: canEditManual,
    includeDisabledForAdmin: canEditManual,
    deviceMode: deviceModeParam,
  });

  const payload: Record<string, unknown> = {
    ok: true,
    title: manualConfig.title,
    subtitle: adaptManualTextForDevice(manualConfig.subtitle, deviceModeParam),
    version: manualConfig.version,
    intro: adaptManualTextForDevice(manualConfig.intro, deviceModeParam),
    updated_at: manualConfig.updated_at,
    updated_by: manualConfig.updated_by,
    deviceMode: filtered.deviceMode,
    deviceLabel: filtered.deviceLabel,
    effectiveRole: filtered.effectiveRole,
    effectiveScopeLabel: filtered.effectiveScopeLabel,
    totalChaptersCount: filtered.totalChaptersCount,
    chapters: filtered.chapters,
  };

  if (canEditManual && String(req.query.raw || '') === '1') {
    payload.fullManual = manualConfig;
  }

  res.json(payload);
});

export default router;
