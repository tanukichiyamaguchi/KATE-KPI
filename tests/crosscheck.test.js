/* 独立検算（クロスチェック）: 画面に出している主要KPIを、engine.js のコードを
 * 使わずに README の定義だけから書き直した別実装で再計算し、engine.compute() の
 * 出力と1円・1件単位で突き合わせる。税抜（taxRate 0.1）と税込（0）の両方で行う。
 * 片方の実装だけを直して数字が変わった場合、ここで必ず食い違いとして検出される。
 * 項目は2種類に分けて数える（SUMMARY に内訳を出す）:
 *  ・independent（独立検算）… 期待値を生の行から別実装で再計算した項目（eq）
 *  ・consistency（整合性）  … エンジンの出力どうしが一致するかだけを見る項目（consistent）。
 *                             期待値もエンジンの出力なので、独立検算の件数には入れない
 * Run: node tests/crosscheck.test.js */
'use strict';
const path = require('path');
const REPO = path.join(__dirname, '..');
require(path.join(REPO, 'assets/js/sample-data.js'));
const engine = require(path.join(REPO, 'assets/js/engine.js'));
const RAW = globalThis.KATE.SAMPLE_RESERVATIONS;
const AS_OF = '2026-07-03';

// ---- サンプル＋同じ日の2件（README「来店の数え方」の確かめ用）-------------------------------
// 来店は「お客様×日」で数える（同じお客様・同じ日の会計済みはお店全体で1回・金額は合算、スタッフごとの
// 数字では担当したスタッフそれぞれに1回）。サンプルには同じお客様・同じ日の会計済み・これからの予約が無い
// （同じ日に重なるのはキャンセルどうしと、会計済みとキャンセルの組だけ）ため、サンプルの行から決まった規則で
// 選んだお客様に「同じ日のもう1件」を足したデータでも、同じ別実装で突き合わせる。足す行:
//  a) 3月に会計済み1件だけの方（行がその1件だけ）に、別の担当の同じ日の会計（15:00・30分・店販つき）
//  b) 別の日に2回以上来店した方の2回目の日（その来店はクーポンなし・「次回予約」のメニューでない）に、同じ担当の
//     会計（元の会計より後の時刻・30分・「次回予約」のメニュー・クーポンつき）→ まとめた来店は、代表でない予約で
//     当てはまってもクーポン利用・次回予約メニューに数える
//  c) 日付がいちばん早いこれからの予約（受付待ち・基準日より後。今月中で、予約状況の30日にも入る）の日に、別の担当の受付待ち
//  d) 今月（7/1〜7/3）で日付がいちばん早い来店の日に、別の担当の会計
//  e) 先月の同じ時期（6/1〜6/3）で日付がいちばん早い来店の日に、同じ担当の会計
//  f) サンプルにいないお客様が、4/15 に2人の担当で同じ日に2件（初回のクーポンは2人目＝代表でない予約のもの）。
//     5/20 にまた来店し、7/20 に受付待ち → 2人で初回を担当した方が常連になる（育てた常連・月別リピート率は2人とも）
//  （a・b は raw.find＝データで先に出てくる行。サンプルは日付の新しい順に並んでいる）
function withSameDay(raw) {
  const out = raw.slice(), day = r => String(r.date || '').slice(0, 10);
  const byK = new Map();
  raw.forEach(r => { if (!byK.has(r.custKey)) byK.set(r.custKey, []); byK.get(r.custKey).push(r); });
  const other = s => (s === 'aoi' ? 'momo' : 'aoi');
  const blank = { coupon: null, couponCat: null, shohan: null, shohanCat: null, shohanAmount: null, menu: null, menuCat: null };
  const add = (base, o) => out.push(Object.assign({}, base, blank, o));
  const visitDays = k => byK.get(k).filter(r => r.status === '会計済み').map(day).sort();
  const pick = (label, f) => {
    const r = raw.find(f);
    if (!r) throw new Error('同じ日の2件のデータ: ' + label + ' に当てはまる行がサンプルにありません');
    return r;
  };
  // 当てはまる行のうち日付がいちばん早いもの（同じ日付ならデータで先の行）
  const earliest = (label, f) => {
    const c = raw.filter(f);
    if (!c.length) throw new Error('同じ日の2件のデータ: ' + label + ' に当てはまる行がサンプルにありません');
    return c.reduce((m, r) => (day(r) < day(m) ? r : m));
  };
  const a = pick('a', r => r.status === '会計済み' && day(r).startsWith('2026-03') && byK.get(r.custKey).length === 1 && !(r.shohan || r.shohanAmount));
  add(a, { staff: other(a.staff), start: 1500, dur: 30, menu: 'まゆげ', kaikeiTotal: 5500, yoyakuTotal: 5500, payPlanned: 5500, shohan: '美容液', shohanAmount: 1100 });
  const b = pick('b', r => r.status === '会計済み' && new Set(visitDays(r.custKey)).size >= 2 && day(r) === visitDays(r.custKey)[1] &&
    !(r.coupon && String(r.coupon).trim()) && !(r.menu && r.menu.indexOf('次回予約') !== -1));
  add(b, { start: (b.start || 1000) + 100, dur: 30, menu: 'まゆげ（次回予約）', coupon: '同日クーポン', kaikeiTotal: 3300, yoyakuTotal: 3300, payPlanned: 3300 });
  const c = earliest('c', r => r.status === '受付待ち' && day(r) > AS_OF);
  add(c, { staff: other(c.staff), start: (c.start || 1000) + 100, dur: 30, kaikeiTotal: null, yoyakuTotal: 4400, payPlanned: 4400 });
  const d = earliest('d', r => r.status === '会計済み' && day(r) >= '2026-07-01' && day(r) <= '2026-07-03');
  add(d, { staff: other(d.staff), start: (d.start || 1000) + 100, dur: 20, kaikeiTotal: 2200, yoyakuTotal: 2200, payPlanned: 2200 });
  const e = earliest('e', r => r.status === '会計済み' && day(r) >= '2026-06-01' && day(r) <= '2026-06-03');
  add(e, { start: (e.start || 1000) + 200, dur: 20, kaikeiTotal: 2200, yoyakuTotal: 2200, payPlanned: 2200 });
  const nw = { status: '会計済み', date: '2026-04-15', route: '電話', custKey: 'k:ドウジツシンキ', name: '同日 新規', gender: '女性', first: 'はい', end: null, pay: null, usedGift: null, usedPoint: null, shimei: null };
  out.push(Object.assign({}, nw, blank, { staff: 'momo', start: 1000, dur: 90, menu: 'まつげ', kaikeiTotal: 6600, yoyakuTotal: 6600, payPlanned: 6600 }));
  out.push(Object.assign({}, nw, blank, { staff: 'aoi', start: 1130, dur: 30, menu: 'まゆげ', coupon: '同日初回クーポン', kaikeiTotal: 3300, yoyakuTotal: 3300, payPlanned: 3300 }));
  out.push(Object.assign({}, nw, blank, { date: '2026-05-20', first: 'いいえ', staff: 'momo', start: 1000, dur: 90, menu: 'まつげ', kaikeiTotal: 6600, yoyakuTotal: 6600, payPlanned: 6600 }));
  out.push(Object.assign({}, nw, blank, { status: '受付待ち', date: '2026-07-20', first: 'いいえ', staff: 'momo', start: 1000, dur: 90, menu: 'まつげ', kaikeiTotal: null, yoyakuTotal: 6600, payPlanned: 6600 }));
  return out;
}
const SD = withSameDay(RAW);

