// 純粋な関数（DOM や通信に依存しないもの。keepFocus だけは DOM を使う）のテスト
import { describe, test, eq, near, ok, throws } from './harness.js';
import { ymd, daysAgo, esc, digitsFor, safeUrl, parseAmount, relTime, currencyDigits, keepFocus } from '../js/util.js';
import { pairOf, pairLabel, crossRate } from '../js/pairs.js';
import { sma, bollinger, rsi } from '../js/indicators.js';
import { berlinNow, nextBusinessDay, newRatesMayExist } from '../js/schedule.js';
import { isMet, pctMet, evaluateAlerts, applyHits, DEFAULT_NOTIFY, isQuiet, notificationsFor, nextAlertId } from '../js/alert-rules.js';
import { CURRENCIES, CUR_WORDS, COMPARE_MAX } from '../js/config.js';
import { bgStore } from '../js/bg-sync.js';
import { isPairKey, isAlert, SETTINGS, checkSettingsFile, isRatesSnapshot } from '../js/validate.js';
import { realLink, titleKey, dedupe, parseFeed, newsSourceNote } from '../js/news-utils.js';
import { hashFor, parseHash } from '../js/hash.js';
import { csvCell, compareColors } from '../js/chart.js';
import '../js/sw-core.js'; // globalThis.fxSwCore（SW と共有）
const { shellKey, pickClosestRange, keysToTrim, raceWithFallback } = globalThis.fxSwCore;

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
  test('currencyDigits は通貨ごとの小数点以下の桁数（形の違うコードは 2）', () => {
    ['JPY', 'KRW', 'IDR', 'HUF', 'ISK'].forEach(c => eq(currencyDigits(c), 0, c));
    ['USD', 'EUR', 'NZD'].forEach(c => eq(currencyDigits(c), 2, c));
    eq(currencyDigits('xx'), 2);
  });
  test('relTime', () => {
    const now = Date.UTC(2026, 11, 8, 12);
    eq(relTime(0, now), '');
    eq(relTime(now - 20e3, now), 'たった今');
    eq(relTime(now - 5 * 60e3, now), '5分前');
    eq(relTime(now - 3 * 3600e3, now), '3時間前');
  });
});

// keepFocus は DOM を使うので、テスト用の欄をページに置いて確かめる
describe('keepFocus', () => {
  const card = (key, first) => `<div data-key="${key}"><button class="main">${key}</button>`
    + `<button data-act="left"${first ? ' disabled' : ''}>◀</button><button data-act="right">▶</button></div>`;
  const withBox = fn => {
    const box = Object.assign(document.createElement('div'), { innerHTML: card('A', true) + card('B') });
    document.body.append(box);
    try { fn(box); } finally { box.remove(); }
  };
  test('作り直したあと、同じ役割の要素にフォーカスを戻す', () => withBox(box => {
    box.querySelector('[data-key="B"] [data-act="right"]').focus();
    keepFocus(box, () => { box.innerHTML = card('A', true) + card('B'); });
    const el = document.activeElement;
    eq(el.dataset.act, 'right');
    eq(el.closest('[data-key]').dataset.key, 'B');
  }));
  test('戻す先が無効なら、同じカードの押せる要素へ移す', () => withBox(box => {
    box.querySelector('[data-key="B"] [data-act="left"]').focus();
    keepFocus(box, () => { box.innerHTML = card('B', true) + card('A'); }); // B を前へ移した
    eq(document.activeElement.className, 'main');
    eq(document.activeElement.closest('[data-key]').dataset.key, 'B');
  }));
  test('戻す先がなければ何もしない', () => withBox(box => {
    box.querySelector('[data-key="B"] .main').focus();
    keepFocus(box, () => { box.innerHTML = card('A', true); }); // B を削除した
    ok(!box.contains(document.activeElement), 'フォーカスは欄の外');
  }));
  test('欄の外にフォーカスがあれば何もしない', () => withBox(box => {
    const outside = document.body.appendChild(document.createElement('button'));
    try {
      outside.focus();
      eq(keepFocus(box, () => 'done'), 'done', 'render の戻り値を返す');
      eq(document.activeElement, outside);
    } finally { outside.remove(); }
  }));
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
  test('nextAlertId は作成時刻を使い、既存の id とは重ならない', () => {
    eq(nextAlertId([], 1000), 1000);
    eq(nextAlertId([{ id: 500 }], 1000), 1000);
    eq(nextAlertId([{ id: 1000 }], 1000), 1001); // 同じミリ秒に 2 つ作った
    eq(nextAlertId([{ id: 2000 }, { id: 1500 }], 1000), 2001); // 時計が戻った
    const a = [];
    for (let i = 0; i < 5; i++) a.push({ id: nextAlertId(a, 1000) });
    eq(new Set(a.map(x => x.id)).size, 5);
  });
});

