import fs from 'fs';
import net from 'net';
import * as webpush from 'web-push';
import { store } from '../db/store.ts';
import { EventItem, PushSubscriptionItem, SyncActivityFieldChange, UserNotificationState } from '../types.ts';
import {
  addDays,
  formatDateTimeSQL,
  formatHMS,
  formatThaiShortDate,
  formatTimeHM,
  formatYMD,
  getBangkokNow,
} from '../utils/thai.ts';
import { classifyDutyCategory, isDutyStatusCurrentOrUpcoming } from '../utils/dutyStatus.ts';
import { resolvePersonFullName, resolvePersonProfileAvatar } from '../utils/personProfile.ts';
import { appCache, CACHE_TAGS } from '../cache/index.ts';

const VAPID_STORE_PATH = '/tmp/vapid_keys.json';

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
  source: 'env' | 'generated';
}

export interface WebPushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  url?: string;
  requireInteraction?: boolean;
  data?: Record<string, unknown>;
}

export type NotificationAlertKind =
  | 'starting_soon'
  | 'ongoing'
  | 'event_created'
  | 'event_updated'
  | 'event_deleted'
  | 'changed'
  | 'leave_due_start'
  | 'leave_due_end'
  | 'leave_expired'
  | 'leave_tomorrow'
  | 'leave_changed'
  | 'duty_leave'
  | 'duty_travel';

export interface LiveNotificationAlert {
  id: string;
  kind: NotificationAlertKind;
  category: 'urgent' | 'event_change' | 'leave_due';
  severity: 'urgent' | 'warning' | 'info' | 'danger' | 'added';
  title: string;
  subtitle: string;
  timeLabel: string;
  dateLabel: string;
  location: string;
  badgeText: string;
  minutesUntil: number | null;
  eventId: number | null;
  event: EventItem | null;
  avatar?: string;
  actorName?: string;
  activityTimeLabel?: string;
  dutyCategory?: 'leave' | 'travel';
}

let cachedVapid: VapidConfig | null = null;
let vapidConfigured = false;

function isPrivateOrLocalIp(ip: string): boolean {
  const normalized = ip.replace(/^\[|\]$/g, '').toLowerCase();
  if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrLocalIp(normalized.slice(7));
  }
  const parts = normalized.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function isSafeHttpsPushEndpoint(rawUrl: string): boolean {
  try {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed || trimmed.length > 2048) return false;
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (net.isIP(host) && isPrivateOrLocalIp(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function resetVapidConfigCache(): void {
  cachedVapid = null;
  vapidConfigured = false;
}

export function generateNewVapidKeysPair(): { publicKey: string; privateKey: string } {
  return webpush.generateVAPIDKeys();
}

function getOrCreateVapidConfig(): VapidConfig {
  if (cachedVapid) return cachedVapid;

  const eff = store.getEffectiveEnvConfig();
  const envPub = eff.vapidPublicKey;
  const envPriv = eff.vapidPrivateKey;
  const rawSubject = eff.vapidSubject;
  const subject =
    rawSubject && (rawSubject.startsWith('mailto:') || rawSubject.startsWith('https://'))
      ? rawSubject
      : rawSubject && rawSubject.includes('@')
        ? `mailto:${rawSubject}`
        : 'mailto:admin@dpmpry.online';

  if (envPub && envPriv) {
    cachedVapid = { publicKey: envPub, privateKey: envPriv, subject, source: 'env' };
  } else {
    try {
      if (fs.existsSync(VAPID_STORE_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(VAPID_STORE_PATH, 'utf-8')) as Partial<VapidConfig>;
        if (parsed.publicKey && parsed.privateKey) {
          cachedVapid = {
            publicKey: parsed.publicKey,
            privateKey: parsed.privateKey,
            subject,
            source: 'generated',
          };
        }
      }
    } catch {
      // regenerate cleanly below
    }

    if (!cachedVapid) {
      const generated = webpush.generateVAPIDKeys();
      cachedVapid = {
        publicKey: generated.publicKey,
        privateKey: generated.privateKey,
        subject,
        source: 'generated',
      };
      try {
        fs.writeFileSync(
          VAPID_STORE_PATH,
          JSON.stringify({ publicKey: generated.publicKey, privateKey: generated.privateKey }, null, 2),
          { encoding: 'utf-8', mode: 0o600 }
        );
      } catch (err) {
        console.warn('[WebPush] Failed persisting VAPID keys to temp file:', err);
      }
    }
  }

  if (!vapidConfigured && cachedVapid) {
    try {
      webpush.setVapidDetails(cachedVapid.subject, cachedVapid.publicKey, cachedVapid.privateKey);
      vapidConfigured = true;
    } catch (err) {
      console.warn('[WebPush] Failed setting VAPID details:', err);
    }
  }

  return cachedVapid;
}

export function getVapidPublicKey(): string {
  return getOrCreateVapidConfig().publicKey;
}

export function getPushStats(): { total: number; active: number; vapidSource: 'env' | 'generated' } {
  const cfg = getOrCreateVapidConfig();
  const subs = store.getData().push_subscriptions || [];
  const active = subs.filter((s) => Number(s.is_active) === 1 && Boolean(s.endpoint)).length;
  return {
    total: subs.length,
    active,
    vapidSource: cfg.source,
  };
}

export async function sendWebPushToSubscription(
  sub: Pick<PushSubscriptionItem, 'endpoint' | 'p256dh' | 'auth'>,
  payload: WebPushPayload
): Promise<{ ok: boolean; expired?: boolean; error?: string }> {
  getOrCreateVapidConfig();
  if (!isSafeHttpsPushEndpoint(sub.endpoint) || !sub.p256dh || !sub.auth) {
    return { ok: false, expired: false, error: 'Invalid push subscription format' };
  }

  const bodyJson = JSON.stringify({
    title: payload.title,
    body: payload.body,
    icon: payload.icon || '/images/icon-192x192.png',
    badge: payload.badge || '/images/icon-72x72.png',
    tag: payload.tag || 'dpmpry-schedule',
    requireInteraction: Boolean(payload.requireInteraction),
    data: {
      url: payload.url || '/',
      ...(payload.data || {}),
    },
  });

  try {
    await webpush.sendNotification(
      {
        endpoint: sub.endpoint,
        keys: {
          p256dh: sub.p256dh,
          auth: sub.auth,
        },
      },
      bodyJson,
      { TTL: 3600 }
    );
    return { ok: true };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: number }).statusCode)
        : 0;
    const msg = err instanceof Error ? err.message : 'Push delivery failed';
    if (statusCode === 404 || statusCode === 410) {
      return { ok: false, expired: true, error: msg };
    }
    return { ok: false, expired: false, error: msg };
  }
}

