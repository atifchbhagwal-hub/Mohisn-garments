self.DK_FILES=['./','./icon.svg','./manifest.json'];self.DK_OLD='mg-pos-';
// DARWAZA ka service worker v1.0 — sirf darwaze ki apni files + Google ki library yaad rakhta hai (internet na ho tab bhi app khule).
// Software (app) yahan nahi: woh gate.js dastakhat dekh kar khud rakhta hai.
const GATE = 'dk-gate-1', LIB = 'dk-lib', LIBU = 'https://www.gstatic.com/firebasejs/';
const FILES = self.DK_FILES || ['./', './gate.js', './conf.js', './gate.css', './icon.svg', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(GATE); await c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
  if (!self.DK_OLD) return;                            // purani app (v1.5.0) ka worker apni yaad se page deta hai: us mein naya darwaza rakh do → agli dafa kholte hi naya, khula bill nahi tootta
  const n = await c.match('./');
  for (const k of await caches.keys()) if (k.startsWith(self.DK_OLD)) { const o = await caches.open(k); for (const p of ['./', './index.html']) await o.put(p, n.clone()); }
})()));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== GATE && k !== LIB).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// 'skip-waiting' (purani app v1.5.0 ka lafz) jaan kar nahi suna: woh usi pal reload bhi karti hai aur Chrome beech mein phans jata hai. Naya safha khul kar khud 'dk-take' kehta hai.
self.addEventListener('message', e => { if (e.data === 'dk-take') e.waitUntil(self.skipWaiting()); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  if (r.url.startsWith(LIBU)) {                       // library ka har version pakka hota hai: yaad se
    e.respondWith(caches.open(LIB).then(async c => (await c.match(r.url)) || fetch(r).then(x => { if (x.ok) c.put(r.url, x.clone()); return x; })));
    return;
  }
  if (u.origin !== location.origin) return;
  if (!self.DK_FILES && u.pathname === '/m.webmanifest') {      // har dukaan ka apna icon: naam + apna link (internet ki zaroorat nahi)
    const q = u.searchParams, id = (q.get('s') || '').replace(/[^a-z0-9-]/g, ''), n = (q.get('n') || 'Dukaan').slice(0, 45);
    const ic = (src, sizes, type) => ({ src, sizes, type, purpose: 'any maskable' });
    e.respondWith(new Response(JSON.stringify({ id: '/' + id, name: n, short_name: n.length > 14 ? n.split(' ')[0].slice(0, 14) : n, start_url: '/' + id, scope: '/', display: 'standalone', background_color: '#f2f5fa', theme_color: '#0f2a55',
      icons: [ic('/icon-192.png', '192x192', 'image/png'), ic('/icon-512.png', '512x512', 'image/png'), ic('/icon.svg', 'any', 'image/svg+xml')] }), { headers: { 'Content-Type': 'application/manifest+json' } }));
    return;
  }
  const nav = r.mode === 'navigate', key = nav ? './' : r;
  if (!nav && !FILES.some(f => new URL(f, location.href).pathname === u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(GATE), hit = await c.match(key, { ignoreSearch: true });
    const net = fetch(r.url, { cache: 'no-cache', credentials: 'same-origin' }).then(x => { if (x.ok && !x.redirected) c.put(key, x.clone()); return x; });
    if (!hit) return net;
    return Promise.race([net.catch(() => hit), new Promise(res => setTimeout(() => res(hit), 3000))]);
  })());
});
