// Keeps a copy of the app on the phone so it opens without internet.
'use strict';

const CACHE = 'tab-v24';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/store.js', 'js/lookup.js', 'js/scan.js', 'js/main.js', 'js/foods.js', 'js/meals.js', 'js/paste.js', 'js/goals.js', 'js/trends.js', 'js/week.js', 'js/reminder.js',
  'vendor/zxing/reader.js', 'vendor/zxing/zxing_reader.wasm',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tab-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Our own files: newest from the internet when possible, the saved copy otherwise.
// Food database requests are not touched.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(event.request, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    } catch {
      return (await cache.match(event.request, { ignoreSearch: true })) || Response.error();
    }
  })());
});
