/* 表示状態を URL に残す
   例: #pair=EURUSD&p=1Y&bb=1&rsi=1 ／ #mode=compare&c=USD,EUR&p=6M&ma=0&news=boj ／ #news=FOMC
       #pair=USDJPY&p=3M&conv=JPYNZD&amt=5000（換算: 5,000 JPY → NZD）
   ma と news は既定値（移動平均あり・為替全般）のとき、bb と rsi はオフのとき、
   conv と amt は既定値（JPY → USD・10,000）のときは省く（読むときは、ない項目は今の表示のまま）。
   news は定番なら短い名前、保存したキーワードならその語をそのまま入れる */
import { PERIODS, NEWS_PRESETS, CONV_DEFAULT } from './config.js';
import { cleanCompare } from './validate.js';
import { $, parseAmount } from './util.js';
import { state } from './state.js';
import { buildNewsSelect } from './news.js';

/** 換算の値（URL に書いてある項目だけ） @typedef {{ amount?: number, from?: string, to?: string }} ConvHash */
/**
 * parseHash の戻り値。pair・days・compare は URL に正しい値があるときだけ入る
 * @typedef {{ mode: string, pair?: string, days?: number, compare?: string[],
 *   ma: boolean, bb: boolean, rsi: boolean, newsQ: string, conv: ConvHash }} HashState
 */

// 状態（と表示中のニュースの検索語、換算の { amount, from, to }）から # 以降を作る
/**
 * @param {{ mode: string, compare: string[], pair: string, days: number, ma: boolean, bb: boolean, rsi: boolean }} s
 * @param {string} newsQ @param {ConvHash} [conv]
 */
export function hashFor(s, newsQ, conv) {
  const p = new URLSearchParams();
  if (s.mode === 'compare') { p.set('mode', 'compare'); p.set('c', s.compare.join(',')); }
  else p.set('pair', s.pair.replace('/', ''));
  const per = PERIODS.find(([, d]) => d === s.days);
  if (per) p.set('p', per[0]);
  if (!s.ma) p.set('ma', '0');
  if (s.bb) p.set('bb', '1');
  if (s.rsi) p.set('rsi', '1');
  const pre = NEWS_PRESETS.find(x => x[1] === newsQ);
  if (pre) { if (pre[0] !== 'fx') p.set('news', pre[0]); }
  else if (newsQ) p.set('news', newsQ);
  if (conv?.from && conv?.to) {
    if (conv.from + conv.to !== CONV_DEFAULT.from + CONV_DEFAULT.to) p.set('conv', conv.from + conv.to);
    if (Number.isFinite(conv.amount) && conv.amount !== CONV_DEFAULT.amount) p.set('amt', String(conv.amount));
  }
  return '#' + p.toString().replace(/%2C/g, ',');
}

// # 以降を読み、状態に入れる値とニュースの検索語を返す。不正な値は無視する
/** @param {string} hash */
export function parseHash(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  // 残りの必須の項目（ma・bb・rsi・newsQ・conv）は下で必ず入れる
  const out = /** @type {HashState} */ ({ mode: p.get('mode') === 'compare' ? 'compare' : 'single' });
  const pair = (p.get('pair') || '').toUpperCase();
  if (/^[A-Z]{6}$/.test(pair) && pair.slice(0, 3) !== pair.slice(3)) out.pair = `${pair.slice(0, 3)}/${pair.slice(3)}`;
  const per = PERIODS.find(([l]) => l === (p.get('p') || '').toUpperCase());
  if (per) out.days = per[1];
  if (p.has('c')) {
    const c = cleanCompare((p.get('c') ?? '').toUpperCase().split(','));
    if (c.length) out.compare = c;
  }
  out.ma = p.get('ma') !== '0';
  out.bb = p.get('bb') === '1';
  out.rsi = p.get('rsi') === '1';
  const nv = (p.get('news') || '').trim().slice(0, 40);
  const pre = NEWS_PRESETS.find(x => x[0] === nv);
  out.newsQ = pre ? pre[1] : nv || NEWS_PRESETS[0][1];
  // 換算：書いてある項目だけ返す（ないときは今の表示のまま。以前の版の URL で保存した換算が消えないように）。
  // 通貨がレートにあるかは、レート取得後に画面側で確かめる
  const cv = (p.get('conv') || '').toUpperCase(), amt = p.get('amt') || '';
  out.conv = {};
  if (/^\d+(\.\d+)?$/.test(amt) && Number.isFinite(+amt)) out.conv.amount = +amt;
  if (/^[A-Z]{6}$/.test(cv)) Object.assign(out.conv, { from: cv.slice(0, 3), to: cv.slice(3) });
  return out;
}

export function writeHash() {
  const conv = { amount: parseAmount($('conv-amount').value), from: $('conv-from').value, to: $('conv-to').value };
  const h = hashFor(state, $('news-q').value, conv);
  if (location.hash !== h) history.replaceState(null, '', h); // 履歴は増やさない
}

// URL の内容を state に反映し、換算の値を返す（画面への反映は呼び出し側）。
// URL の値はその場の表示だけに使い、保存済みの設定は変えない
export function applyHash() {
  const { newsQ, conv, ...s } = parseHash(location.hash);
  Object.assign(state, s);
  buildNewsSelect(newsQ);
  return { conv };
}
