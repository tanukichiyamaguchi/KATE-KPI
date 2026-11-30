/* ホーム画面（お店の今月・あなたの今月・目標の達成度）の描画テスト。
 * 実際のダッシュボードをヘッドレス Chromium で開き、docs.google.com への取得を
 * 差し替えて「スプレッドシート連携中」を再現する（予約データ＝同梱サンプルをCSV化、
 * 「目標」タブ＝tests/helpers/sample-sheet.js の例）。
 *  1. ホームに「お店の今月」の実績（¥125,410・税抜）と、目標 ¥1,200,000 の達成率が出る
 *  2. 「あなた」を選ぶと、そのスタッフの今月と目標（momo ¥700,000）が出る
 *  3. 税込に切り替えると、税抜で書いた目標も ×1.1 で比べる
 *  4. 「目標」タブが無い（gviz が1枚目の予約データを返す）ときは、目標を出さない
 *  5. スタッフタブは「あなた」を開き、比較に切り替えられる
 *  6. 目標リングの値・目標ペースの行・次回予約率のポイント差・「月ごとの数字」の表のセル
 *  7. 「お店だけ表示」を選んだ端末では、あなたの列を出さない（未選択のときだけ名前を尋ねる）
 *  8. スタッフ名に HTML が入っていても、画面に埋め込まれない（XSS にならない）
 *  9. 会計明細だけのデータ（これからの予約が無い）では、「残りの予約 0件」「次の予約あり 0人」と書かない
 *     （本物の会計明細の CSV を会計明細の連携として読む）
 * 10. 次の一手：リピート率だけ判定できたときに「固定化率も達成」と書かない
 * 11. 曜日別の次回予約率: 出せない曜日（再来待ち・件数不足・来店なし）は「—」と吹き出し・グラフの下の注記で示し、
 *     どの曜日も出せないときは空の枠ではなく文で伝える。「—」の列でも、印より上から指でなぞればページが
 *     スクロールする。本当の 0% は「0%」と書いて吹き出しも出す。お店＞リピートのメーターの「再来待ち」
 * 12. 来店周期: 別の日に2回来店した方が5人未満のあいだは「—」。時間帯ヒートマップの「会計時刻ベース」は
 *     会計明細の時刻のときだけ（予約データと結合できない会計明細が混じるときは「一部は会計時刻」）。
 *     予約データ（会計済みの行だけ）を「会計明細」と書かない
 * 13. 累計グラフの説明（点線の数＝描いた点線の数）と、データタブの年商・予約状況の説明の税区分
 * Run: node tests/home-render.test.js（Chromium が無い環境では SKIP） */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.join(__dirname, '..');
const { sampleCsv, targetsCsv, recordsCsv, sampleRows, kaikeiCsv } = require('./helpers/sample-sheet.js');