let fails = 0, passes = 0;
const failList = [];
const kinds = { independent: 0, consistency: 0 };   // 種類ごとの項目数（合格・不合格の合計）
function record(kind, label, got, want, tol) {
  tol = tol == null ? 1e-6 : tol;
  let ok;
  if (got === null || want === null || got === undefined || want === undefined) ok = got === want || (got == null && want == null);
  else if (typeof want === 'number') ok = Math.abs(got - want) <= tol;
  else ok = JSON.stringify(got) === JSON.stringify(want);
  kinds[kind]++;
  if (ok) passes++;
  else { fails++; failList.push((kind === 'consistency' ? '[consistency] ' : '') + label + '  engine=' + JSON.stringify(got) + (kind === 'consistency' ? '  engine(other)=' : '  independent=') + JSON.stringify(want)); }
}
// 独立検算: want は生の行から別実装で再計算した値
function eq(label, got, want, tol) { record('independent', label, got, want, tol); }
// 整合性: want もエンジンの出力（同じ値を別の経路で出しているかの確認）
function consistent(label, got, want, tol) { record('consistency', label, got, want, tol); }

// 中央値（昇順の配列）。空のときは null（間隔が1つも無い＝周期が無い。0 日にしない）
const med = a => a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null;
// README「呼び戻し候補」の別実装。周期超過＝最終来店からの日数が、本人の来店周期の1.5倍を超えている方。
// 本人の来店周期＝別の日の来店どうしの間隔（0日は数えない。お直しは入れない＝cycleGaps）の中央値。自分の間隔が
// 無い方（1回だけ・同じ日の2件だけ・お直しのほかに再来店の無い方）はお店全体の中央値（最低30日）。お店全体でも間隔が1つも無いときは周期が無い（null）ので判定しない
// （30日として判定しない）。visited: [{ key, v: 日付順の来店（.d）, last }]、gaps: お店全体の間隔（昇順）、
// keysWithFuture: これからの予約（受付待ち・基準日より後）があるお客様
// README「来店周期」: 別の日の来店どうしの間隔。お直し（前の来店から10日以内で、会計が0円の来店）は周期に入れず、
// 次の来店までの間隔はお直しの前の来店から測る。v: その方の来店（日付順。.d と .kaikei）。先に各来店がお直しかを
// 決めてから、お直しでない来店どうしの間隔を取る。kaikei の無い来店（下の「別の日の来店なし」のデータ）はお直しにしない
function cycleGaps(v) {
  const dayMs = 86400000;
  // 0円かどうかは、税抜の換算の端数（返金を含む会計の合計など）を許して見る（1円以上の会計は税抜でも 0.9円以上）
  const touchUp = v.map((x, i) => i > 0 && Math.abs(x.kaikei) < 0.5 && Math.round((x.d - v[i - 1].d) / dayMs) <= 10);
  const kept = v.filter((x, i) => !touchUp[i]), gaps = [];
  for (let i = 1; i < kept.length; i++) { const g = Math.round((kept[i].d - kept[i - 1].d) / dayMs); if (g > 0) gaps.push(g); }
  return { gaps, touchUps: touchUp.filter(Boolean).length };
}
function callbacksOf(visited, gaps, asOf, keysWithFuture) {
  const dayMs = 86400000, fallback = gaps.length ? Math.max(med(gaps), 30) : null;
  let callback = 0, overdueBooked = 0;
  const cycle = {};
  visited.forEach(c => {
    const R = Math.round((asOf - c.last) / dayMs);
    const own = cycleGaps(c.v).gaps;
    own.sort((a, b) => a - b);
    const cyc = own.length ? med(own) : fallback;
    const overdue = cyc != null && R > cyc * 1.5;
    cycle[c.key] = cyc;
    if (overdue && !keysWithFuture.has(c.key)) callback++;
    if (overdue && keysWithFuture.has(c.key)) overdueBooked++;
  });
  return { callback, overdueBooked, cycle };
}

