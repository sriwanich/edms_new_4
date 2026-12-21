/**
 * Routes all Saraban EDMS client requests (/api/*, /verify, /qr/*) through the
 * isolated /saraban sub-app prefix so Schedule routes at /api/* never collide.
 */

const SARABAN_BASE = '/saraban';

function rewriteSarabanUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;

  const trimmed = rawUrl.trim();
  if (!trimmed || /^(data|blob|mailto|tel|javascript):/i.test(trimmed)) {
    return rawUrl;
  }

  // Already prefixed
  if (trimmed.startsWith(`${SARABAN_BASE}/api/`) || trimmed === `${SARABAN_BASE}/api`) {
    return rawUrl;
  }

  // Relative /api/... path
  if (trimmed.startsWith('/api/') || trimmed === '/api' || trimmed.startsWith('/api?')) {
    return `${SARABAN_BASE}${trimmed}`;
  }

  // Same-origin absolute URL targeting /api/...
  try {
    if (typeof window !== 'undefined' && /^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      if (parsed.origin === window.location.origin) {
        if (parsed.pathname.startsWith('/api/') || parsed.pathname === '/api') {
          parsed.pathname = `${SARABAN_BASE}${parsed.pathname}`;
          return parsed.toString();
        }
      }
    }
  } catch {
    // Ignore malformed URLs
  }

  return rawUrl;
}

function safeOverrideProperty(target: any, prop: string, value: any): boolean {
  if (!target) return false;
  try {
    const desc = Object.getOwnPropertyDescriptor(target, prop);
    if (!desc || desc.writable || desc.set) {
      target[prop] = value;
      return true;
    }
    if (desc.configurable) {
      Object.defineProperty(target, prop, {
        value,
        writable: true,
        configurable: true,
        enumerable: desc.enumerable ?? true,
      });
      return true;
    }
  } catch {
    // Retry via defineProperty directly if assignment threw (e.g. getter on prototype)
  }
  try {
    Object.defineProperty(target, prop, {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
    return true;
  } catch {
    return false;
  }
}

function xhrFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    try {
      const req = typeof Request !== 'undefined' && input instanceof Request ? input : null;
      const url = typeof input === 'string'
        ? input
        : typeof URL !== 'undefined' && input instanceof URL
          ? input.toString()
          : req
            ? req.url
            : String(input || '');
      const method = String(init?.method || req?.method || 'GET').toUpperCase();
      const signal = init?.signal || req?.signal;
      if (signal?.aborted) {
        const abortErr = typeof DOMException !== 'undefined'
          ? new DOMException('The operation was aborted.', 'AbortError')
          : Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
        reject(abortErr);
        return;
      }

      const xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
      xhr.responseType = 'arraybuffer';

      const creds = init?.credentials || req?.credentials || 'include';
      xhr.withCredentials = creds === 'include' || creds === 'same-origin';

      const headers = new Headers(init?.headers || (req ? req.headers : undefined));
      headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (lower === 'host' || lower === 'content-length' || lower === 'connection' || lower === 'user-agent') {
          return;
        }
        try {
          xhr.setRequestHeader(key, value);
        } catch {
          // Ignore forbidden browser headers
        }
      });

      const onAbort = () => {
        try {
          xhr.abort();
        } catch {}
        const abortErr = typeof DOMException !== 'undefined'
          ? new DOMException('The operation was aborted.', 'AbortError')
          : Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
        reject(abortErr);
      };

      const cleanup = () => {
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
      };

      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      xhr.onload = () => {
        cleanup();
        try {
          const respHeaders = new Headers();
          const rawHeaders = xhr.getAllResponseHeaders() || '';
          for (const line of rawHeaders.split(/\r?\n/)) {
            const idx = line.indexOf(':');
            if (idx > 0) {
              const name = line.slice(0, idx).trim();
              const val = line.slice(idx + 1).trim();
              if (name) {
                try {
                  respHeaders.append(name, val);
                } catch {}
              }
            }
          }
          const status = xhr.status || 200;
          const isNullBodyStatus = status === 101 || status === 103 || status === 204 || status === 205 || status === 304;
          const respBody = isNullBodyStatus ? null : (xhr.response ?? null);
          resolve(
            new Response(respBody, {
              status,
              statusText: xhr.statusText || '',
              headers: respHeaders,
            })
          );
        } catch (err) {
          reject(err);
        }
      };

      xhr.onerror = () => {
        cleanup();
        reject(new TypeError('Failed to fetch'));
      };

      xhr.ontimeout = () => {
        cleanup();
        reject(new Error('การเชื่อมต่อเซิร์ฟเวอร์ใช้เวลานานเกินกำหนด (Timeout) กรุณาลองใหม่อีกครั้ง'));
      };

      const body = init?.body ?? null;
      xhr.send(body as any);
    } catch (err) {
      reject(err);
    }
  });
}

