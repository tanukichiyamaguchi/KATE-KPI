/* 操作のテスト（マウス・タップ・キーボード・読み上げの名前・OSのライト／ダーク切り替え・横向きの説明）。
 * 実際のダッシュボードをヘッドレス Chromium で開き、docs.google.com への取得を差し替えて
 * 「スプレッドシート連携中」を再現する（予約データ＝同梱サンプルをCSV化。home-render と同じ）。
 * 操作は本物の入力（page.mouse・キーボード・CDP のタッチ）で行う。
 *  1. 顧客一覧の並べ替え（1280px・390px、マウス）: 見出しのマスの真ん中を押すとその列で並べ替わる
 *     （aria-sort が移る）。並べ替えている列の ↓↑ を押すと向きが変わる（文字の真ん中と左寄り＝幅の25%で、
 *     各2回）。本文のセルでは並べ替わらない。Enter・スペースで1回だけ並べ替わり、フォーカスは同じ列の
 *     並べ替えボタンへ戻る。説明（ⓘ）は説明を開き、並べ替えない。列見出し・並べ替えボタンの名前は列の名前だけ
 *     （「R (日)」。↓↑・「で並べ替え」を含まない）。説明（ⓘ）が見えるタブレット幅（1024px タップ・768px マウス）
 *     では、説明のある5列それぞれの ↓↑ を左端寄りから右端寄りまで5か所で押して毎回向きが変わり（説明は
 *     開かない）、並べ替えている列の ⓘ はその列の説明を開く
 *  2. OSのライト／ダーク切り替え: フォーカスしていた部品（お店＞リピートのメーターとカードの ⓘ、スタッフ
 *     （2人・7人＝スタッフ選択が横にスクロール）、ホームの「新規」の ⓘ）に、描き直した後も同じ部品の
 *     フォーカスがあり、画面の中の位置も動かない（±2px）。顧客一覧（並べ替えボタン・開いたグループ・
 *     表の中を 300px スクロールした位置、表の画面上の位置。フォーカスなしでも）とデータ（入力途中のURL）も保つ
 *  3. スタッフ7人（390px）: 行の端で一部が隠れたボタンを、行の端から 3px 内側で押しても（マウス・タップ）選べる。
 *     Tab・Shift+Tab で移ると、そのボタンが行の中に全部見える
 *  4. iPhone の横向き（852×393・844×390、左右にノッチの余白）: すべてのタブの説明（ⓘ）を開いても、
 *     説明の文字が左右の余白（.app の padding＝ノッチを避けた幅）に入らない
 * Run: node tests/interaction.test.js（playwright-core / Chromium が無い環境では SKIP） */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.join(__dirname, '..');
const { sampleCsv, targetsCsv, recordsCsv, sampleRows } = require('./helpers/sample-sheet.js');

