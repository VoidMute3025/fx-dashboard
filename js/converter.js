// 通貨換算（金額・換算元と換算先・一覧に出す通貨・コピー）と、通貨の選択欄（換算・ウォッチリストで共通）
import { CONV_CODES, CONV_DEFAULT } from './config.js';
import { writeHash } from './hash.js';
import { $, store, esc, parseAmount, currencyDigits, keepFocus, announce } from './util.js';
import { state, curName } from './state.js';

const MAJOR = CONV_CODES.map(c => c.code);
const convOption = (/** @type {string} */ c) => `<option value="${esc(c)}">${esc(c)}（${esc(curName(c))}）</option>`;
/** @param {number} v @param {string} code */
const fmtMoney = (v, code) => {
  const d = currencyDigits(code);
  return v.toLocaleString('ja-JP', { maximumFractionDigits: d, minimumFractionDigits: d });
};
// 1 単位あたりのレート表示用：小さい値は桁を増やす
const fmtRate = (/** @type {number} */ v) => v.toLocaleString('ja-JP', { maximumSignificantDigits: 6, minimumSignificantDigits: 4 });

// 入力欄の保存と URL への反映は、打ち終わってから 1 回だけ行う（1 文字ごとに localStorage や履歴に書かない）。
// 保存前にページを閉じても失わないよう、pagehide でも書く
const CONV_SAVE_DELAY = 500;
let convTimer = 0;
const saveConv = () => {
  clearTimeout(convTimer); convTimer = 0;
  store.set('conv', { amount: $('conv-amount').value, from: $('conv-from').value, to: $('conv-to').value });
  writeHash();
};
const queueSaveConv = () => { clearTimeout(convTimer); convTimer = setTimeout(saveConv, CONV_SAVE_DELAY); };
// flush: 保留中の保存をすぐ行う（書き出しの前）／ cancel: 取り消す（読み込んだ設定を古い値で上書きしないよう、読み込みの前）
export const convSave = {
  flush: () => { if (convTimer) saveConv(); },
  cancel: () => { clearTimeout(convTimer); convTimer = 0; },
};
addEventListener('pagehide', convSave.flush);

// 換算結果を画面読み上げソフトに知らせる。打ち終わってから 1 回だけ（1 文字ごとに読ませない）。
// 利用者が変えたときだけで、自動更新でレートが変わったときは知らせない
const CONV_ANNOUNCE_DELAY = 800;
let convAnnounceTimer = 0;
const queueAnnounceConv = () => {
  clearTimeout(convAnnounceTimer);
  convAnnounceTimer = setTimeout(() => announce($('conv-result').textContent), CONV_ANNOUNCE_DELAY);
};

export function renderConverter() {
  const from = $('conv-from').value, to = $('conv-to').value;
  const amount = parseAmount($('conv-amount').value);
  $('conv-copy').disabled = true; // 換算できたときだけ押せる
  $('conv-copied').textContent = '';
  const yen = state.yen;
  if (!yen) { $('conv-result').textContent = 'レート取得待ち…'; return; }
  if (isNaN(amount)) {
    $('conv-result').innerHTML = '<span class="err">金額を数値で入力してください</span>';
    $('conv-rate').textContent = ''; $('conv-all').innerHTML = '';
    return;
  }
  const missing = [from, to].filter(c => !yen[c]);
  if (missing.length) {
    $('conv-result').innerHTML = `<span class="err">${esc(missing.join('・'))} はレートなし</span>`;
    $('conv-rate').textContent = ''; $('conv-all').innerHTML = '';
    return;
  }
  /** @param {number} v @param {string} a 換算元 @param {string} b 換算先 */
  const conv = (v, a, b) => v * yen[a] / yen[b];
  $('conv-result').textContent = `${fmtMoney(amount, from)} ${from} = ${fmtMoney(conv(amount, from, to), to)} ${to}`;
  $('conv-copy').disabled = false;
  // 値が 1 以上になる向き（例: 1 USD = 161 JPY）を先に表示
  const [hi, lo] = conv(1, from, to) >= 1 ? [from, to] : [to, from];
  $('conv-rate').textContent = from === to ? '' :
    `1 ${hi} = ${fmtRate(conv(1, hi, lo))} ${lo} ／ 1 ${lo} = ${fmtRate(conv(1, lo, hi))} ${hi}（基準日 ${state.rateDate}）`;
  // 一覧は選んだ通貨（レートがあるものだけ）。換算先が入っていなければ、それも足す
  const picked = convList.filter(c => yen[c]);
  const list = picked.includes(to) ? picked : [...picked, to];
  $('conv-all').innerHTML = list.filter(c => c !== from).map(c =>
    `<span>${esc(curName(c))}: <b>${fmtMoney(conv(amount, from, c), c)}</b> ${esc(c)}</span>`).join('');
}

// 通貨の選択欄（換算・ウォッチリストの追加フォームで共通）を、取得できた全通貨で作り直す。
// 「主要通貨」（CONV_CODES の順）と「その他」（アルファベット順）に分ける。
// 選択中の通貨がレートになければ defaults に戻す
/** @param {string[]} ids 選択欄の id @param {string[]} defaults 各欄の既定の通貨 */
export function fillCurrencySelects(ids, defaults) {
  if (!state.rates) return;
  const codes = Object.keys(state.rates.last);
  const others = codes.filter(c => !MAJOR.includes(c)).sort();
  const opts = `<optgroup label="主要通貨">${MAJOR.filter(c => codes.includes(c)).map(convOption).join('')}</optgroup>`
    + (others.length ? `<optgroup label="その他">${others.map(convOption).join('')}</optgroup>` : '');
  const keep = ids.map((id, i) => codes.includes($(id).value) ? $(id).value : defaults[i]);
  ids.forEach((id, i) => { $(id).innerHTML = opts; $(id).value = keep[i]; });
}