let activePatchedFetch: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | null = null;

export function sarabanFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!activePatchedFetch && typeof window !== 'undefined') {
    installSarabanApiShim();
  }
  if (activePatchedFetch) {
    return activePatchedFetch(input, init);
  }
  return xhrFetch(input, init);
}

export function installSarabanApiShim(): void {
  if (typeof window === 'undefined') return;
  const w = window as any;
  if (w.__sarabanApiShimInstalled) return;
  w.__sarabanApiShimInstalled = true;

  const getScheduleSessionId = (): string => {
    const bootSid = typeof w.__SARABAN_SSO_BOOTSTRAP__?.sid === 'string'
      ? w.__SARABAN_SSO_BOOTSTRAP__.sid.trim()
      : '';
    if (bootSid) return bootSid;
    try {
      return (sessionStorage.getItem('dpmpry_sid') || '').trim();
    } catch {
      return '';
    }
  };

  // Persist server-bootstrapped session id into iframe sessionStorage for reloads
  const initialSid = getScheduleSessionId();
  if (initialSid) {
    try {
      sessionStorage.setItem('dpmpry_sid', initialSid);
    } catch {
      // ignore storage errors in hardened iframes
    }
  }

  const isSameOriginSarabanApi = (url: string): boolean => {
    if (!url) return false;
    if (url.startsWith(`${SARABAN_BASE}/api`) || url.startsWith('/api')) return true;
    try {
      const parsed = new URL(url, window.location.origin);
      return parsed.origin === window.location.origin && parsed.pathname.startsWith(`${SARABAN_BASE}/api`);
    } catch {
      return false;
    }
  };

  const getScheduleToken = (): string => {
    try {
      return (
        localStorage.getItem('edms_auth_token') ||
        sessionStorage.getItem('edms_session_token') ||
        sessionStorage.getItem('edms_auth_token') ||
        ''
      ).trim();
    } catch {
      return '';
    }
  };

  const getApiTimeoutMs = (url: string): number => {
    const lower = url.toLowerCase();
    if (lower.includes('/api/events')) return 0;
    if (
      lower.includes('/api/ai') ||
      lower.includes('/api/upload') ||
      lower.includes('/api/restore') ||
      lower.includes('/api/backup') ||
      lower.includes('/api/automated-backups') ||
      lower.includes('/api/smart-update') ||
      lower.includes('/api/export') ||
      lower.includes('/api/deduplication')
    ) {
      return 120000;
    }
    return 25000;
  };

  // Prefer native fetch captured in <head> before external iframe proxies lock window.fetch;
  // fall back to XHR if window.fetch was locked with a non-configurable getter.
  const winFetchDesc = Object.getOwnPropertyDescriptor(window, 'fetch');
  const isWindowFetchLocked = Boolean(winFetchDesc && winFetchDesc.get && !winFetchDesc.configurable);
  const capturedNativeFetch = typeof w.__sarabanNativeFetch === 'function'
    ? (w.__sarabanNativeFetch as typeof window.fetch)
    : (!isWindowFetchLocked && typeof window.fetch === 'function' ? window.fetch.bind(window) : null);

  const transportFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (capturedNativeFetch) {
      return capturedNativeFetch(input, init);
    }
    return xhrFetch(input, init);
  };

  // 1. Build patchedFetch & expose via globalThis.__sarabanFetch + window.fetch (when configurable)
  const patchedFetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    let nextInput: RequestInfo | URL = input;
    let targetUrl = '';
    const isRequestObj = typeof Request !== 'undefined' && input instanceof Request;
    if (typeof input === 'string') {
      targetUrl = rewriteSarabanUrl(input);
      nextInput = targetUrl;
    } else if (typeof URL !== 'undefined' && input instanceof URL) {
      targetUrl = rewriteSarabanUrl(input.toString());
      nextInput = targetUrl;
    } else if (isRequestObj) {
      targetUrl = rewriteSarabanUrl((input as Request).url);
      if (targetUrl !== (input as Request).url) {
        nextInput = new Request(targetUrl, input as Request);
      }
    }

    if (isSameOriginSarabanApi(targetUrl)) {
      const sid = getScheduleSessionId();
      const token = getScheduleToken();
      const nextInit: RequestInit = init ? { ...init } : {};
      if (!nextInit.credentials) {
        nextInit.credentials = 'include';
      }

      const headers = new Headers(
        (init && init.headers) ||
        (nextInput && typeof nextInput === 'object' && 'headers' in nextInput ? (nextInput as Request).headers : undefined)
      );
      if (sid && !headers.has('X-Session-Id')) {
        headers.set('X-Session-Id', sid);
      }
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (!headers.has('X-Requested-With')) {
        headers.set('X-Requested-With', 'XMLHttpRequest');
      }

      // Tunnel PUT/DELETE/PATCH via POST + X-HTTP-Method-Override so reverse proxies / WAFs never drop or tarpit them
      const effectiveMethod = String(
        nextInit.method || (isRequestObj ? (input as Request).method : 'GET')
      ).toUpperCase();
      if (!isRequestObj && (effectiveMethod === 'PUT' || effectiveMethod === 'DELETE' || effectiveMethod === 'PATCH')) {
        nextInit.method = 'POST';
        headers.set('X-HTTP-Method-Override', effectiveMethod);
      }

      nextInit.headers = headers;

      const timeoutMs = getApiTimeoutMs(targetUrl);
      if (timeoutMs > 0 && !nextInit.signal && typeof AbortController === 'function') {
        const controller = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          try {
            controller.abort();
          } catch {
            // ignore abort error
          }
        }, timeoutMs);
        nextInit.signal = controller.signal;

        return transportFetch(nextInput, nextInit).then(
          (res) => {
            clearTimeout(timer);
            return res;
          },
          (err) => {
            clearTimeout(timer);
            if (timedOut) {
              throw new Error('การเชื่อมต่อเซิร์ฟเวอร์ใช้เวลานานเกินกำหนด (Timeout) กรุณาลองใหม่อีกครั้ง');
            }
            throw err;
          }
        );
      }

      return transportFetch(nextInput, nextInit);
    }

    return transportFetch(nextInput, init);
  };

  activePatchedFetch = patchedFetch;
  safeOverrideProperty(w, '__sarabanFetch', patchedFetch);
  if (!isWindowFetchLocked) {
    const applied = safeOverrideProperty(window, 'fetch', patchedFetch);
    if (!applied && typeof Window !== 'undefined' && Window.prototype) {
      safeOverrideProperty(Window.prototype, 'fetch', patchedFetch);
    }
  }

  // 2. Patch XMLHttpRequest.prototype.open & send (used by upload progress bars, etc.)
  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype?.open) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    safeOverrideProperty(XMLHttpRequest.prototype, 'open', function (
      this: XMLHttpRequest & { __sarabanIsApi?: boolean },
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null
    ) {
      const nextUrl = rewriteSarabanUrl(typeof url === 'string' ? url : url.toString());
      this.__sarabanIsApi = isSameOriginSarabanApi(nextUrl);
      return origOpen.call(this, method, nextUrl, async ?? true, username ?? null, password ?? null);
    });
    if (origSend) {
      safeOverrideProperty(XMLHttpRequest.prototype, 'send', function (
        this: XMLHttpRequest & { __sarabanIsApi?: boolean },
        body?: Document | XMLHttpRequestBodyInit | null
      ) {
        if (this.__sarabanIsApi) {
          const sid = getScheduleSessionId();
          if (sid) {
            try {
              this.setRequestHeader('X-Session-Id', sid);
            } catch {
              // ignore if already sent or disallowed
            }
          }
        }
        return origSend.call(this, body ?? null);
      });
    }
  }

  // 3. Patch EventSource safely (SSE live sync at /saraban/api/events)
  if (typeof window.EventSource === 'function') {
    const OrigEventSource = window.EventSource;
    const PatchedEventSource = function (url: string | URL, eventSourceInitDict?: EventSourceInit) {
      const nextUrl = rewriteSarabanUrl(typeof url === 'string' ? url : url.toString());
      return new OrigEventSource(nextUrl, eventSourceInitDict);
    } as unknown as typeof EventSource;
    PatchedEventSource.prototype = OrigEventSource.prototype;
    (PatchedEventSource as any).CONNECTING = OrigEventSource.CONNECTING;
    (PatchedEventSource as any).OPEN = OrigEventSource.OPEN;
    (PatchedEventSource as any).CLOSED = OrigEventSource.CLOSED;
    safeOverrideProperty(window, 'EventSource', PatchedEventSource);
  }

  // 4. Patch navigator.sendBeacon safely (used for logout/presence beacons)
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const origBeacon = navigator.sendBeacon.bind(navigator);
    const patchedBeacon = function (url: string | URL, data?: BodyInit | null): boolean {
      const nextUrl = rewriteSarabanUrl(typeof url === 'string' ? url : url.toString());
      return origBeacon(nextUrl, data);
    };
    const applied = safeOverrideProperty(navigator, 'sendBeacon', patchedBeacon);
    if (!applied && typeof Navigator !== 'undefined' && Navigator.prototype) {
      safeOverrideProperty(Navigator.prototype, 'sendBeacon', patchedBeacon);
    }
  }

  // 5. Rewrite dynamically assigned <img src="/api/..."> or <a href="/api/..."> inside Saraban
  const rewriteElUrl = (el: Element, attr: 'src' | 'href') => {
    const val = el.getAttribute(attr);
    if (!val) return;
    if (val.startsWith('/api/') || val === '/api') {
      el.setAttribute(attr, `${SARABAN_BASE}${val}`);
    }
  };
  const scanNode = (node: Node) => {
    if (!(node instanceof Element)) return;
    if (node.tagName === 'IMG' || node.tagName === 'IFRAME' || node.tagName === 'EMBED' || node.tagName === 'OBJECT') {
      rewriteElUrl(node, 'src');
    }
    if (node.tagName === 'A') {
      rewriteElUrl(node, 'href');
    }
    node.querySelectorAll?.('img[src^="/api/"], iframe[src^="/api/"], a[href^="/api/"], embed[src^="/api/"]').forEach((child) => {
      if (child.tagName === 'A') rewriteElUrl(child, 'href');
      else rewriteElUrl(child, 'src');
    });
  };
  if (typeof MutationObserver === 'function' && document.documentElement) {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.target instanceof Element) {
          if (m.attributeName === 'src') rewriteElUrl(m.target, 'src');
          if (m.attributeName === 'href') rewriteElUrl(m.target, 'href');
        } else if (m.type === 'childList') {
          m.addedNodes.forEach(scanNode);
        }
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'href'],
    });
  }
}

export function normalizeSarabanRelativeUrl(rawUrl: string): string {
  return rewriteSarabanUrl(rawUrl);
}
