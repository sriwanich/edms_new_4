import https from 'https';
import fs from 'fs';
import path from 'path';
import { store } from '../db/store.ts';

interface TokenResult {
  token: string | null;
  error?: string;
  errorDescription?: string;
  credKey?: string;
}

export interface DriveFileItem {
  id: string;
  name: string;
  size: number;
  createdTime: string;
  modifiedTime?: string;
  mimeType: string;
  parents?: string[];
  description?: string;
}

export interface DriveConnectionDiagnostic {
  ok: boolean;
  needsReauth: boolean;
  missingCredentials: boolean;
  message: string;
  userEmail?: string;
  userName?: string;
  quotaUsed?: number;
  quotaLimit?: number;
  currentScopes?: string[];
  missingScopes?: string[];
  hasDedicatedDriveToken: boolean;
  folderId?: string;
  folderName?: string;
}

export interface GoogleDriveConfigStatus {
  configured: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  hasRefreshToken: boolean;
  hasDedicatedDriveToken: boolean;
  tokenMode: 'dedicated' | 'shared' | 'none';
  folderId: string;
  folderName: string;
  autoUploadDrive: boolean;
  driveRetentionCount: number;
  liveOk: boolean | null;
  needsReauth: boolean;
  userEmail: string;
  userName: string;
  quotaUsed: number | null;
  quotaLimit: number | null;
  driveFilesCount: number | null;
  lastCheckedAt: string | null;
  lastUploadAt: string | null;
  lastArchiveName: string | null;
  lastError: string;
}

interface DriveHealthSnapshot {
  credKey: string;
  ok: boolean;
  needsReauth: boolean;
  userEmail?: string;
  userName?: string;
  quotaUsed?: number;
  quotaLimit?: number;
  folderId?: string;
  folderName?: string;
  filesCount?: number;
  checkedAt: string;
  message?: string;
}

const DEFAULT_BACKUP_FOLDER_NAME = 'DPMPRY_Schedule_Backups';

const DRIVE_FULL_SCOPE = 'https://www.googleapis.com/auth/drive';
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

let cachedToken: { value: string; expiresAt: number; credKey: string } | null = null;
let cachedFolder: { credKey: string; configuredId: string; folderId: string; folderName: string } | null = null;
let lastDriveHealth: DriveHealthSnapshot | null = null;
let lastDriveOAuthError: { code: string; description: string; credKey: string; failedAt: number } | null = null;
let inFlightFolderEnsure: Promise<{ folderId?: string; folderName?: string; error?: string }> | null = null;

export interface DriveUploadResult {
  ok: boolean;
  fileId?: string;
  fileName?: string;
  size?: number;
  folderId?: string;
  folderName?: string;
  alreadyExists?: boolean;
  needsReauth?: boolean;
  error?: string;
}

const inFlightDriveUploads = new Map<string, Promise<DriveUploadResult>>();

export function clearGoogleDriveCaches(): void {
  cachedToken = null;
  cachedFolder = null;
  lastDriveHealth = null;
  lastDriveOAuthError = null;
}

export function isValidDriveId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{8,128}$/.test(String(id || '').trim());
}

function getOAuthCredentials() {
  const eff = store.getEffectiveEnvConfig();
  return {
    clientId: eff.googleClientId,
    clientSecret: eff.googleClientSecret,
    refreshToken: eff.googleDriveRefreshToken,
    hasDedicatedDriveToken: eff.googleDriveHasDedicatedToken,
    folderId: eff.googleDriveFolderId,
  };
}

function getCurrentDriveHealthKey(): string {
  const { clientId, clientSecret, refreshToken, folderId } = getOAuthCredentials();
  return `${clientId}|${clientSecret}|${refreshToken}|${folderId}`;
}

function recordDriveHealth(patch: Omit<DriveHealthSnapshot, 'credKey' | 'checkedAt'>): void {
  const key = getCurrentDriveHealthKey();
  const prev = lastDriveHealth && lastDriveHealth.credKey === key ? lastDriveHealth : null;
  lastDriveHealth = {
    credKey: key,
    ok: patch.ok,
    needsReauth: patch.needsReauth,
    userEmail: patch.userEmail !== undefined ? patch.userEmail : prev?.userEmail,
    userName: patch.userName !== undefined ? patch.userName : prev?.userName,
    quotaUsed: patch.quotaUsed !== undefined ? patch.quotaUsed : prev?.quotaUsed,
    quotaLimit: patch.quotaLimit !== undefined ? patch.quotaLimit : prev?.quotaLimit,
    folderId: patch.folderId !== undefined ? patch.folderId : prev?.folderId,
    folderName: patch.folderName !== undefined ? patch.folderName : prev?.folderName,
    filesCount: patch.filesCount !== undefined ? patch.filesCount : prev?.filesCount,
    checkedAt: new Date().toISOString(),
    message: patch.message,
  };
}

