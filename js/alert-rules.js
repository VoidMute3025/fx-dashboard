// アラートの条件判定（状態に依存しない）。
// 本体は Service Worker と共有する alert-core.js にある（アラートの形もそちらを参照）
import './alert-core.js';

export const { OP_LABEL, DIR_LABEL, isPct, isMet, pctMet, evaluateAlerts, applyHits,
  DEFAULT_NOTIFY, isQuiet, notificationsFor } = globalThis.fxAlertCore;
export const DIR_TEXT = { both: '以上（上下とも）', up: '以上上昇', down: '以上下落' };
