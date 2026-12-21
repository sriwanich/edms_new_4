import crypto from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import * as tar from 'tar';
import {
  classifyFileCategory,
  computeFileSha256,
  getManifestSigningSecret,
  isProtectedPath,
  KEYS_DIR,
  normalizeUnixRelPath,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
} from './security.ts';
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  getUpdateLockState,
  getUpdatePolicy,
  releaseUpdateLock,
  setProgressOwner,
  updateProgress,
} from './backupAndLock.ts';
import { buildSignedWorkspaceManifest, saveManifestRecord } from './manifestEngine.ts';
import {
  deployFrontendIncrementalRelease,
  getActiveFrontendFilesIndex,
  getFrontendStatus,
} from './frontendEngine.ts';
import { reloadRuntimePlugin } from './pluginManager.ts';
import { deployBackendCoreZeroDowntime } from './workerManager.ts';
import { writeAtomicConfinedFile } from './workspaceEditorAndUpload.ts';
import { buildFileDiffFromBuffers, FileDiffResult, readFileBufferSafe } from './diffEngine.ts';
import {
  GitHubAccessibleRepoItem,
  GitHubAccessibleReposResult,
  GitHubDiffPreviewItem,
  GitHubPublicStatus,
  GitHubRepoConfig,
  GitHubSourceMode,
  GitHubStagedPreview,
} from './types.ts';
import { GitHubEncryptedTokenRecord, GitHubPersistedState } from '../types.ts';
import { store } from '../db/store.ts';
import { isMysqlConfigured } from '../db/mysqlSync.ts';
import { formatDateTimeSQL, getBangkokNow, parseTimestampMs } from '../utils/thai.ts';

const GITHUB_CONFIG_FILE = path.join(SMART_UPDATES_ROOT, 'config', 'github-repo.json');
const GITHUB_TOKEN_ENC_FILE = path.join(KEYS_DIR, 'github-token.enc.json');
const GITHUB_STAGING_DIR = path.join(SMART_UPDATES_ROOT, 'staging');

const MAX_TARBALL_BYTES = 80 * 1024 * 1024; // 80 MB safety cap
const GITHUB_API_BASE = 'https://api.github.com';
const ALLOWED_GITHUB_DOWNLOAD_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'codeload.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

const INTERNAL_SKIP_PREFIXES = [
  '.git/',
  '.github/',
  '.vscode/',
  'node_modules/',
  'smart-updates/',
  'uploads/',
  'data/backups/',
  'tmp/',
];

const INTERNAL_SKIP_EXACT = new Set([
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.ds_store',
  'thumbs.db',
  '.env',
  '.env.local',
  '.env.production',
  '.env.example',
  'data/schedule_store.json',
]);

const DEFAULT_GITHUB_CONFIG: GitHubRepoConfig = {
  enabled: false,
  repo: '',
  owner: '',
  name: '',
  branch: 'main',
  sourceMode: 'branch',
  releaseTag: '',
  subPath: '',
  includeCore: false,
  autoDeployOnCheck: false,
  lastCheckedAt: null,
  lastRemoteCommitSha: null,
  lastRemoteCommitMessage: null,
  lastRemoteCommitDate: null,
  lastRemoteAuthor: null,
  lastRemoteReleaseTag: null,
  lastSyncedCommitSha: null,
  lastSyncedReleaseTag: null,
  lastSyncedAt: null,
  lastRepoVisibility: 'unknown',
  lastError: null,
  lastNotifiedCommitSha: null,
  lastIgnoredCommitSha: null,
  lastCheckSkipReason: null,
};

type EncryptedTokenRecord = GitHubEncryptedTokenRecord;

function ensureGithubDirs(): void {
  try {
    for (const dir of [
      path.dirname(GITHUB_CONFIG_FILE),
      KEYS_DIR,
      GITHUB_STAGING_DIR,
    ]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
  } catch {
    // non-fatal on restricted filesystem
  }
}

function deriveEncryptionKey(): Buffer {
  const secret = getManifestSigningSecret();
  return crypto.createHash('sha256').update(`github-pat-v1:${secret}`).digest();
}

function maskToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return '••••••••';
  const prefix = trimmed.startsWith('github_pat_')
    ? 'github_pat_'
    : trimmed.startsWith('ghp_')
      ? 'ghp_'
      : trimmed.startsWith('gho_')
        ? 'gho_'
        : `${trimmed.slice(0, 4)}_`;
  const tail = trimmed.slice(-4);
  return `${prefix}••••${tail}`;
}

function isValidEncryptedRecord(raw: unknown): raw is EncryptedTokenRecord {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Partial<EncryptedTokenRecord>;
  return r.alg === 'aes-256-gcm' && Boolean(r.iv && r.authTag && r.ciphertext);
}

function decryptTokenRecord(raw: EncryptedTokenRecord | null | undefined): string | null {
  try {
    if (!isValidEncryptedRecord(raw)) return null;
    const key = deriveEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(raw.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(raw.authTag, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(raw.ciphertext, 'hex')),
      decipher.final(),
    ]);
    const token = dec.toString('utf8').trim();
    return token || null;
  } catch {
    return null;
  }
}

function encryptTokenRecord(plainToken: string): EncryptedTokenRecord {
  const clean = plainToken.trim();
  const key = deriveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    ciphertext: enc.toString('hex'),
    updatedAt: new Date().toISOString(),
  };
}

