// 画面の E2E テスト。レートとニュースの API は固定データで置き換え、時計も固定する
// 使い方: リポジトリ直下で npx playwright test（設定は playwright.config.mjs。静的サーバーは自動で起動）
// Chart.js などは vendor/ に同梱しているので、外部への通信なしで動く
// テストごとに新しいブラウザのコンテキスト（localStorage も空）で始まる
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const NOW = new Date('2026-12-09T01:00:00Z'); // 水曜 10:00（日本時間）。ECB の当日分はまだ出ていない
const LAST_DATE = '2026-12-08';
// 1 単位あたりの円（最新の基準日の値。換算の期待値はここから計算する）
const YEN = { USD: 150, EUR: 160, GBP: 190, AUD: 100, CAD: 110, CHF: 170, CNY: 21, KRW: 0.11, NZD: 90 }; // NZD は主要通貨以外の例
const money = v => v.toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
const CORS = { 'access-control-allow-origin': '*' };

/* ---------- 準備 ---------- */
let newsRequests = 0;
let errors = [];

test.beforeEach(async ({ context }) => {
  newsRequests = 0;
  errors = [];
  await context.route('https://api.frankfurter.dev/**', route => {
    const body = frankfurter(new URL(route.request().url()));
    return body ? route.fulfill({ json: body, headers: CORS }) : route.fulfill({ status: 404 });
  });
  await context.route('https://api.rss2json.com/**', route => {
    newsRequests++;
    return route.fulfill({ json: NEWS, headers: CORS });
  });
});

test.afterEach(() => {
  expect(errors, 'コンソールエラーなし').toEqual([]);
});

// ページを開いて、レートが表示されるまで待つ
// setup: 読み込み前にページだけの準備（API の置き換えなど）。netErrorsOk: 通信失敗のコンソール表示を許す
// fresh: 取得したレートで描き直されるまで待つ（前回の保存分 fx:rates があると、それが先に表示されるため）
async function open(page, hash = '', { setup, netErrorsOk = false, fresh = true } = {}) {
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (netErrorsOk && m.text().startsWith('Failed to load resource')) return;
    errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  await page.clock.install({ time: NOW });
  if (setup) await setup(page);
  await page.goto('/fx-dashboard.html' + hash);
  await expect(page.locator('#rate-grid .rate').first()).toBeVisible();
  if (fresh) await expect(page.locator('#rates-stamp')).toContainText('最終取得');
  return page;
}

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

  let before = newsRequests;
  await page.clock.fastForward('06:00');
  await expect.poll(() => newsRequests, { message: '開いているニュースは 5 分後に自動更新' }).toBeGreaterThan(before);

  await toggle.click(); // たたむ
  before = newsRequests;
  await page.clock.fastForward('06:00');
  await page.waitForTimeout(500); // 起きないことを確かめるので、一定時間待つ
  expect(newsRequests, 'たたんだニュースは自動更新しない').toBe(before);

  await toggle.click(); // 開く → 期限切れなのですぐ取る
  await expect.poll(() => newsRequests, { message: 'ニュースを開くと期限切れ分をすぐ取る' }).toBeGreaterThan(before);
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

// フォーカスのある要素: { key: 親のカードの data-key, act: data-act }
const focused = page => page.evaluate(() => {
  const el = document.activeElement;
  return { key: el?.closest('[data-key]')?.dataset.key ?? null, act: el?.dataset.act ?? null };
});

test('レートを更新しても、カードのフォーカスは外れない', async ({ page }) => {
  await open(page);
  await page.focus('#rate-grid .rate[data-key="USD/JPY"]');
  const fetched = page.waitForResponse(r => r.url().includes('base=JPY') && !r.url().includes('symbols'));
  // ボタンを押すとフォーカスが移るので、自動更新と同じく、フォーカスを動かさずに更新する
  await page.evaluate(() => document.getElementById('reload-rates').click());
  await fetched;
  await expect(page.locator('#rates-stamp')).toContainText('最終取得');
  await expect.poll(() => focused(page), { message: '同じカードにフォーカスが残る' }).toEqual({ key: 'USD/JPY', act: null });
});

test('ウォッチリストを ▶ で並べ替えても、フォーカスは外れない', async ({ page }) => {
  await open(page);
  const keys = () => page.locator('#watch-grid .rate.watch').evaluateAll(cs => cs.map(c => c.dataset.key));
  expect(await keys()).toEqual(['EUR/USD', 'GBP/USD', 'AUD/USD']);
  await page.focus('#watch-grid .rate.watch[data-key="EUR/USD"] button[data-act="right"]');
  await page.keyboard.press('Enter');
  await expect.poll(keys, { message: 'EUR/USD が後ろへ移る' }).toEqual(['GBP/USD', 'EUR/USD', 'AUD/USD']);
  expect(await focused(page), '同じペアの ▶ にフォーカスが残る').toEqual({ key: 'EUR/USD', act: 'right' });
  await page.keyboard.press('Enter'); // 続けて押せる
  await expect.poll(keys, { message: 'もう一度押すと最後へ移る' }).toEqual(['GBP/USD', 'AUD/USD', 'EUR/USD']);
  expect(await focused(page), '▶ が押せなくなったら、同じカードの押せるボタンへ移る').toEqual({ key: 'EUR/USD', act: null });
});

// axe（@axe-core/playwright）で、ルールに反する要素がないかを調べる。違反は「ルール: 要素」の一覧で示す
async function axeViolations(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.flatMap(v => v.nodes.map(n => `${v.id}（${v.impact}）: ${n.target.join(' ')}`));
}

