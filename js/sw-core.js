// Service Worker のキャッシュ判定（キャッシュや fetch に触れない部分だけ。テストから読み込めるようにしている）
// SW の importScripts とテストのモジュール読み込みの両方で使うため、import / export は使わず globalThis.fxSwCore に入れる
(() => {
  const RANGE_PATH = /^\/v1\/(\d{4}-\d{2}-\d{2})\.\.$/; // Frankfurter の期間指定 /v1/2026-11-27..

  // ?fbclid=… などが付いても同じファイルとして扱うため、? と # 以降を除いた URL をキーにする
  function shellKey(u, base) {
    const key = new URL(u, base);
    key.search = '';
    key.hash = '';
    return key.href;
  }

  // 期間指定の URL は開始日が毎日変わるので、同じホスト・同じ条件で開始日がいちばん近いものを選ぶ
  // keyUrls はキャッシュのキー（URL 文字列）。選んだ URL を返す（なければ null）
  function pickClosestRange(wantUrl, keyUrls) {
    const url = new URL(wantUrl);
    const m = url.pathname.match(RANGE_PATH);
    if (!m) return null;
    const want = Date.parse(m[1]);
    let best = null, bestDiff = Infinity;
    for (const k of keyUrls) {
      const u = new URL(k);
      const km = u.pathname.match(RANGE_PATH);
      if (!km || u.hostname !== url.hostname || u.search !== url.search) continue;
      const diff = Math.abs(Date.parse(km[1]) - want);
      if (diff < bestDiff) { best = k; bestDiff = diff; }
    }
    return best;
  }

  // 件数を max に抑えるために消すもの（keys は古い順＝追加順）
  const keysToTrim = (keys, max) => keys.slice(0, Math.max(0, keys.length - max));

  globalThis.fxSwCore = { RANGE_PATH, shellKey, pickClosestRange, keysToTrim };
})();
