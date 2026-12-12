// データ管理（設定の書き出し・読み込み）
import { $, store, ymd, esc, download } from './util.js';
import { SETTINGS, checkSettingsFile } from './validate.js';
import { convSave } from './converter.js';

export function exportSettings() {
  convSave.flush(); // 入力直後の換算の金額も書き出す
  /** @type {Record<string, any>} */
  const settings = {};
  Object.keys(SETTINGS).forEach(k => { const v = store.get(k, undefined); if (v !== undefined) settings[k] = v; });
  const out = { app: 'fx-dashboard', version: 1, exportedAt: new Date().toISOString(), settings };
  download(JSON.stringify(out, null, 2), `fx-dashboard-settings-${ymd(new Date())}.json`, 'application/json');
  $('data-msg').textContent = `${Object.keys(settings).length} 項目を書き出しました。`;
}

/** @param {File} file */
export async function importSettings(file) {
  const msg = $('data-msg');
  try {
    let j;
    try { j = JSON.parse(await file.text()); } catch { throw new Error('JSON として読めません'); }
    const { ok, skipped } = checkSettingsFile(j);
    if (!ok.length) throw new Error('読み込める項目がありません');
    const note = skipped.length ? `\n（形式が合わない ${skipped.length} 項目は読み込みません: ${skipped.join(', ')}）` : '';
    if (!confirm(`設定 ${ok.length} 項目を読み込み、今の設定を置き換えます。よろしいですか？${note}`)) return;
    convSave.cancel(); // 再読み込みの直前（pagehide）に、今の換算の値で上書きしないように
    Object.keys(SETTINGS).forEach(k => { try { localStorage.removeItem('fx:' + k); } catch {} });
    ok.forEach(k => store.set(k, j.settings[k]));
    location.reload();
  } catch (e) {
    msg.innerHTML = `<span class="err">読み込めませんでした（${esc(e.message)}）</span>`;
  }
}
