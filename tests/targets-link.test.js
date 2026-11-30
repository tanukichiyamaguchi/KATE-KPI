/* スプレッドシート連携と「目標」タブの状態表示の描画テスト。
 * 実際のダッシュボードをヘッドレス Chromium で開き、docs.google.com への取得を
 * スプレッドシートのファイルIDごとに差し替える（データ本体の応答を保留して、あとから返せる）。
 *  1. 読み込み中だったデータ本体の応答が遅れて届いても、リセット・連携の解除を元に戻さない。
 *     解除してから同じURLを連携し直したときも、解除前の古い応答を使わない（連携の世代）
 *  2. 別のURLに切り替えている途中に、前のURLの応答（成功・ログインページ）が遅れて届いても、
 *     切り替えた連携を元に戻さない・失敗の警告を出さない（切り替え中の「今すぐ更新」・合言葉も。
 *     合言葉は前のURLの遅れた成功・失敗の両方）。
 *     切り替えを取りやめて元のURLに戻したら、切り替え先の応答が遅れて届いても元のまま。
 *     切り替えに失敗したら元の連携のまま・会計明細のURLは会計明細へ振り分ける、は従来どおり
 *  3. 残った連携のデータを読めていない（サンプルデータを表示中）とき、その「目標」を出さない
 *  4. 予約データ用に保存したURLが会計明細を返す → 同じファイルの「目標」タブを読む
 *  5. 「目標」タブを「読み込み中…」と書くのは、データ本体または「目標」タブを本当に読み込んで
 *     いるあいだだけ（データを読めてから「目標」タブの応答が届くまでも読み込み中）
 *  6. 「目標」タブの取得エラーの文言（原因だけ短く・データ本体も読めないときはそう書く・
 *     実際に読めた形式の名前で書く・表示中のデータがファイルを入れ直したものなら読めているとは書かない）
 *  7. 「売上（実績）」のような列をお店の目標にしない・「合計」を使わなかった注記は使った列の名前で
 *  8. 状態の行（.status-line）は <b>・<code> を含んでも1つの段落として折り返す（320・390px。
 *     高さ・折り返した行の書き出しの位置・縦書きのようにならないこと・点の位置・行間）
 * Run: node tests/targets-link.test.js（Chromium が無い環境では SKIP） */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.join(__dirname, '..');
const { sampleCsv, targetsCsv } = require('./helpers/sample-sheet.js');

