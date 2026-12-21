import { Router, Request, Response, NextFunction } from 'express';
import { store } from '../db/store.ts';
import {
  generateSecureApiKey,
  decryptApiKey,
  hashApiKey,
  ApiClientRecord,
  ApiKeyRecord,
  ApiWebhookRecord,
  ApiUsageLogRecord,
  ApiWebhookLogRecord,
} from '../services/apiManagementService.ts';
import { getBangkokNow, formatDateTimeSQL, formatYMD, formatThaiDate } from '../utils/thai.ts';
import { requirePermission } from '../middleware/auth.ts';
import { isSafeWebhookUrl } from '../services/webhookService.ts';
import crypto from 'crypto';

const router = Router();
const requireApiAdmin = requirePermission('manage_api_keys');
const requireWebhookAdmin = requirePermission('manage_webhooks');

function requireSameOriginAjax(req: Request, res: Response, next: NextFunction) {
  const origin = String(req.headers.origin || '').trim();
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (rawHost && originHost !== rawHost) {
        res.status(403).json({ success: false, message: 'ไม่อนุญาตให้เรียกใช้งานข้ามโดเมน' });
        return;
      }
    } catch {
      res.status(403).json({ success: false, message: 'Origin ไม่ถูกต้อง' });
      return;
    }
  }
  const xrw = String(req.headers['x-requested-with'] || '').trim().toLowerCase();
  const contentType = String(req.headers['content-type'] || '').trim().toLowerCase();
  if (xrw !== 'xmlhttprequest' && !contentType.includes('application/json')) {
    res.status(403).json({ success: false, message: 'คำขอไม่ถูกต้องตามนโยบายความปลอดภัย' });
    return;
  }
  next();
}

function toPublicApiKeyView(k: ApiKeyRecord) {
  return {
    id: k.id,
    client_id: k.client_id,
    name: k.name,
    key_prefix: k.key_prefix,
    scopes: k.scopes,
    ip_allowlist: k.ip_allowlist,
    rate_limit_rpm: k.rate_limit_rpm,
    expires_at: k.expires_at,
    is_active: k.is_active,
    last_used_at: k.last_used_at,
    created_at: k.created_at,
    updated_at: k.updated_at,
    has_stored_key: Boolean(k.key_encrypted),
  };
}

// Admin Dashboard & Management View
router.get(['/api-management', '/m_api_management'], requireApiAdmin, (req: Request, res: Response) => {
  const startMs = Date.now();
  store.ensureSynced();
  const data = store.getData() as unknown as Record<string, unknown>;
  const clients = (data.api_clients || []) as ApiClientRecord[];
  const keys = (data.api_keys || []) as ApiKeyRecord[];
  const usageLogs = (data.api_usage_logs || []) as ApiUsageLogRecord[];
  const webhooks = (data.api_webhooks || []) as ApiWebhookRecord[];
  const webhookLogs = (data.api_webhook_logs || []) as ApiWebhookLogRecord[];

  const totalRequests = usageLogs.length;
  const activeKeysCount = keys.filter((k) => k.is_active).length;
  const errorRequests = usageLogs.filter((l) => l.status_code >= 400).length;
  const errorRate = totalRequests > 0 ? ((errorRequests / totalRequests) * 100).toFixed(1) : '0.0';
  const avgResponseTime = totalRequests > 0 ? Math.round(usageLogs.reduce((acc, l) => acc + (l.response_time_ms || 0), 0) / totalRequests) : 0;

  const now = getBangkokNow();
  const today = formatYMD(now);

  res.render('api_management', {
    pageTitle: 'Enterprise API Management',
    pageIcon: 'bi-code-slash',
    activeNav: 'api_management',
    currentDateThai: formatThaiDate(today, true, true),
    currentVersion: store.getLatestVersion(),
    currentYearBE: now.getFullYear() + 543,
    generationTime: ((Date.now() - startMs) / 1000).toFixed(3),
    isMobile: req.path === '/m_api_management' || Boolean(res.locals.isMobile),
    clients,
    keys: keys.map(toPublicApiKeyView),
    usageLogs,
    webhooks,
    webhookLogs,
    stats: {
      totalRequests,
      activeKeysCount,
      errorRate,
      avgResponseTime,
    },
    currentUser: res.locals.currentUser,
  });
});

