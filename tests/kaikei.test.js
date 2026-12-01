/* Regression tests for the Phase-1 calculation fixes (会計明細 / retail-ratio /
 * maturity-trimming / pooled staff averages) and the Phase-3 self-growth fields
 * (personal best / cumulative milestones / 育てた常連), plus the 2nd-review fixes
 * (GG–LL: same-day visits in the cycle, 会計明細-only next-reservation censoring,
 * 育てた常連 = 2 visits + 3rd booking, 5-visit floor for best spend, pooled
 * self-growth, 次の一手 met / met-partial / censored), plus test-coverage gaps the
 * same review found (MM: 次の一手 picks the metric with the largest gap to its
 * guide; EE: the 「予約 M/D」 date is the earliest upcoming booking), plus the 4th review (HH/HH2/HH3:
 * 会計明細-only store meter and 曜日別 next-reservation rate incl. the 再来待ち null results; GG3: one-visit
 * customers fall back to the store median with a 30-day floor). Fixtures are small and
 * hand-verified in the comments below — each expected value is computed by hand,
 * not derived from the implementation. Run: node tests/kaikei.test.js */
'use strict';
const path = require('path');
const engine = require(path.join(__dirname, '..', 'assets', 'js', 'engine.js'));

let pass = 0, fail = 0;
function check(label, got, want, tol) {
  tol = tol == null ? 1e-9 : tol;
  const ok = Math.abs(got - want) <= tol;
  const tag = ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  if (ok) pass++; else fail++;
  console.log(`  ${tag}  ${label.padEnd(46)} got=${fmt(got)}  want=${fmt(want)}`);
}
function fmt(v) { return typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(4)) : v; }
function h(t) { console.log('\n\x1b[1m' + t + '\x1b[0m'); }

// Minimal normalized-record builder (same shape engine.compute expects — the
// field names ingest.js maps onto, not raw Japanese headers).
function rec(o) {
  return Object.assign({
    status: '会計済み', staff: null, route: '直接来店', custKey: null,
    name: null, gender: null, first: null, shimei: null,
    yoyakuTotal: null, payPlanned: null, kaikeiTotal: null,
    shohan: null, shohanCat: null, shohanAmount: null
  }, o);
}

