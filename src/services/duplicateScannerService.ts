import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { store } from '../db/store.ts';
import { formatDateTimeSQL } from '../utils/thai.ts';
import {
  APP_ROOT,
  getFallbackUploadsDir,
  getPublicUploadsDir,
  getUploadUrl,
  getEventAttachments,
  invalidateUploadLookupCache,
  normalizeStoredUploadPath,
  uploadsDir,
} from '../utils/uploads.ts';
import { invalidateSystemCacheStatCaches } from '../utils/systemCache.ts';
import { collectManualUploadReferences } from '../utils/manualDefaults.ts';

export type ScanScope = 'uploads' | 'web_assets' | 'all_web';

export type FileRootType =
  | 'uploads'
  | 'fallback_uploads'
  | 'public_uploads'
  | 'public'
  | 'views'
  | 'src'
  | 'data';

export interface ScannedServerFile {
  fileKey: string;
  rootType: FileRootType;
  relativePath: string;
  displayPath: string;
  fileName: string;
  ext: string;
  category: string;
  size: number;
  mtimeMs: number;
  modifiedAt: string;
  isImage: boolean;
  previewUrl: string | null;
  deletable: boolean;
  referencedBy: string[];
  isReferenced: boolean;
  isCanonical?: boolean;
  sha256?: string;
}

export interface DuplicateFileGroup {
  hash: string;
  size: number;
  count: number;
  wastedBytes: number;
  isImage: boolean;
  canonicalKey: string;
  files: ScannedServerFile[];
}

export interface FolderStatSummary {
  folder: string;
  rootType: FileRootType;
  files: number;
  bytes: number;
  duplicateFiles: number;
  wastedBytes: number;
}

export interface DuplicateScanReport {
  scope: ScanScope;
  scannedAt: string;
  scanDurationMs: number;
  totalFiles: number;
  totalBytes: number;
  duplicateGroupsCount: number;
  duplicateExtraFilesCount: number;
  wastedBytes: number;
  unusedUploadsCount: number;
  unusedUploadsBytes: number;
  groups: DuplicateFileGroup[];
  unusedUploads: ScannedServerFile[];
  folderBreakdown: FolderStatSummary[];
}

const IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.svg',
  '.ico',
  '.avif',
  '.heic',
  '.heif',
]);

const IGNORED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  '.next',
  '.cache',
  'backups',
]);

function encodeFileKey(rootType: FileRootType, relPath: string): string {
  return Buffer.from(`${rootType}::${relPath}`, 'utf8').toString('base64url');
}

function getRootDirForType(rootType: FileRootType): string | null {
  switch (rootType) {
    case 'uploads':
      return path.resolve(uploadsDir);
    case 'fallback_uploads':
      return path.resolve(getFallbackUploadsDir());
    case 'public_uploads':
      return path.resolve(getPublicUploadsDir());
    case 'public':
      return path.resolve(APP_ROOT, 'public');
    case 'views':
      return path.resolve(APP_ROOT, 'views');
    case 'src':
      return path.resolve(APP_ROOT, 'src');
    case 'data':
      return path.resolve(APP_ROOT, 'data');
    default:
      return null;
  }
}

function isWritableUploadRoot(rootType: FileRootType): boolean {
  return rootType === 'uploads' || rootType === 'fallback_uploads' || rootType === 'public_uploads';
}

const PUBLIC_PROTECTED_CODE_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.css',
  '.html',
  '.htm',
  '.ejs',
  '.json',
  '.webmanifest',
  '.xml',
  '.txt',
  '.map',
]);

const PROTECTED_PUBLIC_BASENAMES = new Set([
  'favicon.ico',
  'preview.png',
  'manifest.json',
  'offline.html',
]);

