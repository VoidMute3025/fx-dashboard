// チャート（単体・比較）と、チャート周りの操作欄
import { API, CURRENCIES, PERIODS, MA_SPANS, MA_WARMUP_DAYS, CHART_CACHE_MAX, COMPARE_MAX } from './config.js';
import { $, store, cssVar, ymd, daysAgo, fmt, esc, digitsFor, getJSON, keepFocus } from './util.js';
import { pairOf, pairLabel, unitLabel } from './pairs.js';
import { sma, bollinger, rsi } from './indicators.js';
import { state, curName } from './state.js';
import { writeHash } from './hash.js';

// Chart.js のインスタンス（型定義は同梱していない）
/** @type {any} */
export let chart = null;

/* ---------- UI 状態の反映 ---------- */
export function syncUI() {
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.rate')).forEach(b => b.classList.toggle('active', state.mode === 'single' && b.dataset.key === state.pair));
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#periods .btn')).forEach(b => b.classList.toggle('active', Number(b.dataset.days) === state.days));
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#modes .btn')).forEach(b => b.classList.toggle('active', b.dataset.mode === state.mode));
  const single = state.mode === 'single';
  $('pair').hidden = !single;
  $('ma-wrap').hidden = $('bb-wrap').hidden = $('rsi-wrap').hidden = !single;
  $('compare-picks').hidden = single;
  $('ma').checked = state.ma;
  $('bb').checked = state.bb;
  $('rsi').checked = state.rsi;
  syncComparePicks();
}

// マウス（指）を合わせた日に縦線を引く
const crosshair = {
  id: 'crosshair',
  afterDatasetsDraw(c) {
    const act = c.tooltip?.getActiveElements?.();
    if (!act?.length) return;
    const x = act[0].element.x, { top, bottom } = c.chartArea;
    const g = c.ctx;
    g.save();
    g.beginPath(); g.moveTo(x, top); g.lineTo(x, bottom);
    g.lineWidth = 1; g.strokeStyle = cssVar('--muted'); g.setLineDash([4, 3]);
    g.stroke();
    g.restore();
  },
};

// 画面読み上げ用の名前（中身の数値は aria-describedby で #stats を読ませる）
const setChartLabel = text => $('chart').setAttribute('aria-label', text);
const periodLabel = () => PERIODS.find(([, d]) => d === state.days)?.[0] ?? `${state.days}日`;

const hasZoom =!!(window.Chart && Chart.registry.plugins.get('zoom'));
export const syncZoomBtn = () => { $('zoom-reset').disabled = !(chart && hasZoom && chart.isZoomedOrPanned()); };
export const resetZoom = () => { chart?.resetZoom(); syncZoomBtn(); };

function drawChart(labels, datasets, { yFmt, tooltipLabel, legend, withRsi = false }) {
  const muted = cssVar('--muted'), line = cssVar('--line');
  if (chart) chart.destroy();
  $('chart-wrap').classList.toggle('tall', withRsi);
  const x = { ticks: { color: muted, maxTicksLimit: 8, maxRotation: 0 }, grid: { display: false } };
  const y = { ticks: { color: muted, callback: yFmt }, grid: { color: line } };
  let scales = { x, y };
  if (withRsi) {
    // 価格と RSI を上下に積む（同じ x 軸なので拡大・移動も連動する）。先に定義した軸が下段になる
    Object.assign(y, { position: 'left', stack: 'main', stackWeight: 3, offset: true });
    scales = { x, rsi: null, y };
    datasets.forEach(d => { d.yAxisID ??= 'y'; }); // 指定しないと先頭の rsi 軸に載ってしまう
    scales.rsi = {
      axis: 'y', type: 'linear', position: 'left', // id が r で始まると円形の軸と見なされるので明示する
      stack: 'main', stackWeight: 1, offset: true, min: 0, max: 100,
      afterBuildTicks: s => { s.ticks = [30, 50, 70].map(value => ({ value })); },
      ticks: { color: muted, callback: v => v === 50 ? 'RSI' : v },
      grid: { color: c => c.tick?.value === 50 ? 'transparent' : line },
    };
  }
  const plugins = {
    legend: { display: legend, labels: { color: muted, boxWidth: 12, boxHeight: 2 } },
    tooltip: { callbacks: { label: tooltipLabel } },
  };
  if (hasZoom) {
    plugins.zoom = {
      limits: { x: { min: 'original', max: 'original', minRange: 5 } },
      pan: { enabled: true, mode: 'x', onPanComplete: syncZoomBtn },
      zoom: { mode: 'x', wheel: { enabled: true, modifierKey: 'ctrl' }, pinch: { enabled: true }, onZoomComplete: syncZoomBtn },
    };
  }
  chart = new Chart($('chart'), {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
      interaction: { mode: 'index', intersect: false, axis: 'x' },
      plugins, scales,
    },
    plugins: [crosshair, tableSync],
  });
  syncZoomBtn();
}

