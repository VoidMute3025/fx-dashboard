// 単体テスト：util・keepFocus・pairs・indicators・schedule
import { describe, test, eq, near, ok } from '../harness.js';
import { ymd, daysAgo, esc, digitsFor, safeUrl, parseAmount, relTime, currencyDigits, keepFocus } from '../../js/util.js';
import { pairOf, pairLabel, crossRate } from '../../js/pairs.js';
import { sma, bollinger, rsi } from '../../js/indicators.js';
import { berlinNow, nextBusinessDay, newRatesMayExist } from '../../js/schedule.js';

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