export function getGoogleDriveConfigStatus(): GoogleDriveConfigStatus {
  const creds = getOAuthCredentials();
  const bk = store.getBackupSettings();
  const hasClientId = Boolean(creds.clientId);
  const hasClientSecret = Boolean(creds.clientSecret);
  const hasRefreshToken = Boolean(creds.refreshToken);
  const configured = hasClientId && hasClientSecret && hasRefreshToken;
  const tokenMode: 'dedicated' | 'shared' | 'none' = !hasRefreshToken
    ? 'none'
    : creds.hasDedicatedDriveToken
      ? 'dedicated'
      : 'shared';

  const currentKey = getCurrentDriveHealthKey();
  const live = configured && lastDriveHealth && lastDriveHealth.credKey === currentKey ? lastDriveHealth : null;
  const matchedCachedFolder =
    cachedFolder && cachedFolder.configuredId === String(creds.folderId || '').trim() ? cachedFolder : null;

  const logs = store.getBackupLogs(25);
  const lastDriveLog = logs.find(
    (l) => l.status === 'success' && /google drive/i.test(String(l.detail || ''))
  );

  return {
    configured,
    hasClientId,
    hasClientSecret,
    hasRefreshToken,
    hasDedicatedDriveToken: Boolean(creds.hasDedicatedDriveToken),
    tokenMode,
    folderId: String(live?.folderId || matchedCachedFolder?.folderId || creds.folderId || '').trim(),
    folderName: String(
      live?.folderName ||
        matchedCachedFolder?.folderName ||
        (creds.folderId ? 'โฟลเดอร์ที่กำหนดเอง' : DEFAULT_BACKUP_FOLDER_NAME)
    ).trim(),
    autoUploadDrive: Boolean(bk.auto_upload_drive),
    driveRetentionCount: Number(bk.drive_retention_count ?? 7),
    liveOk: live ? live.ok : null,
    needsReauth: live ? live.needsReauth : false,
    userEmail: String(live?.userEmail || '').trim(),
    userName: String(live?.userName || '').trim(),
    quotaUsed: typeof live?.quotaUsed === 'number' ? live.quotaUsed : null,
    quotaLimit: typeof live?.quotaLimit === 'number' ? live.quotaLimit : null,
    driveFilesCount: typeof live?.filesCount === 'number' ? live.filesCount : null,
    lastCheckedAt: live ? live.checkedAt : null,
    lastUploadAt: lastDriveLog ? lastDriveLog.created_at : null,
    lastArchiveName: lastDriveLog ? lastDriveLog.archive_name : null,
    lastError: live && !live.ok ? String(live.message || '').trim() : '',
  };
}

function isAllowedGoogleHost(hostname: string): boolean {
  const host = String(hostname || '').toLowerCase();
  return (
    host === 'www.googleapis.com' ||
    host === 'googleapis.com' ||
    host.endsWith('.googleapis.com') ||
    host.endsWith('.googleusercontent.com') ||
    host === 'drive.google.com' ||
    host === 'docs.google.com'
  );
}

function validateGoogleHttpsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (!isAllowedGoogleHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseGoogleApiError(status: number, data: any, rawBody = ''): {
  message: string;
  reason: string;
  needsReauth: boolean;
} {
  const apiMsg = String(data?.error?.message || data?.error_description || '').trim();
  const reason = String(
    data?.error?.errors?.[0]?.reason ||
      data?.error?.details?.[0]?.reason ||
      data?.error?.status ||
      data?.error ||
      ''
  ).trim();
  const combined = `${reason} ${apiMsg} ${rawBody}`.toLowerCase();
  const needsReauth =
    status === 401 ||
    (status === 403 &&
      (combined.includes('insufficient') ||
        combined.includes('scope') ||
        combined.includes('permission') ||
        combined.includes('access_token_scope_insufficient'))) ||
    combined.includes('invalid_grant');

  return {
    message: apiMsg || rawBody.slice(0, 240) || `HTTP ${status}`,
    reason,
    needsReauth,
  };
}

async function httpsJsonRequest(options: {
  hostname: string;
  path: string;
  method?: string;
  token?: string;
  headers?: Record<string, string | number>;
  body?: string;
  timeoutMs?: number;
}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; data: any; raw: string }> {
  return new Promise((resolve) => {
    const reqHeaders: Record<string, string | number> = {
      ...(options.headers || {}),
    };
    if (options.token) {
      reqHeaders.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      reqHeaders['Content-Length'] = Buffer.byteLength(options.body);
    }

    const req = https.request(
      {
        hostname: options.hostname,
        path: options.path,
        method: options.method || 'GET',
        headers: reqHeaders,
      },
      (resp) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const maxBytes = 2 * 1024 * 1024;
        resp.on('data', (c) => {
          if (totalBytes < maxBytes) {
            const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
            const slice = totalBytes + buf.length > maxBytes ? buf.subarray(0, maxBytes - totalBytes) : buf;
            chunks.push(slice);
            totalBytes += slice.length;
          }
        });
        resp.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed: any = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            // ignore non-json
          }
          resolve({
            status: resp.statusCode || 0,
            headers: resp.headers,
            data: parsed,
            raw,
          });
        });
      }
    );

    req.on('error', (err) => {
      resolve({
        status: 0,
        headers: {},
        data: { error: { message: err.message } },
        raw: err.message,
      });
    });
    req.setTimeout(options.timeoutMs || 20000, () => {
      req.destroy(new Error('Google Drive API request timed out'));
    });
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

async function getAccessTokenScopes(accessToken: string): Promise<string[]> {
  try {
    const qs = new URLSearchParams({ access_token: accessToken }).toString();
    const res = await httpsJsonRequest({
      hostname: 'oauth2.googleapis.com',
      path: `/tokeninfo?${qs}`,
      method: 'GET',
      timeoutMs: 10000,
    });
    if (res.status >= 200 && res.status < 300 && typeof res.data?.scope === 'string') {
      return res.data.scope
        .split(/\s+/)
        .map((s: string) => s.trim())
        .filter(Boolean);
    }
  } catch {
    // ignore
  }
  return [];
}

