// 画面の E2E テスト（CI 用）。レートとニュースの API は固定データで置き換え、時計も固定する
// 使い方: リポジトリ直下で静的サーバーを起動してから
//   node tests/e2e.mjs [http://localhost:8000/fx-dashboard.html]
// Chart.js などは vendor/ に同梱しているので、外部への通信なしで動く
import { chromium } from 'playwright';

const URL_ = process.argv[2] || 'http://localhost:8000/fx-dashboard.html';
const NOW = new Date('2026-12-09T01:00:00Z'); // 水曜 10:00（日本時間）。ECB の当日分はまだ出ていない
const LAST_DATE = '2026-12-08';
// 1 単位あたりの円（最新の基準日の値。換算の期待値はここから計算する）
const YEN = { USD: 150, EUR: 160, GBP: 190, AUD: 100, CAD: 110, CHF: 170, CNY: 21, KRW: 0.11, NZD: 90 }; // NZD は主要通貨以外の例

/* ---------- 固定データ ---------- */
// start〜LAST_DATE の平日。古い日ほど少しずらして、チャートや前日比が平らにならないようにする
function businessDays(start) {
  const out = [];
  for (let d = new Date(start + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= LAST_DATE; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
const yenOn = (code, i, n) => code === 'JPY' ? 1 : YEN[code] * (1 + 0.002 * ((n - 1 - i) % 7));

function frankfurter(url) {
  if (url.pathname === '/v1/currencies') {
    return { JPY: 'Japanese Yen', USD: 'United States Dollar', EUR: 'Euro', GBP: 'British Pound', AUD: 'Australian Dollar',
      CAD: 'Canadian Dollar', CHF: 'Swiss Franc', CNY: 'Chinese Renminbi Yuan', KRW: 'South Korean Won', NZD: 'New Zealand Dollar' };
  }
  const m = url.pathname.match(/^\/v1\/(\d{4}-\d{2}-\d{2})\.\.$/);
  if (!m) return null;
  const base = url.searchParams.get('base') || 'EUR';
  const symbols = (url.searchParams.get('symbols') || Object.keys(YEN).concat('JPY').join(',')).split(',').filter(c => c !== base);
  const days = businessDays(m[1]);
  const rates = Object.fromEntries(days.map((d, i) => [d,
    Object.fromEntries(symbols.map(c => [c, yenOn(base, i, days.length) / yenOn(c, i, days.length)]))]));
  return { amount: 1, base, start_date: days[0], end_date: days.at(-1), rates };
}

const NEWS = {
  status: 'ok',
  items: [
    { title: 'ドル円、150円台で推移', link: 'https://example.com/news/1', pubDate: '2026-12-09 00:30:00', description: '外国為替市場でドル円は…' },
    { title: 'ユーロ円が上昇', link: 'https://example.com/news/2', pubDate: '2026-12-08 23:00:00', description: 'ECB の…' },
  ],
};

/* ---------- 実行の準備 ---------- */
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });

const browser = await chromium.launch();
const context = await browser.newContext({ serviceWorkers: 'block', locale: 'ja-JP', timezoneId: 'Asia/Tokyo',
  permissions: ['clipboard-read', 'clipboard-write'] }); // 換算結果のコピーを確かめる
let newsRequests = 0;
await context.route('https://api.frankfurter.dev/**', route => {
  const body = frankfurter(new URL(route.request().url()));
  return body ? route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } }) : route.fulfill({ status: 404 });
});
await context.route('https://api.rss2json.com/**', route => {
  newsRequests++;
  return route.fulfill({ json: NEWS, headers: { 'access-control-allow-origin': '*' } });
});

// fn() が真になるまで待つ（タイムアウトしても例外にはせず、呼び出し側の判定に任せる）
async function waitUntil(fn, timeout = 5000) {
  const end = Date.now() + timeout;
  while (!(await fn()) && Date.now() < end) await new Promise(r => setTimeout(r, 50));
}

const errors = [];
// setup: 読み込み前にページだけの準備（API の置き換えなど）。netErrorsOk: 通信失敗のコンソール表示を許す
// fresh: 取得したレートで描き直されるまで待つ（2 ページ目以降は前回の保存分 fx:rates が先に表示されるため）
async function open(hash = '', { setup, netErrorsOk = false, fresh = true } = {}) {
  const page = await context.newPage();
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (netErrorsOk && m.text().startsWith('Failed to load resource')) return;
    errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  await page.clock.install({ time: NOW });
  if (setup) await setup(page);
  await page.goto(URL_ + hash);
  await page.locator('#rate-grid .rate').first().waitFor();
  if (fresh) await page.locator('#rates-stamp', { hasText: '最終取得' }).waitFor();
  return page;
}

