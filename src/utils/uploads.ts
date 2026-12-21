import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const resolveCurrentDir = (): string => {
  try {
    if (typeof __dirname === 'string' && __dirname) return __dirname;
  } catch {}
  try {
    const metaUrl = import.meta?.url;
    if (metaUrl) return path.dirname(fileURLToPath(metaUrl));
  } catch {}
  return process.cwd();
};
const _uploadsDirname = resolveCurrentDir();

function resolveAppRoot(): string {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, 'views'))) {
    return cwd;
  }
  const twoUp = path.resolve(_uploadsDirname, '..', '..');
  if (fs.existsSync(path.join(twoUp, 'views'))) {
    return twoUp;
  }
  const oneUp = path.resolve(_uploadsDirname, '..');
  if (fs.existsSync(path.join(oneUp, 'views'))) {
    return oneUp;
  }
  return cwd;
}

export const APP_ROOT = resolveAppRoot();

const UPLOAD_CATEGORY_FOLDERS = [
  'events',
  'postponements',
  'cancellations',
  'persons',
  'profiles',
  'changelog',
  'attachments',
  'branding',
  'manual',
] as const;

export function getFallbackUploadsDir(): string {
  return path.join(os.tmpdir(), 'schedule_uploads');
}

function tryRealpath(targetPath: string): string {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

function tryEnsureWritableDir(dirPath: string, verifyWriteProbe = false): boolean {
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
    if (verifyWriteProbe) {
      const probeFile = path.join(dirPath, `.write_probe_${process.pid}_${Date.now()}`);
      fs.writeFileSync(probeFile, '');
      fs.unlinkSync(probeFile);
    }
    return true;
  } catch {
    return false;
  }
}

function isUploadRootTrulyWritable(rootDir: string): boolean {
  if (!tryEnsureWritableDir(rootDir, true)) return false;
  // Also verify creating/writing inside core event attachments subdir works
  return tryEnsureWritableDir(path.join(rootDir, 'events'), true);
}

export function resolveUploadsDir(): string {
  const envUploads = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : '';
  if (envUploads && isUploadRootTrulyWritable(envUploads)) {
    return envUploads;
  }
  const serverUploads = path.join(APP_ROOT, 'uploads');
  if (isUploadRootTrulyWritable(serverUploads)) {
    return serverUploads;
  }
  const fallback = getFallbackUploadsDir();
  tryEnsureWritableDir(fallback);
  return fallback;
}

export const uploadsDir = resolveUploadsDir();

export function getPublicUploadsDir(): string {
  return path.join(APP_ROOT, 'public', 'uploads');
}

