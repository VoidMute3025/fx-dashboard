// 通貨ペア "BASE/QUOTE" の扱い（状態に依存しない）
import { CURRENCIES } from './config.js';

// 対円カードの KRW だけ 100 単位で表示
export const pairOf = key => {
  const [base, quote] = key.split('/');
  const c = quote === 'JPY' && CURRENCIES.find(x => x.code === base);
  return { key, base, quote, unit: (c && c.unit) || 1 };
};
export const pairLabel = p => `${p.unit > 1 ? p.unit : ''}${p.base}/${p.quote}`;
export const unitLabel = c => `${c.unit || ''}${c.code}/JPY`;

// rates は「1円あたりの各通貨」（JPY = 1）。クロスレート = rates[quote] / rates[base]
export function crossRate(p, rates) {
  if (!rates || !(p.base in rates) || !(p.quote in rates)) return NaN;
  return p.unit * rates[p.quote] / rates[p.base];
}
