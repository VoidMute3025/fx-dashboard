// テクニカル指標（入力は古い順の値の配列。計算できない位置は null）

// 単純移動平均（データが span 個そろうまでは null）
/** @param {number[]} vals @param {number} span @returns {(number | null)[]} */
export function sma(vals, span) {
  const out = new Array(vals.length).fill(null);
  let sum = 0;
  vals.forEach((v, i) => {
    sum += v;
    if (i >= span) sum -= vals[i - span];
    if (i >= span - 1) out[i] = sum / span;
  });
  return out;
}

// ボリンジャーバンド（中心 = span 日の単純移動平均、上下 = 中心 ± k × 標準偏差）
/** @param {number[]} vals */
export function bollinger(vals, span = 20, k = 2) {
  const mid = sma(vals, span);
  /** @type {(number | null)[]} */
  const upper = mid.map(() => null);
  /** @type {(number | null)[]} */
  const lower = mid.map(() => null);
  mid.forEach((m, i) => {
    if (m == null) return;
    let s = 0;
    for (let j = i - span + 1; j <= i; j++) s += (vals[j] - m) ** 2;
    const sd = Math.sqrt(s / span);
    upper[i] = m + k * sd; lower[i] = m - k * sd;
  });
  return { mid, upper, lower };
}

// RSI（ワイルダーの平滑化）
/** @param {number[]} vals @returns {(number | null)[]} */
export function rsi(vals, span = 14) {
  /** @type {(number | null)[]} */
  const out = vals.map(() => null);
  let gain = 0, loss = 0;
  const calc = () => loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= span) {
      gain += up; loss += dn;
      if (i === span) { gain /= span; loss /= span; out[i] = calc(); }
    } else {
      gain = (gain * (span - 1) + up) / span; loss = (loss * (span - 1) + dn) / span;
      out[i] = calc();
    }
  }
  return out;
}
