import {
  EventCategory,
  EventItem,
  SyncActivityBatchStats,
  SyncActivityFieldChange,
  SyncActivityLog,
  SyncActivityMeta,
} from '../types.ts';
import { formatThaiShortDate, formatTimeHM } from './thai.ts';
import { getEventAttachments } from './uploads.ts';

const EMPTY_VALUE_TEXT = '— (ว่าง)';

function normText(val: unknown): string {
  return String(val ?? '').replace(/\s+/g, ' ').trim();
}

export function isHiddenBackgroundSyncLog(log: Partial<SyncActivityLog> | null | undefined): boolean {
  if (!log || log.operation !== 'sync') return false;
  const title = normText(log.title);
  const actor = normText(log.actor_name);
  if (
    title.startsWith('ซิงค์ Realtime อัตโนมัติ') ||
    title.startsWith('ซิงค์อัตโนมัติหลังเริ่มต้นเซิร์ฟเวอร์') ||
    title.startsWith('ซิงค์อัตโนมัติหลังดึงข้อมูล MySQL')
  ) {
    return true;
  }
  if (
    log.status !== 'failed' &&
    (log.entity_type === 'system' || log.entity_type === 'database') &&
    (actor === 'ระบบอัตโนมัติ' || actor === 'MySQL Realtime')
  ) {
    return true;
  }
  return false;
}

function formatDateDisplay(rawDate: string | null | undefined): string {
  const s = normText(rawDate);
  if (!s) return EMPTY_VALUE_TEXT;
  const thai = formatThaiShortDate(s);
  return thai && thai !== '-' ? thai : s;
}

function formatTimeRangeDisplay(timeFrom?: string | null, timeTo?: string | null): string {
  const tf = timeFrom ? formatTimeHM(timeFrom) : '';
  const tt = timeTo ? formatTimeHM(timeTo) : '';
  if (!tf || tf === '--:--') return EMPTY_VALUE_TEXT;
  return tt && tt !== '--:--' ? `${tf}–${tt} น.` : `${tf} น.`;
}

