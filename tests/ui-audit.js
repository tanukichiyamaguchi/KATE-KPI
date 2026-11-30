/* UI regression audit: renders the real dashboard (sample data) in headless
 * Chromium at phone and desktop widths, walks every tab, and FAILS on layout
 * defects that unit tests can't see:
 *
 *   1. vertical-text  — a short label (≤10 chars) rendered ≥3 lines tall,
 *                       i.e. text stacking one character per line inside a
 *                       too-narrow column (the recurring 「文字が縦になる」bug);
 *   2. clipped-cell   — a table cell whose content overflows its box
 *                       (digits silently cut off at the cell edge);
 *   3. clipped-chart-label — an SVG value label pushed above its chart's
 *                       top edge;
 *   3b. chart-label-overlap — グラフの同じ高さ（y が同じ）に並ぶ文字（横軸の月・時間、
 *                       かたまりの棒の下のスタッフ名、ヒートマップの見出し。棒の上の数値
 *                       .kate-vlabel は除く）が隣と 0.5px を超えて重なる。
 *       chart-axis-last-missing — 横軸を間引いたグラフ（data-x-last＝間引く前の最後の
 *                       項目名）で、最後の項目（一番新しい月）の名前がその行の右端に無い;
 *   3c. staff-res-legend — スタッフ比較の「月ごとの予約数」で、棒の下にスタッフ名を出さない
 *                       ときに、全員の名前の凡例（棒の下の色の目印と同じ色）が無い;
 *   4. any console/page error;
 *   5. page-level horizontal overflow, and buttons/chips sticking out of
 *      their card (e.g. a long pill label at 320px).
 * 最後に、スタッフ比較表の横スクロールの位置が、高さだけのリサイズ・幅の変わらない resize・
 * ライト／ダークの切り替えで先頭に戻らないこと（3人＝fitVs が .many を付けた表と、4人＝対照）。
 *
 * Three scenarios: (a) the bundled sample (2 staff) with the owner area locked;
 * (b) a linked sheet with 6 staff, some with long names, and the owner area
 * unlocked — the staff selector and the data tab's admin buttons must still
 * fit a 320px phone; (c) the same as (b) with glyph widths close to a real
 * iPhone (Inter ≈ SF Pro for Latin/digits, IPAGothic = 1em kana/kanji like
 * Hiragino). This container's default Japanese fallback (IPAPGothic) is about
 * 11% narrower than a phone's, which hid a button sticking out at 320px.
 * ほかに、スタッフ3人・会計済みのみ・14ヶ月と25ヶ月のデータ（月の横軸が長い）・
 * 2人とも名前が長いスタッフ（2人でも比較表が横スクロールになる）の場面も描く。
 *
 * Run: node tests/ui-audit.js  (wired into `npm test`).
 * Requires playwright-core + a Chromium binary (PW_CHROMIUM env var, or the
 * preinstalled /opt/pw-browsers/chromium). When neither is available — e.g. a
 * bare clone without browsers — it SKIPs with exit 0 rather than failing,
 * so the pure-Node calculation tests stay runnable anywhere. */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const ROOT = path.join(__dirname, '..');

