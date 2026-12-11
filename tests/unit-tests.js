// 純粋な関数（DOM や通信に依存しないもの。keepFocus だけは DOM を使う）のテスト
// tests/index.html から読み込む。テスト本体は tests/unit/ に分けてある
import './unit/basics.js';
import './unit/alerts.js';
import './unit/settings.js';
import './unit/news.js';
import './unit/chart.js';
import './unit/sw-core.js';
