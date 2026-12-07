// Service worker: salva i file dell'app per l'uso offline.
// Strategia "stale-while-revalidate": risponde subito dalla cache e aggiorna in background.
// Dopo aver modificato i file dell'app, incrementa CACHE per forzare l'aggiornamento.
const CACHE = 'spese-viaggio-v2';
const FILES = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'firebase-config.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'vendor/jspdf.umd.min.js',
  'vendor/jspdf.plugin.autotable.min.js',
];

// Ogni file viene salvato a parte: se uno manca (per esempio una cartella non caricata su GitHub)
// gli altri vengono comunque salvati e l'app funziona lo stesso.
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all(FILES.map((f) => c.add(f).catch((err) => console.warn('SW: file non salvato', f, err)))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Firebase, cambi e login non passano dalla cache
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const fresh = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    })
  );
});
