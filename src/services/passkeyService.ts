import crypto from 'crypto';
import type { Request } from 'express';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { store } from '../db/store.ts';
import type { User, UserPasskeyCredential } from '../types.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';
import { isHttpsRequest } from '../middleware/session.ts';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_CHALLENGES = 2000;
const MAX_PASSKEYS_PER_USER = 10;

interface PendingPasskeyChallenge {
  challenge: string;
  type: 'register' | 'authenticate';
  userId?: number;
  rpID: string;
  expectedOrigins: string[];
  rememberMe?: boolean;
  customName?: string;
  expiresAt: number;
}

export interface WebAuthnContextInfo {
  rpID: string;
  rpName: string;
  expectedOrigin: string;
  expectedOrigins: string[];
}

export interface SanitizedPasskeyInfo {
  id: string;
  name: string;
  deviceType: 'singleDevice' | 'multiDevice' | null;
  backedUp: boolean;
  rpId: string | null;
  matchesCurrentRp: boolean;
  created_at: string;
  last_used_at: string | null;
}

const g = globalThis as typeof globalThis & {
  __dpmpryPasskeyChallenges?: Map<string, PendingPasskeyChallenge>;
};

function getChallengeMap(): Map<string, PendingPasskeyChallenge> {
  if (!g.__dpmpryPasskeyChallenges) {
    g.__dpmpryPasskeyChallenges = new Map<string, PendingPasskeyChallenge>();
  }
  return g.__dpmpryPasskeyChallenges;
}

function pruneChallenges(map: Map<string, PendingPasskeyChallenge>): void {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (!v || v.expiresAt <= now) {
      map.delete(k);
    }
  }
  while (map.size >= MAX_CHALLENGES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function storeChallenge(entry: Omit<PendingPasskeyChallenge, 'expiresAt'>): string {
  const map = getChallengeMap();
  pruneChallenges(map);
  const challengeId = crypto.randomBytes(24).toString('base64url');
  map.set(challengeId, {
    ...entry,
    expiresAt: Date.now() + CHALLENGE_TTL_MS,
  });
  return challengeId;
}

function consumeChallenge(
  challengeId: string,
  expectedType: 'register' | 'authenticate'
): PendingPasskeyChallenge | null {
  const cleanId = String(challengeId || '').trim();
  if (!cleanId) return null;
  const map = getChallengeMap();
  const entry = map.get(cleanId);
  map.delete(cleanId);
  if (!entry || entry.expiresAt <= Date.now() || entry.type !== expectedType) {
    return null;
  }
  return entry;
}

function extractSafeHostname(rawHostHeader: string): string {
  const first = String(rawHostHeader || '').split(',')[0].trim().toLowerCase();
  if (!first) return '';
  if (first.startsWith('[')) {
    const closeIdx = first.indexOf(']');
    if (closeIdx > 1) return first.slice(1, closeIdx);
  }
  const colonIdx = first.indexOf(':');
  const hostOnly = colonIdx > 0 ? first.slice(0, colonIdx) : first;
  if (!/^[a-z0-9.-]+$/i.test(hostOnly)) return '';
  return hostOnly;
}

export function resolveWebAuthnContext(req: Request): WebAuthnContextInfo {
  const envRpId = String(process.env.WEBAUTHN_RP_ID || '').trim().toLowerCase();
  const envOriginRaw = String(process.env.WEBAUTHN_EXPECTED_ORIGIN || '').trim();

  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const directHost = String(req.headers.host || '').trim();
  const reqHostHeader = forwardedHost || directHost || String(req.hostname || 'localhost').trim();
  const detectedHost = extractSafeHostname(reqHostHeader) || 'localhost';

  const originHeader = String(req.headers.origin || '').trim();
  let originFromHeader = '';
  if (originHeader && originHeader !== 'null') {
    try {
      const parsed = new URL(originHeader);
      if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        if (parsed.hostname.toLowerCase() === detectedHost || (envRpId && (parsed.hostname.toLowerCase() === envRpId || parsed.hostname.toLowerCase().endsWith(`.${envRpId}`)))) {
          originFromHeader = parsed.origin;
        }
      }
    } catch {
      originFromHeader = '';
    }
  }

  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : isHttpsRequest(req)
        ? 'https'
        : 'http';

  const hostWithPort = /^[a-z0-9.-]+(:\d+)?$/i.test(reqHostHeader) ? reqHostHeader.toLowerCase() : detectedHost;
  const fallbackOrigin = `${proto}://${hostWithPort}`;

  const expectedOriginsSet = new Set<string>();
  if (envOriginRaw) {
    for (const part of envOriginRaw.split(',')) {
      const clean = part.trim();
      if (!clean) continue;
      try {
        expectedOriginsSet.add(new URL(clean).origin);
      } catch {
        // ignore invalid origin
      }
    }
  }
  if (originFromHeader) expectedOriginsSet.add(originFromHeader);
  expectedOriginsSet.add(fallbackOrigin);

  const expectedOrigins = Array.from(expectedOriginsSet);
  const rpID = envRpId && /^[a-z0-9.-]+$/i.test(envRpId) ? envRpId : detectedHost;

  const brand = store.getResolvedBranding();
  const rpName = String(brand.shortSubtitle || brand.title || 'DPMPry Schedule').trim().slice(0, 64) || 'DPMPry Schedule';

  return {
    rpID,
    rpName,
    expectedOrigin: originFromHeader || expectedOrigins[0] || fallbackOrigin,
    expectedOrigins,
  };
}

