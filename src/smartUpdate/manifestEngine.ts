import fs from 'fs';
import path from 'path';
import {
  classifyFileCategory,
  computeBufferSha256,
  computeFileSha256,
  isProtectedPath,
  normalizeUnixRelPath,
  resolveConfinedPath,
  signManifestPayload,
  SMART_UPDATES_ROOT,
  verifyManifestSignature,
  verifySha256,
} from './security.ts';
import { ManifestFileEntry, UpdateManifest } from './types.ts';

const MANIFESTS_DIR = path.join(SMART_UPDATES_ROOT, 'manifests');

function ensureManifestsDir(): void {
  try {
    if (!fs.existsSync(MANIFESTS_DIR)) {
      fs.mkdirSync(MANIFESTS_DIR, { recursive: true });
    }
  } catch {
    // non-fatal on restricted filesystem
  }
}

export interface ManifestValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  signatureValid: boolean;
  changedFilesCount: number;
  summary: {
    frontendFiles: number;
    pluginFiles: number;
    coreFiles: number;
    configFiles: number;
    protectedBlocked: number;
  };
}

function compareSemverTuple(a: string, b: string): number {
  const parse = (v: string) =>
    String(v || '0.0.0')
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

export function validateUpdateManifest(manifest: Partial<UpdateManifest>): ManifestValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!manifest || typeof manifest !== 'object') {
    return {
      valid: false,
      errors: ['Manifest payload must be a JSON object'],
      warnings,
      signatureValid: false,
      changedFilesCount: 0,
      summary: { frontendFiles: 0, pluginFiles: 0, coreFiles: 0, configFiles: 0, protectedBlocked: 0 },
    };
  }

  if (!manifest.version || !/^\d+\.\d+\.\d+(-[a-zA-Z0-9._-]+)?$/.test(String(manifest.version))) {
    errors.push('Invalid or missing semantic version');
  }
  if (!manifest.release_id || !/^[a-zA-Z0-9._-]{3,80}$/.test(String(manifest.release_id))) {
    errors.push('Invalid or missing release_id');
  }
  if (!manifest.created_at || Number.isNaN(Date.parse(String(manifest.created_at)))) {
    errors.push('Invalid or missing created_at ISO timestamp');
  }
  if (!manifest.frontend || !['incremental', 'none'].includes(String(manifest.frontend.strategy))) {
    errors.push('Invalid frontend.strategy (expected incremental | none)');
  }
  if (
    !manifest.backend ||
    !['runtime-plugin', 'blue-green-worker', 'passenger-rolling', 'none'].includes(String(manifest.backend.strategy))
  ) {
    errors.push('Invalid backend.strategy');
  }
  if (manifest.compatibility?.minNodeVersion) {
    if (compareSemverTuple(process.version, manifest.compatibility.minNodeVersion) < 0) {
      errors.push(`Node.js ${manifest.compatibility.minNodeVersion}+ required (current ${process.version})`);
    }
  }

  const sigRes = verifyManifestSignature(manifest as Record<string, unknown>);
  if (!sigRes.valid) {
    errors.push(sigRes.reason || 'Invalid manifest digital signature');
  }

  const files = Array.isArray(manifest.files) ? manifest.files : [];
  let frontendFiles = 0;
  let pluginFiles = 0;
  let coreFiles = 0;
  let configFiles = 0;
  let protectedBlocked = 0;
  let changedFilesCount = 0;

  for (const entry of files) {
    const rel = normalizeUnixRelPath(entry.path);
    try {
      resolveConfinedPath(process.cwd(), rel);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `Invalid path ${entry.path}`);
      continue;
    }

    if (isProtectedPath(rel)) {
      protectedBlocked++;
      errors.push(`Protected Category-F path cannot appear in automated update manifest: ${rel}`);
      continue;
    }

    if (!['add', 'modify', 'delete', 'unchanged'].includes(String(entry.action))) {
      errors.push(`Invalid file action for ${rel}`);
      continue;
    }

    if (entry.action !== 'delete' && !/^[a-f0-9]{64}$/i.test(String(entry.sha256 || ''))) {
      errors.push(`Invalid SHA256 hash for ${rel}`);
    }

    if (entry.contentBase64 && entry.action !== 'delete') {
      const buf = Buffer.from(entry.contentBase64, 'base64');
      const actualHash = computeBufferSha256(buf);
      if (!verifySha256(entry.sha256, actualHash)) {
        errors.push(`SHA256 mismatch on inline payload for ${rel}`);
      }
      if (typeof entry.size === 'number' && entry.size !== buf.length) {
        errors.push(`Byte size mismatch on inline payload for ${rel}`);
      }
    }

    if (entry.action !== 'unchanged') changedFilesCount++;

    const cat = entry.category || classifyFileCategory(rel);
    if (cat === 'A_STATIC_NO_BUILD' || cat === 'B_PARTIAL_BUILD') frontendFiles++;
    else if (cat === 'C_RUNTIME_PLUGIN') pluginFiles++;
    else if (cat === 'E_CONFIG_RELOAD') configFiles++;
    else coreFiles++;
  }

  if (coreFiles > 0 && manifest.backend?.strategy === 'runtime-plugin') {
    warnings.push('Manifest includes Category-D Core files; Worker Switching / Rolling Restart is recommended');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    signatureValid: sigRes.valid,
    changedFilesCount,
    summary: { frontendFiles, pluginFiles, coreFiles, configFiles, protectedBlocked },
  };
}