function isProtectedPublicAsset(relPath: string): boolean {
  const base = path.posix.basename(relPath).toLowerCase();
  const ext = path.posix.extname(base);
  if (PUBLIC_PROTECTED_CODE_EXTS.has(ext)) return true;
  if (PROTECTED_PUBLIC_BASENAMES.has(base)) return true;
  if (base.startsWith('logo.') || base.startsWith('icon-')) return true;
  return false;
}

export function resolveSafeFileKey(
  fileKey: string,
  requireWritableUpload = true
): { rootType: FileRootType; rootDir: string; absPath: string; relPath: string } | null {
  try {
    const decoded = Buffer.from(String(fileKey || ''), 'base64url').toString('utf8');
    const sepIdx = decoded.indexOf('::');
    if (sepIdx <= 0) return null;
    const rootType = decoded.slice(0, sepIdx) as FileRootType;
    const relPath = decoded.slice(sepIdx + 2).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!relPath || relPath.includes('\0') || relPath.includes('..')) return null;
    if (requireWritableUpload && !isWritableUploadRoot(rootType)) return null;
    const rootDir = getRootDirForType(rootType);
    if (!rootDir) return null;
    const absPath = path.resolve(rootDir, relPath);
    if (!absPath.startsWith(rootDir + path.sep)) return null;
    if (fs.existsSync(absPath) && fs.lstatSync(absPath).isSymbolicLink()) return null;
    return { rootType, rootDir, absPath, relPath };
  } catch {
    return null;
  }
}

function resolveDeletableDuplicateTarget(
  fileKey: string
): { rootType: FileRootType; rootDir: string; absPath: string; relPath: string } | null {
  const resolved = resolveSafeFileKey(fileKey, false);
  if (!resolved) return null;
  if (isWritableUploadRoot(resolved.rootType)) return resolved;
  if (resolved.rootType === 'public' && !isProtectedPublicAsset(resolved.relPath)) {
    return resolved;
  }
  return null;
}

function buildStaticCodeReferenceMap(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const addCodeRef = (urlPath: string, sourceLabel: string) => {
    const clean = urlPath.split(/[?#]/)[0].trim();
    if (!clean.startsWith('/')) return;
    const existing = map.get(clean) || [];
    if (!existing.includes(sourceLabel) && existing.length < 4) {
      existing.push(sourceLabel);
      map.set(clean, existing);
    }
  };

  const scanTextFile = (absPath: string, label: string) => {
    try {
      const st = fs.statSync(absPath);
      if (!st.isFile() || st.size > 512 * 1024) return;
      const content = fs.readFileSync(absPath, 'utf8');
      const re = /["'`(](\/(?:images|assets|favicon\.ico|manifest\.json|offline\.html|[a-zA-Z0-9_-]+\.(?:js|ico|png|jpg|jpeg|webp|svg|css))[a-zA-Z0-9_./-]*)/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(content)) !== null) {
        addCodeRef(match[1], label);
      }
    } catch {
      // ignore unreadable file
    }
  };

  const walkTextDir = (dir: string, labelPrefix: string, exts: Set<string>) => {
    if (!fs.existsSync(dir)) return;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!IGNORED_DIR_NAMES.has(entry.name)) {
            walkTextDir(full, `${labelPrefix}/${entry.name}`, exts);
          }
        } else if (entry.isFile() && exts.has(path.extname(entry.name).toLowerCase())) {
          scanTextFile(full, `${labelPrefix}/${entry.name}`);
        }
      }
    } catch {
      // ignore
    }
  };

  walkTextDir(path.join(APP_ROOT, 'views'), 'views', new Set(['.ejs', '.html']));
  walkTextDir(path.join(APP_ROOT, 'src'), 'src', new Set(['.ts', '.tsx', '.js']));
  scanTextFile(path.join(APP_ROOT, 'index.html'), 'index.html');
  for (const pf of ['manifest.json', 'sw.js', 'service-worker.js', 'theme.js', 'device-switch.js']) {
    scanTextFile(path.join(APP_ROOT, 'public', pf), `public/${pf}`);
  }
  return map;
}

