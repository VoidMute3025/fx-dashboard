// 純粋な関数（DOM や通信に依存しないもの）のテスト
import { describe, test, eq, near, ok, throws } from './harness.js';
import { ymd, daysAgo, esc, digitsFor, safeUrl, parseAmount, relTime } from '../js/util.js';
import { pairOf, pairLabel, crossRate } from '../js/pairs.js';
import { sma, bollinger, rsi } from '../js/indicators.js';
import { berlinNow, nextBusinessDay, newRatesMayExist } from '../js/schedule.js';
import { isMet, pctMet } from '../js/alert-rules.js';
import { isPairKey, isAlert, SETTINGS, checkSettingsFile } from '../js/validate.js';
import { realLink, titleKey, dedupe, parseFeed, newsSourceNote } from '../js/news-utils.js';
import { hashFor, parseHash } from '../js/hash.js';
import { csvCell } from '../js/chart.js';

describe('util', () => {
  test('ymd は端末のローカル日付（深夜でも前日にならない）', () => eq(ymd(new Date(2026, 0, 5, 1, 0)), '2026-01-05'));
  test('daysAgo は月をまたぐ', () => eq(ymd(daysAgo(10, new Date(2026, 2, 5))), '2026-02-23'));
  test('esc は HTML の特殊文字を置き換える', () => eq(esc(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;'));
  test('esc は null を空文字にする', () => eq(esc(null), ''));
  test('digitsFor: 10 未満は 4 桁、それ以外は 2 桁', () => { eq(digitsFor(0.5), 4); eq(digitsFor(150), 2); });
  test('safeUrl は http / https だけ通す', () => {
    eq(safeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
    eq(safeUrl('HTTP://Example.com'), 'http://example.com/');
    eq(safeUrl('javascript:alert(1)'), '');
    eq(safeUrl('ftp://example.com/'), '');
    eq(safeUrl('not a url'), '');
  });
  test('parseAmount はカンマ・全角を受け付け、負数や文字は NaN', () => {
    eq(parseAmount('10,000'), 10000);
    eq(parseAmount('１２３．５'), 123.5);
    eq(parseAmount('-1'), NaN);
    eq(parseAmount('abc'), NaN);
  });
  test('relTime', () => {
    const now = Date.UTC(2026, 11, 8, 12);
    eq(relTime(0, now), '');
    eq(relTime(now - 20e3, now), 'たった今');
    eq(relTime(now - 5 * 60e3, now), '5分前');
    eq(relTime(now - 3 * 3600e3, now), '3時間前');
  });
});

describe('pairs', () => {
  test('対円の KRW だけ 100 単位', () => {
    eq(pairOf('KRW/JPY').unit, 100);
    eq(pairOf('KRW/USD').unit, 1);
    eq(pairLabel(pairOf('KRW/JPY')), '100KRW/JPY');
    eq(pairLabel(pairOf('EUR/USD')), 'EUR/USD');
  });
  test('crossRate は 1円あたりのレートからクロスレートを出す', () => {
    const r = { JPY: 1, USD: 0.005, EUR: 0.004, KRW: 10 };
    near(crossRate(pairOf('USD/JPY'), r), 200);
    near(crossRate(pairOf('EUR/JPY'), r), 250);
    near(crossRate(pairOf('EUR/USD'), r), 1.25);
    near(crossRate(pairOf('KRW/JPY'), r), 10);
  });
  test('crossRate はレートがなければ NaN', () => {
    eq(crossRate(pairOf('GBP/JPY'), { JPY: 1 }), NaN);
    eq(crossRate(pairOf('USD/JPY'), null), NaN);
  });
});

describe('indicators', () => {
  test('sma', () => eq(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]));
  test('bollinger（値が一定なら上下とも中心と同じ）', () => {
    const b = bollinger([2, 2, 2, 2], 2, 2);
    eq(b.mid, [null, 2, 2, 2]); eq(b.upper, [null, 2, 2, 2]); eq(b.lower, [null, 2, 2, 2]);
  });
  test('bollinger（標準偏差 1 → ±2）', () => {
    const b = bollinger([1, 3], 2, 2);
    near(b.upper[1], 4); near(b.lower[1], 0);
  });
  test('rsi: 上がり続けると 100、下がり続けると 0', () => {
    const up = Array.from({ length: 16 }, (_, i) => i + 1);
    const r = rsi(up);
    eq(r.slice(0, 14), new Array(14).fill(null));
    eq(r[14], 100); eq(r[15], 100);
    eq(rsi([...up].reverse())[14], 0);
  });
  test('rsi: 上げ下げが同じなら 50', () => {
    const v = Array.from({ length: 15 }, (_, i) => i % 2 ? 2 : 1);
    near(rsi(v)[14], 50);
  });
});

describe('schedule（ECB の公表時刻）', () => {
  // 2026-12-04 は金曜
  test('nextBusinessDay は土日を飛ばす', () => {
    eq(nextBusinessDay('2026-12-04'), '2026-12-07');
    eq(nextBusinessDay('2026-12-05'), '2026-12-07');
    eq(nextBusinessDay('2026-12-08'), '2026-12-09');
    eq(nextBusinessDay('2026-12-31'), '2027-01-01');
  });
  test('berlinNow は夏時間・冬時間を扱う', () => {
    eq(berlinNow(new Date('2026-07-01T14:30:00Z')), { date: '2026-07-01', hour: 16 });
    eq(berlinNow(new Date('2026-12-31T23:30:00Z')), { date: '2027-01-01', hour: 0 });
  });
  test('newRatesMayExist は翌営業日 16 時から true', () => {
    eq(newRatesMayExist(null), true);
    eq(newRatesMayExist('2026-12-04', { date: '2026-12-05', hour: 20 }), false);
    eq(newRatesMayExist('2026-12-04', { date: '2026-12-07', hour: 15 }), false);
    eq(newRatesMayExist('2026-12-04', { date: '2026-12-07', hour: 16 }), true);
    eq(newRatesMayExist('2026-12-04', { date: '2026-12-08', hour: 0 }), true);
  });
});

describe('alert-rules', () => {
  test('isMet', () => {
    ok(isMet({ op: '>=', target: 150 }, 150));
    ok(!isMet({ op: '>=', target: 150 }, 149.9));
    ok(isMet({ op: '<=', target: 150 }, 149.9));
  });
  test('pctMet は向きごとに判定する', () => {
    ok(pctMet({ dir: 'both', pct: 1 }, -1.2));
    ok(!pctMet({ dir: 'up', pct: 1 }, -1.2));
    ok(pctMet({ dir: 'down', pct: 1 }, -1.2));
    ok(!pctMet({ dir: 'both', pct: 1 }, 0.5));
  });
});

describe('validate（設定ファイル）', () => {
  const price = { id: 1, pair: 'USD/JPY', op: '>=', target: 150, status: 'waiting', hitDate: null, hitRate: null };
  const pct = { id: 2, type: 'pct', pair: 'EUR/USD', dir: 'up', pct: 1, lastHit: null, hitRate: null, hitChg: null };
  test('isPairKey', () => {
    ok(isPairKey('USD/JPY')); ok(!isPairKey('USD/USD')); ok(!isPairKey('usd/jpy')); ok(!isPairKey(1));
  });
  test('isAlert: 正しい形は通す', () => { ok(isAlert(price)); ok(isAlert(pct)); });
  test('isAlert: 壊れた形は通さない', () => {
    ok(!isAlert({ ...price, status: 'hit' }), '達成なのに日付なし');
    ok(!isAlert({ ...price, target: -1 }), '負の目標');
    ok(!isAlert({ ...pct, pct: 100 }), '100% 以上');
    ok(!isAlert({ ...pct, dir: 'sideways' }), '不明な向き');
    ok(!isAlert({ ...price, pair: 'JPY/JPY' }), '同じ通貨');
  });
  test('alerts は id の重複を通さない', () => ok(!SETTINGS.alerts([price, { ...pct, id: 1 }])));
  test('compare は対象の通貨コードだけ', () => { ok(SETTINGS.compare(['USD', 'EUR'])); ok(!SETTINGS.compare(['USD', 'XXX'])); });
  test('newsCur はプロトタイプのキー（toString など）を通さない', () => {
    ok(SETTINGS.newsCur('all')); ok(SETTINGS.newsCur('USD'));
    ok(!SETTINGS.newsCur('toString')); ok(!SETTINGS.newsCur('constructor'));
  });
  test('checkSettingsFile は使える項目と使えない項目に分ける', () => {
    throws(() => checkSettingsFile({ app: 'other', settings: {} }));
    throws(() => checkSettingsFile(null));
    eq(checkSettingsFile({ app: 'fx-dashboard', settings: { ma: true, bb: 'x', foo: 1 } }), { ok: ['ma'], skipped: ['bb', 'foo'] });
  });
});

describe('news-utils', () => {
  test('realLink は Bing のリダイレクトから元の URL を取り出す', () => {
    eq(realLink('https://www.bing.com/news/apiclick.aspx?url=https%3A%2F%2Fex.com%2Fa'), 'https://ex.com/a');
    eq(realLink('https://ex.com/b'), 'https://ex.com/b');
    eq(realLink('壊れた URL'), '壊れた URL');
  });
  test('titleKey は配信元表記・全角半角・記号の違いを無視する', () => {
    eq(titleKey('円安進む - 日経新聞'), titleKey('円安進む｜日経新聞'));
    eq(titleKey('ドル円、１５０円'), titleKey('ドル円 150円'));
  });
  test('dedupe は同じ URL・同じタイトルを除く', () => {
    const items = [
      { url: 'https://a.com/x?utm=1', title: 'A' },
      { url: 'https://a.com/x/', title: 'B' },
      { url: 'https://b.com/', title: 'A - 共同' },
      { url: 'https://c.com/', title: 'C' },
    ];
    eq(dedupe(items).map(i => i.title), ['A', 'C']);
  });
  test('parseFeed はリンクにできない記事を除き、新しい順にする', () => {
    const j = { status: 'ok', items: [
      { title: 'T1', link: 'javascript:x', pubDate: '2026-12-01 10:00:00', description: '<b>d</b>' },
      { title: 'T2', link: 'https://x.com/2', pubDate: '2026-12-02 10:00:00', description: '<p>為替</p>' },
      { title: 'T3', link: 'https://x.com/3', pubDate: '2026-12-03 10:00:00', description: '株価' },
    ] };
    const r = parseFeed(j, { name: 'S' });
    eq(r.items.map(i => i.title), ['T3', 'T2']);
    eq(r.items[1].time, Date.UTC(2026, 11, 2, 10));
    eq(r.items[1].desc, '為替');
    eq(r.filtered, undefined);
  });
  test('parseFeed の絞り込み（為替の語がある記事だけ）', () => {
    const j = { status: 'ok', items: [
      { title: '為替が動く', link: 'https://x.com/1', pubDate: '2026-12-01 10:00:00' },
      { title: '株価', link: 'https://x.com/2', pubDate: '2026-12-01 11:00:00' },
    ] };
    const r = parseFeed(j, { name: 'Y', filter: true });
    eq(r.filtered, true); eq(r.items.length, 1);
  });
  test('parseFeed は失敗の応答で例外', () => {
    throws(() => parseFeed({ status: 'error', message: 'x' }, { name: 'S' }));
    throws(() => parseFeed({ status: 'ok', items: [] }, { name: 'S' }));
  });
  test('newsSourceNote は先頭以外の取得元のときだけ説明を返す', () => {
    eq(newsSourceNote({ source: 'Bing ニュース' }), '');
    ok(newsSourceNote({ source: 'Google ニュース' }).includes('Google ニュース'));
  });
});

describe('hash（URL の # 以降）', () => {
  const base = { mode: 'single', pair: 'USD/JPY', days: 91, ma: true, bb: false, rsi: false, compare: ['USD'] };
  test('hashFor は既定値を省く', () => {
    eq(hashFor({ ...base, pair: 'EUR/USD', days: 365, bb: true }, '為替'), '#pair=EURUSD&p=1Y&bb=1');
    eq(hashFor({ ...base, mode: 'compare', compare: ['USD', 'EUR'], days: 182, ma: false }, '日銀 為替'), '#mode=compare&c=USD,EUR&p=6M&ma=0&news=boj');
    eq(hashFor(base, 'FOMC'), '#pair=USDJPY&p=3M&news=FOMC');
  });
  test('parseHash は hashFor の逆', () => {
    const s = { ...base, pair: 'GBP/USD', days: 1826, rsi: true };
    const { newsQ, ...out } = parseHash(hashFor(s, 'FOMC'));
    eq(newsQ, 'FOMC');
    eq(out, { mode: 'single', pair: 'GBP/USD', days: 1826, ma: true, bb: false, rsi: true });
  });
  test('parseHash は不正な値を無視する', () => {
    const r = parseHash('#pair=usdusd&p=9Y&c=usd,xxx');
    ok(!('pair' in r)); ok(!('days' in r)); eq(r.compare, ['USD']); eq(r.newsQ, '為替');
  });
});

describe('chart', () => {
  test('csvCell は , " 改行を含むときだけ囲む', () => {
    eq(csvCell('x'), 'x');
    eq(csvCell('a,b'), '"a,b"');
    eq(csvCell('say "hi"'), '"say ""hi"""');
    eq(csvCell(1.5), '1.5');
  });
});
