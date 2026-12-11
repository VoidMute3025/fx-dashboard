// 単体テスト：設定ファイル・レートの保存分の検査（validate）と URL の # 以降（hash）
import { describe, test, eq, ok, throws } from '../harness.js';
import { COMPARE_MAX } from '../../js/config.js';
import { isPairKey, isAlert, SETTINGS, checkSettingsFile, isRatesSnapshot } from '../../js/validate.js';
import { hashFor, parseHash } from '../../js/hash.js';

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
