// アラートの条件判定（状態に依存しない）
// レート指定: { id, pair, op: '>=' | '<=', target, status: 'waiting' | 'hit', hitDate, hitRate }
// 前日比:     { id, type: 'pct', pair, dir: 'up' | 'down' | 'both', pct, lastHit, hitRate, hitChg }
export const OP_LABEL = { '>=': '以上', '<=': '以下' };
export const DIR_LABEL = { both: '±', up: '+', down: '−' };
export const DIR_TEXT = { both: '以上（上下とも）', up: '以上上昇', down: '以上下落' };

export const isPct = a => a.type === 'pct';
export const isMet = (a, v) => a.op === '>=' ? v >= a.target : v <= a.target;
// chg: 前日比（%）
export const pctMet = (a, chg) => a.dir === 'up' ? chg >= a.pct : a.dir === 'down' ? chg <= -a.pct : Math.abs(chg) >= a.pct;
