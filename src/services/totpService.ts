import crypto from 'crypto';
import QRCode from 'qrcode';
import { store } from '../db/store.ts';
import { UserRole } from '../types.ts';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BACKUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const ENCRYPTED_PREFIX = 'enc:v1:';

export type TotpEnforceMode = 'optional' | 'admin' | 'admin_editor' | 'all';

export interface TotpSystemConfig {
  enabled: boolean;
  enforceMode: TotpEnforceMode;
  issuerName: string;
  customIssuerName: string;
  allowBackupCodes: boolean;
  windowSteps: 0 | 1 | 2;
}

export interface TotpAdoptionStats {
  totalUsers: number;
  enabledUsers: number;
  adminTotal: number;
  adminEnabled: number;
  editorTotal: number;
  editorEnabled: number;
  userTotal: number;
  userEnabled: number;
}

function getEncryptionKey(): Buffer {
  const seed =
    String(process.env.TOTP_ENCRYPTION_KEY || '').trim() ||
    String(process.env.SESSION_SECRET || '').trim() ||
    'dpmpry-schedule-totp-aes256gcm-key-v1';
  return crypto.createHash('sha256').update(seed).digest();
}

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = String(input || '')
    .toUpperCase()
    .replace(/[\s\-=]+/g, '');
  if (!clean) return Buffer.alloc(0);
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) {
      throw new Error('Invalid Base32 secret character');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(numBytes = 20): string {
  return base32Encode(crypto.randomBytes(numBytes));
}

export function formatSecretForDisplay(secret: string): string {
  const clean = String(secret || '').replace(/\s+/g, '').toUpperCase();
  return clean.match(/.{1,4}/g)?.join(' ') || clean;
}

export function encryptTotpSecret(plainSecret: string): string {
  const clean = String(plainSecret || '')
    .toUpperCase()
    .replace(/[\s\-=]+/g, '');
  if (!clean) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptTotpSecret(stored: string | null | undefined): string {
  const raw = String(stored || '').trim();
  if (!raw) return '';
  if (!raw.startsWith(ENCRYPTED_PREFIX)) {
    return raw.toUpperCase().replace(/[\s\-=]+/g, '');
  }
  const body = raw.slice(ENCRYPTED_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted TOTP secret');
  }
  const [ivHex, tagHex, cipherHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(cipherHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8').toUpperCase().replace(/[\s\-=]+/g, '');
}

export function generateTotpAtStep(
  secretBase32: string,
  step: number,
  digits = TOTP_DIGITS
): string {
  const key = base32Decode(secretBase32);
  if (key.length === 0) {
    throw new Error('Empty TOTP key');
  }
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(step / 0x100000000);
  const low = step >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const otp = binary % 10 ** digits;
  return String(otp).padStart(digits, '0');
}

export function normalizeOtpTokenInput(raw: unknown): string {
  return String(raw || '').replace(/[\s\-]+/g, '').trim();
}

export function verifyTotpCode(
  secretBase32: string,
  rawCode: unknown,
  options?: {
    windowSteps?: number;
    nowMs?: number;
    lastUsedStep?: number | null;
  }
): { valid: boolean; matchedStep: number | null; replayed: boolean } {
  const cleanCode = normalizeOtpTokenInput(rawCode);
  if (!/^\d{6}$/.test(cleanCode)) {
    return { valid: false, matchedStep: null, replayed: false };
  }
  const windowRaw = Number(options?.windowSteps ?? 1);
  const windowSteps = Number.isFinite(windowRaw)
    ? Math.max(0, Math.min(2, Math.floor(windowRaw)))
    : 1;
  const nowMs = options?.nowMs ?? Date.now();
  const currentStep = Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);

  const offsets: number[] = [0];
  for (let d = 1; d <= windowSteps; d++) {
    offsets.push(-d, d);
  }

  const inputBuf = Buffer.from(cleanCode, 'utf8');
  let replayedMatch: number | null = null;

  for (const delta of offsets) {
    const step = currentStep + delta;
    if (step < 0) continue;
    let expected = '';
    try {
      expected = generateTotpAtStep(secretBase32, step, TOTP_DIGITS);
    } catch {
      return { valid: false, matchedStep: null, replayed: false };
    }
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      inputBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(inputBuf, expectedBuf)
    ) {
      if (
        options?.lastUsedStep !== undefined &&
        options?.lastUsedStep !== null &&
        Number.isFinite(Number(options.lastUsedStep)) &&
        step <= Number(options.lastUsedStep)
      ) {
        replayedMatch = step;
        continue;
      }
      return { valid: true, matchedStep: step, replayed: false };
    }
  }

  if (replayedMatch !== null) {
    return { valid: false, matchedStep: replayedMatch, replayed: true };
  }
  return { valid: false, matchedStep: null, replayed: false };
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountLabel: string;
  secret: string;
}): string {
  const safeIssuer = String(params.issuer || 'ScheduleSystem')
    .replace(/[:\r\n]+/g, ' ')
    .trim() || 'ScheduleSystem';
  const safeAccount = String(params.accountLabel || 'user')
    .replace(/[:\r\n]+/g, ' ')
    .trim() || 'user';
  const cleanSecret = String(params.secret || '')
    .toUpperCase()
    .replace(/[\s\-=]+/g, '');
  const label = `${encodeURIComponent(safeIssuer)}:${encodeURIComponent(safeAccount)}`;
  const qs = new URLSearchParams({
    secret: cleanSecret,
    issuer: safeIssuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${qs.toString()}`;
}

export async function generateTotpQrDataUrl(otpauthUri: string): Promise<string> {
  return QRCode.toDataURL(otpauthUri, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  const used = new Set<string>();
  while (codes.length < count) {
    let raw = '';
    const rand = crypto.randomBytes(8);
    for (let i = 0; i < 8; i++) {
      raw += BACKUP_CODE_ALPHABET[rand[i] % BACKUP_CODE_ALPHABET.length];
    }
    if (used.has(raw)) continue;
    used.add(raw);
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

function normalizeBackupCode(raw: unknown): string {
  return String(raw || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
}

export function hashBackupCode(code: string): string {
  const normalized = normalizeBackupCode(code);
  const salt = crypto.randomBytes(8).toString('hex');
  const digest = crypto
    .createHash('sha256')
    .update(`${salt}:${normalized}`)
    .digest('hex');
  return `${salt}:${digest}`;
}

export function hashBackupCodesList(codes: string[]): string[] {
  return codes.map((c) => hashBackupCode(c));
}

export function verifyAndConsumeBackupCode(
  rawInput: unknown,
  storedHashes: string[] | null | undefined
): { valid: boolean; remainingHashes: string[] } {
  const list = Array.isArray(storedHashes) ? [...storedHashes] : [];
  const normalized = normalizeBackupCode(rawInput);
  if (normalized.length !== 8 || list.length === 0) {
    return { valid: false, remainingHashes: list };
  }

  let matchedIndex = -1;
  for (let i = 0; i < list.length; i++) {
    const entry = String(list[i] || '');
    const sep = entry.indexOf(':');
    if (sep <= 0) continue;
    const salt = entry.slice(0, sep);
    const expectedHex = entry.slice(sep + 1);
    if (!salt || !expectedHex) continue;
    const actualHex = crypto
      .createHash('sha256')
      .update(`${salt}:${normalized}`)
      .digest('hex');
    const aBuf = Buffer.from(actualHex, 'hex');
    const bBuf = Buffer.from(expectedHex, 'hex');
    if (aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf)) {
      if (matchedIndex === -1) matchedIndex = i;
    }
  }

  if (matchedIndex === -1) {
    return { valid: false, remainingHashes: list };
  }

  const remainingHashes = list.filter((_, idx) => idx !== matchedIndex);
  return { valid: true, remainingHashes };
}

export function normalizeTotpEnforceMode(raw: unknown): TotpEnforceMode {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'admin' || val === 'admin_editor' || val === 'all' || val === 'optional') {
    return val;
  }
  return 'optional';
}

export function getTotpSystemConfig(): TotpSystemConfig {
  const sys = store.getSystemSettings();
  const brand = store.getResolvedBranding();
  const customIssuer = String(sys.totp_issuer_name || '')
    .replace(/[:\r\n]+/g, ' ')
    .trim();
  const fallbackIssuer = String(brand.siteTitle || 'ระบบบริหารจัดการเอกสารอิเล็กทรอนิกส์ (EDMS)')
    .replace(/[:\r\n]+/g, ' ')
    .trim();
  const rawWindow = Number(sys.totp_window_steps ?? 1);
  const windowSteps = (rawWindow === 0 || rawWindow === 2 ? rawWindow : 1) as 0 | 1 | 2;

  return {
    enabled: sys.totp_system_enabled !== false,
    enforceMode: normalizeTotpEnforceMode(sys.totp_enforce_mode),
    issuerName: customIssuer || fallbackIssuer || 'EDMS-DDPM-Rayong',
    customIssuerName: customIssuer,
    allowBackupCodes: sys.totp_allow_backup_codes !== false,
    windowSteps,
  };
}

export function isTotpEnforcedForRole(
  role: UserRole | string | undefined | null,
  cfg?: TotpSystemConfig
): boolean {
  const activeCfg = cfg || getTotpSystemConfig();
  if (!activeCfg.enabled) return false;
  if (activeCfg.enforceMode === 'all') return true;
  if (activeCfg.enforceMode === 'admin_editor') {
    return role === 'admin' || role === 'editor';
  }
  if (activeCfg.enforceMode === 'admin') {
    return role === 'admin';
  }
  return false;
}

export function getTotpAdoptionStats(): TotpAdoptionStats {
  const users = store.getData().users || [];
  const stats: TotpAdoptionStats = {
    totalUsers: users.length,
    enabledUsers: 0,
    adminTotal: 0,
    adminEnabled: 0,
    editorTotal: 0,
    editorEnabled: 0,
    userTotal: 0,
    userEnabled: 0,
  };
  for (const u of users) {
    const enabled = Boolean(u.totp_enabled && u.totp_secret);
    if (enabled) stats.enabledUsers += 1;
    if (u.role === 'admin') {
      stats.adminTotal += 1;
      if (enabled) stats.adminEnabled += 1;
    } else if (u.role === 'editor') {
      stats.editorTotal += 1;
      if (enabled) stats.editorEnabled += 1;
    } else {
      stats.userTotal += 1;
      if (enabled) stats.userEnabled += 1;
    }
  }
  return stats;
}
