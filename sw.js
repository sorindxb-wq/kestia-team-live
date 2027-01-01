// Kestia Team — Native Web Push & Offline App-Shell Service Worker (/kestia-team-live/sw.js)
const BASE_PATH = new URL('./', self.location.href).pathname;
const DEFAULT_URL = new URL('./', self.location.href).href;
const DEFAULT_ICON = BASE_PATH + 'icon-192.png';
const DEFAULT_BADGE = BASE_PATH + 'badge-96.png';
const SHELL_CACHE = 'kestia-shell-v2';

const SHELL_ASSETS = [
  BASE_PATH,
  BASE_PATH + 'index.html',
  BASE_PATH + 'styles.css',
  BASE_PATH + 'app.js',
  BASE_PATH + 'shopping.js',
  BASE_PATH + 'push.js',
  BASE_PATH + 'manifest.json',
  BASE_PATH + 'icon-192.png',
  BASE_PATH + 'badge-96.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first for Kestia static app shell so online users always get latest code,
// and offline shoppers in markets can still open the PWA and check off shopping items.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(BASE_PATH)) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match(BASE_PATH + 'index.html') : undefined)))
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (_) {
      try {
        data = { body: event.data.text() };
      } catch (__) {
        data = {};
      }
    }
  }

  const title = (typeof data.title === 'string' && data.title.trim()) ? data.title.trim() : 'Kestia Team';
  const body = (typeof data.body === 'string') ? data.body : 'New team update';
  const url = (typeof data.url === 'string' && data.url.startsWith('https://')) ? data.url : DEFAULT_URL;
  const tag = (typeof data.tag === 'string' && data.tag.trim()) ? data.tag.trim() : 'kestia-update';

  const options = {
    body,
    icon: data.icon || DEFAULT_ICON,
    badge: data.badge || DEFAULT_BADGE,
    tag,
    renotify: true,
    vibrate: [180, 80, 180],
    timestamp: typeof data.ts === 'number' ? data.ts : Date.now(),
    data: { url }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification && event.notification.data && event.notification.data.url)
    ? event.notification.data.url
    : DEFAULT_URL;

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      if (client.url && client.url.includes(BASE_PATH)) {
        try {
          if ('focus' in client) await client.focus();
          client.postMessage({ type: 'KESTIA_OPEN_URL', url: targetUrl });
          if ('navigate' in client && targetUrl !== client.url) {
            await client.navigate(targetUrl).catch(() => {});
          }
          return;
        } catch (_) {}
      }
    }
    if (self.clients.openWindow) {
      return self.clients.openWindow(targetUrl);
    }
  })());
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const appKey = event.oldSubscription && event.oldSubscription.options
        ? event.oldSubscription.options.applicationServerKey
        : null;
      if (appKey) {
        await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appKey
        });
      }
      const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      windowClients.forEach((c) => c.postMessage({ type: 'KESTIA_SUBSCRIPTION_CHANGED' }));
    } catch (err) {
      console.warn('pushsubscriptionchange resubscribe failed:', err);
    }
  })());
});
