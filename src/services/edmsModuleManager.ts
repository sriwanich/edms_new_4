import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import AdmZip from 'adm-zip';
import express, { NextFunction, Request, Response, Router } from 'express';
import { openMysqlConnection, isMysqlConfigured } from '../db/mysqlSync.ts';
import { store } from '../db/store.ts';
import { computeBufferSha256, resolveConfinedPath } from '../smartUpdate/security.ts';
import { formatDateTimeSQL, getBangkokNow } from '../utils/thai.ts';

export const MODULES_DIR = path.resolve(process.cwd(), 'modules');
const MODULE_REGISTRY_FILE = path.resolve(process.cwd(), 'data', 'edms_modules.json');

export type EdmsModuleSourceType = 'builtin' | 'zip';

export interface EdmsModuleQuickLink {
  label: string;
  path: string;
  icon: string;
}

export interface EdmsModuleManifest {
  id: string;
  name: string;
  shortName: string;
  version: string;
  description: string;
  author: string;
  icon: string;
  category: string;
  uiEntry?: string;
  backendEntry?: string;
  requiresAuth: boolean;
  quickLinks: EdmsModuleQuickLink[];
}

export interface EdmsModuleRecord {
  id: string;
  name: string;
  shortName: string;
  version: string;
  description: string;
  author: string;
  icon: string;
  category: string;
  sourceType: EdmsModuleSourceType;
  installed: boolean;
  removable: boolean;
  entryUrl: string;
  mobileEntryUrl: string;
  apiPrefix: string;
  uiEntry: string | null;
  backendEntry: string | null;
  requiresAuth: boolean;
  quickLinks: EdmsModuleQuickLink[];
  packageSha256: string | null;
  installedAt: string | null;
  installedBy: string | null;
  updatedAt: string | null;
  runtimeStatus: 'active' | 'inactive' | 'error';
  runtimeError: string | null;
}

export interface LoadedEdmsModuleRuntime {
  router: Router;
  healthCheck?: () => Promise<{ ok: boolean; detail?: string }> | { ok: boolean; detail?: string };
  dispose?: () => Promise<void> | void;
}

interface ActiveZipModuleSlot {
  moduleId: string;
  moduleDir: string;
  manifest: EdmsModuleManifest;
  router: Router | null;
  healthCheck?: LoadedEdmsModuleRuntime['healthCheck'];
  dispose?: LoadedEdmsModuleRuntime['dispose'];
  activeRequests: number;
  loadedAt: string;
  status: 'active' | 'error';
  lastError: string | null;
}

const RESERVED_MODULE_IDS = new Set([
  'core',
  'm_core',
  'edms-core',
  'api',
  'modules',
  'm_modules',
  'plugins',
  'admin',
  'auth',
  'login',
  'logout',
  'forgot_password',
  'uploads',
  'public',
  'assets',
  'system',
  'edms',
  'm_edms',
  'saraban',
  'saraban-system',
  'schedule',
  'surveys',
  'm_surveys',
  'desktop',
  'mobile',
  'dashboard',
  'm_dashboard',
  'manage',
  'm_manage',
  'calendar',
  'cards',
  'shows',
  'report',
  'trash',
  'setting',
  'settings',
  'm_setting',
  'permissions',
  'm_permissions',
  'system-settings',
  'm_system_settings',
  'smart-updates',
  'm_smart_updates',
  'audit',
  'm_audit',
  'backup',
  'integrations',
  'api-management',
  'persons',
  'positions',
  'departments',
  'manual',
  'changelogs',
]);

const BANNED_ZIP_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.ps1',
  '.vbs',
  '.dll',
  '.so',
  '.dylib',
  '.php',
  '.phtml',
  '.cgi',
  '.pl',
  '.py',
  '.rb',
  '.env',
  '.pem',
  '.key',
]);

const MAX_ZIP_COMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_ZIP_ENTRIES = 800;

function createBuiltinCatalogDefaults(): EdmsModuleRecord[] {
  const nowSql = formatDateTimeSQL(getBangkokNow());
  return [
    {
      id: 'saraban',
      name: 'ระบบสารบรรณอิเล็กทรอนิกส์',
      shortName: 'สารบรรณ',
      version: '3.0.0',
      description: 'รับ-ส่งหนังสือราชการ คำสั่ง/ประกาศ แฟ้มดิจิทัล และติดตามเส้นทางเสนอแฟ้ม',
      author: 'EDMS Core',
      icon: 'bi-journal-text',
      category: 'สารบรรณและเอกสาร',
      sourceType: 'builtin',
      installed: true,
      removable: true,
      entryUrl: '/edms',
      mobileEntryUrl: '/m_edms',
      apiPrefix: '/saraban/api',
      uiEntry: null,
      backendEntry: null,
      requiresAuth: true,
      quickLinks: [
        { label: 'ทะเบียนหนังสือรับ', path: '?tab=inbox', icon: 'bi-inbox' },
        { label: 'ทะเบียนหนังสือส่ง', path: '?tab=outbox', icon: 'bi-send' },
        { label: 'คำสั่ง / ประกาศ', path: '?tab=admin_docs', icon: 'bi-file-earmark-ruled' },
        { label: 'แฟ้มเอกสารดิจิทัล', path: '?tab=folders', icon: 'bi-folder2-open' },
      ],
      packageSha256: null,
      installedAt: nowSql,
      installedBy: 'system',
      updatedAt: nowSql,
      runtimeStatus: 'active',
      runtimeError: null,
    },
    {
      id: 'schedule',
      name: 'ระบบปฏิทินและนัดหมายงาน',
      shortName: 'ปฏิทินนัดหมาย',
      version: '3.0.0',
      description: 'ตารางวาระงานผู้บริหาร การ์ดภารกิจ จอ Live Board สถานะปฏิบัติราชการ และพิมพ์ A4',
      author: 'EDMS Core',
      icon: 'bi-calendar3',
      category: 'ปฏิทินและนัดหมาย',
      sourceType: 'builtin',
      installed: true,
      removable: true,
      entryUrl: '/schedule',
      mobileEntryUrl: '/m_schedule',
      apiPrefix: '/api',
      uiEntry: null,
      backendEntry: null,
      requiresAuth: false,
      quickLinks: [
        { label: 'ตารางวาระงาน', path: '/schedule', icon: 'bi-calendar-week' },
        { label: 'แดชบอร์ดสถิติ', path: '/dashboard', icon: 'bi-speedometer2' },
        { label: 'จัดการนัดหมาย', path: '/manage', icon: 'bi-calendar-plus' },
        { label: 'ปฏิทินรายเดือน', path: '/calendar', icon: 'bi-calendar3' },
        { label: 'การ์ดภารกิจ', path: '/cards', icon: 'bi-grid-3x3-gap' },
        { label: 'จอ Live Board', path: '/shows', icon: 'bi-tv' },
      ],
      packageSha256: null,
      installedAt: nowSql,
      installedBy: 'system',
      updatedAt: nowSql,
      runtimeStatus: 'active',
      runtimeError: null,
    },
    {
      id: 'surveys',
      name: 'ระบบแบบสำรวจและประเมินผล',
      shortName: 'แบบสำรวจ',
      version: '1.0.0',
      description: 'สร้างแบบสำรวจ แบบตอบรับ & ยืนยันการรับทราบ แบบประเมินความพึงพอใจ (ก.พ.ร.) พร้อมวิเคราะห์ผลและลิงก์แชร์สาธารณะ',
      author: 'EDMS Core',
      icon: 'bi-clipboard2-check',
      category: 'แบบสำรวจและประเมินผล',
      sourceType: 'builtin',
      installed: true,
      removable: true,
      entryUrl: '/surveys',
      mobileEntryUrl: '/m_surveys',
      apiPrefix: '/saraban/api/surveys',
      uiEntry: null,
      backendEntry: null,
      requiresAuth: true,
      quickLinks: [
        { label: 'แบบสำรวจทั้งหมด', path: '/surveys', icon: 'bi-clipboard2-check' },
        { label: 'สร้างแบบสำรวจใหม่', path: '/surveys?action=create', icon: 'bi-plus-circle' },
        { label: 'แบบตอบรับ & ยืนยัน', path: '/surveys?cat=rsvp_acknowledgment', icon: 'bi-check2-square' },
        { label: 'ความพึงพอใจ (ก.พ.ร.)', path: '/surveys?cat=satisfaction', icon: 'bi-bar-chart-line' },
      ],
      packageSha256: null,
      installedAt: nowSql,
      installedBy: 'system',
      updatedAt: nowSql,
      runtimeStatus: 'active',
      runtimeError: null,
    },
  ];
}

