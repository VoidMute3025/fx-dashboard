// レートアラート（登録・判定・通知・発動履歴）
import { MAX_HISTORY } from './config.js';
import { $, store, fmt, esc, digitsFor, parseAmount, keepFocus } from './util.js';
import { pairOf, pairLabel } from './pairs.js';
import { state, cross } from './state.js';
import { OP_LABEL, DIR_LABEL, DIR_TEXT, isPct, isMet, evaluateAlerts, applyHits, DEFAULT_NOTIFY, notificationsFor, nextAlertId } from './alert-rules.js';
import { mirrorAlerts, mirrorNotify, takeBackgroundHits, syncPeriodicCheck, BG_STATUS_TEXT } from './bg-sync.js';

// 保存のたびに、ページを閉じている間の確認（SW）用の写しと登録も更新する（アラートが 0 件なら解除）
const saveAlerts = () => { store.set('alerts', state.alerts); mirrorAlerts(state.alerts); syncBackgroundCheck(); };
/** @type {(a: PctAlert) => string} */
const pctCond = a => `前日比 ${DIR_LABEL[a.dir]}${fmt(a.pct)}% ${DIR_TEXT[a.dir]}`;
/** @type {(p: Pair) => number} */
const dayChg = p => { const v = cross(p, 'last'), b = cross(p, 'prev'); return (v - b) / b * 100; };
/** @type {(a: FxAlert) => boolean} */
const firedToday = a => isPct(a) && !!state.rates && a.lastHit === state.rates.date;

// アラートを判定する。レート指定は達成時に 1 回だけ、前日比は基準日ごとに 1 回知らせる
export function checkAlerts() {
  if (!state.rates || state.ratesSaved) return; // 前回の保存分では判定しない
  const hits = evaluateAlerts(state.alerts, state.rates);
  if (!hits.length) return;
  applyHits(state.alerts, hits);
  saveAlerts();
  const now = Date.now();
  recordHits(hits.map(h => ({ at: now, text: h.text })));
  // 通知しない時間帯なら通知は出さない（発動履歴とお知らせ欄には載る）
  if ('Notification' in window && Notification.permission === 'granted') notificationsFor(hits, notifyPrefs()).forEach(notify);
}

// 発動履歴とお知らせ欄に載せる（entries: { at, text }）
/** @param {HistoryEntry[]} entries */
function recordHits(entries) {
  state.history = [...entries, ...state.history].slice(0, MAX_HISTORY);
  store.set('alertHistory', state.history);
  renderHistory();
  $('alert-banner-list').innerHTML += entries.map(e => `<li>${esc(e.text)}</li>`).join('');
  $('alert-banner').hidden = false;
}

// ページを閉じている間に SW が発動させた分を取り込む（通知は SW が出し済み）。
// 取り込んだ後は、今のアラートを写しに書き直す
export async function applyBackgroundHits() {
  /** @type {(AlertHit & { at: number })[]} */
  const events = await takeBackgroundHits();
  if (events.length) {
    applyHits(state.alerts, events);
    store.set('alerts', state.alerts);
    recordHits(events.map(e => ({ at: e.at, text: `${e.text}（ページを閉じている間に確認）` })).sort((a, b) => b.at - a.at));
    renderAlerts();
  }
  mirrorAlerts(state.alerts);
}

// ページを閉じている間の確認の登録・解除と、その状態の表示
export async function syncBackgroundCheck() {
  const status = await syncPeriodicCheck(state.alerts.length > 0);
  $('alert-bg').textContent = BG_STATUS_TEXT[status] ?? '';
  $('alert-bg').hidden = !$('alert-bg').textContent;
}

// Android の Chrome は new Notification() を受け付けない（例外になる）ので、
// Service Worker があればその showNotification を使い、なければ従来の方法で出す
/** @param {FxNotification} n */
async function notify({ body, tag }) {
  const title = '為替レートアラート';
  const opts = { body, tag, icon: 'fx-icons/icon-192.png', badge: 'fx-icons/icon-192.png' };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification(title, opts); return; }
  } catch {}
  try { new Notification(title, opts); } catch {}
}

/* ---------- 通知の設定（通知しない時間帯・まとめて通知） ---------- */
const notifyPrefs = () => ({ ...DEFAULT_NOTIFY, quietTo: 7, ...store.get('notify', {}) });

