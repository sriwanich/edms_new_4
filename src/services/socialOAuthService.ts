import crypto from 'crypto';
import type { Request, Response } from 'express';
import { store } from '../db/store.ts';
import { User, SystemSettings } from '../types.ts';
import { hashPassword } from '../utils/argon2Helper.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';
import { getAppBaseUrl as resolveDynamicAppBaseUrl } from './lineService.ts';

export type SocialOAuthProvider = 'line' | 'facebook' | 'github' | 'google';
export type SocialOAuthMode = 'login' | 'link';
export type UserSocialIdField =
  | 'oauth_line_id'
  | 'oauth_facebook_id'
  | 'oauth_github_id'
  | 'oauth_google_id';

export const SOCIAL_OAUTH_PROVIDERS: readonly SocialOAuthProvider[] = [
  'line',
  'facebook',
  'github',
  'google',
] as const;

export const OAUTH_NONCE_COOKIE = 'oauth_state_nonce';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_HANDOFF_TTL_MS = 60 * 1000;
const OAUTH_MAX_PENDING = 1000;
const SECRET_ENC_PREFIX = 'enc:oauth:v1:';
const FETCH_TIMEOUT_MS = 12000;

interface PendingOAuthState {
  provider: SocialOAuthProvider;
  mode: SocialOAuthMode;
  linkUserId?: number;
  returnPath?: string;
  nonceHash: string;
  idTokenNonce: string;
  codeVerifier: string;
  rememberMe: boolean;
  redirectUri: string;
  expiresAt: number;
}

interface PendingOAuthHandoff {
  userId: number;
  provider: SocialOAuthProvider;
  rememberMe: boolean;
  displayName: string;
  email: string;
  expiresAt: number;
}

export interface SocialOAuthProfile {
  provider: SocialOAuthProvider;
  providerUserId: string;
  displayName: string;
  firstName: string;
  lastName: string;
  email: string;
  emailVerified: boolean;
  avatarUrl: string;
}

export interface ProviderCredentials {
  provider: SocialOAuthProvider;
  clientId: string;
  clientSecret: string;
  clientIdSource: 'env' | 'settings' | 'none';
  secretSource: 'env' | 'settings' | 'none';
  enabled: boolean;
  configured: boolean;
}

export interface ProviderAdminStatus {
  provider: SocialOAuthProvider;
  label: string;
  enabled: boolean;
  configured: boolean;
  clientId: string;
  clientIdSource: 'env' | 'settings' | 'none';
  envClientIdPresent: boolean;
  envSecretPresent: boolean;
  hasSavedClientId: boolean;
  hasSavedSecret: boolean;
  hasEffectiveSecret: boolean;
  secretSource: 'env' | 'settings' | 'none';
  activeOnLogin: boolean;
  linkedCount: number;
  missingReason: string;
  scopes: string;
  docsUrl: string;
  envHint: string;
}

export interface SocialOAuthAdminStatus {
  callbackUrl: string;
  detectedCallbackUrl: string;
  customCallbackUrl: string;
  callbackOriginMismatch: boolean;
  autoRegister: boolean;
  totalLinkedUsers: number;
  activeProviders: SocialOAuthProvider[];
  providers: Record<SocialOAuthProvider, ProviderAdminStatus>;
}

const PROVIDER_META: Record<
  SocialOAuthProvider,
  {
    label: string;
    scopes: string;
    docsUrl: string;
    envHint: string;
    idLabel: string;
    secretLabel: string;
  }
> = {
  line: {
    label: 'LINE',
    scopes: 'profile openid email',
    docsUrl: 'https://developers.line.biz/console/',
    envHint: 'LINE_LOGIN_CHANNEL_ID / SECRET',
    idLabel: 'Channel ID',
    secretLabel: 'Channel Secret',
  },
  facebook: {
    label: 'Facebook',
    scopes: 'public_profile,email',
    docsUrl: 'https://developers.facebook.com/apps/',
    envHint: 'FACEBOOK_CLIENT_ID / SECRET',
    idLabel: 'App ID',
    secretLabel: 'App Secret',
  },
  github: {
    label: 'GitHub',
    scopes: 'read:user user:email',
    docsUrl: 'https://github.com/settings/developers',
    envHint: 'GITHUB_CLIENT_ID / SECRET',
    idLabel: 'Client ID',
    secretLabel: 'Client Secret',
  },
  google: {
    label: 'Google',
    scopes: 'openid email profile',
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    envHint: 'GOOGLE_OAUTH_CLIENT_ID / SECRET',
    idLabel: 'Client ID',
    secretLabel: 'Client Secret',
  },
};

const g = globalThis as typeof globalThis & {
  __dpmpryOAuthStates?: Map<string, PendingOAuthState>;
  __dpmpryOAuthHandoffs?: Map<string, PendingOAuthHandoff>;
};

function getPendingStatesMap(): Map<string, PendingOAuthState> {
  if (!g.__dpmpryOAuthStates) {
    g.__dpmpryOAuthStates = new Map<string, PendingOAuthState>();
  }
  return g.__dpmpryOAuthStates;
}

function getPendingHandoffsMap(): Map<string, PendingOAuthHandoff> {
  if (!g.__dpmpryOAuthHandoffs) {
    g.__dpmpryOAuthHandoffs = new Map<string, PendingOAuthHandoff>();
  }
  return g.__dpmpryOAuthHandoffs;
}

function pruneMap<T extends { expiresAt: number }>(map: Map<string, T>): void {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (!v || v.expiresAt <= now) {
      map.delete(k);
    }
  }
  while (map.size >= OAUTH_MAX_PENDING) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function getOAuthEncryptionKey(): Buffer {
  const seed =
    String(process.env.API_KEY_ENCRYPTION_SECRET || '').trim() ||
    String(process.env.TOTP_ENCRYPTION_KEY || '').trim() ||
    String(process.env.SESSION_SECRET || '').trim() ||
    'dpmpry-schedule-social-oauth-aes256gcm-v1';
  return crypto.createHash('sha256').update(seed).digest();
}

