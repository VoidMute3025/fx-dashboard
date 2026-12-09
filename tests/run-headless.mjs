// テストページをヘッドレス Chromium で開き、結果をコンソールに出す（CI 用）
// 使い方: リポジトリ直下で静的サーバーを起動してから
//   node tests/run-headless.mjs [http://localhost:8000/tests/index.html]
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://localhost:8000/tests/index.html';
const TIMEOUT = 30_000;

const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));

let code = 0;
try {
  await page.goto(url);
  await page.waitForFunction(() => window.testResults, null, { timeout: TIMEOUT });
  const { total, failed } = await page.evaluate(() => window.testResults);
  console.log(`${total} 件中 ${total - failed.length} 件成功`);
  for (const f of failed) console.log(`✗ ${f}`);
  if (failed.length || !total) code = 1;
} catch (e) {
  console.log(`テストを実行できませんでした: ${e.message}`);
  code = 1;
}
for (const e of errors) console.log(`✗ ${e}`);
if (errors.length) code = 1;

await browser.close();
process.exit(code);
