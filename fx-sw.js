// 為替ダッシュボードの Service Worker
// ・画面（HTML・マニフェスト・アイコン・Chart.js とプラグイン）: キャッシュを先に返し、裏で最新版に更新
// ・レートとニュースの API: ネット優先。つながらなければ前回取得したデータを返す
const VERSION = 'v7';
const SHELL_CACHE = `fx-shell-${VERSION}`;
const DATA_CACHE = 'fx-data-v2'; // 画面の更新で前回のデータが消えないよう、データ側は据え置き
const LIBS = [
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
  'https://cdn.jsdelivr.net/npm/hammerjs@2.0.8/hammer.min.js',
  'https://cdn.jsdelivr.net/npm/chartjs-plugin-zoom@2.2.0/dist/chartjs-plugin-zoom.min.js',
];
const SHELL = [
  './fx-dashboard.html',
  './fx-dashboard.css',
  './fx-dashboard.js',
  './fx-dashboard.webmanifest',
  './fx-icons/icon-192.png',
  './fx-icons/icon-512.png',
  './fx-icons/apple-touch-icon.png',
  ...LIBS,
];
const DATA_HOSTS = ['api.frankfurter.dev', 'api.rss2json.com'];

self.addEventListener('install', e => {
  // HTTP キャッシュの古い版を拾わないよう、サーバーから取り直す
  e.waitUntil(caches.open(SHELL_CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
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
  } else if (req.mode === 'navigate' || url.origin === location.origin || LIBS.includes(req.url)) {
    e.respondWith(staleWhileRevalidate(req));
  }
});

// アラート通知を押したら、開いているダッシュボードを前面に出す（なければ開く）
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = new URL('./fx-dashboard.html', self.registration.scope).href;
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find(w => w.url.split('#')[0].split('?')[0] === url);
    if (win) return win.focus();
    return self.clients.openWindow(url);
  })());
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
  // ?fbclid=… などが付いても同じファイルとして扱うため、? 以降を除いた URL をキーにする
  // （付いたまま保存すると別物として増え、古い版が返り続ける）
  const key = new URL(req.url);
  key.search = '';
  key.hash = '';
  const hit = await cache.match(key.href);
  // no-cache: HTTP キャッシュがあってもサーバーに更新の有無を確認する（変わっていなければ 304 で軽い）
  const update = fetch(req, { cache: 'no-cache' })
    .then(res => { if (res.ok) cache.put(key.href, res.clone()); return res; })
    .catch(() => null);
  return hit || (await update) || Response.error();
}
