const CORE = 'pv-core-1', AI = 'pv-ai-1';
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'js/app.js', 'js/fx.js', 'js/db.js', 'js/horde.js', 'js/worker.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-180.png'];
addEventListener('install', e => e.waitUntil(caches.open(CORE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CORE && k !== AI).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const ai = u.pathname.includes('/ai/');
  e.respondWith((async () => {
    const c = await caches.open(ai ? AI : CORE);
    const hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    if (hit) return hit;
    const r = await fetch(e.request);
    if (ai && r.ok) e.waitUntil(c.put(e.request, r.clone()).catch(() => { }));
    return r;
  })());
});
