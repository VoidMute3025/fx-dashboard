// アラート判定・レートの取得・バックグラウンド確認用の保存先（IndexedDB）。画面と Service Worker で共有する。
// 画面は ES モジュールとして、SW は importScripts で読み込むので、import / export は使わず
// globalThis.fxAlertCore に入れる（どちらで読んでも同じように動く書き方にしておく）
(() => {
  /* ---------- 通貨ペアと表示 ---------- */
  // 対円で 100 単位にする通貨（config.js の CURRENCIES の unit と同じ。テストで一致を確かめる）
  /** @type {Record<string, number>} */
  const JPY_UNITS = { KRW: 100 };
  /** @type {(key: string) => Pair} */
  const pairOf = key => {
    const [base, quote] = key.split('/');
    const unit = quote === 'JPY' && Object.hasOwn(JPY_UNITS, base) ? JPY_UNITS[base] : 1;
    return { key, base, quote, unit };
  };
  /** @type {(p: Pair) => string} */
  const pairLabel = p => `${p.unit > 1 ? p.unit : ''}${p.base}/${p.quote}`;
  // rates は「1円あたりの各通貨」（JPY = 1）。クロスレート = rates[quote] / rates[base]
  /** @type {(p: Pair, rates: RateMap | null | undefined) => number} */
  const crossRate = (p, rates) => {
    if (!rates || !(p.base in rates) || !(p.quote in rates)) return NaN;
    return p.unit * rates[p.quote] / rates[p.base];
  };
  // 1 未満などの小さい値は小数 4 桁、それ以外は 2 桁
  /** @type {(v: number) => number} */
  const digitsFor = v => v < 10 ? 4 : 2;
  /** @type {(v: number, d?: number) => string} */
  const fmt = (v, d = 2) => v.toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d });

  /* ---------- 日付と通信 ---------- */
  // 端末のローカル日付（toISOString は UTC なので、日本時間の 0〜9 時は前日になってしまう）
  /** @type {(d: Date) => string} */
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  /** @type {(n: number, from?: Date) => Date} */
  const daysAgo = (n, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() - n); return d; };

  /** @param {string} url @param {number} [timeoutMs] @returns {Promise<any>} */
  async function getJSON(url, timeoutMs = 15000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      throw e.name === 'AbortError' ? new Error('タイムアウト') : e;
    } finally { clearTimeout(t); }
  }

  // Frankfurter の期間データ（base=JPY）から直近 2 営業日を取り出す: { date, last, prev }（1円あたりの各通貨。JPY = 1）
  /** @param {any} data Frankfurter の応答 @returns {LatestRates} */
  function latestTwo(data) {
    const dates = Object.keys(data?.rates ?? {}).sort();
    if (dates.length < 2) throw new Error('直近 2 営業日のレートがありません');
    const [prev, last] = dates.slice(-2);
    return { date: last, last: { ...data.rates[last], JPY: 1 }, prev: { ...data.rates[prev], JPY: 1 } };
  }
  // 直近 2 営業日を確実に含むよう 10 日分を取る（画面の loadRates と SW のバックグラウンド確認で共有）
  const RATES_LOOKBACK_DAYS = 10;
  /** @type {(api: string, now?: Date) => Promise<LatestRates>} */
  const fetchLatestRates = async (api, now = new Date()) =>
    latestTwo(await getJSON(`${api}/${ymd(daysAgo(RATES_LOOKBACK_DAYS, now))}..?base=JPY`));

  /* ---------- 条件 ---------- */
  // レート指定: { id, pair, op: '>=' | '<=', target, status: 'waiting' | 'hit', hitDate, hitRate }
  // 前日比:     { id, type: 'pct', pair, dir: 'up' | 'down' | 'both', pct, lastHit, hitRate, hitChg }
  // （型は types/models.d.ts の PriceAlert・PctAlert）
  const OP_LABEL = { '>=': '以上', '<=': '以下' };
  const DIR_LABEL = { both: '±', up: '+', down: '−' };
  /** @type {(a: FxAlert) => a is PctAlert} */
  const isPct = a => a.type === 'pct';
  /** @type {(a: Pick<PriceAlert, 'op' | 'target'>, v: number) => boolean} */
  const isMet = (a, v) => a.op === '>=' ? v >= a.target : v <= a.target;
  // chg: 前日比（%）
  /** @type {(a: PctAlert, chg: number) => boolean} */
  const pctMet = (a, chg) => a.dir === 'up' ? chg >= a.pct : a.dir === 'down' ? chg <= -a.pct : Math.abs(chg) >= a.pct;

  // 条件を満たしたアラートを返す（alerts は変えない）。
  // レート指定は待機中のものだけ、前日比は同じ基準日にまだ知らせていないものだけ
  // rates: { date, last, prev }（last / prev は 1円あたりの各通貨）
  /** @param {FxAlert[]} alerts @param {LatestRates | null | undefined} rates @returns {AlertHit[]} */
  function evaluateAlerts(alerts, rates) {
    /** @type {AlertHit[]} */
    const hits = [];
    if (!rates?.last) return hits;
    for (const a of alerts) {
      const p = pairOf(a.pair), v = crossRate(p, rates.last);
      if (isNaN(v)) continue;
      if (isPct(a)) {
        if (a.lastHit === rates.date) continue;
        const b = crossRate(p, rates.prev), chg = (v - b) / b * 100;
        if (isNaN(chg) || !pctMet(a, chg)) continue;
        hits.push({ id: a.id, date: rates.date, rate: v, chg,
          text: `${pairLabel(p)} が前日比 ${chg > 0 ? '+' : ''}${fmt(chg)}% 動きました（${fmt(v, digitsFor(v))}、条件 ${DIR_LABEL[a.dir]}${fmt(a.pct)}%、基準日 ${rates.date}）` });
      } else {
        if (a.status !== 'waiting' || !isMet(a, v)) continue;
        const dg = digitsFor(a.target);
        hits.push({ id: a.id, date: rates.date, rate: v,
          text: `${pairLabel(p)} が ${fmt(a.target, dg)} ${OP_LABEL[a.op]}になりました（${fmt(v, dg)}、基準日 ${rates.date}）` });
      }
    }
    return hits;
  }

  // 発動をアラートに書き込む（同じ発動を 2 回入れても変わらない）。書き込んだ件数を返す
  /** @param {FxAlert[]} alerts @param {AlertHit[]} hits */
  function applyHits(alerts, hits) {
    let n = 0;
    for (const h of hits) {
      const a = alerts.find(x => x.id === h.id);
      if (!a) continue;
      if (isPct(a)) {
        if (a.lastHit === h.date) continue;
        Object.assign(a, { lastHit: h.date, hitRate: h.rate, hitChg: h.chg });
      } else {
        if (a.status !== 'waiting') continue;
        Object.assign(a, { status: 'hit', hitDate: h.date, hitRate: h.rate });
      }
      n++;
    }
    return n;
  }

  /* ---------- 通知の出し方 ---------- */
  // 設定: { quietFrom, quietTo: 0〜23 の時（なしは null）, group: 同時の発動を 1 件の通知にまとめるか }
  /** @type {NotifyPrefs} */
  const DEFAULT_NOTIFY = { quietFrom: null, quietTo: null, group: true };
  // 通知しない時間帯か（開始 > 終了なら日をまたぐ。開始 = 終了は時間帯なしと見なす）
  /** @param {Partial<NotifyPrefs> | null | undefined} prefs @param {Date} [date] */
  function isQuiet(prefs, date = new Date()) {
    const f = prefs?.quietFrom, t = prefs?.quietTo;
    if (f == null || t == null || f === t) return false;
    const h = date.getHours();
    return f < t ? h >= f && h < t : h >= f || h < t;
  }
  // 発動（{ id, date, text }）から出す通知（{ body, tag }）を作る。通知しない時間帯なら空。
  // tag が同じ通知は置き換わるので、同じ発動を 2 回知らせても 1 件になる
  /** @param {AlertHit[]} hits @param {Partial<NotifyPrefs> | null | undefined} prefs @param {Date} [date] @returns {FxNotification[]} */
  function notificationsFor(hits, prefs, date = new Date()) {
    if (!hits.length || isQuiet(prefs, date)) return [];
    if ((prefs?.group ?? true) && hits.length > 1) {
      return [{ body: `${hits.length} 件のアラートが発動しました\n${hits.map(h => `・${h.text}`).join('\n')}`,
        tag: `fx-alert-${hits.map(h => h.id).join('-')}-${hits[0].date}` }];
    }
    return hits.map(h => ({ body: h.text, tag: `fx-alert-${h.id}-${h.date}` }));
  }

  /* ---------- バックグラウンド確認用の保存先 ---------- */
  // キー alerts: アラートの写し（画面が保存のたびに書く）／ events: SW が発動させた記録（画面が取り込んで消す）
  //      notify: 通知の設定の写し（画面が変更のたびに書く）
  const BG_DB = 'fx-bg';
  const BG_STORE = 'kv';
  const BG_TAG = 'fx-alerts';
  const MAX_EVENTS = 50;
  /** @param {string} [name] @returns {Promise<IDBDatabase>} */
  function openDb(name = BG_DB) {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(BG_STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  // 1 つのトランザクションで store を操作する。fn は同期的に要求を出し、戻り値を後で読む関数を返してよい
  /** @param {string} name @param {IDBTransactionMode} mode @param {(store: IDBObjectStore) => any} fn @returns {Promise<any>} */
  async function withStore(name, mode, fn) {
    const db = await openDb(name);
    return new Promise((resolve, reject) => {
      const t = db.transaction(BG_STORE, mode);
      const read = fn(t.objectStore(BG_STORE));
      t.oncomplete = () => { db.close(); resolve(typeof read === 'function' ? read() : undefined); };
      t.onerror = t.onabort = () => { db.close(); reject(t.error); };
    });
  }

  globalThis.fxAlertCore = {
    JPY_UNITS, pairOf, pairLabel, crossRate, digitsFor, fmt,
    ymd, daysAgo, getJSON, latestTwo, RATES_LOOKBACK_DAYS, fetchLatestRates,
    OP_LABEL, DIR_LABEL, isPct, isMet, pctMet, evaluateAlerts, applyHits,
    DEFAULT_NOTIFY, isQuiet, notificationsFor,
    BG_DB, BG_STORE, BG_TAG, MAX_EVENTS, openDb, withStore,
  };
})();