export function computeEventFieldChanges(
  beforeEv: Partial<EventItem> | null | undefined,
  afterEv: Partial<EventItem> | null | undefined,
  categories: EventCategory[] = []
): SyncActivityFieldChange[] {
  if (!beforeEv || !afterEv) return [];
  const changes: SyncActivityFieldChange[] = [];

  const pushDiff = (field: string, label: string, oldRaw: string, newRaw: string) => {
    const oldNorm = normText(oldRaw);
    const newNorm = normText(newRaw);
    if (oldNorm === newNorm) return;
    changes.push({
      field,
      label,
      before: oldNorm || EMPTY_VALUE_TEXT,
      after: newNorm || EMPTY_VALUE_TEXT,
    });
  };

  pushDiff('title', 'ชื่อวาระงาน', String(beforeEv.title || ''), String(afterEv.title || ''));

  if (normText(beforeEv.date) !== normText(afterEv.date)) {
    changes.push({
      field: 'date',
      label: 'วันที่',
      before: formatDateDisplay(beforeEv.date),
      after: formatDateDisplay(afterEv.date),
    });
  }

  const oldTime = formatTimeRangeDisplay(beforeEv.time_from, beforeEv.time_to);
  const newTime = formatTimeRangeDisplay(afterEv.time_from, afterEv.time_to);
  if (oldTime !== newTime) {
    changes.push({
      field: 'time',
      label: 'เวลา',
      before: oldTime,
      after: newTime,
    });
  }

  pushDiff('location', 'สถานที่', String(beforeEv.location || ''), String(afterEv.location || ''));
  pushDiff('department', 'หน่วยงาน', String(beforeEv.department || ''), String(afterEv.department || ''));
  pushDiff('chairman', 'ประธาน', String(beforeEv.chairman || ''), String(afterEv.chairman || ''));

  pushDiff('dress', 'การแต่งกาย', String(beforeEv.Dress || ''), String(afterEv.Dress || ''));

  if (Number(beforeEv.category_id || 0) !== Number(afterEv.category_id || 0)) {
    const oldCat = categories.find((c) => Number(c.id) === Number(beforeEv.category_id));
    const newCat = categories.find((c) => Number(c.id) === Number(afterEv.category_id));
    changes.push({
      field: 'category',
      label: 'ประเภทภารกิจ',
      before: oldCat?.name || (beforeEv.category_id ? `หมวด #${beforeEv.category_id}` : EMPTY_VALUE_TEXT),
      after: newCat?.name || (afterEv.category_id ? `หมวด #${afterEv.category_id}` : EMPTY_VALUE_TEXT),
    });
  }

  pushDiff('description', 'ผู้รับผิดชอบ / รายละเอียด', String(beforeEv.description || ''), String(afterEv.description || ''));

  const oldCoord = [normText(beforeEv.coordinator_name), normText(beforeEv.coordinator_phone)].filter(Boolean).join(' · ');
  const newCoord = [normText(afterEv.coordinator_name), normText(afterEv.coordinator_phone)].filter(Boolean).join(' · ');
  pushDiff('coordinator', 'ผู้ประสานงาน', oldCoord, newCoord);

  pushDiff('attendees', 'อีเมลผู้เข้าร่วม (GCal)', String(beforeEv.attendees || ''), String(afterEv.attendees || ''));
  pushDiff('status', 'สถานะวาระงาน', String(beforeEv.status || 'ปกติ'), String(afterEv.status || 'ปกติ'));

  if (normText(beforeEv.postpone_date) !== normText(afterEv.postpone_date)) {
    changes.push({
      field: 'postpone_date',
      label: 'วันที่เลื่อนไป',
      before: formatDateDisplay(beforeEv.postpone_date),
      after: formatDateDisplay(afterEv.postpone_date),
    });
  }
  pushDiff('postpone_location', 'สถานที่ใหม่เมื่อเลื่อน', String(beforeEv.postpone_location || ''), String(afterEv.postpone_location || ''));
  pushDiff('postpone_description', 'ผู้ปฏิบัติใหม่เมื่อเลื่อน', String(beforeEv.postpone_description || ''), String(afterEv.postpone_description || ''));
  pushDiff('postpone_chairman', 'ประธานใหม่เมื่อเลื่อน', String(beforeEv.postpone_chairman || ''), String(afterEv.postpone_chairman || ''));

  pushDiff('cancel_reason', 'เหตุผลการยกเลิก', String(beforeEv.cancel_reason || ''), String(afterEv.cancel_reason || ''));
  const beforeFilesStr = getEventAttachments(beforeEv).join(', ');
  const afterFilesStr = getEventAttachments(afterEv).join(', ');
  pushDiff('file_name', 'ไฟล์แนบ', beforeFilesStr, afterFilesStr);

  return changes;
}

export function formatChangeSummarySuffix(changes: SyncActivityFieldChange[] | undefined): string {
  if (!changes || changes.length === 0) return '';
  const labels = changes.map((c) => c.label);
  const shown = labels.slice(0, 4).join(', ');
  const more = labels.length > 4 ? ` และอีก ${labels.length - 4} รายการ` : '';
  return ` (แก้ไข ${changes.length} จุด: ${shown}${more})`;
}

export function buildEventSyncMeta(
  ev: Partial<EventItem> | null | undefined,
  categories: EventCategory[] = [],
  extra: Partial<SyncActivityMeta> = {}
): SyncActivityMeta {
  if (!ev) return { ...extra };
  const cat = ev.category_id ? categories.find((c) => Number(c.id) === Number(ev.category_id)) : undefined;
  const tf = ev.time_from ? formatTimeHM(ev.time_from) : '';
  const tt = ev.time_to ? formatTimeHM(ev.time_to) : '';
  const timeRange = tf ? (tt && tt !== '--:--' ? `${tf}–${tt} น.` : `${tf} น.`) : null;
  const rawDress = String(ev.Dress || '').trim();
  const dress = rawDress && rawDress !== 'ไม่ระบุ' ? rawDress : null;

  return {
    event_date: ev.date || null,
    thai_date: ev.date ? formatThaiShortDate(ev.date) : null,
    time_range: timeRange,
    location: ev.location ? String(ev.location).trim() : null,
    department: ev.department ? String(ev.department).trim() : null,
    chairman: ev.chairman ? String(ev.chairman).trim() : null,
    dress,
    assignees: ev.description ? String(ev.description).trim() : null,
    category_name: cat?.name || null,
    category_color: cat?.color || null,
    event_status: ev.status || null,
    event_owner: ev.updated_by || ev.created_by || null,
    event_exists: Boolean(ev.id),
    ...extra,
  };
}