// ============================================================================
// Fixture A — 店販顧客比率 (M13) は人ベース、attachRate/avgSpend は来店ベース (P1-1)
// （このデータには同じお客様・同じ日の会計が無いので、会計の件数と来店の数は同じ。同じ日の会計を
//   1回の来店として数えることは Fixture SD で確かめる）
// ============================================================================
// C1: 2 visits, one with retail (¥3,000). C2: 1 visit with retail (¥5,000).
// C3, C4: 1 visit each, no retail. Total 5 rows, 4 unique customers, 2 rows
// with retail (C1's 2nd visit, C2's only visit) belonging to 2 unique buyers.
h('■ Fixture A: 店販顧客比率（人ベース）');
{
  const rows = [
    rec({ custKey: 'C1', date: '2026-05-01', kaikeiTotal: 10000 }),
    rec({ custKey: 'C1', date: '2026-05-15', kaikeiTotal: 12000, shohan: 'item', shohanAmount: 3000 }),
    rec({ custKey: 'C2', date: '2026-05-03', kaikeiTotal: 9000, shohan: 'item2', shohanAmount: 5000 }),
    rec({ custKey: 'C3', date: '2026-05-04', kaikeiTotal: 8000 }),
    rec({ custKey: 'C4', date: '2026-05-05', kaikeiTotal: 7000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-08-01' });
  const rt = R.store.retail;
  // buyers=2 people (C1,C2) / visitCustomers=4 people (C1..C4) => 0.5
  check('customerRatio (2人/4人)', rt.customerRatio, 0.5);
  // buyingVisits=2 rows / 5 total rows => 0.4
  check('attachRate (2件/5件)', rt.attachRate, 0.4);
  check('buyers (人)', rt.buyers, 2);
  check('visitCustomers (人)', rt.visitCustomers, 4);
  check('buyingVisits (件)', rt.buyingVisits, 2);
  check('amount', rt.amount, 8000);
  // avgSpend divisor is buyingVisits (来店単位), not buyers (人数): 8000/2=4000
  check('avgSpend (来店単位: 8000/2回)', rt.avgSpend, 4000);
  // revenueRatio = 8000 / (10000+12000+9000+8000+7000=46000)
  check('revenueRatio', rt.revenueRatio, 8000 / 46000);
}

// ============================================================================
// Fixture B — リピート率/固定化率/funnel/churn は予約ベース（45日成熟待ちなし）
// ============================================================================
// asOf = 2026-08-01。「到達」は45日の経過を待たず、予約ベース（Fres、キャンセル
// 後の再予約を考慮・キャンセルのみは含まない）で即座に判定する。N1/N2は直近
// （asOfの数日前）の来店だが、成熟待ちなしで通常通りカウントされる。P1/P2は
// キャンセルの扱いを検証：P1はキャンセル後に再予約なし→未到達、P2はキャンセル
// 後に別日で来店→2回到達（Fixture Mのnextの検証と同じルールがfunnelでも
// 効いていることを確認）。
h('■ Fixture B: リピート率・固定化率は予約ベース（45日成熟待ちなし）');
{
  const rows = [
    rec({ custKey: 'M1', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'M1', date: '2026-05-15', kaikeiTotal: 5000 }),   // M1: Fres=2 → 2回到達
    rec({ custKey: 'M2', date: '2026-05-01', kaikeiTotal: 5000 }),   // M2: Fres=1 → 未到達
    rec({ custKey: 'N1', date: '2026-07-25', kaikeiTotal: 5000 }),   // N1: 直近来店・Fres=1 → 未到達
    rec({ custKey: 'N2', date: '2026-07-20', kaikeiTotal: 5000 }),
    rec({ custKey: 'N2', date: '2026-07-28', kaikeiTotal: 5000 }),   // N2: 直近来店だがFres=2 → 2回到達（成熟待ちなし）
    rec({ custKey: 'P1', date: '2026-06-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'P1', status: 'お客様キャンセル', date: '2026-06-15' }),   // P1: キャンセルのみ・再予約なし → 未到達
    rec({ custKey: 'P2', date: '2026-06-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'P2', status: 'お客様キャンセル', date: '2026-06-15' }),
    rec({ custKey: 'P2', date: '2026-07-05', kaikeiTotal: 5000 })            // P2: キャンセル後、別日で来店 → 2回到達
  ];
  const R = engine.compute(rows, { asOf: '2026-08-01' });
  check('store.customers（来店顧客6人）', R.store.customers, 6);
  // repeatRate = 2回到達（M1,N2,P2の3人）/ 来店顧客6人 = 0.5 => ×100 = 50
  check('store.repeatRate（M1,N2,P2の3人/6人）', R.store.repeatRate, 50, 0.05);
  check('store.fixationRate（3回到達は誰もいない）', R.store.fixationRate, 0, 0.05);
  check('funnel[0].people（1回到達=全6人）', R.store.funnel[0].people, 6);
  check('funnel[1].people（2回到達=M1,N2,P2の3人）', R.store.funnel[1].people, 3);
  check('churn.base（来店顧客6人）', R.store.churn.base, 6);
  check('churn.total（Fres<2=M2,N1,P1の3人）', R.store.churn.total, 3);
}

// ============================================================================
// Fixture C — revActual/revExpected の正確分解 + rev の維持 (P1-3)
// ============================================================================
// Same month ('2026-07'): 2 visited rows (revActual) + 2 future rows (revExpected).
h('■ Fixture C: revActual/revExpected の分解');
{
  const rows = [
    rec({ custKey: 'V1', date: '2026-07-01', kaikeiTotal: 10000 }),
    rec({ custKey: 'V2', date: '2026-07-02', kaikeiTotal: 15000 }),
    rec({ custKey: 'W1', status: '受付待ち', date: '2026-07-10', yoyakuTotal: 8000 }),
    rec({ custKey: 'W2', status: '受付待ち', date: '2026-07-15', yoyakuTotal: 12000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-04' });
  const m = R.store.monthly.find(x => x.m === '2026-07');
  check('monthly.revActual', m.revActual, 25000);
  check('monthly.revExpected', m.revExpected, 20000);
  check('monthly.rev (維持: revActual+revExpected)', m.rev, 45000);
  check('monthly.actual', m.actual, 2);
  check('monthly.exp', m.exp, 2);
  // spend is 予約ベース (元ワークブック準拠): 予約ベース売上 45000 ÷ 予約数 4 = 11250
  check('monthly.spend (予約ベース客単価)', m.spend, 11250);
  // spendActual は見込みを含まない: 会計済み 25000 ÷ 来店 2件 = 12500
  check('monthly.spendActual (実績客単価)', m.spendActual, 12500);
  // 来店ゼロの月は測定不能 → null（推移グラフで¥0に落とさずギャップにする）
  const rowsNoVisit = [rec({ custKey: 'X1', status: '受付待ち', date: '2026-07-20', yoyakuTotal: 9000 }),
    rec({ custKey: 'X2', date: '2026-06-01', kaikeiTotal: 5000 })];
  const R2 = engine.compute(rowsNoVisit, { asOf: '2026-07-04' });
  const jul = R2.store.monthly.find(x => x.m === '2026-07');
  check('来店0件の月の spendActual は null', jul.spendActual === null ? 1 : 0, 1);
  check('来店0件でも spend（予約ベース）は算出される', jul.spend, 9000);
}

// ============================================================================
// Fixture D — スタッフ平均は pooled（件数で重み付け／オーナー確定・mean-of-months ではない）
// ============================================================================
// Staff 'X': month A (2 visits, 1 got-next => 50%), month B (8 visits, 6 got-next
// => 75%). Pooled (visit-weighted) gives (1+6)/(2+8)=0.7; mean-of-months would
// give (0.5+0.75)/2=0.625. 件数の少ない月を過大評価しないため pooled 0.7 が期待値。
// "Got next" is manufactured by giving those customers a later visit in 2026-08
// under a different staff ('Y') so it doesn't pollute X's own monthly counts.
// A dummy future row elsewhere sets hasFuture=true so month-maturity never gates
// this fixture (isolating the averaging behaviour from the P1-2 concern).
h('■ Fixture D: スタッフ平均は pooled（件数で重み付け）次回予約取得率');
{
  const rows = [
    rec({ staff: 'X', custKey: 'XA1', date: '2026-05-01', kaikeiTotal: 6000 }),
    rec({ staff: 'X', custKey: 'XA2', date: '2026-05-05', kaikeiTotal: 6000 }),
    rec({ staff: 'Y', custKey: 'XA1', date: '2026-08-01', kaikeiTotal: 6000 }),   // XA1's "next"

    rec({ staff: 'X', custKey: 'XB1', date: '2026-06-01', kaikeiTotal: 6000 }),
    rec({ staff: 'X', custKey: 'XB2', date: '2026-06-02', kaikeiTotal: 6000 }),
    rec({ staff: 'X', custKey: 'XB3', date: '2026-06-03', kaikeiTotal: 6000 }),
    rec({ staff: 'X', custKey: 'XB4', date: '2026-06-04', kaikeiTotal: 6000 }),
    rec({ staff: 'X', custKey: 'XB5', date: '2026-06-05', kaikeiTotal: 6000 }),
    rec({ staff: 'X', custKey: 'XB6', date: '2026-06-06', kaikeiTotal: 6000 }),
    rec({ staff: 'X', custKey: 'XB7', date: '2026-06-07', kaikeiTotal: 6000 }),   // no next
    rec({ staff: 'X', custKey: 'XB8', date: '2026-06-08', kaikeiTotal: 6000 }),   // no next
    rec({ staff: 'Y', custKey: 'XB1', date: '2026-08-02', kaikeiTotal: 6000 }),
    rec({ staff: 'Y', custKey: 'XB2', date: '2026-08-03', kaikeiTotal: 6000 }),
    rec({ staff: 'Y', custKey: 'XB3', date: '2026-08-04', kaikeiTotal: 6000 }),
    rec({ staff: 'Y', custKey: 'XB4', date: '2026-08-05', kaikeiTotal: 6000 }),
    rec({ staff: 'Y', custKey: 'XB5', date: '2026-08-06', kaikeiTotal: 6000 }),
    rec({ staff: 'Y', custKey: 'XB6', date: '2026-08-07', kaikeiTotal: 6000 }),

    // Dummy future row (unrelated customer) so hasFuture=true store-wide.
    rec({ staff: 'Z', custKey: 'ZZ', status: '受付待ち', date: '2026-09-01', yoyakuTotal: 6000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-08-10' });
  check('meta.completedOnly (future行あり => false)', R.meta.completedOnly ? 1 : 0, 0);
  const x = R.staff.find(s => s.name === 'X');
  const monthA = x.monthly.find(m => m.m === '2026-05');
  const monthB = x.monthly.find(m => m.m === '2026-06');
  check('monthA.nextRes (1/2)', monthA.nextRes, 0.5);
  check('monthB.nextRes (6/8)', monthB.nextRes, 0.75);
  // pooled (件数で重み付け): (1+6)/(2+8) = 0.7 — NOT the mean-of-months 0.625
  check('avg.nextRes は pooled (0.7、単純平均0.625ではない)', x.avg.nextRes, 0.7);
  check('avg.nextResNum (次回確保 1+6=7)', x.avg.nextResNum, 7);
  check('avg.nextResDen (来店 2+8=10)', x.avg.nextResDen, 10);
}

// ============================================================================
// Fixture E (oracle) — サンプルデータの pooled 平均値を固定（回帰オラクル）
// ============================================================================
// staff.avg.{spend,nextRes,nextRes2} は pooled（件数で重み付け・オーナー確定）に
// 変更。プール平均は Σ分子/Σ分母で、来店の少ない月に引きずられない。将来の回帰を
// 外部オラクル無しでも捕まえるため、独立再計算で確認した値をここに固定する。
h('■ Fixture E: サンプルデータの pooled 平均値を固定（回帰オラクル）');
{
  require(path.join(__dirname, '..', 'assets', 'js', 'sample-data.js'));
  const data = globalThis.KATE.SAMPLE_RESERVATIONS;
  const R = engine.compute(data, { asOf: '2026-07-03' });
  const momo = R.staff.find(s => s.name === 'momo');
  const aoi = R.staff.find(s => s.name === 'aoi');
  // pooled: 客単価=Σ予約ベース売上÷Σ予約数、次回=Σ次回確保来店÷Σ来店
  check('momo avg.spend (pooled ¥6266)', momo.avg.spend, 6266);
  check('momo avg.nextRes (pooled 273/472)', momo.avg.nextRes, 273 / 472, 1e-9);
  check('momo avg.nextResNum', momo.avg.nextResNum, 273);
  check('momo avg.nextResDen', momo.avg.nextResDen, 472);
  check('momo avg.nextRes2 (pooled)', momo.avg.nextRes2, 0.46715328467153283, 1e-6);
  check('aoi avg.spend (pooled ¥6808)', aoi.avg.spend, 6808);
  check('aoi avg.nextRes (pooled 46/80=0.575・単純平均0.773ではない)', aoi.avg.nextRes, 0.575, 1e-9);
  check('aoi avg.nextRes2 (pooled)', aoi.avg.nextRes2, 0.5, 1e-6);
  check('store.retail.customerRatio (人ベース)', R.store.retail.customerRatio, 11 / 359, 1e-6);
  check('store.retail.attachRate (来店ベース・サンプルは同じ日の会計なし)', R.store.retail.attachRate, 11 / 552, 1e-6);
}

// ============================================================================
// Fixture F — Phase 3: 自己ベスト(M24)・累計マイルストーン(M25)・育てた常連
// ============================================================================
// Staff 'P', asOf = 2026-08-15. August is the in-progress "current" month and
// must be excluded from personal-best comparisons — its rows below carry
// deliberately extreme values on every metric so a leak would fail loudly.
// REG1-3 are P's first-visit customers who return 3+ times each (mature by
// asOf) => regulars3=3. F1-F14 are one-off filler visits that pad monthly
// totals but never reach Fres>=3, so they can't be mistaken for regulars.
// June/July tie on visits (5=5) to test "tie => no pill"; revenue strictly
// increases May<June<July to test "strict => pill". Monthly spend (=rev/visits)
// happens to tie May/June at 6000 then jump to 8400 in July, exercising the
// same tie→strict pattern for the personalBest.spend field.
h('■ Fixture F: 自己ベスト・累計マイルストーン・育てた常連');
{
  const rows = [
    // May 2026: 3 visits (REG1-3 only) — spend 18000/3=6000
    rec({ staff: 'P', custKey: 'REG1', date: '2026-05-01', kaikeiTotal: 6000 }),
    rec({ staff: 'P', custKey: 'REG2', date: '2026-05-02', kaikeiTotal: 6000, shohan: 'item', shohanAmount: 1000 }),
    rec({ staff: 'P', custKey: 'REG3', date: '2026-05-03', kaikeiTotal: 6000 }),
    // June 2026: 5 visits (REG1-3 + 2 fillers) — historical best on visits; spend
    // 30000/5=6000 ties May
    rec({ staff: 'P', custKey: 'REG1', date: '2026-06-01', kaikeiTotal: 6000 }),
    rec({ staff: 'P', custKey: 'REG2', date: '2026-06-02', kaikeiTotal: 6000 }),
    rec({ staff: 'P', custKey: 'REG3', date: '2026-06-03', kaikeiTotal: 6000 }),
    rec({ staff: 'P', custKey: 'F1', date: '2026-06-04', kaikeiTotal: 6000, shohan: 'item', shohanAmount: 2000 }),
    rec({ staff: 'P', custKey: 'F2', date: '2026-06-05', kaikeiTotal: 6000, shohan: 'item', shohanAmount: 1500 }),
    // July 2026: 5 visits (REG1-3 + 2 fillers) — ties June on visits, but
    // revenue (42000) and spend (8400) strictly exceed June (30000 / 6000)
    rec({ staff: 'P', custKey: 'REG1', date: '2026-07-01', kaikeiTotal: 6000 }),
    rec({ staff: 'P', custKey: 'REG2', date: '2026-07-02', kaikeiTotal: 6000 }),
    rec({ staff: 'P', custKey: 'REG3', date: '2026-07-03', kaikeiTotal: 6000 }),
    rec({ staff: 'P', custKey: 'F3', date: '2026-07-04', kaikeiTotal: 12000, shohan: 'item', shohanAmount: 1200 }),
    rec({ staff: 'P', custKey: 'F4', date: '2026-07-05', kaikeiTotal: 12000 }),
    // August 2026 (= asOf month, MUST be excluded from personalBest): 10 visits,
    // every metric maxed out to prove the exclusion actually holds.
    rec({ staff: 'P', custKey: 'F5', date: '2026-08-01', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F6', date: '2026-08-02', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F7', date: '2026-08-03', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F8', date: '2026-08-04', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F9', date: '2026-08-05', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F10', date: '2026-08-06', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F11', date: '2026-08-07', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F12', date: '2026-08-08', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F13', date: '2026-08-09', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 }),
    rec({ staff: 'P', custKey: 'F14', date: '2026-08-10', kaikeiTotal: 50000, shohan: 'item', shohanAmount: 9000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-08-15' });
  const p = R.staff.find(s => s.name === 'P');
  const may = p.monthly.find(m => m.m === '2026-05');
  const jun = p.monthly.find(m => m.m === '2026-06');
  const jul = p.monthly.find(m => m.m === '2026-07');

  check('May retailBuyingVisits', may.retailBuyingVisits, 1);
  check('June retailBuyingVisits', jun.retailBuyingVisits, 2);
  check('July retailBuyingVisits', jul.retailBuyingVisits, 1);

  check('personalBest.confirmedMonths（5,6,7月のみ・8月除外）', p.personalBest.confirmedMonths, 3);
  check('personalBest.visits.v（6月5件が最大）', p.personalBest.visits.v, 5);
  check('personalBest.visits.m', p.personalBest.visits.m === '2026-06' ? 1 : 0, 1);
  check('latestIsBest.visits（7月は6月とタイ→false）', p.personalBest.latestIsBest.visits ? 1 : 0, 0);
  check('personalBest.rev.v（7月42000が最大）', p.personalBest.rev.v, 42000);
  check('personalBest.rev.m', p.personalBest.rev.m === '2026-07' ? 1 : 0, 1);
  check('latestIsBest.rev（7月は単独最大→true）', p.personalBest.latestIsBest.rev ? 1 : 0, 1);
  check('personalBest.spend.v（7月8400が最大）', p.personalBest.spend.v, 8400);
  check('personalBest.spend.m', p.personalBest.spend.m === '2026-07' ? 1 : 0, 1);
  check('latestIsBest.spend（7月は5,6月とタイせず単独最大→true）', p.personalBest.latestIsBest.spend ? 1 : 0, 1);
  // retail is amount-based (月間店販売上): May 1000, June 2000+1500=3500, July 1200
  check('personalBest.retail.v（6月3500円が最大）', p.personalBest.retail.v, 3500);
  check('personalBest.retail.m', p.personalBest.retail.m === '2026-06' ? 1 : 0, 1);
  check('latestIsBest.retail（7月1200は6月未満→false）', p.personalBest.latestIsBest.retail ? 1 : 0, 0);

  // 平均店販売上/月 = (1000+3500+1200+90000) / active4ヶ月 = 23925
  check('retail.avgMonthlyAmount', p.retail.avgMonthlyAmount, Math.round((1000 + 3500 + 1200 + 90000) / 4));
  check('regulars3（REG1-3のみ・fillerは単回来店で対象外）', p.regulars3, 3);
}

// ============================================================================
// Fixture G — シグナル皆無時の null 化 と 確定月0件時のゲート
// ============================================================================
// Staff 'Z': 2 visits, both in the same month as asOf (so 0 confirmed months),
// and no 店販データ anywhere in this compute() call (anyRetail is a
// dataset-wide flag, so a separate call isolates it from Fixture F).
h('■ Fixture G: シグナル皆無 / 確定月0件のnull化');
{
  const rows = [
    rec({ staff: 'Z', custKey: 'ZC1', date: '2026-05-05', kaikeiTotal: 5000 }),
    rec({ staff: 'Z', custKey: 'ZC2', date: '2026-05-10', kaikeiTotal: 7000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-05-20' });
  const z = R.staff.find(s => s.name === 'Z');
  check('confirmedMonths（唯一の活動月=当月→0）', z.personalBest.confirmedMonths, 0);
  check('personalBest.visits（確定月0→null）', z.personalBest.visits === null ? 1 : 0, 1);
  check('personalBest.spend（確定月0→null）', z.personalBest.spend === null ? 1 : 0, 1);
  check('personalBest.retail（店販データ皆無→null）', z.personalBest.retail === null ? 1 : 0, 1);
  check('retail.avgMonthlyAmount（店販データ皆無→null）', z.retail.avgMonthlyAmount === null ? 1 : 0, 1);
  check('regulars3（単回来店のみ→0）', z.regulars3, 0);
}

// ============================================================================
// Fixture H — Phase 4 D1: 新規/再来ミックス・人気メニュー・クーポン依存度・
// 施術/店販の月次分解・時間帯ヒートマップのクランプ
// ============================================================================
h('■ Fixture H: 新規/再来ミックス・メニュー/クーポン品質・時間帯ヒートマップ');
{
  var ROWS = [1, 2, 3, 4, 5, 6, 0];   // engine の dayOfWeek/hourDow 行順（月→日）と同じ
  function rowIndexFor(dateStr) { return ROWS.indexOf(new Date(dateStr + 'T00:00:00').getDay()); }
  const rows = [
    rec({ custKey: 'A', date: '2026-05-01', kaikeiTotal: 6000, start: 1005 }),   // A 1st visit, 10:05 (no clamp)
    rec({ custKey: 'A', date: '2026-06-01', kaikeiTotal: 6000, start: 830 }),    // A 2nd visit (repeat), 8:30 -> clamp 9
    rec({ custKey: 'B', date: '2026-06-02', kaikeiTotal: 6000, start: 2130 }),   // B 1st visit (new), 21:30 -> clamp 20
    rec({ custKey: 'C', date: '2026-06-03', kaikeiTotal: 8000, shohanAmount: 2000, menu: 'MENU-X', coupon: 'C1' }),
    rec({ custKey: 'D', date: '2026-06-04', kaikeiTotal: 5000, menu: 'MENU-X' }),
    rec({ custKey: 'E', date: '2026-06-05', kaikeiTotal: 5000, menu: 'MENU-Y' })
  ];
  const R = engine.compute(rows, { asOf: '2026-08-01' });

  const may = R.store.newMix.find(m => m.m === '2026-05');
  const jun = R.store.newMix.find(m => m.m === '2026-06');
  check('newMix 5月 new（Aの初回のみ）', may.new, 1);
  check('newMix 5月 repeat', may.repeat, 0);
  check('newMix 6月 new（B,C,D,Eの初回=4）', jun.new, 4);
  check('newMix 6月 repeat（Aの2回目のみ）', jun.repeat, 1);

  const menuX = R.trend.menuTop.find(m => m.menu === 'MENU-X');
  check('menuTop MENU-X 件数（C,D）', menuX.n, 2);
  check('menuTop MENU-X 金額（8000+5000）', menuX.amount, 13000);

  check('couponRatio（Cのみクーポン付き ÷ 全6来店）', R.trend.couponRatio, 1 / 6, 1e-9);

  const junSR = R.store.serviceRetailMonthly.find(m => m.m === '2026-06');
  check('serviceRetailMonthly 6月 retail（Cの2000のみ）', junSR.retail, 2000);
  check('serviceRetailMonthly 6月 service（30000-2000）', junSR.service, 28000);

  const HOURS = R.trend.hourLabels.map(function (s) { return parseInt(s, 10); });
  const idx9 = HOURS.indexOf(9), idx20 = HOURS.indexOf(20), idx10 = HOURS.indexOf(10);
  const rowMay1 = rowIndexFor('2026-05-01'), rowJun1 = rowIndexFor('2026-06-01'), rowJun2 = rowIndexFor('2026-06-02');
  check('hourDow: 10:05はそのまま10時', R.trend.hourDow[rowMay1][idx10], 1);
  check('hourDow: 8:30は9時にクランプ', R.trend.hourDow[rowJun1][idx9], 1);
  check('hourDow: 21:30は20時にクランプ', R.trend.hourDow[rowJun2][idx20], 1);
  const totalHourDow = R.trend.hourDow.reduce(function (s, row) { return s + row.reduce(function (a, b) { return a + b; }, 0); }, 0);
  check('hourDow 合計 = startを持つ来店数（A×2+B=3件）', totalHourDow, 3);
}

// ============================================================================
// Fixture I — Phase 4 D2: 呼び戻しリスト（周期超過）とスタッフ稼働率
// ============================================================================
// asOf = day200 (BASE=2026-01-01 からのオフセットで表現). P1/P2 は店舗全体の
// 来店周期の中央値(40日)を作るためだけの土台。Q/R は自分自身の周期(30日・
// 閾値45日)で判定、S/T は来店1回のみのため店舗中央値(40日・閾値60日)へ
// フォールバックする — 4通りすべての分岐を1件ずつ確認する。
h('■ Fixture I: 呼び戻しリスト（周期超過）とスタッフ稼働率');
{
  function addDays(base, n) {
    var d = new Date(base + 'T00:00:00'); d.setDate(d.getDate() + n);
    return d.toISOString().slice(0, 10);
  }
  const BASE = '2026-01-01';
  const rows = [
    rec({ custKey: 'P1', name: 'P1', date: addDays(BASE, 0), kaikeiTotal: 5000 }),
    rec({ custKey: 'P1', name: 'P1', date: addDays(BASE, 40), kaikeiTotal: 5000 }),
    rec({ custKey: 'P1', name: 'P1', date: addDays(BASE, 80), kaikeiTotal: 5000 }),
    rec({ custKey: 'P2', name: 'P2', date: addDays(BASE, 0), kaikeiTotal: 5000 }),
    rec({ custKey: 'P2', name: 'P2', date: addDays(BASE, 60), kaikeiTotal: 5000 }),
    rec({ custKey: 'P2', name: 'P2', date: addDays(BASE, 120), kaikeiTotal: 5000 }),
    rec({ custKey: 'Q', name: 'Q', date: addDays(BASE, 130), kaikeiTotal: 5000 }),
    rec({ custKey: 'Q', name: 'Q', date: addDays(BASE, 160), kaikeiTotal: 5000 }),   // 周期30日・経過40日(<45)→非対象
    rec({ custKey: 'R', name: 'R', date: addDays(BASE, 120), kaikeiTotal: 5000 }),
    rec({ custKey: 'R', name: 'R', date: addDays(BASE, 150), kaikeiTotal: 5000 }),   // 周期30日・経過50日(>45)→対象
    rec({ custKey: 'S', name: 'S', date: addDays(BASE, 130), kaikeiTotal: 5000 }),   // 1回のみ・経過70日(>60)→対象
    rec({ custKey: 'T', name: 'T', date: addDays(BASE, 150), kaikeiTotal: 5000 }),   // 1回のみ・経過50日(<60)→非対象
    rec({ staff: 'U', custKey: 'U1', name: 'U1', date: '2026-02-05', kaikeiTotal: 6000, start: 1000, dur: 60 }),
    rec({ staff: 'U', custKey: 'U2', name: 'U2', date: '2026-02-10', kaikeiTotal: 6000, start: 1400, dur: 90 })
  ];
  const R2 = engine.compute(rows, { asOf: addDays(BASE, 200) });
  check('store.visitCycleMedianDays（[30,30,40,40,60,60]の中央値）', R2.store.visitCycleMedianDays, 40);

  function c(key) { return R2.rfm.customers.find(function (x) { return x.name === key; }); }
  check('Q: 自分の周期30日・経過40日→非対象', c('Q').cycleOverdue ? 1 : 0, 0);
  check('Q.ownCycle（自分の周期）', c('Q').ownCycle, 30);
  check('R: 自分の周期30日・経過50日→対象', c('R').cycleOverdue ? 1 : 0, 1);
  check('S: 来店1回・店舗中央値へフォールバック・経過70日→対象', c('S').cycleOverdue ? 1 : 0, 1);
  check('S.ownCycle（店舗中央値40日にフォールバック）', c('S').ownCycle, 40);
  check('T: 来店1回・フォールバック・経過50日→非対象', c('T').cycleOverdue ? 1 : 0, 0);

  const u = R2.staff.find(function (s) { return s.name === 'U'; });
  const feb = u.utilization.find(function (m) { return m.m === '2026-02'; });
  check('utilization 2月 minutes（60+90）', feb.minutes, 150);
  // 稼働可能時間＝実稼働日（施術のあった日数）×8h×60分。U は2/5・2/10の2日稼働。
  check('utilization 2月 workDays（実稼働2日）', feb.workDays, 2);
  check('utilization 2月 capacity（2日×8h×60分＝960）', feb.capacity, 2 * 8 * 60);
  check('utilization 2月 rate（150/960）', feb.rate, 150 / (2 * 8 * 60), 1e-9);
}

// ============================================================================
// Fixture J — dur が一件も無いデータセットでは utilization を算出しない
// ============================================================================
h('■ Fixture J: durデータ皆無時は utilization = null');
{
  const rows = [
    rec({ staff: 'V', custKey: 'V1', date: '2026-03-01', kaikeiTotal: 5000 }),
    rec({ staff: 'V', custKey: 'V2', date: '2026-03-02', kaikeiTotal: 5000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-03-10' });
  const v = R.staff.find(function (s) { return s.name === 'V'; });
  check('utilization（durデータ皆無→null）', v.utilization === null ? 1 : 0, 1);
}

// ============================================================================
// Fixture K — 期間バケット売上 (revPeriods/retailPeriods) と newMix の内訳
// ============================================================================
// asOf = 2026-07-10（今月=7月）。直近3ヶ月 = 4,5,6月（今月を含まない確定3ヶ月）。
// 3月は範囲外（バケットに入らないことの検証用）。スタッフ'W'は5月に来店ゼロ
// →「来店のあった月数」で割る仕様の検証（4,6月のみ ÷2）。
h('■ Fixture K: 期間バケット売上と newMix 内訳');
{
  const rows = [
    // 3月 (範囲外): W 100,000
    rec({ staff: 'W', custKey: 'K1', name: 'K1', date: '2026-03-05', kaikeiTotal: 100000 }),
    // 4月: W 2来店・同日 (営業日1日) 計12,000 / 店販 500
    rec({ staff: 'W', custKey: 'K2', name: 'K2', date: '2026-04-10', kaikeiTotal: 5000, shohan: 'item', shohanAmount: 500 }),
    rec({ staff: 'W', custKey: 'K3', name: 'K3', date: '2026-04-10', kaikeiTotal: 7000 }),
    // 5月: 別スタッフ'V'のみ 8,000 (Wは来店ゼロ月)
    rec({ staff: 'V', custKey: 'K4', name: 'K4', date: '2026-05-15', kaikeiTotal: 8000 }),
    // 6月: W 2来店・別日 (営業日2日) 計9,000 / K1の2回目・K2の2回目
    rec({ staff: 'W', custKey: 'K1', name: 'K1', date: '2026-06-01', kaikeiTotal: 4000 }),
    rec({ staff: 'W', custKey: 'K2', name: 'K2', date: '2026-06-20', kaikeiTotal: 5000, shohan: 'item', shohanAmount: 1000 }),
    // 7月 (今月): W 1来店 3,000 / K1の3回目
    rec({ staff: 'W', custKey: 'K1', name: 'K1', date: '2026-07-05', kaikeiTotal: 3000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-10' });
  const rp = R.store.revPeriods;

  check('last3 の範囲は 4,5,6月（3月・7月は含まない）', JSON.stringify(rp.last3.months) === JSON.stringify(['2026-04', '2026-05', '2026-06']) ? 1 : 0, 1);
  // store last3: (12000+8000+9000)/3ヶ月 = 9667
  check('store last3.monthly（29000/3）', rp.last3.monthly, Math.round(29000 / 3));
  // store last3 営業日: 4/10, 5/15, 6/1, 6/20 = 4日 → 29000/4 = 7250
  check('store last3.daily（営業日4日）', rp.last3.daily, 7250);
  check('store prevMonth.monthly（6月 9000）', rp.prevMonth.monthly, 9000);
  check('store prevMonth.daily（9000/2日）', rp.prevMonth.daily, 4500);
  check('store currentMonth.monthly（7月 3000・集計中）', rp.currentMonth.monthly, 3000);
  check('store currentMonth.daily（3000/1日）', rp.currentMonth.daily, 3000);

  const w = R.staff.find(s => s.name === 'W');
  // W last3: 4月12000 + 6月9000 = 21000、来店のあった月は2ヶ月 → 10500
  check('staff W last3.monthly（21000/活動2ヶ月）', w.revPeriods.last3.monthly, 10500);
  // W last3 営業日: 4/10, 6/1, 6/20 = 3日 → 21000/3 = 7000
  check('staff W last3.daily（営業日3日）', w.revPeriods.last3.daily, 7000);

  const v = R.staff.find(s => s.name === 'V');
  // V の今月(7月)は来店ゼロ → null
  check('staff V currentMonth.monthly（来店ゼロ→null）', v.revPeriods.currentMonth.monthly === null ? 1 : 0, 1);

  // retailPeriods: last3 = (500+1000)/3活動月 = 500
  check('retailPeriods.last3（1500/3活動月）', R.store.retailPeriods.last3, 500);
  check('retailPeriods.currentMonth（7月店販なし→0/1月=0）', R.store.retailPeriods.currentMonth, 0);

  // newMix 内訳: 6月 = K1の2回目 + K2の2回目 → v2=2; 7月 = K1の3回目 → v3=1
  const jun = R.store.newMix.find(m => m.m === '2026-06');
  const jul = R.store.newMix.find(m => m.m === '2026-07');
  check('newMix 6月 v2（K1,K2の2回目）', jun.v2, 2);
  check('newMix 6月 new', jun.new, 0);
  check('newMix 7月 v3（K1の3回目）', jul.v3, 1);
  check('newMix repeat = v2+v3+v4', jun.repeat, jun.v2 + jun.v3 + jun.v4);
}

// ============================================================================
// Fixture L — 受付待ち（見込み）も来店回数（_ord）で内訳できる
// ============================================================================
// asOf = 2026-07-10（今月=7月）。P1(スタッフS1): 6月に1回目(会計済み)、7月に
// 2回目の予約(受付待ち・見込み)。P2(スタッフS1): 過去の来店なし、7月に初回の
// 予約のみ(受付待ち) → 見込みでも1回目として数えられることの検証。P3(スタッフ
// S2、別スタッフ): 5月に1回目(会計済み)、7月に2回目の予約(受付待ち) →
// スタッフ別の内訳がS1/S2で混ざらないことの検証。
h('■ Fixture L: 受付待ちの来店回数内訳（composition の expNew/expV2）');
{
  const rows = [
    rec({ staff: 'S1', custKey: 'P1', name: 'P1', date: '2026-06-01', kaikeiTotal: 6000 }),
    rec({ staff: 'S1', custKey: 'P1', name: 'P1', status: '受付待ち', date: '2026-07-20', yoyakuTotal: 6000 }),
    rec({ staff: 'S1', custKey: 'P2', name: 'P2', status: '受付待ち', date: '2026-07-25', yoyakuTotal: 5000 }),
    rec({ staff: 'S2', custKey: 'P3', name: 'P3', date: '2026-05-01', kaikeiTotal: 7000 }),
    rec({ staff: 'S2', custKey: 'P3', name: 'P3', status: '受付待ち', date: '2026-07-28', yoyakuTotal: 7000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-10' });
  const s1 = R.staff.find(s => s.name === 'S1');
  const s2 = R.staff.find(s => s.name === 'S2');
  const s1Jun = s1.composition.find(c => c.m === '2026-06');
  const s1Jul = s1.composition.find(c => c.m === '2026-07');
  const s2May = s2.composition.find(c => c.m === '2026-05');
  const s2Jul = s2.composition.find(c => c.m === '2026-07');

  check('S1 6月 new（P1の1回目・会計済み）', s1Jun.new, 1);
  check('S1 7月 expV2（P1の2回目・見込み）', s1Jul.expV2, 1);
  check('S1 7月 expNew（P2は過去来店なし→見込みでも1回目）', s1Jul.expNew, 1);
  check('S1 7月 new（会計済みの新規は0）', s1Jul.new, 0);
  check('S2 5月 new（P3の1回目・会計済み）', s2May.new, 1);
  // S1の7月 expV2 は P1のみ(=1)。S2のP3も同じ月に expV2=1 を持つため、混ざって
  // いれば2になってしまう — スタッフ別に正しく分離されていることの検証。
  check('S2 7月 expV2（P3の2回目・見込み）', s2Jul.expV2, 1);
  check('S1 7月 expV2 は S2(P3) と混ざらず1のまま', s1Jul.expV2, 1);
}

// ============================================================================
// Fixture M — 次回予約取得率: キャンセルされた予約は「別日の予約」がなければ
// 次回予約とみなさない。別日に予約（来店）があれば、途中でキャンセルが
// あっても次回予約は成立する (visitGotNext は isEffective=キャンセル以外の
// 直近来店より後の予約有無で判定するため、この仕様を満たす)。
// ============================================================================
h('■ Fixture M: キャンセル後の再予約の有無で次回予約取得を判定');
{
  const rows = [
    // A: 1/1来店 → 1/15の予約がキャンセル、他に予約なし → 次回予約取得=false
    rec({ custKey: 'A', date: '2026-01-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'A', status: 'お客様キャンセル', date: '2026-01-15' }),
    // B: 2/1来店 → 2/15の予約がキャンセル、しかし3/5に別予約（来店）あり → 次回予約取得=true
    rec({ custKey: 'B', date: '2026-02-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'B', status: 'お客様キャンセル', date: '2026-02-15' }),
    rec({ custKey: 'B', date: '2026-03-05', kaikeiTotal: 6000 }),
    // C(スタッフT): 4/1初回・4/10の2回目来店 → 4/25の予約がキャンセル、他に予約なし
    // → 2回目次回予約取得率=0
    rec({ staff: 'T', custKey: 'C', date: '2026-04-01', kaikeiTotal: 5000 }),
    rec({ staff: 'T', custKey: 'C', date: '2026-04-10', kaikeiTotal: 5000 }),
    rec({ staff: 'T', custKey: 'C', status: 'お客様キャンセル', date: '2026-04-25' }),
    // D(スタッフT): 5/1初回・5/10の2回目来店 → 5/25の予約がキャンセル、しかし
    // 6/5に別予約（来店）あり → 2回目次回予約取得率=1
    rec({ staff: 'T', custKey: 'D', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ staff: 'T', custKey: 'D', date: '2026-05-10', kaikeiTotal: 5000 }),
    rec({ staff: 'T', custKey: 'D', status: 'お客様キャンセル', date: '2026-05-25' }),
    rec({ staff: 'T', custKey: 'D', date: '2026-06-05', kaikeiTotal: 6000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-10' });
  const jan = R.store.monthly.find(m => m.m === '2026-01');
  const feb = R.store.monthly.find(m => m.m === '2026-02');
  check('1月 nextRes（Aはキャンセルのみ・再予約なし→0）', jan.nextRes, 0);
  check('2月 nextRes（Bはキャンセル後に別日来店あり→1）', feb.nextRes, 1);

  const t = R.staff.find(s => s.name === 'T');
  const apr = t.monthly.find(m => m.m === '2026-04');
  const may = t.monthly.find(m => m.m === '2026-05');
  check('4月 nextRes2（Cはキャンセルのみ・再予約なし→0）', apr.nextRes2, 0);
  check('5月 nextRes2（Dはキャンセル後に別日来店あり→1）', may.nextRes2, 1);
}

// ============================================================================
// Fixture N — 固定化率は「2回到達した顧客のうち3回目も予約した」条件付き継続率
// ============================================================================
// P, S2: Fres=3（2回到達かつ3回到達）。Q: Fres=2（2回到達のみ）。R: Fres=1（未到達）。
// 全顧客4人のうち2回到達=P,Q,S2の3人、3回到達=P,S2の2人。
// 固定化率 = 3回到達2人 ÷ 2回到達3人 = 66.7%（誤って全顧客4人で割ると50%になり、
// 区別できる値を意図的に選んでいる）。スタッフ側も同じ考え方（acqRecent内の
// 2回到達者を分母にする）で 2/3 = 0.667 になることを確認。
h('■ Fixture N: 固定化率は2回到達者に対する3回目到達の条件付き継続率');
{
  const rows = [
    rec({ staff: 'S', custKey: 'P', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ staff: 'S', custKey: 'P', date: '2026-05-10', kaikeiTotal: 5000 }),
    rec({ staff: 'S', custKey: 'P', date: '2026-06-01', kaikeiTotal: 5000 }),   // P: Fres=3
    rec({ staff: 'S', custKey: 'Q', date: '2026-06-01', kaikeiTotal: 5000 }),
    rec({ staff: 'S', custKey: 'Q', date: '2026-06-15', kaikeiTotal: 5000 }),   // Q: Fres=2
    rec({ staff: 'S', custKey: 'R', date: '2026-07-01', kaikeiTotal: 5000 }),   // R: Fres=1
    rec({ staff: 'S', custKey: 'S2', date: '2026-05-05', kaikeiTotal: 5000 }),
    rec({ staff: 'S', custKey: 'S2', date: '2026-05-20', kaikeiTotal: 5000 }),
    rec({ staff: 'S', custKey: 'S2', date: '2026-06-10', kaikeiTotal: 5000 })   // S2: Fres=3
  ];
  const R = engine.compute(rows, { asOf: '2026-08-01' });
  check('store.customers（4人）', R.store.customers, 4);
  check('store.funnel[1].people（2回到達=P,Q,S2の3人）', R.store.funnel[1].people, 3);
  check('store.funnel[2].people（3回到達=P,S2の2人）', R.store.funnel[2].people, 2);
  check('store.fixationRate（2/3=66.7%、4人分の2/4=50%ではない）', R.store.fixationRate, 66.7, 0.05);

  const s = R.staff.find(x => x.name === 'S');
  check('staff.reach2（3/4=0.75、全acqRecent基準のまま）', s.reach2, 0.75, 1e-6);
  check('staff.reach3（2/4=0.5、全acqRecent基準のまま）', s.reach3, 0.5, 1e-6);
  check('staff.fixationRate（2/3=0.667、2回到達者基準）', s.fixationRate, 2 / 3, 1e-6);
  // リピート育成力ファネル: 新規(全acqRecent)を100%とした累積到達率＝reach(n)。
  // 必ず reach2 >= reach3 >= reach4 と右肩下がりになる（前段の継続を掛け合わせた累積）。
  check('staff.reach2 >= reach3 >= reach4（累積で単調減少）', (s.reach2 >= s.reach3 && s.reach3 >= s.reach4) ? 1 : 0, 1);
}

// ============================================================================
// Fixture Z — 税抜換算（options.taxRate）。金額ソース1か所で割るので、売上・客単価
// など全金額が税抜になり、taxRate 未指定なら税込のまま（validate.js が引き続き合格）。
// ============================================================================
h('■ Fixture Z: 税抜換算（options.taxRate=0.1）');
{
  const rows = [
    rec({ custKey: 'A', date: '2026-05-01', kaikeiTotal: 11000 }),
    rec({ custKey: 'A', date: '2026-05-20', kaikeiTotal: 5500 }),
    rec({ custKey: 'B', status: '受付待ち', date: '2026-08-01', yoyakuTotal: 3300 })
  ];
  const incl = engine.compute(rows, { asOf: '2026-07-03' });
  const excl = engine.compute(rows, { asOf: '2026-07-03', taxRate: 0.1 });
  check('税込 revenueActual（11000+5500）', incl.store.revenueActual, 16500);
  check('税抜 revenueActual（÷1.1）', excl.store.revenueActual, 15000, 1e-6);
  check('税抜 revenueExpected（3300÷1.1）', excl.store.revenueExpected, 3000, 1e-6);
  check('税込/税抜 比 = 1.1', incl.store.revenueActual / excl.store.revenueActual, 1.1, 1e-9);
  check('meta.taxExcluded（税抜時 true）', excl.meta.taxExcluded ? 1 : 0, 1);
  check('meta.taxExcluded（未指定時 false）', incl.meta.taxExcluded ? 1 : 0, 0);
  check('meta.taxRate（税抜時 0.1）', excl.meta.taxRate, 0.1, 1e-9);
}

// ============================================================================
// Fixture O — 基準日(meta.asOf)はタイムゾーンに依存しない
// ============================================================================
// parseDate はローカル深夜0時の Date を作るため、toISOString()（UTC変換）で
// 文字列化すると UTC より東の地域では前日にずれる（日本では 2026-07-03 指定が
// 「基準日 7月2日」と表示されていた実バグ）。テスト実行マシンのタイムゾーンに
// 関係なく検出できるよう、TZ=Asia/Tokyo の子プロセスでエンジンを実行して検証。
h('■ Fixture O: meta.asOf は日本時間でも指定日のまま（UTC変換で前日にずれない）');
{
  const { execFileSync } = require('child_process');
  const script = `
    const path = require('path');
    const engine = require(path.join(${JSON.stringify(__dirname)}, '..', 'assets', 'js', 'engine.js'));
    const rows = [{ status: '会計済み', staff: 's', route: '直接来店', custKey: 'A', name: null, gender: null,
      first: null, shimei: null, yoyakuTotal: null, payPlanned: null, kaikeiTotal: 5000,
      shohan: null, shohanCat: null, shohanAmount: null, date: '2026-06-01' }];
    process.stdout.write(engine.compute(rows, { asOf: '2026-07-03' }).meta.asOf);
  `;
  const got = execFileSync(process.execPath, ['-e', script], { env: Object.assign({}, process.env, { TZ: 'Asia/Tokyo' }) }).toString();
  check('TZ=Asia/Tokyo でも meta.asOf は 2026-07-03', got === '2026-07-03' ? 1 : 0, 1, 0);
  if (got !== '2026-07-03') console.log(`         got=${JSON.stringify(got)}`);
}

// ============================================================================
// Fixture T — 固定化率の分母は「実際に2回来店した顧客」（オーナー確定 2026-08-13）。
// 分母＝Fvis>=2、分子＝そのうち Fres>=3（3回目の予約あり・受付待ち含む）。
// 「2回目まで来てくれた方が、その来店で次を取れたか」という接客の成果を測る。
// リピート率（予約ベース・Fres>=2）とは分母の基準が異なる。
// ============================================================================
// C1: 実来店2回＋3回目の受付待ち → Fvis=2, Fres=3 → 分母○ 分子○
// C2: 実来店2回のみ           → Fvis=2, Fres=2 → 分母○ 分子×
// C3: 実来店1回＋2回目3回目の受付待ち → Fvis=1 → 分母×（まだ2回来ていない）
// 固定化率 = 分子1(C1) ÷ 分母2(C1,C2) = 50%。
// 予約ベース分母(Fres>=2)なら 2/3≒66.7% になるため、両定義を確実に区別できる。
h('■ Fixture T: 固定化率の分母＝実来店2回・分子＝そのうち3回目予約あり');
{
  const rows = [
    rec({ custKey: 'C1', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'C1', date: '2026-05-20', kaikeiTotal: 5000 }),
    rec({ custKey: 'C1', status: '受付待ち', date: '2026-07-20', yoyakuTotal: 5000 }),
    rec({ custKey: 'C2', date: '2026-05-02', kaikeiTotal: 5000 }),
    rec({ custKey: 'C2', date: '2026-05-22', kaikeiTotal: 5000 }),
    rec({ custKey: 'C3', date: '2026-05-03', kaikeiTotal: 5000 }),
    rec({ custKey: 'C3', status: '受付待ち', date: '2026-07-21', yoyakuTotal: 5000 }),
    rec({ custKey: 'C3', status: '受付待ち', date: '2026-08-21', yoyakuTotal: 5000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  check('固定化率 分母（実来店2回: C1,C2）', R.store.fixDenom, 2);
  check('固定化率 分子（実来店2回かつ3回目予約あり: C1）', R.store.fixNumer, 1);
  check('固定化率 = 1/2 = 50%', R.store.fixationRate, 50.0, 0.05);
  // リピート率は従来どおり予約ベース（C3 は来店1回でも2回目の予約があるので到達）
  check('リピート率 分子（Fres>=2 は C1,C2,C3 の3人）', R.store.repeatNumer, 3);
  check('まだ2回来ていない C3 は固定化率の分母に入らない', R.store.fixDenom < R.store.repeatNumer ? 1 : 0, 1);
}

// ============================================================================
// Fixture U — キャンセルと再予約の扱い（オーナー確認事項）。
//
// キャンセルは「予約が無い」ものとして扱う。厳密には、キャンセル行が分子から
// 何かを引くのではなく、キャンセルされた予約はそもそも有効予約(Fres)に数えない。
// 結果として「3回目をキャンセルしたら分子から外れ、取り直したら分子に戻る」
// という挙動になる。取り直しの経路（これから来店／既に来店済み）は問わない。
// ============================================================================
// X: 来店2回 → 3回目をキャンセル → 取り直しなし        → Fres=2 → 分子×
// Y: 来店2回 → 3回目をキャンセル → 別日に受付待ちで再予約 → Fres=3 → 分子○
// Z: 来店2回 → 3回目をキャンセル → 別日に来店（会計済み） → Fres=3 → 分子○
// W: 来店2回 → 3回目をキャンセル → 再予約したがその日も過ぎて未処理(受付待ちの
//    まま基準日以前) → 滞留として有効予約に数えないため Fres=2 → 分子×
// 分母はいずれも Fres>=2 で4人全員。分子は Y,Z の2人 → 固定化率 2/4 = 50%。
h('■ Fixture U: キャンセルは分子から外し、取り直せば分子に戻す');
{
  const rows = [
    rec({ custKey: 'X', date: '2026-05-01', kaikeiTotal: 6000 }),
    rec({ custKey: 'X', date: '2026-05-20', kaikeiTotal: 6000 }),
    rec({ custKey: 'X', status: 'お客様キャンセル', date: '2026-06-10' }),

    rec({ custKey: 'Y', date: '2026-05-02', kaikeiTotal: 6000 }),
    rec({ custKey: 'Y', date: '2026-05-21', kaikeiTotal: 6000 }),
    rec({ custKey: 'Y', status: 'お客様キャンセル', date: '2026-06-11' }),
    rec({ custKey: 'Y', status: '受付待ち', date: '2026-08-01', yoyakuTotal: 6000 }),   // これから来店

    rec({ custKey: 'Z', date: '2026-05-03', kaikeiTotal: 6000 }),
    rec({ custKey: 'Z', date: '2026-05-22', kaikeiTotal: 6000 }),
    rec({ custKey: 'Z', status: 'サロンキャンセル', date: '2026-06-12' }),
    rec({ custKey: 'Z', date: '2026-06-20', kaikeiTotal: 6000 }),                       // 取り直して来店済み

    rec({ custKey: 'W', date: '2026-05-04', kaikeiTotal: 6000 }),
    rec({ custKey: 'W', date: '2026-05-23', kaikeiTotal: 6000 }),
    rec({ custKey: 'W', status: '無断キャンセル', date: '2026-06-13' }),
    rec({ custKey: 'W', status: '受付待ち', date: '2026-06-25', yoyakuTotal: 6000 })     // 基準日以前＝未処理で滞留
  ];
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  check('分母（2回目に到達 X,Y,Z,W の4人）', R.store.fixDenom, 4);
  check('分子（取り直しのある Y,Z の2人）', R.store.fixNumer, 2);
  check('固定化率 = 2/4 = 50.0%', R.store.fixationRate, 50.0, 0.05);
  check('キャンセル4件があっても分母は4人のまま', R.store.fixDenom, 4);
  check('受付待ちのまま日付が過ぎた行は滞留として除外（W の1件）', R.store.staleExcluded, 1);

  // 顧客ごとに単独で計算し、1人ずつ分子に入るかを確定させる
  const solo = function (key) {
    const one = rows.filter(function (r) { return r.custKey === key; });
    const S = engine.compute(one, { asOf: '2026-07-03' }).store;
    return S.fixDenom === 1 ? S.fixNumer : -1;   // 分母に入っていれば分子(0/1)、入らなければ -1
  };
  check('X: キャンセルのみ・取り直しなし → 分子に入らない', solo('X'), 0);
  check('Y: 取り直して「これから来店」 → 分子に入る', solo('Y'), 1);
  check('Z: 取り直して「既に来店済み」 → 分子に入る', solo('Z'), 1);
  check('W: 取り直しが未処理のまま日付超過 → 分子に入らない', solo('W'), 0);
}

// ============================================================================
// Fixture V — ファネルの到達バーは予約ベース(Fres>=n)、段間の継続率も同じ
// 予約ベース（次の段の到達 ÷ この段の到達）で、棒の減り方とそのまま一致する
// ことを固定する（オーナー確定・2026-09-05）。固定化率（分母 Fvis>=2）は別の
// 指標として従来どおり残る。
// ============================================================================
// A: 実来店3回 → Fvis=3, Fres=3
// B: 実来店2回＋3回目受付待ち → Fvis=2, Fres=3
// C: 実来店2回のみ → Fvis=2, Fres=2
// D: 実来店1回＋2回目受付待ち(来店前) → Fvis=1, Fres=2
// n=2段: 到達people(Fres>=2)=4人(A,B,C,D)、継続母数(Fvis>=2)=3人(A,B,C)、
//   継続分子(Fvis>=2 かつ Fres>=3)=2人(A,B) → 継続 2/3 ≒ 66.7%。
h('■ Fixture V: ファネルの到達バーも継続率も予約ベース（棒の減り方と一致）');
{
  const rows = [
    rec({ custKey: 'A', date: '2026-05-01', kaikeiTotal: 6000 }),
    rec({ custKey: 'A', date: '2026-05-10', kaikeiTotal: 6000 }),
    rec({ custKey: 'A', date: '2026-05-20', kaikeiTotal: 6000 }),
    rec({ custKey: 'B', date: '2026-05-02', kaikeiTotal: 6000 }),
    rec({ custKey: 'B', date: '2026-05-12', kaikeiTotal: 6000 }),
    rec({ custKey: 'B', status: '受付待ち', date: '2026-08-02', yoyakuTotal: 6000 }),
    rec({ custKey: 'C', date: '2026-05-03', kaikeiTotal: 6000 }),
    rec({ custKey: 'C', date: '2026-05-13', kaikeiTotal: 6000 }),
    rec({ custKey: 'D', date: '2026-05-04', kaikeiTotal: 6000 }),
    rec({ custKey: 'D', status: '受付待ち', date: '2026-08-04', yoyakuTotal: 6000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  const n2 = R.store.funnel[1];   // 2回段
  check('2回 到達人数（予約ベース Fres>=2: A,B,C,D）', n2.people, 4);
  // 継続率は棒と同じ予約ベース: 次の段の到達 ÷ この段の到達（オーナー確定・2026-09-05）。
  // 以前は分母だけ実来店ベース（Fvis>=2）にしていたため、棒の減り方と継続率が食い違って
  // 見えていた。固定化率（分母 Fvis>=2）とは別物として扱う。
  check('2→3 継続母数 = 2回到達人数（予約ベース: A,B,C,D）', n2.contDen, 4);
  check('2→3 継続分子 = 3回到達人数（Fres>=3: A,B）', n2.contNum, 2);
  check('2→3 継続率 = 2/4 = 50%', n2.cont, 0.5, 1e-9);
  check('継続率 = 次段の到達 ÷ この段の到達（棒の減り方と一致）', n2.cont, R.store.funnel[2].people / n2.people, 1e-9);
  check('固定化率は従来どおり実来店ベース（A,B / A,B,C = 66.7%）', R.store.fixationRate, 200 / 3, 0.05);
  // 段の数はデータに応じて決まる（この fixture の最大は A の3回）
  check('段の数 = 予約ベースで一番多く到達している人の回数（3）', R.store.funnel.length, 3);
  check('最後の段は打ち切りではない', !!R.store.funnel[2].open, false);
  check('最後の段の継続率は null（0%ではなく「無い」）', R.store.funnel[2].cont === null, true);
  check('最後の段の分母・分子も無い', R.store.funnel[2].contDen === null && R.store.funnel[2].contNum === null, true);
  // 期待来店回数（予測LTV）は段が増減しても 1〜5回の到達率の合計に固定
  check('期待来店回数 = 1〜5回到達率の合計', R.store.ltv.expectedVisits,
    Math.round(R.store.funnel.slice(0, 5).reduce((a, f) => a + f.reach, 0) * 100) / 100, 1e-9);
}

// ============================================================================
// Fixture V2 — ファネルの段数の上限（10段）と「N回以上」の打ち切り。
// 12回来ている人が1人いても、段は10までで、10段目は「10回以上」（open=true）。
{
  h('■ Fixture V2: ファネルの段数上限と「N回以上」');
  const rows = [];
  for (let i = 0; i < 12; i++) rows.push(rec({ custKey: 'Z', date: '2026-0' + (1 + Math.floor(i / 4)) + '-' + String(1 + (i % 4) * 7).padStart(2, '0'), kaikeiTotal: 5000 }));
  rows.push(rec({ custKey: 'Y', date: '2026-05-01', kaikeiTotal: 5000 }));
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  check('段の数は上限の10で打ち切る', R.store.funnel.length, 10);
  check('10段目は「10回以上」（open=true）', R.store.funnel[9].open, true);
  check('10段目の到達人数は10回以上来た人（Z）', R.store.funnel[9].people, 1);
  check('9段目は打ち切りではない', !!R.store.funnel[8].open, false);
  // 予測LTVの期待来店回数は段が増えても「1〜5回の到達率の合計」に固定する。
  // reach: 1回=1.0、2回以降=0.5（Zだけ）→ 5段まで=3.0、10段すべてなら 5.5 になってしまう。
  check('期待来店回数は段が増えても1〜5回の合計に固定（3.0、10段合計5.5ではない）', R.store.ltv.expectedVisits, 3.0, 0.005);
}

// ============================================================================
// Fixture V3 — 段数の境界と「段数は予約ベース（Fres）で決まる」ことの固定。
// ============================================================================
h('■ Fixture V3: 段数の境界（ちょうど10回）と Fres 駆動');
{
  // P: ちょうど10回来店 → 10段・打ち切りではない（open=false）。
  const rows = [];
  for (let i = 0; i < 10; i++) rows.push(rec({ custKey: 'P', date: '2026-0' + (1 + Math.floor(i / 4)) + '-' + String(1 + (i % 4) * 7).padStart(2, '0'), kaikeiTotal: 5000 }));
  rows.push(rec({ custKey: 'Q', date: '2026-05-01', kaikeiTotal: 5000 }));
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  check('ちょうど10回なら10段', R.store.funnel.length, 10);
  check('ちょうど10回の10段目は「10回以上」ではない（open=false）', !!R.store.funnel[9].open, false);
  check('10段目の到達人数（P）', R.store.funnel[9].people, 1);

  // S: 来店1回＋今後の受付待ち3件 → Fvis=1・Fres=4。T: 来店2回 → Fvis=2。
  // 段数は maxFres(=4) で決まる（maxFvis(=2) ではない）。
  const rows2 = [
    rec({ custKey: 'S', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'S', status: '受付待ち', date: '2026-07-10', yoyakuTotal: 5000 }),
    rec({ custKey: 'S', status: '受付待ち', date: '2026-08-10', yoyakuTotal: 5000 }),
    rec({ custKey: 'S', status: '受付待ち', date: '2026-09-10', yoyakuTotal: 5000 }),
    rec({ custKey: 'T', date: '2026-05-02', kaikeiTotal: 5000 }),
    rec({ custKey: 'T', date: '2026-06-02', kaikeiTotal: 5000 })
  ];
  const R2 = engine.compute(rows2, { asOf: '2026-07-03' });
  check('段数は予約ベースの最大（S の Fres=4）で決まる', R2.store.funnel.length, 4);
  check('4段目の到達は S（今後の予約で到達）', R2.store.funnel[3].people, 1);
  check('2段目の到達は S,T', R2.store.funnel[1].people, 2);
}

// ============================================================================
// Fixture V4 — 「実際に来店しなかった予約は到達に数えない」（オーナー・2026-09-05）
//   キャンセル・無断キャンセルは段に数えず、キャンセル後に取り直せば数える。
// ============================================================================
h('■ Fixture V4: キャンセル・無断キャンセルは到達に数えない');
{
  const rows = [
    // U: 来店2回 ＋ 3回目が無断キャンセル → Fres=2（3回には到達していない）
    rec({ custKey: 'U', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'U', date: '2026-05-20', kaikeiTotal: 5000 }),
    rec({ custKey: 'U', status: '無断キャンセル', date: '2026-06-10', yoyakuTotal: 5000 }),
    // V: 来店2回 ＋ お客様キャンセル ＋ 取り直し（受付待ち） → Fres=3（取り直した予約で到達）
    rec({ custKey: 'V', date: '2026-05-02', kaikeiTotal: 5000 }),
    rec({ custKey: 'V', date: '2026-05-22', kaikeiTotal: 5000 }),
    rec({ custKey: 'V', status: 'お客様キャンセル', date: '2026-06-12', yoyakuTotal: 5000 }),
    rec({ custKey: 'V', status: '受付待ち', date: '2026-07-15', yoyakuTotal: 5000 }),
    // W: 来店2回 ＋ サロンキャンセル（取り直しなし） → Fres=2
    rec({ custKey: 'W', date: '2026-05-03', kaikeiTotal: 5000 }),
    rec({ custKey: 'W', date: '2026-05-23', kaikeiTotal: 5000 }),
    rec({ custKey: 'W', status: 'サロンキャンセル', date: '2026-06-13', yoyakuTotal: 5000 }),
    // X: 来店3回 ＋ 4回目が無断キャンセル → Fres=3（4回には到達していない）
    rec({ custKey: 'X', date: '2026-04-01', kaikeiTotal: 5000 }),
    rec({ custKey: 'X', date: '2026-04-21', kaikeiTotal: 5000 }),
    rec({ custKey: 'X', date: '2026-05-11', kaikeiTotal: 5000 }),
    rec({ custKey: 'X', status: '無断キャンセル', date: '2026-06-01', yoyakuTotal: 5000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  const f = R.store.funnel;
  check('段数は3（X の無断キャンセルは4回目に数えない）', f.length, 3);
  check('2回 到達 = U,V,W,X', f[1].people, 4);
  check('3回 到達 = V（取り直し）と X のみ。U,W のキャンセルは数えない', f[2].people, 2);
  check('2→3 継続率 = 2/4', f[1].cont, 0.5);
  // 1人ずつ切り出して段数で確認（U: 無断キャンセルは数えず2段、V: 取り直しで3段）
  const onlyU = engine.compute(rows.filter(function (r) { return r.custKey === 'U'; }), { asOf: '2026-07-03' });
  const onlyV = engine.compute(rows.filter(function (r) { return r.custKey === 'V'; }), { asOf: '2026-07-03' });
  check('無断キャンセルは到達に数えない（U だけなら2段）', onlyU.store.funnel.length, 2);
  check('取り直した予約は到達に数える（V だけなら3段）', onlyV.store.funnel.length, 3);
}

// Fixture V3 — 誰も到達していない段では継続率を定義しない（0人÷0人を出さない）。
// 来店客が1人だけ（2回目なし）: 1段目は 0/1 = 0%、2段目は「無い」。
// 来店客が0人（受付待ちのみ）: 1段目から分母も分子も無い。
{
  h('■ Fixture V3: 人がいない段の継続率');
  const R1 = engine.compute([rec({ custKey: 'A', date: '2026-05-01', kaikeiTotal: 5000 })], { asOf: '2026-07-03' });
  check('来店1人・2回目なし: 段は最低2つ', R1.store.funnel.length, 2);
  check('1段目の継続率は 0/1 = 0（null ではない）', R1.store.funnel[0].cont, 0);
  check('1段目の分母=1・分子=0', R1.store.funnel[0].contDen === 1 && R1.store.funnel[0].contNum === 0, true);
  check('2段目（最終段）は継続率なし', R1.store.funnel[1].cont === null && R1.store.funnel[1].contDen === null, true);
  const R0 = engine.compute([rec({ status: '受付待ち', custKey: 'F', date: '2026-07-10', yoyakuTotal: 5000 })], { asOf: '2026-07-03' });
  check('来店0人: 1段目の人数は0', R0.store.funnel[0].people, 0);
  check('来店0人: 1段目の継続率・分母・分子はすべて無い（0人÷0人を出さない）',
    R0.store.funnel[0].cont === null && R0.store.funnel[0].contDen === null && R0.store.funnel[0].contNum === null, true);
  check('来店0人でもリピート率は0で落ちない', R0.store.repeatRate, 0);
}

// ============================================================================
// Fixture W — 店舗全体の予約ベース内訳(store.composition): 実績(new/v2/v3/v4)は
// newMix と一致し、見込み(expNew/expV2/expV3/expV4)は受付待ちの予約を加算する。
// スタッフ別 composition と同じロジックの店舗全体版（概要タブ「月次 予約数の比較」用）。
// ============================================================================
// C1: 5月に初回来店(new) → 6月に2回目来店(v2、実績)
// C2: 5月に初回来店(new) → 7月に2回目の予約が受付待ち(expV2、見込み)
// C3: 6月に初回来店(new)
h('■ Fixture W: 店舗全体の予約ベース内訳(composition)');
{
  const rows = [
    rec({ custKey: 'C1', date: '2026-05-01', kaikeiTotal: 6000 }),
    rec({ custKey: 'C1', date: '2026-06-01', kaikeiTotal: 6000 }),
    rec({ custKey: 'C2', date: '2026-05-02', kaikeiTotal: 6000 }),
    rec({ custKey: 'C2', status: '受付待ち', date: '2026-07-10', yoyakuTotal: 6000 }),
    rec({ custKey: 'C3', date: '2026-06-03', kaikeiTotal: 6000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  const may = R.store.composition.find(function (c) { return c.m === '2026-05'; });
  const jun = R.store.composition.find(function (c) { return c.m === '2026-06'; });
  const jul = R.store.composition.find(function (c) { return c.m === '2026-07'; });
  check('5月 new（実績: C1,C2）', may.new, 2);
  check('5月 v2〜v4・見込みは全て0', may.v2 + may.v3 + may.v4 + may.expNew + may.expV2 + may.expV3 + may.expV4, 0);
  check('6月 new（実績: C3）', jun.new, 1);
  check('6月 v2（実績: C1の2回目来店）', jun.v2, 1);
  check('7月 expV2（見込み: C2の2回目・受付待ち予約）', jul.expV2, 1);
  check('7月 new〜v4（実績）は全て0', jul.new + jul.v2 + jul.v3 + jul.v4, 0);
  var mismatch = R.store.composition.filter(function (c, i) {
    var n = R.store.newMix[i];
    return c.new !== n.new || c.v2 !== n.v2 || c.v3 !== n.v3 || c.v4 !== n.v4;
  });
  check('composition の実績値(new/v2/v3/v4)は全月 newMix と一致', mismatch.length, 0);
}

// ============================================================================
// Fixture AA — 直近30日の日次売上（store.dailyRevenue）
// ============================================================================
h('■ Fixture AA: 直近30日の日次売上（会計済み実績・客数）');
{
  const rows = [
    rec({ custKey: 'A', date: '2026-07-17', kaikeiTotal: 10000, shohanAmount: 3000 }),   // asOf 当日・2件・店販3000
    rec({ custKey: 'B', date: '2026-07-17', kaikeiTotal: 5000 }),
    rec({ custKey: 'C', date: '2026-07-10', kaikeiTotal: 8000 }),    // 7日前・店販なし
    rec({ custKey: 'D', date: '2026-06-18', kaikeiTotal: 9000 }),    // 29日前（範囲内の端）
    rec({ custKey: 'E', date: '2026-06-17', kaikeiTotal: 7000 }),    // 30日前（範囲外）
    rec({ custKey: 'F', date: '2026-07-20', status: '受付待ち', yoyakuTotal: 12000 })  // 未来の見込み（除外）
  ];
  const R = engine.compute(rows, { asOf: '2026-07-17' });
  const d = R.store.dailyRevenue;
  check('dailyRevenue は30日ぶん', d.length, 30);
  const last = d[d.length - 1];
  check('末尾は基準日（月=7）', last.month, 7);
  check('末尾は基準日（日=17）', last.day, 17);
  check('末尾は基準日（isAsOf）', last.isAsOf ? 1 : 0, 1);
  check('基準日の売上（10000+5000）', last.rev, 15000);
  check('基準日の客数（2件）', last.count, 2);
  check('基準日の店販売上（3000）', last.retail, 3000);
  const jul10 = d.filter(function (x) { return x.month === 7 && x.day === 10; })[0];
  check('店販の無い日は retail=0', jul10.retail, 0);
  const first = d[0];
  check('先頭は29日前（月=6）', first.month, 6);
  check('先頭は29日前（日=18）', first.day, 18);
  check('先頭（6/18）の売上', first.rev, 9000);
  check('30日前（6/17）は範囲外＝合計に含まれない', d.some(function (x) { return x.month === 6 && x.day === 17; }) ? 1 : 0, 0);
  check('受付待ち（見込み）は日次売上に含めない', d.reduce(function (s, x) { return s + x.rev; }, 0), 15000 + 8000 + 9000);
  check('来店の無い日は rev=0/count=0', d.filter(function (x) { return x.rev === 0 && x.count === 0; }).length, 27);
  check('過去日は isFuture=false', d.every(function (x) { return x.isFuture === false; }) ? 1 : 0, 1);

  // 今後1ヶ月の受付待ち予約（基準日の翌日から30日）
  const up = R.store.upcomingReservations;
  check('upcomingReservations は30日ぶん', up.length, 30);
  check('先頭は基準日の翌日（7/18）', up[0].month * 100 + up[0].day, 718);
  check('末尾は基準日の30日後（8/16）', up[29].month * 100 + up[29].day, 816);
  check('未来日は isFuture=true', up.every(function (x) { return x.isFuture === true; }) ? 1 : 0, 1);
  const jul20 = up.filter(function (x) { return x.month === 7 && x.day === 20; })[0];
  check('7/20 の受付待ち予約件数（F の1件）', jul20.resCount, 1);
  check('7/20 の受付待ち予約金額（12000）', jul20.resAmount, 12000);
  check('予約の無い日は resCount=0 / resAmount=0', up.filter(function (x) { return x.resCount === 0 && x.resAmount === 0; }).length, 29);
  check('未来日に会計済み実績は混ざらない（rev合計0）', up.reduce(function (s, x) { return s + x.rev; }, 0), 0);

  // 年商カード用の全期間日次（dailyAll）
  const all = R.store.dailyAll;
  check('dailyAll は ymd 昇順', all.every(function (x, i) { return i === 0 || all[i - 1].ymd < x.ymd; }) ? 1 : 0, 1);
  // dailyAll は30日窓ではなく全期間。E(6/17) も含むので実績5件・39000 が全量。
  const sumRev = function (from, to) {
    return all.reduce(function (s, x) { return x.ymd >= from && x.ymd <= to ? s + x.rev : s; }, 0);
  };
  check('dailyAll の会計済み売上合計＝全期間の実績売上', all.reduce(function (s, x) { return s + x.rev; }, 0), 39000);
  check('dailyAll の会計件数合計＝全来店数', all.reduce(function (s, x) { return s + x.count; }, 0), 5);
  check('dailyAll の受付待ち金額合計＝見込み売上', all.reduce(function (s, x) { return s + x.resAmount; }, 0), 12000);
  check('dailyAll の受付待ち件数合計', all.reduce(function (s, x) { return s + x.resCount; }, 0), 1);
  check('年商（2026/1/1〜12/31）＝全期間と一致（データが2026年のみ）', sumRev(20260101, 20261231), 39000);
  check('前年（2025）に絞ると0', sumRev(20250101, 20251231), 0);
  check('期間を6/18〜7/17に絞ると32000（30日窓と一致）', sumRev(20260618, 20260717), 32000);
  check('期間を7月のみに絞ると23000（A,B,C）', sumRev(20260701, 20260731), 23000);
  check('dailyAll の ymd は y/m/d と一致', all.every(function (x) { return x.ymd === x.y * 10000 + x.m * 100 + x.d; }) ? 1 : 0, 1);
}

// ============================================================================
// Fixture BB — スタッフ月別リピート率・固定化率（staff[].repeatFixMonthly）
// ============================================================================
h('■ Fixture BB: スタッフ月別リピート率・固定化率の推移（獲得月コホート）');
{
  const rows = [
    // momo が5月に獲得した3人: X→2回到達(Fres2)かつ3回到達(Fvis2&Fres3), Y→2回到達のみ, Z→未到達
    rec({ custKey: 'X', staff: 'momo', date: '2026-05-02', kaikeiTotal: 5000 }),
    rec({ custKey: 'X', staff: 'momo', date: '2026-05-20', kaikeiTotal: 5000 }),   // X: Fvis2
    rec({ custKey: 'X', staff: 'momo', date: '2026-06-10', kaikeiTotal: 5000 }),   // X: Fvis3, Fres3 → 固定化分子
    rec({ custKey: 'Y', staff: 'momo', date: '2026-05-05', kaikeiTotal: 5000 }),
    rec({ custKey: 'Y', staff: 'momo', date: '2026-06-05', kaikeiTotal: 5000 }),   // Y: Fvis2, Fres2（3回目なし）
    rec({ custKey: 'Z', staff: 'momo', date: '2026-05-09', kaikeiTotal: 5000 }),   // Z: Fvis1 → 未到達
    // aoi が6月に獲得した1人（別スタッフ・別月であることの確認用）
    rec({ custKey: 'W', staff: 'aoi', date: '2026-06-03', kaikeiTotal: 5000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-08-01' });
  const momo = R.staff.filter(function (s) { return s.name === 'momo'; })[0];
  const may = momo.repeatFixMonthly.filter(function (m) { return m.m === '2026-05'; })[0];
  // 人数（分母・分子）は母数の大小にかかわらず保持する
  check('momo 5月コホート人数（X,Y,Z=3人）', may.cohortN, 3);
  check('momo 5月 2回到達人数（X,Y=2人）', may.reach2N, 2);
  check('momo 5月 固定化率の母数（Fvis>=2 は X,Y=2人）', may.fix2N, 2);
  check('momo 5月 固定化率の分子（Fvis>=2 かつ Fres>=3 は X=1人）', may.fix3N, 1);
  // 率は母数5人未満だと出さない（1人の挙動が100%・0%に化けるのを防ぐ）
  check('momo 5月リピート率は母数3人なので出さない', may.repeat, null);
  check('momo 5月固定化率は母数2人なので出さない（1/2=50%と出さない）', may.fix, null);
  const momoJun = momo.repeatFixMonthly.filter(function (m) { return m.m === '2026-06'; })[0];
  check('momo 6月コホートは0人 → repeat=null', momoJun.repeat, null);
  check('momo 6月コホートは0人 → fix=null', momoJun.fix, null);
  const aoi = R.staff.filter(function (s) { return s.name === 'aoi'; })[0];
  const aoiJun = aoi.repeatFixMonthly.filter(function (m) { return m.m === '2026-06'; })[0];
  check('aoi 6月コホート人数（W=1人）', aoiJun.cohortN, 1);
  check('aoi 6月リピート率は母数1人なので出さない', aoiJun.repeat, null);
  check('aoi 6月固定化率（Fvis>=2 が0人 → null）', aoiJun.fix, null);
}

// ============================================================================
// Fixture CC — 母数が小さい月の率を出さない（「固定化率100%」の再発防止）
// 分母が1〜2人だと 1/1＝100% となり、1人の挙動が実態と懸け離れた率に化ける。
// 母数5人未満は率を出さず、5人以上になった月から出すことを確認する。
// ============================================================================
h('■ Fixture CC: 母数の小さい月は率を出さない（固定化率100%の再発防止）');
{
  // 6月: aoi が2人獲得し、2人とも3回来店 → 素朴に計算すると固定化率 2/2 = 100%
  // 7月: aoi が6人獲得し、6人とも2回来店・うち3人が3回目予約 → 3/6 = 50%（母数6人）
  const rows = [];
  ['A1', 'A2'].forEach(function (k, i) {
    rows.push(rec({ custKey: k, staff: 'aoi', date: '2026-06-0' + (i + 1), kaikeiTotal: 5000 }));
    rows.push(rec({ custKey: k, staff: 'aoi', date: '2026-06-1' + (i + 1), kaikeiTotal: 5000 }));
    rows.push(rec({ custKey: k, staff: 'aoi', date: '2026-06-2' + (i + 1), kaikeiTotal: 5000 }));
  });
  for (var i = 0; i < 6; i++) {
    var k = 'B' + i;
    rows.push(rec({ custKey: k, staff: 'aoi', date: '2026-07-0' + (i + 1), kaikeiTotal: 5000 }));
    rows.push(rec({ custKey: k, staff: 'aoi', date: '2026-07-1' + (i + 1), kaikeiTotal: 5000 }));
    if (i < 3) rows.push(rec({ custKey: k, staff: 'aoi', date: '2026-07-2' + (i + 1), kaikeiTotal: 5000 }));
  }
  // 番兵: 未来の受付待ち（来店実績なし＝コホートに影響しない）。このFixtureは
  // 「予約データモード（hasFuture=true）」の挙動を検証するためのもので、これが
  // 無いと会計明細のみモードに落ちて45日の成熟ガードが働いてしまう。
  rows.push(rec({ custKey: 'SENTINEL', staff: 'aoi', status: '受付待ち', date: '2026-12-31', yoyakuTotal: 5000 }));
  const R = engine.compute(rows, { asOf: '2026-09-01' });
  const aoi = R.staff.filter(function (s) { return s.name === 'aoi'; })[0];
  const jun = aoi.repeatFixMonthly.filter(function (m) { return m.m === '2026-06'; })[0];
  const jul = aoi.repeatFixMonthly.filter(function (m) { return m.m === '2026-07'; })[0];

  check('6月: 固定化の分母は2人', jun.fix2N, 2);
  check('6月: 固定化の分子も2人（素朴に割ると100%）', jun.fix3N, 2);
  check('6月: 母数2人なので固定化率は出さない（100%と表示しない）', jun.fix, null);
  check('6月: 母数2人なのでリピート率も出さない', jun.repeat, null);

  check('7月: コホート6人', jul.cohortN, 6);
  check('7月: 固定化の分母6人・分子3人', jul.fix2N * 10 + jul.fix3N, 63);
  check('7月: 母数5人以上なので固定化率を出す（3/6=0.5）', jul.fix, 0.5);
  check('7月: 母数5人以上なのでリピート率を出す（6/6=1）', jul.repeat, 1);

  // 集計途中の当月も、母数が足りていれば率を出す（オーナー要望）。予約ベースなので
  // 当月でも測定でき、partial フラグでUI側が「※集計途中」の印を付ける。
  // asOf を 7/10 にすると7月が「集計途中の当月」になる。
  const R2 = engine.compute(rows, { asOf: '2026-07-10' });
  const aoi2 = R2.staff.filter(function (s) { return s.name === 'aoi'; })[0];
  const jul2 = aoi2.repeatFixMonthly.filter(function (m) { return m.m === '2026-07'; })[0];
  check('集計途中の当月と判定される（partial フラグ）', jul2.partial ? 1 : 0, 1);
  // 固定化率は分母（実来店2回）が育つまで伏せる。月が終わってもいない時点では
  // 早く再来した方しか分母に入っておらず、率が実態より高く出るため。
  check('集計途中の当月の固定化率は分母が育っていないため出さない', jul2.fix, null);
  check('集計途中の当月でも母数6人ならリピート率を出す（予約ベース）', jul2.repeat, 1);
  check('人数（分母・分子）は当月でも保持する', jul2.cohortN, 6);
  // trend.monthlyCohort（傾向タブ）も同じ扱い: 当月を含み partial を立てる
  const tJul = R2.trend.monthlyCohort.filter(function (c) { return c.m === '2026-07'; })[0];
  check('傾向タブの月次コホートにも当月が含まれる', tJul ? 1 : 0, 1);
  check('傾向タブの当月にも partial フラグが立つ', tJul && tJul.partial ? 1 : 0, 1);
  const tJun = R2.trend.monthlyCohort.filter(function (c) { return c.m === '2026-06'; })[0];
  check('母数5人未満の月（6月=2人）は引き続き出さない', tJun ? 1 : 0, 0);

  // ---- 会計明細のみ（hasFuture=false）では45日の成熟ガードが働く -----------
  // 将来予約が見えないデータで直近コホートを出すと、構造的に0%へ落ちた率が
  // 「※集計途中」の顔をして表示されてしまう（レビューで検出）。番兵行を除いた
  // 同じデータで、未成熟な月が伏せられ、成熟後は出ることを確認する。
  const noFuture = rows.filter(function (r) { return r.status !== '受付待ち'; });
  const C1 = engine.compute(noFuture, { asOf: '2026-09-01' });   // 7月末から32日＝未成熟
  check('会計明細のみ: completedOnly と判定される', C1.meta.completedOnly ? 1 : 0, 1);
  const cJul = C1.staff.filter(function (s) { return s.name === 'aoi'; })[0]
    .repeatFixMonthly.filter(function (m) { return m.m === '2026-07'; })[0];
  check('会計明細のみ: 未成熟な7月のリピート率は伏せる', cJul.repeat, null);
  check('会計明細のみ: 未成熟な7月の固定化率も伏せる', cJul.fix, null);
  check('会計明細のみ: 人数は保持する', cJul.cohortN, 6);
  check('会計明細のみ: 傾向タブの月次コホートからも未成熟月を落とす',
    C1.trend.monthlyCohort.some(function (c) { return c.m === '2026-07'; }) ? 1 : 0, 0);
  const C2 = engine.compute(noFuture, { asOf: '2026-11-30' });   // 7月末から122日＝成熟
  const cJul2 = C2.staff.filter(function (s) { return s.name === 'aoi'; })[0]
    .repeatFixMonthly.filter(function (m) { return m.m === '2026-07'; })[0];
  check('会計明細のみ: 成熟後（45日経過）はリピート率を出す', cJul2.repeat, 1);
  check('会計明細のみ: 成熟後は固定化率も出す（3/6=0.5）', cJul2.fix, 0.5);
}

// ============================================================================
// Fixture DD — オーナー確定の定義の時間特性を固定する。
// リピート率（分子＝予約ベース Fres>=2）は基準日を動かしても変わらない。
// 固定化率（分母＝実来店 Fvis>=2）は分母が時間とともに育つため、月末から
// 来店周期の中央値（最低30日）が経つまでは伏せ、経てば表示する。
// ============================================================================
h('■ Fixture DD: リピート率は時間に依存せず、固定化率は分母が育ってから表示');
{
  // 8月に6人獲得。全員が2回目の予約に到達。
  //   C0〜C4 … 実際に2回来店し、3回目の予約もある → Fvis=2, Fres=3
  //   C5     … まだ1回のみ・2回目は予約だけ       → Fvis=1, Fres=2
  const rows = [];
  for (let i = 0; i < 6; i++) {
    const k = 'C' + i;
    rows.push(rec({ custKey: k, staff: 'aoi', date: '2026-08-0' + (i + 1), kaikeiTotal: 5000 }));
    if (i < 5) {
      rows.push(rec({ custKey: k, staff: 'aoi', date: '2026-08-1' + (i + 1), kaikeiTotal: 5000 }));                       // 2回目の来店
      rows.push(rec({ custKey: k, staff: 'aoi', status: '受付待ち', date: '2026-12-0' + (i + 1), yoyakuTotal: 5000 }));   // 3回目の予約
    } else {
      rows.push(rec({ custKey: k, staff: 'aoi', status: '受付待ち', date: '2026-12-20', yoyakuTotal: 5000 }));            // 2回目は予約のみ
    }
  }
  const aug = (R) => R.staff.filter(function (s) { return s.name === 'aoi'; })[0]
    .repeatFixMonthly.filter(function (m) { return m.m === '2026-08'; })[0];

  const early = aug(engine.compute(rows, { asOf: '2026-09-03' }));   // 月末から3日＝分母が育つ前
  const late = aug(engine.compute(rows, { asOf: '2026-11-30' }));    // 月末から91日＝育った後

  check('固定化率の分母は実来店2回の5人（予約だけのC5は入らない）', early.fix2N, 5);
  check('リピート率の分子は2回目到達の6人（C5も入る）', early.reach2N, 6);
  check('分母の基準が異なる（fix2N < reach2N）', early.fix2N < early.reach2N ? 1 : 0, 1);

  check('育つ前: fixImmature と判定される', early.fixImmature ? 1 : 0, 1);
  check('育つ前: 固定化率は伏せる（5/5=100%を出さない）', early.fix, null);
  check('育つ前でもリピート率は出す（予約ベース・6/6）', early.repeat, 1);

  check('育った後: fixImmature ではない', late.fixImmature ? 1 : 0, 0);
  check('育った後: 固定化率を出す（5/5・全員が3回目を予約した真の値）', late.fix, 1);
  check('リピート率は基準日を動かしても変わらない', early.repeat, late.repeat);
  check('人数は前後で変わらない（表示可否だけが変わる）', early.fix2N === late.fix2N && early.cohortN === late.cohortN ? 1 : 0, 1);
}

// ============================================================================
// Fixture EE — 今月（月初〜基準日）／先月の同じ時期／先月・予約込み・日別累計
//               期間ごとの数字（直近3ヶ月・先月・今月）・呼び戻し対象と予約の有無
// ============================================================================
// 基準日 2026-07-03（7月の3日目）。先月の同じ時期＝6/1〜6/3。
//   P1 (A): 6/1 ¥5,000（1回目）・6/3 ¥4,000（2回目）・7/1 ¥8,000（3回目）
//   P2 (B): 6/2 ¥6,000（1回目）・7/3 お客様キャンセル
//   P3 (A): 6/10 ¥7,000（1回目・先月の同じ時期の外）・7/3 ¥6,600（2回目）
//   P4 (B): 7/2 ¥10,000（1回目）・7/20 受付待ち ¥9,000（今月の予約）
//   P5 (A): 8/5 受付待ち ¥3,000（来月の予約・来店なし）
//   P6 (A): 4/1 ¥3,000（1回目）・7/25 受付待ち ¥4,000（今月の予約）→ 周期超過だが予約あり
//           さらに 8/20・9/10 にも受付待ち（今月の外なので今月の数字は変わらない）。行の並びは
//           8/20 → 7/25 → 9/10 にして、「予約 M/D」が最も早い 7/25 になることを確かめる
//           （最も遅い予約・最初に見つけた行・最後に見つけた行を選ぶ誤りはどれも 7/25 にならない）
//   P7 (B): 4/2 ¥3,000（1回目）・予約なし → 周期超過で呼び戻し対象
// 来店間隔: P1 [2, 28]・P3 [23] → 店舗の中央値 23日。P6/P7 は来店1回なので、周期は「お店全体の中央値（最低30日）」
// ＝ max(23, 30) ＝ 30日 → 30日×1.5=45日超で周期超過（P6 は 4/1 から93日・P7 は 4/2 から92日）。
h('■ Fixture EE: 今月と先月の同じ時期・予約込み・期間ごとの数字・呼び戻し対象');
{
  const rows = [
    rec({ staff: 'A', custKey: 'P1', name: 'P1', date: '2026-06-01', kaikeiTotal: 5000 }),
    rec({ staff: 'A', custKey: 'P1', name: 'P1', date: '2026-06-03', kaikeiTotal: 4000 }),
    rec({ staff: 'A', custKey: 'P1', name: 'P1', date: '2026-07-01', kaikeiTotal: 8000 }),
    rec({ staff: 'B', custKey: 'P2', name: 'P2', date: '2026-06-02', kaikeiTotal: 6000 }),
    rec({ staff: 'B', custKey: 'P2', name: 'P2', date: '2026-07-03', status: 'お客様キャンセル', kaikeiTotal: 0, yoyakuTotal: 6000 }),
    rec({ staff: 'A', custKey: 'P3', name: 'P3', date: '2026-06-10', kaikeiTotal: 7000 }),
    rec({ staff: 'A', custKey: 'P3', name: 'P3', date: '2026-07-03', kaikeiTotal: 6600 }),
    rec({ staff: 'B', custKey: 'P4', name: 'P4', date: '2026-07-02', kaikeiTotal: 10000 }),
    rec({ staff: 'B', custKey: 'P4', name: 'P4', date: '2026-07-20', status: '受付待ち', yoyakuTotal: 9000 }),
    rec({ staff: 'A', custKey: 'P5', name: 'P5', date: '2026-08-05', status: '受付待ち', yoyakuTotal: 3000 }),
    rec({ staff: 'A', custKey: 'P6', name: 'P6', date: '2026-04-01', kaikeiTotal: 3000 }),
    rec({ staff: 'A', custKey: 'P6', name: 'P6', date: '2026-08-20', status: '受付待ち', yoyakuTotal: 4000 }),
    rec({ staff: 'A', custKey: 'P6', name: 'P6', date: '2026-07-25', status: '受付待ち', yoyakuTotal: 4000 }),
    rec({ staff: 'A', custKey: 'P6', name: 'P6', date: '2026-09-10', status: '受付待ち', yoyakuTotal: 4000 }),
    rec({ staff: 'B', custKey: 'P7', name: 'P7', date: '2026-04-02', kaikeiTotal: 3000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  const m = R.store.month;
  check('今月は7月・3日目・31日まで', m.ym === '2026-07' && m.day === 3 && m.daysInMonth === 31 ? 1 : 0, 1);
  check('先月の同じ時期は6/1〜6/3（6月は30日）', m.prevYm === '2026-06' && m.prevDay === 3 && m.prevDaysInMonth === 30 ? 1 : 0, 1);
  check('今月の売上（実績）＝8,000+10,000+6,600', m.cur.rev, 24600);
  check('今月の来店 3件', m.cur.visits, 3);
  check('今月の客単価＝24,600÷3＝8,200', m.cur.spend, 8200);
  check('今月の新規（1回目の来店）＝P4の1件', m.cur.newVisits, 1);
  check('今月の次回予約（P4だけ後の予約あり）1/3', m.cur.nextNum === 1 && m.cur.nextDen === 3 ? 1 : 0, 1);
  check('先月の同じ時期の売上＝5,000+6,000+4,000（6/10は入らない）', m.prevSame.rev, 15000);
  check('先月の同じ時期の来店 3件', m.prevSame.visits, 3);
  check('先月の同じ時期の新規＝P1・P2の2件', m.prevSame.newVisits, 2);
  check('先月の同じ時期の次回予約（P1の2件）2/3', m.prevSame.nextNum === 2 && m.prevSame.nextDen === 3 ? 1 : 0, 1);
  check('先月まるごとの売上＝15,000+7,000', m.prevFull.rev, 22000);
  check('先月まるごとの来店 4件', m.prevFull.visits, 4);
  check('今月中の予約＝P4 ¥9,000＋P6 ¥4,000（8月のP5は入らない）', m.booked.rev, 13000);
  check('今月中の予約件数 2件', m.booked.count, 2);
  check('予約込み＝実績24,600＋予約13,000', m.withBooked, 37600);
  check('日別累計（今月）: 1日目 8,000', m.daily.cur[0], 8000);
  check('日別累計（今月）: 3日目 24,600', m.daily.cur[2], 24600);
  check('日別累計（今月）: 基準日より後は null', m.daily.cur[3] === null && m.daily.cur.length === 31 ? 1 : 0, 1);
  check('日別累計（予約込み）: 19日目は実績のみ 24,600', m.daily.withBooked[18], 24600);
  check('日別累計（予約込み）: 20日目に P4 の予約が乗る 33,600', m.daily.withBooked[19], 33600);
  check('日別累計（予約込み）: 月末は 37,600', m.daily.withBooked[30], 37600);
  check('日別累計（先月）: 長さは6月の30日', m.daily.prev.length, 30);
  check('日別累計（先月）: 3日目 15,000', m.daily.prev[2], 15000);
  check('日別累計（先月）: 月末 22,000', m.daily.prev[29], 22000);

  const A = R.staff.find(function (s) { return s.name === 'A'; });
  const B = R.staff.find(function (s) { return s.name === 'B'; });
  check('A 今月の売上＝8,000+6,600', A.month.cur.rev, 14600);
  check('A 先月の同じ時期＝5,000+4,000', A.month.prevSame.rev, 9000);
  check('A 先月まるごと＝9,000+7,000', A.month.prevFull.rev, 16000);
  check('A 今月中の予約＝P6 ¥4,000（P5は8月）', A.month.booked.rev, 4000);
  check('B 今月の売上＝10,000', B.month.cur.rev, 10000);
  check('B 今月中の予約＝P4 ¥9,000', B.month.booked.rev, 9000);
  check('スタッフの今月の合計＝店舗の今月', A.month.cur.rev + B.month.cur.rev, m.cur.rev);

  // 期間ごとの数字: 直近3ヶ月＝4〜6月（5月は来店なし → 来店のあった2ヶ月で割る）
  const p = R.store.periods;
  check('直近3ヶ月は4・5・6月', p.last3Months.join(',') === '2026-04,2026-05,2026-06' ? 1 : 0, 1);
  check('直近3ヶ月の売上＝3,000+3,000+22,000', p.last3.rev, 28000);
  check('直近3ヶ月の来店 6件', p.last3.visits, 6);
  check('直近3ヶ月の「来店のあった月数」は2', p.last3.months, 2);
  check('直近3ヶ月の月平均売上＝28,000÷2', p.last3.revPerMonth, 14000);
  check('直近3ヶ月の月平均来店＝6÷2', p.last3.visitsPerMonth, 3);
  check('直近3ヶ月の営業日数＝4/1・4/2・6/1・6/2・6/3・6/10', p.last3.bizDays, 6);
  check('直近3ヶ月の1日あたり売上＝28,000÷6', p.last3.revPerDay, 4667);
  check('直近3ヶ月の新規＝P6・P7・P1・P2・P3', p.last3.newVisits, 5);
  check('直近3ヶ月の客単価＝28,000÷6', p.last3.spend, 4667);
  check('先月（6月）の売上', p.prev.rev, 22000);
  check('今月（7月・3日まで）の売上', p.cur.rev, 24600);
  check('直近3ヶ月の月平均は売上サマリーと一致', p.last3.revPerMonth, R.store.revPeriods.last3.monthly);

  // 呼び戻し対象: 周期超過のうち、これからの予約が無い人だけ
  function c(k) { return R.rfm.customers.find(function (x) { return x.name === k; }); }
  check('お店全体の来店周期は 23日（P1 の 2・28日と P3 の 23日の中央値）', R.store.visitCycleMedianDays, 23);
  check('P7: 来店1回 → 周期はお店全体の中央値23日に最低30日 → 30日', c('P7').ownCycle, 30);
  check('P6: 周期超過（93日 > 45日）', c('P6').cycleOverdue ? 1 : 0, 1);
  check('P6: これからの予約あり・次の予約は最も早い7/25（8/20・9/10ではない）', c('P6').hasUpcoming && c('P6').nextBooking === '2026-07-25' ? 1 : 0, 1);
  check('P6: 予約があるので呼び戻し対象にしない', c('P6').callback ? 1 : 0, 0);
  check('P7: 周期超過かつ予約なし → 呼び戻し対象', c('P7').callback ? 1 : 0, 1);
  check('P4: 予約あり・周期内 → 対象外', !c('P4').callback && c('P4').hasUpcoming ? 1 : 0, 1);
  check('呼び戻し対象は1人（P7）', R.rfm.callbackCount, 1);
  check('周期超過だが予約ありは1人（P6）', R.rfm.overdueWithBooking, 1);
}

// ============================================================================
// Fixture FF — 次の一手は「その率の分母」が20人以上の指標だけを対象にする
// ============================================================================
// 以前は「直近3ヶ月の初回担当が20人以上」だけを見ていたため、固定化率の分母
// （実際に2回来店した人）が2人でも「常連化 0%」と提案していた。
h('■ Fixture FF: 次の一手の母数判定');
{
  function d2(n) { return String(n).padStart(2, '0'); }
  // X: 5月に初回担当20人。C01〜C12 は今後の予約あり、C13・C14 は6月に2回目来店（3回目の予約なし）。
  //    リピート率 14/20＝70%（目安達成）、固定化率 0/2＝0%（分母2人 → 提案の対象外）
  const rowsX = [];
  for (let i = 1; i <= 20; i++) {
    const k = 'C' + d2(i);
    rowsX.push(rec({ staff: 'X', custKey: k, name: k, date: '2026-05-' + d2(i), kaikeiTotal: 5000 }));
    if (i <= 12) rowsX.push(rec({ staff: 'X', custKey: k, name: k, date: '2026-07-20', status: '受付待ち', yoyakuTotal: 5000 }));
    if (i === 13 || i === 14) rowsX.push(rec({ staff: 'X', custKey: k, name: k, date: '2026-06-' + d2(i), kaikeiTotal: 5000 }));
  }
  rowsX.push(rec({ staff: 'X', custKey: 'Z', name: 'Z', date: '2026-07-03', kaikeiTotal: 5000 }));   // 基準日
  const RX = engine.compute(rowsX, { asOf: '2026-07-03' });
  const X = RX.staff.find(function (s) { return s.name === 'X'; });
  check('X: リピート率の分母 20人・分子 14人', X.reachDen === 20 && X.reach2Num === 14 ? 1 : 0, 1);
  check('X: 固定化率の分母は2人（20人未満）', X.fixDenom, 2);
  check('X: 固定化率0%は分母不足なので提案しない（以前は「常連化0%」と出ていた）', X.growthFocus.key === null ? 1 : 0, 1);
  // 固定化率は分母2人で判定していないので、「両方とも達成」（'met'）とは言わない。
  // 判定できたのはリピート率だけ → 'met-partial'（画面は「リピート率は目安を達成」とだけ書く）
  check('X: リピート率だけ判定・達成 → met-partial（固定化率は未判定）', X.growthFocus.reason === 'met-partial' ? 1 : 0, 1);
  check('X: judged はリピート率のみ', X.growthFocus.judged.join() === 'repeat' ? 1 : 0, 1);
  check('X: 固定化率は保留（分母2人・必要20人）', X.growthFocus.pending.length === 1 && X.growthFocus.pending[0].key === 'fix' && X.growthFocus.pending[0].den === 2 && X.growthFocus.pending[0].need === 20 ? 1 : 0, 1);

  // Y: 5月に初回担当25人が全員6月に2回目来店、うち5人が3回目を予約 → 固定化率 5/25＝20%（分母25人）
  const rowsY = [];
  for (let i = 1; i <= 25; i++) {
    const k = 'D' + d2(i);
    rowsY.push(rec({ staff: 'Y', custKey: k, name: k, date: '2026-05-' + d2(i), kaikeiTotal: 5000 }));
    rowsY.push(rec({ staff: 'Y', custKey: k, name: k, date: '2026-06-' + d2(i), kaikeiTotal: 5000 }));
    if (i <= 5) rowsY.push(rec({ staff: 'Y', custKey: k, name: k, date: '2026-07-21', status: '受付待ち', yoyakuTotal: 5000 }));
  }
  rowsY.push(rec({ staff: 'Y', custKey: 'Z', name: 'Z', date: '2026-07-03', kaikeiTotal: 5000 }));
  const RY = engine.compute(rowsY, { asOf: '2026-07-03' });
  const Y = RY.staff.find(function (s) { return s.name === 'Y'; });
  check('Y: 固定化率 5/25 を提案（分母25人 ≥ 20人）', Y.growthFocus.key === 'fix' && Y.growthFocus.num === 5 && Y.growthFocus.den === 25 ? 1 : 0, 1);
  check('Y: 提案の値は 20%', Y.growthFocus.value, 0.2);
  check('Y: 提案の目安は 60%', Y.growthFocus.target, 0.6);

  // W: 初回担当が少ない（5人）→ どの率も分母不足。これからの予約を1件入れて予約データ扱いにする
  // （予約が1件も無いと会計明細のみ＝'censored' になり、分母不足の判定を確かめられないため）。
  const rowsW = [];
  for (let i = 1; i <= 5; i++) rowsW.push(rec({ staff: 'W', custKey: 'E' + i, name: 'E' + i, date: '2026-06-0' + i, kaikeiTotal: 5000 }));
  rowsW.push(rec({ staff: 'W', custKey: 'E1', name: 'E1', date: '2026-07-25', status: '受付待ち', yoyakuTotal: 5000 }));
  rowsW.push(rec({ staff: 'W', custKey: 'Z', name: 'Z', date: '2026-07-03', kaikeiTotal: 5000 }));
  const W = engine.compute(rowsW, { asOf: '2026-07-03' }).staff.find(function (s) { return s.name === 'W'; });
  check('W: 分母不足 → 提案なし（データ不足）', W.growthFocus.key === null && W.growthFocus.reason === 'insufficient' ? 1 : 0, 1);
  check('W: 保留はリピート率（5人）・固定化率（0人）', W.growthFocus.pending.map(function (p) { return p.key + p.den; }).join() === 'repeat5,fix0' ? 1 : 0, 1);
}

// ============================================================================
// Fixture GG — 来店周期は「別の日の来店」どうしで測る（同じ日の2件で周期0日にしない）
// ============================================================================
// P : 6/30 に会計が2件（同じ日）・予約なし。以前は間隔0日 → 本人の周期0日 →
//     基準日 7/3 の時点（3日後）で「周期超過＝呼び戻し候補」になっていた。
// P2: 同じ日に2件ずつ、4/1・5/1・5/31 → 別の日どうしの間隔は 30日・30日 → 周期30日。
// Q : 5/1・5/31 → 間隔30日。S1: 5/10 の1回だけ（お店全体の中央値で判定）。
// お店全体の間隔 = P2 の [30, 30] ＋ Q の [30] → 中央値30日（0日は数えない。数えると
// [0,0,0,0,30,30,30] の中央値が 0 になっていた）。
// 呼び戻し: P (R=3, 周期30 → 3 > 45 ではない)・P2 (R=33 > 45 ではない)・Q (R=33) は候補でない、
//           S1 は R=54 > 30×1.5=45 で候補 → 1人。
h('■ Fixture GG: 同じ日の2件は周期に数えない');
{
  const rows = [
    rec({ staff: 'A', custKey: 'P', name: 'P', date: '2026-06-30', kaikeiTotal: 5000 }),
    rec({ staff: 'B', custKey: 'P', name: 'P', date: '2026-06-30', kaikeiTotal: 3000 }),
    rec({ staff: 'A', custKey: 'P2', name: 'P2', date: '2026-04-01', kaikeiTotal: 5000 }),
    rec({ staff: 'B', custKey: 'P2', name: 'P2', date: '2026-04-01', kaikeiTotal: 3000 }),
    rec({ staff: 'A', custKey: 'P2', name: 'P2', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ staff: 'B', custKey: 'P2', name: 'P2', date: '2026-05-01', kaikeiTotal: 3000 }),
    rec({ staff: 'A', custKey: 'P2', name: 'P2', date: '2026-05-31', kaikeiTotal: 5000 }),
    rec({ staff: 'B', custKey: 'P2', name: 'P2', date: '2026-05-31', kaikeiTotal: 3000 }),
    rec({ staff: 'A', custKey: 'Q', name: 'Q', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ staff: 'A', custKey: 'Q', name: 'Q', date: '2026-05-31', kaikeiTotal: 5000 }),
    rec({ staff: 'A', custKey: 'S1', name: 'S1', date: '2026-05-10', kaikeiTotal: 5000 }),
    rec({ staff: 'A', custKey: 'Z', name: 'Z', date: '2026-07-03', kaikeiTotal: 5000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  const byKey = {}; R.rfm.customers.forEach(function (c) { byKey[c.name] = c; });
  check('お店全体の来店周期は30日（0日の間隔を数えない）', R.store.visitCycleMedianDays, 30);
  check('P: 本人の間隔が無いのでお店全体の30日を使う', byKey.P.ownCycle, 30);
  check('P: 3日前に来店した方は呼び戻し候補にしない', byKey.P.callback ? 1 : 0, 0);
  check('P2: 同じ日に2件ずつでも周期は30日', byKey.P2.ownCycle, 30);
  check('P2: 呼び戻し候補にしない（R=33日 ≤ 45日）', byKey.P2.callback ? 1 : 0, 0);
  check('S1: R=54日 > 45日 → 候補', byKey.S1.callback ? 1 : 0, 1);
  check('呼び戻し候補は S1 の1人', R.rfm.callbackCount, 1);
}

// ============================================================================
// 別の日に2回来店した方が1人もいない（開店直後・連携直後）: お店全体の周期が無い。
// 以前は周期 0日 として扱い、全員が来店の翌日から「周期超過＝呼び戻し候補」になっていた。
// U1 は同じ日に2件（別の日の2回目ではない）、U2・U3 は1回だけ。
h('■ Fixture GG2: 別の日に2回来店した方がいない → 周期なし・呼び戻し候補なし');
{
  const rows = [
    rec({ staff: 'A', custKey: 'U1', name: 'U1', date: '2026-07-01', kaikeiTotal: 5000 }),
    rec({ staff: 'B', custKey: 'U1', name: 'U1', date: '2026-07-01', kaikeiTotal: 3000 }),
    rec({ staff: 'A', custKey: 'U2', name: 'U2', date: '2026-07-02', kaikeiTotal: 5000 }),
    rec({ staff: 'A', custKey: 'U3', name: 'U3', date: '2026-07-10', kaikeiTotal: 5000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-20' });
  check('お店全体の来店周期は null（0日にしない）', R.store.visitCycleMedianDays === null ? 1 : 0, 1);
  check('全員 ownCycle は null', R.rfm.customers.every(function (c) { return c.ownCycle === null; }) ? 1 : 0, 1);
  check('周期超過は0人', R.rfm.customers.filter(function (c) { return c.cycleOverdue; }).length, 0);
  check('呼び戻し候補は0人', R.rfm.callbackCount, 0);
}

// ============================================================================
// Fixture GG3 — 別の日に2回来店した方が1人だけ（3日後の有料の再来店）: 1回だけの方の周期は最低30日
// ============================================================================
// GG2 と同じ U1（7/1 に2件・同じ日）・U2（7/2）・U3（7/10）に、V（7/14 → 7/17、3日後にもう一度来店・有料 3,000円）を足す。基準日 7/20。
// （3日後の来店が会計0円なら「お直し」として周期に入れない → Fixture TU。ここでは有料の短い再来店を確かめる）
// お店全体の間隔は V の [3] だけ → 中央値 3日（画面の来店周期はこの値のまま）、別の日に2回来店した方は V の1人
// （U1 の同じ日の2件は数えない）。自分の間隔が無い U1・U2・U3 の周期は「お店全体の中央値（最低30日）」
// ＝ max(3, 30) ＝ 30日 → 30×1.5 ＝ 45日を超えた方だけ周期超過: U1 は19日・U2 は18日・U3 は10日 → 誰も超えない。
// V は自分の周期3日のまま（本人の周期には下限を付けない）: 経過3日 ≤ 3×1.5＝4.5日 → 超えない。
// → 呼び戻し候補は0人（以前は1回だけの方も周期3日 → 4.5日超で U1・U2・U3 の3人が候補になっていた）。
h('■ Fixture GG3: 別の日に2回来店した方が1人（3日後の有料の再来店）→ 1回だけの方の周期は最低30日');
{
  const rows = [
    rec({ staff: 'A', custKey: 'U1', name: 'U1', date: '2026-07-01', kaikeiTotal: 5000 }),
    rec({ staff: 'B', custKey: 'U1', name: 'U1', date: '2026-07-01', kaikeiTotal: 3000 }),
    rec({ staff: 'A', custKey: 'U2', name: 'U2', date: '2026-07-02', kaikeiTotal: 5000 }),
    rec({ staff: 'A', custKey: 'U3', name: 'U3', date: '2026-07-10', kaikeiTotal: 5000 }),
    rec({ staff: 'A', custKey: 'V', name: 'V', date: '2026-07-14', kaikeiTotal: 5000 }),
    rec({ staff: 'A', custKey: 'V', name: 'V', date: '2026-07-17', kaikeiTotal: 3000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-20' });
  const byKey = {}; R.rfm.customers.forEach(function (c) { byKey[c.name] = c; });
  check('お店全体の来店周期は 3日（下限を付けずにそのまま）', R.store.visitCycleMedianDays, 3);
  check('別の日に2回来店した方は1人（V。U1 の同じ日の2件は数えない）', R.store.visitCycleCustomers, 1);
  check('U1・U2・U3（自分の間隔なし）の周期は 30日（中央値3日に最低30日）', ['U1', 'U2', 'U3'].every(function (k) { return byKey[k].ownCycle === 30; }) ? 1 : 0, 1);
  check('V の周期は自分の間隔の 3日のまま', byKey.V.ownCycle, 3);
  check('周期超過は0人（U1 19日・U2 18日・U3 10日 ≤ 45日、V 3日 ≤ 4.5日）', R.rfm.customers.filter(function (c) { return c.cycleOverdue; }).length, 0);
  check('呼び戻し候補は0人', R.rfm.callbackCount, 0);
}

// ============================================================================
// Fixture HH — 会計明細のみ: 次回予約率は月末から30日経った月の来店だけで数える
// ============================================================================
// これからの予約が無いデータ（会計明細）。基準日 7/3。
//  4月: A1〜A5 が来店。A1〜A3 は5月にまた来店 → 4月の次回あり 3/5
//  5月: A1〜A3・B1・B2 が来店。A1 は6月にまた来店 → 5月の次回あり 1/5
//  6月: A1・C1〜C4 が来店（その後なし）→ 6月末から3日しか経っていない＝再来待ち
//  7月: D1 が 7/3 に来店 → 再来待ち
// 直近3ヶ月（4〜6月）の次回予約率 = 30日経った4・5月だけで (3+1)/(5+5) = 0.4
// （以前は6月の0/5も分母に入り 4/15 = 0.27 と低く出ていた）。
h('■ Fixture HH: 会計明細のみの次回予約率（直近の月は再来待ち）');
{
  const rows = [];
  ['A1', 'A2', 'A3', 'A4', 'A5'].forEach(function (k, i) { rows.push(rec({ staff: 'A', custKey: k, name: k, date: '2026-04-1' + i, kaikeiTotal: 5000 })); });
  ['A1', 'A2', 'A3'].forEach(function (k, i) { rows.push(rec({ staff: 'A', custKey: k, name: k, date: '2026-05-2' + i, kaikeiTotal: 5000 })); });
  ['B1', 'B2'].forEach(function (k, i) { rows.push(rec({ staff: 'A', custKey: k, name: k, date: '2026-05-0' + (i + 5), kaikeiTotal: 5000 })); });
  rows.push(rec({ staff: 'A', custKey: 'A1', name: 'A1', date: '2026-06-25', kaikeiTotal: 5000 }));
  ['C1', 'C2', 'C3', 'C4'].forEach(function (k, i) { rows.push(rec({ staff: 'A', custKey: k, name: k, date: '2026-06-1' + i, kaikeiTotal: 5000 })); });
  rows.push(rec({ staff: 'A', custKey: 'D1', name: 'D1', date: '2026-07-03', kaikeiTotal: 5000 }));
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  const P = R.store.periods, A = R.staff.find(function (s) { return s.name === 'A'; });
  check('会計明細のみ（completedOnly）', R.meta.completedOnly ? 1 : 0, 1);
  check('予約の状態の行は無い（hasReservationRows=false）', R.meta.hasReservationRows ? 1 : 0, 0);
  check('直近3ヶ月: 来店は15件（来店件数そのものは除かない）', P.last3.visits, 15);
  check('直近3ヶ月: 次回予約率の分母は4・5月の10件', P.last3.nextDen, 10);
  check('直近3ヶ月: 分子は 3+1=4件', P.last3.nextNum, 4);
  check('直近3ヶ月: 次回予約率 0.4', P.last3.nextRate, 0.4);
  check('直近3ヶ月: 直近の月を除いた印', P.last3.nextCensored ? 1 : 0, 1);
  check('先月（6月）: 率を出さない（再来待ち）', P.prev.nextRate === null && P.prev.nextDen === 0 && P.prev.nextCensored ? 1 : 0, 1);
  check('今月（7月）: 率を出さない（再来待ち）', R.store.month.cur.nextRate === null && R.store.month.cur.nextCensored ? 1 : 0, 1);
  check('今月の「残りの予約」は追跡できない（tracked=false）', R.store.month.booked.tracked ? 1 : 0, 0);
  check('月次: 4月 0.6・5月 0.2', R.store.monthly.find(function (m) { return m.m === '2026-04'; }).nextRes * 10 + R.store.monthly.find(function (m) { return m.m === '2026-05'; }).nextRes, 6.2, 1e-9);
  check('月次: 6月・7月は null', [R.store.monthly.find(function (m) { return m.m === '2026-06'; }).nextRes, R.store.monthly.find(function (m) { return m.m === '2026-07'; }).nextRes].every(function (v) { return v === null; }) ? 1 : 0, 1);
  check('スタッフ: 月ごとの数字の直近3ヶ月 = 比較表の値（avgRecent）', A.periods.last3.nextRate === A.avgRecent.nextRes && A.periods.last3.nextNum === A.avgRecent.nextResNum && A.periods.last3.nextDen === A.avgRecent.nextResDen ? 1 : 0, 1);
  check('次の一手は会計明細のみでは出さない（censored）', A.growthFocus.reason === 'censored' && A.growthFocus.key === null ? 1 : 0, 1);

  // お店＞リピートのメーター（次回予約取得率）も、30日経った4・5月の来店10件だけで数える。
  // その後に来店があったのは A1 4/10→5/20・A2 4/11→5/21・A3 4/12→5/22・A1 5/20→6/25 の4件（A4・A5・B1・B2・
  // A2 5/21・A3 5/22 はその後なし）→ 4 ÷ 10 = 40.0%。来店は全部で16件なので「直近の月を除いた」印が付く。
  check('メーター: 次回予約取得率の分子 4件', R.store.nextReserveNumer, 4);
  check('メーター: 分母は4・5月の10件（6・7月の6件は除く）', R.store.nextReserveDenom, 10);
  check('メーター: 次回予約取得率 40.0%', R.store.nextReserveRate, 40);
  check('メーター: 直近の月を除いた印（censored）', R.store.nextReserveCensored === true ? 1 : 0, 1);
  // 曜日別（2026年の曜日: 4/10 金・4/11 土・4/12 日・4/13 月・4/14 火、5/5 火・5/6 水・5/20 水・5/21 木・5/22 金、
  // 6/10 水・6/11 木・6/12 金・6/13 土・6/25 木、7/3 金）。来店数は全期間、次回予約率は4・5月の来店だけ:
  //   月 0/1（A4）・火 0/2（A5・B1）・水 1/2（A1 5/20 はその後あり・B2）・木 0/1（A2 5/21）・
  //   金 1/2（A1 4/10 はその後あり・A3 5/22）・土 1/1（A2 4/11）・日 1/1（A3 4/12）
  //   来店数: 月1・火2・水3（+C1 6/10）・木3（+C2 6/11・A1 6/25）・金4（+C3 6/12・D1 7/3）・土2（+C4 6/13）・日1
  const DOW = { 月: [0, 1, 1], 火: [0, 2, 2], 水: [1, 2, 3], 木: [0, 1, 3], 金: [1, 2, 4], 土: [1, 1, 2], 日: [1, 1, 1] };
  R.trend.dayOfWeek.forEach(function (d) {
    const w = DOW[d.d];
    check('曜日別 ' + d.d + ': 次回予約 ' + w[0] + '/' + w[1] + '件・来店 ' + w[2] + '件', d.nextNum === w[0] && d.nextDen === w[1] && d.visits === w[2] ? 1 : 0, 1);
    // null を 0 と取り違えないよう、数値であることも確かめる（check は |got−want| で比べるため null−0 が 0 になる）
    check('曜日別 ' + d.d + ': 次回予約率 ' + w[0] + '/' + w[1] + '（数値）', typeof d.nextRes === 'number' && Math.abs(d.nextRes - w[0] / w[1]) < 1e-9 ? 1 : 0, 1);
  });
}

// ============================================================================
// Fixture HH2 — 会計明細のみで、どの来店も直近の月（月末から30日経っていない）: 率を出さない（再来待ち）
// ============================================================================
// HH の6・7月の行だけ: C1 6/10（水）・C2 6/11（木）・C3 6/12（金）・C4 6/13（土）・A1 6/25（木）・D1 7/3（金）。基準日 7/3。
// 6月末から3日・7月は集計途中 → 次回予約率に数える来店は0件。0件 ÷ 0件＝0% ではなく率なし（null＝再来待ち）。
//   メーター: 分子0・分母0・率 null・censored（6件を除いた）。
//   曜日別: 来店のある水1・木2・金2・土1 は null（分母0）、来店の無い月・火・日は 0（来店0件。再来待ちではない）。
h('■ Fixture HH2: 会計明細のみ・6〜7月だけ（全部が再来待ち）');
{
  const rows = [];
  ['C1', 'C2', 'C3', 'C4'].forEach(function (k, i) { rows.push(rec({ staff: 'A', custKey: k, name: k, date: '2026-06-1' + i, kaikeiTotal: 5000 })); });
  rows.push(rec({ staff: 'A', custKey: 'A1', name: 'A1', date: '2026-06-25', kaikeiTotal: 5000 }));
  rows.push(rec({ staff: 'A', custKey: 'D1', name: 'D1', date: '2026-07-03', kaikeiTotal: 5000 }));
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  check('メーター: 次回予約取得率は null（0.0% にしない）', R.store.nextReserveRate === null ? 1 : 0, 1);
  check('メーター: 分子 0・分母 0', R.store.nextReserveNumer === 0 && R.store.nextReserveDenom === 0 ? 1 : 0, 1);
  check('メーター: 直近の月を除いた印（censored）', R.store.nextReserveCensored === true ? 1 : 0, 1);
  const VIS = { 月: 0, 火: 0, 水: 1, 木: 2, 金: 2, 土: 1, 日: 0 };
  R.trend.dayOfWeek.forEach(function (d) {
    if (VIS[d.d]) check('曜日別 ' + d.d + '（来店' + VIS[d.d] + '件）: 次回予約率 null・分母 0', d.visits === VIS[d.d] && d.nextRes === null && d.nextDen === 0 && d.nextNum === 0 ? 1 : 0, 1);
    else check('曜日別 ' + d.d + '（来店なし）: 次回予約率 0', d.visits === 0 && d.nextRes === 0 && d.nextDen === 0 ? 1 : 0, 1);
  });
}

// ============================================================================
// Fixture HH3 — 曜日別: 直近の月の来店しか無い曜日だけが null（ほかの曜日は数値）
// ============================================================================
// 会計明細のみ・基準日 7/3。5月（月末から33日）は数える、6月（3日）は除く。2026年の曜日:
//   5/4 月・5/6 水・5/7 木・5/8 金・5/9 土・5/10 日、6/2 火・6/9 火・6/15 月・6/17 水・6/18 木。
//   M1 5/4→6/15・M2 5/6→6/17・M3 5/7→6/18（その後来店あり）、M4 5/8・M5 5/9・M6 5/10（その後なし）、
//   T1 6/2・T2 6/9（火曜は6月の来店だけ）。
// 曜日別の次回予約率（5月の来店だけ）: 月 1/1・水 1/1・木 1/1・金 0/1・土 0/1・日 0/1、
//   火 は数える来店が0件 → null（再来待ち）・分母0。来店数（全期間）: 月2・火2・水2・木2・金1・土1・日1。
h('■ Fixture HH3: 曜日別 — 直近の月の来店しか無い曜日だけ null');
{
  const rows = [
    rec({ custKey: 'M1', name: 'M1', date: '2026-05-04', kaikeiTotal: 5000 }), rec({ custKey: 'M1', name: 'M1', date: '2026-06-15', kaikeiTotal: 5000 }),
    rec({ custKey: 'M2', name: 'M2', date: '2026-05-06', kaikeiTotal: 5000 }), rec({ custKey: 'M2', name: 'M2', date: '2026-06-17', kaikeiTotal: 5000 }),
    rec({ custKey: 'M3', name: 'M3', date: '2026-05-07', kaikeiTotal: 5000 }), rec({ custKey: 'M3', name: 'M3', date: '2026-06-18', kaikeiTotal: 5000 }),
    rec({ custKey: 'M4', name: 'M4', date: '2026-05-08', kaikeiTotal: 5000 }),
    rec({ custKey: 'M5', name: 'M5', date: '2026-05-09', kaikeiTotal: 5000 }),
    rec({ custKey: 'M6', name: 'M6', date: '2026-05-10', kaikeiTotal: 5000 }),
    rec({ custKey: 'T1', name: 'T1', date: '2026-06-02', kaikeiTotal: 5000 }),
    rec({ custKey: 'T2', name: 'T2', date: '2026-06-09', kaikeiTotal: 5000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-03' });
  const W = { 月: [1, 1, 2], 火: null, 水: [1, 1, 2], 木: [1, 1, 2], 金: [0, 1, 1], 土: [0, 1, 1], 日: [0, 1, 1] };
  R.trend.dayOfWeek.forEach(function (d) {
    const w = W[d.d];
    if (!w) check('火: 6月の来店2件だけ → 次回予約率 null（再来待ち）・分母 0', d.visits === 2 && d.nextRes === null && d.nextDen === 0 ? 1 : 0, 1);
    else check(d.d + ': 次回予約率 ' + w[0] + '/' + w[1] + '（数値）・来店 ' + w[2] + '件', typeof d.nextRes === 'number' && Math.abs(d.nextRes - w[0] / w[1]) < 1e-9 && d.nextNum === w[0] && d.nextDen === w[1] && d.visits === w[2] ? 1 : 0, 1);
  });
}

// ============================================================================
// Fixture II — 育てた常連: 実際に2回来店して3回目のご予約まで（固定化率の分子と同じ）
// ============================================================================
// K1: 3回来店 → 数える。K2: 2回来店＋3回目の予約（受付待ち）→ 数える。
// K3: 1回来店＋予約2件 → 数えない（以前は「予約3件以上」で数えていた）。
h('■ Fixture II: 育てた常連の数え方');
{
  const rows = [
    rec({ staff: 'G', custKey: 'K1', name: 'K1', date: '2026-05-01', kaikeiTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K1', name: 'K1', date: '2026-06-01', kaikeiTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K1', name: 'K1', date: '2026-07-01', kaikeiTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K2', name: 'K2', date: '2026-05-02', kaikeiTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K2', name: 'K2', date: '2026-06-02', kaikeiTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K2', name: 'K2', date: '2026-07-20', status: '受付待ち', yoyakuTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K3', name: 'K3', date: '2026-05-03', kaikeiTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K3', name: 'K3', date: '2026-07-21', status: '受付待ち', yoyakuTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K3', name: 'K3', date: '2026-08-21', status: '受付待ち', yoyakuTotal: 5000 }),
    rec({ staff: 'G', custKey: 'K4', name: 'K4', date: '2026-07-03', kaikeiTotal: 5000 })
  ];
  const G = engine.compute(rows, { asOf: '2026-07-03' }).staff.find(function (s) { return s.name === 'G'; });
  check('育てた常連は K1・K2 の2人（K3 は1回来店なので数えない）', G.regulars3, 2);
}

// ============================================================================
// Fixture JJ — 自己ベストの「月間の平均単価」は来店5件以上の月だけで比べる
// ============================================================================
// P: 4月 6件×¥5,000、5月 1件×¥20,000、6月 6件×¥6,000（7月は集計中）。
//    以前は5月の1件（¥20,000）が自己ベストだった → 5件以上の4・6月で比べて 6月 ¥6,000、6月が更新。
// P2: 4月 6件×¥5,000、5月 6件×¥6,000、6月 1件×¥30,000 → 直近の確定月（6月）が1件なので「更新」にしない。
h('■ Fixture JJ: 自己ベストの平均単価（5件以上の月）');
{
  function staffRows(name, plan) {
    const rows = []; let n = 0;
    plan.forEach(function (p) { for (let i = 0; i < p[1]; i++) { n++; rows.push(rec({ staff: name, custKey: name + n, name: name + n, date: p[0], kaikeiTotal: p[2] })); } });
    rows.push(rec({ staff: name, custKey: name + 'Z', name: name + 'Z', date: '2026-07-03', kaikeiTotal: 5000 }));
    return rows;
  }
  const P = engine.compute(staffRows('P', [['2026-04-10', 6, 5000], ['2026-05-10', 1, 20000], ['2026-06-10', 6, 6000]]), { asOf: '2026-07-03' }).staff[0];
  check('P: 平均単価の自己ベストは ¥6,000（6月）', P.personalBest.spend.v, 6000);
  check('P: 自己ベストの月は6月', P.personalBest.spend.m === '2026-06' ? 1 : 0, 1);
  check('P: 6月で更新', P.personalBest.latestIsBest.spend ? 1 : 0, 1);
  const P2 = engine.compute(staffRows('P2', [['2026-04-10', 6, 5000], ['2026-05-10', 6, 6000], ['2026-06-10', 1, 30000]]), { asOf: '2026-07-03' }).staff[0];
  check('P2: 直近の確定月が1件なら「更新」にしない', P2.personalBest.latestIsBest.spend ? 1 : 0, 0);
  check('P2: 自己ベストは5月の ¥6,000', P2.personalBest.spend.v, 6000);
}

// ============================================================================
// Fixture KK — 自分の推移: 客単価・次回予約率は件数で重み付け、来店5件未満の月は除く
// ============================================================================
// Q: 2月 10件×¥5,000（次回あり4件）・3月 1件×¥20,000（次回あり1件）・
//    4月 10件×¥6,000（6件）・5月 10件×¥7,000（8件）。次回ありは7/20の受付待ちで作る。
//  客単価: 3月（1件）を除き (50,000+60,000+70,000)/30 = ¥6,000（以前は月ごとの単純平均 ¥9,500）
//          前半＝2月 ¥5,000・後半＝5月 ¥7,000 → 上向き
//  次回予約率: 3月を除き (4+6+8)/30 = 0.6、前半 0.4・後半 0.8 → 上向き
//  来店/月: 2〜5月の件数の平均 (10+1+10+10)/4 = 7.75、前半 (10+1)/2・後半 (10+10)/2 → 上向き
h('■ Fixture KK: 自分の推移（件数で重み付け・5件未満の月は除く）');
{
  const rows = []; let n = 0;
  [['2026-02-10', 10, 5000, 4], ['2026-03-10', 1, 20000, 1], ['2026-04-10', 10, 6000, 6], ['2026-05-10', 10, 7000, 8]].forEach(function (p) {
    for (let i = 0; i < p[1]; i++) {
      n++; const k = 'Q' + n;
      rows.push(rec({ staff: 'Q', custKey: k, name: k, date: p[0], kaikeiTotal: p[2] }));
      if (i < p[3]) rows.push(rec({ staff: 'Q', custKey: k, name: k, date: '2026-07-20', status: '受付待ち', yoyakuTotal: 5000 }));
    }
  });
  rows.push(rec({ staff: 'Q', custKey: 'QZ', name: 'QZ', date: '2026-07-03', kaikeiTotal: 5000 }));
  const Q = engine.compute(rows, { asOf: '2026-07-03' }).staff[0], sg = Q.selfGrowth;
  check('客単価の平均 ¥6,000（件数で重み付け・3月を除く）', sg.spend.avg, 6000);
  check('客単価: 対象3ヶ月・30件', sg.spend.months * 100 + sg.spend.den, 330);
  check('客単価: 上向き', sg.spend.dir === 'up' ? 1 : 0, 1);
  check('次回予約率の平均 0.6', sg.nextRes.avg, 0.6);
  check('次回予約率: 18/30件', sg.nextRes.num * 100 + sg.nextRes.den, 1830);
  check('次回予約率: 前半0.4 → 後半0.8', sg.nextRes.early * 10 + sg.nextRes.late, 4.8, 1e-9);
  check('来店/月の平均 7.75（件数そのものの平均）', sg.visits.avg, 7.75);
  check('来店/月: 上向き', sg.visits.dir === 'up' ? 1 : 0, 1);
}

// ============================================================================
// Fixture KK2 — 自分の推移の「件数で重み付け」と「±3%未満は横ばい」を、単純平均では
// 通らない数字で固定する（KK は対象の月がすべて10件で、重み付けと単純平均が同じ値になる）。
// R: 1月 20件×¥5,000（次回あり6件）・2月 5件×¥9,000（5件）・4月 5件×¥4,000（0件）・
//    5月 20件×¥7,000（16件）。
//  客単価: (100,000+45,000+20,000+140,000)/50 = ¥6,100（単純平均なら ¥6,250）
//          前半（1・2月）(145,000/25)=¥5,800 → 後半（4・5月）(160,000/25)=¥6,400 → 上向き
//          （単純平均なら 前半 ¥7,000 → 後半 ¥5,500 で下向きになる）
//  次回予約率: 27/50 = 0.54（単純平均なら 0.525）、前半 11/25=0.44 → 後半 16/25=0.64
// ============================================================================
h('■ Fixture KK2: 自分の推移（月の件数が違う → 重み付けと単純平均で値が変わる）');
{
  const rows = []; let n = 0;
  [['2026-01-10', 20, 5000, 6], ['2026-02-10', 5, 9000, 5], ['2026-04-10', 5, 4000, 0], ['2026-05-10', 20, 7000, 16]].forEach(function (p) {
    for (let i = 0; i < p[1]; i++) {
      n++; const k = 'R' + n;
      rows.push(rec({ staff: 'R', custKey: k, name: k, date: p[0], kaikeiTotal: p[2] }));
      if (i < p[3]) rows.push(rec({ staff: 'R', custKey: k, name: k, date: '2026-07-20', status: '受付待ち', yoyakuTotal: 5000 }));
    }
  });
  rows.push(rec({ staff: 'R', custKey: 'RZ', name: 'RZ', date: '2026-07-03', kaikeiTotal: 5000 }));
  const sg = engine.compute(rows, { asOf: '2026-07-03' }).staff[0].selfGrowth;
  check('客単価の平均 ¥6,100（件数で重み付け。単純平均の ¥6,250 ではない）', sg.spend.avg, 6100);
  check('客単価: 前半 ¥5,800 → 後半 ¥6,400', sg.spend.early * 10000 + sg.spend.late, 5800 * 10000 + 6400);
  check('客単価: 上向き（単純平均なら下向きになる数字）', sg.spend.dir === 'up' ? 1 : 0, 1);
  check('次回予約率の平均 0.54（27/50）', sg.nextRes.avg, 0.54, 1e-12);
  check('次回予約率: 前半 0.44 → 後半 0.64', sg.nextRes.early * 100 + sg.nextRes.late, 44.64, 1e-9);
}

// ±3%未満は横ばい（README「自分の推移」）。2ヶ月だけの方は、前半＝1ヶ月目・後半＝2ヶ月目。
h('■ Fixture KK3: 自分の推移の向き（±3%未満は横ばい）');
{
  const rows = [];
  [['F1', 5100], ['U1', 5200], ['D1', 4800]].forEach(function (p) {
    for (let i = 0; i < 10; i++) {
      rows.push(rec({ staff: p[0], custKey: p[0] + 'a' + i, name: p[0] + 'a' + i, date: '2026-04-10', kaikeiTotal: 5000 }));
      rows.push(rec({ staff: p[0], custKey: p[0] + 'b' + i, name: p[0] + 'b' + i, date: '2026-05-10', kaikeiTotal: p[1] }));
    }
  });
  rows.push(rec({ staff: 'F1', custKey: 'FZ', name: 'FZ', date: '2026-07-20', status: '受付待ち', yoyakuTotal: 5000 }));
  rows.push(rec({ staff: 'F1', custKey: 'FY', name: 'FY', date: '2026-07-03', kaikeiTotal: 5000 }));
  const by = {}; engine.compute(rows, { asOf: '2026-07-03' }).staff.forEach(function (st) { by[st.name] = st.selfGrowth.spend; });
  check('¥5,000 → ¥5,100（+2%）は横ばい', by.F1 && by.F1.dir === 'flat' ? 1 : 0, 1);
  check('¥5,000 → ¥5,200（+4%）は上向き', by.U1 && by.U1.dir === 'up' ? 1 : 0, 1);
  check('¥5,000 → ¥4,800（−4%）は下向き', by.D1 && by.D1.dir === 'down' ? 1 : 0, 1);
}

// ============================================================================
// Fixture LL — 次の一手: 判定した指標だけ「達成」と言う／会計明細のみでは提案しない
// ============================================================================
h('■ Fixture LL: 次の一手（met / met-partial / censored / insufficient）');
{
  function pad2(n) { return String(n).padStart(2, '0'); }
  // 両方判定して両方達成: 5月に初回25人 → 全員6月に2回目来店、うち20人が3回目を予約
  // リピート 25/25、固定化 20/25 = 80% ≥ 60% → 'met'（judged が2つ）
  const rowsM = [];
  for (let i = 1; i <= 25; i++) {
    const k = 'M' + pad2(i);
    rowsM.push(rec({ staff: 'M', custKey: k, name: k, date: '2026-05-' + pad2(i), kaikeiTotal: 5000 }));
    rowsM.push(rec({ staff: 'M', custKey: k, name: k, date: '2026-06-' + pad2(i), kaikeiTotal: 5000 }));
    if (i <= 20) rowsM.push(rec({ staff: 'M', custKey: k, name: k, date: '2026-07-21', status: '受付待ち', yoyakuTotal: 5000 }));
  }
  rowsM.push(rec({ staff: 'M', custKey: 'Z', name: 'Z', date: '2026-07-03', kaikeiTotal: 5000 }));
  const M = engine.compute(rowsM, { asOf: '2026-07-03' }).staff.find(function (s) { return s.name === 'M'; });
  check('両方判定・両方達成 → met', M.growthFocus.reason === 'met' && M.growthFocus.key === null ? 1 : 0, 1);
  check('…judged はリピート率・固定化率の2つ', M.growthFocus.judged.join() === 'repeat,fix' ? 1 : 0, 1);

  // 同じ構成で予約が無い（会計明細のみ）→ censored
  const rowsC = rowsM.filter(function (r) { return r.status !== '受付待ち'; });
  const Cs = engine.compute(rowsC, { asOf: '2026-07-03' }).staff.find(function (s) { return s.name === 'M'; });
  check('会計明細のみ → 提案しない（censored）', Cs.growthFocus.reason === 'censored' && Cs.growthFocus.key === null ? 1 : 0, 1);
}

// ============================================================================
// Fixture MM — 次の一手は「目安との差」が最も大きい指標を提案する
// ============================================================================
// リピート率（目安70%）・固定化率（目安60%）のどちらも分母20人以上で目安未満のとき、差が大きいほうを選ぶ。
// 2つのケースを合わせると、比べる向きを逆にした誤り（差の小さいほうを選ぶ）と、並べ替えを忘れた誤り
// （候補の順＝リピート率→固定化率のまま、いつもリピート率を選ぶ）の両方で失敗する。
h('■ Fixture MM: 次の一手は目安との差が最も大きい指標');
{
  function pad2(n) { return String(n).padStart(2, '0'); }
  // スタッフ S が5月に初回担当した n人のうち、back人が6月に2回目来店し、その中の third人が
  // 3回目を予約（7/20 受付待ち）。基準日 7/3 → 直近3ヶ月は5・6月で、初回担当 n人が母数。
  function focusCase(n, back, third) {
    const rows = [];
    for (let i = 1; i <= n; i++) {
      const k = 'S' + pad2(i), day = pad2((i - 1) % 28 + 1);
      rows.push(rec({ staff: 'S', custKey: k, name: k, date: '2026-05-' + day, kaikeiTotal: 5000 }));
      if (i <= back) rows.push(rec({ staff: 'S', custKey: k, name: k, date: '2026-06-' + day, kaikeiTotal: 5000 }));
      if (i <= third) rows.push(rec({ staff: 'S', custKey: k, name: k, date: '2026-07-20', status: '受付待ち', yoyakuTotal: 5000 }));
    }
    rows.push(rec({ staff: 'S', custKey: 'Z', name: 'Z', date: '2026-07-03', kaikeiTotal: 5000 }));   // 基準日
    return engine.compute(rows, { asOf: '2026-07-03' }).staff.find(function (s) { return s.name === 'S'; });
  }
  // 固定化の差が大きい: 初回40人・2回目22人・3回目の予約8人
  //   リピート率 22/40＝55%（差15ポイント）、固定化率 8/22＝36.4%（差23.6ポイント）→ 固定化率 8/22 を提案。
  //   逆向きの比較も、並べ替えなしも、リピート率を選んでしまう
  const byFix = focusCase(40, 22, 8);
  check('固定化の差が大: 両方とも分母20人以上（リピート22/40・固定化8/22）', byFix.reachDen === 40 && byFix.reach2Num === 22 && byFix.fixDenom === 22 && byFix.fixNumer === 8 ? 1 : 0, 1);
  check('固定化の差が大: 固定化率 8/22 を提案（差23.6 > 15ポイント）', byFix.growthFocus.key === 'fix' && byFix.growthFocus.num === 8 && byFix.growthFocus.den === 22 ? 1 : 0, 1);
  // リピートの差が大きい: 初回50人・2回目25人・3回目の予約11人
  //   リピート率 25/50＝50%（差20ポイント）、固定化率 11/25＝44%（差16ポイント）→ リピート率 25/50 を提案。
  //   逆向きの比較は固定化率を選んでしまう。値そのものは固定化率のほうが低いので、「目安との差」ではなく
  //   「値がいちばん低い指標」を選ぶ誤りもここで分かる
  const byRepeat = focusCase(50, 25, 11);
  check('リピートの差が大: 両方とも分母20人以上（リピート25/50・固定化11/25）', byRepeat.reachDen === 50 && byRepeat.reach2Num === 25 && byRepeat.fixDenom === 25 && byRepeat.fixNumer === 11 ? 1 : 0, 1);
  check('リピートの差が大: リピート率 25/50 を提案（差20 > 16ポイント）', byRepeat.growthFocus.key === 'repeat' && byRepeat.growthFocus.num === 25 && byRepeat.growthFocus.den === 50 ? 1 : 0, 1);
}

// ============================================================================
// Fixture SD — 同じ日の会計は1回の来店（オーナー確定・2026-11-30）
// ============================================================================
// 来店は「お客様×日」で数える。同じお客様・同じ日の会計済みは、お店全体では1回の来店（金額は合算）、
// スタッフごとの数字では担当したスタッフそれぞれに1回（金額はそれぞれの会計のまま）。初回を2人で担当した
// 方は2人とも「初回を担当したお客様」。これからの予約も同じお客様・同じ日なら1回。キャンセル・経路・
// 人気メニューは予約（メニュー）の件数のまま。基準日 7/20（今月＝7月、先月＝6月、直近の確定月＝5・6月）。
//  N1: 5/10 に A まつげ 6,000（10:00・90分・店販 500）と B まゆげ 4,000（11:30・30分・店販 1,000・クーポン）
//      → 1回 10,000・店販 1,500（店販のあった来店は1回。会計の件数で割ると 750 になってしまう）。次なし
//  R1: 5/12 A 5,000（14:00・60分）。6/12 に A まつげ（次回予約）5,000（15:00・60分）と A まつげ 3,000（13:00・30分）
//      → 1回 8,000（時刻はその日の最初の 13:00。「次回予約」のメニューはその日の2件目＝代表でない予約にある）。
//      7/25 に受付待ち A 5,000 → 来店2回・予約ベース3回
//  F1: 6/01 B 5,000（60分）。7/28 に受付待ち A 4,000 と B 3,000（同じ日）→ これからの予約は1回 7,000 → 予約ベース2回
//  C1: 7/02 に A 6,000（60分）と B 2,000（20分）→ 今月の1回 8,000（初めて）
//  X1: 6/20 B 5,000（60分）の会計済みと、同じ日のお客様キャンセル1件 → 来店1回・キャンセル1件（まとめない）
//  K1: 6/25 にサロンキャンセル2件（来店なし）→ キャンセルは2件のまま
//  M1: 6/05 に A 5,000（10:00・60分）と C 2,000（11:00・20分）→ 1回 7,000。C はこの日の2人目としてだけ担当
// 手計算（括弧内は会計1件を来店1回と数えていたときの値）:
//  来店 7回（11）＝ N1・R1×2・F1・C1・X1・M1、売上 48,000、客単価 48,000÷7＝6,857（4,364）。これからの予約 2回（3）・12,000
//  予約ベースの回数 Fres: N1 1・R1 3・F1 2・C1 1・X1 1・M1 1（N1 2・R1 4・F1 3・C1 2・M1 2）
//  リピート率 2/6＝33.3%（5/6）、固定化 1/1（1/4）、離反 4人＝N1・C1・X1・M1（1人＝X1）
//  次回予約率 3/7＝42.9%（4/11）＝ R1 の 5/12・6/12、F1 の 6/01 だけが「その後の予約あり」
//  キャンセル率の分母（予約の件数）＝会計済み11件＋キャンセル3件＝14、キャンセル 3件（どちらの数え方でも同じ）
h('■ Fixture SD: 同じ日の会計は1回の来店（お店は1回・スタッフは担当したそれぞれに1回）');
{
  const V = (o) => rec(Object.assign({ name: o.custKey, route: '直接来店' }, o));
  const rows = [
    V({ staff: 'A', custKey: 'N1', date: '2026-05-10', start: 1000, dur: 90, menu: 'まつげ', kaikeiTotal: 6000, yoyakuTotal: 6000, shohan: 'トリートメント', shohanAmount: 500 }),
    V({ staff: 'B', custKey: 'N1', date: '2026-05-10', start: 1130, dur: 30, menu: 'まゆげ', kaikeiTotal: 4000, yoyakuTotal: 4000, shohan: '美容液', shohanAmount: 1000, coupon: '初回クーポン' }),
    V({ staff: 'A', custKey: 'R1', date: '2026-05-12', start: 1400, dur: 60, menu: 'まつげ', kaikeiTotal: 5000, yoyakuTotal: 5000 }),
    V({ staff: 'A', custKey: 'R1', date: '2026-06-12', start: 1500, dur: 60, menu: 'まつげ（次回予約）', kaikeiTotal: 5000, yoyakuTotal: 5000 }),
    V({ staff: 'A', custKey: 'R1', date: '2026-06-12', start: 1300, dur: 30, menu: 'まつげ', kaikeiTotal: 3000, yoyakuTotal: 3000 }),
    V({ status: '受付待ち', staff: 'A', custKey: 'R1', date: '2026-07-25', start: 1000, yoyakuTotal: 5000 }),
    V({ staff: 'B', custKey: 'F1', date: '2026-06-01', start: 1000, dur: 60, kaikeiTotal: 5000, yoyakuTotal: 5000 }),
    V({ status: '受付待ち', staff: 'A', custKey: 'F1', date: '2026-07-28', start: 1000, yoyakuTotal: 4000 }),
    V({ status: '受付待ち', staff: 'B', custKey: 'F1', date: '2026-07-28', start: 1100, yoyakuTotal: 3000 }),
    V({ staff: 'A', custKey: 'C1', date: '2026-07-02', start: 1000, dur: 60, kaikeiTotal: 6000, yoyakuTotal: 6000 }),
    V({ staff: 'B', custKey: 'C1', date: '2026-07-02', start: 1100, dur: 20, kaikeiTotal: 2000, yoyakuTotal: 2000 }),
    V({ staff: 'B', custKey: 'X1', date: '2026-06-20', start: 1200, dur: 60, kaikeiTotal: 5000, yoyakuTotal: 5000 }),
    V({ status: 'お客様キャンセル', staff: 'B', custKey: 'X1', date: '2026-06-20', start: 1500, yoyakuTotal: 5000 }),
    V({ status: 'サロンキャンセル', staff: 'A', custKey: 'K1', date: '2026-06-25', start: 1000, yoyakuTotal: 5000 }),
    V({ status: 'サロンキャンセル', staff: 'A', custKey: 'K1', date: '2026-06-25', start: 1100, yoyakuTotal: 3000 }),
    V({ staff: 'A', custKey: 'M1', date: '2026-06-05', start: 1000, dur: 60, kaikeiTotal: 5000, yoyakuTotal: 5000 }),
    V({ staff: 'C', custKey: 'M1', date: '2026-06-05', start: 1100, dur: 20, kaikeiTotal: 2000, yoyakuTotal: 2000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-20' });
  const S = R.store, T = R.trend;
  const st0 = function (n) { return R.staff.find(function (s) { return s.name === n; }); };
  const same = (label, got, want) => check(label + ' ' + JSON.stringify(got), JSON.stringify(got) === JSON.stringify(want) ? 1 : 0, 1);
  same('月の並び', R.meta.months, ['2026-05', '2026-06', '2026-07']);
  // お店全体
  check('来店数（お客様×日）', S.actualVisits, 7);
  check('これからの予約（お客様×日）', S.expectedFuture, 2);
  check('予約数（来店＋これから）', S.effectiveReservations, 9);
  check('売上（実績）は全部の会計の合計', S.revenueActual, 48000);
  check('見込み売上', S.revenueExpected, 12000);
  check('実績客単価 48,000÷7', S.avgSpendActual, 6857);
  check('予約ベース客単価 60,000÷9', S.avgSpendReservation, 6667);
  check('お客様（来店あり）', S.customers, 6);
  check('リピート率 2/6（R1・F1）', S.repeatRate, 33.3);
  check('リピート率の分子', S.repeatNumer, 2);
  check('固定化率の分母（2回来店＝R1）', S.fixDenom, 1);
  check('固定化率の分子（3回目の予約＝R1）', S.fixNumer, 1);
  check('離反（予約ベース1回だけ）N1・C1・X1・M1', S.churn.total, 4);
  check('離反のうちキャンセルあり（X1）', S.churn.cancelStopped, 1);
  check('次回予約取得 3来店', S.nextReserveNumer, 3);
  check('次回予約率の分母 7来店', S.nextReserveDenom, 7);
  check('次回予約率 3/7', S.nextReserveRate, 42.9);
  check('来店周期（R1 の 5/12→6/12）', S.visitCycleMedianDays, 31);
  check('別の日に2回来店した方', S.visitCycleCustomers, 1);
  same('ファネルの到達人数（1・2・3回）', S.funnel.map(function (f) { return f.people; }), [6, 2, 1]);
  check('LTV（現在）48,000÷6人', S.ltv.current, 8000);
  check('期待来店回数 1＋2/6＋1/6', S.ltv.expectedVisits, 1.5);
  check('予測LTV 6,857.14×1.5', S.ltv.predicted, 10286);
  check('観測来店回数 7÷6', S.ltv.observedVisits, 1.17);
  same('回数別 [件数, 客単価]', S.visitCountBreakdown.map(function (b) { return [b.count, b.spend]; }), [[6, 6667], [1, 8000], [0, 0], [0, 0]]);
  same('新規/再来（5月）', [S.newMix[0].new, S.newMix[0].v2, S.newMix[0].v3, S.newMix[0].v4], [2, 0, 0, 0]);
  same('新規/再来（6月：R1 の2回目・F1・X1・M1 の初回）', [S.newMix[1].new, S.newMix[1].v2, S.newMix[1].v3, S.newMix[1].v4], [3, 1, 0, 0]);
  same('新規/再来（7月）', [S.newMix[2].new, S.newMix[2].v2], [1, 0]);
  same('7月の内訳: 見込み（F1 の2回目・R1 の3回目）', [S.composition[2].expNew, S.composition[2].expV2, S.composition[2].expV3, S.composition[2].expV4], [0, 1, 1, 0]);
  // 店販・クーポン・次回予約メニュー（来店のうちの割合。どれかの予約で当てはまれば数える）
  check('店販のあった来店（N1 の 5/10 の1回。会計は2件）', S.retail.buyingVisits, 1);
  check('店販付帯率 1/7（会計の件数なら 2/11）', S.retail.attachRate, 1 / 7);
  check('店販金額 500＋1,000', S.retail.amount, 1500);
  check('店販単価 1,500÷1回（会計の件数で割ると 750）', S.retail.avgSpend, 1500);
  same('スタッフの店販（A は 500円の1回・B は 1,000円の1回）', [st0('A').retail.buyingVisits, st0('A').retail.amount, st0('B').retail.buyingVisits, st0('B').retail.amount], [1, 500, 1, 1000]);
  check('クーポンを使った来店 1/7', T.couponRatio, 1 / 7);
  check('次回予約メニューのあった来店 1/7（代表でない予約のメニューでも数える）', T.nextResMenuRatio, 1 / 7);
  same('人気メニュー（メニューの件数のまま）', [T.menuTop[0].menu, T.menuTop[0].n, T.menuTop[0].amount], ['まつげ', 3, 14000]);
  // 時間帯: R1 の 6/12（金）は、その日の最初の 13:00 に1回（15:00 には数えない）
  const fri = [1, 2, 3, 4, 5, 6, 0].indexOf(new Date(2026, 5, 12).getDay()), H = function (h) { return h - 9; };
  same('時間帯: 6/12 の来店は13時に1回・15時は0', [T.hourDow[fri][H(13)], T.hourDow[fri][H(15)]], [1, 0]);
  check('時間帯の合計＝来店数', T.hourDow.reduce(function (s, row) { return s + row.reduce(function (a, b) { return a + b; }, 0); }, 0), 7);
  const d0510 = S.dailyAll.find(function (d) { return d.ymd === 20260510; }), d0728 = S.dailyAll.find(function (d) { return d.ymd === 20260728; });
  same('5/10 の日別（客数1・売上10,000・店販1,500）', [d0510.count, d0510.rev, d0510.retail], [1, 10000, 1500]);
  same('7/28 の日別（予約1件・7,000）', [d0728.resCount, d0728.resAmount], [1, 7000]);
  // 予約の件数のまま（まとめない）
  check('読み込んだ行の件数', R.meta.totalRows, 17);
  check('キャンセル率の分母（会計済み11件＋キャンセル3件）', S.cancel.confirmed, 14);
  same('キャンセルの件数（お客様1・サロン2）', [S.cancel.customerCount, S.cancel.salonCount], [1, 2]);
  check('キャンセル率 3/14', S.cancel.totalRate, 3 / 14);
  same('スタッフ（2人目としてだけ担当した C も）', R.meta.staffNames, ['A', 'B', 'C']);
  // 今月（7/1〜7/20）と先月の同じ時期（6/1〜6/20）
  same('今月: 来店・売上・客単価・新規', [S.month.cur.visits, S.month.cur.rev, S.month.cur.spend, S.month.cur.newVisits], [1, 8000, 8000, 1]);
  same('今月の残りの予約（R1 7/25・F1 7/28）', [S.month.booked.count, S.month.booked.rev], [2, 12000]);
  same('先月の同じ時期: 来店・売上・新規', [S.month.prevSame.visits, S.month.prevSame.rev, S.month.prevSame.newVisits], [4, 25000, 3]);
  check('先月: 来店', S.month.prevFull.visits, 4);
  // スタッフ（担当したそれぞれに1回・金額はそれぞれの会計のまま）
  const st = {}; R.staff.forEach(function (s) { st[s.name] = s; });
  const mo = function (s, i) { const m = st[s].monthly[i]; return [m.actual, m.exp, m.revActual, m.rev, m.res, m.new]; };
  same('A 5月 [来店,見込み,実績,売上,予約数,新規]（N1・R1）', mo('A', 0), [2, 0, 11000, 11000, 2, 2]);
  same('A 6月（R1 の 6/12 は1回 8,000・M1 の初回）', mo('A', 1), [2, 0, 13000, 13000, 2, 1]);
  same('A 7月（C1・見込み R1 と F1）', mo('A', 2), [1, 2, 6000, 15000, 3, 1]);
  same('A 6月の2回目の来店と、その次回予約', [st.A.monthly[1].vis2N, st.A.monthly[1].next2Cnt], [1, 1]);
  same('B 5月（N1 の初回を担当）', mo('B', 0), [1, 0, 4000, 4000, 1, 1]);
  same('B 6月（F1・X1）', mo('B', 1), [2, 0, 10000, 10000, 2, 2]);
  same('B 7月（C1・見込み F1）', mo('B', 2), [1, 1, 2000, 5000, 2, 1]);
  same('C 6月（M1 の2人目）', mo('C', 1), [1, 0, 2000, 2000, 1, 1]);
  same('初回を担当したお客様 A・B・C', [st.A.acquired, st.B.acquired, st.C.acquired], [4, 4, 1]);
  same('A の直近の初回担当とリピート（N1・R1・M1 のうち R1）', [st.A.reachDen, st.A.reach2Num], [3, 1]);
  same('B の直近の初回担当とリピート（N1・F1・X1 のうち F1）', [st.B.reachDen, st.B.reach2Num], [3, 1]);
  same('A の固定化（R1）と育てた常連', [st.A.fixDenom, st.A.fixNumer, st.A.regulars3], [1, 1, 1]);
  same('A の稼働率 5月・6月（150分÷2日×8時間）', [st.A.utilization[0].rate, st.A.utilization[1].rate], [150 / 960, 150 / 960]);
  same('B の稼働率 5月・6月（30分÷1日・120分÷2日）', [st.B.utilization[0].rate, st.B.utilization[1].rate], [30 / 480, 120 / 960]);
  same('A の今月: 来店・売上・新規・残りの予約', [st.A.month.cur.visits, st.A.month.cur.rev, st.A.month.cur.newVisits, st.A.month.booked.count, st.A.month.booked.rev], [1, 6000, 1, 2, 9000]);
  same('B の今月: 来店・売上・残りの予約', [st.B.month.cur.visits, st.B.month.cur.rev, st.B.month.booked.count, st.B.month.booked.rev], [1, 2000, 1, 3000]);
  check('スタッフの6月の実績の合計＝お店の6月の実績', st.A.monthly[1].revActual + st.B.monthly[1].revActual + st.C.monthly[1].revActual, S.monthly[1].revActual);
  same('6月の来店: お店 4回、スタッフの合計 5回（M1 を2人で担当）', [S.monthly[1].actual, st.A.monthly[1].actual + st.B.monthly[1].actual + st.C.monthly[1].actual], [4, 5]);
  // RFM の F（実来店回数）
  const F = {}; R.rfm.customers.forEach(function (c) { F[c.name] = c.F; });
  same('RFM の F（N1・R1・F1・C1・X1・M1）', [F.N1, F.R1, F.F1, F.C1, F.X1, F.M1], [1, 2, 1, 1, 1, 1]);
}

// ============================================================================
// Fixture SD2 — 2人で初回を担当したお客様のその後と、予約の件数のまま数える指標
// ============================================================================
// Fixture SD を補う（2人で初回を担当した方が常連になる場合、キャンセル率・経路別が予約の件数のままであること、
// 初回のクーポンがその日の2件目の予約のものでも数えること）。基準日 7/20、経路はすべて「電話」（HPB ではない）。
//  W1: 5/05 に A 5,000（10:00・クーポンなし）と B 3,000（11:00・クーポン「CP-W」）→ 初回は A・B の2人で担当、
//      初回のクーポンは CP-W（代表の A の予約ではなく、その日の2件目の予約のもの）。
//      6/15 に A 5,000（10:00）と A 2,000（14:00）→ 2回目の来店 7,000。7/26 に受付待ち A 5,000 → 予約ベース3回。
//      6/20 に B のサロンキャンセル2件、6/25 に A のお客様キャンセル1件（どれも予約の件数のまま）。
//  V2: 6/10 に A 4,000 と B 2,000 → 初回を2人で担当（その後なし）。
// 手計算:
//  来店 3回（W1 5/05・W1 6/15・V2 6/10）、これからの予約 1回、お客様 2人。W1 は来店2回・予約ベース3回、V2 は1回。
//  育てた常連（2回来店して3回目の予約）＝W1 → A・B の両方に1人（初回が A だけなら B は0人）。
//  初回を担当したお客様 A・B とも W1・V2 の2人。月別リピート率・固定化率（初回の月で分ける）は、
//  5月が W1 の [人数1, 2回目の予約1, 2回来店1, 3回目の予約1]、6月が V2 の [1, 0, 0, 0]（A・B とも同じ）。
//  キャンセル率（予約の件数）: お店全体＝キャンセル3 ÷（会計済みの行6＋キャンセル3）＝3/9。
//   6月＝3 ÷（会計済みの行 W1 6/15×2・V2×2 の4＋キャンセル3）＝3/7（来店の数で数えると 3/5）。
//   A の6月＝1 ÷（W1 6/15 の2行＋お客様キャンセル1＋V2 の1行）＝1/4（来店の数なら 1/3）。B の6月＝2 ÷（キャンセル2＋V2 の1行）＝2/3。
//   経路「電話」: 有効な予約の行7（会計済み6＋受付待ち1。来店の数なら4）、キャンセル率 3/9、行は10。
h('■ Fixture SD2: 2人で初回を担当した方のその後・予約の件数のまま数える指標・初回のクーポン');
{
  const V = (o) => rec(Object.assign({ name: o.custKey, route: '電話' }, o));
  const rows = [
    V({ staff: 'A', custKey: 'W1', date: '2026-05-05', start: 1000, dur: 60, kaikeiTotal: 5000, yoyakuTotal: 5000 }),
    V({ staff: 'B', custKey: 'W1', date: '2026-05-05', start: 1100, dur: 30, kaikeiTotal: 3000, yoyakuTotal: 3000, coupon: 'CP-W' }),
    V({ staff: 'A', custKey: 'W1', date: '2026-06-15', start: 1000, dur: 60, kaikeiTotal: 5000, yoyakuTotal: 5000 }),
    V({ staff: 'A', custKey: 'W1', date: '2026-06-15', start: 1400, dur: 20, kaikeiTotal: 2000, yoyakuTotal: 2000 }),
    V({ status: '受付待ち', staff: 'A', custKey: 'W1', date: '2026-07-26', start: 1000, yoyakuTotal: 5000 }),
    V({ status: 'サロンキャンセル', staff: 'B', custKey: 'W1', date: '2026-06-20', start: 1000, yoyakuTotal: 5000 }),
    V({ status: 'サロンキャンセル', staff: 'B', custKey: 'W1', date: '2026-06-20', start: 1100, yoyakuTotal: 3000 }),
    V({ status: 'お客様キャンセル', staff: 'A', custKey: 'W1', date: '2026-06-25', start: 1000, yoyakuTotal: 5000 }),
    V({ staff: 'A', custKey: 'V2', date: '2026-06-10', start: 1000, dur: 60, kaikeiTotal: 4000, yoyakuTotal: 4000 }),
    V({ staff: 'B', custKey: 'V2', date: '2026-06-10', start: 1100, dur: 20, kaikeiTotal: 2000, yoyakuTotal: 2000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-20' });
  const S = R.store;
  const same = (label, got, want) => check(label + ' ' + JSON.stringify(got), JSON.stringify(got) === JSON.stringify(want) ? 1 : 0, 1);
  const st = {}; R.staff.forEach(function (s) { st[s.name] = s; });
  same('月の並び', R.meta.months, ['2026-05', '2026-06', '2026-07']);
  same('来店・これからの予約・お客様', [S.actualVisits, S.expectedFuture, S.customers], [3, 1, 2]);
  same('リピート率（W1）・固定化（W1）', [S.repeatRate, S.repeatNumer, S.fixDenom, S.fixNumer], [50, 1, 1, 1]);
  same('育てた常連 A・B（W1 の初回は2人で担当）', [st.A.regulars3, st.B.regulars3], [1, 1]);
  same('初回を担当したお客様 A・B', [st.A.acquired, st.B.acquired], [2, 2]);
  same('直近の初回担当とリピート A・B', [st.A.reachDen, st.A.reach2Num, st.B.reachDen, st.B.reach2Num], [2, 1, 2, 1]);
  const fm = function (s, i) { const x = st[s].repeatFixMonthly[i]; return [x.cohortN, x.reach2N, x.fix2N, x.fix3N]; };
  same('月別リピート・固定化 B 5月（W1）', fm('B', 0), [1, 1, 1, 1]);
  same('月別リピート・固定化 B 6月（V2）', fm('B', 1), [1, 0, 0, 0]);
  same('月別リピート・固定化 A 5月・6月', [fm('A', 0), fm('A', 1)], [[1, 1, 1, 1], [1, 0, 0, 0]]);
  same('B の5月・6月の新規', [st.B.monthly[0].new, st.B.monthly[1].new], [1, 1]);
  same('初回のクーポン（その日の2件目の予約の CP-W）', R.trend.coupons.map(function (c) { return [c.coupon, c.n, c.repeat, c.ltv]; }), [['CP-W', 1, 1, 15000]]);
  // 予約の件数のまま数える指標
  same('キャンセル（お店全体）: 分母・サロン・お客様', [S.cancel.confirmed, S.cancel.salonCount, S.cancel.customerCount], [9, 2, 1]);
  check('キャンセル率（お店全体）3/9', S.cancel.totalRate, 3 / 9);
  check('6月のキャンセル率（お店）3/7（来店の数なら 3/5）', S.monthly[1].cancel, 3 / 7);
  same('A の6月: キャンセル1件・分母4（来店の数なら3）', [st.A.monthly[1].cancelCnt, st.A.monthly[1].cancelDen], [1, 4]);
  check('A の6月のキャンセル率 1/4', st.A.monthly[1].cancel, 1 / 4);
  same('B の6月: キャンセル2件・分母3', [st.B.monthly[1].cancelCnt, st.B.monthly[1].cancelDen], [2, 3]);
  check('B の6月のキャンセル率 2/3', st.B.monthly[1].cancel, 2 / 3);
  same('経路「電話」: 有効な予約の行・行の数（来店の数なら 4）', [S.route.length, S.route[0].name, S.route[0].eff, S.route[0].total], [1, '電話', 7, 10]);
  check('経路「電話」のキャンセル率 3/9', S.route[0].cancel, 3 / 9);
  // 同じ日の来店（スタッフごと）: A の6月は W1 の6/15（2行で1回 7,000）と V2（4,000）
  same('A の6月の来店・実績', [st.A.monthly[1].actual, st.A.monthly[1].revActual], [2, 11000]);
}

// ============================================================================
// Fixture TU — お直し（前の来店から10日以内で、会計が0円の来店）は来店周期に入れない（オーナー確定・2026-11-30）
// ============================================================================
// お直しの日は周期の起点にせず、次の来店までの間隔はお直しの前の来店から測る。来店数・最終来店日（R）・RFM の F には
// 来店として数える。同じ日の会計は合算してから0円かを見る。基準日 7/20（R＝基準日−最終来店日）。
//  T1: 5/01 有料・5/06 0円（5日後＝お直し）・6/10 有料 → 間隔 [40]（5/01→6/10）、周期40。R＝40 ≤ 60 → 呼び戻さない
//  T2: 5/01 有料・5/04 有料（3日後でも有料はお直しでない）→ [3]、周期3。R＝77 > 4.5 → 呼び戻し
//  T3: 5/01 有料・5/12 0円（11日後＝10日を超えるのでお直しでない）→ [11]、周期11。R＝69 > 16.5 → 呼び戻し
//  T4: 5/01 有料・5/11 0円（ちょうど10日後＝お直し）→ 間隔なし → 周期はお店全体の中央値（最低30日）＝30。R＝70（お直しの日から）> 45 → 呼び戻し
//  T5: 4/01 有料・4/05 0円（お直し）・4/12 0円（前の来店 4/05 から7日＝お直し）・5/20 有料 → [49]（4/01→5/20）、周期49。
//      来店は4回（RFM の F＝4）。R＝61 ≤ 73.5 → 呼び戻さない
//  T6: 5/01 有料・5/06 に 0円 と 2,000円（同じ日は合算して2,000円＝お直しでない）→ [5]、周期5。R＝75 > 7.5 → 呼び戻し
//  T7: 6/20 有料・6/25 0円（お直し）・7/30 受付待ち → 間隔なし → 周期30。R＝25 ≤ 45、予約もあり → 呼び戻さない
// お店全体の間隔 [3, 5, 11, 40, 49] → 中央値11日、周期のある方5人、お直し5回（T1・T4・T5×2・T7）、呼び戻し候補4人（T2・T3・T4・T6）。
// （お直しを周期に入れていたときは、間隔 [3,4,5,5,5,7,10,11,35,38] の中央値6日・7人、T1 の周期20・T4 は10・T5 は7で、
//   呼び戻し候補は T7 以外の6人、周期超過で予約ありが T7 の1人だった）
h('■ Fixture TU: お直し（前の来店から10日以内・会計0円）は来店周期に入れない');
{
  const V = (o) => rec(Object.assign({ staff: 'A', name: o.custKey, route: '直接来店' }, o));
  const rows = [
    V({ custKey: 'T1', date: '2026-05-01', kaikeiTotal: 6000 }), V({ custKey: 'T1', date: '2026-05-06', kaikeiTotal: 0 }), V({ custKey: 'T1', date: '2026-06-10', kaikeiTotal: 6000 }),
    V({ custKey: 'T2', date: '2026-05-01', kaikeiTotal: 5000 }), V({ custKey: 'T2', date: '2026-05-04', kaikeiTotal: 3000 }),
    V({ custKey: 'T3', date: '2026-05-01', kaikeiTotal: 5000 }), V({ custKey: 'T3', date: '2026-05-12', kaikeiTotal: 0 }),
    V({ custKey: 'T4', date: '2026-05-01', kaikeiTotal: 5000 }), V({ custKey: 'T4', date: '2026-05-11', kaikeiTotal: 0 }),
    V({ custKey: 'T5', date: '2026-04-01', kaikeiTotal: 5000 }), V({ custKey: 'T5', date: '2026-04-05', kaikeiTotal: 0 }),
    V({ custKey: 'T5', date: '2026-04-12', kaikeiTotal: 0 }), V({ custKey: 'T5', date: '2026-05-20', kaikeiTotal: 5000 }),
    V({ custKey: 'T6', date: '2026-05-01', kaikeiTotal: 5000 }), V({ custKey: 'T6', date: '2026-05-06', kaikeiTotal: 0 }), V({ custKey: 'T6', date: '2026-05-06', kaikeiTotal: 2000 }),
    V({ custKey: 'T7', date: '2026-06-20', kaikeiTotal: 5000 }), V({ custKey: 'T7', date: '2026-06-25', kaikeiTotal: 0 }),
    V({ status: '受付待ち', custKey: 'T7', date: '2026-07-30', yoyakuTotal: 5000 })
  ];
  const R = engine.compute(rows, { asOf: '2026-07-20' });
  const S = R.store;
  const same = (label, got, want) => check(label + ' ' + JSON.stringify(got), JSON.stringify(got) === JSON.stringify(want) ? 1 : 0, 1);
  const c = {}; R.rfm.customers.forEach(function (x) { c[x.name] = x; });
  check('お店全体の来店周期 [3,5,11,40,49] の中央値11日（お直しを入れると6日）', S.visitCycleMedianDays, 11);
  check('周期のある方（お直しを除いて別の日に2回来店）5人', S.visitCycleCustomers, 5);
  check('お直しの回数 5回（T1・T4・T5×2・T7）', S.visitCycleTouchUps, 5);
  same('本人の周期 T1〜T7', ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(function (k) { return c[k].ownCycle; }), [40, 3, 11, 30, 49, 5, 30]);
  same('呼び戻し候補 T1〜T7', ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(function (k) { return c[k].callback; }), [false, true, true, true, false, true, false]);
  same('呼び戻し候補 4人・周期超過で予約あり 0人', [R.rfm.callbackCount, R.rfm.overdueWithBooking], [4, 0]);
  same('お直しも来店として数える（来店17回・T5 の F は4回）', [S.actualVisits, c.T5.F], [17, 4]);
  check('最終来店日はお直しの日（T4 の R＝70日）', c.T4.daysSince, 70);
}

// ============================================================================
// Fixture TU2 — 返金を含む同じ日の会計の合計が0円なら、税込でも税抜でもお直し
// ============================================================================
// T8: 5/01 有料 5,000・5/06 に 4,400／1,100／−5,500 の3件（合計0円＝5日後のお直し）・6/10 有料 5,000。基準日 7/20。
// 間隔は 5/01→6/10 の [40] → 来店周期40日・本人の周期40日・お直し1回・来店3回。税抜（10%）で割ると3件の合計は
// −0.0000000000009円のような端数になるが、0円として扱う（以前は税抜のときだけお直しにならず、間隔 [5,35]・周期20日だった）。
h('■ Fixture TU2: 返金を含む同じ日の会計（合計0円）は、税込でも税抜でもお直し');
{
  const V = (o) => rec(Object.assign({ staff: 'A', custKey: 'T8', name: 'T8', route: '直接来店' }, o));
  const rows = [V({ date: '2026-05-01', kaikeiTotal: 5000 }), V({ date: '2026-05-06', kaikeiTotal: 4400 }), V({ date: '2026-05-06', kaikeiTotal: 1100 }),
    V({ date: '2026-05-06', kaikeiTotal: -5500 }), V({ date: '2026-06-10', kaikeiTotal: 5000 })];
  [0, 0.1].forEach(function (tax) {
    const R = engine.compute(rows, { asOf: '2026-07-20', taxRate: tax });
    const c = R.rfm.customers[0];
    check('税率' + tax + ': 来店周期 40日（お直しの前の来店から）', R.store.visitCycleMedianDays, 40);
    check('税率' + tax + ': お直し 1回', R.store.visitCycleTouchUps, 1);
    check('税率' + tax + ': 本人の周期 40日', c.ownCycle, 40);
    check('税率' + tax + ': 来店 3回', R.store.actualVisits, 3);
  });
}

console.log(`\n\x1b[1mSUMMARY\x1b[0m  \x1b[32m${pass} pass\x1b[0m · \x1b[31m${fail} fail\x1b[0m`);
process.exit(fail > 0 ? 1 : 0);