function buildReferenceMap(): Map<string, string[]> {
  const refs = new Map<string, string[]>();
  const addRef = (rawPath: string | null | undefined, label: string) => {
    const norm = normalizeStoredUploadPath(rawPath);
    if (!norm) return;
    const existing = refs.get(norm) || [];
    if (!existing.includes(label)) existing.push(label);
    refs.set(norm, existing);
    const base = path.posix.basename(norm);
    if (base && base !== norm) {
      const baseList = refs.get(base) || [];
      if (!baseList.includes(label)) baseList.push(label);
      refs.set(base, baseList);
    }
  };

  const data = store.getData();
  for (const ev of data.events || []) {
    const evLabel = `วาระงาน #${ev.id}: ${(ev.title || '').slice(0, 36)}`;
    for (const fp of getEventAttachments(ev)) {
      addRef(fp, `แนบหลัก · ${evLabel}`);
    }
    if (ev.postpone_file_name) addRef(ev.postpone_file_name, `เอกสารเลื่อน · ${evLabel}`);
    if (ev.cancel_file_name) addRef(ev.cancel_file_name, `เอกสารยกเลิก · ${evLabel}`);
  }
  for (const u of data.users || []) {
    const uLabel = `ผู้ใช้: ${u.username}`;
    if (u.profile_image) addRef(u.profile_image, uLabel);
    if (u.avatar) addRef(u.avatar, uLabel);
  }
  for (const p of data.responsible_persons || []) {
    const pLabel = `บุคลากร: ${p.name}`;
    if (p.profile_image) addRef(p.profile_image, pLabel);
    if (p.avatar) addRef(p.avatar, pLabel);
    if (p.transfer_file_name) addRef(p.transfer_file_name, `เอกสารย้าย · ${pLabel}`);
  }
  const logo = data.system_settings?.site_logo;
  if (logo) {
    addRef(logo, 'โลโก้ระบบ (Branding)');
    const cleanLogo = String(logo).replace(/^\/+/, '');
    if (cleanLogo) addRef(cleanLogo, 'โลโก้ระบบ (Branding)');
  }
  for (const ch of data.changelog || []) {
    const matches = String(ch.changes || '').match(/\/uploads\/[^"'\s)]+/gi) || [];
    for (const m of matches) {
      addRef(m, `Changelog v${ch.version}`);
    }
  }
  for (const mUrl of collectManualUploadReferences(data.user_manual)) {
    addRef(mUrl, 'คู่มือการใช้งาน (/manual)');
  }
  return refs;
}

function hashFileSha256Sync(absPath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(absPath, 'r');
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function resolvePreviewUrl(rootType: FileRootType, relPath: string, isImage: boolean): string | null {
  if (!isImage) return null;
  if (isWritableUploadRoot(rootType)) {
    return getUploadUrl(relPath);
  }
  if (rootType === 'public') {
    return '/' + relPath.split('/').map((s) => encodeURIComponent(s)).join('/');
  }
  return null;
}

function walkScopeFiles(
  rootType: FileRootType,
  rootDir: string,
  refMap: Map<string, string[]>,
  staticCodeRefs: Map<string, string[]>,
  seenAbsPaths: Set<string>,
  out: Array<ScannedServerFile & { absPath: string }>
): void {
  if (!rootDir || !fs.existsSync(rootDir)) return;
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.write_probe_') || entry.name.endsWith('.tmp') || entry.name.includes('.webp_tmp_')) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIR_NAMES.has(entry.name)) continue;
        // Skip public/uploads when scanning 'public' since public_uploads handles it separately
        if (rootType === 'public' && entry.name === 'uploads') continue;
        walk(fullPath);
      } else if (entry.isFile()) {
        let realAbs = fullPath;
        try {
          realAbs = fs.realpathSync(fullPath);
        } catch {
          realAbs = path.resolve(fullPath);
        }
        if (seenAbsPaths.has(realAbs)) continue;
        seenAbsPaths.add(realAbs);

        let st: fs.Stats;
        try {
          st = fs.statSync(fullPath);
        } catch {
          continue;
        }
        if (!st.isFile()) continue;

        const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/');
        const ext = path.extname(entry.name).toLowerCase();
        const isImage = IMAGE_EXTS.has(ext);
        const topSeg = relPath.split('/')[0] || rootType;
        const category = isWritableUploadRoot(rootType) ? topSeg : `${rootType}/${topSeg}`;
        const normRel = normalizeStoredUploadPath(relPath);
        const baseName = path.posix.basename(relPath);
        const publicUrlPath = rootType === 'public' ? `/${relPath}` : '';

        const mergedRefs: string[] = [];
        for (const r of refMap.get(normRel) || refMap.get(baseName) || refMap.get(`public/${relPath}`) || []) {
          if (!mergedRefs.includes(r)) mergedRefs.push(r);
        }
        if (publicUrlPath) {
          for (const r of refMap.get(publicUrlPath) || []) {
            if (!mergedRefs.includes(r)) mergedRefs.push(r);
          }
          const codeSources = staticCodeRefs.get(publicUrlPath) || [];
          if (codeSources.length > 0) {
            mergedRefs.push(`เทมเพลต/โค้ด (${codeSources.join(', ')})`);
          }
        }

        const isPublicSafeDeletable =
          rootType === 'public' &&
          !isProtectedPublicAsset(relPath) &&
          mergedRefs.length === 0;
        const deletable = isWritableUploadRoot(rootType) || isPublicSafeDeletable;

        const displayPrefix =
          rootType === 'uploads'
            ? 'uploads/'
            : rootType === 'fallback_uploads'
              ? 'tmp_uploads/'
              : rootType === 'public_uploads'
                ? 'public/uploads/'
                : `${rootType}/`;

        out.push({
          absPath: fullPath,
          fileKey: encodeFileKey(rootType, relPath),
          rootType,
          relativePath: relPath,
          displayPath: `${displayPrefix}${relPath}`,
          fileName: entry.name,
          ext,
          category,
          size: st.size,
          mtimeMs: st.mtimeMs,
          modifiedAt: formatDateTimeSQL(new Date(st.mtimeMs)),
          isImage,
          previewUrl: resolvePreviewUrl(rootType, relPath, isImage),
          deletable,
          referencedBy: mergedRefs,
          isReferenced: mergedRefs.length > 0,
        });
      }
    }
  };
  walk(rootDir);
}

