// ウォッチリストと、チャート・アラートの通貨ペア選択欄
import { CURRENCIES } from './config.js';
import { $, store, esc, keepFocus } from './util.js';
import { pairOf, pairLabel } from './pairs.js';
import { state, curName } from './state.js';
import { syncUI } from './chart.js';
import { rateCardBody, selectPair } from './rates.js';
import { fillCurrencySelects } from './converter.js';
import { markCards } from './alerts.js';

function saveWatch() { store.set('watch', state.watch); buildPairSelect(); }

// 追加フォームの通貨選択肢（レート取得後に1回だけ作る。force で作り直す）。換算と同じ選択肢
export function fillWatchSelects(force = false) {
  if (!state.rates || ($('watch-base').options.length && !force)) return;
  fillCurrencySelects(['watch-base', 'watch-quote'], ['EUR', 'USD']);
}

export function renderWatch() {
  const grid = $('watch-grid');
  if (!state.rates) return;
  if (!state.watch.length) { grid.innerHTML = '<div class="msg">通貨ペアを追加してください。</div>'; return; }
  const n = state.watch.length;
  keepFocus(grid, () => { grid.innerHTML = state.watch.map((key, i) => {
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
  }).join(''); });
  grid.querySelectorAll('.rate.watch').forEach((/** @type {HTMLElement} */ card) => {
    const key = /** @type {string} */ (card.dataset.key); // 上で必ず入れている
    /** @type {HTMLElement} */ (card.querySelector('.watch-main')).onclick = () => selectPair(key);
    /** @type {NodeListOf<HTMLElement>} */ (card.querySelectorAll('.watch-tools button')).forEach(b => b.onclick = () => {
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
  grid.querySelectorAll('.drag-handle').forEach((/** @type {HTMLElement} */ h) => h.onpointerdown = e => startWatchDrag(e, h, grid));
  markCards();
  syncUI();
}

// 取っ手をつかんで動かし、指（マウス）の下にあるカードと入れ替えていく。マウスでもタッチでも動く
/** @param {PointerEvent} e @param {HTMLElement} handle @param {HTMLElement} grid */
function startWatchDrag(e, handle, grid) {
  if (e.button !== 0) return;
  e.preventDefault();
  const card = /** @type {HTMLElement} */ (handle.closest('.rate.watch')); // 取っ手は必ずカードの中にある
  card.classList.add('dragging');
  document.body.classList.add('dragging-watch');
  // カードを DOM 上で動かすと pointer capture が外れるので、window で受ける
  const move = (/** @type {PointerEvent} */ ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.rate.watch');
    if (!over || over === card || over.parentNode !== grid) return;
    const cards = [...grid.children];
    grid.insertBefore(card, cards.indexOf(over) < cards.indexOf(card) ? over : over.nextSibling);
  };
  const end = (/** @type {PointerEvent} */ ev) => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    card.classList.remove('dragging');
    document.body.classList.remove('dragging-watch');
    const order = [.../** @type {NodeListOf<HTMLElement>} */ (grid.querySelectorAll('.rate.watch'))].map(c => /** @type {string} */ (c.dataset.key));
    if (order.join() !== state.watch.join()) { state.watch = order; saveWatch(); }
    renderWatch();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

export function addWatch() {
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
export function buildPairSelect() {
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
