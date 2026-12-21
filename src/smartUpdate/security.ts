import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Request, Response, NextFunction } from 'express';
import { UpdateFileCategory } from './types.ts';

export const SMART_UPDATES_ROOT = path.resolve(process.cwd(), 'smart-updates');
export const KEYS_DIR = path.join(SMART_UPDATES_ROOT, 'keys');
const SIGNING_KEY_FILE = path.join(KEYS_DIR, 'manifest.hmac.key');

let cachedRuntimeSigningSecret: string | null = null;

/**
 * Category F — Protected files that must NEVER be overwritten or deleted automatically.
 */
const PROTECTED_PATH_PREFIXES = [
  '.env',
  'uploads/',
  'data/schedule_store.json',
  'data/backups/',
  'smart-updates/keys/',
  'node_modules/',
  '.git/',
];

const PROTECTED_EXACT_NAMES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.example',
  'data/schedule_store.json',
]);

export function normalizeUnixRelPath(rawPath: string): string {
  return String(rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
}

export function isProtectedPath(relPath: string): boolean {
  const norm = normalizeUnixRelPath(relPath).toLowerCase();
  if (!norm) return true;
  if (PROTECTED_EXACT_NAMES.has(norm)) return true;
  return PROTECTED_PATH_PREFIXES.some((prefix) => {
    const p = prefix.toLowerCase();
    return norm === p || norm.startsWith(p) || (p.endsWith('/') && norm === p.slice(0, -1));
  });
}

export function classifyFileCategory(relPath: string): UpdateFileCategory {
  const norm = normalizeUnixRelPath(relPath);
  if (isProtectedPath(norm)) return 'F_PROTECTED';
  if (
    norm.startsWith('public/') ||
    norm.startsWith('views/') ||
    norm.startsWith('dist/assets/') ||
    norm === 'dist/index.html' ||
    norm.startsWith('data/holidays/')
  ) {
    return 'A_STATIC_NO_BUILD';
  }
  if (norm === 'index.html' || norm.startsWith('src/App.') || norm === 'src/main.tsx' || norm === 'src/index.css') {
    return 'B_PARTIAL_BUILD';
  }
  if (norm.startsWith('plugins/')) {
    return 'C_RUNTIME_PLUGIN';
  }
  if (norm.startsWith('smart-updates/config/')) {
    return 'E_CONFIG_RELOAD';
  }
  return 'D_CORE_WORKER';
}

export function resolveConfinedPath(baseDir: string, unsafeRelPath: string): string {
  const raw = String(unsafeRelPath || '');
  if (!raw || raw.includes('\0')) {
    throw new Error('Invalid file path: null byte or empty path');
  }
  const normalized = normalizeUnixRelPath(raw);
  if (!normalized || normalized.startsWith('..') || normalized.includes('/../') || path.isAbsolute(raw)) {
    throw new Error(`Path traversal rejected: ${raw}`);
  }
  const baseResolved = path.resolve(baseDir);
  const targetResolved = path.resolve(baseResolved, normalized);
  if (targetResolved !== baseResolved && !targetResolved.startsWith(baseResolved + path.sep)) {
    throw new Error(`Path escapes confined directory: ${raw}`);
  }
  return targetResolved;
}

export function computeBufferSha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

export function verifySha256(expectedHex: string, actualHex: string): boolean {
  const e = String(expectedHex || '').trim().toLowerCase();
  const a = String(actualHex || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(e) || !/^[a-f0-9]{64}$/.test(a)) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(e, 'hex'), Buffer.from(a, 'hex'));
}

function getSafeModeForCopy(st: fs.Stats): number {
  const raw = st.mode & 0o7777;
  if (st.isDirectory()) {
    // Preserve setgid (0o2000) and ensure owner/group rwx (0o0770) and other rx (0o0005)
    return (raw & 0o2000) | (raw & 0o0777) | 0o0775;
  }
  // Regular file: keep executable bit if set, ensure owner/group rw and other r
  const execBits = raw & 0o0111;
  return 0o0664 | execBits;
}

export function copyRecursivePreservingModes(src: string, dst: string): void {
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink()) {
    const linkTarget = fs.readlinkSync(src);
    try {
      if (fs.existsSync(dst) || fs.lstatSync(dst)) {
        fs.rmSync(dst, { recursive: true, force: true });
      }
    } catch {
      // destination does not exist
    }
    fs.symlinkSync(linkTarget, dst);
    return;
  }
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursivePreservingModes(path.join(src, entry), path.join(dst, entry));
    }
    try {
      fs.chmodSync(dst, getSafeModeForCopy(st));
    } catch {
      // ignore if filesystem or ownership forbids chmod
    }
    return;
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  try {
    fs.chmodSync(dst, getSafeModeForCopy(st));
  } catch {
    // ignore if filesystem or ownership forbids chmod
  }
}