function sanitizeSegment(seg: string): string {
  return String(seg || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

export function ensureUploadSubdir(...segments: string[]): string {
  const cleanSegments = segments.map(sanitizeSegment).filter(Boolean);
  const target = cleanSegments.length > 0 ? path.join(uploadsDir, ...cleanSegments) : uploadsDir;
  if (tryEnsureWritableDir(target, true)) {
    return target;
  }
  const fallbackBase = getFallbackUploadsDir();
  const fallback = cleanSegments.length > 0
    ? path.join(fallbackBase, ...cleanSegments)
    : fallbackBase;
  tryEnsureWritableDir(fallback);
  return fallback;
}

export const profileUploadsDir = ensureUploadSubdir('profiles');
export const personsUploadsDir = ensureUploadSubdir('persons');
export const attachmentUploadsDir = ensureUploadSubdir('attachments');
export const eventsUploadsDir = ensureUploadSubdir('events');
export const postponementsUploadsDir = ensureUploadSubdir('postponements');
export const cancellationsUploadsDir = ensureUploadSubdir('cancellations');
export const changelogUploadsDir = ensureUploadSubdir('changelog');
export const brandingUploadsDir = ensureUploadSubdir('branding');
export const manualUploadsDir = ensureUploadSubdir('manual');

// Ensure core directory tree exists directly inside uploads/ at startup
for (const sub of ['events', 'postponements', 'cancellations', 'persons', 'profiles', 'changelog', 'attachments', 'branding', 'manual']) {
  ensureUploadSubdir(sub);
}

export function resolveDateSubfolderSegments(rawDate?: string | null): [string, string] {
  const s = String(rawDate || '').trim();
  const ymdMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymdMatch) {
    let year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    if (year > 2400) year -= 543;
    if (year >= 2000 && year <= 2150 && month >= 1 && month <= 12) {
      return [String(year), String(month).padStart(2, '0')];
    }
  }
  const dmyMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (dmyMatch) {
    let year = Number(dmyMatch[3]);
    const month = Number(dmyMatch[2]);
    if (year > 2400) year -= 543;
    if (year >= 2000 && year <= 2150 && month >= 1 && month <= 12) {
      return [String(year), String(month).padStart(2, '0')];
    }
  }
  const bkkStr = new Date().toLocaleString('en-US', { timeZone: 'Asia/Bangkok' });
  const now = new Date(bkkStr);
  return [String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0')];
}

export function getAttachmentCategoryForField(
  fieldName?: string | null
): 'events' | 'postponements' | 'cancellations' {
  if (fieldName === 'postpone_file') return 'postponements';
  if (fieldName === 'cancel_file') return 'cancellations';
  return 'events';
}

export function ensureEventAttachmentDir(fieldName?: string | null, rawDate?: string | null): string {
  const category = getAttachmentCategoryForField(fieldName);
  const [year, month] = resolveDateSubfolderSegments(rawDate);
  return ensureUploadSubdir(category, year, month);
}

export function ensureChangelogUploadDir(): string {
  const [year, month] = resolveDateSubfolderSegments();
  return ensureUploadSubdir('changelog', year, month);
}

export function ensurePersonAvatarDir(): string {
  const [year, month] = resolveDateSubfolderSegments();
  return ensureUploadSubdir('persons', year, month);
}

export function ensurePersonTransferDir(rawDate?: string | null): string {
  const [year, month] = resolveDateSubfolderSegments(rawDate);
  return ensureUploadSubdir('persons', 'transfers', year, month);
}

export function ensureProfileAvatarDir(): string {
  const [year, month] = resolveDateSubfolderSegments();
  return ensureUploadSubdir('profiles', year, month);
}

export function ensureBrandingUploadDir(): string {
  return ensureUploadSubdir('branding');
}

export function ensureManualUploadDir(): string {
  const [year, month] = resolveDateSubfolderSegments();
  return ensureUploadSubdir('manual', year, month);
}

export function sanitizeUploadFilename(originalName: string, prefix = ''): string {
  const ext = path.extname(originalName || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 12);
  const rawBase = path.basename(originalName || 'file', path.extname(originalName || ''));
  const safeBase =
    rawBase
      .normalize('NFKC')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 50) || 'file';
  const rand = Math.random().toString(36).slice(2, 6);
  invalidateUploadLookupCache();
  return `${prefix}${Date.now()}_${rand}_${safeBase}${ext}`;
}

export function toRelativeUploadPath(absFilePath: string): string {
  const rawInput = String(absFilePath || '').trim();
  if (!rawInput) return '';

  const posixPath = rawInput.replace(/\\/g, '/');
  for (const cat of UPLOAD_CATEGORY_FOLDERS) {
    const marker = `/${cat}/`;
    const idx = posixPath.indexOf(marker);
    if (idx !== -1) {
      return posixPath.substring(idx + 1);
    }
  }

  const fallbackDir = getFallbackUploadsDir();
  const publicUploads = getPublicUploadsDir();
  const candidateRoots = Array.from(
    new Set([
      uploadsDir,
      tryRealpath(uploadsDir),
      fallbackDir,
      tryRealpath(fallbackDir),
      publicUploads,
      tryRealpath(publicUploads),
    ])
  );
  const candidateTargets = Array.from(
    new Set([path.resolve(rawInput), tryRealpath(rawInput)])
  );

  for (const target of candidateTargets) {
    for (const root of candidateRoots) {
      const rel = path.relative(root, target);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return rel.split(path.sep).join('/');
      }
    }
  }

  return path.basename(rawInput);
}