export function buildSignedWorkspaceManifest(options: {
  version: string;
  releaseId?: string;
  description?: string;
  scope: 'frontend' | 'plugin' | 'core' | 'full';
  compareAgainstFiles?: Array<{ path: string; sha256: string }>;
  includeContentBase64?: boolean;
  ignoreGeneratedPaths?: boolean;
}): UpdateManifest {
  const root = process.cwd();
  const prevMap = new Map<string, string>();
  for (const item of options.compareAgainstFiles || []) {
    prevMap.set(normalizeUnixRelPath(item.path), String(item.sha256).toLowerCase());
  }

  const scanRoots: string[] = [];
  if (options.scope === 'frontend' || options.scope === 'full') {
    scanRoots.push('public', 'views');
    if (!options.ignoreGeneratedPaths && fs.existsSync(path.join(root, 'dist', 'assets'))) {
      scanRoots.push('dist/assets');
    }
  }
  if (options.scope === 'plugin' || options.scope === 'full') {
    if (fs.existsSync(path.join(root, 'plugins'))) scanRoots.push('plugins');
  }
  if (options.scope === 'core' || options.scope === 'full') {
    scanRoots.push('server.ts', 'src');
  }

  const files: ManifestFileEntry[] = [];
  const walk = (rel: string) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      const normDir = normalizeUnixRelPath(rel);
      if (options.ignoreGeneratedPaths && (normDir === 'public/assets/aistudio' || normDir === 'dist/assets')) {
        return;
      }
      for (const child of fs.readdirSync(abs)) {
        if (child === 'node_modules' || child.startsWith('.')) continue;
        walk(path.posix.join(rel.replace(/\\/g, '/'), child));
      }
      return;
    }
    const norm = normalizeUnixRelPath(rel);
    if (isProtectedPath(norm)) return;
    if (
      options.ignoreGeneratedPaths &&
      (norm.startsWith('public/assets/aistudio/') || norm.startsWith('dist/assets/'))
    ) {
      return;
    }
    if (norm.startsWith('dist/assets/')) {
      const mirrorPublicPath = path.join(root, 'public', norm.slice('dist/'.length));
      if (fs.existsSync(mirrorPublicPath)) return;
    }
    // Skip huge media binaries when building inline diff unless small
    const sha256 = computeFileSha256(abs);
    const prevHash = prevMap.get(norm);
    const action = !prevHash ? 'add' : prevHash === sha256 ? 'unchanged' : 'modify';
    const category = classifyFileCategory(norm);
    const target: ManifestFileEntry['target'] =
      category === 'A_STATIC_NO_BUILD' || category === 'B_PARTIAL_BUILD'
        ? 'frontend'
        : category === 'C_RUNTIME_PLUGIN'
          ? 'plugin'
          : category === 'E_CONFIG_RELOAD'
            ? 'config'
            : 'core';

    const entry: ManifestFileEntry = {
      path: norm,
      sha256,
      size: st.size,
      action,
      category,
      target,
    };
    if (options.includeContentBase64 && action !== 'unchanged' && st.size <= 512 * 1024) {
      entry.contentBase64 = fs.readFileSync(abs).toString('base64');
    }
    files.push(entry);
  };

  for (const r of scanRoots) {
    walk(r);
  }

  const releaseId =
    options.releaseId ||
    `rel-${options.version.replace(/[^a-zA-Z0-9.-]/g, '_')}-${Date.now().toString(36)}`;

  const manifest: UpdateManifest = {
    version: options.version,
    release_id: releaseId,
    created_at: new Date().toISOString(),
    description: options.description || `Smart Update Manifest (${options.scope})`,
    frontend: {
      version: options.version,
      strategy: options.scope === 'frontend' || options.scope === 'full' ? 'incremental' : 'none',
    },
    backend: {
      version: options.version,
      strategy:
        options.scope === 'plugin'
          ? 'runtime-plugin'
          : options.scope === 'core' || options.scope === 'full'
            ? 'blue-green-worker'
            : 'none',
    },
    compatibility: {
      minNodeVersion: '20.0.0',
      appName: 'dpmpry-schedule',
    },
    files,
    rollback: true,
    signatureAlgorithm: 'hmac-sha256',
    signedAt: new Date().toISOString(),
  };

  manifest.signature = signManifestPayload(manifest as unknown as Record<string, unknown>);
  return manifest;
}

export function saveManifestRecord(manifest: UpdateManifest): string {
  ensureManifestsDir();
  const safeId = manifest.release_id.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filePath = path.join(MANIFESTS_DIR, `${safeId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(manifest, null, 2), 'utf8');
  return filePath;
}

export function listSavedManifests(limit = 15): UpdateManifest[] {
  ensureManifestsDir();
  try {
    if (!fs.existsSync(MANIFESTS_DIR)) return [];
    const candidates = fs
      .readdirSync(MANIFESTS_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const full = path.join(MANIFESTS_DIR, f);
        try {
          const st = fs.statSync(full);
          return { full, mtimeMs: st.mtimeMs, size: st.size };
        } catch {
          return null;
        }
      })
      .filter((x): x is { full: string; mtimeMs: number; size: number } => Boolean(x && x.size <= 15 * 1024 * 1024))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, limit);

    const out: UpdateManifest[] = [];
    for (const item of candidates) {
      try {
        const parsed = JSON.parse(fs.readFileSync(item.full, 'utf8')) as UpdateManifest;
        if (parsed && Array.isArray(parsed.files)) {
          parsed.files = parsed.files.map((entry) => ({
            ...entry,
            contentBase64: undefined,
          }));
        }
        out.push(parsed);
      } catch {
        // skip corrupted manifest JSON
      }
    }
    return out.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  } catch {
    return [];
  }
}
