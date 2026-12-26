import assert from "node:assert/strict";
import vm from "node:vm";
import { appScript } from "./load-app.mjs";

const ctx = vm.createContext({
  console,
  Math,
  Number,
  document: {
    getElementById() { return null; },
    createElement() { return { textContent: "", innerHTML: "" }; },
  },
});
vm.runInContext(appScript, ctx, { filename: "crashla.js" });

const mpiByCohort = vm.runInContext(`
  Object.fromEntries(HUMAN_HELMERS.map(hh => [hh,
    Object.fromEntries(METRIC_DEFS.filter(m => m.humanMPI && m.humanMPI[hh])
      .map(m => [m.key, m.humanMPI[hh]]))]))`, ctx);

// All cohorts must exist and HumansAV must cover every metric with bands
const cohortCount = vm.runInContext("HUMAN_HELMERS.length", ctx);
assert.ok(
  Object.keys(mpiByCohort).length === cohortCount && Object.keys(mpiByCohort.HumansAV).length >= 10,
  `Replicata: collect humanMPI bands per cohort from METRIC_DEFS.
Expectata: ${cohortCount} cohorts, with HumansAV covering all metrics.
Resultata: cohorts ${JSON.stringify(Object.keys(mpiByCohort))}, HumansAV metrics ${Object.keys(mpiByCohort.HumansAV || {}).length}.`);

// No elision: every metric HumansAV covers is also covered by HumansUS
// (sourced, or estimated with wide bands where no national rate is published)
// and by HumansRideshare. HumansRideshare must be DISTINCT from HumansAV:
//  - fatality: the sourced Uber/Lyft rate (safer than AV cities);
//  - every other metric: computed from the AV-cities band but wider on both sides
//    (lo lower, hi higher) — never byte-identical.
const rideshare = mpiByCohort.HumansRideshare;
const av = mpiByCohort.HumansAV;
const us = mpiByCohort.HumansUS;
// Sanity bound (relaxed 2026-08-28): the sourced Uber/Lyft band (0.62-0.95
// deaths/100M, 2019-2022) sits ENTIRELY above the re-vintaged IIHS urban band
// (0.95-1.20/100M, 2021-2024) — rideshare drivers ran ~30-50% safer than the
// urban average in the same years, so non-overlap is the data, not nonsense.
// The old "rideshare lo must not exceed AV-cities hi" overlap requirement is
// replaced by a magnitude bound (rideshare no more than ~2x safer).
// Since 2026-11-21 the band is those rates on the AV side's counting basis,
// each over FARS 2024's 1.54 vehicles per fatal crash (163M-249M; audit A12
// of 2026-11-20): its low edge is 1.55 times the urban band's top, still
// inside the bound.
assert.ok(
  rideshare && rideshare.fatality &&
    rideshare.fatality.lo < 2 * av.fatality.hi && // sanity: same order of magnitude
    (rideshare.fatality.lo !== av.fatality.lo || rideshare.fatality.hi !== av.fatality.hi),
  `Replicata: compare HumansRideshare fatality band to HumansAV.
Expectata: rideshare fatality is the sourced Uber/Lyft rate, distinct from AV cities and within ~2x of its ceiling.
Resultata: rideshare ${JSON.stringify(rideshare && rideshare.fatality)}, AV ${JSON.stringify(av.fatality)}.`);
for (const key of Object.keys(av)) {
  assert.ok(
    us[key],
    `Replicata: check HumansUS coverage of the metric ${key}.
Expectata: present — no metric is elided; missing national rates are estimated with wide bands.
Resultata: HumansUS ${key} was ${JSON.stringify(us[key])}.`);
  if (key === "fatality") continue;
  assert.ok(
    rideshare[key] && rideshare[key].lo < av[key].lo && rideshare[key].hi > av[key].hi,
    `Replicata: compare HumansRideshare.${key} to HumansAV.${key}.
Expectata: rideshare band leans wider on both sides (lo lower, hi higher), not a clone.
Resultata: rideshare ${JSON.stringify(rideshare[key])}, AV ${JSON.stringify(av[key])}.`);
}

// Subset ordering: if B ⊂ A (fewer incidents), then MPI-B ≥ MPI-A.
// Each pair is [parent, subset] where subset.lo ≥ parent.lo and
// subset.hi ≥ parent.hi. All three cohorts now cover the full chain; the
// skip guard below only matters if a future cohort lacks a metric.
const subsetPairs = [
  ["all", "nonstationary"],
  ["nonstationary", "roadwayNonstationary"],
  ["all", "atfault"],
  ["atfault", "atfaultInjury"],
  ["all", "injury"],
  ["injury", "atfaultInjury"],
  ["injury", "hospitalization"],
  ["hospitalization", "seriousInjury"],
  ["seriousInjury", "fatality"],
];