export function scanDuplicateServerFiles(scope: ScanScope = 'uploads'): DuplicateScanReport {
  const startMs = Date.now();
  const refMap = buildReferenceMap();
  const staticCodeRefs = scope === 'uploads' ? new Map<string, string[]>() : buildStaticCodeReferenceMap();
  const seenAbsPaths = new Set<string>();
  const collected: Array<ScannedServerFile & { absPath: string }> = [];

  const rootsToScan: Array<{ type: FileRootType; dir: string }> = [
    { type: 'uploads', dir: path.resolve(uploadsDir) },
    { type: 'fallback_uploads', dir: path.resolve(getFallbackUploadsDir()) },
    { type: 'public_uploads', dir: path.resolve(getPublicUploadsDir()) },
  ];

  if (scope === 'web_assets' || scope === 'all_web') {
    rootsToScan.push({ type: 'public', dir: path.resolve(APP_ROOT, 'public') });
  }
  if (scope === 'all_web') {
    rootsToScan.push(
      { type: 'views', dir: path.resolve(APP_ROOT, 'views') },
      { type: 'src', dir: path.resolve(APP_ROOT, 'src') },
      { type: 'data', dir: path.resolve(APP_ROOT, 'data') }
    );
  }

  for (const item of rootsToScan) {
    walkScopeFiles(item.type, item.dir, refMap, staticCodeRefs, seenAbsPaths, collected);
  }

  let totalBytes = 0;
  const bySize = new Map<number, Array<ScannedServerFile & { absPath: string }>>();
  for (const f of collected) {
    totalBytes += f.size;
    if (f.size <= 0) continue;
    const arr = bySize.get(f.size) || [];
    arr.push(f);
    bySize.set(f.size, arr);
  }

  // Hash only files sharing identical byte length (major performance optimization)
  const byHash = new Map<string, Array<ScannedServerFile & { absPath: string }>>();
  for (const candidates of bySize.values()) {
    if (candidates.length < 2) continue;
    for (const file of candidates) {
      try {
        const hash = hashFileSha256Sync(file.absPath);
        file.sha256 = hash;
        const bucket = byHash.get(hash) || [];
        bucket.push(file);
        byHash.set(hash, bucket);
      } catch {
        // ignore unreadable file
      }
    }
  }

  const groups: DuplicateFileGroup[] = [];
  const dupFileKeys = new Set<string>();
  let duplicateExtraFilesCount = 0;
  let wastedBytes = 0;
  const folderDupStats = new Map<string, { duplicateFiles: number; wastedBytes: number }>();

  for (const [hash, rawFiles] of byHash.entries()) {
    if (rawFiles.length < 2) continue;
    // Sort canonical candidate first: non-deletable system assets > referenced > oldest mtime
    const sorted = [...rawFiles].sort((a, b) => {
      if (a.deletable !== b.deletable) return a.deletable ? 1 : -1;
      if (a.isReferenced !== b.isReferenced) return a.isReferenced ? -1 : 1;
      if (b.referencedBy.length !== a.referencedBy.length) return b.referencedBy.length - a.referencedBy.length;
      return a.mtimeMs - b.mtimeMs;
    });

    const canonical = sorted[0];
    canonical.isCanonical = true;

    const cleanFiles: ScannedServerFile[] = sorted.map((item) => {
      const { absPath: _omit, ...rest } = item;
      dupFileKeys.add(rest.fileKey);
      return rest;
    });

    const extraCount = cleanFiles.length - 1;
    const groupWaste = canonical.size * extraCount;
    duplicateExtraFilesCount += extraCount;
    wastedBytes += groupWaste;

    for (let i = 1; i < cleanFiles.length; i++) {
      const f = cleanFiles[i];
      const fKey = `${f.rootType}:${f.category}`;
      const prev = folderDupStats.get(fKey) || { duplicateFiles: 0, wastedBytes: 0 };
      prev.duplicateFiles += 1;
      prev.wastedBytes += f.size;
      folderDupStats.set(fKey, prev);
    }

    groups.push({
      hash,
      size: canonical.size,
      count: cleanFiles.length,
      wastedBytes: groupWaste,
      isImage: canonical.isImage,
      canonicalKey: canonical.fileKey,
      files: cleanFiles,
    });
  }

  groups.sort((a, b) => b.wastedBytes - a.wastedBytes || b.count - a.count);

  const unusedUploads: ScannedServerFile[] = [];
  let unusedUploadsBytes = 0;
  const folderMap = new Map<string, FolderStatSummary>();

  for (const raw of collected) {
    const { absPath: _omit, ...f } = raw;
    const fKey = `${f.rootType}:${f.category}`;
    const folderEntry = folderMap.get(fKey) || {
      folder: f.category,
      rootType: f.rootType,
      files: 0,
      bytes: 0,
      duplicateFiles: folderDupStats.get(fKey)?.duplicateFiles || 0,
      wastedBytes: folderDupStats.get(fKey)?.wastedBytes || 0,
    };
    folderEntry.files += 1;
    folderEntry.bytes += f.size;
    folderMap.set(fKey, folderEntry);

    if (f.deletable && !f.isReferenced) {
      unusedUploads.push(f);
      unusedUploadsBytes += f.size;
    }
  }

  unusedUploads.sort((a, b) => b.size - a.size || b.mtimeMs - a.mtimeMs);
  const folderBreakdown = Array.from(folderMap.values()).sort((a, b) => b.bytes - a.bytes);

  return {
    scope,
    scannedAt: formatDateTimeSQL(new Date()),
    scanDurationMs: Date.now() - startMs,
    totalFiles: collected.length,
    totalBytes,
    duplicateGroupsCount: groups.length,
    duplicateExtraFilesCount,
    wastedBytes,
    unusedUploadsCount: unusedUploads.length,
    unusedUploadsBytes,
    groups,
    unusedUploads,
    folderBreakdown,
  };
}