describe('alert-core（画面と SW で共有する判定）', () => {
  // USD/JPY: 前日 150 → 今日 153（+2%）、EUR/USD: 1.25 のまま
  const rates = {
    date: '2026-12-07',
    last: { JPY: 1, USD: 1 / 153, EUR: 1 / 191.25 },
    prev: { JPY: 1, USD: 1 / 150, EUR: 1 / 187.5 },
  };
  const make = () => [
    { id: 1, pair: 'USD/JPY', op: '>=', target: 152, status: 'waiting', hitDate: null, hitRate: null },
    { id: 2, pair: 'USD/JPY', op: '>=', target: 160, status: 'waiting', hitDate: null, hitRate: null },
    { id: 3, type: 'pct', pair: 'USD/JPY', dir: 'up', pct: 1.5, lastHit: null, hitRate: null, hitChg: null },
    { id: 4, type: 'pct', pair: 'EUR/USD', dir: 'both', pct: 0.5, lastHit: null, hitRate: null, hitChg: null },
    { id: 5, pair: 'GBP/JPY', op: '>=', target: 1, status: 'waiting', hitDate: null, hitRate: null }, // レートなし
  ];
  test('evaluateAlerts は条件を満たしたものだけ返し、元の配列は変えない', () => {
    const alerts = make();
    const hits = evaluateAlerts(alerts, rates);
    eq(hits.map(h => h.id), [1, 3]);
    near(hits[0].rate, 153, 1e-9); near(hits[1].chg, 2, 1e-9);
    eq(hits[0].text, 'USD/JPY が 152.00 以上になりました（153.00、基準日 2026-12-07）');
    eq(hits[1].text, 'USD/JPY が前日比 +2.00% 動きました（153.00、条件 +1.50%、基準日 2026-12-07）');
    eq(alerts, make());
  });
  test('applyHits の後は同じ基準日では再び発動しない', () => {
    const alerts = make();
    const hits = evaluateAlerts(alerts, rates);
    eq(applyHits(alerts, hits), 2);
    eq(alerts[0].status, 'hit'); eq(alerts[0].hitDate, '2026-12-07');
    eq(alerts[2].lastHit, '2026-12-07');
    eq(evaluateAlerts(alerts, rates), []);
    eq(applyHits(alerts, hits), 0, '2 回目は何も変えない');
  });
  test('前日比は基準日が変われば再び発動する', () => {
    const alerts = make();
    applyHits(alerts, evaluateAlerts(alerts, rates));
    eq(evaluateAlerts(alerts, { ...rates, date: '2026-12-08' }).map(h => h.id), [3]);
  });
  test('applyHits は削除済みのアラートを無視する', () => eq(applyHits(make(), [{ id: 99, date: 'x', rate: 1 }]), 0));
  test('100 単位の通貨は config.js と alert-core.js で一致', () => {
    CURRENCIES.forEach(c => eq(pairOf(`${c.code}/JPY`).unit, c.unit || 1, c.code));
  });
});

