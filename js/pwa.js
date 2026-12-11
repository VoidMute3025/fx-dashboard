// PWA（Service Worker・インストール案内・オフライン表示・新しい版のお知らせ）
import { $ } from './util.js';

const UPDATE_CHECK_INTERVAL = 60 * 60 * 1000; // タブに戻ったとき、前回からこれ以上たっていれば更新を確かめる

/** @param {{ onOnline: () => void }} opts */
export function initPwa({ onOnline }) {
  // Service Worker は https か localhost のときだけ使える。対象はこのダッシュボードの URL だけに限定
  if ('serviceWorker' in navigator && window.isSecureContext) {
    // 初めて入るとき（それまで SW がなかった）は、切り替わってもお知らせは出さない
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) $('update-banner').hidden = false;
    });
    // updateViaCache: 'none' … SW が importScripts で読む alert-core.js・sw-core.js も、更新のときは HTTP キャッシュを使わない。
    // 既定（'imports'）だと、公開先のキャッシュ（GitHub Pages は max-age=600）の間、新しい fx-sw.js と古いファイルが混ざりうる
    navigator.serviceWorker.register('fx-sw.js', { scope: './fx-dashboard', updateViaCache: 'none' }).then(reg => {
      // 開きっぱなしのホーム画面アプリでも新しい版に気づけるよう、ときどき確かめる
      let lastCheck = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.hidden || Date.now() - lastCheck < UPDATE_CHECK_INTERVAL) return;
        lastCheck = Date.now();
        reg.update().catch(() => {});
      });
    }).catch(() => {});
  }
  // 新しい版の画面ファイルは、再読み込みしたときにまとめて使われる（古い版と混ざらない）
  $('update-reload').onclick = () => location.reload();

  // Chrome / Edge のインストール案内（iPhone の Safari は共有メニューの「ホーム画面に追加」を使う）
  // BeforeInstallPromptEvent（Chrome・Edge だけ。lib.dom に型がない）
  /** @type {any} */
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
  window.addEventListener('appinstalled', () => { installEvent = null; $('install').hidden = true; });
  $('install').onclick = async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => {});
    installEvent = null; $('install').hidden = true;
  };
  // オフライン表示。つながったら最新データを取り直す
  const syncOnline = () => { $('offline').hidden = navigator.onLine; };
  window.addEventListener('offline', syncOnline);
  window.addEventListener('online', () => { syncOnline(); onOnline(); });
  syncOnline();
}
