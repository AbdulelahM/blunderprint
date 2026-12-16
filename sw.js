// Copyright (c) 2026 Abdulelah Maslamani. All rights reserved. Proprietary, part of Kish.
// No permission to copy, rebuild, port or re-implement this code, by hand or with AI tools. See LICENSE and AI_NOTICE.md.
// Kish service worker: keeps the app's files on the device so it opens offline.
// VERSION changes on every build, which is how a new version gets noticed.
const VERSION = 'c788a3beb642';
const CACHE = 'bp-' + VERSION;
const FONT_CACHE = 'bp-fonts';
// The human-style bots (Maia-3, ~27 MB) live in their own cache so app updates don't download them again.
// The folder name carries the version: a new model ships as maia2/, and the old cache is then dropped.
const MAIA_DIR = '/maia1/', MAIA_CACHE = 'bp-maia1';
// Puzzle packs, one file per theme, kept once fetched. New packs ship as pz2/.
const PZ_DIR = '/pz1/', PZ_CACHE = 'bp-pz1';
const CORE = [
  './', './index.html', './app.js', './core.js', './sync.js', './chess.js', './pieces.js', './recog.js', './recog-templates.js', './openings.js', './motifs.js',
  './fonts/nunito-latin.woff2', './fonts/nunito-latin-ext.woff2',
  './stockfish-19-lite-single.js', './stockfish-19-lite-single.wasm',
  './sounds/wood/move.mp3', './sounds/wood/move-opp.mp3', './sounds/wood/capture.mp3', './sounds/wood/castle.mp3', './sounds/wood/check.mp3', './sounds/wood/promote.mp3', './sounds/wood/premove.mp3', './sounds/wood/illegal.mp3', './sounds/wood/start.mp3', './sounds/wood/end.mp3', './sounds/wood/lowtime.mp3', './sounds/soft/move.mp3', './sounds/soft/move-opp.mp3', './sounds/soft/capture.mp3', './sounds/soft/castle.mp3', './sounds/soft/check.mp3', './sounds/soft/promote.mp3', './sounds/soft/premove.mp3', './sounds/soft/illegal.mp3', './sounds/soft/start.mp3', './sounds/soft/end.mp3', './sounds/soft/lowtime.mp3', './sounds/click/move.mp3', './sounds/click/move-opp.mp3', './sounds/click/capture.mp3', './sounds/click/castle.mp3', './sounds/click/check.mp3', './sounds/click/promote.mp3', './sounds/click/premove.mp3', './sounds/click/illegal.mp3', './sounds/click/start.mp3', './sounds/click/end.mp3', './sounds/click/lowtime.mp3', 
  './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
];
const LAZY = ['./stockfish-19-asm.js'];   // slow fallback engine: cached the first time it is used

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))));
  // No skipWaiting here: the page shows an update bar and the user decides when to switch.
});

self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('bp-') && k !== CACHE && k !== FONT_CACHE && k !== MAIA_CACHE && k !== PZ_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Fonts: use the saved copy, refresh it in the background.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONT_CACHE).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;          // Lichess, Chess.com: always the network
  if (url.pathname.includes(MAIA_DIR) || url.pathname.includes(PZ_DIR)) {
    e.respondWith(caches.open(url.pathname.includes(PZ_DIR) ? PZ_CACHE : MAIA_CACHE).then(async c => {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok) c.put(req, r.clone());
      return r;
    }));
    return;
  }
  // App files: saved copy first, so it opens instantly and offline.
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await c.match('./index.html') : null);
    if (hit) return hit;
    try {
      const r = await fetch(req);
      if (r.ok && LAZY.some(p => url.pathname.endsWith(p.slice(1)))) c.put(req, r.clone());
      return r;
    } catch (err) {
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});
