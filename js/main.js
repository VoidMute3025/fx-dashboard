// 為替ダッシュボードの入口：画面の部品を組み立て、イベントを登録して、データを読み込む
import { API, PERIODS, NEWS_PRESETS, NEWS_INTERVAL, RATES_INTERVAL } from './config.js';
import { $, store, getJSON, download } from './util.js';
import { state, apiNames } from './state.js';
import { newRatesMayExist } from './schedule.js';
import { chart, chartCache, syncUI, loadChart, resetZoom } from './chart.js';
import { buildCsv, toggleTable } from './chart-table.js';
import { initComparePicks, buildComparePicks } from './compare-picks.js';
import { loadRates } from './rates.js';
import { initConverter, fillConvSelects, setConverterFromUrl } from './converter.js';
import { fillWatchSelects, renderWatch, addWatch, buildPairSelect } from './watch.js';
import { addAlert, prefillAlertTarget, syncAlertForm, renderAlerts, cancelEdit } from './alerts.js';
import { renderHistory, clearHistory, syncPermButton, applyBackgroundHits, syncBackgroundCheck, initNotifyPrefs } from './alert-hits.js';
import { loadNews, renderNewsCurChips, buildNewsSelect, syncKeywordDelete, saveKeyword, deleteKeyword, markRead } from './news.js';
import { writeHash, applyHash } from './hash.js';
import { exportSettings, importSettings } from './settings.js';
import { initPwa } from './pwa.js';

// レートを取り直すとき（手動・自動更新・オンライン復帰）は、チャートも最新を取る。
// 起動時は直前に読み込んだチャートを使い回せるよう、キャッシュを消さずに loadRates だけ呼ぶ
const reloadRates = () => { chartCache.clear(); loadRates(); loadChart(); };

/* ---------- 自動更新 ---------- */
// 30秒ごとに期限切れかを確認し、タブが非表示の間は何もしない。
// ニュースは欄を折りたたんでいる間は取りに行かない（開いたときに期限切れなら取る）。
// レートは ECB が新しい基準日を出しうる時間になるまで取りに行かない（schedule.js）
const isCollapsed = (/** @type {string} */ sec) => !!document.querySelector(`section[data-sec="${sec}"].collapsed`);
function autoTick() {
  if (!state.auto || document.hidden) return;
  const now = Date.now();
  if (state.last.news && now - state.last.news >= NEWS_INTERVAL && !isCollapsed('news')) loadNews();
  if (state.last.rates && now - state.last.rates >= RATES_INTERVAL && newRatesMayExist(state.rates?.date)) reloadRates();
}
setInterval(autoTick, 30 * 1000);
document.addEventListener('visibilitychange', autoTick); // タブに戻ったら期限切れ分を即更新

/* ---------- テーマ（自動 / ライト / ダーク） ---------- */
{
  const mq = matchMedia('(prefers-color-scheme: dark)');
  let pref = store.get('theme', 'auto');
  const apply = () => {
    const theme = pref === 'auto' ? (mq.matches ? 'dark' : 'light') : pref;
    const changed = document.documentElement.dataset.theme !== theme;
    document.documentElement.dataset.theme = theme;
    // ブラウザやホーム画面アプリのバーの色もテーマに合わせる
    $('theme-color').content = theme === 'dark' ? '#0f1218' : '#f5f6f8';
    /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#theme .btn')).forEach(b => {
      const on = b.dataset.themePref === pref;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    // チャートは配色を描画時に読むので、テーマが変わったら描き直す
    if (changed && chart) loadChart();
  };
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#theme .btn')).forEach(b => b.onclick = () => {
    pref = b.dataset.themePref; store.set('theme', pref); apply();
  });
  mq.addEventListener('change', () => { if (pref === 'auto') apply(); });
  apply();
}

initPwa({ onOnline: () => { reloadRates(); loadNews(); } });

/* ---------- セクションの折りたたみ ---------- */
{
  const sections = [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('section[data-sec]'))];
  const collapsed = new Set(store.get('collapsed', []));
  const apply = (/** @type {HTMLElement} */ sec) => {
    const isCol = collapsed.has(sec.dataset.sec);
    sec.classList.toggle('collapsed', isCol);
    const btn = /** @type {HTMLElement} */ (sec.querySelector('.sec-toggle')); // どの欄にもある
    btn.setAttribute('aria-expanded', String(!isCol));
    // たたんでいる間に描き直したチャートは大きさ 0 になっているので、開いたら合わせ直す
    if (!isCol && sec.dataset.sec === 'chart' && chart) requestAnimationFrame(() => chart?.resize());
  };
  // ニュース欄を開いたら、たたんでいる間に期限が切れた分をすぐ取る
  const resume = () => { if (!collapsed.has('news')) autoTick(); };
  const save = () => store.set('collapsed', [...collapsed]);
  sections.forEach(sec => {
    /** @type {HTMLElement} */ (sec.querySelector('.sec-toggle')).onclick = () => {
      const id = sec.dataset.sec;
      collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
      apply(sec); save();
      if (id === 'news') resume();
    };
    apply(sec);
  });
  $('expand-all').onclick = () => { collapsed.clear(); sections.forEach(apply); save(); resume(); };
  $('collapse-all').onclick = () => { sections.forEach(s => collapsed.add(s.dataset.sec)); sections.forEach(apply); save(); };
}

