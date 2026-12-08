const API = 'https://api.frankfurter.dev/v1';
const CURRENCIES = [
  { code: 'USD', name: '米ドル',       color: '#3b82f6' },
  { code: 'EUR', name: 'ユーロ',       color: '#f59e0b' },
  { code: 'GBP', name: '英ポンド',     color: '#10b981' },
  { code: 'AUD', name: '豪ドル',       color: '#ef4444' },
  { code: 'CAD', name: 'カナダドル',   color: '#a855f7' },
  { code: 'CHF', name: 'スイスフラン', color: '#ec4899' },
  { code: 'CNY', name: '人民元',       color: '#14b8a6' },
  { code: 'KRW', name: '韓国ウォン',   color: '#84cc16', unit: 100 },
];
const PERIODS = [ ['1M', 30], ['3M', 91], ['6M', 182], ['1Y', 365], ['5Y', 1826] ];
const MA_SPANS = [25, 75];
const MA_WARMUP_DAYS = 120; // 75営業日ぶんを確保するための余分な暦日
const NEWS_INTERVAL = 5 * 60 * 1000;
const RATES_INTERVAL = 30 * 60 * 1000;

// 設定は localStorage に保存
const store = {
  get(k, d) { try { const v = localStorage.getItem('fx:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('fx:' + k, JSON.stringify(v)); } catch {} },
};

// 通貨名（日本語名がないものは API の英語名、それもなければコード）
const JP_NAMES = {
  JPY: '日本円', USD: '米ドル', EUR: 'ユーロ', GBP: '英ポンド', AUD: '豪ドル', CAD: 'カナダドル', CHF: 'スイスフラン',
  CNY: '人民元', KRW: '韓国ウォン', NZD: 'NZドル', HKD: '香港ドル', SGD: 'シンガポールドル', SEK: 'スウェーデンクローナ',
  NOK: 'ノルウェークローネ', DKK: 'デンマーククローネ', MXN: 'メキシコペソ', ZAR: '南アフリカランド', TRY: 'トルコリラ',
  INR: 'インドルピー', BRL: 'ブラジルレアル', THB: 'タイバーツ', PLN: 'ポーランドズロチ', IDR: 'インドネシアルピア',
  PHP: 'フィリピンペソ', MYR: 'マレーシアリンギット', CZK: 'チェココルナ', HUF: 'ハンガリーフォリント',
  ILS: 'イスラエルシェケル', ISK: 'アイスランドクローナ', RON: 'ルーマニアレウ', BGN: 'ブルガリアレフ',
};
let apiNames = {};
const curName = code => JP_NAMES[code] || apiNames[code] || code;

// 通貨ペア "BASE/QUOTE"。対円カードの KRW だけ 100 単位で表示
const pairOf = key => {
  const [base, quote] = key.split('/');
  const c = quote === 'JPY' && CURRENCIES.find(x => x.code === base);
  return { key, base, quote, unit: (c && c.unit) || 1 };
};
const pairLabel = p => `${p.unit > 1 ? p.unit : ''}${p.base}/${p.quote}`;
const digitsFor = v => v < 10 ? 4 : 2;

const state = {
  pair: 'USD/JPY',
  watch: store.get('watch', ['EUR/USD', 'GBP/USD', 'AUD/USD']),
  // レート指定: { id, pair, op: '>=' | '<=', target, status: 'waiting' | 'hit', hitDate, hitRate }
  // 前日比:     { id, type: 'pct', pair, dir: 'up' | 'down' | 'both', pct, lastHit, hitRate, hitChg }
  alerts: store.get('alerts', []),
  history: store.get('alertHistory', []), // { at, text }（新しい順）
  days: 91,
  mode: 'single',
  ma: store.get('ma', true),
  bb: store.get('bb', false),
  rsi: store.get('rsi', false),
  newsSaved: store.get('newsSaved', []),
  newsCur: store.get('newsCur', 'all'),
  newsRead: store.get('newsRead', []),
  compare: store.get('compare', ['USD', 'EUR', 'GBP']),
  auto: store.get('auto', true),
  last: { rates: 0, news: 0 },
};
let chart;

const $ = id => document.getElementById(id);
// 端末のローカル日付（toISOString は UTC なので、日本時間の 0〜9 時は前日になってしまう）
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const fmt = (v, d = 2) => v.toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d });
const hhmm = t => new Date(t).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const unitLabel = c => `${c.unit || ''}${c.code}/JPY`;

async function getJSON(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    throw e.name === 'AbortError' ? new Error('タイムアウト') : e;
  } finally { clearTimeout(t); }
}

/* ---------- レート一覧 ---------- */
// state.rates.last / prev は「1円あたりの各通貨」（JPY = 1）。クロスレート = r[quote] / r[base]
function cross(p, which) {
  const r = state.rates?.[which];
  if (!r || !(p.base in r) || !(p.quote in r)) return NaN;
  return p.unit * r[p.quote] / r[p.base];
}

function rateCardBody(p, title) {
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

function selectPair(key) {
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

async function loadRates() {
  chartCache.clear(); // レートを取り直すときはチャートも最新を取る（呼び出し側はこの後 loadChart する）
  const grid = $('rate-grid');
  try {
    // 直近2営業日を取るため10日分を、全通貨まとめて base=JPY で取得
    const data = await getJSON(`${API}/${ymd(daysAgo(10))}..?base=JPY`);
    const dates = Object.keys(data.rates).sort();
    const last = dates.at(-1), prev = dates.at(-2);
    state.rates = { date: last, last: { ...data.rates[last], JPY: 1 }, prev: { ...data.rates[prev], JPY: 1 } };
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

/* ---------- UI 状態の反映 ---------- */
function syncUI() {
  document.querySelectorAll('.rate').forEach(b => b.classList.toggle('active', state.mode === 'single' && b.dataset.key === state.pair));
  document.querySelectorAll('#periods .btn').forEach(b => b.classList.toggle('active', +b.dataset.days === state.days));
  document.querySelectorAll('#modes .btn').forEach(b => b.classList.toggle('active', b.dataset.mode === state.mode));
  const single = state.mode === 'single';
  $('pair').hidden = !single;
  $('ma-wrap').hidden = $('bb-wrap').hidden = $('rsi-wrap').hidden = !single;
  $('compare-picks').hidden = single;
  $('ma').checked = state.ma;
  $('bb').checked = state.bb;
  $('rsi').checked = state.rsi;
  document.querySelectorAll('#compare-picks input').forEach(i => i.checked = state.compare.includes(i.value));
}

/* ---------- チャート ---------- */
// 単純移動平均（データが span 個そろうまでは null）
function sma(vals, span) {
  const out = new Array(vals.length).fill(null);
  let sum = 0;
  vals.forEach((v, i) => {
    sum += v;
    if (i >= span) sum -= vals[i - span];
    if (i >= span - 1) out[i] = sum / span;
  });
  return out;
}

// ボリンジャーバンド（中心 = span 日の単純移動平均、上下 = 中心 ± k × 標準偏差）
function bollinger(vals, span = 20, k = 2) {
  const mid = sma(vals, span);
  const upper = mid.map(() => null), lower = mid.map(() => null);
  mid.forEach((m, i) => {
    if (m == null) return;
    let s = 0;
    for (let j = i - span + 1; j <= i; j++) s += (vals[j] - m) ** 2;
    const sd = Math.sqrt(s / span);
    upper[i] = m + k * sd; lower[i] = m - k * sd;
  });
  return { mid, upper, lower };
}

// RSI（ワイルダーの平滑化）
function rsi(vals, span = 14) {
  const out = vals.map(() => null);
  let gain = 0, loss = 0;
  const calc = () => loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= span) {
      gain += up; loss += dn;
      if (i === span) { gain /= span; loss /= span; out[i] = calc(); }
    } else {
      gain = (gain * (span - 1) + up) / span; loss = (loss * (span - 1) + dn) / span;
      out[i] = calc();
    }
  }
  return out;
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

const hasZoom = !!(window.Chart && Chart.registry.plugins.get('zoom'));
const syncZoomBtn = () => { $('zoom-reset').disabled = !(chart && hasZoom && chart.isZoomedOrPanned()); };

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
    plugins: [crosshair],
  });
  syncZoomBtn();
}