const BUILTIN_MODULE_IDS = new Set(['saraban', 'schedule', 'surveys']);

const moduleRegistry = new Map<string, EdmsModuleRecord>();
const activeZipSlots = new Map<string, ActiveZipModuleSlot>();
let initialized = false;

function ensureDirs(): void {
  const dataDir = path.dirname(MODULE_REGISTRY_FILE);
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(MODULES_DIR)) fs.mkdirSync(MODULES_DIR, { recursive: true });
}

function sanitizeIconClass(raw: unknown, fallback = 'bi-box-seam'): string {
  const s = String(raw || '').trim();
  if (/^bi-[a-z0-9-]+$/i.test(s)) return s;
  return fallback;
}

function sanitizeQuickLinks(raw: unknown, moduleId: string): EdmsModuleQuickLink[] {
  if (!Array.isArray(raw)) return [];
  const out: EdmsModuleQuickLink[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = String(obj.label || '').trim().slice(0, 80);
    if (!label) continue;
    let linkPath = String(obj.path || '').trim().slice(0, 200);
    if (!linkPath || /^javascript:/i.test(linkPath) || /^data:/i.test(linkPath) || /^https?:\/\//i.test(linkPath) || linkPath.startsWith('//')) {
      linkPath = '';
    }
    if (linkPath && !linkPath.startsWith('/') && !linkPath.startsWith('?') && !linkPath.startsWith('#')) {
      linkPath = `/${linkPath}`;
    }
    const resolvedHref = linkPath.startsWith('?') || linkPath.startsWith('#')
      ? `/modules/${moduleId}${linkPath}`
      : (linkPath || `/modules/${moduleId}`);
    out.push({
      label,
      path: resolvedHref,
      icon: sanitizeIconClass(obj.icon, 'bi-arrow-right-circle'),
    });
  }
  return out;
}

