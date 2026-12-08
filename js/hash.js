/* 表示状態を URL に残す
   例: #pair=EURUSD&p=1Y&bb=1&rsi=1 ／ #mode=compare&c=USD,EUR&p=6M&ma=0&news=boj ／ #news=FOMC
   ma と news は既定値（移動平均あり・為替全般）のとき、bb と rsi はオフのときは省く。
   news は定番なら短い名前、保存したキーワードならその語をそのまま入れる */
import { CURRENCIES, PERIODS, NEWS_PRESETS } from './config.js';
import { $ } from './util.js';
import { state } from './state.js';
import { buildNewsSelect } from './news.js';

// 状態（と表示中のニュースの検索語）から # 以降を作る
export function hashFor(s, newsQ) {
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
  return '#' + p.toString().replace(/%2C/g, ',');
}

// # 以降を読み、状態に入れる値とニュースの検索語を返す。不正な値は無視する
export function parseHash(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const out = { mode: p.get('mode') === 'compare' ? 'compare' : 'single' };
  const pair = (p.get('pair') || '').toUpperCase();
  if (/^[A-Z]{6}$/.test(pair) && pair.slice(0, 3) !== pair.slice(3)) out.pair = `${pair.slice(0, 3)}/${pair.slice(3)}`;
  const per = PERIODS.find(([l]) => l === (p.get('p') || '').toUpperCase());
  if (per) out.days = per[1];
  if (p.has('c')) {
    const c = p.get('c').toUpperCase().split(',').filter(x => CURRENCIES.some(y => y.code === x));
    if (c.length) out.compare = c;
  }
  out.ma = p.get('ma') !== '0';
  out.bb = p.get('bb') === '1';
  out.rsi = p.get('rsi') === '1';
  const nv = (p.get('news') || '').trim().slice(0, 40);
  const pre = NEWS_PRESETS.find(x => x[0] === nv);
  out.newsQ = pre ? pre[1] : nv || NEWS_PRESETS[0][1];
  return out;
}

export function writeHash() {
  const h = hashFor(state, $('news-q').value);
  if (location.hash !== h) history.replaceState(null, '', h); // 履歴は増やさない
}

// URL の内容を state に反映する。URL の値はその場の表示だけに使い、保存済みの設定は変えない
export function applyHash() {
  const { newsQ, ...s } = parseHash(location.hash);
  Object.assign(state, s);
  buildNewsSelect(newsQ);
}