let chromium = null;
try { chromium = require('playwright-core').chromium; } catch (e) { /* not installed */ }
const EXEC = process.env.PW_CHROMIUM || '/opt/pw-browsers/chromium';
if (!chromium || !fs.existsSync(EXEC)) {
  console.log('HOME RENDER: \x1b[33mSKIP\x1b[0m (playwright-core / Chromium not available)');
  process.exit(0);
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
const server = http.createServer(function (req, res) {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  // 合言葉・管理ロックは無効（v:0 相当）にして、データタブの目標カードまで見られるようにする
  if (urlPath === '/data/owner-lock.json' || urlPath === '/data/shared-link.json' || urlPath === '/favicon.ico') { res.writeHead(404); res.end(); return; }
  const rel = urlPath === '/' ? 'index.html' : urlPath.slice(1);
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

let pass = 0, fail = 0;
function check(name, got, want) {
  const ok = got === want;
  if (ok) pass++; else fail++;
  console.log((ok ? '  \x1b[32mok\x1b[0m    ' : '  \x1b[31mFAIL\x1b[0m  ') + name + (ok ? '' : '  got=' + JSON.stringify(got) + '  want=' + JSON.stringify(want)));
}
const DATA = sampleCsv(), TARGETS = targetsCsv();
const TAB = encodeURIComponent('目標');

async function open(browser, opts) {
  // touch: スマホ（指で触れる・CDP の touch で操作する）として開く
  const ctx = await browser.newContext(Object.assign({ viewport: { width: opts.width || 390, height: 844 }, timezoneId: 'Asia/Tokyo' }, opts.touch ? { hasTouch: true, isMobile: true } : {}));
  await ctx.addInitScript(function (o) {
    try {
      // kaikei: 会計明細の連携として開く（予約データの連携は無し）。それ以外は予約データの連携
      if (o.kaikei) {
        localStorage.removeItem('kate-sheet-url');
        localStorage.setItem('kate-sheet-url-kaikei', 'https://docs.google.com/spreadsheets/d/KAIKEITEST/edit#gid=0');
      } else localStorage.setItem('kate-sheet-url', 'https://docs.google.com/spreadsheets/d/HOMETEST/edit#gid=0');
      // both: 予約データに加えて会計明細も連携（会計明細のシートは opts.kaikeiData を返す）
      if (o.both) localStorage.setItem('kate-sheet-url-kaikei', 'https://docs.google.com/spreadsheets/d/KAIKEITEST/edit#gid=0');
      // me: 名前＝その人、''＝お店だけ表示、null＝未選択
      if (o.me !== null) localStorage.setItem('kate-me', o.me); else localStorage.removeItem('kate-me');
    } catch (e) {}
  }, { me: opts.me == null ? null : opts.me, kaikei: !!opts.kaikeiSlot, both: !!opts.kaikeiData });
  const page = await ctx.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', function (e) { errors.push(String(e.message)); });
  page.on('console', function (m) { if (m.type() === 'error' && !/favicon|404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  let targetHits = 0;
  await page.route('https://docs.google.com/**', function (route) {
    const u = route.request().url();
    if (opts.kaikeiData && u.indexOf('KAIKEITEST') !== -1) return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: opts.kaikeiData });
    if (u.indexOf('sheet=' + TAB) !== -1) {
      targetHits++;
      // 目標タブが無い場合、gviz は1枚目（予約データ）を返すことがある → それを再現
      return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: opts.noTargets ? (opts.data || DATA) : (opts.targets || TARGETS) });
    }
    return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: opts.data || DATA });
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForFunction(function () { var a = document.querySelector('#asof'); return a && /最終読込/.test(a.textContent); }, {}, { timeout: 8000 }).catch(function () {});
  await page.waitForTimeout(600);
  return { ctx: ctx, page: page, errors: errors, targetHits: function () { return targetHits; } };
}
function text(page, sel) { return page.evaluate(function (s) { var e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel); }
// 「月ごとの数字」の表 → { 行の見出し: [直近3ヶ月, 先月, 今月] }（金額は .full-num の表記）
function periodCells(page, sel) {
  return page.evaluate(function (s) {
    var t = document.querySelector(s); if (!t) return null;
    var out = {};
    Array.prototype.forEach.call(t.querySelectorAll('tbody tr'), function (tr) {
      var tds = tr.querySelectorAll('td');
      out[tds[0].textContent.trim()] = Array.prototype.slice.call(tds, 1).map(function (td) {
        var f = td.querySelector('.full-num'); var sm = td.querySelector('small');
        var main = f ? f.textContent : td.childNodes[0] ? td.childNodes[0].textContent : '';
        return main.trim() + (sm ? '|' + sm.textContent.trim() : '');
      });
    });
    return out;
  }, sel);
}
// 小さなデータを作るための予約レコード
function rec(o) {
  return Object.assign({ status: '会計済み', staff: 'S', shimei: '指名なし', date: '2026-05-10', start: '10:00', end: '11:00', dur: 60, route: '電話',
    menu: 'まつげ', custKey: 'K', name: 'K', yoyakuTotal: 5000, kaikeiTotal: 0 }, o);
}
// ホームの「お店の売上」カードの説明（ⓘ）と、累計グラフ（#hStoreCum）に描いた点線の本数
function cumHelp(page) {
  return page.evaluate(function () {
    var b = document.querySelector('[data-kpi="home-store-revenue"] .hc-h .help-ico');
    return { help: b ? b.getAttribute('data-help') : '', dashed: document.querySelectorAll('#hStoreCum svg path[stroke-dasharray]').length };
  });
}
function countOf(s, word) { return (String(s).match(new RegExp(word, 'g')) || []).length; }
// お店タブの区分（sales / repeat / time）と、曜日別の指標（visits / nextRes / …）を選ぶ
async function storeSeg(page, k) { await page.click('#storeSeg button[data-k="' + k + '"]'); await page.waitForTimeout(400); }
async function dowMetric(page, m) { await page.click('#dowSeg button[data-m="' + m + '"]'); await page.waitForTimeout(400); }
// グラフ（chartBox の id）を含むカードの補足（見出しの下の1行。ⓘの説明は含まない）
function cardSub(page, chartId) {
  return page.evaluate(function (id) {
    var el = document.getElementById(id), c = el && el.closest('.card'), s = c && c.querySelector('.card-sub');
    return s ? s.textContent.replace(/\s+/g, ' ').trim() : null;
  }, chartId);
}
// グラフ（chartBox の id）を含むカードの補足の説明（ⓘ の data-help）
function cardHelp(page, chartId) {
  return page.evaluate(function (id) {
    var el = document.getElementById(id), c = el && el.closest('.card'), b = c && c.querySelector('.card-sub .help-ico');
    return b ? b.getAttribute('data-help') : null;
  }, chartId);
}
// 曜日別のグラフの状態: [「—」の数, 描いた棒の数（透明の当たり判定を除く）, 注記（隠れていれば ''）, 枠の代わりの文]
function dowState(page) {
  return page.evaluate(function () {
    var box = document.querySelector('#cDow'), n = document.querySelector('#cDowNote'), msg = box && box.querySelector('.empty-note');
    var bars = box ? Array.prototype.filter.call(box.querySelectorAll('svg rect'), function (r) { return r.getAttribute('fill') !== 'transparent'; }).length : -1;
    return JSON.stringify([box ? box.querySelectorAll('text.kate-nlabel').length : -1, bars, n ? (n.hidden ? '' : n.textContent) : null, msg ? msg.textContent : '']);
  });
}
// 曜日別のグラフで、その曜日の列の「—」（cls 省略時。'kate-vlabel' なら棒の数値、'bar' なら棒そのもの）に
// マウスを置く → 「印|指で触れて出せるか|吹き出しの文字」（棒のときの印は「棒」）
async function dowTipAt(page, day, cls) {
  const pt = await page.evaluate(function (a) {
    var d = a[0], cls = a[1];
    var box = document.querySelector('#cDow'); if (!box) return null;
    box.scrollIntoView({ block: 'center' });
    var svg = box.querySelector('svg'); if (!svg) return null;
    var axis = Array.prototype.filter.call(svg.querySelectorAll('text'), function (t) { return t.textContent === d && !t.classList.contains('kate-nlabel'); })[0];
    if (!axis) return null;
    var ab = axis.getBoundingClientRect(), cx = ab.left + ab.width / 2;
    var els = cls === 'bar' ? Array.prototype.filter.call(svg.querySelectorAll('rect'), function (r) { return r.getAttribute('fill') !== 'transparent'; }) : svg.querySelectorAll('text.' + cls);
    var marks = Array.prototype.filter.call(els, function (t) { var b = t.getBoundingClientRect(); return Math.abs(b.left + b.width / 2 - cx) < 20; });
    if (marks.length !== 1) return { marks: marks.length };
    var b = marks[0].getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
    var top = document.elementFromPoint(x, y);   // 指でなぞったとき（enableDragReveal）に拾われる要素
    return { x: x, y: y, mark: cls === 'bar' ? '棒' : marks[0].textContent, touch: !!(top && top.__showTip) };
  }, [day, cls || 'kate-nlabel']);
  if (!pt || pt.x == null) return 'not found ' + JSON.stringify(pt);
  await page.mouse.move(pt.x, pt.y);
  await page.waitForTimeout(150);
  const tip = await page.evaluate(function () { var t = document.querySelector('.kate-tip'); return t && t.style.opacity === '1' ? t.textContent : '(吹き出しなし)'; });
  await page.mouse.move(2, 2);
  await page.waitForTimeout(100);
  return pt.mark + '|' + (pt.touch ? '触れて出せる' : '触れても出ない') + '|' + tip;
}
// 曜日別のグラフの棒の数値（左の曜日から順に）
function dowValueLabels(page) {
  return page.evaluate(function () {
    var svg = document.querySelector('#cDow svg'); if (!svg) return null;
    return JSON.stringify(Array.prototype.map.call(svg.querySelectorAll('text.kate-vlabel'), function (t) { return [+t.getAttribute('x'), t.textContent]; })
      .sort(function (a, b) { return a[0] - b[0]; }).map(function (x) { return x[1]; }));
  });
}
// 指（CDP の touch）で、曜日別のグラフのその曜日の「—」の中心から dy px 上に触れ、そのまま上へ 150px なぞって離す
// → { tip: 指を置いたときの吹き出し, scrolled: ページが縦にスクロールした量（px） }。dy=0 は「—」そのものに触れる
async function dowTouchDrag(page, cdp, day, dy) {
  const pt = await page.evaluate(function (a) {
    var box = document.querySelector('#cDow'), svg = box && box.querySelector('svg'); if (!svg) return null;
    box.scrollIntoView({ block: 'center' });
    var axis = Array.prototype.filter.call(svg.querySelectorAll('text'), function (t) { return t.textContent === a[0] && !t.classList.contains('kate-nlabel'); })[0];
    if (!axis) return null;
    var ab = axis.getBoundingClientRect(), cx = ab.left + ab.width / 2;
    var mark = Array.prototype.filter.call(svg.querySelectorAll('text.kate-nlabel'), function (t) { var b = t.getBoundingClientRect(); return Math.abs(b.left + b.width / 2 - cx) < 20; })[0];
    if (!mark) return null;
    var b = mark.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2 - a[1]) };
  }, [day, dy]);
  if (!pt) return { tip: '（' + day + 'の「—」が無い）', scrolled: NaN };
  await page.waitForTimeout(200);
  const y0 = await page.evaluate(function () { return window.scrollY; });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y }] });
  await page.waitForTimeout(120);
  const tip = await page.evaluate(function () { var t = document.querySelector('.kate-tip'); return t && t.style.opacity === '1' ? t.textContent : '(吹き出しなし)'; });
  for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pt.x, y: pt.y - i * 15 }] }); await page.waitForTimeout(20); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  const y1 = await page.evaluate(function () { return window.scrollY; });
  return { tip: tip, scrolled: y1 - y0 };
}

