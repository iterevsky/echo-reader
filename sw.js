/* ЭХО: Service Worker. BUILD_ID меняется при выпуске обновления оболочки. */
const BUILD_ID = 'echo-shell-editor-20261227T221610Z-027700b7';
const SHELL_CACHE = `echo-shell-${BUILD_ID}-${encodeURIComponent(new URL(self.registration.scope).pathname)}`;
const META_CACHE = 'echo-meta-v1';
const BOOTSTRAP_CACHE = 'echo-content-bootstrap-v1';
const CONTENT_CACHE_PREFIX = 'echo-content-';

const scopeUrl = self.registration.scope;
const activeMarkerUrl = new URL('__echo__/active-content.json', scopeUrl).href;
const coreFiles = [
  'index.html',
  'manifest.webmanifest',
  'styles/install.css',
  'scripts/core/install.js',
  'assets/icons/favicon-v6.svg',
  'assets/icons/icon-v6-192.png',
  'assets/icons/icon-v6-512.png',
  'assets/icons/icon-v6-maskable-512.png',
  'assets/icons/icon-v6-maskable-192.png',
  'assets/icons/apple-touch-v6.png',
  'styles/base.css',
  'styles/splash-v2.css',
  'styles/contents.css',
  'styles/reader.css',
  'styles/settings.css',
  'styles/info.css',
  'scripts/screens/info.js',
  'scripts/screens/archive.js',
  'styles/archive.css',
  'assets/illustrations/moryatnik-poster.webp',
  'styles/offline.css',
  'scripts/core/app.js',
  'scripts/core/splash-v2.js',
  'scripts/core/storage.js',
  'scripts/core/navigation.js',
  'scripts/core/anchors.js',
  'scripts/core/pagination.js',
  'scripts/core/artwork.js',
  'scripts/core/artistic-engine.js',
  'assets/illustrations/frontispiece-cool.webp',
  'assets/illustrations/frontispiece-neutral.webp',
  'assets/illustrations/frontispiece-warm.webp',
  'scripts/core/offline.js',
  'scripts/screens/contents.js',
  'scripts/screens/reader.js',
  'data/chapters.json',
  'data/chapters-manifest.json',
  'assets/images/splash-original.png'
];

function url(path) {
  return new URL(path, scopeUrl).href;
}

function isWithinScope(requestUrl) {
  return requestUrl.origin === new URL(scopeUrl).origin && requestUrl.pathname.startsWith(new URL(scopeUrl).pathname);
}

async function getActiveContentCache() {
  try {
    const meta = await caches.open(META_CACHE);
    const marker = await meta.match(activeMarkerUrl);
    if (!marker) return null;
    const data = await marker.json();
    if (!data?.version || !/^[a-f0-9]{20}$/.test(data.version)) return null;
    return caches.open(`${CONTENT_CACHE_PREFIX}${data.version}`);
  } catch {
    return null;
  }
}

// Validate the manifest against the current build and exact shell inventory.
function validShellManifest(manifest) {
  return manifest?.build === BUILD_ID && Array.isArray(manifest.files) &&
    manifest.files.length === coreFiles.length &&
    new Set(manifest.files.map(x => x.file)).size === coreFiles.length &&
    coreFiles.every(p => manifest.files.some(x => x.file === p &&
      /^[a-f0-9]{64}$/.test(x.sha256) && Number.isSafeInteger(x.bytes) && x.bytes > 0));
}
let manifestRequest;
async function getShellManifest(cache) {
  const key = url('data/shell-manifest.json');
  try {
    const saved = await cache.match(key);
    const manifest = saved?.ok && await saved.json();
    if (validShellManifest(manifest)) return manifest;
  } catch {}
  // Missing or corrupted cache metadata is recoverable online.
  if (!manifestRequest) manifestRequest = (async () => {
    const response = await fetch(new Request(key, {cache:'no-store'}));
    if (!response.ok) throw Error('Shell manifest unavailable');
    const manifest = await response.clone().json();
    if (!validShellManifest(manifest)) throw Error('Shell manifest mismatch');
    await cache.put(key, response).catch(() => {});
    return manifest;
  })().finally(() => { manifestRequest = null; });
  return manifestRequest;
}
// Never let a later inventory scan clear a known failure just because the
// corrupt entry is still present, e.g. while the reader is offline.
const needsRepair = new Set();
// A live request may use verified network bytes even when storage is full.
// A readiness check must also require successful storage for the next launch.
async function ensureShellFile(cache, item, requireStored) {
  const key = url(item.file);
  const saved = await cache.match(key);
  if (saved?.ok && await isVerifiedChapter(saved, item)) {
    needsRepair.delete(key);
    return saved;
  }
  needsRepair.add(key);
  const fresh = await fetch(new Request(key, {cache:'no-store'}));
  if (!fresh.ok || !await isVerifiedChapter(fresh, item)) throw Error('Shell integrity: ' + item.file);
  try { await cache.put(key, fresh.clone()); needsRepair.delete(key); }
  catch (error) { if (requireStored) throw error; }
  return fresh;
}