let chromium = null;
try { chromium = require('playwright-core').chromium; } catch (e) { /* not installed */ }
const EXEC = process.env.PW_CHROMIUM || '/opt/pw-browsers/chromium';
if (!chromium || !fs.existsSync(EXEC)) {
  console.log('TARGETS LINK: \x1b[33mSKIP\x1b[0m (playwright-core / Chromium not available)');
  process.exit(0);
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
let SHARED = null;   // data/shared-link.json（合言葉の暗号文）。null のあいだは 404（合言葉なし）
const server = http.createServer(function (req, res) {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/data/shared-link.json' && SHARED) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(SHARED)); return; }
  // 管理ロックは無効にして、データタブのボタンと目標カードを使えるようにする（合言葉も既定では無し）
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
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms) {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return true;
    if (Date.now() - t0 > (ms || 8000)) return false;
    await sleep(50);
  }
}

// ---- 取得先の差し替え ---------------------------------------------------------
const DATA = sampleCsv();       // 同梱サンプルの予約データ（基準日 2026-07-03）
const TARGETS = targetsCsv();   // 7月の目標：お店 ¥1,200,000・momo ¥700,000・aoi ¥500,000
const TAB = encodeURIComponent('目標');
const YOYAKU_HEAD = 'ステータス,来店日,お名前,スタッフ名,予約時合計金額,会計時合計金額';
// 切り替えの前後を件数で見分ける小さな予約データ（件数＝ステータスのある行の数）。
// SHEET_A は4行（会計済み3・受付待ち1）→ 4件、SHEET_B は2行（会計済み1・受付待ち1）→ 2件
const SHEET_A = [YOYAKU_HEAD,
  '会計済み,2026/07/01,テスト一郎,momo,6000,6600',
  '会計済み,2026/07/02,テスト二郎,momo,6000,6600',
  '会計済み,2026/07/03,テスト三郎,aoi,6000,6600',
  '受付待ち,2026/07/20,テスト一郎,momo,6000,'].join('\n');
const SHEET_B = [YOYAKU_HEAD,
  '会計済み,2026/07/02,テスト四郎,aoi,8000,8800',
  '受付待ち,2026/07/21,テスト四郎,aoi,8000,'].join('\n');
// 会計明細（会計IDが3つ → 3件。いちばん新しい会計日は 2026/07/02 → 7月の目標を使う）
const KAIKEI = ['会計ID,会計日,会計時間,スタッフ,お客様名,お客様名（フリガナ）,区分,金額',
  'K1,2026/06/02,113000,momo,山田花子,ヤマダハナコ,施術,8800',
  'K2,2026/06/20,143000,momo,山田花子,ヤマダハナコ,施術,8800',
  'K3,2026/07/02,113000,aoi,佐藤優子,サトウユウコ,施術,7700'].join('\n');
const NO_HEADER = 'foo,bar\n1,2';   // 予約データ・会計明細のどちらの見出しでもない
const SIGNIN = { status: 200, contentType: 'text/html; charset=utf-8', body: '<!DOCTYPE html><html><head><title>ログイン - Google アカウント</title></head><body>ログイン</body></html>' };
const httpErr = code => ({ status: code, contentType: 'text/plain; charset=utf-8', body: 'error ' + code });
const EDIT = id => 'https://docs.google.com/spreadsheets/d/' + id + '/edit#gid=0';
const PUB = id => 'https://docs.google.com/spreadsheets/d/e/' + id + '/pub?output=csv';
const idOf = u => (/\/spreadsheets\/d\/(?:e\/)?([^/?#]+)/.exec(u) || [])[1] || '';
// CSV の本文・fulfill の引数・それを返す関数 → fulfill の引数（未指定は 404）
function resp(x) {
  if (typeof x === 'function') x = x();
  if (x == null) return { status: 404, contentType: 'text/plain', body: 'not found' };
  return typeof x === 'string' ? { status: 200, contentType: 'text/csv; charset=utf-8', body: x } : x;
}

// o: { ls: localStorage の初期値, files: { ファイルID: { data, targets } }, hold: { ファイルID: true, 'T:ファイルID': true }, width }
// hold が true のファイルは、データ本体の取得を保留する。'T:ファイルID' は「目標」タブの取得を保留する。release() で返す。
async function open(browser, o) {
  const ctx = await browser.newContext({ viewport: { width: o.width || 390, height: 844 }, timezoneId: 'Asia/Tokyo' });
  await ctx.addInitScript(function (ls) { try { Object.keys(ls).forEach(function (k) { localStorage.setItem(k, ls[k]); }); } catch (e) {} }, Object.assign({ 'kate-me': '' }, o.ls || {}));
  const page = await ctx.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', function (e) { errors.push(String(e.message)); });
  page.on('console', function (m) { if (m.type() === 'error' && !/favicon|404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const net = { files: o.files, hold: Object.assign({}, o.hold || {}), pending: [], log: [] };
  await page.route('https://docs.google.com/**', function (route) {
    const u = route.request().url(), id = idOf(u), f = net.files[id];
    const isTarget = u.indexOf('sheet=' + TAB) !== -1;
    net.log.push((isTarget ? 'T:' : 'D:') + id);
    if (!f) return route.fulfill(resp(null));
    if (isTarget) {
      if (net.hold['T:' + id]) { net.pending.push({ id: 'T:' + id, route: route }); return; }
      return route.fulfill(resp(f.targets));
    }
    if (net.hold[id]) { net.pending.push({ id: id, route: route }); return; }
    return route.fulfill(resp(f.data));
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/index.html', { waitUntil: 'domcontentloaded' });
  return { ctx: ctx, page: page, errors: errors, net: net };
}
const pendingOf = (o, id) => o.net.pending.filter(p => p.id === id).length;
const hits = (o, kind, id) => o.net.log.filter(x => x === kind + ':' + id).length;   // kind: 'D'＝データ本体 / 'T'＝「目標」タブ
// 保留していた id の応答を返す（override を省くと、そのファイルのいまの data。'T:ファイルID' は targets）。
// 以後その id は保留しない
async function release(o, id, override) {
  const mine = o.net.pending.filter(p => p.id === id);
  o.net.pending = o.net.pending.filter(p => p.id !== id);
  o.net.hold[id] = false;
  const f = o.net.files[id.replace(/^T:/, '')];
  for (const p of mine) await p.route.fulfill(resp(override !== undefined ? override : (/^T:/.test(id) ? f.targets : f.data)));
  return mine.length;
}
async function close(o) {
  check('コンソールエラーなし', o.errors.length, 0);
  if (o.errors.length) console.log('    ' + o.errors.join('\n    '));
  await o.ctx.close();
}

// ---- 画面の読み取り ---------------------------------------------------------------
async function go(page, view) {
  await page.evaluate(function (v) { location.hash = '#' + v; }, view);
  await page.waitForFunction(function (v) { var e = document.getElementById('view-' + v); return e && e.classList.contains('active') && e.children.length > 0; }, view, { timeout: 5000 }).catch(function () {});
  await sleep(150);
}
const loaded = page => page.waitForFunction(function () { var a = document.querySelector('#asof'); return a && /最終読込/.test(a.textContent); }, null, { timeout: 8000 }).catch(function () {});
const lsGet = (page, k) => page.evaluate(function (k) { return localStorage.getItem(k); }, k);
const asof = page => page.evaluate(function () { var a = document.querySelector('#asof'); return a ? a.textContent.replace(/\s+/g, ' ').trim() : ''; });
// データタブ「月の売上目標」カードの、見出しの下の文（読み込みの状態）
const goalSub = page => page.evaluate(function () {
  var c = Array.prototype.filter.call(document.querySelectorAll('#view-data .card'), function (el) {
    var t = el.querySelector('.card-title'); return t && /月の売上目標/.test(t.textContent);
  })[0];
  var s = c && c.querySelector('.card-sub');
  return s ? s.textContent.replace(/\s+/g, ' ').trim() : '';
});
// アップロードのカードの読み込み状態の行（「読み込み済み・N件（スプレッドシート連携）」など）
const slotLine = (page, slot) => page.evaluate(function (id) {
  var d = document.getElementById(id), s = d && d.nextElementSibling;
  return s ? s.textContent.replace(/\s+/g, ' ').trim() : '';
}, slot === 'kaikei' ? 'dropKaikei' : 'dropYoyaku');
const alertText = page => page.evaluate(function () { var a = document.querySelector('#sheetAlert'); return a ? a.textContent.replace(/\s+/g, ' ').trim() : ''; });
const homeStore = page => page.evaluate(function () { var c = document.querySelector('[data-kpi="home-store-revenue"]'); return c ? c.textContent.replace(/\s+/g, ' ') : ''; });
const waitFor = (page, read, re, ms) => until(async function () { return re.test(await read(page)); }, ms);

// データタブの、見えている状態の行（.status-line）をすべて測る。
//  h    : その行の高さ
//  para : 同じ中身（点のあと）を1つの <span> に包んだ複製の高さ＝1つの段落として折り返したときの高さ
//  vertical : 中の <b>・<code> が1文字ずつ縦に並んでいるもの（3行以上・1行あたり平均3文字以下）
//  dotOff   : 点の中心と、1行目の文字の中心の縦のずれ（px）
//  indent   : 断片（文の切れ目・<b>・<code>）ごとに、折り返した2行目以降の書き出しが、文の1行目の
//             書き出しからどれだけ横にずれているか（いちばん大きいずれ、px）。1つの段落なら 0。
//             列に分かれると、2列目以降の断片の2行目はその列の左端から始まる（高さが段落と
//             たまたま同じになる分かれ方も、これで見分ける）
//  gaps     : 同じ .card-sub の中で <br> で区切った行どうしの隙間（px）
function measureStatusLines() {
  function lineCount(el) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), tops = [], node;
    while ((node = walker.nextNode())) {
      if (!node.textContent.trim()) continue;
      var range = document.createRange(); range.selectNodeContents(node);
      var rects = range.getClientRects();
      for (var i = 0; i < rects.length; i++) {
        var r = rects[i]; if (!r.width || !r.height) continue;
        var isNew = true;
        for (var j = 0; j < tops.length; j++) if (Math.abs(tops[j] - r.top) < 3) { isNew = false; break; }
        if (isNew) tops.push(r.top);
      }
    }
    return tops.length;
  }
  var lines = Array.prototype.filter.call(document.querySelectorAll('#view-data .status-line'), function (el) {
    return el.offsetParent && el.getBoundingClientRect().height > 0;
  });
  var out = lines.map(function (el) {
    var h = el.getBoundingClientRect().height;
    var dot = el.firstElementChild && el.firstElementChild.tagName === 'I' ? el.firstElementChild : null;
    var c = el.cloneNode(false), span = document.createElement('span');
    Array.prototype.forEach.call(el.childNodes, function (n) { if (n !== dot) span.appendChild(n.cloneNode(true)); });
    if (dot) c.appendChild(dot.cloneNode(true));
    c.appendChild(span);
    el.parentNode.insertBefore(c, el.nextSibling);
    var para = c.getBoundingClientRect().height;
    c.parentNode.removeChild(c);
    var vertical = [];
    Array.prototype.forEach.call(el.querySelectorAll('b, code'), function (e) {
      var t = (e.textContent || '').trim(); if (!t) return;
      var n = lineCount(e);
      if (n >= 3 && t.length / n <= 3) vertical.push(t + '（' + n + '行）');
    });
    var nonEmpty = function (rl) { return Array.prototype.filter.call(rl, function (q) { return q.width > 0 && q.height > 0; }); };
    var dotOff = null, indent = null;
    var range = document.createRange();
    if (dot) range.setStartAfter(dot); else range.setStart(el, 0);
    range.setEnd(el, el.childNodes.length);
    var rs = nonEmpty(range.getClientRects());
    if (rs.length) {
      var top = Math.min.apply(null, rs.map(function (q) { return q.top; }));
      var firstLine = rs.filter(function (q) { return Math.abs(q.top - top) < 3; });
      var left0 = Math.min.apply(null, firstLine.map(function (q) { return q.left; }));   // 文の1行目の書き出し
      if (dot) {
        var first = firstLine[0], db = dot.getBoundingClientRect();
        dotOff = Math.round(((db.top + db.bottom) / 2 - (first.top + first.bottom) / 2) * 10) / 10;
      }
      indent = 0;
      Array.prototype.forEach.call(el.childNodes, function (n) {
        if (n === dot || (n.nodeType === 3 && !n.textContent.trim())) return;
        var rg = document.createRange(); rg.selectNodeContents(n);
        var nr = nonEmpty(rg.getClientRects()), tops = [];
        nr.forEach(function (q) { if (!tops.some(function (t) { return Math.abs(t - q.top) < 3; })) tops.push(q.top); });
        // 断片の1行目は行の途中から始まってよい。2行目以降は文の1行目の書き出しにそろうはず
        tops.sort(function (a, b) { return a - b; }).slice(1).forEach(function (t) {
          var lineLeft = Math.min.apply(null, nr.filter(function (q) { return Math.abs(q.top - t) < 3; }).map(function (q) { return q.left; }));
          indent = Math.max(indent, Math.abs(lineLeft - left0));
        });
      });
      indent = Math.round(indent * 10) / 10;
    }
    return { text: el.textContent.replace(/\s+/g, ' ').trim().slice(0, 28), h: Math.round(h * 10) / 10, para: Math.round(para * 10) / 10, vertical: vertical, dotOff: dotOff, indent: indent };
  });
  var gaps = [];
  Array.prototype.forEach.call(document.querySelectorAll('#view-data .card-sub'), function (sub) {
    var ls = Array.prototype.filter.call(sub.querySelectorAll('.status-line'), function (el) { return el.offsetParent; });
    for (var i = 1; i < ls.length; i++) gaps.push(Math.round((ls[i].getBoundingClientRect().top - ls[i - 1].getBoundingClientRect().bottom) * 10) / 10);
  });
  var de = document.documentElement;
  return { lines: out, gaps: gaps, overflow: de.scrollWidth - de.clientWidth };
}
async function checkStatusLines(page, label, width) {
  await page.setViewportSize({ width: width, height: 844 });
  await sleep(400);
  const m = await page.evaluate(measureStatusLines);
  const split = m.lines.filter(l => l.h > l.para + 2).map(l => l.text + '（高さ ' + l.h + ' / 段落 ' + l.para + '）');
  check(label + ' ' + width + 'px: 状態の行はすべて1つの段落として折り返す（' + m.lines.length + '行。高さ ≤ 1つの段落の高さ＋2px）', JSON.stringify(split), '[]');
  const indented = m.lines.filter(l => l.indent === null || l.indent > 1).map(l => l.text + '（' + l.indent + 'px）');
  check(label + ' ' + width + 'px: 状態の行の折り返した2行目以降は、どの断片も文の1行目の書き出しから始まる（列に分かれない。ずれ 1px 以内）', JSON.stringify(indented), '[]');
  const vertical = [].concat.apply([], m.lines.map(l => l.vertical.map(v => l.text + '：' + v)));
  check(label + ' ' + width + 'px: 状態の行の <b>・<code> が1文字ずつ縦に並ばない', JSON.stringify(vertical), '[]');
  const offDot = m.lines.filter(l => l.dotOff === null || Math.abs(l.dotOff) > 3).map(l => l.text + '（' + l.dotOff + 'px）');
  check(label + ' ' + width + 'px: 色の点は1行目の文字の高さの中央（ずれ 3px 以内）', JSON.stringify(offDot), '[]');
  check(label + ' ' + width + 'px: 「目標」カードの <br> で区切った行のあいだに空行ができない（隙間 4px 以下）', JSON.stringify(m.gaps.filter(g => g > 4)), '[]');
  check(label + ' ' + width + 'px: ページが横にスクロールしない', m.overflow <= 0, true);
  return m;
}

(async () => {
  await new Promise(function (ok) { server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ executablePath: EXEC });

  console.log('\n\x1b[1m■ 1. 読み込み中に「サンプルに戻す」・連携の解除 → 遅れて届いた応答で連携が戻らない\x1b[0m');
  {
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('RACE1') }, files: { RACE1: { data: DATA, targets: TARGETS } }, hold: { RACE1: true } });
    check('起動時の予約データの読み込みを保留した', await until(() => pendingOf(o, 'RACE1') >= 1), true);
    await go(o.page, 'data');
    await o.page.click('#resetBtn');
    await release(o, 'RACE1'); await sleep(800);
    check('サンプルに戻した後: 連携URLは消えたまま', await lsGet(o.page, 'kate-sheet-url'), null);
    check('サンプルに戻した後: サンプルデータのまま（「最終読込」を出さない）', /最終読込/.test(await asof(o.page)), false);
    await close(o);
  }
  {
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('RACE2') }, files: { RACE2: { data: DATA, targets: TARGETS } } });
    await loaded(o.page);
    await go(o.page, 'data');
    o.net.hold.RACE2 = true;
    await o.page.click('#sheetRefreshNow');
    check('「今すぐ更新」の読み込みを保留した', await until(() => pendingOf(o, 'RACE2') >= 1), true);
    await o.page.click('#sheetUnlinkBtnYoyaku');
    await release(o, 'RACE2'); await sleep(800);
    check('解除した後: 連携URLは消えたまま', await lsGet(o.page, 'kate-sheet-url'), null);
    check('解除した後: サンプルデータのまま（「最終読込」を出さない）', /最終読込/.test(await asof(o.page)), false);
    await close(o);
  }
  {
    // 解除してから同じURLを連携し直す: 解除前の「今すぐ更新」の古い応答（4件）が、連携し直した
    // 新しい応答（2件）のあとに届いても使わない。URLはいまの連携と同じなので、見分けられるのは
    // 連携の世代だけ（世代の確認を外すと、ここが失敗する）
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('REGEN') }, files: { REGEN: { data: SHEET_A, targets: TARGETS } } });
    await loaded(o.page);
    await go(o.page, 'data');
    check('連携し直す前: 4件を読み込み済み', /読み込み済み・4件/.test(await slotLine(o.page, 'yoyaku')), true);
    o.net.hold.REGEN = true;
    await o.page.click('#sheetRefreshNow');
    check('解除前の「今すぐ更新」の読み込みを保留した', await until(() => pendingOf(o, 'REGEN') >= 2), true);
    o.net.hold.REGEN = false;   // 保留したのは解除前の分だけ。連携し直した分はすぐ返す
    await o.page.click('#sheetUnlinkBtnYoyaku');
    o.net.files.REGEN.data = SHEET_B;
    await o.page.fill('#sheetUrlYoyaku', EDIT('REGEN'));
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    check('同じURLを連携し直した: 新しい内容の2件を読み込んだ', await until(async () => /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku'))), true);
    await release(o, 'REGEN', SHEET_A); await sleep(1000);
    check('解除前の古い応答が遅れて届いても: 件数は連携し直した2件のまま', /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku')), true);
    check('解除前の古い応答が遅れて届いても: 連携URLはそのまま', await lsGet(o.page, 'kate-sheet-url'), EDIT('REGEN'));
    await close(o);
  }

  console.log('\n\x1b[1m■ 2. 別のURLに切り替えている途中に、前のURLの応答が遅れて届いても連携を元に戻さない\x1b[0m');
  // 共通: 保存済みの連携 A（4件）を起動時に読み込み中のまま、データタブで B（2件）に切り替える
  for (const v of [
    { name: '前のURLが遅れて成功', late: SHEET_A },
    { name: '前のURLが遅れてログインページを返す', late: SIGNIN }
  ]) {
    const o = await open(browser, {
      ls: { 'kate-sheet-url': EDIT('RELINKA') },
      files: { RELINKA: { data: SHEET_A, targets: TARGETS }, RELINKB: { data: SHEET_B, targets: TARGETS } },
      hold: { RELINKA: true }
    });
    await until(() => pendingOf(o, 'RELINKA') >= 2);
    await go(o.page, 'data');
    await o.page.fill('#sheetUrlYoyaku', EDIT('RELINKB'));
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    await until(async () => (await lsGet(o.page, 'kate-sheet-url')) === EDIT('RELINKB'));
    check(v.name + ': 切り替え先 B を読み込んだ（2件）', /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku')), true);
    await release(o, 'RELINKA', v.late); await sleep(800);
    check(v.name + ': 連携URLは B のまま', await lsGet(o.page, 'kate-sheet-url'), EDIT('RELINKB'));
    check(v.name + ': 件数は B の2件のまま', /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku')), true);
    check(v.name + ': 失敗の警告を出さない', /読み込めませんでした/.test(await alertText(o.page)), false);
    await close(o);
  }
  {
    // 切り替え先 B を2回続けて読みに行き（Enter を2回）、1回目は失敗・2回目は成功 → B に切り替わる。
    // 以前は1回目の失敗で切り替えを終わりにしていたため、2回目の成功を「もう使わない連携の応答」として捨て、
    // A のまま失敗の警告が残っていた
    const o = await open(browser, {
      ls: { 'kate-sheet-url': EDIT('RELINKA') },
      files: { RELINKA: { data: SHEET_A, targets: TARGETS }, RELINKB: { data: SHEET_B, targets: TARGETS } },
      hold: { RELINKB: true }
    });
    await until(async () => /読み込み済み・4件/.test(await slotLine(o.page, 'yoyaku')));
    await go(o.page, 'data');
    await o.page.fill('#sheetUrlYoyaku', EDIT('RELINKB'));
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    await until(() => pendingOf(o, 'RELINKB') >= 1);
    const firstN = pendingOf(o, 'RELINKB');   // 1回目の読み込みの取得（経路の数）
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    await until(() => pendingOf(o, 'RELINKB') >= firstN * 2);
    // 1回目の取得だけを失敗で返し、処理されるのを待ってから、2回目の取得を成功で返す
    const all = o.net.pending.filter(p => p.id === 'RELINKB');
    o.net.pending = o.net.pending.filter(p => p.id !== 'RELINKB');
    o.net.hold.RELINKB = false;
    for (const p of all.slice(0, firstN)) await p.route.fulfill(resp(httpErr(503)));
    await sleep(600);
    for (const p of all.slice(firstN)) await p.route.fulfill(resp(SHEET_B));
    await until(async () => (await lsGet(o.page, 'kate-sheet-url')) === EDIT('RELINKB'));
    check('切り替え先の1回目の失敗のあとに2回目が成功: 連携URLは B', await lsGet(o.page, 'kate-sheet-url'), EDIT('RELINKB'));
    check('切り替え先の1回目の失敗のあとに2回目が成功: 件数は B の2件', /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku')), true);
    check('切り替え先の1回目の失敗のあとに2回目が成功: 失敗の警告は残らない', /読み込めませんでした/.test(await alertText(o.page)), false);
    await close(o);
  }
  {
    // 切り替え先 B の応答待ちのあいだに「今すぐ更新」（まだ A を読む）→ B、A の順に応答が届く
    const o = await open(browser, {
      ls: { 'kate-sheet-url': EDIT('RELINKA') },
      files: { RELINKA: { data: SHEET_A, targets: TARGETS }, RELINKB: { data: SHEET_B, targets: TARGETS } },
      hold: { RELINKA: true, RELINKB: true }
    });
    await until(() => pendingOf(o, 'RELINKA') >= 2);
    await go(o.page, 'data');
    await o.page.fill('#sheetUrlYoyaku', EDIT('RELINKB'));
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    await until(() => pendingOf(o, 'RELINKB') >= 2);
    await o.page.click('#sheetRefreshNow');
    check('切り替え中の「今すぐ更新」: 前のURL A をもう一度読みに行った', await until(() => pendingOf(o, 'RELINKA') >= 4), true);
    await release(o, 'RELINKB');
    await until(async () => (await lsGet(o.page, 'kate-sheet-url')) === EDIT('RELINKB'));
    await release(o, 'RELINKA'); await sleep(800);
    check('切り替え中の「今すぐ更新」: 連携URLは B のまま', await lsGet(o.page, 'kate-sheet-url'), EDIT('RELINKB'));
    check('切り替え中の「今すぐ更新」: 件数は B の2件のまま', /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku')), true);
    check('切り替え中の「今すぐ更新」: 失敗の警告を出さない', /読み込めませんでした/.test(await alertText(o.page)), false);
    await close(o);
  }
  {
    // 切り替え先 B の応答待ちのあいだに、欄を元の A に戻して連携ボタン（A の読み直し）→ B の応答が遅れて届いても A のまま
    const o = await open(browser, {
      ls: { 'kate-sheet-url': EDIT('RELINKA') },
      files: { RELINKA: { data: SHEET_A, targets: TARGETS }, RELINKB: { data: SHEET_B, targets: TARGETS } },
      hold: { RELINKB: true }
    });
    await loaded(o.page);
    await go(o.page, 'data');
    await o.page.fill('#sheetUrlYoyaku', EDIT('RELINKB'));
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    await until(() => pendingOf(o, 'RELINKB') >= 2);
    await o.page.fill('#sheetUrlYoyaku', EDIT('RELINKA'));
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    await until(() => hits(o, 'D', 'RELINKA') >= 4); await sleep(300);   // 起動時の2本＋読み直しの2本
    await release(o, 'RELINKB'); await sleep(800);
    check('切り替えを取りやめて A に戻した: 連携URLは A のまま', await lsGet(o.page, 'kate-sheet-url'), EDIT('RELINKA'));
    check('切り替えを取りやめて A に戻した: 件数は A の4件のまま', /読み込み済み・4件/.test(await slotLine(o.page, 'yoyaku')), true);
    await close(o);
  }
  for (const v of [
    { name: '遅れて成功', late: SHEET_A },
    { name: '遅れて失敗', late: httpErr(503) }
  ]) {
    // 合言葉で切り替える: A が失敗している端末で A の読み直し中に合言葉を入れ、B に連携する。
    // そのあと A の読み直しの応答（成功・失敗）が遅れて届く
    const PASS = 'test-shared-pass';
    SHARED = await require('../assets/js/crypto.js').encrypt(PASS, { yoyaku: EDIT('RELINKB') });
    let aData = httpErr(503);
    const o = await open(browser, {
      ls: { 'kate-sheet-url': EDIT('RELINKA') },
      files: { RELINKA: { data: () => aData, targets: TARGETS }, RELINKB: { data: SHEET_B, targets: TARGETS } }
    });
    await waitFor(o.page, alertText, /予約データ/);
    await go(o.page, 'data');
    check('合言葉（A が' + v.name + '）: 連携がうまくいっていない端末に合言葉の入力欄が出る', await until(async () => !!(await o.page.$('#sharedPassInput'))), true);
    aData = SHEET_A;
    o.net.hold.RELINKA = true;
    await o.page.click('#sheetRefreshNow');
    await until(() => pendingOf(o, 'RELINKA') >= 2);
    await o.page.fill('#sharedPassInput', PASS);
    await o.page.click('#sharedPassBtn');
    await until(async () => /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku')), 15000);
    check('合言葉（A が' + v.name + '）: 合言葉の B を読み込んだ（2件）', /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku')), true);
    await release(o, 'RELINKA', v.late); await sleep(800);
    check('合言葉: 前のURL A の読み直しが' + v.name + 'しても、連携URLは B のまま', await lsGet(o.page, 'kate-sheet-url'), EDIT('RELINKB'));
    check('合言葉: 前のURL A の読み直しが' + v.name + 'しても、件数は B の2件のまま', /読み込み済み・2件/.test(await slotLine(o.page, 'yoyaku')), true);
    check('合言葉: 前のURL A の読み直しが' + v.name + 'しても、失敗の警告を出さない', /読み込めませんでした/.test(await alertText(o.page)), false);
    SHARED = null;
    await close(o);
  }
  {
    // 従来どおり: 切り替え先を読めなければ元の連携のまま。「今すぐ更新」で元の連携を読み直すと警告は消える
    const o = await open(browser, {
      ls: { 'kate-sheet-url': EDIT('RELINKA') },
      files: { RELINKA: { data: SHEET_A, targets: TARGETS }, RELINKC: { data: httpErr(503) } }
    });
    await loaded(o.page);
    await go(o.page, 'data');
    await o.page.fill('#sheetUrlYoyaku', EDIT('RELINKC'));
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    check('切り替えに失敗: 警告を出す', await waitFor(o.page, alertText, /予約データ/), true);
    check('切り替えに失敗: 連携URLは元の A のまま', await lsGet(o.page, 'kate-sheet-url'), EDIT('RELINKA'));
    check('切り替えに失敗: 件数は A の4件のまま', /読み込み済み・4件/.test(await slotLine(o.page, 'yoyaku')), true);
    await o.page.click('#sheetRefreshNow');
    check('切り替えに失敗: 「今すぐ更新」で A を読み直すと警告が消える', await waitFor(o.page, alertText, /^$/), true);
    await close(o);
  }
  {
    // 従来どおり: 予約データの欄に会計明細のURLを貼ると、会計明細として連携する
    const o = await open(browser, { files: { KPASTE: { data: KAIKEI, targets: TARGETS } } });
    await go(o.page, 'data');
    await o.page.fill('#sheetUrlYoyaku', EDIT('KPASTE'));
    await o.page.press('#sheetUrlYoyaku', 'Enter');
    await until(async () => (await lsGet(o.page, 'kate-sheet-url-kaikei')) === EDIT('KPASTE'));
    check('予約データの欄に会計明細のURL: 会計明細として連携', await lsGet(o.page, 'kate-sheet-url-kaikei'), EDIT('KPASTE'));
    check('予約データの欄に会計明細のURL: 予約データの連携にはしない', await lsGet(o.page, 'kate-sheet-url'), null);
    check('予約データの欄に会計明細のURL: 会計明細の3件を読み込んだ', /読み込み済み・3件/.test(await slotLine(o.page, 'kaikei')), true);
    await close(o);
  }

  console.log('\n\x1b[1m■ 3. 残った連携のデータを読めていないとき、その「目標」をサンプルの上に出さない\x1b[0m');
  {
    const o = await open(browser, {
      ls: { 'kate-sheet-url': EDIT('BROKENY'), 'kate-sheet-url-kaikei': EDIT('OKK') },
      files: { BROKENY: { data: NO_HEADER, targets: TARGETS }, OKK: { data: KAIKEI, targets: TARGETS } }
    });
    await loaded(o.page);
    await waitFor(o.page, alertText, /予約データ/);
    await go(o.page, 'data');
    await o.page.click('#sheetUnlinkBtnKaikei'); await sleep(800);
    const st = await goalSub(o.page);
    check('データタブ: 「読み込み済み」と書かない', /読み込み済み/.test(st), false);
    check('データタブ: 予約データを読めていないため目標もまだ読まない、と書く', /予約データを読み込めなかったため、「目標」タブもまだ読み込んでいません/.test(st), true);
    check('データを読めていないファイルの「目標」タブは読まない', hits(o, 'T', 'BROKENY'), 0);
    await go(o.page, 'home');
    const store = await homeStore(o.page);
    check('ホーム: サンプルデータの上に目標（¥1,200,000）を出さない', /目標|1,200,000/.test(store), false);
    await close(o);
  }

  console.log('\n\x1b[1m■ 4. 予約データ用に保存したURLが会計明細を返す（会計明細に振り分け）\x1b[0m');
  {
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('KINY') }, files: { KINY: { data: KAIKEI, targets: TARGETS } } });
    await loaded(o.page);
    await go(o.page, 'data');
    await waitFor(o.page, goalSub, /読み込み済み/);
    check('同じファイルの「目標」タブを読みに行った', hits(o, 'T', 'KINY') >= 1, true);
    const st = await goalSub(o.page);
    check('データタブ: 7月の目標を読み込み済み（お店 ¥1,200,000）', /読み込み済み/.test(st) && /7月の目標：お店 ¥1,200,000/.test(st), true);
    // 振り分けで両方の欄が同じURLになった状態で、会計明細の連携を解除する（残った予約データの欄は読めていない）
    await o.page.click('#sheetUnlinkBtnKaikei'); await sleep(800);
    const after = await goalSub(o.page);
    check('会計明細を解除した後: 何も読み込んでいないのに「読み込み中」と書かない', /読み込み中/.test(after), false);
    check('会計明細を解除した後: 「目標」タブはまだ読み込んでいない、と書く', /「目標」タブはまだ読み込んでいません/.test(after), true);
    await close(o);
  }
  {
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('KINY2') }, files: { KINY2: { data: KAIKEI, targets: httpErr(503) } } });
    await loaded(o.page);
    await go(o.page, 'data');
    await waitFor(o.page, goalSub, /読み込めませんでした/);
    const st = await goalSub(o.page);
    check('「目標」タブの取得エラー: 実際に読めた形式（会計明細）の名前で書く', /同じファイルの会計明細は読めているため/.test(st), true);
    await close(o);
  }

  console.log('\n\x1b[1m■ 5. 「目標」タブを「読み込み中…」と書くのは、データ本体を読み込んでいるあいだだけ\x1b[0m');
  {
    // データ本体と「目標」タブの両方の応答を保留して起動する（データタブを開いたまま、順に返す）
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('HOLDY') }, files: { HOLDY: { data: DATA, targets: TARGETS } }, hold: { HOLDY: true, 'T:HOLDY': true } });
    await until(() => pendingOf(o, 'HOLDY') >= 1);
    await go(o.page, 'data');
    check('予約データの読み込み中: 「目標」タブを読み込み中…', /「目標」タブを読み込み中…/.test(await goalSub(o.page)), true);
    await release(o, 'HOLDY');
    await loaded(o.page);
    // データを読めた直後の再描画は、続けて「目標」タブを読みに行く前に走る。その時点も読み込み中
    // （取得の数をデータの処理より先に戻すと、ここで「まだ読み込んでいません」と出てしまう）
    check('予約データを読めて「目標」タブの応答待ち: 「目標」タブを読み込み中…',
      (await until(() => pendingOf(o, 'T:HOLDY') >= 1)) && /「目標」タブを読み込み中…/.test(await goalSub(o.page)), true);
    await release(o, 'T:HOLDY');
    check('読み込めたら: 読み込み済み', await waitFor(o.page, goalSub, /読み込み済み/), true);
    await close(o);
  }
  {
    // 連携が読めない（見出しが無い）端末で、予約データのファイルを入れ直す（ファイルからは「目標」を読まない）
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('NOHEAD') }, files: { NOHEAD: { data: NO_HEADER, targets: TARGETS } } });
    await waitFor(o.page, alertText, /予約データ/);
    await go(o.page, 'data');
    check('連携が読めない: 予約データを読み込めなかったため、と書く', /予約データを読み込めなかったため/.test(await goalSub(o.page)), true);
    await o.page.setInputFiles('#fileYoyaku', { name: 'yoyaku.csv', mimeType: 'text/csv', buffer: Buffer.from(SHEET_A, 'utf8') });
    await until(async () => /読み込み済み・4件/.test(await slotLine(o.page, 'yoyaku')));
    const st = await goalSub(o.page);
    check('ファイルを入れた後: 何も読み込んでいないのに「読み込み中」と書かない', /読み込み中/.test(st), false);
    check('ファイルを入れた後: 「目標」タブはまだ読み込んでいない、と書く', /「目標」タブはまだ読み込んでいません（連携中の予約データをスプレッドシートから読み込めたときに、続けて読み込みます）。/.test(st), true);
    check('ファイルを入れた後: 「目標」タブを読みに行かない', hits(o, 'T', 'NOHEAD'), 0);
    await close(o);
  }

  console.log('\n\x1b[1m■ 6. 「目標」タブの取得エラーの文言\x1b[0m');
  {
    let tgt = httpErr(500);
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('ERR500') }, files: { ERR500: { data: DATA, targets: () => tgt } } });
    await loaded(o.page);
    await go(o.page, 'data');
    await waitFor(o.page, goalSub, /読み込めませんでした/);
    let st = await goalSub(o.page);
    check('取得エラー: 原因を短く（通信エラー HTTP 500）', /「目標」タブを読み込めませんでした（通信エラー HTTP 500）。/.test(st), true);
    check('取得エラー: 「。。」を出さない', /。。/.test(st), false);
    check('取得エラー: 共有設定の案内を出さない（データは読めている）', /共有設定/.test(st), false);
    tgt = TARGETS;
    await o.page.click('#sheetRefreshNow');
    check('次の読み込みで「目標」を読めた', await waitFor(o.page, goalSub, /読み込み済み/), true);
    tgt = httpErr(500);
    await o.page.click('#sheetRefreshNow');
    await waitFor(o.page, goalSub, /最新の「目標」タブを読み込めなかったため/);
    st = await goalSub(o.page);
    check('前回の目標を表示中: 原因を短く（通信エラー HTTP 500）', /最新の「目標」タブを読み込めなかったため（通信エラー HTTP 500）、/.test(st), true);
    check('前回の目標を表示中: 「。。」・共有設定の案内を出さない', /。。|共有設定/.test(st), false);
    await close(o);
  }
  {
    let data = DATA;
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('ERR503') }, files: { ERR503: { data: () => data, targets: httpErr(503) } } });
    await loaded(o.page);
    await go(o.page, 'data');
    await waitFor(o.page, goalSub, /読み込めませんでした/);
    check('予約データは読めた・「目標」は 503: 予約データは読めている、と書く', /同じファイルの予約データは読めているため/.test(await goalSub(o.page)), true);
    const before = hits(o, 'T', 'ERR503');
    data = httpErr(503);
    await o.page.click('#sheetRefreshNow');
    await waitFor(o.page, alertText, /予約データ/);
    await sleep(300);
    const st = await goalSub(o.page);
    check('そのあと予約データも 503: 「読めているため」と書かない', /読めているため/.test(st), false);
    check('そのあと予約データも 503: 予約データも読み込めていない、と書く', /「目標」タブを読み込めませんでした（通信エラー HTTP 503）。予約データも読み込めていません（上の警告をご確認ください。予約データを読み込めると、続けて「目標」タブも読み込みます）。/.test(st), true);
    check('そのあと予約データも 503: 「目標」タブは読みに行かない（データを読めたときだけ読む）', hits(o, 'T', 'ERR503'), before);
    // さらに予約データのファイルを入れ直す（連携中のファイルは 503 のまま。表示中のデータはファイルの内容）
    await o.page.setInputFiles('#fileYoyaku', { name: 'yoyaku.csv', mimeType: 'text/csv', buffer: Buffer.from(SHEET_A, 'utf8') });
    await until(async () => /読み込み済み・4件/.test(await slotLine(o.page, 'yoyaku')));
    await sleep(300);
    const up = await goalSub(o.page);
    check('ファイルを入れ直した後: 連携中のファイルは読めていないので「読めているため」と書かない', /読めているため/.test(up), false);
    check('ファイルを入れ直した後: 連携中の予約データを読み込めたときに目標も読む、と書く', /「目標」タブを読み込めませんでした（通信エラー HTTP 503）。連携中の予約データをスプレッドシートから読み込めたときに、続けて「目標」タブも読み込みます。/.test(up), true);
    check('ファイルを入れ直した後: 「目標」タブは読みに行かない', hits(o, 'T', 'ERR503'), before);
    // 連携中のファイルを読めるようになったら、書いたとおり続けて「目標」タブも読みに行く
    data = DATA;
    await o.page.click('#sheetRefreshNow');
    check('連携中の予約データを読めたら: 続けて「目標」タブを読みに行く', await until(() => hits(o, 'T', 'ERR503') > before), true);
    await close(o);
  }

  console.log('\n\x1b[1m■ 7. お店の目標の列（「目標」と書いた列だけ）・「合計」を使わなかった注記\x1b[0m');
  {
    let tgt = '月,momo,aoi,売上（実績）\n2026/07/01,700000,500000,125410';
    const o = await open(browser, { ls: { 'kate-sheet-url': EDIT('COLS') }, files: { COLS: { data: DATA, targets: () => tgt } } });
    await loaded(o.page);
    await go(o.page, 'data');
    await waitFor(o.page, goalSub, /読み込み済み/);
    check('「売上（実績）」の列: 使わない列として知らせる', /スタッフ名と一致しない列は無視しました：売上\(実績\)/.test(await goalSub(o.page)), true);
    await go(o.page, 'home');
    const store = await homeStore(o.page);
    check('「売上（実績）」の列: ホームにお店の目標を出さない', /目標/.test(store), false);
    check('「売上（実績）」の列: お店の目標リングを描かない', await o.page.$$eval('#hStoreRing', n => n.length), 0);
    await go(o.page, 'data');
    tgt = '月,売上目標,momo,aoi,合計\n2026/07/01,1200000,700000,500000,1200000';
    await o.page.click('#sheetRefreshNow');
    await waitFor(o.page, goalSub, /合計」の列は/);
    check('「売上目標」と「合計」: 使ったお店の列（売上目標）の名前で注記する', /「売上目標」の列があるため、「合計」の列はお店の目標として使っていません。/.test(await goalSub(o.page)), true);
    await go(o.page, 'home');
    check('「売上目標」と「合計」: ホームのお店の目標は ¥1,200,000', /1,200,000/.test(await homeStore(o.page)), true);
    // 読める列が1つも無いとき: 案内の文（「目標」と書いた列でもよいこと・読めなかった列）
    await go(o.page, 'data');
    tgt = '月,売上,来店数\n2026/07/01,125410,16';
    await o.page.click('#sheetRefreshNow');
    await waitFor(o.page, goalSub, /列がありません/);
    const nc = await goalSub(o.page);
    check('読める列が無い: 「お店」・「目標」と書いた列・スタッフ名の列が無い、と書く', /「お店」・「目標」と書いた列（「売上目標」など）・スタッフ名の列がありません/.test(nc), true);
    check('読める列が無い: 読めなかった列（売上・来店数）を書く', /読めなかった列：売上・来店数/.test(nc), true);
    // 「目標」と書いてあるが目標として読まない列（前年）だけのとき: その列を名指しし、読める書き方を添える
    tgt = '月,目標（前年）,来店数\n2026/07/01,980000,16';
    await o.page.click('#sheetRefreshNow');
    await waitFor(o.page, goalSub, /目標\(前年\)」の列は/);
    const nr = await goalSub(o.page);
    check('「目標（前年）」だけ: その列を名指しして、お店の目標の列として読めないと書く', /「目標\(前年\)」の列は、お店の目標の列として読めません/.test(nr), true);
    check('「目標（前年）」だけ: 読める見出しの書き方を添える（「お店」「売上目標」…）', /お店の目標の列の見出しは「お店」「売上目標」「目標」「目標金額」などにしてください/.test(nr), true);
    // 見出しの単位（万円）で読む: 「お店（万円）」120 → ¥1,200,000（以前は ¥120 として読んでいた）
    tgt = '月,お店（万円）,momo（単位：万円）,aoi\n2026/07/01,120,70,500000';
    await o.page.click('#sheetRefreshNow');
    await waitFor(o.page, goalSub, /読み込み済み/);
    check('「お店（万円）」「momo（単位：万円）」: 7月の目標を ¥1,200,000・¥700,000 と読む', /お店 ¥1,200,000/.test(await goalSub(o.page)) && /momo ¥700,000/.test(await goalSub(o.page)), true);
    // 実績・前年の列は「お店」の見出しでも目標にしない
    tgt = '月,momo,aoi,お店（実績）\n2026/07/01,700000,500000,125410';
    await o.page.click('#sheetRefreshNow');
    await waitFor(o.page, goalSub, /お店\(実績\)/);
    await go(o.page, 'home');
    check('「お店（実績）」の列: ホームにお店の目標を出さない（実績を目標と取り違えない）', /目標/.test(await homeStore(o.page)), false);
    await close(o);
  }

  console.log('\n\x1b[1m■ 8. 状態の行（.status-line）は1つの段落として折り返す\x1b[0m');
  {
    // 「ウェブに公開」URLで連携: 連携カードの注意・「目標」の 'unsupported'・診断の自動更新の注意が出る
    const o = await open(browser, { width: 320, ls: { 'kate-sheet-url': PUB('2PACX-STATUSLINE') }, files: { '2PACX-STATUSLINE': { data: DATA } } });
    await loaded(o.page);
    await go(o.page, 'data');
    await sleep(500);
    const txt = await o.page.evaluate(function () { return document.querySelector('#view-data').textContent.replace(/\s+/g, ' '); });
    check('ウェブに公開URL: 連携カードの注意・「目標」を読めない注意・自動更新の注意が出ている',
      /「ウェブに公開」URLです/.test(txt) && /「ウェブに公開」形式のため、「目標」タブを指定して読めません/.test(txt) && /自動更新は、この画面を開いたままの端末でのみ動きます/.test(txt), true);
    for (const w of [320, 390]) await checkStatusLines(o.page, 'ウェブに公開URL', w);
    await close(o);
  }
  {
    // 編集URL・シートの「データ更新日時」が3日前: 現在のデータカードに更新が止まっている注意が出る。
    // 「目標」タブには長い英字の列名と月を入れ、注意の行を <br> で3行並べる（狭い画面で横にはみ出さないことも見る）
    const d = new Date(Date.now() - 3 * 86400000);
    const stamp = d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' 23:10:00';
    const STAMPED = ['ステータス,来店日,お名前,スタッフ名,予約時合計金額,会計時合計金額,データ更新日時',
      '会計済み,2026/07/01,テスト一郎,momo,6000,6600,' + stamp,
      '会計済み,2026/07/02,テスト二郎,aoi,6000,6600,',
      '受付待ち,2026/07/20,テスト一郎,momo,6000,,'].join('\n');
    const LONG = ['月,お店,momo,aoi,ReferenceColumnWithAVeryLongLatinNameAndNoSpaces',
      '2026/07/01,1200000,700000,500000,1',
      'July2026WrittenAsOneVeryLongLatinTokenWithoutSpaces,1000000,600000,400000,1'].join('\n');
    const o = await open(browser, { width: 320, ls: { 'kate-sheet-url': EDIT('STALESHEET') }, files: { STALESHEET: { data: STAMPED, targets: LONG } } });
    await loaded(o.page);
    await go(o.page, 'data');
    await waitFor(o.page, goalSub, /読み込み済み/);
    await sleep(300);
    const txt = await o.page.evaluate(function () { return document.querySelector('#view-data').textContent.replace(/\s+/g, ' '); });
    check('データ更新日時が3日前: 予約データのシートが更新されていない注意が出ている', /予約データのシートが\d+日更新されていません/.test(txt), true);
    check('「目標」カード: 読み込み済み・読めない月・使わない列の3行が出ている', /読み込み済み/.test(txt) && /月を読めない行があります/.test(txt) && /スタッフ名と一致しない列は無視しました/.test(txt), true);
    for (const w of [320, 390]) await checkStatusLines(o.page, 'データ更新日時が3日前', w);
    await close(o);
  }

  await browser.close();
  server.close();
  console.log('\n\x1b[1mSUMMARY\x1b[0m  \x1b[32m' + pass + ' pass\x1b[0m · \x1b[31m' + fail + ' fail\x1b[0m');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error('TARGETS LINK: unexpected error', e); server.close(); process.exit(1); });