function readDiskEncryptedTokenRecord(): EncryptedTokenRecord | null {
  try {
    if (!fs.existsSync(GITHUB_TOKEN_ENC_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(GITHUB_TOKEN_ENC_FILE, 'utf8')) as EncryptedTokenRecord;
    return isValidEncryptedRecord(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeDiskEncryptedTokenRecord(record: EncryptedTokenRecord): void {
  try {
    ensureGithubDirs();
    fs.mkdirSync(KEYS_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${GITHUB_TOKEN_ENC_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, GITHUB_TOKEN_ENC_FILE);
  } catch {
    // non-fatal mirror error
  }
}

function stripEncryptedToken(persisted: Partial<GitHubPersistedState> | null | undefined): GitHubRepoConfig {
  const clean: Partial<GitHubPersistedState> = persisted ? { ...persisted } : {};
  delete clean.encryptedToken;
  delete clean.updatedAt;
  return { ...DEFAULT_GITHUB_CONFIG, ...clean };
}

function readCurrentEncryptedTokenRecord(): EncryptedTokenRecord | null {
  const stored = store.getGithubSyncConfig();
  if (stored?.encryptedToken !== undefined) {
    return isValidEncryptedRecord(stored.encryptedToken) ? stored.encryptedToken : null;
  }
  return readDiskEncryptedTokenRecord();
}

function isTokenMissingGithubError(errMsg: unknown): boolean {
  const msg = String(errMsg || '').trim();
  if (!msg) return false;
  return (
    msg.includes('กรุณาใส่ GitHub Personal Access Token') ||
    msg.includes('ไม่พบ Repository นี้ หรือเป็น Private Repository') ||
    msg.includes('ยังไม่มี Personal Access Token สำหรับดึงรายการ Repository')
  );
}

function readSavedEncryptedToken(): string | null {
  const stored = store.getGithubSyncConfig();
  if (stored && isValidEncryptedRecord(stored.encryptedToken)) {
    const token = decryptTokenRecord(stored.encryptedToken);
    if (token) return token;
  }
  // Fallback from local key file unless token was explicitly cleared (null)
  if (!stored || stored.encryptedToken !== null) {
    const diskRec = readDiskEncryptedTokenRecord();
    const token = decryptTokenRecord(diskRec);
    if (token && diskRec) {
      const baseCfg = loadGithubRepoConfig();
      store.setGithubSyncConfig({
        ...baseCfg,
        lastError: isTokenMissingGithubError(baseCfg.lastError) ? null : baseCfg.lastError,
        encryptedToken: diskRec,
      });
      return token;
    }
  }
  return null;
}

function saveEncryptedToken(plainToken: string): void {
  const clean = plainToken.trim();
  if (!clean) return;
  const record = encryptTokenRecord(clean);
  const current = loadGithubRepoConfig();
  const nextError = isTokenMissingGithubError(current.lastError) ? null : current.lastError;
  const nextCfg: GitHubRepoConfig = {
    ...current,
    lastError: nextError,
  };
  store.setGithubSyncConfig({
    ...nextCfg,
    encryptedToken: record,
  });
  writeDiskConfigMirror(nextCfg);
  writeDiskEncryptedTokenRecord(record);
}

export function clearSavedGithubToken(): void {
  const current = loadGithubRepoConfig();
  store.setGithubSyncConfig({
    ...current,
    encryptedToken: null,
  });
  try {
    if (fs.existsSync(GITHUB_TOKEN_ENC_FILE)) {
      fs.unlinkSync(GITHUB_TOKEN_ENC_FILE);
    }
  } catch {
    // ignore
  }
}

function resolveEffectiveToken(): {
  token: string | null;
  source: 'saved' | 'env' | 'none';
  masked: string | null;
} {
  const saved = readSavedEncryptedToken();
  if (saved) {
    return { token: saved, source: 'saved', masked: maskToken(saved) };
  }
  const envTok = String(process.env.GITHUB_UPDATE_TOKEN || '').trim();
  if (envTok) {
    return { token: envTok, source: 'env', masked: maskToken(envTok) };
  }
  return { token: null, source: 'none', masked: null };
}

export function loadGithubRepoConfig(): GitHubRepoConfig {
  const fromStore = store.getGithubSyncConfig();
  if (fromStore) {
    return stripEncryptedToken(fromStore);
  }
  // Migrate legacy disk config into MySQL-backed store on first read if present
  try {
    if (fs.existsSync(GITHUB_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(GITHUB_CONFIG_FILE, 'utf8')) as Partial<GitHubRepoConfig>;
      const merged: GitHubRepoConfig = { ...DEFAULT_GITHUB_CONFIG, ...parsed };
      const diskToken = readDiskEncryptedTokenRecord();
      if (merged.enabled || merged.repo || diskToken) {
        store.setGithubSyncConfig({
          ...merged,
          encryptedToken: diskToken,
        });
      }
      return merged;
    }
  } catch {
    // fallback default
  }
  return { ...DEFAULT_GITHUB_CONFIG };
}

function normalizeCommitSha(sha: string | null | undefined): string | null {
  const clean = String(sha || '').trim().toLowerCase();
  return clean || null;
}

function normalizeCommitMessage(msg: string | null | undefined): string {
  return String(msg || '').split(/\r?\n/)[0].replace(/\s+/g, ' ').trim();
}

function buildPersistedPayload(
  patch: Partial<GitHubRepoConfig>,
  tokenRecordPatch?: EncryptedTokenRecord | null
): GitHubPersistedState {
  const next: GitHubRepoConfig = { ...loadGithubRepoConfig(), ...patch };
  next.lastRemoteCommitSha = normalizeCommitSha(next.lastRemoteCommitSha);
  next.lastSyncedCommitSha = normalizeCommitSha(next.lastSyncedCommitSha);
  next.lastNotifiedCommitSha = normalizeCommitSha(next.lastNotifiedCommitSha);
  next.lastIgnoredCommitSha = normalizeCommitSha(next.lastIgnoredCommitSha);
  if (next.lastRemoteCommitMessage !== null) {
    next.lastRemoteCommitMessage = normalizeCommitMessage(next.lastRemoteCommitMessage);
  }
  const nextEncToken =
    tokenRecordPatch !== undefined ? tokenRecordPatch : readCurrentEncryptedTokenRecord();
  return {
    ...next,
    encryptedToken: nextEncToken,
    updatedAt: new Date().toISOString(),
  };
}

function writeDiskConfigMirror(cfg: GitHubRepoConfig): void {
  try {
    ensureGithubDirs();
    const tmp = `${GITHUB_CONFIG_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
    fs.renameSync(tmp, GITHUB_CONFIG_FILE);
  } catch {
    // non-fatal mirror failure
  }
}

function saveGithubRepoConfig(patch: Partial<GitHubRepoConfig>): GitHubRepoConfig {
  const persisted = buildPersistedPayload(patch);
  store.setGithubSyncConfig(persisted);
  const cfg = stripEncryptedToken(persisted);
  writeDiskConfigMirror(cfg);
  return cfg;
}

async function saveGithubRepoConfigImmediate(
  patch: Partial<GitHubRepoConfig>,
  tokenRecordPatch?: EncryptedTokenRecord | null
): Promise<{
  config: GitHubRepoConfig;
  mysqlSaved: boolean;
  mysqlError?: string;
}> {
  const persisted = buildPersistedPayload(patch, tokenRecordPatch);
  const res = await store.saveGithubSyncConfigImmediate(persisted);
  const cfg = stripEncryptedToken(res.saved);
  writeDiskConfigMirror(cfg);
  return {
    config: cfg,
    mysqlSaved: res.mysqlSaved,
    mysqlError: res.mysqlError,
  };
}

export async function syncGithubStateFromMysqlSafe(timeoutMs = 1500): Promise<void> {
  if (!isMysqlConfigured()) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      store.refreshGithubSyncConfigFromMysql().then(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } catch {
    // keep cached store state
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function getGithubPublicStatus(mysqlMeta?: {
  mysqlSaved?: boolean;
  mysqlError?: string | null;
}): GitHubPublicStatus {
  const cfg = loadGithubRepoConfig();
  const tok = resolveEffectiveToken();
  const hasStoredEncryptedToken = Boolean(readCurrentEncryptedTokenRecord());
  const tokenDecryptMismatch = Boolean(!tok.token && hasStoredEncryptedToken);
  const effectiveLastError =
    isTokenMissingGithubError(cfg.lastError) && (Boolean(tok.token) || hasStoredEncryptedToken)
      ? null
      : cfg.lastError;
  const remoteSha = normalizeCommitSha(cfg.lastRemoteCommitSha);
  const syncedSha = normalizeCommitSha(cfg.lastSyncedCommitSha);
  const ignoredSha = normalizeCommitSha(cfg.lastIgnoredCommitSha);
  const hasPendingUpdate = Boolean(
    cfg.enabled &&
      remoteSha &&
      remoteSha !== syncedSha &&
      remoteSha !== ignoredSha
  );
  const mysqlSt = store.getMysqlStatus();
  const storageSource: 'mysql' | 'local' | 'default' =
    mysqlSt.configured && mysqlSt.connected
      ? 'mysql'
      : store.getGithubSyncConfig()
        ? 'local'
        : 'default';

  return {
    ...cfg,
    lastError: effectiveLastError,
    hasToken: Boolean(tok.token),
    tokenSource: tok.source,
    tokenMasked: tok.masked,
    hasStoredEncryptedToken,
    tokenDecryptMismatch,
    hasPendingUpdate,
    storageSource,
    mysqlSaved: mysqlMeta?.mysqlSaved !== undefined ? mysqlMeta.mysqlSaved : storageSource === 'mysql',
    mysqlError: mysqlMeta?.mysqlError ?? null,
  };
}

export async function reconcileGithubStatusBeforeRender(timeoutMs = 1200): Promise<GitHubPublicStatus> {
  await syncGithubStateFromMysqlSafe(timeoutMs);
  const cfg = loadGithubRepoConfig();
  const tok = resolveEffectiveToken();
  if (Boolean(tok.token) && isTokenMissingGithubError(cfg.lastError)) {
    const saveRes = await saveGithubRepoConfigImmediate({ lastError: null }).catch(() => null);
    if (saveRes) {
      return getGithubPublicStatus({
        mysqlSaved: saveRes.mysqlSaved,
        mysqlError: saveRes.mysqlError ?? null,
      });
    }
  }
  return getGithubPublicStatus();
}

export function parseGithubRepoInput(rawInput: string): {
  owner: string;
  repo: string;
  fullRepo: string;
  suggestedBranch?: string;
} {
  const raw = String(rawInput || '').trim();
  if (!raw || raw.length > 300 || raw.includes('\0') || /\s/.test(raw)) {
    throw new Error('กรุณาระบุชื่อ Repository (เช่น owner/repo หรือ https://github.com/owner/repo)');
  }

  let owner = '';
  let repo = '';
  let suggestedBranch: string | undefined;

  // Match git@github.com:owner/repo.git
  const sshMatch = raw.match(/^git@github\.com:([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+?)(?:\.git)?\/?$/);
  if (sshMatch) {
    owner = sshMatch[1];
    repo = sshMatch[2];
  } else if (/^https?:\/\//i.test(raw)) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(raw);
    } catch {
      throw new Error('รูปแบบ URL ของ GitHub Repository ไม่ถูกต้อง');
    }
    if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname.toLowerCase() !== 'github.com') {
      throw new Error('อนุญาตเฉพาะ URL จาก https://github.com เท่านั้น');
    }
    const parts = parsedUrl.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length < 2) {
      throw new Error('URL ต้องระบุ owner และชื่อ repository (เช่น https://github.com/owner/repo)');
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
    if (parts.length >= 4 && parts[2] === 'tree') {
      suggestedBranch = parts[3];
    }
  } else {
    const clean = raw.replace(/^github\.com\//i, '').replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
    const parts = clean.split('/');
    if (parts.length !== 2) {
      throw new Error('รูปแบบ Repository ไม่ถูกต้อง กรุณากรอกเป็น owner/repo หรือลิงก์ GitHub');
    }
    owner = parts[0];
    repo = parts[1];
  }

  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(owner)) {
    throw new Error('ชื่อเจ้าของ Repository (owner) บน GitHub ไม่ถูกต้อง');
  }
  if (
    !/^[a-zA-Z0-9._-]{1,100}$/.test(repo) ||
    repo === '.' ||
    repo === '..' ||
    repo.includes('..')
  ) {
    throw new Error('ชื่อ Repository ไม่ถูกต้อง');
  }

  return {
    owner,
    repo,
    fullRepo: `${owner}/${repo}`,
    suggestedBranch,
  };
}

function validateGitRef(rawRef: string, fallback = 'main'): string {
  const ref = String(rawRef || fallback).trim() || fallback;
  if (
    ref.length > 120 ||
    !/^[a-zA-Z0-9._/-]+$/.test(ref) ||
    ref.startsWith('/') ||
    ref.endsWith('/') ||
    ref.includes('..') ||
    ref.includes('//')
  ) {
    throw new Error('ชื่อ Branch หรือ Tag ไม่ถูกต้อง');
  }
  return ref;
}

function normalizeRepoSubPath(rawSubPath?: string): string {
  const norm = normalizeUnixRelPath(rawSubPath || '').replace(/\/+$/, '');
  if (!norm) return '';
  if (norm.includes('..') || norm.includes('\0') || !/^[a-zA-Z0-9._/-]+$/.test(norm)) {
    throw new Error('Subfolder ภายใน Repository มีรูปแบบไม่ถูกต้อง');
  }
  return norm;
}

interface RemoteRefMetadata {
  ref: string;
  commitSha: string;
  commitMessage: string;
  commitAuthor: string;
  commitDate: string;
  releaseTag: string | null;
}

interface ConditionalGithubCacheEntry {
  etag: string | null;
  meta: RemoteRefMetadata;
  checkedAt: number;
}

const remoteRefEtagCache = new Map<string, ConditionalGithubCacheEntry>();
let autoCheckInflight: Promise<{ checked: boolean; hasUpdate: boolean; status: GitHubPublicStatus }> | null = null;
let lastAutoCheckAttemptAt = 0;
let lastAutoCheckMysqlSyncAt = 0;
let autoRateLimitBackoffUntil = 0;
let lastLoggedPendingCommitKey: string | null = null;

function setAutoBackoffFromHeaders(headers: Headers, status: number): void {
  const now = Date.now();
  const retryAfterRaw = headers.get('retry-after');
  if (retryAfterRaw) {
    const secs = Number(retryAfterRaw);
    if (Number.isFinite(secs) && secs > 0) {
      autoRateLimitBackoffUntil = Math.max(autoRateLimitBackoffUntil, now + Math.min(30 * 60_000, Math.max(60_000, secs * 1000)));
      return;
    }
  }
  const resetRaw = headers.get('x-ratelimit-reset');
  const remaining = headers.get('x-ratelimit-remaining');
  if (status === 429 || (status === 403 && remaining === '0')) {
    const resetUnixSec = Number(resetRaw);
    if (Number.isFinite(resetUnixSec) && resetUnixSec > 0) {
      const waitMs = Math.min(30 * 60_000, Math.max(60_000, resetUnixSec * 1000 - now));
      autoRateLimitBackoffUntil = Math.max(autoRateLimitBackoffUntil, now + waitMs);
      return;
    }
    autoRateLimitBackoffUntil = Math.max(autoRateLimitBackoffUntil, now + 10 * 60_000);
    return;
  }
  if (status === 401 || status === 403) {
    autoRateLimitBackoffUntil = Math.max(autoRateLimitBackoffUntil, now + 5 * 60_000);
  }
}

function pruneRemoteRefEtagCache(): void {
  if (remoteRefEtagCache.size <= 100) return;
  const oldestKey = remoteRefEtagCache.keys().next().value;
  if (oldestKey) remoteRefEtagCache.delete(oldestKey);
}

export const githubUpdateEmitter = new EventEmitter();
githubUpdateEmitter.setMaxListeners(100);

export function emitGithubStatusChange(reason = 'update'): GitHubPublicStatus {
  const status = getGithubPublicStatus();
  try {
    githubUpdateEmitter.emit('status', {
      status,
      reason,
      emittedAt: Date.now(),
    });
  } catch {
    // ignore listener errors
  }
  return status;
}

async function githubApiJsonConditional<T>(
  apiPath: string,
  token: string | null,
  ifNoneMatch?: string | null
): Promise<{ status: number; notModified: boolean; etag: string | null; data: T | null }> {
  const targetUrl = new URL(apiPath.startsWith('/') ? apiPath : `/${apiPath}`, GITHUB_API_BASE);
  if (targetUrl.origin !== GITHUB_API_BASE) {
    throw new Error('Disallowed GitHub API target');
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'DPMPRY-SmartUpdateEngine/1.0',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (ifNoneMatch) {
    headers['If-None-Match'] = ifNoneMatch;
  }

  const resp = await fetch(targetUrl.toString(), {
    method: 'GET',
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });

  if (resp.status === 304) {
    return {
      status: 304,
      notModified: true,
      etag: resp.headers.get('etag') || ifNoneMatch || null,
      data: null,
    };
  }

  if (resp.status >= 300 && resp.status < 400) {
    throw new Error(`GitHub API ตอบกลับสถานะ Redirect (${resp.status}) ที่ไม่คาดคิด`);
  }

  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!resp.ok) {
    setAutoBackoffFromHeaders(resp.headers, resp.status);
    const apiMsg = String(parsed.message || '').trim();
    if (resp.status === 401) {
      throw new Error('GitHub Token ไม่ถูกต้องหรือหมดอายุ กรุณาตรวจสอบ Token ใหม่อีกครั้ง');
    }
    if (resp.status === 403) {
      const remaining = resp.headers.get('x-ratelimit-remaining');
      if (remaining === '0' || /rate limit/i.test(apiMsg)) {
        throw new Error('เกินขีดจำกัดการเรียกใช้งาน GitHub API ชั่วคราว (Rate Limit) กรุณาใส่ Personal Access Token หรือลองใหม่ภายหลัง');
      }
      throw new Error(`ไม่มีสิทธิ์เข้าถึง Repository (${apiMsg || '403 Forbidden'}) — ตรวจสอบสิทธิ์ Contents: Read บน Token`);
    }
    if (resp.status === 429) {
      throw new Error('เกินขีดจำกัดการเรียกใช้งาน GitHub API ชั่วคราว (Rate Limit) กรุณาลองใหม่ภายหลัง');
    }
    if (resp.status === 404) {
      throw new Error(
        token
          ? `ไม่พบ Repository หรือ Branch/Release นี้ (${apiMsg || '404 Not Found'})`
          : 'ไม่พบ Repository นี้ หรือเป็น Private Repository (หากเป็น Private กรุณาใส่ GitHub Personal Access Token)'
      );
    }
    throw new Error(`GitHub API Error (HTTP ${resp.status}): ${apiMsg || 'ไม่สามารถเชื่อมต่อ GitHub ได้'}`);
  }

  return {
    status: resp.status,
    notModified: false,
    etag: resp.headers.get('etag') || null,
    data: parsed as T,
  };
}

async function githubApiJson<T>(apiPath: string, token: string | null): Promise<{ status: number; data: T }> {
  const res = await githubApiJsonConditional<T>(apiPath, token);
  return { status: res.status, data: res.data as T };
}

function assertAllowedDownloadUrl(rawUrl: string): URL {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error('URL สำหรับดาวน์โหลดแพ็กเกจ GitHub ไม่ถูกต้อง');
  }
  if (u.protocol !== 'https:') {
    throw new Error('อนุญาตเฉพาะการดาวน์โหลดผ่าน HTTPS เท่านั้น');
  }
  if (!ALLOWED_GITHUB_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase())) {
    throw new Error(`บล็อก Redirect ไปยังโฮสต์ที่ไม่ได้รับอนุญาต (${u.hostname})`);
  }
  return u;
}

function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function downloadGithubTarballBuffer(
  owner: string,
  repo: string,
  ref: string,
  token: string | null,
  onProgress?: (info: { receivedBytes: number; totalBytes: number }) => void
): Promise<Buffer> {
  const safeRefPath = ref.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  let currentUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tarball/${safeRefPath}`;
  let sendAuth = true;

  for (let hop = 0; hop < 4; hop++) {
    const parsedUrl = assertAllowedDownloadUrl(currentUrl);
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'DPMPRY-SmartUpdateEngine/1.0',
    };
    if (sendAuth && token && parsedUrl.hostname.toLowerCase() === 'api.github.com') {
      headers.Authorization = `Bearer ${token}`;
    }

    const resp = await fetch(parsedUrl.toString(), {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(90_000),
    });

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) {
        throw new Error('GitHub Redirect ไม่มีปลายทางสำหรับดาวน์โหลด');
      }
      const nextUrl = assertAllowedDownloadUrl(new URL(loc, parsedUrl).toString());
      // Never forward PAT across redirect to codeload / object storage URLs (signed token is in URL)
      sendAuth = false;
      currentUrl = nextUrl.toString();
      continue;
    }

    if (!resp.ok) {
      if (resp.status === 401 || resp.status === 403) {
        throw new Error('ไม่มีสิทธิ์ดาวน์โหลดไฟล์จาก GitHub Repository นี้ กรุณาตรวจสอบ Token (Contents: Read)');
      }
      if (resp.status === 404) {
        throw new Error(`ไม่พบไฟล์ Tarball สำหรับ ref "${ref}" บน GitHub`);
      }
      throw new Error(`ดาวน์โหลด Tarball จาก GitHub ล้มเหลว (HTTP ${resp.status})`);
    }

    const contentLength = Number(resp.headers.get('content-length') || 0);
    if (contentLength > MAX_TARBALL_BYTES) {
      throw new Error(`ขนาด Repository เกินขีดจำกัดที่อนุญาต (${Math.round(MAX_TARBALL_BYTES / (1024 * 1024))} MB)`);
    }

    const reader = resp.body?.getReader();
    if (!reader) {
      const arrBuf = await resp.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (buf.length > MAX_TARBALL_BYTES) {
        throw new Error(`ขนาดแพ็กเกจเกิน ${Math.round(MAX_TARBALL_BYTES / (1024 * 1024))} MB`);
      }
      onProgress?.({ receivedBytes: buf.length, totalBytes: contentLength || buf.length });
      return buf;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let lastEmitAt = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_TARBALL_BYTES) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          throw new Error(`ขนาดแพ็กเกจจาก GitHub เกิน ${Math.round(MAX_TARBALL_BYTES / (1024 * 1024))} MB`);
        }
        chunks.push(Buffer.from(value));
        const now = Date.now();
        if (onProgress && now - lastEmitAt >= 180) {
          lastEmitAt = now;
          onProgress({ receivedBytes: totalBytes, totalBytes: contentLength });
        }
      }
    }
    const finalBuf = Buffer.concat(chunks);
    onProgress?.({ receivedBytes: finalBuf.length, totalBytes: contentLength || finalBuf.length });
    return finalBuf;
  }

  throw new Error('Redirect เกินจำนวนที่กำหนดขณะดาวน์โหลดแพ็กเกจ GitHub');
}

