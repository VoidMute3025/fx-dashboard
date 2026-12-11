// 描画前にテーマを決めて、読み込み時のちらつきを防ぐ（auto は OS の設定に従う）。
// head で同期的に読み込む。CSP でインラインスクリプトを禁止しているので別ファイルにしている
(() => {
  let pref = 'auto';
  try { pref = JSON.parse(localStorage.getItem('fx:theme') ?? 'null') || 'auto'; } catch {}
  const dark = pref === 'dark' || (pref === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
