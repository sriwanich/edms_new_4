import fs from 'fs';
import path from 'path';
import ejs from 'ejs';
import * as tar from 'tar';
import {
  classifyFileCategory,
  computeBufferSha256,
  computeFileSha256,
  isProtectedPath,
  normalizeUnixRelPath,
  resolveConfinedPath,
  SMART_UPDATES_ROOT,
  validateFilePermissions,
} from './security.ts';
import {
  acquireUpdateLock,
  appendUpdateLog,
  createPreUpdateSnapshotBackup,
  releaseUpdateLock,
} from './backupAndLock.ts';
import { buildSignedWorkspaceManifest, saveManifestRecord, validateUpdateManifest } from './manifestEngine.ts';
import {
  deployFrontendIncrementalRelease,
  getActiveFrontendFilesIndex,
  getFrontendStatus,
} from './frontendEngine.ts';
import { reloadRuntimePlugin } from './pluginManager.ts';
import { deployBackendCoreZeroDowntime } from './workerManager.ts';
import { bumpPatchVersion } from './updateScheduler.ts';
import { store } from '../db/store.ts';
import { UpdateFileCategory, UpdateManifest } from './types.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';

function resolveValidSemver(explicitVer?: string): string {
  if (explicitVer && /^\d+\.\d+\.\d+(-[a-zA-Z0-9._-]+)?$/.test(explicitVer.trim())) {
    return explicitVer.trim();
  }
  const baseRaw = String(getFrontendStatus().activeVersion || store.getLatestVersion() || '3.2.0').split('-')[0];
  const baseClean = /^\d+\.\d+\.\d+$/.test(baseRaw) ? baseRaw : '3.2.0';
  return bumpPatchVersion(baseClean);
}

const UPLOAD_STAGING_DIR = path.join(SMART_UPDATES_ROOT, 'staging');
const FRONTEND_BASELINE_DIR = path.join(SMART_UPDATES_ROOT, 'releases', 'frontend', 'fe-baseline-initial');

const TEXT_EDITABLE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.ejs', '.html', '.htm', '.css', '.scss',
  '.json', '.md', '.txt', '.yml', '.yaml', '.sql', '.svg', '.xml', '.webmanifest',
]);

const MAX_EDITABLE_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB

export interface WorkspaceFileEntry {
  path: string;
  name: string;
  dir: string;
  ext: string;
  category: UpdateFileCategory;
  size: number;
  updatedAt: string;
  editableText: boolean;
  protected: boolean;
}

export interface StagedArchiveItem {
  path: string;
  category: UpdateFileCategory;
  size: number;
  sha256: string;
  action: 'add' | 'modify';
  blockedReason?: string;
}

export interface StagedArchivePreview {
  stagingId: string;
  createdAt: string;
  archiveName: string;
  items: StagedArchiveItem[];
  blockedItems: Array<{ path: string; reason: string }>;
  counts: {
    total: number;
    frontend: number;
    plugin: number;
    core: number;
    blocked: number;
  };
}

function ensureStagingDir(): void {
  if (!fs.existsSync(UPLOAD_STAGING_DIR)) {
    fs.mkdirSync(UPLOAD_STAGING_DIR, { recursive: true });
  }
}

/**
 * Preserve original baseline file into fe-baseline-initial before first in-system overwrite
 * so instant Rollback to initial baseline always restores the exact original view/asset.
 */