function analyzeDriveScopes(scopes: string[]): {
  hasAnyDriveScope: boolean;
  hasWriteDriveScope: boolean;
  missingScopes: string[];
} {
  const set = new Set(scopes);
  const hasWriteDriveScope =
    set.has(DRIVE_FULL_SCOPE) || set.has(DRIVE_FILE_SCOPE) || set.has(DRIVE_APPDATA_SCOPE);
  const hasAnyDriveScope = hasWriteDriveScope || set.has(DRIVE_READONLY_SCOPE);
  const missingScopes = hasWriteDriveScope ? [] : [DRIVE_FULL_SCOPE];
  return { hasAnyDriveScope, hasWriteDriveScope, missingScopes };
}

async function getDriveAccessToken(forceRefresh = false): Promise<TokenResult> {
  const { clientId, clientSecret, refreshToken } = getOAuthCredentials();
  if (!clientId || !clientSecret || !refreshToken) {
    return {
      token: null,
      error: 'missing_credentials',
      errorDescription: 'ยังไม่ได้ตั้งค่า Google OAuth Client ID, Client Secret หรือ Refresh Token',
    };
  }

  const credKey = `${clientId}:${refreshToken.slice(-8)}:${refreshToken.length}`;
  if (!forceRefresh && cachedToken && cachedToken.credKey === credKey && Date.now() < cachedToken.expiresAt) {
    return { token: cachedToken.value, credKey };
  }

  if (lastDriveOAuthError && lastDriveOAuthError.credKey !== credKey) {
    lastDriveOAuthError = null;
  }

  if (
    !forceRefresh &&
    lastDriveOAuthError &&
    (lastDriveOAuthError.code === 'invalid_grant' || lastDriveOAuthError.code === 'invalid_client')
  ) {
    return {
      token: null,
      credKey,
      error: lastDriveOAuthError.code,
      errorDescription: lastDriveOAuthError.description,
    };
  }

  const postData = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  }).toString();

  const res = await httpsJsonRequest({
    hostname: 'oauth2.googleapis.com',
    path: '/token',
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: postData,
    timeoutMs: 15000,
  });

  if (res.status >= 200 && res.status < 300 && res.data?.access_token) {
    const expiresSec = Number(res.data.expires_in) || 3500;
    cachedToken = {
      value: String(res.data.access_token),
      expiresAt: Date.now() + Math.max(60, expiresSec - 90) * 1000,
      credKey,
    };
    lastDriveOAuthError = null;
    if (res.data?.refresh_token && String(res.data.refresh_token).trim() !== refreshToken) {
      const nextRt = String(res.data.refresh_token).trim();
      const creds = getOAuthCredentials();
      await store.saveSystemSettingsImmediate(
        creds.hasDedicatedDriveToken
          ? { google_drive_refresh_token: nextRt }
          : {
              google_refresh_token: nextRt,
              google_drive_refresh_token: nextRt,
              google_token_issued_at: new Date().toISOString(),
            }
      );
    }
    return { token: cachedToken.value, credKey };
  }

  cachedToken = null;
  const errCode = String(res.data?.error || 'token_error');
  const errDesc = String(res.data?.error_description || res.raw || `HTTP ${res.status}`);
  const detailedDesc =
    errCode === 'invalid_grant'
      ? 'Refresh Token หมดอายุหรือถูกเพิกถอนสิทธิ์ (invalid_grant) กรุณาสร้างหรือต่ออายุ Refresh Token ใหม่'
      : errDesc;
  lastDriveOAuthError = {
    code: errCode,
    description: detailedDesc,
    credKey,
    failedAt: Date.now(),
  };
  return {
    token: null,
    credKey,
    error: errCode,
    errorDescription: detailedDesc,
  };
}

export async function refreshGoogleDriveAccessToken(forceRefresh = true): Promise<{
  ok: boolean;
  error?: string;
}> {
  const res = await getDriveAccessToken(forceRefresh);
  return {
    ok: Boolean(res.token),
    error: res.error,
  };
}

