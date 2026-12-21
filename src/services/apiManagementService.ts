import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { store } from '../db/store.ts';
import { getBangkokNow, formatDateTimeSQL, parseTimestampMs } from '../utils/thai.ts';
import { getManifestSigningSecret } from '../smartUpdate/security.ts';

export interface ApiClientRecord {
  id: number;
  name: string;
  description?: string;
  contact_email?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ApiKeyRecord {
  id: number;
  client_id: number;
  name: string;
  key_prefix: string; // e.g. "dpm_live_xxxx"
  key_hash: string; // sha256 hash of secret
  key_encrypted?: string | null; // AES-256-GCM encrypted full API key (enc:v1:iv:tag:cipher)
  scopes: string[]; // e.g. ["events:read", "events:write", "departments:read", "users:read", "stats:read"]
  ip_allowlist?: string[]; // array of CIDR / IPs
  rate_limit_rpm: number; // requests per minute
  expires_at?: string | null; // YYYY-MM-DD HH:MM:SS or null
  is_active: boolean;
  last_used_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiUsageLogRecord {
  id: number;
  api_key_id?: number;
  client_id?: number;
  api_app_name?: string;
  timestamp: string;
  endpoint: string;
  method: string;
  status_code: number;
  response_time_ms: number;
  ip_address: string;
  error_details?: string;
}

export interface ApiWebhookRecord {
  id: number;
  name: string;
  url: string;
  secret: string;
  events: string[]; // ["event.created", "event.updated", "event.deleted"]
  is_active: boolean;
  retry_count: number;
  created_at: string;
  updated_at: string;
}

export interface ApiWebhookLogRecord {
  id: number;
  webhook_id: number;
  event_type: string;
  payload: string;
  status_code: number;
  response_body?: string;
  duration_ms: number;
  success: boolean;
  attempt: number;
  created_at: string;
}

// In-memory rate limit sliding window counter
const rateLimitWindows = new Map<string, { count: number; windowStart: number }>();

function getApiKeyVaultKey(): Buffer {
  const envSecret = String(process.env.API_KEY_ENCRYPTION_SECRET || process.env.SESSION_SECRET || '').trim();
  const secret = envSecret.length >= 16 ? envSecret : getManifestSigningSecret();
  return crypto.createHash('sha256').update(`api-key-vault-v1:${secret}`).digest();
}

export function encryptApiKey(rawKey: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getApiKeyVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(rawKey, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptApiKey(stored: string | null | undefined): string | null {
  if (!stored || typeof stored !== 'string' || !stored.startsWith('enc:v1:')) return null;
  const parts = stored.split(':');
  if (parts.length !== 5) return null;
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const data = Buffer.from(parts[4], 'hex');
    if (iv.length !== 12 || tag.length !== 16 || data.length === 0) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getApiKeyVaultKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    return decrypted || null;
  } catch {
    return null;
  }
}

export function generateSecureApiKey(): { rawKey: string; keyPrefix: string; keyHash: string; keyEncrypted: string } {
  const rawSecret = crypto.randomBytes(32).toString('hex');
  const rawKey = `dpm_${crypto.randomBytes(6).toString('hex')}_${rawSecret}`;
  const keyPrefix = rawKey.slice(0, 14) + '...';
  const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
  const keyEncrypted = encryptApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash, keyEncrypted };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

function sanitizeEndpointForLog(rawUrl: string): string {
  const s = String(rawUrl || '/');
  try {
    const parsed = new URL(s, 'http://localhost');
    if (parsed.searchParams.has('api_key')) {
      parsed.searchParams.set('api_key', 'REDACTED');
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return s.replace(/([?&]api_key=)[^&]*/gi, '$1REDACTED');
  }
}

export function logApiUsage(data: Omit<ApiUsageLogRecord, 'id' | 'timestamp'>) {
  try {
    const storeData = store.getData() as unknown as Record<string, unknown>;
    if (!Array.isArray(storeData.api_usage_logs)) {
      storeData.api_usage_logs = [];
    }
    const logs = storeData.api_usage_logs as ApiUsageLogRecord[];
    const newLog: ApiUsageLogRecord = {
      id: (logs.length > 0 ? Math.max(...logs.map((l) => Number(l.id) || 0)) : 0) + 1,
      timestamp: formatDateTimeSQL(getBangkokNow()),
      ...data,
    };
    logs.unshift(newLog);
    if (logs.length > 2000) {
      logs.length = 2000;
    }
    store.save(false);
    store.syncApiUsageLogWrite(newLog);
  } catch (err) {
    console.warn('[API Management] Usage log error:', err);
  }
}

export function apiAuthMiddleware(requiredScope?: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const startMs = Date.now();
    const authHeader = req.headers['authorization'] || '';
    const apiKeyHeader = req.headers['x-api-key'] || req.query['api_key'] || '';
    
    let token = '';
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (typeof apiKeyHeader === 'string') {
      token = apiKeyHeader.trim();
    }

    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1').split(',')[0].trim();

    if (!token) {
      const responseTime = Date.now() - startMs;
      logApiUsage({
        api_app_name: 'Unauthenticated',
        endpoint: sanitizeEndpointForLog(req.originalUrl),
        method: req.method,
        status_code: 401,
        response_time_ms: responseTime,
        ip_address: clientIp,
        error_details: 'Missing API key or Bearer token',
      });
      res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Missing API Key in Authorization header (Bearer <key>) or x-api-key header.' },
      });
      return;
    }

    const tokenHash = hashApiKey(token);
    const tokenHashBuf = Buffer.from(tokenHash, 'utf8');
    const storeData = store.getData() as unknown as Record<string, unknown>;
    const keys = (storeData.api_keys || []) as ApiKeyRecord[];
    const matchedKey = keys.find((k) => {
      if (!k.is_active || !k.key_hash) return false;
      const storedBuf = Buffer.from(String(k.key_hash), 'utf8');
      return storedBuf.length === tokenHashBuf.length && crypto.timingSafeEqual(storedBuf, tokenHashBuf);
    });

    if (!matchedKey) {
      const responseTime = Date.now() - startMs;
      logApiUsage({
        api_app_name: 'InvalidKey',
        endpoint: sanitizeEndpointForLog(req.originalUrl),
        method: req.method,
        status_code: 403,
        response_time_ms: responseTime,
        ip_address: clientIp,
        error_details: 'Invalid or revoked API key',
      });
      res.status(403).json({
        success: false,
        error: { code: 'INVALID_API_KEY', message: 'The provided API key is invalid, inactive, or has been revoked.' },
      });
      return;
    }

    // Check expiration
    if (matchedKey.expires_at) {
      const expMs = parseTimestampMs(matchedKey.expires_at, 'bangkok');
      if (Number.isFinite(expMs) && Date.now() > expMs) {
        const responseTime = Date.now() - startMs;
        logApiUsage({
          api_key_id: matchedKey.id,
          client_id: matchedKey.client_id,
          api_app_name: matchedKey.name,
          endpoint: sanitizeEndpointForLog(req.originalUrl),
          method: req.method,
          status_code: 403,
          response_time_ms: responseTime,
          ip_address: clientIp,
          error_details: 'API key expired',
        });
        res.status(403).json({
          success: false,
          error: { code: 'API_KEY_EXPIRED', message: 'This API key has expired.' },
        });
        return;
      }
    }

    // Check scope authorization
    if (requiredScope && Array.isArray(matchedKey.scopes) && !matchedKey.scopes.includes('admin:*') && !matchedKey.scopes.includes(requiredScope)) {
      const responseTime = Date.now() - startMs;
      logApiUsage({
        api_key_id: matchedKey.id,
        client_id: matchedKey.client_id,
        api_app_name: matchedKey.name,
        endpoint: sanitizeEndpointForLog(req.originalUrl),
        method: req.method,
        status_code: 403,
        response_time_ms: responseTime,
        ip_address: clientIp,
        error_details: `Forbidden scope: requires ${requiredScope}`,
      });
      res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN_SCOPE', message: `This API key lacks the required scope: ${requiredScope}` },
      });
      return;
    }