export function encryptOAuthSecret(plainSecret: string): string {
  const clean = String(plainSecret || '').trim();
  if (!clean) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getOAuthEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${SECRET_ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptOAuthSecret(stored: string | null | undefined): string {
  const raw = String(stored || '').trim();
  if (!raw) return '';
  if (!raw.startsWith(SECRET_ENC_PREFIX)) {
    return raw;
  }
  try {
    const parts = raw.slice(SECRET_ENC_PREFIX.length).split(':');
    if (parts.length !== 3) return '';
    const [ivHex, tagHex, cipherHex] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getOAuthEncryptionKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(cipherHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8').trim();
  } catch {
    return '';
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

function safeEqualHex(a: string, b: string): boolean {
  try {
    const ab = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    if (ab.length === 0 || ab.length !== bb.length) return false;
    return crypto.timingSafeEqual(ab, bb);
  } catch {
    return false;
  }
}

function sanitizeSafeHttpsUrl(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function sanitizeInternalReturnPath(raw: unknown, fallback = '/setting'): string {
  const s = String(raw || '').trim();
  if (!s || !s.startsWith('/') || s.startsWith('//') || s.includes('\\')) {
    return fallback;
  }
  return s.slice(0, 256);
}

export function isSocialOAuthProvider(value: unknown): value is SocialOAuthProvider {
  return value === 'line' || value === 'facebook' || value === 'github' || value === 'google';
}

export function getProviderLabel(provider: SocialOAuthProvider): string {
  return PROVIDER_META[provider].label;
}

export function getUserProviderIdField(provider: SocialOAuthProvider): UserSocialIdField {
  if (provider === 'line') return 'oauth_line_id';
  if (provider === 'facebook') return 'oauth_facebook_id';
  if (provider === 'google') return 'oauth_google_id';
  return 'oauth_github_id';
}

export function getUserLinkedSocialProviders(user: User | null | undefined): Record<SocialOAuthProvider, boolean> {
  return {
    line: Boolean(user?.oauth_line_id && String(user.oauth_line_id).trim()),
    facebook: Boolean(user?.oauth_facebook_id && String(user.oauth_facebook_id).trim()),
    github: Boolean(user?.oauth_github_id && String(user.oauth_github_id).trim()),
    google: Boolean(user?.oauth_google_id && String(user.oauth_google_id).trim()),
  };
}

function getEnvPair(provider: SocialOAuthProvider): { id: string; secret: string } {
  if (provider === 'line') {
    return {
      id: String(process.env.LINE_LOGIN_CHANNEL_ID || '').trim(),
      secret: String(process.env.LINE_LOGIN_CHANNEL_SECRET || '').trim(),
    };
  }
  if (provider === 'facebook') {
    return {
      id: String(process.env.FACEBOOK_CLIENT_ID || '').trim(),
      secret: String(process.env.FACEBOOK_CLIENT_SECRET || '').trim(),
    };
  }
  if (provider === 'google') {
    return {
      id: String(process.env.GOOGLE_OAUTH_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '').trim(),
      secret: String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    };
  }
  return {
    id: String(process.env.GITHUB_CLIENT_ID || '').trim(),
    secret: String(process.env.GITHUB_CLIENT_SECRET || '').trim(),
  };
}

function getSettingKeys(provider: SocialOAuthProvider): {
  enabledKey: keyof SystemSettings;
  clientIdKey: keyof SystemSettings;
  secretEncKey: keyof SystemSettings;
} {
  if (provider === 'line') {
    return {
      enabledKey: 'social_login_line_enabled',
      clientIdKey: 'social_login_line_client_id',
      secretEncKey: 'social_login_line_client_secret_enc',
    };
  }
  if (provider === 'facebook') {
    return {
      enabledKey: 'social_login_facebook_enabled',
      clientIdKey: 'social_login_facebook_client_id',
      secretEncKey: 'social_login_facebook_client_secret_enc',
    };
  }
  if (provider === 'google') {
    return {
      enabledKey: 'social_login_google_enabled',
      clientIdKey: 'social_login_google_client_id',
      secretEncKey: 'social_login_google_client_secret_enc',
    };
  }
  return {
    enabledKey: 'social_login_github_enabled',
    clientIdKey: 'social_login_github_client_id',
    secretEncKey: 'social_login_github_client_secret_enc',
  };
}

function isLocalOrigin(urlStr: string): boolean {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0' || h === '::1' || h === '[::1]';
  } catch {
    return true;
  }
}

export function normalizeCustomCallbackUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalOrigin(s))) {
      throw new Error('Callback URL ต้องขึ้นต้นด้วย https:// (ยกเว้น localhost)');
    }
    const cleanPath = (parsed.pathname || '/auth/callback').replace(/\/+$/, '') || '/auth/callback';
    return `${parsed.origin}${cleanPath}`;
  } catch (err) {
    if (err instanceof Error && err.message.includes('https://')) throw err;
    throw new Error('รูปแบบ Callback URL ไม่ถูกต้อง (ตัวอย่าง: https://schedule.dpmpry.online/auth/callback)');
  }
}

export function getAppBaseUrl(req?: Request): string {
  // Prefer explicit APP_URL (AI Studio preview/shared URL) when configured and non-local
  const envAppUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envAppUrl && !isLocalOrigin(envAppUrl)) {
    return envAppUrl.startsWith('http://')
      ? 'https://' + envAppUrl.slice('http://'.length)
      : envAppUrl;
  }
  let base = resolveDynamicAppBaseUrl(req).replace(/\/+$/, '');
  // OAuth providers require HTTPS for all non-localhost public domains
  if (base.startsWith('http://') && !isLocalOrigin(base)) {
    base = 'https://' + base.slice('http://'.length);
  }
  return base;
}

export function getDetectedOAuthCallbackUrl(req?: Request): string {
  return `${getAppBaseUrl(req)}/auth/callback`;
}

export function getOAuthCallbackUrl(req?: Request): string {
  const sys = store.getSystemSettings();
  const custom = String(sys.social_login_callback_url || '').trim();
  if (custom) {
    try {
      return normalizeCustomCallbackUrl(custom);
    } catch {
      // fall through to auto-detected URL if stored value is malformed
    }
  }
  return getDetectedOAuthCallbackUrl(req);
}

function isTrustedMutationOriginUrl(parsedUrl: URL, req: Request): boolean {
  const reqOrigin = parsedUrl.origin.toLowerCase();
  const reqHost = parsedUrl.host.toLowerCase();
  const allowedOrigins = new Set<string>();

  for (const rawEnv of [process.env.APP_URL, process.env.PUBLIC_URL, process.env.SITE_URL]) {
    const val = String(rawEnv || '').trim();
    if (!val) continue;
    try {
      allowedOrigins.add(new URL(val).origin.toLowerCase());
    } catch {
      // ignore invalid env
    }
  }
  try {
    allowedOrigins.add(new URL(getOAuthCallbackUrl(req)).origin.toLowerCase());
  } catch {
    // ignore
  }

  if (allowedOrigins.has(reqOrigin)) return true;

  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
  const hostHeader = String(req.headers.host || '').trim().toLowerCase();
  if (forwardedHost && reqHost === forwardedHost) return true;
  if (hostHeader && reqHost === hostHeader) return true;

  return Boolean(
    reqHost.endsWith('.cloudworkstations.dev') ||
    reqHost.endsWith('.google.com') ||
    reqHost.endsWith('.googleusercontent.com') ||
    reqHost.endsWith('.aistudio.google') ||
    reqHost.endsWith('.run.app') ||
    reqHost === 'localhost' ||
    reqHost.startsWith('localhost:') ||
    reqHost === '127.0.0.1' ||
    reqHost.startsWith('127.0.0.1:')
  );
}