function shouldSkipGithubRelPath(relPath: string): string | null {
  const norm = normalizeUnixRelPath(relPath);
  const lower = norm.toLowerCase();
  if (!norm) return 'Empty path';
  if (isProtectedPath(norm)) return 'Protected Category-F path skipped';
  if (INTERNAL_SKIP_EXACT.has(lower)) return 'System/Repo config dotfile skipped';
  if (INTERNAL_SKIP_PREFIXES.some((p) => lower === p.slice(0, -1) || lower.startsWith(p))) {
    return 'Internal or protected directory skipped';
  }
  const segments = norm.split('/');
  if (segments.some((s) => s.startsWith('.'))) {
    return 'Hidden dotfile/directory skipped';
  }
  return null;
}

function resolveNextSemver(explicitVer?: string, packageJsonVersion?: string): string {
  const candidate = String(explicitVer || packageJsonVersion || '').trim().replace(/^v/i, '');
  if (candidate && /^\d+\.\d+\.\d+(-[a-zA-Z0-9._-]+)?$/.test(candidate) && candidate !== '0.0.0') {
    return candidate;
  }
  const baseRaw = String(getFrontendStatus().activeVersion || store.getLatestVersion() || '3.2.0').split('-')[0];
  const baseClean = /^\d+\.\d+\.\d+$/.test(baseRaw) ? baseRaw : '3.2.0';
  const parts = baseClean.split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  parts[2] += 1;
  return `${parts[0]}.${parts[1]}.${parts[2]}`;
}

interface GitHubRepoApiResponse {
  full_name: string;
  name?: string;
  owner?: { login?: string; avatar_url?: string };
  private: boolean;
  default_branch: string;
  description?: string | null;
  pushed_at?: string;
  updated_at?: string;
  html_url?: string;
}

interface GitHubUserApiResponse {
  login?: string;
  name?: string | null;
  avatar_url?: string | null;
}

interface GitHubCommitApiResponse {
  sha: string;
  commit?: {
    message?: string;
    author?: { name?: string; date?: string };
  };
  author?: { login?: string };
}

interface GitHubReleaseApiResponse {
  tag_name: string;
  name?: string;
  published_at?: string;
  target_commitish?: string;
}

function mapGithubRepoItem(r: GitHubRepoApiResponse): GitHubAccessibleRepoItem | null {
  const fullName = String(r.full_name || '').trim();
  if (!fullName || !fullName.includes('/')) return null;
  const parts = fullName.split('/');
  const owner = String(r.owner?.login || parts[0] || '').trim();
  const name = String(r.name || parts[1] || '').trim();
  if (!owner || !name) return null;
  const isPrivate = Boolean(r.private);
  return {
    fullName,
    owner,
    name,
    private: isPrivate,
    visibility: isPrivate ? 'private' : 'public',
    defaultBranch: String(r.default_branch || 'main').trim() || 'main',
    description: String(r.description || '').trim(),
    updatedAt: String(r.pushed_at || r.updated_at || '').trim(),
    htmlUrl: String(r.html_url || `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`),
  };
}

export async function listAccessibleGithubRepositories(options?: {
  token?: string;
  saveToken?: boolean;
}): Promise<GitHubAccessibleReposResult> {
  await syncGithubStateFromMysqlSafe(1500);

  const rawInputToken = typeof options?.token === 'string' ? options.token.trim() : '';
  let activeToken: string | null = null;
  let tokenSource: 'input' | 'saved' | 'env' = 'saved';

  if (rawInputToken) {
    activeToken = rawInputToken;
    tokenSource = 'input';
    if (options?.saveToken) {
      saveEncryptedToken(rawInputToken);
      await saveGithubRepoConfigImmediate({});
    }
  } else {
    const effective = resolveEffectiveToken();
    activeToken = effective.token;
    tokenSource = effective.source === 'env' ? 'env' : 'saved';
  }

  if (!activeToken) {
    const hasStoredEnc = Boolean(readCurrentEncryptedTokenRecord());
    throw new Error(
      hasStoredEnc
        ? 'พบ Personal Access Token ที่บันทึกไว้จากเซิร์ฟเวอร์อื่น (คีย์เข้ารหัสไม่ตรงกับเครื่องนี้) กรุณากรอก Token ใหม่ในช่องด้านบนแล้วกดโหลดรายการ'
        : 'ยังไม่มี Personal Access Token สำหรับดึงรายการ Repository กรุณากรอก Token แล้วกดโหลดรายการ (หรือพิมพ์ชื่อ owner/repo สำหรับ Public Repo)'
    );
  }

  let account: { login: string; name: string; avatarUrl: string | null } | null = null;
  try {
    const userResp = await githubApiJson<GitHubUserApiResponse>('/user', activeToken);
    if (userResp.data?.login) {
      account = {
        login: String(userResp.data.login),
        name: String(userResp.data.name || userResp.data.login),
        avatarUrl: userResp.data.avatar_url || null,
      };
    }
  } catch {
    // Some strictly scoped tokens may restrict /user; continue to /user/repos
  }

  const collected: GitHubAccessibleRepoItem[] = [];
  const seen = new Set<string>();
  let accessScope: 'all_or_selected' | 'public_only' | 'empty' = 'all_or_selected';
  let userReposForbidden = false;

  for (let page = 1; page <= 3; page++) {
    try {
      const resp = await githubApiJson<GitHubRepoApiResponse[]>(
        `/user/repos?per_page=100&page=${page}&sort=updated&direction=desc&affiliation=owner,collaborator,organization_member`,
        activeToken
      );
      const list = Array.isArray(resp.data) ? resp.data : [];
      for (const rawRepo of list) {
        const mapped = mapGithubRepoItem(rawRepo);
        if (mapped && !seen.has(mapped.fullName)) {
          seen.add(mapped.fullName);
          collected.push(mapped);
        }
      }
      if (list.length < 100) break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (page === 1 && (msg.includes('403') || msg.includes('ไม่มีสิทธิ์') || msg.includes('Resource not accessible'))) {
        userReposForbidden = true;
        break;
      }
      if (page === 1) throw err;
      break;
    }
  }

  if (!account && collected.length > 0) {
    const fallbackOwner = loadGithubRepoConfig().owner || collected[0].owner;
    if (fallbackOwner) {
      account = { login: fallbackOwner, name: fallbackOwner, avatarUrl: null };
    }
  }

  // Fallback for "Public repositories"-only Fine-grained PATs
  if (collected.length === 0 && (userReposForbidden || account?.login)) {
    const targetLogin = account?.login || loadGithubRepoConfig().owner;
    if (targetLogin) {
      try {
        const pubResp = await githubApiJson<GitHubRepoApiResponse[]>(
          `/users/${encodeURIComponent(targetLogin)}/repos?per_page=100&sort=updated&direction=desc`,
          activeToken
        );
        const pubList = Array.isArray(pubResp.data) ? pubResp.data : [];
        for (const rawRepo of pubList) {
          const mapped = mapGithubRepoItem(rawRepo);
          if (mapped && !seen.has(mapped.fullName)) {
            seen.add(mapped.fullName);
            collected.push(mapped);
          }
        }
        if (userReposForbidden) {
          accessScope = 'public_only';
        }
      } catch {
        // ignore fallback error
      }
    }
  }

  if (collected.length === 0 && !userReposForbidden) {
    accessScope = 'empty';
  }

  const privateCount = collected.filter((r) => r.private).length;
  const publicCount = collected.length - privateCount;

  let message = '';
  if (accessScope === 'public_only') {
    message = `Token นี้เปิดสิทธิ์เฉพาะ Public Repositories · พบ ${collected.length} Public Repo`;
  } else if (collected.length === 0) {
    message = 'ไม่พบ Repository ที่ Token นี้เข้าถึงได้ (ตรวจสอบว่าเลือก Repo และเปิดสิทธิ์ Contents: Read-only แล้ว)';
  } else {
    message = `พบ ${collected.length} Repository ที่ Token นี้เข้าถึงได้ (Private ${privateCount} · Public ${publicCount})`;
  }

  return {
    ok: true,
    account,
    accessScope,
    tokenSource,
    totalCount: collected.length,
    privateCount,
    publicCount,
    repos: collected,
    message,
  };
}