function run(TAX, DATA, tag) {
  const tx = v => (v == null ? 0 : (typeof v === 'number' && isFinite(v) ? v : 0)) / (1 + TAX);
  // ---- normalize (independent) ----
  const asOf = new Date(2026, 6, 3);
  const dayMs = 86400000;
  const recs = DATA.filter(r => r.status).map((r, i) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(r.date || '');
    const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
    return {
      i, status: r.status, staff: r.staff || '—', route: r.route || '不明',
      d, ym: d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null,
      key: r.custKey, name: r.name,
      kaikei: tx(r.kaikeiTotal), yoyaku: tx(r.yoyakuTotal), shohanAmt: tx(r.shohanAmount),
      hasRetail: !!(r.shohan && String(r.shohan).trim()) || (r.shohanAmount || 0) > 0,
      start: typeof r.start === 'number' ? r.start : null, dur: typeof r.dur === 'number' ? r.dur : null,
      menu: r.menu, coupon: r.coupon
    };
  });
  const isVis = r => r.status === '会計済み';
  const isWait = r => r.status === '受付待ち';
  const isCan = r => ['サロンキャンセル', 'お客様キャンセル', '無断キャンセル'].includes(r.status);
  const isFut = r => isWait(r) && r.d && r.d > asOf;
  const isEff = r => isVis(r) || isFut(r);
  const HPB = r => r.route === 'HOT PEPPER Beauty';

  // ---- 来店の単位（README「来店の数え方」から書いた別実装）----
  // 会計済みと、これからの予約（受付待ち・基準日より後）は「お客様×日」で1回（金額は合算・時刻はその日の最初の時刻）。
  // スタッフごとの数字は「お客様×日×担当」で1回。日付の無い行は1行ずつ。キャンセル・経路は予約の件数のまま（recs）。
  function unitsOf(list, withStaff, kind) {
    const m = new Map();
    list.forEach(r => {
      const k = r.d ? r.key + '|' + (+r.d) + (withStaff ? '|' + r.staff : '') : 'nodate|' + r.i;
      let u = m.get(k);
      if (!u) {
        u = { kind, key: r.key, d: r.d, ym: r.ym, staff: r.staff, staffs: new Set(), kaikei: 0, yoyaku: 0, shohanAmt: 0,
          hasRetail: false, dur: null, start: null, menus: [], coupons: [], parts: [] };
        m.set(k, u);
      }
      u.kaikei += r.kaikei; u.yoyaku += r.yoyaku; u.shohanAmt += r.shohanAmt;
      u.hasRetail = u.hasRetail || r.hasRetail;
      if (r.dur != null) u.dur = (u.dur || 0) + r.dur;
      if (r.start != null && (u.start == null || r.start < u.start)) u.start = r.start;
      u.staffs.add(r.staff); u.menus.push(r.menu); u.coupons.push(r.coupon); u.parts.push({ start: r.start, i: r.i, coupon: r.coupon });
    });
    return [...m.values()];
  }
  const visRows = recs.filter(isVis), futRows = recs.filter(isFut);
  const vis = unitsOf(visRows, false, 'v'), fut = unitsOf(futRows, false, 'f');     // お店全体の来店・これからの予約
  const svis = unitsOf(visRows, true, 'v'), sfut = unitsOf(futRows, true, 'f');     // スタッフごとの来店・これからの予約

  const E = engine.compute(DATA, { asOf: AS_OF, taxRate: TAX });
  const S = E.store;
  const pre = `[${tag} tax=${TAX}] `;

  // months axis: first month of any dated row .. last effective date
  const months = E.meta.months;   // checked separately below
  const dated = recs.filter(r => r.d);
  const minD = new Date(Math.min(...dated.map(r => r.d)));
  const maxEffD = new Date(Math.max(...recs.filter(r => isEff(r) && r.d).map(r => r.d)));
  const mAxis = [];
  for (let d = new Date(minD.getFullYear(), minD.getMonth(), 1); d <= maxEffD; d.setMonth(d.getMonth() + 1)) mAxis.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  eq(pre + 'months axis', months, mAxis);

  // ---- revenue/counts（来店・これからの予約は「お客様×日」の件数）----
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const revA = sum(vis, r => r.kaikei), revE = sum(fut, r => r.yoyaku);
  eq(pre + 'revenueActual', S.revenueActual, revA, 1e-6);
  eq(pre + 'revenueExpected', S.revenueExpected, revE, 1e-6);
  eq(pre + 'revenueTotal', S.revenueTotal, revA + revE, 1e-6);
  eq(pre + 'actualVisits', S.actualVisits, vis.length);
  eq(pre + 'expectedFuture', S.expectedFuture, fut.length);
  eq(pre + 'effectiveReservations', S.effectiveReservations, vis.length + fut.length);
  eq(pre + 'staleExcluded', S.staleExcluded, recs.filter(r => isWait(r) && r.d && r.d <= asOf).length);
  eq(pre + 'avgSpendActual', S.avgSpendActual, Math.round(revA / vis.length));
  eq(pre + 'avgSpendReservation', S.avgSpendReservation, Math.round((revA + revE) / (vis.length + fut.length)));

  // ---- customers ----
  const byKey = new Map();
  recs.forEach(r => { if (!byKey.has(r.key)) byKey.set(r.key, []); byKey.get(r.key).push(r); });
  // お客様ごとの来店・これからの予約（お客様×日）
  const unitsByKey = new Map();
  [...vis, ...fut].forEach(u => { if (!u.d) return; if (!unitsByKey.has(u.key)) unitsByKey.set(u.key, []); unitsByKey.get(u.key).push(u); });
  const cust = [];
  byKey.forEach((rs, key) => {
    const us = unitsByKey.get(key) || [];
    const v = us.filter(u => u.kind === 'v').sort((a, b) => a.d - b.d);
    const e = us.slice().sort((a, b) => a.d - b.d);
    cust.push({ key, rs, v, e, Fvis: v.length, Fres: e.length, M: sum(v, u => u.kaikei), last: v.length ? v[v.length - 1].d : null });
  });
  const visited = cust.filter(c => c.Fvis > 0);
  const N = visited.length;
  eq(pre + 'customers', S.customers, N);
  const rep = visited.filter(c => c.Fres >= 2).length;
  eq(pre + 'repeatRate(%)', S.repeatRate, Math.round(rep / N * 1000) / 10);
  eq(pre + 'repeatNumer', S.repeatNumer, rep);
  const f2 = visited.filter(c => c.Fvis >= 2), f3 = f2.filter(c => c.Fres >= 3);
  eq(pre + 'fixDenom', S.fixDenom, f2.length); eq(pre + 'fixNumer', S.fixNumer, f3.length);
  eq(pre + 'fixationRate(%)', S.fixationRate, Math.round(f3.length / f2.length * 1000) / 10);
  // next reservation per visit
  const gotNext = r => byKey.get(r.key).some(x => isEff(x) && x.d && x.d > r.d);
  // 来店の順番: その顧客の来店・これからの予約（お客様×日）を日付順に並べた何番目か。1＝新規。
  // スタッフごとの来店（お客様×日×担当）も、同じ日のお店全体の来店と同じ番号（その日より前の来店・予約の数＋1）
  const ordOf = u => 1 + (unitsByKey.get(u.key) || []).filter(x => x.d < u.d).length;
  const nextCnt = vis.filter(r => r.d && gotNext(r)).length;
  eq(pre + 'nextReserveNumer', S.nextReserveNumer, nextCnt);
  eq(pre + 'nextReserveRate(%)', S.nextReserveRate, Math.round(nextCnt / vis.length * 1000) / 10);
  // visit cycle median（README「来店周期」: 別の日の来店どうしの間隔。同じ日の2件目の0日は数えない）
  // お直し（前の来店から10日以内・会計0円）は周期に入れない（cycleGaps）
  const gaps = [];
  visited.forEach(c => gaps.push(...cycleGaps(c.v).gaps));
  gaps.sort((a, b) => a - b);
  eq(pre + 'visitCycleMedianDays', S.visitCycleMedianDays, med(gaps));
  // 来店周期の母数: お直しを除いて別の日に2回以上来店した方（cycleGaps の間隔が1つ以上ある方）の人数（5人未満なら画面は「—」）
  eq(pre + 'visitCycleCustomers', S.visitCycleCustomers, visited.filter(c => cycleGaps(c.v).gaps.length >= 1).length);
  eq(pre + 'visitCycleTouchUps（お直しの回数）', S.visitCycleTouchUps, visited.reduce((n, c) => n + cycleGaps(c.v).touchUps, 0));

  // funnel
  const maxFres = Math.max(...visited.map(c => c.Fres));
  const stages = Math.max(2, Math.min(10, maxFres));
  eq(pre + 'funnel stages', S.funnel.length, stages);
  for (let n = 1; n <= stages; n++) {
    const p = visited.filter(c => c.Fres >= n).length, nx = visited.filter(c => c.Fres >= n + 1).length;
    const f = S.funnel[n - 1];
    eq(pre + `funnel[${n}].people`, f.people, p);
    eq(pre + `funnel[${n}].reach`, f.reach, p / N);
    if (n < stages && p) eq(pre + `funnel[${n}].cont`, f.cont, nx / p);
    else eq(pre + `funnel[${n}].cont(null)`, f.cont, null);
  }
  // LTV
  const reachSum = [1, 2, 3, 4, 5].reduce((s, n) => s + visited.filter(c => c.Fres >= n).length / N, 0);
  eq(pre + 'ltv.current', S.ltv.current, Math.round(revA / N));
  eq(pre + 'ltv.predicted', S.ltv.predicted, Math.round(revA / vis.length * reachSum));
  eq(pre + 'ltv.expectedVisits', S.ltv.expectedVisits, Math.round(reachSum * 100) / 100);

  // cancellation (non-HPB)
  const conf = recs.filter(r => (isVis(r) || isCan(r)) && !HPB(r));
  const cc = { s: 0, c: 0, n: 0 };
  recs.forEach(r => { if (HPB(r)) return; if (r.status === 'サロンキャンセル') cc.s++; if (r.status === 'お客様キャンセル') cc.c++; if (r.status === '無断キャンセル') cc.n++; });
  eq(pre + 'cancel.confirmed', S.cancel.confirmed, conf.length);
  eq(pre + 'cancel.totalRate', S.cancel.totalRate, (cc.s + cc.c + cc.n) / conf.length);
  // 経路別（予約の件数のまま。キャンセル率は HPB も含めて、その経路の予約で数える）
  {
    const byRoute = new Map();
    recs.forEach(r => { if (!byRoute.has(r.route)) byRoute.set(r.route, []); byRoute.get(r.route).push(r); });
    eq(pre + 'route の経路', E.store.route.map(x => x.name).sort(), [...byRoute.keys()].sort());
    E.store.route.forEach(x => {
      const rr = byRoute.get(x.name) || [], cf = rr.filter(r => isVis(r) || isCan(r)).length;
      eq(pre + 'route ' + x.name + ' [有効な予約の行, 行]', [x.eff, x.total], [rr.filter(isEff).length, rr.length]);
      eq(pre + 'route ' + x.name + ' cancel', x.cancel, cf ? rr.filter(isCan).length / cf : 0);
    });
  }

  // monthly
  mAxis.forEach((mo, i) => {
    const v = vis.filter(u => u.ym === mo), f = fut.filter(u => u.ym === mo);
    const m = S.monthly[i];
    const ra = sum(v, r => r.kaikei), re = sum(f, r => r.yoyaku);
    eq(pre + mo + ' revActual', m.revActual, ra, 1e-6);
    eq(pre + mo + ' revExpected', m.revExpected, re, 1e-6);
    eq(pre + mo + ' res', m.res, v.length + f.length);
    eq(pre + mo + ' spend', m.spend, (v.length + f.length) ? Math.round((ra + re) / (v.length + f.length)) : 0);
    eq(pre + mo + ' spendActual', m.spendActual, v.length ? Math.round(ra / v.length) : null);
    const nc = v.filter(r => gotNext(r)).length;
    eq(pre + mo + ' nextRes', m.nextRes, v.length ? nc / v.length : null);
    // キャンセル率は予約の件数（HPB を除く）: キャンセル ÷（会計済み＋キャンセル）の行
    {
      const mr = recs.filter(r => r.ym === mo && !HPB(r)), cf = mr.filter(r => isVis(r) || isCan(r)).length;
      eq(pre + mo + ' cancel（予約の件数）', m.cancel, cf ? mr.filter(isCan).length / cf : null);
    }
    // ordinal mix (by visit order among effective reservations — ordOf)
    const vc = [0, 0, 0, 0, 0], pc = [0, 0, 0, 0, 0];
    v.filter(u => u.d).forEach(u => vc[Math.min(4, ordOf(u))]++);
    f.filter(u => u.d).forEach(u => pc[Math.min(4, ordOf(u))]++);
    const cp = S.composition[i];
    eq(pre + mo + ' comp', [cp.new, cp.v2, cp.v3, cp.v4, cp.expNew, cp.expV2, cp.expV3, cp.expV4], [vc[1], vc[2], vc[3], vc[4], pc[1], pc[2], pc[3], pc[4]]);
    const nm = S.newMix[i];
    eq(pre + mo + ' newMix', [nm.new, nm.v2, nm.v3, nm.v4], [vc[1], vc[2], vc[3], vc[4]]);
    // revenue mix new vs existing
    let na = 0, rA = 0, ne = 0, rE = 0;
    v.filter(u => u.d).forEach(u => { if (ordOf(u) === 1) na += u.kaikei; else rA += u.kaikei; });
    f.filter(u => u.d).forEach(u => { if (ordOf(u) === 1) ne += u.yoyaku; else rE += u.yoyaku; });
    const rm = S.revenueMix[i];
    eq(pre + mo + ' revMix', [rm.newActual, rm.repeatActual, rm.newExpected, rm.repeatExpected].map(x => Math.round(x * 1000) / 1000), [na, rA, ne, rE].map(x => Math.round(x * 1000) / 1000));
  });

  // period buckets (store)
  const curYm = '2026-07', prevYm = '2026-06';
  const last3 = mAxis.filter(m => m < curYm).slice(-3);
  function bucket(rows, list) {
    const b = rows.filter(r => list.includes(r.ym));
    if (!b.length) return { monthly: null, daily: null };
    const rev = sum(b, r => r.kaikei);
    const mset = new Set(b.map(r => r.ym)), dset = new Set(b.filter(r => r.d).map(r => +r.d));
    return { monthly: Math.round(rev / mset.size), daily: Math.round(rev / dset.size) };
  }
  [['last3', last3], ['prevMonth', [prevYm]], ['currentMonth', [curYm]]].forEach(([k, l]) => {
    const want = bucket(vis, l);
    eq(pre + 'revPeriods.' + k + '.monthly', S.revPeriods[k].monthly, want.monthly);
    eq(pre + 'revPeriods.' + k + '.daily', S.revPeriods[k].daily, want.daily);
  });

  // retail
  const buyRows = vis.filter(r => r.hasRetail);
  const buyers = new Set(buyRows.map(r => r.key)).size, visCusts = new Set(vis.map(r => r.key)).size;
  eq(pre + 'retail.customerRatio', S.retail.customerRatio, buyers / visCusts);
  const amt = sum(buyRows, r => r.shohanAmt);
  eq(pre + 'retail.amount', S.retail.amount, amt, 1e-6);
  eq(pre + 'retail.avgSpend', S.retail.avgSpend, Math.round(amt / buyRows.length));
  eq(pre + 'retail.revenueRatio', S.retail.revenueRatio, amt / revA);
  // 店販付帯率・クーポン利用・「次回予約」メニューは来店（お客様×日）のうちの割合。同じ日のどれかの予約で当てはまれば数える
  eq(pre + 'retail.attachRate', S.retail.attachRate, buyRows.length / vis.length);
  eq(pre + 'trend.couponRatio', E.trend.couponRatio, vis.filter(u => u.coupons.some(c => c && String(c).trim())).length / vis.length);
  eq(pre + 'trend.nextResMenuRatio', E.trend.nextResMenuRatio, vis.filter(u => u.menus.some(m => m && m.indexOf('次回予約') !== -1)).length / vis.length);
  // 人気メニューはメニュー（予約）の件数のまま
  {
    const mm = new Map();
    visRows.filter(r => r.menu).forEach(r => { const x = mm.get(r.menu) || { n: 0, amount: 0 }; x.n++; x.amount += r.kaikei; mm.set(r.menu, x); });
    const top = E.trend.menuTop[0];
    eq(pre + 'trend.menuTop[0] の件数（予約の件数）', top && top.n, top ? mm.get(top.menu).n : undefined);
    eq(pre + 'trend.menuTop[0] は件数がいちばん多いメニュー', top && top.n, Math.max(...[...mm.values()].map(x => x.n)));
  }
  // 時間帯×曜日: 来店（お客様×日）ごとに、その日の最初の時刻で1回（9時より前は9時・20時より後は20時に寄せる）
  {
    const HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    const want = [1, 2, 3, 4, 5, 6, 0].map(dw => HOURS.map(h => vis.filter(u => u.d && u.d.getDay() === dw && u.start != null &&
      Math.min(20, Math.max(9, Math.floor(u.start / 100))) === h).length));
    eq(pre + 'trend.hourDow', E.trend.hourDow, want);
  }
  // 日別（全期間）: 客数＝来店（お客様×日）、予約件数＝これからの予約（お客様×日）
  {
    const dm = new Map(), ymd = d => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
    const at = d => { const k = ymd(d); if (!dm.has(k)) dm.set(k, { count: 0, rev: 0, retail: 0, resCount: 0, resAmount: 0 }); return dm.get(k); };
    vis.filter(u => u.d).forEach(u => { const x = at(u.d); x.count++; x.rev += u.kaikei; x.retail += u.shohanAmt; });
    fut.filter(u => u.d).forEach(u => { const x = at(u.d); x.resCount++; x.resAmount += u.yoyaku; });
    const r3 = x => Math.round(x * 1000) / 1000;
    eq(pre + 'store.dailyAll（日付・客数・売上・店販・予約件数・予約金額）',
      E.store.dailyAll.map(x => [x.ymd, x.count, r3(x.rev), r3(x.retail), x.resCount, r3(x.resAmount)]),
      [...dm.keys()].sort((a, b) => a - b).map(k => { const x = dm.get(k); return [k, x.count, r3(x.rev), r3(x.retail), x.resCount, r3(x.resAmount)]; }));
  }
  eq(pre + 'meta.totalRows（予約の行の件数）', E.meta.totalRows, recs.length);

  // cohort (first visit month → reach2)
  mAxis.forEach(mo => {
    const g = visited.filter(c => c.v[0].ym === mo);
    const got = E.trend.monthlyCohort.find(x => x.m === mo);
    if (g.length < 5) { eq(pre + mo + ' cohort hidden', !!got, false); return; }
    eq(pre + mo + ' cohort.repeat', got && got.repeat, g.filter(c => c.Fres >= 2).length / g.length);
    eq(pre + mo + ' cohort.ltv', got && got.ltv, Math.round(sum(g, c => c.M) / g.length));
  });

  // visit-count breakdown
  const ob = { 1: [], 2: [], 3: [], 4: [] };
  visited.forEach(c => c.v.forEach((r, i) => ob[Math.min(4, i + 1)].push(r.kaikei)));
  [1, 2, 3, 4].forEach((k, i) => {
    eq(pre + 'visitCount[' + k + '].count', S.visitCountBreakdown[i].count, ob[k].length);
    eq(pre + 'visitCount[' + k + '].spend', S.visitCountBreakdown[i].spend, ob[k].length ? Math.round(sum(ob[k], x => x) / ob[k].length) : 0);
  });

  // day-of-week
  [1, 2, 3, 4, 5, 6, 0].forEach((dw, i) => {
    const v = vis.filter(r => r.d && r.d.getDay() === dw);
    const g = E.trend.dayOfWeek[i];
    eq(pre + 'dow' + dw + '.visits', g.visits, v.length);
    eq(pre + 'dow' + dw + '.spend', g.spend, v.length ? Math.round(sum(v, r => r.kaikei) / v.length) : 0);
    eq(pre + 'dow' + dw + '.nextRes', g.nextRes, v.length ? v.filter(gotNext).length / v.length : 0);
    const acq = visited.filter(c => c.v[0].d.getDay() === dw);
    eq(pre + 'dow' + dw + '.ltv', g.ltv, acq.length ? Math.round(sum(acq, c => c.M) / acq.length) : 0);
  });

  // 初回のクーポン別（trend.coupons）: 初回の来店（お客様×日）のクーポン＝その日の予約を時刻の早い順（同じならデータの順）に
  // 見て最初の空でないもの。人数・2回目の予約に到達した割合・平均の累計売上。人数の多い順に最大12件
  {
    const firstCp = u => { const p = u.parts.slice().sort((a, b) => ((a.start == null ? Infinity : a.start) - (b.start == null ? Infinity : b.start)) || a.i - b.i).find(x => x.coupon && String(x.coupon).trim()); return p ? p.coupon : null; };
    const g = new Map();
    visited.forEach(c => { const cp = firstCp(c.v[0]); if (!cp) return; if (!g.has(cp)) g.set(cp, []); g.get(cp).push(c); });
    const got = E.trend.coupons;
    eq(pre + 'trend.coupons の件数', got.length, Math.min(12, g.size));
    got.forEach(x => {
      const cs = g.get(x.coupon) || [];
      eq(pre + 'coupon ' + x.coupon + ' [人数, 2回目到達, LTV]', [x.n, x.repeat, x.ltv], [cs.length, cs.length ? cs.filter(c => c.Fres >= 2).length / cs.length : null, cs.length ? Math.round(sum(cs, c => c.M) / cs.length) : null]);
    });
    const inList = new Set(got.map(x => x.coupon)), minIn = Math.min(...got.map(x => x.n));
    eq(pre + 'trend.coupons は人数の多い順の上位', [...g.entries()].filter(([k]) => !inList.has(k)).every(([, cs]) => cs.length <= minIn), true);
  }

  // RFM
  const rS = d => d <= 12 ? 5 : d <= 23 ? 4 : d <= 56 ? 3 : d <= 103 ? 2 : 1;
  const fS = f => Math.min(5, Math.max(1, f));
  const seg = (R, F) => F >= 5 ? (R >= 5 ? '最優良顧客' : R >= 3 ? '優良顧客' : '休眠顧客') : F === 4 ? (R >= 3 ? '高ロイヤル顧客' : '休眠顧客') : F === 3 ? (R >= 4 ? '安全顧客' : R >= 2 ? '要注意顧客' : '休眠顧客') : (R >= 4 ? '新規顧客' : R >= 2 ? '離反間近顧客' : '離脱顧客');
  const segCount = {};
  visited.forEach(c => { const R = Math.round((asOf - c.last) / dayMs); const s = seg(rS(R), fS(c.Fvis)); segCount[s] = (segCount[s] || 0) + 1; });
  E.rfm.segments.forEach(sg => eq(pre + 'rfm ' + sg.seg, sg.people, segCount[sg.seg] || 0));

  // ---- staff ----
  const staffNames = [...new Set(recs.filter(r => r.staff && r.staff !== '—').map(r => r.staff))];
  eq(pre + 'staff names', E.staff.map(s => s.name).sort(), staffNames.slice().sort());
  E.staff.forEach(st => {
    const nm = st.name;
    const P = pre + nm + ' ';
    mAxis.forEach((mo, i) => {
      // このスタッフの来店・これからの予約（お客様×日×担当。同じ日を2人で担当したら2人それぞれに1回）
      const v = svis.filter(u => u.staff === nm && u.ym === mo), f = sfut.filter(u => u.staff === nm && u.ym === mo);
      const m = st.monthly[i];
      const ra = sum(v, r => r.kaikei), rev = ra + sum(f, r => r.yoyaku);
      eq(P + mo + ' actual', m.actual, v.length);
      eq(P + mo + ' exp', m.exp, f.length);
      eq(P + mo + ' revActual', m.revActual, ra, 1e-6);
      eq(P + mo + ' rev', m.rev, rev, 1e-6);
      eq(P + mo + ' spend', m.spend, (v.length + f.length) ? Math.round(rev / (v.length + f.length)) : null);
      eq(P + mo + ' nextRes', m.nextRes, v.length ? v.filter(gotNext).length / v.length : null);
      eq(P + mo + ' retailAmount', m.retailAmount, v.some(r => r.shohanAmt > 0) ? sum(v.filter(r => r.hasRetail), r => r.shohanAmt) : null, 1e-6);
      // 新規＝このスタッフが初回の来店を担当したお客様（同じ日に2人で担当した初回は2人とも）
      eq(P + mo + ' new', m.new, visited.filter(c => c.v[0].staffs.has(nm) && c.v[0].ym === mo).length);
      // 2回目の来店と、その来店の次回予約（来店の番号はお店全体と同じ）
      const v2 = v.filter(u => ordOf(u) === 2);
      eq(P + mo + ' vis2N', m.vis2N, v2.length);
      eq(P + mo + ' next2Cnt', m.next2Cnt, v2.filter(gotNext).length);
      // 何回目の来店・予約かの内訳（このスタッフの来店・これからの予約）
      const vc = [0, 0, 0, 0, 0], pc = [0, 0, 0, 0, 0];
      v.filter(u => u.d).forEach(u => vc[Math.min(4, ordOf(u))]++);
      f.filter(u => u.d).forEach(u => pc[Math.min(4, ordOf(u))]++);
      const cp = st.composition[i];
      eq(P + mo + ' comp', [cp.new, cp.v2, cp.v3, cp.v4, cp.expNew, cp.expV2, cp.expV3, cp.expV4], [vc[1], vc[2], vc[3], vc[4], pc[1], pc[2], pc[3], pc[4]]);
    });
    // store monthly == Σ staff monthly (all rows have a staff in the sample?)
    // acquisition: first-visit staff（初回の来店を2人で担当したら2人とも）
    const acq = visited.filter(c => c.v[0].staffs.has(nm));
    eq(P + 'acquired', st.acquired, acq.length);
    const acqRecent = acq.filter(c => last3.includes(c.v[0].ym));
    eq(P + 'reachDen(last3 cohort)', st.reachDen, acqRecent.length);
    eq(P + 'reach2', st.reach2, acqRecent.length ? acqRecent.filter(c => c.Fres >= 2).length / acqRecent.length : null);
    const sf2 = acqRecent.filter(c => c.Fvis >= 2), sf3 = sf2.filter(c => c.Fres >= 3);
    eq(P + 'fixDenom', st.fixDenom, sf2.length);
    eq(P + 'fixationRate', st.fixationRate, sf2.length ? sf3.length / sf2.length : null);
    eq(P + 'regulars3', st.regulars3, acq.filter(c => c.Fvis >= 2 && c.Fres >= 3).length);   // 2回来店＋3回目のご予約
    // 月別リピート率・固定化率の母数（初回の来店の月で分けた、このスタッフが初回を担当したお客様。2人で担当したら2人とも）
    const visKeys = new Set(visited.map(c => c.key));
    mAxis.forEach((mo, i) => {
      const co = acq.filter(c => c.v[0].ym === mo), x = st.repeatFixMonthly[i];
      eq(P + mo + ' repeatFixMonthly [人数, 2回目の予約, 2回来店, 3回目の予約]', [x.cohortN, x.reach2N, x.fix2N, x.fix3N],
        [co.length, co.filter(c => c.Fres >= 2).length, co.filter(c => c.Fvis >= 2).length, co.filter(c => c.Fvis >= 2 && c.Fres >= 3).length]);
      // 月次キャンセル率（予約の件数）: キャンセル（HPB を除き、来店のあるお客様）÷（会計済み・キャンセルの行のうち、来店のあるお客様・HPB を除く）
      const mr = recs.filter(r => r.staff === nm && r.ym === mo);
      const canc = mr.filter(r => isCan(r) && !HPB(r) && r.key && visKeys.has(r.key)).length;
      const den = mr.filter(r => (isVis(r) || isCan(r)) && (isVis(r) || visKeys.has(r.key)) && !HPB(r)).length;
      const m = st.monthly[i];
      eq(P + mo + ' cancel [件数, 分母, 率]', [m.cancelCnt, m.cancelDen, m.cancel], [canc, den, den ? canc / den : null]);
    });
    // last-3-month buckets for this staff
    const sv = svis.filter(u => u.staff === nm);
    [['last3', last3], ['prevMonth', [prevYm]], ['currentMonth', [curYm]]].forEach(([k, l]) => {
      const want = bucket(sv, l);
      eq(P + 'revPeriods.' + k + '.monthly', st.revPeriods[k].monthly, want.monthly);
      eq(P + 'revPeriods.' + k + '.daily', st.revPeriods[k].daily, want.daily);
    });
    // avgRecent (pooled over last3 months with visits)
    const recentM = last3.filter(mo => sv.some(r => r.ym === mo));
    const rv = svis.filter(u => u.staff === nm && recentM.includes(u.ym)), rf = sfut.filter(u => u.staff === nm && recentM.includes(u.ym));
    eq(P + 'avgRecent.visitsPerMonth', st.avgRecent.visitsPerMonth, recentM.length ? Math.round(rv.length / recentM.length * 10) / 10 : 0);
    eq(P + 'avgRecent.spend', st.avgRecent.spend, (rv.length + rf.length) ? Math.round((sum(rv, r => r.kaikei) + sum(rf, r => r.yoyaku)) / (rv.length + rf.length)) : 0);
    eq(P + 'avgRecent.nextRes', st.avgRecent.nextRes, rv.length ? rv.filter(gotNext).length / rv.length : null);
    const rb = rv.filter(r => r.hasRetail);
    eq(P + 'avgRecent.retailCustomerRatio', st.avgRecent.retailCustomerRatio, new Set(rv.map(r => r.key)).size ? new Set(rb.map(r => r.key)).size / new Set(rv.map(r => r.key)).size : 0);
    // all-time pooled avg (as engine "avg")
    const actM = mAxis.filter(mo => sv.some(r => r.ym === mo));
    const av = svis.filter(u => u.staff === nm && actM.includes(u.ym)), af = sfut.filter(u => u.staff === nm && actM.includes(u.ym));
    eq(P + 'avg.visitsPerMonth', st.avg.visitsPerMonth, Math.round(av.length / actM.length * 10) / 10);
    eq(P + 'avg.spend', st.avg.spend, Math.round((sum(av, r => r.kaikei) + sum(af, r => r.yoyaku)) / (av.length + af.length)));
    eq(P + 'avg.nextRes', st.avg.nextRes, av.filter(gotNext).length / av.length);
    // utilization: Σdur / (visit days × 8h) for completed months < current month
    if (st.utilization) st.utilization.forEach((u, i) => {
      const mo = mAxis[i];
      const v = svis.filter(u => u.staff === nm && u.ym === mo);
      const days = new Set(v.filter(r => r.d).map(r => +r.d)).size;
      const mins = sum(v, r => r.dur || 0);
      eq(P + mo + ' util', u.rate, (mo < curYm && days > 0) ? mins / (days * 480) : null);
    });
  });

  // ---- 今月（月初〜基準日）／先月の同じ時期／先月（ホーム画面）--------------
  // 基準日 2026-07-03 → 今月＝7/1〜7/3、先月の同じ時期＝6/1〜6/3
  // V・F: 来店・これからの予約の単位（お店＝お客様×日、スタッフ＝お客様×日×担当）
  function mtd(match, V, F) {
    const inRange = (r, y, m, d1, d2) => r.d && r.d.getFullYear() === y && r.d.getMonth() === m && r.d.getDate() >= d1 && r.d.getDate() <= d2;
    function stats(v) {
      const rev = sum(v, r => r.kaikei);
      return { rev, visits: v.length, spend: v.length ? Math.round(rev / v.length) : null, newVisits: v.filter(r => ordOf(r) === 1).length, nextNum: v.filter(gotNext).length };
    }
    const cur = V.filter(r => match(r) && inRange(r, 2026, 6, 1, 3));
    const same = V.filter(r => match(r) && inRange(r, 2026, 5, 1, 3));
    const full = V.filter(r => match(r) && inRange(r, 2026, 5, 1, 30));
    const booked = F.filter(r => match(r) && inRange(r, 2026, 6, 4, 31));
    return { cur: stats(cur), prevSame: stats(same), prevFull: stats(full), bookedRev: sum(booked, r => r.yoyaku), bookedCount: booked.length };
  }
  function checkMonth(label, got, want) {
    ['cur', 'prevSame', 'prevFull'].forEach(k => {
      eq(pre + label + ' month.' + k + '.rev', got[k].rev, want[k].rev, 1e-6);
      eq(pre + label + ' month.' + k + '.visits', got[k].visits, want[k].visits);
      eq(pre + label + ' month.' + k + '.spend', got[k].spend, want[k].spend);
      eq(pre + label + ' month.' + k + '.newVisits', got[k].newVisits, want[k].newVisits);
      eq(pre + label + ' month.' + k + '.nextNum', got[k].nextNum, want[k].nextNum);
    });
    eq(pre + label + ' month.booked.rev', got.booked.rev, want.bookedRev, 1e-6);
    eq(pre + label + ' month.booked.count', got.booked.count, want.bookedCount);
    eq(pre + label + ' month.withBooked', got.withBooked, want.cur.rev + want.bookedRev, 1e-6);
    eq(pre + label + ' month.daily.cur[day]', got.daily.cur[2], want.cur.rev, 1e-6);
    eq(pre + label + ' month.daily.prev[end]', got.daily.prev[got.daily.prev.length - 1], want.prevFull.rev, 1e-6);
  }
  checkMonth('store', S.month, mtd(() => true, vis, fut));
  E.staff.forEach(st => checkMonth(st.name, st.month, mtd(r => r.staff === st.name, svis, sfut)));

  // ---- 期間ごとの数字（お店・スタッフの「月ごとの数字」の表）: 直近3ヶ月・先月・今月 ----
  // README「月ごとの数字（お店・スタッフ）」「売上の月平均・1日あたり」の定義だけから、生の行で再計算する。
  //  ・すべて会計済み（実績）。直近3ヶ月＝今月を含まない確定3ヶ月（4〜6月）、先月＝6月まるごと、今月＝7/1〜基準日
  //  ・「/月」は来店のあった月数で割る（件数・人数は小数1桁、金額は1円に丸める）。1日あたりは営業日
  //    （その期間に1件でも会計があった日数）で割る。客単価＝売上÷来店件数（1円に丸める）
  //  ・新規＝その顧客の1回目の来店（ordOf）、店販売上＝店販金額の合計
  //  ・次回予約率＝その後の予約（これからの受付待ちを含む）がある来店÷来店。会計明細のみのデータでは直近の月の
  //    来店を「再来待ち」で除くが、サンプルは予約データ（これからの予約あり）なので除く来店はない（分母＝来店件数）
  if (!fut.length) throw new Error('期間ごとの数字の検算は、これからの予約がある予約データを前提にしています');
  function periodsOf(match, V) {
    function agg(inPeriod) {
      const v = V.filter(r => r.d && match(r) && inPeriod(r));
      const rev = sum(v, r => r.kaikei), retail = sum(v, r => r.shohanAmt);
      const months = new Set(v.map(r => r.ym)).size, bizDays = new Set(v.map(r => +r.d)).size;
      const newVisits = v.filter(r => ordOf(r) === 1).length, nextNum = v.filter(gotNext).length;
      const perMonth = x => months ? Math.round(x / months * 10) / 10 : null;   // 件数・人数の月平均（小数1桁）
      const yenPerMonth = x => months ? Math.round(x / months) : null;          // 金額の月平均（1円）
      return {
        rev, visits: v.length, months, spend: v.length ? Math.round(rev / v.length) : null,
        newVisits, nextNum, nextDen: v.length, nextRate: v.length ? nextNum / v.length : null, nextCensored: false,
        retail, bizDays,
        revPerMonth: yenPerMonth(rev), visitsPerMonth: perMonth(v.length), newPerMonth: perMonth(newVisits),
        retailPerMonth: yenPerMonth(retail), revPerDay: bizDays ? Math.round(rev / bizDays) : null
      };
    }
    return { last3: agg(r => last3.includes(r.ym)), prev: agg(r => r.ym === prevYm), cur: agg(r => r.ym === curYm && r.d <= asOf) };
  }
  const PERIOD_FIELDS = ['rev', 'visits', 'months', 'spend', 'newVisits', 'nextNum', 'nextDen', 'nextRate', 'nextCensored',
    'retail', 'bizDays', 'revPerMonth', 'visitsPerMonth', 'newPerMonth', 'retailPerMonth', 'revPerDay'];
  function checkPeriods(label, got, want) {
    got = got || {};
    eq(pre + label + ' periods.last3Months', got.last3Months, last3);
    ['last3', 'prev', 'cur'].forEach(k => PERIOD_FIELDS.forEach(f => eq(pre + label + ' periods.' + k + '.' + f, (got[k] || {})[f], want[k][f])));
  }
  eq(pre + 'meta.last3Months', E.meta.last3Months, last3);
  checkPeriods('store', S.periods, periodsOf(() => true, vis));
  E.staff.forEach(st => checkPeriods(st.name, st.periods, periodsOf(r => r.staff === st.name, svis)));
  // 整合性（エンジンの出力どうし）: 直近3ヶ月の数字は、売上サマリー（revPeriods）・比較表（avgRecent）の直近3ヶ月の値と一致する
  E.staff.forEach(st => {
    consistent(pre + st.name + ' periods.last3.revPerMonth == revPeriods.last3.monthly', st.periods.last3.revPerMonth, st.revPeriods.last3.monthly);
    consistent(pre + st.name + ' periods.last3.visitsPerMonth == avgRecent', st.periods.last3.visitsPerMonth, st.avgRecent.visitsPerMonth);
    consistent(pre + st.name + ' periods.last3.spend == avgRecent.spend', st.periods.last3.spend, st.avgRecent.spend);
    consistent(pre + st.name + ' periods.last3.nextRate == avgRecent.nextRes', st.periods.last3.nextRate, st.avgRecent.nextRes);
  });
  consistent(pre + 'store periods.last3.revPerMonth == revPeriods', S.periods.last3.revPerMonth, S.revPeriods.last3.monthly);
  consistent(pre + 'store periods.last3.revPerDay == revPeriods', S.periods.last3.revPerDay, S.revPeriods.last3.daily);

  // ---- 呼び戻し対象＝周期超過かつ、これからの予約なし --------------------------
  const keysWithFuture = new Set(fut.map(r => r.key));
  const cb = callbacksOf(visited, gaps, asOf, keysWithFuture);
  eq(pre + 'rfm.callbackCount', E.rfm.callbackCount, cb.callback);
  eq(pre + 'rfm.overdueWithBooking', E.rfm.overdueWithBooking, cb.overdueBooked);
  eq(pre + 'rfm hasUpcoming count', E.rfm.customers.filter(c => c.hasUpcoming).length, visited.filter(c => keysWithFuture.has(c.key)).length);

  // 全行に担当スタッフがいるとき:
  //  ・整合性（エンジンの出力どうし）: Σ スタッフの月次売上 == 店舗の月次売上（金額はそれぞれの会計のまま、二重に数えない）
  //  ・Σ スタッフの月次の予約数 == 来店・これからの予約（お客様×日）ごとの担当の人数の合計
  //    （同じ日を2人で担当した来店は、スタッフの数字では2人それぞれに1回なので、お店の予約数より多くなる）
  const noStaff = recs.filter(r => !r.staff || r.staff === '—').length;
  if (!noStaff) mAxis.forEach((mo, i) => {
    consistent(pre + mo + ' Σstaff rev == store rev', E.staff.reduce((s, st) => s + st.monthly[i].rev, 0), S.monthly[i].rev, 1e-6);
    eq(pre + mo + ' Σstaff res == Σ来店ごとの担当の人数', E.staff.reduce((s, st) => s + st.monthly[i].res, 0),
      [...vis, ...fut].filter(u => u.ym === mo).reduce((s, u) => s + u.staffs.size, 0));
  });
  return E;
}