/* ---------- ニュース ---------- */
buildPairSelect();
buildNewsSelect(NEWS_PRESETS[0][1]);
renderNewsCurChips();
$('news-kw-add').onclick = saveKeyword;
$('news-kw').onkeydown = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') saveKeyword(); };
$('news-kw-del').onclick = deleteKeyword;
// 左クリック・中クリックで開いた記事を既読に
['click', 'auxclick'].forEach(t => $('news').addEventListener(t, (/** @type {MouseEvent} */ e) => {
  const a = /** @type {Element} */ (e.target).closest('a');
  if (!a || a.closest('.news-links')) return; // 検索結果へのリンク（取得できないとき）は記事ではないので既読にしない
  markRead(/** @type {string} */ (a.getAttribute('href'))); // 記事のリンクには必ず href がある
  a.closest('li')?.classList.add('read');
}));
$('reload-news').onclick = loadNews;
$('news-q').onchange = () => { syncKeywordDelete(); writeHash(); loadNews(); };

/* ---------- データ管理 ---------- */
$('export-settings').onclick = exportSettings;
$('import-settings').onclick = () => $('import-file').click();
$('import-file').onchange = (/** @type {InputEvt} */ e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importSettings(f); };

/* ---------- アラート ---------- */
$('alert-type').onchange = () => { syncAlertForm(); prefillAlertTarget(); };
$('history-clear').onclick = clearHistory;
syncAlertForm();
renderHistory();
$('alert-pair').onchange = () => { if ($('alert-type').value !== 'pct') prefillAlertTarget(); };
$('alert-op').onchange = () => $('alert-msg').textContent = '';
$('alert-add').onclick = addAlert;
$('alert-target').onkeydown = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') addAlert(); else if (e.key === 'Escape') cancelEdit(); };
$('alert-cancel').onclick = cancelEdit;
initNotifyPrefs();
$('alert-banner-close').onclick = () => { $('alert-banner').hidden = true; $('alert-banner-list').innerHTML = ''; };
$('alert-perm').onclick = async () => { try { await Notification.requestPermission(); } catch {} syncPermButton(); syncBackgroundCheck(); };
// 開いたままのタブに戻ったときも、その間に SW が発動させた分を取り込む
document.addEventListener('visibilitychange', () => { if (!document.hidden) applyBackgroundHits(renderAlerts); });
syncPermButton();
renderAlerts();

/* ---------- ウォッチリスト ---------- */
$('watch-add').onclick = addWatch;
['watch-base', 'watch-quote'].forEach(id => $(id).onchange = () => $('watch-msg').textContent = '');
// 英語の通貨名（日本語名がない通貨用）。失敗してもコード表示で動く
getJSON(`${API}/currencies`).then((/** @type {Record<string, string>} */ n) => {
  Object.assign(apiNames, n);
  // レート取得が先に終わっていたら、名前付きで作り直す
  if (state.rates) { fillWatchSelects(true); renderWatch(); buildPairSelect(); fillConvSelects(); buildComparePicks(); }
}).catch(() => {});

/* ---------- チャート ---------- */
/** @typedef {{ target: HTMLInputElement }} InputEvt 入力欄・選択欄の change（target だけ使う） */
$('pair').onchange = (/** @type {InputEvt} */ e) => { state.pair = e.target.value; syncUI(); loadChart(); };
$('periods').innerHTML = PERIODS.map(([l, d]) => `<button class="btn" data-days="${d}">${l}</button>`).join('');
/** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#periods .btn')).forEach(b => b.onclick = () => { state.days = Number(b.dataset.days); syncUI(); loadChart(); });
/** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#modes .btn')).forEach(b => b.onclick = () => { state.mode = /** @type {string} */ (b.dataset.mode); syncUI(); loadChart(); });
$('ma').onchange = (/** @type {InputEvt} */ e) => { state.ma = e.target.checked; store.set('ma', state.ma); loadChart(); };
$('bb').onchange = (/** @type {InputEvt} */ e) => { state.bb = e.target.checked; store.set('bb', state.bb); loadChart(); };
$('rsi').onchange = (/** @type {InputEvt} */ e) => { state.rsi = e.target.checked; store.set('rsi', state.rsi); loadChart(); };
$('zoom-reset').onclick = resetZoom;
$('table-toggle').onclick = toggleTable;
$('csv').onclick = () => { const c = buildCsv(); if (c) download(c.text, c.name, 'text/csv'); };
initComparePicks(loadChart); // 比較する通貨（その他の通貨はレート取得後に足す）

/* ---------- 換算・自動更新・手動更新 ---------- */
initConverter();
$('auto').checked = state.auto;
$('auto').onchange = (/** @type {InputEvt} */ e) => { state.auto = e.target.checked; store.set('auto', state.auto); autoTick(); };
$('reload-rates').onclick = reloadRates;

/* ---------- URL の # 以降 ---------- */
const applyUrl = () => { setConverterFromUrl(applyHash().conv); buildPairSelect(); };
if (location.hash.length > 1) applyUrl();
// アドレスバーで # 以降を書き換えたとき
window.addEventListener('hashchange', () => {
  const news = $('news-q').value;
  applyUrl(); syncUI(); loadChart();
  if ($('news-q').value !== news) loadNews();
});
syncUI();

loadChart();
loadNews();
// SW の発動記録を先に取り込んでから判定する（同じアラートを画面でもう一度知らせないように）
await applyBackgroundHits(renderAlerts);
loadRates();
syncBackgroundCheck();