// CSV の 1 セル（, " 改行を含むときは "" で囲む）
export const csvCell = v => /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);

// 表示中（拡大中ならその範囲）の日付の範囲と、表示中の系列。CSV と表で共有する
function visibleData() {
  const labels = chart.data.labels, sx = chart.scales.x;
  const from = Math.max(0, Math.ceil(sx.min)), to = Math.min(labels.length - 1, Math.floor(sx.max));
  const ds = chart.data.datasets.filter((d, i) => chart.isDatasetVisible(i));
  return { labels, from, to, ds };
}

// 表示中のデータを CSV にする
export function buildCsv() {
  if (!chart) return null;
  const { labels, from, to, ds } = visibleData();
  const rows = [['日付', ...ds.map(d => d.label)]];
  for (let i = from; i <= to; i++) rows.push([labels[i], ...ds.map(d => d.data[i] == null ? '' : +d.data[i].toFixed(6))]);
  const name = state.mode === 'single' ? state.pair.replace('/', '').toLowerCase() : 'compare';
  return {
    text: '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'), // Excel で文字化けしないよう BOM 付き
    name: `fx-${name}-${labels[from]}_${labels[to]}.csv`,
  };
}

/* ---------- 数値の表（画面読み上げでも個々の値を確かめられるように） ---------- */
let tableOpen = false;
let tableQueued = false;

// 系列ごとの桁数（RSI は 1 桁、比較は 2 桁、単体はレートの大きさに合わせる）
const digitsOf = d => {
  if (d.yAxisID === 'rsi') return 1;
  if (state.mode === 'compare') return 2;
  const last = d.data.findLast(v => v != null);
  return last == null ? 2 : digitsFor(last);
};

