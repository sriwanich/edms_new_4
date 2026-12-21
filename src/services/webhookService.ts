import crypto from 'crypto';
import net from 'net';
import { store } from '../db/store.ts';
import { getBangkokNow, formatDateTimeSQL } from '../utils/thai.ts';
import { ApiWebhookRecord, ApiWebhookLogRecord } from './apiManagementService.ts';

function isPrivateOrLoopbackIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean.startsWith('::ffff:')) {
    return isPrivateOrLoopbackIp(clean.slice(7));
  }
  const kind = net.isIP(clean);
  if (kind === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (kind === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true;
    }
    return false;
  }
  return false;
}

export function isSafeWebhookUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal'
    ) {
      return false;
    }
    if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function triggerWebhooks(eventType: string, payloadObj: Record<string, unknown>) {
  try {
    const storeData = store.getData() as unknown as Record<string, unknown>;
    const webhooks = (storeData.api_webhooks || []) as ApiWebhookRecord[];
    const activeHooks = webhooks.filter((w) => w.is_active && Array.isArray(w.events) && (w.events.includes(eventType) || w.events.includes('*')));

    if (activeHooks.length === 0) return;

    if (!Array.isArray(storeData.api_webhook_logs)) {
      storeData.api_webhook_logs = [];
    }
    const logs = storeData.api_webhook_logs as ApiWebhookLogRecord[];

    const payloadString = JSON.stringify({
      event: eventType,
      timestamp: new Date().toISOString(),
      data: payloadObj,
    });

    for (const hook of activeHooks) {
      const signature = crypto.createHmac('sha256', hook.secret || 'dpm_webhook_secret').update(payloadString).digest('hex');

      let statusCode = 0;
      let responseBody = '';
      let success = false;
      const startMs = Date.now();
      let attempt = 1;
      const maxRetries = Number(hook.retry_count) || 3;

      if (!isSafeWebhookUrl(hook.url)) {
        const blockedLog: ApiWebhookLogRecord = {
          id: (logs.length > 0 ? Math.max(...logs.map((l) => Number(l.id) || 0)) : 0) + 1,
          webhook_id: hook.id,
          event_type: eventType,
          payload: payloadString.slice(0, 4000),
          status_code: 0,
          response_body: 'Blocked unsafe or private webhook destination URL',
          duration_ms: 0,
          success: false,
          attempt: 1,
          created_at: formatDateTimeSQL(getBangkokNow()),
        };
        logs.unshift(blockedLog);
        if (logs.length > 1000) logs.length = 1000;
        store.syncApiWebhookLogWrite(blockedLog);
        continue;
      }

      while (attempt <= maxRetries && !success) {
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 8000);
          const response = await fetch(hook.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-DPM-Event': eventType,
              'X-DPM-Signature': `sha256=${signature}`,
            },
            body: payloadString,
            signal: controller.signal,
          });
          clearTimeout(timeout);
          statusCode = response.status;
          responseBody = await response.text().catch(() => '');
          if (response.ok) {
            success = true;
          }
        } catch (err) {
          responseBody = err instanceof Error ? err.message : String(err);
        }
        if (!success) {
          attempt++;
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }

      const duration = Date.now() - startMs;
      const newLog: ApiWebhookLogRecord = {
        id: (logs.length > 0 ? Math.max(...logs.map((l) => Number(l.id) || 0)) : 0) + 1,
        webhook_id: hook.id,
        event_type: eventType,
        payload: payloadString.slice(0, 4000),
        status_code: statusCode,
        response_body: responseBody.slice(0, 1000),
        duration_ms: duration,
        success,
        attempt: Math.min(attempt, maxRetries),
        created_at: formatDateTimeSQL(getBangkokNow()),
      };
      logs.unshift(newLog);
      if (logs.length > 1000) {
        logs.length = 1000;
      }
      store.syncApiWebhookLogWrite(newLog);
    }
    store.flushPendingSave();
  } catch (err) {
    console.warn('[Webhook Worker] Delivery error:', err);
  }
}
