// 小さなテスト実行器（ブラウザで動かす。外部ライブラリなし）
const cases = [];
let group = '';

export const describe = (name, fn) => { group = name; fn(); group = ''; };
export const test = (name, fn) => cases.push({ group, name, fn });

class AssertionError extends Error {}
const show = v => typeof v === 'number' && isNaN(v) ? 'NaN' : JSON.stringify(v);

// 深い比較（配列・オブジェクトは JSON で比べる。NaN 同士は等しいとみなす）
export function eq(actual, expected, msg = '') {
  const same = Object.is(actual, expected) || (typeof actual === 'object' && show(actual) === show(expected));
  if (!same) throw new AssertionError(`${msg ? msg + ': ' : ''}期待 ${show(expected)}、実際 ${show(actual)}`);
}
export function near(actual, expected, eps = 1e-9, msg = '') {
  if (!(Math.abs(actual - expected) <= eps)) throw new AssertionError(`${msg ? msg + ': ' : ''}期待 ${expected} ± ${eps}、実際 ${actual}`);
}
export function ok(v, msg = '真であること') { if (!v) throw new AssertionError(msg); }
export function throws(fn, msg = '例外が出ること') {
  try { fn(); } catch { return; }
  throw new AssertionError(msg);
}

// すべて実行して結果を表に出す。window.testResults にも入れる（自動確認用）
export async function run(out) {
  const results = [];
  for (const c of cases) {
    try { await c.fn(); results.push({ ...c, ok: true }); }
    catch (e) { results.push({ ...c, ok: false, error: e instanceof AssertionError ? e.message : `${e.name}: ${e.message}` }); }
  }
  const failed = results.filter(r => !r.ok);
  const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  out.innerHTML = `<p class="${failed.length ? 'ng' : 'ok'}">${results.length} 件中 ${results.length - failed.length} 件成功${failed.length ? `、${failed.length} 件失敗` : ''}</p>
    <table><tbody>${results.map(r => `<tr class="${r.ok ? 'ok' : 'ng'}"><td>${r.ok ? '✓' : '✗'}</td><td>${esc(r.group)}</td><td>${esc(r.name)}${r.ok ? '' : `<div class="err">${esc(r.error)}</div>`}</td></tr>`).join('')}</tbody></table>`;
  window.testResults = { total: results.length, failed: failed.map(r => `${r.group} / ${r.name}: ${r.error}`) };
  return window.testResults;
}