/**
 * Strict Origin / Referer validation for cookie-authenticated mutations (SameSite=None CSRF defense).
 */
export function isAllowedSameOriginMutation(req: Request): boolean {
  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader.toLowerCase() === 'null') return false;

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') return false;

  if (originHeader) {
    try {
      return isTrustedMutationOriginUrl(new URL(originHeader), req);
    } catch {
      return false;
    }
  }

  const refererHeader = String(req.headers.referer || '').trim();
  if (refererHeader) {
    try {
      return isTrustedMutationOriginUrl(new URL(refererHeader), req);
    } catch {
      return false;
    }
  }

  if (secFetchSite === 'same-origin' || secFetchSite === 'same-site') {
    return true;
  }

  return String(req.headers['x-requested-with'] || '').trim() === 'XMLHttpRequest';
}

export function getProviderCredentials(provider: SocialOAuthProvider): ProviderCredentials {
  const sys = store.getSystemSettings();
  const env = getEnvPair(provider);
  const keys = getSettingKeys(provider);

  const savedClientId = String(sys[keys.clientIdKey] || '').trim();
  const savedSecret = decryptOAuthSecret(String(sys[keys.secretEncKey] || ''));

  const clientId = env.id || savedClientId;
  const clientSecret = env.secret || savedSecret;

  const clientIdSource: 'env' | 'settings' | 'none' = env.id
    ? 'env'
    : savedClientId
      ? 'settings'
      : 'none';
  const secretSource: 'env' | 'settings' | 'none' = env.secret
    ? 'env'
    : savedSecret
      ? 'settings'
      : 'none';

  const enabled = Boolean(sys[keys.enabledKey]);
  const configured = Boolean(clientId && clientSecret);

  return {
    provider,
    clientId,
    clientSecret,
    clientIdSource,
    secretSource,
    enabled,
    configured,
  };
}

export function getEnabledSocialProviders(): Record<SocialOAuthProvider, boolean> {
  const line = getProviderCredentials('line');
  const facebook = getProviderCredentials('facebook');
  const github = getProviderCredentials('github');
  const google = getProviderCredentials('google');
  return {
    line: line.enabled && line.configured,
    facebook: facebook.enabled && facebook.configured,
    github: github.enabled && github.configured,
    google: google.enabled && google.configured,
  };
}

export function getSocialOAuthAdminStatus(req?: Request): SocialOAuthAdminStatus {
  const sys = store.getSystemSettings();
  const users = store.getData().users || [];

  const linkedCounts: Record<SocialOAuthProvider, number> = {
    line: 0,
    facebook: 0,
    github: 0,
    google: 0,
  };
  let totalLinkedUsers = 0;

  for (const u of users) {
    let any = false;
    if (u.oauth_line_id && String(u.oauth_line_id).trim()) {
      linkedCounts.line++;
      any = true;
    }
    if (u.oauth_facebook_id && String(u.oauth_facebook_id).trim()) {
      linkedCounts.facebook++;
      any = true;
    }
    if (u.oauth_github_id && String(u.oauth_github_id).trim()) {
      linkedCounts.github++;
      any = true;
    }
    if (u.oauth_google_id && String(u.oauth_google_id).trim()) {
      linkedCounts.google++;
      any = true;
    }
    if (any) totalLinkedUsers++;
  }

  const detectedCallbackUrl = getDetectedOAuthCallbackUrl(req);
  const callbackUrl = getOAuthCallbackUrl(req);
  const customCallbackUrl = String(sys.social_login_callback_url || '').trim();
  let callbackOriginMismatch = false;
  if (customCallbackUrl) {
    try {
      callbackOriginMismatch =
        new URL(callbackUrl).origin.toLowerCase() !==
        new URL(detectedCallbackUrl).origin.toLowerCase();
    } catch {
      callbackOriginMismatch = false;
    }
  }

  const buildOne = (provider: SocialOAuthProvider): ProviderAdminStatus => {
    const creds = getProviderCredentials(provider);
    const env = getEnvPair(provider);
    const keys = getSettingKeys(provider);
    const meta = PROVIDER_META[provider];
    const savedClientId = String(sys[keys.clientIdKey] || '').trim();
    const hasSavedSecret = Boolean(String(sys[keys.secretEncKey] || '').trim());

    let missingReason = '';
    if (!creds.clientId && !creds.clientSecret) {
      missingReason = `ยังไม่ได้ระบุ ${meta.idLabel} และ ${meta.secretLabel}`;
    } else if (!creds.clientId) {
      missingReason = `ยังไม่ได้ระบุ ${meta.idLabel}`;
    } else if (!creds.clientSecret) {
      missingReason = `ยังไม่ได้ระบุ ${meta.secretLabel}`;
    }

    return {
      provider,
      label: meta.label,
      enabled: creds.enabled,
      configured: creds.configured,
      clientId: savedClientId || (env.id ? env.id : ''),
      clientIdSource: creds.clientIdSource,
      envClientIdPresent: Boolean(env.id),
      envSecretPresent: Boolean(env.secret),
      hasSavedClientId: Boolean(savedClientId),
      hasSavedSecret,
      hasEffectiveSecret: Boolean(creds.clientSecret),
      secretSource: creds.secretSource,
      activeOnLogin: creds.enabled && creds.configured,
      linkedCount: linkedCounts[provider],
      missingReason,
      scopes: meta.scopes,
      docsUrl: meta.docsUrl,
      envHint: meta.envHint,
    };
  };

  const providers: Record<SocialOAuthProvider, ProviderAdminStatus> = {
    line: buildOne('line'),
    facebook: buildOne('facebook'),
    github: buildOne('github'),
    google: buildOne('google'),
  };

  const activeProviders = SOCIAL_OAUTH_PROVIDERS.filter((p) => providers[p].activeOnLogin);

  return {
    callbackUrl,
    detectedCallbackUrl,
    customCallbackUrl,
    callbackOriginMismatch,
    autoRegister: Boolean(sys.social_login_auto_register),
    totalLinkedUsers,
    activeProviders,
    providers,
  };
}