// Create API Client & Key
router.post('/api/admin/api-keys/create', requireApiAdmin, requireSameOriginAjax, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body as { app_name?: string; client_name?: string; scopes?: string[]; rpm?: number; expires_at?: string; ip_allowlist?: string };
  const appName = String(body.app_name || body.client_name || '').trim();
  if (!appName) {
    res.json({ success: false, message: 'กรุณาระบุชื่อ API Application' });
    return;
  }

  const data = store.getData() as unknown as Record<string, unknown>;
  if (!Array.isArray(data.api_clients)) data.api_clients = [];
  if (!Array.isArray(data.api_keys)) data.api_keys = [];

  const clients = data.api_clients as ApiClientRecord[];
  const keys = data.api_keys as ApiKeyRecord[];

  const clientId = (clients.length > 0 ? Math.max(...clients.map((c) => Number(c.id) || 0)) : 0) + 1;
  const nowStr = formatDateTimeSQL(getBangkokNow());

  const newClient: ApiClientRecord = {
    id: clientId,
    name: appName,
    description: String(body.app_name || ''),
    is_active: true,
    created_at: nowStr,
    updated_at: nowStr,
  };
  clients.push(newClient);

  const { rawKey, keyPrefix, keyHash, keyEncrypted } = generateSecureApiKey();
  const keyId = (keys.length > 0 ? Math.max(...keys.map((k) => Number(k.id) || 0)) : 0) + 1;

  const scopes = Array.isArray(body.scopes) && body.scopes.length > 0 ? body.scopes : ['events:read', 'events:write', 'departments:read', 'users:read', 'stats:read'];
  const ipList = String(body.ip_allowlist || '').trim() ? String(body.ip_allowlist).split(',').map((s) => s.trim()).filter(Boolean) : [];

  const newKey: ApiKeyRecord = {
    id: keyId,
    client_id: clientId,
    name: appName,
    key_prefix: keyPrefix,
    key_hash: keyHash,
    key_encrypted: keyEncrypted,
    scopes,
    ip_allowlist: ipList,
    rate_limit_rpm: Number(body.rpm) || 60,
    expires_at: body.expires_at ? String(body.expires_at) : null,
    is_active: true,
    created_at: nowStr,
    updated_at: nowStr,
  };
  keys.push(newKey);

  store.flushPendingSave();
  store.bumpDataVersion();
  store.syncApiClientWrite(newClient);
  store.syncApiKeyWrite(newKey);

  res.json({
    success: true,
    message: 'สร้าง API Key สำเร็จแล้ว',
    raw_api_key: rawKey,
    key_record: toPublicApiKeyView(newKey),
  });
});

// Reveal Full API Key (Authenticated Admin/Editor On-Demand)
router.post('/api/admin/api-keys/reveal', requireApiAdmin, requireSameOriginAjax, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const keyId = Number((req.body as Record<string, unknown>).key_id);
  if (!Number.isInteger(keyId) || keyId <= 0) {
    res.status(400).json({ success: false, message: 'รหัส API Key ไม่ถูกต้อง' });
    return;
  }

  const data = store.getData() as unknown as Record<string, unknown>;
  const keys = (data.api_keys || []) as ApiKeyRecord[];
  const k = keys.find((item) => Number(item.id) === keyId);

  if (!k) {
    res.status(404).json({ success: false, message: 'ไม่พบ API Key ที่ระบุ' });
    return;
  }

  const decrypted = decryptApiKey(k.key_encrypted);
  if (!decrypted || hashApiKey(decrypted) !== k.key_hash) {
    res.json({
      success: false,
      legacy: true,
      key_id: k.id,
      key_name: k.name,
      message: 'API Key นี้ถูกสร้างก่อนอัปเดตระบบจัดเก็บแบบเข้ารหัส จึงไม่สามารถดึงรหัสเดิมออกมาได้ กรุณากดสร้างคีย์ใหม่เพื่อคัดลอกแบบเต็ม',
    });
    return;
  }

  res.json({
    success: true,
    raw_api_key: decrypted,
    key_prefix: k.key_prefix,
  });
});