// 表示中（拡大中ならその範囲）のデータを CSV にする
function buildCsv() {
  if (!chart) return null;
  const labels = chart.data.labels, sx = chart.scales.x;
  const from = Math.max(0, Math.ceil(sx.min)), to = Math.min(labels.length - 1, Math.floor(sx.max));
  const ds = chart.data.datasets.filter((d, i) => chart.isDatasetVisible(i));
  const cell = v => /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const rows = [['日付', ...ds.map(d => d.label)]];
  for (let i = from; i <= to; i++) rows.push([labels[i], ...ds.map(d => d.data[i] == null ? '' : +d.data[i].toFixed(6))]);
  const name = state.mode === 'single' ? state.pair.replace('/', '').toLowerCase() : 'compare';
  return {
    text: '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n'), // Excel で文字化けしないよう BOM 付き
    name: `fx-${name}-${labels[from]}_${labels[to]}.csv`,
  };
}

function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// チャート用データのメモリ内キャッシュ（URL ごと）。移動平均などの切り替えやテーマ変更では取り直さない。
// URL には開始日が入るので日付が変われば自然に取り直す。レートの更新時（loadRates）に空にする
const chartCache = new Map();
const CHART_CACHE_MAX = 20;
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

async function loadChart() {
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

  const first = vals[0], last = vals.at(-1);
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

async function loadCompare(req) {
  const picks = CURRENCIES.filter(c => state.compare.includes(c.code));
  if (!picks.length) {
    if (chart) { chart.destroy(); chart = null; }
    syncZoomBtn();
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
    results.push({ c, pct: idx.at(-1) - 100 });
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
  results.sort((a, b) => b.pct - a.pct);
  $('stats').innerHTML = `<span>期間: <b>${dates[0]} 〜 ${dates.at(-1)}</b>（始点 = 100）</span>` +
    results.map(({ c, pct }) => {
      const cls = pct > 0 ? 'up' : pct < 0 ? 'down' : '';
      return `<span>${c.code}: <b class="${cls}">${pct > 0 ? '+' : ''}${fmt(pct)}%</b></span>`;
    }).join('');
}

/* ---------- ニュース ---------- */
// 上から順に試し、最初に取得できたものを使う
const newsSources = q => [
  { name: 'Bing ニュース', feed: `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=ja&cc=JP` },
  { name: 'Google ニュース', feed: `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ja&gl=JP&ceid=JP:ja` },
  // 検索に対応していない経済ニュース全体のフィードなので、為替関連の語で絞り込む
  { name: 'Yahoo!ニュース（経済）', feed: 'https://news.yahoo.co.jp/rss/categories/business.xml', filter: true },
];
const FX_WORDS = /為替|円安|円高|円相場|ドル|ユーロ|ポンド|元安|元高|ウォン|日銀|介入|FRB|ECB|利上げ|利下げ|金利|NY円/;

// Bing のリダイレクト URL から元記事の URL を取り出す
function realLink(link) {
  try {
    const u = new URL(link);
    if (u.hostname.endsWith('bing.com') && u.searchParams.get('url')) return u.searchParams.get('url');
  } catch {}
  return link;
}

// 重複判定用にタイトルを正規化（全角半角・末尾の配信元表記・記号や空白を除去）
function titleKey(t) {
  return String(t || '').normalize('NFKC').toLowerCase()
    .replace(/\s*[-|｜–—]\s*[^-|｜–—]{1,30}$/, '')   // 「… - 配信元」
    .replace(/[（(【\[][^）)】\]]{1,20}[）)】\]]\s*$/, '') // 末尾の（配信元）
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

// http / https の URL だけを通す（javascript: などはリンクにしない）
function safeUrl(s) {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch { return ''; }
}

function dedupe(items) {
  const seenUrl = new Set(), seenTitle = new Set();
  return items.filter(it => {
    const url = it.url.replace(/[?#].*$/, '').replace(/\/$/, '');
    const key = titleKey(it.title);
    if (seenUrl.has(url) || (key && seenTitle.has(key))) return false;
    seenUrl.add(url); if (key) seenTitle.add(key);
    return true;
  });
}

function relTime(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'たった今';
  if (m < 60) return `${m}分前`;
  if (m < 60 * 24) return `${Math.round(m / 60)}時間前`;
  return new Date(ms).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// 通貨での絞り込み（見出しと概要にこの語が含まれる記事だけ表示）
const CUR_WORDS = {
  USD: /(?<![豪ダZ港湾ル])ドル|米国|米[経金雇物C]|米中|日米|FRB|FOMC|パウエル|USD/i,
  EUR: /ユーロ|ECB|欧州|ラガルド|EUR/i,
  GBP: /ポンド|英国|英中銀|英経済|イングランド銀|BOE|GBP/i,
  AUD: /豪|オーストラリア|RBA|AUD/i,
  CAD: /カナダ|加ドル|CAD/i,
  CHF: /スイス|SNB|CHF/i,
  CNY: /人民元|中国|元安|元高|人民銀|CNY/i,
  KRW: /ウォン|韓国|KRW/i,
};
const MAX_READ = 300;
let newsItems = [];

function renderNewsCurChips() {
  $('news-cur').innerHTML = ['all', ...Object.keys(CUR_WORDS)].map(c =>
    `<button class="chip${state.newsCur === c ? ' active' : ''}" data-cur="${c}" aria-pressed="${state.newsCur === c}">${c === 'all' ? 'すべて' : c}</button>`).join('');
  $('news-cur').querySelectorAll('.chip').forEach(b => b.onclick = () => {
    state.newsCur = b.dataset.cur; store.set('newsCur', state.newsCur);
    renderNewsCurChips(); renderNews(newsItems);
  });
}

function renderNews(items) {
  newsItems = items;
  const re = CUR_WORDS[state.newsCur];
  const shown = re ? items.filter(it => re.test((it.title + ' ' + it.desc).normalize('NFKC'))) : items;
  if (!shown.length) {
    $('news').innerHTML = items.length
      ? `<li class="msg">${esc(state.newsCur)} に関係する記事は見つかりませんでした（全 ${items.length} 件中）。</li>` : '';
    return;
  }
  const read = new Set(state.newsRead);
  $('news').innerHTML = shown.map(it => {
    // 保存済みのキャッシュにも古い形の URL が残りうるので、表示の直前でも確かめる
    const url = safeUrl(it.url);
    const host = url ? new URL(url).hostname.replace(/^www\./, '') : '';
    return `<li${read.has(it.url) ? ' class="read"' : ''}>
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a>` : `<span class="title">${esc(it.title)}</span>`}
      <div class="meta">${esc(relTime(it.time))}${host ? '・' + esc(host) : ''}</div>
      ${it.desc && it.desc !== it.title ? `<p>${esc(it.desc)}</p>` : ''}
    </li>`;
  }).join('');
}

const NEWS_TIMEOUT = 8000; // 取得元 1 つあたりの待ち時間
const NEWS_HEDGE = 3000;   // この時間で返事がなければ、待ったまま次の取得元も試し始める

// 戻り値: { items, source, filtered }
//   filtered: true=為替関連で絞り込んだ / false=該当がなく絞り込まずに表示 / undefined=絞り込みなし
// 上の取得元から順に試す。失敗したらすぐ次へ、遅いときは NEWS_HEDGE 後に次も並行して試し、先に取れたものを使う
function fetchNews(q) {
  const srcs = newsSources(q), errors = [];
  return new Promise((resolve, reject) => {
    let next = 0, running = 0, done = false, timer;
    const startNext = () => {
      clearTimeout(timer);
      if (done || next >= srcs.length) return;
      const src = srcs[next++];
      running++;
      timer = setTimeout(startNext, NEWS_HEDGE);
      fetchNewsFrom(src).then(r => {
        if (done) return;
        done = true; clearTimeout(timer); resolve(r);
      }, e => {
        running--;
        errors.push(`${src.name}: ${e.message}`);
        if (done) return;
        if (next < srcs.length) startNext();
        else if (!running) reject(new Error(errors.join(' ／ ')));
      });
    };
    startNext();
  });
}

// 取得元 1 つから記事を取る（取れなければ例外）
async function fetchNewsFrom(src) {
  const j = await getJSON(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(src.feed)}`, NEWS_TIMEOUT);
  if (j.status !== 'ok' || !j.items?.length) throw new Error(j.message || '記事がありません');
  let items = j.items.map(it => ({
    title: it.title,
    url: safeUrl(realLink(it.link)),
    time: Date.parse(String(it.pubDate).replace(' ', 'T') + 'Z') || 0, // rss2json の pubDate は UTC
    desc: (it.description || '').replace(/<[^>]*>/g, '').trim(),
  })).filter(it => it.url); // リンクにできない記事は出さない
  let filtered;
  if (src.filter) {
    const hit = items.filter(it => FX_WORDS.test(it.title + ' ' + it.desc));
    filtered = hit.length > 0;
    if (filtered) items = hit;
  }
  return { items: dedupe(items.sort((a, b) => b.time - a.time)), source: src.name, filtered };
}

// 先頭の取得元以外を使ったときの説明
function newsSourceNote(r) {
  const primary = newsSources('')[0].name;
  if (!r.source || r.source === primary) return '';
  let s = `${primary} から取得できなかったため、${r.source} の記事を表示しています。`;
  if (r.filtered === true) s += '為替関連の記事だけに絞り込んでいます。';
  if (r.filtered === false) s += '為替関連の記事が見つからなかったため、経済ニュースをそのまま表示しています。';
  return s;
}

function showNewsNotice(text) {
  const notice = $('news-notice');
  notice.textContent = text + ' ';
  const btn = document.createElement('button');
  btn.className = 'btn';
  btn.textContent = '再試行';
  btn.onclick = loadNews;
  notice.append(btn);
  notice.hidden = false;
}

// ニュースのキャッシュ（fx:news:<検索語>）は、定番・保存したキーワード・今表示中の語の分だけ残す。
// 削除したキーワードや URL で一度だけ開いた語の分がたまり続けないように
function pruneNewsCache(current) {
  const keep = new Set([...NEWS_PRESETS.map(x => x[1]), ...state.newsSaved, current].map(q => 'fx:news:' + q));
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    keys.filter(k => k?.startsWith('fx:news:') && !keep.has(k)).forEach(k => localStorage.removeItem(k));
  } catch {}
}

let newsReq = 0;
async function loadNews() {
  const q = $('news-q').value;
  const req = ++newsReq;
  const cacheKey = 'news:' + q;
  pruneNewsCache(q);
  const cached = store.get(cacheKey, null);
  const notice = $('news-notice');
  // キャッシュがあれば先に表示しておき、取得できたら差し替える
  if (cached) renderNews(cached.items);
  else $('news').innerHTML = '<li class="msg">ニュースを取得中…</li>';
  notice.hidden = true;
  try {
    const r = await fetchNews(q);
    if (req !== newsReq) return; // 途中で検索語が変わった
    store.set(cacheKey, { at: Date.now(), items: r.items, source: r.source });
    renderNews(r.items);
    state.last.news = Date.now();
    $('news-stamp').textContent = `最終取得 ${hhmm(state.last.news)}・${r.source}`;
    const note = newsSourceNote(r);
    if (note) showNewsNotice(note);
  } catch (e) {
    if (req !== newsReq) return;
    state.last.news = Date.now(); // 失敗時も次の自動更新までは再試行しない
    if (cached) {
      showNewsNotice(`すべての取得元で取得に失敗したため、キャッシュ（取得: ${relTime(cached.at)}）を表示しています（${e.message}）。`);
      $('news-stamp').textContent = `キャッシュ ${hhmm(cached.at)}${cached.source ? '・' + cached.source : ''}`;
    } else {
      $('news').innerHTML = `<li class="msg err">ニュースを取得できませんでした（${esc(e.message)}）。</li>`;
      showNewsNotice('時間をおいて再試行してください。');
      $('news-stamp').textContent = '';
    }
  }
}

/* ---------- 通貨換算 ---------- */
const CONV_CODES = [{ code: 'JPY', name: '日本円' }, ...CURRENCIES];
const convDigits = code => (code === 'JPY' || code === 'KRW') ? 0 : 2;
const fmtMoney = (v, code) => v.toLocaleString('ja-JP', { maximumFractionDigits: convDigits(code), minimumFractionDigits: convDigits(code) });
// 1 単位あたりのレート表示用：小さい値は桁を増やす
const fmtRate = v => v.toLocaleString('ja-JP', { maximumSignificantDigits: 6, minimumSignificantDigits: 4 });

function parseAmount(s) {
  const v = Number(String(s).normalize('NFKC').replace(/[,\s]/g, ''));
  return Number.isFinite(v) && v >= 0 ? v : NaN;
}

function renderConverter() {
  const from = $('conv-from').value, to = $('conv-to').value;
  const amount = parseAmount($('conv-amount').value);
  store.set('conv', { amount: $('conv-amount').value, from, to });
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

/* ---------- ウォッチリスト ---------- */
function saveWatch() { store.set('watch', state.watch); buildPairSelect(); }

// 追加フォームの通貨選択肢（レート取得後に1回だけ作る）
function fillWatchSelects() {
  if ($('watch-base').options.length) return;
  const codes = Object.keys(state.rates.last).sort();
  const opts = codes.map(c => `<option value="${c}">${c}（${esc(curName(c))}）</option>`).join('');
  $('watch-base').innerHTML = opts; $('watch-quote').innerHTML = opts;
  $('watch-base').value = 'EUR'; $('watch-quote').value = 'USD';
}

function renderWatch() {
  const grid = $('watch-grid');
  if (!state.rates) return;
  if (!state.watch.length) { grid.innerHTML = '<div class="msg">通貨ペアを追加してください。</div>'; return; }
  const n = state.watch.length;
  grid.innerHTML = state.watch.map((key, i) => {
    const p = pairOf(key);
    return `<div class="rate watch" data-key="${esc(key)}">
      <button class="watch-main" title="${esc(curName(p.base))} / ${esc(curName(p.quote))}">${rateCardBody(p, `${pairLabel(p)}・${curName(p.base)}/${curName(p.quote)}`)}</button>
      <div class="watch-tools">
        <span class="drag-handle" title="ドラッグで並べ替え" aria-hidden="true">⠿</span>
        <button data-act="left" ${i === 0 ? 'disabled' : ''} aria-label="${esc(key)} を前へ">◀</button>
        <button data-act="right" ${i === n - 1 ? 'disabled' : ''} aria-label="${esc(key)} を後ろへ">▶</button>
        <button data-act="del" aria-label="${esc(key)} を削除">×</button>
      </div>
    </div>`;
  }).join('');
  grid.querySelectorAll('.rate.watch').forEach(card => {
    const key = card.dataset.key;
    card.querySelector('.watch-main').onclick = () => selectPair(key);
    card.querySelectorAll('.watch-tools button').forEach(b => b.onclick = () => {
      const i = state.watch.indexOf(key);
      if (b.dataset.act === 'del') {
        state.watch.splice(i, 1);
      } else {
        const j = b.dataset.act === 'left' ? i - 1 : i + 1;
        [state.watch[i], state.watch[j]] = [state.watch[j], state.watch[i]];
      }
      saveWatch(); renderWatch();
      // 表示中のペアを消したら USD/JPY に戻す
      if (b.dataset.act === 'del' && state.pair === key && !key.endsWith('/JPY')) selectPair('USD/JPY');
      else syncUI();
    });
  });
  grid.querySelectorAll('.drag-handle').forEach(h => h.onpointerdown = e => startWatchDrag(e, h, grid));
  markCards();
  syncUI();
}

// 取っ手をつかんで動かし、指（マウス）の下にあるカードと入れ替えていく。マウスでもタッチでも動く
function startWatchDrag(e, handle, grid) {
  if (e.button !== 0) return;
  e.preventDefault();
  const card = handle.closest('.rate.watch');
  card.classList.add('dragging');
  document.body.classList.add('dragging-watch');
  // カードを DOM 上で動かすと pointer capture が外れるので、window で受ける
  const move = ev => {
    if (ev.pointerId !== e.pointerId) return;
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.rate.watch');
    if (!over || over === card || over.parentNode !== grid) return;
    const cards = [...grid.children];
    grid.insertBefore(card, cards.indexOf(over) < cards.indexOf(card) ? over : over.nextSibling);
  };
  const end = ev => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    card.classList.remove('dragging');
    document.body.classList.remove('dragging-watch');
    const order = [...grid.querySelectorAll('.rate.watch')].map(c => c.dataset.key);
    if (order.join() !== state.watch.join()) { state.watch = order; saveWatch(); }
    renderWatch();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

function addWatch() {
  const base = $('watch-base').value, quote = $('watch-quote').value, key = `${base}/${quote}`;
  const msg = $('watch-msg');
  if (!base || !quote) return;
  if (base === quote) { msg.textContent = '同じ通貨どうしは追加できません'; return; }
  if (state.watch.includes(key)) { msg.textContent = `${key} は登録済みです`; return; }
  msg.textContent = '';
  state.watch.push(key);
  saveWatch(); renderWatch();
}

// チャートの通貨ペア選択欄：対円 + ウォッチリスト
function buildPairSelect() {
  const jpy = CURRENCIES.map(c => {
    const p = pairOf(`${c.code}/JPY`);
    return `<option value="${p.key}">${pairLabel(p)}（${c.name}）</option>`;
  }).join('');
  const watch = state.watch.filter(k => !CURRENCIES.some(c => `${c.code}/JPY` === k)) // 対円と重複するものは除く
    .map(k => { const p = pairOf(k); return `<option value="${esc(k)}">${esc(k)}（${esc(curName(p.base))}/${esc(curName(p.quote))}）</option>`; }).join('');
  const html = `<optgroup label="対円">${jpy}</optgroup>` + (watch ? `<optgroup label="ウォッチリスト">${watch}</optgroup>` : '');
  $('pair').innerHTML = html;
  // URL で指定されたペアが選択肢にないときは、その場だけ追加する
  if (![...$('pair').options].some(o => o.value === state.pair)) {
    const p = pairOf(state.pair);
    $('pair').insertAdjacentHTML('beforeend',
      `<optgroup label="URL で指定"><option value="${esc(p.key)}">${esc(p.key)}（${esc(curName(p.base))}/${esc(curName(p.quote))}）</option></optgroup>`);
  }
  $('pair').value = state.pair;
  // アラートの通貨ペア欄も同じ選択肢（選択中のペアは維持）
  const prev = $('alert-pair').value;
  $('alert-pair').innerHTML = html;
  if (prev && [...$('alert-pair').options].some(o => o.value === prev)) $('alert-pair').value = prev;
}

/* ---------- レートアラート ---------- */
const OP_LABEL = { '>=': '以上', '<=': '以下' };
const isMet = (a, v) => a.op === '>=' ? v >= a.target : v <= a.target;
const saveAlerts = () => store.set('alerts', state.alerts);

const isPct = a => a.type === 'pct';
const DIR_LABEL = { both: '±', up: '+', down: '−' };
const DIR_TEXT = { both: '以上（上下とも）', up: '以上上昇', down: '以上下落' };
const pctCond = a => `前日比 ${DIR_LABEL[a.dir]}${fmt(a.pct)}% ${DIR_TEXT[a.dir]}`;
const dayChg = p => { const v = cross(p, 'last'), b = cross(p, 'prev'); return (v - b) / b * 100; };
const pctMet = (a, chg) => a.dir === 'up' ? chg >= a.pct : a.dir === 'down' ? chg <= -a.pct : Math.abs(chg) >= a.pct;
const firedToday = a => isPct(a) && !!state.rates && a.lastHit === state.rates.date;
const MAX_HISTORY = 50;

// アラートを判定する。レート指定は達成時に 1 回だけ、前日比は基準日ごとに 1 回知らせる
function checkAlerts() {
  if (!state.rates) return;
  const lines = [];
  state.alerts.forEach(a => {
    const p = pairOf(a.pair), v = cross(p, 'last');
    if (isNaN(v)) return;
    if (isPct(a)) {
      if (a.lastHit === state.rates.date) return;
      const chg = dayChg(p);
      if (!pctMet(a, chg)) return;
      Object.assign(a, { lastHit: state.rates.date, hitRate: v, hitChg: chg });
      lines.push(`${pairLabel(p)} が前日比 ${chg > 0 ? '+' : ''}${fmt(chg)}% 動きました（${fmt(v, digitsFor(v))}、条件 ${DIR_LABEL[a.dir]}${fmt(a.pct)}%、基準日 ${a.lastHit}）`);
      return;
    }
    if (a.status !== 'waiting' || !isMet(a, v)) return;
    Object.assign(a, { status: 'hit', hitDate: state.rates.date, hitRate: v });
    const dg = digitsFor(a.target);
    lines.push(`${pairLabel(p)} が ${fmt(a.target, dg)} ${OP_LABEL[a.op]}になりました（${fmt(v, dg)}、基準日 ${a.hitDate}）`);
  });
  if (!lines.length) return;
  saveAlerts();
  const now = Date.now();
  state.history = [...lines.map(text => ({ at: now, text })), ...state.history].slice(0, MAX_HISTORY);
  store.set('alertHistory', state.history);
  renderHistory();
  $('alert-banner-list').innerHTML += lines.map(l => `<li>${esc(l)}</li>`).join('');
  $('alert-banner').hidden = false;
  if ('Notification' in window && Notification.permission === 'granted') lines.forEach(notify);
}

// Android の Chrome は new Notification() を受け付けない（例外になる）ので、
// Service Worker があればその showNotification を使い、なければ従来の方法で出す
async function notify(body) {
  const title = '為替レートアラート';
  const opts = { body, icon: 'fx-icons/icon-192.png', badge: 'fx-icons/icon-192.png' };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification(title, opts); return; }
  } catch {}
  try { new Notification(title, opts); } catch {}
}

function renderAlerts() {
  const box = $('alert-list');
  if (!state.alerts.length) { box.innerHTML = '<div class="msg">アラートはまだありません。</div>'; markCards(); return; }
  box.innerHTML = `<table class="alert-list">
    <thead><tr><th>ペア</th><th>条件</th><th>現在値</th><th>目標まで／前日比</th><th>状態</th><th></th></tr></thead>
    <tbody>${state.alerts.map(a => {
      const p = pairOf(a.pair), v = cross(p, 'last');
      if (isPct(a)) {
        const chg = isNaN(v) ? NaN : dayChg(p), today = firedToday(a);
        const st = today ? `<span class="badge hit">発動 ${esc(a.lastHit)}（${a.hitChg > 0 ? '+' : ''}${fmt(a.hitChg)}%）</span>`
          : `<span class="badge">監視中${a.lastHit ? `（前回 ${esc(a.lastHit)}）` : ''}</span>`;
        return `<tr class="${today ? 'hit' : ''}">
          <td data-label="ペア"><b>${esc(pairLabel(p))}</b></td>
          <td data-label="条件">${esc(pctCond(a))}</td>
          <td data-label="現在値">${isNaN(v) ? '—' : fmt(v, digitsFor(v))}</td>
          <td data-label="前日比">${isNaN(chg) ? '—' : `<span class="${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}">${chg > 0 ? '+' : ''}${fmt(chg)}%</span>`}</td>
          <td data-label="状態">${st}</td>
          <td class="ops"><button class="btn" data-act="del" data-id="${a.id}" aria-label="${esc(pairLabel(p))} のアラートを削除">削除</button></td>
        </tr>`;
      }
      const dg = digitsFor(a.target);
      const dist = isNaN(v) ? '—' : `${a.target >= v ? '+' : ''}${fmt((a.target - v) / v * 100)}%`;
      const st = a.status === 'hit'
        ? `<span class="badge hit">達成 ${esc(a.hitDate)}（${fmt(a.hitRate, dg)}）</span>`
        : '<span class="badge">待機中</span>';
      return `<tr class="${a.status === 'hit' ? 'hit' : ''}">
        <td data-label="ペア"><b>${esc(pairLabel(p))}</b></td>
        <td data-label="条件">${fmt(a.target, dg)} ${OP_LABEL[a.op]}</td>
        <td data-label="現在値">${isNaN(v) ? '—' : fmt(v, dg)}</td>
        <td data-label="目標まで">${a.status === 'hit' ? '—' : dist}</td>
        <td data-label="状態">${st}</td>
        <td class="ops">
          ${a.status === 'hit' ? `<button class="btn" data-act="rearm" data-id="${a.id}">再設定</button>` : ''}
          <button class="btn" data-act="del" data-id="${a.id}" aria-label="${esc(pairLabel(p))} のアラートを削除">削除</button>
        </td>
      </tr>`;
    }).join('')}</tbody></table>`;
  box.querySelectorAll('button[data-act]').forEach(b => b.onclick = () => {
    const a = state.alerts.find(x => x.id === +b.dataset.id);
    if (!a) return;
    if (b.dataset.act === 'del') {
      state.alerts = state.alerts.filter(x => x !== a);
      $('alert-msg').textContent = '';
    } else {
      // 今も条件を満たしているなら、待機中に戻すとすぐ再達成するので戻さない
      const v = cross(pairOf(a.pair), 'last');
      if (!isNaN(v) && isMet(a, v)) { $('alert-msg').textContent = '現在のレートも条件を満たしているため再設定できません。新しい目標で追加してください。'; return; }
      Object.assign(a, { status: 'waiting', hitDate: null, hitRate: null });
      $('alert-msg').textContent = '';
    }
    saveAlerts(); renderAlerts();
  });
  markCards();
}

function addAlert() {
  const msg = $('alert-msg');
  const pair = $('alert-pair').value, op = $('alert-op').value;
  const target = parseAmount($('alert-target').value);
  if (!pair) return;
  if ($('alert-type').value === 'pct') {
    const dir = $('alert-dir').value;
    if (isNaN(target) || target <= 0 || target >= 100) { msg.textContent = '変動率を 0 より大きく 100 未満の数値（%）で入力してください'; return; }
    if (state.alerts.some(a => isPct(a) && a.pair === pair && a.dir === dir && a.pct === target)) {
      msg.textContent = '同じアラートが登録済みです'; return;
    }
    msg.textContent = '';
    state.alerts.push({ id: Date.now(), type: 'pct', pair, dir, pct: target, lastHit: null, hitRate: null, hitChg: null });
    checkAlerts(); // 今日の値動きがすでに条件を満たしていれば、その場で知らせる
    saveAlerts(); renderAlerts();
    return;
  }
  if (isNaN(target) || target <= 0) { msg.textContent = '目標レートを正の数値で入力してください'; return; }
  const v = cross(pairOf(pair), 'last');
  if (!isNaN(v) && isMet({ op, target }, v)) {
    msg.textContent = `現在値 ${fmt(v, digitsFor(v))} で既に条件を満たしているため追加しません`;
    return;
  }
  if (state.alerts.some(a => !isPct(a) && a.pair === pair && a.op === op && a.target === target && a.status === 'waiting')) {
    msg.textContent = '同じアラートが登録済みです'; return;
  }
  msg.textContent = '';
  state.alerts.push({ id: Date.now(), pair, op, target, status: 'waiting', hitDate: null, hitRate: null });
  saveAlerts(); renderAlerts();
}

// 目標レート欄に現在値（前日比なら 1%）を入れる
function prefillAlertTarget() {
  if ($('alert-type').value === 'pct') {
    $('alert-target').value = '1.0';
  } else {
    const v = cross(pairOf($('alert-pair').value), 'last');
    $('alert-target').value = isNaN(v) ? '' : v.toFixed(digitsFor(v));
  }
  $('alert-msg').textContent = '';
}

// 種類に合わせて入力欄を切り替える
function syncAlertForm() {
  const pct = $('alert-type').value === 'pct';
  $('alert-op').hidden = pct;
  $('alert-dir').hidden = !pct;
  $('alert-unit').hidden = !pct;
  $('alert-target').setAttribute('aria-label', pct ? '変動率（%）' : '目標レート');
}

function renderHistory() {
  const ul = $('alert-history');
  $('history-clear').disabled = !state.history.length;
  if (!state.history.length) { ul.innerHTML = '<li class="msg">まだ発動していません。</li>'; return; }
  const when = t => new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  ul.innerHTML = state.history.map(h => `<li><time datetime="${new Date(h.at).toISOString()}">${esc(when(h.at))}</time><span>${esc(h.text)}</span></li>`).join('');
}

// カードに 🔔（監視中）/ 強調（達成・本日発動）を付ける
function markCards() {
  document.querySelectorAll('.rate[data-key]').forEach(card => {
    const mine = state.alerts.filter(a => a.pair === card.dataset.key);
    card.classList.toggle('alert-hit', mine.some(a => a.status === 'hit' || firedToday(a)));
    const label = card.querySelector('.pair');
    if (!label) return;
    label.querySelector('.bell')?.remove();
    const waiting = mine.filter(a => isPct(a) || a.status === 'waiting').length;
    if (waiting) label.insertAdjacentHTML('beforeend', `<span class="bell" title="待機中のアラート ${waiting} 件">🔔</span>`);
  });
}

function syncPermButton() {
  $('alert-perm').hidden = !('Notification' in window) || Notification.permission !== 'default';
}

/* ---------- 自動更新 ---------- */
// ECB の参照レートは営業日の 16:00（中央ヨーロッパ時間）ごろに 1 日 1 回出る。
// 表示中の基準日の翌営業日 16:00 になるまでは新しいレートは出ないので、取りに行かない
const ECB_PUBLISH_HOUR = 16;
const berlinNow = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
};
// 基準日の次の平日（祝日は考えない。祝日はその後も 30 分ごとに確かめるだけ）
function nextBusinessDay(date) {
  const d = new Date(date + 'T00:00:00Z');
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}
function newRatesMayExist() {
  if (!state.rates?.date) return true;
  const next = nextBusinessDay(state.rates.date), now = berlinNow();
  return now.date > next || (now.date === next && now.hour >= ECB_PUBLISH_HOUR);
}

// 30秒ごとに期限切れかを確認し、タブが非表示の間は何もしない
function autoTick() {
  if (!state.auto || document.hidden) return;
  const now = Date.now();
  if (state.last.news && now - state.last.news >= NEWS_INTERVAL) loadNews();
  if (state.last.rates && now - state.last.rates >= RATES_INTERVAL && newRatesMayExist()) { loadRates(); loadChart(); }
}
setInterval(autoTick, 30 * 1000);
document.addEventListener('visibilitychange', autoTick); // タブに戻ったら期限切れ分を即更新

/* ---------- 初期化 ---------- */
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
    document.querySelectorAll('#theme .btn').forEach(b => {
      const on = b.dataset.themePref === pref;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    // チャートは配色を描画時に読むので、テーマが変わったら描き直す
    if (changed && chart) loadChart();
  };
  document.querySelectorAll('#theme .btn').forEach(b => b.onclick = () => {
    pref = b.dataset.themePref; store.set('theme', pref); apply();
  });
  mq.addEventListener('change', () => { if (pref === 'auto') apply(); });
  apply();
}

/* ---------- PWA（ホーム画面に追加・オフライン） ---------- */
{
  // Service Worker は https か localhost のときだけ使える。対象はこのダッシュボードの URL だけに限定
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('fx-sw.js', { scope: './fx-dashboard' }).catch(() => {});
  }
  // Chrome / Edge のインストール案内（iPhone の Safari は共有メニューの「ホーム画面に追加」を使う）
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
  window.addEventListener('appinstalled', () => { installEvent = null; $('install').hidden = true; });
  $('install').onclick = async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => {});
    installEvent = null; $('install').hidden = true;
  };
  // オフライン表示。つながったら最新データを取り直す
  const syncOnline = () => { $('offline').hidden = navigator.onLine; };
  window.addEventListener('offline', syncOnline);
  window.addEventListener('online', () => { syncOnline(); loadRates(); loadChart(); loadNews(); });
  syncOnline();
}

