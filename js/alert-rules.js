// アラートの条件判定（状態に依存しない）。
// 本体は Service Worker と共有する alert-core.js にある（アラートの形もそちらを参照）
import './alert-core.js';

// globalThis 経由なので alert-core.js の型が伝わらない。ここで同じ型を付ける（isPct で PctAlert に絞り込めるように）
/**
 * @type {{
 *   OP_LABEL: Record<string, string>, DIR_LABEL: Record<string, string>,
 *   isPct: (a: FxAlert) => a is PctAlert, isMet: (a: Pick<PriceAlert, 'op' | 'target'>, v: number) => boolean, pctMet: (a: PctAlert, chg: number) => boolean,
 *   evaluateAlerts: (alerts: FxAlert[], rates: LatestRates | null | undefined) => AlertHit[],
 *   applyHits: (alerts: FxAlert[], hits: AlertHit[]) => number,
 *   DEFAULT_NOTIFY: NotifyPrefs, isQuiet: (prefs: Partial<NotifyPrefs> | null | undefined, date?: Date) => boolean,
 *   notificationsFor: (hits: AlertHit[], prefs: Partial<NotifyPrefs> | null | undefined, date?: Date) => FxNotification[],
 * }}
 */
const core = globalThis.fxAlertCore;
export const { OP_LABEL, DIR_LABEL, isPct, isMet, pctMet, evaluateAlerts, applyHits,
  DEFAULT_NOTIFY, isQuiet, notificationsFor } = core;
/** @type {Record<string, string>} */
export const DIR_TEXT = { both: '以上（上下とも）', up: '以上上昇', down: '以上下落' };

// 新しいアラートの id。基本は作成時刻（ミリ秒）だが、同じミリ秒に作っても、
// 時計が戻っても、既存の id と重ならないよう、既存の最大値より必ず大きくする
/** @type {(alerts: FxAlert[], now?: number) => number} */
export const nextAlertId = (alerts, now = Date.now()) => Math.max(now, ...alerts.map(a => a.id + 1));