async function ensureDriveBackupFolder(
  accessToken: string,
  credKey: string,
  createIfMissing: boolean
): Promise<{ folderId?: string; folderName?: string; error?: string }> {
  const { folderId: configuredId } = getOAuthCredentials();
  const cleanConfigured = String(configuredId || '').trim();

  if (
    cachedFolder &&
    cachedFolder.credKey === credKey &&
    cachedFolder.configuredId === cleanConfigured &&
    cachedFolder.folderId
  ) {
    return { folderId: cachedFolder.folderId, folderName: cachedFolder.folderName };
  }

  if (createIfMissing && inFlightFolderEnsure) {
    return inFlightFolderEnsure;
  }

  const run = (async (): Promise<{ folderId?: string; folderName?: string; error?: string }> => {
    if (cleanConfigured) {
      if (!isValidDriveId(cleanConfigured)) {
        return { error: 'รูปแบบ Google Drive Folder ID ไม่ถูกต้อง' };
      }
      const checkParams = new URLSearchParams({
        fields: 'id,name,mimeType,trashed',
        supportsAllDrives: 'true',
      }).toString();
      const checkRes = await httpsJsonRequest({
        hostname: 'www.googleapis.com',
        path: `/drive/v3/files/${encodeURIComponent(cleanConfigured)}?${checkParams}`,
        method: 'GET',
        token: accessToken,
      });
      if (
        checkRes.status >= 200 &&
        checkRes.status < 300 &&
        checkRes.data?.id &&
        !checkRes.data?.trashed &&
        checkRes.data?.mimeType === 'application/vnd.google-apps.folder'
      ) {
        cachedFolder = {
          credKey,
          configuredId: cleanConfigured,
          folderId: String(checkRes.data.id),
          folderName: String(checkRes.data.name || cleanConfigured),
        };
        return { folderId: cachedFolder.folderId, folderName: cachedFolder.folderName };
      }
      return {
        error:
          checkRes.data?.error?.message ||
          'ไม่พบโฟลเดอร์ Google Drive ตาม Folder ID ที่ระบุ หรือ Token ไม่มีสิทธิ์เข้าถึงโฟลเดอร์นี้',
      };
    }

    // Search for default backup folder
    const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${DEFAULT_BACKUP_FOLDER_NAME}' and trashed = false`;
    const searchParams = new URLSearchParams({
      q,
      fields: 'files(id,name)',
      pageSize: '5',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    }).toString();

    const searchRes = await httpsJsonRequest({
      hostname: 'www.googleapis.com',
      path: `/drive/v3/files?${searchParams}`,
      method: 'GET',
      token: accessToken,
    });

    if (searchRes.status >= 200 && searchRes.status < 300 && Array.isArray(searchRes.data?.files) && searchRes.data.files[0]?.id) {
      const f = searchRes.data.files[0];
      cachedFolder = {
        credKey,
        configuredId: '',
        folderId: String(f.id),
        folderName: String(f.name || DEFAULT_BACKUP_FOLDER_NAME),
      };
      return { folderId: cachedFolder.folderId, folderName: cachedFolder.folderName };
    }

    if (!createIfMissing) {
      return {};
    }

    const createRes = await httpsJsonRequest({
      hostname: 'www.googleapis.com',
      path: '/drive/v3/files?fields=id,name',
      method: 'POST',
      token: accessToken,
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        name: DEFAULT_BACKUP_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
        description: 'DPMPRY Schedule System Automated & Manual .tar Backups',
      }),
    });

    if (createRes.status >= 200 && createRes.status < 300 && createRes.data?.id) {
      cachedFolder = {
        credKey,
        configuredId: '',
        folderId: String(createRes.data.id),
        folderName: String(createRes.data.name || DEFAULT_BACKUP_FOLDER_NAME),
      };
      return { folderId: cachedFolder.folderId, folderName: cachedFolder.folderName };
    }

    return {};
  })();

  if (createIfMissing) {
    inFlightFolderEnsure = run;
    try {
      return await run;
    } finally {
      if (inFlightFolderEnsure === run) {
        inFlightFolderEnsure = null;
      }
    }
  }
  return run;
}

export async function testGoogleDriveApiConnection(): Promise<DriveConnectionDiagnostic> {
  const { hasDedicatedDriveToken, folderId } = getOAuthCredentials();
  const tokenRes = await getDriveAccessToken(false);
  if (!tokenRes.token) {
    const missingCredentials = tokenRes.error === 'missing_credentials';
    const message = missingCredentials
      ? 'ยังไม่ได้ตั้งค่า Google OAuth Client ID, Client Secret หรือ Refresh Token'
      : `ไม่สามารถขอ Access Token ได้ (${tokenRes.error}: ${tokenRes.errorDescription})`;
    recordDriveHealth({
      ok: false,
      needsReauth: !missingCredentials,
      message,
    });
    return {
      ok: false,
      needsReauth: !missingCredentials,
      missingCredentials,
      hasDedicatedDriveToken,
      message,
    };
  }

  let activeToken = tokenRes.token;
  let aboutRes = await httpsJsonRequest({
    hostname: 'www.googleapis.com',
    path: '/drive/v3/about?fields=user,storageQuota',
    method: 'GET',
    token: activeToken,
  });

  if (aboutRes.status === 401) {
    const refreshed = await getDriveAccessToken(true);
    if (refreshed.token) {
      activeToken = refreshed.token;
      aboutRes = await httpsJsonRequest({
        hostname: 'www.googleapis.com',
        path: '/drive/v3/about?fields=user,storageQuota',
        method: 'GET',
        token: activeToken,
      });
    }
  }

  const currentScopes = await getAccessTokenScopes(activeToken);
  const scopeCheck = analyzeDriveScopes(currentScopes);

  if (aboutRes.status >= 200 && aboutRes.status < 300) {
    const userName = String(aboutRes.data?.user?.displayName || '').trim();
    const userEmail = String(aboutRes.data?.user?.emailAddress || '').trim();
    const quotaUsed = Number(aboutRes.data?.storageQuota?.usage || 0);
    const quotaLimit = Number(aboutRes.data?.storageQuota?.limit || 0);
    const folderInfo = await ensureDriveBackupFolder(activeToken, tokenRes.credKey || '', false);

    if (currentScopes.length > 0 && !scopeCheck.hasWriteDriveScope) {
      const msg = `เชื่อมต่อบัญชี (${userEmail || userName}) ได้ แต่ Token มีสิทธิ์อ่านอย่างเดียว (drive.readonly) ไม่สามารถอัปโหลด/ลบไฟล์สำรองได้`;
      recordDriveHealth({
        ok: false,
        needsReauth: true,
        userName,
        userEmail,
        quotaUsed,
        quotaLimit,
        message: msg,
      });
      return {
        ok: false,
        needsReauth: true,
        missingCredentials: false,
        hasDedicatedDriveToken,
        userName,
        userEmail,
        quotaUsed,
        quotaLimit,
        currentScopes,
        missingScopes: [DRIVE_FULL_SCOPE],
        message: msg,
      };
    }

    if (folderId && folderInfo.error) {
      const msg = `เชื่อมต่อ Google Drive (${userEmail || userName}) สำเร็จ แต่${folderInfo.error}`;
      recordDriveHealth({
        ok: false,
        needsReauth: false,
        userName,
        userEmail,
        quotaUsed,
        quotaLimit,
        folderId,
        message: msg,
      });
      return {
        ok: false,
        needsReauth: false,
        missingCredentials: false,
        hasDedicatedDriveToken,
        userName,
        userEmail,
        quotaUsed,
        quotaLimit,
        currentScopes,
        folderId,
        message: msg,
      };
    }

    const resolvedFolderId = folderInfo.folderId || folderId || undefined;
    const resolvedFolderName = folderInfo.folderName || (folderId ? undefined : DEFAULT_BACKUP_FOLDER_NAME);
    recordDriveHealth({
      ok: true,
      needsReauth: false,
      userName,
      userEmail,
      quotaUsed,
      quotaLimit,
      folderId: resolvedFolderId,
      folderName: resolvedFolderName,
      message: '',
    });
    return {
      ok: true,
      needsReauth: false,
      missingCredentials: false,
      hasDedicatedDriveToken,
      userName,
      userEmail,
      quotaUsed,
      quotaLimit,
      currentScopes,
      folderId: resolvedFolderId,
      folderName: resolvedFolderName,
      message: `เชื่อมต่อ Google Drive สำเร็จ (${userEmail || userName || 'Google Drive API'})`,
    };
  }

  const parsedErr = parseGoogleApiError(aboutRes.status, aboutRes.data, aboutRes.raw);
  const isScopeIssue = parsedErr.needsReauth || (currentScopes.length > 0 && !scopeCheck.hasAnyDriveScope);
  const errMsg = isScopeIssue
    ? `Token ปัจจุบันยังไม่มีสิทธิ์ Google Drive (${currentScopes.length ? `สิทธิ์ที่มี: ${currentScopes.join(', ')}` : parsedErr.message}) — กรุณาออก Refresh Token ใหม่โดยเพิ่ม Scope https://www.googleapis.com/auth/drive`
    : `Google Drive API ตอบกลับผิดพลาด: ${parsedErr.message}`;
  recordDriveHealth({
    ok: false,
    needsReauth: isScopeIssue,
    message: errMsg,
  });

  return {
    ok: false,
    needsReauth: isScopeIssue,
    missingCredentials: false,
    hasDedicatedDriveToken,
    currentScopes,
    missingScopes: scopeCheck.missingScopes,
    message: errMsg,
  };
}