export function sanitizePasskeyName(raw: unknown): string {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 60);
}

export function inferPasskeyDeviceName(userAgentRaw: string): string {
  const ua = String(userAgentRaw || '');
  if (/iPhone/i.test(ua)) return 'iPhone (Face ID / Touch ID)';
  if (/iPad/i.test(ua)) return 'iPad (Face ID / Touch ID)';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac (Touch ID / Passkey)';
  if (/Android/i.test(ua)) return 'Android (Biometric Passkey)';
  if (/Windows/i.test(ua)) return 'Windows Hello';
  if (/Linux/i.test(ua)) return 'Linux Passkey';
  return 'Passkey Device';
}

export function getUserPasskeys(user: User | undefined | null): UserPasskeyCredential[] {
  if (!user || !Array.isArray(user.passkeys)) return [];
  return user.passkeys.filter(
    (p): p is UserPasskeyCredential =>
      Boolean(p && typeof p === 'object' && typeof p.id === 'string' && p.id && typeof p.publicKey === 'string' && p.publicKey)
  );
}

export function sanitizePasskeyForClient(
  passkey: UserPasskeyCredential,
  currentRpId: string
): SanitizedPasskeyInfo {
  const rpId = passkey.rpId ? String(passkey.rpId).trim() : null;
  return {
    id: passkey.id,
    name: sanitizePasskeyName(passkey.name) || 'Passkey Device',
    deviceType: passkey.deviceType === 'singleDevice' || passkey.deviceType === 'multiDevice' ? passkey.deviceType : null,
    backedUp: Boolean(passkey.backedUp),
    rpId,
    matchesCurrentRp: !rpId || rpId.toLowerCase() === currentRpId.toLowerCase(),
    created_at: String(passkey.created_at || ''),
    last_used_at: passkey.last_used_at ? String(passkey.last_used_at) : null,
  };
}

export function getSanitizedUserPasskeys(
  user: User | undefined | null,
  currentRpId: string
): SanitizedPasskeyInfo[] {
  return getUserPasskeys(user).map((p) => sanitizePasskeyForClient(p, currentRpId));
}