// 表示中のデータを表にする（新しい日付が上）
export function renderTable() {
  const box = $('chart-table');
  if (!tableOpen) return;
  if (!chart) { box.innerHTML = '<div class="msg">表示するデータがありません。</div>'; return; }
  const { labels, from, to, ds } = visibleData();
  const dg = ds.map(digitsOf);
  const title = $('chart').getAttribute('aria-label');
  const rows = [];
  for (let i = to; i >= from; i--) {
    rows.push(`<tr><th scope="row">${esc(labels[i])}</th>${ds.map((d, j) =>
      `<td>${d.data[i] == null ? '—' : fmt(d.data[i], dg[j])}</td>`).join('')}</tr>`);
  }
  box.innerHTML = `<table><caption>${esc(title)}（${rows.length} 日分・新しい順）</caption>
    <thead><tr><th scope="col">日付</th>${ds.map(d => `<th scope="col">${esc(d.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table>`;
}

// 拡大・移動・凡例の切り替えのたびに呼ばれるので、1 フレームにまとめて描く
const queueTable = () => {
  if (!tableOpen || tableQueued) return;
  tableQueued = true;
  requestAnimationFrame(() => { tableQueued = false; renderTable(); });
};
const tableSync = { id: 'tableSync', afterUpdate: queueTable };

export function toggleTable() {
  tableOpen = !tableOpen;
  $('chart-table').hidden = !tableOpen;
  $('table-toggle').setAttribute('aria-expanded', String(tableOpen));
  $('table-toggle').textContent = tableOpen ? '表を閉じる' : '表で見る';
  renderTable();
}

// チャート用データのメモリ内キャッシュ（URL ごと）。移動平均などの切り替えやテーマ変更では取り直さない。
// URL には開始日が入るので日付が変われば自然に取り直す。レートの更新時（loadRates）に空にする
export const chartCache = new Map();
async function getChartJSON(url) {
  if (chartCache.has(url)) return chartCache.get(url);
  const data = await getJSON(url);
  chartCache.set(url, data);
  if (chartCache.size > CHART_CACHE_MAX) chartCache.delete(chartCache.keys().next().value); // 古いものから
  return data;
}

// 切り替えが続いたとき、後から届いた古い応答で表示を上書きしないよう、依頼ごとに番号を振る
let chartReq = 0;
const isStale = req => req !== chartReq;

export async function loadChart() {
  writeHash();
  const req = ++chartReq;
  const stats = $('stats');
  stats.textContent = '読み込み中…';
  try {
    if (state.mode === 'single') await loadSingle(req); else await loadCompare(req);
  } catch (e) {
    if (isStale(req)) return;
    stats.innerHTML = `<span class="err">チャートを取得できませんでした（${esc(e.message)}）</span>`;
  }
}

async function loadSingle(req) {
  const p = pairOf(state.pair);
  const start = ymd(daysAgo(state.days));
  // 移動平均の計算用に、表示期間より前のデータも取る
  const data = await getChartJSON(`${API}/${ymd(daysAgo(state.days + MA_WARMUP_DAYS))}..?base=${p.base}&symbols=${p.quote}`);
  if (isStale(req)) return;
  const allDates = Object.keys(data.rates).sort();
  const allVals = allDates.map(d => data.rates[d][p.quote] * p.unit);
  const from = allDates.findIndex(d => d >= start);
  if (from < 0) throw new Error('この期間のデータがありません');
  const dates = allDates.slice(from), vals = allVals.slice(from);
  const digits = digitsFor(vals.at(-1));
  const accent = cssVar('--accent');
  const label = pairLabel(p);
  const suffix = p.quote === 'JPY' ? '円' : p.quote;

  // 線ごとに持つ項目が違う（Chart.js のデータセット）
  /** @type {any[]} */
  const datasets = [{
    label, data: vals, borderColor: accent, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.15,
    fill: true, backgroundColor: ctx => {
      const { chartArea, ctx: c } = ctx.chart;
      if (!chartArea) return 'transparent';
      const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
      g.addColorStop(0, accent + '33'); g.addColorStop(1, accent + '00');
      return g;
    },
  }];
  if (state.ma) {
    MA_SPANS.forEach((span, i) => datasets.push({
      label: `${span}日移動平均`, data: sma(allVals, span).slice(from),
      borderColor: cssVar(i ? '--ma2' : '--ma1'), borderWidth: 1.5, borderDash: [5, 3],
      pointRadius: 0, pointHoverRadius: 0, tension: 0.15, fill: false, spanGaps: true,
    }));
  }
  const bb = bollinger(allVals);
  if (state.bb) {
    const c = cssVar('--bb');
    const line = { borderColor: c, borderWidth: 1, pointRadius: 0, pointHoverRadius: 0, tension: 0.15, spanGaps: true };
    datasets.push(
      { ...line, label: 'BB +2σ', data: bb.upper.slice(from), fill: '+1', backgroundColor: c + '1a' }, // 次の -2σ との間を塗る
      { ...line, label: 'BB −2σ', data: bb.lower.slice(from), fill: false },
      { ...line, label: 'BB 中心（20日）', data: bb.mid.slice(from), fill: false, borderDash: [2, 3] },
    );
  }
  const rsiVals = rsi(allVals);
  if (state.rsi) {
    datasets.push({
      label: 'RSI（14日）', data: rsiVals.slice(from), yAxisID: 'rsi', borderColor: cssVar('--rsi'),
      borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 3, tension: 0.15, fill: false, spanGaps: true,
    });
  }
  drawChart(dates, datasets, {
    legend: state.ma || state.bb || state.rsi,
    withRsi: state.rsi,
    yFmt: v => fmt(v, digits),
    tooltipLabel: c => c.parsed.y == null ? null
      : c.dataset.yAxisID === 'rsi' ? `${c.dataset.label}: ${fmt(c.parsed.y, 1)}`
      : `${c.dataset.label}: ${fmt(c.parsed.y, digits)} ${suffix}`,
  });

  const ind = [state.ma && '移動平均', state.bb && 'ボリンジャーバンド', state.rsi && 'RSI'].filter(Boolean);
  setChartLabel(`${label} の ${periodLabel()} チャート${ind.length ? `（${ind.join('・')}付き）` : ''}`);

  const first = vals[0], last = vals[vals.length - 1];
  const chg = last - first, pct = chg / first * 100;
  const cls = chg > 0 ? 'up' : chg < 0 ? 'down' : '';
  const sign = chg > 0 ? '+' : '';
  let maInfo = '';
  if (state.ma) {
    const m = MA_SPANS.map(s => sma(allVals, s).at(-1));
    maInfo = MA_SPANS.map((s, i) => `<span>${s}日MA: <b>${m[i] == null ? '—' : fmt(m[i], digits)}</b></span>`).join('');
  }
  if (state.bb && bb.upper.at(-1) != null) {
    maInfo += `<span>BB: <b>${fmt(bb.lower.at(-1), digits)} 〜 ${fmt(bb.upper.at(-1), digits)}</b></span>`;
  }
  if (state.rsi && rsiVals.at(-1) != null) {
    const r = rsiVals.at(-1);
    const note = r >= 70 ? '（買われすぎ圏）' : r <= 30 ? '（売られすぎ圏）' : '';
    maInfo += `<span>RSI: <b>${fmt(r, 1)}</b>${note}</span>`;
  }
  $('stats').innerHTML = `
    <span>期間: <b>${dates[0]} 〜 ${dates.at(-1)}</b></span>
    <span>高値: <b>${fmt(Math.max(...vals), digits)}</b></span>
    <span>安値: <b>${fmt(Math.min(...vals), digits)}</b></span>
    <span>期間変化: <b class="${cls}">${sign}${fmt(chg, digits)}（${sign}${fmt(pct)}%）</b></span>${maInfo}`;
}

/* ---------- 比較チャートの通貨 ---------- */
// 線の色：主要通貨は決まった色、その他の通貨は、選ばれた主要通貨が使っていない色を順に割り当てる。
// 同時に選べるのは COMPARE_MAX（= 色の数）までなので、色は重ならない
const PALETTE = CURRENCIES.map(c => c.color);
export function compareColors(codes) {
  const out = {};
  codes.forEach(c => { const m = CURRENCIES.find(x => x.code === c); if (m) out[c] = m.color; });
  const free = PALETTE.filter(p => !Object.values(out).includes(p));
  codes.forEach(c => { if (!out[c]) out[c] = free.shift() ?? PALETTE[0]; });
  return out;
}

// 選択欄：主要通貨は常に並べ、その他の通貨はレート取得後に「その他の通貨」の中に作る（通貨名の取得後も作り直す）
export function buildComparePicks() {
  const majors = CURRENCIES.map(c => c.code);
  const others = state.rates ? Object.keys(state.rates.last).filter(c => c !== 'JPY' && !majors.includes(c)).sort() : [];
  const box = c => `<label class="toggle" title="${esc(curName(c))}"><input type="checkbox" value="${esc(c)}"><span class="sw"></span>${esc(c)}</label>`;
  keepFocus($('compare-main'), () => { $('compare-main').innerHTML = majors.map(box).join(''); });
  keepFocus($('compare-more'), () => { $('compare-more').innerHTML = others.map(box).join(''); });
  $('compare-more-wrap').hidden = !others.length;
  // 選択中のその他の通貨があれば開いておく
  if (state.compare.some(c => others.includes(c))) $('compare-more-wrap').open = true;
  syncComparePicks();
}

// チェック・色見本・上限に達したときの無効化を、state.compare に合わせる
export function syncComparePicks() {
  const colors = compareColors(state.compare);
  const full = state.compare.length >= COMPARE_MAX;
  /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('#compare-picks input')).forEach(i => {
    i.checked = state.compare.includes(i.value);
    i.disabled = full && !i.checked;
    // CSP で style 属性は使えないので、色は JS で付ける。主要通貨は選んでいなくても決まった色を見せる
    const fixed = CURRENCIES.find(c => c.code === i.value)?.color;
    /** @type {HTMLElement} */ (i.nextElementSibling).style.background = colors[i.value] || fixed || 'transparent';
  });
  $('compare-note').textContent = full ? `同時に選べるのは ${COMPARE_MAX} 通貨までです` : '';
}

export function initComparePicks() {
  buildComparePicks();
  $('compare-picks').onchange = () => {
    const inputs = [.../** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('#compare-picks input'))];
    // レート取得前でまだ選択欄にない通貨（保存値・URL の値）は残す
    const notShown = state.compare.filter(c => !inputs.some(i => i.value === c));
    state.compare = [...inputs.filter(i => i.checked).map(i => i.value), ...notShown].slice(0, COMPARE_MAX);
    store.set('compare', state.compare);
    syncComparePicks();
    loadChart();
  };
}

async function loadCompare(req) {
  // レート取得後は、レートにない通貨（古い保存値や URL の値）を除く
  const codes = state.compare.filter(c => !state.rates || c in state.rates.last);
  const colors = compareColors(codes);
  const picks = codes.map(code => ({ code, unit: CURRENCIES.find(c => c.code === code)?.unit, color: colors[code] }));
  if (!picks.length) {
    if (chart) { chart.destroy(); chart = null; }
    syncZoomBtn();
    renderTable();
    setChartLabel('比較チャート（通貨が選ばれていません）');
    $('stats').innerHTML = '<span>比較する通貨を1つ以上選んでください。</span>';
    return;
  }
  // base=JPY で一括取得し、逆数（1外貨あたり円）にしてから期間の始まりを 100 に正規化
  const data = await getChartJSON(`${API}/${ymd(daysAgo(state.days))}..?base=JPY&symbols=${picks.map(c => c.code).join(',')}`);
  if (isStale(req)) return;
  const dates = Object.keys(data.rates).sort();
  const results = [];
  const datasets = picks.map(c => {
    const yen = dates.map(d => 1 / data.rates[d][c.code]);
    const idx = yen.map(v => v / yen[0] * 100);
    results.push({ c, pct: idx[idx.length - 1] - 100 });
    return {
      label: unitLabel(c), data: idx, borderColor: c.color, backgroundColor: c.color,
      borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.15, fill: false,
    };
  });
  drawChart(dates, datasets, {
    legend: true,
    yFmt: v => fmt(v, 1),
    tooltipLabel: c => `${c.dataset.label}: ${fmt(c.parsed.y, 2)}（${c.parsed.y >= 100 ? '+' : ''}${fmt(c.parsed.y - 100)}%）`,
  });
  setChartLabel(`${picks.map(c => c.code).join('・')} の ${periodLabel()} 比較チャート（始点 = 100）`);
  results.sort((a, b) => b.pct - a.pct);
  $('stats').innerHTML = `<span>期間: <b>${dates[0]} 〜 ${dates.at(-1)}</b>（始点 = 100）</span>` +
    results.map(({ c, pct }) => {
      const cls = pct > 0 ? 'up' : pct < 0 ? 'down' : '';
      return `<span>${c.code}: <b class="${cls}">${pct > 0 ? '+' : ''}${fmt(pct)}%</b></span>`;
    }).join('');
}