export async function listGoogleDriveBackups(): Promise<{
  ok: boolean;
  files: DriveFileItem[];
  error?: string;
  needsReauth?: boolean;
  currentScopes?: string[];
  folderId?: string;
  folderName?: string;
}> {
  const tokenRes = await getDriveAccessToken(false);
  if (!tokenRes.token) {
    return {
      ok: false,
      files: [],
      needsReauth: tokenRes.error !== 'missing_credentials',
      error: tokenRes.errorDescription || 'Missing Google Drive token',
    };
  }

  let activeToken = tokenRes.token;
  const { folderId } = getOAuthCredentials();
  const cleanFolderId = String(folderId || '').trim();
  if (cleanFolderId && !isValidDriveId(cleanFolderId)) {
    return { ok: false, files: [], error: 'รูปแบบ Google Drive Folder ID ไม่ถูกต้อง' };
  }

  const queryParts = ["(name contains '.tar' or name contains '.tgz')", 'trashed = false'];
  if (cleanFolderId) {
    queryParts.push(`'${cleanFolderId}' in parents`);
  }

  const params = new URLSearchParams({
    q: queryParts.join(' and '),
    fields: 'files(id,name,size,createdTime,modifiedTime,mimeType,parents,description)',
    orderBy: 'createdTime desc',
    pageSize: '100',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  }).toString();

  let res = await httpsJsonRequest({
    hostname: 'www.googleapis.com',
    path: `/drive/v3/files?${params}`,
    method: 'GET',
    token: activeToken,
  });

  if (res.status === 401) {
    const refreshed = await getDriveAccessToken(true);
    if (refreshed.token) {
      activeToken = refreshed.token;
      res = await httpsJsonRequest({
        hostname: 'www.googleapis.com',
        path: `/drive/v3/files?${params}`,
        method: 'GET',
        token: activeToken,
      });
    }
  }

  if (res.status >= 200 && res.status < 300 && Array.isArray(res.data?.files)) {
    const files: DriveFileItem[] = res.data.files
      .filter((f: any) => /\.(tar|tar\.gz|tgz)$/i.test(String(f?.name || '')))
      .map((f: any) => ({
        id: String(f.id || ''),
        name: String(f.name || ''),
        size: Number(f.size || 0),
        createdTime: String(f.createdTime || ''),
        modifiedTime: String(f.modifiedTime || ''),
        mimeType: String(f.mimeType || 'application/x-tar'),
        parents: Array.isArray(f.parents) ? f.parents.map(String) : undefined,
        description: f.description ? String(f.description) : undefined,
      }));
    const folderInfo = await ensureDriveBackupFolder(activeToken, tokenRes.credKey || '', false);
    recordDriveHealth({
      ok: true,
      needsReauth: false,
      folderId: folderInfo.folderId,
      folderName: folderInfo.folderName,
      filesCount: files.length,
      message: '',
    });
    return {
      ok: true,
      files,
      folderId: folderInfo.folderId,
      folderName: folderInfo.folderName,
    };
  }

  const parsedErr = parseGoogleApiError(res.status, res.data, res.raw);
  const currentScopes = parsedErr.needsReauth ? await getAccessTokenScopes(activeToken) : undefined;
  const errMsg = parsedErr.needsReauth
    ? `Token ยังไม่มีสิทธิ์เข้าถึง Google Drive (${parsedErr.message}) — กรุณาอัปเดตสิทธิ์ Google Drive Token`
    : parsedErr.message;
  recordDriveHealth({
    ok: false,
    needsReauth: parsedErr.needsReauth,
    message: errMsg,
  });
  return {
    ok: false,
    files: [],
    needsReauth: parsedErr.needsReauth,
    currentScopes,
    error: errMsg,
  };
}