export function normalizeStoredUploadPath(rawPath: string | null | undefined): string {
  const raw = String(rawPath || '').trim().replace(/\\/g, '/');
  if (!raw) return '';
  const stripped = raw.replace(/^\/+/, '').replace(/^uploads\//, '');
  const parts = stripped.split('/').filter((seg) => seg && seg !== '.' && seg !== '..');
  return parts.join('/');
}

export function getUploadUrl(fileNameOrPath: string | null | undefined): string {
  const raw = String(fileNameOrPath || '').trim();
  if (!raw) return '';
  if (/^(https?:\/\/|data:|blob:)/i.test(raw)) return raw;
  let normalized = normalizeStoredUploadPath(raw);
  if (!normalized) return '';
  if (!normalized.includes('/')) {
    const resolvedOnDisk = resolveUploadedFilePath(normalized);
    if (resolvedOnDisk) {
      const relFromDisk = normalizeStoredUploadPath(toRelativeUploadPath(resolvedOnDisk));
      if (relFromDisk) normalized = relFromDisk;
    }
  }
  return '/uploads/' + normalized.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

export function getUploadDisplayName(fileNameOrPath: string | null | undefined): string {
  const normalized = normalizeStoredUploadPath(fileNameOrPath);
  if (!normalized) return '';
  return path.posix.basename(normalized);
}

function findFileRecursive(baseDir: string, targetBasename: string, maxDepth = 3): string | null {
  if (maxDepth < 0 || !fs.existsSync(baseDir)) return null;
  const direct = path.join(baseDir, targetBasename);
  try {
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
      return direct;
    }
  } catch {
    // ignore
  }
  if (maxDepth === 0) return null;
  try {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const found = findFileRecursive(path.join(baseDir, entry.name), targetBasename, maxDepth - 1);
        if (found) return found;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

const UPLOAD_LOOKUP_TTL_MS = 5 * 60 * 1000;
const UPLOAD_LOOKUP_MAX_ENTRIES = 2000;
const uploadLookupCache = new Map<string, { resolved: string | null; size: number | null; expiresAt: number }>();
let uploadsMutationVersion = 0;

export function getUploadsMutationVersion(): number {
  return uploadsMutationVersion;
}

export function bumpUploadsMutationVersion(): void {
  uploadsMutationVersion++;
}

export function invalidateUploadLookupCache(fileNameOrPath?: string | null): void {
  uploadsMutationVersion++;
  if (!fileNameOrPath) {
    uploadLookupCache.clear();
    return;
  }
  const normalized = normalizeStoredUploadPath(fileNameOrPath);
  if (normalized) {
    uploadLookupCache.delete(normalized);
    const base = path.posix.basename(normalized);
    if (base) uploadLookupCache.delete(base);
  }
}

export function resolveUploadedFileMeta(
  fileNameOrPath: string | null | undefined
): { resolved: string | null; size: number | null } {
  const normalized = normalizeStoredUploadPath(fileNameOrPath);
  if (!normalized) return { resolved: null, size: null };

  const now = Date.now();
  const cached = uploadLookupCache.get(normalized);
  if (cached && cached.expiresAt > now) {
    return { resolved: cached.resolved, size: cached.size };
  }

  const cacheResult = (resolved: string | null, size: number | null): { resolved: string | null; size: number | null } => {
    if (uploadLookupCache.size >= UPLOAD_LOOKUP_MAX_ENTRIES) {
      uploadLookupCache.clear();
    }
    uploadLookupCache.set(normalized, { resolved, size, expiresAt: now + UPLOAD_LOOKUP_TTL_MS });
    return { resolved, size };
  };

  const fallbackUploads = getFallbackUploadsDir();
  const publicUploads = getPublicUploadsDir();
  const baseRoots = Array.from(new Set([uploadsDir, fallbackUploads, publicUploads]));

  for (const root of baseRoots) {
    const resolvedRoot = path.resolve(root);
    const candidate = path.resolve(resolvedRoot, normalized);
    if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) continue;
    try {
      if (fs.existsSync(candidate)) {
        const st = fs.statSync(candidate);
        if (st.isFile()) {
          return cacheResult(candidate, st.size);
        }
      }
    } catch {
      // ignore
    }
  }

  // Fallback for bare legacy filenames (e.g., "17330000_doc.pdf" stored without subfolder)
  const baseName = path.posix.basename(normalized);
  if (baseName) {
    const searchRoots: string[] = [];
    for (const root of baseRoots) {
      for (const cat of UPLOAD_CATEGORY_FOLDERS) {
        searchRoots.push(path.join(root, cat));
      }
    }
    for (const root of searchRoots) {
      const found = findFileRecursive(root, baseName, 3);
      if (found) {
        let size: number | null = null;
        try {
          size = fs.statSync(found).size;
        } catch {
          size = null;
        }
        return cacheResult(found, size);
      }
    }
  }

  return cacheResult(null, null);
}

export function resolveUploadedFilePath(fileNameOrPath: string | null | undefined): string | null {
  return resolveUploadedFileMeta(fileNameOrPath).resolved;
}

export function isAvatarFileStillReferenced(
  users: Array<{ profile_image?: string | null; avatar?: string | null }>,
  persons: Array<{ profile_image?: string | null; avatar?: string | null }>,
  fileNameOrPath: string | null | undefined
): boolean {
  const target = normalizeStoredUploadPath(fileNameOrPath);
  if (!target) return false;
  for (const u of users || []) {
    if (normalizeStoredUploadPath(u.profile_image) === target) return true;
    if (normalizeStoredUploadPath(u.avatar) === target) return true;
  }
  for (const p of persons || []) {
    if (normalizeStoredUploadPath(p.profile_image) === target) return true;
    if (normalizeStoredUploadPath(p.avatar) === target) return true;
  }
  return false;
}

export function isPersonTransferFileStillReferenced(
  persons: Array<{ transfer_file_name?: string | null }>,
  fileNameOrPath: string | null | undefined
): boolean {
  const target = normalizeStoredUploadPath(fileNameOrPath);
  if (!target) return false;
  for (const p of persons || []) {
    if (normalizeStoredUploadPath(p.transfer_file_name) === target) return true;
  }
  return false;
}

export function removeUnreferencedUploadFile(
  fileNameOrPath: string | null | undefined,
  stillReferenced: boolean
): void {
  if (stillReferenced || !fileNameOrPath) return;
  const resolved = resolveUploadedFilePath(fileNameOrPath);
  invalidateUploadLookupCache(fileNameOrPath);
  if (!resolved) return;
  try {
    const resolvedAbs = path.resolve(resolved);
    const allowedRoots = [uploadsDir, getFallbackUploadsDir(), getPublicUploadsDir()].map((r) => path.resolve(r));
    if (allowedRoots.some((r) => resolvedAbs.startsWith(r + path.sep))) {
      fs.unlinkSync(resolvedAbs);
    }
  } catch {
    // ignore cleanup errors
  }
}

export function getEventAttachments(
  ev: { file_name?: string | null; file_names?: string[] | null } | null | undefined
): string[] {
  if (!ev) return [];
  const seen = new Set<string>();
  const list: string[] = [];
  if (Array.isArray(ev.file_names)) {
    for (const raw of ev.file_names) {
      const s = String(raw || '').trim();
      if (s && !seen.has(s)) {
        seen.add(s);
        list.push(s);
      }
    }
    if (list.length > 0) return list;
  }
  const single = String(ev.file_name || '').trim();
  if (single && !seen.has(single)) {
    list.push(single);
  }
  return list;
}

export function getEventAttachmentSizes(
  ev: { file_name?: string | null; file_names?: string[] | null; file_size?: number | null; file_sizes?: number[] | null } | null | undefined
): Array<number | null> {
  if (!ev) return [];
  const files = getEventAttachments(ev);
  return files.map((_, idx) => {
    if (Array.isArray(ev.file_sizes) && typeof ev.file_sizes[idx] === 'number' && Number.isFinite(ev.file_sizes[idx])) {
      return ev.file_sizes[idx];
    }
    if (idx === 0 && typeof ev.file_size === 'number' && Number.isFinite(ev.file_size)) {
      return ev.file_size;
    }
    return null;
  });
}