function relinkStoreReferences(oldRelativePaths: Set<string>, newRelativePath: string): number {
  const newNorm = normalizeStoredUploadPath(newRelativePath);
  if (!newNorm || oldRelativePaths.size === 0) return 0;

  const matchesOld = (raw: string | null | undefined): boolean => {
    const norm = normalizeStoredUploadPath(raw);
    if (!norm) return false;
    if (oldRelativePaths.has(norm)) return true;
    const base = path.posix.basename(norm);
    return oldRelativePaths.has(base);
  };

  const data = store.getData();
  let updatedCount = 0;

  for (const ev of data.events || []) {
    let changed = false;
    if (ev.file_name && matchesOld(ev.file_name)) {
      ev.file_name = newNorm;
      changed = true;
    }
    if (Array.isArray(ev.file_names) && ev.file_names.length > 0) {
      let arrChanged = false;
      const nextArr: string[] = [];
      const seenArr = new Set<string>();
      for (const fp of ev.file_names) {
        const replaced = matchesOld(fp) ? newNorm : fp;
        if (replaced !== fp) arrChanged = true;
        if (replaced && !seenArr.has(replaced)) {
          seenArr.add(replaced);
          nextArr.push(replaced);
        }
      }
      if (arrChanged) {
        ev.file_names = nextArr;
        ev.file_name = nextArr[0] || null;
        changed = true;
      }
    }
    if (ev.postpone_file_name && matchesOld(ev.postpone_file_name)) {
      ev.postpone_file_name = newNorm;
      changed = true;
    }
    if (ev.cancel_file_name && matchesOld(ev.cancel_file_name)) {
      ev.cancel_file_name = newNorm;
      changed = true;
    }
    if (changed) {
      updatedCount++;
      void store.syncEventWrite(ev, false, { skipSyncLog: true });
    }
  }

  for (const u of data.users || []) {
    let changed = false;
    if (u.profile_image && matchesOld(u.profile_image)) {
      u.profile_image = newNorm;
      u.avatar = newNorm;
      changed = true;
    } else if (u.avatar && matchesOld(u.avatar)) {
      u.avatar = newNorm;
      changed = true;
    }
    if (changed) {
      updatedCount++;
      void store.syncUserWrite(u, false);
    }
  }

  for (const p of data.responsible_persons || []) {
    let changed = false;
    if (p.profile_image && matchesOld(p.profile_image)) {
      p.profile_image = newNorm;
      p.avatar = newNorm;
      changed = true;
    } else if (p.avatar && matchesOld(p.avatar)) {
      p.avatar = newNorm;
      changed = true;
    }
    if (p.transfer_file_name && matchesOld(p.transfer_file_name)) {
      p.transfer_file_name = newNorm;
      changed = true;
    }
    if (changed) {
      updatedCount++;
      void store.syncPersonProfileWrite(p, false);
    }
  }

  if (data.system_settings?.site_logo && matchesOld(data.system_settings.site_logo)) {
    const nextUrl = getUploadUrl(newNorm);
    store.updateSystemSettings({ site_logo: nextUrl });
    updatedCount++;
  }

  const newUrl = getUploadUrl(newNorm);
  for (const ch of data.changelog || []) {
    let content = String(ch.changes || '');
    let chChanged = false;
    for (const oldRel of oldRelativePaths) {
      const oldUrl = getUploadUrl(oldRel);
      if (oldUrl && content.includes(oldUrl)) {
        content = content.split(oldUrl).join(newUrl);
        chChanged = true;
      }
    }
    if (chChanged) {
      ch.changes = content;
      updatedCount++;
    }
  }

  if (updatedCount > 0) {
    store.save();
  }
  return updatedCount;
}

