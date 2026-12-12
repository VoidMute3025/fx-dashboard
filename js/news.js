// 為替ニュース（取得・表示・キーワード・既読）
import { CURRENCIES, CUR_WORDS, NEWS_PRESETS, MAX_SAVED_KW, MAX_READ, NEWS_TIMEOUT, NEWS_HEDGE } from './config.js';
import { $, store, hhmm, esc, safeUrl, relTime, getJSON, announce } from './util.js';
import { newsSources, parseFeed, newsSourceNote, newsSearchLinks } from './news-utils.js';
import { state, curName } from './state.js';
import { writeHash } from './hash.js';

/** @type {NewsItem[]} */
let newsItems = [];

// 通貨で絞り込むチップ：すべて・主要通貨を並べ、その他の通貨は「その他」の中にまとめる
const MAJOR_CODES = CURRENCIES.map(c => c.code);
export function renderNewsCurChips() {
  const chip = (/** @type {string} */ c) => `<button class="chip${state.newsCur === c ? ' active' : ''}" data-cur="${c}" aria-pressed="${state.newsCur === c}"`
    + `${c === 'all' ? '' : ` title="${esc(curName(c))}"`}>${c === 'all' ? 'すべて' : c}</button>`;
  const others = Object.keys(CUR_WORDS).filter(c => !MAJOR_CODES.includes(c));
  const open = others.includes(state.newsCur) || $('news-cur-more')?.open; // 選択中か、開いていたら開いたまま
  $('news-cur').innerHTML = ['all', ...MAJOR_CODES.filter(c => c in CUR_WORDS)].map(chip).join('')
    + `<details class="news-cur-more" id="news-cur-more"${open ? ' open' : ''}><summary class="chip">その他</summary><div class="chips">${others.map(chip).join('')}</div></details>`;
  $('news-cur').querySelectorAll('.chip').forEach((/** @type {HTMLElement} */ b) => b.onclick = () => {
    state.newsCur = b.dataset.cur; store.set('newsCur', state.newsCur);
    renderNewsCurChips(); renderNews(newsItems);
  });
}

/** @param {NewsItem[]} items */
function renderNews(items) {
  newsItems = items;
  const re = CUR_WORDS[state.newsCur];
  const shown = re ? items.filter(it => re.test((it.title + ' ' + it.desc).normalize('NFKC'))) : items;
  if (!shown.length) {
    $('news').innerHTML = items.length
      ? `<li class="msg">${esc(state.newsCur)} に関係する記事は見つかりませんでした（全 ${items.length} 件中）。</li>` : '';
    return;
  }
  const read = new Set(state.newsRead);
  $('news').innerHTML = shown.map(it => {
    // 保存済みのキャッシュにも古い形の URL が残りうるので、表示の直前でも確かめる
    const url = safeUrl(it.url);
    const host = url ? new URL(url).hostname.replace(/^www\./, '') : '';
    return `<li${read.has(it.url) ? ' class="read"' : ''}>
      ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(it.title)}</a>` : `<span class="title">${esc(it.title)}</span>`}
      <div class="meta">${esc(relTime(it.time))}${host ? '・' + esc(host) : ''}</div>
      ${it.desc && it.desc !== it.title ? `<p>${esc(it.desc)}</p>` : ''}
    </li>`;
  }).join('');
}

// 戻り値: { items, source, filtered }（parseFeed を参照）
// 上の取得元から順に試す。失敗したらすぐ次へ、遅いときは NEWS_HEDGE 後に次も並行して試し、先に取れたものを使う
/** @param {string} q @returns {Promise<NewsResult>} */
function fetchNews(q) {
  const srcs = newsSources(q);
  /** @type {string[]} */
  const errors = [];
  return new Promise((resolve, reject) => {
    let next = 0, running = 0, done = false;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const startNext = () => {
      clearTimeout(timer);
      if (done || next >= srcs.length) return;
      const src = srcs[next++];
      running++;
      timer = setTimeout(startNext, NEWS_HEDGE);
      fetchNewsFrom(src).then(r => {
        if (done) return;
        done = true; clearTimeout(timer); resolve(r);
      }, e => {
        running--;
        errors.push(`${src.name}: ${e.message}`);
        if (done) return;
        if (next < srcs.length) startNext();
        else if (!running) reject(new Error(errors.join(' ／ ')));
      });
    };
    startNext();
  });
}

// 取得元 1 つから記事を取る（取れなければ例外）
/** @param {NewsSource} src @returns {Promise<NewsResult>} */
async function fetchNewsFrom(src) {
  const j = await getJSON(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(src.feed)}`, NEWS_TIMEOUT);
  return parseFeed(j, src);
}