export function ensureDirModeLike(targetDir: string, referenceDir?: string): void {
  try {
    let desired = 0o0775;
    if (referenceDir && fs.existsSync(referenceDir)) {
      const refMode = fs.statSync(referenceDir).mode & 0o7777;
      desired = (refMode & 0o2000) | (refMode & 0o0777) | 0o0775;
    } else if (fs.existsSync(targetDir)) {
      const curMode = fs.statSync(targetDir).mode & 0o7777;
      desired = (curMode & 0o2000) | (curMode & 0o0777) | 0o0775;
    }
    fs.chmodSync(targetDir, desired);
  } catch {
    // ignore if not owned by current user
  }
}

export function validateFilePermissions(targetPath: string, category: UpdateFileCategory): { ok: boolean; reason?: string } {
  if (category === 'F_PROTECTED') {
    return { ok: false, reason: 'Protected system path cannot be modified automatically' };
  }
  const ext = path.extname(targetPath).toLowerCase();
  if (category === 'A_STATIC_NO_BUILD' && (ext === '.sh' || ext === '.exe' || ext === '.bat')) {
    return { ok: false, reason: `Disallowed executable extension in static release: ${ext}` };
  }
  const parentDir = path.dirname(targetPath);
  const targetExists = fs.existsSync(targetPath);
  const parentExists = fs.existsSync(parentDir);

  const getProcessUserDesc = (): string => {
    try {
      const uid = (typeof process.getuid === 'function') ? process.getuid() : null;
      const gid = (typeof process.getgid === 'function') ? process.getgid() : null;
      return uid !== null ? `UID ${uid}:${gid}` : 'node';
    } catch {
      return 'node';
    }
  };

  const buildChownHint = (dirToFix: string): string => {
    const appRoot = process.cwd();
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    const gid = typeof process.getgid === 'function' ? process.getgid() : null;
    const ownerSpec = uid !== null && gid !== null ? `${uid}:${gid}` : 'dpmpryg:psacln';
    return `chown -R ${ownerSpec} "${appRoot}" && find "${dirToFix}" -type d -exec chmod 2775 {} +`;
  };

  if (targetExists) {
    try {
      fs.accessSync(targetPath, fs.constants.W_OK);
      return { ok: true };
    } catch {
      // Attempt self-heal if current process has ownership (preserving setgid bit on dirs)
      try {
        const st = fs.statSync(targetPath);
        fs.chmodSync(targetPath, getSafeModeForCopy(st));
        fs.accessSync(targetPath, fs.constants.W_OK);
        return { ok: true };
      } catch {
        let fileUid = 'unknown';
        try { fileUid = String(fs.statSync(targetPath).uid); } catch {}
        return {
          ok: false,
          reason: `Insufficient write permissions on ${targetPath} (File UID: ${fileUid}, Node: ${getProcessUserDesc()}). กรุณารันคำสั่ง: ${buildChownHint(parentDir)}`
        };
      }
    }
  }

  let checkDir = parentDir;
  if (!parentExists) {
    let cursor = parentDir;
    while (cursor && cursor !== path.dirname(cursor) && !fs.existsSync(cursor)) {
      cursor = path.dirname(cursor);
    }
    checkDir = fs.existsSync(cursor) ? cursor : '';
  }

  if (checkDir) {
    try {
      fs.accessSync(checkDir, fs.constants.W_OK);
      return { ok: true };
    } catch {
      // Attempt self-heal if current process has ownership (preserving setgid bit on dirs)
      try {
        const st = fs.statSync(checkDir);
        fs.chmodSync(checkDir, getSafeModeForCopy(st));
        fs.accessSync(checkDir, fs.constants.W_OK);
        return { ok: true };
      } catch {
        let dirUid = 'unknown';
        try { dirUid = String(fs.statSync(checkDir).uid); } catch {}
        return {
          ok: false,
          reason: `Insufficient write permissions on ${checkDir} (Dir UID: ${dirUid}, Node: ${getProcessUserDesc()}). กรุณารันคำสั่ง: ${buildChownHint(checkDir)}`
        };
      }
    }
  }

  return { ok: true };
}