export async function createRegistrationChallengeOptions(
  req: Request,
  user: User,
  customName?: unknown
): Promise<{
  challengeId: string;
  rpID: string;
  options: Awaited<ReturnType<typeof generateRegistrationOptions>>;
}> {
  const existing = getUserPasskeys(user);
  if (existing.length >= MAX_PASSKEYS_PER_USER) {
    throw new Error(`บันทึก Passkey ได้สูงสุด ${MAX_PASSKEYS_PER_USER} อุปกรณ์ต่อบัญชี กรุณาลบอุปกรณ์ที่ไม่ใช้งานออกก่อน`);
  }

  const ctx = resolveWebAuthnContext(req);
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  const displayName = fullName || user.username;
  const userIdBytes = Uint8Array.from(Buffer.from(`dpmpry-uid-${Number(user.id)}`, 'utf8'));

  const excludeCredentials = existing
    .filter((p) => !p.rpId || p.rpId.toLowerCase() === ctx.rpID.toLowerCase())
    .map((p) => ({
      id: p.id,
      ...(Array.isArray(p.transports) && p.transports.length > 0
        ? { transports: p.transports as AuthenticatorTransport[] }
        : {}),
    }));

  const options = await generateRegistrationOptions({
    rpName: ctx.rpName,
    rpID: ctx.rpID,
    userName: user.username,
    userID: userIdBytes,
    userDisplayName: displayName,
    timeout: 120_000,
    attestationType: 'none',
    excludeCredentials,
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'required',
    },
    supportedAlgorithmIDs: [-7, -257],
  });

  const cleanName = sanitizePasskeyName(customName);
  const challengeId = storeChallenge({
    challenge: options.challenge,
    type: 'register',
    userId: Number(user.id),
    rpID: ctx.rpID,
    expectedOrigins: ctx.expectedOrigins,
    customName: cleanName || undefined,
  });

  return { challengeId, rpID: ctx.rpID, options };
}