[0, 0.1].forEach(t => run(t, RAW, 'サンプル'));
[0, 0.1].forEach(t => run(t, SD, '同じ日の2件'));

// ---- 会計明細のみ（サンプルの会計済みの行だけ）: 次回予約率の「再来待ち」 ------------
// README「次回予約取得率」: これからの予約が無いデータでは、月末から30日経っていない月の来店は
// 分子・分母の両方から除く（全部除かれた期間は率なし＝再来待ち）。お店の月次も同じ。
// 予約込みの見込みは追跡できない（tracked=false）。次の一手は提案しない（censored）。
function completedOnly(DATA, tag) {
  const pre = '[会計明細のみ・' + tag + '] ', dayMs = 86400000, asOf = new Date(2026, 6, 3);
  const rows = DATA.filter(r => r.status === '会計済み');
  const E = engine.compute(rows, { asOf: AS_OF, taxRate: 0.1 });
  const raw = rows.map((r, i) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(r.date || '');
    const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
    return { i, staff: r.staff || '—', key: r.custKey, d, ym: d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null };
  }).filter(r => r.d);
  // 来店（お客様×日）と、スタッフごとの来店（お客様×日×担当）
  const group = (list, withStaff) => {
    const m = new Map();
    list.forEach(r => { const k = r.key + '|' + (+r.d) + (withStaff ? '|' + r.staff : ''); if (!m.has(k)) m.set(k, { key: r.key, d: r.d, ym: r.ym, staff: r.staff }); });
    return [...m.values()];
  };
  const recs = group(raw, false), staffRecs = group(raw, true);
  const byKey = new Map();
  raw.forEach(r => { if (!byKey.has(r.key)) byKey.set(r.key, []); byKey.get(r.key).push(r); });
  const gotNext = r => byKey.get(r.key).some(x => x.d > r.d);   // 予約が無いので「その後の来店」だけ
  const immature = ym => { const p = ym.split('-').map(Number); return Math.round((asOf - new Date(p[0], p[1], 0)) / dayMs) < 30; };
  const last3 = ['2026-04', '2026-05', '2026-06'], prevYm = '2026-06', curYm = '2026-07';
  eq(pre + 'meta.completedOnly', E.meta.completedOnly, true);
  eq(pre + 'meta.hasReservationRows', E.meta.hasReservationRows, false);
  eq(pre + 'store.month.booked.tracked', E.store.month.booked.tracked, false);
  eq(pre + 'meta.last3Months', E.meta.last3Months, last3);
  function nextOf(U, match, inPeriod) {
    const v = U.filter(r => match(r) && inPeriod(r)), m = v.filter(r => !immature(r.ym)), num = m.filter(gotNext).length;
    return { nextNum: num, nextDen: m.length, nextRate: m.length ? num / m.length : null, nextCensored: m.length < v.length };
  }
  function checkNext(label, P, U, match) {
    const want = { last3: nextOf(U, match, r => last3.includes(r.ym)), prev: nextOf(U, match, r => r.ym === prevYm), cur: nextOf(U, match, r => r.ym === curYm && r.d <= asOf) };
    ['last3', 'prev', 'cur'].forEach(k => ['nextNum', 'nextDen', 'nextRate', 'nextCensored'].forEach(f => eq(pre + label + ' periods.' + k + '.' + f, P[k][f], want[k][f])));
  }
  checkNext('store', E.store.periods, recs, () => true);
  E.staff.forEach(st => checkNext(st.name, st.periods, staffRecs, r => r.staff === st.name));
  // ホームの「今月」と「先月」（月全体）も同じ打ち切り
  const mWant = nextOf(recs, () => true, r => r.ym === curYm && r.d <= asOf), pWant = nextOf(recs, () => true, r => r.ym === prevYm);
  eq(pre + 'store.month.cur.nextRate', E.store.month.cur.nextRate, mWant.nextRate);
  eq(pre + 'store.month.cur.nextCensored', E.store.month.cur.nextCensored, mWant.nextCensored);
  eq(pre + 'store.month.prevFull.nextRate', E.store.month.prevFull.nextRate, pWant.nextRate);
  // お店全体の次回予約取得率（「リピート」のメーター）と曜日別の次回予約率も、打ち切りの月の来店を除く
  {
    const m = recs.filter(r => !immature(r.ym)), n = m.filter(gotNext).length;
    eq(pre + 'store.nextReserveNumer', E.store.nextReserveNumer, n);
    eq(pre + 'store.nextReserveDenom', E.store.nextReserveDenom, m.length);
    eq(pre + 'store.nextReserveRate(%)', E.store.nextReserveRate, Math.round(n / m.length * 1000) / 10);
    eq(pre + 'store.nextReserveCensored', E.store.nextReserveCensored, m.length < recs.length);
    const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
    [1, 2, 3, 4, 5, 6, 0].forEach((d, i) => {
      const v = recs.filter(r => r.d.getDay() === d), mv = v.filter(r => !immature(r.ym)), nv = mv.filter(gotNext).length;
      const got = E.trend.dayOfWeek[i];
      eq(pre + 'dayOfWeek ' + WEEK[d] + ' 来店数（全期間・除かない）', got.visits, v.length);
      eq(pre + 'dayOfWeek ' + WEEK[d] + ' nextRes', got.nextRes, mv.length ? nv / mv.length : (v.length ? null : 0));
      eq(pre + 'dayOfWeek ' + WEEK[d] + ' nextDen', got.nextDen, mv.length);
    });
  }
  // お店の月次の次回予約率: 打ち切りの月は null
  E.store.monthly.forEach(mo => {
    const v = recs.filter(r => r.ym === mo.m);
    eq(pre + mo.m + ' store.monthly.nextRes', mo.nextRes, immature(mo.m) || !v.length ? null : v.filter(gotNext).length / v.length);
  });
  E.staff.forEach(st => {
    // 整合性: 月ごとの数字の直近3ヶ月 == 比較表（avgRecent）の値（どちらも打ち切りの月を除く）
    consistent(pre + st.name + ' periods.last3.nextRate == avgRecent.nextRes', st.periods.last3.nextRate, st.avgRecent.nextRes);
    consistent(pre + st.name + ' periods.last3.nextDen == avgRecent.nextResDen', st.periods.last3.nextDen, st.avgRecent.nextResDen);
    eq(pre + st.name + ' growthFocus（提案しない）', st.growthFocus.reason, 'censored');
  });
}
completedOnly(RAW, 'サンプル');
completedOnly(SD, '同じ日の2件');