export async function configureAndTestGithubRepo(options: {
  repo: string;
  branch?: string;
  sourceMode?: GitHubSourceMode;
  releaseTag?: string;
  subPath?: string;
  includeCore?: boolean;
  autoDeployOnCheck?: boolean;
  token?: string;
  clearToken?: boolean;
  actor: string;
}): Promise<{
  ok: boolean;
  message: string;
  github: GitHubPublicStatus;
  branches: string[];
  releases: Array<{ tag: string; name: string; publishedAt: string }>;
  repoInfo: {
    fullName: string;
    visibility: 'public' | 'private';
    defaultBranch: string;
    description: string;
  };
}> {
  const parsed = parseGithubRepoInput(options.repo);
  const sourceMode: GitHubSourceMode = options.sourceMode === 'release' ? 'release' : 'branch';
  const subPath = normalizeRepoSubPath(options.subPath);
  const requestedBranch = options.branch?.trim() || parsed.suggestedBranch || '';
  const requestedTag = options.releaseTag?.trim() ? validateGitRef(options.releaseTag.trim(), '') : '';

  await syncGithubStateFromMysqlSafe(1500);

  if (options.clearToken) {
    clearSavedGithubToken();
  } else if (typeof options.token === 'string' && options.token.trim().length > 0) {
    saveEncryptedToken(options.token.trim());
  }

  const effective = resolveEffectiveToken();
  const hasStoredEnc = Boolean(readCurrentEncryptedTokenRecord());
  if (!options.clearToken && !effective.token && hasStoredEnc) {
    throw new Error(
      'พบ Personal Access Token ที่บันทึกไว้จากเซิร์ฟเวอร์อื่น (คีย์เข้ารหัสไม่ตรงกับเครื่องนี้) กรุณากรอก Token ใหม่ในช่องตั้งค่าแล้วกดบันทึกเชื่อมต่อ'
    );
  }

  try {
    const repoResp = await githubApiJson<GitHubRepoApiResponse>(
      `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
      effective.token
    );

    const visibility: 'public' | 'private' = repoResp.data.private ? 'private' : 'public';
    const defaultBranch = repoResp.data.default_branch || 'main';
    const activeBranch = validateGitRef(requestedBranch || defaultBranch, defaultBranch);

    const [branchesResp, releasesResp] = await Promise.all([
      githubApiJson<Array<{ name: string }>>(
        `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/branches?per_page=30`,
        effective.token
      ).catch(() => ({ data: [] as Array<{ name: string }> })),
      githubApiJson<GitHubReleaseApiResponse[]>(
        `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/releases?per_page=10`,
        effective.token
      ).catch(() => ({ data: [] as GitHubReleaseApiResponse[] })),
    ]);

    const branches = Array.isArray(branchesResp.data) ? branchesResp.data.map((b) => b.name).filter(Boolean) : [];
    if (!branches.includes(activeBranch)) branches.unshift(activeBranch);

    const releases = Array.isArray(releasesResp.data)
      ? releasesResp.data.map((r) => ({
          tag: r.tag_name,
          name: r.name || r.tag_name,
          publishedAt: r.published_at || '',
        }))
      : [];

    // Fetch latest commit/release info immediately so dashboard displays fresh remote state
    const remoteMeta = await fetchRemoteRefMetadata(
      parsed.owner,
      parsed.repo,
      sourceMode,
      activeBranch,
      requestedTag,
      effective.token
    );

    remoteRefEtagCache.clear();
    lastLoggedPendingCommitKey = null;
    autoRateLimitBackoffUntil = 0;

    const nextIncludeCore = Boolean(options.includeCore);
    const saveRes = await saveGithubRepoConfigImmediate({
      enabled: true,
      repo: parsed.fullRepo,
      owner: parsed.owner,
      name: parsed.repo,
      branch: activeBranch,
      sourceMode,
      releaseTag: requestedTag,
      subPath,
      includeCore: nextIncludeCore,
      autoDeployOnCheck: Boolean(options.autoDeployOnCheck),
      lastCheckedAt: formatDateTimeSQL(getBangkokNow()),
      lastRemoteCommitSha: remoteMeta.commitSha,
      lastRemoteCommitMessage: remoteMeta.commitMessage,
      lastRemoteCommitDate: remoteMeta.commitDate,
      lastRemoteAuthor: remoteMeta.commitAuthor,
      lastRemoteReleaseTag: remoteMeta.releaseTag,
      lastRepoVisibility: visibility,
      lastError: null,
      lastIgnoredCommitSha: null,
      lastCheckSkipReason: null,
    });
    const saved = saveRes.config;

    appendUpdateLog({
      category: 'security',
      level: 'success',
      action: 'GITHUB_REPO_CONNECTED',
      actor: options.actor,
      detail: `เชื่อมต่อ GitHub ${parsed.fullRepo} (${visibility}, ${sourceMode === 'release' ? `release:${remoteMeta.releaseTag || 'latest'}` : `branch:${activeBranch}`}, storage:${saveRes.mysqlSaved ? 'mysql' : 'local'}) สำเร็จ`,
    });

    const storageSuffix = saveRes.mysqlSaved ? ' และบันทึกลงฐานข้อมูล MySQL แล้ว' : '';
    emitGithubStatusChange('connect');

    const savedRemoteSha = normalizeCommitSha(saved.lastRemoteCommitSha);
    const savedSyncedSha = normalizeCommitSha(saved.lastSyncedCommitSha);
    return {
      ok: true,
      message: `เชื่อมต่อ GitHub (${parsed.fullRepo} · ${visibility === 'private' ? 'Private Repository' : 'Public Repository'}) สำเร็จ${storageSuffix}`,
      github: {
        ...saved,
        hasToken: Boolean(effective.token),
        tokenSource: effective.source,
        tokenMasked: effective.masked,
        hasStoredEncryptedToken: Boolean(readCurrentEncryptedTokenRecord()),
        tokenDecryptMismatch: false,
        hasPendingUpdate: Boolean(savedRemoteSha && savedRemoteSha !== savedSyncedSha),
        storageSource: saveRes.mysqlSaved ? 'mysql' : 'local',
        mysqlSaved: saveRes.mysqlSaved,
        mysqlError: saveRes.mysqlError ?? null,
      },
      branches,
      releases,
      repoInfo: {
        fullName: repoResp.data.full_name || parsed.fullRepo,
        visibility,
        defaultBranch,
        description: repoResp.data.description || '',
      },
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'เชื่อมต่อ GitHub ไม่สำเร็จ';
    await saveGithubRepoConfigImmediate({
      lastError: errMsg,
      lastCheckedAt: formatDateTimeSQL(getBangkokNow()),
    });
    appendUpdateLog({
      category: 'error',
      level: 'error',
      action: 'GITHUB_CONNECT_FAILED',
      actor: options.actor,
      detail: `เชื่อมต่อ ${parsed.fullRepo} ไม่สำเร็จ: ${errMsg}`,
    });
    throw new Error(errMsg);
  }
}

async function fetchRemoteRefMetadata(
  owner: string,
  repo: string,
  sourceMode: GitHubSourceMode,
  branch: string,
  releaseTag: string,
  token: string | null,
  useConditionalCache = false
): Promise<RemoteRefMetadata> {
  const cacheKey = `${owner}/${repo}:${sourceMode}:${branch}:${releaseTag}:${token ? 'auth' : 'anon'}`;
  const cached = useConditionalCache ? remoteRefEtagCache.get(cacheKey) : undefined;

  if (sourceMode === 'release') {
    const relPath = releaseTag
      ? `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/tags/${encodeURIComponent(releaseTag)}`
      : `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`;
    const relResp = await githubApiJsonConditional<GitHubReleaseApiResponse>(
      relPath,
      token,
      cached?.etag || null
    );
    if (relResp.notModified && cached) {
      cached.checkedAt = Date.now();
      return cached.meta;
    }
    const relData = relResp.data as GitHubReleaseApiResponse;
    const tag = relData.tag_name;
    const commitResp = await githubApiJson<GitHubCommitApiResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(tag)}`,
      token
    );
    const meta: RemoteRefMetadata = {
      ref: tag,
      commitSha: normalizeCommitSha(commitResp.data.sha) || commitResp.data.sha,
      commitMessage: normalizeCommitMessage(relData.name || commitResp.data.commit?.message || tag),
      commitAuthor: commitResp.data.commit?.author?.name || commitResp.data.author?.login || owner,
      commitDate: commitResp.data.commit?.author?.date || relData.published_at || '',
      releaseTag: tag,
    };
    pruneRemoteRefEtagCache();
    remoteRefEtagCache.set(cacheKey, { etag: relResp.etag, meta, checkedAt: Date.now() });
    return meta;
  }

  const cleanBranch = validateGitRef(branch, 'main');
  const commitPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${cleanBranch
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/')}`;
  const commitResp = await githubApiJsonConditional<GitHubCommitApiResponse>(
    commitPath,
    token,
    cached?.etag || null
  );
  if (commitResp.notModified && cached) {
    cached.checkedAt = Date.now();
    return cached.meta;
  }
  const cData = commitResp.data as GitHubCommitApiResponse;
  const meta: RemoteRefMetadata = {
    ref: cleanBranch,
    commitSha: normalizeCommitSha(cData.sha) || cData.sha,
    commitMessage: normalizeCommitMessage(cData.commit?.message || ''),
    commitAuthor: cData.commit?.author?.name || cData.author?.login || owner,
    commitDate: cData.commit?.author?.date || '',
    releaseTag: null,
  };
  pruneRemoteRefEtagCache();
  remoteRefEtagCache.set(cacheKey, { etag: commitResp.etag, meta, checkedAt: Date.now() });
  return meta;
}

interface GitHubCompareApiResponse {
  status?: string;
  ahead_by?: number;
  behind_by?: number;
  total_commits?: number;
  files?: Array<{
    filename?: string;
    previous_filename?: string;
    status?: string;
  }>;
}

type CommitDeployabilityResult = {
  kind: 'deployable' | 'ignored_only' | 'core_only' | 'behind' | 'unknown';
  deployableCount: number;
  coreCount: number;
  ignoredCount: number;
  reason: string | null;
};

const commitCompareCache = new Map<string, CommitDeployabilityResult>();

async function inspectGithubCommitDeployability(
  cfg: GitHubRepoConfig,
  baseSha: string | null,
  headSha: string,
  token: string | null
): Promise<CommitDeployabilityResult> {
  const normBase = normalizeCommitSha(baseSha);
  const normHead = normalizeCommitSha(headSha);
  if (!normBase || !normHead || normBase === normHead) {
    return { kind: 'unknown', deployableCount: 0, coreCount: 0, ignoredCount: 0, reason: null };
  }

  const subPrefix = cfg.subPath ? normalizeRepoSubPath(cfg.subPath) : '';
  const cacheKey = `${cfg.owner}/${cfg.name}:${normBase}:${normHead}:${subPrefix}:${cfg.includeCore ? '1' : '0'}`;
  const cached = commitCompareCache.get(cacheKey);
  if (cached) return cached;

  try {
    const comparePath = `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.name)}/compare/${encodeURIComponent(normBase)}...${encodeURIComponent(normHead)}`;
    const resp = await githubApiJson<GitHubCompareApiResponse>(comparePath, token);
    const data = resp.data || {};
    const status = String(data.status || '').toLowerCase();
    const aheadBy = Number(data.ahead_by || 0);
    const files = Array.isArray(data.files) ? data.files : [];

    // GitHub compare caps files[] at 300 entries; if hit, treat conservatively as deployable
    if (files.length >= 300) {
      const res: CommitDeployabilityResult = {
        kind: 'deployable',
        deployableCount: files.length,
        coreCount: 0,
        ignoredCount: 0,
        reason: null,
      };
      commitCompareCache.set(cacheKey, res);
      return res;
    }

    if (status === 'identical' || (aheadBy === 0 && status === 'behind')) {
      const res: CommitDeployabilityResult = {
        kind: status === 'behind' ? 'behind' : 'ignored_only',
        deployableCount: 0,
        coreCount: 0,
        ignoredCount: 0,
        reason: status === 'behind' ? 'remote_behind' : 'identical',
      };
      commitCompareCache.set(cacheKey, res);
      return res;
    }

    if (files.length === 0) {
      const res: CommitDeployabilityResult = {
        kind: 'ignored_only',
        deployableCount: 0,
        coreCount: 0,
        ignoredCount: 0,
        reason: 'no_file_changes',
      };
      commitCompareCache.set(cacheKey, res);
      return res;
    }

    let deployableCount = 0;
    let coreCount = 0;
    let ignoredCount = 0;

    for (const f of files) {
      const candidates = [f.filename, f.previous_filename].filter(Boolean) as string[];
      let counted = false;
      for (const rawPath of candidates) {
        let rel = normalizeUnixRelPath(rawPath);
        if (subPrefix) {
          if (rel === subPrefix || !rel.startsWith(`${subPrefix}/`)) {
            continue;
          }
          rel = rel.slice(subPrefix.length + 1);
        }
        if (shouldSkipGithubRelPath(rel)) {
          continue;
        }
        counted = true;
        const cat = classifyFileCategory(rel);
        if (cat === 'D_CORE_WORKER') {
          coreCount++;
          if (cfg.includeCore) {
            deployableCount++;
          }
        } else {
          deployableCount++;
        }
      }
      if (!counted) {
        ignoredCount++;
      }
    }

    let result: CommitDeployabilityResult;
    if (deployableCount > 0) {
      result = { kind: 'deployable', deployableCount, coreCount, ignoredCount, reason: null };
    } else if (coreCount > 0 && !cfg.includeCore) {
      result = { kind: 'core_only', deployableCount: 0, coreCount, ignoredCount, reason: 'core_only' };
    } else {
      result = { kind: 'ignored_only', deployableCount: 0, coreCount, ignoredCount, reason: 'ignored_only' };
    }
    if (commitCompareCache.size > 120) {
      const oldest = commitCompareCache.keys().next().value;
      if (oldest) commitCompareCache.delete(oldest);
    }
    commitCompareCache.set(cacheKey, result);
    return result;
  } catch {
    return { kind: 'unknown', deployableCount: 0, coreCount: 0, ignoredCount: 0, reason: null };
  }
}

function getEffectiveAutoIntervalMs(overrideMinMs?: number, hasAuthToken = true): number {
  const minFloorMs = hasAuthToken ? 60_000 : 5 * 60_000;
  const policyMins = Math.max(1, Math.min(1440, Number(getUpdatePolicy().checkIntervalMinutes || 1)));
  const policyMs = Math.max(minFloorMs, policyMins * 60_000);
  if (typeof overrideMinMs === 'number' && Number.isFinite(overrideMinMs) && overrideMinMs > 0) {
    return Math.max(minFloorMs, Math.min(overrideMinMs, policyMs));
  }
  return policyMs;
}

export async function autoCheckGithubRemoteSilent(options?: {
  minIntervalMs?: number;
  actor?: string;
}): Promise<{ checked: boolean; hasUpdate: boolean; status: GitHubPublicStatus }> {
  if (autoCheckInflight) {
    return autoCheckInflight;
  }

  if (!getUpdatePolicy().autoCheckEnabled) {
    const status = getGithubPublicStatus();
    return { checked: false, hasUpdate: status.hasPendingUpdate, status };
  }

  const now = Date.now();
  const hasAuthToken = Boolean(resolveEffectiveToken().token);
  const minIntervalMs = getEffectiveAutoIntervalMs(options?.minIntervalMs, hasAuthToken);
  if (now < autoRateLimitBackoffUntil || (lastAutoCheckAttemptAt > 0 && now - lastAutoCheckAttemptAt < minIntervalMs)) {
    const status = getGithubPublicStatus();
    return { checked: false, hasUpdate: status.hasPendingUpdate, status };
  }

  const cfgPre = loadGithubRepoConfig();
  const persistedLastCheckedMs = parseTimestampMs(cfgPre.lastCheckedAt, 'bangkok');
  if (Number.isFinite(persistedLastCheckedMs) && now - persistedLastCheckedMs < minIntervalMs) {
    lastAutoCheckAttemptAt = persistedLastCheckedMs;
    const status = getGithubPublicStatus();
    return { checked: false, hasUpdate: status.hasPendingUpdate, status };
  }

  const lock = getUpdateLockState();
  if (lock.locked) {
    const status = getGithubPublicStatus();
    return { checked: false, hasUpdate: status.hasPendingUpdate, status };
  }

  autoCheckInflight = (async () => {
    lastAutoCheckAttemptAt = Date.now();
    try {
      if (Date.now() - lastAutoCheckMysqlSyncAt > 20_000) {
        lastAutoCheckMysqlSyncAt = Date.now();
        await syncGithubStateFromMysqlSafe(1000);
      }

      const cfg = loadGithubRepoConfig();
      if (!cfg.enabled || !cfg.owner || !cfg.name) {
        const status = getGithubPublicStatus();
        return { checked: false, hasUpdate: false, status };
      }

      const freshLastCheckedMs = parseTimestampMs(cfg.lastCheckedAt, 'bangkok');
      if (Number.isFinite(freshLastCheckedMs) && Date.now() - freshLastCheckedMs < minIntervalMs) {
        const status = getGithubPublicStatus();
        return { checked: false, hasUpdate: status.hasPendingUpdate, status };
      }

      const effective = resolveEffectiveToken();
      const hasStoredEnc = Boolean(readCurrentEncryptedTokenRecord());
      if (!effective.token && (hasStoredEnc || cfg.lastRepoVisibility === 'private')) {
        const status = getGithubPublicStatus();
        return { checked: false, hasUpdate: status.hasPendingUpdate, status };
      }

      const meta = await fetchRemoteRefMetadata(
        cfg.owner,
        cfg.name,
        cfg.sourceMode,
        cfg.branch,
        cfg.releaseTag,
        effective.token,
        true
      );

      const nextSha = normalizeCommitSha(meta.commitSha);
      const prevRemoteSha = normalizeCommitSha(cfg.lastRemoteCommitSha);
      const prevSyncedSha = normalizeCommitSha(cfg.lastSyncedCommitSha);
      const prevNotifiedSha = normalizeCommitSha(cfg.lastNotifiedCommitSha);
      const prevIgnoredSha = normalizeCommitSha(cfg.lastIgnoredCommitSha);
      const prevPending = getGithubPublicStatus().hasPendingUpdate;
      const nextMsg = normalizeCommitMessage(meta.commitMessage);
      const prevMsg = normalizeCommitMessage(cfg.lastRemoteCommitMessage);
      const nextTag = meta.releaseTag || null;
      const prevTag = cfg.lastRemoteReleaseTag || null;

      let nextSyncedSha = prevSyncedSha;
      let nextSyncedAt = cfg.lastSyncedAt;
      let nextSyncedTag = cfg.lastSyncedReleaseTag;
      let nextIgnoredSha: string | null = prevIgnoredSha;
      let nextSkipReason: string | null = cfg.lastCheckSkipReason ?? null;
      let nextNotifiedSha: string | null = prevNotifiedSha;
      let hasActionableUpdate = false;

      if (nextSha && nextSha === prevSyncedSha) {
        nextIgnoredSha = null;
        nextSkipReason = null;
        nextNotifiedSha = null;
        lastLoggedPendingCommitKey = null;
      } else if (nextSha && prevSyncedSha) {
        const dep = await inspectGithubCommitDeployability(cfg, prevSyncedSha, nextSha, effective.token);
        if (dep.kind === 'ignored_only') {
          // Empty commit, identical tree, or only non-deployable/protected files changed — silently advance synced SHA
          nextSyncedSha = nextSha;
          nextSyncedTag = nextTag;
          nextSyncedAt = formatDateTimeSQL(getBangkokNow());
          nextIgnoredSha = null;
          nextSkipReason = null;
          nextNotifiedSha = null;
          lastLoggedPendingCommitKey = null;
        } else if (dep.kind === 'core_only' || dep.kind === 'behind') {
          nextIgnoredSha = nextSha;
          nextSkipReason = dep.reason;
          lastLoggedPendingCommitKey = null;
        } else {
          hasActionableUpdate = true;
          nextIgnoredSha = null;
          nextSkipReason = null;
        }
      } else if (nextSha) {
        hasActionableUpdate = true;
        nextIgnoredSha = null;
        nextSkipReason = null;
      }

      const pendingKey = nextSha ? `${cfg.repo}:${nextSha}` : null;
      const shouldLogNewCommit =
        hasActionableUpdate &&
        Boolean(nextSha) &&
        nextSha !== prevNotifiedSha &&
        pendingKey !== lastLoggedPendingCommitKey;

      if (shouldLogNewCommit && nextSha) {
        nextNotifiedSha = nextSha;
        lastLoggedPendingCommitKey = pendingKey;
      }

      const remoteChanged = nextSha !== prevRemoteSha;
      const stateChanged =
        remoteChanged ||
        nextSyncedSha !== prevSyncedSha ||
        nextIgnoredSha !== prevIgnoredSha ||
        nextSkipReason !== (cfg.lastCheckSkipReason ?? null) ||
        nextMsg !== prevMsg ||
        nextTag !== prevTag ||
        Boolean(cfg.lastError);

      await saveGithubRepoConfigImmediate({
        lastCheckedAt: formatDateTimeSQL(getBangkokNow()),
        lastRemoteCommitSha: nextSha,
        lastRemoteCommitMessage: nextMsg,
        lastRemoteCommitDate: meta.commitDate,
        lastRemoteAuthor: meta.commitAuthor,
        lastRemoteReleaseTag: nextTag,
        lastSyncedCommitSha: nextSyncedSha,
        lastSyncedReleaseTag: nextSyncedTag,
        lastSyncedAt: nextSyncedAt,
        lastNotifiedCommitSha: nextNotifiedSha,
        lastIgnoredCommitSha: nextIgnoredSha,
        lastCheckSkipReason: nextSkipReason,
        lastError: null,
      });

      if (shouldLogNewCommit && nextSha) {
        const shortRemote = nextSha.slice(0, 7);
        appendUpdateLog({
          category: 'update',
          level: 'info',
          action: 'GITHUB_REMOTE_CHECK',
          actor: options?.actor || 'auto-watcher',
          detail: `ตรวจพบ Commit ใหม่บน GitHub อัตโนมัติ ${cfg.repo} (${shortRemote}: ${nextMsg})`,
        });
      }

      const nextStatus = getGithubPublicStatus();
      const shouldEmit =
        stateChanged &&
        (nextStatus.hasPendingUpdate !== prevPending ||
          nextSyncedSha !== prevSyncedSha ||
          remoteChanged ||
          nextMsg !== prevMsg ||
          nextTag !== prevTag);
      const status = shouldEmit
        ? emitGithubStatusChange('auto-check')
        : nextStatus;
      return {
        checked: true,
        hasUpdate: status.hasPendingUpdate,
        status,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Rate Limit')) {
        autoRateLimitBackoffUntil = Math.max(autoRateLimitBackoffUntil, Date.now() + 10 * 60_000);
      }
      const status = getGithubPublicStatus();
      return {
        checked: false,
        hasUpdate: status.hasPendingUpdate,
        status,
      };
    } finally {
      autoCheckInflight = null;
    }
  })();

  return autoCheckInflight;
}

export async function checkGithubRemoteUpdates(actor = 'admin'): Promise<{
  ok: boolean;
  hasUpdate: boolean;
  message: string;
  github: GitHubPublicStatus;
}> {
  const jobId = `gh_check_${Date.now()}`;
  const startedAt = formatDateTimeSQL(getBangkokNow());

  updateProgress({
    active: true,
    jobId,
    mode: 'full',
    operation: 'github-check',
    stage: 'locking',
    percent: 15,
    downloadProgress: 10,
    verificationProgress: 0,
    deploymentProgress: 0,
    healthCheckStatus: 'pending',
    message: 'กำลังเตรียมตรวจสอบ Commit ล่าสุดบน GitHub...',
    stepDetail: 'ซิงค์สถานะ Repository จากฐานข้อมูล',
    startedAt,
    finishedAt: null,
    error: null,
  });

  let skipMysqlErrorPersist = false;
  try {
    await syncGithubStateFromMysqlSafe(1500);
    const cfg = loadGithubRepoConfig();
    if (!cfg.enabled || !cfg.owner || !cfg.name) {
      throw new Error('ยังไม่ได้เชื่อมต่อ GitHub Repository กรุณากรอกข้อมูลและทดสอบการเชื่อมต่อก่อน');
    }

    const effective = resolveEffectiveToken();
    const hasStoredEnc = Boolean(readCurrentEncryptedTokenRecord());
    const tokenMismatch = Boolean(!effective.token && hasStoredEnc);

    if (actor === 'auto-scheduler' && !effective.token && (cfg.lastRepoVisibility === 'private' || hasStoredEnc)) {
      const publicStatus = getGithubPublicStatus();
      updateProgress({
        active: false,
        operation: null,
        stage: 'idle',
        percent: 0,
        downloadProgress: 0,
        verificationProgress: 0,
        deploymentProgress: 0,
        healthCheckStatus: 'pending',
        message: 'พร้อมรับการอัปเดต',
        stepDetail: null,
        startedAt: null,
        finishedAt: null,
        error: null,
      });
      return {
        ok: true,
        hasUpdate: publicStatus.hasPendingUpdate,
        message: 'ข้ามการตรวจอัตโนมัติ (ไม่มี Token ที่ถอดรหัสได้บนเครื่องนี้)',
        github: publicStatus,
      };
    }

    if (tokenMismatch) {
      skipMysqlErrorPersist = true;
      throw new Error(
        'พบ Personal Access Token ที่บันทึกไว้จากเซิร์ฟเวอร์อื่น (คีย์เข้ารหัสไม่ตรงกับเครื่องนี้) กรุณากรอก Token ใหม่ในตั้งค่าเชื่อมต่อแล้วบันทึก'
      );
    }

    const targetRefLabel = cfg.sourceMode === 'release' ? (cfg.releaseTag || 'latest release') : cfg.branch;
    updateProgress({
      stage: 'downloading',
      percent: 45,
      downloadProgress: 50,
      message: `กำลังเชื่อมต่อ GitHub API (${cfg.repo})...`,
      stepDetail: `ดึง Commit ล่าสุดของ ${targetRefLabel}`,
    });

    const isAuto = actor === 'auto-scheduler';
    const meta = await fetchRemoteRefMetadata(
      cfg.owner,
      cfg.name,
      cfg.sourceMode,
      cfg.branch,
      cfg.releaseTag,
      effective.token,
      isAuto
    );

    const nextSha = normalizeCommitSha(meta.commitSha) || meta.commitSha;
    const prevRemoteSha = normalizeCommitSha(cfg.lastRemoteCommitSha);
    const prevSyncedSha = normalizeCommitSha(cfg.lastSyncedCommitSha);
    const prevNotifiedSha = normalizeCommitSha(cfg.lastNotifiedCommitSha);
    const nextMsg = normalizeCommitMessage(meta.commitMessage);

    const shortRemote = nextSha.slice(0, 7);
    const shortLocal = prevSyncedSha ? prevSyncedSha.slice(0, 7) : 'ยังไม่เคยซิงค์';
    updateProgress({
      stage: 'verifying',
      percent: 80,
      downloadProgress: 100,
      verificationProgress: 80,
      message: `กำลังเปรียบเทียบ Commit SHA (${shortRemote}) และบันทึกสถานะ...`,
      stepDetail: `Remote ${shortRemote} เทียบกับ Local ${shortLocal}`,
    });

    let hasUpdate = nextSha !== prevSyncedSha;
    let nextSyncedSha = prevSyncedSha;
    let nextSyncedTag = cfg.lastSyncedReleaseTag;
    let nextSyncedAt = cfg.lastSyncedAt;
    let nextIgnoredSha: string | null = null;
    let nextSkipReason: string | null = null;
    let nextNotifiedSha: string | null = prevNotifiedSha;

    if (!hasUpdate) {
      nextNotifiedSha = null;
      lastLoggedPendingCommitKey = null;
    } else if (prevSyncedSha) {
      const dep = await inspectGithubCommitDeployability(cfg, prevSyncedSha, nextSha, effective.token);
      if (dep.kind === 'ignored_only') {
        hasUpdate = false;
        nextSyncedSha = nextSha;
        nextSyncedTag = meta.releaseTag;
        nextSyncedAt = formatDateTimeSQL(getBangkokNow());
        nextNotifiedSha = null;
        lastLoggedPendingCommitKey = null;
      } else if (dep.kind === 'core_only') {
        hasUpdate = false;
        nextIgnoredSha = nextSha;
        nextSkipReason = 'core_only';
        lastLoggedPendingCommitKey = null;
      } else if (dep.kind === 'behind') {
        hasUpdate = false;
        nextIgnoredSha = nextSha;
        nextSkipReason = 'remote_behind';
        lastLoggedPendingCommitKey = null;
      }
    }

    const isNewRemoteCommit = nextSha !== prevRemoteSha;
    const metaChanged =
      isNewRemoteCommit ||
      nextSyncedSha !== prevSyncedSha ||
      nextIgnoredSha !== normalizeCommitSha(cfg.lastIgnoredCommitSha) ||
      nextMsg !== normalizeCommitMessage(cfg.lastRemoteCommitMessage) ||
      (meta.releaseTag || null) !== (cfg.lastRemoteReleaseTag || null) ||
      Boolean(cfg.lastError);

    const pendingKey = `${cfg.repo}:${nextSha}`;
    const shouldLog =
      !isAuto || (hasUpdate && nextSha !== prevNotifiedSha && pendingKey !== lastLoggedPendingCommitKey);
    if (hasUpdate && shouldLog) {
      nextNotifiedSha = nextSha;
      lastLoggedPendingCommitKey = pendingKey;
    }

    const saveRes = await saveGithubRepoConfigImmediate({
      lastCheckedAt: formatDateTimeSQL(getBangkokNow()),
      lastRemoteCommitSha: nextSha,
      lastRemoteCommitMessage: nextMsg,
      lastRemoteCommitDate: meta.commitDate,
      lastRemoteAuthor: meta.commitAuthor,
      lastRemoteReleaseTag: meta.releaseTag,
      lastSyncedCommitSha: nextSyncedSha,
      lastSyncedReleaseTag: nextSyncedTag,
      lastSyncedAt: nextSyncedAt,
      lastNotifiedCommitSha: nextNotifiedSha,
      lastIgnoredCommitSha: nextIgnoredSha,
      lastCheckSkipReason: nextSkipReason,
      lastError: null,
    });
    const saved = saveRes.config;

    if (shouldLog) {
      appendUpdateLog({
        category: 'update',
        level: 'info',
        action: 'GITHUB_REMOTE_CHECK',
        actor,
        detail: hasUpdate
          ? `ตรวจพบ Commit ใหม่บน GitHub ${cfg.repo} (${shortRemote}: ${nextMsg})`
          : nextSkipReason === 'core_only'
            ? `Commit ${shortRemote} แก้ไขเฉพาะ Backend Core (ข้ามการแจ้งเตือนเพราะปิดตัวเลือกรวม Core)`
            : nextSkipReason === 'remote_behind'
              ? `Commit ${shortRemote} เก่ากว่าเวอร์ชันที่ซิงค์อยู่แล้ว`
              : `Repository ${cfg.repo} ตรงกับสถานะซิงค์ล่าสุด (${shortRemote})`,
      });
    }

    const finalMsg = hasUpdate
      ? `พบการอัปเดตใหม่บน GitHub (${shortRemote}: ${nextMsg})`
      : nextSkipReason === 'core_only'
        ? `Commit ${shortRemote} แก้ไขเฉพาะ Backend Core (เปิด "รวมอัปเดต Backend Core" หากต้องการอัปเดต)`
        : nextSkipReason === 'remote_behind'
          ? `โค้ดปัจจุบันใหม่กว่า Commit บน GitHub (${shortRemote})`
          : `โค้ดตรงกับ Commit ล่าสุดบน GitHub แล้ว (${shortRemote})`;

    updateProgress({
      active: false,
      operation: 'github-check',
      stage: 'completed',
      percent: 100,
      downloadProgress: 100,
      verificationProgress: 100,
      healthCheckStatus: 'passed',
      message: finalMsg,
      stepDetail: hasUpdate
        ? `พบ Commit ใหม่ ${shortRemote} · ${nextMsg}`
        : `เป็นเวอร์ชันล่าสุดแล้ว (${shortRemote})`,
      finishedAt: formatDateTimeSQL(getBangkokNow()),
      error: null,
    });
    if (!isAuto || metaChanged || hasUpdate) {
      emitGithubStatusChange(isAuto ? 'auto-scheduler' : 'manual-check');
    }

    return {
      ok: true,
      hasUpdate,
      message: finalMsg,
      github: {
        ...saved,
        hasToken: Boolean(effective.token),
        tokenSource: effective.source,
        tokenMasked: effective.masked,
        hasStoredEncryptedToken: hasStoredEnc,
        tokenDecryptMismatch: false,
        hasPendingUpdate: hasUpdate,
        storageSource: saveRes.mysqlSaved ? 'mysql' : 'local',
        mysqlSaved: saveRes.mysqlSaved,
        mysqlError: saveRes.mysqlError ?? null,
      },
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'ตรวจสอบอัปเดตจาก GitHub ไม่สำเร็จ';
    const cfg = loadGithubRepoConfig();
    if (!skipMysqlErrorPersist && cfg.enabled && cfg.repo) {
      await saveGithubRepoConfigImmediate({ lastError: errMsg }).catch(() => undefined);
    }
    updateProgress({
      active: false,
      operation: 'github-check',
      stage: 'failed',
      percent: 100,
      healthCheckStatus: 'failed',
      message: errMsg,
      stepDetail: 'ตรวจสอบ Commit ใหม่ไม่สำเร็จ',
      finishedAt: formatDateTimeSQL(getBangkokNow()),
      error: errMsg,
    });
    throw new Error(errMsg);
  }
}

export async function stageGithubRepositoryPreview(
  actor = 'admin',
  internalOpts?: {
    ownerJobId?: string;
    operation?: 'github-diff' | 'github-sync';
    percentStart?: number;
    percentEnd?: number;
    keepActiveOnSuccess?: boolean;
  }
): Promise<GitHubStagedPreview> {
  const op = internalOpts?.operation || 'github-diff';
  const ownerJobId = internalOpts?.ownerJobId;
  const pStart = internalOpts?.percentStart ?? 0;
  const pEnd = internalOpts?.percentEnd ?? 100;
  const scalePct = (ratio: number) => Math.round(pStart + (pEnd - pStart) * Math.max(0, Math.min(1, ratio)));

  await syncGithubStateFromMysqlSafe(1500);
  const cfg = loadGithubRepoConfig();
  if (!cfg.enabled || !cfg.owner || !cfg.name) {
    throw new Error('ยังไม่ได้เชื่อมต่อ GitHub Repository กรุณาตั้งค่าและทดสอบการเชื่อมต่อก่อน');
  }

  ensureGithubDirs();
  const effective = resolveEffectiveToken();
  const hasStoredEnc = Boolean(readCurrentEncryptedTokenRecord());
  if (!effective.token && hasStoredEnc) {
    throw new Error(
      'พบ Personal Access Token ที่บันทึกไว้จากเซิร์ฟเวอร์อื่น (คีย์เข้ารหัสไม่ตรงกับเครื่องนี้) กรุณากรอก Token ใหม่ในตั้งค่าเชื่อมต่อแล้วบันทึก'
    );
  }

  updateProgress(
    {
      active: true,
      jobId: ownerJobId || `gh_diff_${Date.now()}`,
      mode: 'full',
      operation: op,
      stage: 'downloading',
      percent: scalePct(0.08),
      downloadProgress: 10,
      verificationProgress: 0,
      deploymentProgress: 0,
      healthCheckStatus: 'pending',
      message: `กำลังตรวจสอบ Commit ล่าสุดและดาวน์โหลดแพ็กเกจ (${cfg.repo})...`,
      stepDetail: 'ดึงข้อมูล Commit Ref จาก GitHub API',
      startedAt: formatDateTimeSQL(getBangkokNow()),
      finishedAt: null,
      error: null,
    },
    ownerJobId
  );

  try {
    const meta = await fetchRemoteRefMetadata(
      cfg.owner,
      cfg.name,
      cfg.sourceMode,
      cfg.branch,
      cfg.releaseTag,
      effective.token
    );

    updateProgress(
      {
        stage: 'downloading',
        percent: scalePct(0.16),
        downloadProgress: 18,
        message: `กำลังดาวน์โหลด Tarball จาก GitHub (${meta.commitSha.slice(0, 7)})...`,
        stepDetail: `กำลังดาวน์โหลดแพ็กเกจ ${cfg.repo}@${meta.commitSha.slice(0, 7)}`,
      },
      ownerJobId
    );

    const tarballBuf = await downloadGithubTarballBuffer(
      cfg.owner,
      cfg.name,
      meta.commitSha,
      effective.token,
      ({ receivedBytes, totalBytes }) => {
        const dlRatio = totalBytes > 0 ? Math.min(1, receivedBytes / totalBytes) : 0.6;
        const dlPct = Math.round(18 + dlRatio * 82);
        const detail =
          totalBytes > 0
            ? `ดาวน์โหลดแล้ว ${formatBytesShort(receivedBytes)} / ${formatBytesShort(totalBytes)} (${Math.round(dlRatio * 100)}%)`
            : `ดาวน์โหลดแล้ว ${formatBytesShort(receivedBytes)}`;
        updateProgress(
          {
            stage: 'downloading',
            percent: scalePct(0.16 + dlRatio * 0.34),
            downloadProgress: dlPct,
            stepDetail: detail,
          },
          ownerJobId
        );
      }
    );

    updateProgress(
      {
        stage: 'verifying',
        percent: scalePct(0.54),
        downloadProgress: 100,
        verificationProgress: 15,
        message: `กำลังแตกไฟล์แพ็กเกจ (${formatBytesShort(tarballBuf.length)}) และตรวจความปลอดภัย...`,
        stepDetail: `ดาวน์โหลดสำเร็จ (${formatBytesShort(tarballBuf.length)}) · กำลังแตกไฟล์ .tar.gz`,
      },
      ownerJobId
    );

    try {
      if (fs.existsSync(GITHUB_STAGING_DIR)) {
        const oldEntries = fs
          .readdirSync(GITHUB_STAGING_DIR)
          .filter((name) => /^gh_/.test(name))
          .map((name) => {
            const full = path.join(GITHUB_STAGING_DIR, name);
            try {
              return { full, mtimeMs: fs.statSync(full).mtimeMs };
            } catch {
              return null;
            }
          })
          .filter((x): x is { full: string; mtimeMs: number } => Boolean(x))
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (let i = 2; i < oldEntries.length; i++) {
          fs.rmSync(oldEntries[i].full, { recursive: true, force: true });
        }
      }
    } catch {
      // ignore staging cleanup errors
    }

    const stagingId = `gh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const rawExtractDir = path.join(GITHUB_STAGING_DIR, `${stagingId}_raw`);
    const stageFilesDir = path.join(GITHUB_STAGING_DIR, stagingId);
    const tmpArchive = path.join(GITHUB_STAGING_DIR, `${stagingId}.tar.gz`);

    fs.mkdirSync(rawExtractDir, { recursive: true });
    fs.mkdirSync(stageFilesDir, { recursive: true });
    fs.writeFileSync(tmpArchive, tarballBuf);

    const blockedItems: Array<{ path: string; reason: string }> = [];

    try {
      await tar.x({
        file: tmpArchive,
        cwd: rawExtractDir,
        preservePaths: false,
        strict: true,
        strip: 1, // Strip GitHub top-level wrapper folder <owner>-<repo>-<sha>/
        filter: (entryPath, entry) => {
          const norm = normalizeUnixRelPath(entryPath).replace(/^\.\//, '');
          const parts = norm.split('/');
          const relAfterStrip = parts.slice(1).join('/');
          const entryType = (entry as unknown as { type?: string }).type || 'File';

          if (entryType !== 'File' && entryType !== 'Directory') {
            blockedItems.push({ path: relAfterStrip || norm, reason: `Unsafe archive entry (${entryType}) rejected` });
            return false;
          }
          if (!norm || norm.includes('..') || path.isAbsolute(entryPath)) {
            blockedItems.push({ path: entryPath, reason: 'Path traversal rejected' });
            return false;
          }
          if (!relAfterStrip) return true;
          if (isProtectedPath(relAfterStrip)) {
            blockedItems.push({ path: relAfterStrip, reason: 'Protected Category-F path skipped' });
            return false;
          }
          return true;
        },
      });
    } finally {
      if (fs.existsSync(tmpArchive)) fs.unlinkSync(tmpArchive);
    }

    const subPrefix = cfg.subPath ? normalizeRepoSubPath(cfg.subPath) : '';
    const scanBaseDir = subPrefix ? resolveConfinedPath(rawExtractDir, subPrefix) : rawExtractDir;
    if (!fs.existsSync(scanBaseDir)) {
      fs.rmSync(rawExtractDir, { recursive: true, force: true });
      fs.rmSync(stageFilesDir, { recursive: true, force: true });
      throw new Error(`ไม่พบโฟลเดอร์ย่อย "${subPrefix}" ภายใน Repository ${cfg.repo}`);
    }

    updateProgress(
      {
        stage: 'verifying',
        percent: scalePct(0.64),
        verificationProgress: 35,
        message: 'กำลังเปรียบเทียบ SHA256 Diff กับไฟล์จริงบนเซิร์ฟเวอร์...',
        stepDetail: 'กำลังสแกนและคำนวณ SHA256 รายไฟล์...',
      },
      ownerJobId
    );

    const appRoot = process.cwd();
    const items: GitHubDiffPreviewItem[] = [];
    let totalScannedFiles = 0;
    let unchangedCount = 0;
    let lastScanEmitAt = Date.now();

    const walk = (rel: string) => {
      const abs = rel ? path.join(scanBaseDir, rel) : scanBaseDir;
      for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
        const nextRel = rel ? path.posix.join(rel, ent.name) : ent.name;
        const nextAbs = path.join(scanBaseDir, nextRel);
        const norm = normalizeUnixRelPath(nextRel);

        const skipReason = shouldSkipGithubRelPath(norm);
        if (skipReason) {
          if (ent.isFile() && isProtectedPath(norm)) {
            blockedItems.push({ path: norm, reason: skipReason });
          }
          continue;
        }

        if (ent.isDirectory()) {
          walk(nextRel);
        } else if (ent.isFile()) {
          totalScannedFiles++;
          const remoteHash = computeFileSha256(nextAbs);
          const localAbs = resolveConfinedPath(appRoot, norm);
          const localExists = fs.existsSync(localAbs) && fs.statSync(localAbs).isFile();

          if (localExists) {
            const localHash = computeFileSha256(localAbs);
            if (localHash === remoteHash) {
              unchangedCount++;
            } else {
              const destStageAbs = resolveConfinedPath(stageFilesDir, norm);
              fs.mkdirSync(path.dirname(destStageAbs), { recursive: true });
              fs.copyFileSync(nextAbs, destStageAbs);

              const st = fs.statSync(nextAbs);
              const localSt = fs.statSync(localAbs);
              items.push({
                path: norm,
                category: classifyFileCategory(norm),
                size: st.size,
                sha256: remoteHash,
                localSize: localSt.size,
                localSha256: localHash,
                action: 'modify',
              });
            }
          } else {
            const destStageAbs = resolveConfinedPath(stageFilesDir, norm);
            fs.mkdirSync(path.dirname(destStageAbs), { recursive: true });
            fs.copyFileSync(nextAbs, destStageAbs);

            const st = fs.statSync(nextAbs);
            items.push({
              path: norm,
              category: classifyFileCategory(norm),
              size: st.size,
              sha256: remoteHash,
              localSize: null,
              localSha256: null,
              action: 'add',
            });
          }

          const now = Date.now();
          if (totalScannedFiles % 40 === 0 || now - lastScanEmitAt >= 200) {
            lastScanEmitAt = now;
            const scanRatio = Math.min(1, totalScannedFiles / 300);
            updateProgress(
              {
                stage: 'verifying',
                percent: scalePct(0.64 + scanRatio * 0.26),
                verificationProgress: Math.round(35 + scanRatio * 55),
                stepDetail: `เทียบ SHA256 แล้ว ${totalScannedFiles} ไฟล์ · พบเปลี่ยนแปลง ${items.length} ไฟล์`,
              },
              ownerJobId
            );
          }
        }
      }
    };

    walk('');
    fs.rmSync(rawExtractDir, { recursive: true, force: true });

    items.sort((a, b) => a.path.localeCompare(b.path));

    updateProgress(
      {
        stage: 'verifying',
        percent: scalePct(0.94),
        verificationProgress: 95,
        message: `สรุปรายการเปลี่ยนแปลง ${items.length} ไฟล์ และบันทึก Staging...`,
        stepDetail: `สแกนครบ ${totalScannedFiles} ไฟล์ · เปลี่ยน ${items.length} ไฟล์ · ตรงกันแล้ว ${unchangedCount} ไฟล์`,
      },
      ownerJobId
    );

    const preview: GitHubStagedPreview = {
      stagingId,
      createdAt: formatDateTimeSQL(getBangkokNow()),
      repo: cfg.repo,
      ref: meta.ref,
      commitSha: meta.commitSha,
      commitMessage: meta.commitMessage,
      commitAuthor: meta.commitAuthor,
      commitDate: meta.commitDate,
      releaseTag: meta.releaseTag,
      totalScannedFiles,
      unchangedCount,
      items,
      blockedItems: blockedItems.slice(0, 100),
      counts: {
        total: items.length,
        frontend: items.filter((i) => i.category === 'A_STATIC_NO_BUILD' || i.category === 'B_PARTIAL_BUILD').length,
        plugin: items.filter((i) => i.category === 'C_RUNTIME_PLUGIN').length,
        core: items.filter((i) => i.category === 'D_CORE_WORKER').length,
        config: items.filter((i) => i.category === 'E_CONFIG_RELOAD').length,
        blocked: blockedItems.length,
      },
    };

    fs.writeFileSync(path.join(stageFilesDir, '.gh-staging-meta.json'), JSON.stringify(preview, null, 2), 'utf8');

    const nowCheckedSql = formatDateTimeSQL(getBangkokNow());
    const normalizedMetaSha = normalizeCommitSha(meta.commitSha) || meta.commitSha;
    const coreOnlyStaged =
      items.length > 0 && !cfg.includeCore && items.every((i) => i.category === 'D_CORE_WORKER');
    const autoSyncedPatch =
      items.length === 0 && normalizeCommitSha(cfg.lastSyncedCommitSha) !== normalizedMetaSha
        ? {
            lastSyncedCommitSha: normalizedMetaSha,
            lastSyncedReleaseTag: meta.releaseTag,
            lastSyncedAt: nowCheckedSql,
            lastIgnoredCommitSha: null,
            lastCheckSkipReason: null,
            lastNotifiedCommitSha: null,
          }
        : coreOnlyStaged
          ? {
              lastIgnoredCommitSha: normalizedMetaSha,
              lastCheckSkipReason: 'core_only',
            }
          : {
              lastIgnoredCommitSha: null,
              lastCheckSkipReason: null,
            };
    await saveGithubRepoConfigImmediate({
      lastCheckedAt: nowCheckedSql,
      lastRemoteCommitSha: normalizedMetaSha,
      lastRemoteCommitMessage: normalizeCommitMessage(meta.commitMessage),
      lastRemoteCommitDate: meta.commitDate,
      lastRemoteAuthor: meta.commitAuthor,
      lastRemoteReleaseTag: meta.releaseTag,
      lastError: null,
      ...autoSyncedPatch,
    });
    if (items.length === 0 || coreOnlyStaged) {
      lastLoggedPendingCommitKey = null;
      emitGithubStatusChange(items.length === 0 ? 'stage-noop-synced' : 'stage-core-only-ignored');
    }

    const doneSummary =
      items.length > 0
        ? `ตรวจพบไฟล์เปลี่ยนแปลงจาก GitHub ${items.length} ไฟล์ (ตรงกันแล้ว ${unchangedCount} ไฟล์)`
        : `ไฟล์ทั้งหมด ${unchangedCount} ไฟล์ตรงกับ GitHub แล้ว (ไม่มีความเปลี่ยนแปลง)`;

    if (internalOpts?.keepActiveOnSuccess) {
      updateProgress(
        {
          stage: 'verifying',
          percent: scalePct(1),
          downloadProgress: 100,
          verificationProgress: 100,
          message: doneSummary,
          stepDetail: `พร้อมปรับใช้ ${items.length} ไฟล์ (สแกนทั้งหมด ${totalScannedFiles} ไฟล์)`,
        },
        ownerJobId
      );
    } else {
      updateProgress(
        {
          active: false,
          operation: op,
          stage: 'completed',
          percent: 100,
          downloadProgress: 100,
          verificationProgress: 100,
          healthCheckStatus: 'passed',
          message: doneSummary,
          stepDetail: `Commit ${meta.commitSha.slice(0, 7)} · เปลี่ยน ${items.length} ไฟล์ · ป้องกัน ${blockedItems.length} ไฟล์`,
          finishedAt: formatDateTimeSQL(getBangkokNow()),
          error: null,
        },
        ownerJobId
      );
    }

    appendUpdateLog({
      category: 'update',
      level: 'info',
      action: 'GITHUB_DIFF_STAGED',
      actor,
      releaseId: stagingId,
      detail: `ดึงแพ็กเกจ ${cfg.repo}@${meta.commitSha.slice(0, 7)} สำเร็จ — เปลี่ยน ${items.length} ไฟล์ (Frontend: ${preview.counts.frontend}, Plugin: ${preview.counts.plugin}, Core: ${preview.counts.core})`,
    });

    return preview;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'ดึงข้อมูลจาก GitHub ไม่สำเร็จ';
    await saveGithubRepoConfigImmediate({ lastError: errMsg }).catch(() => undefined);
    if (!internalOpts?.keepActiveOnSuccess) {
      updateProgress(
        {
          active: false,
          operation: op,
          stage: 'failed',
          percent: 100,
          healthCheckStatus: 'failed',
          message: errMsg,
          stepDetail: 'เปรียบเทียบ Diff จาก GitHub ไม่สำเร็จ',
          finishedAt: formatDateTimeSQL(getBangkokNow()),
          error: errMsg,
        },
        ownerJobId
      );
    }
    throw new Error(errMsg);
  }
}

export function getLatestGithubStagedPreview(): GitHubStagedPreview | null {
  ensureGithubDirs();
  const cfg = loadGithubRepoConfig();
  if (!cfg.enabled || !cfg.repo) return null;
  try {
    if (!fs.existsSync(GITHUB_STAGING_DIR)) return null;
    const dirs = fs
      .readdirSync(GITHUB_STAGING_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^gh_[a-zA-Z0-9_-]+$/.test(d.name))
      .map((d) => {
        const metaPath = path.join(GITHUB_STAGING_DIR, d.name, '.gh-staging-meta.json');
        if (!fs.existsSync(metaPath)) return null;
        try {
          const st = fs.statSync(metaPath);
          return { metaPath, mtimeMs: st.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { metaPath: string; mtimeMs: number } => Boolean(x))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const candidate of dirs) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate.metaPath, 'utf8')) as GitHubStagedPreview;
        if (parsed && parsed.stagingId && parsed.repo === cfg.repo) {
          return parsed;
        }
      } catch {
        // skip invalid meta
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export function getGithubStagedFileDiff(stagingId: string, relPath: string): FileDiffResult & {
  stagingId: string;
  commitSha: string;
  repo: string;
  category: string;
} {
  if (!/^gh_[a-zA-Z0-9_-]+$/.test(String(stagingId || ''))) {
    throw new Error('รหัส Staging ไม่ถูกต้อง หรือถูกล้างไปแล้ว กรุณากด "ดู Diff การเปลี่ยนแปลง" ใหม่อีกครั้ง');
  }
  const norm = normalizeUnixRelPath(relPath);
  if (!norm || isProtectedPath(norm)) {
    throw new Error('ไม่สามารถดู Diff ของไฟล์นี้ได้ (Protected path)');
  }
  const stageDir = resolveConfinedPath(GITHUB_STAGING_DIR, stagingId);
  const metaPath = path.join(stageDir, '.gh-staging-meta.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error('ไม่พบข้อมูล Staging Diff นี้แล้ว กรุณากด "ดู Diff การเปลี่ยนแปลง" ใหม่อีกครั้ง');
  }
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as GitHubStagedPreview;
  const item = (meta.items || []).find((i) => normalizeUnixRelPath(i.path) === norm);
  if (!item) {
    throw new Error(`ไม่พบไฟล์ ${norm} ในรายการ Diff ที่เตรียมไว้`);
  }

  const stagedAbs = resolveConfinedPath(stageDir, norm);
  const localAbs = resolveConfinedPath(process.cwd(), norm);
  const oldBuf = readFileBufferSafe(localAbs);
  const newBuf = readFileBufferSafe(stagedAbs);
  if (!newBuf) {
    throw new Error(`ไม่พบไฟล์ต้นฉบับที่ Staged ไว้สำหรับ ${norm}`);
  }

  const diff = buildFileDiffFromBuffers({
    path: norm,
    action: item.action,
    oldBuffer: oldBuf,
    newBuffer: newBuf,
  });

  return {
    ...diff,
    stagingId: meta.stagingId,
    commitSha: meta.commitSha,
    repo: meta.repo,
    category: item.category,
  };
}

export async function syncAndDeployFromGithub(options: {
  actor: string;
  stagingId?: string;
  selectedPaths?: string[];
  includeCore?: boolean;
  version?: string;
}): Promise<{
  ok: boolean;
  message: string;
  commitSha: string;
  appliedCount: number;
  skippedCoreCount: number;
  appliedModes: string[];
  backupFilename?: string;
  preview: GitHubStagedPreview;
}> {
  const syncJobId = `gh_sync_${Date.now()}`;
  const startedAt = formatDateTimeSQL(getBangkokNow());

  let skipMysqlErrorPersist = false;
  setProgressOwner(syncJobId);
  try {
    updateProgress(
      {
        active: true,
        jobId: syncJobId,
        mode: 'full',
        operation: 'github-sync',
        stage: 'downloading',
        percent: 5,
        downloadProgress: 5,
        verificationProgress: 0,
        deploymentProgress: 0,
        healthCheckStatus: 'pending',
        message: 'กำลังเตรียมซิงค์และอัปเดตโค้ดจาก GitHub...',
        stepDetail: 'ตรวจสอบการตั้งค่า GitHub Repository',
        startedAt,
        finishedAt: null,
        error: null,
      },
      syncJobId
    );

    await syncGithubStateFromMysqlSafe(1500);
    const cfg = loadGithubRepoConfig();
    if (!cfg.enabled || !cfg.owner || !cfg.name) {
      throw new Error('ยังไม่ได้เชื่อมต่อ GitHub Repository');
    }

    const effectiveCheck = resolveEffectiveToken();
    if (!effectiveCheck.token && Boolean(readCurrentEncryptedTokenRecord())) {
      skipMysqlErrorPersist = true;
      throw new Error(
        'พบ Personal Access Token ที่บันทึกไว้จากเซิร์ฟเวอร์อื่น (คีย์เข้ารหัสไม่ตรงกับเครื่องนี้) กรุณากรอก Token ใหม่ในตั้งค่าเชื่อมต่อแล้วบันทึก'
      );
    }

    let preview: GitHubStagedPreview;
    if (options.stagingId) {
      if (!/^gh_[a-zA-Z0-9_-]+$/.test(options.stagingId)) {
        throw new Error('Invalid GitHub stagingId');
      }
      const stageDir = resolveConfinedPath(GITHUB_STAGING_DIR, options.stagingId);
      const metaPath = path.join(stageDir, '.gh-staging-meta.json');
      if (!fs.existsSync(metaPath)) {
        preview = await stageGithubRepositoryPreview(options.actor, {
          ownerJobId: syncJobId,
          operation: 'github-sync',
          percentStart: 6,
          percentEnd: 40,
          keepActiveOnSuccess: true,
        });
      } else {
        preview = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as GitHubStagedPreview;
        updateProgress(
          {
            stage: 'verifying',
            percent: 40,
            downloadProgress: 100,
            verificationProgress: 100,
            message: `ใช้แพ็กเกจ Diff ที่เตรียมไว้แล้ว (${preview.items.length} ไฟล์เปลี่ยน)...`,
            stepDetail: `Commit ${preview.commitSha.slice(0, 7)} · เปลี่ยน ${preview.items.length} ไฟล์`,
          },
          syncJobId
        );
      }
    } else {
      preview = await stageGithubRepositoryPreview(options.actor, {
        ownerJobId: syncJobId,
        operation: 'github-sync',
        percentStart: 6,
        percentEnd: 40,
        keepActiveOnSuccess: true,
      });
    }

    const stageDir = resolveConfinedPath(GITHUB_STAGING_DIR, preview.stagingId);
    const applyCore = options.includeCore !== undefined ? Boolean(options.includeCore) : Boolean(cfg.includeCore);

    if (preview.items.length === 0) {
      lastLoggedPendingCommitKey = null;
      await saveGithubRepoConfigImmediate({
        lastSyncedCommitSha: preview.commitSha,
        lastSyncedReleaseTag: preview.releaseTag,
        lastSyncedAt: formatDateTimeSQL(getBangkokNow()),
        lastError: null,
      });
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
      const noChangeMsg = `ไฟล์ทั้งหมดตรงกับ GitHub (${preview.commitSha.slice(0, 7)}) อยู่แล้ว — ไม่จำเป็นต้องอัปเดตซ้ำ`;
      updateProgress(
        {
          active: false,
          operation: 'github-sync',
          stage: 'completed',
          percent: 100,
          downloadProgress: 100,
          verificationProgress: 100,
          deploymentProgress: 100,
          healthCheckStatus: 'passed',
          message: noChangeMsg,
          stepDetail: `โค้ดตรงกับ Commit ${preview.commitSha.slice(0, 7)} แล้ว (0 ไฟล์เปลี่ยนแปลง)`,
          finishedAt: formatDateTimeSQL(getBangkokNow()),
          error: null,
        },
        syncJobId
      );
      emitGithubStatusChange('sync-noop');
      return {
        ok: true,
        message: noChangeMsg,
        commitSha: preview.commitSha,
        appliedCount: 0,
        skippedCoreCount: 0,
        appliedModes: [],
        preview,
      };
    }

    const lock = acquireUpdateLock(`GitHub Sync (${preview.repo}@${preview.commitSha.slice(0, 7)})`, options.actor);
    if (!lock.ok) {
      throw new Error(lock.message || 'Another update operation is in progress');
    }

    let backupFilename = '';
    let appliedCount = 0;
    let skippedCoreCount = 0;
    const touchedPlugins = new Set<string>();
    let hasFrontend = false;
    let hasCore = false;
    let packageJsonVer: string | undefined;

    try {
      updateProgress(
        {
          stage: 'backup',
          percent: 45,
          downloadProgress: 100,
          verificationProgress: 100,
          deploymentProgress: 10,
          message: 'กำลังสร้าง Snapshot สำรอง (.tar.gz) ก่อนเขียนไฟล์จาก GitHub...',
          stepDetail: 'กำลังบีบอัดไฟล์สำคัญเพื่อสำรองก่อนอัปเดต',
        },
        syncJobId
      );

      const backup = await createPreUpdateSnapshotBackup('github_sync');
      backupFilename = backup.filename;

      const selectedSet = Array.isArray(options.selectedPaths)
        ? new Set(options.selectedPaths.map((p) => normalizeUnixRelPath(String(p || ''))).filter(Boolean))
        : null;
      if (selectedSet && selectedSet.size === 0) {
        throw new Error('กรุณาเลือกอย่างน้อย 1 ไฟล์ก่อนยืนยันปรับใช้');
      }

      const targetItems = selectedSet
        ? preview.items.filter((item) => selectedSet.has(normalizeUnixRelPath(item.path)))
        : preview.items;

      if (targetItems.length === 0) {
        throw new Error('ไม่พบไฟล์ที่ตรงกับรายการที่เลือกใน Staging');
      }

      updateProgress(
        {
          stage: 'deploying',
          percent: 58,
          deploymentProgress: 25,
          message: `กำลังนำเข้าไฟล์ที่เปลี่ยนแปลงจาก GitHub (${preview.commitSha.slice(0, 7)})...`,
          stepDetail: `สำรอง ${backupFilename} สำเร็จ · กำลังเขียน ${targetItems.length} ไฟล์`,
        },
        syncJobId
      );

      const totalItems = targetItems.length;
      let processedIdx = 0;
      let lastWriteEmitAt = Date.now();
      for (const item of targetItems) {
        processedIdx++;
        const norm = normalizeUnixRelPath(item.path);
        if (isProtectedPath(norm)) continue;
        if (item.category === 'D_CORE_WORKER' && !applyCore) {
          skippedCoreCount++;
          continue;
        }
        const src = resolveConfinedPath(stageDir, norm);
        if (!fs.existsSync(src)) continue;
        const buf = fs.readFileSync(src);
        if (norm === 'package.json') {
          try {
            const pkg = JSON.parse(buf.toString('utf8')) as { version?: string };
            if (pkg.version) packageJsonVer = pkg.version;
          } catch {
            // ignore
          }
        }
        writeAtomicConfinedFile(norm, buf);
        appliedCount++;

        if (item.category === 'A_STATIC_NO_BUILD' || item.category === 'B_PARTIAL_BUILD' || norm.startsWith('data/holidays/')) {
          hasFrontend = true;
        } else if (item.category === 'C_RUNTIME_PLUGIN') {
          const pm = norm.match(/^plugins\/([a-zA-Z0-9_-]+)\//);
          if (pm) touchedPlugins.add(pm[1]);
        } else if (item.category === 'D_CORE_WORKER') {
          hasCore = true;
        }

        const now = Date.now();
        if (processedIdx === totalItems || processedIdx % 10 === 0 || now - lastWriteEmitAt >= 180) {
          lastWriteEmitAt = now;
          const writeRatio = processedIdx / Math.max(1, totalItems);
          updateProgress(
            {
              stage: 'deploying',
              percent: Math.round(58 + writeRatio * 18),
              deploymentProgress: Math.round(25 + writeRatio * 35),
              stepDetail: `อัปเดตไฟล์ ${processedIdx}/${totalItems}: ${norm}`,
            },
            syncJobId
          );
        }
      }
    } finally {
      releaseUpdateLock(lock.lockId);
    }

    const appliedModes: string[] = [];
    const nextVer = resolveNextSemver(options.version, packageJsonVer);

    let coreOk = true;
    let coreMsg = '';
    if (hasCore && applyCore) {
      updateProgress(
        {
          stage: 'health_check',
          percent: 78,
          deploymentProgress: 65,
          message: 'กำลังตรวจสอบ Backend Core, แพ็กเกจเพิ่มเติม และทดสอบ Worker B ผ่าน 4-Gate Probe...',
          stepDetail: 'ทดสอบ HTTP / DB / API / Auth Compatibility ก่อนสลับหน้าเว็บ',
        },
        syncJobId
      );
      const manifest = buildSignedWorkspaceManifest({
        version: nextVer,
        description: `GitHub Core Sync ${preview.repo}@${preview.commitSha.slice(0, 7)}`,
        scope: 'core',
        includeContentBase64: false,
      });
      const coreRes = await deployBackendCoreZeroDowntime({ manifest, actor: options.actor });
      coreOk = coreRes.ok;
      coreMsg = coreRes.message;
      if (coreRes.ok) appliedModes.push('core-worker-b-verified');
    }

    if (hasFrontend && coreOk) {
      updateProgress(
        {
          stage: 'deploying',
          percent: 88,
          deploymentProgress: 80,
          message: `กำลังสร้างและสลับ Frontend Release v${nextVer} แบบ Zero-Restart...`,
          stepDetail: 'บันทึก Signed Manifest & Zero-Restart Frontend Overlay',
        },
        syncJobId
      );
      const manifest = buildSignedWorkspaceManifest({
        version: nextVer,
        description: `GitHub Sync ${preview.repo}@${preview.commitSha.slice(0, 7)}`,
        scope: 'frontend',
        compareAgainstFiles: getActiveFrontendFilesIndex(),
        includeContentBase64: true,
      });
      saveManifestRecord(manifest);
      const feRes = await deployFrontendIncrementalRelease({ manifest, actor: options.actor });
      if (feRes.ok) appliedModes.push('frontend-zero-restart');
    }

    if (touchedPlugins.size > 0 && coreOk) {
      updateProgress(
        {
          stage: 'deploying',
          percent: 93,
          deploymentProgress: 88,
          message: `กำลัง Hot-Reload Plugins (${touchedPlugins.size} รายการ)...`,
          stepDetail: `โหลดใหม่: ${Array.from(touchedPlugins).join(', ')}`,
        },
        syncJobId
      );
      for (const pid of touchedPlugins) {
        const pRes = await reloadRuntimePlugin({ pluginId: pid, actor: options.actor });
        if (pRes.ok) appliedModes.push(`plugin-hot-reload:${pid}`);
      }
    }

    updateProgress(
      {
        stage: 'health_check',
        percent: 96,
        deploymentProgress: 95,
        message: 'กำลังบันทึกประวัติ Commit ล่าสุดและทำความสะอาดไฟล์ชั่วคราว...',
        stepDetail: 'อัปเดตสถานะ Commit ลงฐานข้อมูลและล้าง Staging',
      },
      syncJobId
    );

    const isPartialSelection = Array.isArray(options.selectedPaths) && options.selectedPaths.length < preview.items.length;
    const coreOnlySkipped = appliedCount === 0 && skippedCoreCount > 0 && !isPartialSelection;
    if (appliedCount > 0) {
      if (!isPartialSelection && coreOk) {
        lastLoggedPendingCommitKey = null;
      }
      await saveGithubRepoConfigImmediate(
        isPartialSelection || !coreOk
          ? {
              lastSyncedAt: formatDateTimeSQL(getBangkokNow()),
              lastError: coreOk ? null : coreMsg,
            }
          : {
              lastSyncedCommitSha: preview.commitSha,
              lastSyncedReleaseTag: preview.releaseTag,
              lastSyncedAt: formatDateTimeSQL(getBangkokNow()),
              lastIgnoredCommitSha: null,
              lastCheckSkipReason: null,
              lastNotifiedCommitSha: null,
              lastError: null,
            }
      );
    } else if (coreOnlySkipped) {
      lastLoggedPendingCommitKey = null;
      await saveGithubRepoConfigImmediate({
        lastIgnoredCommitSha: preview.commitSha,
        lastCheckSkipReason: 'core_only',
        lastError: null,
      });
    }

    if (!isPartialSelection && coreOk) {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }

    const ok = coreOk;
    const summaryParts = [
      `ซิงค์จาก GitHub (${preview.repo}@${preview.commitSha.slice(0, 7)}) สำเร็จ ${appliedCount} ไฟล์`,
    ];
    if (appliedModes.length) summaryParts.push(`โหมด: ${appliedModes.join(', ')}`);
    if (skippedCoreCount > 0) {
      summaryParts.push(
        `ข้าม Core ${skippedCoreCount} ไฟล์ (ไม่ได้เปิดรวม Backend Core — หากมี API/ฟีเจอร์ใหม่ กรุณาเปิด "รวมอัปเดต Backend Core" แล้วซิงค์ซ้ำ)`
      );
    }
    if (!coreOk && coreMsg) {
      summaryParts.push(`คำเตือน Worker B: ${coreMsg}`);
    }
    const finalMsg = summaryParts.join(' · ');

    appendUpdateLog({
      category: 'deployment',
      level: ok ? 'success' : 'warn',
      action: 'GITHUB_SYNC_DEPLOYED',
      actor: options.actor,
      releaseId: preview.stagingId,
      version: nextVer,
      detail: `${finalMsg} (backup: ${backupFilename})`,
    });

    updateProgress(
      {
        active: false,
        operation: 'github-sync',
        stage: ok ? 'completed' : 'failed',
        percent: 100,
        downloadProgress: 100,
        verificationProgress: 100,
        deploymentProgress: 100,
        healthCheckStatus: ok ? 'passed' : 'failed',
        message: finalMsg,
        stepDetail: ok
          ? `ซิงค์ ${appliedCount} ไฟล์สำเร็จ (${preview.commitSha.slice(0, 7)}) · สำรอง ${backupFilename}`
          : coreMsg || 'การตรวจสอบหลังอัปเดตไม่ผ่าน',
        finishedAt: formatDateTimeSQL(getBangkokNow()),
        error: ok ? null : coreMsg,
      },
      syncJobId
    );

    emitGithubStatusChange('sync-complete');
    return {
      ok,
      message: finalMsg,
      commitSha: preview.commitSha,
      appliedCount,
      skippedCoreCount,
      appliedModes,
      backupFilename,
      preview,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'อัปเดตจาก GitHub ไม่สำเร็จ';
    if (!skipMysqlErrorPersist) {
      await saveGithubRepoConfigImmediate({ lastError: errMsg }).catch(() => undefined);
    }
    updateProgress(
      {
        active: false,
        operation: 'github-sync',
        stage: 'failed',
        percent: 100,
        healthCheckStatus: 'failed',
        message: errMsg,
        stepDetail: 'การซิงค์และอัปเดตจาก GitHub ขัดข้อง',
        finishedAt: formatDateTimeSQL(getBangkokNow()),
        error: errMsg,
      },
      syncJobId
    );
    throw new Error(errMsg);
  } finally {
    setProgressOwner(null);
  }
}

export async function disconnectGithubRepo(clearToken = true, actor = 'admin'): Promise<GitHubPublicStatus> {
  remoteRefEtagCache.clear();
  lastLoggedPendingCommitKey = null;
  autoRateLimitBackoffUntil = 0;
  if (clearToken) {
    clearSavedGithubToken();
  }
  const saveRes = await saveGithubRepoConfigImmediate(
    { ...DEFAULT_GITHUB_CONFIG },
    clearToken ? null : undefined
  );
  const resetCfg = saveRes.config;
  appendUpdateLog({
    category: 'security',
    level: 'info',
    action: 'GITHUB_REPO_DISCONNECTED',
    actor,
    detail: clearToken
      ? 'ยกเลิกการเชื่อมต่อ GitHub Repository และล้าง Personal Access Token ที่บันทึกไว้ใน MySQL แล้ว'
      : 'ยกเลิกการเชื่อมต่อ GitHub Repository แล้ว',
  });
  const effective = resolveEffectiveToken();
  emitGithubStatusChange('disconnect');
  return {
    ...resetCfg,
    hasToken: Boolean(effective.token),
    tokenSource: effective.source,
    tokenMasked: effective.masked,
    hasPendingUpdate: false,
    storageSource: saveRes.mysqlSaved ? 'mysql' : 'local',
    mysqlSaved: saveRes.mysqlSaved,
    mysqlError: saveRes.mysqlError ?? null,
  };
}

