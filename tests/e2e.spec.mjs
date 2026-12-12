// 画面の E2E テスト（表示・換算・アラート・ニュース・# の復元・比較チャート・取得の順番・保存分）
// 使い方: リポジトリ直下で npx playwright test（設定は playwright.config.mjs。静的サーバーは自動で起動）
// Chart.js などは vendor/ に同梱しているので、外部への通信なしで動く
// テストごとに新しいブラウザのコンテキスト（localStorage も空）で始まる。準備は e2e-fixtures.mjs
import { test, expect } from '@playwright/test';
import { LAST_DATE, YEN, money, frankfurter, NEWS, CORS, newsRequestCount, useMockApis, open } from './e2e-fixtures.mjs';

useMockApis();

/* ---------- テスト ---------- */
test('表示と換算', async ({ page }) => {
  await open(page);
  await expect(page.locator('#rate-grid .rate'), 'レートカードが 8 枚').toHaveCount(8);
  await expect(page.locator('#asof'), '基準日の表示').toContainText(LAST_DATE);
  const result = page.locator('#conv-result');
  await expect(result, '換算（10,000 JPY → USD）').toHaveText(`10,000 JPY = ${money(10000 / YEN.USD)} USD`);

  // 主要通貨以外（ウォッチリストと同じ全通貨が対象）
  await page.selectOption('#conv-to', 'NZD');
  const nzd = `10,000 JPY = ${money(10000 / YEN.NZD)} NZD`;
  await expect(result, '換算（10,000 JPY → NZD）').toHaveText(nzd);
  const all = page.locator('#conv-all');
  await expect(all, '換算先の NZD が金額一覧に出る').toContainText('NZD');

  await page.click('#conv-copy');
  await expect(page.locator('#conv-copied')).toHaveText('コピーしました');
  expect(await page.evaluate(() => navigator.clipboard.readText()), '換算結果をコピーできる').toBe(nzd);
  await page.fill('#conv-amount', 'abc');
  await expect(page.locator('#conv-copy'), '金額が不正ならコピーボタンは押せない').toBeDisabled();
  await page.fill('#conv-amount', '10,000');

  // 金額一覧に出す通貨を選ぶ（EUR を外す）。換算先の NZD は選んでいなくても出る
  await page.click('.conv-pick summary');
  await page.uncheck('#conv-pick input[value="EUR"]');
  await expect(all, '外した通貨は金額一覧に出ない').not.toContainText('EUR');
  await expect(all).toContainText('USD');
  await expect(all).toContainText('NZD');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('fx:convList'))), '一覧に出す通貨を保存する').not.toContain('EUR');
  await page.click('#conv-pick-reset');
  await expect(all, '既定に戻すと EUR が戻る').toContainText('EUR');

  const optsOf = sel => page.locator(`${sel} option`).evaluateAll(os => os.map(o => o.value).join());
  expect(await optsOf('#conv-to'), '換算とウォッチリストの通貨の選択肢が同じ').toBe(await optsOf('#watch-base'));
  expect(await page.locator('#watch-base optgroup').evaluateAll(gs => gs.map(g => g.label).join()),
    'ウォッチリストの選択肢も主要通貨／その他に分かれる').toBe('主要通貨,その他');
  await expect(page.locator('#news a'), 'ニュースの記事が表示される').toHaveCount(NEWS.items.length);
});

test('アラートの追加と削除', async ({ page }) => {
  await open(page);
  await page.selectOption('#alert-type', 'price');
  await page.selectOption('#alert-pair', 'USD/JPY');
  await page.selectOption('#alert-op', '>=');
  await page.fill('#alert-target', '200');
  await page.click('#alert-add');
  const rows = page.locator('#alert-list tbody tr');
  await expect(rows, 'アラートを追加すると行が増える').toHaveCount(1);
  await page.click('#alert-list button[data-act="del"]');
  await expect(rows, 'アラートを削除すると行が消える').toHaveCount(0);
});

test('ニュースの自動更新（たたんでいる間は止まる）', async ({ page }) => {
  await open(page);
  await expect(page.locator('#news a').first()).toBeVisible();
  const toggle = page.locator('section[data-sec="news"] .sec-toggle');

  let before = newsRequestCount();
  await page.clock.fastForward('06:00');
  await expect.poll(() => newsRequestCount(), { message: '開いているニュースは 5 分後に自動更新' }).toBeGreaterThan(before);

  await toggle.click(); // たたむ
  before = newsRequestCount();
  await page.clock.fastForward('06:00');
  await page.waitForTimeout(500); // 起きないことを確かめるので、一定時間待つ
  expect(newsRequestCount(), 'たたんだニュースは自動更新しない').toBe(before);

  await toggle.click(); // 開く → 期限切れなのですぐ取る
  await expect.poll(() => newsRequestCount(), { message: 'ニュースを開くと期限切れ分をすぐ取る' }).toBeGreaterThan(before);
});