function getArchiveMimeType(archiveName: string): string {
  const lower = String(archiveName || '').toLowerCase();
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
    return 'application/gzip';
  }
  return 'application/x-tar';
}

async function findExistingDriveBackupFile(
  accessToken: string,
  folderId: string | undefined,
  fileName: string,
  expectedSize: number
): Promise<{ id: string; name: string; size: number } | null> {
  try {
    const escapedName = String(fileName || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const parts = [`name = '${escapedName}'`, 'trashed = false'];
    if (folderId && isValidDriveId(folderId)) {
      parts.push(`'${folderId}' in parents`);
    }
    const params = new URLSearchParams({
      q: parts.join(' and '),
      fields: 'files(id,name,size,createdTime)',
      orderBy: 'createdTime desc',
      pageSize: '5',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    }).toString();

    const res = await httpsJsonRequest({
      hostname: 'www.googleapis.com',
      path: `/drive/v3/files?${params}`,
      method: 'GET',
      token: accessToken,
      timeoutMs: 15000,
    });
    if (res.status < 200 || res.status >= 300 || !Array.isArray(res.data?.files)) {
      return null;
    }
    for (const f of res.data.files) {
      const fSize = Number(f?.size || 0);
      if (f?.id && String(f?.name || '') === fileName && (fSize === expectedSize || expectedSize <= 0)) {
        return {
          id: String(f.id),
          name: String(f.name || fileName),
          size: fSize || expectedSize,
        };
      }
    }
  } catch {
    // Non-fatal: continue with upload if lookup fails
  }
  return null;
}

export async function uploadBackupToGoogleDrive(
  localTarPath: string,
  archiveName: string,
  options?: { folderId?: string; description?: string; forceDuplicate?: boolean }
): Promise<DriveUploadResult> {
  if (!fs.existsSync(localTarPath)) {
    return { ok: false, error: 'ไม่พบไฟล์สำรอง .tar บนเซิร์ฟเวอร์' };
  }
  const fileStats = fs.statSync(localTarPath);
  if (!fileStats.isFile() || fileStats.size <= 0) {
    return { ok: false, error: 'ไฟล์สำรอง .tar ว่างเปล่าหรือไม่ถูกต้อง' };
  }

  const safeName = path.basename(archiveName || path.basename(localTarPath));
  const flightKey = `${options?.folderId || 'default'}:${safeName}`;
  const existingFlight = inFlightDriveUploads.get(flightKey);
  if (existingFlight) {
    return existingFlight;
  }

  const uploadPromise = (async (): Promise<DriveUploadResult> => {
    const tokenRes = await getDriveAccessToken(false);
    if (!tokenRes.token) {
      return {
        ok: false,
        needsReauth: tokenRes.error !== 'missing_credentials',
        error: tokenRes.errorDescription || 'Missing token',
      };
    }

    const activeToken = tokenRes.token;
    const mimeType = getArchiveMimeType(safeName);

    let targetFolderId = options?.folderId && isValidDriveId(options.folderId) ? options.folderId : undefined;
    let targetFolderName: string | undefined;
    if (!targetFolderId) {
      const folderInfo = await ensureDriveBackupFolder(activeToken, tokenRes.credKey || '', true);
      if (folderInfo.error) {
        return { ok: false, error: folderInfo.error };
      }
      targetFolderId = folderInfo.folderId;
      targetFolderName = folderInfo.folderName;
    }

    if (!options?.forceDuplicate) {
      const existing = await findExistingDriveBackupFile(activeToken, targetFolderId, safeName, fileStats.size);
      if (existing) {
        recordDriveHealth({
          ok: true,
          needsReauth: false,
          folderId: targetFolderId,
          folderName: targetFolderName,
          message: '',
        });
        return {
          ok: true,
          fileId: existing.id,
          fileName: existing.name,
          size: existing.size,
          folderId: targetFolderId,
          folderName: targetFolderName,
          alreadyExists: true,
        };
      }
    }

    const metadata: Record<string, unknown> = {
      name: safeName,
      mimeType,
      description: options?.description || 'DPMPRY Schedule System .tar backup',
    };
    if (targetFolderId) {
      metadata.parents = [targetFolderId];
    }

  // Step 1: Initiate Resumable Upload session
  const initParams = new URLSearchParams({
    uploadType: 'resumable',
    fields: 'id,name,size,createdTime,parents',
    supportsAllDrives: 'true',
  }).toString();

  const initRes = await httpsJsonRequest({
    hostname: 'www.googleapis.com',
    path: `/upload/drive/v3/files?${initParams}`,
    method: 'POST',
    token: activeToken,
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': fileStats.size,
    },
    body: JSON.stringify(metadata),
    timeoutMs: 25000,
  });

  if (initRes.status < 200 || initRes.status >= 300) {
    const parsedErr = parseGoogleApiError(initRes.status, initRes.data, initRes.raw);
    return {
      ok: false,
      needsReauth: parsedErr.needsReauth,
      error: parsedErr.message,
    };
  }

  const locationHeader = Array.isArray(initRes.headers.location)
    ? initRes.headers.location[0]
    : initRes.headers.location;
  const uploadUrl = locationHeader ? validateGoogleHttpsUrl(String(locationHeader)) : null;
  if (!uploadUrl) {
    return { ok: false, error: 'Google Drive ไม่ส่ง Resumable Upload URL ที่ถูกต้องกลับมา' };
  }

  // Step 2: Stream file bytes to resumable upload URL (no full-file RAM buffer)
  const uploadRes = await new Promise<{ status: number; data: any; raw: string }>((resolve) => {
    const req = https.request(
      {
        hostname: uploadUrl.hostname,
        path: `${uploadUrl.pathname}${uploadUrl.search}`,
        method: 'PUT',
        headers: {
          'Content-Type': mimeType,
          'Content-Length': fileStats.size,
        },
      },
      (resp) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const maxBytes = 1024 * 1024;
        resp.on('data', (c) => {
          if (totalBytes < maxBytes) {
            const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
            const slice = totalBytes + buf.length > maxBytes ? buf.subarray(0, maxBytes - totalBytes) : buf;
            chunks.push(slice);
            totalBytes += slice.length;
          }
        });
        resp.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed: any = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            // ignore
          }
          resolve({ status: resp.statusCode || 0, data: parsed, raw });
        });
      }
    );

    req.on('error', (err) => {
      resolve({ status: 0, data: { error: { message: err.message } }, raw: err.message });
    });
    req.setTimeout(300000, () => {
      req.destroy(new Error('Google Drive upload timed out (300s)'));
    });

    const readStream = fs.createReadStream(localTarPath);
    readStream.on('error', (err) => {
      req.destroy(err);
    });
    readStream.pipe(req);
  });

  if (uploadRes.status >= 200 && uploadRes.status < 300 && uploadRes.data?.id) {
    recordDriveHealth({
      ok: true,
      needsReauth: false,
      folderId: targetFolderId,
      folderName: targetFolderName,
      message: '',
    });
    return {
      ok: true,
      fileId: String(uploadRes.data.id),
      fileName: String(uploadRes.data.name || safeName),
      size: Number(uploadRes.data.size || fileStats.size),
      folderId: targetFolderId,
      folderName: targetFolderName,
    };
  }

  const parsedUpErr = parseGoogleApiError(uploadRes.status, uploadRes.data, uploadRes.raw);
  recordDriveHealth({
    ok: false,
    needsReauth: parsedUpErr.needsReauth,
    message: parsedUpErr.message,
  });
  return {
    ok: false,
    needsReauth: parsedUpErr.needsReauth,
    error: parsedUpErr.message,
  };
  })();

  inFlightDriveUploads.set(flightKey, uploadPromise);
  try {
    return await uploadPromise;
  } finally {
    if (inFlightDriveUploads.get(flightKey) === uploadPromise) {
      inFlightDriveUploads.delete(flightKey);
    }
  }
}