async function checkShell(verify) {
  const cache = await caches.open(SHELL_CACHE);
  const manifest = await getShellManifest(cache);
  // getShellManifest can fall back to network even if cache.put failed.
  const stored = await cache.match(url('data/shell-manifest.json'));
  if (!stored?.ok || !validShellManifest(await stored.json())) return false;
  const present = !verify && cache.keys ? new Set((await cache.keys()).map(r => r.url)) : null;
  for (const item of manifest.files) {
    const key = url(item.file);
    if (!present?.has(key) || needsRepair.has(key)) await ensureShellFile(cache, item, true);
  }
  return true;
}

async function getShellResponse(request) {
  const relativePath = new URL(request.url).pathname.slice(new URL(scopeUrl).pathname.length);
  if (!coreFiles.includes(relativePath)) return null;
  try {
    const cache = await caches.open(SHELL_CACHE);
    const manifest = await getShellManifest(cache);
    const item = manifest.files.find(x => x.file === relativePath);
    return await ensureShellFile(cache, item, false);
  } catch {
    return new Response('Не удалось восстановить оболочку ЭХО. Подключитесь к интернету и повторите попытку. Данные чтения не удалены.', {
      status:503, headers:{'Content-Type':'text/plain; charset=utf-8'}
    });
  }
}

async function getExpectedChapter(request, activeCache) {
  const manifestUrl = url('data/chapters-manifest.json');
  let response = activeCache ? await activeCache.match(manifestUrl) : null;
  if (!response) response = await getShellResponse(new Request(manifestUrl));
  if (!response) return null;

  try {
    const manifest = await response.json();
    const relativePath = new URL(request.url).pathname.slice(new URL(scopeUrl).pathname.length);
    return manifest.chapters?.find((item) => item.file === relativePath) || null;
  } catch {
    return null;
  }
}

async function isVerifiedChapter(response, item) {
  if (!response || !item) return false;
  try {
    const bytes = await response.clone().arrayBuffer();
    if (bytes.byteLength !== item.bytes) return false;
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const actual = [...new Uint8Array(digest)]
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('');
    return actual === item.sha256;
  } catch {
    return false;
  }
}

