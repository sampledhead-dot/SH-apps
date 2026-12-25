/* SampledHead Portal · service worker v12
   Solo guarda en caché los archivos del propio portal. Las demás apps (y la lectura en
   directo de sus iconos) pasan siempre directas a la red, sin tocarlas. */
const C = 'sampledhead-portal-v26.12.101';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'sh-cloud.js', 'logo.png', 'manifest.webmanifest',
  'eye-white.png', 'eye-pupil.png', 'eye-lid.png', 'icon-192.png', 'icon-512.png',
  'icons/sampledhead-app.png', 'icons/crazyhead.png', 'icons/editor.png', 'icons/spb.png',
  'icons/poppads.png', 'icons/chuleta-beat.png', 'icons/tuner.png', 'icons/tonopad.png', 'icons/fuzzhead.png', 'icons/tapehead.png', 'icons/pockethead.png', 'icons/splive.png', 'icons/mpchead.png', 'icons/scratchhead.png', 'icons/boomhead.png', 'icons/pumphead.png', 'icons/basshead.png', 'icons/darkhead.png'];
const SHELL = new Set(FILES.map(f => new URL(f, self.registration.scope).href));

self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.indexOf('sampledhead-portal-') === 0 && k !== C).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url); u.search = ''; u.hash = '';
  if (!SHELL.has(u.href)) return;                 // no es del portal: red directa
  // 26.12.43: primero la red (así una versión nueva se ve al momento); sin red o si tarda más de 4 s, la copia guardada
  e.respondWith(caches.match(u.href).then(hit => {
    const net = fetch(r, { cache: 'no-cache' }).then(res => {
      if (res && res.ok) { const cp = res.clone(); caches.open(C).then(c => c.put(u.href, cp)); }
      return res;
    });
    if (!hit) return net;
    return Promise.race([net.catch(() => hit), new Promise(ok => setTimeout(() => ok(hit), 4000))]);
  }));
});