let chromium = null;
try { chromium = require('playwright-core').chromium; } catch (e) { /* not installed */ }
const EXEC = process.env.PW_CHROMIUM || '/opt/pw-browsers/chromium';
if (!chromium || !fs.existsSync(EXEC)) {
  console.log('INTERACTION: \x1b[33mSKIP\x1b[0m (playwright-core / Chromium not available)');
  process.exit(0);
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
const server = http.createServer(function (req, res) {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  // 合言葉・管理ロックは無効（v:0 相当）にして、データタブの管理画面まで表示する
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
const TAB = encodeURIComponent('目標');
const DATA = sampleCsv(), TARGETS = targetsCsv();
// スタッフ7人：サンプルの momo の担当分を、お客様ごとに momo と5人へ振り分ける（aoi はそのまま）
function sevenStaffCsv() {
  const extra = ['さくら', 'ゆい', 'みゆ', 'はるか', 'りな'];
  const rows = sampleRows().map(function (r) {
    if (r.staff === 'momo') {
      let s = 0;
      for (const ch of String(r.custKey)) s += ch.codePointAt(0);
      const slot = s % (extra.length + 1);   // 0 は momo のまま
      if (slot > 0) r.staff = extra[slot - 1];
    }
    return r;
  });
  return recordsCsv(rows);
}

async function open(browser, opts) {
  const ctxOpts = { viewport: { width: opts.width, height: opts.height || (opts.width < 600 ? 844 : 900) }, timezoneId: 'Asia/Tokyo', colorScheme: 'light', reducedMotion: 'reduce' };
  if (opts.touch) { ctxOpts.isMobile = true; ctxOpts.hasTouch = true; }
  if (opts.dsf) ctxOpts.deviceScaleFactor = opts.dsf;
  const ctx = await browser.newContext(ctxOpts);
  await ctx.addInitScript(function (notLinked) {
    try {
      if (!notLinked) localStorage.setItem('kate-sheet-url', 'https://docs.google.com/spreadsheets/d/INTERACTION/edit#gid=0');
      localStorage.setItem('kate-me', 'momo');
    } catch (e) {}
  }, !!opts.notLinked);
  const page = await ctx.newPage();
  // 連携していない端末: 同梱の合言葉の共有設定（data/shared-link.json）を返し、「合言葉を入力する」のバナーを出す
  if (opts.notLinked) await page.route('**/data/shared-link.json', function (route) {
    return route.fulfill({ status: 200, contentType: 'application/json', body: fs.readFileSync(path.join(ROOT, 'data/shared-link.json'), 'utf8') });
  });
  const errors = [];
  page.on('pageerror', function (e) { errors.push(String(e.message)); });
  page.on('console', function (m) { if (m.type() === 'error' && !/favicon|404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route('https://docs.google.com/**', function (route) {
    const u = route.request().url();
    return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: u.indexOf('sheet=' + TAB) !== -1 ? TARGETS : (opts.data || DATA) });
  });
  let cdp = null;
  if (opts.insets) {
    cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: opts.insets });
  }
  await page.goto('http://127.0.0.1:' + server.address().port + '/index.html', { waitUntil: 'networkidle' });
  if (!opts.notLinked) await page.waitForFunction(function () { var a = document.querySelector('#asof'); return a && /最終読込/.test(a.textContent); }, {}, { timeout: 8000 }).catch(function () {});
  await page.waitForTimeout(300);
  return { ctx: ctx, page: page, errors: errors, cdp: cdp };
}
async function go(page, view) {
  await page.evaluate(function (v) { if (location.hash !== '#' + v) location.hash = '#' + v; }, view);
  await page.waitForFunction(function (v) { var el = document.getElementById('view-' + v); return el && el.classList.contains('active') && el.children.length > 0; }, view, { timeout: 5000 });
  await page.waitForTimeout(250);
}
async function seg(page, id, k) {
  const ok = await page.evaluate(function (a) {
    var b = Array.prototype.filter.call(document.querySelectorAll('#' + a[0] + ' button[data-k]'), function (x) { return x.dataset.k === a[1]; })[0];
    if (!b) return false; if (!b.classList.contains('active')) b.click(); return true;
  }, [id, k]);
  await page.waitForTimeout(250);
  return ok;
}
function noErrors(o, where) { check(where + ': ページのエラーなし', o.errors.join(' / '), ''); }

// ---- 1. 顧客一覧の並べ替え ------------------------------------------------------
// 列見出し（name・R・F・M・seg・callback の順）の読み上げ名
const RFM_NAMES = ['お名前', 'R (日)', 'F (回)', 'M (¥)', 'グループ', '呼び戻し'];
function sortState(page) {
  return page.evaluate(function () {
    var th = document.querySelectorAll('#rfmTable th[aria-sort]');
    return th.length === 1 ? th[0].dataset.k + ' ' + th[0].getAttribute('aria-sort') : th.length + ' sorted headers';
  });
}
// 次の確認を決まった状態から始める（並べ替えボタンを JS で押して、k の列・向き dir にする）
function setSort(page, k, dir) {
  return page.evaluate(function (a) {
    for (var i = 0; i < 3; i++) {
      var th = document.querySelector('#rfmTable th[aria-sort]');
      if (th && th.dataset.k === a.k && th.getAttribute('aria-sort') === a.dir) break;
      document.querySelector('#rfmTable th[data-k="' + a.k + '"] .th-sort').click();
    }
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }, { k: k, dir: dir });
}
// 期待する並べ替えの状態になるまで待つ（並べ替えはクリックの中で済むので、ならなければ 1 秒で諦めて比べる）
async function sortStateAfter(page, want) {
  await page.waitForFunction(function (w) {
    var th = document.querySelectorAll('#rfmTable th[aria-sort]');
    return th.length === 1 && th[0].dataset.k + ' ' + th[0].getAttribute('aria-sort') === w;
  }, want, { timeout: 1000 }).catch(function () {});
  return sortState(page);
}
// 表の見出しが画面の中ほどに来るように（表の枠ごと）スクロールし、見出しのマスの位置を返す
function headerBox(page, k) {
  return page.evaluate(function (k) {
    var th = document.querySelector('#rfmTable th[data-k="' + k + '"]');
    var r = th.getBoundingClientRect();
    if (r.top < 70 || r.bottom > innerHeight - 90) { th.closest('.table-wrap').scrollIntoView({ block: 'center' }); r = th.getBoundingClientRect(); }
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, k);
}
// 並べ替えている列の ↓↑ の文字の上の点。frac は文字の幅の左から何割の位置か（0.5 が真ん中）。
// 文字は .th-dir の最後の1文字。以前の作り（th::after）では、右寄せのマスの中身の右端の約 11.4px
function arrowPoint(page, frac) {
  return page.evaluate(function (frac) {
    var th = document.querySelector('#rfmTable th[aria-sort]'); if (!th) return null;
    var sp = th.querySelector('.th-dir');
    if (sp && sp.firstChild) {
      var tn = sp.firstChild, rg = document.createRange();
      rg.setStart(tn, tn.length - 1); rg.setEnd(tn, tn.length);
      var a = rg.getBoundingClientRect();
      return { x: a.left + a.width * frac, y: a.top + a.height / 2 };
    }
    var cs = getComputedStyle(th), r = th.getBoundingClientRect(), right = r.right - parseFloat(cs.paddingRight);
    return { x: right - 11.4 * (1 - frac), y: r.top + r.height / 2 };
  }, frac == null ? 0.5 : frac);
}
// 並べ替えの状態に、説明の吹き出しが開いていれば「＋説明が開いた」を足す（開いていたら閉じる）
async function sortStateAndHelp(page, want) {
  const st = await sortStateAfter(page, want);
  const pop = await page.evaluate(function () {
    var e = document.querySelector('.help-pop.show'); if (!e) return '';
    var t = e.textContent.slice(0, 12); document.body.click();   // 吹き出しの外を押して閉じる
    return t;
  });
  return st + (pop ? ' ＋説明が開いた「' + pop + '」' : '');
}
async function axHeaderNames(page) {
  const cdp = await page.context().newCDPSession(page);
  const tree = await cdp.send('Accessibility.getFullAXTree');
  await cdp.detach();
  const byId = new Map(tree.nodes.map(function (n) { return [n.nodeId, n]; }));
  const name = function (n) { return n && n.name ? String(n.name.value) : ''; };
  const heads = tree.nodes.filter(function (n) { return !n.ignored && n.role && n.role.value === 'columnheader'; });
  const buttons = [];
  (function walk(list) {
    list.forEach(function (n) {
      (n.childIds || []).forEach(function (id) {
        const c = byId.get(id); if (!c) return;
        if (!c.ignored && c.role && c.role.value === 'button') buttons.push(name(c));
        walk([c]);
      });
    });
  })(heads);
  return { heads: heads.map(name), buttons: buttons };
}

async function sortTests(browser, width) {
  console.log('\n\x1b[1m■ 顧客一覧の並べ替え（' + width + 'px・マウス）\x1b[0m');
  const o = await open(browser, { width: width });
  const p = o.page;
  await go(p, 'rfm');
  check('最初は M（累計売上）の降順', await sortState(p), 'M descending');
  // 見出しのマスの真ん中（文字の外のことが多い）を押す。並べ替えていない列へ順に移る
  for (const k of ['name', 'R', 'F', 'seg', 'callback', 'M']) {
    const b = await headerBox(p, k);
    await p.mouse.click(b.x, b.y);
    const want = k + (k === 'name' ? ' ascending' : ' descending');
    check('見出し「' + k + '」のマスの真ん中を押すと、その列で並べ替わる', await sortStateAfter(p, want), want);
  }
  // 並べ替えている列の ↓ を押すと向きが変わる（もう一度で戻る）。文字の真ん中と、左寄り（文字の幅の 25%）で。
  // 1280px では ↓↑ のすぐ左に説明（ⓘ）があり、ⓘ の押せる範囲（周りに広げた円）が ↓↑ の左半分に
  // 重なっていた（↓↑ の左を押すと、向きが変わらずに説明が開いた）
  await setSort(p, 'M', 'descending');
  for (const step of [[0.5, 'M ascending'], [0.5, 'M descending'], [0.25, 'M ascending'], [0.25, 'M descending']]) {
    const a = await arrowPoint(p, step[0]);
    if (a) await p.mouse.click(a.x, a.y);
    check('並べ替えている列の矢印（↓↑）の' + (step[0] === 0.5 ? '真ん中' : '左寄り（文字の幅の25%）') + 'を押すと向きが変わる → ' + step[1],
      await sortStateAndHelp(p, step[1]), step[1]);
  }
  // 本文のセルを押しても並べ替えない
  await setSort(p, 'M', 'descending');
  const cell = await p.evaluate(function () {
    var td = document.querySelector('#rfmTable tbody tr:first-child td:nth-child(3)'); var r = td.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await p.mouse.click(cell.x, cell.y);
  await p.waitForTimeout(80);
  check('本文のセルを押しても並べ替えない', await sortState(p), 'M descending');
  if (width >= 768) {
    // 説明（ⓘ）は説明を開くだけで、並べ替えない
    const ib = await p.evaluate(function () {
      var b = document.querySelector('#rfmTable th[data-k="R"] .help-ico'); var r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await p.mouse.click(ib.x, ib.y);
    await p.waitForTimeout(80);
    check('R の説明（ⓘ）を押すと R の説明が開く', await p.evaluate(function () { var e = document.querySelector('.help-pop.show'); return !!e && e.textContent.indexOf('最終来店からの経過日数') === 0; }), true);
    check('説明（ⓘ）を押しても並べ替えない', await sortState(p), 'M descending');
    await p.mouse.click(ib.x, ib.y);   // 閉じる
    await p.waitForTimeout(80);
  }
  // キーボード：Enter・スペースで1回だけ並べ替え、フォーカスは同じ列のボタンへ戻る
  await p.focus('#rfmTable th[data-k="R"] .th-sort');
  const focusedCol = function () { return p.evaluate(function () { var a = document.activeElement; return a && a.classList.contains('th-sort') && a.closest('#rfmTable th') ? a.closest('th').dataset.k : (a ? a.tagName + '.' + a.className : null); }); };
  for (const step of [['Enter', 'R descending'], ['Enter', 'R ascending'], ['Space', 'R descending']]) {
    await p.keyboard.press(step[0]);
    await p.waitForTimeout(120);   // 2回並べ替える不具合なら、この間に向きが戻る
    check('キーボード（' + step[0] + '）で1回だけ並べ替わる → ' + step[1], await sortState(p), step[1]);
    check('キーボード（' + step[0] + '）の後もフォーカスは R の並べ替えボタン', await focusedCol(), 'R');
  }
  // 名前：列見出しは列の名前だけ。並べ替えボタンも同じ名前（↓↑・「で並べ替え」を含まない）
  const ax = await axHeaderNames(p);
  check('列見出しの名前（読み上げ）＝列の名前', JSON.stringify(ax.heads), JSON.stringify(RFM_NAMES));
  check('並べ替えボタンの名前＝列の名前', JSON.stringify(ax.buttons.filter(function (n) { return n !== '説明を見る'; })), JSON.stringify(RFM_NAMES));
  check('列見出し・ボタンの名前に ↓↑・「で並べ替え」が入らない', ax.heads.concat(ax.buttons).filter(function (n) { return /[↓↑]|で並べ替え/.test(n); }).length, 0);
  check('getByRole(columnheader, 「R (日)」, exact) が1つ', await p.getByRole('columnheader', { name: 'R (日)', exact: true }).count(), 1);
  check('getByRole(columnheader, 「お名前」, exact) が1つ', await p.getByRole('columnheader', { name: 'お名前', exact: true }).count(), 1);
  noErrors(o, width + 'px 顧客一覧');
  await o.ctx.close();
}
// タブレット幅（説明（ⓘ）が見える 681px 以上）: 説明のある5列それぞれで並べ替え、↓↑ の文字を左端寄りから
// 右端寄りまで5か所で押す（タップ）と、毎回向きが変わり、説明は開かない。並べ替えている列の説明（ⓘ）の
// 真ん中を押すと、その列の説明が開き、並べ替えは変わらない（ⓘ の右側の押せる範囲を狭めても ⓘ は押せる）
async function arrowTests(browser, width, touch) {
  console.log('\n\x1b[1m■ 顧客一覧の ↓↑（' + width + 'px・' + (touch ? 'タップ' : 'マウス') + '）\x1b[0m');
  const o = await open(browser, { width: width, touch: touch, dsf: touch ? 2 : 0 });
  const p = o.page;
  await go(p, 'rfm');
  const HELP0 = { R: '最終来店からの経過日数', F: '来店回数（Frequency）', M: '累計売上（Monetary）', seg: 'R・F の点数', callback: '「' };
  for (const k of ['R', 'F', 'M', 'seg', 'callback']) {
    await setSort(p, k, 'descending');
    await headerBox(p, k);
    const bad = [];
    let dir = 'descending';
    for (const frac of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const want = k + (dir === 'descending' ? ' ascending' : ' descending');
      const a = await arrowPoint(p, frac);
      if (touch) await p.touchscreen.tap(a.x, a.y); else await p.mouse.click(a.x, a.y);
      const got = await sortStateAndHelp(p, want);
      if (got !== want) bad.push(Math.round(frac * 100) + '%: ' + got);
      dir = (await sortState(p)).split(' ')[1];
    }
    check('「' + k + '」の ↓↑ を文字の左端寄りから右端寄りまで5か所で押すと、毎回向きが変わる（説明は開かない）', bad.join(' / '), '');
    // 並べ替えている列の説明（ⓘ）の真ん中
    const before = await sortState(p);
    const ib = await p.evaluate(function (k) {
      var b = document.querySelector('#rfmTable th[data-k="' + k + '"] .help-ico'); var r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, k);
    if (touch) await p.touchscreen.tap(ib.x, ib.y); else await p.mouse.click(ib.x, ib.y);
    await p.waitForTimeout(80);
    const pop = await p.evaluate(function () { var e = document.querySelector('.help-pop.show'); return e ? e.textContent : ''; });
    check('並べ替えている「' + k + '」の説明（ⓘ）を押すと「' + k + '」の説明が開き、並べ替えは変わらない',
      (pop.indexOf(HELP0[k]) === 0 ? 'help' : 'no help「' + pop.slice(0, 12) + '」') + ' / ' + (await sortState(p)), 'help / ' + before);
    await p.evaluate(function () { if (document.querySelector('.help-pop.show')) document.body.click(); });
  }
  noErrors(o, width + 'px 顧客一覧の ↓↑');
  await o.ctx.close();
}

// ---- 2. OSのライト／ダーク切り替え ------------------------------------------------
// 説明（ⓘ）を data-help の書き出しで探し、画面の上から y の位置へスクロールしてフォーカスする。
// 戻り値の id（data-help 全文と、同じ data-help の中で何番目か）で、切り替えた後の部品と比べる。
function focusHelp(page, prefix, y) {
  return page.evaluate(function (a) {
    var all = Array.prototype.slice.call(document.querySelectorAll('.view.active .help-ico'));
    var b = all.filter(function (x) { return (x.dataset.help || '').indexOf(a.prefix) === 0; })[0];
    if (!b) return null;
    window.scrollBy(0, b.getBoundingClientRect().top - a.y);
    b.focus({ preventScroll: true });
    var same = all.filter(function (x) { return x.dataset.help === b.dataset.help; });
    return { help: b.dataset.help, ord: same.indexOf(b), top: b.getBoundingClientRect().top };
  }, { prefix: prefix, y: y });
}
function focusedHelp(page) {
  return page.evaluate(function () {
    var a = document.activeElement;
    if (!a || !a.classList.contains('help-ico')) return { tag: a ? a.tagName : null };
    var same = Array.prototype.filter.call(document.querySelectorAll('.view.active .help-ico'), function (x) { return x.dataset.help === a.dataset.help; });
    return { help: a.dataset.help, ord: same.indexOf(a), top: a.getBoundingClientRect().top };
  });
}
async function toDark(page) {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(500);
  // 負荷が高くてフレームが遅れても、アプリが登録した2フレーム後の処理が済んでから測る
  await page.evaluate(function () { return new Promise(function (ok) { requestAnimationFrame(function () { requestAnimationFrame(function () { requestAnimationFrame(ok); }); }); }); });
  return page.evaluate(function () { return document.documentElement.getAttribute('data-theme'); });
}
async function themeHelpCase(browser, c) {
  const o = await open(browser, { width: c.width || 390, data: c.data });
  const p = o.page;
  await go(p, c.view);
  if (c.seg) await seg(p, c.seg[0], c.seg[1]);
  await p.waitForTimeout(150);
  if (c.segScrolls) {
    // スタッフ選択の行が横にスクロールする（描き直すと、選んでいる人の位置へ行を寄せ直す）
    check(c.name + ': スタッフ選択の行が横にスクロールする', await p.evaluate(function () {
      var sc = document.querySelector('#view-staff .subnav.seg-scroll'); return !!sc && sc.scrollWidth > sc.clientWidth;
    }), true);
  }
  const before = await focusHelp(p, c.prefix, 300);
  check(c.name + ': 説明（ⓘ）が見つかる', !!before, true);
  if (!before) { await o.ctx.close(); return; }
  check(c.name + ': ダークに切り替わる', await toDark(p), 'dark');
  const after = await focusedHelp(p);
  check(c.name + ': 切り替えた後も同じ部品にフォーカス', after.help === before.help && after.ord === before.ord ? 'same' : JSON.stringify(after).slice(0, 80), 'same');
  const moved = after.top == null ? null : Math.round(Math.abs(after.top - before.top));
  check(c.name + ': 部品の画面上の位置が動かない（' + Math.round(before.top) + ' → ' + (after.top == null ? '—' : Math.round(after.top)) + 'px、±2px 以内）', moved != null && moved <= 2, true);
  noErrors(o, c.name);
  await o.ctx.close();
}
async function themeTests(browser) {
  console.log('\n\x1b[1m■ OSのライト／ダーク切り替え（フォーカスと位置を保つ）\x1b[0m');
  const cases = [
    { name: 'お店＞リピート 次回予約取得率（メーター）の ⓘ', view: 'overview', seg: ['storeSeg', 'repeat'], prefix: '来店（会計済み）のうち、その後に何らかの予約' },
    { name: 'お店＞リピート 来店回数の構成の ⓘ', view: 'overview', seg: ['storeSeg', 'repeat'], prefix: '全期間を通じて、来店回数' },
    { name: 'スタッフ（momo）月ごとの予約数の ⓘ', view: 'staff', seg: ['staffSeg', 'momo'], prefix: '月ごとの来店・予約を、そのお客様にとって何回目か' },
    { name: 'ホーム 新規の ⓘ', view: 'home', prefix: 'そのお客様にとって1回目の来店' },
    { name: 'スタッフ（momo）月ごとの予約数の ⓘ（1280px）', width: 1280, view: 'staff', seg: ['staffSeg', 'momo'], prefix: '月ごとの来店・予約を、そのお客様にとって何回目か' },
    // スタッフ7人（スマホでスタッフ選択の行が横にスクロールする）。描き直しで行の位置（scrollLeft）を
    // 合わせるとき、グラフがまだ空の配置でレイアウトが走り、後でページが動いていた（300 → -149px）
    { name: 'スタッフ7人（momo）月ごとの予約数の ⓘ', view: 'staff', seg: ['staffSeg', 'momo'], data: sevenStaffCsv(), segScrolls: true, prefix: '月ごとの来店・予約を、そのお客様にとって何回目か' }
  ];
  for (const c of cases) await themeHelpCase(browser, c);

  // 顧客：並べ替えボタンのフォーカス・開いたグループ・表の中のスクロール位置と、表の画面上の位置。
  // 表の中をスクロールしていると、その位置を戻すときにグラフがまだ空の配置でレイアウトが走り、
  // フォーカスの有無によらずページが動いていた（390px で 300 → 76px、1280px で 300 → 274px）
  for (const c of [{ width: 390, focus: true }, { width: 1280, focus: true }, { width: 390, focus: false }]) {
    const name = '顧客（' + c.width + 'px・' + (c.focus ? '並べ替えボタン R にフォーカス' : 'フォーカスなし') + '・表の中を 300px スクロール）';
    const o = await open(browser, { width: c.width });
    const p = o.page;
    await go(p, 'rfm');
    const b = await p.evaluate(function (focus) {
      var d = document.querySelector('#view-rfm details'); d.open = true;
      var w = document.querySelector('#rfmTable').closest('.table-wrap'); w.scrollTop = 300;
      window.scrollBy(0, w.getBoundingClientRect().top - 300);   // 表の枠の上端を画面の上から 300px に
      var btn = document.querySelector('#rfmTable th[data-k="R"] .th-sort');
      if (focus) btn.focus({ preventScroll: true });
      return { open: document.querySelectorAll('#view-rfm details[open]').length, st: w.scrollTop, top: w.getBoundingClientRect().top };
    }, c.focus);
    check(name + ': ダークに切り替わる', await toDark(p), 'dark');
    const a = await p.evaluate(function () {
      var x = document.activeElement, w = document.querySelector('#rfmTable').closest('.table-wrap');
      return { k: x && x.classList.contains('th-sort') ? x.closest('th').dataset.k : (x ? x.tagName : null), open: document.querySelectorAll('#view-rfm details[open]').length, st: w.scrollTop, top: w.getBoundingClientRect().top };
    });
    check(name + ': ' + (c.focus ? '並べ替えボタン（R）のフォーカスを保つ' : 'フォーカスは <body> のまま'), a.k, c.focus ? 'R' : 'BODY');
    check(name + ': 開いていたグループは開いたまま', a.open, b.open);
    check(name + ': 表の中のスクロール位置を保つ', a.st, b.st);
    check(name + ': 表の画面上の位置が動かない（' + Math.round(b.top) + ' → ' + Math.round(a.top) + 'px、±2px 以内）', Math.abs(a.top - b.top) <= 2, true);
    noErrors(o, name);
    await o.ctx.close();
  }
  // データ：入力途中のURLとフォーカス
  {
    const o = await open(browser, { width: 390 });
    const p = o.page;
    await go(p, 'data');
    await p.fill('#sheetUrlYoyaku', 'https://docs.google.com/spreadsheets/d/TYPING');
    check('データ: ダークに切り替わる', await toDark(p), 'dark');
    check('データ: 入力途中のURLを保つ', await p.inputValue('#sheetUrlYoyaku'), 'https://docs.google.com/spreadsheets/d/TYPING');
    check('データ: 入力欄のフォーカスを保つ', await p.evaluate(function () { return document.activeElement && document.activeElement.id; }), 'sheetUrlYoyaku');
    noErrors(o, 'データ（切り替え）');
    await o.ctx.close();
  }
  // データ：入力欄にフォーカスしたまま、ページを読み進めて入力欄が画面の外にある → 切り替えてもページは動かない
  // （以前は入力欄へフォーカスを戻すときにページが入力欄までスクロールしていた）
  {
    const o = await open(browser, { width: 390 });
    const p = o.page;
    await go(p, 'data');
    await p.fill('#sheetUrlYoyaku', 'https://docs.google.com/spreadsheets/d/TYPING');
    const y0 = await p.evaluate(function () { window.scrollBy(0, 900); return window.scrollY; });
    check('データ（入力欄が画面の外）: ダークに切り替わる', await toDark(p), 'dark');
    const a = await p.evaluate(function () { return { y: window.scrollY, id: document.activeElement && document.activeElement.id, v: document.getElementById('sheetUrlYoyaku').value }; });
    check('データ（入力欄が画面の外）: ページは動かない（' + y0 + ' → ' + a.y + 'px、±2px 以内）', Math.abs(a.y - y0) <= 2, true);
    check('データ（入力欄が画面の外）: 入力途中のURLとフォーカスを保つ', JSON.stringify([a.id, a.v]), JSON.stringify(['sheetUrlYoyaku', 'https://docs.google.com/spreadsheets/d/TYPING']));
    noErrors(o, 'データ（入力欄が画面の外）');
    await o.ctx.close();
  }
  // スタッフ7人：キーボードでスタッフ選択のボタンにフォーカスしたまま、ページを読み進めて行が画面の外にある →
  // 切り替えてもページは動かない（以前はフォーカスを戻したときに行の位置まで 577〜1377px 戻っていた）
  {
    const o = await open(browser, { width: 390, data: sevenStaffCsv() });
    const p = o.page;
    await go(p, 'staff');
    await seg(p, 'staffSeg', 'momo');
    await p.keyboard.press('Shift');   // キーボードでの操作として扱わせる（このあとのフォーカスが :focus-visible になる）
    const b = await p.evaluate(function () {
      var btn = document.querySelector('#staffSeg button[data-k="momo"]');
      btn.focus();
      var fv = false; try { fv = btn.matches(':focus-visible'); } catch (e) {}
      window.scrollBy(0, 700);
      return { fv: fv, y: window.scrollY, rowTop: btn.getBoundingClientRect().top };
    });
    check('スタッフ7人（キーボードのフォーカス・行が画面の外）: キーボードのフォーカスになっている', b.fv, true);
    check('スタッフ7人（キーボードのフォーカス・行が画面の外）: ダークに切り替わる', await toDark(p), 'dark');
    const a = await p.evaluate(function () { var x = document.activeElement; return { y: window.scrollY, k: x && x.dataset ? x.dataset.k : null }; });
    check('スタッフ7人（キーボードのフォーカス・行が画面の外）: ページは動かない（' + b.y + ' → ' + a.y + 'px、±2px 以内）', Math.abs(a.y - b.y) <= 2, true);
    check('スタッフ7人（キーボードのフォーカス・行が画面の外）: フォーカスは同じボタン（momo）', a.k, 'momo');
    noErrors(o, 'スタッフ7人（キーボードのフォーカス）');
    await o.ctx.close();
  }
  // 連携していない端末：警告のバナーの「合言葉を入力する」にフォーカス → 切り替えてもフォーカスは同じボタン
  // （以前はバナーを書き直すたびにフォーカスが <body> に外れていた）
  {
    const o = await open(browser, { width: 390, notLinked: true });
    const p = o.page;
    await go(p, 'home');
    await p.waitForFunction(function () { return /合言葉を入力する/.test((document.querySelector('#sheetAlert') || {}).textContent || ''); }, {}, { timeout: 8000 }).catch(function () {});
    const ok = await p.evaluate(function () {
      var btn = Array.prototype.filter.call(document.querySelectorAll('#sheetAlert button'), function (x) { return /合言葉を入力する/.test(x.textContent); })[0];
      if (!btn) return false;
      btn.focus({ preventScroll: true }); return document.activeElement === btn;
    });
    check('連携していない端末: バナーの「合言葉を入力する」にフォーカスできる', ok, true);
    check('連携していない端末: ダークに切り替わる', await toDark(p), 'dark');
    const after = await p.evaluate(function () { var x = document.activeElement; return x && x.closest && x.closest('#sheetAlert') ? x.textContent : (x ? x.tagName : null); });
    check('連携していない端末: 切り替えた後もバナーの「合言葉を入力する」にフォーカス', after, '合言葉を入力する');
    noErrors(o, '連携していない端末（バナー）');
    await o.ctx.close();
  }
}

// ---- 3. 横にスクロールするスタッフ選択（7人・390px） ---------------------------------
async function staffSegLanding(page) {
  // 着地の状態：選んでいるのは自分（momo）、ビューを開き直した直後、何もフォーカスしていない
  await page.evaluate(function () {
    var me = Array.prototype.filter.call(document.querySelectorAll('#staffSeg button[data-k]'), function (b) { return b.dataset.k === 'momo'; })[0];
    if (me && !me.classList.contains('active')) me.click();
    location.hash = '#home';
  });
  await page.waitForTimeout(80);
  await page.evaluate(function () { location.hash = '#staff'; });
  await page.waitForFunction(function () { return !!document.querySelector('#view-staff.active #staffSeg'); });
  await page.evaluate(function () { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
  await page.waitForTimeout(80);
}
function staffGeometry(page) {
  return page.evaluate(function () {
    var sc = document.querySelector('#view-staff .subnav.seg-scroll'), r = sc.getBoundingClientRect();
    var L = r.left + sc.clientLeft, R = L + sc.clientWidth;
    var btns = Array.prototype.map.call(document.querySelectorAll('#staffSeg button[data-k]'), function (b) {
      var q = b.getBoundingClientRect(); return { k: b.dataset.k, l: q.left, r: q.right, cy: q.top + q.height / 2, active: b.classList.contains('active') };
    });
    return { L: L, R: R, overflow: sc.scrollWidth > sc.clientWidth, btns: btns };
  });
}
function activeStaff(page) { return page.evaluate(function () { var a = document.querySelector('#staffSeg button.active'); return a ? a.dataset.k : null; }); }
async function staffSegTests(browser) {
  const data = sevenStaffCsv();
  for (const mode of ['mouse', 'touch']) {
    console.log('\n\x1b[1m■ スタッフ7人の選択（390px・' + (mode === 'mouse' ? 'マウス' : 'タップ') + '）\x1b[0m');
    const o = await open(browser, { width: 390, data: data, touch: mode === 'touch' });
    const p = o.page;
    const cdp = mode === 'touch' ? await o.ctx.newCDPSession(p) : null;
    await go(p, 'staff');
    await staffSegLanding(p);
    const g = await staffGeometry(p);
    check('スタッフ選択は7人＋比較', g.btns.length, 8);
    check('行は横にスクロールする（入りきらない）', g.overflow, true);
    const cut = g.btns.filter(function (b) { return !b.active && ((b.l < g.L - 0.5 && b.r > g.L + 0.5) || (b.l < g.R - 0.5 && b.r > g.R + 0.5)); });
    check('行の端で一部が隠れているボタンがある', cut.length > 0, true);
    for (const b of cut) {
      const right = b.r > g.R;
      const x = right ? g.R - 3 : g.L + 3;
      await staffSegLanding(p);
      if (mode === 'mouse') {
        await p.mouse.move(x, b.cy); await p.mouse.down(); await p.mouse.up();
      } else {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x, y: b.cy, radiusX: 1, radiusY: 1, force: 1 }] });
        await p.waitForTimeout(40);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
      await p.waitForFunction(function (k) { var a = document.querySelector('#staffSeg button.active'); return a && a.dataset.k === k; }, b.k, { timeout: 1500 }).catch(function () {});
      check('「' + b.k + '」（' + (right ? '右' : '左') + '端で一部が隠れている）を行の端から3px内側で押すと選べる', await activeStaff(p), b.k);
    }
    if (mode === 'mouse') {
      // キーボード：隣のボタンから Tab（左端なら Shift+Tab）で移ると、行の中に全部見える
      for (const b of cut) {
        await staffSegLanding(p);
        const right = b.r > g.R;
        const from = g.btns[g.btns.map(function (x) { return x.k; }).indexOf(b.k) + (right ? -1 : 1)];
        await p.evaluate(function (k) {
          var x = Array.prototype.filter.call(document.querySelectorAll('#staffSeg button[data-k]'), function (n) { return n.dataset.k === k; })[0];
          x.focus({ preventScroll: true });
        }, from.k);
        await p.keyboard.press(right ? 'Tab' : 'Shift+Tab');
        await p.waitForTimeout(150);
        const vis = await p.evaluate(function () {
          var a = document.activeElement, sc = document.querySelector('#view-staff .subnav.seg-scroll');
          var r = sc.getBoundingClientRect(), L = r.left + sc.clientLeft, R = L + sc.clientWidth, q = a.getBoundingClientRect();
          return { k: a.dataset ? a.dataset.k : null, inside: q.left >= L - 0.5 && q.right <= R + 0.5 };
        });
        check('Tab で「' + b.k + '」へ移ると、行の中に全部見える', vis.k === b.k && vis.inside, true);
      }
    }
    noErrors(o, 'スタッフ7人（' + mode + '）');
    await o.ctx.close();
  }
}

// ---- 4. iPhone の横向き：説明（ⓘ）が左右のノッチ側の余白に入らない --------------------
async function landscapeTests(browser) {
  const STATES = [['home'], ['overview', 'storeSeg', 'sales'], ['overview', 'storeSeg', 'repeat'], ['overview', 'storeSeg', 'time'],
    ['staff', 'staffSeg', 'momo'], ['staff', 'staffSeg', '__compare'], ['rfm'], ['data']];
  for (const c of [{ w: 852, h: 393, ins: 59 }, { w: 844, h: 390, ins: 47 }]) {
    console.log('\n\x1b[1m■ 横向き ' + c.w + '×' + c.h + '（左右の余白 ' + c.ins + 'px）の説明（ⓘ）\x1b[0m');
    const o = await open(browser, { width: c.w, height: c.h, dsf: 2, insets: { left: c.ins, right: c.ins, top: 0, bottom: 21 } });
    const p = o.page;
    check(c.w + '×' + c.h + ': 左右の余白（.app の padding）がノッチの幅', await p.evaluate(function () { var s = getComputedStyle(document.querySelector('.app')); return parseFloat(s.paddingLeft) + '/' + parseFloat(s.paddingRight); }), c.ins + '/' + c.ins);
    let opened = 0;
    const bad = [];
    for (const st of STATES) {
      await go(p, st[0]);
      if (st[1]) await seg(p, st[1], st[2]);
      const res = await p.evaluate(function () {
        var app = getComputedStyle(document.querySelector('.app'));
        var gl = parseFloat(app.paddingLeft), gr = innerWidth - parseFloat(app.paddingRight);
        var out = { opened: 0, bad: [] };
        Array.prototype.forEach.call(document.querySelectorAll('.view.active .help-ico'), function (b) {
          if (!b.getClientRects().length) return;
          b.scrollIntoView({ block: 'center' });
          b.click();
          var pop = document.querySelector('.help-pop.show');
          if (!pop) { out.bad.push('開かない: ' + (b.dataset.help || '').slice(0, 16)); return; }
          out.opened++;
          var rg = document.createRange(); rg.selectNodeContents(pop);
          var rs = Array.prototype.slice.call(rg.getClientRects()).filter(function (x) { return x.width > 0; });
          var tl = Math.min.apply(null, rs.map(function (x) { return x.left; })), tr = Math.max.apply(null, rs.map(function (x) { return x.right; }));
          if (tl < gl - 0.5 || tr > gr + 0.5) out.bad.push('「' + (b.dataset.help || '').slice(0, 16) + '」 文字 ' + Math.round(tl) + '..' + Math.round(tr) + ' / 余白の内側 ' + gl + '..' + gr);
          b.click();   // 閉じる
        });
        return out;
      });
      opened += res.opened;
      res.bad.forEach(function (s) { bad.push(st.slice(0, 1).concat(st.slice(2)).join('>') + ' ' + s); });
    }
    check(c.w + '×' + c.h + ': 説明（ⓘ）を開けた数が30以上（' + opened + '）', opened >= 30, true);
    check(c.w + '×' + c.h + ': 説明の文字が左右の余白に入らない' + (bad.length ? '（' + bad.slice(0, 3).join(' / ') + '）' : ''), bad.length, 0);
    noErrors(o, c.w + '×' + c.h);
    await o.ctx.close();
  }
}

(async () => {
  await new Promise(function (ok) { server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ executablePath: EXEC });
  await sortTests(browser, 1280);
  await sortTests(browser, 390);
  await arrowTests(browser, 1024, true);
  await arrowTests(browser, 768, false);
  await themeTests(browser);
  await staffSegTests(browser);
  await landscapeTests(browser);
  await browser.close();
  server.close();
  console.log('\n\x1b[1mSUMMARY\x1b[0m  \x1b[32m' + pass + ' pass\x1b[0m · \x1b[31m' + fail + ' fail\x1b[0m');
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error('INTERACTION: unexpected error', e); server.close(); process.exit(1); });
