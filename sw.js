const CACHE_NAME = 'lexilab-v3.5.2';
const AUDIO_CACHE = 'lexilab-audio-v2';
const FONTS_CACHE = 'lexilab-fonts-v1';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './data/vocab-data.js',
  './data/distractors.js',
  './js/store.js',
  './js/speech.js',
  './js/docx-importer.js',
  './js/utils.js',
  './js/modes.js',
  './js/lesson.js',
  './js/updater.js',
  './js/app.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(ASSETS.map((u) => cache.add(new Request(u, { cache: 'reload' }))))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== AUDIO_CACHE && k !== FONTS_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

async function buildAudioResponse(fullRes, rangeHeader) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) {
    return fullRes;
  }
  const buf = await fullRes.arrayBuffer();
  const total = buf.byteLength;
  const spec = rangeHeader.slice(6).split(',')[0].trim();
  const parts = spec.split('-', 2);
  let start = 0;
  let end = total - 1;

  if (parts[0] === '') {
    const suffix = parseInt(parts[1], 10);
    if (Number.isNaN(suffix) || suffix <= 0) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
    }
    start = Math.max(0, total - suffix);
  } else {
    start = parseInt(parts[0], 10);
    if (parts[1] !== undefined && parts[1] !== '') {
      end = parseInt(parts[1], 10);
    }
  }

  if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= total || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }
  end = Math.min(end, total - 1);
  const sliced = buf.slice(start, end + 1);
  return new Response(sliced, {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': fullRes.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(sliced.byteLength),
      'Accept-Ranges': 'bytes'
    }
  });
}

async function handleAudioRequest(req, url) {
  const cleanUrl = url.origin + url.pathname;
  const rangeHeader = req.headers.get('range') || req.headers.get('Range');
  const cache = await caches.open(AUDIO_CACHE);
  const cached = await cache.match(cleanUrl);
  if (cached) {
    return buildAudioResponse(cached.clone(), rangeHeader);
  }
  const netRes = await fetch(new Request(cleanUrl));
  if (netRes && netRes.status === 200) {
    await cache.put(cleanUrl, netRes.clone());
  }
  return buildAudioResponse(netRes, rangeHeader);
}

async function handleFontsRequest(req) {
  const cache = await caches.open(FONTS_CACHE);
  const cached = await cache.match(req);
  const fetchPromise = fetch(req)
    .then((res) => {
      if (res && (res.ok || res.type === 'opaque')) {
        cache.put(req, res.clone());
      }
      return res;
    })
    .catch(() => null);

  if (cached) return cached;
  const res = await fetchPromise;
  return res || Response.error();
}

async function handleShellRequest(req) {
  const cache = await caches.open(CACHE_NAME);
  const networkPromise = fetch(req).then((res) => {
    if (res && res.status === 200) {
      cache.put(req, res.clone());
    }
    return res;
  });

  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('sw-timeout')), 2500);
  });

  try {
    return await Promise.race([networkPromise, timeoutPromise]);
  } catch (_) {
    // Allow slow network response to still refresh cache in the background
    networkPromise.catch(() => {});
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    if (req.mode === 'navigate') {
      const fallback = await cache.match('./index.html');
      if (fallback) return fallback;
    }
    throw new Error('Offline and not cached');
  }
}

// Cache-first + Range-safe for studio MP3s, SWR for fonts, Network-first (2.5s timeout) for app shell
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(handleFontsRequest(req));
    return;
  }

  if (url.origin !== self.location.origin) return;

  if (url.pathname.endsWith('/ota-manifest.json') || url.pathname.endsWith('/apk-latest.json')) {
    return;
  }

  if (url.pathname.includes('/audio/')) {
    event.respondWith(handleAudioRequest(req, url));
    return;
  }

  event.respondWith(handleShellRequest(req));
});