function snapshotBaselineFrontendFileIfNeeded(relPath: string): void {
  const norm = normalizeUnixRelPath(relPath);
  if (!norm.startsWith('views/') && !norm.startsWith('public/')) return;
  const appRoot = process.cwd();
  try {
    const srcAbs = resolveConfinedPath(appRoot, norm);
    if (!fs.existsSync(srcAbs) || !fs.statSync(srcAbs).isFile()) return;
    const baseTarget = resolveConfinedPath(FRONTEND_BASELINE_DIR, norm);
    if (!fs.existsSync(baseTarget)) {
      fs.mkdirSync(path.dirname(baseTarget), { recursive: true });
      fs.copyFileSync(srcAbs, baseTarget);
    }
    if (norm.startsWith('views/')) {
      const baseViews = path.join(FRONTEND_BASELINE_DIR, 'views');
      const rootViews = path.join(appRoot, 'views');
      if (fs.existsSync(rootViews)) {
        const seedMissing = (sDir: string, dDir: string) => {
          if (!fs.existsSync(dDir)) fs.mkdirSync(dDir, { recursive: true });
          for (const item of fs.readdirSync(sDir, { withFileTypes: true })) {
            const s = path.join(sDir, item.name);
            const d = path.join(dDir, item.name);
            if (item.isDirectory()) seedMissing(s, d);
            else if (item.isFile() && !fs.existsSync(d)) fs.copyFileSync(s, d);
          }
        };
        seedMissing(rootViews, baseViews);
      }
    }
  } catch {
    // non-fatal best effort
  }
}

export function listEditableWorkspaceFiles(): WorkspaceFileEntry[] {
  const root = process.cwd();
  const out: WorkspaceFileEntry[] = [];
  const allowedDirs = ['views', 'public', 'plugins', 'src', 'data/holidays', 'docs'];
  const allowedRootFiles = ['server.ts', 'index.html', 'package.json', 'tsconfig.json', 'vite.config.ts'];

  const addFile = (rel: string, abs: string) => {
    const norm = normalizeUnixRelPath(rel);
    if (isProtectedPath(norm)) return;
    if (norm.startsWith('public/assets/aistudio/')) return; // Skip bulk imported screenshot archive from tree clutter
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) return;
      const ext = path.extname(norm).toLowerCase();
      const category = classifyFileCategory(norm);
      const editableText =
        (TEXT_EDITABLE_EXTENSIONS.has(ext) || ext === '') &&
        st.size <= MAX_EDITABLE_TEXT_BYTES &&
        category !== 'F_PROTECTED';
      out.push({
        path: norm,
        name: path.posix.basename(norm),
        dir: path.posix.dirname(norm) === '.' ? '' : path.posix.dirname(norm),
        ext,
        category,
        size: st.size,
        updatedAt: new Date(st.mtimeMs).toISOString().slice(0, 19).replace('T', ' '),
        editableText,
        protected: category === 'F_PROTECTED',
      });
    } catch {
      // skip unreadable
    }
  };

  for (const rf of allowedRootFiles) {
    const abs = path.join(root, rf);
    if (fs.existsSync(abs)) addFile(rf, abs);
  }

  const MAX_TREE_FILES = 2000;
  const walk = (relDir: string) => {
    if (out.length >= MAX_TREE_FILES) return;
    const absDir = path.join(root, relDir);
    if (!fs.existsSync(absDir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= MAX_TREE_FILES) break;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const rel = path.posix.join(relDir, entry.name);
      if (isProtectedPath(rel)) continue;
      const abs = path.join(root, rel);
      if (entry.isDirectory()) {
        walk(rel);
      } else if (entry.isFile()) {
        addFile(rel, abs);
      }
    }
  };

  for (const d of allowedDirs) {
    walk(d);
  }

  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export function readWorkspaceTextFile(rawRelPath: string): {
  ok: boolean;
  path: string;
  category: UpdateFileCategory;
  size: number;
  sha256: string;
  content: string;
  updatedAt: string;
} {
  const norm = normalizeUnixRelPath(rawRelPath);
  if (isProtectedPath(norm)) {
    throw new Error(`ไฟล์ "${norm}" อยู่ในกลุ่ม F (Protected) ห้ามเข้าถึงหรือแก้ไขอัตโนมัติ`);
  }
  const abs = resolveConfinedPath(process.cwd(), norm);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    throw new Error(`ไม่พบไฟล์: ${norm}`);
  }
  const st = fs.statSync(abs);
  const ext = path.extname(norm).toLowerCase();
  if (!TEXT_EDITABLE_EXTENSIONS.has(ext) && ext !== '') {
    throw new Error(`ไฟล์นามสกุล ${ext} เป็นไฟล์ไบนารี กรุณาใช้การอัปโหลดไฟล์แทนการแก้ไขข้อความ`);
  }
  if (st.size > MAX_EDITABLE_TEXT_BYTES) {
    throw new Error(`ไฟล์มีขนาดใหญ่เกิน ${Math.round(MAX_EDITABLE_TEXT_BYTES / 1024)} KB สำหรับตัวแก้ไขโค้ด`);
  }
  const buf = fs.readFileSync(abs);
  return {
    ok: true,
    path: norm,
    category: classifyFileCategory(norm),
    size: st.size,
    sha256: computeBufferSha256(buf),
    content: buf.toString('utf8'),
    updatedAt: new Date(st.mtimeMs).toISOString().slice(0, 19).replace('T', ' '),
  };
}