export interface SocialOAuthProviderPatch {
  enabled?: boolean;
  clientId?: string;
  clientSecret?: string;
  clearSecret?: boolean;
}

export interface SocialOAuthSettingsPatch {
  autoRegister?: boolean;
  callbackUrl?: string;
  providers?: Partial<Record<SocialOAuthProvider, SocialOAuthProviderPatch>>;
}

export async function saveSocialOAuthSettings(
  patch: SocialOAuthSettingsPatch,
  req?: Request
): Promise<{ status: SocialOAuthAdminStatus; mysqlSaved: boolean; mysqlError?: string }> {
  const sysPatch: Partial<SystemSettings> = {};

  if (typeof patch.autoRegister === 'boolean') {
    sysPatch.social_login_auto_register = patch.autoRegister;
  }

  if (typeof patch.callbackUrl === 'string') {
    sysPatch.social_login_callback_url = normalizeCustomCallbackUrl(patch.callbackUrl);
  }

  for (const provider of SOCIAL_OAUTH_PROVIDERS) {
    const pPatch = patch.providers?.[provider];
    if (!pPatch) continue;
    const keys = getSettingKeys(provider);

    if (typeof pPatch.enabled === 'boolean') {
      (sysPatch as Record<string, unknown>)[keys.enabledKey] = pPatch.enabled;
    }
    if (typeof pPatch.clientId === 'string') {
      const cleanId = pPatch.clientId.trim().slice(0, 256);
      (sysPatch as Record<string, unknown>)[keys.clientIdKey] = cleanId;
    }
    if (pPatch.clearSecret === true) {
      (sysPatch as Record<string, unknown>)[keys.secretEncKey] = '';
    } else if (typeof pPatch.clientSecret === 'string' && pPatch.clientSecret.trim() !== '') {
      const cleanSecret = pPatch.clientSecret.trim().slice(0, 512);
      (sysPatch as Record<string, unknown>)[keys.secretEncKey] = encryptOAuthSecret(cleanSecret);
    }
  }

  const saveRes = await store.saveSystemSettingsImmediate(sysPatch);
  return {
    status: getSocialOAuthAdminStatus(req),
    mysqlSaved: saveRes.mysqlSaved,
    mysqlError: saveRes.mysqlError,
  };
}

export function createOAuthState(
  provider: SocialOAuthProvider,
  rememberMe: boolean,
  req?: Request,
  options?: {
    mode?: SocialOAuthMode;
    linkUserId?: number;
    returnPath?: string;
  }
): { state: string; nonce: string; redirectUri: string; authorizeUrl: string } {
  const creds = getProviderCredentials(provider);
  const mode: SocialOAuthMode = options?.mode === 'link' ? 'link' : 'login';
  if (mode === 'login' && !creds.enabled) {
    throw new Error(`การเข้าสู่ระบบด้วย ${getProviderLabel(provider)} ถูกปิดใช้งานอยู่`);
  }
  if (!creds.configured) {
    throw new Error(`ยังไม่ได้ตั้งค่า Client ID / Secret สำหรับ ${getProviderLabel(provider)}`);
  }
  if (mode === 'link' && !options?.linkUserId) {
    throw new Error('ไม่พบบัญชีผู้ใช้ที่ต้องการเชื่อมโยง');
  }

  const states = getPendingStatesMap();
  pruneMap(states);

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const idTokenNonce = crypto.randomBytes(16).toString('hex');
  const { codeVerifier, codeChallenge } = createPkcePair();
  const redirectUri = getOAuthCallbackUrl(req);
  const returnPath = sanitizeInternalReturnPath(options?.returnPath, '/setting');

  console.log(`[Social OAuth] Start ${provider} ${mode} · redirect_uri=${redirectUri}`);

  states.set(state, {
    provider,
    mode,
    linkUserId: mode === 'link' ? Number(options?.linkUserId) : undefined,
    returnPath: mode === 'link' ? returnPath : '/login',
    nonceHash: sha256Hex(nonce),
    idTokenNonce,
    codeVerifier,
    rememberMe,
    redirectUri,
    expiresAt: Date.now() + OAUTH_STATE_TTL_MS,
  });

  let authorizeUrl = '';
  if (provider === 'line') {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      state,
      scope: PROVIDER_META.line.scopes,
      nonce: idTokenNonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    authorizeUrl = `https://access.line.me/oauth2/v2.1/authorize?${params.toString()}`;
  } else if (provider === 'facebook') {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      state,
      scope: PROVIDER_META.facebook.scopes,
    });
    authorizeUrl = `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
  } else if (provider === 'google') {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      state,
      scope: PROVIDER_META.google.scopes,
      nonce: idTokenNonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    authorizeUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  } else {
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      state,
      scope: PROVIDER_META.github.scopes,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    authorizeUrl = `https://github.com/login/oauth/authorize?${params.toString()}`;
  }

  return { state, nonce, redirectUri, authorizeUrl };
}