export async function sendWebPushToAll(
  payload: WebPushPayload
): Promise<{ total: number; sent: number; failed: number; deactivated: number }> {
  const rawSubs = (store.getData().push_subscriptions || []).filter(
    (s) => Number(s.is_active) === 1 && s.endpoint && s.p256dh && s.auth
  );
  const subsByEndpoint = new Map<string, PushSubscriptionItem>();
  for (const s of rawSubs) {
    const ep = String(s.endpoint).trim();
    if (ep && !subsByEndpoint.has(ep)) {
      subsByEndpoint.set(ep, s);
    }
  }
  const subs = Array.from(subsByEndpoint.values());
  if (subs.length === 0) {
    return { total: 0, sent: 0, failed: 0, deactivated: 0 };
  }

  let sent = 0;
  let failed = 0;
  let deactivated = 0;

  await Promise.all(
    subs.map(async (sub) => {
      const res = await sendWebPushToSubscription(sub, payload);
      if (res.ok) {
        sent++;
      } else {
        failed++;
        if (res.expired) {
          sub.is_active = 0;
          deactivated++;
          await store.syncPushSubscriptionDeactivate(sub.endpoint);
        }
      }
    })
  );

  if (deactivated > 0) {
    store.save();
  }

  return { total: subs.length, sent, failed, deactivated };
}

export async function notifyEventViaWebPush(
  ev: EventItem,
  kind: 'create' | 'update' | 'postpone' | 'cancel' | 'reminder_1h' | 'reminder_tomorrow'
): Promise<{ total: number; sent: number; failed: number; deactivated: number }> {
  const timeStr = ev.time_from ? `${formatTimeHM(ev.time_from)} น.` : '';
  const dateStr = ev.date ? formatThaiShortDate(ev.date) : 'ยังไม่ระบุวันที่';

  const titleMap: Record<typeof kind, string> = {
    create: '📅 วาระงานใหม่',
    update: '✏️ แก้ไขวาระงาน',
    postpone: '⏸️ แจ้งเลื่อนกำหนดการ',
    cancel: '❌ แจ้งยกเลิกวาระงาน',
    reminder_1h: '⏰ อีกไม่ถึง 1 ชั่วโมงจะเริ่มงาน',
    reminder_tomorrow: '📌 สรุปวาระงานวันพรุ่งนี้',
  };

  const parts = [
    ev.title,
    `${dateStr}${timeStr ? ' เวลา ' + timeStr : ''}`,
    ev.location ? `📍 ${ev.location}` : '',
  ].filter(Boolean);

  return sendWebPushToAll({
    title: titleMap[kind],
    body: parts.join('\n'),
    tag: `event-${ev.id}-${kind}`,
    url: `/?eventId=${ev.id}`,
    requireInteraction: kind === 'reminder_1h' || kind === 'cancel',
    data: { eventId: ev.id, kind },
  });
}

export async function notifyTomorrowDigestViaWebPush(
  events: EventItem[],
  tomorrowDateStr: string
): Promise<{ total: number; sent: number; failed: number; deactivated: number }> {
  if (!events || events.length === 0) {
    return { total: 0, sent: 0, failed: 0, deactivated: 0 };
  }

  const thaiDate = formatThaiShortDate(tomorrowDateStr);

  if (events.length === 1) {
    const ev = events[0];
    const timeStr = ev.time_from ? `${formatTimeHM(ev.time_from)} น.` : '';
    const parts = [
      ev.title,
      `${thaiDate}${timeStr ? ' เวลา ' + timeStr : ''}`,
      ev.location ? `📍 ${ev.location}` : '',
      ev.Dress ? `👔 ${ev.Dress}` : '',
    ].filter(Boolean);

    return sendWebPushToAll({
      title: '📌 สรุปวาระงานวันพรุ่งนี้',
      body: parts.join('\n'),
      tag: `tomorrow-digest-${tomorrowDateStr}`,
      url: `/?eventId=${ev.id}`,
      requireInteraction: false,
      data: { eventId: ev.id, kind: 'reminder_tomorrow', date: tomorrowDateStr },
    });
  }

  const count = events.length;
  const previewLines: string[] = [];
  events.slice(0, 4).forEach((ev, idx) => {
    const time = ev.time_from ? formatTimeHM(ev.time_from) : '';
    const timePrefix = time ? `[${time}] ` : '';
    previewLines.push(`${idx + 1}. ${timePrefix}${ev.title}`);
  });
  if (count > 4) {
    previewLines.push(`... และภารกิจอื่นๆ อีก ${count - 4} รายการ`);
  }

  return sendWebPushToAll({
    title: `📌 สรุปวาระงานวันพรุ่งนี้ (${count} ภารกิจ) — ${thaiDate}`,
    body: previewLines.join('\n'),
    tag: `tomorrow-digest-${tomorrowDateStr}`,
    url: '/?day=tomorrow',
    requireInteraction: false,
    data: { kind: 'reminder_tomorrow', date: tomorrowDateStr, count },
  });
}

function parseMinutesOfDay(timeStr: string | null | undefined): number | null {
  if (!timeStr) return null;
  const parts = timeStr.split(':');
  if (parts.length < 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function parseBangkokDateTimeMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const clean = String(raw).trim().replace('T', ' ');
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = Number(m[4] || 0);
  const mm = Number(m[5] || 0);
  const ss = Number(m[6] || 0);
  const ms = Date.UTC(y, mo - 1, d, hh, mm, ss);
  return Number.isNaN(ms) ? null : ms;
}

function formatRelativeThaiTime(
  tsStr: string | null | undefined,
  nowEpochMs: number,
  todayYMD: string,
  yesterdayYMD: string
): string {
  const tsMs = parseBangkokDateTimeMs(tsStr);
  if (tsMs === null) return '';
  const diffMin = Math.floor((nowEpochMs - tsMs) / 60000);
  if (diffMin < 1) return 'เมื่อสักครู่';
  if (diffMin < 60) return `${diffMin} นาทีที่แล้ว`;
  const diffHr = Math.floor(diffMin / 60);
  const clean = String(tsStr || '').trim().replace('T', ' ');
  const ymd = clean.slice(0, 10);
  const hm = clean.slice(11, 16);
  if (diffHr < 12 && ymd === todayYMD) return `${diffHr} ชม. ที่แล้ว`;
  if (ymd === todayYMD) return hm ? `วันนี้ ${hm} น.` : 'วันนี้';
  if (ymd === yesterdayYMD) return hm ? `เมื่อวาน ${hm} น.` : 'เมื่อวาน';
  return `${formatThaiShortDate(ymd)}${hm ? ' ' + hm + ' น.' : ''}`;
}

function normalizeAuditEventTitle(detail: string): string {
  return String(detail || '')
    .replace(/^(เพิ่มนัดหมาย|แก้ไขนัดหมาย|เลื่อนนัดหมาย|ยกเลิกนัดหมาย|คืนสถานะปกตินัดหมาย|ลบนัดหมาย(?:\s*\([^)]+\))?|ลบนัดหมายย้อนหลัง|ปรับสถานะนัดหมาย(?:\s*\([^)]+\))?)\s*:\s*/u, '')
    .replace(/\s*\(\d{4}-\d{2}-\d{2}\)\s*$/u, '')
    .replace(/\s*->\s*.*$/u, '')
    .trim();
}

