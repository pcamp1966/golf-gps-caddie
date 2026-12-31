const V = 'caddie-v27';
const CORE = ['./', 'index.html', 'style.css', 'app.js', 'sg.js', 'store.js', 'supabase.js', 'config.js', 'courses.json', 'manifest.webmanifest', 'icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(CORE.map(x => new Request(x, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))); self.clients.claim(); });
// Network first (fresh code when online), cache fallback. A weak signal counts as no signal after 3 s, so the app still opens on course.
let weakUntil = 0;
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  // Wind must be current or missing, never an old cached reading.
  if (e.request.method !== 'GET' || u.hostname.endsWith('supabase.co') || u.hostname === 'api.open-meteo.com') return;
  const net = fetch(u.origin === location.origin ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request)
    .then(async r => { weakUntil = 0; if (r.ok) { const c = r.clone(), x = await caches.open(V); await x.put(e.request, c); } return r; });
  e.waitUntil(net.catch(() => {}));
  e.respondWith((async () => {
    const hit = await caches.match(e.request, { ignoreSearch: u.origin === location.origin });
    if (!hit) return net;
    if (Date.now() < weakUntil) return hit;
    return new Promise(ok => {
      const slow = setTimeout(() => { weakUntil = Date.now() + 30e3; ok(hit); }, 3000);
      net.then(ok, () => ok(hit)).finally(() => clearTimeout(slow));
    });
  })());
});
