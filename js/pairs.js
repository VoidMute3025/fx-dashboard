// 通貨ペア "BASE/QUOTE" の扱い（状態に依存しない）。
// 本体は Service Worker と共有する alert-core.js にある
import './alert-core.js';

export const { pairOf, pairLabel, crossRate } = globalThis.fxAlertCore;
/** @type {(c: { code: string, unit?: number }) => string} */
export const unitLabel = c => `${c.unit || ''}${c.code}/JPY`;