/* ---------- セクションの折りたたみ ---------- */
{
  const sections = [...document.querySelectorAll('section[data-sec]')];
  const collapsed = new Set(store.get('collapsed', []));
  const apply = sec => {
    const isCol = collapsed.has(sec.dataset.sec);
    sec.classList.toggle('collapsed', isCol);
    const btn = sec.querySelector('.sec-toggle');
    btn.setAttribute('aria-expanded', String(!isCol));
    // たたんでいる間に描き直したチャートは大きさ 0 になっているので、開いたら合わせ直す
    if (!isCol && sec.dataset.sec === 'chart' && chart) requestAnimationFrame(() => chart?.resize());
  };
  const save = () => store.set('collapsed', [...collapsed]);
  sections.forEach(sec => {
    sec.querySelector('.sec-toggle').onclick = () => {
      const id = sec.dataset.sec;
      collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
      apply(sec); save();
    };
    apply(sec);
  });
  $('expand-all').onclick = () => { collapsed.clear(); sections.forEach(apply); save(); };
  $('collapse-all').onclick = () => { sections.forEach(s => collapsed.add(s.dataset.sec)); sections.forEach(apply); save(); };
}

/* ---------- ニュースの検索キーワード（定番 + 保存したもの） ---------- */
const NEWS_PRESETS = [ // [URL 用の名前, 検索語, 表示名]
  ['fx', '為替', '為替全般'], ['usdjpy', 'ドル円', 'ドル円'], ['eurjpy', 'ユーロ円', 'ユーロ円'],
  ['yen', '円安 OR 円高', '円安・円高'], ['boj', '日銀 為替', '日銀・介入'],
];
const MAX_SAVED_KW = 20;