// Rotate API Key In-Place (Preserves App Name, Scopes, Limits & Returns New Full Key)
router.post('/api/admin/api-keys/rotate', requireApiAdmin, requireSameOriginAjax, (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const keyId = Number((req.body as Record<string, unknown>).key_id);
  if (!Number.isInteger(keyId) || keyId <= 0) {
    res.status(400).json({ success: false, message: 'รหัส API Key ไม่ถูกต้อง' });
    return;
  }

  const data = store.getData() as unknown as Record<string, unknown>;
  const keys = (data.api_keys || []) as ApiKeyRecord[];
  const k = keys.find((item) => Number(item.id) === keyId);

  if (!k) {
    res.status(404).json({ success: false, message: 'ไม่พบ API Key ที่ระบุ' });
    return;
  }

  const { rawKey, keyPrefix, keyHash, keyEncrypted } = generateSecureApiKey();
  k.key_prefix = keyPrefix;
  k.key_hash = keyHash;
  k.key_encrypted = keyEncrypted;
  k.updated_at = formatDateTimeSQL(getBangkokNow());

  store.flushPendingSave();
  store.bumpDataVersion();
  store.syncApiKeyWrite(k);

  res.json({
    success: true,
    message: 'สร้าง API Key ใหม่เรียบร้อยแล้ว',
    raw_api_key: rawKey,
    key_prefix: keyPrefix,
    key_record: toPublicApiKeyView(k),
  });
});

// Revoke / Toggle API Key
router.post('/api/admin/api-keys/toggle', requireApiAdmin, requireSameOriginAjax, (req: Request, res: Response) => {
  const keyId = Number((req.body as Record<string, unknown>).key_id);
  const data = store.getData() as unknown as Record<string, unknown>;
  const keys = (data.api_keys || []) as ApiKeyRecord[];
  const k = keys.find((item) => Number(item.id) === keyId);

  if (!k) {
    res.json({ success: false, message: 'ไม่พบ API Key ที่ระบุ' });
    return;
  }

  k.is_active = !k.is_active;
  k.updated_at = formatDateTimeSQL(getBangkokNow());
  store.flushPendingSave();
  store.bumpDataVersion();
  store.syncApiKeyToggle(k.id, k.is_active, k.updated_at);

  res.json({ success: true, message: k.is_active ? 'เปิดใช้งาน API Key แล้ว' : 'ระงับการใช้งาน API Key แล้ว', is_active: k.is_active });
});

// Delete API Key
router.post('/api/admin/api-keys/delete', requireApiAdmin, requireSameOriginAjax, (req: Request, res: Response) => {
  const keyId = Number((req.body as Record<string, unknown>).key_id);
  const data = store.getData() as unknown as Record<string, unknown>;
  if (!Array.isArray(data.api_keys)) data.api_keys = [];
  const keys = data.api_keys as ApiKeyRecord[];
  const idx = keys.findIndex((item) => Number(item.id) === keyId);

  if (idx === -1) {
    res.json({ success: false, message: 'ไม่พบ API Key ที่ต้องการลบ' });
    return;
  }

  keys.splice(idx, 1);
  store.flushPendingSave();
  store.bumpDataVersion();
  store.syncApiKeyDelete(keyId);

  res.json({ success: true, message: 'ลบ API Key เรียบร้อยแล้ว' });
});

