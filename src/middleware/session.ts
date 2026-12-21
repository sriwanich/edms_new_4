import fs from 'fs';
import crypto from 'crypto';
import { EventEmitter } from 'events';
import { Request, Response, NextFunction } from 'express';
import { store } from '../db/store.ts';

export const presenceEmitter = new EventEmitter();
presenceEmitter.setMaxListeners(200);

let presenceDebounceTimer: ReturnType<typeof setTimeout> | null = null;
export function notifyPresenceChange(): void {
  if (presenceDebounceTimer) return;
  presenceDebounceTimer = setTimeout(() => {
    presenceDebounceTimer = null;
    presenceEmitter.emit('change');
  }, 60);
}

export interface RecentPageActivity {
  path: string;
  label: string;
  action: string;
  icon: string;
  at: number;
}

export interface SessionData {
  user_id?: number;
  username?: string;
  role?: 'admin' | 'editor' | 'user';
  logged_in?: boolean;
  redirect_after_login?: string;
  success?: string;
  error?: string;
  login_at?: number;
  current_page?: string;
  current_page_label?: string;
  current_page_icon?: string;
  current_action?: string;
  page_entered_at?: number;
  visibility_state?: 'visible' | 'hidden';
  recent_pages?: RecentPageActivity[];
  ip?: string;
  user_agent?: string;
  last_active_at?: number;
  pending_2fa_user_id?: number;
  pending_2fa_username?: string;
  pending_2fa_remember_me?: boolean;
  pending_2fa_created_at?: number;
  pending_2fa_attempts?: number;
  pending_2fa_mode?: 'verify' | 'enroll';
  pending_2fa_enroll_secret?: string;
  totp_setup_secret?: string;
  destroy?: (cb?: () => void) => void;
}

interface StoredSession {
  data: Omit<SessionData, 'destroy'>;
  expiresAt: number;
}

declare global {
  namespace Express {
    interface Request {
      session: SessionData;
      sessionId?: string;
      saveSession?: () => string | undefined;
    }
  }
}

const SESSION_COOKIE = 'dpmpry_sid';
const SESSIONS_FILE = '/tmp/schedule_sessions.json';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

const sessions = new Map<string, StoredSession>();
let sessionPersistTimer: ReturnType<typeof setTimeout> | null = null;
let sessionWriteChain: Promise<void> = Promise.resolve();
let sessionsNeedStoreSync = false;

function buildActiveSessionsSnapshot(): Record<string, StoredSession> {
  const now = Date.now();
  const obj: Record<string, StoredSession> = {};
  for (const [k, v] of sessions.entries()) {
    if (v && v.expiresAt > now) {
      obj[k] = v;
    } else {
      sessions.delete(k);
    }
  }
  return obj;
}

function schedulePersistSessions(syncStore = false): void {
  if (syncStore) sessionsNeedStoreSync = true;
  if (sessionPersistTimer) return;
  sessionPersistTimer = setTimeout(() => {
    sessionPersistTimer = null;
    const obj = buildActiveSessionsSnapshot();
    const shouldSyncStore = sessionsNeedStoreSync;
    sessionsNeedStoreSync = false;
    if (shouldSyncStore) {
      try {
        store.saveSessionsSnapshot(obj);
      } catch {
        // Ignore
      }
    }
    const payload = JSON.stringify(obj);
    const tmpFile = `${SESSIONS_FILE}.tmp.${process.pid}`;
    sessionWriteChain = sessionWriteChain
      .then(async () => {
        await fs.promises.writeFile(tmpFile, payload, 'utf-8');
        await fs.promises.rename(tmpFile, SESSIONS_FILE);
      })
      .catch(() => {
        // Fallback direct write
        try {
          fs.writeFileSync(SESSIONS_FILE, payload, 'utf-8');
        } catch {
          // Ignore persistence write issues
        }
      });
  }, 250);
  if (typeof sessionPersistTimer.unref === 'function') {
    sessionPersistTimer.unref();
  }
}