function buildNewsSelect(selected) {
  const sel = $('news-q');
  const cur = selected ?? sel.value ?? NEWS_PRESETS[0][1];
  let html = NEWS_PRESETS.map(([, q, l]) => `<option value="${esc(q)}">${esc(l)}</option>`).join('');
  if (state.newsSaved.length) {
    html += `<optgroup label="保存したキーワード">${state.newsSaved.map(q => `<option value="${esc(q)}">${esc(q)}</option>`).join('')}</optgroup>`;
  }
  // URL で指定された未保存のキーワードは、その場だけ選択肢に加える
  if (cur && !NEWS_PRESETS.some(x => x[1] === cur) && !state.newsSaved.includes(cur)) {
    html += `<optgroup label="URL で指定"><option value="${esc(cur)}">${esc(cur)}</option></optgroup>`;
  }
  sel.innerHTML = html;
  sel.value = cur || NEWS_PRESETS[0][1];
  $('news-kw-del').hidden = !state.newsSaved.includes(sel.value);
}

function saveKeyword() {
  const q = $('news-kw').value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!q) return;
  if (!NEWS_PRESETS.some(x => x[1] === q) && !state.newsSaved.includes(q)) {
    state.newsSaved = [...state.newsSaved, q].slice(-MAX_SAVED_KW);
    store.set('newsSaved', state.newsSaved);
  }
  $('news-kw').value = '';
  buildNewsSelect(q); writeHash(); loadNews();
}

