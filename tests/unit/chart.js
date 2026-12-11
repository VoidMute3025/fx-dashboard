// 単体テスト：比較チャートの色・ニュースの絞り込み語・CSV（compare-picks・chart-table）
import { describe, test, eq, ok } from '../harness.js';
import { CURRENCIES, CUR_WORDS, COMPARE_MAX } from '../../js/config.js';
import { compareColors } from '../../js/compare-picks.js';
import { csvCell } from '../../js/chart-table.js';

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