// ---- 別の日に2回来店した方がいない（開店直後・連携直後）: 来店周期も、1回だけの方の周期も無い --------
// 基準日 7/3。A＝4/1 の1回（93日前）、B＝5/1 に同じ日の2件（0日の間隔は数えない・63日前）、C＝6/20 の1回（13日前）、
// D＝4/15 の1回（79日前）＋これからの予約 7/20。間隔が1つも無いので、お店全体の中央値も、1回だけの方の周期も
// 無い（null）→ だれも周期超過にならない（呼び戻し0人・周期超過で予約あり0人）。周期を 30日（中央値0の
// Math.max(0, 30)）とすると、A・B が呼び戻し、D が周期超過で予約あり（45日を超える）になってしまう。
(function noGaps() {
  const pre = '[別の日の来店なし] ', asOf = new Date(2026, 6, 3), dayMs = 86400000;
  const mk = (key, date, status) => ({ status: status || '会計済み', staff: 'S', date, start: 1000, dur: 60, custKey: key, name: key, route: '電話', yoyakuTotal: 5000, kaikeiTotal: status ? 0 : 5000 });
  const rows = [mk('A', '2026-04-01'), mk('B', '2026-05-01'), mk('B', '2026-05-01'), mk('C', '2026-06-20'), mk('D', '2026-04-15'), mk('D', '2026-07-20', '受付待ち')];
  const E = engine.compute(rows, { asOf: AS_OF, taxRate: 0.1 });
  // 別実装: 生の行から、お客様ごとの来店（会計済み・日付順）と、これからの予約（受付待ち・基準日より後）を作る
  const day = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return new Date(+m[1], +m[2] - 1, +m[3]); };
  const byKey = new Map();
  rows.forEach(r => { if (!byKey.has(r.custKey)) byKey.set(r.custKey, []); byKey.get(r.custKey).push(r); });
  const visited = [], gaps = [];
  byKey.forEach((rs, key) => {
    const v = rs.filter(r => r.status === '会計済み').map(r => ({ d: day(r.date) })).sort((a, b) => a.d - b.d);
    if (!v.length) return;
    visited.push({ key, v, last: v[v.length - 1].d });
    for (let i = 1; i < v.length; i++) { const g = Math.round((v[i].d - v[i - 1].d) / dayMs); if (g > 0) gaps.push(g); }
  });
  gaps.sort((a, b) => a - b);
  const keysWithFuture = new Set(rows.filter(r => r.status === '受付待ち' && day(r.date) > asOf).map(r => r.custKey));
  const want = callbacksOf(visited, gaps, asOf, keysWithFuture);
  // 別実装そのものも上の手計算どおりか（間隔0個 → 周期 null が4人 → 呼び戻し0人・周期超過で予約あり0人）
  eq(pre + '別実装の値＝手計算（間隔・周期・呼び戻し・予約あり）', [gaps, want.cycle, want.callback, want.overdueBooked], [[], { A: null, B: null, C: null, D: null }, 0, 0]);
  eq(pre + 'お客様の数', E.store.customers, visited.length);
  eq(pre + 'visitCycleMedianDays（間隔が無い → null）', E.store.visitCycleMedianDays, med(gaps));
  eq(pre + 'visitCycleCustomers', E.store.visitCycleCustomers, visited.filter(c => cycleGaps(c.v).gaps.length >= 1).length);
  eq(pre + 'rfm.callbackCount', E.rfm.callbackCount, want.callback);
  eq(pre + 'rfm.overdueWithBooking', E.rfm.overdueWithBooking, want.overdueBooked);
  E.rfm.customers.forEach(c => eq(pre + c.name + ' ownCycle（周期が無い → null）', c.ownCycle, want.cycle[c.name]));
})();
console.log('\n\x1b[1m■ 独立検算（エンジンとは別実装で再計算して突合・税込／税抜）\x1b[0m');
failList.forEach(f => console.log('  \x1b[31mFAIL\x1b[0m  ' + f));
// 内訳: independent＝独立検算（別実装で再計算した値との突合）、consistency＝エンジンの出力どうしの整合
console.log(`\n\x1b[1mSUMMARY\x1b[0m  \x1b[32m${passes} pass\x1b[0m · \x1b[31m${fails} fail\x1b[0m  (independent ${kinds.independent} / consistency ${kinds.consistency})`);
process.exit(fails ? 1 : 0);