export interface DeduplicateResult {
  deletedCount: number;
  freedBytes: number;
  relinkedReferences: number;
  skippedCount: number;
  deletedPaths: string[];
}

export function deduplicateDuplicateFiles(params: {
  mode: 'group' | 'auto_all' | 'selected';
  scope?: ScanScope;
  groupHash?: string;
  keepFileKey?: string;
  keepMap?: Record<string, string>;
  fileKeys?: string[];
  relinkReferences?: boolean;
  actor?: { username: string; name: string };
}): DeduplicateResult {
  const report = scanDuplicateServerFiles(params.scope || 'uploads');
  const shouldRelink = params.relinkReferences !== false;
  let deletedCount = 0;
  let freedBytes = 0;
  let relinkedReferences = 0;
  let skippedCount = 0;
  const deletedPaths: string[] = [];

  const processGroup = (group: DuplicateFileGroup, explicitKeepKey?: string, allowedDeleteSet?: Set<string>) => {
    const keepFile =
      (explicitKeepKey ? group.files.find((f) => f.fileKey === explicitKeepKey) : undefined) ||
      group.files.find((f) => f.fileKey === group.canonicalKey) ||
      group.files[0];
    if (!keepFile) return;

    const toDelete = group.files.filter((f) => {
      if (f.fileKey === keepFile.fileKey) return false;
      if (allowedDeleteSet && !allowedDeleteSet.has(f.fileKey)) return false;
      return true;
    });

    if (toDelete.length === 0) return;

    const oldRelSet = new Set<string>();
    for (const target of toDelete) {
      if (!target.deletable) {
        skippedCount++;
        continue;
      }
      const resolved = resolveDeletableDuplicateTarget(target.fileKey);
      if (!resolved) {
        skippedCount++;
        continue;
      }
      if (target.isReferenced && !shouldRelink) {
        skippedCount++;
        continue;
      }
      if (target.isReferenced && shouldRelink && isWritableUploadRoot(keepFile.rootType)) {
        oldRelSet.add(normalizeStoredUploadPath(target.relativePath));
        oldRelSet.add(path.posix.basename(target.relativePath));
      } else if (target.isReferenced && !isWritableUploadRoot(keepFile.rootType)) {
        // Relinking to public/ path if needed isn't upload-relative; skip safely
        skippedCount++;
        continue;
      }

      try {
        if (fs.existsSync(resolved.absPath)) {
          fs.unlinkSync(resolved.absPath);
          deletedCount++;
          freedBytes += target.size;
          deletedPaths.push(target.displayPath);
          invalidateUploadLookupCache(target.relativePath);
        }
      } catch {
        skippedCount++;
      }
    }

    if (oldRelSet.size > 0 && isWritableUploadRoot(keepFile.rootType)) {
      relinkedReferences += relinkStoreReferences(oldRelSet, keepFile.relativePath);
    }
  };

  if (params.mode === 'group' && params.groupHash) {
    const targetGroup = report.groups.find((g) => g.hash === params.groupHash);
    if (targetGroup) {
      processGroup(targetGroup, params.keepFileKey);
    }
  } else if (params.mode === 'selected' && Array.isArray(params.fileKeys)) {
    const selectedSet = new Set(params.fileKeys.map(String));
    for (const group of report.groups) {
      // Ensure we never delete ALL files in a group via selected mode
      const remaining = group.files.filter((f) => !selectedSet.has(f.fileKey));
      if (remaining.length === 0 && group.files.length > 0) {
        selectedSet.delete(group.canonicalKey || group.files[0].fileKey);
      }
      processGroup(group, remaining[0]?.fileKey || group.canonicalKey, selectedSet);
    }
  } else if (params.mode === 'auto_all') {
    for (const group of report.groups) {
      const keepKey =
        params.keepMap && typeof params.keepMap[group.hash] === 'string'
          ? params.keepMap[group.hash]
          : group.canonicalKey;
      processGroup(group, keepKey);
    }
  }

  invalidateSystemCacheStatCaches();

  if (deletedCount > 0) {
    const scope = params.scope || 'uploads';
    const actorUser = params.actor?.username || 'admin';
    const actorName = params.actor?.name || actorUser;
    const summaryText = `ลบไฟล์ซ้ำในเซิร์ฟเวอร์ ${deletedCount} ไฟล์ (ประหยัดพื้นที่ ${(freedBytes / 1024).toFixed(1)} KB${relinkedReferences > 0 ? `, อัปเดตการอ้างอิง ${relinkedReferences} รายการ` : ''})`;
    store.recordFileMaintenanceLog({
      action_type: 'deduplicate',
      scope,
      scanned_files: report.totalFiles,
      duplicate_groups: report.duplicateGroupsCount,
      duplicate_extra_files: report.duplicateExtraFilesCount,
      unused_uploads: report.unusedUploadsCount,
      deleted_count: deletedCount,
      reclaimed_bytes: freedBytes,
      relinked_refs: relinkedReferences,
      actor_username: actorUser,
      actor_name: actorName,
      detail: summaryText,
    });
    if (params.actor) {
      store.logAudit(actorUser, actorName, 'DELETE_DUPLICATE_FILES', 'system', null, summaryText);
    }
  }

  return { deletedCount, freedBytes, relinkedReferences, skippedCount, deletedPaths };
}

