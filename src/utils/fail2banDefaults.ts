import net from 'net';
import {
  Fail2BanAttemptRecord,
  Fail2BanBanRecord,
  Fail2BanConfig,
  Fail2BanState,
} from '../types.ts';

export function normalizeIpString(raw: unknown): string {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (s.includes(',')) {
    s = s.split(',')[0].trim();
  }
  // Handle bracketed IPv6 with optional port e.g. [::1]:1234
  const bracketMatch = s.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketMatch) {
    s = bracketMatch[1];
  } else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) {
    s = s.replace(/:\d+$/, '');
  }
  if (s.toLowerCase().startsWith('::ffff:')) {
    const v4 = s.slice(7);
    if (net.isIPv4(v4)) {
      s = v4;
    }
  }
  if (s === '::1') {
    s = '127.0.0.1';
  }
  return s.slice(0, 64);
}

export function isValidIpOrCidr(entry: string): boolean {
  const s = normalizeIpString(entry);
  if (!s) return false;
  if (net.isIP(s) !== 0) return true;
  const parts = s.split('/');
  if (parts.length !== 2) return false;
  const [ipPart, maskPart] = parts;
  if (!/^\d+$/.test(maskPart)) return false;
  const mask = Number(maskPart);
  if (net.isIPv4(ipPart)) {
    return mask >= 0 && mask <= 32;
  }
  return false;
}

export function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function createDefaultFail2BanConfig(): Fail2BanConfig {
  return {
    enabled: true,
    max_attempts: 5,
    find_time_minutes: 15,
    ban_duration_minutes: 30,
    permanent_ban: false,
    whitelist_ips: [],
    log_failed_attempts: true,
  };
}

export function createDefaultFail2BanState(): Fail2BanState {
  return {
    config: createDefaultFail2BanConfig(),
    attempts: {},
    bans: [],
    total_bans_count: 0,
  };
}

export function normalizeFail2BanConfig(raw?: Partial<Fail2BanConfig> | null): Fail2BanConfig {
  const def = createDefaultFail2BanConfig();
  if (!raw || typeof raw !== 'object') return def;

  const rawList = Array.isArray(raw.whitelist_ips) ? raw.whitelist_ips : [];
  const seen = new Set<string>();
  const whitelist_ips: string[] = [];
  for (const item of rawList) {
    const norm = normalizeIpString(item);
    if (norm && isValidIpOrCidr(norm) && !seen.has(norm)) {
      seen.add(norm);
      whitelist_ips.push(norm);
    }
  }

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : def.enabled,
    max_attempts: clampInt(raw.max_attempts, def.max_attempts, 1, 100),
    find_time_minutes: clampInt(raw.find_time_minutes, def.find_time_minutes, 1, 1440),
    ban_duration_minutes: clampInt(raw.ban_duration_minutes, def.ban_duration_minutes, 1, 43200),
    permanent_ban: raw.permanent_ban !== undefined ? Boolean(raw.permanent_ban) : def.permanent_ban,
    whitelist_ips: whitelist_ips.slice(0, 200),
    log_failed_attempts:
      raw.log_failed_attempts !== undefined ? Boolean(raw.log_failed_attempts) : def.log_failed_attempts,
    updated_at: raw.updated_at ? String(raw.updated_at) : undefined,
    updated_by: raw.updated_by ? String(raw.updated_by) : undefined,
  };
}

export function normalizeFail2BanState(raw?: Partial<Fail2BanState> | null): Fail2BanState {
  const def = createDefaultFail2BanState();
  if (!raw || typeof raw !== 'object') return def;

  const config = normalizeFail2BanConfig(raw.config);
  const attempts: Record<string, Fail2BanAttemptRecord> = {};
  if (raw.attempts && typeof raw.attempts === 'object') {
    for (const [k, rec] of Object.entries(raw.attempts)) {
      if (!rec || typeof rec !== 'object') continue;
      const ip = normalizeIpString(rec.ip || k);
      if (!ip || net.isIP(ip) === 0) continue;
      const firstMs = Date.parse(String(rec.first_attempt_at || ''));
      const lastMs = Date.parse(String(rec.last_attempt_at || ''));
      const nowIso = new Date().toISOString();
      attempts[ip] = {
        ip,
        count: clampInt(rec.count, 1, 1, 1000),
        first_attempt_at: Number.isFinite(firstMs) ? new Date(firstMs).toISOString() : nowIso,
        last_attempt_at: Number.isFinite(lastMs) ? new Date(lastMs).toISOString() : nowIso,
        last_username: rec.last_username ? String(rec.last_username).slice(0, 120) : undefined,
        user_agent: rec.user_agent ? String(rec.user_agent).slice(0, 240) : undefined,
      };
    }
  }

  const seenBanIps = new Set<string>();
  const bans: Fail2BanBanRecord[] = [];
  if (Array.isArray(raw.bans)) {
    for (const b of raw.bans) {
      if (!b || typeof b !== 'object') continue;
      const ip = normalizeIpString(b.ip);
      if (!ip || net.isIP(ip) === 0 || seenBanIps.has(ip)) continue;
      seenBanIps.add(ip);
      const bannedMs = Date.parse(String(b.banned_at || ''));
      const expiresMs = b.expires_at ? Date.parse(String(b.expires_at)) : NaN;
      bans.push({
        id: String(b.id || `ban_${ip}_${Date.now()}`).slice(0, 80),
        ip,
        reason: String(b.reason || 'กรอกรหัสผ่านผิดเกินกำหนด').slice(0, 240),
        failed_count: clampInt(b.failed_count, config.max_attempts, 0, 10000),
        last_username: b.last_username ? String(b.last_username).slice(0, 120) : undefined,
        user_agent: b.user_agent ? String(b.user_agent).slice(0, 240) : undefined,
        banned_at: Number.isFinite(bannedMs) ? new Date(bannedMs).toISOString() : new Date().toISOString(),
        expires_at:
          b.expires_at === null || b.expires_at === undefined
            ? null
            : Number.isFinite(expiresMs)
              ? new Date(expiresMs).toISOString()
              : null,
        banned_by: b.banned_by ? String(b.banned_by).slice(0, 120) : undefined,
        is_manual: Boolean(b.is_manual),
      });
    }
  }

  return {
    config,
    attempts,
    bans,
    total_bans_count: Math.max(bans.length, clampInt(raw.total_bans_count, 0, 0, 10000000)),
    last_updated_at: raw.last_updated_at ? String(raw.last_updated_at) : undefined,
  };
}
