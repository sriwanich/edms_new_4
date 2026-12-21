// Service Worker สำหรับ Web Push Notifications และระบบปฏิทินงาน สนง.ปภ.จ.ระยอง
const CACHE_NAME = 'dpmpry-schedule-v9';
const STATIC_ASSETS = [
  '/apple-touch-icon.png',
  '/images/icon-192x192.png',
  '/images/icon-512x512.png',
  '/images/icon-maskable-192x192.png',
  '/images/icon-72x72.png',
  '/images/logo.webp',
  '/offline.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => Promise.allSettled(STATIC_ASSETS.map((u) => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((cacheName) => {
            if (cacheName !== CACHE_NAME) {
              return caches.delete(cacheName);
            }
            return Promise.resolve(false);
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

// รับ Push Notification จากเซิร์ฟเวอร์ (VAPID Web Push)
self.addEventListener('push', (event) => {
  let notificationData = {
    title: 'การแจ้งเตือนวาระงาน สนง.ปภ.จ.ระยอง',
    body: 'มีการอัปเดตวาระงานหรือนัดหมายใหม่',
    icon: '/images/icon-192x192.png',
    badge: '/images/icon-72x72.png',
    vibrate: [200, 100, 200],
    tag: 'dpmpry-notification',
    requireInteraction: false,
    data: { url: '/' },
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      notificationData = {
        ...notificationData,
        ...parsed,
        data: {
          url: (parsed.data && parsed.data.url) || parsed.url || '/',
          ...(parsed.data || {}),
        },
      };
    } catch {
      notificationData.body = event.data.text() || notificationData.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(notificationData.title, {
      body: notificationData.body,
      icon: notificationData.icon,
      badge: notificationData.badge,
      vibrate: notificationData.vibrate,
      tag: notificationData.tag,
      requireInteraction: Boolean(notificationData.requireInteraction),
      data: notificationData.data,
    })
  );
});

// จัดการเมื่อคลิก Notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetPath = data.url || '/';
  const targetUrl = new URL(targetPath, self.location.origin).href;
  const eventId = data.eventId || null;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if (eventId) {
            client.postMessage({ type: 'OPEN_EVENT_ID', eventId, url: targetUrl });
          } else if ('navigate' in client && client.url !== targetUrl) {
            void client.navigate(targetUrl);
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

// Network-First สำหรับหน้าเว็บ / ข้าม API และ non-GET เสมอ
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/saraban/api/') || url.pathname.endsWith('.php')) {
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => {
        const offline = await caches.match('/offline.html');
        return offline || new Response('Offline', { status: 503 });
      })
    );
    return;
  }

  if (url.pathname === '/smart-update-client.js') {
    return;
  }

  // Static images/assets: stale-while-revalidate
  if (url.pathname.startsWith('/images/') || url.pathname.endsWith('.js') || url.pathname.endsWith('.mjs') || url.pathname.endsWith('.css')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});