export function writeAtomicConfinedFile(relPath: string, data: Buffer): { absPath: string; sha256: string; existed: boolean } {
  const norm = normalizeUnixRelPath(relPath);
  if (isProtectedPath(norm)) {
    throw new Error(`Protected Category-F path rejected: ${norm}`);
  }
  const category = classifyFileCategory(norm);
  const absPath = resolveConfinedPath(process.cwd(), norm);
  const perm = validateFilePermissions(absPath, category);
  if (!perm.ok) {
    throw new Error(perm.reason || `Insufficient permission for ${norm}`);
  }

  const existed = fs.existsSync(absPath);
  if (existed) {
    snapshotBaselineFrontendFileIfNeeded(norm);
  }
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, absPath);
  } catch {
    fs.writeFileSync(absPath, data);
  }
  return {
    absPath,
    sha256: computeFileSha256(absPath),
    existed,
  };
}

export async function saveWorkspaceFileAndApply(options: {
  relPath: string;
  content: string;
  actor: string;
  autoApply?: boolean;
  isCreate?: boolean;
  version?: string;
}): Promise<{
  ok: boolean;
  message: string;
  path: string;
  category: UpdateFileCategory;
  sha256: string;
  size: number;
  appliedMode: 'frontend-zero-restart' | 'plugin-hot-reload' | 'core-worker-b-staged' | 'saved-only';
  backupFilename?: string;
}> {
  const norm = normalizeUnixRelPath(options.relPath);
  if (!norm) {
    throw new Error('กรุณาระบุพาธไฟล์');
  }
  if (isProtectedPath(norm)) {
    throw new Error(`ไม่สามารถแก้ไขไฟล์กลุ่ม F (${norm}) ได้`);
  }
  const absTarget = resolveConfinedPath(process.cwd(), norm);
  if (options.isCreate && fs.existsSync(absTarget)) {
    throw new Error(`มีไฟล์ "${norm}" อยู่ในระบบแล้ว`);
  }

  const category = classifyFileCategory(norm);
  const perm = validateFilePermissions(absTarget, category);
  if (!perm.ok) {
    throw new Error(perm.reason || `ไม่มีสิทธิ์เขียนไฟล์ ${norm}`);
  }

  const buf = Buffer.from(options.content, 'utf8');
  if (buf.length > MAX_EDITABLE_TEXT_BYTES) {
    throw new Error('เนื้อหาไฟล์เกินขนาดสูงสุด 2 MB');
  }

  const ext = path.extname(norm).toLowerCase();
  if (ext === '.json') {
    try {
      JSON.parse(options.content);
    } catch (err) {
      throw new Error(`รูปแบบ JSON ไม่ถูกต้อง: ${err instanceof Error ? err.message : 'Syntax error'}`);
    }
  } else if (ext === '.ejs') {
    try {
      ejs.compile(options.content, { filename: absTarget });
    } catch (err) {
      throw new Error(`รูปแบบ EJS Syntax ไม่ถูกต้อง: ${err instanceof Error ? err.message : 'Syntax error'}`);
    }
  }

  // Backup snapshot before overwriting
  const backup = await createPreUpdateSnapshotBackup('editor');

  // If this is a Category C plugin entry file and autoApply is enabled, delegate to reloadRuntimePlugin
  // so validation failure automatically restores the previous file cleanly!
  const pluginMatch = norm.match(/^plugins\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9._/-]+)$/);
  if (pluginMatch && options.autoApply !== false) {
    const [, pluginId, innerPath] = pluginMatch;
    if (innerPath === 'index.mjs' || innerPath.endsWith('.mjs') || innerPath.endsWith('.js')) {
      const reloadRes = await reloadRuntimePlugin({
        pluginId,
        actor: options.actor,
        newEntryCode: options.content,
        newVersion: options.version,
      });
      const currentSha = fs.existsSync(absTarget) ? computeFileSha256(absTarget) : computeBufferSha256(buf);
      return {
        ok: reloadRes.ok,
        message: reloadRes.message,
        path: norm,
        category,
        sha256: currentSha,
        size: buf.length,
        appliedMode: reloadRes.ok ? 'plugin-hot-reload' : 'saved-only',
        backupFilename: backup.filename,
      };
    }
  }

  const writeRes = writeAtomicConfinedFile(norm, buf);

  appendUpdateLog({
    category: 'update',
    level: 'info',
    action: options.isCreate ? 'WORKSPACE_FILE_CREATED' : 'WORKSPACE_FILE_EDITED',
    actor: options.actor,
    detail: `${options.isCreate ? 'สร้าง' : 'แก้ไข'}ไฟล์ ${norm} (${buf.length} bytes, SHA256: ${writeRes.sha256.slice(0, 12)}…, backup: ${backup.filename})`,
  });

  if (options.autoApply === false) {
    return {
      ok: true,
      message: `บันทึกไฟล์ "${norm}" เรียบร้อยแล้ว (ยังไม่ปรับใช้ Release อัตโนมัติ)`,
      path: norm,
      category,
      sha256: writeRes.sha256,
      size: buf.length,
      appliedMode: 'saved-only',
      backupFilename: backup.filename,
    };
  }

  if (category === 'A_STATIC_NO_BUILD') {
    const nextVer = resolveValidSemver(options.version);
    const manifest = buildSignedWorkspaceManifest({
      version: nextVer,
      description: `In-system edit: ${norm}`,
      scope: 'frontend',
      compareAgainstFiles: getActiveFrontendFilesIndex(),
      includeContentBase64: buf.length <= 512 * 1024,
    });
    const feRes = await deployFrontendIncrementalRelease({ manifest, actor: options.actor });
    return {
      ok: feRes.ok,
      message: feRes.ok
        ? `บันทึก "${norm}" และอัปเดต Frontend ทันทีโดยไม่รีสตาร์ท Node.js`
        : feRes.message,
      path: norm,
      category,
      sha256: writeRes.sha256,
      size: buf.length,
      appliedMode: 'frontend-zero-restart',
      backupFilename: backup.filename,
    };
  }

  if (pluginMatch) {
    const [, pluginId] = pluginMatch;
    const reloadRes = await reloadRuntimePlugin({ pluginId, actor: options.actor });
    return {
      ok: reloadRes.ok,
      message: reloadRes.message,
      path: norm,
      category,
      sha256: writeRes.sha256,
      size: buf.length,
      appliedMode: 'plugin-hot-reload',
      backupFilename: backup.filename,
    };
  }

  if (category === 'D_CORE_WORKER') {
    const manifest = buildSignedWorkspaceManifest({
      version: resolveValidSemver(options.version),
      description: `Core edit: ${norm}`,
      scope: 'core',
      includeContentBase64: false,
    });
    const coreRes = await deployBackendCoreZeroDowntime({ manifest, actor: options.actor });
    return {
      ok: coreRes.ok,
      message: coreRes.ok
        ? `บันทึก "${norm}" และตรวจสอบ Worker B 4-Gate พร้อมสลับสำเร็จ: ${coreRes.message}`
        : `บันทึก "${norm}" แล้ว แต่ Worker B Probe ไม่ผ่าน: ${coreRes.message}`,
      path: norm,
      category,
      sha256: writeRes.sha256,
      size: buf.length,
      appliedMode: 'core-worker-b-staged',
      backupFilename: backup.filename,
    };
  }

  return {
    ok: true,
    message: `บันทึกไฟล์ "${norm}" เรียบร้อยแล้ว`,
    path: norm,
    category,
    sha256: writeRes.sha256,
    size: buf.length,
    appliedMode: 'saved-only',
    backupFilename: backup.filename,
  };
}