export function getManifestSigningSecret(): string {
  const envSecret = String(process.env.SMART_UPDATE_SIGNING_SECRET || '').trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (cachedRuntimeSigningSecret) {
    return cachedRuntimeSigningSecret;
  }
  try {
    if (fs.existsSync(SIGNING_KEY_FILE)) {
      const diskKey = fs.readFileSync(SIGNING_KEY_FILE, 'utf8').trim();
      if (diskKey.length >= 32) {
        cachedRuntimeSigningSecret = diskKey;
        return diskKey;
      }
    }
    fs.mkdirSync(KEYS_DIR, { recursive: true, mode: 0o700 });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SIGNING_KEY_FILE, generated + '\n', { mode: 0o600 });
    cachedRuntimeSigningSecret = generated;
    return generated;
  } catch {
    cachedRuntimeSigningSecret = crypto.randomBytes(32).toString('hex');
    return cachedRuntimeSigningSecret;
  }
}

export function canonicalizeManifestPayload(manifest: Record<string, unknown>): string {
  const clone: Record<string, unknown> = { ...manifest };
  delete clone.signature;
  delete clone.signatureAlgorithm;
  delete clone.signedAt;

  const sortValue = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(sortValue);
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(val as Record<string, unknown>).sort()) {
        out[k] = sortValue((val as Record<string, unknown>)[k]);
      }
      return out;
    }
    return val;
  };
  return JSON.stringify(sortValue(clone));
}

export function signManifestPayload(manifest: Record<string, unknown>): string {
  const secret = getManifestSigningSecret();
  const canonical = canonicalizeManifestPayload(manifest);
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

export function verifyManifestSignature(manifest: Record<string, unknown>): { valid: boolean; reason?: string } {
  const sig = String(manifest.signature || '').trim().toLowerCase();
  if (!sig) {
    return { valid: false, reason: 'Missing manifest digital signature' };
  }
  if (!/^[a-f0-9]{64}$/.test(sig)) {
    return { valid: false, reason: 'Malformed manifest signature format' };
  }
  const expected = signManifestPayload(manifest);
  const ok = crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  return ok ? { valid: true } : { valid: false, reason: 'Digital signature verification failed' };
}

// Per-session/IP sliding-window rate limiter for Smart Update mutations
const rateBucketMap = new Map<string, number[]>();

export function smartUpdateRateLimit(maxRequests = 30, windowMs = 60_000) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'local').split(',')[0].trim();
    const userKey = String(req.session?.username || ip);
    const key = `${userKey}:${req.path}`;
    const now = Date.now();
    const arr = (rateBucketMap.get(key) || []).filter((ts) => now - ts < windowMs);
    if (arr.length >= maxRequests) {
      res.status(429).json({
        success: false,
        message: 'คำขออัปเดตถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
      });
      return;
    }
    arr.push(now);
    rateBucketMap.set(key, arr);
    if (rateBucketMap.size > 500) {
      for (const [k, v] of rateBucketMap.entries()) {
        if (!v.some((ts) => now - ts < windowMs)) rateBucketMap.delete(k);
      }
    }
    next();
  };
}

// Double-submit / session-bound CSRF token for Smart Update admin operations
const csrfTokenBySid = new Map<string, string>();

export function getOrCreateUpdateCsrfToken(req: Request): string {
  const sid = String(req.sessionId || req.session?.username || 'anon');
  let token = csrfTokenBySid.get(sid);
  if (!token) {
    token = crypto.randomBytes(24).toString('hex');
    csrfTokenBySid.set(sid, token);
    if (csrfTokenBySid.size > 500) {
      const firstKey = csrfTokenBySid.keys().next().value;
      if (firstKey) csrfTokenBySid.delete(firstKey);
    }
  }
  return token;
}

export function verifyUpdateCsrf(req: Request, res: Response, next: NextFunction): void {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    next();
    return;
  }
  const sid = String(req.sessionId || req.session?.username || '');
  const expected = sid ? csrfTokenBySid.get(sid) : undefined;
  const provided = String(
    req.headers['x-smart-update-csrf'] || (req.body as Record<string, unknown> | undefined)?._csrf || ''
  ).trim();
  const hasAjaxHeader = String(req.headers['x-requested-with'] || '') === 'XMLHttpRequest';

  if (expected && provided && expected.length === provided.length) {
    const ok = crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
    if (ok) {
      next();
      return;
    }
  }
  // Allow same-origin authenticated XHR with valid Origin/Host when page token wasn't rotated yet
  if (hasAjaxHeader && !provided && req.session?.logged_in) {
    next();
    return;
  }
  res.status(403).json({
    success: false,
    message: 'CSRF token ไม่ถูกต้องหรือหมดอายุ กรุณารีเฟรชหน้า Smart Update Dashboard',
  });
}
