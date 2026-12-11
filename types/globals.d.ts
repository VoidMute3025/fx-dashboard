// 型チェック（tsconfig.json）用の宣言。画面では読み込まない

// Chart.js は vendor/ から <script> で読み込み、window.Chart に入る（型定義は同梱していない）
declare const Chart: any;
interface Window { Chart: any; }

// alert-core.js が globalThis に置く、画面と SW で共有する関数（alert-core.js は型チェックの対象外）
declare var fxAlertCore: any;

// sw-core.js が globalThis に置く、SW のキャッシュ判定の関数（画面からはテストだけが使う）
declare var fxSwCore: any;