export function initNotifyPrefs() {
  const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${h}時</option>`).join('');
  $('quiet-from').innerHTML = `<option value="">なし</option>${hours}`;
  $('quiet-to').innerHTML = hours;
  const p = notifyPrefs();
  $('quiet-from').value = p.quietFrom ?? '';
  $('quiet-to').value = p.quietTo ?? 7;
  $('notify-group').checked = p.group;
  const sync = () => { $('quiet-to').disabled = $('quiet-from').value === ''; };
  const save = () => {
    const from = $('quiet-from').value;
    const prefs = { quietFrom: from === '' ? null : +from, quietTo: +$('quiet-to').value, group: $('notify-group').checked };
    store.set('notify', prefs);
    mirrorNotify(prefs); // ページを閉じている間の確認（SW）でも同じ設定を使う
    sync();
  };
  ['quiet-from', 'quiet-to', 'notify-group'].forEach(id => $(id).onchange = save);
  sync();
  mirrorNotify(p);
}

/* ---------- 編集 ---------- */
// 編集中のアラートの id（追加フォームを編集に使う）
/** @type {number | null} */
let editingId = null;

/** @param {FxAlert} a */
function startEdit(a) {
  editingId = a.id;
  $('alert-type').value = isPct(a) ? 'pct' : 'price';
  $('alert-pair').value = a.pair;
  if (isPct(a)) { $('alert-dir').value = a.dir; $('alert-target').value = String(a.pct); }
  else { $('alert-op').value = a.op; $('alert-target').value = a.target.toFixed(digitsFor(a.target)); }
  syncAlertForm();
  $('alert-add').textContent = '更新';
  $('alert-cancel').hidden = false;
  $('alert-msg').textContent = '';
  renderAlerts();
  $('alert-target').focus();
}

export function cancelEdit() {
  if (editingId == null) return;
  editingId = null;
  $('alert-add').textContent = '追加';
  $('alert-cancel').hidden = true;
  $('alert-msg').textContent = '';
  renderAlerts();
}

// 追加、または編集中のアラートとの置き換え。編集したものは新しい id で待機中から始める
// （SW が古い条件で残した発動の記録が、新しい条件に当てはまらないように）
/** @param {FxAlert} item */
function commitAlert(item) {
  const i = editingId == null ? -1 : state.alerts.findIndex(a => a.id === editingId);
  if (i >= 0) state.alerts[i] = item; else state.alerts.push(item);
  if (editingId != null) {
    editingId = null;
    $('alert-add').textContent = '追加';
    $('alert-cancel').hidden = true;
  }
}

/** @type {(a: FxAlert, hit: boolean) => string} */
const rowClass = (a, hit) => [hit && 'hit', a.id === editingId && 'editing'].filter(Boolean).join(' ');
/** @type {(a: FxAlert, p: Pair) => string} */
const opButtons = (a, p) => `
  <button class="btn" data-act="edit" data-id="${a.id}" aria-label="${esc(pairLabel(p))} のアラートを編集">編集</button>
  <button class="btn" data-act="del" data-id="${a.id}" aria-label="${esc(pairLabel(p))} のアラートを削除">削除</button>`;

export function renderAlerts() {
  const box = $('alert-list');
  if (!state.alerts.length) { box.innerHTML = '<div class="msg">アラートはまだありません。</div>'; markCards(); return; }
  keepFocus(box, () => { box.innerHTML = `<table class="alert-list">
    <thead><tr><th>ペア</th><th>条件</th><th>現在値</th><th>目標まで／前日比</th><th>状態</th><th><span class="sr-only">操作</span></th></tr></thead>
    <tbody>${state.alerts.map(a => {
      const p = pairOf(a.pair), v = cross(p, 'last');
      if (isPct(a)) {
        const chg = isNaN(v) ? NaN : dayChg(p), today = firedToday(a);
        const st = today ? `<span class="badge hit">発動 ${esc(a.lastHit)}（${(a.hitChg ?? 0) > 0 ? '+' : ''}${fmt(a.hitChg)}%）</span>`
          : `<span class="badge">監視中${a.lastHit ? `（前回 ${esc(a.lastHit)}）` : ''}</span>`;
        return `<tr class="${rowClass(a, today)}">
          <td data-label="ペア"><b>${esc(pairLabel(p))}</b></td>
          <td data-label="条件">${esc(pctCond(a))}</td>
          <td data-label="現在値">${isNaN(v) ? '—' : fmt(v, digitsFor(v))}</td>
          <td data-label="前日比">${isNaN(chg) ? '—' : `<span class="${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}">${chg > 0 ? '+' : ''}${fmt(chg)}%</span>`}</td>
          <td data-label="状態">${st}</td>
          <td class="ops">${opButtons(a, p)}</td>
        </tr>`;
      }
      const dg = digitsFor(a.target);
      const dist = isNaN(v) ? '—' : `${a.target >= v ? '+' : ''}${fmt((a.target - v) / v * 100)}%`;
      const st = a.status === 'hit'
        ? `<span class="badge hit">達成 ${esc(a.hitDate)}（${fmt(a.hitRate, dg)}）</span>`
        : '<span class="badge">待機中</span>';
      return `<tr class="${rowClass(a, a.status === 'hit')}">
        <td data-label="ペア"><b>${esc(pairLabel(p))}</b></td>
        <td data-label="条件">${fmt(a.target, dg)} ${OP_LABEL[a.op]}</td>
        <td data-label="現在値">${isNaN(v) ? '—' : fmt(v, dg)}</td>
        <td data-label="目標まで">${a.status === 'hit' ? '—' : dist}</td>
        <td data-label="状態">${st}</td>
        <td class="ops">
          ${a.status === 'hit' ? `<button class="btn" data-act="rearm" data-id="${a.id}">再設定</button>` : ''}
          ${opButtons(a, p)}
        </td>
      </tr>`;
    }).join('')}</tbody></table>`; });
  box.querySelectorAll('button[data-act]').forEach((/** @type {HTMLButtonElement} */ b) => b.onclick = () => {
    const a = state.alerts.find(x => x.id === Number(b.dataset.id));
    if (!a) return;
    if (b.dataset.act === 'edit') { startEdit(a); return; }
    if (b.dataset.act === 'del') {
      state.alerts = state.alerts.filter(x => x !== a);
      if (editingId === a.id) cancelEdit();
      $('alert-msg').textContent = '';
    } else {
      if (isPct(a)) return; // 再設定のボタンはレート指定のアラートにだけある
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

export function addAlert() {
  const msg = $('alert-msg');
  const pair = $('alert-pair').value, op = $('alert-op').value;
  const target = parseAmount($('alert-target').value);
  if (!pair) return;
  const others = state.alerts.filter(a => a.id !== editingId); // 編集中は自分自身との重複を見ない
  if ($('alert-type').value === 'pct') {
    const dir = $('alert-dir').value;
    if (isNaN(target) || target <= 0 || target >= 100) { msg.textContent = '変動率を 0 より大きく 100 未満の数値（%）で入力してください'; return; }
    if (others.some(a => isPct(a) && a.pair === pair && a.dir === dir && a.pct === target)) {
      msg.textContent = '同じアラートが登録済みです'; return;
    }
    msg.textContent = '';
    commitAlert({ id: nextAlertId(state.alerts), type: 'pct', pair, dir, pct: target, lastHit: null, hitRate: null, hitChg: null });
    checkAlerts(); // 今日の値動きがすでに条件を満たしていれば、その場で知らせる
    saveAlerts(); renderAlerts();
    return;
  }
  if (isNaN(target) || target <= 0) { msg.textContent = '目標レートを正の数値で入力してください'; return; }
  const v = cross(pairOf(pair), 'last');
  if (!isNaN(v) && isMet({ op, target }, v)) {
    msg.textContent = `現在値 ${fmt(v, digitsFor(v))} で既に条件を満たしているため${editingId == null ? '追加' : '更新'}しません`;
    return;
  }
  if (others.some(a => !isPct(a) && a.pair === pair && a.op === op && a.target === target && a.status === 'waiting')) {
    msg.textContent = '同じアラートが登録済みです'; return;
  }
  msg.textContent = '';
  commitAlert({ id: nextAlertId(state.alerts), pair, op, target, status: 'waiting', hitDate: null, hitRate: null });
  saveAlerts(); renderAlerts();
}

// 目標レート欄に現在値（前日比なら 1%）を入れる
export function prefillAlertTarget() {
  if ($('alert-type').value === 'pct') {
    $('alert-target').value = '1.0';
  } else {
    const v = cross(pairOf($('alert-pair').value), 'last');
    $('alert-target').value = isNaN(v) ? '' : v.toFixed(digitsFor(v));
  }
  $('alert-msg').textContent = '';
}

// 種類に合わせて入力欄を切り替える
export function syncAlertForm() {
  const pct = $('alert-type').value === 'pct';
  $('alert-op').hidden = pct;
  $('alert-dir').hidden = !pct;
  $('alert-unit').hidden = !pct;
  $('alert-target').setAttribute('aria-label', pct ? '変動率（%）' : '目標レート');
}

export function renderHistory() {
  const ul = $('alert-history');
  $('history-clear').disabled = !state.history.length;
  if (!state.history.length) { ul.innerHTML = '<li class="msg">まだ発動していません。</li>'; return; }
  const when = (/** @type {number} */ t) => new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  ul.innerHTML = state.history.map(h => `<li><time datetime="${new Date(h.at).toISOString()}">${esc(when(h.at))}</time><span>${esc(h.text)}</span></li>`).join('');
}

export function clearHistory() {
  if (!confirm('アラートの発動履歴をすべて消去します。よろしいですか？')) return;
  state.history = []; store.set('alertHistory', []); renderHistory();
}

// カードに 🔔（監視中）/ 強調（達成・本日発動）を付ける
export function markCards() {
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.rate[data-key]')).forEach(card => {
    const mine = state.alerts.filter(a => a.pair === card.dataset.key);
    card.classList.toggle('alert-hit', mine.some(a => (!isPct(a) && a.status === 'hit') || firedToday(a)));
    const label = card.querySelector('.pair');
    if (!label) return;
    label.querySelector('.bell')?.remove();
    const waiting = mine.filter(a => isPct(a) || a.status === 'waiting').length;
    if (waiting) label.insertAdjacentHTML('beforeend', `<span class="bell" title="待機中のアラート ${waiting} 件">🔔</span>`);
  });
}

export function syncPermButton() {
  $('alert-perm').hidden = !('Notification' in window) || Notification.permission !== 'default';
}
