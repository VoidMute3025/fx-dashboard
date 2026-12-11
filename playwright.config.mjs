// 画面の E2E テスト（tests/*.spec.mjs）の設定。npx playwright test で実行する
// 静的サーバーは自動で起動する。すでに動いていれば（CI・tests/run-local.ps1）それを使う
import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.PORT) || 8000;
// localhost だと IPv6 を先に試して遅くなることがあるため、127.0.0.1 を使う
const BASE = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.mjs',
  // 再試行はしない（タイミングで落ちるテストを隠さないため）
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    serviceWorkers: 'block', // API の置き換え（route）を SW に横取りされないように
    permissions: ['clipboard-read', 'clipboard-write'], // 換算結果のコピーを確かめる
    trace: 'retain-on-failure', // 失敗したときだけ test-results/ に残す
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: `${process.platform === 'win32' ? 'python' : 'python3'} -m http.server ${PORT} --bind 127.0.0.1`,
    url: `${BASE}/tests/index.html`,
    reuseExistingServer: true,
  },
});