async function respondWithContent(request, event) {
  const activeCache = await getActiveContentCache();
  const bootstrapCache = await caches.open(BOOTSTRAP_CACHE);
  const expected = await getExpectedChapter(request, activeCache);

  if (!expected) {
    return new Response('Глава отсутствует в проверенном манифесте.', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  if (activeCache) {
    const activeResponse = await activeCache.match(request, { ignoreSearch: true });
    if (activeResponse && await isVerifiedChapter(activeResponse, expected)) {
      return activeResponse;
    }
    if (activeResponse) await activeCache.delete(request);
  }

  const bootstrapResponse = await bootstrapCache.match(request, { ignoreSearch: true });
  if (bootstrapResponse && await isVerifiedChapter(bootstrapResponse, expected)) {
    return bootstrapResponse;
  }
  if (bootstrapResponse) await bootstrapCache.delete(request);

  try {
    const networkResponse = await fetch(request);
    if (!networkResponse.ok) return networkResponse;

    if (!await isVerifiedChapter(networkResponse, expected)) {
      return new Response('Файл главы не прошёл проверку целостности. Старый кеш не заменён.', {
        status: 502,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }

    const targetCache = activeCache || bootstrapCache;
    event.waitUntil(targetCache.put(request, networkResponse.clone()).catch(() => {}));
    return networkResponse;
  } catch {
    return new Response('Эта глава ещё не сохранена для офлайн-чтения.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function respondWithVersionedData(request) {
  const activeCache = await getActiveContentCache();
  if (activeCache) {
    const response = await activeCache.match(request, { ignoreSearch: true });
    if (response) return response;
  }

  const shellResponse = await getShellResponse(request);
  if (shellResponse) return shellResponse;

  try {
    const response = await fetch(request);
    if (response.ok && activeCache) {
      await activeCache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    return new Response('Каталог ещё не сохранён для офлайн-режима.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const manifestResponse = await fetch(new Request(url('data/shell-manifest.json'), {cache:'reload'}));
    if(!manifestResponse.ok)throw Error('Shell manifest unavailable');
    const manifestBytes=await manifestResponse.arrayBuffer();
    const manifest=JSON.parse(new TextDecoder().decode(manifestBytes));
    if(!validShellManifest(manifest))throw Error('Shell manifest mismatch');
    // A deployment can be partially propagated by the CDN. Reject the
    // entire install if even one file belongs to a different build.
    let next=0;
    async function worker(){while(next<manifest.files.length){const item=manifest.files[next++];const r=await fetch(new Request(url(item.file),{cache:'reload'}));if(!r.ok||!await isVerifiedChapter(r,item))throw Error('Shell integrity: '+item.file);await cache.put(url(item.file),r);}}
    const results=await Promise.allSettled([worker(),worker(),worker()]);
    if(results.some(r=>r.status==='rejected'))throw Error('Shell integrity failed');
    await cache.put(url('data/shell-manifest.json'),new Response(manifestBytes,{headers:{'Content-Type':'application/json'}}));
    // После полной загрузки оболочки не ждём закрытия всех вкладок.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Retain older caches until a separate safe cleanup policy is implemented.
    await self.clients.claim();
  })());
});

// Страница сверяет версию контроллера со своей версией перед безопасным обновлением.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'ECHO_GET_BUILD' && event.ports[0]) {
    event.ports[0].postMessage({ build: BUILD_ID });
  }
  if (event.data?.type === 'ECHO_CHECK_SHELL' && event.ports[0]) {
    event.waitUntil((async () => {
      const ready = event.data.build === BUILD_ID &&
        await checkShell(event.data.verify === true).catch(() => false);
      event.ports[0].postMessage({ build: BUILD_ID, ready });
    })());
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const requestUrl = new URL(request.url);
  if (!isWithinScope(requestUrl)) return;

  // Только менеджер обновлений использует этот заголовок, чтобы получить свежий файл из сети.
  if (request.headers.has('X-Echo-Network-Only')) return;

  const pathname = requestUrl.pathname;
  const chapterMarker = `${new URL('data/chapters/', scopeUrl).pathname}`;
  const catalogPath = new URL('data/chapters.json', scopeUrl).pathname;
  const manifestPath = new URL('data/chapters-manifest.json', scopeUrl).pathname;

  if (pathname.startsWith(chapterMarker) && pathname.endsWith('.html')) {
    event.respondWith(respondWithContent(request, event));
    return;
  }

  if (pathname === catalogPath || pathname === manifestPath) {
    event.respondWith(respondWithVersionedData(request));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cached = await getShellResponse(new Request(url('index.html')));
      if (cached) return cached;
      return fetch(request);
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await getShellResponse(request);
    if (cached) return cached;
    return fetch(request);
  })());
});