function appendSetCookieHeader(res: Response, cookieStr: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

export function setOAuthNonceCookie(res: Response, nonce: string, isHttps: boolean): void {
  const parts = [
    `${OAUTH_NONCE_COOKIE}=${encodeURIComponent(nonce)}`,
    'Path=/auth/callback',
    'Max-Age=600',
    'HttpOnly',
  ];
  // Unpartitioned SameSite=None; Secure on HTTPS per AI Studio cross-origin iframe spec
  if (isHttps) {
    parts.push('Secure', 'SameSite=None');
  } else {
    parts.push('SameSite=Lax');
  }
  appendSetCookieHeader(res, parts.join('; '));
}

export function clearOAuthNonceCookie(res: Response, isHttps: boolean): void {
  const parts = [
    `${OAUTH_NONCE_COOKIE}=`,
    'Path=/auth/callback',
    'Max-Age=0',
    'HttpOnly',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None');
  } else {
    parts.push('SameSite=Lax');
  }
  appendSetCookieHeader(res, parts.join('; '));
}

export function consumeOAuthState(req: Request, state: string): PendingOAuthState | null {
  const cleanState = String(state || '').trim();
  if (!cleanState) return null;

  const states = getPendingStatesMap();
  const entry = states.get(cleanState);
  states.delete(cleanState); // Strictly single-use

  if (!entry || entry.expiresAt <= Date.now()) {
    return null;
  }

  const cookieNonce = String(req.cookies?.[OAUTH_NONCE_COOKIE] || '').trim();
  if (!cookieNonce) {
    return null;
  }

  if (!safeEqualHex(sha256Hex(cookieNonce), entry.nonceHash)) {
    return null;
  }

  return entry;
}

export function createOAuthHandoff(user: User, provider: SocialOAuthProvider, rememberMe: boolean): string {
  const handoffs = getPendingHandoffsMap();
  pruneMap(handoffs);
  const code = crypto.randomBytes(32).toString('hex');
  handoffs.set(code, {
    userId: user.id,
    provider,
    rememberMe,
    displayName: `${user.first_name} ${user.last_name}`.trim() || user.username,
    email: user.email || '',
    expiresAt: Date.now() + OAUTH_HANDOFF_TTL_MS,
  });
  return code;
}

export function consumeOAuthHandoff(code: string): PendingOAuthHandoff | null {
  const clean = String(code || '').trim();
  if (!clean) return null;
  const handoffs = getPendingHandoffsMap();
  const entry = handoffs.get(clean);
  handoffs.delete(clean); // Strictly single-use
  if (!entry || entry.expiresAt <= Date.now()) {
    return null;
  }
  return entry;
}

function splitDisplayName(fullName: string): { firstName: string; lastName: string } {
  const clean = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!clean) return { firstName: 'ผู้ใช้งาน', lastName: '' };
  const idx = clean.indexOf(' ');
  if (idx === -1) return { firstName: clean, lastName: '' };
  return {
    firstName: clean.slice(0, idx).trim(),
    lastName: clean.slice(idx + 1).trim(),
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const resp = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await resp.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { ok: resp.ok, status: resp.status, data };
}

export async function exchangeCodeForProfile(
  provider: SocialOAuthProvider,
  code: string,
  redirectUri: string,
  expectedIdTokenNonce?: string,
  codeVerifier?: string
): Promise<SocialOAuthProfile> {
  const creds = getProviderCredentials(provider);
  if (!creds.configured) {
    throw new Error(`ยังไม่ได้ตั้งค่าข้อมูลเชื่อมต่อสำหรับ ${getProviderLabel(provider)}`);
  }

  if (provider === 'line') {
    const bodyParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
    });
    if (codeVerifier) {
      bodyParams.set('code_verifier', codeVerifier);
    }
    const tokenRes = await fetchJsonWithTimeout('https://api.line.me/oauth2/v2.1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: bodyParams.toString(),
    });
    const accessToken = String(tokenRes.data.access_token || '').trim();
    if (!tokenRes.ok || !accessToken) {
      console.error('[Social OAuth Token Error] line', {
        status: tokenRes.status,
        error: String(tokenRes.data.error || ''),
        error_description: String(tokenRes.data.error_description || ''),
      });
      throw new Error('ไม่สามารถรับโทเค็นยืนยันตัวตนจาก LINE ได้ กรุณาตรวจสอบ Channel ID/Secret และ Callback URL');
    }

    const profileRes = await fetchJsonWithTimeout('https://api.line.me/v2/profile', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const userId = String(profileRes.data.userId || '').trim();
    if (!profileRes.ok || !userId) {
      throw new Error('ไม่สามารถดึงข้อมูลโปรไฟล์จาก LINE ได้');
    }

    let email = '';
    let emailVerified = false;
    const idToken = String(tokenRes.data.id_token || '').trim();
    if (idToken) {
      try {
        const verifyParams: Record<string, string> = {
          id_token: idToken,
          client_id: creds.clientId,
        };
        if (expectedIdTokenNonce) {
          verifyParams.nonce = expectedIdTokenNonce;
        }
        const verifyRes = await fetchJsonWithTimeout('https://api.line.me/oauth2/v2.1/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(verifyParams).toString(),
        });
        if (verifyRes.ok) {
          const verifiedSub = String(verifyRes.data.sub || '').trim();
          const verifiedEmail = String(verifyRes.data.email || '').trim().toLowerCase();
          if (verifiedSub === userId && verifiedEmail) {
            email = verifiedEmail;
            emailVerified = true;
          }
        }
      } catch {
        // Email scope may be absent or unapproved on LINE Login channel
      }
    }

    const displayName = String(profileRes.data.displayName || '').trim() || 'LINE User';
    const { firstName, lastName } = splitDisplayName(displayName);
    return {
      provider: 'line',
      providerUserId: userId,
      displayName,
      firstName,
      lastName,
      email,
      emailVerified,
      avatarUrl: sanitizeSafeHttpsUrl(profileRes.data.pictureUrl) || '',
    };
  }

  if (provider === 'facebook') {
    const tokenRes = await fetchJsonWithTimeout('https://graph.facebook.com/v21.0/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: redirectUri,
        code,
      }).toString(),
    });
    const accessToken = String(tokenRes.data.access_token || '').trim();
    if (!tokenRes.ok || !accessToken) {
      console.error('[Social OAuth Token Error] facebook', {
        status: tokenRes.status,
        error: tokenRes.data.error || '',
      });
      throw new Error('ไม่สามารถรับโทเค็นยืนยันตัวตนจาก Facebook ได้ กรุณาตรวจสอบ App ID/Secret และ Callback URL');
    }

    const appSecretProof = crypto
      .createHmac('sha256', creds.clientSecret)
      .update(accessToken, 'utf8')
      .digest('hex');

    const meUrl =
      'https://graph.facebook.com/v21.0/me?fields=id,name,first_name,last_name,email,picture.type(large)&appsecret_proof=' +
      encodeURIComponent(appSecretProof);
    const profileRes = await fetchJsonWithTimeout(meUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const fbId = String(profileRes.data.id || '').trim();
    if (!profileRes.ok || !fbId) {
      throw new Error('ไม่สามารถดึงข้อมูลโปรไฟล์จาก Facebook ได้');
    }

    const displayName = String(profileRes.data.name || '').trim() || 'Facebook User';
    const split = splitDisplayName(displayName);
    const firstName = String(profileRes.data.first_name || '').trim() || split.firstName;
    const lastName = String(profileRes.data.last_name || '').trim() || split.lastName;
    const email = String(profileRes.data.email || '').trim().toLowerCase();
    const picObj = profileRes.data.picture as { data?: { url?: string } } | undefined;

    return {
      provider: 'facebook',
      providerUserId: fbId,
      displayName,
      firstName,
      lastName,
      email,
      emailVerified: Boolean(email),
      avatarUrl: sanitizeSafeHttpsUrl(picObj?.data?.url) || '',
    };
  }

  if (provider === 'google') {
    const bodyParams = new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });
    if (codeVerifier) {
      bodyParams.set('code_verifier', codeVerifier);
    }
    const tokenRes = await fetchJsonWithTimeout('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: bodyParams.toString(),
    });
    const accessToken = String(tokenRes.data.access_token || '').trim();
    if (!tokenRes.ok || !accessToken) {
      console.error('[Social OAuth Token Error] google', {
        status: tokenRes.status,
        error: String(tokenRes.data.error || ''),
        error_description: String(tokenRes.data.error_description || ''),
      });
      throw new Error('ไม่สามารถรับโทเค็นยืนยันตัวตนจาก Google ได้ กรุณาตรวจสอบ Client ID/Secret และ Callback URL');
    }

    const profileRes = await fetchJsonWithTimeout('https://www.googleapis.com/oauth2/v3/userinfo', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const googleId = String(profileRes.data.sub || '').trim();
    if (!profileRes.ok || !googleId) {
      throw new Error('ไม่สามารถดึงข้อมูลโปรไฟล์จาก Google ได้');
    }

    const email = String(profileRes.data.email || '').trim().toLowerCase();
    const emailVerified = profileRes.data.email_verified === true;
    const name = String(profileRes.data.name || '').trim() || 'Google User';
    const split = splitDisplayName(name);
    const firstName = String(profileRes.data.given_name || '').trim() || split.firstName;
    const lastName = String(profileRes.data.family_name || '').trim() || split.lastName;

    return {
      provider: 'google',
      providerUserId: googleId,
      displayName: name,
      firstName,
      lastName,
      email,
      emailVerified,
      avatarUrl: sanitizeSafeHttpsUrl(profileRes.data.picture) || '',
    };
  }

  // GitHub
  const ghBodyParams = new URLSearchParams({
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    redirect_uri: redirectUri,
    code,
  });
  if (codeVerifier) {
    ghBodyParams.set('code_verifier', codeVerifier);
  }
  const tokenRes = await fetchJsonWithTimeout('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: ghBodyParams.toString(),
  });
  const accessToken = String(tokenRes.data.access_token || '').trim();
  if (!tokenRes.ok || !accessToken) {
    console.error('[Social OAuth Token Error] github', {
      status: tokenRes.status,
      error: String(tokenRes.data.error || ''),
      error_description: String(tokenRes.data.error_description || ''),
    });
    throw new Error('ไม่สามารถรับโทเค็นยืนยันตัวตนจาก GitHub ได้ กรุณาตรวจสอบ Client ID/Secret และ Callback URL');
  }

  const ghHeaders = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'DDPM-Rayong-Schedule-App',
  };

  const profileRes = await fetchJsonWithTimeout('https://api.github.com/user', {
    method: 'GET',
    headers: ghHeaders,
  });
  const ghId = profileRes.data.id !== undefined ? String(profileRes.data.id).trim() : '';
  if (!profileRes.ok || !ghId) {
    throw new Error('ไม่สามารถดึงข้อมูลโปรไฟล์จาก GitHub ได้');
  }

  let email = String(profileRes.data.email || '').trim().toLowerCase();
  let emailVerified = false;
  try {
    const emailsResp = await fetch('https://api.github.com/user/emails', {
      method: 'GET',
      headers: ghHeaders,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (emailsResp.ok) {
      const emailsList = (await emailsResp.json()) as Array<{
        email?: string;
        primary?: boolean;
        verified?: boolean;
      }>;
      if (Array.isArray(emailsList)) {
        const primaryVerified = emailsList.find((e) => e.primary && e.verified && e.email);
        const anyVerified = emailsList.find((e) => e.verified && e.email);
        const chosen = primaryVerified || anyVerified;
        if (chosen?.email) {
          email = chosen.email.trim().toLowerCase();
          emailVerified = true;
        }
      }
    }
  } catch {
    // Ignore optional email fetch failure
  }

  const loginHandle = String(profileRes.data.login || '').trim();
  const displayName = String(profileRes.data.name || '').trim() || loginHandle || 'GitHub User';
  const { firstName, lastName } = splitDisplayName(displayName);

  return {
    provider: 'github',
    providerUserId: ghId,
    displayName,
    firstName,
    lastName,
    email,
    emailVerified,
    avatarUrl: sanitizeSafeHttpsUrl(profileRes.data.avatar_url) || '',
  };
}

export async function linkOAuthProfileToUser(
  userId: number,
  profile: SocialOAuthProfile
): Promise<{ ok: true; user: User } | { ok: false; message: string }> {
  const data = store.getData();
  const idField = getUserProviderIdField(profile.provider);
  const providerLabel = getProviderLabel(profile.provider);

  const targetUser = data.users.find((u) => Number(u.id) === Number(userId));
  if (!targetUser) {
    return { ok: false, message: 'ไม่พบบัญชีผู้ใช้งานที่ต้องการเชื่อมโยง' };
  }

  const owner = data.users.find(
    (u) => Number(u.id) !== Number(targetUser.id) && String(u[idField] || '').trim() === profile.providerUserId
  );
  if (owner) {
    return {
      ok: false,
      message: `บัญชี ${providerLabel} นี้ถูกเชื่อมโยงกับผู้ใช้ @${owner.username} อยู่แล้ว`,
    };
  }

  targetUser[idField] = profile.providerUserId;
  if (!targetUser.profile_image && !targetUser.avatar) {
    const safeAvatar = sanitizeSafeHttpsUrl(profile.avatarUrl);
    if (safeAvatar) {
      targetUser.avatar = safeAvatar;
    }
  }

  await store.syncUserWrite(targetUser, false);
  store.save();

  const actorName = `${targetUser.first_name} ${targetUser.last_name}`.trim() || targetUser.username;
  store.logAudit(
    targetUser.username,
    actorName,
    'LINK_SOCIAL_ACCOUNT',
    'auth',
    targetUser.id,
    `เชื่อมโยงบัญชี ${providerLabel} ด้วยตนเอง (${profile.displayName || profile.providerUserId})`
  );

  return { ok: true, user: targetUser };
}

export async function findOrLinkOAuthUser(
  profile: SocialOAuthProfile
): Promise<{ ok: true; user: User; created: boolean; linked: boolean } | { ok: false; message: string }> {
  const data = store.getData();
  const idField = getUserProviderIdField(profile.provider);
  const providerLabel = getProviderLabel(profile.provider);

  // 1) Exact linked provider ID match
  let user = data.users.find((u) => String(u[idField] || '').trim() === profile.providerUserId);
  if (user) {
    if (!user.profile_image && !user.avatar) {
      const safeAvatar = sanitizeSafeHttpsUrl(profile.avatarUrl);
      if (safeAvatar) {
        user.avatar = safeAvatar;
        await store.syncUserWrite(user, false);
        store.save();
      }
    }
    return { ok: true, user, created: false, linked: false };
  }

  // 2) Verified email match -> link provider ID to existing staff account
  if (profile.email && profile.emailVerified) {
    const emailLower = profile.email.trim().toLowerCase();
    user = data.users.find((u) => String(u.email || '').trim().toLowerCase() === emailLower);
    if (user) {
      const existingBoundId = String(user[idField] || '').trim();
      if (existingBoundId && existingBoundId !== profile.providerUserId) {
        return {
          ok: false,
          message: `อีเมล ${profile.email} ถูกเชื่อมโยงกับบัญชี ${providerLabel} อื่นอยู่แล้ว กรุณาติดต่อผู้ดูแลระบบ`,
        };
      }
      user[idField] = profile.providerUserId;
      if (!user.profile_image && !user.avatar) {
        const safeAvatar = sanitizeSafeHttpsUrl(profile.avatarUrl);
        if (safeAvatar) user.avatar = safeAvatar;
      }
      await store.syncUserWrite(user, false);
      store.save();
      const actorName = `${user.first_name} ${user.last_name}`.trim() || user.username;
      store.logAudit(
        user.username,
        actorName,
        'LINK_SOCIAL_ACCOUNT',
        'auth',
        user.id,
        `เชื่อมโยงบัญชี ${providerLabel} เข้ากับผู้ใช้งานอัตโนมัติ (ยืนยันจากอีเมล ${profile.email})`
      );
      return { ok: true, user, created: false, linked: true };
    }
  }

  // 3) Auto-register only when admin explicitly enabled it
  const sys = store.getSystemSettings();
  if (!sys.social_login_auto_register) {
    return {
      ok: false,
      message: profile.email
        ? `ไม่พบบัญชีผู้ใช้งานที่เชื่อมโยงกับบัญชี ${providerLabel} หรืออีเมล (${profile.email}) กรุณาเข้าสู่ระบบปกติแล้วเชื่อมโยงบัญชี หรือติดต่อผู้ดูแลระบบ`
        : `ไม่พบบัญชีผู้ใช้งานที่เชื่อมโยงกับบัญชี ${providerLabel} นี้ กรุณาเข้าสู่ระบบปกติแล้วเชื่อมโยงบัญชี หรือติดต่อผู้ดูแลระบบ`,
    };
  }

  const baseHandle = `${profile.provider}_${profile.providerUserId.replace(/[^a-zA-Z0-9]/g, '').slice(-10) || crypto.randomBytes(4).toString('hex')}`.toLowerCase();
  let username = baseHandle;
  let suffix = 1;
  while (data.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    username = `${baseHandle}_${suffix++}`;
  }

  const randomSecret = crypto.randomBytes(32).toString('base64url');
  const passwordHash = await hashPassword(randomSecret);
  const newId = data.nextIds.users++;
  const nowSQL = formatDateTimeSQL(getBangkokNow());

  const newUser: User = {
    id: newId,
    username,
    password: passwordHash,
    first_name: profile.firstName || profile.displayName || providerLabel,
    last_name: profile.lastName || '',
    email: profile.email || '',
    avatar: sanitizeSafeHttpsUrl(profile.avatarUrl),
    profile_image: null,
    role: 'user',
    report_compact_only: false,
    oauth_line_id: profile.provider === 'line' ? profile.providerUserId : null,
    oauth_facebook_id: profile.provider === 'facebook' ? profile.providerUserId : null,
    oauth_github_id: profile.provider === 'github' ? profile.providerUserId : null,
    oauth_google_id: profile.provider === 'google' ? profile.providerUserId : null,
    created_at: nowSQL,
  };

  data.users.push(newUser);
  await store.syncUserWrite(newUser, true);
  store.save();

  const actorName = `${newUser.first_name} ${newUser.last_name}`.trim() || newUser.username;
  store.logAudit(
    newUser.username,
    actorName,
    'AUTO_REGISTER_SOCIAL_USER',
    'user',
    newUser.id,
    `สร้างบัญชีผู้ใช้งานอัตโนมัติ (สิทธิ์ user) ผ่าน ${providerLabel}`
  );

  return { ok: true, user: newUser, created: true, linked: true };
}

export type OAuthCallbackPayload =
  | { type: 'OAUTH_AUTH_HANDOFF'; provider: SocialOAuthProvider; handoff: string }
  | { type: 'OAUTH_AUTH_ERROR'; provider?: SocialOAuthProvider; error: string }
  | { type: 'OAUTH_LINK_SUCCESS'; provider: SocialOAuthProvider; returnPath: string }
  | { type: 'OAUTH_LINK_ERROR'; provider?: SocialOAuthProvider; error: string; returnPath: string };

export function renderOAuthCallbackHtml(payload: OAuthCallbackPayload, req?: Request): string {
  let targetOrigin = getAppBaseUrl(req);
  try {
    targetOrigin = new URL(getOAuthCallbackUrl(req)).origin;
  } catch {
    // keep getAppBaseUrl(req)
  }

  const safePayloadJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeTargetOriginJson = JSON.stringify(targetOrigin).replace(/</g, '\\u003c');
  const isOk = payload.type === 'OAUTH_AUTH_HANDOFF' || payload.type === 'OAUTH_LINK_SUCCESS';
  const isLink = payload.type === 'OAUTH_LINK_SUCCESS' || payload.type === 'OAUTH_LINK_ERROR';
  const providerName = payload.provider ? getProviderLabel(payload.provider) : 'บัญชีภายนอก';

  const fallbackHref = isLink
    ? sanitizeInternalReturnPath(payload.returnPath, '/setting')
    : '/login';
  const fallbackLabel = isLink ? 'กลับไปหน้าตั้งค่า' : 'กลับไปหน้าเข้าสู่ระบบ';

  const titleText = isOk
    ? isLink
      ? `เชื่อมโยง ${providerName} สำเร็จ`
      : 'เข้าสู่ระบบสำเร็จ'
    : isLink
      ? `เชื่อมโยง ${providerName} ไม่สำเร็จ`
      : 'เข้าสู่ระบบไม่สำเร็จ';

  const bodyText = isOk
    ? isLink
      ? `บัญชี ${providerName} ถูกเชื่อมโยงเข้ากับบัญชีของคุณเรียบร้อยแล้ว หน้าต่างนี้จะปิดโดยอัตโนมัติ`
      : `ยืนยันตัวตนด้วย ${providerName} สำเร็จ กำลังเข้าสู่ระบบ...`
    : String(payload.error || 'เกิดข้อผิดพลาดในการยืนยันตัวตน');

  const escapeHtml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(titleText)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Anuphan:wght@400;500;600;700&display=swap" rel="stylesheet">
<script>
try {
  if (localStorage.getItem('appTheme') === 'dark') document.documentElement.classList.add('dark');
} catch(e){}
</script>
<style>
:root{--bg:#fafafa;--card:#ffffff;--border:#e4e4e7;--fg:#0a0a0a;--muted:#52525b;--btn-bg:#0a0a0a;--btn-fg:#ffffff;--ok-bg:#dcfce7;--ok-fg:#15803d;--err-bg:#fee2e2;--err-fg:#b91c1c}
html.dark{--bg:#09090b;--card:#111114;--border:#27272a;--fg:#f4f4f5;--muted:#a1a1aa;--btn-bg:#f4f4f5;--btn-fg:#09090b;--ok-bg:#052e16;--ok-fg:#4ade80;--err-bg:#450a0a;--err-fg:#f87171}
@media (prefers-color-scheme:dark){html:not(.light){--bg:#09090b;--card:#111114;--border:#27272a;--fg:#f4f4f5;--muted:#a1a1aa;--btn-bg:#f4f4f5;--btn-fg:#09090b;--ok-bg:#052e16;--ok-fg:#4ade80;--err-bg:#450a0a;--err-fg:#f87171}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);color:var(--fg);font-family:'Anuphan',-apple-system,BlinkMacSystemFont,system-ui,sans-serif;padding:24px;text-align:center;-webkit-font-smoothing:antialiased}
.card{max-width:400px;width:100%;background:var(--card);border:1px solid var(--border);border-radius:16px;padding:30px 24px;box-shadow:0 8px 30px rgba(0,0,0,0.06)}
.icon{width:52px;height:52px;border-radius:50%;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;background:${isOk ? 'var(--ok-bg)' : 'var(--err-bg)'};color:${isOk ? 'var(--ok-fg)' : 'var(--err-fg)'}}
.icon svg{width:26px;height:26px}
h1{margin:0 0 8px;font-size:18px;font-weight:700;letter-spacing:-0.01em}
p{margin:0 0 20px;font-size:13.5px;color:var(--muted);line-height:1.6}
.actions{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 18px;border-radius:10px;border:1px solid var(--btn-bg);background:var(--btn-bg);color:var(--btn-fg);font:inherit;font-size:13.5px;font-weight:600;cursor:pointer;text-decoration:none;transition:opacity .15s}
.btn:hover{opacity:.88}
.btn-ghost{background:transparent;color:var(--fg);border-color:var(--border)}
</style>
</head>
<body>
<main class="card" role="${isOk ? 'status' : 'alert'}">
  <div class="icon" aria-hidden="true">
    ${isOk
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'}
  </div>
  <h1>${escapeHtml(titleText)}</h1>
  <p>${escapeHtml(bodyText)}</p>
  <div class="actions">
    <button type="button" class="btn" id="closeBtn" onclick="window.close()">ปิดหน้าต่างนี้</button>
    <a href="${escapeHtml(fallbackHref)}" class="btn btn-ghost" id="fallbackLink">${escapeHtml(fallbackLabel)}</a>
  </div>
</main>
<script>
(function(){
  var payload = ${safePayloadJson};
  var targetOrigin = ${safeTargetOriginJson};
  var isOk = ${isOk ? 'true' : 'false'};
  var fallbackHref = ${JSON.stringify(fallbackHref).replace(/</g, '\\u003c')};
  var CHANNEL_NAME = 'dpmpry_oauth_channel';
  var EVENT_KEY = 'dpmpry_oauth_event';
  var ACK_KEY = 'dpmpry_oauth_ack';

  function finishAndClose() {
    var msgEl = document.querySelector('main p');
    if (msgEl && isOk) {
      msgEl.textContent = 'ส่งข้อมูลกลับไปยังหน้าต่างหลักเรียบร้อยแล้ว สามารถปิดหน้าต่างนี้ได้';
    }
    var closeDelay = isOk ? 140 : 320;
    if (isOk) {
      setTimeout(function(){ try { window.close(); } catch(e){} }, closeDelay);
    }
  }

  function runSameTabFallback() {
    try {
      if (payload.type === 'OAUTH_AUTH_HANDOFF' && payload.handoff) {
        var form = document.createElement('form');
        form.method = 'POST';
        form.action = '/auth/social/complete-form';
        var inp = document.createElement('input');
        inp.type = 'hidden';
        inp.name = 'handoff';
        inp.value = payload.handoff;
        form.appendChild(inp);
        document.body.appendChild(form);
        form.submit();
        return;
      }
      if (payload.type === 'OAUTH_LINK_SUCCESS') {
        setTimeout(function(){ window.location.href = fallbackHref; }, 500);
      }
    } catch (e) {}
  }

  // 1) Fast path: window.opener is intact
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, targetOrigin);
      finishAndClose();
      return;
    }
  } catch (e) {}

  // 2) COOP-safe path (Google/GitHub/Facebook/LINE often sever window.opener):
  //    Deliver via BroadcastChannel + localStorage and wait for ACK from the main tab.
  var ackId = 'ack_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
  var wrapped = Object.assign({}, payload, { _ackId: ackId, _ts: Date.now() });
  var acked = false;
  var bc = null;
  var fallbackTimer = null;

  function cleanup() {
    if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
    try { window.removeEventListener('storage', onStorage); } catch (e) {}
    try { if (bc) bc.close(); } catch (e) {}
    try {
      var cur = localStorage.getItem(EVENT_KEY);
      if (cur && cur.indexOf(ackId) !== -1) localStorage.removeItem(EVENT_KEY);
      var curAck = localStorage.getItem(ACK_KEY);
      if (curAck === ackId) localStorage.removeItem(ACK_KEY);
    } catch (e) {}
  }

  function handleAck() {
    if (acked) return;
    acked = true;
    cleanup();
    finishAndClose();
  }

  function onStorage(ev) {
    if (ev && ev.key === ACK_KEY && ev.newValue === ackId) {
      handleAck();
    }
  }

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = function(ev) {
        var d = ev && ev.data;
        if (d && d.type === 'OAUTH_CALLBACK_ACK' && d._ackId === ackId) {
          handleAck();
        }
      };
      bc.postMessage(wrapped);
    }
  } catch (e) {}

  try {
    window.addEventListener('storage', onStorage);
    localStorage.setItem(EVENT_KEY, JSON.stringify(wrapped));
    if (localStorage.getItem(ACK_KEY) === ackId) {
      handleAck();
      return;
    }
  } catch (e) {}

  fallbackTimer = setTimeout(function() {
    if (acked) return;
    cleanup();
    // 3) True same-tab fallback (e.g. mobile or opener tab was closed)
    runSameTabFallback();
  }, 900);
})();
</script>
</body>
</html>`;
}