export function deleteUnusedUploadFiles(
  fileKeys: string[],
  actor?: { username: string; name: string },
  scope = 'uploads'
): { deletedCount: number; freedBytes: number; skippedCount: number } {
  const refMap = buildReferenceMap();
  let deletedCount = 0;
  let freedBytes = 0;
  let skippedCount = 0;

  for (const key of fileKeys) {
    const resolved = resolveSafeFileKey(key, true);
    if (!resolved) {
      skippedCount++;
      continue;
    }
    const normRel = normalizeStoredUploadPath(resolved.relPath);
    const baseName = path.posix.basename(normRel);
    if (refMap.has(normRel) || refMap.has(baseName)) {
      skippedCount++;
      continue;
    }
    try {
      const st = fs.statSync(resolved.absPath);
      if (st.isFile()) {
        fs.unlinkSync(resolved.absPath);
        deletedCount++;
        freedBytes += st.size;
        invalidateUploadLookupCache(resolved.relPath);
      }
    } catch {
      skippedCount++;
    }
  }

  invalidateSystemCacheStatCaches();

  if (deletedCount > 0) {
    const actorUser = actor?.username || 'admin';
    const actorName = actor?.name || actorUser;
    const summaryText = `ลบไฟล์อัปโหลดที่ไม่ได้ใช้งาน ${deletedCount} ไฟล์ (ประหยัดพื้นที่ ${(freedBytes / 1024).toFixed(1)} KB)`;
    store.recordFileMaintenanceLog({
      action_type: 'delete_unused',
      scope,
      scanned_files: 0,
      duplicate_groups: 0,
      duplicate_extra_files: 0,
      unused_uploads: deletedCount,
      deleted_count: deletedCount,
      reclaimed_bytes: freedBytes,
      relinked_refs: 0,
      actor_username: actorUser,
      actor_name: actorName,
      detail: summaryText,
    });
    if (actor) {
      store.logAudit(actorUser, actorName, 'DELETE_UNUSED_UPLOADS', 'system', null, summaryText);
    }
  }

  return { deletedCount, freedBytes, skippedCount };
}