function deleteKeyword() {
  const q = $('news-q').value;
  state.newsSaved = state.newsSaved.filter(x => x !== q);
  store.set('newsSaved', state.newsSaved);
  buildNewsSelect(NEWS_PRESETS[0][1]); writeHash(); loadNews();
}

// 開いた記事を既読にする（新しいものから MAX_READ 件を記憶）
function markRead(url) {
  state.newsRead = [url, ...state.newsRead.filter(u => u !== url)].slice(0, MAX_READ);
  store.set('newsRead', state.newsRead);
}

/* ---------- データ管理（設定の書き出し・読み込み） ---------- */
const isBool = v => typeof v === 'boolean';
const isStr = v => typeof v === 'string';
const isStrArr = v => Array.isArray(v) && v.every(isStr);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isPairKey = k => isStr(k) && /^([A-Z]{3})\/(?!\1)[A-Z]{3}$/.test(k);
const isDateStr = v => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const orNull = check => v => v === null || v === undefined || check(v);
const isTime = v => isNum(v) && !isNaN(new Date(v).getTime()); // toISOString が例外にならない範囲
const isCurCode = v => CURRENCIES.some(c => c.code === v);
// アラート 1 件の形。描画や判定で使う項目がすべて正しい型か確かめる（壊れたファイルで画面が止まらないように）
const isAlert = a => isObj(a) && isNum(a.id) && isPairKey(a.pair) && (isPct(a)
  ? ['both', 'up', 'down'].includes(a.dir) && isNum(a.pct) && a.pct > 0 && a.pct < 100
    && orNull(isDateStr)(a.lastHit) && orNull(isNum)(a.hitRate) && orNull(isNum)(a.hitChg)
  : a.type === undefined && ['>=', '<='].includes(a.op) && isNum(a.target) && a.target > 0
    && ['waiting', 'hit'].includes(a.status) && orNull(isDateStr)(a.hitDate) && orNull(isNum)(a.hitRate)
    && (a.status === 'waiting' || (isDateStr(a.hitDate) && isNum(a.hitRate))));