    // Check IP allowlist
    if (Array.isArray(matchedKey.ip_allowlist) && matchedKey.ip_allowlist.length > 0) {
      const allowed = matchedKey.ip_allowlist.some((ipRule) => {
        const clean = ipRule.trim();
        if (!clean) return false;
        if (clean === '*') return true;
        if (clean.endsWith('*')) return clientIp.startsWith(clean.slice(0, -1));
        return clean === clientIp;
      });
      if (!allowed) {
        const responseTime = Date.now() - startMs;
        logApiUsage({
          api_key_id: matchedKey.id,
          client_id: matchedKey.client_id,
          api_app_name: matchedKey.name,
          endpoint: sanitizeEndpointForLog(req.originalUrl),
          method: req.method,
          status_code: 403,
          response_time_ms: responseTime,
          ip_address: clientIp,
          error_details: `IP address ${clientIp} not in allowlist`,
        });
        res.status(403).json({
          success: false,
          error: { code: 'IP_NOT_ALLOWED', message: `IP address ${clientIp} is not authorized for this API key.` },
        });
        return;
      }
    }

    // Rate Limiting (Requests Per Minute)
    const rpm = Number(matchedKey.rate_limit_rpm) || 60;
    const nowMs = Date.now();
    const windowKey = `key_${matchedKey.id}`;
    const windowData = rateLimitWindows.get(windowKey);

    if (!windowData || nowMs - windowData.windowStart > 60000) {
      rateLimitWindows.set(windowKey, { count: 1, windowStart: nowMs });
    } else {
      windowData.count++;
      if (windowData.count > rpm) {
        const responseTime = Date.now() - startMs;
        logApiUsage({
          api_key_id: matchedKey.id,
          client_id: matchedKey.client_id,
          api_app_name: matchedKey.name,
          endpoint: sanitizeEndpointForLog(req.originalUrl),
          method: req.method,
          status_code: 429,
          response_time_ms: responseTime,
          ip_address: clientIp,
          error_details: 'Rate limit exceeded (RPM)',
        });
        res.setHeader('Retry-After', '60');
        res.status(429).json({
          success: false,
          error: { code: 'RATE_LIMIT_EXCEEDED', message: `Rate limit of ${rpm} requests per minute exceeded. Please try again later.` },
        });
        return;
      }
    }

    // Attach verified client context to request
    (req as Request & { apiKeyContext?: ApiKeyRecord }).apiKeyContext = matchedKey;
    matchedKey.last_used_at = formatDateTimeSQL(getBangkokNow());

    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      const responseTime = Date.now() - startMs;
      logApiUsage({
        api_key_id: matchedKey.id,
        client_id: matchedKey.client_id,
        api_app_name: matchedKey.name,
        endpoint: sanitizeEndpointForLog(req.originalUrl),
        method: req.method,
        status_code: res.statusCode || 200,
        response_time_ms: responseTime,
        ip_address: clientIp,
      });
      return originalJson(body);
    };

    next();
  };
}
