// ニュースの取得元と、記事データの整形（DOM や状態に依存しない）
import { FX_WORDS } from './config.js';
import { safeUrl } from './util.js';

// 上から順に試し、最初に取得できたものを使う
/** @type {(q: string) => NewsSource[]} */
export const newsSources = q => [
  { name: 'Bing ニュース', feed: `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=ja&cc=JP` },
  { name: 'Google ニュース', feed: `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ja&gl=JP&ceid=JP:ja` },
  // 検索に対応していない経済ニュース全体のフィードなので、為替関連の語で絞り込む
  { name: 'Yahoo!ニュース（経済）', feed: 'https://news.yahoo.co.jp/rss/categories/business.xml', filter: true },
];

// すべての取得元で取れなかったときに出す、ニュースサイトの検索結果へのリンク（rss2json を通さない）
/** @type {(q: string) => { name: string, url: string }[]} */
export const newsSearchLinks = q => [
  { name: 'Bing ニュース', url: `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&setlang=ja&cc=JP` },
  { name: 'Google ニュース', url: `https://news.google.com/search?q=${encodeURIComponent(q)}&hl=ja&gl=JP&ceid=JP:ja` },
  { name: 'Yahoo!ニュース', url: `https://news.yahoo.co.jp/search?p=${encodeURIComponent(q)}` },
];

// Bing のリダイレクト URL から元記事の URL を取り出す
/** @param {string} link */
export function realLink(link) {
  try {
    const u = new URL(link);
    if (u.hostname.endsWith('bing.com') && u.searchParams.get('url')) return u.searchParams.get('url');
  } catch {}
  return link;
}

// 重複判定用にタイトルを正規化（全角半角・末尾の配信元表記・記号や空白を除去）
/** @param {any} t */
export function titleKey(t) {
  return String(t || '').normalize('NFKC').toLowerCase()
    .replace(/\s*[-|｜–—]\s*[^-|｜–—]{1,30}$/, '')   // 「… - 配信元」
    .replace(/[（(【[][^）)】\]]{1,20}[）)】\]]\s*$/, '') // 末尾の（配信元）
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

// 同じ URL（? # 以降と末尾の / は無視）か、同じタイトルの記事は最初の 1 件だけ残す
/** @param {NewsItem[]} items */
export function dedupe(items) {
  const seenUrl = new Set(), seenTitle = new Set();
  return items.filter(it => {
    const url = it.url.replace(/[?#].*$/, '').replace(/\/$/, '');
    const key = titleKey(it.title);
    if (seenUrl.has(url) || (key && seenTitle.has(key))) return false;
    seenUrl.add(url); if (key) seenTitle.add(key);
    return true;
  });
}

// rss2json の応答を記事の配列にする
// 戻り値の filtered: true=為替関連で絞り込んだ / false=該当がなく絞り込まずに表示 / undefined=絞り込みなし
/** @param {any} j rss2json の応答 @param {NewsSource} src @returns {NewsResult} */
export function parseFeed(j, src) {
  if (j?.status !== 'ok' || !j.items?.length) throw new Error(j?.message || '記事がありません');
  /** @type {NewsItem[]} */
  let items = j.items.map((/** @type {any} */ it) => ({
    title: it.title,
    url: safeUrl(realLink(it.link)),
    time: Date.parse(String(it.pubDate).replace(' ', 'T') + 'Z') || 0, // rss2json の pubDate は UTC
    desc: (it.description || '').replace(/<[^>]*>/g, '').trim(),
  })).filter((/** @type {NewsItem} */ it) => it.url); // リンクにできない記事は出さない
  let filtered;
  if (src.filter) {
    const hit = items.filter(it => FX_WORDS.test(it.title + ' ' + it.desc));
    filtered = hit.length > 0;
    if (filtered) items = hit;
  }
  return { items: dedupe(items.sort((a, b) => b.time - a.time)), source: src.name, filtered };
}

// 先頭の取得元以外を使ったときの説明
/** @param {Partial<NewsResult>} r */
export function newsSourceNote(r) {
  const primary = newsSources('')[0].name;
  if (!r.source || r.source === primary) return '';
  let s = `${primary} から取得できなかったため、${r.source} の記事を表示しています。`;
  if (r.filtered === true) s += '為替関連の記事だけに絞り込んでいます。';
  if (r.filtered === false) s += '為替関連の記事が見つからなかったため、経済ニュースをそのまま表示しています。';
  return s;
}