export async function applyMultipleUploadedFiles(options: {
  files: Array<{ originalname: string; buffer: Buffer }>;
  targetDir: string;
  autoApply: boolean;
  actor: string;
  version?: string;
}): Promise<{
  ok: boolean;
  message: string;
  uploaded: Array<{ path: string; category: UpdateFileCategory; size: number; sha256: string }>;
  rejected: Array<{ name: string; reason: string }>;
  appliedModes: string[];
  backupFilename?: string;
}> {
  const cleanDir = normalizeUnixRelPath(options.targetDir || 'public').replace(/\/+$/, '');
  if (cleanDir && isProtectedPath(cleanDir + '/x')) {
    throw new Error(`โฟลเดอร์ปลายทาง "${cleanDir}" อยู่ในกลุ่ม Protected (Category F)`);
  }

  const backup = await createPreUpdateSnapshotBackup('upload_files');
  const uploaded: Array<{ path: string; category: UpdateFileCategory; size: number; sha256: string }> = [];
  const rejected: Array<{ name: string; reason: string }> = [];
  const touchedPlugins = new Set<string>();
  let hasFrontend = false;
  let hasCore = false;

  for (const f of options.files) {
    const safeName = path.basename(String(f.originalname || '').replace(/\\/g, '/')).trim();
    if (!safeName || safeName === '.' || safeName === '..' || safeName.startsWith('.')) {
      rejected.push({ name: f.originalname || 'unknown', reason: 'ชื่อไฟล์ไม่ถูกต้อง' });
      continue;
    }
    const rel = cleanDir ? path.posix.join(cleanDir, safeName) : safeName;
    if (isProtectedPath(rel)) {
      rejected.push({ name: rel, reason: 'ไฟล์กลุ่ม F (Protected) ห้ามเขียนทับ' });
      continue;
    }
    try {
      const cat = classifyFileCategory(rel);
      const res = writeAtomicConfinedFile(rel, f.buffer);
      uploaded.push({ path: rel, category: cat, size: f.buffer.length, sha256: res.sha256 });
      if (cat === 'A_STATIC_NO_BUILD' || cat === 'B_PARTIAL_BUILD') hasFrontend = true;
      else if (cat === 'C_RUNTIME_PLUGIN') {
        const pm = rel.match(/^plugins\/([a-zA-Z0-9_-]+)\//);
        if (pm) touchedPlugins.add(pm[1]);
      } else if (cat === 'D_CORE_WORKER') hasCore = true;
    } catch (err) {
      rejected.push({ name: rel, reason: err instanceof Error ? err.message : 'Write rejected' });
    }
  }

  appendUpdateLog({
    category: 'deployment',
    level: uploaded.length > 0 ? 'success' : 'warn',
    action: 'UPLOAD_FILES_WRITTEN',
    actor: options.actor,
    detail: `อัปโหลดไฟล์ ${uploaded.length} รายการไปที่ "${cleanDir || '/'}" (ปฏิเสธ ${rejected.length} รายการ, backup: ${backup.filename})`,
  });

  const appliedModes: string[] = [];
  if (options.autoApply && uploaded.length > 0) {
    if (hasFrontend) {
      const feVer = resolveValidSemver(options.version);
      const manifest = buildSignedWorkspaceManifest({
        version: feVer,
        description: `Uploaded ${uploaded.length} file(s) to ${cleanDir || '/'}`,
        scope: 'frontend',
        compareAgainstFiles: getActiveFrontendFilesIndex(),
        includeContentBase64: true,
      });
      const feRes = await deployFrontendIncrementalRelease({ manifest, actor: options.actor });
      if (feRes.ok) appliedModes.push('frontend-zero-restart');
    }
    for (const pid of touchedPlugins) {
      const pRes = await reloadRuntimePlugin({ pluginId: pid, actor: options.actor });
      if (pRes.ok) appliedModes.push(`plugin-hot-reload:${pid}`);
    }
    if (hasCore) {
      const manifest = buildSignedWorkspaceManifest({
        version: resolveValidSemver(options.version),
        description: `Uploaded core file(s) to ${cleanDir || '/'}`,
        scope: 'core',
        includeContentBase64: false,
      });
      const cRes = await deployBackendCoreZeroDowntime({ manifest, actor: options.actor });
      if (cRes.ok) appliedModes.push('core-worker-b-staged');
    }
  }

  return {
    ok: uploaded.length > 0,
    message:
      uploaded.length > 0
        ? `อัปโหลดสำเร็จ ${uploaded.length} ไฟล์${appliedModes.length ? ` และปรับใช้ (${appliedModes.join(', ')}) สำเร็จ` : ''}`
        : 'ไม่มีไฟล์ที่สามารถอัปโหลดได้',
    uploaded,
    rejected,
    appliedModes,
    backupFilename: backup.filename,
  };
}

export async function stageUpdateArchivePreview(options: {
  archiveBuffer: Buffer;
  archiveName: string;
}): Promise<StagedArchivePreview> {
  ensureStagingDir();
  const stagingId = `pkg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const stageDir = path.join(UPLOAD_STAGING_DIR, stagingId);
  const archiveTmp = path.join(UPLOAD_STAGING_DIR, `${stagingId}.tar.gz`);
  fs.mkdirSync(stageDir, { recursive: true });
  fs.writeFileSync(archiveTmp, options.archiveBuffer);

  const blockedItems: Array<{ path: string; reason: string }> = [];

  try {
    await tar.x({
      file: archiveTmp,
      cwd: stageDir,
      preservePaths: false,
      strict: true,
      filter: (entryPath, entry) => {
        const norm = normalizeUnixRelPath(entryPath).replace(/^\.\//, '');
        const entryType = (entry as unknown as { type?: string }).type || 'File';
        if (entryType !== 'File' && entryType !== 'Directory') {
          blockedItems.push({ path: norm, reason: `Unsafe tar entry type (${entryType}) rejected` });
          return false;
        }
        if (!norm || norm.includes('..') || path.isAbsolute(entryPath)) {
          blockedItems.push({ path: entryPath, reason: 'Path traversal rejected' });
          return false;
        }
        if (isProtectedPath(norm)) {
          blockedItems.push({ path: norm, reason: 'Protected Category-F path skipped' });
          return false;
        }
        return true;
      },
    });
  } finally {
    if (fs.existsSync(archiveTmp)) fs.unlinkSync(archiveTmp);
  }

  const items: StagedArchiveItem[] = [];
  const root = process.cwd();
  const walkStage = (rel: string) => {
    const abs = rel ? path.join(stageDir, rel) : stageDir;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue;
      const nextRel = rel ? path.posix.join(rel, ent.name) : ent.name;
      const nextAbs = path.join(stageDir, nextRel);
      if (ent.isDirectory()) {
        walkStage(nextRel);
      } else if (ent.isFile()) {
        const norm = normalizeUnixRelPath(nextRel);
        if (isProtectedPath(norm)) {
          blockedItems.push({ path: norm, reason: 'Protected Category-F path' });
          continue;
        }
        const cat = classifyFileCategory(norm);
        const st = fs.statSync(nextAbs);
        const sha = computeFileSha256(nextAbs);
        const existingAbs = resolveConfinedPath(root, norm);
        items.push({
          path: norm,
          category: cat,
          size: st.size,
          sha256: sha,
          action: fs.existsSync(existingAbs) ? 'modify' : 'add',
        });
      }
    }
  };
  walkStage('');

  const preview: StagedArchivePreview = {
    stagingId,
    createdAt: formatDateTimeSQL(getBangkokNow()),
    archiveName: options.archiveName,
    items,
    blockedItems,
    counts: {
      total: items.length,
      frontend: items.filter((i) => i.category === 'A_STATIC_NO_BUILD' || i.category === 'B_PARTIAL_BUILD').length,
      plugin: items.filter((i) => i.category === 'C_RUNTIME_PLUGIN').length,
      core: items.filter((i) => i.category === 'D_CORE_WORKER').length,
      blocked: blockedItems.length,
    },
  };
  fs.writeFileSync(path.join(stageDir, '.staging-meta.json'), JSON.stringify(preview, null, 2), 'utf8');
  return preview;
}

export async function commitStagedUpdateArchive(options: {
  stagingId: string;
  actor: string;
  version?: string;
}): Promise<{
  ok: boolean;
  message: string;
  appliedCount: number;
  appliedModes: string[];
  backupFilename?: string;
}> {
  if (!/^pkg_[a-zA-Z0-9_-]+$/.test(options.stagingId)) {
    throw new Error('Invalid stagingId');
  }
  const stageDir = resolveConfinedPath(UPLOAD_STAGING_DIR, options.stagingId);
  const metaPath = path.join(stageDir, '.staging-meta.json');
  if (!fs.existsSync(metaPath)) {
    throw new Error('ไม่พบแพ็กเกจที่ Stage ไว้หรือหมดอายุแล้ว');
  }

  const lock = acquireUpdateLock(`Apply Uploaded Package (${options.stagingId})`, options.actor);
  if (!lock.ok) {
    throw new Error(lock.message || 'Another update is in progress');
  }

  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StagedArchivePreview;
    const backup = await createPreUpdateSnapshotBackup('upload_package');
    const touchedPlugins = new Set<string>();
    let hasFrontend = false;
    let hasCore = false;
    let appliedCount = 0;

    for (const item of meta.items) {
      const norm = normalizeUnixRelPath(item.path);
      if (isProtectedPath(norm)) continue;
      const src = resolveConfinedPath(stageDir, norm);
      if (!fs.existsSync(src)) continue;
      const buf = fs.readFileSync(src);
      writeAtomicConfinedFile(norm, buf);
      appliedCount++;
      if (item.category === 'A_STATIC_NO_BUILD' || item.category === 'B_PARTIAL_BUILD') hasFrontend = true;
      else if (item.category === 'C_RUNTIME_PLUGIN') {
        const pm = norm.match(/^plugins\/([a-zA-Z0-9_-]+)\//);
        if (pm) touchedPlugins.add(pm[1]);
      } else if (item.category === 'D_CORE_WORKER') hasCore = true;
    }

    releaseUpdateLock(lock.lockId);

    const appliedModes: string[] = [];
    const ver = resolveValidSemver(options.version);
    if (hasFrontend) {
      const manifest = buildSignedWorkspaceManifest({
        version: ver,
        description: `Uploaded update package ${meta.archiveName}`,
        scope: 'frontend',
        compareAgainstFiles: getActiveFrontendFilesIndex(),
        includeContentBase64: true,
      });
      saveManifestRecord(manifest);
      const feRes = await deployFrontendIncrementalRelease({ manifest, actor: options.actor });
      if (feRes.ok) appliedModes.push('frontend-zero-restart');
    }
    for (const pid of touchedPlugins) {
      const pRes = await reloadRuntimePlugin({ pluginId: pid, actor: options.actor });
      if (pRes.ok) appliedModes.push(`plugin-hot-reload:${pid}`);
    }
    if (hasCore) {
      const manifest = buildSignedWorkspaceManifest({
        version: ver,
        description: `Uploaded core package ${meta.archiveName}`,
        scope: 'core',
        includeContentBase64: false,
      });
      const cRes = await deployBackendCoreZeroDowntime({ manifest, actor: options.actor });
      if (cRes.ok) appliedModes.push('core-worker-b-staged');
    }

    appendUpdateLog({
      category: 'deployment',
      level: 'success',
      action: 'UPLOAD_PACKAGE_COMMITTED',
      actor: options.actor,
      version: ver,
      detail: `ปรับใช้แพ็กเกจ ${meta.archiveName} สำเร็จ (${appliedCount} ไฟล์, โหมด: ${appliedModes.join(', ') || 'files-written'}, backup: ${backup.filename})`,
    });

    try {
      fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup
    }

    return {
      ok: true,
      message: `ปรับใช้แพ็กเกจ "${meta.archiveName}" สำเร็จ (${appliedCount} ไฟล์${appliedModes.length ? `, ${appliedModes.join(', ')}` : ''})`,
      appliedCount,
      appliedModes,
      backupFilename: backup.filename,
    };
  } finally {
    releaseUpdateLock(lock.lockId);
  }
}