export function flushSessionsSync(): void {
  if (sessionPersistTimer) {
    clearTimeout(sessionPersistTimer);
    sessionPersistTimer = null;
  }
  try {
    const obj = buildActiveSessionsSnapshot();
    const tmpFile = `${SESSIONS_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, JSON.stringify(obj), 'utf-8');
    fs.renameSync(tmpFile, SESSIONS_FILE);
    if (sessionsNeedStoreSync) {
      sessionsNeedStoreSync = false;
      store.saveSessionsSnapshot(obj);
    }
  } catch {
    // Ignore flush issues
  }
}

export async function flushSessionsToMysqlNow(): Promise<void> {
  try {
    const obj = buildActiveSessionsSnapshot();
    await store.syncSessionsBulkToMysql(obj);
  } catch {
    // Non-fatal
  }
}

export async function hydrateSessionsFromMysql(): Promise<{ loaded: number; total: number }> {
  try {
    const remote = await store.loadSessionsFromMysql();
    const now = Date.now();
    let loaded = 0;
    for (const [sid, entry] of Object.entries(remote)) {
      if (!sid || !entry || entry.expiresAt <= now) continue;
      const existing = sessions.get(sid);
      const existingActive = Number(existing?.data?.last_active_at || existing?.expiresAt || 0);
      const remoteActive = Number(entry.data?.last_active_at || entry.expiresAt || 0);
      if (!existing || remoteActive > existingActive || entry.expiresAt > existing.expiresAt) {
        sessions.set(sid, {
          data: entry.data as Omit<SessionData, 'destroy'>,
          expiresAt: entry.expiresAt,
        });
        loaded++;
      }
    }
    if (loaded > 0) {
      persistSessions(true);
      notifyPresenceChange();
    } else if (sessions.size > 0) {
      // Backfill local active sessions into MySQL if MySQL didn't have them yet
      const missing: Record<string, { data: Record<string, unknown>; expiresAt: number }> = {};
      for (const [sid, entry] of sessions.entries()) {
        if (entry && entry.expiresAt > now && !remote[sid] && entry.data?.logged_in) {
          missing[sid] = entry;
        }
      }
      if (Object.keys(missing).length > 0) {
        await store.syncSessionsBulkToMysql(missing);
      }
    }
    return { loaded, total: sessions.size };
  } catch {
    return { loaded: 0, total: sessions.size };
  }
}

function loadSessions(): void {
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const raw = fs.readFileSync(SESSIONS_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, StoredSession>;
      const now = Date.now();
      for (const [k, v] of Object.entries(parsed)) {
        if (v && v.expiresAt > now) {
          sessions.set(k, v);
        }
      }
    }
  } catch {
    // Ignore corrupt session cache
  }
  try {
    const data = store.getData();
    if (data && data.active_sessions) {
      const now = Date.now();
      for (const [k, v] of Object.entries(data.active_sessions)) {
        if (v && v.expiresAt > now && !sessions.has(k)) {
          sessions.set(k, v);
        }
      }
    }
  } catch {
    // Ignore
  }
}

function persistSessions(syncStore = true): void {
  schedulePersistSessions(syncStore);
}

loadSessions();

export function getSessionCacheStats(): { activeCount: number; expiredCount: number; fileBytes: number } {
  const now = Date.now();
  let activeCount = 0;
  let expiredCount = 0;
  for (const [, v] of sessions.entries()) {
    if (v && v.expiresAt > now) activeCount++;
    else expiredCount++;
  }
  let fileBytes = 0;
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      fileBytes = fs.statSync(SESSIONS_FILE).size;
    }
  } catch {
    fileBytes = 0;
  }
  return { activeCount, expiredCount, fileBytes };
}

export function getActiveLoggedInUsersCount(): number {
  const now = Date.now();
  const activeUsers = new Set<string>();
  for (const [, v] of sessions.entries()) {
    if (v && v.expiresAt > now && v.data?.logged_in) {
      const key = v.data.user_id
        ? `u:${v.data.user_id}`
        : v.data.username
          ? `n:${String(v.data.username).toLowerCase()}`
          : '';
      if (key) activeUsers.add(key);
    }
  }
  return activeUsers.size;
}

export interface OnlineUserSessionInfo {
  sessionId: string;
  fullSessionId: string;
  userId?: number;
  username: string;
  role: string;
  loggedIn: boolean;
  currentPage: string;
  currentPageLabel: string;
  currentPageIcon: string;
  currentAction: string;
  ipAddress: string;
  userAgent: string;
  deviceType: 'desktop' | 'mobile' | 'tablet';
  deviceLabel: string;
  browser: string;
  os: string;
  status: 'active' | 'idle' | 'away';
  statusLabel: string;
  visibilityState: 'visible' | 'hidden';
  loginAt: number;
  pageEnteredAt: number;
  lastActiveAt: number;
  lastActiveSeconds: number;
  lastActiveFormatted: string;
  sessionDurationFormatted: string;
  pageDurationFormatted: string;
  recentPages: Array<RecentPageActivity & { timeLabel: string; agoLabel: string }>;
}

export function describeRouteActivity(rawPath: string): { label: string; action: string; icon: string } {
  const p = String(rawPath || '/').toLowerCase();
  if (p === '/' || p === '/schedule' || p === '/m_schedule' || p === '/desktop' || p === '/mobile' || p.startsWith('/index')) {
    return { label: 'หน้าแรก / ตารางงาน', action: 'ดูตารางวาระงานประจำวัน', icon: 'bi-house-door-fill' };
  }
  if (p.includes('online-users') || p.includes('online_users')) {
    return { label: 'ผู้ใช้ออนไลน์', action: 'ติดตามผู้ใช้งานออนไลน์แบบเรียลไทม์', icon: 'bi-broadcast' };
  }
  if (p.includes('m_dashboard') || p.includes('dashboard')) {
    return { label: 'แดชบอร์ดระบบ', action: 'ดูภาพรวมและสถิติวาระงาน', icon: 'bi-speedometer2' };
  }
  if (p.includes('m_manage') || p.includes('manage')) {
    return { label: 'จัดการวาระงาน', action: 'ตรวจสอบและบริหารจัดการนัดหมาย', icon: 'bi-calendar-plus-fill' };
  }
  if (p.includes('old_events') || p.includes('m_old_events')) {
    return { label: 'ประวัติวาระงาน', action: 'ค้นหาและดูวาระงานที่ผ่านมาแล้ว', icon: 'bi-clock-history' };
  }
  if (p.includes('form') || p.includes('/edit') || p.includes('add_event')) {
    return { label: 'แบบฟอร์มนัดหมาย', action: 'กำลังสร้างหรือแก้ไขวาระงาน', icon: 'bi-pencil-square' };
  }
  if (p.includes('calendar')) {
    return { label: 'มุมมองปฏิทิน', action: 'ดูปฏิทินวาระงานรายเดือน', icon: 'bi-calendar3' };
  }
  if (p.includes('cards') || p.includes('cardview')) {
    return { label: 'มุมมองการ์ดภารกิจ', action: 'ดูการ์ดรายการภารกิจ', icon: 'bi-grid-3x3-gap-fill' };
  }
  if (p.includes('shows') || p.includes('preview')) {
    return { label: 'Live Board', action: 'เปิดหน้าจอแสดงผล Live Board', icon: 'bi-tv-fill' };
  }
  if (p.includes('report')) {
    return { label: 'รายงานราชการ', action: 'ดูรายงานและเตรียมสั่งพิมพ์ / ส่งออก', icon: 'bi-printer-fill' };
  }
  if (p.includes('persons')) {
    return { label: 'ข้อมูลบุคลากร', action: 'ดูหรือจัดการทำเนียบบุคลากร', icon: 'bi-people-fill' };
  }
  if (p.includes('positions')) {
    return { label: 'ข้อมูลตำแหน่ง', action: 'จัดการทำเนียบตำแหน่งเจ้าหน้าที่', icon: 'bi-briefcase-fill' };
  }
  if (p.includes('duty-status') || p.includes('duty_status')) {
    return { label: 'สถานะปฏิบัติราชการ', action: 'ตรวจสอบ/บันทึกการลาและไปราชการ', icon: 'bi-calendar2-check-fill' };
  }
  if (p.includes('ceremonial-teams') || p.includes('ceremonial')) {
    return { label: 'ชุดเวรพิธีการ', action: 'จัดการรายชื่อชุดเวรพิธีการ', icon: 'bi-award-fill' };
  }
  if (p.includes('departments')) {
    return { label: 'ข้อมูลหน่วยงาน', action: 'จัดการตัวเลือกหน่วยงาน / ฝ่าย', icon: 'bi-building-fill' };
  }
  if (p.includes('chairman')) {
    return { label: 'รายชื่อประธาน', action: 'จัดการตัวเลือกรายชื่อประธาน', icon: 'bi-person-square' };
  }
  if (p.includes('dress')) {
    return { label: 'การแต่งกาย', action: 'จัดการตัวเลือกรูปแบบการแต่งกาย', icon: 'bi-person-lines-fill' };
  }
  if (p.includes('categories')) {
    return { label: 'ประเภทภารกิจ', action: 'จัดการหมวดหมู่ประเภทภารกิจ', icon: 'bi-tags-fill' };
  }
  if (p.includes('permissions') || p.includes('m_permissions')) {
    return { label: 'กำหนดสิทธิ์ระบบ', action: 'ตั้งค่าตารางควบคุมสิทธิ์ Admin/Editor/User', icon: 'bi-shield-check' };
  }
  if (p.includes('system-settings') || p.includes('system_settings')) {
    return { label: 'ตั้งค่าระบบ', action: 'ปรับแต่งการตั้งค่าและบริการเชื่อมต่อ', icon: 'bi-gear-fill' };
  }
  if (p.includes('setting') || p.includes('m_setting')) {
    return { label: 'จัดการผู้ใช้งาน', action: 'บริหารจัดการบัญชีผู้ใช้งานระบบ', icon: 'bi-person-gear' };
  }
  if (p.includes('integrations')) {
    return { label: 'การเชื่อมต่อภายนอก', action: 'ตั้งค่า LINE OA, Flex & Google Calendar', icon: 'bi-broadcast-pin' };
  }
  if (p.includes('audit') || p.includes('m_audit')) {
    return { label: 'ประวัติระบบ (Audit)', action: 'ตรวจสอบบันทึกประวัติกิจกรรมระบบ', icon: 'bi-journal-check' };
  }
  if (p.includes('duplicate')) {
    return { label: 'ตรวจสอบไฟล์ซ้ำ', action: 'สแกนและจัดการไฟล์ซ้ำบนเซิร์ฟเวอร์', icon: 'bi-files' };
  }
  if (p.includes('backup')) {
    return { label: 'สำรอง/กู้คืนข้อมูล', action: 'จัดการไฟล์สำรองและกู้คืนระบบ', icon: 'bi-archive-fill' };
  }
  if (p.includes('changelog')) {
    return { label: 'Changelog', action: 'ดูหรือบันทึกประวัติการอัปเดตระบบ', icon: 'bi-git' };
  }
  if (p === '/core' || p === '/m_core' || p === '/edms-core') {
    return { label: 'ศูนย์กลางระบบ EDMS (Core)', action: 'ดูภาพรวมและเข้าสู่ระบบย่อยของแพลตฟอร์ม EDMS', icon: 'bi-grid-1x2-fill' };
  }
  if (p.startsWith('/saraban') || p === '/edms' || p === '/m_edms' || p === '/saraban-system') {
    return { label: 'ระบบย่อย: ระบบสารบรรณ', action: 'ใช้งานระบบย่อยสารบรรณอิเล็กทรอนิกส์', icon: 'bi-journal-text' };
  }
  if (p.includes('login')) {
    return { label: 'หน้าเข้าสู่ระบบ', action: 'กำลังเข้าสู่ระบบ', icon: 'bi-box-arrow-in-right' };
  }
  return { label: rawPath || 'หน้าหลัก', action: 'กำลังใช้งานระบบ', icon: 'bi-compass-fill' };
}

function parseUserAgentSummary(ua: string): {
  deviceType: 'desktop' | 'mobile' | 'tablet';
  deviceLabel: string;
  browser: string;
  os: string;
} {
  const s = String(ua || '');
  let deviceType: 'desktop' | 'mobile' | 'tablet' = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) {
    deviceType = 'tablet';
  } else if (/Mobile|iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry/i.test(s)) {
    deviceType = 'mobile';
  }

  let os = 'ไม่ระบุ OS';
  const iosMatch = s.match(/(?:iPhone|CPU(?:\s+iPhone)?)\s+OS\s+(\d+)[_.](\d+)/i) || s.match(/iPad;.*?OS\s+(\d+)[_.](\d+)/i);
  const androidMatch = s.match(/Android\s+(\d+(?:\.\d+)?)/i);
  const macMatch = s.match(/Mac\s+OS\s+X\s+(\d+)[_.](\d+)/i);
  if (iosMatch) os = `iOS ${iosMatch[1]}.${iosMatch[2]}`;
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (androidMatch) os = `Android ${androidMatch[1]}`;
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Windows NT 10\.0/i.test(s)) os = 'Windows 10/11';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (macMatch) os = `macOS ${macMatch[1]}.${macMatch[2]}`;
  else if (/Macintosh|Mac OS/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Line\//i.test(s)) browser = 'LINE In-App';
  else if (/Chrome\//i.test(s) && !/Edg\//i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s) && !/Chrome\//i.test(s)) browser = 'Safari';
  else if (/curl|python|node/i.test(s)) browser = 'API Client';

  const deviceLabel = deviceType === 'mobile' ? 'มือถือ' : deviceType === 'tablet' ? 'แท็บเล็ต' : 'คอมพิวเตอร์';
  return { deviceType, deviceLabel, browser, os };
}

function formatDurationThai(diffMs: number): string {
  const sec = Math.max(0, Math.floor(diffMs / 1000));
  if (sec < 10) return 'เมื่อสักครู่';
  if (sec < 60) return `${sec} วินาที`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} นาที`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs} ชม. ${remMins} น.` : `${hrs} ชั่วโมง`;
}

function formatAgoThai(diffMs: number): string {
  const sec = Math.max(0, Math.floor(diffMs / 1000));
  if (sec <= 8) return 'กำลังใช้งาน (สด)';
  if (sec < 60) return `${sec} วินาทีที่แล้ว`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} ชั่วโมงที่แล้ว`;
}