export function parseSystemSyncStatsFromDetail(detail: string | null | undefined): SyncActivityBatchStats | null {
  const text = String(detail || '').trim();
  if (!text) return null;

  const stats: SyncActivityBatchStats = {};
  let found = false;

  const matchNum = (regex: RegExp): number | undefined => {
    const m = text.match(regex);
    if (!m) return undefined;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : undefined;
  };

  const syncedTotal = matchNum(/ซิงค์\s+(\d+)\s+งาน/);
  if (syncedTotal !== undefined) {
    stats.syncedTotal = syncedTotal;
    found = true;
  }
  const created = matchNum(/เพิ่ม(?:\/กู้คืน)?\s+(\d+)/);
  if (created !== undefined) {
    stats.created = created;
    found = true;
  }
  const updated = matchNum(/อัปเดต\s+(\d+)/);
  if (updated !== undefined) {
    stats.updated = updated;
    found = true;
  }
  const duplicateSkipped = matchNum(/ซ้ำ(?:\s*\(ข้าม\)|ข้าม)?\s+(\d+)/);
  if (duplicateSkipped !== undefined) {
    stats.duplicateSkipped = duplicateSkipped;
    found = true;
  }
  const cancelledCount = matchNum(/ยกเลิก\s+(\d+)/);
  if (cancelledCount !== undefined) {
    stats.cancelledCount = cancelledCount;
    found = true;
  }
  const linked = matchNum(/เชื่อมโยงไม่ซ้ำ\s+(\d+)/);
  if (linked !== undefined) {
    stats.linked = linked;
    found = true;
  }
  const deleted = matchNum(/ลบส่วนเกิน(?:\/ยกเลิกบน\s*GCal)?\s+(\d+)/) ?? matchNum(/ลบบน\s*GCal\s+(\d+)/);
  if (deleted !== undefined) {
    stats.deleted = deleted;
    found = true;
  }
  const deduped = matchNum(/ลบซ้ำ(?:ค้าง)?\s+(\d+)/);
  if (deduped !== undefined) {
    stats.deduped = deduped;
    found = true;
  }
  const failed = matchNum(/ไม่สำเร็จ\s+(\d+)/);
  if (failed !== undefined) {
    stats.failed = failed;
    found = true;
  }
  const alreadySynced = matchNum(/\((\d+)\s+วาระงานบน\s+Google Calendar/) ?? matchNum(/ตรงกัน\s+(\d+)/);
  if (alreadySynced !== undefined) {
    stats.alreadySynced = alreadySynced;
    found = true;
  }

  // MySQL snapshot counts: "ซิงค์สำเร็จ: 77 วาระงาน, 45 บุคลากร, 21 ผู้ใช้"
  const evCnt = matchNum(/(\d+)\s+วาระงาน(?!บน)/);
  if (evCnt !== undefined) {
    stats.totalEvents = evCnt;
    found = true;
  }
  const personCnt = matchNum(/(\d+)\s+บุคลากร/);
  if (personCnt !== undefined) {
    stats.personsCount = personCnt;
    found = true;
  }
  const userCnt = matchNum(/(\d+)\s+ผู้ใช้/);
  if (userCnt !== undefined) {
    stats.usersCount = userCnt;
    found = true;
  }

  return found ? stats : null;
}

function inferTriggerAndDirection(log: SyncActivityLog): { trigger_label: string | null; direction: string | null } {
  const title = String(log.title || '');
  const detail = String(log.detail || '');
  const actor = String(log.actor_name || '');

  let triggerLabel: string | null = null;
  if (title.includes('เริ่มต้นเซิร์ฟเวอร์')) {
    triggerLabel = 'อัตโนมัติเมื่อเริ่มเซิร์ฟเวอร์';
  } else if (title.includes('Realtime') || actor === 'MySQL Realtime') {
    triggerLabel = 'Realtime Watcher';
  } else if (title.includes('หลังดึงข้อมูล MySQL')) {
    triggerLabel = 'ซิงค์ต่อเนื่องหลังดึง MySQL';
  } else if (title.includes('ทั้งหมดขึ้น Google Calendar') || title.includes('เรียกคืน')) {
    triggerLabel = 'สั่งซิงค์จากศูนย์จัดการ';
  } else if (actor === 'ระบบอัตโนมัติ') {
    triggerLabel = 'ระบบอัตโนมัติ';
  } else if (actor) {
    triggerLabel = 'ดำเนินการโดยผู้ใช้';
  }

  let direction: string | null = null;
  if (log.channel === 'google_calendar') {
    if (log.operation === 'delete') {
      direction = 'ระบบนัดหมาย → ลบใน Google Calendar';
    } else if (detail.includes('พบงานที่เหมือนกัน') || detail.includes('ป้องกันข้อมูลซ้ำ') || detail.includes('ไม่ให้ซ้ำ')) {
      direction = 'ตรวจพบงานซ้ำใน Google Calendar (ข้ามอัตโนมัติ)';
    } else if (detail.includes('ถังขยะ') || title.includes('เรียกคืน')) {
      direction = 'Google Calendar Trash → กู้คืนกิจกรรม';
    } else if (detail.includes('เชื่อมโยง') && log.entity_type === 'event') {
      direction = 'MySQL ↔ Google Calendar';
    } else {
      direction = 'MySQL → Google Calendar';
    }
  } else if (log.channel === 'mysql') {
    if (log.operation === 'sync') {
      direction = 'MySQL Database → Local Store';
    } else if (detail.includes('Local Store')) {
      direction = 'Local Store (MySQL ปิดใช้งาน)';
    } else {
      direction = 'ระบบนัดหมาย → MySQL Database';
    }
  }

  return { trigger_label: triggerLabel, direction };
}

export interface SyncEnrichmentContext {
  events: EventItem[];
  categories: EventCategory[];
  calendarId?: string;
  mysqlHost?: string;
  mysqlDatabase?: string;
}

export function enrichSyncActivityLogs(
  logs: SyncActivityLog[],
  ctx: SyncEnrichmentContext
): SyncActivityLog[] {
  const eventsById = new Map<number, EventItem>();
  const eventsByGcalId = new Map<string, EventItem>();
  for (const ev of ctx.events || []) {
    if (ev.id) eventsById.set(Number(ev.id), ev);
    if (ev.google_calendar_event_id) {
      eventsByGcalId.set(String(ev.google_calendar_event_id).trim(), ev);
    }
  }

  return (logs || []).map((log) => {
    const existingMeta: SyncActivityMeta = log.meta ? { ...log.meta } : {};
    let matchedEvent: EventItem | undefined;
    if (log.entity_type === 'event') {
      if (log.entity_id !== null && log.entity_id !== undefined) {
        matchedEvent = eventsById.get(Number(log.entity_id));
      }
      if (!matchedEvent && log.google_event_id) {
        matchedEvent = eventsByGcalId.get(String(log.google_event_id).trim());
      }
    }

    const eventMeta = matchedEvent
      ? buildEventSyncMeta(matchedEvent, ctx.categories, existingMeta)
      : { ...existingMeta, event_exists: Boolean(existingMeta.event_exists && matchedEvent) };

    const inferred = inferTriggerAndDirection(log);
    const parsedStats =
      eventMeta.batch_stats ||
      (log.entity_type === 'system' || log.entity_type === 'database'
        ? parseSystemSyncStatsFromDetail(log.detail)
        : null);

    const isDuplicateSkip = Boolean(
      eventMeta.is_duplicate_skip ||
      (log.status === 'skipped' &&
        (String(log.detail || '').includes('พบงานที่เหมือนกัน') ||
         String(log.detail || '').includes('ป้องกันข้อมูลซ้ำ') ||
         String(log.detail || '').includes('ข้ามการซิงค์เพื่อไม่ให้ซ้ำ')))
    );

    const mergedMeta: SyncActivityMeta = {
      ...eventMeta,
      is_duplicate_skip: isDuplicateSkip,
      trigger_label: eventMeta.trigger_label || inferred.trigger_label,
      direction: eventMeta.direction || inferred.direction,
      calendar_id:
        eventMeta.calendar_id ||
        (log.channel === 'google_calendar' && ctx.calendarId ? ctx.calendarId : null),
      mysql_host:
        eventMeta.mysql_host ||
        (log.channel === 'mysql' && ctx.mysqlHost ? ctx.mysqlHost : null),
      mysql_database:
        eventMeta.mysql_database ||
        (log.channel === 'mysql' && ctx.mysqlDatabase ? ctx.mysqlDatabase : null),
      batch_stats: parsedStats,
      changes: Array.isArray(existingMeta.changes) && existingMeta.changes.length > 0 ? existingMeta.changes : undefined,
    };

    return {
      ...log,
      meta: mergedMeta,
    };
  });
}
