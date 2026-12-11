// ECB 参照レートの公表タイミング。
// 表示中の基準日の翌営業日 16:00（ベルリン時間）になるまでは新しいレートは出ないので、取りに行かない
import { ECB_PUBLISH_HOUR } from './config.js';

// その時点のベルリンの日付と時（夏時間も Intl が扱う）
export const berlinNow = (at = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(at).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
};

// 基準日の次の平日（祝日は考えない。祝日はその後も 30 分ごとに確かめるだけ）
/** @param {string} date YYYY-MM-DD */
export function nextBusinessDay(date) {
  const d = new Date(date + 'T00:00:00Z');
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

// rateDate: 表示中の基準日（YYYY-MM-DD）。まだなければ常に true
/** @param {string | null | undefined} rateDate @param {{ date: string, hour: number }} [now] */
export function newRatesMayExist(rateDate, now = berlinNow()) {
  if (!rateDate) return true;
  const next = nextBusinessDay(rateDate);
  return now.date > next || (now.date === next && now.hour >= ECB_PUBLISH_HOUR);
}
