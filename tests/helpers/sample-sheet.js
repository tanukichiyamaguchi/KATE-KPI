/* テスト用: 同梱のサンプル予約データを、スプレッドシート（予約データ）と同じ
 * 日本語見出しの CSV に戻す。ブラウザのテストで docs.google.com への取得を差し替え、
 * 「スプレッドシート連携中」の画面（目標タブの読み込みを含む）を再現するために使う。
 * サンプルのお客様キー（custKey）をフリガナ列に入れるので、名寄せの結果はサンプルと同じになる。 */
'use strict';
const path = require('path');
require(path.join(__dirname, '..', '..', 'assets', 'js', 'sample-data.js'));
const COLS = [
  ['ステータス', 'status'], ['スタッフ名', 'staff'], ['指名予約有無', 'shimei'], ['来店日', 'date'],
  ['開始時間', 'start'], ['終了時間', 'end'], ['所要時間', 'dur'], ['予約経路', 'route'], ['支払い種別', 'pay'],
  ['予約時メニューカテゴリ', 'menuCat'], ['予約時メニュー', 'menu'],
  ['予約時HotPepperBeautyクーポン', 'coupon'], ['予約時HotPepperBeautyクーポンカテゴリ', 'couponCat'],
  ['フリガナ', 'custKey'], ['お名前', 'name'], ['性別', 'gender'],
  ['予約時合計金額', 'yoyakuTotal'], ['お支払い予定金額', 'payPlanned'], ['会計時合計金額', 'kaikeiTotal'],
  ['予約時利用ギフト券', 'usedGift'], ['予約時利用ポイント', 'usedPoint'],
  ['会計時店販カテゴリ', 'shohanCat'], ['会計時店販', 'shohan'], ['会計時店販金額', 'shohanAmount'],
  ['このサロンに行くのは初めてですか？', 'first']
];
function cell(v) {
  if (v == null) return '';
  const s = typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
// 任意の予約レコード（サンプルと同じ形）を、予約データの CSV にする
function recordsCsv(rows) {
  return [COLS.map(c => c[0]).join(',')].concat(rows.map(r => COLS.map(c => cell(r[c[1]])).join(','))).join('\n');
}
function sampleCsv() { return recordsCsv(globalThis.KATE.SAMPLE_RESERVATIONS); }
function sampleRows() { return globalThis.KATE.SAMPLE_RESERVATIONS.map(r => Object.assign({}, r)); }
// 「目標」タブの例（税抜）。7月＝サンプルの集計基準日（2026-07-03）の月。
function targetsCsv() {
  return ['月,お店,momo,aoi,データ更新日時', '2026/07/01,1200000,700000,500000,2026/07/03 23:10:00', '毎月,1000000,600000,400000,'].join('\n');
}
// 会計済みの予約レコードを、本物の「会計明細」（POS の会計エクスポート。ingest.js の fromKaikei が読む形式）の
// CSV にする。1回の来店（会計ID）につき施術の行を1行、店販があれば店販の行をもう1行（金額の合計＝会計時合計金額、
// 店販の行の金額＝会計時店販金額）。お客様名（フリガナ）にはサンプルの custKey を入れるので、名寄せの結果は
// 予約データの CSV（recordsCsv）と同じになる。会計時間は会計の時刻なので、予約の終了時間を HHMMSS にしたもの。
const KAIKEI_COLS = ['会計ID', '会計日', '会計時間', '区分', 'メニュー・店販・割引・サービス・オプション', 'カテゴリ', '金額',
  'スタッフ', 'お客様名（フリガナ）', 'お客様名', '予約経路', '指名', '性別', '新規再来'];
function kaikeiCsv(rows) {
  const out = [KAIKEI_COLS.join(',')];
  rows.filter(r => r.status === '会計済み').forEach((r, i) => {
    const total = Number(r.kaikeiTotal) || 0, retail = Number(r.shohanAmount) || 0;
    const hasRetail = retail > 0 || !!(r.shohan && String(r.shohan).trim());
    const hhmm = Number(String(r.end != null ? r.end : (r.start != null ? r.start : '')).replace(':', ''));
    const time = hhmm ? String(hhmm * 100).padStart(6, '0') : '';
    const shinki = /^はい/.test(r.first || '') ? '新規' : /^いいえ/.test(r.first || '') ? '再来' : '';
    const head = ['K' + (i + 1), r.date, time];
    const tail = [r.staff, r.custKey, r.name, r.route, r.shimei, r.gender, shinki];
    out.push(head.concat(['施術', r.menu || r.coupon || '施術', r.menuCat || '', total - retail], tail).map(cell).join(','));
    if (hasRetail) out.push(head.concat(['店販', r.shohan || '店販', r.shohanCat || '', retail], tail).map(cell).join(','));
  });
  return out.join('\n');
}
module.exports = { sampleCsv, targetsCsv, recordsCsv, sampleRows, kaikeiCsv };
