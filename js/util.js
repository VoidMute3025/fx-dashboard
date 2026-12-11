// 汎用の小さな関数
import './alert-core.js';

// SW と共有するもの：fmt（桁数をそろえた数値表示）、digitsFor（10 未満は 4 桁、それ以外は 2 桁）、
// ymd（端末のローカル日付）、daysAgo、getJSON（タイムアウト付きの fetch）
export const { fmt, digitsFor, ymd, daysAgo, getJSON } = globalThis.fxAlertCore;

// 設定は localStorage に保存（キーの先頭に fx: を付ける）
export const store = {
  get(k, d) { try { const v = localStorage.getItem('fx:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('fx:' + k, JSON.stringify(v)); } catch {} },
};

// 戻り値は any（input・select・details など要素ごとに型が違うため。呼び出し側で HTMLElement の型に頼らない）
/** @type {(id: string) => any} */
export const $ = id => document.getElementById(id);
export const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export const hhmm = t => new Date(t).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// http / https の URL だけを通す（javascript: などはリンクにしない）
export function safeUrl(s) {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch { return ''; }
}

// 「10,000」「１２３」なども受け付ける。負の数や数値でないものは NaN
export function parseAmount(s) {
  const v = Number(String(s).normalize('NFKC').replace(/[,\s]/g, ''));
  return Number.isFinite(v) && v >= 0 ? v : NaN;
}

// 金額の小数点以下の桁数（ISO 4217 にもとづく Intl の値。JPY・KRW は 0、USD は 2 など）。
// Intl が受け付けない形のコードは 2 桁にする
const digitsCache = new Map();
export function currencyDigits(code) {
  if (!digitsCache.has(code)) {
    let d = 2;
    try { d = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2; } catch {}
    digitsCache.set(code, d);
  }
  return digitsCache.get(code);
}

export function relTime(ms, now = Date.now()) {
  if (!ms) return '';
  const m = Math.round((now - ms) / 60000);
  if (m < 1) return 'たった今';
  if (m < 60) return `${m}分前`;
  if (m < 60 * 24) return `${Math.round(m / 60)}時間前`;
  return new Date(ms).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// 欄の中身を作り直す間、フォーカスを保つ（自動更新などで innerHTML を書き換えると、フォーカスが外れるため）。
// 作り直す前にフォーカスがあった要素と「同じ役割」の要素へ戻す。その要素が無効なら、同じカード（data-key）の
// 押せる要素へ移す。見つからなければ（削除したときなど）何もしない。戻り値は render() の戻り値
const focusSig = el => [el.tagName, el.id, el.closest('[data-key]')?.dataset.key, el.dataset.act, el.dataset.id,
  el.dataset.cur, el.type === 'checkbox' ? el.value : ''].join('|');
export function keepFocus(box, render) {
  const el = document.activeElement;
  if (!box || !el || el === box || !box.contains(el)) return render();
  const sig = focusSig(el);
  const result = render();
  if (box.contains(document.activeElement)) return result; // 作り直していない、または中で保たれている
  const same = [...box.querySelectorAll(el.tagName)].find(x => focusSig(x) === sig);
  const target = same && !same.disabled ? same
    : same?.closest('[data-key]')?.querySelector('button:not(:disabled), input:not(:disabled)');
  target?.focus({ preventScroll: true });
  return result;
}

export function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
