// 定数（DOM や状態に依存しない）
export const API = 'https://api.frankfurter.dev/v1';
export const CURRENCIES = [
  { code: 'USD', name: '米ドル',       color: '#3b82f6' },
  { code: 'EUR', name: 'ユーロ',       color: '#f59e0b' },
  { code: 'GBP', name: '英ポンド',     color: '#10b981' },
  { code: 'AUD', name: '豪ドル',       color: '#ef4444' },
  { code: 'CAD', name: 'カナダドル',   color: '#a855f7' },
  { code: 'CHF', name: 'スイスフラン', color: '#ec4899' },
  { code: 'CNY', name: '人民元',       color: '#14b8a6' },
  { code: 'KRW', name: '韓国ウォン',   color: '#84cc16', unit: 100 },
];
export const CONV_CODES = [{ code: 'JPY', name: '日本円' }, ...CURRENCIES];
export const CONV_DEFAULT = { amount: 10000, from: 'JPY', to: 'USD' }; // 換算の既定値（URL ではこの値のとき省く）
// 比較チャートで同時に選べる通貨の数（線の色は CURRENCIES の 8 色を使い回す）
export const COMPARE_MAX = CURRENCIES.length;
/** @type {[label: string, days: number][]} */
export const PERIODS = [ ['1M', 30], ['3M', 91], ['6M', 182], ['1Y', 365], ['5Y', 1826] ];
export const MA_SPANS = [25, 75];
export const MA_WARMUP_DAYS = 120; // 75営業日ぶんを確保するための余分な暦日
export const CHART_CACHE_MAX = 20;

export const NEWS_INTERVAL = 5 * 60 * 1000;
export const RATES_INTERVAL = 30 * 60 * 1000;
// ECB の参照レートは営業日の 16:00（中央ヨーロッパ時間）ごろに 1 日 1 回出る
export const ECB_PUBLISH_HOUR = 16;

// 通貨名（日本語名がないものは API の英語名、それもなければコード）
/** @type {Record<string, string>} */
export const JP_NAMES = {
  JPY: '日本円', USD: '米ドル', EUR: 'ユーロ', GBP: '英ポンド', AUD: '豪ドル', CAD: 'カナダドル', CHF: 'スイスフラン',
  CNY: '人民元', KRW: '韓国ウォン', NZD: 'NZドル', HKD: '香港ドル', SGD: 'シンガポールドル', SEK: 'スウェーデンクローナ',
  NOK: 'ノルウェークローネ', DKK: 'デンマーククローネ', MXN: 'メキシコペソ', ZAR: '南アフリカランド', TRY: 'トルコリラ',
  INR: 'インドルピー', BRL: 'ブラジルレアル', THB: 'タイバーツ', PLN: 'ポーランドズロチ', IDR: 'インドネシアルピア',
  PHP: 'フィリピンペソ', MYR: 'マレーシアリンギット', CZK: 'チェココルナ', HUF: 'ハンガリーフォリント',
  ILS: 'イスラエルシェケル', ISK: 'アイスランドクローナ', RON: 'ルーマニアレウ', BGN: 'ブルガリアレフ',
};

/* ---------- ニュース ---------- */
export const NEWS_PRESETS = [ // [URL 用の名前, 検索語, 表示名]
  ['fx', '為替', '為替全般'], ['usdjpy', 'ドル円', 'ドル円'], ['eurjpy', 'ユーロ円', 'ユーロ円'],
  ['yen', '円安 OR 円高', '円安・円高'], ['boj', '日銀 為替', '日銀・介入'],
];
export const MAX_SAVED_KW = 20;
export const MAX_READ = 300;
export const NEWS_TIMEOUT = 8000; // 取得元 1 つあたりの待ち時間
export const NEWS_HEDGE = 3000;   // この時間で返事がなければ、待ったまま次の取得元も試し始める
export const FX_WORDS = /為替|円安|円高|円相場|ドル|ユーロ|ポンド|元安|元高|ウォン|日銀|介入|FRB|ECB|利上げ|利下げ|金利|NY円/;
// 通貨での絞り込み（見出しと概要にこの語が含まれる記事だけ表示）
/** @type {Record<string, RegExp>} */
export const CUR_WORDS = {
  USD: /(?<![豪ダZ港湾ル])ドル|米国|米[経金雇物C]|米中|日米|FRB|FOMC|パウエル|USD/i,
  EUR: /ユーロ|ECB|欧州|ラガルド|EUR/i,
  GBP: /ポンド|英国|英中銀|英経済|イングランド銀|BOE|GBP/i,
  AUD: /豪|オーストラリア|RBA|AUD/i,
  CAD: /カナダ|加ドル|CAD/i,
  CHF: /スイス|SNB|CHF/i,
  CNY: /人民元|中国|元安|元高|人民銀|CNY/i,
  KRW: /ウォン|韓国|KRW/i,
  // その他の通貨（ECB 参照レートのある通貨。画面では「その他」にまとめる）。
  // 3 文字のコードは英文の単語（try など）に当たらないよう、大文字・単語の区切りだけで探す
  BRL: /ブラジル|\bBRL\b/,
  CZK: /チェコ|コルナ|\bCZK\b/,
  DKK: /デンマーク|\bDKK\b/,
  HKD: /香港|\bHKD\b/,
  HUF: /ハンガリー|フォリント|\bHUF\b/,
  IDR: /インドネシア|ルピア|\bIDR\b/,
  ILS: /イスラエル|シェケル|\bILS\b/,
  INR: /インド(?!ネシア)|ルピー|\bINR\b/,
  ISK: /アイスランド|\bISK\b/,
  MXN: /メキシコ|\bMXN\b/,
  MYR: /マレーシア|リンギ|\bMYR\b/,
  NOK: /ノルウェー|\bNOK\b/,
  NZD: /NZドル|ニュージーランド|RBNZ|\bNZD\b/,
  PHP: /フィリピン|\bPHP\b/,
  PLN: /ポーランド|ズロチ|\bPLN\b/,
  RON: /ルーマニア|\bRON\b/,
  SEK: /スウェーデン|リクスバンク|\bSEK\b/,
  SGD: /シンガポール|\bSGD\b/,
  THB: /バーツ|タイ(?:国|中銀|経済|政府|銀行)|\bTHB\b/,
  TRY: /トルコ|\bTRY\b/,
  ZAR: /南ア(?!ジア|メリカ)|\bZAR\b/,
};

/* ---------- アラート ---------- */
export const MAX_HISTORY = 50;