function streamDownloadUrlToFile(
  targetUrl: URL,
  destPartPath: string,
  bearerToken: string,
  redirectsRemaining: number
): Promise<{ status: number; size: number; error?: string; needsReauth?: boolean }> {
  return new Promise((resolve) => {
    const isGoogleApiHost = targetUrl.hostname === 'www.googleapis.com' || targetUrl.hostname.endsWith('.googleapis.com');
    const headers: Record<string, string> = {};
    if (isGoogleApiHost && bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }

    const req = https.request(
      {
        hostname: targetUrl.hostname,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: 'GET',
        headers,
      },
      (resp) => {
        const status = resp.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && resp.headers.location) {
          resp.resume();
          if (redirectsRemaining <= 0) {
            resolve({ status: 0, size: 0, error: 'Google Drive redirect limit exceeded' });
            return;
          }
          const nextUrl = validateGoogleHttpsUrl(String(resp.headers.location));
          if (!nextUrl) {
            resolve({ status: 0, size: 0, error: 'Blocked unsafe redirect host from Google Drive download' });
            return;
          }
          void streamDownloadUrlToFile(nextUrl, destPartPath, bearerToken, redirectsRemaining - 1).then(resolve);
          return;
        }

        if (status < 200 || status >= 300) {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          const maxBytes = 8192;
          resp.on('data', (c) => {
            if (totalBytes < maxBytes) {
              const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
              const slice = totalBytes + buf.length > maxBytes ? buf.subarray(0, maxBytes - totalBytes) : buf;
              chunks.push(slice);
              totalBytes += slice.length;
            }
          });
          resp.on('end', () => {
            const errBody = Buffer.concat(chunks).toString('utf8');
            let parsed: any = null;
            try {
              parsed = errBody ? JSON.parse(errBody) : null;
            } catch {
              // ignore
            }
            const parsedErr = parseGoogleApiError(status, parsed, errBody);
            resolve({
              status,
              size: 0,
              needsReauth: parsedErr.needsReauth,
              error: parsedErr.message,
            });
          });
          return;
        }

        const writeStream = fs.createWriteStream(destPartPath);
        let writtenBytes = 0;
        resp.on('data', (chunk: Buffer) => {
          writtenBytes += chunk.length;
        });

        let settled = false;
        const finish = (result: { status: number; size: number; error?: string }) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };

        writeStream.on('finish', () => {
          finish({ status, size: writtenBytes });
        });
        writeStream.on('error', (err) => {
          resp.destroy();
          finish({ status: 0, size: 0, error: err.message });
        });
        resp.on('error', (err) => {
          writeStream.destroy();
          finish({ status: 0, size: 0, error: err.message });
        });

        resp.pipe(writeStream);
      }
    );

    req.on('error', (err) => {
      resolve({ status: 0, size: 0, error: err.message });
    });
    req.setTimeout(300000, () => {
      req.destroy(new Error('Google Drive download timed out (300s)'));
    });
    req.end();
  });
}