(async () => {
  await new Promise(function (ok) { server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ executablePath: EXEC });

  console.log('\n\x1b[1m■ 目標タブあり・あなた＝momo（390px）\x1b[0m');
  {
    const o = await open(browser, { me: 'momo' });
    const p = o.page;
    check('目標タブを読みに行った', o.targetHits() >= 1, true);
    const store = await text(p, '[data-kpi="home-store-revenue"]');
    check('お店の今月の実績 ¥125,410（税抜）', store && store.indexOf('¥125,410') !== -1, true);
    check('お店の今月の目標 ¥1,200,000', store && store.indexOf('¥1,200,000') !== -1, true);
    check('お店の達成率（実績）10%', store && /達成率（実績 ／ 予約込み）\s*10% ／ 73%/.test(store), true);
    check('お店の目標リングが描かれる', await p.$$eval('#hStoreRing svg', function (n) { return n.length; }), 1);
    // リングの値（読み上げ用の説明と、中央の文字）。どちらも実績 ÷ 目標（予約込みではない）
    check('お店のリング: 説明と中央の文字', await p.$eval('#hStoreRing svg', function (sv) { return sv.getAttribute('aria-label') + '|' + sv.textContent.trim(); }), '目標の達成率 10%（予約込み 73%）|10%目標');
    // 累計グラフの説明（ⓘ）は、実際に描いた線だけを書く。予約込み（今月の色の点線）と目標ペース（別の色の点線）の2本
    const ch = await cumHelp(p);
    check('累計グラフの説明: 予約込み＝同じ色の点線・目標ペース＝別の色の点線・先月＝灰色', /グラフは日ごとの累計で、実線が今月の実績、同じ色の点線が予約込み、別の色の点線が目標ペース、灰色が先月です。/.test(ch.help), true);
    check('累計グラフ: 説明の「点線」の数＝描いた点線の数（2本）', JSON.stringify([countOf(ch.help, '点線'), ch.dashed]), JSON.stringify([2, 2]));
    check('お店の目標ペース（3日目の目安 ¥116,129）＋¥9,281', /目標ペース（3日目の目安 ¥116,129）\s*＋¥9,281/.test(store), true);
    check('お店の目標ペースは「上回り」の色', await p.$eval('[data-kpi="home-store-revenue"]', function (c) {
      var row = Array.prototype.filter.call(c.querySelectorAll('.hc-row'), function (r) { return /目標ペース/.test(r.textContent); })[0];
      return row ? row.querySelector('.dlt').className : null; }), 'dlt up');
    // 次回予約率のポイント差は、並んで表示している整数の%どうしの差（81% − 65% ＝ 16）
    const storeNext = await text(p, '[data-kpi="home-store-next"]');
    check('次回予約率 81%・先月 65%・↑ 16ポイント', storeNext && /81%/.test(storeNext) && /↑ 16ポイント/.test(storeNext) && /先月 65%/.test(storeNext), true);
    const me = await text(p, '[data-kpi="home-me-revenue"]');
    check('あなた（momo）の今月 ¥76,209', me && me.indexOf('¥76,209') !== -1, true);
    check('momo の目標 ¥700,000', me && me.indexOf('¥700,000') !== -1, true);
    check('momo の担当割合 61%', me && /お店の今月の売上のうち 61% を担当/.test(me), true);
    check('あなたのリングが描かれる', await p.$$eval('#hMeRing svg', function (n) { return n.length; }), 1);
    check('momo のリング: 説明と中央の文字', await p.$eval('#hMeRing svg', function (sv) { return sv.getAttribute('aria-label') + '|' + sv.textContent.trim(); }), '目標の達成率 11%（予約込み 73%）|11%目標');
    check('momo の目標ペース（3日目の目安 ¥67,742）＋¥8,467', /目標ペース（3日目の目安 ¥67,742）\s*＋¥8,467/.test(me), true);
    const hint = await text(p, '[data-kpi="home-me-next-hint"]');
    check('次の一手（momo はリピート 67% → 目安70%）', hint && /リピート/.test(hint) && /67%/.test(hint), true);
    // 来店タイル（今月16件 / 先月の同じ時期7件）
    const visits = await text(p, '[data-kpi="home-store-visits"]');
    check('来店 16件・先月同時期 7件', visits && /16件/.test(visits) && /先月同時期 7件/.test(visits), true);

    // 税込に切り替え → 目標（税抜で記入）は ×1.1 で比べる
    await p.click('#taxLabelIncl');
    await p.waitForTimeout(500);
    const storeIncl = await text(p, '[data-kpi="home-store-revenue"]');
    check('税込表示: 目標は ¥1,320,000', storeIncl && storeIncl.indexOf('¥1,320,000') !== -1, true);
    check('税込表示: 実績は ¥137,951', storeIncl && storeIncl.indexOf('¥137,951') !== -1, true);
    check('税込表示でも達成率は同じ 10%', storeIncl && /達成率（実績 ／ 予約込み）\s*10% ／ 73%/.test(storeIncl), true);
    await p.click('#taxLabelExcl');
    await p.waitForTimeout(300);

    // スタッフタブは「あなた」を開く → 比較に切り替えられる
    await p.evaluate(function () { location.hash = '#staff'; });
    await p.waitForTimeout(500);
    check('スタッフタブは momo を表示', await p.$$eval('#staffSeg button.active', function (n) { return n.map(function (b) { return b.textContent; }).join(); }), 'momo');
    check('momo の定着メーターがある', await p.$$eval('#stMeterRepeat .meter', function (n) { return n.length; }), 1);
    check('momo の月ごとの数字の表がある', await p.$$eval('[data-kpi="staff-momo-rev-periods"]', function (n) { return n.length; }), 1);
    const pc = await periodCells(p, '[data-kpi="staff-momo-rev-periods"]');
    check('momo 月ごとの数字: 売上（直近3ヶ月の月平均・先月・今月）', pc && pc['売上'].join(), '¥562,964,¥605,909,¥76,209');
    check('momo 月ごとの数字: 来店', pc && pc['来店'].join(), '93件,92件,11件');
    check('momo 月ごとの数字: 新規', pc && pc['新規'].join(), '43人,35人,3人');
    check('momo 月ごとの数字: 客単価（今月）', pc && pc['客単価'][2], '¥6,928');
    check('momo 月ごとの数字: 次回予約率（分子/分母つき）', pc && pc['次回予約率'].join(), '61%|172/280件,73%|67/92件,73%|8/11件');
    // 店販売上は直近3ヶ月だけ月平均（3ヶ月の合計 ¥13,000 を月平均の欄に出さない）
    check('momo 月ごとの数字: 店販売上（直近3ヶ月は月平均）', pc && pc['店販売上'] && pc['店販売上'].join(), '¥4,333,¥7,000,¥0');
    await p.click('#staffSeg button[data-k="__compare"]');
    await p.waitForTimeout(500);
    check('比較に切り替えると比較表が出る', await p.$$eval('.vs-table', function (n) { return n.length; }), 1);

    // お店の「月ごとの数字」（売上・予約）
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    const sc = await periodCells(p, '[data-kpi="rev-periods"]');
    check('お店 月ごとの数字: 来店（直近3ヶ月の月平均・先月・今月）', sc && sc['来店'].join(), '118件,167件,16件');
    check('お店 月ごとの数字: 新規', sc && sc['新規'].join(), '66人,104人,8人');
    check('お店 月ごとの数字: 売上', sc && sc['売上'].join(), '¥713,252,¥1,056,774,¥125,410');
    check('お店 月ごとの数字: 店販売上（直近3ヶ月は月平均）', sc && sc['店販売上'] && sc['店販売上'].join(), '¥5,333,¥10,000,¥10,000');
    // 曜日別の次回予約率: サンプル（予約データ・これからの予約あり）は、どの曜日も来店59件以上で率を出せる
    // → 「—」も注記も無く、7曜日すべてに棒（[「—」の数, 棒の数, 注記, 枠の代わりの文]）
    await storeSeg(p, 'time');
    await dowMetric(p, 'nextRes');
    check('曜日別の次回予約率（サンプル）: 「—」も注記も無く、棒が7本', await dowState(p), JSON.stringify([0, 7, '', '']));
    // 曜日別の説明（ⓘ）: 「—」の理由（件数不足・来店なし）を書く。これからの予約があるデータでは再来待ちにならないので書かない
    const dowHelpS = await cardHelp(p, 'cDow');
    check('曜日別の説明: 「—」の理由（件数不足・来店なし）を書き、再来待ちは書かない（これからの予約あり）',
      JSON.stringify([/件数不足＝数える来店が5件未満/.test(dowHelpS), /来店なし＝その曜日の来店が無い/.test(dowHelpS), /再来待ち＝/.test(dowHelpS)]), JSON.stringify([true, true, false]));
    check('時間帯×曜日（サンプル・予約データ）: 「会計時刻ベース」と書かない', /会計時刻/.test(await cardSub(p, 'cHourDow')), false);
    await storeSeg(p, 'sales');

    // 顧客一覧の「予約 M/D」は、そのお客様のいちばん早い予約の日付（月の取り違え・日付のずれを見る）
    await p.evaluate(function () { location.hash = '#rfm'; });
    await p.waitForTimeout(500);
    const chipOf = function (name) {
      return p.evaluate(function (nm) {
        var rows = Array.prototype.filter.call(document.querySelectorAll('#rfmTable tbody tr'), function (tr) { return tr.cells[0].textContent.trim() === nm; });
        return rows.length === 1 ? rows[0].cells[5].textContent.trim() : 'rows=' + rows.length;
      }, name);
    };
    check('顧客一覧: 鈴木芽依 は「予約 8/10」（基準日と違う月の予約）', await chipOf('鈴木芽依'), '予約 8/10');
    check('顧客一覧: 前田愛 は「予約 7/9」（日と月の数字が違う）', await chipOf('前田愛'), '予約 7/9');

    // データタブの目標カード
    await p.evaluate(function () { location.hash = '#data'; });
    await p.waitForTimeout(500);
    const dataTxt = await p.evaluate(function () { return document.querySelector('#view-data').textContent.replace(/\s+/g, ' '); });
    check('データタブ: 目標を読み込み済み', /読み込み済み/.test(dataTxt) && /7月の目標：お店 ¥1,200,000/.test(dataTxt), true);
    check('データタブ: 見出しのコピー用ボタン', await p.$$eval('#view-data [data-copy]', function (n) { return n.length >= 3; }), true);
    // 年商・予約状況（日別）の説明（ⓘ）に書く税区分は、表示中の税区分と同じ（[年商, 予約状況]）
    const taxHelps = function () {
      return p.evaluate(function () {
        var out = {};
        Array.prototype.forEach.call(document.querySelectorAll('#view-data .card-title'), function (t) {
          var k = /^年商/.test(t.textContent) ? 'annual' : /^予約状況（日別）/.test(t.textContent) ? 'daily' : null, b = k && t.querySelector('.help-ico');
          if (b) out[k] = (b.getAttribute('data-help').match(/金額は税[抜込]。/g) || []).join('');
        });
        return JSON.stringify([out.annual, out.daily]);
      });
    };
    check('データタブ: 年商・予約状況の説明は「金額は税抜。」', await taxHelps(), JSON.stringify(['金額は税抜。', '金額は税抜。']));
    await p.click('#taxLabelIncl');
    await p.waitForTimeout(500);
    check('データタブ: 税込に切り替えると、年商・予約状況の説明は「金額は税込。」', await taxHelps(), JSON.stringify(['金額は税込。', '金額は税込。']));
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 目標タブなし（gviz が予約データを返す）・あなた未選択（1280px）\x1b[0m');
  {
    const o = await open(browser, { noTargets: true, width: 1280 });
    const p = o.page;
    const store = await text(p, '[data-kpi="home-store-revenue"]');
    check('実績は出る', store && store.indexOf('¥125,410') !== -1, true);
    check('目標は出さない（予約データを目標と取り違えない）', store && store.indexOf('目標') === -1, true);
    check('リングは描かない', await p.$$eval('#hStoreRing', function (n) { return n.length; }), 0);
    // 目標が無いので点線は予約込みの1本だけ（色の区別は書かない）
    const ch = await cumHelp(p);
    check('累計グラフの説明: 目標なし → 「点線が予約込み」', /グラフは日ごとの累計で、実線が今月の実績、点線が予約込み、灰色が先月です。/.test(ch.help), true);
    check('累計グラフ: 説明の「点線」の数＝描いた点線の数（1本）', JSON.stringify([countOf(ch.help, '点線'), ch.dashed]), JSON.stringify([1, 1]));
    check('あなた未選択: 名前を選ぶボタンが出る', await p.$$eval('#view-home [data-me]', function (n) { return n.length; }), 2);
    await p.click('#view-home [data-me="aoi"]');
    await p.waitForTimeout(500);
    check('名前を選ぶと aoi の今月が出る', !!(await text(p, '[data-kpi="home-me-revenue"]')), true);
    check('選んだ名前は端末に記憶される', await p.evaluate(function () { return localStorage.getItem('kate-me'); }), 'aoi');
    await p.evaluate(function () { location.hash = '#data'; });
    await p.waitForTimeout(500);
    const dataTxt = await p.evaluate(function () { return document.querySelector('#view-data').textContent.replace(/\s+/g, ' '); });
    check('データタブ: 目標タブが見つからない旨を出す', /「目標」という名前のタブが見つかりません/.test(dataTxt), true);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ お店だけ表示（この端末で「（お店だけ表示）」を選んだ）\x1b[0m');
  {
    const o = await open(browser, { me: '' });
    const p = o.page;
    check('あなたの列を出さない（名前を尋ねない）', await p.evaluate(function () { return !/あなたはどなたですか/.test(document.querySelector('#view-home').textContent) && !document.querySelector('#view-home [data-me]'); }), true);
    check('お店の列だけの配置', await p.$$eval('#view-home .home-cols--single', function (n) { return n.length; }), 1);
    check('選択欄は「お店だけ表示」', await p.$eval('#mePicker', function (sl) { return sl.value; }), '__store');
    await p.selectOption('#mePicker', 'momo');
    await p.waitForTimeout(500);
    check('名前を選ぶと momo の今月が出る', !!(await text(p, '[data-kpi="home-me-revenue"]')), true);
    check('選んだあともフォーカスは選択欄に残る', await p.evaluate(function () { return document.activeElement && document.activeElement.id; }), 'mePicker');
    await p.selectOption('#mePicker', '__store');
    await p.waitForTimeout(500);
    check('「（お店だけ表示）」に戻すと、あなたの列が消える', await p.$$eval('#view-home [data-kpi="home-me-revenue"]', function (n) { return n.length; }), 0);
    check('端末に「お店だけ」が記憶される', await p.evaluate(function () { return localStorage.getItem('kate-me'); }), '');
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }
  {
    // 未選択の端末: 「選んでください」が選ばれた状態で、「（お店だけ表示）」を選ぶと切り替わる
    const o = await open(browser, {});
    const p = o.page;
    check('未選択: 選択欄は「選んでください」', await p.$eval('#mePicker', function (sl) { return sl.value; }), '__unset');
    await p.selectOption('#mePicker', '__store');
    await p.waitForTimeout(500);
    check('未選択から「（お店だけ表示）」を選べる', await p.evaluate(function () { return localStorage.getItem('kate-me'); }), '');
    check('…そしてあなたの列が消える', await p.$$eval('#view-home .home-cols--single', function (n) { return n.length; }), 1);
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ スタッフ名に HTML が入っている（XSS にならない）\x1b[0m');
  {
    const EVIL = 'x"><img src=x onerror="window.__xss=1">&co';
    const rows = sampleRows().map(function (r) { if (r.staff === 'aoi') r.staff = EVIL; return r; });
    const o = await open(browser, { me: EVIL, data: recordsCsv(rows) });
    const p = o.page;
    await p.evaluate(function () { location.hash = '#staff'; });
    await p.waitForTimeout(700);
    check('スクリプトが動いていない', await p.evaluate(function () { return typeof window.__xss; }), 'undefined');
    check('スタッフ画面に <img> が入り込まない', await p.$$eval('#view-staff img, #view-home img', function (n) { return n.length; }), 0);
    check('スタッフ画面の data-kpi はすべて名前をそのまま含む', await p.evaluate(function (name) {
      var els = document.querySelectorAll('#view-staff [data-kpi^="staff-"]');
      return els.length >= 8 && Array.prototype.every.call(els, function (e) { return e.getAttribute('data-kpi').indexOf(name) !== -1; });
    }, EVIL), true);
    check('グラフの凡例は名前をそのまま表示（&amp; のような二重の変換をしない）', await p.evaluate(function (name) {
      var it = Array.prototype.map.call(document.querySelectorAll('#cOneSpend .kate-legend-item'), function (e) { return e.textContent; });
      return it.indexOf(name) !== -1;
    }, EVIL), true);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 会計明細だけのデータ（これからの予約が無い）\x1b[0m');
  {
    // サンプルの会計済みの行を、本物の会計明細の CSV（会計ID・会計日・金額…）にして、会計明細の連携として読む
    const rows = sampleRows().filter(function (r) { return r.status === '会計済み'; });
    const o = await open(browser, { me: 'momo', data: kaikeiCsv(rows), noTargets: true, kaikeiSlot: true });
    const p = o.page;
    check('会計明細の連携として読み込んだ（予約データの連携は無し）', await p.evaluate(function () { return JSON.stringify([!!localStorage.getItem('kate-sheet-url-kaikei'), localStorage.getItem('kate-sheet-url')]); }), JSON.stringify([true, null]));
    const store = await text(p, '[data-kpi="home-store-revenue"]');
    check('「残りの予約 0件・¥0」と書かない', store && !/残りの予約/.test(store) && !/0件・¥0/.test(store), true);
    check('予約込みの見込みは「—」と理由', store && /予約込みの見込み\s*—/.test(store) && /会計明細には予約が含まれないため/.test(store), true);
    // 予約込み・目標ペースの線は描かない → 累計グラフの説明にも「点線」と書かない（描いた点線も0本）
    const ch = await cumHelp(p);
    check('累計グラフの説明: 予約込み・目標の線が無い → 「点線」と書かない', JSON.stringify([/グラフは日ごとの累計で、実線が今月の実績、灰色が先月です。/.test(ch.help), countOf(ch.help, '点線'), ch.dashed]), JSON.stringify([true, 0, 0]));
    const nx = await text(p, '[data-kpi="home-store-next"]');
    check('今月の次回予約率は「—（再来待ち）」で、0%と出さない', nx && /—/.test(nx) && /再来待ち/.test(nx) && !/0%/.test(nx), true);
    check('次の一手は提案を出さない（会計明細だけのデータの理由）', /会計明細だけのデータには「これからの予約」が含まれないため/.test(await text(p, '[data-kpi="home-me-next-hint"]')), true);
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    const sc = await periodCells(p, '[data-kpi="rev-periods"]');
    check('お店の月ごとの数字: 先月・今月の次回予約率は「再来待ち」', sc && sc['次回予約率'][1] === '—|再来待ち' && sc['次回予約率'][2] === '—|再来待ち', true);
    check('お店の月ごとの数字: 直近3ヶ月は30日経った月だけ（セルは「※」・説明は表の下）', sc && /件※$/.test(sc['次回予約率'][0]), true);
    check('お店の月ごとの数字: 表の下に「直近の月の来店を除いています」の注記', /直近の月の来店を除いています/.test(await p.evaluate(function () { var t = document.querySelector('[data-kpi="rev-periods"]'); var n = t && t.closest('.table-wrap').nextElementSibling; return n ? n.textContent : ''; })), true);
    // 時間帯×曜日: 会計明細の来店時刻は会計の時刻 → 「会計時刻ベース」と書く
    await storeSeg(p, 'time');
    check('時間帯×曜日（会計明細）: 「（会計時刻ベース）」と書く', /（会計時刻ベース）/.test(await cardSub(p, 'cHourDow')), true);
    await p.evaluate(function () { location.hash = '#rfm'; });
    await p.waitForTimeout(500);
    const rfm = await p.evaluate(function () { return document.querySelector('#view-rfm').textContent.replace(/\s+/g, ' '); });
    check('顧客: 「次の予約あり 0人」と書かない', !/次の予約あり\s*i?\s*0人/.test(rfm) && /次の予約あり\s*i?\s*—/.test(rfm), true);
    check('顧客: 呼び戻しは「予約の有無は不明」', /周期を過ぎた方（予約の有無は不明）/.test(rfm), true);
    check('顧客: 一覧の印は「周期超過」（「対象」と断定しない）', await p.$$eval('#rfmTable .chip.down', function (n) { return n.length > 0 && n.every(function (c) { return c.textContent === '周期超過'; }); }), true);
    check('顧客: 呼び戻し候補のカードは「…含まれないため、」（「ませんため」と書かない）', /周期を過ぎたお客様（会計明細だけのデータには「これからの予約」が含まれないため、次の予約の有無は確認できません）/.test(rfm) && !/ませんため/.test(rfm), true);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 会計明細（5月24日から）: 曜日別の次回予約率で出せない曜日は「—」\x1b[0m');
  {
    // サンプルの会計済みの行を 2026-05-24 から（基準日は最後の来店 7/3）。次回予約率に数えるのは、月末から30日
    // 経った5月の来店（5/24〜5/31）だけ。その会計済みの行は 5/24(日)5件・5/25(月)5件・5/27(水)4件・5/28(木)4件・
    // 5/30(土)6件で、5/26(火)・5/29(金)・5/31(日) は0件（6/1 以降の来店は7曜日すべてにある）。よって
    //   火・金: 数える来店が0件（6・7月の来店しか無い）→ 再来待ち、水・木: 4件 → 件数不足（5件未満）、
    //   月・日（5件）・土（6件）: 率を出す（棒）
    const rows = sampleRows().filter(function (r) { return r.status === '会計済み' && r.date >= '2026-05-24'; });
    const o = await open(browser, { me: 'momo', data: kaikeiCsv(rows), noTargets: true, kaikeiSlot: true });
    const p = o.page;
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    await storeSeg(p, 'time');
    await dowMetric(p, 'nextRes');
    check('曜日別の次回予約率: 「—」4つ（火・水・木・金）・棒3本（月・土・日）・注記', await dowState(p), JSON.stringify([4, 3,
      '火・金：再来待ち（直近の月の来店しか無い曜日）。水・木：件数不足（5件未満のため率を出しません）。※直近の月の来店は再来待ちのため除いています。', '']));
    check('火: 「—」に触れると「火 次回予約率 再来待ち」', await dowTipAt(p, '火'), '—|触れて出せる|火次回予約率再来待ち');
    check('水: 「—」に触れると「件数不足（4件）」', await dowTipAt(p, '水'), '—|触れて出せる|水次回予約率件数不足（4件）');
    // 曜日別の説明（ⓘ）: 「—」の3つの理由をすべて書く（これからの予約が無いので再来待ちも出る）
    const dowHelp = await cardHelp(p, 'cDow');
    check('曜日別の説明: 「—」の理由（件数不足・来店なし・再来待ち）をすべて書く',
      JSON.stringify([/件数不足＝数える来店が5件未満/.test(dowHelp), /来店なし＝その曜日の来店が無い/.test(dowHelp), /再来待ち＝直近の月の来店しか無い/.test(dowHelp)]), JSON.stringify([true, true, true]));
    // 来店数に切り替えると「—」も注記も消える（来店数はどの曜日も数がある）
    await dowMetric(p, 'visits');
    check('来店数に切り替えると「—」も注記も無い', await dowState(p), JSON.stringify([0, 7, '', '']));
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 会計明細（5月24日から）・スマホの指で: 「—」の列でも、印より上からなぞればページがスクロールする\x1b[0m');
  {
    // 上と同じデータ（火・水・木・金が「—」）。「—」に触れる範囲は印のまわりだけ。以前は列の高さいっぱいが
    // 触れる範囲で、その列に指を置いて縦になぞるとグラフの操作として扱われ、ページがスクロールしなかった。
    const rows = sampleRows().filter(function (r) { return r.status === '会計済み' && r.date >= '2026-05-24'; });
    const o = await open(browser, { me: 'momo', data: kaikeiCsv(rows), noTargets: true, kaikeiSlot: true, touch: true });
    const p = o.page;
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    await storeSeg(p, 'time');
    await dowMetric(p, 'nextRes');
    const cdp = await o.ctx.newCDPSession(p);
    // 火の列: 「—」の 70px 上（グラフの中・棒の無いところ）から上へ 150px なぞる → ページがスクロールする
    const above = await dowTouchDrag(p, cdp, '火', 70);
    // 火の「—」そのものに触れる → 吹き出しが出て、そのままなぞってもグラフの操作（ページは動かない）
    const onMark = await dowTouchDrag(p, cdp, '火', 0);
    check('火の列: 「—」より上からのなぞりはページをスクロールし（100px 以上）、「—」に触れると吹き出しが出る',
      JSON.stringify([above.scrolled >= 100 ? 'スクロールした' : 'スクロールしない（' + above.scrolled + 'px）', above.tip, onMark.tip, onMark.scrolled]),
      JSON.stringify(['スクロールした', '(吹き出しなし)', '火次回予約率再来待ち', 0]));
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 曜日別の次回予約率: 本当の 0%（来店5件・次の予約0件）は「0%」と書き、吹き出しも出す\x1b[0m');
  {
    // 予約データ（これからの予約あり → 直近の月も除かない）。2026-06-01 は月曜。
    //   月: 6/1・6/8・6/15・6/22・6/29 に別々のお客様 M1〜M5 が1回ずつ。誰も次の予約・来店が無い → 0件 ÷ 5件 = 0%
    //   火: 6/2・6/9・6/16・6/23・6/30 に T1〜T5。全員に 7/20 の受付待ち（基準日 6/30 より後）→ 5件 ÷ 5件 = 100%
    //   水: 6/3・6/10 に W1（7/21 の受付待ちあり）・W2 → 数える来店が2件（5件未満）→ 件数不足「—」
    //   木〜日: 来店なし「—」
    // 基準日は最後の来店 6/30。月の 0% は件数が足りている本当の 0% なので、「—」と取り違えないよう「0%」と書く。
    const rows = [];
    ['01', '08', '15', '22', '29'].forEach(function (d, i) { rows.push(rec({ custKey: 'M' + (i + 1), name: 'M' + (i + 1), date: '2026-06-' + d, kaikeiTotal: 5000 })); });
    ['02', '09', '16', '23', '30'].forEach(function (d, i) {
      rows.push(rec({ custKey: 'T' + (i + 1), name: 'T' + (i + 1), date: '2026-06-' + d, kaikeiTotal: 5000 }));
      rows.push(rec({ status: '受付待ち', custKey: 'T' + (i + 1), name: 'T' + (i + 1), date: '2026-07-20' }));
    });
    rows.push(rec({ custKey: 'W1', name: 'W1', date: '2026-06-03', kaikeiTotal: 5000 }));
    rows.push(rec({ status: '受付待ち', custKey: 'W1', name: 'W1', date: '2026-07-21' }));
    rows.push(rec({ custKey: 'W2', name: 'W2', date: '2026-06-10', kaikeiTotal: 5000 }));
    const o = await open(browser, { me: 'S', data: recordsCsv(rows), noTargets: true });
    const p = o.page;
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    await storeSeg(p, 'time');
    await dowMetric(p, 'nextRes');
    check('曜日別の次回予約率: 「—」5つ（水・木・金・土・日）・棒2本（月 0%・火 100%）・注記に月は出ない', await dowState(p), JSON.stringify([5, 2,
      '水：件数不足（5件未満のため率を出しません）。木・金・土・日：来店なし。', '']));
    check('棒の数値: 月は「0%」、火は「100%」（0% の数値も書く）', await dowValueLabels(p), JSON.stringify(['0%', '100%']));
    check('月の「0%」に触れると、ほかの棒と同じ吹き出し「月 次回予約率 0%」', await dowTipAt(p, '月', 'kate-vlabel'), '0%|触れて出せる|月次回予約率0%');
    check('（比べる対象）火の棒に触れると「火 次回予約率 100%」', await dowTipAt(p, '火', 'bar'), '棒|触れて出せる|火次回予約率100%');
    check('水: 「—」に触れると「件数不足（2件）」', await dowTipAt(p, '水'), '—|触れて出せる|水次回予約率件数不足（2件）');
    check('木: 「—」に触れると「来店なし」', await dowTipAt(p, '木'), '—|触れて出せる|木次回予約率来店なし');
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 会計明細（6月1日から・1か月分）: すべて再来待ち・来店周期は「—」\x1b[0m');
  {
    // サンプルの会計済みの行を 2026-06-01 から（183件・基準日 7/3）。6月末から3日・7月は集計途中で、
    // どの来店も月末から30日経っていない → 次回予約率に数える来店は0件（お店全体のメーターも曜日別も再来待ち）。
    // 別の日に2回来店した方は4人だけ: 鈴木芽依 6/2→7/3（31日）・青木妃織 6/3→7/3（30日）・
    // 斉藤さくら 6/7→7/2（25日）・林咲良 6/6→6/7（1日）。間隔 [1, 25, 30, 31] の中央値は (25+30)/2 = 27.5日
    // → 5人未満なので来店周期は「—」と人数・中央値
    const rows = sampleRows().filter(function (r) { return r.status === '会計済み' && r.date >= '2026-06-01'; });
    const o = await open(browser, { me: 'momo', data: kaikeiCsv(rows), noTargets: true, kaikeiSlot: true });
    const p = o.page;
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    const cyc = await text(p, '[data-kpi="store-cycle"]');
    check('お店: 来店周期は「—」（別の日に2回来店した方（お直しを除く）がまだ少ないため（4人・中央値27.5日））', cyc && /来店周期\s*i?\s*—/.test(cyc) && /別の日に2回来店した方（お直しを除く）がまだ少ないため（4人・中央値27.5日）/.test(cyc) && !/28日/.test(cyc), true);
    await storeSeg(p, 'repeat');
    const meter = await p.evaluate(function () { var m = document.querySelector('#mNext'); return m ? m.textContent.replace(/\s+/g, ' ') : ''; });
    check('お店＞リピート: 次回予約取得率は「—」「再来待ち」（0.0%・0件 ÷ 0件 と書かない）', /—/.test(meter) && /再来待ち/.test(meter) && !/0\.0%|0件 ÷ 0件/.test(meter), true);
    check('お店＞リピート: 定着カードの来店周期も「—」と4人の中央値', /来店周期の中央値 —（別の日に2回来店した方（お直しを除く）がまだ少ないため。4人の中央値は27.5日）/.test(await cardSub(p, 'mRepeat')), true);
    await storeSeg(p, 'time');
    await dowMetric(p, 'nextRes');
    // 文は理由を2つに分けて書く: 「これからの予約」が無いので直近の月の来店は数えない＋このデータはその月の来店だけ
    // （以前の「…含まれないため、月末から30日経っていない月の来店しかありません」は、予約が無いことを
    // 期間が短いことの理由のように書いていた）
    check('曜日別の次回予約率: 空の0〜100%の枠ではなく「再来待ちです」の文（注記は出さない）', await dowState(p), JSON.stringify([0, 0, '',
      '次回予約率は再来待ちです（会計明細だけのデータには「これからの予約」が含まれないため、月末から30日経っていない月の来店は数えません。このデータにはその月の来店しかありません）。']));
    check('曜日別の次回予約率: グラフ（svg）は描かない', await p.$$eval('#cDow svg', function (n) { return n.length; }), 0);
    await dowMetric(p, 'visits');
    check('来店数に切り替えるとグラフに戻る（棒7本・文は消える）', await dowState(p), JSON.stringify([0, 7, '', '']));
    await p.evaluate(function () { location.hash = '#rfm'; });
    await p.waitForTimeout(500);
    const rfm = await p.evaluate(function () { return document.querySelector('#view-rfm').textContent.replace(/\s+/g, ' '); });
    check('顧客: 来店周期は「—」と4人・中央値27.5日', /来店周期\s*i?\s*—\s*別の日に2回来店した方（お直しを除く）がまだ少ないため（4人・中央値27.5日）/.test(rfm), true);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 予約データ（再来店はお直しだけ）: 来店周期は「—」と「別の日に2回来店した方（お直しを除く）がまだいません」\x1b[0m');
  {
    // 6人が 6/01 に有料 5,000円・6/06 に0円（5日後＝お直し）で来店し、3人は 6/10 に1回だけ。7/20 に受付待ちが1件。
    // お直しは来店周期に入れないので、周期のもとになる間隔が1つも無い → 来店周期は「—」。6人は別の日に2回来店しているので、
    // 「別の日に2回来店した方がまだいません」とだけ書くと事実と違う → 「（お直しを除く）」と書く
    const base = sampleRows().filter(function (r) { return r.status === '会計済み'; })[0];
    const mk = function (o) {
      return Object.assign({}, base, { staff: 'momo', start: 1000, end: 1100, dur: 60, route: '直接来店', menu: 'まつげ', menuCat: null, coupon: null, couponCat: null,
        shohan: null, shohanCat: null, shohanAmount: null, usedGift: null, usedPoint: null, first: null, gender: null }, o);
    };
    const rows = [];
    ['イチ', 'ニ', 'サン', 'ヨン', 'ゴ', 'ロク'].forEach(function (k, i) {
      rows.push(mk({ status: '会計済み', date: '2026-06-01', custKey: 'オナオシ' + k, name: 'お直し' + (i + 1), kaikeiTotal: 5000, yoyakuTotal: 5000, payPlanned: 5000 }));
      rows.push(mk({ status: '会計済み', date: '2026-06-06', custKey: 'オナオシ' + k, name: 'お直し' + (i + 1), kaikeiTotal: 0, yoyakuTotal: 0, payPlanned: 0 }));
    });
    ['イチ', 'ニ', 'サン'].forEach(function (k, i) {
      rows.push(mk({ status: '会計済み', date: '2026-06-10', custKey: 'イッカイ' + k, name: '1回' + (i + 1), kaikeiTotal: 5000, yoyakuTotal: 5000, payPlanned: 5000 }));
    });
    rows.push(mk({ status: '受付待ち', date: '2026-07-20', custKey: 'イッカイイチ', name: '1回1', kaikeiTotal: null, yoyakuTotal: 5000, payPlanned: 5000 }));
    const o = await open(browser, { me: 'momo', data: recordsCsv(rows), noTargets: true });
    const p = o.page;
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    const cyc = await text(p, '[data-kpi="store-cycle"]');
    check('お店: 来店周期は「—」で「別の日に2回来店した方（お直しを除く）がまだいません」', cyc && /来店周期\s*i?\s*—/.test(cyc) && /別の日に2回来店した方（お直しを除く）がまだいません/.test(cyc), true);
    await storeSeg(p, 'repeat');
    check('お店＞リピート: 定着カードも「（お直しを除く）がまだいません」', /来店周期の中央値 —（別の日に2回来店した方（お直しを除く）がまだいません）/.test(await cardSub(p, 'mRepeat')), true);
    await p.evaluate(function () { location.hash = '#rfm'; });
    await p.waitForTimeout(500);
    const rfm = await p.evaluate(function () { return document.querySelector('#view-rfm').textContent.replace(/\s+/g, ' '); });
    check('顧客: 来店周期も「（お直しを除く）がまだいません」', /来店周期\s*i?\s*—\s*別の日に2回来店した方（お直しを除く）がまだいません/.test(rfm), true);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 会計明細（5月28日から・5/30 は4件）: 曜日別の次回予約率は、再来待ちと件数不足が混じると「出せる曜日がまだありません」\x1b[0m');
  {
    // サンプルの会計済みの行を 2026-05-28 から（5/30 の来店は4件だけ残す）。基準日 7/3 で数える来店は5月だけ（6月・7月は
    // 月末から30日経っていない）。5月の来店: 木 5/28 が4件・土 5/30 が4件（→ 件数不足・5件未満）、金 5/29 は会計済み0件、
    // 月・火・水・金・日は5月の来店が無く6〜7月だけ（→ 再来待ち）。どの曜日にも率を出せないが、すべて再来待ちではないので
    // 「再来待ちです」ではなく、曜日ごとの理由を書く（このデータが「その月の来店だけ」とは書かない）
    let kept530 = 0;
    const rows = sampleRows().filter(function (r) {
      if (r.status !== '会計済み' || r.date < '2026-05-28') return false;
      if (r.date === '2026-05-30') { kept530++; return kept530 <= 4; }
      return true;
    });
    const o = await open(browser, { me: 'momo', data: kaikeiCsv(rows), noTargets: true, kaikeiSlot: true });
    const p = o.page;
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    await storeSeg(p, 'time');
    await dowMetric(p, 'nextRes');
    check('曜日別の次回予約率: 再来待ちと件数不足が混じる → 曜日ごとの理由の文（グラフは描かない）', await dowState(p), JSON.stringify([0, 0, '',
      '次回予約率を出せる曜日がまだありません。月・火・水・金・日：再来待ち（直近の月の来店しか無い曜日）。木・土：件数不足（5件未満のため率を出しません）。※直近の月の来店は再来待ちのため除いています。']));
    check('曜日別の次回予約率: グラフ（svg）は描かない', await p.$$eval('#cDow svg', function (n) { return n.length; }), 0);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 予約データ（3月28日から）: 来店周期の中央値 37.5日 は、どこでも 37.5日（丸めない）\x1b[0m');
  {
    // サンプルを 2026-03-28 からにすると、別の日に2回来店した方（お直しを除く）は88人、間隔の中央値は 37.5日（間隔の数が偶数で、
    // 真ん中の2つが 37日 と 38日）。以前はお店・顧客のカードで丸めて「38日」、定着のカードでは「37.5日」と、同じ数字が2通りに出ていた
    // （以前の切り出し日 3/17 は、お直し（前の来店から10日以内・会計0円）を来店周期に入れなくなって中央値が 38日 になったため変えた）
    const rows = sampleRows().filter(function (r) { return r.date >= '2026-03-28'; });
    const o = await open(browser, { me: 'momo', data: recordsCsv(rows), noTargets: true });
    const p = o.page;
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    const cyc = await text(p, '[data-kpi="store-cycle"]');
    check('お店: 来店周期は 37.5日（38日 と丸めない）', /37\.5\s*日/.test(cyc) && !/38\s*日/.test(cyc), true);
    await storeSeg(p, 'repeat');
    check('お店＞リピート: 定着カードの来店周期の中央値も 37.5日', /来店周期の中央値 37\.5日/.test(await cardSub(p, 'mRepeat')), true);
    await p.evaluate(function () { location.hash = '#rfm'; });
    await p.waitForTimeout(500);
    const rfmCyc = await p.evaluate(function () {
      var t = Array.prototype.filter.call(document.querySelectorAll('#view-rfm .tile'), function (x) { return /来店周期/.test(x.textContent); })[0];
      return t ? t.textContent.replace(/\s+/g, ' ') : '';
    });
    check('顧客: 来店周期のカードも 37.5日', /37\.5\s*日/.test(rfmCyc) && !/38\s*日/.test(rfmCyc), true);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 予約データ（会計済みの行だけ：キャンセルも受付待ちも無い）\x1b[0m');
  {
    // 予約データ（ステータス列のある形式）を、会計済みの行だけで出力した場合。キャンセル・受付待ちの行が
    // 1行も無くても、読み込んだのは予約データなので「会計明細」「予約データを連携すると」とは書かない。
    const rows = sampleRows().filter(function (r) { return r.status === '会計済み'; });
    const o = await open(browser, { me: 'momo', data: recordsCsv(rows), noTargets: true });
    const p = o.page;
    const home = await p.evaluate(function () { return document.querySelector('#view-home').textContent.replace(/\s+/g, ' '); });
    check('ホーム: 「会計明細」「予約データを連携すると」と書かない', JSON.stringify([/会計明細/.test(home), /予約データを連携すると/.test(home)]), JSON.stringify([false, false]));
    check('ホーム: 次回予約率は「再来待ち（今後の予約がデータに無いため）」', /再来待ち（今後の予約がデータに無いため）/.test(await text(p, '[data-kpi="home-store-next"]')), true);
    const store = await text(p, '[data-kpi="home-store-revenue"]');
    check('ホーム: 予約込みの見込みの直し方は「これからの日付の予約（受付待ち）も含めて出力」', /予約データを、これからの日付の予約（受付待ち）も含めて出力してください/.test(store), true);
    await p.evaluate(function () { location.hash = '#rfm'; });
    await p.waitForTimeout(500);
    const rfm = await p.evaluate(function () { return document.querySelector('#view-rfm').textContent.replace(/\s+/g, ' '); });
    check('顧客: 「会計明細」「予約データを連携すると」と書かない', JSON.stringify([/会計明細/.test(rfm), /予約データを連携すると/.test(rfm)]), JSON.stringify([false, false]));
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 予約データ（今日までの期間で出力・これからの予約が無い）\x1b[0m');
  {
    // キャンセル・過去の受付待ちを含む「予約データ」だが、今日より後の行が無い。会計明細ではないので
    // 「会計明細のみ」「予約データを連携すると」とは書かず、これからの日付の予約（受付待ち）も含めて出力するよう案内する。
    const rows = sampleRows().filter(function (r) { return r.date <= '2026-07-03'; });
    const o = await open(browser, { me: 'momo', data: recordsCsv(rows), noTargets: true });
    const p = o.page;
    const home = await p.evaluate(function () { return document.querySelector('#view-home').textContent.replace(/\s+/g, ' '); });
    check('ホーム: 「会計明細」と書かない', /会計明細/.test(home), false);
    check('ホーム: 次回予約率は「再来待ち（今後の予約がデータに無いため）」', /再来待ち（今後の予約がデータに無いため）/.test(await text(p, '[data-kpi="home-store-next"]')), true);
    const hint = await text(p, '[data-kpi="home-me-next-hint"]');
    check('次の一手: 理由は「データに今日より後の予約が入っていない」', /データに今日より後の予約が入っていないため/.test(hint), true);
    // 直し方は「これからの日付の予約（受付待ち）も含めて出力」（会計済みに絞った出力にも当てはまる言い方。D6）
    check('次の一手: 直し方は出力のしかた（「予約データを連携すると」と書かない）', /予約データを、これからの日付の予約（受付待ち）も含めて出力すると表示されます/.test(hint) && !/予約データを連携すると/.test(hint), true);
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    const note = await p.evaluate(function () { var t = document.querySelector('[data-kpi="rev-periods"]'); var n = t && t.closest('.table-wrap').nextElementSibling; return n ? n.textContent : ''; });
    check('お店の月ごとの数字: 注記の理由も「今日より後の予約が入っていない」', /データに今日より後の予約が入っていないため/.test(note) && !/会計明細/.test(note), true);
    await p.click('#storeSeg button[data-k="repeat"]');
    await p.waitForTimeout(500);
    const meter = await p.evaluate(function () { var m = document.querySelector('#mNext'); return m ? m.textContent.replace(/\s+/g, ' ') : ''; });
    check('お店＞リピート: 次回予約取得率は直近の月を除いた値（「直近の月を除く」）', /（直近の月を除く）/.test(meter), true);
    // 時間帯×曜日: 来店時刻は予約データの開始時間（これからの予約が無くても会計時刻ではない）
    await storeSeg(p, 'time');
    check('時間帯×曜日: 「会計時刻ベース」と書かない（予約データの開始時間）', /会計時刻/.test(await cardSub(p, 'cHourDow')), false);
    // 顧客: 呼び戻し候補のカードの理由は「入っていないため」（「入っていませんため」と書かない）
    await p.evaluate(function () { location.hash = '#rfm'; });
    await p.waitForTimeout(500);
    const rfm = await p.evaluate(function () { return document.querySelector('#view-rfm').textContent.replace(/\s+/g, ' '); });
    check('顧客: 呼び戻し候補のカードは「…入っていないため、」（「ませんため」と書かない）', /周期を過ぎたお客様（データに今日より後の予約が入っていないため、次の予約の有無は確認できません）/.test(rfm) && !/ませんため/.test(rfm), true);
    // データ＞計算ロジック: 次の一手の行も、今日までの期間で出力した予約データでは提案しないと書く
    await p.evaluate(function () { location.hash = '#data'; });
    await p.waitForTimeout(500);
    const how = await p.evaluate(function () {
      var li = Array.prototype.filter.call(document.querySelectorAll('#view-data ul.how li'), function (x) { return /^次の一手/.test(x.textContent); })[0];
      return li ? li.textContent : '';
    });
    check('データ＞計算ロジック: 次の一手は「これからの予約がデータに無いとき（会計明細だけ、または今日までの期間で出力した予約データ）は提案を出さない」', /これからの予約がデータに無いとき（会計明細だけ、または今日までの期間で出力した予約データ）は提案を出さない。/.test(how), true);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 予約データ＋会計明細（両方を連携・予約データに無い飛び込みの会計がある）\x1b[0m');
  {
    // 予約データ＝同梱サンプル（これからの予約あり）。会計明細＝サンプルの会計済みの行（どれも予約データの来店と
    // 同じお客様・同じ日なので結合し、来店時刻は予約データの開始時間のまま）に、予約データに無いお客様の
    // 飛び込み3件（7/1〜7/3・会計 15:30。結合できないので会計明細の行のまま・時刻は会計時刻）を足したもの。
    // → 時間帯×曜日の来店時刻は、ほとんどが開始時間で一部だけ会計時刻 → 「（一部は会計時刻）」
    const done = sampleRows().filter(function (r) { return r.status === '会計済み'; });
    const walkIns = [1, 2, 3].map(function (i) { return rec({ custKey: 'トビコミ' + i, name: '飛込' + i, staff: 'momo', date: '2026-07-0' + i, start: '15:00', end: '15:30', kaikeiTotal: 5000 }); });
    const o = await open(browser, { me: 'momo', noTargets: true, kaikeiData: kaikeiCsv(done.concat(walkIns)) });
    const p = o.page;
    check('2つのデータを連携した（予約データ・会計明細）', await p.evaluate(function () { return JSON.stringify([!!localStorage.getItem('kate-sheet-url'), !!localStorage.getItem('kate-sheet-url-kaikei')]); }), JSON.stringify([true, true]));
    await p.evaluate(function () { location.hash = '#data'; });
    await p.waitForTimeout(500);
    check('データタブ: 統合データ（予約＋会計）を使っている', /統合データ（予約＋会計）/.test(await p.evaluate(function () { return document.querySelector('#view-data').textContent; })), true);
    await p.evaluate(function () { location.hash = '#overview'; });
    await p.waitForTimeout(500);
    await storeSeg(p, 'time');
    const sub = await cardSub(p, 'cHourDow');
    check('時間帯×曜日: 「（一部は会計時刻）」と書く（「会計時刻ベース」とは書かない）', JSON.stringify([/（一部は会計時刻）/.test(sub), /会計時刻ベース/.test(sub)]), JSON.stringify([true, false]));
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 次の一手：リピート率だけ判定できた（固定化率は2回来店した方が2人）\x1b[0m');
  {
    const rows = [];
    for (let i = 1; i <= 20; i++) rows.push(rec({ custKey: 'C' + i, name: 'C' + i, date: '2026-05-' + String(10 + (i % 9)).padStart(2, '0'), kaikeiTotal: 5000 }));
    for (let i = 1; i <= 14; i++) rows.push(rec({ status: '受付待ち', custKey: 'C' + i, name: 'C' + i, date: '2026-07-20', kaikeiTotal: 0 }));
    rows.push(rec({ custKey: 'C15', name: 'C15', date: '2026-06-15', kaikeiTotal: 5000 }));
    rows.push(rec({ custKey: 'C16', name: 'C16', date: '2026-06-16', kaikeiTotal: 5000 }));
    rows.push(rec({ custKey: 'Z', name: 'Z', date: '2026-07-03', kaikeiTotal: 5000 }));
    const o = await open(browser, { me: 'S', data: recordsCsv(rows), noTargets: true });
    const p = o.page;
    const hint = await text(p, '[data-kpi="home-me-next-hint"]');
    check('「固定化率とも達成」と書かない', hint && !/固定化率とも/.test(hint), true);
    check('判定できたリピート率だけ「達成」と書く', hint && /リピート率は目安（70%）を達成しています/.test(hint), true);
    check('固定化率は「いま2人・20人以上で判定」と書く', hint && /固定化率は、2回来店したお客様が20人以上になると判定します（いま2人）/.test(hint), true);
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  console.log('\n\x1b[1m■ 目標ちょうどの実績は 100%（税抜換算・税込換算の浮動小数の誤差で 99% にしない）\x1b[0m');
  {
    // 税込 ¥6,600 × 8件（7/1〜7/8）・目標 48,000（税抜。お店も S も同じ）。どちらの表示でも、生の比は 1 にならない:
    //  ・税抜表示: 実績は 6,600÷1.1 の8件の合計 = 47,999.99999999999（画面は ¥48,000）、目標 48,000 → 比 0.9999999999999999
    //  ・税込表示: 実績は 6,600×8 = 52,800 ちょうど、目標は 48,000×1.1 = 52,800.00000000001 → 比 0.9999999999999999
    // （以前の ¥8,800×10件・目標 80,000 は、税込では 80,000×1.1 が JS でちょうど 88,000 になり、誤差が出ていなかった）
    // 達成率の行・リングの中央の文字・リングの弧（閉じた輪）のどれも、画面に出す円単位の金額どうしで 100%。
    const rows = [];
    for (let i = 1; i <= 8; i++) rows.push(rec({ custKey: 'E' + i, name: 'E' + i, date: '2026-07-0' + i, kaikeiTotal: 6600, yoyakuTotal: 6600 }));
    const o = await open(browser, { me: 'S', data: recordsCsv(rows), targets: '月,お店,S\n毎月,48000,48000' });
    const p = o.page;
    // [あなたの今月の実績, 達成率の行, あなたのリング, お店のリング]。リングは「中央の文字|弧の形」
    const ach = async function () {
      return p.evaluate(function () {
        // 値の弧＝いちばん後に描く stroke-opacity の無い円（背景の輪は 0.16、予約込みの弧は 0.38）。open() は
        // 動きを減らす設定なので、満タンの弧には stroke-dasharray を付けない。付いていない（または線の長さが
        // 円周以上）なら閉じた輪、付いていて円周より短ければ 12時に切れ目のある開いた弧
        function ring(sel) {
          var svg = document.querySelector(sel + ' svg'); if (!svg) return null;
          var arcs = svg.querySelectorAll('circle:not([stroke-opacity])'), a = arcs[arcs.length - 1];
          var da = a && a.getAttribute('stroke-dasharray'), C = a ? 2 * Math.PI * parseFloat(a.getAttribute('r')) : 0;
          var closed = !!a && (!da || parseFloat(da) - parseFloat(a.getAttribute('stroke-dashoffset') || 0) >= C - 1e-6);
          return svg.textContent.replace(/\s+/g, '') + '|' + (closed ? '閉じた輪' : '開いた弧');
        }
        var me = document.querySelector('[data-kpi="home-me-revenue"]');
        var row = me ? Array.prototype.filter.call(me.querySelectorAll('.hc-row'), function (r) { return /達成率/.test(r.textContent); })[0] : null;
        return JSON.stringify([me ? me.querySelector('.hc-value').textContent.trim() : null, row ? row.querySelector('b').textContent.trim() : null, ring('#hMeRing'), ring('#hStoreRing')]);
      });
    };
    // check() は === で比べるので、配列は JSON の文字列にして比べる
    check('税抜: 実績 ¥48,000・達成率 100%・あなたとお店のリングは 100% の閉じた輪', await ach(), JSON.stringify(['¥48,000', '100%', '100%目標|閉じた輪', '100%目標|閉じた輪']));
    await p.click('#taxLabelIncl');
    await p.waitForTimeout(400);
    check('税込: 実績 ¥52,800・達成率 100%・あなたとお店のリングは 100% の閉じた輪', await ach(), JSON.stringify(['¥52,800', '100%', '100%目標|閉じた輪', '100%目標|閉じた輪']));
    check('コンソールエラーなし', o.errors.length, 0);
    if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
    await o.ctx.close();
  }

  await browser.close();
  server.close();
  console.log('\n\x1b[1mSUMMARY\x1b[0m  \x1b[32m' + pass + ' pass\x1b[0m · \x1b[31m' + fail + ' fail\x1b[0m');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error('HOME RENDER: unexpected error', e); server.close(); process.exit(1); });
