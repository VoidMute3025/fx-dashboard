// 型チェック用の共通のデータの型。JSDoc から名前で参照する（例: /** @param {FxAlert} a */）。画面では読み込まない
// import / export を書かないので、ここの型はどのファイルからも使える

/** 通貨ペア（pairOf の戻り値）。unit は対円で 100 単位にする通貨なら 100 */
interface Pair { key: string; base: string; quote: string; unit: number; }

/** 通貨コード → 1円あたりの値（JPY = 1） */
type RateMap = Record<string, number>;

/** 直近 2 営業日のレート（latestTwo の戻り値） */
interface LatestRates { date: string; last: RateMap; prev: RateMap; }

/** レート指定のアラート */
interface PriceAlert {
  id: number; type?: undefined; pair: string; op: '>=' | '<='; target: number;
  status: 'waiting' | 'hit'; hitDate: string | null; hitRate: number | null;
}

/** 前日比のアラート */
interface PctAlert {
  id: number; type: 'pct'; pair: string; dir: 'up' | 'down' | 'both'; pct: number;
  lastHit: string | null; hitRate: number | null; hitChg: number | null;
}

type FxAlert = PriceAlert | PctAlert;

/** アラートの発動（evaluateAlerts の戻り値の要素）。chg は前日比のときだけ */
interface AlertHit { id: number; date: string; rate: number; chg?: number; text: string; }

/** 通知の設定。quietFrom / quietTo は 0〜23 の時（なしは null） */
interface NotifyPrefs { quietFrom: number | null; quietTo: number | null; group: boolean; }

/** 通知 1 件 */
interface FxNotification { body: string; tag: string; }

/** ニュースの取得元。filter が true なら為替関連の語で絞り込む */
interface NewsSource { name: string; feed: string; filter?: boolean; }

/** ニュースの記事 1 件。time は公開時刻（ミリ秒。不明なら 0） */
interface NewsItem { title: string; url: string; time: number; desc: string; }

/** parseFeed の戻り値。filtered: true=絞り込んだ / false=該当がなく絞り込まず / undefined=絞り込みなし */
interface NewsResult { items: NewsItem[]; source: string; filtered?: boolean; }

/** アラートの発動履歴 1 件。at は発動を記録した時刻（ミリ秒） */
interface HistoryEntry { at: number; text: string; }