export async function downloadBackupFromGoogleDrive(
  fileId: string,
  destTarPath: string
): Promise<{ ok: boolean; size?: number; needsReauth?: boolean; error?: string }> {
  const cleanId = String(fileId || '').trim();
  if (!isValidDriveId(cleanId)) {
    return { ok: false, error: 'Google Drive File ID ไม่ถูกต้อง' };
  }

  const tokenRes = await getDriveAccessToken(false);
  if (!tokenRes.token) {
    return {
      ok: false,
      needsReauth: tokenRes.error !== 'missing_credentials',
      error: tokenRes.errorDescription || 'Missing token',
    };
  }

  const parentDir = path.dirname(destTarPath);
  fs.mkdirSync(parentDir, { recursive: true });
  const partPath = `${destTarPath}.part_${Date.now()}`;

  const downloadUrl = new URL(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}?alt=media&supportsAllDrives=true`
  );

  try {
    let dlRes = await streamDownloadUrlToFile(downloadUrl, partPath, tokenRes.token, 4);
    if (dlRes.status === 401) {
      const refreshed = await getDriveAccessToken(true);
      if (refreshed.token) {
        dlRes = await streamDownloadUrlToFile(downloadUrl, partPath, refreshed.token, 4);
      }
    }

    if (dlRes.status >= 200 && dlRes.status < 300 && fs.existsSync(partPath)) {
      const st = fs.statSync(partPath);
      if (st.size <= 0) {
        return { ok: false, error: 'ไฟล์ที่ดาวน์โหลดจาก Google Drive มีขนาด 0 ไบต์' };
      }
      fs.renameSync(partPath, destTarPath);
      return { ok: true, size: st.size };
    }

    return {
      ok: false,
      needsReauth: dlRes.needsReauth,
      error: dlRes.error || `HTTP ${dlRes.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore
    }
  }
}

export async function deleteGoogleDriveFile(
  fileId: string
): Promise<{ ok: boolean; trashedOnly?: boolean; alreadyDeleted?: boolean; needsReauth?: boolean; error?: string }> {
  const cleanId = String(fileId || '').trim();
  if (!isValidDriveId(cleanId)) {
    return { ok: false, error: 'Google Drive File ID ไม่ถูกต้อง' };
  }

  let tokenRes = await getDriveAccessToken(false);
  if (!tokenRes.token) {
    return {
      ok: false,
      needsReauth: tokenRes.error !== 'missing_credentials',
      error: tokenRes.errorDescription || 'Missing token',
    };
  }

  const params = new URLSearchParams({ supportsAllDrives: 'true' }).toString();
  const doDelete = async (token: string) =>
    httpsJsonRequest({
      hostname: 'www.googleapis.com',
      path: `/drive/v3/files/${encodeURIComponent(cleanId)}?${params}`,
      method: 'DELETE',
      token,
      timeoutMs: 20000,
    });

  let activeToken = tokenRes.token;
  let res = await doDelete(activeToken);

  if (res.status === 401) {
    const refreshed = await getDriveAccessToken(true);
    if (refreshed.token) {
      activeToken = refreshed.token;
      res = await doDelete(activeToken);
    }
  }

  if (res.status === 404) {
    return { ok: true, alreadyDeleted: true };
  }
  if (res.status >= 200 && res.status < 300) {
    return { ok: true };
  }

  // Fallback: if permanent DELETE is forbidden (e.g. Shared Drive / non-owner), try moving file to trash
  if (res.status === 403) {
    const trashRes = await httpsJsonRequest({
      hostname: 'www.googleapis.com',
      path: `/drive/v3/files/${encodeURIComponent(cleanId)}?${params}`,
      method: 'PATCH',
      token: activeToken,
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ trashed: true }),
      timeoutMs: 20000,
    });
    if (trashRes.status === 404) {
      return { ok: true, alreadyDeleted: true };
    }
    if (trashRes.status >= 200 && trashRes.status < 300) {
      return { ok: true, trashedOnly: true };
    }
  }

  const parsedErr = parseGoogleApiError(res.status, res.data, res.raw);
  return {
    ok: false,
    needsReauth: parsedErr.needsReauth,
    error: parsedErr.message,
  };
}

export async function pruneGoogleDriveBackups(keepCount: number, folderId?: string): Promise<number> {
  const keep = Math.max(1, Math.min(200, Math.round(Number(keepCount) || 7)));
  const listRes = await listGoogleDriveBackups();
  if (!listRes.ok || !listRes.files.length) return 0;

  const targetFolder = folderId && isValidDriveId(folderId)
    ? folderId
    : listRes.folderId && isValidDriveId(listRes.folderId)
      ? listRes.folderId
      : '';

  // Only auto-prune files created by this app's backup naming convention inside the target backup folder
  const managed = listRes.files
    .filter((f) => {
      if (!/^dpmpry_backup_/i.test(f.name)) return false;
      if (targetFolder && Array.isArray(f.parents) && f.parents.length > 0 && !f.parents.includes(targetFolder)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => String(b.createdTime || '').localeCompare(String(a.createdTime || '')));

  let removed = 0;
  for (let i = keep; i < managed.length; i++) {
    const del = await deleteGoogleDriveFile(managed[i].id);
    if (del.ok) removed++;
  }
  return removed;
}
