/* グラフ部品（assets/js/charts.js）のテスト。ブラウザは使わず、最小限の偽の DOM で動かす。
 *  1. y軸の目盛り: データの最大 1〜1e10（89,300〜111,600 は1円刻み）のすべてで、目盛りの文字が
 *     目盛りの値に正確に戻る（125,000 は「13万」ではなく「12.5万」、1.25億・12.5億も）。「k」は使わない。
 *     drawYAxis（描く文字）と axisPad（左の余白）が同じ書式を使う。棒の上の数値の fmtCompact は変えない。
 *  2. 棒の上の数値: グラフ1枚につき「全部出す（全部同じ大きさ・縮めるのは 80% まで）」か
 *     「全部出さない」のどちらか。背の高い棒の数字だけ消える、ということが無い。
 *     幅を広げると文字は小さくならない。1枚のグラフで「万」と「7,500」を混ぜない。
 *  3. 目標リング: 丸い端まで含めた弧がちょうど 12時〜f·360°（0<f<1）。100% 以上は閉じた輪。
 *     予約込みの薄い弧も同じ。アニメーションは見えない状態から始まり、同じ形で終わる。
 *  4. ヒートマップ: 数字の色は、マスの実際の色（色を不透明度で背景に重ねた色）に対して
 *     4.5:1 以上（styles.css のライト・ダーク、どの色相・どの背景でも）。
 *  5. 横軸の名前の間引き（14ヶ月の月・ヒートマップの時間）: 入りきらない幅では k 個おきに残し、
 *     一番新しい月（最後の項目）は必ず残り、残った名前どうしは重ならない。入りきる幅では全部出す。
 *     折れ線（lineArea）も棒グラフと同じ。日ごとの累計グラフの xTicks（渡した位置）はそのまま。
 *  6. スタッフ別の予約数（かたまりの棒）の下のスタッフ名: 隣の名前と重なるなら全部出さず、
 *     代わりに凡例（subLegend）を出す。重ならないなら全部出す（凡例なし）。
 * 文字の幅は「数字・英字 0.62em・カンマ/小数点 0.3em・万/億・かな・漢字 1em」の決まった値で測る
 * （ブラウザのフォントに依らない）。実際の画面での確認は ui-audit.js と手元の計測で行う。
 * Run: node tests/charts.test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? '  \x1b[32mok\x1b[0m    ' : '  \x1b[31mFAIL\x1b[0m  ') + label + (ok || detail == null ? '' : '  ' + detail));
}
function eq(label, got, want) { const ok = JSON.stringify(got) === JSON.stringify(want); check(label, ok, 'got=' + JSON.stringify(got) + '  want=' + JSON.stringify(want)); }
function h(t) { console.log('\n\x1b[1m' + t + '\x1b[0m'); }

// ---------------------------------------------------------------------------
// テーマの色（styles.css の :root と :root[data-theme="dark"] から読む）
// ---------------------------------------------------------------------------
function readThemes() {
  const css = fs.readFileSync(path.join(ROOT, 'assets', 'css', 'styles.css'), 'utf8');
  function block(sel) {
    const i = css.indexOf(sel + ' {'); if (i < 0) return '';
    const open = css.indexOf('{', i), close = css.indexOf('}', open);
    return css.slice(open + 1, close);
  }
  function decls(txt) { const o = {}; const re = /(--[\w-]+)\s*:\s*([^;]+);/g; let m; while ((m = re.exec(txt))) o[m[1]] = m[2].trim(); return o; }
  function resolve(map) {
    const out = {};
    function val(v, depth) { return depth > 8 ? v : v.replace(/var\((--[\w-]+)\)/g, function (_, n) { return val(map[n] || '', depth + 1); }); }
    Object.keys(map).forEach(function (k) { out[k] = val(map[k], 0); });
    return out;
  }
  const light = decls(block(':root')), dark = Object.assign({}, light, decls(block(':root[data-theme="dark"]')));
  const themes = { light: resolve(light), dark: resolve(dark) };
  const need = ['--seq-5', '--surface-1', '--text-primary'];
  const ok = ['light', 'dark'].every(function (t) { return need.every(function (k) { return /^#|^rgb/.test(themes[t][k] || ''); }); });
  if (ok) return themes;
  console.log('  （styles.css から色を読めなかったため、既定の色で検査します）');
  return {
    light: { '--seq-5': '#0a56b5', '--surface-1': '#ffffff', '--text-primary': '#000000', '--text-muted': '#6c6c70', '--series-1': '#007aff' },
    dark: { '--seq-5': '#8cc2ff', '--surface-1': '#1c1c1e', '--text-primary': '#ffffff', '--text-muted': '#ebebf5', '--series-1': '#0a84ff' }
  };
}
const THEMES = readThemes();
let tokens = THEMES.light;

// ---------------------------------------------------------------------------
// 最小限の偽の DOM
// ---------------------------------------------------------------------------
const ADV = { ',': 0.3, '.': 0.3, '万': 1, '億': 1, '%': 0.85, '-': 0.4 };
// かな・漢字・全角の文字（「月」「時」、スタッフ名、全角スペース）は1文字ぶん（1em）。それ以外は 0.62em。
function advance(ch) { return ADV[ch] != null ? ADV[ch] : (/[　-ヿ㐀-鿿＀-￯]/.test(ch) ? 1 : 0.62); }
function textWidth(s, fontSize) { let w = 0; for (const ch of String(s)) w += advance(ch); return w * fontSize; }
class Node {
  constructor(tag) {
    this.tagName = tag; this.attrs = {}; this.children = []; this.parentNode = null; this.style = {}; this.listeners = {}; this._text = ''; this.className = '';
    const self = this;   // HTML は className、SVG は class 属性
    this.classList = { add: function (c) { self.className = (self.className + ' ' + c).trim(); }, contains: function (c) { return (self.className + ' ' + (self.getAttribute('class') || '')).split(/\s+/).indexOf(c) >= 0; } };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i < 0) throw new Error('removeChild: not a child'); this.children.splice(i, 1); c.parentNode = null; return c; }
  set innerHTML(v) { this.children.forEach(function (c) { c.parentNode = null; }); this.children = []; this._text = ''; }
  get textContent() { return this._text + this.children.map(function (c) { return c.textContent; }).join(''); }
  set textContent(v) { this.children = []; this._text = String(v); }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  dispatch(t) { (this.listeners[t] || []).slice().forEach(function (f) { f({ type: t }); }); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
}
class SvgText extends Node {
  getComputedTextLength() { return textWidth(this.textContent, parseFloat(this.getAttribute('font-size'))); }
}
let rafQueue = [];
global.document = {
  documentElement: new Node('html'),
  body: new Node('body'),
  createElementNS: function (ns, tag) { return tag === 'text' ? new SvgText(tag) : new Node(tag); },
  createElement: function (tag) { return new Node(tag); },
  createTextNode: function (t) { const n = new Node('#text'); n._text = String(t); return n; },
  elementFromPoint: function () { return null; }
};
global.getComputedStyle = function () { return { getPropertyValue: function (n) { return tokens[n] || ''; } }; };
global.requestAnimationFrame = function (f) { rafQueue.push(f); return rafQueue.length; };
function runRaf() { const q = rafQueue; rafQueue = []; q.forEach(function (f) { f(16); }); }

require(path.join(ROOT, 'assets', 'js', 'charts.js'));
const C = globalThis.KATE.charts;
C.setInstant(true);   // アニメーション無しで描く（リングのアニメーションの検査だけ切り替える）

function walk(n, fn) { fn(n); n.children.forEach(function (c) { walk(c, fn); }); }
function find(n, pred) { const out = []; walk(n, function (x) { if (pred(x)) out.push(x); }); return out; }
function box(width) { const b = new Node('div'); b.clientWidth = width; return b; }

// WCAG 2 のコントラスト比（charts.js とは別に書く）
function hexRgb(s) {
  s = String(s).trim();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (m) { let x = m[1]; if (x.length === 3) x = x.replace(/./g, '$&$&'); return [0, 2, 4].map(function (i) { return parseInt(x.slice(i, i + 2), 16); }); }
  m = /^rgba?\(([^)]*)\)$/i.exec(s);
  if (m) return m[1].split(/[\s,\/]+/).filter(Boolean).slice(0, 3).map(Number);
  throw new Error('unknown colour ' + s);
}
function lum(c) { const v = c.map(function (x) { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }
function ratio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

// ===========================================================================
h('■ y軸の目盛り（データの最大 1〜1e10 を密に走査）');
// 目盛りの文字を数に戻す（小数は文字のまま桁をずらして、丸め誤差なしで戻す）
function parseTick(s) {
  const m = /^([\d,]+)(?:\.(\d+))?(万|億)?$/.exec(s);
  if (!m) return NaN;
  if (m[1].indexOf(',') >= 0 && !/^\d{1,3}(,\d{3})+$/.test(m[1])) return NaN;   // 桁区切りの位置
  const frac = m[2] || '', exp = m[3] === '億' ? 8 : (m[3] === '万' ? 4 : 0);
  const digits = BigInt(m[1].replace(/,/g, '') + frac), shift = exp - frac.length;
  return shift >= 0 ? Number(digits * (10n ** BigInt(shift))) : Number(digits) / Math.pow(10, -shift);
}
{
  const maxima = [];
  for (let v = 1; v <= 1e10; v *= 1.001) maxima.push(v);                    // 小数を含むデータ
  for (let v = 1; v <= 1e10; v = Math.ceil(v * 1.001)) maxima.push(v);      // 整数（円・件）のデータ
  for (let v = 89300; v <= 111600; v++) maxima.push(v);                     // 軸の最大が 125,000 になる帯（1円刻み）
  [1e4, 99999, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 89286, 111607, 892857, 1116071, 89285714, 111607142, 892857142, 1116071428].forEach(function (v) { maxima.push(v); });
  // 目盛りの文字は軸（niceScale の結果）と書式だけで決まるので、同じ軸は1回だけ調べる
  // （1つずつ全部書くと toLocaleString が遅く 10 秒近くかかる）。
  const seen = {};
  let ticks = 0, bad = [], scalesChecked = 0;
  maxima.forEach(function (v) {
    const ints = Number.isInteger(v) ? [true, false] : [false];
    ints.forEach(function (integer) {
      const s = C._scale.niceScale(v, null, integer);
      [undefined, C.fmt.compact].forEach(function (fmt, fi) {
        const key = JSON.stringify(s) + '|' + fi;
        if (seen[key]) return; seen[key] = 1; scalesChecked++;
        const f = C._scale.axisFmt(s, fmt);
        const big = s.max >= 1e5;
        C._scale.tickValues(s).forEach(function (t) {
          ticks++;
          const lab = f(t);
          let why = null;
          if (/k/i.test(lab)) why = '「k」を使っている';
          else if (parseTick(lab) !== t) why = '値に戻らない（' + parseTick(lab) + '）';
          else if (/\.\d*0(万|億)?$/.test(lab)) why = '末尾に余分な0';
          else if (big && t !== 0 && !/(万|億)$/.test(lab)) why = '10万以上の軸に桁区切りが混ざる';
          else if (!big && /(万|億)/.test(lab)) why = '10万未満の軸に万が混ざる';
          if (why && bad.length < 8) bad.push('max=' + v + ' tick=' + t + ' → "' + lab + '" ' + why);
        });
      });
    });
  });
  check('データの最大 ' + maxima.length.toLocaleString() + ' 通り（軸 ' + scalesChecked + ' 種類・目盛り ' + ticks.toLocaleString() + ' 個）: すべての目盛りの文字が値に正確に戻る・「k」なし・書式は軸ごとに1つ',
    bad.length === 0, bad.join(' / '));
}
{
  const lab = function (v) { const s = C._scale.niceScale(v, null, true); return C._scale.tickValues(s).map(C._scale.axisFmt(s, C.fmt.compact)); };
  eq('最大 93,000 → 0〜12.5万（以前は最後が「13万」）', lab(93000), ['0', '2.5万', '5万', '7.5万', '10万', '12.5万']);
  eq('最大 111,600 → 同じく 12.5万', lab(111600), ['0', '2.5万', '5万', '7.5万', '10万', '12.5万']);
  eq('最大 1億 → 1.25億（以前は「1.3億」）', lab(1e8), ['0', '2500万', '5000万', '7500万', '1億', '1.25億']);
  eq('最大 10億 → 12.5億（以前は「13億」）', lab(1e9), ['0', '2.5億', '5億', '7.5億', '10億', '12.5億']);
  eq('切りのいい値はそのまま（125万・100万）', lab(1.1e6), ['0', '25万', '50万', '75万', '100万', '125万']);
  eq('10万未満の軸は桁区切り（7,500 の軸）', lab(7500), ['0', '2,000', '4,000', '6,000', '8,000', '10,000']);
  const s = C._scale.niceScale(1.1, null, false);
  eq('小数のデータ（最大 1.1）は 0.25 刻みを丸めない', C._scale.tickValues(s).map(C._scale.axisFmt(s)), ['0', '0.25', '0.5', '0.75', '1', '1.25']);
  const pctFmt = function (v) { return v.toFixed(0) + '%'; };
  check('% など呼び出し側の書式はそのまま使う', C._scale.axisFmt({ max: 100, step: 25 }, pctFmt) === pctFmt);
  eq('棒の上の数値の fmtCompact は変えない（10万以上は整数の万）', [125000, 1058000, 93000, 7500, 1.25e8].map(C.fmt.compact), ['13万', '106万', '9.3万', '7,500', '1.3億']);
}
{
  // 実際に描いた軸: 目盛りの文字（drawYAxis）と左の余白（axisPad）が同じ書式
  function axisLabels(svg) { return find(svg, function (n) { return n.tagName === 'text' && n.getAttribute('text-anchor') === 'end' && n.getAttribute('font-variant-numeric') === 'tabular-nums'; }); }
  const b = box(400);
  C.columns(b, { groups: ['3月', '4月'], series: [{ name: '店販', values: [93000, 6000] }], valueFmt: function (v) { return '¥' + v; }, totalFmt: C.fmt.compact, yFmt: C.fmt.compact, height: 220 });
  const labs = axisLabels(b.children[0]);
  eq('棒グラフの軸に描かれた文字', labs.map(function (n) { return n.textContent; }), ['0', '2.5万', '5万', '7.5万', '10万', '12.5万']);
  const padL = Math.max(34, Math.round(Math.max.apply(null, labs.map(function (n) { return n.textContent.length; })) * 12 * 0.62) + 14);
  check('左の余白は描いた文字（12.5万）の長さで決まる（axisPad と drawYAxis が同じ書式）', labs.every(function (n) { return +n.getAttribute('x') === padL - 8; }), 'x=' + labs.map(function (n) { return n.getAttribute('x'); }).join(','));
  const b2 = box(400);
  C.lineArea(b2, { xLabels: ['1日', '2日'], series: [{ name: '累計', values: [50000, 110000] }], yFmt: C.fmt.compact, valueFmt: String, height: 170 });
  eq('折れ線グラフの軸も同じ', axisLabels(b2.children[0]).map(function (n) { return n.textContent; }), ['0', '2.5万', '5万', '7.5万', '10万', '12.5万']);
}

// ===========================================================================
h('■ 棒の上の数値（グラフ1枚につき「全部」か「なし」）');
const yen = function (v) { return '¥' + Math.round(v).toLocaleString('ja-JP'); };
function eligible(kind, opts) {
  if (kind === 'clusters') {
    const n = opts.groups.length * opts.clusterSize; let c = 0;
    for (let i = 0; i < n; i++) if (opts.series.reduce(function (a, s) { return a + Math.max(0, s.values[i] || 0); }, 0) > 0) c++;
    return c;
  }
  let c = 0;
  opts.groups.forEach(function (_, gi) {
    if (opts.stacked) { if (opts.series.reduce(function (a, s) { return a + Math.max(0, s.values[gi] || 0); }, 0) > 0) c++; }
    else opts.series.forEach(function (s) { if (Math.max(0, s.values[gi] || 0) > 0) c++; });
  });
  return c;
}
function renderLabels(kind, width, opts) {
  const b = box(width);
  (kind === 'clusters' ? C.columnClusters : C.columns)(b, opts);
  const svg = b.children[0];
  const labs = find(svg, function (n) { return n.tagName === 'text' && n.classList.contains('kate-vlabel'); }).map(function (n) {
    const font = parseFloat(n.getAttribute('font-size'));
    return { text: n.textContent, font: font, natural: textWidth(n.textContent, font), squeezedTo: n.getAttribute('textLength') == null ? null : parseFloat(n.getAttribute('textLength')) };
  });
  return { svg: svg, labs: labs, state: svg.getAttribute('data-value-labels'), font: labs.length ? labs[0].font : 0 };
}
// どの幅でも成り立つこと。破ったら理由を返す。
function invariantProblem(kind, opts, r) {
  const n = eligible(kind, opts);
  if (r.labs.length !== 0 && r.labs.length !== n) return '一部の棒だけに数字（' + r.labs.length + '/' + n + '）';
  if (r.labs.some(function (l) { return l.font !== r.labs[0].font; })) return '文字の大きさがそろっていない';
  if (r.labs.length && (r.font < 10 || r.font > 12)) return '文字の大きさが範囲外（' + r.font + 'px）';
  if (r.labs.some(function (l) { return l.squeezedTo != null && l.squeezedTo < l.natural * 0.8 - 1e-9; })) return '80% を超えて縮めている';
  const man = r.labs.some(function (l) { return /万|億/.test(l.text); }), comma = r.labs.some(function (l) { return /^\d{1,3}(,\d{3})+$/.test(l.text); });
  if (man && comma) return '万と桁区切りが混ざる（' + r.labs.map(function (l) { return l.text; }).join(' ') + '）';
  if (r.labs.length && r.state !== 'full' && r.state !== 'reduced') return 'data-value-labels が ' + r.state;
  if (!r.labs.length && n && r.state !== 'none' && r.state !== null) return 'data-value-labels が ' + r.state;
  if (r.state === 'reduced' && !(r.labs[0].font < (kind !== 'clusters' && (opts.stacked || opts.series.length === 1) ? 12 : 10.5))) return 'reduced なのに小さくなっていない';
  return null;
}
// レビューで見つかった4つの場面（スマホ〜PCの実際の幅）と、同じデータを 220〜1400px で走査
const MONTHS7 = ['2月', '3月', '4月', '5月', '6月', '7月', '8月'];
const scenarios = [
  { name: '(a) スタッフ比較・店販（2人の横並び・30,000 と 6,000）', kind: 'columns', width: 600,
    opts: { groups: MONTHS7, series: [{ name: 'aoi', values: [0, 0, 0, 0, 3000, 10000, 0] }, { name: 'momo', values: [0, 30000, 6000, 0, 7000, 0, 0] }], valueFmt: yen, totalFmt: C.fmt.compact, yFmt: C.fmt.compact } },
  { name: '(b) momo の店販（1本・30,000 が一番高い）', kind: 'columns', width: 326,
    opts: { groups: MONTHS7, series: [{ name: '店販売上', values: [0, 30000, 6000, 0, 7000, 0, 0] }], valueFmt: yen, totalFmt: C.fmt.compact, yFmt: C.fmt.compact } },
  { name: '(c) 月ごとの売上（積み上げ・12ヶ月・106万など）', kind: 'columns', width: 326,
    opts: { groups: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'], stacked: true,
      series: [{ name: '実績', values: [92, 101, 82, 115, 64, 30, 54, 49, 60, 106, 70, 0].map(function (x) { return x * 1e4; }) },
        { name: '予約', values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 17, 28].map(function (x) { return x * 1e4; }) }],
      valueFmt: yen, totalFmt: C.fmt.compact, yFmt: C.fmt.compact } },
  { name: '(d) スタッフ別の予約数（3人のかたまり・8〜46件）', kind: 'clusters', width: 326,
    opts: { groups: MONTHS7, clusterSize: 3, subLabels: [], series: [
      { name: '新規', color: '#000', values: [8, 12, 0, 20, 21, 5, 18, 22, 3, 25, 23, 6, 24, 22, 4, 21, 20, 8, 9, 10, 2] },
      { name: '2回目以上', color: '#000', values: [32, 32, 8, 20, 21, 3, 26, 23, 5, 18, 22, 2, 17, 21, 4, 20, 22, 0, 3, 2, 0] }],
      valueFmt: function (v) { return v + '件'; }, hideLegend: true } },
  { name: '(e) 月ごとの LTV（1本・9,254〜10,710）', kind: 'columns', width: 300,
    opts: { groups: ['2月', '3月', '4月', '5月', '6月', '7月'], series: [{ name: 'LTV', values: [9254, 9398, 10710, 10040, 6117, 8509] }], valueFmt: yen, totalFmt: C.fmt.compact, yFmt: C.fmt.compact } }
];
const statesSeen = {};
scenarios.forEach(function (sc) {
  const r = renderLabels(sc.kind, sc.width, sc.opts);
  const p = invariantProblem(sc.kind, sc.opts, r);
  check(sc.name + ' @' + sc.width + 'px: ' + (r.labs.length ? r.labs.length + '本すべてに ' + r.font + 'px（' + r.state + '）' : '数字なし（' + r.state + '）'), !p, p);
  let prevFont = -1, problem = null, states = [];
  for (let w = 220; w <= 1400 && !problem; w += 10) {
    const rr = renderLabels(sc.kind, w, sc.opts);
    problem = invariantProblem(sc.kind, sc.opts, rr);
    if (!problem && rr.font < prevFont) problem = '幅 ' + w + 'px で文字が小さくなった（' + prevFont + ' → ' + rr.font + 'px）';
    if (problem) problem = '@' + w + 'px: ' + problem;
    prevFont = rr.font;
    if (states.indexOf(rr.state) < 0) states.push(rr.state);
    statesSeen[rr.state] = 1;
  }
  check('  同じデータを 220〜1400px で: 一部だけ・大きさ違い・80%超の圧縮なし、幅を広げても文字は小さくならない（' + states.join(' → ') + '）', !problem, problem);
});
check('走査の中で「そのまま（full）」「小さくする（reduced）」「出さない（none）」のすべてが起きる', statesSeen.full && statesSeen.reduced && statesSeen.none, JSON.stringify(Object.keys(statesSeen)));
{
  const r = renderLabels('columns', 1200, { groups: ['a', 'b', 'c'], series: [{ name: 'x', values: [450000, 8000, 300] }], valueFmt: yen, totalFmt: C.fmt.compact, yFmt: C.fmt.compact });
  eq('万のグラフでは1万未満の棒も万で書く（「8,000」と混ぜない）', r.labs.map(function (l) { return l.text; }), ['45万', '0.8万', '0.03万']);
  const r2 = renderLabels('columns', 1200, { groups: ['a', 'b', 'c'], series: [{ name: 'x', values: [30000, 6000, 7000] }], valueFmt: yen, totalFmt: C.fmt.compact, yFmt: C.fmt.compact });
  eq('10万未満のグラフは桁区切りのまま', r2.labs.map(function (l) { return l.text; }), ['30,000', '6,000', '7,000']);
  const r3 = renderLabels('columns', 1200, { groups: ['a', 'b'], series: [{ name: 'x', values: [12, 5] }], valueFmt: function (v) { return v + '件'; } });
  eq('件数は単位を外して数字だけ', r3.labs.map(function (l) { return l.text; }), ['12', '5']);
}

// ===========================================================================
h('■ 単系列の棒は帯の中央（項目名の真上）・値の無い項目の「—」と 0 の棒（opts.nullLabel）');
{
  const pctF = function (v) { return v.toFixed(0) + '%'; }, H = 250;
  const DOW = ['月', '火', '水', '木', '金', '土', '日'];
  function cols(width, opts) {
    const b = box(width);
    C.columns(b, Object.assign({ height: H, valueFmt: pctF, yFmt: pctF, yMax: 100 }, opts));
    const svg = b.children[0];
    const pick = function (pred) { return find(svg, pred); };
    return {
      svg: svg,
      axis: pick(function (n) { return n.tagName === 'text' && n.getAttribute('y') === String(H - 10); }),   // 横軸の項目名（帯の中央）
      bars: pick(function (n) { return n.tagName === 'rect' && n.getAttribute('fill') !== 'transparent'; }),
      hits: pick(function (n) { return n.tagName === 'rect' && n.getAttribute('fill') === 'transparent'; }),   // 透明の触れる範囲
      vlabels: pick(function (n) { return n.tagName === 'text' && n.classList.contains('kate-vlabel'); }),
      marks: pick(function (n) { return n.tagName === 'text' && n.classList.contains('kate-nlabel'); })
    };
  }
  // 1) 単系列の棒・数値の中心と項目名の差（220〜1400px・7項目と3項目）。広い画面では棒の太さが上限（26px）で
  //    止まるが、それでも差は 0（以前は帯の 72% の幅の左端から置いたため、1150px の 7項目で約40px 左にずれた）
  let worst = 0, where = '', checked = 0, expected = 0;
  for (let w = 220; w <= 1400; w += 10) {
    [{ groups: DOW, values: [33, 61, 45, 57, 60, 45, 52] }, { groups: ['5月', '6月', '7月'], values: [70, 20, 30] }].forEach(function (d) {
      const r = cols(w, { groups: d.groups, series: [{ name: 'x', values: d.values }] });
      expected += d.groups.length; checked += Math.min(r.bars.length, r.axis.length);
      if (r.bars.length !== d.groups.length || r.axis.length !== d.groups.length) { worst = Infinity; where = w + 'px: 棒 ' + r.bars.length + '本・項目名 ' + r.axis.length + '個'; return; }
      r.bars.forEach(function (b, i) {
        const off = +b.getAttribute('x') + +b.getAttribute('width') / 2 - +r.axis[i].getAttribute('x');
        const offL = r.vlabels[i] ? +r.vlabels[i].getAttribute('x') - +r.axis[i].getAttribute('x') : 0;   // 数値を出さない幅では棒だけ
        [off, offL].forEach(function (o) { if (Math.abs(o) > Math.abs(worst)) { worst = o; where = w + 'px ' + d.groups[i] + ' ' + o.toFixed(2) + 'px'; } });
      });
    });
  }
  check('単系列の棒と数値は、どの幅（220〜1400px）でも項目名の真上（棒 ' + checked + '本・最大のずれ ' + Math.abs(worst).toFixed(2) + 'px）', checked === expected && Math.abs(worst) < 1e-6, where);
  // 2) 値の無い項目（null）と 0 の項目（nullLabel を渡したグラフ＝曜日別の次回予約率）
  const V = [33, null, 0, 57, null, 45, 52];
  [358, 1150].forEach(function (w) {
    const r = cols(w, { groups: DOW, series: [{ name: '次回予約率', values: V }], nullLabel: '—', nullTips: [null, '再来待ち', null, null, '件数不足（3件）', null, null] });
    const ax = function (d) { return +r.axis[DOW.indexOf(d)].getAttribute('x'); };
    eq(w + 'px: 「—」は火・金の2つで、項目名の真上', r.marks.map(function (m) { return [m.textContent, +m.getAttribute('x') - ax(['火', '金'][r.marks.indexOf(m)])]; }), [['—', 0], ['—', 0]]);
    eq(w + 'px: 数値は 0 の水にも「0%」を付ける（値の無い火・金には付けない）', r.vlabels.map(function (l) { return l.textContent; }), ['33%', '0%', '57%', '45%', '52%']);
    // 触れる範囲: 火・金の「—」と水の「0%」の3つ。印のまわりだけ（幅は帯まで・最大44px、高さ44px＝下端の34px上〜10px下）。
    // 以前は「—」の列の高さいっぱい（192px）で、その列に指を置いて縦になぞってもページがスクロールしなかった
    const plotBottom = H - 32;
    const boxes = r.hits.map(function (hr) {
      const x = +hr.getAttribute('x'), wd = +hr.getAttribute('width'), y = +hr.getAttribute('y'), ht = +hr.getAttribute('height');
      return [Math.round((x + wd / 2) * 1e6) / 1e6, wd <= 44, y, y + ht, typeof hr.__showTip === 'function'];
    });
    eq(w + 'px: 触れる範囲は「—」と「0%」のまわりだけ（中心＝項目名・幅44px以下・下端の34px上〜10px下・吹き出しあり）', boxes,
      ['火', '水', '金'].map(function (d) { return [Math.round(ax(d) * 1e6) / 1e6, true, plotBottom - 34, plotBottom + 10, true]; }));
    const idx = function (n) { return r.svg.children.indexOf(n); };
    check(w + 'px: 触れる範囲（3つ）は数値の文字（0%）より上に重ねる（文字の上でも吹き出しが出る）',
      r.hits.length === 3 && r.vlabels.length > 0 && r.hits.every(function (hr) { return r.vlabels.every(function (l) { return idx(hr) > idx(l); }); }), 'hits=' + r.hits.length);
  });
  // 4) 複数系列の横並び（スタッフ別の月の売上など）: どの幅でも棒の太さは正（0.5px 以上）、かたまりの中心は項目名の真上。
  //    以前は狭い画面に月×スタッフが多いと太さが負になって棒が描かれず（6人×25ヶ月の 320px など）、
  //    広い画面では太さが上限で止まるぶん、かたまりが項目名より左にずれていた（2人×3ヶ月の 1150px で約29px）
  {
    let worstNeg = Infinity, negWhere = '', worstOff = 0, offWhere = '';
    [[2, 3], [2, 37], [3, 7], [6, 14], [6, 25]].forEach(function (d) {
      const nS = d[0], nG = d[1];
      const groups = Array.from({ length: nG }, function (_, i) { return (i + 1) + '月'; });
      const series = Array.from({ length: nS }, function (_, si) { return { name: 'S' + si, values: groups.map(function (_, gi) { return 10 + ((gi * 7 + si * 13) % 50); }) }; });
      for (let w = 220; w <= 1400; w += 20) {
        const r = cols(w, { groups: groups, series: series });
        r.bars.forEach(function (b) { const bw = +b.getAttribute('width'); if (bw < worstNeg) { worstNeg = bw; negWhere = nS + '系列×' + nG + '項目 ' + w + 'px'; } });
        // 項目名は間引かれることがあるので、名前（「N月」）から何番目の項目かを読む
        r.axis.forEach(function (a) {
          const gi = groups.indexOf(a.textContent), mine = r.bars.slice(gi * nS, gi * nS + nS);
          const left = +mine[0].getAttribute('x'), right = +mine[nS - 1].getAttribute('x') + +mine[nS - 1].getAttribute('width');
          const off = (left + right) / 2 - +a.getAttribute('x');
          if (Math.abs(off) > Math.abs(worstOff)) { worstOff = off; offWhere = nS + '系列×' + nG + '項目 ' + w + 'px ' + off.toFixed(2) + 'px'; }
        });
      }
    });
    check('複数系列の棒の太さは、どの幅でも 0.5px 以上（最も細い ' + worstNeg.toFixed(2) + 'px・' + negWhere + '）', worstNeg >= 0.5 - 1e-9, negWhere);
    check('複数系列の棒のかたまりは項目名の真上（最大のずれ ' + Math.abs(worstOff).toFixed(2) + 'px）', Math.abs(worstOff) < 1e-6, offWhere);
  }
  // 3) nullLabel を渡さないグラフ（稼働率など）は従来どおり: null も 0 も高さ0の棒で、数値・「—」・触れる範囲なし
  const plain = cols(358, { groups: DOW, series: [{ name: '稼働率', values: V }] });
  eq('nullLabel なし: 棒7本（null・0 は高さ0）・数値は 0 より大きい4本だけ・「—」も触れる範囲も無い',
    [plain.bars.length, plain.bars.filter(function (b) { return +b.getAttribute('height') === 0; }).length, plain.vlabels.map(function (l) { return l.textContent; }), plain.marks.length, plain.hits.length],
    [7, 3, ['33%', '57%', '45%', '52%'], 0, 0]);
}

// ===========================================================================
h('■ 目標リング（丸い端まで含めた弧の長さ）');
function ringArcs(opts) {
  const b = box(0);
  C.ring(b, opts);
  const circles = find(b, function (n) { return n.tagName === 'circle'; });
  return { track: circles[0], arcs: circles.slice(1) };
}
// 弧の見えている範囲（12時から時計回りの角度）。丸い端は太さの半分だけ線の外へ出る。
function visibleSpan(c, size, sw) {
  const r = (size - sw) / 2, deg = 180 / Math.PI;
  const rot = parseFloat(/rotate\(([-\d.e]+)/.exec(c.getAttribute('transform'))[1]);
  const da = c.getAttribute('stroke-dasharray');
  if (da == null) return { closed: true };
  const len = parseFloat(da.split(/[ ,]+/)[0]), off = parseFloat(c.getAttribute('stroke-dashoffset') || '0');
  const start = rot + 90 - (sw / 2) / r * deg;
  const end = rot + 90 + (len - off + sw / 2) / r * deg;
  return { closed: false, start: start, end: end, len: len };
}
[{ size: 100, stroke: 13 }, { size: 104, stroke: 10 }].forEach(function (g) {
  const bad = [];
  [0.06, 0.1, 0.25, 0.5, 0.75, 0.9, 0.93, 0.95, 0.96, 0.97, 0.98, 0.99, 0.995, 0.999].forEach(function (f) {
    const sp = visibleSpan(ringArcs({ value: f, size: g.size, stroke: g.stroke, color: '#34c759' }).arcs[0], g.size, g.stroke);
    if (sp.closed || Math.abs(sp.start) > 1e-9 || Math.abs(sp.end - f * 360) > 1e-9) bad.push(f + ': ' + JSON.stringify(sp));
  });
  check('大きさ' + g.size + '・太さ' + g.stroke + ': 6%〜99.9% の弧は丸い端まで含めてちょうど 12時〜f·360°（95〜99.9% でも輪は閉じない）', bad.length === 0, bad.join(' / '));
});
{
  const a1 = ringArcs({ value: 1, size: 100, color: '#34c759' }).arcs[0], a2 = ringArcs({ value: 1.2, size: 100, color: '#34c759' }).arcs[0];
  check('100% と 120% は継ぎ目のない閉じた輪（線の区切りなし）', a1.getAttribute('stroke-dasharray') == null && a2.getAttribute('stroke-dasharray') == null && a1.getAttribute('stroke-width') === '13');
  const tiny = visibleSpan(ringArcs({ value: 0.01, size: 100, color: '#34c759' }).arcs[0], 100, 13);
  check('ごく小さい値（1%）は 12時から始まる点（長さ0の線＋丸い端）', !tiny.closed && Math.abs(tiny.start) < 1e-9 && tiny.len <= 0.01 + 1e-12, JSON.stringify(tiny));
  const zero = ringArcs({ value: 0, size: 100, color: '#34c759' }).arcs[0];
  check('0% は弧を描かない', zero.getAttribute('stroke-width') === '0');
  const ex = ringArcs({ value: 0.5, extra: 0.97, size: 100, color: '#34c759' });
  const faded = ex.arcs.filter(function (c) { return c.getAttribute('stroke-opacity') === '0.38'; })[0];
  const sp = visibleSpan(faded, 100, 13), spv = visibleSpan(ex.arcs[1], 100, 13);
  check('予約込み 97% の薄い弧も 12時〜349.2° で閉じない（実績 50% は 180°）', Math.abs(sp.start) < 1e-9 && Math.abs(sp.end - 349.2) < 1e-9 && Math.abs(spv.end - 180) < 1e-9, JSON.stringify([sp, spv]));
  const exFull = ringArcs({ value: 0.5, extra: 1.05, size: 100, color: '#34c759' });
  check('予約込みが 100% 以上なら薄い弧は閉じた輪', exFull.arcs[0].getAttribute('stroke-dasharray') == null);
}
{
  C.setInstant(false);
  rafQueue = [];
  const a = ringArcs({ value: 0.97, size: 100, color: '#34c759' }).arcs[0];
  const len = parseFloat(a.getAttribute('stroke-dasharray'));
  const hidden = parseFloat(a.getAttribute('stroke-dashoffset')) === len;
  runRaf();
  const sp = visibleSpan(a, 100, 13);
  check('アニメーション: 見えない状態（dashoffset＝線の長さ）から始まり、97% の形（349.2°）で終わる', hidden && a.style.transition && Math.abs(sp.end - 349.2) < 1e-9, JSON.stringify(sp));
  rafQueue = [];
  const full = ringArcs({ value: 1.1, size: 100, color: '#34c759' }).arcs[0];
  const startOff = parseFloat(full.getAttribute('stroke-dashoffset'));
  runRaf();
  const endOff = full.getAttribute('stroke-dashoffset');
  full.dispatch('transitionend');
  check('アニメーション: 満タンは一周伸びたあと線の区切りを外して閉じた輪になる', startOff > 270 && endOff === '0' && full.getAttribute('stroke-dasharray') == null, 'start=' + startOff + ' end=' + endOff);
  C.setInstant(true);
}

// ===========================================================================
h('■ ヒートマップの数字の色（WCAG 4.5:1 以上）');
function heatCells(theme, hue, matrix) {
  tokens = theme;
  const b = box(390);
  C.heatmap(b, { matrix: matrix, rowLabels: matrix.map(function (_, i) { return 'r' + i; }), colLabels: matrix[0].map(function (_, i) { return 'c' + i; }), hue: hue, unit: '件' });
  const svg = b.children[0], kids = svg.children, out = [];
  for (let i = 0; i < kids.length; i++) {
    const t = kids[i];
    if (t.tagName !== 'text' || !/^\d+$/.test(t.textContent)) continue;
    let r = null; for (let j = i - 1; j >= 0; j--) if (kids[j].tagName === 'rect') { r = kids[j]; break; }
    const a = parseFloat(r.getAttribute('fill-opacity')), base = hexRgb(r.getAttribute('fill')), surf = hexRgb(theme['--surface-1']);
    const cellRgb = [0, 1, 2].map(function (k) { return base[k] * a + surf[k] * (1 - a); });
    out.push({ v: +t.textContent, fill: t.getAttribute('fill'), ratio: ratio(hexRgb(t.getAttribute('fill')), cellRgb) });
  }
  return out;
}
// 濃さ 1/84〜84/84 のすべてのマス
const ALL = []; for (let r = 0; r < 7; r++) { const row = []; for (let c = 0; c < 12; c++) row.push(r * 12 + c + 1); ALL.push(row); }
['light', 'dark'].forEach(function (name) {
  const th = THEMES[name];
  const cells = heatCells(th, th['--seq-5'], ALL);
  const worst = cells.reduce(function (m, c) { return c.ratio < m.ratio ? c : m; }, { ratio: 99 });
  check(name + '（styles.css の --seq-5 ' + th['--seq-5'] + ' / 地 ' + th['--surface-1'] + '）: 84段階すべての濃さで数字が 4.5:1 以上（最小 ' + worst.ratio.toFixed(2) + '）', cells.length === 84 && worst.ratio >= 4.5, JSON.stringify(worst));
  const light1 = cells.filter(function (c) { return c.v === 1; })[0];
  check(name + ': 薄いマスはふだんの文字色（--text-primary）', light1.fill === th['--text-primary'], light1.fill);
});
{
  const hues = ['#0a56b5', '#8cc2ff', '#007aff', '#ff2d55', '#34c759', '#ff9500', '#af52de', '#ffcc00', '#777777', '#000000', '#ffffff', '#30b0c7', 'rgb(162, 132, 94)'];
  const surfaces = [THEMES.light, THEMES.dark, Object.assign({}, THEMES.light, { '--surface-1': '#f2f2f7' }), Object.assign({}, THEMES.dark, { '--surface-1': '#000000' })];
  let worst = 99, where = '', n = 0;
  surfaces.forEach(function (th) {
    hues.forEach(function (hue) {
      heatCells(th, hue, ALL).forEach(function (c) { n++; if (c.ratio < worst) { worst = c.ratio; where = hue + ' on ' + th['--surface-1'] + ' v=' + c.v + ' text=' + c.fill; } });
    });
  });
  check('どの色相・どの地でも（' + hues.length + '色 × ' + surfaces.length + '地 × 84マス = ' + n + '）数字が 4.5:1 以上（最小 ' + worst.toFixed(2) + '）', worst >= 4.5, where);
  tokens = THEMES.light;
}
{
  const P = C._color;
  eq('色の読み取り（#rgb・#rrggbb・rgb()・rgba()）', [P.parse('#0a56b5'), P.parse('#fff'), P.parse('rgb(10, 86, 181)'), P.parse('rgba(255, 0, 0, 0.5)')],
    [[10, 86, 181, 1], [255, 255, 255, 1], [10, 86, 181, 1], [255, 0, 0, 0.5]]);
  check('読めない色は null（ふだんの文字色のまま描く）', P.parse('var(--x)') === null && P.parse('') === null);
  check('白と黒のコントラスト比は 21:1', Math.abs(P.contrast([255, 255, 255], [0, 0, 0]) - 21) < 1e-9);
}

// ===========================================================================
h('■ 横軸の名前の間引き（14ヶ月の月・ヒートマップの時間）');
// 2025年7月〜2026年8月の14ヶ月（ui-audit の「14ヶ月」の場面と同じ並び。7月・8月は2回ある）
const M14 = ['7月', '8月', '9月', '10月', '11月', '12月', '1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月'];
const HOURS12 = ['9時', '10時', '11時', '12時', '13時', '14時', '15時', '16時', '17時', '18時', '19時', '20時'];
// 文字の左右の端（x・text-anchor と、見積もった幅から）
function extentOf(t) {
  const w = textWidth(t.textContent, parseFloat(t.getAttribute('font-size'))), x = +t.getAttribute('x'), a = t.getAttribute('text-anchor');
  return a === 'start' ? [x, x + w] : (a === 'end' ? [x - w, x] : [x - w / 2, x + w / 2]);
}
function byX(a, b) { return +a.getAttribute('x') - +b.getAttribute('x'); }
// 横軸の名前（labels のどれかと同じ文字。棒の上の数値は除く）を左から順に
function axisNodes(svg, labels) {
  return find(svg, function (n) { return n.tagName === 'text' && labels.indexOf(n.textContent) >= 0 && !n.classList.contains('kate-vlabel'); }).sort(byX);
}
// 隣どうしで 0.5px を超えて重なる組
function overlapPairs(nodes) {
  const out = [];
  for (let i = 1; i < nodes.length; i++) {
    const a = extentOf(nodes[i - 1]), b = extentOf(nodes[i]);
    if (a[1] - b[0] > 0.5) out.push(nodes[i - 1].textContent + '|' + nodes[i].textContent + ' ' + (a[1] - b[0]).toFixed(1) + 'px');
  }
  return out;
}
// 同じ14ヶ月を折れ線・積み上げの棒・かたまりの棒に描き、残った名前が何番目の項目か（x の位置から）を返す。
// 左の余白は 40px に固定（padL）。右の余白は charts.js の既定（折れ線 18px・棒 14px）。
function drawAxis(kind, w, labels) {
  const n = labels.length, b = box(w);
  let first, step;
  if (kind === 'line') {
    C.lineArea(b, { xLabels: labels, area: false, padL: 40, height: 230, valueFmt: yen,
      series: [{ name: '客単価', values: labels.map(function (_, i) { return 5000 + i * 100; }) }] });
    step = (w - 40 - 18) / (n - 1); first = 40;
  } else if (kind === 'columns') {
    C.columns(b, { groups: labels, stacked: true, padL: 40, height: 260, valueFmt: yen, totalFmt: C.fmt.compact, yFmt: C.fmt.compact,
      series: [{ name: '実績', values: labels.map(function () { return 900000; }) }, { name: '予約', values: labels.map(function (_, i) { return i === n - 1 ? 300000 : 0; }) }] });
    step = (w - 40 - 14) / n; first = 40 + step / 2;
  } else {
    C.columnClusters(b, { groups: labels, clusterSize: 2, padL: 40, height: 250, hideLegend: true, valueFmt: function (v) { return v + '件'; },
      series: [{ name: '新規', color: '#000', values: labels.map(function () { return [10, 12]; }).reduce(function (a, x) { return a.concat(x); }, []) }] });
    step = (w - 40 - 14) / n; first = 40 + step / 2;
  }
  const svg = b.children[0], nodes = axisNodes(svg, labels);
  const idx = nodes.map(function (t) { return Math.round((+t.getAttribute('x') - first) / step); });
  const onGrid = nodes.every(function (t, j) { return Math.abs(+t.getAttribute('x') - (first + step * idx[j])) < 1e-6; });
  return { svg: svg, nodes: nodes, idx: idx, onGrid: onGrid, step: step };
}
// どの幅でも成り立つこと（間引き）。破ったら理由を返す。widest は一番長い名前の見積もりの幅。
function thinProblem(r, n, widest, lastLabel) {
  const idx = r.idx;
  if (!r.onGrid) return '名前の位置が項目の位置からずれている';
  if (!idx.length || idx[idx.length - 1] !== n - 1) return '最後の項目（' + lastLabel + '）の名前が無い（' + r.nodes.map(function (t) { return t.textContent; }).join(' ') + '）';
  const k = idx.length > 1 ? idx[1] - idx[0] : n;
  for (let j = 1; j < idx.length; j++) if (idx[j] - idx[j - 1] !== k) return '間隔がそろっていない（' + idx.join(',') + '）';
  if (idx[0] - k >= 0) return '左にもう1つ置けるのに消している（' + idx.join(',') + '）';
  const ov = overlapPairs(r.nodes);
  if (ov.length) return '名前が重なる: ' + ov.join(' / ');
  if (widest + 4 <= r.step && idx.length !== n) return '全部入るのに間引いている（' + idx.length + '/' + n + '）';
  if (r.svg.getAttribute('data-x-last') !== lastLabel) return 'data-x-last が ' + r.svg.getAttribute('data-x-last');
  return null;
}
// 手で求めた例（幅 300px）: 「10月」は数字2つ（0.62em × 2）＋「月」（1em）= 2.24em × 12px = 26.9px で一番長い。
//   折れ線: 点の間隔 = (300 − 40 − 18) ÷ 13 = 18.6px。26.9 + 4 = 30.9 > 18.6 なので k = ceil(30.9 ÷ 18.6) = 2。
//   棒・かたまり: 帯の幅 = (300 − 40 − 14) ÷ 14 = 17.6px。k = ceil(30.9 ÷ 17.6) = 2。
//   最後（13番目の 8月）から2つおき: 13・11・9・7・5・3・1番目 → 8月 10月 12月 2月 4月 6月 8月。
//   （以前の折れ線の「1つおき＋最後」は 12番目の 7月と 13番目の 8月が 18.6px の間隔で隣り合い、
//     19.4px の名前どうしが重なっていた）
const THIN300 = ['8月', '10月', '12月', '2月', '4月', '6月', '8月'];
[['line', '折れ線（lineArea）'], ['columns', '積み上げの棒（columns）'], ['clusters', 'かたまりの棒（columnClusters）']].forEach(function (kc) {
  const r = drawAxis(kc[0], 300, M14);
  eq(kc[1] + ' 300px・14ヶ月: 最後の8月から2つおきに残す', r.nodes.map(function (t) { return t.textContent; }), THIN300);
  const wide = drawAxis(kc[0], 1000, M14);
  // 幅 1000px: 折れ線 (1000 − 58) ÷ 13 = 72.5px、棒 (1000 − 54) ÷ 14 = 67.6px の間隔に 26.9 + 4 = 30.9px が入る → 14個すべて
  eq(kc[1] + ' 1000px・14ヶ月: 入りきるので14個すべて', wide.nodes.map(function (t) { return t.textContent; }), M14);
  let problem = null; const counts = {};
  for (let w = 240; w <= 1400 && !problem; w += 10) {
    const rr = drawAxis(kc[0], w, M14);
    problem = thinProblem(rr, M14.length, textWidth('10月', 12), '8月');
    if (problem) problem = '@' + w + 'px: ' + problem;
    counts[rr.nodes.length] = 1;
  }
  check('  同じ14ヶ月を 240〜1400px で: 最後の8月は必ず残り、間隔はそろい、名前は重ならず、入る幅では全部出す（残る数 ' + Object.keys(counts).sort(function (a, b) { return a - b; }).join('・') + '）',
    !problem && Object.keys(counts).length >= 3, problem || JSON.stringify(Object.keys(counts)));
});
{
  // 日ごとの累計グラフ（xTicks を渡す）は間引かない: 31日を 260px に描いても 1日・10日・20日・31日の4つ
  const b = box(260), days = [];
  for (let d = 1; d <= 31; d++) days.push(d + '日');
  C.lineArea(b, { xLabels: days, xTicks: [0, 9, 19, 30], area: false, height: 170, valueFmt: yen, yFmt: C.fmt.compact,
    series: [{ name: '今月（実績）', values: days.map(function (_, i) { return i * 10000; }) }] });
  const t = axisNodes(b.children[0], days);
  eq('日ごとの累計（xTicks を渡したとき）は渡した位置にだけ置き、間引かない', t.map(function (x) { return x.textContent + ':' + x.getAttribute('text-anchor'); }), ['1日:start', '10日:middle', '20日:middle', '31日:end']);
}
// ヒートマップの列（9時〜20時）。マスの幅 cell = min(64, (幅 − 44) ÷ 12)、列 c の中心 = 40 + cell × (c + 0.5)
function heatCols(w) {
  tokens = THEMES.light;
  const b = box(w), matrix = [];
  for (let r = 0; r < 7; r++) matrix.push(HOURS12.map(function (_, c) { return (r + c) % 9; }));
  C.heatmap(b, { matrix: matrix, rowLabels: ['月', '火', '水', '木', '金', '土', '日'], colLabels: HOURS12, hue: '#0a56b5', unit: '件' });
  const svg = b.children[0], nodes = axisNodes(svg, HOURS12), cell = Math.min(64, (w - 44) / 12);
  const idx = nodes.map(function (t) { return Math.round((+t.getAttribute('x') - 40 - cell / 2) / cell); });
  const onGrid = nodes.every(function (t, j) { return Math.abs(+t.getAttribute('x') - (40 + cell * (idx[j] + 0.5))) < 1e-6; });
  return { svg: svg, nodes: nodes, idx: idx, onGrid: onGrid, step: cell, font: cell < 30 ? 10.5 : 12 };
}
{
  // 手で求めた例: 320px のスマホの「時間帯 × 曜日」は幅 256px（実測）。cell = (256 − 44) ÷ 12 = 17.7px（30px 未満なので
  // 見出しは 10.5px）。「10時」〜「20時」= 2.24em × 10.5px = 23.5px、23.5 + 4 = 27.5 > 17.7 → k = ceil(27.5 ÷ 17.7) = 2。
  // 最後（11番目の 20時）から2つおき: 11・9・7・5・3・1番目 → 10時 12時 14時 16時 18時 20時
  // （以前は12個すべて出して「9時10時11時」と重なっていた）
  const r = heatCols(256);
  eq('ヒートマップ 256px（320px のスマホ）: 列の見出しは 20時から2つおき', r.nodes.map(function (t) { return t.textContent; }), ['10時', '12時', '14時', '16時', '18時', '20時']);
  // 幅 400px: cell = (400 − 44) ÷ 12 = 29.7px、23.5 + 4 = 27.5 ≤ 29.7 → 12個すべて
  eq('ヒートマップ 400px: 入りきるので12個すべて', heatCols(400).nodes.map(function (t) { return t.textContent; }), HOURS12);
  let problem = null; const counts = {};
  for (let w = 200; w <= 1400 && !problem; w += 10) {
    const rr = heatCols(w);
    problem = thinProblem(rr, 12, textWidth('10時', rr.font), '20時');
    if (problem) problem = '@' + w + 'px: ' + problem;
    counts[rr.nodes.length] = 1;
  }
  check('  ヒートマップを 200〜1400px で: 20時は必ず残り、間隔はそろい、見出しは重ならず、入る幅では全部出す（残る数 ' + Object.keys(counts).sort(function (a, b) { return a - b; }).join('・') + '）',
    !problem && Object.keys(counts).length >= 2, problem || JSON.stringify(Object.keys(counts)));
  tokens = THEMES.light;
}

// ===========================================================================
h('■ スタッフ別の予約数（かたまりの棒）の下のスタッフ名');
const MONTHS7B = ['2月', '3月', '4月', '5月', '6月', '7月', '8月'];
const NAMES6 = ['aoi', '山本あやの', 'Kobayashi', '高橋ゆきの', 'momo', '佐藤　美咲'];
// スタッフ別の予約数（app.js の cStaffRes と同じ形: 月ごとに人数ぶんの棒、棒の下に名前と色の目印、凡例は subLegend）
function drawNames(w, names) {
  const b = box(w), subLabels = [], subColors = [];
  const color = function (i) { return ['#ff9500', '#5856d6', '#af52de', '#30b0c7', '#007aff', '#ff2d55'][i % 6]; };
  MONTHS7B.forEach(function () { names.forEach(function (nm, i) { subLabels.push(nm); subColors.push(color(i)); }); });
  C.columnClusters(b, { groups: MONTHS7B, clusterSize: names.length, subLabels: subLabels, subColors: subColors, padL: 40, height: 250, hideLegend: true,
    subLegend: names.map(function (nm, i) { return { label: nm, color: color(i) }; }), valueFmt: function (v) { return v + '件'; },
    series: [{ name: '新規', color: '#000', values: subLabels.map(function (_, i) { return 5 + (i % 7); }) }] });
  const svg = b.children[0];
  const nameNodes = find(svg, function (n) { return n.tagName === 'text' && names.indexOf(n.textContent) >= 0; }).sort(byX);
  const legends = b.children.filter(function (c) { return c.className === 'kate-legend'; });
  return { names: nameNodes, months: axisNodes(svg, MONTHS7B), bars: subLabels.length,
    legend: legends.length === 1 ? legends[0].children.map(function (it) { return it.textContent; }) : (legends.length ? 'legends:' + legends.length : null) };
}
{
  // 手で求めた例: 幅 1084px（1280px の画面の「月ごとの予約数」）・7ヶ月・6人。かたまりの幅 = (1084 − 40 − 14) ÷ 7 = 147.1px、
  // 1本あたり 147.1 ÷ 6 = 24.5px（24px 以上なので、以前は名前を出していた）。棒の太さ = (147.1 × 0.72 − 4 × 5) ÷ 6 = 14.3px、
  // 隣の名前の中心の間隔 = 14.3 + 4 = 18.3px。「aoi」= 0.62em × 3 × 10.5px = 19.5px と「山本あやの」= 1em × 5 × 10.5px = 52.5px は
  // (19.5 + 52.5) ÷ 2 + 2 = 38.0px 要るので重なる → 名前は1つも出さず、凡例に6人（この並び）、月の名前はふだんの高さ（250 − 12 = 238）。
  const r = drawNames(1084, NAMES6);
  check('6人・1084px: 重なるので棒の下の名前は1つも出さない（以前は42個を重ねて出していた）', r.names.length === 0, r.names.length + '個: ' + overlapPairs(r.names).slice(0, 3).join(' / '));
  eq('6人・1084px: 代わりに凡例で6人の名前を出す', r.legend, NAMES6);
  eq('6人・1084px: 月の名前はふだんの高さ（y = 238）', r.months.map(function (t) { return t.getAttribute('y'); }), MONTHS7B.map(function () { return '238'; }));
  // 幅 600px・2人: かたまりの幅 = (600 − 54) ÷ 7 = 78px、1本あたり 39px。棒の太さ = min(22, (78 × 0.72 − 4) ÷ 2 = 26.1) = 22px、
  // 名前の中心の間隔 = 22 + 4 = 26px。「aoi」19.5px と「momo」= 0.62em × 4 × 10.5px = 26.0px は (19.5 + 26.0) ÷ 2 + 2 = 24.8px ≤ 26px
  // （次のかたまりの aoi までは 78 − 26 = 52px）→ 名前14個をすべて出し、凡例なし、月の名前は名前の上（250 − 26 = 224）。
  const r2 = drawNames(600, ['aoi', 'momo']);
  eq('aoi・momo・600px: 重ならないので名前を14個すべて出す', r2.names.map(function (t) { return t.textContent; }), MONTHS7B.map(function () { return ['aoi', 'momo']; }).reduce(function (a, x) { return a.concat(x); }, []));
  check('aoi・momo・600px: 名前は重ならず、凡例は出さない', overlapPairs(r2.names).length === 0 && r2.legend === null, JSON.stringify({ ov: overlapPairs(r2.names), legend: r2.legend }));
  eq('aoi・momo・600px: 月の名前は名前の上（y = 224）', r2.months.map(function (t) { return t.getAttribute('y'); }), MONTHS7B.map(function () { return '224'; }));
  // 幅 320px・2人: かたまりの幅 = (320 − 54) ÷ 7 = 38px、1本あたり 19px（24px 未満）→ 名前は出さず、凡例に aoi・momo
  // （以前はスマホでは名前も凡例も無く、色の目印だけだった）
  const r3 = drawNames(320, ['aoi', 'momo']);
  check('aoi・momo・320px: 1本あたり 24px 未満なので名前は出さない', r3.names.length === 0, r3.names.length + '個');
  eq('aoi・momo・320px: 代わりに凡例で aoi・momo', r3.legend, ['aoi', 'momo']);
  [[NAMES6, '6人'], [['aoi', 'momo'], 'aoi・momo'], [['佐藤　美咲', '高橋ゆきの'], '佐藤　美咲・高橋ゆきの']].forEach(function (nc) {
    let problem = null; const states = {};
    for (let w = 300; w <= 1600 && !problem; w += 10) {
      const rr = drawNames(w, nc[0]);
      const ys = rr.months.map(function (t) { return t.getAttribute('y'); });
      if (rr.names.length === rr.bars) {
        states.names = 1;
        const ov = overlapPairs(rr.names);
        if (ov.length) problem = '名前が重なる: ' + ov.slice(0, 2).join(' / ');
        else if (rr.legend !== null) problem = '名前を出しているのに凡例もある';
        else if (ys.some(function (y) { return y !== '224'; })) problem = '月の名前の高さ ' + ys.join(',');
      } else if (rr.names.length === 0) {
        states.legend = 1;
        if (JSON.stringify(rr.legend) !== JSON.stringify(nc[0])) problem = '凡例が ' + JSON.stringify(rr.legend);
        else if (ys.some(function (y) { return y !== '238'; })) problem = '月の名前の高さ ' + ys.join(',');
      } else problem = '一部の名前だけ（' + rr.names.length + '/' + rr.bars + '）';
      if (problem) problem = '@' + w + 'px: ' + problem;
    }
    check('  ' + nc[1] + 'を 300〜1600px で: 名前を全部（重ならず・凡例なし）か、名前なし＋凡例のどちらか（' + Object.keys(states).join('・') + '）', !problem, problem);
  });
}
{
  // 1か月ぶんのかたまりは、どの幅でも自分の月の帯の中に収まる（隣の月の棒と重ならない・太さは 0.5px 以上）。
  // 以前は棒を最低6px・隙間4pxで並べたため、スマホでは帯より広くなり、6月の棒が5月の名前の上に描かれていた
  // （スタッフ6人・7ヶ月の 320px で、かたまり 56px に対して帯は約38px）
  let problem = null, worst = '';
  [[6, 7], [4, 7], [3, 13], [2, 25], [2, 14], [6, 25], [7, 7]].forEach(function (d) {
    const nS = d[0], nM = d[1];
    const months = Array.from({ length: nM }, function (_, i) { return (i + 1) + '月'; });
    for (let w = 300; w <= 1600 && !problem; w += 20) {
      const b = box(w), PADL = 40;
      const values = [];
      months.forEach(function (_, ci) { for (let k = 0; k < nS; k++) values.push(3 + ((ci * 5 + k * 3) % 9)); });
      C.columnClusters(b, { groups: months, clusterSize: nS, padL: PADL, height: 250, hideLegend: true, series: [{ name: '新規', color: '#123456', values: values }] });
      const svg = b.children[0];
      const bars = find(svg, function (n) { return n.tagName === 'rect' && n.getAttribute('fill') === '#123456'; });
      const band = (w - PADL - 14) / nM;
      bars.forEach(function (r, bi) {
        if (problem) return;
        const ci = Math.floor(bi / nS), x = +r.getAttribute('x'), bw = +r.getAttribute('width');
        const lo = PADL + band * ci, hi = lo + band;
        if (!(bw >= 0.5 - 1e-9)) problem = nS + '人×' + nM + 'ヶ月 ' + w + 'px: 棒の太さ ' + bw;
        else if (x < lo - 1e-6 || x + bw > hi + 1e-6) problem = nS + '人×' + nM + 'ヶ月 ' + w + 'px: ' + months[ci] + 'の棒が帯の外（' + x.toFixed(1) + '〜' + (x + bw).toFixed(1) + ' / 帯 ' + lo.toFixed(1) + '〜' + hi.toFixed(1) + '）';
      });
      if (!problem && bars.length !== nS * nM) problem = nS + '人×' + nM + 'ヶ月 ' + w + 'px: 棒 ' + bars.length + '本（' + (nS * nM) + '本のはず）';
      worst = nS + '人×' + nM + 'ヶ月';
    }
  });
  check('スタッフ別の予約数: 1か月ぶんの棒は、どの幅（300〜1600px）でも自分の月の帯の中（隣の月と重ならない・太さ 0.5px 以上）', !problem, problem || worst);
}

console.log('\n\x1b[1mSUMMARY\x1b[0m  \x1b[32m' + pass + ' pass\x1b[0m · \x1b[31m' + fail + ' fail\x1b[0m');
process.exit(fail ? 1 : 0);
