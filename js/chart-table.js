// チャートの CSV と数値の表（画面読み上げでも個々の値を確かめられるように）
import { $, fmt, esc, digitsFor } from './util.js';
import { state } from './state.js';

// 表示中のチャート（chart.js が bindChart で渡す。import し合わないよう、関数で受け取る）
/** @type {() => any} */
let getChart = () => null;
export const bindChart = (/** @type {() => any} */ fn) => { getChart = fn; };

// CSV の 1 セル（, " 改行を含むときは "" で囲む）
export const csvCell = (/** @type {any} */ v) => /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);

// 系列（Chart.js の dataset のうち、ここで使う項目。Chart.js は型定義を同梱していないので chart は any）
/** @typedef {{ label: string, data: (number | null)[], yAxisID?: string }} Series */

// 表示中（拡大中ならその範囲）の日付の範囲と、表示中の系列。CSV と表で共有する
/** @param {any} chart */
function visibleData(chart) {
  /** @type {string[]} */
  const labels = chart.data.labels;
  const sx = chart.scales.x;
  const from = Math.max(0, Math.ceil(sx.min)), to = Math.min(labels.length - 1, Math.floor(sx.max));
  /** @type {Series[]} */
  const ds = chart.data.datasets.filter((/** @type {Series} */ d, /** @type {number} */ i) => chart.isDatasetVisible(i));
  return { labels, from, to, ds };
}

// 表示中のデータを CSV にする
export function buildCsv() {
  const chart = getChart();
  if (!chart) return null;
  const { labels, from, to, ds } = visibleData(chart);
  /** @type {(string | number)[][]} */
  const rows = [['日付', ...ds.map(d => d.label)]];
  for (let i = from; i <= to; i++) rows.push([labels[i], ...ds.map(d => { const v = d.data[i]; return v == null ? '' : +v.toFixed(6); })]);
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
/** @type {(d: Series) => number} */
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
  const chart = getChart();
  if (!chart) { box.innerHTML = '<div class="msg">表示するデータがありません。</div>'; return; }
  const { labels, from, to, ds } = visibleData(chart);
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
export const tableSync = { id: 'tableSync', afterUpdate: queueTable };

export function toggleTable() {
  tableOpen = !tableOpen;
  $('chart-table').hidden = !tableOpen;
  $('table-toggle').setAttribute('aria-expanded', String(tableOpen));
  $('table-toggle').textContent = tableOpen ? '表を閉じる' : '表で見る';
  renderTable();
}
