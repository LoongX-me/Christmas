'use strict';
const CACHE = 'xmas-dream-offline-v7';
const hasSimd = (() => {
  try {
    return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]));
  } catch {
    return false;
  }
})();
const WASM_ASSETS = hasSimd
  ? ['./mediapipe/wasm/vision_wasm_internal.js', './mediapipe/wasm/vision_wasm_internal.wasm']
  : ['./mediapipe/wasm/vision_wasm_nosimd_internal.js', './mediapipe/wasm/vision_wasm_nosimd_internal.wasm'];

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './mediapipe/vision_bundle.mjs',
  ...WASM_ASSETS,
  './mediapipe/hand_landmarker.task'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const url of ASSETS) {
      try {
        await cache.add(new Request(url, { cache: 'reload' }));
      } catch (e) {
        console.warn('Precache skipped:', url, e);
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const client of clients) client.postMessage({ type: 'OFFLINE_READY' });
  })());
});

async function fetchWithTimeout(req, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(new Request(req, { cache: 'no-cache' }), { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isDoc = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/manifest.webmanifest');

  if (isDoc) {
    // Network-first with fast timeout: online gets latest immediately, offline/weak signal falls back to cache
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cacheKey = req.mode === 'navigate' ? './index.html' : req;
      try {
        const res = await fetchWithTimeout(req, 2500);
        if (res && res.ok) {
          cache.put(cacheKey, res.clone());
          return res;
        }
      } catch {}
      const cached = await cache.match(cacheKey, { ignoreSearch: true });
      if (cached) return cached;
      return (await cache.match('./index.html')) || new Response('Offline', { status: 503 });
    })());
    return;
  }

  // Cache-first for heavy static assets (MediaPipe WASM/model & icons)
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return new Response('Offline', { status: 503 });
    }
  })());
});
