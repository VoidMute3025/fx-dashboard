// アクセシビリティとキーボード操作の E2E テスト（axe・Tab での移動・フォーカスの保持）
// 使い方: npx playwright test（e2e.spec.mjs と同じ。準備は e2e-fixtures.mjs）
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { useMockApis, open } from './e2e-fixtures.mjs';

useMockApis();

/* ---------- フォーカスの保持 ---------- */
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

/* ---------- 画面読み上げ向けの状態と通知 ---------- */
test('選択中のカード・期間・単体／比較は aria-pressed で分かる', async ({ page }) => {
  await open(page);
  const pressed = sel => page.locator(sel).evaluateAll(bs => bs.filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent.trim()));
  await expect.poll(() => pressed('#rate-grid .rate'), { message: '選択中のレートのカードだけ押されている' }).toEqual([expect.stringContaining('USD/JPY')]);
  expect(await pressed('#periods .btn'), '期間は 3M').toEqual(['3M']);
  expect(await pressed('#modes .btn'), '単体').toEqual(['単体']);
  await expect(page.locator('#watch-grid .watch-main[aria-pressed="false"]'), 'ウォッチリストのカードも状態を持つ').toHaveCount(3);

  await page.click('#periods .btn[data-days="365"]');
  expect(await pressed('#periods .btn'), '期間を変えると押されたボタンも変わる').toEqual(['1Y']);
  await page.click('#watch-grid .rate.watch[data-key="GBP/USD"] .watch-main');
  await expect(page.locator('#watch-grid .rate.watch[data-key="GBP/USD"] .watch-main'), 'ウォッチリストのカードを選ぶと押された状態').toHaveAttribute('aria-pressed', 'true');
  expect(await pressed('#rate-grid .rate'), '主要通貨のカードは押されていない').toEqual([]);
  await page.click('#modes .btn[data-mode="compare"]');
  expect(await pressed('#modes .btn')).toEqual(['比較']);
  await expect(page.locator('#watch-grid .watch-main[aria-pressed="true"]'), '比較ではカードは選ばれていない').toHaveCount(0);
});

test('換算結果・エラー・データ管理の結果は読み上げソフトに伝わる', async ({ page }) => {
  await open(page);
  // エラーと結果の欄は live region
  await expect(page.locator('#watch-msg')).toHaveAttribute('role', 'alert');
  await expect(page.locator('#alert-msg')).toHaveAttribute('role', 'alert');
  await expect(page.locator('#data-msg')).toHaveAttribute('role', 'status');

  // 換算結果は打ち終わってから 1 回だけ、見えない #sr-status に入る
  const sr = page.locator('#sr-status');
  await expect(sr).toHaveAttribute('role', 'status');
  await page.fill('#conv-amount', '20,000');
  await page.clock.runFor(300);
  await expect(sr, '打っている途中は知らせない').toHaveText('');
  await page.clock.runFor(1000);
  await expect(sr, '打ち終わると換算結果を知らせる').toHaveText(await page.locator('#conv-result').textContent());
  await expect(sr).toContainText('20,000');
});

test('「自動更新」は名前が短く、説明も短い文で読まれる', async ({ page }) => {
  await open(page);
  const auto = page.locator('#auto');
  await expect(auto, '名前は「自動更新」').toHaveAccessibleName('自動更新');
  await expect(auto, '説明は短い文（長い title ではない）').toHaveAccessibleDescription(/^ニュース 5 分ごと.*停止$/);
  expect((await auto.evaluate(el => el.closest('label')?.getAttribute('title'))), 'label に長い title がない').toBeNull();
});

/* ---------- axe ---------- */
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

/* ---------- リフロー（WCAG 1.4.10） ---------- */
// 幅 320px（1280px の画面を 400% に拡大したときと同じ）でも横スクロールが出ない
test('幅 320px で横スクロールが出ない', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, '#rsi=1', { setup: withAlerts });
  await expect(page.locator('#alert-banner')).toBeVisible();
  await expect(page.locator('#stats')).toContainText('RSI');
  await page.evaluate(() => { document.getElementById('update-banner').hidden = false; });
  await page.click('#table-toggle');
  await page.click('.conv-pick summary');
  const overflow = await page.evaluate(() => {
    const W = document.documentElement.clientWidth;
    // 横にスクロールする領域（数値の表など）の中は除く
    const inScroller = el => { for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return true; return false; };
    return {
      scrollWidth: document.documentElement.scrollWidth, W,
      over: [...document.body.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > W + 0.5 && !inScroller(el))
        .map(el => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.classList.length ? '.' + [...el.classList].join('.') : ''}`).slice(0, 10),
    };
  });
  expect(overflow.over, '画面の右端からはみ出す要素がない').toEqual([]);
  expect(overflow.scrollWidth, 'ページの幅が画面の幅を超えない').toBeLessThanOrEqual(overflow.W);
});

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