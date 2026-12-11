// ページを閉じている間のアラート確認（Periodic Background Sync）の画面側。
// Chrome / Edge でアプリとしてインストールしたときなどに使える。間隔はブラウザが決める（Chrome では最短 12 時間ほど）。
// SW は localStorage を読めないので、アラートの写しを IndexedDB に置き、SW の発動記録をここで受け取る
import './alert-core.js';

const { BG_DB, BG_TAG, withStore } = globalThis.fxAlertCore;
const MIN_INTERVAL = 12 * 60 * 60 * 1000; // ECB のレートは 1 日 1 回なので、これより短くしても意味がない

// db: テストでは別の名前を渡し、本物の保存先を汚さない
export function bgStore(db = BG_DB) {
  return {
    put: (/** @type {string} */ key, /** @type {any} */ value) => withStore(db, 'readwrite', (/** @type {IDBObjectStore} */ s) => { s.put(value, key); }),
    get: (/** @type {string} */ key) => withStore(db, 'readonly', (/** @type {IDBObjectStore} */ s) => { const r = s.get(key); return () => r.result; }),
    // 読んで消す（同じトランザクションなので、間に SW が書いた分を取りこぼさない）
    take: (/** @type {string} */ key) => withStore(db, 'readwrite', (/** @type {IDBObjectStore} */ s) => { const r = s.get(key); s.delete(key); return () => r.result; }),
  };
}

const store = bgStore();

// アラートの写しを SW 用に書く（失敗しても画面の動作には影響させない）
/** @param {FxAlert[]} alerts */
export async function mirrorAlerts(alerts) {
  try { await store.put('alerts', JSON.parse(JSON.stringify(alerts))); } catch {}
}

// 通知の設定の写しを SW 用に書く
/** @param {NotifyPrefs} prefs */
export async function mirrorNotify(prefs) {
  try { await store.put('notify', { ...prefs }); } catch {}
}

// SW がページを閉じている間に発動させた記録を受け取る（受け取った分は消える）
export async function takeBackgroundHits() {
  try { return (await store.take('events')) || []; } catch { return []; }
}

// 定期確認の登録・解除をして、状態を返す
//   'on'          登録済み
//   'no-alerts'   アラートがないので解除した
//   'no-notify'   通知が許可されていないので解除した
//   'not-allowed' ブラウザが許可していない（インストールしていない、など）
//   'unsupported' このブラウザでは使えない
/** @param {boolean} hasAlerts */
export async function syncPeriodicCheck(hasAlerts) {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return 'unsupported';
  try {
    // periodicSync は Chrome・Edge だけにあり、lib.dom に型がない
    const reg = /** @type {ServiceWorkerRegistration & { periodicSync?: any }} */ (await navigator.serviceWorker.ready);
    if (!('periodicSync' in reg)) return 'unsupported';
    const notify = 'Notification' in window && Notification.permission === 'granted';
    if (!hasAlerts || !notify) {
      await reg.periodicSync.unregister(BG_TAG).catch(() => {});
      return hasAlerts ? 'no-notify' : 'no-alerts';
    }
    const { state } = await navigator.permissions.query({ name: /** @type {PermissionName} */ ('periodic-background-sync') });
    if (state !== 'granted') return 'not-allowed';
    await reg.periodicSync.register(BG_TAG, { minInterval: MIN_INTERVAL });
    return 'on';
  } catch {
    return 'unsupported';
  }
}

/** @type {Record<string, string>} */
export const BG_STATUS_TEXT = {
  'on': 'ページを閉じていても、ブラウザが決める間隔（最短 12 時間ほど）でアラートを確認します。',
  'no-alerts': '',
  'no-notify': 'ページを閉じている間も確認するには「通知を許可」してください。',
  'not-allowed': 'ページを閉じている間の確認は、Chrome・Edge でアプリとしてインストールすると使える場合があります。',
  'unsupported': 'このブラウザでは、ページを開いている間だけ判定します。',
};