for (const [cohort, mpi] of Object.entries(mpiByCohort)) {
  // Every metric must have 0 < lo < hi
  for (const [key, val] of Object.entries(mpi)) {
    assert.ok(
      val.lo > 0 && val.hi > val.lo,
      `Replicata: inspect ${cohort} humanMPI for metric ${key}.
Expectata: 0 < lo < hi.
Resultata: lo=${val.lo}, hi=${val.hi}.`);
  }
  for (const [parent, subset] of subsetPairs) {
    if (!mpi[parent] || !mpi[subset]) continue;
    assert.ok(
      mpi[subset].lo >= mpi[parent].lo && mpi[subset].hi >= mpi[parent].hi,
      `Replicata: compare ${cohort} humanMPI.${subset} (subset) to humanMPI.${parent} (superset).
Expectata: ${subset}.lo (${mpi[subset].lo}) ≥ ${parent}.lo (${mpi[parent].lo}) and ${subset}.hi (${mpi[subset].hi}) ≥ ${parent}.hi (${mpi[parent].hi}).
Resultata: lo ok=${mpi[subset].lo >= mpi[parent].lo}, hi ok=${mpi[subset].hi >= mpi[parent].hi}.`);
  }
}

// The two log-interpolated severity-tail HumansUS bands are estimates (no
// published national per-mile rate), so they must keep appropriately wide
// error bars — guard against a later regression to false precision. (Sourced
// bands like injury run a ~1.4x lo→hi spread; these estimated ones are
// deliberately wider.) Hospitalization+ was the third until 2026-10-03, when
// it moved to the CRSS-measured national transport rate (a sourced ~1.47x
// band: police-reported to Blincoe-adjusted; human-benchmark-provenance.qual
// pins it), so it leaves this list.
for (const key of ["airbag", "seriousInjury"]) {
  const b = us[key];
  assert.ok(
    b.hi / b.lo >= 2.5,
    `Replicata: measure the HumansUS ${key} band width (hi/lo).
Expectata: ≥ 2.5x — an estimated band carrying honest, wide uncertainty.
Resultata: lo=${b.lo}, hi=${b.hi}, ratio=${(b.hi / b.lo).toFixed(2)}.`);
}

// At-fault band universe-matching: the lo anchor uses the any-property-damage
// universe where the at-fault share → ~1, so it collapses to the all-crash lo.
// The hi anchor is how often insurers paid for damage a driver did to others'
// property (since 2026-12-24; until then half the police-reported rate). Those
// claims are fewer than the crashes reported to police, whoever was at fault,
// so it must exceed the all-crash hi. Guards against regressing to a single
// share applied across mismatched universes (the pre-2026-06-12 derivation).
for (const [cohort, mpi] of Object.entries(mpiByCohort)) {
  assert.equal(
    mpi.atfault.lo,
    mpi.all.lo,
    `Replicata: compare ${cohort} at-fault band lo to the all-crash band lo.
Expectata: equal (at-fault share → ~1 in the any-property-damage universe).
Resultata: atfault.lo=${mpi.atfault.lo}, all.lo=${mpi.all.lo}.`);
  assert.ok(
    mpi.atfault.hi > mpi.all.hi,
    `Replicata: compare ${cohort} at-fault band hi to the all-crash band hi.
Expectata: strictly greater (at-fault claims are fewer than the crashes reported to police, whoever was at fault).
Resultata: atfault.hi=${mpi.atfault.hi}, all.hi=${mpi.all.hi}.`);
}

// Display order: METRIC_DEFS lists each superset before its subsets, so the
// metric radios / cards / tables read in increasing-severity (rarity) order
// (e.g. at-fault injury after injury, not before).
const metricOrder = vm.runInContext(`METRIC_DEFS.map(m => m.key)`, ctx);
for (const [parent, subset] of subsetPairs) {
  assert.ok(
    metricOrder.indexOf(parent) < metricOrder.indexOf(subset),
    `Replicata: compare METRIC_DEFS positions of ${parent} (superset) and ${subset} (subset).
Expectata: ${parent} listed before ${subset} (severity order).
Resultata: order is ${JSON.stringify(metricOrder)}.`);
}

console.log("qual pass: humanMPI subset chain ordering is consistent");
