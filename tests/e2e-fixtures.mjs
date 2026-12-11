// E2E テストの共通の準備（tests/*.spec.mjs から読み込む。*.spec.mjs ではないので、これ自体はテストとして読まれない）
// レートとニュースの API は固定データで置き換え、時計も固定する
import { test, expect } from '@playwright/test';

export const NOW = new Date('2026-12-09T01:00:00Z'); // 水曜 10:00（日本時間）。ECB の当日分はまだ出ていない
export const LAST_DATE = '2026-12-08';
// 1 単位あたりの円（最新の基準日の値。換算の期待値はここから計算する）
export const YEN = { USD: 150, EUR: 160, GBP: 190, AUD: 100, CAD: 110, CHF: 170, CNY: 21, KRW: 0.11, NZD: 90 }; // NZD は主要通貨以外の例
export const money = v => v.toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------- 固定データ ---------- */
// start〜LAST_DATE の平日。古い日ほど少しずらして、チャートや前日比が平らにならないようにする
export function businessDays(start) {
  const out = [];
  for (let d = new Date(start + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= LAST_DATE; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
export const yenOn = (code, i, n) => code === 'JPY' ? 1 : YEN[code] * (1 + 0.002 * ((n - 1 - i) % 7));

export function frankfurter(url) {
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

export const NEWS = {
  status: 'ok',
  items: [
    { title: 'ドル円、150円台で推移', link: 'https://example.com/news/1', pubDate: '2026-12-09 00:30:00', description: '外国為替市場でドル円は…' },
    { title: 'ユーロ円が上昇', link: 'https://example.com/news/2', pubDate: '2026-12-08 23:00:00', description: 'ECB の…' },
  ],
};
export const CORS = { 'access-control-allow-origin': '*' };

/* ---------- 準備 ---------- */
let newsRequests = 0;
let errors = [];
export const newsRequestCount = () => newsRequests;

// API の置き換えと、コンソールエラーがないことの確認。各 spec の先頭で呼ぶ
// （このモジュールは 1 回しか読まれないので、ここに直接 beforeEach を書くと 2 つ目の spec では登録されない）
export function useMockApis() {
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
}

// ページを開いて、レートが表示されるまで待つ
// setup: 読み込み前にページだけの準備（API の置き換えなど）。netErrorsOk: 通信失敗のコンソール表示を許す
// fresh: 取得したレートで描き直されるまで待つ（前回の保存分 fx:rates があると、それが先に表示されるため）
export async function open(page, hash = '', { setup, netErrorsOk = false, fresh = true } = {}) {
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