function writeRegistryJsonFallback(): void {
  ensureDirs();
  const payload = {
    updatedAt: formatDateTimeSQL(getBangkokNow()),
    modules: Array.from(moduleRegistry.values()),
  };
  const tmpPath = `${MODULE_REGISTRY_FILE}.tmp_${process.pid}_${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, MODULE_REGISTRY_FILE);
}

async function ensureMysqlTableIfConfigured(): Promise<void> {
  if (!isMysqlConfigured()) return;
  let conn: Awaited<ReturnType<typeof openMysqlConnection>> | null = null;
  try {
    conn = await openMysqlConnection();
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS edms_modules (
        id VARCHAR(64) NOT NULL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        short_name VARCHAR(120) NOT NULL,
        version VARCHAR(64) NOT NULL,
        description TEXT NULL,
        author VARCHAR(160) NULL,
        icon VARCHAR(100) NULL,
        category VARCHAR(80) NULL,
        source_type VARCHAR(32) NOT NULL DEFAULT 'zip',
        installed TINYINT(1) NOT NULL DEFAULT 1,
        entry_url VARCHAR(255) NULL,
        mobile_entry_url VARCHAR(255) NULL,
        api_prefix VARCHAR(255) NULL,
        manifest_json LONGTEXT NULL,
        package_sha256 VARCHAR(64) NULL,
        installed_at VARCHAR(32) NULL,
        installed_by VARCHAR(120) NULL,
        updated_at VARCHAR(32) NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } catch (err) {
    console.warn('[EdmsModules] MySQL table ensure skipped:', err instanceof Error ? err.message : String(err));
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}

async function upsertModuleToMysql(rec: EdmsModuleRecord): Promise<void> {
  if (!isMysqlConfigured()) return;
  let conn: Awaited<ReturnType<typeof openMysqlConnection>> | null = null;
  try {
    conn = await openMysqlConnection();
    const manifestJson = JSON.stringify({
      uiEntry: rec.uiEntry,
      backendEntry: rec.backendEntry,
      requiresAuth: rec.requiresAuth,
      quickLinks: rec.quickLinks,
      removable: rec.removable,
    });
    await conn.execute(
      `INSERT INTO edms_modules
        (id, name, short_name, version, description, author, icon, category, source_type, installed,
         entry_url, mobile_entry_url, api_prefix, manifest_json, package_sha256, installed_at, installed_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         short_name = VALUES(short_name),
         version = VALUES(version),
         description = VALUES(description),
         author = VALUES(author),
         icon = VALUES(icon),
         category = VALUES(category),
         source_type = VALUES(source_type),
         installed = VALUES(installed),
         entry_url = VALUES(entry_url),
         mobile_entry_url = VALUES(mobile_entry_url),
         api_prefix = VALUES(api_prefix),
         manifest_json = VALUES(manifest_json),
         package_sha256 = VALUES(package_sha256),
         installed_at = VALUES(installed_at),
         installed_by = VALUES(installed_by),
         updated_at = VALUES(updated_at)`,
      [
        rec.id,
        rec.name,
        rec.shortName,
        rec.version,
        rec.description,
        rec.author,
        rec.icon,
        rec.category,
        rec.sourceType,
        rec.installed ? 1 : 0,
        rec.entryUrl,
        rec.mobileEntryUrl,
        rec.apiPrefix,
        manifestJson,
        rec.packageSha256,
        rec.installedAt,
        rec.installedBy,
        rec.updatedAt,
      ]
    );
  } catch (err) {
    console.warn('[EdmsModules] MySQL upsert warning:', err instanceof Error ? err.message : String(err));
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}

async function deleteModuleFromMysql(id: string): Promise<void> {
  if (!isMysqlConfigured()) return;
  let conn: Awaited<ReturnType<typeof openMysqlConnection>> | null = null;
  try {
    conn = await openMysqlConnection();
    await conn.execute('DELETE FROM edms_modules WHERE id = ? AND source_type = ?', [id, 'zip']);
  } catch (err) {
    console.warn('[EdmsModules] MySQL delete warning:', err instanceof Error ? err.message : String(err));
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}

async function loadPersistedRecords(): Promise<EdmsModuleRecord[]> {
  const loaded = new Map<string, EdmsModuleRecord>();
  // 1. Seed from local JSON fallback first
  try {
    if (fs.existsSync(MODULE_REGISTRY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MODULE_REGISTRY_FILE, 'utf8'));
      const list = Array.isArray(parsed?.modules) ? parsed.modules : [];
      for (const item of list) {
        if (item && typeof item.id === 'string' && item.id.trim()) {
          loaded.set(item.id, item as EdmsModuleRecord);
        }
      }
    }
  } catch (err) {
    console.warn('[EdmsModules] Failed to parse local JSON registry:', err instanceof Error ? err.message : String(err));
  }

  // 2. Overlay authoritative records from MySQL if configured & connected
  if (isMysqlConfigured()) {
    let conn: Awaited<ReturnType<typeof openMysqlConnection>> | null = null;
    try {
      conn = await openMysqlConnection();
      const [rows] = await conn.query('SELECT * FROM edms_modules');
      if (Array.isArray(rows) && rows.length > 0) {
        for (const r of rows as Array<Record<string, any>>) {
          const id = String(r.id || '').trim();
          if (!id) continue;
          let extra: Record<string, any> = {};
          try {
            if (typeof r.manifest_json === 'string' && r.manifest_json.trim()) {
              extra = JSON.parse(r.manifest_json);
            }
          } catch {}
          const sourceType: EdmsModuleSourceType = r.source_type === 'builtin' ? 'builtin' : 'zip';
          loaded.set(id, {
            id,
            name: String(r.name || id),
            shortName: String(r.short_name || r.name || id),
            version: String(r.version || '1.0.0'),
            description: String(r.description || ''),
            author: String(r.author || 'EDMS'),
            icon: sanitizeIconClass(r.icon, sourceType === 'builtin' ? 'bi-grid' : 'bi-box-seam'),
            category: String(r.category || 'โมดูลเสริม'),
            sourceType,
            installed: Number(r.installed) === 1,
            removable: extra.removable !== undefined ? Boolean(extra.removable) : true,
            entryUrl: String(r.entry_url || `/modules/${id}`),
            mobileEntryUrl: String(r.mobile_entry_url || `/modules/${id}`),
            apiPrefix: String(r.api_prefix || `/api/modules/ext/${id}`),
            uiEntry: typeof extra.uiEntry === 'string' ? extra.uiEntry : null,
            backendEntry: typeof extra.backendEntry === 'string' ? extra.backendEntry : null,
            requiresAuth: extra.requiresAuth !== undefined ? Boolean(extra.requiresAuth) : true,
            quickLinks: Array.isArray(extra.quickLinks) ? extra.quickLinks : [],
            packageSha256: r.package_sha256 ? String(r.package_sha256) : null,
            installedAt: r.installed_at ? String(r.installed_at) : null,
            installedBy: r.installed_by ? String(r.installed_by) : null,
            updatedAt: r.updated_at ? String(r.updated_at) : null,
            runtimeStatus: Number(r.installed) === 1 ? 'active' : 'inactive',
            runtimeError: null,
          });
        }
      }
    } catch (err) {
      console.warn('[EdmsModules] MySQL load skipped:', err instanceof Error ? err.message : String(err));
    } finally {
      if (conn) await conn.end().catch(() => {});
    }
  }

  return Array.from(loaded.values());
}

function validateAndParseManifest(raw: unknown, expectedId?: string): EdmsModuleManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('ไฟล์ manifest ต้องเป็น JSON object ที่ถูกต้อง');
  }
  const m = raw as Record<string, unknown>;
  const id = String(m.id || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,47}$/.test(id)) {
    throw new Error('module id ต้องเป็นตัวอักษรภาษาอังกฤษพิมพ์เล็ก ตัวเลข - หรือ _ ความยาว 2–48 ตัวอักษร');
  }
  if (RESERVED_MODULE_IDS.has(id)) {
    throw new Error(`module id "${id}" เป็นชื่อสงวนของระบบ EDMS Core`);
  }
  if (expectedId && expectedId !== id) {
    throw new Error(`module id ใน manifest ("${id}") ไม่ตรงกับที่คาดหวัง ("${expectedId}")`);
  }
  const name = String(m.name || '').trim().slice(0, 160);
  if (!name) {
    throw new Error('manifest ต้องระบุชื่อโมดูล (name)');
  }
  const shortName = String(m.shortName || name).trim().slice(0, 60) || name.slice(0, 60);
  const rawVer = String(m.version || '1.0.0').trim().replace(/^v/i, '');
  if (!/^\d+\.\d+(\.\d+)?(-[a-zA-Z0-9._-]+)?$/.test(rawVer)) {
    throw new Error(`รูปแบบเวอร์ชัน "${rawVer}" ไม่ถูกต้อง (ตัวอย่าง: 1.0.0)`);
  }
  const version = /^\d+\.\d+$/.test(rawVer) ? `${rawVer}.0` : rawVer;

  let uiEntry: string | undefined;
  const rawUi = String(m.uiEntry || '').trim();
  if (rawUi) {
    const cleanUi = rawUi.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!/^[a-zA-Z0-9._/-]+\.(html|htm)$/i.test(cleanUi) || cleanUi.includes('..')) {
      throw new Error('uiEntry ต้องเป็นไฟล์ .html/.htm ที่ปลอดภัยภายในแพ็กเกจเท่านั้น');
    }
    uiEntry = cleanUi;
  }

  let backendEntry: string | undefined;
  const rawBackend = String(m.backendEntry || m.entry || '').trim();
  if (rawBackend) {
    const cleanBe = rawBackend.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!/^[a-zA-Z0-9._/-]+\.(mjs|js)$/i.test(cleanBe) || cleanBe.includes('..')) {
      throw new Error('backendEntry ต้องเป็นไฟล์ .mjs หรือ .js ที่ปลอดภัยภายในแพ็กเกจเท่านั้น');
    }
    backendEntry = cleanBe;
  }

  const requiresAuth =
    m.requiresAuth === false || String(m.access || '').toLowerCase() === 'public' ? false : true;

  return {
    id,
    name,
    shortName,
    version,
    description: String(m.description || '').trim().slice(0, 500),
    author: String(m.author || 'EDMS Module').trim().slice(0, 120) || 'EDMS Module',
    icon: sanitizeIconClass(m.icon, 'bi-box-seam'),
    category: String(m.category || 'ระบบเพิ่มเติม (.zip)').trim().slice(0, 80) || 'ระบบเพิ่มเติม (.zip)',
    uiEntry,
    backendEntry,
    requiresAuth,
    quickLinks: sanitizeQuickLinks(m.quickLinks, id),
  };
}

function buildModuleRuntimeContext(moduleId: string, moduleDir: string) {
  return {
    moduleId,
    moduleDir,
    getAppVersion: () => store.getLatestVersion(),
    getBangkokNow,
    getEventsSummary: () => {
      const events = (store.getData().events || []).filter((e) => !e.is_deleted);
      const todayYmd = formatDateTimeSQL(getBangkokNow()).slice(0, 10);
      return {
        total: events.length,
        active: events.filter((e) => e.status === 'ปกติ').length,
        today: events.filter((e) => e.date === todayYmd).length,
      };
    },
  };
}

async function loadZipModuleSlot(moduleDir: string, manifest: EdmsModuleManifest): Promise<ActiveZipModuleSlot> {
  let router: Router | null = null;
  let healthCheck: LoadedEdmsModuleRuntime['healthCheck'];
  let dispose: LoadedEdmsModuleRuntime['dispose'];

  // Auto-detect default uiEntry if not explicitly given
  let resolvedUi = manifest.uiEntry;
  if (!resolvedUi) {
    if (fs.existsSync(resolveConfinedPath(moduleDir, 'public/index.html'))) {
      resolvedUi = 'public/index.html';
    } else if (fs.existsSync(resolveConfinedPath(moduleDir, 'index.html'))) {
      resolvedUi = 'index.html';
    }
  } else {
    const uiAbs = resolveConfinedPath(moduleDir, resolvedUi);
    if (!fs.existsSync(uiAbs)) {
      throw new Error(`ไม่พบไฟล์ UI ที่ระบุใน manifest (${resolvedUi})`);
    }
  }

  let resolvedBackend = manifest.backendEntry;
  if (!resolvedBackend) {
    if (fs.existsSync(resolveConfinedPath(moduleDir, 'index.mjs'))) {
      resolvedBackend = 'index.mjs';
    }
  } else {
    const beAbs = resolveConfinedPath(moduleDir, resolvedBackend);
    if (!fs.existsSync(beAbs)) {
      throw new Error(`ไม่พบไฟล์ Backend ที่ระบุใน manifest (${resolvedBackend})`);
    }
  }

  if (!resolvedUi && !resolvedBackend) {
    throw new Error('แพ็กเกจ .zip ต้องมีอย่างน้อยไฟล์ UI (public/index.html หรือ index.html) หรือไฟล์ Backend (index.mjs)');
  }

  if (resolvedBackend) {
    const entryPath = resolveConfinedPath(moduleDir, resolvedBackend);
    const cacheBustUrl = `${pathToFileURL(entryPath).href}?v=${encodeURIComponent(manifest.version)}_${Date.now()}`;
    const mod = await import(cacheBustUrl);
    const factory = mod.createModule || mod.createPlugin || mod.default;
    if (typeof factory !== 'function') {
      throw new Error(`ไฟล์ "${resolvedBackend}" ต้อง export ฟังก์ชัน createModule หรือ default`);
    }
    const runtime = (await factory(buildModuleRuntimeContext(manifest.id, moduleDir), { Router })) as LoadedEdmsModuleRuntime;
    if (!runtime || typeof runtime.router !== 'function') {
      throw new Error(`ไฟล์ "${resolvedBackend}" ไม่ได้คืนค่า Express Router ที่ถูกต้อง`);
    }
    if (typeof runtime.healthCheck === 'function') {
      const hc = await runtime.healthCheck();
      if (!hc || hc.ok !== true) {
        throw new Error(`Module healthCheck ไม่ผ่าน: ${hc?.detail || 'unknown error'}`);
      }
      healthCheck = runtime.healthCheck;
    }
    router = runtime.router;
    dispose = runtime.dispose;
  }

  manifest.uiEntry = resolvedUi;
  manifest.backendEntry = resolvedBackend;

  return {
    moduleId: manifest.id,
    moduleDir,
    manifest,
    router,
    healthCheck,
    dispose,
    activeRequests: 0,
    loadedAt: formatDateTimeSQL(getBangkokNow()),
    status: 'active',
    lastError: null,
  };
}

async function waitForSlotDrain(slot: ActiveZipModuleSlot, timeoutMs = 3000): Promise<void> {
  const started = Date.now();
  while (slot.activeRequests > 0 && Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 25));
  }
}

export async function initEdmsModuleManager(): Promise<void> {
  if (initialized) return;
  ensureDirs();
  await ensureMysqlTableIfConfigured();

  const defaults = createBuiltinCatalogDefaults();
  for (const def of defaults) {
    moduleRegistry.set(def.id, def);
  }

  const persisted = await loadPersistedRecords();
  for (const rec of persisted) {
    if (rec.sourceType === 'builtin') {
      const def = moduleRegistry.get(rec.id);
      if (def) {
        moduleRegistry.set(rec.id, {
          ...def,
          installed: Boolean(rec.installed),
          installedAt: rec.installedAt || def.installedAt,
          installedBy: rec.installedBy || def.installedBy,
          updatedAt: rec.updatedAt || def.updatedAt,
          runtimeStatus: rec.installed ? 'active' : 'inactive',
          runtimeError: null,
        });
      }
    } else if (rec.sourceType === 'zip') {
      moduleRegistry.set(rec.id, {
        ...rec,
        runtimeStatus: rec.installed ? 'inactive' : 'inactive',
      });
    }
  }

  // Ensure built-ins exist in MySQL + local JSON on initial boot
  for (const def of defaults) {
    const cur = moduleRegistry.get(def.id);
    if (cur) {
      await upsertModuleToMysql(cur);
    }
  }

  // Load runtime slots for installed .zip modules
  for (const rec of moduleRegistry.values()) {
    if (rec.sourceType !== 'zip' || !rec.installed) continue;
    const modDir = resolveConfinedPath(MODULES_DIR, rec.id);
    if (!fs.existsSync(modDir)) {
      rec.runtimeStatus = 'error';
      rec.runtimeError = 'ไม่พบโฟลเดอร์ไฟล์ของโมดูลบนดิสก์';
      continue;
    }
    try {
      const slot = await loadZipModuleSlot(modDir, {
        id: rec.id,
        name: rec.name,
        shortName: rec.shortName,
        version: rec.version,
        description: rec.description,
        author: rec.author,
        icon: rec.icon,
        category: rec.category,
        uiEntry: rec.uiEntry || undefined,
        backendEntry: rec.backendEntry || undefined,
        requiresAuth: rec.requiresAuth,
        quickLinks: rec.quickLinks,
      });
      activeZipSlots.set(rec.id, slot);
      rec.uiEntry = slot.manifest.uiEntry || null;
      rec.backendEntry = slot.manifest.backendEntry || null;
      rec.runtimeStatus = 'active';
      rec.runtimeError = null;
    } catch (err) {
      rec.runtimeStatus = 'error';
      rec.runtimeError = err instanceof Error ? err.message : String(err);
      console.error(`[EdmsModules] Failed to load module "${rec.id}":`, rec.runtimeError);
    }
  }

  writeRegistryJsonFallback();
  initialized = true;
}

export function isModuleInstalled(moduleId: string): boolean {
  const rec = moduleRegistry.get(moduleId);
  if (!rec) return false;
  return Boolean(rec.installed);
}

export function getModuleRecord(moduleId: string): EdmsModuleRecord | null {
  const rec = moduleRegistry.get(moduleId);
  return rec ? { ...rec } : null;
}

export function listAllModules(): EdmsModuleRecord[] {
  const builtinOrder: Record<string, number> = { saraban: 0, schedule: 1, surveys: 2 };
  const list = Array.from(moduleRegistry.values()).map((rec) => ({ ...rec }));
  return list.sort((a, b) => {
    if (a.sourceType !== b.sourceType) return a.sourceType === 'builtin' ? -1 : 1;
    if (a.sourceType === 'builtin') {
      const oa = builtinOrder[a.id] ?? 99;
      const ob = builtinOrder[b.id] ?? 99;
      if (oa !== ob) return oa - ob;
    }
    return a.name.localeCompare(b.name, 'th');
  });
}

export function listInstalledModules(): EdmsModuleRecord[] {
  return listAllModules().filter((m) => m.installed);
}

export async function installBuiltinModule(moduleId: string, actor = 'admin'): Promise<EdmsModuleRecord> {
  if (!BUILTIN_MODULE_IDS.has(moduleId)) {
    throw new Error('ระบุรหัสโมดูลมาตรฐานไม่ถูกต้อง');
  }
  const existing = moduleRegistry.get(moduleId);
  const base = existing || createBuiltinCatalogDefaults().find((d) => d.id === moduleId)!;
  const nowSql = formatDateTimeSQL(getBangkokNow());
  const updated: EdmsModuleRecord = {
    ...base,
    installed: true,
    installedAt: nowSql,
    installedBy: actor,
    updatedAt: nowSql,
    runtimeStatus: 'active',
    runtimeError: null,
  };
  moduleRegistry.set(moduleId, updated);
  await upsertModuleToMysql(updated);
  writeRegistryJsonFallback();
  return { ...updated };
}

export async function uninstallBuiltinModule(moduleId: string, actor = 'admin'): Promise<EdmsModuleRecord> {
  if (!BUILTIN_MODULE_IDS.has(moduleId)) {
    throw new Error('ระบุรหัสโมดูลมาตรฐานไม่ถูกต้อง');
  }
  const existing = moduleRegistry.get(moduleId);
  const base = existing || createBuiltinCatalogDefaults().find((d) => d.id === moduleId)!;
  const nowSql = formatDateTimeSQL(getBangkokNow());
  const updated: EdmsModuleRecord = {
    ...base,
    installed: false,
    updatedAt: nowSql,
    installedBy: actor,
    runtimeStatus: 'inactive',
    runtimeError: null,
  };
  moduleRegistry.set(moduleId, updated);
  await upsertModuleToMysql(updated);
  writeRegistryJsonFallback();
  return { ...updated };
}

export async function installModuleFromZipBuffer(
  zipBuffer: Buffer,
  originalFilename = 'module.zip',
  actor = 'admin'
): Promise<{ record: EdmsModuleRecord; replacedExisting: boolean; fileCount: number }> {
  ensureDirs();
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length === 0) {
    throw new Error('ไม่พบข้อมูลไฟล์ .zip ที่อัปโหลด');
  }
  if (zipBuffer.length > MAX_ZIP_COMPRESSED_BYTES) {
    throw new Error('ไฟล์ .zip มีขนาดใหญ่เกิน 25 MB');
  }

  const packageSha256 = computeBufferSha256(zipBuffer);
  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw new Error(`ไฟล์ "${originalFilename}" ไม่ใช่ไฟล์ .zip ที่ถูกต้อง`);
  }

  const rawEntries = zip.getEntries();
  if (!rawEntries || rawEntries.length === 0) {
    throw new Error('ไฟล์ .zip ว่างเปล่า ไม่มีไฟล์ภายใน');
  }
  if (rawEntries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`ไฟล์ .zip มีจำนวนรายการเกินกำหนด (${MAX_ZIP_ENTRIES} รายการ)`);
  }

  // Validate entries & detect single wrapper directory if present
  const fileEntries: Array<{ entry: AdmZip.IZipEntry; normName: string }> = [];
  let totalUncompressed = 0;

  for (const entry of rawEntries) {
    const rawName = String(entry.entryName || '');
    if (rawName.includes('\0')) {
      throw new Error('ปฏิเสธไฟล์ .zip: พบอักขระต้องห้ามในชื่อไฟล์');
    }
    const unixMode = (Number(entry.header?.attr || 0) >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`ปฏิเสธไฟล์ .zip: ไม่อนุญาตให้มี symlink (${rawName})`);
    }
    const clean = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean === './') continue;
    if (clean.startsWith('__MACOSX/') || path.posix.basename(clean) === '.DS_Store') continue;
    const cleanSegs = clean.split('/');
    if (/^[A-Za-z]:/.test(clean) || cleanSegs.includes('..')) {
      throw new Error(`ปฏิเสธไฟล์ .zip: ตรวจพบ Path Traversal (${rawName})`);
    }
    if (entry.isDirectory) continue;

    if (entry.header?.flags && (entry.header.flags & 1) !== 0) {
      throw new Error(`ปฏิเสธไฟล์ .zip: ไม่รองรับไฟล์ .zip ที่เข้ารหัสด้วยรหัสผ่าน (${rawName})`);
    }

    const declaredSize = Number(entry.header?.size || 0);
    totalUncompressed += Math.max(0, declaredSize);
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('ขนาดไฟล์หลังแตกเกินขีดจำกัด 50 MB');
    }

    const ext = path.posix.extname(clean).toLowerCase();
    const baseLower = path.posix.basename(clean).toLowerCase();
    if (BANNED_ZIP_EXTENSIONS.has(ext) || baseLower === '.env' || baseLower.startsWith('.env.')) {
      throw new Error(`ปฏิเสธไฟล์ .zip: ไม่อนุญาตไฟล์ประเภท "${ext || baseLower}" (${rawName})`);
    }

    fileEntries.push({ entry, normName: clean });
  }

  if (fileEntries.length === 0) {
    throw new Error('ไม่พบไฟล์ที่ใช้งานได้ภายใน .zip');
  }

  // Detect optional single top-level wrapper folder
  const manifestCandidates = ['module.manifest.json', 'edms.module.json', 'plugin.manifest.json'];
  let stripPrefix = '';
  const hasRootManifest = fileEntries.some((f) => manifestCandidates.includes(f.normName));
  if (!hasRootManifest) {
    const firstSegs = new Set(fileEntries.map((f) => f.normName.split('/')[0]).filter(Boolean));
    if (firstSegs.size === 1) {
      const onlyTop = Array.from(firstSegs)[0];
      const hasWrappedManifest = fileEntries.some((f) =>
        manifestCandidates.some((mc) => f.normName === `${onlyTop}/${mc}`)
      );
      if (hasWrappedManifest) {
        stripPrefix = `${onlyTop}/`;
      }
    }
  }

  const normalizedFiles = fileEntries
    .map((item) => ({
      entry: item.entry,
      relPath: stripPrefix && item.normName.startsWith(stripPrefix)
        ? item.normName.slice(stripPrefix.length)
        : item.normName,
    }))
    .filter((f) => Boolean(f.relPath) && !f.relPath.startsWith('..') && !f.relPath.includes('/../'));

  const manifestItem = normalizedFiles.find((f) => manifestCandidates.includes(f.relPath));
  if (!manifestItem) {
    throw new Error('ไม่พบไฟล์ module.manifest.json (หรือ plugin.manifest.json) ภายในแพ็กเกจ .zip');
  }

  let rawManifestJson: unknown;
  try {
    rawManifestJson = JSON.parse(manifestItem.entry.getData().toString('utf8'));
  } catch {
    throw new Error('ไฟล์ module.manifest.json มีรูปแบบ JSON ไม่ถูกต้อง');
  }

  const manifest = validateAndParseManifest(rawManifestJson);

  // Extract cleanly to confined staging folder first
  const stagingDir = resolveConfinedPath(MODULES_DIR, `.staging_${manifest.id}_${Date.now()}`);
  const targetDir = resolveConfinedPath(MODULES_DIR, manifest.id);

  try {
    fs.mkdirSync(stagingDir, { recursive: true });
    let actualTotalBytes = 0;

    for (const item of normalizedFiles) {
      const dataBuf = item.entry.getData();
      actualTotalBytes += dataBuf.length;
      if (actualTotalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
        throw new Error('ขนาดไฟล์จริงหลังแตกเกินขีดจำกัด 50 MB');
      }
      const dstAbs = resolveConfinedPath(stagingDir, item.relPath);
      fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
      fs.writeFileSync(dstAbs, dataBuf);
    }

    // Validate & load runtime from staging before committing
    const stagedSlot = await loadZipModuleSlot(stagingDir, manifest);

    // Drain & dispose previous active slot if updating
    const prevSlot = activeZipSlots.get(manifest.id);
    if (prevSlot) {
      await waitForSlotDrain(prevSlot);
      try {
        await prevSlot.dispose?.();
      } catch {}
      activeZipSlots.delete(manifest.id);
    }

    // Dispose staged test slot cleanly so we reload cleanly from final targetDir
    try {
      await stagedSlot.dispose?.();
    } catch {}

    const replacedExisting = fs.existsSync(targetDir) || moduleRegistry.has(manifest.id);
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    fs.renameSync(stagingDir, targetDir);

    const liveSlot = await loadZipModuleSlot(targetDir, manifest);
    activeZipSlots.set(manifest.id, liveSlot);

    const nowSql = formatDateTimeSQL(getBangkokNow());
    const prevRecord = moduleRegistry.get(manifest.id);
    const record: EdmsModuleRecord = {
      id: manifest.id,
      name: manifest.name,
      shortName: manifest.shortName,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
      icon: manifest.icon,
      category: manifest.category,
      sourceType: 'zip',
      installed: true,
      removable: true,
      entryUrl: `/modules/${manifest.id}`,
      mobileEntryUrl: `/modules/${manifest.id}`,
      apiPrefix: `/api/modules/ext/${manifest.id}`,
      uiEntry: liveSlot.manifest.uiEntry || null,
      backendEntry: liveSlot.manifest.backendEntry || null,
      requiresAuth: manifest.requiresAuth,
      quickLinks: manifest.quickLinks,
      packageSha256,
      installedAt: prevRecord?.installedAt || nowSql,
      installedBy: actor,
      updatedAt: nowSql,
      runtimeStatus: 'active',
      runtimeError: null,
    };

    moduleRegistry.set(manifest.id, record);
    await upsertModuleToMysql(record);
    writeRegistryJsonFallback();

    return { record: { ...record }, replacedExisting, fileCount: normalizedFiles.length };
  } catch (err) {
    try {
      if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {}
    throw err;
  }
}

export async function uninstallModule(moduleId: string, actor = 'admin'): Promise<{ record: EdmsModuleRecord; deletedFiles: boolean }> {
  const cleanId = String(moduleId || '').trim().toLowerCase();
  if (!cleanId) {
    throw new Error('กรุณาระบุรหัสโมดูล');
  }
  if (BUILTIN_MODULE_IDS.has(cleanId)) {
    const rec = await uninstallBuiltinModule(cleanId, actor);
    return { record: rec, deletedFiles: false };
  }

  const existing = moduleRegistry.get(cleanId);
  if (!existing || existing.sourceType !== 'zip') {
    throw new Error(`ไม่พบโมดูล "${cleanId}" ที่ติดตั้งอยู่`);
  }

  const slot = activeZipSlots.get(cleanId);
  if (slot) {
    await waitForSlotDrain(slot);
    try {
      await slot.dispose?.();
    } catch {}
    activeZipSlots.delete(cleanId);
  }

  const modDir = resolveConfinedPath(MODULES_DIR, cleanId);
  let deletedFiles = false;
  if (fs.existsSync(modDir)) {
    fs.rmSync(modDir, { recursive: true, force: true });
    deletedFiles = true;
  }

  moduleRegistry.delete(cleanId);
  await deleteModuleFromMysql(cleanId);
  writeRegistryJsonFallback();

  return {
    record: { ...existing, installed: false, runtimeStatus: 'inactive' },
    deletedFiles,
  };
}

export function getActiveZipModuleSlot(moduleId: string): ActiveZipModuleSlot | null {
  return activeZipSlots.get(String(moduleId || '').trim().toLowerCase()) || null;
}

export function createDynamicModuleApiProxyRouter(): Router {
  const router = Router();
  router.use('/:moduleId', (req: Request, res: Response, next: NextFunction) => {
    const modId = String(req.params.moduleId || '').trim().toLowerCase();
    const rec = moduleRegistry.get(modId);
    const slot = activeZipSlots.get(modId);
    if (!rec || !rec.installed) {
      res.status(404).json({
        ok: false,
        success: false,
        error: `โมดูล "${modId}" ยังไม่ได้ติดตั้งในระบบ EDMS`,
      });
      return;
    }
    if (rec.requiresAuth && !res.locals.currentUser) {
      res.status(401).json({
        ok: false,
        success: false,
        error: 'กรุณาเข้าสู่ระบบ EDMS ก่อนเรียกใช้งานโมดูลนี้',
      });
      return;
    }
    if (!slot || !slot.router) {
      res.status(404).json({
        ok: false,
        success: false,
        error: `โมดูล "${modId}" ไม่มี Backend API Endpoint`,
      });
      return;
    }
    slot.activeRequests += 1;
    let released = false;
    const releaseSlot = () => {
      if (released) return;
      released = true;
      slot.activeRequests = Math.max(0, slot.activeRequests - 1);
    };
    res.once('finish', releaseSlot);
    res.once('close', releaseSlot);
    slot.router(req, res, next);
  });
  return router;
}

export function handleModuleStaticAssetRequest(req: Request, res: Response, next: NextFunction): void {
  const modId = String(req.params.moduleId || '').trim().toLowerCase();
  const rec = moduleRegistry.get(modId);
  const slot = activeZipSlots.get(modId);
  if (!rec || !rec.installed || !slot) {
    res.status(404).send('Module asset not found');
    return;
  }
  if (rec.requiresAuth && !res.locals.currentUser) {
    res.status(401).send('Authentication required');
    return;
  }
  const rawSplat = (req.params as Record<string, unknown>).splat;
  const splatPath = Array.isArray(rawSplat) ? rawSplat.join('/') : (typeof rawSplat === 'string' ? rawSplat : '');
  const relRaw = String(splatPath || (req.params as Record<string, unknown>)[0] || req.params.assetPath || '').replace(/^\/+/, '');
  if (!relRaw) {
    res.status(404).send('Asset path missing');
    return;
  }
  // Never serve backend source or manifest directly as public static unless requested under public/
  const staticRoot = fs.existsSync(path.join(slot.moduleDir, 'public'))
    ? path.join(slot.moduleDir, 'public')
    : slot.moduleDir;
  let absPath: string;
  try {
    absPath = resolveConfinedPath(staticRoot, relRaw);
  } catch {
    res.status(403).send('Forbidden asset path');
    return;
  }
  const baseName = path.basename(absPath).toLowerCase();
  if (
    baseName === 'module.manifest.json' ||
    baseName === 'edms.module.json' ||
    baseName === 'plugin.manifest.json' ||
    baseName.endsWith('.mjs') ||
    baseName === 'index.js'
  ) {
    res.status(403).send('Forbidden');
    return;
  }
  if (!fs.existsSync(absPath) || fs.statSync(absPath).isDirectory()) {
    next();
    return;
  }
  res.sendFile(absPath);
}

export function buildSampleModuleZipBuffer(): Buffer {
  const zip = new AdmZip();

  const manifest = {
    id: 'quick-memo',
    name: 'สมุดบันทึกช่วยจำองค์กร (ตัวอย่างโมดูล)',
    shortName: 'บันทึกช่วยจำ',
    version: '1.0.0',
    description: 'ตัวอย่างโมดูลเสริมแบบไฟล์ .zip สำหรับ EDMS Core พร้อม API และหน้าจอใช้งานที่ถอด/ติดตั้งได้',
    author: 'EDMS Core Starter Kit',
    icon: 'bi-sticky',
    category: 'เครื่องมือสำนักงาน',
    uiEntry: 'public/index.html',
    backendEntry: 'index.mjs',
    requiresAuth: true,
    quickLinks: [
      { label: 'เปิดกระดานบันทึก', path: '/modules/quick-memo', icon: 'bi-sticky' },
    ],
  };

  const backendCode = `export function createModule(ctx, { Router }) {
  const router = Router();
  const notes = [
    {
      id: 1,
      title: 'ยินดีต้อนรับสู่ระบบโมดูล EDMS Core (.zip)',
      detail: 'โมดูลนี้ติดตั้งจากไฟล์ .zip สามารถใช้งานร่วมกับบัญชี SSO กลางและถอนการติดตั้งได้ตลอดเวลา',
      createdAt: new Date().toISOString()
    }
  ];

  router.get('/health', (_req, res) => {
    res.json({ ok: true, moduleId: ctx.moduleId, count: notes.length });
  });

  router.get('/notes', (_req, res) => {
    res.json({ ok: true, notes });
  });

  router.post('/notes', (req, res) => {
    const title = String(req.body?.title || '').trim();
    const detail = String(req.body?.detail || '').trim();
    if (!title) {
      res.status(400).json({ ok: false, error: 'กรุณาระบุหัวข้อบันทึก' });
      return;
    }
    const item = {
      id: Date.now(),
      title: title.slice(0, 120),
      detail: detail.slice(0, 500),
      createdAt: new Date().toISOString()
    };
    notes.unshift(item);
    res.json({ ok: true, item, notes });
  });

  router.delete('/notes/:id', (req, res) => {
    const id = Number(req.params.id);
    const idx = notes.findIndex((n) => n.id === id);
    if (idx !== -1) notes.splice(idx, 1);
    res.json({ ok: true, notes });
  });

  return {
    router,
    healthCheck: () => ({ ok: true, detail: 'Quick Memo ready' }),
    dispose: () => { notes.length = 0; }
  };
}
`;

  const htmlCode = `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>สมุดบันทึกช่วยจำองค์กร</title>
<link href="https://fonts.googleapis.com/css2?family=Anuphan:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px;
    font-family: 'Anuphan', system-ui, sans-serif;
    background: transparent;
    color: #0a0a0a;
  }
  @media (prefers-color-scheme: dark) {
    body { color: #ededed; }
  }
  html.dark body { color: #ededed; }
  .box {
    background: rgba(127,127,127,0.06);
    border: 1px solid rgba(127,127,127,0.22);
    border-radius: 12px;
    padding: 18px;
    margin-bottom: 16px;
  }
  h2 { margin: 0 0 6px; font-size: 1.05rem; }
  p.sub { margin: 0 0 14px; font-size: 0.85rem; opacity: 0.72; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  input, textarea {
    width: 100%;
    padding: 9px 12px;
    border-radius: 8px;
    border: 1px solid rgba(127,127,127,0.3);
    background: transparent;
    color: inherit;
    font-family: inherit;
    font-size: 0.88rem;
  }
  button {
    padding: 8px 16px;
    border-radius: 8px;
    border: 1px solid #0a0a0a;
    background: #0a0a0a;
    color: #ffffff;
    font-family: inherit;
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
  }
  html.dark button {
    background: #ededed;
    color: #0a0a0a;
    border-color: #ededed;
  }
  .note {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    padding: 12px 14px;
    border-bottom: 1px solid rgba(127,127,127,0.18);
  }
  .note:last-child { border-bottom: none; }
  .del {
    background: transparent;
    color: #ef4444;
    border-color: rgba(239,68,68,0.35);
    padding: 4px 10px;
    font-size: 0.78rem;
  }
</style>
</head>
<body>
  <div class="box">
    <h2>เพิ่มบันทึกช่วยจำใหม่</h2>
    <p class="sub">ทำงานผ่าน API ของโมดูล /api/modules/ext/quick-memo/notes</p>
    <div style="display:flex;flex-direction:column;gap:8px;">
      <input id="t" type="text" placeholder="หัวข้อบันทึก...">
      <textarea id="d" rows="2" placeholder="รายละเอียดเพิ่มเติม (ไม่บังคับ)..."></textarea>
      <div><button type="button" id="addBtn">บันทึกข้อความ</button></div>
    </div>
  </div>
  <div class="box" style="padding:0;" id="list">กำลังโหลด...</div>
<script>
  try {
    if (window.parent && window.parent.document.documentElement.getAttribute('data-theme') === 'dark') {
      document.documentElement.classList.add('dark');
    }
  } catch (e) {}

  function esc(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  async function loadNotes() {
    const res = await fetch('/api/modules/ext/quick-memo/notes');
    const data = await res.json();
    const list = document.getElementById('list');
    if (!data.notes || !data.notes.length) {
      list.innerHTML = '<div style="padding:18px;text-align:center;opacity:.65;font-size:.86rem;">ยังไม่มีบันทึกช่วยจำ</div>';
      return;
    }
    list.innerHTML = data.notes.map(n =>
      '<div class="note">' +
        '<div><strong>' + esc(n.title) + '</strong>' +
        (n.detail ? '<div style="font-size:.82rem;opacity:.78;margin-top:3px;">' + esc(n.detail) + '</div>' : '') +
        '</div>' +
        '<button class="del" onclick="delNote(' + Number(n.id) + ')">ลบ</button>' +
      '</div>'
    ).join('');
  }

  window.delNote = async function(id) {
    await fetch('/api/modules/ext/quick-memo/notes/' + id, { method: 'DELETE' });
    loadNotes();
  };

  document.getElementById('addBtn').addEventListener('click', async function() {
    const t = document.getElementById('t');
    const d = document.getElementById('d');
    if (!t.value.trim()) return;
    await fetch('/api/modules/ext/quick-memo/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: t.value.trim(), detail: d.value.trim() })
    });
    t.value = '';
    d.value = '';
    loadNotes();
  });

  loadNotes();
</script>
</body>
</html>
`;

  zip.addFile('module.manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
  zip.addFile('index.mjs', Buffer.from(backendCode, 'utf8'));
  zip.addFile('public/index.html', Buffer.from(htmlCode, 'utf8'));
  return zip.toBuffer();
}
