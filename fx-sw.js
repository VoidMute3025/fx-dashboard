// 為替ダッシュボードの Service Worker
// ・画面（HTML・CSS・JS モジュール・マニフェスト・アイコン・Chart.js とプラグイン）:
//   版ごとにまとめてキャッシュし、同じ版の間はキャッシュだけを返す。
//   1 ファイルずつ裏で入れ替えると新旧のモジュールが混ざって動かなくなるため。
//   → 画面のファイルを変えたら、必ず VERSION を上げる（上げないと利用者に届かない）
// ・レートとニュースの API: ネット優先。つながらなければ前回取得したデータを返す
const VERSION = 'v11';
// アラートの判定と保存先（画面と共有）。globalThis.fxAlertCore に入る
importScripts('./js/alert-core.js');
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
  './fx-dashboard.webmanifest',
  './js/main.js',
  './js/config.js',
  './js/util.js',
  './js/pairs.js',
  './js/state.js',
  './js/indicators.js',
  './js/schedule.js',
  './js/alert-rules.js',
  './js/validate.js',
  './js/news-utils.js',
  './js/chart.js',
  './js/rates.js',
  './js/watch.js',
  './js/alerts.js',
  './js/news.js',
  './js/hash.js',
  './js/settings.js',
  './js/pwa.js',
  './js/alert-core.js',
  './js/bg-sync.js',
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
  } else if (req.mode === 'navigate' || SHELL_URLS.has(shellKey(req.url))) {
    e.respondWith(shellFirst(req));
  }
  // それ以外（tests/ など）は SW を通さずにそのまま取る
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

/* ---------- ページを閉じている間のアラート確認（Periodic Background Sync） ----------
   画面（js/bg-sync.js）が登録する。間隔はブラウザが決める（Chrome では最短 12 時間ほど）。
   アラートは画面が IndexedDB に置いた写しを使い、発動したら通知して記録を残す（画面が開いたときに取り込む） */
const RATES_API = 'https://api.frankfurter.dev/v1';
self.addEventListener('periodicsync', e => {
  if (e.tag === fxAlertCore.BG_TAG) e.waitUntil(checkAlertsInBackground());
});

async function checkAlertsInBackground() {
  const { withStore, BG_DB, evaluateAlerts } = fxAlertCore;
  const alerts = await withStore(BG_DB, 'readonly', s => { const r = s.get('alerts'); return () => r.result || []; });
  if (!alerts.length) return [];
  const rates = await fetchLatestRates();
  if (!evaluateAlerts(alerts, rates).length) return [];
  const hits = await recordBackgroundHits(rates);
  if (self.Notification?.permission === 'granted') {
    await Promise.all(hits.map(h => self.registration.showNotification('為替レートアラート', {
      body: h.text, icon: './fx-icons/icon-192.png', badge: './fx-icons/icon-192.png', tag: `fx-alert-${h.id}-${h.date}`,
    }).catch(() => {})));
  }
  return hits;
}

// 直近 2 営業日のレート（1円あたりの各通貨。画面の loadRates と同じ形）
async function fetchLatestRates() {
  const start = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10);
  const res = await fetch(`${RATES_API}/${start}..?base=JPY`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const dates = Object.keys(data.rates).sort();
  const last = dates.at(-1), prev = dates.at(-2);
  return { date: last, last: { ...data.rates[last], JPY: 1 }, prev: { ...data.rates[prev], JPY: 1 } };
}

// 写しを読み直して判定し、発動を写しと記録に書く（1 つのトランザクションで行い、画面の書き込みと混ざらないように）
function recordBackgroundHits(rates) {
  const { withStore, BG_DB, evaluateAlerts, applyHits, MAX_EVENTS } = fxAlertCore;
  return withStore(BG_DB, 'readwrite', s => {
    let hits = [];
    const r = s.get('alerts');
    r.onsuccess = () => {
      const alerts = r.result || [];
      hits = evaluateAlerts(alerts, rates);
      if (!hits.length) return;
      applyHits(alerts, hits);
      s.put(alerts, 'alerts');
      const q = s.get('events');
      const at = Date.now();
      q.onsuccess = () => s.put([...(q.result || []), ...hits.map(h => ({ ...h, at }))].slice(-MAX_EVENTS), 'events');
    };
    return () => hits;
  });
}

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

// ?fbclid=… などが付いても同じファイルとして扱うため、? と # 以降を除いた URL をキーにする
function shellKey(u) {
  const key = new URL(u, self.location.href);
  key.search = '';
  key.hash = '';
  return key.href;
}
const SHELL_URLS = new Set(SHELL.map(shellKey));

// 画面のファイル: この版のキャッシュを返す。入れ替えは VERSION を上げたときの install でまとめて行う
async function shellFirst(req) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(shellKey(req.url));
  if (hit) return hit;
  // キャッシュにないもの（install に失敗した直後など）はネットから取る。保存はしない（版が混ざるため）
  try { return await fetch(req); } catch { return Response.error(); }
}