// 書き出す項目と、読み込むときの形のチェック（ニュースのキャッシュ fx:news:* は対象外）
const SETTINGS = {
  theme: v => ['auto', 'light', 'dark'].includes(v),
  auto: isBool, ma: isBool, bb: isBool, rsi: isBool,
  compare: v => isStrArr(v) && v.every(isCurCode),
  watch: v => isStrArr(v) && v.every(isPairKey) && new Set(v).size === v.length,
  alerts: v => Array.isArray(v) && v.every(isAlert) && new Set(v.map(a => a.id)).size === v.length, // id は削除・再設定で使うので重複不可
  alertHistory: v => Array.isArray(v) && v.every(h => isObj(h) && isTime(h.at) && isStr(h.text)),
  collapsed: isStrArr,
  conv: v => isObj(v) && isStr(v.amount) && [v.from, v.to].every(c => CONV_CODES.some(x => x.code === c)),
  newsSaved: isStrArr, newsCur: v => v === 'all' || v in CUR_WORDS, newsRead: isStrArr,
};

function exportSettings() {
  const settings = {};
  Object.keys(SETTINGS).forEach(k => { const v = store.get(k, undefined); if (v !== undefined) settings[k] = v; });
  const out = { app: 'fx-dashboard', version: 1, exportedAt: new Date().toISOString(), settings };
  download(JSON.stringify(out, null, 2), `fx-dashboard-settings-${ymd(new Date())}.json`, 'application/json');
  $('data-msg').textContent = `${Object.keys(settings).length} 項目を書き出しました。`;
}