let code = 0;
try {
  /* ---------- 1. 表示と換算 ---------- */
  const page = await open();
  check('レートカードが 8 枚', await page.locator('#rate-grid .rate').count() === 8);
  check('基準日の表示', (await page.locator('#asof').textContent()).includes(LAST_DATE));
  const conv = await page.locator('#conv-result').textContent();
  const want = (10000 / YEN.USD).toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  check('換算（10,000 JPY → USD）', conv === `10,000 JPY = ${want} USD`, conv);
  // 主要通貨以外（ウォッチリストと同じ全通貨が対象）
  await page.selectOption('#conv-to', 'NZD');
  const convNzd = await page.locator('#conv-result').textContent();
  const wantNzd = (10000 / YEN.NZD).toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  check('換算（10,000 JPY → NZD）', convNzd === `10,000 JPY = ${wantNzd} NZD`, convNzd);
  check('換算先の NZD が金額一覧に出る', (await page.locator('#conv-all').textContent()).includes('NZD'));
  await page.click('#conv-copy');
  await page.locator('#conv-copied', { hasText: 'コピーしました' }).waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check('換算結果をコピーできる', copied === `10,000 JPY = ${wantNzd} NZD`, copied);
  await page.fill('#conv-amount', 'abc');
  check('金額が不正ならコピーボタンは押せない', await page.locator('#conv-copy').isDisabled());
  await page.fill('#conv-amount', '10,000');
  // 金額一覧に出す通貨を選ぶ（EUR を外す）。換算先の NZD は選んでいなくても出る
  await page.click('.conv-pick summary');
  await page.uncheck('#conv-pick input[value="EUR"]');
  const allText = await page.locator('#conv-all').textContent();
  check('外した通貨は金額一覧に出ない', !allText.includes('EUR') && allText.includes('USD') && allText.includes('NZD'), allText);
  check('一覧に出す通貨を保存する', !(await page.evaluate(() => JSON.parse(localStorage.getItem('fx:convList')))).includes('EUR'));
  await page.click('#conv-pick-reset');
  check('既定に戻すと EUR が戻る', (await page.locator('#conv-all').textContent()).includes('EUR'));
  const optsOf = sel => page.locator(`${sel} option`).evaluateAll(os => os.map(o => o.value).join());
  check('換算とウォッチリストの通貨の選択肢が同じ', await optsOf('#conv-to') === await optsOf('#watch-base'));
  check('ウォッチリストの選択肢も主要通貨／その他に分かれる',
    (await page.locator('#watch-base optgroup').evaluateAll(gs => gs.map(g => g.label).join())) === '主要通貨,その他');
  await page.locator('#news a').first().waitFor();
  check('ニュースの記事が表示される', await page.locator('#news a').count() === NEWS.items.length);

  /* ---------- 2. アラートの追加と削除 ---------- */
  await page.selectOption('#alert-type', 'price');
  await page.selectOption('#alert-pair', 'USD/JPY');
  await page.selectOption('#alert-op', '>=');
  await page.fill('#alert-target', '200');
  await page.click('#alert-add');
  check('アラートを追加すると行が増える', await page.locator('#alert-list tbody tr').count() === 1);
  await page.click('#alert-list button[data-act="del"]');
  check('アラートを削除すると行が消える', await page.locator('#alert-list tbody tr').count() === 0);

  /* ---------- 3. ニュースの自動更新（折りたたみ中は止まる） ---------- */
  const newsToggle = page.locator('section[data-sec="news"] .sec-toggle');
  let before = newsRequests;
  await page.clock.fastForward('06:00');
  await waitUntil(() => newsRequests > before);
  check('開いているニュースは 5 分後に自動更新', newsRequests > before, `${before} → ${newsRequests}`);

  await newsToggle.click(); // たたむ
  before = newsRequests;
  await page.clock.fastForward('06:00');
  await page.waitForTimeout(500);
  check('たたんだニュースは自動更新しない', newsRequests === before, `${before} → ${newsRequests}`);

  await newsToggle.click(); // 開く → 期限切れなのですぐ取る
  await waitUntil(() => newsRequests > before);
  check('ニュースを開くと期限切れ分をすぐ取る', newsRequests > before, `${before} → ${newsRequests}`);
  await page.close();

  /* ---------- 4. URL の # から状態を復元 ---------- */
  const page2 = await open('#pair=EURUSD&p=1Y');
  check('# の通貨ペアを復元', await page2.locator('#pair').inputValue() === 'EUR/USD');
  check('# の期間を復元', await page2.locator('#periods .btn[data-days="365"]').evaluate(b => b.classList.contains('active')));
  // 換算を変えると、打ち終わり（0.5 秒後）に # へ入る
  await page2.selectOption('#conv-to', 'GBP');
  await page2.clock.runFor(600);
  check('換算を変えると # に入る', (await page2.evaluate(() => location.hash)).includes('conv=JPYGBP'));
  // アドレスバーで # を書き換えたとき（hashchange）
  await page2.evaluate(() => new Promise(r => {
    addEventListener('hashchange', () => r(), { once: true });
    location.hash = '#pair=EURUSD&p=1Y&conv=EURNZD&amt=5000';
  }));
  const wantUrl = (5000 * YEN.EUR / YEN.NZD).toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const convUrl = await page2.locator('#conv-result').textContent();
  check('# の換算を復元（5,000 EUR → NZD）', convUrl === `5,000.00 EUR = ${wantUrl} NZD`, convUrl);
  await page2.locator('#stats b').first().waitFor();
  check('チャートの統計が表示される', (await page2.locator('#stats').textContent()).includes('期間'));
  await page2.close();

  /* ---------- 5. 比較チャート（その他の通貨・上限）とニュースの通貨 ---------- */
  const page3 = await open('#mode=compare&c=USD');
  await page3.locator('#compare-more input[value="NZD"]').waitFor({ state: 'attached' });
  await page3.click('#compare-more-wrap summary');
  await page3.check('#compare-more input[value="NZD"]');
  await page3.locator('#stats', { hasText: 'NZD:' }).waitFor();
  check('比較チャートにその他の通貨（NZD）を足せる', true);
  check('# に比較する通貨が入る', (await page3.evaluate(() => location.hash)).includes('c=USD,NZD'));
  for (const c of ['EUR', 'GBP', 'AUD', 'CAD', 'CHF', 'CNY']) await page3.check(`#compare-main input[value="${c}"]`);
  check('8 通貨を選ぶと残りは選べない', await page3.locator('#compare-main input[value="KRW"]').isDisabled());
  check('ニュースの通貨に「その他」（NZD）がある', await page3.locator('#news-cur-more .chip[data-cur="NZD"]').count() === 1);
  await page3.close();

  /* ---------- 6. 前の営業日にない通貨は前日比を出さない ---------- */
  const page4 = await open('', { setup: p => p.route('https://api.frankfurter.dev/v1/*..*', route => {
    const body = frankfurter(new URL(route.request().url()));
    const dates = Object.keys(body.rates).sort();
    delete body.rates[dates.at(-2)].CAD; // 前の営業日だけ CAD がない
    return route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });
  }) });
  const cadChg = await page4.locator('#rate-grid .rate[data-key="CAD/JPY"] .chg').textContent();
  check('前日のレートがない通貨は「前日比なし」', cadChg === '前日比なし', cadChg);
  check('NaN を表示しない', !(await page4.locator('#rate-grid').textContent()).includes('NaN'));
  await page4.close();

  /* ---------- 7. 取得できないときは前回の保存分を表示 ---------- */
  // ここまでのページで fx:rates が保存されている（同じ context なので localStorage を共有）
  const page5 = await open('', { netErrorsOk: true, fresh: false,
    setup: p => p.route('https://api.frankfurter.dev/v1/*..*', route => route.fulfill({ status: 503 })) });
  const stamp5 = await page5.locator('#rates-stamp').textContent();
  check('保存分のレートカードが 8 枚', await page5.locator('#rate-grid .rate').count() === 8);
  check('保存分の基準日を表示', (await page5.locator('#asof').textContent()).includes(LAST_DATE));
  await page5.locator('#rates-stamp .err').waitFor();
  const stamp5b = await page5.locator('#rates-stamp').textContent();
  check('取得時刻の欄に保存分と取得失敗を表示', stamp5b.includes('前回の保存分') && stamp5b.includes('更新失敗'), `${stamp5} → ${stamp5b}`);
  check('保存分でも換算できる', (await page5.locator('#conv-result').textContent()).includes('='));
  await page5.close();
} catch (e) {
  check('実行', false, e.message);
}
if (!errors.length) check('コンソールエラーなし', true);
for (const e of errors) check('コンソールエラーなし', false, e);

for (const r of results) console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail && !r.ok ? `（${r.detail}）` : ''}`);
const failed = results.filter(r => !r.ok).length;
console.log(`${results.length} 件中 ${results.length - failed} 件成功`);
if (failed) code = 1;

await browser.close();
process.exit(code);