// 換算元・換算先の選択肢と、一覧に出す通貨のチェックボックスを作り直す（レート取得後・通貨名の取得後）
export function fillConvSelects() {
  if (!state.rates) return;
  fillCurrencySelects(['conv-from', 'conv-to'], ['JPY', 'USD']);
  fillConvPick();
  renderConverter();
}

/* ---------- 一覧に出す通貨 ---------- */
// 並びは主要通貨（CONV_CODES の順）→ その他（アルファベット順）。選んだ順にはしない
const sortCodes = (/** @type {string[]} */ codes) => [...MAJOR.filter(c => codes.includes(c)), ...codes.filter(c => !MAJOR.includes(c)).sort()];
const savedList = store.get('convList', MAJOR);
let convList = sortCodes(Array.isArray(savedList) ? savedList.filter((/** @type {unknown} */ c) => typeof c === 'string') : MAJOR);
const saveConvList = (/** @type {string[]} */ list) => { convList = sortCodes(list); store.set('convList', convList); };

function fillConvPick() {
  if (!state.rates) return;
  const codes = Object.keys(state.rates.last);
  const box = (/** @type {string} */ c) => `<label class="toggle" title="${esc(curName(c))}"><input type="checkbox" value="${esc(c)}"${convList.includes(c) ? ' checked' : ''}>${esc(c)}</label>`;
  const group = (/** @type {string} */ label, /** @type {string[]} */ list) => list.length ? `<div class="conv-pick-group"><b>${label}</b>${list.map(box).join('')}</div>` : '';
  keepFocus($('conv-pick'), () => {
    $('conv-pick').innerHTML = group('主要通貨', MAJOR.filter(c => codes.includes(c)))
      + group('その他', codes.filter(c => !MAJOR.includes(c)).sort());
  });
}

// 金額と通貨を入れて表示する（保存はしない）。レート取得前は主要通貨の選択肢しかないので、
// 主要通貨以外でも選択が消えないよう、その場だけ足す（取得後に fillConvSelects で作り直す）
/** @param {string} amount 入力欄に入れる金額の文字列 @param {string} from @param {string} to */
function putConverter(amount, from, to) {
  if (!state.rates) {
    const opts = [...new Set([...MAJOR, from, to])].map(convOption).join('');
    $('conv-from').innerHTML = opts; $('conv-to').innerHTML = opts;
  }
  $('conv-amount').value = amount;
  $('conv-from').value = from; $('conv-to').value = to;
  if (state.rates) fillConvSelects(); else renderConverter(); // 取得後なら、レートにない通貨を既定値に戻す
}

// URL（# 以降）にある項目だけを表示する。その場の表示だけで、保存済みの設定は変えない
/** @param {import('./hash.js').ConvHash} conv */
export function setConverterFromUrl({ amount, from, to }) {
  if (amount === undefined && from === undefined) return;
  convSave.cancel();
  putConverter(amount === undefined ? $('conv-amount').value : amount.toLocaleString('ja-JP', { maximumFractionDigits: 10 }),
    from ?? $('conv-from').value, to ?? $('conv-to').value);
}

export function initConverter() {
  const d = CONV_DEFAULT;
  const saved = store.get('conv', { amount: d.amount.toLocaleString('ja-JP'), from: d.from, to: d.to });
  putConverter(saved.amount, saved.from, saved.to);
  // 利用者が変えたときだけ保存し、URL にも反映する
  const changed = () => { renderConverter(); queueSaveConv(); queueAnnounceConv(); };
  $('conv-amount').oninput = changed;
  $('conv-from').onchange = changed;
  $('conv-to').onchange = changed;
  $('conv-swap').onclick = () => {
    [$('conv-from').value, $('conv-to').value] = [$('conv-to').value, $('conv-from').value];
    changed();
  };
  $('conv-copy').onclick = copyConvResult;
  $('conv-pick').onchange = () => {
    saveConvList([...$('conv-pick').querySelectorAll('input:checked')].map(i => i.value));
    renderConverter();
  };
  $('conv-pick-reset').onclick = () => {
    saveConvList(MAJOR);
    if (state.rates) fillConvPick();
    renderConverter();
  };
}

// 換算結果（例: 10,000 JPY = 62.04 USD）をクリップボードへ。結果はボタンの横に少しの間だけ出す
const COPIED_SHOW = 2000;
let copiedTimer = 0;
async function copyConvResult() {
  const text = $('conv-result').textContent;
  let ok;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = copyByCommand(text); // Clipboard API が使えない・許可されていない環境向け
  }
  $('conv-copied').textContent = ok ? 'コピーしました' : 'コピーできませんでした';
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => { $('conv-copied').textContent = ''; }, COPIED_SHOW);
}

// 旧来の方法：見えないテキスト欄を選択して copy コマンドを送る
/** @param {string} text */
function copyByCommand(text) {
  const ta = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  ta.className = 'offscreen';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  $('conv-copy').focus(); // 選択でフォーカスが移るので戻す
  return ok;
}
