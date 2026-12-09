// 主要通貨（対円）のレート一覧と、通貨換算
import { API, CURRENCIES, CONV_CODES } from './config.js';
import { $, store, fmt, hhmm, esc, digitsFor, parseAmount } from './util.js';
import { pairOf, pairLabel } from './pairs.js';
import { state, cross } from './state.js';
import { syncUI, loadChart, chartCache } from './chart.js';
import { fillWatchSelects, renderWatch } from './watch.js';
import { checkAlerts, renderAlerts, prefillAlertTarget, markCards } from './alerts.js';

/* ---------- レート一覧 ---------- */
export function rateCardBody(p, title) {
  const now = cross(p, 'last'), before = cross(p, 'prev');
  if (isNaN(now)) return `<div class="pair">${esc(title)}</div><div class="val">—</div><div class="chg">レートなし</div>`;
  const diff = now - before, pct = diff / before * 100;
  const cls = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
  const sign = diff > 0 ? '+' : '';
  const dg = digitsFor(now);
  return `<div class="pair">${esc(title)}</div>
    <div class="val">${fmt(now, dg)}</div>
    <div class="chg ${cls}">${sign}${fmt(diff, dg)}（${sign}${fmt(pct)}%）</div>`;
}

export function selectPair(key) {
  state.pair = key; state.mode = 'single'; $('pair').value = key; syncUI(); loadChart();
}

function renderRateGrid() {
  const grid = $('rate-grid');
  grid.innerHTML = CURRENCIES.map(c => {
    const p = pairOf(`${c.code}/JPY`);
    return `<button class="rate" data-key="${p.key}">${rateCardBody(p, `${pairLabel(p)}・${c.name}`)}</button>`;
  }).join('');
  grid.querySelectorAll('.rate').forEach(b => b.onclick = () => selectPair(b.dataset.key));
  markCards();
}

export async function loadRates() {
  chartCache.clear(); // レートを取り直すときはチャートも最新を取る（呼び出し側はこの後 loadChart する）
  const grid = $('rate-grid');
  try {
    // 直近 2 営業日を全通貨まとめて base=JPY で取得（SW のバックグラウンド確認と同じ処理）
    state.rates = await globalThis.fxAlertCore.fetchLatestRates(API);
    const last = state.rates.date;
    $('asof').textContent = `レート基準日: ${last}（ECB 参照レート）`;
    renderRateGrid();
    fillWatchSelects();
    renderWatch();
    // 換算用：1通貨あたりの円
    state.yen = { JPY: 1 };
    CURRENCIES.forEach(c => state.yen[c.code] = 1 / state.rates.last[c.code]);
    state.rateDate = last;
    renderConverter();
    checkAlerts();
    renderAlerts();
    if (!$('alert-target').value) prefillAlertTarget();
    state.last.rates = Date.now();
    $('rates-stamp').textContent = `最終取得 ${hhmm(state.last.rates)}`;
    syncUI();
  } catch (e) {
    // 既に表示中のレートがあれば残し、取得時刻の横にエラーだけ出す
    if (grid.querySelector('.rate')) {
      $('rates-stamp').innerHTML = `最終取得 ${hhmm(state.last.rates)}・<span class="err">更新失敗（${esc(e.message)}）</span>`;
    } else {
      grid.innerHTML = $('watch-grid').innerHTML = `<div class="msg err">レートを取得できませんでした（${esc(e.message)}）</div>`;
      $('asof').textContent = '';
    }
  }
}

/* ---------- 通貨換算 ---------- */
const convDigits = code => (code === 'JPY' || code === 'KRW') ? 0 : 2;
const fmtMoney = (v, code) => v.toLocaleString('ja-JP', { maximumFractionDigits: convDigits(code), minimumFractionDigits: convDigits(code) });
// 1 単位あたりのレート表示用：小さい値は桁を増やす
const fmtRate = v => v.toLocaleString('ja-JP', { maximumSignificantDigits: 6, minimumSignificantDigits: 4 });

// 入力欄の保存は、打ち終わってから 1 回だけ行う（1 文字ごとに localStorage に書かない）。
// 保存前にページを閉じても失わないよう、pagehide でも書く
const CONV_SAVE_DELAY = 500;
let convTimer = 0;
const saveConv = () => {
  clearTimeout(convTimer); convTimer = 0;
  store.set('conv', { amount: $('conv-amount').value, from: $('conv-from').value, to: $('conv-to').value });
};
const queueSaveConv = () => { clearTimeout(convTimer); convTimer = setTimeout(saveConv, CONV_SAVE_DELAY); };
// flush: 保留中の保存をすぐ行う（書き出しの前）／ cancel: 取り消す（読み込んだ設定を古い値で上書きしないよう、読み込みの前）
export const convSave = {
  flush: () => { if (convTimer) saveConv(); },
  cancel: () => { clearTimeout(convTimer); convTimer = 0; },
};
addEventListener('pagehide', convSave.flush);

export function renderConverter() {
  const from = $('conv-from').value, to = $('conv-to').value;
  const amount = parseAmount($('conv-amount').value);
  queueSaveConv();
  if (!state.yen) { $('conv-result').textContent = 'レート取得待ち…'; return; }
  if (isNaN(amount)) {
    $('conv-result').innerHTML = '<span class="err">金額を数値で入力してください</span>';
    $('conv-rate').textContent = ''; $('conv-all').innerHTML = '';
    return;
  }
  const conv = (v, a, b) => v * state.yen[a] / state.yen[b];
  $('conv-result').textContent = `${fmtMoney(amount, from)} ${from} = ${fmtMoney(conv(amount, from, to), to)} ${to}`;
  // 値が 1 以上になる向き（例: 1 USD = 161 JPY）を先に表示
  const [hi, lo] = conv(1, from, to) >= 1 ? [from, to] : [to, from];
  $('conv-rate').textContent = from === to ? '' :
    `1 ${hi} = ${fmtRate(conv(1, hi, lo))} ${lo} ／ 1 ${lo} = ${fmtRate(conv(1, lo, hi))} ${hi}（基準日 ${state.rateDate}）`;
  $('conv-all').innerHTML = CONV_CODES.filter(c => c.code !== from).map(c =>
    `<span>${c.name}: <b>${fmtMoney(conv(amount, from, c.code), c.code)}</b> ${c.code}</span>`).join('');
}

export function initConverter() {
  const opts = CONV_CODES.map(c => `<option value="${c.code}">${c.code}（${c.name}）</option>`).join('');
  $('conv-from').innerHTML = opts; $('conv-to').innerHTML = opts;
  const saved = store.get('conv', { amount: '10,000', from: 'JPY', to: 'USD' });
  $('conv-amount').value = saved.amount;
  $('conv-from').value = saved.from; $('conv-to').value = saved.to;
  $('conv-amount').oninput = renderConverter;
  $('conv-from').onchange = renderConverter;
  $('conv-to').onchange = renderConverter;
  $('conv-swap').onclick = () => {
    [$('conv-from').value, $('conv-to').value] = [$('conv-to').value, $('conv-from').value];
    renderConverter();
  };
  renderConverter();
}
