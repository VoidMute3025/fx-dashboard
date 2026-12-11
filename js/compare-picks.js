// 比較チャートで比べる通貨の選択欄と、線の色
import { CURRENCIES, COMPARE_MAX } from './config.js';
import { $, store, esc, keepFocus } from './util.js';
import { state, curName } from './state.js';

// 線の色：主要通貨は決まった色、その他の通貨は、選ばれた主要通貨が使っていない色を順に割り当てる。
// 同時に選べるのは COMPARE_MAX（= 色の数）までなので、色は重ならない
const PALETTE = CURRENCIES.map(c => c.color);
/** @param {string[]} codes @returns {Record<string, string>} 通貨コード → 線の色 */
export function compareColors(codes) {
  /** @type {Record<string, string>} */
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
  const box = (/** @type {string} */ c) => `<label class="toggle" title="${esc(curName(c))}"><input type="checkbox" value="${esc(c)}"><span class="sw"></span>${esc(c)}</label>`;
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

// onChange: 選択が変わったとき（チャートを描き直す）
/** @param {() => void} onChange */
export function initComparePicks(onChange) {
  buildComparePicks();
  $('compare-picks').onchange = () => {
    const inputs = [.../** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll('#compare-picks input'))];
    // レート取得前でまだ選択欄にない通貨（保存値・URL の値）は残す
    const notShown = state.compare.filter(c => !inputs.some(i => i.value === c));
    state.compare = [...inputs.filter(i => i.checked).map(i => i.value), ...notShown].slice(0, COMPARE_MAX);
    store.set('compare', state.compare);
    syncComparePicks();
    onChange();
  };
}