function formatClockHM(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('th-TH', {
      timeZone: 'Asia/Bangkok',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

export function getActiveSessionsList(): OnlineUserSessionInfo[] {
  const now = Date.now();
  const list: OnlineUserSessionInfo[] = [];
  for (const [sid, entry] of sessions.entries()) {
    if (!entry || entry.expiresAt <= now) continue;
    const data = entry.data || {};
    if (!data.logged_in || !data.username) continue;

    const lastActive = Number(data.last_active_at || entry.expiresAt - SESSION_TTL_MS);
    const loginAt = Number(data.login_at || lastActive);
    const pageEnteredAt = Number(data.page_entered_at || lastActive);
    const diffActiveMs = Math.max(0, now - lastActive);
    const diffSec = Math.floor(diffActiveMs / 1000);

    let status: 'active' | 'idle' | 'away' = 'active';
    let statusLabel = 'กำลังใช้งาน';
    if (diffSec > 600) {
      status = 'away';
      statusLabel = 'พักหน้าจอ';
    } else if (diffSec > 120 || data.visibility_state === 'hidden') {
      status = 'idle';
      statusLabel = data.visibility_state === 'hidden' ? 'พับหน้าจอ/สลับแท็บ' : 'ไม่เคลื่อนไหว';
    }

    const isPagePath = (p: string): boolean => {
      const lp = String(p || '').toLowerCase();
      if (!lp) return false;
      return !(
        lp.startsWith('/api/') ||
        lp.startsWith('/uploads/') ||
        lp.startsWith('/images/') ||
        lp.startsWith('/assets/') ||
        lp === '/favicon.ico' ||
        lp === '/sw.js' ||
        lp === '/manifest.webmanifest' ||
        lp === '/theme.js' ||
        lp === '/device-switch.js' ||
        lp === '/webp-upload.js' ||
        /\.(css|m?js|png|jpg|jpeg|webp|gif|svg|ico|woff2?|ttf|map|json)$/i.test(lp)
      );
    };

    const rawRecent = Array.isArray(data.recent_pages) ? data.recent_pages : [];
    const filteredRecent = rawRecent.filter((rp) => rp && isPagePath(rp.path));
    const rawCurrentPage = (data.current_page as string) || '/';
    const hasCleanCurrent = isPagePath(rawCurrentPage);
    const currentPage = hasCleanCurrent ? rawCurrentPage : (filteredRecent[0]?.path || '/');
    const routeMeta = describeRouteActivity(currentPage);
    const uaInfo = parseUserAgentSummary((data.user_agent as string) || '');
    const recentPages = filteredRecent.slice(0, 6).map((rp) => ({
      ...rp,
      timeLabel: formatClockHM(rp.at),
      agoLabel: formatAgoThai(now - rp.at),
    }));

    list.push({
      sessionId: sid.substring(0, 10) + '...',
      fullSessionId: sid,
      userId: data.user_id as number,
      username: String(data.username),
      role: (data.role as string) || 'user',
      loggedIn: Boolean(data.logged_in),
      currentPage,
      currentPageLabel: hasCleanCurrent ? ((data.current_page_label as string) || routeMeta.label) : routeMeta.label,
      currentPageIcon: hasCleanCurrent ? ((data.current_page_icon as string) || routeMeta.icon) : routeMeta.icon,
      currentAction: hasCleanCurrent ? ((data.current_action as string) || routeMeta.action) : routeMeta.action,
      ipAddress: (data.ip as string) || 'ไม่ระบุ',
      userAgent: (data.user_agent as string) || '',
      deviceType: uaInfo.deviceType,
      deviceLabel: uaInfo.deviceLabel,
      browser: uaInfo.browser,
      os: uaInfo.os,
      status,
      statusLabel,
      visibilityState: data.visibility_state === 'hidden' ? 'hidden' : 'visible',
      loginAt,
      pageEnteredAt,
      lastActiveAt: lastActive,
      lastActiveSeconds: diffSec,
      lastActiveFormatted: formatAgoThai(diffActiveMs),
      sessionDurationFormatted: formatDurationThai(now - loginAt),
      pageDurationFormatted: formatDurationThai(now - pageEnteredAt),
      recentPages,
    });
  }
  return list.sort((a, b) => (b.loginAt - a.loginAt) || a.fullSessionId.localeCompare(b.fullSessionId));
}

export function updateSessionPresenceHeartbeat(sid: string, visibilityState?: string): boolean {
  if (!sid) return false;
  const entry = sessions.get(sid);
  if (!entry || entry.expiresAt <= Date.now() || !entry.data?.logged_in) return false;
  const now = Date.now();
  const prevVis = entry.data.visibility_state || 'visible';
  const prevDiffSec = Math.floor(Math.max(0, now - Number(entry.data.last_active_at || now)) / 1000);
  const wasInactive = prevDiffSec > 120;

  entry.data.last_active_at = now;
  if (visibilityState === 'hidden' || visibilityState === 'visible') {
    entry.data.visibility_state = visibilityState;
  }

  if (prevVis !== entry.data.visibility_state || (wasInactive && entry.data.visibility_state === 'visible')) {
    notifyPresenceChange();
  }
  return true;
}

export function terminateSessionById(sid: string): { ok: boolean; username?: string } {
  const existing = sessions.get(sid);
  if (existing) {
    const username = existing.data?.username;
    sessions.delete(sid);
    persistSessions(true);
    store.deleteSessionFromMysql(sid);
    notifyPresenceChange();
    return { ok: true, username };
  }
  return { ok: false };
}

export function terminateAllOtherSessions(exceptSid?: string): number {
  let count = 0;
  for (const [sid, entry] of sessions.entries()) {
    if (exceptSid && sid === exceptSid) continue;
    if (entry?.data?.logged_in) {
      sessions.delete(sid);
      store.deleteSessionFromMysql(sid);
      count++;
    }
  }
  if (count > 0) {
    persistSessions(true);
    notifyPresenceChange();
  }
  return count;
}

export function pruneExpiredSessions(): { removed: number; remaining: number; bytesSaved: number } {
  const beforeBytes = getSessionCacheStats().fileBytes;
  const now = Date.now();
  let removed = 0;
  for (const [k, v] of sessions.entries()) {
    if (!v || v.expiresAt <= now) {
      sessions.delete(k);
      removed++;
    }
  }
  persistSessions();
  const afterBytes = getSessionCacheStats().fileBytes;
  return {
    removed,
    remaining: sessions.size,
    bytesSaved: Math.max(0, beforeBytes - afterBytes),
  };
}

export function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'http') return false;
  const ssl = String(req.headers['x-forwarded-ssl'] || '').trim().toLowerCase();
  const referer = String(req.headers.referer || '').trim().toLowerCase();
  const origin = String(req.headers.origin || '').trim().toLowerCase();
  const host = String(req.headers.host || '').toLowerCase();
  const isLocalHost = host.startsWith('localhost') || host.startsWith('127.0.0.1');

  return Boolean(
    req.secure ||
    proto === 'https' ||
    ssl === 'on' ||
    referer.startsWith('https:') ||
    origin.startsWith('https:') ||
    (!isLocalHost && (host.includes('cloudworkstations.dev') || host.includes('run.app')))
  );
}

function appendSetCookie(res: Response, cookieStr: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

export function setIframeCookie(
  req: Request,
  res: Response,
  name: string,
  value: string,
  maxAgeSec: number,
  httpOnly = true
): void {
  const https = isHttpsRequest(req);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (httpOnly) parts.push('HttpOnly');
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  appendSetCookie(res, parts.join('; '));
}

export function clearIframeCookie(req: Request, res: Response, name: string, httpOnly = true): void {
  setIframeCookie(req, res, name, '', 0, httpOnly);
}

export function sessionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const headerSid = typeof req.headers['x-session-id'] === 'string' ? req.headers['x-session-id'] : '';
  const bodySid =
    req.body && typeof (req.body as Record<string, unknown>)._sid === 'string'
      ? String((req.body as Record<string, unknown>)._sid)
      : '';
  const cookieSid = typeof req.cookies?.[SESSION_COOKIE] === 'string' ? req.cookies[SESSION_COOKIE] : '';
  const candidates = [cookieSid, headerSid, bodySid].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
  const now = Date.now();
  let sid = '';
  let stored: StoredSession | undefined;

  for (const candidate of candidates) {
    const entry = sessions.get(candidate);
    if (entry && entry.expiresAt > now) {
      sid = candidate;
      stored = entry;
      break;
    } else if (entry) {
      sessions.delete(candidate);
    }
  }

  let cookieMatchesSid = Boolean(cookieSid && sid && cookieSid === sid);
  let pendingCookieRefresh = false;

  const sessionObj: SessionData = stored ? { ...stored.data } : {};
  let initialSnapshot = JSON.stringify(sessionObj);
  let destroyed = false;
  let flushed = false;

  sessionObj.destroy = (cb?: () => void) => {
    destroyed = true;
    if (sid) {
      sessions.delete(sid);
      persistSessions();
      store.deleteSessionFromMysql(sid);
    }
    clearIframeCookie(req, res, SESSION_COOKIE, true);
    for (const k of Object.keys(sessionObj)) {
      if (k !== 'destroy') {
        delete (sessionObj as Record<string, unknown>)[k];
      }
    }
    notifyPresenceChange();
    if (cb) cb();
  };

  req.session = sessionObj;
  req.sessionId = sid || undefined;

  const reqPath = req.path || '/';
  const lowerPath = reqPath.toLowerCase();
  const isBackgroundOrStatic =
    lowerPath.startsWith('/api/') ||
    lowerPath.startsWith('/saraban/api/') ||
    lowerPath.startsWith('/saraban/src/') ||
    lowerPath.startsWith('/saraban/@') ||
    lowerPath.startsWith('/saraban/node_modules/') ||
    lowerPath.startsWith('/saraban/assets/') ||
    lowerPath.startsWith('/saraban/fonts/') ||
    lowerPath.startsWith('/saraban/uploads/') ||
    lowerPath.startsWith('/uploads/') ||
    lowerPath.startsWith('/images/') ||
    lowerPath.startsWith('/assets/') ||
    lowerPath === '/favicon.ico' ||
    lowerPath === '/sw.js' ||
    lowerPath === '/manifest.webmanifest' ||
    lowerPath === '/theme.js' ||
    lowerPath === '/device-switch.js' ||
    lowerPath === '/webp-upload.js' ||
    /\.(css|m?js|png|jpg|jpeg|webp|gif|svg|ico|woff2?|ttf|map|json)$/i.test(lowerPath);

  if (req.session.logged_in) {
    let idleTimeoutMinutes = 120;
    try {
      const sys = store.getSystemSettings();
      if (sys && sys.session_idle_timeout_minutes !== undefined) {
        idleTimeoutMinutes = Number(sys.session_idle_timeout_minutes) || 0;
      }
    } catch {
      // ignore
    }

    if (idleTimeoutMinutes > 0 && !isBackgroundOrStatic) {
      const lastActive = Number(req.session.last_active_at || req.session.login_at || now);
      const idleMs = now - lastActive;
      const timeoutMs = idleTimeoutMinutes * 60 * 1000;
      if (idleMs > timeoutMs) {
        if (typeof req.session.destroy === 'function') {
          req.session.destroy(() => {});
        }
        if (req.path.startsWith('/api/')) {
          res.status(401).json({ error: 'Session expired due to inactivity', code: 'IDLE_SESSION_TIMEOUT' });
          return;
        } else {
          res.redirect('/login?error=' + encodeURIComponent('เซสชันหมดอายุเนื่องจากไม่มีการใช้งานนานเกินกำหนด (' + idleTimeoutMinutes + ' นาที)'));
          return;
        }
      }
    }

    const nowAct = Date.now();
    if (!req.session.login_at) {
      req.session.login_at = nowAct;
    }
    req.session.ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    req.session.user_agent = String(req.headers['user-agent'] || '');

    const acceptHdr = String(req.headers.accept || '').toLowerCase();
    const isSseOrXhr = acceptHdr.includes('text/event-stream') || req.xhr;
    if (!isBackgroundOrStatic) {
      req.session.last_active_at = nowAct;
      req.session.visibility_state = 'visible';

      if (req.method === 'GET' && !isSseOrXhr) {
        const routeMeta = describeRouteActivity(reqPath);
        const prevPage = req.session.current_page;
        req.session.current_page = reqPath;
        req.session.current_page_label = routeMeta.label;
        req.session.current_page_icon = routeMeta.icon;
        req.session.current_action = routeMeta.action;
        if (prevPage !== reqPath || !req.session.page_entered_at) {
          req.session.page_entered_at = nowAct;
          const trail = Array.isArray(req.session.recent_pages) ? [...req.session.recent_pages] : [];
          if (!trail.length || trail[0].path !== reqPath) {
            trail.unshift({
              path: reqPath,
              label: routeMeta.label,
              action: routeMeta.action,
              icon: routeMeta.icon,
              at: nowAct,
            });
            req.session.recent_pages = trail.slice(0, 6);
          }
          notifyPresenceChange();
        }
      }
    }
  }

  const persistSessionData = (emitCookie: boolean): string | undefined => {
    if (destroyed) return undefined;
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(req.session)) {
      if (k !== 'destroy' && v !== undefined) {
        clean[k] = v;
      }
    }
    const currentSnapshot = JSON.stringify(clean);
    const hasKeys = Object.keys(clean).length > 0;
    const changed = currentSnapshot !== initialSnapshot;

    if (changed || (sid && hasKeys)) {
      if (hasKeys) {
        const nowTs = Date.now();
        const existingEntry = sid ? sessions.get(sid) : undefined;
        const needsSlidingTouch = !existingEntry || existingEntry.expiresAt - nowTs < SESSION_TTL_MS - SESSION_TOUCH_INTERVAL_MS;
        if (!sid) {
          sid = crypto.randomBytes(32).toString('hex');
          req.sessionId = sid;
          cookieMatchesSid = false;
        }
        if (changed) {
          pendingCookieRefresh = true;
        }
        if (changed || needsSlidingTouch) {
          const nextStored: StoredSession = {
            data: clean as Omit<SessionData, 'destroy'>,
            expiresAt: nowTs + SESSION_TTL_MS,
          };
          sessions.set(sid, nextStored);
          persistSessions(changed);
          if (changed || needsSlidingTouch) {
            if (clean.logged_in || clean.pending_2fa_user_id || clean.totp_setup_secret) {
              store.persistSessionToMysql(sid, nextStored);
            }
          }
        }
        if (emitCookie && !res.headersSent && (pendingCookieRefresh || !cookieMatchesSid)) {
          setIframeCookie(req, res, SESSION_COOKIE, sid, SESSION_TTL_MS / 1000, true);
          cookieMatchesSid = true;
          pendingCookieRefresh = false;
        }
        initialSnapshot = currentSnapshot;
      } else if (sid) {
        sessions.delete(sid);
        persistSessions(true);
        store.deleteSessionFromMysql(sid);
        if (emitCookie && !res.headersSent) {
          clearIframeCookie(req, res, SESSION_COOKIE, true);
        }
        sid = '';
        req.sessionId = undefined;
        cookieMatchesSid = false;
        pendingCookieRefresh = false;
        initialSnapshot = currentSnapshot;
      }
    }
    return sid || undefined;
  };

  req.saveSession = () => persistSessionData(false);

  const commitSession = () => {
    if (flushed || destroyed || res.headersSent) return;
    flushed = true;
    persistSessionData(true);
  };

  const origWriteHead = res.writeHead.bind(res);
  res.writeHead = function (
    statusCode: number,
    statusMessage?: string | Record<string, unknown>,
    headers?: Record<string, unknown>
  ) {
    commitSession();
    if (typeof statusMessage === 'string') {
      return origWriteHead(statusCode, statusMessage, headers as never);
    }
    return origWriteHead(statusCode, statusMessage as never);
  } as typeof res.writeHead;

  const origRedirect = res.redirect.bind(res);
  res.redirect = function (urlOrStatus: string | number, urlOrStatus2?: string | number) {
    commitSession();
    let status = 302;
    let url = '/';
    if (typeof urlOrStatus === 'number') {
      status = urlOrStatus;
      url = String(urlOrStatus2 || '/');
    } else {
      url = String(urlOrStatus || '/');
      if (typeof urlOrStatus2 === 'number') {
        status = urlOrStatus2;
      }
    }
    return origRedirect(status as never, url as never);
  } as typeof res.redirect;

  const origSend = res.send.bind(res);
  res.send = function (body: unknown) {
    commitSession();
    const respContentType = String(res.getHeader('Content-Type') || '').toLowerCase();
    const isJsonOrNonHtml =
      req.path.startsWith('/api/') ||
      (respContentType !== '' && !respContentType.includes('text/html'));
    const looksLikeHtmlDoc =
      typeof body === 'string' &&
      (respContentType.includes('text/html') || /^\s*(<!doctype\s+html|<html[\s>])/i.test(body));
    if (typeof body === 'string' && !isJsonOrNonHtml && looksLikeHtmlDoc && body.includes('</body>')) {
      if (!res.headersSent) {
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
      }
      if (req.sessionId) {
        const activeSid = req.sessionId;
        const script = `
        <script>
          (function() {
            var sid = ${JSON.stringify(activeSid)};
            if (!sid) return;
            try {
              sessionStorage.setItem('dpmpry_sid', sid);
            } catch (e) {}

            try {
              var locUrl = new URL(window.location.href);
              if (locUrl.searchParams.has('_sid') || locUrl.searchParams.has('sid')) {
                locUrl.searchParams.delete('_sid');
                locUrl.searchParams.delete('sid');
                var cleanQs = locUrl.searchParams.toString();
                window.history.replaceState(
                  window.history.state,
                  '',
                  locUrl.pathname + (cleanQs ? '?' + cleanQs : '') + locUrl.hash
                );
              }
            } catch (e) {}

            function isSameOriginUrl(rawUrl) {
              if (!rawUrl) return false;
              var s = String(rawUrl).trim();
              if (!s || s.charAt(0) === '#' || /^(javascript|mailto|tel|data|blob):/i.test(s)) return false;
              try {
                var resolved = new URL(s, window.location.href);
                return resolved.origin === window.location.origin;
              } catch (e) {
                return s.indexOf('/') === 0 || s.indexOf(window.location.origin) === 0;
              }
            }

            function isAuthPagePath(lowerPath) {
              return (
                lowerPath === '/login' ||
                lowerPath === '/login.php' ||
                lowerPath === '/forgot_password' ||
                lowerPath === '/forgot_password.php'
              );
            }

            if (typeof window.fetch === 'function') {
              var origFetch = window.fetch.bind(window);
              window.fetch = function(input, init) {
                var reqUrl = typeof input === 'string'
                  ? input
                  : (typeof URL !== 'undefined' && input instanceof URL
                    ? input.toString()
                    : (input && typeof input === 'object' && 'url' in input ? input.url : ''));
                if (isSameOriginUrl(reqUrl)) {
                  var nextInit = init ? Object.assign({}, init) : {};
                  var headers = new Headers(
                    (init && init.headers) ||
                    (input && typeof input === 'object' && input.headers ? input.headers : undefined)
                  );
                  if (!headers.has('X-Session-Id')) {
                    headers.set('X-Session-Id', sid);
                  }
                  nextInit.headers = headers;
                  if (!nextInit.credentials) {
                    nextInit.credentials = 'same-origin';
                  }
                  return origFetch(input, nextInit);
                }
                return origFetch(input, init);
              };
            }

            if (typeof window.XMLHttpRequest === 'function') {
              var origXhrOpen = XMLHttpRequest.prototype.open;
              var origXhrSend = XMLHttpRequest.prototype.send;
              XMLHttpRequest.prototype.open = function(method, url) {
                this.__dpmprySameOrigin = isSameOriginUrl(url);
                return origXhrOpen.apply(this, arguments);
              };
              XMLHttpRequest.prototype.send = function() {
                if (this.__dpmprySameOrigin) {
                  try {
                    this.setRequestHeader('X-Session-Id', sid);
                  } catch (e) {}
                }
                return origXhrSend.apply(this, arguments);
              };
            }

            function attachSessionToForm(f) {
              if (typeof HTMLFormElement === 'undefined' || !(f instanceof HTMLFormElement)) return;
              var rawAction = Element.prototype.getAttribute.call(f, 'action') || '';
              if (rawAction && !isSameOriginUrl(rawAction)) return;
              if (rawAction) {
                try {
                  var actResolved = new URL(rawAction, window.location.href);
                  if (isAuthPagePath(actResolved.pathname.toLowerCase())) return;
                } catch (e) {}
              }
              var method = String(Element.prototype.getAttribute.call(f, 'method') || 'get').toLowerCase();
              var inp = Element.prototype.querySelector.call(f, 'input[name="_sid"]');
              if (method === 'get') {
                if (inp && inp.parentNode) {
                  inp.parentNode.removeChild(inp);
                }
                return;
              }
              if (!inp) {
                inp = document.createElement('input');
                inp.type = 'hidden';
                inp.name = '_sid';
                inp.setAttribute('value', sid);
                Node.prototype.appendChild.call(f, inp);
              }
              inp.setAttribute('value', sid);
              inp.value = sid;
            }

            document.addEventListener('submit', function(e) {
              attachSessionToForm(e.target);
            }, true);

            if (typeof HTMLFormElement !== 'undefined' && HTMLFormElement.prototype) {
              if (typeof HTMLFormElement.prototype.submit === 'function') {
                var origFormSubmit = HTMLFormElement.prototype.submit;
                HTMLFormElement.prototype.submit = function() {
                  try {
                    attachSessionToForm(this);
                  } catch (e) {}
                  return origFormSubmit.apply(this, arguments);
                };
              }
              if (typeof HTMLFormElement.prototype.requestSubmit === 'function') {
                var origFormRequestSubmit = HTMLFormElement.prototype.requestSubmit;
                HTMLFormElement.prototype.requestSubmit = function() {
                  try {
                    attachSessionToForm(this);
                  } catch (e) {}
                  return origFormRequestSubmit.apply(this, arguments);
                };
              }
            }

            function attachExistingNodes(root) {
              try {
                var scope = root && typeof root.querySelectorAll === 'function' ? root : document;
                if (root instanceof HTMLFormElement) attachSessionToForm(root);
                var forms = scope.querySelectorAll('form');
                for (var i = 0; i < forms.length; i++) {
                  attachSessionToForm(forms[i]);
                }
              } catch (e) {}
            }

            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', function() { attachExistingNodes(document); });
            } else {
              attachExistingNodes(document);
            }

            if (typeof MutationObserver === 'function' && document.documentElement) {
              try {
                var obs = new MutationObserver(function(mutations) {
                  for (var i = 0; i < mutations.length; i++) {
                    var added = mutations[i].addedNodes;
                    for (var j = 0; j < added.length; j++) {
                      var node = added[j];
                      if (node && node.nodeType === 1) {
                        attachExistingNodes(node);
                      }
                    }
                  }
                });
                obs.observe(document.documentElement, { childList: true, subtree: true });
              } catch (e) {}
            }
          })();
        </script>
      `;
        if (/<head(\s[^>]*)?>/i.test(body)) {
          body = body.replace(/<head(\s[^>]*)?>/i, (m) => m + script);
        } else if (body.includes('</head>')) {
          body = body.replace('</head>', script + '</head>');
        } else {
          body = body.replace('</body>', script + '</body>');
        }
      }
    }
    return origSend(body);
  };

  next();
}
