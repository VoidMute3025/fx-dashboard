// ESLint の設定（CI と tests/run-local.ps1 で実行）。import 漏れ・未定義の変数・使っていない変数などを見つける
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['vendor/', 'node_modules/', 'playwright-report/', 'test-results/'] },
  js.configs.recommended,
  {
    rules: {
      // catch (e) の e を使わない書き方はあるので、引数と catch の変数は対象外
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      // 保存や通知の失敗を握りつぶす catch {} は意図したもの
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  // 画面の ES モジュールとブラウザで動くテスト
  {
    files: ['js/**/*.js', 'tests/harness.js', 'tests/unit-tests.js', 'tests/unit/*.js'],
    languageOptions: { sourceType: 'module', globals: globals.browser },
  },
  // Chart.js は vendor/ から <script> で読み込み、window.Chart に入る
  { files: ['js/chart.js'], languageOptions: { globals: { Chart: 'readonly' } } },
  // 画面と SW で共有するもの（import / export なし）と、head で同期読み込みするもの
  {
    files: ['js/alert-core.js', 'js/sw-core.js', 'js/theme-boot.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...globals.serviceworker } },
  },
  // Service Worker（importScripts で fxAlertCore・fxSwCore を読み込む）
  {
    files: ['fx-sw.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.serviceworker, fxAlertCore: 'readonly', fxSwCore: 'readonly' } },
  },
  // Node で動かすテスト（page.evaluate の中はブラウザで動くので、ブラウザの名前も許す）
  {
    files: ['tests/**/*.mjs', 'eslint.config.mjs', 'playwright.config.mjs'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
  },
];
