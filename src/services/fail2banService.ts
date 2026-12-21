import crypto from 'crypto';
import net from 'net';
import { Request } from 'express';
import { store } from '../db/store.ts';
import {
  Fail2BanAttemptRecord,
  Fail2BanBanRecord,
  Fail2BanConfig,
  Fail2BanState,
} from '../types.ts';
import {
  clampInt,
  isValidIpOrCidr,
  normalizeFail2BanConfig,
  normalizeIpString,
} from '../utils/fail2banDefaults.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';

export function getNormalizedClientIp(req: Request): string {
  // Express resolves req.ip safely using app.set('trust proxy', 1)
  const raw = req.ip || req.socket?.remoteAddress || '';
  const norm = normalizeIpString(raw);
  if (norm && net.isIP(norm) !== 0) {
    return norm;
  }
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const normFwd = normalizeIpString(forwarded);
  if (normFwd && net.isIP(normFwd) !== 0) {
    return normFwd;
  }
  return '127.0.0.1';
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

export function isIpWhitelisted(ip: string, whitelist: string[]): boolean {
  const normIp = normalizeIpString(ip);
  if (!normIp || !Array.isArray(whitelist) || whitelist.length === 0) return false;
  for (const rawEntry of whitelist) {
    const entry = normalizeIpString(rawEntry);
    if (!entry) continue;
    if (entry === normIp) return true;
    if (entry.includes('/')) {
      const [netIp, prefixStr] = entry.split('/');
      const prefix = Number(prefixStr);
      const ipInt = ipv4ToInt(normIp);
      const netInt = ipv4ToInt(netIp);
      if (ipInt !== null && netInt !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
        const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
        if ((ipInt & mask) === (netInt & mask)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function formatRemainingDurationThai(totalSeconds: number | null): string {
  if (totalSeconds === null) return 'ถาวร (จนกว่าผู้ดูแลระบบจะปลดแบน)';
  const sec = Math.max(1, Math.ceil(totalSeconds));
  if (sec < 60) return `${sec} วินาที`;
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (days > 0) {
    return hours > 0 ? `${days} วัน ${hours} ชั่วโมง` : `${days} วัน`;
  }
  if (hours > 0) {
    return mins > 0 ? `${hours} ชั่วโมง ${mins} นาที` : `${hours} ชั่วโมง`;
  }
  return remSec > 0 ? `${mins} นาที ${remSec} วินาที` : `${mins} นาที`;
}

function pruneExpiredFromState(state: Fail2BanState, nowMs = Date.now()): boolean {
  let changed = false;

  const activeBans: Fail2BanBanRecord[] = [];
  for (const ban of state.bans || []) {
    if (ban.expires_at === null || ban.expires_at === undefined) {
      activeBans.push(ban);
      continue;
    }
    const expMs = Date.parse(ban.expires_at);
    if (!Number.isFinite(expMs) || expMs > nowMs) {
      activeBans.push(ban);
    } else {
      changed = true;
    }
  }
  if (changed) {
    state.bans = activeBans;
  }

  const windowMs = Math.max(1, state.config.find_time_minutes || 15) * 60_000;
  const nextAttempts: Record<string, Fail2BanAttemptRecord> = {};
  for (const [ip, rec] of Object.entries(state.attempts || {})) {
    const refMs = Date.parse(rec.first_attempt_at || rec.last_attempt_at || '');
    if (Number.isFinite(refMs) && nowMs - refMs <= windowMs) {
      nextAttempts[ip] = rec;
    } else {
      changed = true;
    }
  }
  if (changed) {
    state.attempts = nextAttempts;
  }

  return changed;
}

export interface Fail2BanCheckResult {
  banned: boolean;
  whitelisted?: boolean;
  ip: string;
  ban?: Fail2BanBanRecord;
  remainingSeconds: number | null;
  message: string;
}

export function checkIpBanned(reqOrIp: Request | string): Fail2BanCheckResult {
  const ip = typeof reqOrIp === 'string' ? normalizeIpString(reqOrIp) : getNormalizedClientIp(reqOrIp);
  const state = store.getFail2BanState();
  const pruned = pruneExpiredFromState(state);
  if (pruned) {
    store.saveFail2BanState(state);
  }

  if (!state.config.enabled) {
    return { banned: false, ip, remainingSeconds: null, message: '' };
  }

  if (isIpWhitelisted(ip, state.config.whitelist_ips)) {
    return { banned: false, whitelisted: true, ip, remainingSeconds: null, message: '' };
  }

  const activeBan = state.bans.find((b) => b.ip === ip);
  if (!activeBan) {
    return { banned: false, ip, remainingSeconds: null, message: '' };
  }

  const nowMs = Date.now();
  let remainingSeconds: number | null = null;
  if (activeBan.expires_at) {
    const expMs = Date.parse(activeBan.expires_at);
    if (Number.isFinite(expMs)) {
      remainingSeconds = Math.max(1, Math.ceil((expMs - nowMs) / 1000));
    }
  }

  const message =
    remainingSeconds === null
      ? `IP ของคุณ (${ip}) ถูกระงับการเข้าสู่ระบบถาวร เนื่องจากกรอกรหัสผ่านผิดเกินกำหนด กรุณาติดต่อผู้ดูแลระบบเพื่อปลดแบน`
      : `IP ของคุณ (${ip}) ถูกระงับการเข้าสู่ระบบชั่วคราว เนื่องจากกรอกรหัสผ่านผิดเกิน ${state.config.max_attempts} ครั้ง กรุณารออีก ${formatRemainingDurationThai(remainingSeconds)} หรือติดต่อผู้ดูแลระบบ`;

  return {
    banned: true,
    ip,
    ban: activeBan,
    remainingSeconds,
    message,
  };
}

export interface Fail2BanAttemptOutcome {
  tracked: boolean;
  bannedNow: boolean;
  ip: string;
  attemptsCount: number;
  maxAttempts: number;
  remainingAttempts: number | null;
  remainingSeconds: number | null;
  ban?: Fail2BanBanRecord;
  message?: string;
}

export function recordFailedLoginAttempt(
  req: Request,
  username?: string,
  sourceLabel = 'เข้าสู่ระบบ'
): Fail2BanAttemptOutcome {
  const ip = getNormalizedClientIp(req);
  const state = store.getFail2BanState();
  pruneExpiredFromState(state);

  if (!state.config.enabled || isIpWhitelisted(ip, state.config.whitelist_ips)) {
    return {
      tracked: false,
      bannedNow: false,
      ip,
      attemptsCount: 0,
      maxAttempts: state.config.max_attempts,
      remainingAttempts: null,
      remainingSeconds: null,
    };
  }

  const existingBan = state.bans.find((b) => b.ip === ip);
  if (existingBan) {
    const remainSec = existingBan.expires_at
      ? Math.max(1, Math.ceil((Date.parse(existingBan.expires_at) - Date.now()) / 1000))
      : null;
    return {
      tracked: true,
      bannedNow: true,
      ip,
      attemptsCount: existingBan.failed_count,
      maxAttempts: state.config.max_attempts,
      remainingAttempts: 0,
      remainingSeconds: remainSec,
      ban: existingBan,
      message:
        remainSec === null
          ? `IP ของคุณ (${ip}) ถูกระงับการเข้าสู่ระบบถาวร กรุณาติดต่อผู้ดูแลระบบ`
          : `IP ของคุณ (${ip}) ถูกระงับการเข้าสู่ระบบชั่วคราว กรุณารออีก ${formatRemainingDurationThai(remainSec)}`,
    };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const windowMs = Math.max(1, state.config.find_time_minutes) * 60_000;
  const cleanUser = String(username || '').trim().slice(0, 120) || undefined;
  const ua = String(req.headers['user-agent'] || '').trim().slice(0, 240) || undefined;

  const prev = state.attempts[ip];
  let nextCount = 1;
  let firstAt = nowIso;
  if (prev) {
    const firstMs = Date.parse(prev.first_attempt_at);
    if (Number.isFinite(firstMs) && nowMs - firstMs <= windowMs) {
      nextCount = prev.count + 1;
      firstAt = prev.first_attempt_at;
    }
  }

  if (nextCount >= state.config.max_attempts) {
    const isPerm = Boolean(state.config.permanent_ban);
    const durationMin = Math.max(1, state.config.ban_duration_minutes);
    const expiresIso = isPerm ? null : new Date(nowMs + durationMin * 60_000).toISOString();
    const ban: Fail2BanBanRecord = {
      id: `f2b_${crypto.randomBytes(6).toString('hex')}`,
      ip,
      reason: `กรอกรหัสผ่าน${sourceLabel}ผิด ${nextCount} ครั้ง ภายใน ${state.config.find_time_minutes} นาที`,
      failed_count: nextCount,
      last_username: cleanUser,
      user_agent: ua,
      banned_at: nowIso,
      expires_at: expiresIso,
      banned_by: 'ระบบอัตโนมัติ (Fail2Ban)',
      is_manual: false,
    };

    state.bans = [ban, ...state.bans.filter((b) => b.ip !== ip)];
    delete state.attempts[ip];
    state.total_bans_count = Number(state.total_bans_count || 0) + 1;
    store.saveFail2BanState(state);

    const remainSec = isPerm ? null : durationMin * 60;
    store.logAudit(
      cleanUser || ip,
      cleanUser || 'ระบบป้องกัน Fail2Ban',
      'FAIL2BAN_IP_BANNED',
      'security',
      null,
      `แบน IP ${ip} อัตโนมัติ (${ban.reason}) · ระยะเวลา ${formatRemainingDurationThai(remainSec)}`
    );

    const message = isPerm
      ? `IP ของคุณ (${ip}) ถูกระงับการเข้าสู่ระบบถาวร เนื่องจากกรอกรหัสผ่านผิดครบ ${nextCount} ครั้ง กรุณาติดต่อผู้ดูแลระบบเพื่อปลดแบน`
      : `IP ของคุณ (${ip}) ถูกระงับการเข้าสู่ระบบชั่วคราวเป็นเวลา ${formatRemainingDurationThai(remainSec)} เนื่องจากกรอกรหัสผ่านผิดครบ ${nextCount} ครั้ง`;

    return {
      tracked: true,
      bannedNow: true,
      ip,
      attemptsCount: nextCount,
      maxAttempts: state.config.max_attempts,
      remainingAttempts: 0,
      remainingSeconds: remainSec,
      ban,
      message,
    };
  }

  state.attempts[ip] = {
    ip,
    count: nextCount,
    first_attempt_at: firstAt,
    last_attempt_at: nowIso,
    last_username: cleanUser,
    user_agent: ua,
  };
  store.saveFail2BanState(state);

  return {
    tracked: true,
    bannedNow: false,
    ip,
    attemptsCount: nextCount,
    maxAttempts: state.config.max_attempts,
    remainingAttempts: Math.max(0, state.config.max_attempts - nextCount),
    remainingSeconds: null,
  };
}

export function clearFailedLoginAttempts(reqOrIp: Request | string): void {
  const ip = typeof reqOrIp === 'string' ? normalizeIpString(reqOrIp) : getNormalizedClientIp(reqOrIp);
  if (!ip) return;
  const state = store.getFail2BanState();
  if (state.attempts && state.attempts[ip]) {
    delete state.attempts[ip];
    store.saveFail2BanState(state);
  }
}

function formatIsoToBangkokDisplay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso);
  try {
    return new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(ms));
  } catch {
    return iso;
  }
}

export function getFail2BanDashboardPayload(currentClientIp?: string) {
  const state = store.getFail2BanState();
  const pruned = pruneExpiredFromState(state);
  if (pruned) {
    store.saveFail2BanState(state);
  }

  const nowMs = Date.now();
  const activeBans = (state.bans || []).map((ban) => {
    const expMs = ban.expires_at ? Date.parse(ban.expires_at) : null;
    const remainingSeconds =
      expMs !== null && Number.isFinite(expMs) ? Math.max(0, Math.ceil((expMs - nowMs) / 1000)) : null;
    return {
      ...ban,
      is_permanent: ban.expires_at === null,
      remaining_seconds: remainingSeconds,
      remaining_label: formatRemainingDurationThai(remainingSeconds),
      banned_at_display: formatIsoToBangkokDisplay(ban.banned_at),
      expires_at_display: ban.expires_at ? formatIsoToBangkokDisplay(ban.expires_at) : 'ถาวร (Manual Unban)',
    };
  });

  const windowMs = Math.max(1, state.config.find_time_minutes || 15) * 60_000;
  const watchedAttempts = Object.values(state.attempts || {})
    .map((a) => {
      const firstMs = Date.parse(a.first_attempt_at || a.last_attempt_at);
      const resetRemainingSec = Number.isFinite(firstMs)
        ? Math.max(0, Math.ceil((firstMs + windowMs - nowMs) / 1000))
        : 0;
      return {
        ...a,
        max_attempts: state.config.max_attempts,
        remaining_attempts: Math.max(0, state.config.max_attempts - a.count),
        first_attempt_display: formatIsoToBangkokDisplay(a.first_attempt_at),
        last_attempt_display: formatIsoToBangkokDisplay(a.last_attempt_at),
        window_reset_label: formatRemainingDurationThai(resetRemainingSec),
      };
    })
    .sort((a, b) => Date.parse(b.last_attempt_at) - Date.parse(a.last_attempt_at));

  const mysqlStatus = store.getMysqlStatus();

  return {
    config: state.config,
    bans: activeBans,
    attempts: watchedAttempts,
    stats: {
      activeBansCount: activeBans.length,
      watchedIpsCount: watchedAttempts.length,
      totalBansCount: Number(state.total_bans_count || activeBans.length),
      whitelistCount: state.config.whitelist_ips.length,
    },
    currentClientIp: currentClientIp || '',
    lastUpdatedAt: state.last_updated_at || '',
    mysqlConnected: Boolean(mysqlStatus.connected),
  };
}

export async function updateFail2BanConfigImmediate(
  patch: {
    enabled?: unknown;
    max_attempts?: unknown;
    find_time_minutes?: unknown;
    ban_duration_minutes?: unknown;
    permanent_ban?: unknown;
    whitelist_ips?: unknown;
    log_failed_attempts?: unknown;
  },
  actorUsername = 'admin',
  actorName = 'ผู้ดูแลระบบ'
) {
  const state = store.getFail2BanState();
  pruneExpiredFromState(state);

  let parsedWhitelist: string[] = state.config.whitelist_ips;
  if (patch.whitelist_ips !== undefined) {
    const rawList = Array.isArray(patch.whitelist_ips)
      ? patch.whitelist_ips.map((v) => String(v || ''))
      : String(patch.whitelist_ips || '')
          .split(/[\n,;]+/)
          .map((s) => s.trim());
    const invalidEntries: string[] = [];
    const validEntries: string[] = [];
    const seen = new Set<string>();
    for (const rawItem of rawList) {
      const clean = normalizeIpString(rawItem);
      if (!clean) continue;
      if (!isValidIpOrCidr(clean)) {
        invalidEntries.push(rawItem);
        continue;
      }
      if (!seen.has(clean)) {
        seen.add(clean);
        validEntries.push(clean);
      }
    }
    if (invalidEntries.length > 0) {
      return {
        ok: false as const,
        message: `รูปแบบ IP / CIDR ใน Whitelist ไม่ถูกต้อง: ${invalidEntries.slice(0, 3).join(', ')}`,
      };
    }
    parsedWhitelist = validEntries.slice(0, 200);
  }

  const nextConfig: Fail2BanConfig = normalizeFail2BanConfig({
    ...state.config,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : state.config.enabled,
    max_attempts:
      patch.max_attempts !== undefined
        ? clampInt(patch.max_attempts, state.config.max_attempts, 1, 100)
        : state.config.max_attempts,
    find_time_minutes:
      patch.find_time_minutes !== undefined
        ? clampInt(patch.find_time_minutes, state.config.find_time_minutes, 1, 1440)
        : state.config.find_time_minutes,
    ban_duration_minutes:
      patch.ban_duration_minutes !== undefined
        ? clampInt(patch.ban_duration_minutes, state.config.ban_duration_minutes, 1, 43200)
        : state.config.ban_duration_minutes,
    permanent_ban:
      patch.permanent_ban !== undefined ? Boolean(patch.permanent_ban) : state.config.permanent_ban,
    whitelist_ips: parsedWhitelist,
    log_failed_attempts:
      patch.log_failed_attempts !== undefined
        ? Boolean(patch.log_failed_attempts)
        : state.config.log_failed_attempts,
    updated_at: formatDateTimeSQL(getBangkokNow()),
    updated_by: actorName || actorUsername,
  });

  // Remove any active bans/attempts for newly whitelisted IPs so whitelist takes effect immediately
  const nextBans = state.bans.filter((b) => !isIpWhitelisted(b.ip, nextConfig.whitelist_ips));
  const nextAttempts: Record<string, Fail2BanAttemptRecord> = {};
  for (const [ip, rec] of Object.entries(state.attempts || {})) {
    if (!isIpWhitelisted(ip, nextConfig.whitelist_ips)) {
      nextAttempts[ip] = rec;
    }
  }

  const nextState: Fail2BanState = {
    ...state,
    config: nextConfig,
    bans: nextBans,
    attempts: nextAttempts,
  };

  const saved = await store.saveFail2BanStateImmediate(nextState);
  store.logAudit(
    actorUsername,
    actorName,
    'UPDATE_FAIL2BAN_CONFIG',
    'security',
    null,
    `อัปเดตการตั้งค่า Fail2Ban (${nextConfig.enabled ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}, ผิดได้สูงสุด ${nextConfig.max_attempts} ครั้ง/${nextConfig.find_time_minutes} นาที, แบน ${nextConfig.permanent_ban ? 'ถาวร' : nextConfig.ban_duration_minutes + ' นาที'})`
  );
  await store.flushMysqlAuxWrites();

  return {
    ok: true as const,
    mysqlSaved: saved.mysqlSaved,
    mysqlError: saved.mysqlError,
    message: 'บันทึกข้อมูลเรียบร้อยแล้ว',
  };
}

export async function manualBanIpImmediate(
  rawIp: string,
  durationMinutesInput: unknown,
  reasonInput: unknown,
  actorUsername = 'admin',
  actorName = 'ผู้ดูแลระบบ',
  currentAdminIp = ''
) {
  const ip = normalizeIpString(rawIp);
  if (!ip || net.isIP(ip) === 0) {
    return { ok: false as const, message: 'กรุณาระบุ IP Address ให้ถูกต้อง (เช่น 203.0.113.10)' };
  }
  if (currentAdminIp && ip === normalizeIpString(currentAdminIp)) {
    return {
      ok: false as const,
      message: `ไม่สามารถแบน IP ปัจจุบันของคุณเอง (${ip}) เพื่อป้องกันการล็อกตัวเองออกจากระบบ`,
    };
  }

  const state = store.getFail2BanState();
  pruneExpiredFromState(state);

  if (isIpWhitelisted(ip, state.config.whitelist_ips)) {
    return {
      ok: false as const,
      message: `IP ${ip} อยู่ในรายการยกเว้น (Whitelist) กรุณานำออกจาก Whitelist ก่อนแบน`,
    };
  }

  const parsedDur = Number(durationMinutesInput);
  const isPerm = !Number.isFinite(parsedDur) || parsedDur <= 0;
  const durMin = isPerm ? 0 : Math.max(1, Math.min(43200, Math.round(parsedDur)));
  const nowMs = Date.now();
  const reason = String(reasonInput || '').trim().slice(0, 240) || 'ผู้ดูแลระบบสั่งระงับ IP ด้วยตนเอง';
  const prevAttempt = state.attempts[ip];

  const ban: Fail2BanBanRecord = {
    id: `f2b_${crypto.randomBytes(6).toString('hex')}`,
    ip,
    reason,
    failed_count: prevAttempt ? prevAttempt.count : 0,
    last_username: prevAttempt?.last_username,
    user_agent: prevAttempt?.user_agent,
    banned_at: new Date(nowMs).toISOString(),
    expires_at: isPerm ? null : new Date(nowMs + durMin * 60_000).toISOString(),
    banned_by: actorName || actorUsername,
    is_manual: true,
  };

  state.bans = [ban, ...state.bans.filter((b) => b.ip !== ip)];
  delete state.attempts[ip];
  state.total_bans_count = Number(state.total_bans_count || 0) + 1;

  const saved = await store.saveFail2BanStateImmediate(state);
  store.logAudit(
    actorUsername,
    actorName,
    'FAIL2BAN_MANUAL_BAN_IP',
    'security',
    null,
    `แบน IP ${ip} ด้วยตนเอง (${isPerm ? 'ถาวร' : durMin + ' นาที'}): ${reason}`
  );
  await store.flushMysqlAuxWrites();

  return {
    ok: true as const,
    mysqlSaved: saved.mysqlSaved,
    message: `แบน IP ${ip} (${isPerm ? 'ถาวร' : durMin + ' นาที'}) เรียบร้อยแล้ว`,
  };
}

export async function unbanIpImmediate(
  rawIp: string,
  actorUsername = 'admin',
  actorName = 'ผู้ดูแลระบบ'
) {
  const ip = normalizeIpString(rawIp);
  if (!ip || net.isIP(ip) === 0) {
    return { ok: false as const, message: 'รูปแบบ IP Address ไม่ถูกต้อง' };
  }

  const state = store.getFail2BanState();
  const beforeCount = state.bans.length;
  const hadAttempt = Boolean(state.attempts[ip]);
  state.bans = state.bans.filter((b) => b.ip !== ip);
  delete state.attempts[ip];

  if (state.bans.length === beforeCount && !hadAttempt) {
    return { ok: false as const, message: `ไม่พบ IP ${ip} ในรายการที่ถูกแบน` };
  }

  const saved = await store.saveFail2BanStateImmediate(state);
  store.logAudit(
    actorUsername,
    actorName,
    'FAIL2BAN_UNBAN_IP',
    'security',
    null,
    `ปลดแบน IP ${ip} และรีเซ็ตตัวนับความพยายามผิดพลาดเรียบร้อยแล้ว`
  );
  await store.flushMysqlAuxWrites();

  return {
    ok: true as const,
    mysqlSaved: saved.mysqlSaved,
    message: `ปลดแบน IP ${ip} เรียบร้อยแล้ว`,
  };
}

export async function unbanAllIpsImmediate(actorUsername = 'admin', actorName = 'ผู้ดูแลระบบ') {
  const state = store.getFail2BanState();
  const removedBans = state.bans.length;
  const removedAttempts = Object.keys(state.attempts || {}).length;
  state.bans = [];
  state.attempts = {};

  const saved = await store.saveFail2BanStateImmediate(state);
  store.logAudit(
    actorUsername,
    actorName,
    'FAIL2BAN_UNBAN_ALL',
    'security',
    null,
    `ปลดแบน IP ทั้งหมด (${removedBans} IP) และล้างตัวนับ (${removedAttempts} IP)`
  );
  await store.flushMysqlAuxWrites();

  return {
    ok: true as const,
    removedBans,
    removedAttempts,
    mysqlSaved: saved.mysqlSaved,
    message:
      removedBans > 0
        ? `ปลดแบนทั้งหมด ${removedBans} IP เรียบร้อยแล้ว`
        : 'ไม่มี IP ที่ถูกแบนในขณะนี้ (ล้างตัวนับเรียบร้อย)',
  };
}

export async function clearFailedAttemptsImmediate(
  rawIp: string | null,
  actorUsername = 'admin',
  actorName = 'ผู้ดูแลระบบ'
) {
  const state = store.getFail2BanState();
  if (rawIp) {
    const ip = normalizeIpString(rawIp);
    if (!ip || net.isIP(ip) === 0) {
      return { ok: false as const, message: 'รูปแบบ IP Address ไม่ถูกต้อง' };
    }
    delete state.attempts[ip];
    const saved = await store.saveFail2BanStateImmediate(state);
    store.logAudit(actorUsername, actorName, 'FAIL2BAN_CLEAR_ATTEMPTS', 'security', null, `ล้างตัวนับการกรอกผิดของ IP ${ip}`);
    await store.flushMysqlAuxWrites();
    return {
      ok: true as const,
      mysqlSaved: saved.mysqlSaved,
      message: `ล้างตัวนับความผิดพลาดของ IP ${ip} เรียบร้อยแล้ว`,
    };
  }

  const count = Object.keys(state.attempts || {}).length;
  state.attempts = {};
  const saved = await store.saveFail2BanStateImmediate(state);
  store.logAudit(
    actorUsername,
    actorName,
    'FAIL2BAN_CLEAR_ATTEMPTS',
    'security',
    null,
    `ล้างตัวนับการกรอกผิดทั้งหมด (${count} IP)`
  );
  await store.flushMysqlAuxWrites();
  return {
    ok: true as const,
    mysqlSaved: saved.mysqlSaved,
    message: `ล้างตัวนับการกรอกผิดทั้งหมด (${count} IP) เรียบร้อยแล้ว`,
  };
}
