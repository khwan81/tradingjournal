/* ============================================================
 * sw.js — Trading & Finance 통합 서비스워커 (v4)
 * ============================================================
 * 두 앱이 동일한 /tradingjournal/ scope를 공유하므로 단일 SW로 통합하여
 * scope 충돌 및 상대 앱 캐시 삭제 문제를 근본적으로 방지합니다.
 *
 * 전략:
 *   1) 앱 셸 (HTML / manifest / 아이콘) — network-first + 캐시 fallback
 *   2) 정적 CDN (Firebase SDK, Chart.js, Pretendard) — stale-while-revalidate
 *   3) Firestore / Auth / 환율 API — SW 패스
 * ============================================================ */

const CACHE_VERSION = 'v4';
const APP_CACHE     = `tj-app-${CACHE_VERSION}`;
const CDN_CACHE     = `tj-cdn-${CACHE_VERSION}`;

const APP_SHELL = [
  '/tradingjournal/',
  '/tradingjournal/index.html',
  '/tradingjournal/finance.html',
  '/tradingjournal/manifest.json',
  '/tradingjournal/manifest-finance.json',
  '/tradingjournal/icons/icon.svg',
  '/tradingjournal/icons/icon-192.png',
  '/tradingjournal/icons/icon-512.png',
  '/tradingjournal/icons/icon-finance.svg',
  '/tradingjournal/icons/icon-finance-192.png',
  '/tradingjournal/icons/icon-finance-512.png',
];

const CDN_HOSTS = [
  'www.gstatic.com',
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
];

const BYPASS_HOSTS = [
  'firestore.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'api.upbit.com',
  'open.er-api.com',
  'api.frankfurter.dev',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(APP_CACHE).then(cache =>
      Promise.allSettled(
        APP_SHELL.map(url => cache.add(url).catch(err => {
          console.warn('[sw] precache skip:', url, err);
        }))
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  const OWNED_PREFIXES = ['tj-', 'trading-', 'finance-'];
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys
        .filter(k => OWNED_PREFIXES.some(p => k.startsWith(p)) && k !== APP_CACHE && k !== CDN_CACHE)
        .map(k => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (BYPASS_HOSTS.includes(url.hostname)) return;

  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req, APP_CACHE, url));
    return;
  }

  if (CDN_HOSTS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(req, CDN_CACHE, event));
    return;
  }
});

async function networkFirst(req, cacheName, url) {
  try {
    const res = await fetch(req);
    if (res && res.ok) {
      const cache = await caches.open(cacheName);
      cache.put(req, res.clone());
    }
    return res;
  } catch (err) {
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    if (req.mode === 'navigate') {
      const target = url.pathname.includes('finance')
        ? '/tradingjournal/finance.html'
        : '/tradingjournal/index.html';
      const fallback = (await caches.match(target)) || (await caches.match('/tradingjournal/'));
      if (fallback) return fallback;
    }
    throw err;
  }
}

async function staleWhileRevalidate(req, cacheName, event) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);

  const network = fetch(req).then(res => {
    if (res && res.ok) return cache.put(req, res.clone()).then(() => res);
    return res;
  }).catch(() => null);

  if (cached) {
    event.waitUntil(network);
    return cached;
  }
  const res = await network;
  if (res) return res;
  throw new Error('sw: no cache and no network for ' + req.url);
}
