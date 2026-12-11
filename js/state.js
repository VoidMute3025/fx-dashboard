// 画面全体で共有する状態
import { JP_NAMES } from './config.js';
import { store } from './util.js';
import { crossRate } from './pairs.js';

export const state = {
  pair: 'USD/JPY',
  watch: /** @type {string[]} */ (store.get('watch', ['EUR/USD', 'GBP/USD', 'AUD/USD'])),
  alerts: /** @type {FxAlert[]} */ (store.get('alerts', [])),          // 形は types/models.d.ts を参照
  history: /** @type {HistoryEntry[]} */ (store.get('alertHistory', [])),   // { at, text }（新しい順）
  days: 91,
  mode: 'single',
  ma: store.get('ma', true),
  bb: store.get('bb', false),
  rsi: store.get('rsi', false),
  newsSaved: store.get('newsSaved', []),
  newsCur: store.get('newsCur', 'all'),
  newsRead: store.get('newsRead', []),
  compare: /** @type {string[]} */ (store.get('compare', ['USD', 'EUR', 'GBP'])),
  auto: store.get('auto', true),
  last: { rates: 0, news: 0 },
  rates: /** @type {LatestRates | null} */ (null), // { date, last, prev }: 1円あたりの各通貨（JPY = 1）
  ratesSaved: false, // rates が前回保存した分（まだ取得できていない）。この間はアラートを判定しない
  yen: /** @type {Record<string, number> | null} */ (null), // 換算用：1通貨あたりの円
  rateDate: /** @type {string | null} */ (null),
};

// API から取った英語の通貨名（日本語名がない通貨用）
/** @type {Record<string, string>} */
export const apiNames = {};
export const curName = (/** @type {string} */ code) => JP_NAMES[code] || apiNames[code] || code;

// which: 'last'（最新の基準日）| 'prev'（その前の営業日）
/** @type {(p: Pair, which: 'last' | 'prev') => number} */
export const cross = (p, which) => crossRate(p, state.rates?.[which]);