test('ニュースを取得できないときは、ニュースサイトの検索結果へのリンクを出す', async ({ page, context }) => {
  // リンクを開いたときの外部への通信は止める
  await context.route(/^https:\/\/(www\.bing\.com|news\.google\.com|news\.yahoo\.co\.jp)\//, route => route.fulfill({ body: '' }));
  const failNews = (/** @type {import('@playwright/test').Page} */ p) => p.route('https://api.rss2json.com/**', route => route.fulfill({ status: 500, headers: CORS }));
  await open(page, '', { setup: failNews, netErrorsOk: true });
  const q = await page.locator('#news-q').inputValue();

  const links = page.locator('#news .news-links a');
  await expect(links, 'キャッシュがなければ記事の欄にリンクが 3 つ出る').toHaveCount(3);
  await expect(page.locator('#news .err'), 'エラーの説明も出る').toContainText('取得できませんでした');
  for (const a of await links.all()) {
    expect(await a.getAttribute('href'), 'リンクに今の検索語が入る').toContain(encodeURIComponent(q));
    await expect(a).toHaveAttribute('target', '_blank');
  }
  const popup = page.waitForEvent('popup');
  await links.first().click();
  await (await popup).close();
  expect(await page.evaluate(() => localStorage.getItem('fx:newsRead')), '検索結果へのリンクは既読にしない').toBeNull();

  // キャッシュがあるとき：記事はキャッシュを出し、お知らせにリンクを足す
  await page.unroute('https://api.rss2json.com/**');
  await page.click('#reload-news');
  await expect(page.locator('#news li:not(.msg) a'), '取得できれば記事が出る').toHaveCount(NEWS.items.length);
  await failNews(page);
  await page.click('#reload-news');
  await expect(page.locator('#news-notice'), 'キャッシュを表示中と知らせる').toContainText('キャッシュ');
  await expect(page.locator('#news-notice .news-links a'), 'お知らせにリンクが 3 つ出る').toHaveCount(3);
  await expect(page.locator('#news li:not(.msg) a'), '記事はキャッシュのまま').toHaveCount(NEWS.items.length);
});

test('URL の # から状態を復元', async ({ page }) => {
  await open(page, '#pair=EURUSD&p=1Y');
  await expect(page.locator('#pair'), '# の通貨ペアを復元').toHaveValue('EUR/USD');
  await expect(page.locator('#periods .btn[data-days="365"]'), '# の期間を復元').toHaveClass(/\bactive\b/);

  // 換算を変えると、打ち終わり（0.5 秒後）に # へ入る
  await page.selectOption('#conv-to', 'GBP');
  await page.clock.runFor(600);
  await expect.poll(() => page.evaluate(() => location.hash), { message: '換算を変えると # に入る' }).toContain('conv=JPYGBP');

  // アドレスバーで # を書き換えたとき（hashchange）
  await page.evaluate(() => new Promise(r => {
    addEventListener('hashchange', () => r(), { once: true });
    location.hash = '#pair=EURUSD&p=1Y&conv=EURNZD&amt=5000';
  }));
  await expect(page.locator('#conv-result'), '# の換算を復元（5,000 EUR → NZD）')
    .toHaveText(`5,000.00 EUR = ${money(5000 * YEN.EUR / YEN.NZD)} NZD`);
  await expect(page.locator('#stats'), 'チャートの統計が表示される').toContainText('期間');
});

test('比較チャート（その他の通貨・上限）とニュースの通貨', async ({ page }) => {
  await open(page, '#mode=compare&c=USD');
  await page.locator('#compare-more input[value="NZD"]').waitFor({ state: 'attached' });
  await page.click('#compare-more-wrap summary');
  await page.check('#compare-more input[value="NZD"]');
  await expect(page.locator('#stats'), '比較チャートにその他の通貨（NZD）を足せる').toContainText('NZD:');
  await expect.poll(() => page.evaluate(() => location.hash), { message: '# に比較する通貨が入る' }).toContain('c=USD,NZD');
  for (const c of ['EUR', 'GBP', 'AUD', 'CAD', 'CHF', 'CNY']) await page.check(`#compare-main input[value="${c}"]`);
  await expect(page.locator('#compare-main input[value="KRW"]'), '8 通貨を選ぶと残りは選べない').toBeDisabled();
  await expect(page.locator('#news-cur-more .chip[data-cur="NZD"]'), 'ニュースの通貨に「その他」（NZD）がある').toHaveCount(1);
});

test('前の営業日にない通貨は前日比を出さない', async ({ page }) => {
  await open(page, '', { setup: p => p.route('https://api.frankfurter.dev/v1/*..*', route => {
    const body = frankfurter(new URL(route.request().url()));
    const dates = Object.keys(body.rates).sort();
    delete body.rates[dates.at(-2)].CAD; // 前の営業日だけ CAD がない
    return route.fulfill({ json: body, headers: CORS });
  }) });
  await expect(page.locator('#rate-grid .rate[data-key="CAD/JPY"] .chg'), '前日のレートがない通貨は「前日比なし」').toHaveText('前日比なし');
  await expect(page.locator('#rate-grid'), 'NaN を表示しない').not.toContainText('NaN');
});

// レート一覧の取得（base=JPY の期間指定。チャートの取得は symbols 付きなので含まない）を置き換える。
// 2 回目（1 回目の更新ボタン）だけ遅らせて slow(body) の結果を返す。戻り値は、その応答を返し終えたら解決する
function delaySecondRatesFetch(page, slow) {
  let n = 0, done;
  const slowDone = new Promise(r => { done = r; });
  const isRatesFetch = u => u.hostname === 'api.frankfurter.dev' && u.pathname.endsWith('..') && !u.searchParams.has('symbols');
  return { slowDone, setup: p => p.route(isRatesFetch, async route => {
    const body = frankfurter(new URL(route.request().url()));
    if (++n !== 2) return route.fulfill({ json: body, headers: CORS });
    await new Promise(r => setTimeout(r, 1500));
    await route.fulfill(slow(body));
    done();
  }) };
}

// 更新ボタンを 2 回続けて押し、2 回目の結果が出たあとで、遅れていた 1 回目の応答が届くのを待つ
async function reloadTwiceAndWaitSlow(page, slowDone) {
  await page.click('#reload-rates'); // 遅れる取得
  await page.click('#reload-rates'); // すぐ返る取得
  await expect(page.locator('#asof')).toContainText(LAST_DATE);
  await slowDone;
  await page.waitForTimeout(300); // 届いた応答が処理されるのを待つ（何も起きないことを確かめるので、一定時間）
}

test('遅れて届いた古いレートで上書きしない', async ({ page }) => {
  const { slowDone, setup } = delaySecondRatesFetch(page, body => {
    delete body.rates[LAST_DATE]; // 1 日古いデータ（基準日が前の営業日になる）
    return { json: body, headers: CORS };
  });
  await open(page, '', { setup });
  await reloadTwiceAndWaitSlow(page, slowDone);
  await expect(page.locator('#asof'), '基準日は新しい取得のまま').toContainText(LAST_DATE);
});

test('新しい取得のあとで古い取得が失敗しても「更新失敗」と表示しない', async ({ page }) => {
  const { slowDone, setup } = delaySecondRatesFetch(page, () => ({ status: 503, headers: CORS }));
  await open(page, '', { setup, netErrorsOk: true });
  await reloadTwiceAndWaitSlow(page, slowDone);
  await expect(page.locator('#rates-stamp'), '取得時刻の欄に失敗を出さない').not.toContainText('更新失敗');
});

test('取得できないときは前回の保存分を表示', async ({ page, context }) => {
  await open(page); // 取得したレートを fx:rates に保存させる
  await page.close();

  const page2 = await context.newPage();
  await open(page2, '', { netErrorsOk: true, fresh: false,
    setup: p => p.route('https://api.frankfurter.dev/v1/*..*', route => route.fulfill({ status: 503 })) });
  await expect(page2.locator('#rate-grid .rate'), '保存分のレートカードが 8 枚').toHaveCount(8);
  await expect(page2.locator('#asof'), '保存分の基準日を表示').toContainText(LAST_DATE);
  const stamp = page2.locator('#rates-stamp');
  await expect(stamp.locator('.err')).toBeVisible();
  await expect(stamp, '取得時刻の欄に保存分を表示').toContainText('前回の保存分');
  await expect(stamp, '取得時刻の欄に取得失敗を表示').toContainText('更新失敗');
  await expect(page2.locator('#conv-result'), '保存分でも換算できる').toContainText('=');
});
