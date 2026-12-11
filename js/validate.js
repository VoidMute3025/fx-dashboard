// 設定ファイル（書き出し・読み込み）の項目と、読み込むときの形のチェック
import { CUR_WORDS, COMPARE_MAX } from './config.js';
import { isPct } from './alert-rules.js';

export const isBool = (/** @type {any} */ v) => typeof v === 'boolean';
export const isStr = (/** @type {any} */ v) => typeof v === 'string';
export const isStrArr = (/** @type {any} */ v) => Array.isArray(v) && v.every(isStr);
export const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const isNum = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
export const isPairKey = (/** @type {any} */ k) => isStr(k) && /^([A-Z]{3})\/(?!\1)[A-Z]{3}$/.test(k);
export const isDateStr = (/** @type {any} */ v) => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const orNull = (/** @type {(v: any) => boolean} */ check) => (/** @type {any} */ v) => v === null || v === undefined || check(v);
export const isTime = (/** @type {any} */ v) => isNum(v) && !isNaN(new Date(v).getTime()); // toISOString が例外にならない範囲
export const isCodeStr = (/** @type {any} */ v) => isStr(v) && /^[A-Z]{3}$/.test(v);
// 比較チャートの通貨：形の正しいコード（JPY 以外）を重複なく、COMPARE_MAX まで。
// レートにある通貨かどうかは、レート取得後に画面側で確かめる
export const cleanCompare = (/** @type {any[]} */ codes) => [...new Set(codes)].filter(c => isCodeStr(c) && c !== 'JPY').slice(0, COMPARE_MAX);
export const isHour = (/** @type {any} */ v) => Number.isInteger(v) && v >= 0 && v <= 23;

// アラート 1 件の形。描画や判定で使う項目がすべて正しい型か確かめる（壊れたファイルで画面が止まらないように）
export const isAlert = (/** @type {any} */ a) => isObj(a) && isNum(a.id) && isPairKey(a.pair) && (isPct(a)
  ? ['both', 'up', 'down'].includes(a.dir) && isNum(a.pct) && a.pct > 0 && a.pct < 100
    && orNull(isDateStr)(a.lastHit) && orNull(isNum)(a.hitRate) && orNull(isNum)(a.hitChg)
  : a.type === undefined && ['>=', '<='].includes(a.op) && isNum(a.target) && a.target > 0
    && ['waiting', 'hit'].includes(a.status) && orNull(isDateStr)(a.hitDate) && orNull(isNum)(a.hitRate)
    && (a.status === 'waiting' || (isDateStr(a.hitDate) && isNum(a.hitRate))));

// 前回取得したレートの保存分（fx:rates）: { at: 取得時刻, rates: { date, last, prev } }。
// last / prev は「1円あたりの各通貨」で、値はすべて正の数。設定の書き出しの対象外
const isRateMap = (/** @type {any} */ v) => isObj(v) && Object.entries(v).every(([k, x]) => isCodeStr(k) && isNum(x) && x > 0);
export const isRatesSnapshot = (/** @type {any} */ v) => isObj(v) && isTime(v.at) && isObj(v.rates) && isDateStr(v.rates.date)
  && isRateMap(v.rates.last) && v.rates.last.JPY === 1 && isRateMap(v.rates.prev);

// 書き出す項目と、読み込むときの形のチェック（ニュースのキャッシュ fx:news:*・レートの保存分 fx:rates は対象外）
/** @type {Record<string, (v: any) => boolean>} */
export const SETTINGS = {
  theme: v => ['auto', 'light', 'dark'].includes(v),
  auto: isBool, ma: isBool, bb: isBool, rsi: isBool,
  compare: v => isStrArr(v) && cleanCompare(v).length === v.length,
  watch: v => isStrArr(v) && v.every(isPairKey) && new Set(v).size === v.length,
  alerts: v => Array.isArray(v) && v.every(isAlert) && new Set(v.map(a => a.id)).size === v.length, // id は削除・再設定で使うので重複不可
  alertHistory: v => Array.isArray(v) && v.every(h => isObj(h) && isTime(h.at) && isStr(h.text)),
  collapsed: isStrArr,
  // 換算はウォッチリストと同じ全通貨が対象。レートにない通貨は画面側で既定値に戻す
  conv: v => isObj(v) && isStr(v.amount) && [v.from, v.to].every(isCodeStr),
  convList: v => isStrArr(v) && v.every(isCodeStr) && new Set(v).size === v.length, // 換算の金額一覧に出す通貨
  newsSaved: isStrArr,
  newsCur: v => v === 'all' || (isStr(v) && Object.hasOwn(CUR_WORDS, v)), // in だと toString なども通る
  newsRead: isStrArr,
  notify: v => isObj(v) && orNull(isHour)(v.quietFrom) && orNull(isHour)(v.quietTo) && isBool(v.group),
};

// 読み込んだ JSON のうち、使える項目と使えない項目に分ける（形が違えば例外）
/** @param {any} j */
export function checkSettingsFile(j) {
  if (j?.app !== 'fx-dashboard' || !isObj(j.settings)) throw new Error('fx-dashboard の設定ファイルではありません');
  const ok = Object.keys(SETTINGS).filter(k => k in j.settings && SETTINGS[k](j.settings[k]));
  const skipped = Object.keys(j.settings).filter(k => !ok.includes(k));
  return { ok, skipped };
}