async function importSettings(file) {
  const msg = $('data-msg');
  try {
    let j;
    try { j = JSON.parse(await file.text()); } catch { throw new Error('JSON として読めません'); }
    if (j?.app !== 'fx-dashboard' || !j.settings || typeof j.settings !== 'object') throw new Error('fx-dashboard の設定ファイルではありません');
    const ok = Object.keys(SETTINGS).filter(k => k in j.settings && SETTINGS[k](j.settings[k]));
    const skipped = Object.keys(j.settings).filter(k => !ok.includes(k));
    if (!ok.length) throw new Error('読み込める項目がありません');
    const note = skipped.length ? `\n（形式が合わない ${skipped.length} 項目は読み込みません: ${skipped.join(', ')}）` : '';
    if (!confirm(`設定 ${ok.length} 項目を読み込み、今の設定を置き換えます。よろしいですか？${note}`)) return;
    Object.keys(SETTINGS).forEach(k => { try { localStorage.removeItem('fx:' + k); } catch {} });
    ok.forEach(k => store.set(k, j.settings[k]));
    location.reload();
  } catch (e) {
    msg.innerHTML = `<span class="err">読み込めませんでした（${esc(e.message)}）</span>`;
  }
}

buildPairSelect();
buildNewsSelect(NEWS_PRESETS[0][1]);
renderNewsCurChips();
$('news-kw-add').onclick = saveKeyword;
$('news-kw').onkeydown = e => { if (e.key === 'Enter') saveKeyword(); };
$('news-kw-del').onclick = deleteKeyword;
// 左クリック・中クリックで開いた記事を既読に
['click', 'auxclick'].forEach(t => $('news').addEventListener(t, e => {
  const a = e.target.closest('a');
  if (!a) return;
  markRead(a.getAttribute('href'));
  a.closest('li')?.classList.add('read');
}));
$('export-settings').onclick = exportSettings;
$('import-settings').onclick = () => $('import-file').click();
$('import-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importSettings(f); };
$('bb').onchange = e => { state.bb = e.target.checked; store.set('bb', state.bb); loadChart(); };
$('rsi').onchange = e => { state.rsi = e.target.checked; store.set('rsi', state.rsi); loadChart(); };
$('zoom-reset').onclick = () => { chart?.resetZoom(); syncZoomBtn(); };
$('csv').onclick = () => { const c = buildCsv(); if (c) download(c.text, c.name, 'text/csv'); };
$('alert-type').onchange = () => { syncAlertForm(); prefillAlertTarget(); };
$('history-clear').onclick = () => {
  if (!confirm('アラートの発動履歴をすべて消去します。よろしいですか？')) return;
  state.history = []; store.set('alertHistory', []); renderHistory();
};
syncAlertForm();
renderHistory();
$('alert-pair').onchange = () => { if ($('alert-type').value !== 'pct') prefillAlertTarget(); };
$('alert-op').onchange = () => $('alert-msg').textContent = '';
$('alert-add').onclick = addAlert;
$('alert-target').onkeydown = e => { if (e.key === 'Enter') addAlert(); };
$('alert-banner-close').onclick = () => { $('alert-banner').hidden = true; $('alert-banner-list').innerHTML = ''; };
$('alert-perm').onclick = async () => { try { await Notification.requestPermission(); } catch {} syncPermButton(); };
syncPermButton();
renderAlerts();
$('watch-add').onclick = addWatch;
['watch-base', 'watch-quote'].forEach(id => $(id).onchange = () => $('watch-msg').textContent = '');
// 英語の通貨名（日本語名がない通貨用）。失敗してもコード表示で動く
getJSON(`${API}/currencies`).then(n => {
  apiNames = n;
  // レート取得が先に終わっていたら、名前付きで作り直す
  if (state.rates) { $('watch-base').innerHTML = ''; fillWatchSelects(); renderWatch(); buildPairSelect(); }
}).catch(() => {});
$('pair').onchange = e => { state.pair = e.target.value; syncUI(); loadChart(); };
$('periods').innerHTML = PERIODS.map(([l, d]) => `<button class="btn" data-days="${d}">${l}</button>`).join('');
document.querySelectorAll('#periods .btn').forEach(b => b.onclick = () => { state.days = +b.dataset.days; syncUI(); loadChart(); });
document.querySelectorAll('#modes .btn').forEach(b => b.onclick = () => { state.mode = b.dataset.mode; syncUI(); loadChart(); });
$('ma').onchange = e => { state.ma = e.target.checked; store.set('ma', state.ma); loadChart(); };
$('compare-picks').innerHTML = CURRENCIES.map(c =>
  `<label class="toggle"><input type="checkbox" value="${c.code}"><span class="sw" style="background:${c.color}"></span>${c.code}</label>`).join('');
document.querySelectorAll('#compare-picks input').forEach(i => i.onchange = () => {
  state.compare = [...document.querySelectorAll('#compare-picks input:checked')].map(x => x.value);
  store.set('compare', state.compare);
  loadChart();
});
{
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
$('auto').checked = state.auto;
$('auto').onchange = e => { state.auto = e.target.checked; store.set('auto', state.auto); autoTick(); };
$('reload-rates').onclick = () => { loadRates(); loadChart(); };
$('reload-news').onclick = loadNews;
$('news-q').onchange = () => { $('news-kw-del').hidden = !state.newsSaved.includes($('news-q').value); writeHash(); loadNews(); };

/* ---------- 表示状態を URL に残す ----------
   例: #pair=EURUSD&p=1Y&bb=1&rsi=1 ／ #mode=compare&c=USD,EUR&p=6M&ma=0&news=boj ／ #news=FOMC
   ma と news は既定値（移動平均あり・為替全般）のとき、bb と rsi はオフのときは省く。
   news は定番なら短い名前、保存したキーワードならその語をそのまま入れる */
function writeHash() {
  const p = new URLSearchParams();
  if (state.mode === 'compare') { p.set('mode', 'compare'); p.set('c', state.compare.join(',')); }
  else p.set('pair', state.pair.replace('/', ''));
  const per = PERIODS.find(([, d]) => d === state.days);
  if (per) p.set('p', per[0]);
  if (!state.ma) p.set('ma', '0');
  if (state.bb) p.set('bb', '1');
  if (state.rsi) p.set('rsi', '1');
  const q = $('news-q').value, pre = NEWS_PRESETS.find(x => x[1] === q);
  if (pre) { if (pre[0] !== 'fx') p.set('news', pre[0]); }
  else if (q) p.set('news', q);
  const h = '#' + p.toString().replace(/%2C/g, ',');
  if (location.hash !== h) history.replaceState(null, '', h); // 履歴は増やさない
}

// URL の内容を state に反映する。URL の値はその場の表示だけに使い、保存済みの設定は変えない
function applyHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const pair = (p.get('pair') || '').toUpperCase();
  if (/^[A-Z]{6}$/.test(pair) && pair.slice(0, 3) !== pair.slice(3)) state.pair = `${pair.slice(0, 3)}/${pair.slice(3)}`;
  state.mode = p.get('mode') === 'compare' ? 'compare' : 'single';
  const per = PERIODS.find(([l]) => l === (p.get('p') || '').toUpperCase());
  if (per) state.days = per[1];
  if (p.has('c')) {
    const c = p.get('c').toUpperCase().split(',').filter(x => CURRENCIES.some(y => y.code === x));
    if (c.length) state.compare = c;
  }
  state.ma = p.get('ma') !== '0';
  state.bb = p.get('bb') === '1';
  state.rsi = p.get('rsi') === '1';
  const nv = (p.get('news') || '').trim().slice(0, 40);
  const pre = NEWS_PRESETS.find(x => x[0] === nv);
  buildNewsSelect(pre ? pre[1] : nv || NEWS_PRESETS[0][1]);
}

if (location.hash.length > 1) { applyHash(); buildPairSelect(); }
// アドレスバーで # 以降を書き換えたとき
window.addEventListener('hashchange', () => {
  const news = $('news-q').value;
  applyHash(); buildPairSelect(); syncUI(); loadChart();
  if ($('news-q').value !== news) loadNews();
});
syncUI();

loadRates();
loadChart();
loadNews();