// ニュースサイトの検索結果へのリンク（新しいタブで開く）
/** @param {string} q */
const searchLinksHtml = q => newsSearchLinks(q)
  .map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a>`).join('・');

/** @param {string} text @param {string} [linksFor] 指定すると、この検索語でニュースサイトを探すリンクも出す */
function showNewsNotice(text, linksFor) {
  const notice = $('news-notice');
  notice.textContent = text + ' ';
  if (linksFor !== undefined) {
    const links = document.createElement('span');
    links.className = 'news-links';
    links.innerHTML = `ニュースサイトで探す：${searchLinksHtml(linksFor)} `;
    notice.append(links);
  }
  const btn = document.createElement('button');
  btn.className = 'btn';
  btn.textContent = '再試行';
  btn.onclick = loadNews;
  notice.append(btn);
  notice.hidden = false;
  // ニュース欄を操作しているときだけ読み上げソフトに知らせる（5 分ごとの自動更新で毎回読まれないように）
  if (notice.closest('section')?.contains(document.activeElement)) announce(text);
}

// ニュースのキャッシュ（fx:news:<検索語>）は、定番・保存したキーワード・今表示中の語の分だけ残す。
// 削除したキーワードや URL で一度だけ開いた語の分がたまり続けないように
/** @param {string} current */
function pruneNewsCache(current) {
  const keep = new Set([...NEWS_PRESETS.map(x => x[1]), ...state.newsSaved, current].map(q => 'fx:news:' + q));
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => /** @type {string} */ (localStorage.key(i))); // 範囲内なので null にならない
    keys.filter(k => k.startsWith('fx:news:') && !keep.has(k)).forEach(k => localStorage.removeItem(k));
  } catch {}
}

let newsReq = 0;
export async function loadNews() {
  const q = $('news-q').value;
  const req = ++newsReq;
  const cacheKey = 'news:' + q;
  pruneNewsCache(q);
  const cached = store.get(cacheKey, null);
  const notice = $('news-notice');
  // キャッシュがあれば先に表示しておき、取得できたら差し替える
  if (cached) renderNews(cached.items);
  else $('news').innerHTML = '<li class="msg">ニュースを取得中…</li>';
  notice.hidden = true;
  try {
    const r = await fetchNews(q);
    if (req !== newsReq) return; // 途中で検索語が変わった
    store.set(cacheKey, { at: Date.now(), items: r.items, source: r.source });
    renderNews(r.items);
    state.last.news = Date.now();
    $('news-stamp').textContent = `最終取得 ${hhmm(state.last.news)}・${r.source}`;
    const note = newsSourceNote(r);
    if (note) showNewsNotice(note);
  } catch (e) {
    if (req !== newsReq) return;
    state.last.news = Date.now(); // 失敗時も次の自動更新までは再試行しない
    if (cached) {
      showNewsNotice(`すべての取得元で取得に失敗したため、キャッシュ（取得: ${relTime(cached.at)}）を表示しています（${e.message}）。`, q);
      $('news-stamp').textContent = `キャッシュ ${hhmm(cached.at)}${cached.source ? '・' + cached.source : ''}`;
    } else {
      // 記事の代わりに、ニュースサイトの検索結果へのリンクを出す（rss2json が止まっていても探せるように）
      $('news').innerHTML = `<li class="msg err">ニュースを取得できませんでした（${esc(e.message)}）。</li>`
        + `<li class="msg news-links">ニュースサイトで「${esc(q)}」を探す：${searchLinksHtml(q)}</li>`;
      showNewsNotice('時間をおいて再試行してください。');
      $('news-stamp').textContent = '';
    }
  }
}

/* ---------- 検索キーワード（定番 + 保存したもの） ---------- */
/** @param {string} [selected] 選ぶ検索語（省くと今の選択のまま） */
export function buildNewsSelect(selected) {
  const sel = $('news-q');
  const cur = selected ?? sel.value ?? NEWS_PRESETS[0][1];
  let html = NEWS_PRESETS.map(([, q, l]) => `<option value="${esc(q)}">${esc(l)}</option>`).join('');
  if (state.newsSaved.length) {
    html += `<optgroup label="保存したキーワード">${state.newsSaved.map((/** @type {string} */ q) => `<option value="${esc(q)}">${esc(q)}</option>`).join('')}</optgroup>`;
  }
  // URL で指定された未保存のキーワードは、その場だけ選択肢に加える
  if (cur && !NEWS_PRESETS.some(x => x[1] === cur) && !state.newsSaved.includes(cur)) {
    html += `<optgroup label="URL で指定"><option value="${esc(cur)}">${esc(cur)}</option></optgroup>`;
  }
  sel.innerHTML = html;
  sel.value = cur || NEWS_PRESETS[0][1];
  syncKeywordDelete();
}

export const syncKeywordDelete = () => { $('news-kw-del').hidden = !state.newsSaved.includes($('news-q').value); };

export function saveKeyword() {
  const q = $('news-kw').value.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!q) return;
  if (!NEWS_PRESETS.some(x => x[1] === q) && !state.newsSaved.includes(q)) {
    state.newsSaved = [...state.newsSaved, q].slice(-MAX_SAVED_KW);
    store.set('newsSaved', state.newsSaved);
  }
  $('news-kw').value = '';
  buildNewsSelect(q); writeHash(); loadNews();
}

export function deleteKeyword() {
  const q = $('news-q').value;
  state.newsSaved = state.newsSaved.filter((/** @type {string} */ x) => x !== q);
  store.set('newsSaved', state.newsSaved);
  buildNewsSelect(NEWS_PRESETS[0][1]); writeHash(); loadNews();
}

// 開いた記事を既読にする（新しいものから MAX_READ 件を記憶）
/** @param {string} url */
export function markRead(url) {
  state.newsRead = [url, ...state.newsRead.filter((/** @type {string} */ u) => u !== url)].slice(0, MAX_READ);
  store.set('newsRead', state.newsRead);
}