// Create Webhook
router.post('/api/admin/webhooks/create', requireWebhookAdmin, requireSameOriginAjax, (req: Request, res: Response) => {
  const body = req.body as { name?: string; url?: string; events?: string[]; retry_count?: number };
  const name = String(body.name || '').trim();
  const url = String(body.url || '').trim();
  if (!name || !url) {
    res.json({ success: false, message: 'กรุณาระบุชื่อและ URL ของ Webhook' });
    return;
  }
  if (!isSafeWebhookUrl(url)) {
    res.status(400).json({ success: false, message: 'URL ของ Webhook ไม่ถูกต้องหรือไม่รองรับปลายทางเครือข่ายภายใน' });
    return;
  }

  const data = store.getData() as unknown as Record<string, unknown>;
  if (!Array.isArray(data.api_webhooks)) data.api_webhooks = [];
  const webhooks = data.api_webhooks as ApiWebhookRecord[];

  const id = (webhooks.length > 0 ? Math.max(...webhooks.map((w) => Number(w.id) || 0)) : 0) + 1;
  const nowStr = formatDateTimeSQL(getBangkokNow());
  const secret = `whsec_${crypto.randomBytes(24).toString('hex')}`;

  const newHook: ApiWebhookRecord = {
    id,
    name,
    url,
    secret,
    events: Array.isArray(body.events) && body.events.length > 0 ? body.events : ['event.created', 'event.updated', 'event.deleted'],
    is_active: true,
    retry_count: Number(body.retry_count) || 3,
    created_at: nowStr,
    updated_at: nowStr,
  };
  webhooks.push(newHook);

  store.flushPendingSave();
  store.bumpDataVersion();
  store.syncApiWebhookWrite(newHook);

  res.json({ success: true, message: 'สร้าง Webhook สำเร็จแล้ว', webhook: newHook });
});

// Toggle Webhook
router.post('/api/admin/webhooks/toggle', requireWebhookAdmin, requireSameOriginAjax, (req: Request, res: Response) => {
  const hookId = Number((req.body as Record<string, unknown>).webhook_id);
  const data = store.getData() as unknown as Record<string, unknown>;
  const webhooks = (data.api_webhooks || []) as ApiWebhookRecord[];
  const hook = webhooks.find((item) => Number(item.id) === hookId);

  if (!hook) {
    res.json({ success: false, message: 'ไม่พบ Webhook ที่ระบุ' });
    return;
  }

  hook.is_active = !hook.is_active;
  hook.updated_at = formatDateTimeSQL(getBangkokNow());
  store.flushPendingSave();
  store.bumpDataVersion();
  store.syncApiWebhookToggle(hook.id, hook.is_active, hook.updated_at);

  res.json({ success: true, message: hook.is_active ? 'เปิดใช้งาน Webhook แล้ว' : 'ระงับการใช้งาน Webhook แล้ว', is_active: hook.is_active });
});

// Delete Webhook
router.post('/api/admin/webhooks/delete', requireWebhookAdmin, requireSameOriginAjax, (req: Request, res: Response) => {
  const hookId = Number((req.body as Record<string, unknown>).webhook_id);
  const data = store.getData() as unknown as Record<string, unknown>;
  if (!Array.isArray(data.api_webhooks)) data.api_webhooks = [];
  const webhooks = data.api_webhooks as ApiWebhookRecord[];
  const idx = webhooks.findIndex((item) => Number(item.id) === hookId);

  if (idx === -1) {
    res.json({ success: false, message: 'ไม่พบ Webhook ที่ต้องการลบ' });
    return;
  }

  webhooks.splice(idx, 1);
  store.flushPendingSave();
  store.bumpDataVersion();
  store.syncApiWebhookDelete(hookId);

  res.json({ success: true, message: 'ลบ Webhook เรียบร้อยแล้ว' });
});