for (const scheme of ['light', 'dark']) {
  test(`アクセシビリティ（axe・${scheme === 'light' ? 'ライト' : 'ダーク'}）`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme }); // テーマは「自動」なので、OS の設定に合わせて切り替わる
    await open(page, '#bb=1&rsi=1');
    await expect(page.locator('#news a').first()).toBeVisible();
    expect(await axeViolations(page), '最初の表示').toEqual([]);

    // アラートの行・入力エラー・数値の表・換算の通貨選びを開いた状態
    await page.selectOption('#alert-type', 'price');
    await page.fill('#alert-target', '200');
    await page.click('#alert-add');
    await expect(page.locator('#alert-list tbody tr')).toHaveCount(1);
    await page.fill('#alert-target', 'abc');
    await page.click('#alert-add');
    await page.click('#table-toggle');
    await page.click('.conv-pick summary');
    expect(await axeViolations(page), 'アラート・表・換算の通貨選びを開いた状態').toEqual([]);

    // 比較チャート
    await page.click('#modes .btn[data-mode="compare"]');
    await expect(page.locator('#stats')).toContainText('USD:');
    expect(await axeViolations(page), '比較チャート').toEqual([]);
  });

  test(`アクセシビリティ（axe・${scheme === 'light' ? 'ライト' : 'ダーク'}・お知らせ・編集中・スマホ幅・折りたたみ）`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, '', { setup: withAlerts });
    await expect(page.locator('#alert-banner'), '発動したアラートのお知らせが出る').toBeVisible();
    // E2E では SW を止めているので、更新のバナーは hidden を外して出す
    await page.evaluate(() => { document.getElementById('update-banner').hidden = false; });
    await page.click('#alert-list button[data-act="edit"][data-id="2"]');
    await expect(page.locator('#alert-list tr.editing')).toHaveCount(1);
    await expect(page.locator('#alert-list tr.hit')).toHaveCount(1);
    expect(await axeViolations(page), 'お知らせ・更新のバナー・発動した行・編集中の行').toEqual([]);

    await page.setViewportSize({ width: 375, height: 812 }); // メディアクエリで表の並びなどが変わる
    expect(await axeViolations(page), 'スマホ幅').toEqual([]);

    await page.click('#collapse-all');
    await expect(page.locator('section[data-sec="rates"] .sec-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(await axeViolations(page), 'すべて折りたたんだ状態').toEqual([]);
  });
}

/* ---------- キーボード操作 ---------- */
// 保存済みのアラート：1 は開いたとき発動する（USD/JPY ≥ 100）、2 は待機中のまま（EUR/JPY ≥ 300）
const withAlerts = p => p.addInitScript(() => {
  const waiting = { op: '>=', status: 'waiting', hitDate: null, hitRate: null };
  localStorage.setItem('fx:alerts', JSON.stringify([
    { id: 1, pair: 'USD/JPY', target: 100, ...waiting },
    { id: 2, pair: 'EUR/JPY', target: 300, ...waiting },
  ]));
});

test('Tab でページを一周でき、どの停止点でもフォーカスの印が見える', async ({ page }) => {
  await open(page, '', { setup: withAlerts });
  await expect(page.locator('#alert-banner')).toBeVisible();
  // 表（tabindex="0" の領域）も通るように開く。フォーカスを動かさないように押して、Tab はページの先頭から始める
  await page.evaluate(() => document.getElementById('table-toggle').click());
  const stops = [];
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const seen = (window.__tabSeen ??= new WeakSet());
      if (seen.has(el)) return { again: true };
      seen.add(el);
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        name: el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${el.dataset.act ? `[${el.dataset.act}]` : ''}「${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 20)}」`,
        visible: el.checkVisibility({ visibilityProperty: true }) && r.width > 0 && r.height > 0,
        ring: (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none',
      };
    });
    if (s === null || s.again) break; // ページの外（アドレスバー）へ出たか、一周して戻った
    stops.push(s);
  }
  expect(stops.length, '主な操作部品に止まる').toBeGreaterThan(30);
  expect(stops.filter(s => !s.visible).map(s => s.name), '見えない要素に止まらない').toEqual([]);
  expect(stops.filter(s => !s.ring).map(s => s.name), 'フォーカスの印（outline か box-shadow）がある').toEqual([]);
});

test('キーボードで開閉・編集の取り消し・お知らせを閉じる', async ({ page }) => {
  await open(page, '', { setup: withAlerts });
  // セクションの開閉（Enter）
  const toggle = page.locator('section[data-sec="converter"] .sec-toggle');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle, 'Enter でたたむ').toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#conv-amount')).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(toggle, 'もう一度 Enter で開く').toHaveAttribute('aria-expanded', 'true');

  // 編集を始めると目標レートの欄へ移り、Escape で取り消せる
  await page.focus('#alert-list button[data-act="edit"][data-id="2"]');
  await page.keyboard.press('Enter');
  await expect(page.locator('#alert-target'), '編集を始めると入力欄へ移る').toBeFocused();
  await expect(page.locator('#alert-list tr.editing')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#alert-list tr.editing'), 'Escape で編集をやめる').toHaveCount(0);
  await expect(page.locator('#alert-add')).toHaveText('追加');

  // お知らせを閉じる（Enter）
  await page.focus('#alert-banner-close');
  await page.keyboard.press('Enter');
  await expect(page.locator('#alert-banner'), 'Enter でお知らせを閉じる').toBeHidden();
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
