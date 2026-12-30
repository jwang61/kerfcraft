/**
 * sw.js — Offline-capable Service Worker for KerfCraft PWA.
 * Uses Network-First with Cache Fallback so updates load immediately when online
 * or running serve.py locally, while still working 100% offline in the workshop.
 */

const CACHE_NAME = 'kerfcraft-v10';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/units.js',
  './js/optimizer-2d.js',
  './js/optimizer-1d.js',
  './js/assembly-math.js',
  './js/viewer-3d.js',
  './js/store.js',
  './js/diagrams.js',
  './js/build-planner.js',
  './js/planner-view.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        if (resp && resp.ok && resp.type === 'basic') {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
        }
        return resp;
      })
      .catch(() => caches.match(event.request))
  );
});