// OpenAPI / Swagger Documentation JSON Route
router.get('/api/v1/openapi.json', (_req: Request, res: Response) => {
  const baseUrl = `${_req.protocol}://${_req.get('host') || 'localhost:3000'}`;
  res.json({
    openapi: '3.0.3',
    info: {
      title: 'DPMPRY Schedule Enterprise REST API',
      version: '1.0.0',
      description: 'Enterprise API Management and REST endpoints for Office of Disaster Prevention and Mitigation Rayong Schedule System.',
    },
    servers: [{ url: `${baseUrl}/api/v1` }],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'x-api-key',
          description: 'Enter your API key prefixed or Bearer token in Authorization header.',
        },
      },
    },
    security: [{ ApiKeyAuth: [] }],
    paths: {
      '/events': {
        get: {
          summary: 'List all active schedule events',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
            { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'category_id', in: 'query', schema: { type: 'integer' } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Successful event list response' }, '401': { description: 'Unauthorized' } },
        },
        post: {
          summary: 'Create a new schedule event',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['title', 'date'],
                  properties: {
                    title: { type: 'string' },
                    date: { type: 'string', example: '2026-12-25' },
                    time_from: { type: 'string', example: '09:00:00' },
                    time_to: { type: 'string', example: '12:00:00' },
                    location: { type: 'string' },
                    department: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Event created successfully' } },
        },
      },
      '/events/{id}': {
        get: {
          summary: 'Get event by ID',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '200': { description: 'Event object' }, '404': { description: 'Event not found' } },
        },
        put: {
          summary: 'Update existing event',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '200': { description: 'Updated event' } },
        },
        delete: {
          summary: 'Delete event',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '200': { description: 'Deleted confirmation' } },
        },
      },
      '/departments': { get: { summary: 'List department options', responses: { '200': { description: 'Departments list' } } } },
      '/users': { get: { summary: 'List system users', responses: { '200': { description: 'Users list' } } } },
      '/statistics': { get: { summary: 'Get schedule KPI statistics', responses: { '200': { description: 'Statistics summary' } } } },
    },
  });
});

// Live API & Performance Monitoring Metrics JSON
router.get('/api/admin/api-monitoring', requireApiAdmin, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  store.ensureSynced();
  const data = store.getData() as unknown as Record<string, unknown>;
  const keys = (data.api_keys || []) as ApiKeyRecord[];
  const usageLogs = (data.api_usage_logs || []) as ApiUsageLogRecord[];
  const webhooks = (data.api_webhooks || []) as ApiWebhookRecord[];

  const totalRequests = usageLogs.length;
  const totalKeysCount = keys.length;
  const activeKeysCount = keys.filter((k) => k.is_active).length;
  const inactiveKeysCount = Math.max(0, totalKeysCount - activeKeysCount);
  const activeWebhooksCount = webhooks.filter((w) => w.is_active).length;
  const totalWebhooksCount = webhooks.length;
  const errorRequests = usageLogs.filter((l) => Number(l.status_code) >= 400).length;
  const errorRate = totalRequests > 0 ? Number(((errorRequests / totalRequests) * 100).toFixed(1)) : 0;
  const avgResponseTime = totalRequests > 0
    ? Math.round(usageLogs.reduce((acc, l) => acc + (Number(l.response_time_ms) || 0), 0) / totalRequests)
    : 0;

  const now = getBangkokNow();
  const oneMinAgoMs = now.getTime() - 60_000;
  const recent1mRequests = usageLogs.filter((l) => {
    const raw = String(l.timestamp || '');
    if (!raw) return false;
    const t = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T') + '+07:00');
    return Number.isFinite(t) && t >= oneMinAgoMs;
  }).length;

  res.json({
    success: true,
    stats: {
      totalRequests,
      recentLogsCount: totalRequests,
      recent1mRequests,
      activeKeysCount,
      totalKeysCount,
      inactiveKeysCount,
      activeWebhooksCount,
      totalWebhooksCount,
      errorRequests,
      errorRate,
      avgResponseTime,
    },
  });
});

export default router;
