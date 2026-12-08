// 為替ダッシュボードの Service Worker
// ・画面（HTML・マニフェスト・アイコン・Chart.js）: キャッシュを先に返し、裏で最新版に更新
// ・レートとニュースの API: ネット優先。つながらなければ前回取得したデータを返す
const VERSION = 'v2';
const SHELL_CACHE = `fx-shell-${VERSION}`;
const DATA_CACHE = `fx-data-${VERSION}`;
const CHART_JS = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js';
const SHELL = [
  './fx-dashboard.html',
  './fx-dashboard.webmanifest',
  './fx-icons/icon-192.png',
  './fx-icons/icon-512.png',
  './fx-icons/apple-touch-icon.png',
  CHART_JS,
];
const DATA_HOSTS = ['api.frankfurter.dev', 'api.rss2json.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('fx-') && ![SHELL_CACHE, DATA_CACHE].includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (DATA_HOSTS.includes(url.hostname)) {
    e.respondWith(networkFirst(req));
  } else if (req.mode === 'navigate' || url.origin === location.origin || req.url === CHART_JS) {
    e.respondWith(staleWhileRevalidate(req));
  }
});

const MAX_DATA_ENTRIES = 40;
const RANGE_PATH = /^\/v1\/(\d{4}-\d{2}-\d{2})\.\.$/; // Frankfurter の期間指定 /v1/2026-11-27..

async function networkFirst(req) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) { await cache.put(req, res.clone()); trimCache(cache); }
    return res;
  } catch (err) {
    const hit = await cache.match(req) || await closestRange(cache, req);
    if (hit) return hit;
    throw err;
  }
}

// 期間指定の URL は開始日が毎日変わるので、同じ条件で開始日がいちばん近いキャッシュを返す
async function closestRange(cache, req) {
  const url = new URL(req.url);
  const m = url.pathname.match(RANGE_PATH);
  if (!m) return null;
  const want = Date.parse(m[1]);
  let best = null, bestDiff = Infinity;
  for (const k of await cache.keys()) {
    const u = new URL(k.url);
    const km = u.pathname.match(RANGE_PATH);
    if (!km || u.hostname !== url.hostname || u.search !== url.search) continue;
    const diff = Math.abs(Date.parse(km[1]) - want);
    if (diff < bestDiff) { best = k; bestDiff = diff; }
  }
  return best ? cache.match(best) : null;
}

// 古いものから消して件数を抑える（keys() は追加順）
async function trimCache(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DATA_ENTRIES))) await cache.delete(k);
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  const update = fetch(req)
    .then(res => { if (res.ok) cache.put(req, res.clone()); return res; })
    .catch(() => null);
  return hit || (await update) || Response.error();
}
