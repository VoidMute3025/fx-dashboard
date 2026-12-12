// 単体テスト：ニュースの取得元・記事の整形（news-utils）
import { describe, test, eq, ok, throws } from '../harness.js';
import { realLink, titleKey, dedupe, parseFeed, newsSourceNote, newsSearchLinks } from '../../js/news-utils.js';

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
  test('newsSearchLinks は検索語を埋め込んだ https の検索ページを返す', () => {
    const links = newsSearchLinks('ドル円 & 為替');
    eq(links.length, 3);
    const enc = encodeURIComponent('ドル円 & 為替');
    links.forEach(l => {
      ok(l.name, '名前がある');
      eq(new URL(l.url).protocol, 'https:');
      ok(l.url.includes(enc), `${l.name} の URL に検索語が入る`);
      ok(!l.url.includes('rss2json'), 'rss2json を通さない');
    });
  });
});