let chromium = null;
try { chromium = require('playwright-core').chromium; } catch (e) { /* not installed */ }
const EXEC = process.env.PW_CHROMIUM || '/opt/pw-browsers/chromium';
if (!chromium || !fs.existsSync(EXEC)) {
  console.log('UI AUDIT: \x1b[33mSKIP\x1b[0m (playwright-core / Chromium not available — layout checks not run)');
  process.exit(0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2'
};
const server = http.createServer(function (req, res) {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/favicon.ico') { res.writeHead(204); res.end(); return; }  // repo has none — don't pollute the console-error check
  const rel = urlPath === '/' ? 'index.html' : urlPath.slice(1);
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const TABS = ['ホーム', 'お店', 'スタッフ', '顧客', 'データ'];
const WIDTHS = [320, 375, 390, 414, 1280];
const { recordsCsv, sampleRows, kaikeiCsv } = require('./helpers/sample-sheet.js');
// 6人のスタッフ（長い名前・全角スペース入りを含む）。サンプルの momo の担当分を
// お客様ごとに5人へ振り分け、aoi はそのまま残す。
function sixStaffCsv() {
  const extra = ['momo', '佐藤　美咲', '高橋ゆきの', 'Kobayashi', '山本あやの'];
  const rows = sampleRows().map(function (r) {
    if (r.staff === 'momo') {
      var h = 0; String(r.custKey).split('').forEach(function (ch) { h = (h * 31 + ch.charCodeAt(0)) >>> 0; });
      r.staff = extra[h % extra.length];
    }
    return r;
  });
  return recordsCsv(rows);
}
// 3人のスタッフ（momo の担当分を2人に振り分け）。3人の比較表は画面に収める形と
// 横スクロールの形を、実際に入りきるかで切り替える（入りきらない幅で数字が重ならないこと）。
function threeStaffCsv() {
  const rows = sampleRows().map(function (r) {
    if (r.staff === 'momo') {
      var h = 0; String(r.custKey).split('').forEach(function (ch) { h = (h * 31 + ch.charCodeAt(0)) >>> 0; });
      if (h % 3 === 0) r.staff = '高橋ゆきの';
    }
    return r;
  });
  return recordsCsv(rows);
}
// 会計済みの行だけ（これからの予約が無いデータ）。次回予約率に「※」と表の下の注記が付く。
// 本物の会計明細の CSV にして、会計明細の連携として読む（会計明細だけのときの文言を狭い幅で検査する。
// 予約データの形式で渡すと、予約データとしての文言になる）。
function completedOnlyCsv() { return kaikeiCsv(sampleRows().filter(function (r) { return r.status === '会計済み'; })); }
// 4人のスタッフ（momo の担当分を3人に振り分け）。比較表は最初から横スクロールの形（.many）。
// 下のスクロール位置の検査の対照に使う。
function fourStaffCsv() {
  const names = ['高橋ゆきの', 'momo', 'Kobayashi'];
  const rows = sampleRows().map(function (r) {
    if (r.staff === 'momo') {
      var h = 0; String(r.custKey).split('').forEach(function (ch) { h = (h * 31 + ch.charCodeAt(0)) >>> 0; });
      r.staff = names[h % names.length];
    }
    return r;
  });
  return recordsCsv(rows);
}
// 月の横軸が長いデータ: サンプル（2026年2〜8月）に、サンプルの会計済みの行を何ヶ月か前へずらした写しを
// 足す（お客様キーに印を付けて別のお客様にする）。14ヶ月＝6・7ヶ月前へ（2025年7月〜2026年8月。
// 来店の無い月が無い）、25ヶ月＝6・12・18ヶ月前へ（2024年8月〜2026年8月）。
function shiftMonths(ymd, k) {
  const p = String(ymd).split('-').map(Number), t = p[0] * 12 + (p[1] - 1) + k, y = Math.floor(t / 12), m = t % 12 + 1;
  const d = Math.min(p[2], new Date(y, m, 0).getDate());
  return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}
function longHistoryCsv(offsets) {
  let rows = sampleRows();
  offsets.forEach(function (k, i) {
    rows = rows.concat(sampleRows().filter(function (r) { return r.status === '会計済み'; }).map(function (r) {
      r.date = shiftMonths(r.date, k); r.custKey = String(r.custKey) + '-m' + (i + 1); return r;
    }));
  });
  return recordsCsv(rows);
}
// シートの「データ更新日時」が3日前のまま（更新の止まったシート）。データタブに「シートが3日更新されていません」の
// 注意（<b>予約データ</b> を含む状態の行）が出る
function staleCsv() {
  const d = new Date(Date.now() - 3 * 86400000);
  const stamp = d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' 23:10:00';
  return recordsCsv(sampleRows()).split('\n').map(function (l, i) { return l + ',' + (i === 0 ? 'データ更新日時' : i === 1 ? stamp : ''); }).join('\n');
}
// 2人とも長い名前（サンプルの2人を改名）。2人でも、名前の見出しが入りきらない幅では比較表が横スクロール（.many）になる。
function twoLongNamesCsv() {
  const rename = { momo: 'momo(指名)', aoi: '高橋ゆきの' };
  return recordsCsv(sampleRows().map(function (r) { r.staff = rename[r.staff] || r.staff; return r; }));
}
const SCENARIOS = [
  { name: 'サンプル', widths: WIDTHS, linked: false },
  { name: '6人・管理画面あり', widths: [320, 375, 390, 1280], linked: true },
  { name: '6人・管理画面あり・実機に近い字幅', widths: [320, 375], linked: true, deviceFont: true },
  { name: '3人・実機に近い字幅', widths: [320, 375, 390, 414], linked: true, deviceFont: true, csv: 'three' },
  { name: '会計済みのみ・実機に近い字幅', widths: [320, 375, 390], linked: true, deviceFont: true, csv: 'completed', kaikeiSlot: true },
  { name: '14ヶ月', widths: [320, 375, 390, 768], linked: true, csv: 'months14' },
  { name: '25ヶ月', widths: [320, 390, 768, 1280], linked: true, csv: 'months25' },
  { name: '2人・長い名前・実機に近い字幅', widths: [320, 375, 390], linked: true, deviceFont: true, csv: 'twoLong', me: 'momo(指名)' },
  // 「ウェブに公開」URLで連携し、シートの更新が止まっている: データタブに、短い太字・コード（公開時点で凍結・編集URL・
  // 予約データ）を含む状態の行（「ウェブに公開」URLの注意・「目標」を読めない注意・更新が止まっている注意）が出る。
  // 状態の行の文が列に分かれて1文字ずつ縦に並ぶ不具合（縦積み文字）を、この画面で検出する
  { name: '「ウェブに公開」URL・更新の止まったシート・実機に近い字幅', widths: [320, 375, 390], linked: true, deviceFont: true, csv: 'stale',
    url: 'https://docs.google.com/spreadsheets/d/e/2PACX-AUDIT/pub?gid=0&single=true&output=csv' }
];

(async () => {
  await new Promise(function (ok) { server.listen(0, '127.0.0.1', ok); });
  const port = server.address().port;
  const browser = await chromium.launch({ executablePath: EXEC });
  const failures = [];

  const CSV = { six: sixStaffCsv(), three: threeStaffCsv(), completed: completedOnlyCsv(), four: fourStaffCsv(),
    months14: longHistoryCsv([-6, -7]), months25: longHistoryCsv([-6, -12, -18]), twoLong: twoLongNamesCsv(), stale: staleCsv() };
  for (const sc of SCENARIOS) for (const width of sc.widths) {
    // スマホ幅は実機に近い高さ（640px）にする。説明ポップオーバーが画面下に
    // はみ出す不具合は、高さが十分だと再現しないため。
    const page = await browser.newPage({ viewport: { width: width, height: width < 600 ? 640 : 900 } });
    await page.addInitScript(function (a) {
      try {
        localStorage.setItem('kate-me', a.me);
        // kaikeiSlot: 会計明細の欄に連携（予約データの欄は空）
        if (a.linked) localStorage.setItem(a.kaikei ? 'kate-sheet-url-kaikei' : 'kate-sheet-url', a.url);
      } catch (e) {}
    }, { linked: sc.linked, kaikei: !!sc.kaikeiSlot, me: sc.me || 'momo', url: sc.url || 'https://docs.google.com/spreadsheets/d/AUDIT6/edit#gid=0' });
    if (sc.deviceFont) {
      // index.html の <head> に字体の指定を差し込む（最初の描画から効かせるため、HTML そのものを書き換える）
      await page.route('**/index.html', async function (route) {
        const resp = await route.fetch();
        const body = (await resp.text()).replace('</head>', "<style>*, *::before, *::after { font-family: 'Inter', 'IPAGothic', sans-serif !important; }</style></head>");
        await route.fulfill({ response: resp, body: body });
      });
    }
    if (sc.linked) {
      // 連携中のシート（6人／3人／会計済みのみ）。「目標」タブは無い（gviz が1枚目を返す）扱い。
      await page.route('https://docs.google.com/**', function (route) { return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: CSV[sc.csv || 'six'] }); });
      // 管理用のロックと共有リンクを無効にして、データタブの管理画面（長いボタン）も表示する
      await page.route('**/data/owner-lock.json', function (route) { return route.fulfill({ status: 404, body: '' }); });
      await page.route('**/data/shared-link.json', function (route) { return route.fulfill({ status: 404, body: '' }); });
    }
    // Charts honor prefers-reduced-motion → render instantly, so measurements
    // are deterministic instead of racing entry animations.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', function (e) { errors.push(String(e.message)); });
    page.on('console', function (m) {
      if (m.type() !== 'error' || /favicon/i.test(m.text())) return;
      // 管理ロック・共有リンクを 404 にして無効化した場面では、その 404 は想定どおり
      if (sc.linked && /Failed to load resource: .*404/.test(m.text())) return;
      errors.push(m.text());
    });
    await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle' });
    await page.evaluate(function () { return document.fonts ? document.fonts.ready : null; });
    if (sc.linked) {
      await page.waitForFunction(function () { var a = document.querySelector('#asof'); return a && /最終読込/.test(a.textContent); }, {}, { timeout: 8000 }).catch(function () {});
    }

    for (const tab of TABS) {
      await page.evaluate(function (t) {
        var els = Array.prototype.slice.call(document.querySelectorAll('a, button'));
        var el = els.find(function (a) { return a.textContent.trim() === t && a.offsetParent !== null; });
        if (el) el.click();
      }, tab);
      await page.waitForTimeout(300);
      // タブの中の切り替え（「お店」の売上・予約／リピート／曜日・時間、「スタッフ」の各スタッフ／比較）も
      // それぞれ表示して検査する。切り替えが無いタブはそのまま1回だけ検査する。
      const segKeys = await page.evaluate(function () {
        return Array.prototype.slice.call(document.querySelectorAll('.view.active .subnav .segmented button[data-k]')).map(function (b) { return b.dataset.k; });
      });
      for (const key of (segKeys.length ? segKeys : [null])) {
        if (key !== null) {
          await page.evaluate(function (k) {
            // data-k はスタッフ名（全角スペースなどを含む）なので、セレクタを組み立てずに比べる
            var b = Array.prototype.filter.call(document.querySelectorAll('.view.active .subnav .segmented button[data-k]'), function (x) { return x.dataset.k === k; })[0];
            if (b && !b.classList.contains('active')) b.click();
          }, key);
          await page.waitForTimeout(300);
        }
        const label = (sc.linked ? '[' + sc.name + '] ' : '') + tab + (key !== null ? ' > ' + key : '');
        const found = await page.evaluate(function () {
          var out = [];
          function txt(el) { return (el.innerText || '').trim(); }
          // Count rendered text lines of an element. Table cells stretch to
          // their ROW's height, so box height says nothing about how many lines
          // the cell's own text occupies; and non-text children (color swatches
          // like .seg-tag i) would inflate a whole-element Range measurement.
          // Walk only the text nodes and count distinct line tops.
          function lineCount(el) {
            var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            var tops = [], node;
            while ((node = walker.nextNode())) {
              if (!node.textContent.trim()) continue;
              var range = document.createRange();
              range.selectNodeContents(node);
              var rects = range.getClientRects();
              for (var i = 0; i < rects.length; i++) {
                var r = rects[i];
                if (!r.width || !r.height) continue;
                var isNew = true;
                for (var j = 0; j < tops.length; j++) if (Math.abs(tops[j] - r.top) < 3) { isNew = false; break; }
                if (isNew) tops.push(r.top);
              }
            }
            return tops.length;
          }
          // 1) vertical text: a short label (≤10 chars) should never occupy 3+
          //    lines. (2 lines is a legitimate wrap on very narrow phones; 3+
          //    means the text is stacking a character or two per line.)
          var els = document.querySelectorAll('th, td, .chip, .seg-tag, .pb-tag, .mini-stat span, .kate-legend-item, .status-line b, .status-line code');
          for (var i = 0; i < els.length; i++) {
            var el = els[i];
            if (!el.offsetParent) continue;
            var t = txt(el);
            if (!t || t.length > 10) continue;
            if (lineCount(el) >= 3) out.push({ type: 'vertical-text', text: t.slice(0, 20) });
          }
          // 2) clipped table cells (content wider than the box)
          var cells = document.querySelectorAll('th, td');
          for (var j2 = 0; j2 < cells.length; j2++) {
            var c = cells[j2];
            if (!c.offsetParent) continue;
            if (c.scrollWidth > c.clientWidth + 2) out.push({ type: 'clipped-cell', text: txt(c).slice(0, 20) });
          }
          // 3) chart value labels escaping the top of their SVG
          var svgs = document.querySelectorAll('.chart-box svg');
          for (var k = 0; k < svgs.length; k++) {
            var top = svgs[k].getBoundingClientRect().top;
            var box = svgs[k].closest('.chart-box');
            var texts = svgs[k].querySelectorAll('text');
            for (var m = 0; m < texts.length; m++) {
              if (texts[m].getBoundingClientRect().top < top - 1) {
                out.push({ type: 'clipped-chart-label', text: (box && box.id ? box.id + ': ' : '') + texts[m].textContent });
                break;
              }
            }
          }
          // 3b) グラフの文字の重なり: 同じ高さ（y 属性が同じ）に並ぶ文字（横軸の月・時間、かたまりの棒の下の
          //     スタッフ名、ヒートマップの見出しなど。棒の上の数値 .kate-vlabel は除く）が、隣と 0.5px を超えて
          //     重ならない（13ヶ月以上の月・320px のヒートマップの時間・6人の名前が重なっていた）。
          //     横軸を間引いたグラフ（data-x-last＝間引く前の最後の項目名）は、最後の項目（一番新しい月）の
          //     名前がその行の右端に残っている。
          for (var k3 = 0; k3 < svgs.length; k3++) {
            var sv = svgs[k3];
            if (!sv.getBoundingClientRect().width) continue;
            var sbox = sv.closest('.chart-box'), sid = sbox && sbox.id ? sbox.id : '?';
            var rows = {};
            Array.prototype.forEach.call(sv.querySelectorAll('text'), function (t) {
              if (t.classList.contains('kate-vlabel') || !t.textContent.trim()) return;
              var tr = t.getBoundingClientRect(); if (!tr.width) return;
              var y = t.getAttribute('y');
              (rows[y] = rows[y] || []).push({ s: t.textContent, l: tr.left, r: tr.right });
            });
            var lastLab = sv.getAttribute('data-x-last'), lastRow = null;
            Object.keys(rows).forEach(function (y) {
              var a = rows[y].sort(function (p, q) { return p.l - q.l; });
              for (var i3 = 1; i3 < a.length; i3++) {
                var ov = a[i3 - 1].r - a[i3].l;
                if (ov > 0.5) out.push({ type: 'chart-label-overlap', text: sid + ': ' + a[i3 - 1].s + '|' + a[i3].s + ' ' + ov.toFixed(1) + 'px' });
              }
              if (lastLab && a.some(function (o) { return o.s === lastLab; })) lastRow = a;
            });
            if (lastLab && (!lastRow || lastRow[lastRow.length - 1].s !== lastLab)) {
              out.push({ type: 'chart-axis-last-missing', text: sid + ': ' + lastLab + '（右端は ' + (lastRow ? lastRow[lastRow.length - 1].s : 'なし') + '）' });
            }
          }
          // 3c) スタッフ比較の「月ごとの予約数」（#cStaffRes）: 棒の下にスタッフ名を出していないとき（幅が足りない・
          //     名前が重なる）は、凡例に全員の名前を比較表と同じ並びで、棒の下の色の目印と同じ色で出す。
          //     名前を出しているときは凡例を出さない。
          var sres = document.getElementById('cStaffRes'), vtab = document.querySelector('.view.active .vs-table');
          var ssvg = sres && sres.querySelector('svg');
          if (ssvg && vtab && ssvg.getBoundingClientRect().width) {
            var staffNames = Array.prototype.slice.call(vtab.tHead.rows[0].cells, 1).map(function (c) { return c.textContent.trim(); });
            var shownNames = Array.prototype.filter.call(ssvg.querySelectorAll('text'), function (t) { return staffNames.indexOf(t.textContent) >= 0; }).length;
            var items = Array.prototype.map.call(sres.querySelectorAll('.kate-legend-item'), function (it) {
              var dot = it.querySelector('.kate-legend-dot');
              return { s: it.textContent.trim(), c: dot ? getComputedStyle(dot).backgroundColor : '' };
            });
            var ticks = Array.prototype.filter.call(ssvg.querySelectorAll('rect'), function (r) { return r.getAttribute('height') === '2.5'; })
              .slice(0, staffNames.length).map(function (r) { return getComputedStyle(r).fill; });
            var itemNames = items.map(function (x) { return x.s; }), itemColors = items.map(function (x) { return x.c; });
            if (!shownNames && JSON.stringify(itemNames) !== JSON.stringify(staffNames)) {
              out.push({ type: 'staff-res-legend', text: '棒の下に名前が無いのに凡例が ' + JSON.stringify(itemNames) + '（比較表は ' + JSON.stringify(staffNames) + '）' });
            } else if (!shownNames && JSON.stringify(itemColors) !== JSON.stringify(ticks)) {
              out.push({ type: 'staff-res-legend', text: '凡例の色 ' + JSON.stringify(itemColors) + ' が棒の下の目印 ' + JSON.stringify(ticks) + ' と違う' });
            } else if (shownNames && items.length) {
              out.push({ type: 'staff-res-legend', text: '棒の下に名前があるのに凡例も出ている' });
            }
          }
          // 4) page-level horizontal overflow: a phone page must never scroll
          //    sideways. Wide tables/charts are allowed BEHIND an
          //    overflow-x:auto scroll container; anything else poking past the
          //    viewport's right edge is the 「横スクロール」bug. Name the widest
          //    offending leaf so the failure is actionable.
          var docW = document.documentElement.clientWidth;
          if (document.documentElement.scrollWidth > docW + 1) {
            function inScrollX(el) {
              for (var p = el.parentElement; p && p !== document.body; p = p.parentElement) {
                var ox = getComputedStyle(p).overflowX;
                if ((ox === 'auto' || ox === 'scroll') && p.scrollWidth > p.clientWidth + 2) return true;
              }
              return false;
            }
            var all = document.body.querySelectorAll('*'), culprits = [];
            for (var o = 0; o < all.length; o++) {
              var e2 = all[o];
              if (!e2.offsetParent) continue;
              var r2 = e2.getBoundingClientRect();
              if (r2.right > docW + 1 && !inScrollX(e2)) {
                var sel = (e2.id ? '#' + e2.id : (typeof e2.className === 'string' && e2.className.trim()
                  ? '.' + e2.className.trim().split(/\s+/).slice(0, 2).join('.') : e2.tagName.toLowerCase()));
                culprits.push({ w: Math.round(r2.right), sel: sel });
              }
            }
            culprits.sort(function (a, b) { return b.w - a.w; });
            var seenC = {};
            culprits.slice(0, 30).forEach(function (c) {
              if (seenC[c.sel]) return; seenC[c.sel] = 1;
              out.push({ type: 'h-overflow', text: c.sel + ' →' + c.w + 'px / vw' + docW });
            });
            if (!culprits.length) out.push({ type: 'h-overflow', text: 'page ' + document.documentElement.scrollWidth + 'px / vw' + docW });
          }
          // 4b) ボタン・チップがカードの右端からはみ出していない（ページ全体は横に
          //     スクロールしなくても、長いラベルのボタンがカードの外へ突き出す）。
          //     横スクロールする行（.seg-scroll・.table-wrap）の中は対象外。
          var pills = document.querySelectorAll('.card .pill, .card button, .hc .pill, .chip');
          for (var q = 0; q < pills.length; q++) {
            var pe = pills[q];
            if (!pe.offsetParent) continue;
            var inX = false;
            for (var pp = pe.parentElement; pp && !pp.classList.contains('card') && !pp.classList.contains('hc'); pp = pp.parentElement) {
              var oxs = getComputedStyle(pp).overflowX; if (oxs === 'auto' || oxs === 'scroll') { inX = true; break; }
            }
            if (inX) continue;
            var cardEl = pe.closest('.card, .hc');
            if (!cardEl) continue;
            var cr = cardEl.getBoundingClientRect(), pr = pe.getBoundingClientRect();
            if (pr.right > cr.right + 1 || pr.left < cr.left - 1) out.push({ type: 'out-of-card', text: (pe.id ? '#' + pe.id : txt(pe).slice(0, 20)) + ' ' + Math.round(pr.left) + '..' + Math.round(pr.right) + ' / card ' + Math.round(cr.left) + '..' + Math.round(cr.right) });
          }
          // 5) スタッフ比較表は横スクロールさせず画面内に必ず収める設計。.table-wrap は
          //    overflow-x:auto なので #4 の全体検査では拾えないため個別に確認する。
          //    ただし .many（4人以上のとき、または3人以下でも名前や金額が長くて入りきらないときに
          //    app.js の fitVs が付ける。2人でも付く）は表を横にスクロールさせる設計なので、代わりに
          //    左の項目名の列が固定（position: sticky）されていることを確認する。
          var vt = document.querySelector('.vs-table');
          if (vt && vt.offsetParent) {
            var vw = vt.closest('.table-wrap');
            if (vt.classList.contains('many')) {
              var fc = vt.querySelector('tbody td:first-child');
              if (vw && vt.scrollWidth > vw.clientWidth + 2 && fc && getComputedStyle(fc).position !== 'sticky') {
                out.push({ type: 'vs-table-first-col-not-sticky', text: vt.scrollWidth + 'px > wrap ' + vw.clientWidth + 'px' });
              }
            } else if (vw && vt.scrollWidth > vw.clientWidth + 2) {
              out.push({ type: 'vs-table-overflow', text: vt.scrollWidth + 'px > wrap ' + vw.clientWidth + 'px' });
            }
          }
          return out;
        });
        // 6) 説明ポップオーバー（?）: このタブの ? を順に開き、(a) <b> などのタグが
        //    文字として見えていない、(b) 画面の中に収まっている（下にはみ出すと
        //    スクロールで閉じてしまい末尾が読めない）ことを確認する。
        const icoCount = await page.evaluate(function () { return document.querySelectorAll('.help-ico').length; });
        for (let hi = 0; hi < icoCount; hi++) {
          const res = await page.evaluate(function (idx) {
            var btn = document.querySelectorAll('.help-ico')[idx];
            if (!btn || !btn.offsetParent) return null;
            btn.scrollIntoView({ block: 'center' });
            btn.click();
            var pop = document.querySelector('.help-pop.show');
            var head = String(btn.dataset.help || '').slice(0, 24);
            if (!pop) return { type: 'help-pop-missing', text: head };
            var r = pop.getBoundingClientRect(), t = pop.textContent || '';
            var out = null;
            if (/<\/?(b|br|code|i)>/.test(t)) out = { type: 'help-literal-tag', text: head };
            else if (r.top < 0 || r.bottom > window.innerHeight + 1 || r.left < 0 || r.right > window.innerWidth + 1) {
              out = { type: 'help-pop-offscreen', text: Math.round(r.top) + '..' + Math.round(r.bottom) + 'px / vh' + window.innerHeight + ' ' + head };
            }
            btn.click();   // 閉じる
            return out;
          }, hi);
          if (res) found.push(res);
        }
        // dedupe identical findings within a tab so one bad column doesn't
        // produce 120 rows of noise
        var seen = {};
        found.forEach(function (f) {
          var key = f.type + '|' + f.text;
          if (seen[key]) return; seen[key] = 1;
          failures.push({ width: width, tab: label, type: f.type, text: f.text });
        });
      }
    }
    errors.forEach(function (e) { failures.push({ width: width, tab: '(page)', type: 'console-error', text: e.slice(0, 120) }); });
    await page.close();
  }

  // 7) スタッフ比較表の横スクロールの位置。3人以下で入りきらない表は fitVs が .many（横スクロール）にするが、
  //    以前は測り直すたびに .many をいったん外していたため、右端までスクロールして3人目を見ていても
  //    (1) 高さだけのリサイズ（スマホのツールバーが縮むなど）、(2) 幅の変わらない resize、(3) OS のライト→ダーク
  //    切り替え（描き直し）のたびに先頭近くへ戻っていた。どれでも位置が変わらない（±1px）こと、(1)(2) では測り直さない
  //    （.many を付け外ししない）こと、(4) 幅が少し変わっても（.many のまま）位置を保つ（新しい幅で行ける右端まで）こと、
  //    入りきる幅（横向きの 667px）にすると .many が外れ、戻すとまた付くことを確かめる。4人（最初から .many）は対照。
  for (const vc of [{ csv: 'three', name: '3人', fits: true }, { csv: 'four', name: '4人（対照）', fits: false }]) for (const width of [375, 320]) {
    const tag = 'スタッフ比較の横スクロール（' + vc.name + '・実機に近い字幅）';
    const page = await browser.newPage({ viewport: { width: width, height: 640 } });
    await page.addInitScript(function () {
      try { localStorage.setItem('kate-me', 'momo'); localStorage.setItem('kate-sheet-url', 'https://docs.google.com/spreadsheets/d/AUDIT6/edit#gid=0'); } catch (e) {}
    });
    await page.route('**/index.html', async function (route) {
      const resp = await route.fetch();
      const body = (await resp.text()).replace('</head>', "<style>*, *::before, *::after { font-family: 'Inter', 'IPAGothic', sans-serif !important; }</style></head>");
      await route.fulfill({ response: resp, body: body });
    });
    await page.route('https://docs.google.com/**', function (route) { return route.fulfill({ status: 200, contentType: 'text/csv; charset=utf-8', body: CSV[vc.csv] }); });
    await page.route('**/data/owner-lock.json', function (route) { return route.fulfill({ status: 404, body: '' }); });
    await page.route('**/data/shared-link.json', function (route) { return route.fulfill({ status: 404, body: '' }); });
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
    const errors = [];
    page.on('pageerror', function (e) { errors.push(String(e.message)); });
    await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForFunction(function () { var a = document.querySelector('#asof'); return a && /最終読込/.test(a.textContent); }, {}, { timeout: 8000 }).catch(function () {});
    await page.evaluate(function () {
      var el = Array.prototype.slice.call(document.querySelectorAll('a, button')).find(function (a) { return a.textContent.trim() === 'スタッフ' && a.offsetParent !== null; });
      if (el) el.click();
    });
    await page.waitForTimeout(300);
    await page.evaluate(function () { var b = document.querySelector('.view.active .subnav .segmented button[data-k="__compare"]'); if (b && !b.classList.contains('active')) b.click(); });
    await page.waitForTimeout(400);
    const state = function () {
      return page.evaluate(function () {
        var w = document.getElementById('vsWrap'), t = w && w.querySelector('table');
        return t ? { many: t.classList.contains('many'), sl: Math.round(w.scrollLeft), max: w.scrollWidth - w.clientWidth, theme: document.documentElement.getAttribute('data-theme') } : null;
      });
    };
    const fail = function (type, text) { failures.push({ width: width, tab: tag, type: type, text: text }); };
    const s0 = await state();
    if (!s0 || !s0.many || s0.max < 20) {
      fail('vs-scroll-setup', '横スクロールの形になっていない: ' + JSON.stringify(s0));
    } else {
      await page.evaluate(function () {
        var w = document.getElementById('vsWrap'); w.scrollLeft = w.scrollWidth;
        // 表の class の付け外しを数える（高さだけのリサイズ・幅の変わらない resize では測り直さない）
        window.__vsClassChanges = 0;
        new MutationObserver(function (ms) { window.__vsClassChanges += ms.length; }).observe(w.querySelector('table'), { attributes: true, attributeFilter: ['class'] });
      });
      await page.waitForTimeout(150);
      const start = (await state()).sl;
      const steps = [
        ['高さだけのリサイズ（' + width + '×640 → ' + width + '×700）', function () { return page.setViewportSize({ width: width, height: 700 }); }],
        ['幅の変わらない resize', function () { return page.evaluate(function () { window.dispatchEvent(new Event('resize')); }); }],
        ['ライト→ダークの切り替え', function () { return page.emulateMedia({ colorScheme: 'dark' }); }]
      ];
      for (let si = 0; si < steps.length; si++) {
        await steps[si][1]();
        await page.waitForTimeout(600);
        const s = await state();
        if (!s || Math.abs(s.sl - start) > 1) fail('vs-scroll-lost', steps[si][0] + ': ' + start + 'px → ' + (s ? s.sl + 'px' : '表が無い'));
        if (si === 1) {
          const n = await page.evaluate(function () { return window.__vsClassChanges; });
          if (n) fail('vs-remeasured', '幅が同じなのに表を測り直した（class の変更 ' + n + '回）');
        }
      }
      const sd = await state();
      if (!sd || sd.theme !== 'dark') fail('vs-scroll-setup', 'ダークに切り替わっていない: ' + JSON.stringify(sd));
      // (4) 幅が少し広がる（.many のまま）: 右端まで見ていたなら、新しい幅でも右端（行ける範囲まで）に残る
      await page.setViewportSize({ width: width + 15, height: 700 });
      await page.waitForTimeout(600);
      const s4 = await state();
      if (!s4 || !s4.many || Math.abs(s4.sl - Math.min(start, s4.max)) > 1) fail('vs-scroll-lost', '幅 ' + width + ' → ' + (width + 15) + 'px: ' + start + 'px → ' + JSON.stringify(s4));
      // 幅を変える（横向き 667px では 3人の表は入りきる → .many を外す。戻すとまた付ける。4人はずっと .many）
      const manyIs = function (want) {
        return page.waitForFunction(function (w) { var t = document.querySelector('#vsWrap table'); return t && t.classList.contains('many') === w; }, want, { timeout: 3000 }).catch(function () {});
      };
      await page.setViewportSize({ width: 667, height: 375 });
      await page.waitForTimeout(600);
      await manyIs(!vc.fits);
      const wide = await state();
      if (!wide || wide.many === vc.fits) fail('vs-many-toggle', '667px で .many が ' + (wide && wide.many) + '（' + (vc.fits ? '外れる' : '付いたまま') + 'はず）');
      await page.setViewportSize({ width: width, height: 700 });
      await page.waitForTimeout(600);
      await manyIs(true);
      const back = await state();
      if (!back || !back.many) fail('vs-many-toggle', width + 'px に戻して .many が ' + (back && back.many) + '（付くはず）');
    }
    errors.forEach(function (e) { fail('console-error', e.slice(0, 120)); });
    await page.close();
  }
  await browser.close();
  server.close();

  if (failures.length) {
    console.log('\n\x1b[1mUI AUDIT\x1b[0m');
    failures.forEach(function (f) {
      console.log('  \x1b[31mFAIL\x1b[0m  [' + f.width + 'px ' + f.tab + '] ' + f.type + ': ' + JSON.stringify(f.text));
    });
    console.log('\n\x1b[1mUI AUDIT SUMMARY\x1b[0m  \x1b[31m' + failures.length + ' fail\x1b[0m');
    process.exit(1);
  }
  console.log('\n\x1b[1mUI AUDIT SUMMARY\x1b[0m  \x1b[32mPASS\x1b[0m (' + SCENARIOS.map(function (x) { return x.name + ' ' + x.widths.length + ' widths'; }).join(' + ') + ' × ' + TABS.length + ' tabs and their sub-sections: no vertical text, no clipped cells, no clipped chart labels, no overlapping chart labels (the latest month kept), a staff key under 月ごとの予約数 whenever the names under the bars are hidden, no horizontal page scroll, nothing sticking out of its card, help popovers on-screen without literal tags, no console errors; the staff compare table keeps its sideways scroll on resize and light/dark (3 and 4 staff at 375/320))');
  process.exit(0);
})().catch(function (e) { console.error('UI AUDIT: unexpected error', e); server.close(); process.exit(1); });