export async function verifyAndSaveRegistration(
  req: Request,
  user: User,
  challengeId: string,
  responsePayload: RegistrationResponseJSON,
  nicknameInput?: unknown
): Promise<{
  credential: UserPasskeyCredential;
  rpID: string;
  mysqlSaved: boolean;
  mysqlError?: string;
}> {
  const entry = consumeChallenge(challengeId, 'register');
  if (!entry || Number(entry.userId) !== Number(user.id)) {
    throw new Error('คำขอลงทะเบียน Passkey หมดอายุหรือไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง');
  }

  let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    verification = await verifyRegistrationResponse({
      response: responsePayload,
      expectedChallenge: entry.challenge,
      expectedOrigin: entry.expectedOrigins,
      expectedRPID: entry.rpID,
      requireUserPresence: true,
      requireUserVerification: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ไม่สามารถยืนยันข้อมูล Passkey ได้';
    throw new Error(`การตรวจสอบ Passkey ไม่ผ่าน: ${msg}`);
  }

  if (!verification.verified || !verification.registrationInfo) {
    throw new Error('ไม่สามารถยืนยันตัวตนจาก Passkey ได้ กรุณาลองใหม่');
  }

  const info = verification.registrationInfo;
  const credentialId = String(info.credential.id || '').trim();
  if (!credentialId || !info.credential.publicKey || info.credential.publicKey.byteLength === 0) {
    throw new Error('ข้อมูลกุญแจสาธารณะของ Passkey ไม่สมบูรณ์');
  }

  // Ensure credential ID does not collide with another user
  const allUsers = store.getData().users || [];
  const otherOwner = allUsers.find(
    (u) => Number(u.id) !== Number(user.id) && getUserPasskeys(u).some((p) => p.id === credentialId)
  );
  if (otherOwner) {
    throw new Error('Passkey นี้ถูกผูกไว้กับบัญชีผู้ใช้อื่นแล้ว');
  }

  const existing = getUserPasskeys(user);
  if (existing.some((p) => p.id === credentialId)) {
    throw new Error('อุปกรณ์นี้ได้ลงทะเบียน Passkey ไว้แล้ว');
  }
  if (existing.length >= MAX_PASSKEYS_PER_USER) {
    throw new Error(`บันทึก Passkey ได้สูงสุด ${MAX_PASSKEYS_PER_USER} อุปกรณ์ต่อบัญชี`);
  }

  const cleanNickname =
    sanitizePasskeyName(nicknameInput) ||
    entry.customName ||
    inferPasskeyDeviceName(String(req.headers['user-agent'] || ''));

  const nowSql = formatDateTimeSQL(getBangkokNow());
  const transports = Array.isArray(info.credential.transports)
    ? info.credential.transports.map(String)
    : Array.isArray(responsePayload?.response?.transports)
      ? responsePayload.response.transports.map(String)
      : undefined;

  const newCredential: UserPasskeyCredential = {
    id: credentialId,
    publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
    counter: Math.max(0, Number(info.credential.counter) || 0),
    ...(transports && transports.length > 0 ? { transports } : {}),
    deviceType: info.credentialDeviceType,
    backedUp: Boolean(info.credentialBackedUp),
    name: cleanNickname,
    rpId: entry.rpID,
    aaguid: info.aaguid || undefined,
    created_at: nowSql,
    last_used_at: null,
  };

  user.passkeys = [...existing, newCredential];
  const persistRes = await store.saveUserImmediate(user);

  return {
    credential: newCredential,
    rpID: entry.rpID,
    mysqlSaved: persistRes.mysqlSaved,
    mysqlError: persistRes.mysqlError,
  };
}

export async function createAuthenticationChallengeOptions(
  req: Request,
  opts?: { rememberMe?: boolean }
): Promise<{
  challengeId: string;
  rpID: string;
  options: Awaited<ReturnType<typeof generateAuthenticationOptions>>;
}> {
  const ctx = resolveWebAuthnContext(req);
  const options = await generateAuthenticationOptions({
    rpID: ctx.rpID,
    timeout: 120_000,
    userVerification: 'required',
  });

  const challengeId = storeChallenge({
    challenge: options.challenge,
    type: 'authenticate',
    rpID: ctx.rpID,
    expectedOrigins: ctx.expectedOrigins,
    rememberMe: Boolean(opts?.rememberMe),
  });

  return { challengeId, rpID: ctx.rpID, options };
}

export async function verifyAuthenticationChallenge(
  challengeId: string,
  responsePayload: AuthenticationResponseJSON
): Promise<{
  user: User;
  passkey: UserPasskeyCredential;
  rpID: string;
  rememberMe: boolean;
}> {
  const entry = consumeChallenge(challengeId, 'authenticate');
  if (!entry) {
    throw new Error('คำขอเข้าสู่ระบบด้วย Passkey หมดอายุแล้ว กรุณากดลองใหม่อีกครั้ง');
  }

  const credId = String(responsePayload?.id || responsePayload?.rawId || '').trim();
  if (!credId) {
    throw new Error('ไม่พบข้อมูล Passkey Credential ID');
  }

  const users = store.getData().users || [];
  let matchedUser: User | null = null;
  let matchedPasskey: UserPasskeyCredential | null = null;

  for (const candidateUser of users) {
    const list = getUserPasskeys(candidateUser);
    const found = list.find(
      (p) => p.id === credId && (!p.rpId || p.rpId.toLowerCase() === entry.rpID.toLowerCase())
    );
    if (found) {
      matchedUser = candidateUser;
      matchedPasskey = found;
      break;
    }
  }

  if (!matchedUser || !matchedPasskey) {
    throw new Error('ไม่พบ Passkey นี้ในระบบ หรือ Passkey ถูกลบออกจากบัญชีแล้ว');
  }

  const pubKeyBytes = Uint8Array.from(Buffer.from(matchedPasskey.publicKey, 'base64url'));
  let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    verification = await verifyAuthenticationResponse({
      response: responsePayload,
      expectedChallenge: entry.challenge,
      expectedOrigin: entry.expectedOrigins,
      expectedRPID: entry.rpID,
      requireUserVerification: true,
      credential: {
        id: matchedPasskey.id,
        publicKey: pubKeyBytes,
        counter: Math.max(0, Number(matchedPasskey.counter) || 0),
        transports: Array.isArray(matchedPasskey.transports)
          ? (matchedPasskey.transports as AuthenticatorTransport[])
          : undefined,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ลายเซ็น Passkey ไม่ถูกต้อง';
    throw new Error(`การยืนยัน Passkey ล้มเหลว: ${msg}`);
  }

  if (!verification.verified) {
    throw new Error('ไม่สามารถยืนยันตัวตนด้วย Passkey ได้');
  }

  matchedPasskey.counter = Math.max(0, Number(verification.authenticationInfo.newCounter) || 0);
  matchedPasskey.deviceType = verification.authenticationInfo.credentialDeviceType;
  matchedPasskey.backedUp = Boolean(verification.authenticationInfo.credentialBackedUp);
  matchedPasskey.last_used_at = formatDateTimeSQL(getBangkokNow());

  await store.saveUserImmediate(matchedUser);

  return {
    user: matchedUser,
    passkey: matchedPasskey,
    rpID: entry.rpID,
    rememberMe: Boolean(entry.rememberMe),
  };
}