interface SharedNotificationsBase {
  today: string;
  tomorrow: string;
  summary: {
    startingSoon: number;
    ongoing: number;
    eventCreated: number;
    eventUpdated: number;
    eventDeleted: number;
    changes: number;
    leaveDue: number;
    leaves: number;
    travels: number;
    totalAlerts: number;
  };
  alerts: LiveNotificationAlert[];
  dutyAway: Array<Record<string, unknown>>;
}

function isPrivateEventNotif(ev: { is_private?: boolean | number; title?: string; description?: string }): boolean {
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

function sanitizeEventForPublicNotif(ev: EventItem, includePrivate: boolean): EventItem {
  if (includePrivate) return ev;
  return {
    ...ev,
    coordinator_name: '',
    coordinator_phone: '',
  };
}

function buildSharedNotificationsBase(includePrivate = false): SharedNotificationsBase {
  const bucket20s = Math.floor(Date.now() / 20_000);
  const scope = includePrivate ? 'auth' : 'pub';
  const cacheKey = `notif:base:v${store.getContentVersion()}:${scope}:b${bucket20s}`;
  return appCache.getOrSetSync<SharedNotificationsBase>(
    cacheKey,
    20_000,
    () => {
      const data = store.getData();
      const now = getBangkokNow();
      const today = formatYMD(now);
      const yesterday = addDays(now, -1);
      const tomorrow = addDays(now, 1);
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const nowSQL = formatDateTimeSQL(now);
      const nowEpochMs = Date.UTC(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        now.getHours(),
        now.getMinutes(),
        now.getSeconds()
      );

      const WINDOW_48H_MS = 48 * 3600 * 1000;
      const WINDOW_72H_MS = 72 * 3600 * 1000;
      const WINDOW_24H_MS = 24 * 3600 * 1000;

      type PrioritizedAlert = LiveNotificationAlert & { _bucket: number; _sortTimeMs: number };
      const prioritized: PrioritizedAlert[] = [];

  const eventMap = new Map<number, EventItem>();
  for (const ev of data.events || []) {
    if (!ev.is_deleted && (includePrivate || !isPrivateEventNotif(ev))) {
      eventMap.set(Number(ev.id), ev);
    }
  }

  // ---------------------------------------------------------------------------
  // 1) URGENT & LIVE EVENTS (Starting within 65m or ongoing right now today)
  // ---------------------------------------------------------------------------
  const todayEvents = (data.events || [])
    .filter((ev) => !ev.is_deleted && ev.date === today && ev.status === 'ปกติ' && (includePrivate || !isPrivateEventNotif(ev)))
    .sort((a, b) => (a.time_from || '').localeCompare(b.time_from || ''));

  let startingSoonCount = 0;
  let ongoingCount = 0;

  for (const ev of todayEvents) {
    const startMin = parseMinutesOfDay(ev.time_from);
    const endMin = parseMinutesOfDay(ev.time_to) ?? (startMin !== null ? startMin + 120 : null);
    const timeLabel = ev.time_from ? `${formatTimeHM(ev.time_from)} น.` : '--:--';
    const dateLabel = formatThaiShortDate(ev.date);

    if (startMin !== null && startMin > nowMinutes) {
      const diff = startMin - nowMinutes;
      if (diff <= 65) {
        startingSoonCount++;
        const isUrgent = diff <= 15;
        prioritized.push({
          id: `event-soon-${ev.id}-${isUrgent ? '15m' : '60m'}`,
          kind: 'starting_soon',
          category: 'urgent',
          severity: isUrgent ? 'urgent' : 'warning',
          title: ev.title,
          subtitle: ev.chairman ? `ประธาน: ${ev.chairman}` : ev.department || 'วาระงานใกล้ถึงเวลาเริ่ม',
          timeLabel,
          dateLabel,
          location: ev.location || '—',
          badgeText: diff <= 1 ? 'เริ่มใน 1 นาที' : `เริ่มในอีก ${diff} นาที`,
          minutesUntil: diff,
          eventId: ev.id,
          event: sanitizeEventForPublicNotif(ev, includePrivate),
          _bucket: isUrgent ? 10 : 12,
          _sortTimeMs: nowEpochMs + (1000 - diff) * 1000,
        });
      }
    } else if (startMin !== null && startMin <= nowMinutes && (endMin === null || endMin >= nowMinutes)) {
      ongoingCount++;
      prioritized.push({
        id: `event-ongoing-${ev.id}`,
        kind: 'ongoing',
        category: 'urgent',
        severity: 'warning',
        title: ev.title,
        subtitle: ev.chairman ? `ประธาน: ${ev.chairman}` : ev.department || 'กำลังดำเนินการ',
        timeLabel,
        dateLabel,
        location: ev.location || '—',
        badgeText: 'กำลังดำเนินการ',
        minutesUntil: 0,
        eventId: ev.id,
        event: sanitizeEventForPublicNotif(ev, includePrivate),
        _bucket: 15,
        _sortTimeMs: nowEpochMs,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 2) SMART EVENT LIFECYCLE CHANGES: ADDED / EDITED / POSTPONED / CANCELLED / DELETED
  // ---------------------------------------------------------------------------
  const auditLogs = data.audit_logs || [];
  const syncLogs = data.sync_activity_logs || [];

  // Map recent field-level changes per eventId from sync_activity_logs
  const syncChangesByEventId = new Map<number, { summary: string; createdAt: string }>();
  for (const s of syncLogs) {
    if (s.entity_type !== 'event' || !s.entity_id) continue;
    const eid = Number(s.entity_id);
    if (!Number.isFinite(eid) || syncChangesByEventId.has(eid)) continue;
    const tsMs = parseBangkokDateTimeMs(s.created_at);
    if (tsMs === null || nowEpochMs - tsMs > WINDOW_72H_MS) continue;
    const changes = s.meta?.changes || [];
    if (changes.length > 0) {
      const summary = changes
        .slice(0, 2)
        .map((c: SyncActivityFieldChange) => `${c.label}: ${c.before} → ${c.after}`)
        .join(' · ');
      syncChangesByEventId.set(eid, { summary, createdAt: s.created_at });
    }
  }

  // Collect recently deleted events (72h window)
  const deletedEventIds = new Set<number>();
  const emittedDeleteKeys = new Set<string>();
  let eventDeletedCount = 0;

  for (const log of auditLogs) {
    if (log.action !== 'DELETE_EVENT') continue;
    const tsMs = parseBangkokDateTimeMs(log.created_at);
    if (tsMs === null || nowEpochMs - tsMs > WINDOW_72H_MS) continue;
    const eid = log.target_id !== null ? Number(log.target_id) : NaN;
    if (Number.isFinite(eid)) deletedEventIds.add(eid);
    const dedupKey = Number.isFinite(eid) ? `id-${eid}` : `log-${log.id}`;
    if (emittedDeleteKeys.has(dedupKey)) continue;
    emittedDeleteKeys.add(dedupKey);

    const title = normalizeAuditEventTitle(log.detail) || `วาระงาน #${log.target_id || log.id}`;
    if (!includePrivate && isPrivateEventNotif({ title, description: log.detail })) continue;
    const relTime = formatRelativeThaiTime(log.created_at, nowEpochMs, today, yesterday);
    eventDeletedCount++;
    prioritized.push({
      id: `event-deleted-${dedupKey}-${log.created_at.replace(/\D/g, '').slice(0, 12)}`,
      kind: 'event_deleted',
      category: 'event_change',
      severity: 'danger',
      title,
      subtitle: `ลบออกจากระบบโดย ${log.actor_name || log.username || 'เจ้าหน้าที่'}`,
      timeLabel: relTime || 'ล่าสุด',
      dateLabel: formatThaiShortDate(log.created_at),
      location: '—',
      badgeText: 'ลบวาระงาน',
      minutesUntil: null,
      eventId: null,
      event: null,
      actorName: log.actor_name || log.username,
      activityTimeLabel: relTime,
      _bucket: 25,
      _sortTimeMs: tsMs,
    });
  }

  // Fallback check on sync_activity for event deletes if not already captured by audit_logs
  for (const s of syncLogs) {
    if (s.entity_type !== 'event' || s.operation !== 'delete') continue;
    const tsMs = parseBangkokDateTimeMs(s.created_at);
    if (tsMs === null || nowEpochMs - tsMs > WINDOW_72H_MS) continue;
    const eid = s.entity_id !== null ? Number(s.entity_id) : NaN;
    if (Number.isFinite(eid) && deletedEventIds.has(eid)) continue;
    if (Number.isFinite(eid) && eventMap.has(eid)) continue;
    if (!includePrivate && isPrivateEventNotif({ title: s.title || '', description: s.detail || '' })) continue;
    const dedupKey = Number.isFinite(eid) ? `id-${eid}` : `sync-${s.id}`;
    if (emittedDeleteKeys.has(dedupKey)) continue;
    emittedDeleteKeys.add(dedupKey);

    const relTime = formatRelativeThaiTime(s.created_at, nowEpochMs, today, yesterday);
    eventDeletedCount++;
    prioritized.push({
      id: `event-deleted-${dedupKey}-${s.created_at.replace(/\D/g, '').slice(0, 12)}`,
      kind: 'event_deleted',
      category: 'event_change',
      severity: 'danger',
      title: s.title || `วาระงาน #${s.entity_id || s.id}`,
      subtitle: `ลบออกจากระบบ${s.actor_name ? 'โดย ' + s.actor_name : ''}`,
      timeLabel: relTime || 'ล่าสุด',
      dateLabel: formatThaiShortDate(s.created_at),
      location: '—',
      badgeText: 'ลบวาระงาน',
      minutesUntil: null,
      eventId: null,
      event: null,
      actorName: s.actor_name || undefined,
      activityTimeLabel: relTime,
      _bucket: 25,
      _sortTimeMs: tsMs,
    });
  }

  // Latest event edits / status changes from audit_logs (72h)
  const latestUpdateByEventId = new Map<
    number,
    { action: string; actorName: string; detail: string; createdAt: string; tsMs: number }
  >();
  for (const log of auditLogs) {
    if (!['UPDATE_EVENT', 'POSTPONE_EVENT', 'CANCEL_EVENT', 'RESTORE_EVENT'].includes(log.action)) continue;
    const eid = log.target_id !== null ? Number(log.target_id) : NaN;
    if (!Number.isFinite(eid) || deletedEventIds.has(eid)) continue;
    const tsMs = parseBangkokDateTimeMs(log.created_at);
    if (tsMs === null || nowEpochMs - tsMs > WINDOW_72H_MS) continue;
    const existing = latestUpdateByEventId.get(eid);
    if (!existing || tsMs > existing.tsMs) {
      latestUpdateByEventId.set(eid, {
        action: log.action,
        actorName: log.actor_name || log.username || 'เจ้าหน้าที่',
        detail: log.detail || '',
        createdAt: log.created_at,
        tsMs,
      });
    }
  }

  // Latest event creates from audit_logs (48h)
  const latestCreateByEventId = new Map<
    number,
    { actorName: string; createdAt: string; tsMs: number }
  >();
  for (const log of auditLogs) {
    if (log.action !== 'CREATE_EVENT') continue;
    const eid = log.target_id !== null ? Number(log.target_id) : NaN;
    if (!Number.isFinite(eid) || deletedEventIds.has(eid)) continue;
    const tsMs = parseBangkokDateTimeMs(log.created_at);
    if (tsMs === null || nowEpochMs - tsMs > WINDOW_48H_MS) continue;
    if (!latestCreateByEventId.has(eid)) {
      latestCreateByEventId.set(eid, {
        actorName: log.actor_name || log.username || 'เจ้าหน้าที่',
        createdAt: log.created_at,
        tsMs,
      });
    }
  }

  let eventUpdatedCount = 0;
  let eventCreatedCount = 0;
  const handledUpdateIds = new Set<number>();

  for (const [eid, info] of latestUpdateByEventId.entries()) {
    const ev = eventMap.get(eid);
    if (!ev) continue;
    handledUpdateIds.add(eid);

    const isCancel = info.action === 'CANCEL_EVENT' || ev.status === 'ยกเลิก';
    const isPostpone = info.action === 'POSTPONE_EVENT' || ev.status === 'เลื่อน';
    const isRestore = info.action === 'RESTORE_EVENT';
    const relTime = formatRelativeThaiTime(info.createdAt, nowEpochMs, today, yesterday);
    const fieldDiff = syncChangesByEventId.get(eid)?.summary;

    const badgeText = isCancel
      ? 'ยกเลิกนัด'
      : isPostpone
        ? 'เลื่อนกำหนด'
        : isRestore
          ? 'คืนสถานะปกติ'
          : 'แก้ไขวาระงาน';

    const subtitleParts: string[] = [];
    if (isCancel) {
      subtitleParts.push(ev.cancel_reason ? `เหตุผล: ${ev.cancel_reason}` : 'ยกเลิกกำหนดการ');
    } else if (isPostpone) {
      const postponeExtras = [
        ev.postpone_location ? `สถานที่: ${ev.postpone_location}` : '',
        ev.postpone_description ? `ผู้ปฏิบัติ: ${ev.postpone_description}` : '',
        ev.postpone_chairman ? `ประธาน: ${ev.postpone_chairman}` : '',
      ].filter(Boolean);
      subtitleParts.push(
        [
          ev.postpone_date ? `เลื่อนไปวันที่ ${formatThaiShortDate(ev.postpone_date)}` : 'เลื่อนกำหนดการ (รอระบุวันใหม่)',
          ...postponeExtras,
        ].join(' · ')
      );
    } else if (fieldDiff) {
      subtitleParts.push(fieldDiff);
    } else {
      subtitleParts.push('อัปเดตรายละเอียดวาระงาน');
    }
    if (info.actorName) subtitleParts.push(`โดย ${info.actorName}`);

    eventUpdatedCount++;
    prioritized.push({
      id: `event-upd-${ev.id}-${info.createdAt.replace(/\D/g, '').slice(0, 12)}`,
      kind: isCancel || isPostpone ? 'changed' : 'event_updated',
      category: 'event_change',
      severity: isCancel ? 'danger' : isRestore ? 'info' : 'warning',
      title: ev.title,
      subtitle: subtitleParts.join(' · '),
      timeLabel: `${ev.time_from ? formatTimeHM(ev.time_from) + ' น.' : ''}${relTime ? (ev.time_from ? ' · ' : '') + relTime : ''}`,
      dateLabel: ev.date ? formatThaiShortDate(ev.date) : formatThaiShortDate(info.createdAt),
      location: ev.location || '—',
      badgeText,
      minutesUntil: null,
      eventId: ev.id,
      event: sanitizeEventForPublicNotif(ev, includePrivate),
      actorName: info.actorName,
      activityTimeLabel: relTime,
      _bucket: isCancel || isPostpone ? 22 : 26,
      _sortTimeMs: info.tsMs,
    });
  }

  // Also cover events marked เลื่อน/ยกเลิก or updated within 48h without audit log entry
  const minRecentDate = addDays(now, -2);
  for (const ev of data.events || []) {
    if (ev.is_deleted) continue;
    if (!includePrivate && isPrivateEventNotif(ev)) continue;
    if (handledUpdateIds.has(ev.id) || deletedEventIds.has(ev.id)) continue;

    if ((ev.status === 'เลื่อน' || ev.status === 'ยกเลิก') && (!ev.date || ev.date >= minRecentDate)) {
      handledUpdateIds.add(ev.id);
      const isCancel = ev.status === 'ยกเลิก';
      const tsRef = ev.cancelled_at || ev.updated || `${ev.date || today} 08:00:00`;
      const tsMs = parseBangkokDateTimeMs(tsRef) ?? nowEpochMs;
      const relTime = formatRelativeThaiTime(ev.cancelled_at || ev.updated, nowEpochMs, today, yesterday);
      eventUpdatedCount++;
      prioritized.push({
        id: `event-changed-${ev.id}-${ev.status}`,
        kind: 'changed',
        category: 'event_change',
        severity: isCancel ? 'danger' : 'warning',
        title: ev.title,
        subtitle: isCancel
          ? ev.cancel_reason || 'ยกเลิกกำหนดการ'
          : [
              ev.postpone_date ? `เลื่อนไปวันที่ ${formatThaiShortDate(ev.postpone_date)}` : 'เลื่อนกำหนดการ (รอระบุวันใหม่)',
              ev.postpone_location ? `สถานที่: ${ev.postpone_location}` : '',
              ev.postpone_description ? `ผู้ปฏิบัติ: ${ev.postpone_description}` : '',
              ev.postpone_chairman ? `ประธาน: ${ev.postpone_chairman}` : '',
            ]
              .filter(Boolean)
              .join(' · '),
        timeLabel: `${ev.time_from ? formatTimeHM(ev.time_from) + ' น.' : ''}${relTime ? (ev.time_from ? ' · ' : '') + relTime : ''}`,
        dateLabel: formatThaiShortDate(ev.date),
        location: ev.location || '—',
        badgeText: isCancel ? 'ยกเลิกนัด' : 'เลื่อนกำหนด',
        minutesUntil: null,
        eventId: ev.id,
        event: sanitizeEventForPublicNotif(ev, includePrivate),
        actorName: ev.cancelled_by || ev.updated_by || undefined,
        activityTimeLabel: relTime,
        _bucket: 22,
        _sortTimeMs: tsMs,
      });
      continue;
    }

    const updMs = parseBangkokDateTimeMs(ev.updated);
    const crtMs = parseBangkokDateTimeMs(ev.created_at);
    const hasUpdatedBy = Boolean(ev.updated_by && String(ev.updated_by).trim());
    if (
      hasUpdatedBy &&
      updMs !== null &&
      nowEpochMs - updMs <= WINDOW_48H_MS &&
      (crtMs === null || updMs - crtMs > 60000) &&
      (!ev.date || ev.date >= minRecentDate)
    ) {
      handledUpdateIds.add(ev.id);
      const relTime = formatRelativeThaiTime(ev.updated, nowEpochMs, today, yesterday);
      const fieldDiff = syncChangesByEventId.get(ev.id)?.summary;
      const actor = ev.updated_by || '';
      eventUpdatedCount++;
      prioritized.push({
        id: `event-upd-${ev.id}-${String(ev.updated || '').replace(/\D/g, '').slice(0, 12)}`,
        kind: 'event_updated',
        category: 'event_change',
        severity: 'warning',
        title: ev.title,
        subtitle: `${fieldDiff || 'แก้ไขข้อมูลวาระงาน'}${actor ? ' · โดย ' + actor : ''}`,
        timeLabel: `${ev.time_from ? formatTimeHM(ev.time_from) + ' น.' : ''}${relTime ? (ev.time_from ? ' · ' : '') + relTime : ''}`,
        dateLabel: formatThaiShortDate(ev.date),
        location: ev.location || '—',
        badgeText: 'แก้ไขวาระงาน',
        minutesUntil: null,
        eventId: ev.id,
        event: sanitizeEventForPublicNotif(ev, includePrivate),
        actorName: actor || undefined,
        activityTimeLabel: relTime,
        _bucket: 26,
        _sortTimeMs: updMs,
      });
    }
  }

  // Newly created events (48h window) — skip cancelled events or events deleted
  const handledCreateIds = new Set<number>();
  for (const ev of data.events || []) {
    if (ev.is_deleted || deletedEventIds.has(ev.id) || ev.status === 'ยกเลิก') continue;
    if (!includePrivate && isPrivateEventNotif(ev)) continue;
    if (ev.date && ev.date < today) continue;
    const auditCreate = latestCreateByEventId.get(ev.id);
    const crtMs = auditCreate?.tsMs ?? parseBangkokDateTimeMs(ev.created_at);
    if (crtMs === null || nowEpochMs - crtMs > WINDOW_48H_MS) continue;
    if (handledCreateIds.has(ev.id)) continue;
    handledCreateIds.add(ev.id);

    const createdAtStr = auditCreate?.createdAt || ev.created_at || '';
    const relTime = formatRelativeThaiTime(createdAtStr, nowEpochMs, today, yesterday);
    const actor = auditCreate?.actorName || ev.created_by || '';
    eventCreatedCount++;
    prioritized.push({
      id: `event-created-${ev.id}`,
      kind: 'event_created',
      category: 'event_change',
      severity: 'added',
      title: ev.title,
      subtitle: `${actor ? 'เพิ่มโดย ' + actor + ' · ' : ''}${ev.department || ev.chairman || 'กำหนดการใหม่'}`,
      timeLabel: `${ev.time_from ? formatTimeHM(ev.time_from) + ' น.' : ''}${relTime ? (ev.time_from ? ' · ' : '') + relTime : ''}`,
      dateLabel: ev.date ? formatThaiShortDate(ev.date) : 'ยังไม่ระบุวันที่',
      location: ev.location || '—',
      badgeText: 'เพิ่มงานใหม่',
      minutesUntil: null,
      eventId: ev.id,
      event: sanitizeEventForPublicNotif(ev, includePrivate),
      actorName: actor || undefined,
      activityTimeLabel: relTime,
      _bucket: 28,
      _sortTimeMs: crtMs,
    });
  }

  // ---------------------------------------------------------------------------
  // 3) SMART LEAVE & TRAVEL DUE-DATE / EXPIRY / CHANGE ALERTS
  // ---------------------------------------------------------------------------
  const allUsers = data.users || [];
  const allPersons = data.responsible_persons || [];
  const personById = new Map<number, (typeof allPersons)[number]>();
  for (const p of allPersons) personById.set(p.id, p);

  type RawDutyRec = {
    key: string;
    personId: number;
    name: string;
    avatar: string;
    dutyCategory: 'leave' | 'travel';
    leaveType: string;
    location: string;
    details: string;
    startDatetime: string | null | undefined;
    endDatetime: string | null | undefined;
  };

  const dutyRecords: RawDutyRec[] = [];
  const handledLeavePids = new Set<number>();
  const handledTravelPids = new Set<number>();

  for (const l of includePrivate ? store.getPersonLeaves() : []) {
    const p = personById.get(l.person_id);
    if (!p || p.is_transferred) continue;
    handledLeavePids.add(p.id);
    const enriched = { ...p, ...l };
    dutyRecords.push({
      key: `leave-${l.id}`,
      personId: p.id,
      name: resolvePersonFullName(enriched, allUsers, allPersons) || p.name,
      avatar: resolvePersonProfileAvatar(enriched, allUsers, allPersons).avatar,
      dutyCategory: 'leave',
      leaveType: l.leave_type || 'ลางาน',
      location: l.location || '',
      details: l.details || '',
      startDatetime: l.start_datetime,
      endDatetime: l.end_datetime,
    });
  }

  for (const t of store.getPersonTravels()) {
    const p = personById.get(t.person_id);
    if (!p || p.is_transferred) continue;
    handledTravelPids.add(p.id);
    const enriched = { ...p, ...t };
    dutyRecords.push({
      key: `travel-${t.id}`,
      personId: p.id,
      name: resolvePersonFullName(enriched, allUsers, allPersons) || p.name,
      avatar: resolvePersonProfileAvatar(enriched, allUsers, allPersons).avatar,
      dutyCategory: 'travel',
      leaveType: t.leave_type || 'ไปราชการ',
      location: t.location || '',
      details: t.details || '',
      startDatetime: t.start_datetime,
      endDatetime: t.end_datetime,
    });
  }

  for (const p of allPersons) {
    const cat = classifyDutyCategory(p);
    if (cat === 'normal') continue;
    if (!includePrivate && cat === 'leave') continue;
    if (cat === 'leave' && handledLeavePids.has(p.id)) continue;
    if (cat === 'travel' && handledTravelPids.has(p.id)) continue;
    dutyRecords.push({
      key: `person-${p.id}-${cat}`,
      personId: p.id,
      name: resolvePersonFullName(p, allUsers, allPersons) || p.name,
      avatar: resolvePersonProfileAvatar(p, allUsers, allPersons).avatar,
      dutyCategory: cat,
      leaveType: p.leave_type || (cat === 'travel' ? 'ไปราชการ' : 'ลางาน'),
      location: p.location || '',
      details: p.details || '',
      startDatetime: p.start_datetime,
      endDatetime: p.end_datetime,
    });
  }

  let leaveDueCount = 0;
  const expiredPersonIdsToday = new Set<number>();

  for (const rec of dutyRecords) {
    const isTravel = rec.dutyCategory === 'travel';
    if (!includePrivate && !isTravel) continue;
    const startClean = String(rec.startDatetime || '').trim().replace('T', ' ');
    const endClean = String(rec.endDatetime || '').trim().replace('T', ' ');
    const startYMD = /^\d{4}-\d{2}-\d{2}/.test(startClean) ? startClean.slice(0, 10) : '';
    const endYMD = /^\d{4}-\d{2}-\d{2}/.test(endClean) ? endClean.slice(0, 10) : '';
    const startNorm = startYMD
      ? startClean.length >= 16
        ? `${startClean.slice(0, 16)}:00`
        : `${startYMD} 00:00:00`
      : '';
    const endNorm = endYMD
      ? endClean.length >= 16
        ? `${endClean.slice(0, 16)}:00`
        : `${endYMD} 23:59:59`
      : '';
    const endHM = endClean.length >= 16 ? endClean.slice(11, 16) : '';
    const rangeLabel = startYMD
      ? endYMD && endYMD !== startYMD
        ? `${formatThaiShortDate(startYMD)} – ${formatThaiShortDate(endYMD)}`
        : formatThaiShortDate(startYMD)
      : 'วันนี้';

    // 3a) วันลา/ไปราชการครบกำหนดแล้ววันนี้
    if (endYMD === today && endNorm && endNorm <= nowSQL) {
      expiredPersonIdsToday.add(rec.personId);
      leaveDueCount++;
      const endMs = parseBangkokDateTimeMs(endNorm) ?? nowEpochMs;
      prioritized.push({
        id: `duty-expired-${rec.key}-${today}`,
        kind: 'leave_expired',
        category: 'leave_due',
        severity: 'info',
        title: rec.name,
        subtitle: `ครบกำหนด${rec.leaveType}แล้ว${endHM && endHM !== '23:59' ? ' เมื่อ ' + endHM + ' น.' : 'วันนี้'} · กลับปฏิบัติราชการปกติ`,
        timeLabel: rangeLabel,
        dateLabel: formatThaiShortDate(today),
        location: rec.location || '—',
        badgeText: 'ครบกำหนดแล้ว',
        minutesUntil: null,
        eventId: null,
        event: null,
        avatar: rec.avatar || '',
        dutyCategory: rec.dutyCategory,
        _bucket: 36,
        _sortTimeMs: endMs,
      });
      continue;
    }

    // 3b) วันสุดท้าย / ถึงกำหนดสิ้นสุดวันนี้ (หลายวันแล้วถึงวันสุดท้าย หรือ 1 วันในช่วงบ่าย)
    if (
      endYMD === today &&
      (!endNorm || endNorm > nowSQL) &&
      startYMD &&
      (startYMD < today || (startYMD === today && nowMinutes >= 12 * 60))
    ) {
      leaveDueCount++;
      prioritized.push({
        id: `duty-due-end-${rec.key}-${today}`,
        kind: 'leave_due_end',
        category: 'leave_due',
        severity: 'warning',
        title: rec.name,
        subtitle: `${rec.leaveType} · ถึงกำหนดสิ้นสุดวันนี้${endHM && endHM !== '23:59' ? ' เวลา ' + endHM + ' น.' : ''} (พรุ่งนี้กลับปฏิบัติงาน)`,
        timeLabel: rangeLabel,
        dateLabel: formatThaiShortDate(today),
        location: rec.location || '—',
        badgeText: isTravel ? 'ครบกำหนดกลับวันนี้' : 'วันลาวันสุดท้าย',
        minutesUntil: null,
        eventId: null,
        event: null,
        avatar: rec.avatar || '',
        dutyCategory: rec.dutyCategory,
        _bucket: 20,
        _sortTimeMs: nowEpochMs,
      });
      continue;
    }

    // 3c) ถึงกำหนดเริ่มลา / ไปราชการวันนี้
    if (startYMD === today && (!endNorm || endNorm > nowSQL)) {
      leaveDueCount++;
      prioritized.push({
        id: `duty-due-start-${rec.key}-${today}`,
        kind: 'leave_due_start',
        category: 'leave_due',
        severity: isTravel ? 'warning' : 'danger',
        title: rec.name,
        subtitle: `${rec.leaveType}${endYMD === today ? ' (วันนี้' + (endHM && endHM !== '23:59' ? ' ถึง ' + endHM + ' น.' : '') + ')' : endYMD ? ' · ถึง ' + formatThaiShortDate(endYMD) : ''}${rec.details ? ' · ' + rec.details : ''}`,
        timeLabel: rangeLabel,
        dateLabel: formatThaiShortDate(today),
        location: rec.location || '—',
        badgeText: isTravel ? 'ไปราชการถึงกำหนดวันนี้' : 'วันลาถึงกำหนดวันนี้',
        minutesUntil: null,
        eventId: null,
        event: null,
        avatar: rec.avatar || '',
        dutyCategory: rec.dutyCategory,
        _bucket: 18,
        _sortTimeMs: parseBangkokDateTimeMs(startNorm) ?? nowEpochMs,
      });
      continue;
    }

    // 3d) ถึงกำหนดเริ่มวันพรุ่งนี้ (แจ้งล่วงหน้า 1 วัน)
    if (startYMD === tomorrow) {
      leaveDueCount++;
      prioritized.push({
        id: `duty-tomorrow-${rec.key}-${tomorrow}`,
        kind: 'leave_tomorrow',
        category: 'leave_due',
        severity: 'info',
        title: rec.name,
        subtitle: `${rec.leaveType} · เริ่มวันพรุ่งนี้${endYMD && endYMD !== tomorrow ? ' ถึง ' + formatThaiShortDate(endYMD) : ''}`,
        timeLabel: rangeLabel,
        dateLabel: formatThaiShortDate(tomorrow),
        location: rec.location || '—',
        badgeText: isTravel ? 'ไปราชการพรุ่งนี้' : 'วันลาเริ่มพรุ่งนี้',
        minutesUntil: null,
        eventId: null,
        event: null,
        avatar: rec.avatar || '',
        dutyCategory: rec.dutyCategory,
        _bucket: 34,
        _sortTimeMs: nowEpochMs - 3600 * 1000,
      });
    }
  }

  // 3e) Recent AUTO_EXPIRE_DUTY_STATUS or manual Leave/Travel Add/Edit/Delete from audit_logs
  const leaveChangeActions = new Set([
    'ADD_PERSON_LEAVE',
    'UPDATE_PERSON_LEAVE',
    'DELETE_PERSON_LEAVE',
    'ADD_PERSON_TRAVEL',
    'UPDATE_PERSON_TRAVEL',
    'DELETE_PERSON_TRAVEL',
    'AUTO_EXPIRE_DUTY_STATUS',
  ]);
  const seenLeaveAuditKeys = new Set<string>();

  for (const log of auditLogs) {
    if (!leaveChangeActions.has(log.action)) continue;
    if (!includePrivate && !log.action.includes('TRAVEL')) continue;
    const tsMs = parseBangkokDateTimeMs(log.created_at);
    if (tsMs === null) continue;

    if (log.action === 'AUTO_EXPIRE_DUTY_STATUS') {
      if (nowEpochMs - tsMs > WINDOW_24H_MS) continue;
      const pid = log.target_id !== null ? Number(log.target_id) : NaN;
      if (Number.isFinite(pid) && expiredPersonIdsToday.has(pid)) continue;
      const dedupKey = `autoexp-${log.id}`;
      if (seenLeaveAuditKeys.has(dedupKey)) continue;
      seenLeaveAuditKeys.add(dedupKey);
      const relTime = formatRelativeThaiTime(log.created_at, nowEpochMs, today, yesterday);
      leaveDueCount++;
      prioritized.push({
        id: `duty-autoexp-${log.id}`,
        kind: 'leave_expired',
        category: 'leave_due',
        severity: 'info',
        title: 'ครบกำหนดระยะเวลาการลา / ไปราชการ',
        subtitle: log.detail || 'ปรับสถานะกลับเป็นปฏิบัติราชการปกติอัตโนมัติ',
        timeLabel: relTime || 'วันนี้',
        dateLabel: formatThaiShortDate(log.created_at),
        location: '—',
        badgeText: 'ครบกำหนดแล้ว',
        minutesUntil: null,
        eventId: null,
        event: null,
        dutyCategory: 'leave',
        activityTimeLabel: relTime,
        _bucket: 36,
        _sortTimeMs: tsMs,
      });
      continue;
    }

    if (nowEpochMs - tsMs > WINDOW_48H_MS) continue;
    const pid = log.target_id !== null ? Number(log.target_id) : NaN;
    const personObj = Number.isFinite(pid) ? personById.get(pid) : undefined;
    const isTravel = log.action.includes('TRAVEL');
    const isDelete = log.action.includes('DELETE');
    const isUpdate = log.action.includes('UPDATE');

    const dedupKey = `${log.action}-${log.target_id || log.detail}-${log.created_at.slice(0, 16)}`;
    if (seenLeaveAuditKeys.has(dedupKey)) continue;
    seenLeaveAuditKeys.add(dedupKey);

    const relTime = formatRelativeThaiTime(log.created_at, nowEpochMs, today, yesterday);
    const badgeText = isDelete
      ? isTravel
        ? 'ลบไปราชการ'
        : 'ลบการลา'
      : isUpdate
        ? isTravel
          ? 'แก้ไขไปราชการ'
          : 'แก้ไขการลา'
        : isTravel
          ? 'เพิ่มไปราชการ'
          : 'เพิ่มการลาใหม่';

    const cleanTitle = personObj
      ? resolvePersonFullName(personObj, allUsers, allPersons) || personObj.name
      : log.detail.replace(/^[^:]+:\s*/u, '').slice(0, 60) || badgeText;

    leaveDueCount++;
    prioritized.push({
      id: `duty-chg-${log.id}`,
      kind: 'leave_changed',
      category: 'leave_due',
      severity: isDelete ? 'danger' : isUpdate ? 'warning' : 'added',
      title: cleanTitle,
      subtitle: `${log.detail}${log.actor_name ? ' · โดย ' + log.actor_name : ''}`,
      timeLabel: relTime || 'ล่าสุด',
      dateLabel: formatThaiShortDate(log.created_at),
      location: '—',
      badgeText,
      minutesUntil: null,
      eventId: null,
      event: null,
      avatar: personObj ? resolvePersonProfileAvatar(personObj, allUsers, allPersons).avatar : '',
      dutyCategory: isTravel ? 'travel' : 'leave',
      actorName: log.actor_name || log.username,
      activityTimeLabel: relTime,
      _bucket: isDelete ? 29 : 32,
      _sortTimeMs: tsMs,
    });
  }

  // Sort by priority bucket asc, then latest activity time desc
  prioritized.sort((a, b) => {
    if (a._bucket !== b._bucket) return a._bucket - b._bucket;
    return b._sortTimeMs - a._sortTimeMs;
  });

  const alerts: LiveNotificationAlert[] = prioritized.map(({ _bucket: _b, _sortTimeMs: _s, ...rest }) => rest);

  // Full active & 1-day-ahead away staff list (used by Tab 2 / Leaves popup — leaves withheld from public feed)
  const activeAway = store
    .getAwayRecords({ nowSQL, alertMode: true })
    .filter((p) => includePrivate || p.status_category === 'travel')
    .map((p) => ({
      ...p,
      name: resolvePersonFullName(p, allUsers, allPersons) || p.name,
      avatar: resolvePersonProfileAvatar(p, allUsers, allPersons).avatar,
    }));
  const leavesOnly = activeAway.filter((p) => p.status_category === 'leave');
  const travelsOnly = activeAway.filter((p) => p.status_category === 'travel');

  return {
    today,
    tomorrow,
    summary: {
      startingSoon: startingSoonCount,
      ongoing: ongoingCount,
      eventCreated: eventCreatedCount,
      eventUpdated: eventUpdatedCount,
      eventDeleted: eventDeletedCount,
      changes: eventCreatedCount + eventUpdatedCount + eventDeletedCount,
      leaveDue: leaveDueCount,
      leaves: leavesOnly.length,
      travels: travelsOnly.length,
      totalAlerts: alerts.length,
    },
    alerts,
    dutyAway: activeAway as unknown as Array<Record<string, unknown>>,
  };
    },
    { tags: [CACHE_TAGS.NOTIFICATIONS] }
  );
}

export function buildNotificationsFeed(
  userState?: UserNotificationState | null,
  options?: { includePrivate?: boolean }
) {
  const base = buildSharedNotificationsBase(Boolean(options?.includePrivate));
  const now = getBangkokNow();
  const nowSQL = formatDateTimeSQL(now);
  const nowHMS = formatHMS(now);

  const readSet = new Set<string>(userState?.read_ids || []);
  const dismissedSet = new Set<string>(userState?.dismissed_ids || []);
  const activeAlertsForUser = base.alerts.filter((a) => !dismissedSet.has(a.id));
  const unreadSuggestedCount = activeAlertsForUser.filter((a) => !readSet.has(a.id)).length;

  return {
    serverTime: nowSQL,
    nowHMS,
    today: base.today,
    tomorrow: base.tomorrow,
    unreadSuggestedCount,
    userState: userState
      ? {
          readIds: userState.read_ids || [],
          dismissedIds: userState.dismissed_ids || [],
          prefs: userState.prefs || null,
        }
      : null,
    summary: base.summary,
    alerts: base.alerts,
    dutyAway: base.dutyAway,
    pushStats: getPushStats(),
  };
}

let reminderRunning = false;
const sentTomorrowDigestDates = new Set<string>();
const sent1HourReminderKeys = new Set<string>();

export async function processScheduledEventReminders(): Promise<void> {
  if (reminderRunning) return;
  reminderRunning = true;
  try {
    const data = store.getData();
    const now = getBangkokNow();
    const today = formatYMD(now);
    const tomorrow = addDays(now, 1);
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const currentHour = now.getHours();

    // Bound memory sets WITHOUT ever erasing today's latches
    if (sentTomorrowDigestDates.size > 200) {
      for (const k of Array.from(sentTomorrowDigestDates)) {
        if (!k.startsWith(today)) sentTomorrowDigestDates.delete(k);
      }
    }
    if (sent1HourReminderKeys.size > 500) {
      for (const k of Array.from(sent1HourReminderKeys)) {
        if (!k.startsWith(`1h_${today}_`)) sent1HourReminderKeys.delete(k);
      }
    }

    // 1) 1-hour advance reminder for today's upcoming events
    for (const ev of data.events || []) {
      if (ev.is_deleted || ev.status !== 'ปกติ' || !ev.date) continue;

      if (ev.date === today && !ev.notified_1hour) {
        const reminderKey = `1h_${today}_${ev.id}`;
        if (sent1HourReminderKeys.has(reminderKey)) {
          ev.notified_1hour = 1;
          continue;
        }
        const startMin = parseMinutesOfDay(ev.time_from);
        if (startMin !== null) {
          const diff = startMin - nowMinutes;
          if (diff >= 1 && diff <= 65) {
            sent1HourReminderKeys.add(reminderKey);
            ev.notified_1hour = 1;
            await store.markEventNotified(ev.id, '1hour');
            await notifyEventViaWebPush(ev, 'reminder_1h');
          }
        }
      }
    }

    // 2) Tomorrow advance reminder after 17:00 (strictly ONCE per day, persisted across restarts!)
    if (currentHour >= 17) {
      const alreadySentToday =
        sentTomorrowDigestDates.has(today) || store.getLastTomorrowDigestDate() === today;

      if (!alreadySentToday) {
        const tomorrowEvents = (data.events || []).filter(
          (ev) => !ev.is_deleted && ev.status === 'ปกติ' && ev.date === tomorrow
        );

        const needsNotification = tomorrowEvents.some(
          (ev) => !ev.notified_tomorrow && !sentTomorrowDigestDates.has(`${today}_${ev.id}`)
        );

        if (tomorrowEvents.length > 0 && needsNotification) {
          // Persist daily latch BEFORE sending so server restarts/crashes never repeat
          sentTomorrowDigestDates.add(today);
          for (const ev of tomorrowEvents) {
            sentTomorrowDigestDates.add(`${today}_${ev.id}`);
            ev.notified_tomorrow = 1;
          }
          await store.setLastTomorrowDigestDate(today);
          await store.markEventsNotified(
            tomorrowEvents.map((ev) => ev.id),
            'tomorrow'
          );

          // Send a single consolidated Web Push notification for tomorrow's agenda
          await notifyTomorrowDigestViaWebPush(tomorrowEvents, tomorrow);
        }
      }
    }
  } catch (err) {
    console.warn('[Notification Reminder Worker] Error:', err);
  } finally {
    reminderRunning = false;
  }
}