describe('alert-core（レートの取得）', () => {
  const { latestTwo, fetchLatestRates } = globalThis.fxAlertCore;
  test('latestTwo は日付順に並べ直し、直近 2 営業日に JPY = 1 を足す', () => {
    const r = latestTwo({ rates: { '2026-12-08': { USD: 0.0066 }, '2026-12-04': { USD: 0.0064 }, '2026-12-07': { USD: 0.0065 } } });
    eq(r, { date: '2026-12-08', last: { USD: 0.0066, JPY: 1 }, prev: { USD: 0.0065, JPY: 1 } });
  });
  test('latestTwo は日付が 2 つ未満なら例外', () => {
    throws(() => latestTwo({ rates: { '2026-12-08': { USD: 0.0066 } } }));
    throws(() => latestTwo({}));
    throws(() => latestTwo(null));
  });
  test('fetchLatestRates は 10 日前（ローカル日付）から base=JPY で取得する', async () => {
    const orig = globalThis.fetch;
    let url = '';
    globalThis.fetch = async u => { url = u; return new Response(JSON.stringify({ rates: { '2026-12-07': { USD: 1 }, '2026-12-08': { USD: 2 } } })); };
    try {
      const r = await fetchLatestRates('https://api.example/v1', new Date(2026, 11, 9, 1, 0)); // 日本時間の深夜でも前日にならない
      eq(url, 'https://api.example/v1/2026-11-29..?base=JPY');
      eq(r.date, '2026-12-08');
    } finally { globalThis.fetch = orig; }
  });
});

describe('alert-core（通知の出し方）', () => {
  const at = h => new Date(2026, 11, 9, h, 30);
  const hits = [{ id: 1, date: '2026-12-07', text: 'A' }, { id: 3, date: '2026-12-07', text: 'B' }];
  test('isQuiet: 時間帯なし・開始 = 終了は常に通知する', () => {
    ok(!isQuiet(null, at(3))); ok(!isQuiet({ quietFrom: null, quietTo: 7 }, at(3)));
    ok(!isQuiet({ quietFrom: 5, quietTo: 5 }, at(5)));
  });
  test('isQuiet: 日をまたがない時間帯（開始は含み、終了は含まない）', () => {
    const p = { quietFrom: 1, quietTo: 6 };
    ok(isQuiet(p, at(1))); ok(isQuiet(p, at(5))); ok(!isQuiet(p, at(6))); ok(!isQuiet(p, at(0)));
  });
  test('isQuiet: 日をまたぐ時間帯（23 時〜7 時）', () => {
    const p = { quietFrom: 23, quietTo: 7 };
    ok(isQuiet(p, at(23))); ok(isQuiet(p, at(0))); ok(isQuiet(p, at(6))); ok(!isQuiet(p, at(7))); ok(!isQuiet(p, at(22)));
  });
  test('notificationsFor: まとめる設定なら 2 件以上を 1 件に', () => {
    const n = notificationsFor(hits, { group: true }, at(12));
    eq(n.length, 1);
    eq(n[0].body, '2 件のアラートが発動しました\n・A\n・B');
    eq(n[0].tag, 'fx-alert-1-3-2026-12-07');
  });
  test('notificationsFor: まとめない設定・1 件だけなら発動ごと', () => {
    eq(notificationsFor(hits, { group: false }, at(12)).map(n => n.tag), ['fx-alert-1-2026-12-07', 'fx-alert-3-2026-12-07']);
    eq(notificationsFor(hits.slice(0, 1), { group: true }, at(12)), [{ body: 'A', tag: 'fx-alert-1-2026-12-07' }]);
  });
  test('notificationsFor: 通知しない時間帯・発動なしは空', () => {
    eq(notificationsFor(hits, { quietFrom: 23, quietTo: 7, group: true }, at(2)), []);
    eq(notificationsFor([], DEFAULT_NOTIFY, at(12)), []);
  });
});

describe('bg-sync（IndexedDB の保存先）', () => {
  const db = 'fx-bg-test';
  const drop = () => new Promise(r => { const q = indexedDB.deleteDatabase(db); q.onsuccess = q.onerror = q.onblocked = r; });
  test('put / get / take（take は読んだ後に消す）', async () => {
    await drop();
    const s = bgStore(db);
    eq(await s.get('events'), undefined);
    await s.put('events', [{ id: 1, text: 'a' }]);
    eq(await s.get('events'), [{ id: 1, text: 'a' }]);
    eq(await s.take('events'), [{ id: 1, text: 'a' }]);
    eq(await s.get('events'), undefined);
    await drop();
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
  test('compare は JPY 以外の通貨コードを重複なく COMPARE_MAX まで', () => {
    ok(SETTINGS.compare(['USD', 'EUR'])); ok(SETTINGS.compare(['NZD', 'SEK']));
    ok(!SETTINGS.compare(['USD', 'JPY']), 'JPY');
    ok(!SETTINGS.compare(['USD', 'usd']), '小文字');
    ok(!SETTINGS.compare(['USD', 'USD']), '重複');
    ok(!SETTINGS.compare(Array.from({ length: COMPARE_MAX + 1 }, (_, i) => 'A' + String.fromCharCode(65 + i) + 'Z')), '上限を超える');
  });
  test('conv は主要通貨以外の通貨コードも通す（ウォッチリストと同じ全通貨）', () => {
    ok(SETTINGS.conv({ amount: '1', from: 'NZD', to: 'JPY' }));
    ok(!SETTINGS.conv({ amount: '1', from: 'nzd', to: 'JPY' }), '小文字');
    ok(!SETTINGS.conv({ amount: '1', from: 'XX', to: 'JPY' }), '2 文字');
    ok(!SETTINGS.conv({ amount: 1, from: 'USD', to: 'JPY' }), '金額が文字列でない');
  });
  test('convList は通貨コードの重複なしの配列', () => {
    ok(SETTINGS.convList(['USD', 'NZD'])); ok(SETTINGS.convList([]));
    ok(!SETTINGS.convList(['USD', 'USD']), '重複');
    ok(!SETTINGS.convList(['usd']), '小文字');
    ok(!SETTINGS.convList('USD'), '配列でない');
  });
  test('newsCur はプロトタイプのキー（toString など）を通さない', () => {
    ok(SETTINGS.newsCur('all')); ok(SETTINGS.newsCur('USD'));
    ok(!SETTINGS.newsCur('toString')); ok(!SETTINGS.newsCur('constructor'));
  });
  test('newsRead と notify も書き出しの対象', () => {
    ok(SETTINGS.newsRead(['https://example.com/a']));
    ok(SETTINGS.notify({ quietFrom: 23, quietTo: 7, group: true }));
    ok(SETTINGS.notify({ quietFrom: null, quietTo: 7, group: false }));
    ok(!SETTINGS.notify({ quietFrom: 24, quietTo: 7, group: true }), '24 時');
    ok(!SETTINGS.notify({ quietFrom: 1.5, quietTo: 7, group: true }), '整数でない');
    ok(!SETTINGS.notify({ quietFrom: 1, quietTo: 7 }), 'group なし');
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
  test('hashFor は換算の既定値（JPY → USD・10,000）を省く', () => {
    eq(hashFor(base, '為替', { amount: 10000, from: 'JPY', to: 'USD' }), '#pair=USDJPY&p=3M');
    eq(hashFor(base, '為替', { amount: 5000.5, from: 'JPY', to: 'NZD' }), '#pair=USDJPY&p=3M&conv=JPYNZD&amt=5000.5');
    eq(hashFor(base, '為替', { amount: NaN, from: 'USD', to: 'JPY' }), '#pair=USDJPY&p=3M&conv=USDJPY', '金額が不正なら省く');
    eq(hashFor(base, '為替', { amount: 1, from: '', to: '' }), '#pair=USDJPY&p=3M', '換算の欄がまだない');
  });
  test('parseHash は hashFor の逆', () => {
    const s = { ...base, pair: 'GBP/USD', days: 1826, rsi: true };
    const conv = { amount: 5000, from: 'EUR', to: 'NZD' };
    const { newsQ, ...out } = parseHash(hashFor(s, 'FOMC', conv));
    eq(newsQ, 'FOMC');
    eq(out, { mode: 'single', pair: 'GBP/USD', days: 1826, ma: true, bb: false, rsi: true, conv });
  });
  test('parseHash は不正な値を無視する', () => {
    const r = parseHash('#pair=usdusd&p=9Y&c=usd,jpy,x1&conv=JPY&amt=-5');
    ok(!('pair' in r)); ok(!('days' in r)); eq(r.compare, ['USD']); eq(r.newsQ, '為替');
    eq(r.conv, {}, '換算は今の表示のまま');
  });
  test('parseHash の換算は、書いてある項目だけ返す', () => {
    eq(parseHash('#pair=USDJPY').conv, {});
    eq(parseHash('#amt=500').conv, { amount: 500 });
    eq(parseHash('#conv=usdnzd').conv, { from: 'USD', to: 'NZD' });
  });
});

describe('比較チャートの色とニュースの絞り込み語', () => {
  const color = code => CURRENCIES.find(c => c.code === code).color;
  test('compareColors: 主要通貨は決まった色、その他は空いている色を順に', () => {
    const r = compareColors(['NZD', 'USD', 'SEK']);
    eq(r.USD, color('USD'));
    eq(r.NZD, color('EUR'), 'USD の次に空いている色'); eq(r.SEK, color('GBP'));
  });
  test('compareColors: 上限まで選んでも色が重ならない', () => {
    const codes = ['USD', 'EUR', 'NZD', 'SEK', 'BRL', 'TRY', 'ZAR', 'MXN'].slice(0, COMPARE_MAX);
    eq(new Set(Object.values(compareColors(codes))).size, codes.length);
  });
  test('CUR_WORDS: その他の通貨の語が、似た語に当たらない', () => {
    ok(CUR_WORDS.NZD.test('NZドルが上昇')); ok(!CUR_WORDS.USD.test('NZドルが上昇'), 'NZドルは米ドルではない');
    ok(CUR_WORDS.ZAR.test('南アランド')); ok(!CUR_WORDS.ZAR.test('南アジア'));
    ok(CUR_WORDS.INR.test('インドルピー')); ok(!CUR_WORDS.INR.test('インドネシア'));
    ok(CUR_WORDS.TRY.test('トルコリラ')); ok(!CUR_WORDS.TRY.test('try again'), '英単語');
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

describe('sw-core（SW のキャッシュ判定）', () => {
  const BASE = 'https://example.com/fx/fx-sw.js';
  const API = 'https://api.frankfurter.dev/v1';
  test('shellKey は ? と # を落とし、相対パスを解決する', () => {
    eq(shellKey('./fx-dashboard.html?fbclid=abc#pair=usdjpy', BASE), 'https://example.com/fx/fx-dashboard.html');
    eq(shellKey('./js/main.js', BASE), 'https://example.com/fx/js/main.js');
  });
  test('shellKey は別オリジンの URL をそのまま使う', () =>
    eq(shellKey('https://cdn.jsdelivr.net/npm/x.js?v=1', BASE), 'https://cdn.jsdelivr.net/npm/x.js'));
  test('pickClosestRange は開始日がいちばん近いものを選ぶ', () => {
    const keys = [`${API}/2026-11-01..?base=JPY`, `${API}/2026-11-25..?base=JPY`, `${API}/2026-12-20..?base=JPY`];
    eq(pickClosestRange(`${API}/2026-11-27..?base=JPY`, keys), keys[1]);
  });
  test('pickClosestRange は条件・ホストが違うもの、期間指定でないものを選ばない', () => {
    const keys = [`${API}/2026-11-27..?base=USD`, `https://other.example/v1/2026-11-27..?base=JPY`, `${API}/latest?base=JPY`];
    eq(pickClosestRange(`${API}/2026-11-27..?base=JPY`, keys), null);
  });
  test('pickClosestRange は期間指定でない URL に null を返す', () =>
    eq(pickClosestRange(`${API}/latest?base=JPY`, [`${API}/latest?base=JPY`]), null));
  // キーは「グループ:番号」。groupOf は先頭の文字（r = レート、n = ニュース）
  const groupOf = k => k.split(':')[0];
  test('keysToTrim はグループごとに、古い順に超過分だけ返す', () => {
    eq(keysToTrim(['r:1', 'n:1', 'r:2', 'n:2', 'r:3', 'n:3'], { r: 2, n: 1 }, groupOf), ['r:1', 'n:1', 'n:2']);
    eq(keysToTrim(['r:1', 'r:2'], { r: 3 }, groupOf), []);
  });
  test('keysToTrim は、一方のグループが多くても、もう一方は消さない', () => {
    const news = Array.from({ length: 50 }, (_, i) => `n:${i}`);
    const trimmed = keysToTrim(['r:1', ...news, 'r:2'], { r: 40, n: 30 }, groupOf);
    eq(trimmed.length, 20);
    ok(!trimmed.some(k => k.startsWith('r:')), 'レートは消さない');
  });
  test('keysToTrim は、上限のないグループを消さない', () =>
    eq(keysToTrim(['x:1', 'x:2', 'r:1', 'r:2'], { r: 1 }, groupOf), ['r:1']));
});

describe('sw-core（通信が遅いときのキャッシュ）', () => {
  const later = (v, ms, fail = false) => new Promise((ok, ng) => setTimeout(() => fail ? ng(new Error(v)) : ok(v), ms));
  const never = new Promise(() => {});
  test('通信が先に終われば通信の結果', async () =>
    eq(await raceWithFallback(later('net', 5), async () => 'cache', 50), 'net'));
  test('時間切れでキャッシュがあればキャッシュ', async () =>
    eq(await raceWithFallback(never, async () => 'cache', 10), 'cache'));
  test('時間切れでキャッシュがなければ通信を待つ', async () =>
    eq(await raceWithFallback(later('net', 40), async () => null, 10), 'net'));
  test('通信が失敗すればキャッシュ', async () =>
    eq(await raceWithFallback(later('down', 5, true), async () => 'cache', 50), 'cache'));
  test('通信が失敗しキャッシュもなければ通信の例外', async () => {
    let msg = '';
    try { await raceWithFallback(later('down', 5, true), async () => null, 50); } catch (e) { msg = e.message; }
    eq(msg, 'down');
  });
  test('キャッシュの検索が例外でも、通信の結果を待つ', async () =>
    eq(await raceWithFallback(later('net', 30), async () => { throw new Error('x'); }, 5), 'net'));
});

describe('validate（レートの保存分）', () => {
  const snap = { at: Date.UTC(2026, 11, 9), rates: { date: '2026-12-08', last: { JPY: 1, USD: 0.0066 }, prev: { JPY: 1, USD: 0.0067 } } };
  test('正しい形は通す', () => ok(isRatesSnapshot(snap)));
  test('壊れた形は通さない', () => {
    ok(!isRatesSnapshot(null), 'null');
    ok(!isRatesSnapshot({ ...snap, at: 'x' }), '取得時刻');
    ok(!isRatesSnapshot({ ...snap, rates: { ...snap.rates, date: '12/8' } }), '日付');
    ok(!isRatesSnapshot({ ...snap, rates: { ...snap.rates, last: { JPY: 1, USD: -1 } } }), '負のレート');
    ok(!isRatesSnapshot({ ...snap, rates: { ...snap.rates, last: { JPY: 1, USD: '0.1' } } }), '文字列');
    ok(!isRatesSnapshot({ ...snap, rates: { ...snap.rates, last: { USD: 0.0066 } } }), 'JPY がない');
    ok(!isRatesSnapshot({ ...snap, rates: { ...snap.rates, prev: [] } }), '配列');
  });
  test('設定の書き出しの対象外', () => ok(!('rates' in SETTINGS)));
});
