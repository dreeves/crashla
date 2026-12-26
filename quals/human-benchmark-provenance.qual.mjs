// Pins the AV-cities human benchmark bands for injury / airbag / serious-injury+
// to Waymo's LIVE Safety Impact hub per-area benchmark rates (data through
// Sep 2026, eleven areas: Phoenix, SF Bay Area, LA, Austin and Atlanta, and,
// added by the release of Dec 16, 2026, Miami, Dallas, Houston, San Antonio,
// Orlando and Nashville; retrieved 2026-12-17 from the CSV3 the hub links,
// Last-Modified Dec 15, 2026 22:53:27 GMT; previously, thru Jun 2026 over five
// areas, CSV3 v2 of 2026-10-27 and the Sep-24 file's values of 2026-09-25,
// and the thru-Mar-2026 values of 2026-08-22 — supersedes the Kusano &
// Scanlon 56.7M paper pin: same methodology family, updated denominators and
// city set). The rates are Waymo's DYNAMIC benchmarks (CSV3 rows without the
// "(non-Dynamic)" suffix), re-weighted to where Waymo drove, so they shift
// every release. Three significant figures (the page rounds to 2 dp, which
// would move the SSI+ hi edge 3.3%: Phoenix 0.1033 shows as "0.10"). So a band edge can't silently drift
// from its source. Each band edge = 1e6 / per-city IPMM: the lo (fewest miles
// between crashes) = the highest-rate city, the hi = the lowest-rate city.
// The geometric-mean central the cards use must sit near the hub's
// All-Locations blended value. When the hub next updates, re-pin here FIRST
// (red), then the bands. Since 2026-10-03 this qual also pins the
// Hospitalization+ and nonstationary bands to their CRSS 2024 derivations
// (blocks below), beside its older pins of WAYMO_PUBLISHED_IPMM and the
// Uber/Lyft fatality band, which since 2026-11-21 is re-derived from the two
// companies' published rates and FARS 2024's vehicles per fatal crash. Since
// 2026-12-24 one block derives the all-incidents, nonstationary, nonstationary
// non-parking-lot and at-fault bands of both cohorts from their sources, with
// crashes in parking lots on every edge whose metric counts them.
import assert from "node:assert/strict";
import vm from "node:vm";
import { appScript, dataScript } from "./load-app.mjs";

const ctx = vm.createContext({ console, Math, Number, Object, JSON, Array, Set, Map, isFinite, parseFloat, parseInt, Date });
vm.runInContext(dataScript, ctx, { filename: "data.js" });
vm.runInContext(appScript, ctx, { filename: "crashla.js" });
// A metric's human bands (its METRIC_DEFS entry's humanMPI), read, never
// assumed: until 2026-11-06 a METRIC_DEFS without the metric stopped this
// qual on a TypeError naming nothing.
const humanBands = key => {
  const def = vm.runInContext(`METRIC_DEFS.find(m => m.key === ${JSON.stringify(key)})`, ctx);
  assert.ok(def !== undefined,
    `Replicata: find the ${JSON.stringify(key)} entry of METRIC_DEFS in crashla.js.
Expectata: one, holding the human bands (humanMPI) this qual pins.
Resultata: none; the metrics are ${JSON.stringify(vm.runInContext("METRIC_DEFS.map(m => m.key)", ctx))}.`);
  return def.humanMPI;
};

// Waymo Safety Impact hub, per-area human benchmark IPMM (thru Sep 2026),
// to three significant figures: hiRate = the highest-rate area (SF Bay Area
// for injury/SSI+, Atlanta for airbag), loRate = the lowest-rate area
// (Phoenix for injury/SSI+, LA for airbag), over all eleven areas the hub
// benchmarks (HUB_AREAS below, which holds the unrounded rates and against
// which these are checked); the six areas added on Dec 16, 2026 set no edge.
const SRC = {
  injury:        { hiRate: 7.01, loRate: 2.17, blended: 4.00 },
  airbag:        { hiRate: 3.02, loRate: 1.16, blended: 1.77 },
  seriousInjury: { hiRate: 0.412, loRate: 0.124, blended: 0.225 },
};
const REL_TOL = 0.01; // 1% — allows rounding of the edges to clean integers

for (const [key, r] of Object.entries(SRC)) {
  const band = humanBands(key).HumansAV;
  const expLo = 1e6 / r.hiRate; // highest-rate city = lowest MPI
  const expHi = 1e6 / r.loRate; // lowest-rate city = highest MPI
  const okLo = Math.abs(band.lo - expLo) / expLo <= REL_TOL;
  const okHi = Math.abs(band.hi - expHi) / expHi <= REL_TOL;
  assert.ok(
    okLo && okHi,
    `Replicata: check the AV-cities ${key} band against the Waymo hub per-city rates (${r.hiRate} to ${r.loRate} IPMM).
Expectata: lo = 1e6/${r.hiRate} ≈ ${Math.round(expLo)} and hi = 1e6/${r.loRate} ≈ ${Math.round(expHi)} (within ${REL_TOL * 100}%).
Resultata: lo=${band.lo} (off ${(100 * (band.lo - expLo) / expLo).toFixed(1)}%), hi=${band.hi} (off ${(100 * (band.hi - expHi) / expHi).toFixed(1)}%).`);

  // The geometric-mean central (used by the "Nx safer" cards) must sit near
  // the hub's mileage-blended value — sanity that the band brackets the right
  // point. 20% (was 15% until 2026-09-25, human-approved): the thru-Jun-2026
  // airbag span is lopsided around its blend, because the high-rate edge is
  // Atlanta: geomean 17.1% off on the Sep-24 file, 14.65% on CSV3 v2 (pinned
  // 2026-10-27). 20% stays: at 15% the margin would be 0.35 points, and the
  // v1-to-v2 correction alone moved the gap 2.5.
  const geo = Math.sqrt(band.lo * band.hi);
  const geoIpmm = 1e6 / geo;
  assert.ok(
    Math.abs(geoIpmm - r.blended) / r.blended <= 0.20,
    `Replicata: geometric-mean central of the ${key} band.
Expectata: within 20% of the hub's All-Locations blended ${r.blended} IPMM.
Resultata: ${geoIpmm.toFixed(2)} IPMM.`);
}

// --- Derived HumansAV bands and Waymo's own published rates (2026-09-26) ---
// at-fault injury = injury lo/0.94 .. injury hi/0.5 (documented at the
// METRIC_DEFS entry). It went stale silently once before (2026-07-24), so it
// is pinned to the injury band here. (Hospitalization+ was pinned here too,
// bracketed by 1M/airbag blended .. 1M/SSI+ blended, until 2026-10-03; it is
// now CRSS-measured, see the next block.)
// WAYMO_PUBLISHED_IPMM is the hub's All-Locations Waymo rates (CSV3 thru
// Sep 2026, eleven areas: 0.634036 / 0.294900 / 0.011796; thru Jun 2026, five
// areas, 0.67446 / 0.29484 / 0.011057), to four significant figures. Until
// 2026-10-03 it held the page's 2-dp 0.67 / 0.29 / 0.01, and the cross-check's
// serious-injury+ ratio divided by that rounded 0.01: 3.6x where the unrounded
// rate gives 3.3x (audit #8).
{
  const band = k => humanBands(k).HumansAV;
  const near = (x, y) => Math.abs(x - y) / y <= 0.01;
  const inj = band("injury"), afi = band("atfaultInjury");
  assert.ok(near(afi.lo, inj.lo / 0.94) && near(afi.hi, inj.hi / 0.5),
    `Replicata: derive the HumansAV at-fault injury band from the injury band.
Expectata: lo = injury lo/0.94 ≈ ${Math.round(inj.lo / 0.94)}, hi = injury hi/0.5 = ${inj.hi / 0.5} (within 1%).
Resultata: [${afi.lo}, ${afi.hi}].`);
  const pub = vm.runInContext("WAYMO_PUBLISHED_IPMM", ctx);
  assert.equal(JSON.stringify(pub), JSON.stringify({ injury: 0.634, airbag: 0.2949, ssi: 0.0118 }),
    `Replicata: read WAYMO_PUBLISHED_IPMM.
Expectata: the hub's unrounded All-Locations Waymo rates thru Sep 2026 to four significant figures (CSV3 0.634036 / 0.294900 / 0.011796), {injury 0.6340, airbag 0.2949, ssi 0.01180}.
Resultata: ${JSON.stringify(pub)}.`);
}

// --- Hospitalization+ bands: CRSS-measured hospital transport (2026-10-03, audit #1) ---
// Until 2026-10-03 both bands claimed that no human hospital-transport rate
// exists: AV cities was bracketed between airbag and SSI+ (617k-4.695M) and
// US average log-interpolated (1.8M-7.9M), both centres ~2x too safe. CRSS
// records transport directly (person.csv HOSPITAL 1-6: EMS air/ground/unknown
// mode, law enforcement, unknown source, other; 0 = not transported).
// Hospitalization+ = a crash in which anyone was transported for treatment or
// had a suspected-serious (A) or fatal (K) injury (MAX_SEV 3-4), matching the
// page's hosp severities (SGO "W/ Hospitalization", "Serious", "Fatality").
// Weighted CRSS 2024 (static.nhtsa.gov/nhtsa/downloads/CRSS/2024/CRSS2024CSV.zip),
// crashed in-transport vehicles, VMT 3,294,031M (NHTSA 813791):
//   - AV cities: urban non-interstate passenger vehicles (BODY_TYP 1-49),
//     Hospitalization+ involvements / injury-crash involvements = 0.54291 and
//     / airbag-crash involvements = 0.65732 (a ratio of rates, not a share:
//     only 37% of airbag-crash involvements had a transport). Applied to the
//     hub's per-area OBSERVED any-injury rates (CSV3 "Any-injury-reported
//     (Observed, Dynamic)": no Blincoe correction, the CRSS ratio being
//     police-reported on both sides) and per-area airbag rates (CSV3 "Any
//     Airbag Deployment", Dynamic); band = the per-area extremes across both
//     routes.
//   - US average: hi = the police-reported national rate, 0.51169 per M mi
//     (all in-transport vehicles, all roads); lo = that rate raised for the
//     31.9% of injury-crash vehicles not reported to police (Blincoe et al.
//     2023, NHTSA 813403, Table 2-9) — an upper bound for transport crashes,
//     since unreported injury crashes "tend to involve only minor or moderate
//     injuries" (p. 3; MAIS1 33.9% vs MAIS3 6.3% unreported).
// Re-pin here FIRST (red) when the hub or CRSS updates.
const CRSS2024 = {
  hospPerInjury: 0.54291, hospPerAirbag: 0.65732, // AV cities (urban non-interstate passenger vehicles)
  usHospPerM: 0.51169,                             // US: police-reported Hospitalization+ involvements per M mi
  stoppedAV: 0.14587, stoppedUS: 0.12937,          // P_CRASH1 = 5 "Stopped in Roadway" share (next block)
};
const BLINCOE2023_INJURY_UNREPORTED = 0.319; // Table 2-9, injury vehicles
const HUB_AREAS = {
  // The CSV3 the hub links since Dec 16, 2026 (data through Sep 2026; MD5,
  // the file's ETag, c8a2b7b85701044c97de7d6e27755fb5), rows with Grouping
  // Type and Conflict Partner Type Group "All Crashes", Benchmark IPMM:
  // [any-injury (Dynamic, the hub's Blincoe-corrected "Any-injury-reported"),
  // observed any-injury ("Any-injury-reported (Observed, Dynamic)"),
  // any-vehicle airbag ("Any Airbag Deployment"), SSI+ ("Suspected Serious
  // Injury+")], for each area the hub benchmarks: the five it had through
  // June 2026 (CSV3 v2 of Sep 28, 2026 until 2026-12-17) and the six counties
  // the Dec-16 release added. The sub-county rows of the two multi-county
  // areas (San Francisco, San Mateo, Santa Clara; Fulton, DeKalb, Clayton)
  // are not areas and are left out, as they were.
  // https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/CSV3%20-%20Collision%20Counts%20and%20Comparison%20to%20Benchmarks%20202009-202609-2022benchmark.csv
  "Phoenix (Maricopa)":   [2.16850, 1.48561, 1.44374, 0.12420],
  "SF Bay Area":          [7.01194, 4.78786, 2.12065, 0.41192],
  "Los Angeles":          [2.37749, 1.62616, 1.15575, 0.15417],
  "Austin (Travis)":      [3.70654, 2.53253, 2.77575, 0.17679],
  "Atlanta Area":         [6.48723, 4.42492, 3.01579, 0.21788],
  "Miami (Miami-Dade)":   [4.26456, 2.91158, 2.15863, 0.13443],
  "Dallas":               [3.26454, 2.22994, 2.42658, 0.16113],
  "San Antonio (Bexar)":  [3.95671, 2.70245, 2.86634, 0.13205],
  "Nashville (Davidson)": [5.88727, 4.02874, 3.00214, 0.30526],
  "Houston (Harris)":     [3.86788, 2.64233, 2.52371, 0.19428],
  "Orlando (Orange)":     [2.82182, 1.92635, 1.32827, 0.12910],
};
// All Locations (mileage blended), the same four comparisons.
const HUB_BLENDED = { injury: 3.99524, injuryObserved: 2.73021, airbag: 1.77301, seriousInjury: 0.22534 };
// SRC's rounded rates are the extremes and blends of this table, over every
// area it holds (since 2026-12-17; until then SRC's two rates per metric were
// typed apart from any per-area table, so a band could rest on two areas
// while the hub benchmarked more).
{
  const column = { injury: 0, airbag: 2, seriousInjury: 3 };
  const sig3 = x => Number(x.toPrecision(3));
  const derived = Object.fromEntries(Object.entries(column).map(([key, i]) => {
    const rates = Object.values(HUB_AREAS).map(r => r[i]);
    return [key, { hiRate: sig3(Math.max(...rates)), loRate: sig3(Math.min(...rates)), blended: sig3(HUB_BLENDED[key]) }];
  }));
  assert.deepEqual(derived, SRC,
    `Replicata: take each metric's highest and lowest per-area rate and its blend from HUB_AREAS (${Object.keys(HUB_AREAS).length} areas) to three significant figures.
Expectata: SRC's rates, ${JSON.stringify(SRC)}.
Resultata: ${JSON.stringify(derived)}.`);
}
// Two sources' URLs as the bands' srcLinks give them. crashla.js's
// BENCHMARK_SOURCES holds each URL's one label, the text of its link on the
// page; the CRSS one must name CRSS.
const CRSS2024_URL = "https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/CRSS/2024/";
const BLINCOE2023_URL = "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813403";
{
  const label = vm.runInContext(`BENCHMARK_SOURCES[${JSON.stringify(CRSS2024_URL)}]`, ctx);
  assert.match(String(label), /CRSS/,
    `Replicata: read the label BENCHMARK_SOURCES gives ${CRSS2024_URL}.
Expectata: it names CRSS, so every band citing that URL names CRSS on the page.
Resultata: ${JSON.stringify(label)}.`);
}
// The comment lines of one METRIC_DEFS entry in crashla.js, from its
// `{ key: "<key>",` to the next entry's: the derivation written beside the
// bands, without their src strings.
function metricDefComments(key) {
  const start = appScript.indexOf(`{ key: ${JSON.stringify(key)},`);
  const end = appScript.indexOf("{ key: ", start + 1);
  assert.ok(start >= 0 && end > start, `crashla.js: no METRIC_DEFS entry for ${key} followed by another`);
  return appScript.slice(start, end).split("\n").filter(l => /^\s*\/\//.test(l)).join("\n");
}
{
  const bands = Object.fromEntries(["hospitalization"].map(k => [k, humanBands(k)]));
  const near = (x, y) => Math.abs(x - y) / y <= 0.01;
  const routes = Object.entries(HUB_AREAS).flatMap(([area, [, injObserved, ab]]) => [
    [`${area}, injury route`, injObserved * CRSS2024.hospPerInjury], [`${area}, airbag route`, ab * CRSS2024.hospPerAirbag]]);
  const top = routes.reduce((a, b) => b[1] > a[1] ? b : a), bottom = routes.reduce((a, b) => b[1] < a[1] ? b : a);
  const expLo = 1e6 / top[1], expHi = 1e6 / bottom[1];
  const av = bands.hospitalization.HumansAV;
  assert.ok(near(av.lo, expLo) && near(av.hi, expHi),
    `Replicata: apply the CRSS 2024 Hospitalization+ ratios (${CRSS2024.hospPerInjury} per injury-crash, ${CRSS2024.hospPerAirbag} per airbag-crash involvement) to the hub's ${Object.keys(HUB_AREAS).length} per-area observed-injury and airbag rates.
Expectata: HumansAV hospitalization lo = 1e6/max ≈ ${Math.round(expLo)} (${top[0]}), hi = 1e6/min ≈ ${Math.round(expHi)} (${bottom[0]}), within 1%.
Resultata: [${av.lo}, ${av.hi}].`);
  const blendLo = 1e6 / (HUB_BLENDED.injuryObserved * CRSS2024.hospPerInjury), blendHi = 1e6 / (HUB_BLENDED.airbag * CRSS2024.hospPerAirbag);
  const geo = Math.sqrt(av.lo * av.hi);
  assert.ok(geo >= blendLo && geo <= blendHi,
    `Replicata: compare the HumansAV hospitalization band's geometric centre with the two mileage-blended routes.
Expectata: between ${Math.round(blendLo)} (injury route) and ${Math.round(blendHi)} (airbag route).
Resultata: ${Math.round(geo)}.`);
  const us = bands.hospitalization.HumansUS;
  const usHi = 1e6 / CRSS2024.usHospPerM, usLo = usHi * (1 - BLINCOE2023_INJURY_UNREPORTED);
  assert.ok(near(us.hi, usHi) && near(us.lo, usLo),
    `Replicata: derive the HumansUS hospitalization band from the CRSS 2024 national rate (${CRSS2024.usHospPerM} per M mi) and Blincoe et al. 2023's ${(BLINCOE2023_INJURY_UNREPORTED * 100).toFixed(1)}% unreported injury-crash vehicles.
Expectata: hi ≈ ${Math.round(usHi)}, lo ≈ ${Math.round(usLo)} (within 1%).
Resultata: [${us.lo}, ${us.hi}].`);
  // Provenance in the code, not in the src sentences (2026-10-04, human-
  // approved): the src texts are the human's English, which this qual does
  // not dictate. Until 2026-10-04 the AV src had to state 0.543 and 0.657,
  // the US src 31.9, and both had to name CRSS. Now each band's srcLinks cite
  // CRSS 2024 (on the page, its source link reads "NHTSA CRSS 2024"), the US
  // band's also Blincoe et al. 2023, and the comments of crashla.js's
  // hospitalization entry state the inputs this block derives the edges
  // from. The src keeps one check: it must not claim that no human
  // hospital-transport rate exists (audit #1).
  for (const [cohort, h] of [["HumansAV", av], ["HumansUS", us]]) {
    assert.ok(!/no direct|No national hospital-transport/.test(h.src) && h.srcLinks.includes(CRSS2024_URL),
      `Replicata: read the ${cohort} hospitalization band's src and srcLinks.
Expectata: srcLinks cite CRSS 2024 (${CRSS2024_URL}), and the src no longer claims that no human hospital-transport rate exists.
Resultata: srcLinks ${JSON.stringify(h.srcLinks)}; src ${h.src}`);
  }
  // The band links the release notes of the hub release whose CSV3 gives its
  // edges, beside the hub (2026-10-30 audit, LNK-2; until 2026-10-31 it linked
  // the hub and CRSS only). Until 2026-12-17 that was the Oct-2 edition,
  // which alone linked CSV3 v2 (the hub page's CSV3 link served v1, whose SF
  // Bay 4.538677 gives 406K against v2's 402K); since the Dec-16 release the
  // hub links the CSV3 the edges come from, and the notes are that release's.
  // Its Uber/Lyft band takes its links.
  const RELEASE_NOTES_URL = "https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/Waymo_Safety_Impact_Data_Hub_Release_Notes_20261216.pdf";
  assert.ok(av.srcLinks.includes(RELEASE_NOTES_URL),
    `Replicata: read the HumansAV hospitalization band's srcLinks.
Expectata: they cite the Waymo Data Hub release notes of the release whose CSV3 gives the band's edges (${RELEASE_NOTES_URL}: data through September 2026).
Resultata: ${JSON.stringify(av.srcLinks)}.`);
  assert.ok(us.srcLinks.includes(BLINCOE2023_URL),
    `Replicata: read the HumansUS hospitalization band's srcLinks.
Expectata: they cite Blincoe et al. 2023 (${BLINCOE2023_URL}), the source of the 31.9% share.
Resultata: ${JSON.stringify(us.srcLinks)}.`);
  const stated = [CRSS2024.hospPerInjury, CRSS2024.hospPerAirbag, CRSS2024.usHospPerM].map(x => x.toFixed(5))
    .concat([`${(BLINCOE2023_INJURY_UNREPORTED * 100).toFixed(1)}%`, "CRSS 2024"]);
  const comments = metricDefComments("hospitalization");
  const unstated = stated.filter(s => !comments.includes(s));
  assert.deepEqual(unstated, [],
    `Replicata: read the comments of the hospitalization entry of METRIC_DEFS in crashla.js (its derivation).
Expectata: they state the inputs this qual derives the bands from: ${stated.join(", ")}.
Resultata: not stated: ${JSON.stringify(unstated)}.`);
}

// --- All incidents, nonstationary, non-parking-lot and at-fault: parking lots on both sides (2026-12-24) ---
// The AV side counts its crashes in parking lots (all but the nonstationary
// non-parking-lot metric), so the human bands of those metrics hold them too:
// the human, 2026-12-24, offered roads only on both sides: "any way to have
// the best of both worlds here? ... could we estimate human parking lot
// crashes, with whatever error bars we need?", then "i think so" to building
// it. Until then this qual held that "both human benchmarks already exclude
// parking lots". That is true of the high edges, police-reported rates on
// roads (California's file excludes private property, and Kusano et al. count
// vehicles "traveling (moving or stopped) in the roadway"), and not of the
// low ones: the 59.7% of damage-only crashes that go unreported rests on a
// total of insurance claims, which pay for a crash wherever it happens
// (Blincoe et al. 2015, NHTSA 812013, pp. 140-142: 16.9M vehicles with claims
// over the 78.8% the telephone survey below found reported to insurance; the
// 2023 edition, 813403, adopts the share, p. 45, though its footnote 1 says its
// crashes "does not include off-road or parking lot crashes").
//
// Each band, in crashed vehicles per million miles turned into miles:
//  - all incidents: lo = the rates on roads over one minus the shares without
//    a police report (for AV cities Kusano et al.'s printed 9.67); hi = the
//    police-reported rates on roads plus the crashes in parking lots reported
//    to police, at the survey's ratio of lots to roads among crashes their
//    drivers say they reported;
//  - nonstationary: the all-incidents band over one minus the CRSS 2024 share
//    of crashed in-transport vehicles whose pre-crash movement was "Stopped in
//    Roadway" (P_CRASH1 = 5; CRSS2024 above), since the AV side drops every
//    0-mph incident. Parked cars were in neither benchmark (until 2026-10-03
//    the bands divided by 0.95-0.97 for "hit-while-parked" and kept the
//    vehicles stopped in traffic; audit #2);
//  - nonstationary non-parking-lot: the same division, of the all-incidents lo
//    with the survey's share in parking lots taken out, and of the
//    police-reported rate on roads, which never had them;
//  - at-fault: lo = the all-incidents lo (every crash at the any-damage level
//    the driver's fault); hi = what insurers paid or reserved for damage a
//    driver did to other people's property, one claim a collision, wherever it
//    was. Until 2026-12-24 hi was half the police-reported rate on roads
//    (428,000 and 600,000), which had drivers at fault less often than their
//    insurers paid for.
// Edges to three significant figures; the US all-incidents band, whose inputs
// are rounder, to two.
const ROAD_CRASHES = {
  // Kusano et al. 2024 (arXiv 2312.12675), Table 3: police-reported 4.68, of
  // which 1.92 in crashes with an injury (observed).
  HumansAV: { damageOnly: 2.76, injury: 1.92 },
  // CRSS 2024 (CRSS2024CSV.zip, accident.csv: WEIGHT x VE_FORMS, injury crashes
  // MAX_SEV 1-6) over 3,294,031M miles (813791): 10,966,018 vehicles, 2,984,639
  // of them in injury crashes; recomputed 2026-12-24.
  HumansUS: { damageOnly: 2.42298, injury: 0.90607 },
};
const KUSANO_ADJUSTED = 9.67; // Table 3's "Blincoe-Adjusted" rate
// Without a police report (drivers told police of 5.1M of the 12.8M such
// damage-only vehicles, and no report was written): 813403 Table 2-9 for the
// vehicles in damage-only crashes and, for AV cities, in injury crashes; for
// the US the middle of the 2015 edition's 24% and the 2023 one's 32% (the US
// injury band's own share).
const UNREPORTED = { damageOnly: 0.597, injury: { HumansAV: BLINCOE2023_INJURY_UNREPORTED, HumansUS: 0.28 } };
// NHTSA's telephone survey of crashes from December 2008 to May 2010, reported
// to police or not (M. Davis & Co. 2015, DOT HS 812 183), weighted percents:
// in a parking lot, among all crashes [95% CI] (Tables 3.6.3d and a), and in a
// lot and on a road among those reported to police (Tables 3.6.3e and b). The
// injury crashes are those that hurt the respondent as a driver or passenger;
// people hurt on foot were not asked where.
const LOT_SURVEY = {
  damageOnly: { share: 17.6, ci: [15.1, 20.1], reportedLot: 12.0, reportedRoad: 84.5 },
  injury: { share: 3.8, ci: [1.7, 6.0], reportedLot: 2.7, reportedRoad: 94.0 },
};
// At-fault property damage claims. AV cities: Swiss Re's human benchmark for
// cars garaged where Waymo drives (Atlanta, Austin, Los Angeles, Phoenix, San
// Francisco Bay Area), accident year 2024, the year nearest the AVs' miles:
// Waymo's 45 claims in 220.709169M miles are 93.10% below it (Table 9). US:
// 2.50 paid claims per 100 insured car-years in 2024 (Triple-I, from ISO;
// without Massachusetts, Michigan and New Jersey) over the average light-duty
// vehicle's 10,787 miles that year (FHWA, Highway Statistics 2024, Table VM-1).
// withDoors: Waymo's rate with the claims from riders opening doors, which its
// 45 leave out and the human rate could not (Section 8.1).
const SWISS_RE = { waymoClaims: 45, waymoMilesM: 220.709169, pctBelow2024: 93.10, withDoors: 0.426 };
const US_CLAIMS = { per100CarYears: 2.50, milesPerCar: 10787 };
const PARKING_SOURCES = {
  survey: "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/812183",
  swissRe: "https://www.swissre.com/dam/jcr:4383f392-74c4-4aea-930e-2b452fb5ccfd/Waymo%20Driver_Brochure.pdf",
  usClaims: "https://www.iii.org/table-chart/private-passenger-auto-insurance-losses-2015-2024-1",
  usMiles: "https://www.fhwa.dot.gov/policyinformation/statistics/2024/vm1.cfm",
};
{
  const sig = (x, n) => Number(x.toPrecision(n));
  const KINDS = ["damageOnly", "injury"], sum = f => KINDS.reduce((n, kind) => n + f(kind), 0);
  const claimsPerM = {
    HumansAV: SWISS_RE.waymoClaims / SWISS_RE.waymoMilesM / (1 - SWISS_RE.pctBelow2024 / 100),
    HumansUS: US_CLAIMS.per100CarYears / 100 / US_CLAIMS.milesPerCar * 1e6,
  };
  const derived = Object.fromEntries([["HumansAV", 3, CRSS2024.stoppedAV], ["HumansUS", 2, CRSS2024.stoppedUS]].map(([cohort, figures, stopped]) => {
    const roads = ROAD_CRASHES[cohort];
    const adjusted = kind => roads[kind] / (1 - (kind === "injury" ? UNREPORTED.injury[cohort] : UNREPORTED.damageOnly));
    const reported = sum(kind => roads[kind]);
    const reportedWithLots = sum(kind => roads[kind] * (1 + LOT_SURVEY[kind].reportedLot / LOT_SURVEY[kind].reportedRoad));
    const outsideLots = sum(kind => adjusted(kind) * (1 - LOT_SURVEY[kind].share / 100)) / sum(adjusted);
    const all = { lo: sig(1e6 / sum(adjusted), figures), hi: sig(1e6 / reportedWithLots, figures) };
    const moving = mpi => sig(mpi / (1 - stopped), 3);
    return [cohort, { adjusted: sum(adjusted), reported, reportedWithLots, outsideLots, bands: {
      all,
      nonstationary: { lo: moving(all.lo), hi: moving(all.hi) },
      roadwayNonstationary: { lo: moving(all.lo / outsideLots), hi: moving(sig(1e6 / reported, figures)) },
      atfault: { lo: all.lo, hi: sig(1e6 / claimsPerM[cohort], 3) },
    } }];
  }));
  const av = derived.HumansAV;
  assert.ok(Math.abs(av.adjusted - KUSANO_ADJUSTED) < 0.005 && Math.abs(av.reported - 4.68) < 1e-9,
    `Replicata: raise Kusano et al.'s police-reported rates (${JSON.stringify(ROAD_CRASHES.HumansAV)}) for the shares without a police report (${JSON.stringify(UNREPORTED)}).
Expectata: Table 3's two rates, 4.68 police-reported and ${KUSANO_ADJUSTED} adjusted, so the adjusted rate rests on those shares and nothing else.
Resultata: ${av.reported} and ${av.adjusted}.`);
  const METRICS = Object.keys(av.bands);
  const got = Object.fromEntries(Object.keys(derived).map(cohort => [cohort, Object.fromEntries(METRICS.map(key => {
    const { lo, hi } = humanBands(key)[cohort];
    return [key, { lo, hi }];
  }))]));
  const want = Object.fromEntries(Object.entries(derived).map(([cohort, d]) => [cohort, d.bands]));
  const off = Object.keys(want).flatMap(cohort => METRICS.filter(key => got[cohort][key].lo !== want[cohort][key].lo || got[cohort][key].hi !== want[cohort][key].hi)
    .map(key => `${cohort} ${key} [${got[cohort][key].lo}, ${got[cohort][key].hi}], want [${want[cohort][key].lo}, ${want[cohort][key].hi}]`));
  assert.ok(off.length === 0,
    `Replicata: derive each cohort's all-incidents, nonstationary, nonstationary non-parking-lot and at-fault bands from their sources: the rates on roads, the shares without a police report, the survey's parking-lot shares, the CRSS share stopped in the roadway, and the claims rates (${claimsPerM.HumansAV.toFixed(4)} and ${claimsPerM.HumansUS.toFixed(4)} per million miles).
Expectata: ${JSON.stringify(want)}: every edge holds the parking-lot crashes its metric counts, and the non-parking-lot band none.
Resultata: ${off.join("; ")}.`);
  // Each band's links cite the sources of its own numbers.
  const cites = {
    all: { HumansAV: [PARKING_SOURCES.survey, BLINCOE2023_URL], HumansUS: [PARKING_SOURCES.survey, BLINCOE2023_URL, CRSS2024_URL] },
    nonstationary: { HumansAV: [PARKING_SOURCES.survey, CRSS2024_URL], HumansUS: [PARKING_SOURCES.survey, CRSS2024_URL] },
    roadwayNonstationary: { HumansAV: [PARKING_SOURCES.survey, CRSS2024_URL], HumansUS: [PARKING_SOURCES.survey, CRSS2024_URL] },
    atfault: { HumansAV: [PARKING_SOURCES.swissRe], HumansUS: [PARKING_SOURCES.usClaims, PARKING_SOURCES.usMiles] },
  };
  const uncited = Object.entries(cites).flatMap(([key, byCohort]) => Object.entries(byCohort).flatMap(([cohort, urls]) =>
    urls.filter(u => !humanBands(key)[cohort].srcLinks.includes(u)).map(u => `${cohort} ${key}: ${u}`)));
  assert.ok(uncited.length === 0,
    `Replicata: read the srcLinks of both cohorts' all-incidents, nonstationary, nonstationary non-parking-lot and at-fault bands.
Expectata: each cites the sources its numbers come from (the telephone survey for the parking lots, CRSS 2024 for the stopped share and the US rates, Swiss Re or Triple-I and FHWA for the claims).
Resultata: not cited: ${uncited.join("; ")}.`);
  // A src that states an edge as one over a rate ("lo: 1M/9.67 ...", "hi: ~3
  // IPMM ...") states its own band's edge: to the edge's precision, or within
  // 5% after a "~". Read where that form appears, required nowhere.
  const wrongEdge = Object.entries(derived).flatMap(([cohort, d]) => METRICS.flatMap(key =>
    [...humanBands(key)[cohort].src.matchAll(/\b(lo|hi): (?:1M\/|(~))(\d+(?:\.\d+)?)/g)].filter(([, edge, about, rate]) => {
      const mpi = 1e6 / Number(rate), want = d.bands[key][edge];
      return about === undefined ? sig(mpi, cohort === "HumansAV" || key === "atfault" ? 3 : 2) !== want : Math.abs(mpi - want) / want > 0.05;
    }).map(([stated, edge]) => `${cohort} ${key}: "${stated}", where ${edge} is ${d.bands[key][edge]}`)));
  assert.ok(wrongEdge.length === 0,
    `Replicata: read each edge those bands' srcs state as one over a rate per million miles.
Expectata: the rate gives the band's own edge.
Resultata: ${wrongEdge.join("; ")}.`);
  // Every figure an AI-written src (srcAiText) of these bands states is one
  // its derivation holds. No figure is required to appear (the human's rule of
  // 2026-11-03), and the srcs that are the human's words are not read here.
  const pct = x => String(Number((x * 100).toFixed(1)));
  const held = cohort => new Set([
    ...[derived[cohort].adjusted, derived[cohort].reported, derived[cohort].reportedWithLots].map(x => x.toFixed(2)), claimsPerM[cohort].toFixed(3),
    ...KINDS.map(kind => String(LOT_SURVEY[kind].share)),
    pct(cohort === "HumansAV" ? CRSS2024.stoppedAV : CRSS2024.stoppedUS),
    ...(cohort === "HumansAV" ? [(SWISS_RE.waymoClaims / SWISS_RE.waymoMilesM).toFixed(3), String(SWISS_RE.pctBelow2024)]
      : [US_CLAIMS.per100CarYears.toFixed(2), US_CLAIMS.milesPerCar.toLocaleString("en-US")]),
    "1", "100", "2024"]); // "1M/x" and "(1 - 14.6%)", "per 100 insured cars", the year of CRSS and of the claims
  const unheld = Object.keys(derived).flatMap(cohort => METRICS.filter(key => humanBands(key)[cohort].srcAiText === true).flatMap(key => {
    const { src } = humanBands(key)[cohort], known = held(cohort);
    return [...src.matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)].map(m => m[0]).filter(f => !known.has(f)).map(f => `${cohort} ${key}: ${f} (${src})`);
  }));
  assert.ok(unheld.length === 0,
    `Replicata: read every figure in the AI-written srcs of those bands.
Expectata: each is one its derivation holds: ${Object.keys(derived).map(cohort => `${cohort} ${[...held(cohort)].join(", ")}`).join("; ")}.
Resultata: ${unheld.join("; ")}.`);
  // Neither the parked-share step nor the claim that Kusano's base is "CRSS
  // trafficway-only" may return (audit #2).
  const stale = Object.keys(derived).flatMap(cohort => ["nonstationary", "roadwayNonstationary"]
    .filter(key => /hit-while-parked|trafficway-only/.test(humanBands(key)[cohort].src)).map(key => `${cohort} ${key}: ${humanBands(key)[cohort].src}`));
  assert.ok(stale.length === 0,
    `Replicata: read the srcs of the two nonstationary metrics' bands.
Expectata: none has the parked-share step or the claim that Kusano's base is "CRSS trafficway-only".
Resultata: ${stale.join("; ")}.`);
}

// --- HumansRideshare fatality band: Uber's and Lyft's rates on the AV side's basis ---
// The one rideshare-specific per-mile rate that is published: 0.62 (Uber,
// 2019-2020) to 0.95 (Lyft, 2021-2022) fatalities per 100M VMT. Lyft's
// report (2020-2022, p. 11) gives 2021 as 36 deaths at 0.86 and 2022 as 50 at
// 1.02 per 100M VMT, so its mile-weighted rate is 86 / (36/0.86 + 50/1.02) =
// 86 / 90.88 = 0.946; until 2026-10-03 the src said 0.94 (the plain mean of
// 0.86 and 1.02) while calling it mile-weighted (audit #71).
// Those rates count every death in a crash involving one of the platform's
// cars in full (Uber's 2021-2022 report, Appendix V: "Each rate is double
// counting the same fatality"), where the AV side counts each fatal crash
// once across its vehicles (1/vehiclesInvolved). Until 2026-11-21 the band
// took the rates as published, 106M-161M miles per death (audit A12 of
// 2026-11-20). The human chose to put it on the AV side's basis: the rates
// divided by the national number of vehicles per fatal crash, FARS 2024's
// 56,011 vehicles in 36,297 fatal crashes (the two sources are at
// FARS2024_FATAL below), 1.543; so
// 1e8/0.946 x 1.543 = 163M to 1e8/0.62 x 1.543 = 249M, each edge to three
// significant figures. Every nonfatal rideshare band is a computed proxy
// (derived: true); this one is sourced, and pinned so a regeneration or a
// change of that loop cannot overwrite it. It sits entirely above the IIHS
// urban band (83M-105M); subset-chain.qual holds it within twice that band's
// top.
// The source figures, with their links (re-pin here FIRST, red, when a
// report or FARS updates):
const RIDESHARE_REPORTS = {
  // Uber US Safety Report: 2019-2020, deaths per 100M miles
  uber: { rate: 0.62, url: "https://www.uber.com/us/en/about/reports/us-safety-report/" },
  // Lyft Safety Transparency Report, 2020-2022, p. 11: [deaths, deaths per 100M miles] for 2021 and 2022
  lyft: { years: [[36, 0.86], [50, 1.02]], url: "https://www.lyft.com/blog/posts/2024-safety-transparency-report" },
};
// FARS 2024, each count with the link a reader can find it behind (both read
// again on 2026-12-18). vehicles: the vehicles in transport in the year's
// fatal crashes, from the national file (FARS2024NationalCSV.zip on NHTSA's
// downloads page for FARS 2024, the Annual Report File): the sum of VE_FORMS
// over accident.csv, which is vehicle.csv's row count (with parked and working
// vehicles, VE_TOTAL, 57,537). crashes: accident.csv's rows, which NHTSA
// 813791 prints (Table 2, p. 4). Until 2026-12-18 both counts were cited to
// 813791, which holds no 56,011 (audit A4 of 2026-12-17).
const FARS2024_FATAL = { vehicles: 56011, crashes: 36297,
  vehiclesUrl: "https://www.nhtsa.gov/file-downloads?p=nhtsa/downloads/FARS/2024/National/",
  crashesUrl: "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813791" };
{
  const rs = humanBands("fatality").HumansRideshare;
  const lyftRate = RIDESHARE_REPORTS.lyft.years.reduce((n, [deaths]) => n + deaths, 0) / RIDESHARE_REPORTS.lyft.years.reduce((n, [deaths, rate]) => n + deaths / rate, 0);
  const factor = FARS2024_FATAL.vehicles / FARS2024_FATAL.crashes;
  const sig3 = x => Number(x.toPrecision(3));
  const expLo = sig3(1e8 / lyftRate * factor), expHi = sig3(1e8 / RIDESHARE_REPORTS.uber.rate * factor);
  assert.ok(rs && rs.lo === expLo && rs.hi === expHi && rs.derived !== true,
    `Replicata: derive the HumansRideshare fatality band from Uber's rate (${RIDESHARE_REPORTS.uber.rate} deaths per 100M miles), Lyft's mile-weighted rate (${lyftRate.toFixed(4)}) and FARS 2024's vehicles per fatal crash (${FARS2024_FATAL.vehicles} / ${FARS2024_FATAL.crashes} = ${factor.toFixed(4)}).
Expectata: lo = 1e8/${lyftRate.toFixed(4)} x ${factor.toFixed(4)} = ${expLo} and hi = 1e8/${RIDESHARE_REPORTS.uber.rate} x ${factor.toFixed(4)} = ${expHi}, each to three significant figures (the published rates count each death in full for a platform car; the factor puts them on the AV side's count, one fatal crash across its vehicles); not a derived proxy.
Resultata: ${JSON.stringify(rs && { lo: rs.lo, hi: rs.hi, derived: rs.derived })}.`);
  // The app's own inputs are these source figures (its constants, which the
  // band and the assumptions list read).
  const app = JSON.parse(vm.runInContext(`JSON.stringify({
    rates: typeof RIDESHARE_FATALITY_RATES === "undefined" ? null : RIDESHARE_FATALITY_RATES,
    fars: typeof FARS_2024_FATAL_CRASHES === "undefined" ? null : FARS_2024_FATAL_CRASHES })`, ctx));
  assert.ok(app.rates !== null && app.fars !== null && app.rates.uber === RIDESHARE_REPORTS.uber.rate && Math.abs(app.rates.lyft - lyftRate) < 1e-12
      && app.fars.vehicles === FARS2024_FATAL.vehicles && app.fars.crashes === FARS2024_FATAL.crashes,
    `Replicata: read crashla.js's RIDESHARE_FATALITY_RATES and FARS_2024_FATAL_CRASHES.
Expectata: Uber's ${RIDESHARE_REPORTS.uber.rate}, Lyft's mile-weighted ${lyftRate}, and FARS 2024's ${FARS2024_FATAL.vehicles} vehicles in ${FARS2024_FATAL.crashes} fatal crashes.
Resultata: ${JSON.stringify(app)}.`);
  // Every figure the src states is one its sources hold: the two rates as the
  // reports print them (Lyft's two yearly rates and their average to two
  // decimals), the factor to two decimals, FARS's two counts, the years the
  // figures are of, and the 100 of the rates' unit. No figure is required to
  // appear (the human's rule of 2026-11-03: a figure is checked where it is
  // stated; until 2026-11-21 this check required the src to state the rates,
  // which a rewording that left one out turned red). The band's links cite the
  // two reports and both of FARS 2024's sources, the file for the vehicles and
  // the publication for the crashes.
  const YEARS = ["2019", "2020", "2021", "2022", "2024"]; // Uber's rate is of 2019-2020, Lyft's of 2021-2022, FARS's counts of 2024
  const held = new Set([String(RIDESHARE_REPORTS.uber.rate), lyftRate.toFixed(2), ...RIDESHARE_REPORTS.lyft.years.map(([, rate]) => String(rate)),
    factor.toFixed(2), FARS2024_FATAL.vehicles.toLocaleString("en-US"), FARS2024_FATAL.crashes.toLocaleString("en-US"), ...YEARS, "100"]);
  const stated = [...rs.src.matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)].map(m => m[0]);
  const unheld = stated.filter(f => !held.has(f));
  const links = [RIDESHARE_REPORTS.uber.url, RIDESHARE_REPORTS.lyft.url, FARS2024_FATAL.vehiclesUrl, FARS2024_FATAL.crashesUrl].filter(u => !rs.srcLinks.includes(u));
  assert.ok(unheld.length === 0 && links.length === 0,
    `Replicata: read every figure in the rideshare fatality band's src, and its srcLinks.
Expectata: each figure the src states is one of ${[...held].join(", ")} (the reports' rates, the factor, FARS 2024's two counts, the years and the unit's 100), and the links cite both reports, FARS 2024's national file (which holds the ${FARS2024_FATAL.vehicles.toLocaleString("en-US")} vehicles) and NHTSA 813791 (which prints the ${FARS2024_FATAL.crashes.toLocaleString("en-US")} crashes).
Resultata: figures the sources do not hold ${JSON.stringify(unheld)}; links missing ${JSON.stringify(links)}; src ${rs.src}`);
}

// --- HumansUS fatality band: numerator-consistent with the AV side ---
// The AV fatality count is Koopman/Piper fractional attribution: each fatal
// crash adds 1/vehiclesInvolved, so the fleet-universe sum equals FATAL
// CRASHES (SGO severity flags at-least-one-death, not a death count), and
// under the deaths≈fatal-crashes approximation it proxies DEATHS. The human
// comparator band must therefore span exactly those two numerators — FARS
// 2024: 39,254 deaths and 36,297 fatal crashes over 3,294.031B VMT — and
// NOT the per-crashed-vehicle involvement rate (1.70/100M -> 59M), whose
// whole-count-per-vehicle basis contradicts the 1/N division the AV side
// performs. Re-pin here FIRST (red) when FARS updates.
{
  const FARS2024 = { deaths: 39254, fatalCrashes: FARS2024_FATAL.crashes, vmt100M: 32940.31 };
  const band = humanBands("fatality").HumansUS;
  const expLo = 1e8 / (FARS2024.deaths / FARS2024.vmt100M);       // deaths basis ≈ 83.9M
  const expHi = 1e8 / (FARS2024.fatalCrashes / FARS2024.vmt100M); // fatal-crash basis ≈ 90.7M
  const relTol = 0.01;
  assert.ok(
    Math.abs(band.lo - expLo) / expLo <= relTol &&
    Math.abs(band.hi - expHi) / expHi <= relTol,
    `Replicata: check the HumansUS fatality band against FARS 2024 on the
numerators consistent with the AV side's fractional-death count.
Expectata: lo = deaths basis ≈ ${Math.round(expLo / 1e6)}M miles/death, hi =
fatal-crash basis ≈ ${Math.round(expHi / 1e6)}M miles/fatal-crash (within 1%).
Resultata: lo=${band.lo}, hi=${band.hi}.`);
}

// --- HumansAV fatality band: current IIHS urban vintage ---
// IIHS urban all-road deaths per 100M VMT: 1.17 (2022), 1.07 (2023), 1.01
// (2024); 2021 urban peak 1.20. The band spans 0.95-1.20 deaths/100M (the
// 2021 peak as the high-rate edge, a continued-improvement floor below the
// 2024 value). Re-pin here FIRST (red) when IIHS posts a new year.
{
  const band = humanBands("fatality").HumansAV;
  const expLo = 1e8 / 1.20, expHi = 1e8 / 0.95, current2024 = 1e8 / 1.01;
  const relTol = 0.01;
  assert.ok(
    Math.abs(band.lo - expLo) / expLo <= relTol &&
    Math.abs(band.hi - expHi) / expHi <= relTol,
    `Replicata: check the HumansAV fatality band against the IIHS urban 2022-2024 vintage.
Expectata: lo ≈ ${Math.round(expLo / 1e6)}M (1.20 deaths/100M), hi ≈ ${Math.round(expHi / 1e6)}M (0.95), within 1%.
Resultata: lo=${band.lo}, hi=${band.hi}.`);
  assert.ok(band.lo <= current2024 && current2024 <= band.hi,
    `Replicata: compare the HumansAV fatality band with IIHS's 2024 urban rate (1.01).
Expectata: the current anchor (~99M MPI) lies inside the band.
Resultata: band [${band.lo}, ${band.hi}].`);
  assert.match(band.src, /2022.{0,3}2024/,
    `Replicata: inspect the user-visible HumansAV fatality provenance.
Expectata: it names the 2022-2024 IIHS vintage.
Resultata: ${band.src}.`);
  assert.match(band.src, /1\.17.*1\.07.*1\.01/,
    `Replicata: inspect the HumansAV fatality provenance figures.
Expectata: the three annual rates 1.17 / 1.07 / 1.01 are stated.
Resultata: ${band.src}.`);
  assert.doesNotMatch(band.src, /0\.77/,
    `Replicata: inspect the HumansAV fatality provenance for the retired 2012-era floor.
Expectata: 0.77 no longer appears.
Resultata: ${band.src}.`);
}

// --- HumansUS airbag / serious-injury+ bands (2026-09-04) ---
// These two are placed by log-interpolation between the national injury and
// fatality anchors at the severity position each metric holds on the
// AV-cities ladder. Re-derive that position from the CURRENT bands so an
// AV-cities or fatality repin re-flags them (the 06-18 values silently went
// 13-23% stale after the 06-28/08-22 repins). Hospitalization+ was the third
// until 2026-10-03, when it moved to the CRSS-measured transport rate (the
// block above), so it leaves this loop.
{
  const bands = vm.runInContext(`Object.fromEntries(METRIC_DEFS.map(m => [m.key, m.humanMPI]))`, ctx);
  const geo = b => Math.sqrt(b.lo * b.hi);
  const av = k => geo(bands[k].HumansAV), us = k => geo(bands[k].HumansUS);
  for (const key of ["airbag", "seriousInjury"]) {
    const t = Math.log(av(key) / av("injury")) / Math.log(av("fatality") / av("injury"));
    const center = us("injury") * Math.pow(us("fatality") / us("injury"), t);
    const ratio = us(key) / center;
    // 2% (was 6% until 2026-09-26): the 09-25 repin moved these centers by
    // 1.5-4.8%, inside the old tolerance, so a stale band could not fail.
    // Edges are authored to 2 significant figures, which costs <= ~1%.
    assert.ok(Math.abs(Math.log(ratio)) < Math.log(1.02),
      `Replicata: log-interpolate the national ${key} center from the AV-cities severity ladder (t = ${t.toFixed(3)}) between the national injury and fatality centers.
Expectata: the HumansUS ${key} band's geometric center within 2% of ${Math.round(center)}.
Resultata: band [${bands[key].HumansUS.lo}, ${bands[key].HumansUS.hi}], center ${Math.round(us(key))} (${ratio.toFixed(3)}x).`);
  }
  // CRSS 2024 measures both rates directly (police-reported crashed
  // in-transport vehicles, all vehicles, all roads, VMT 3,294,031M per
  // 813791): vehicles in crashes where any person's airbag deployed (AIR_BAG
  // 1-9), 0.73966 per M mi (1.35M MPI), and in crashes with a suspected
  // serious or fatal injury (MAX_SEV 3-4), 0.08647 (11.6M); recomputed by two
  // auditors from CRSS2024CSV.zip (2026-10-30 audit, copy-1 and LNK-1). Each
  // lies inside its band, and the entry's comments say so. The src may not
  // claim that no national rate exists, as it did until 2026-10-31 ("No
  // national airbag-deployment per-mile rate", "No clean national SSI+ (KABCO
  // A+K) per-mile rate"; the hospitalization src lost the same claim on
  // 2026-10-03, audit #1).
  const CRSS2024_DIRECT = { airbag: 0.73966, seriousInjury: 0.08647 };
  const comments = metricDefComments("airbag");
  for (const [key, perM] of Object.entries(CRSS2024_DIRECT)) {
    const h = bands[key].HumansUS, mpi = 1e6 / perM;
    assert.ok(h.lo < mpi && mpi < h.hi && !/\bno (clean )?national\b/i.test(h.src) && h.srcLinks.includes(CRSS2024_URL)
      && comments.includes(perM.toFixed(3)),
      `Replicata: read the HumansUS ${key} band, its src and srcLinks, and the airbag entry's comments in crashla.js.
Expectata: CRSS 2024's directly measured rate, ${perM} per M mi (${Math.round(mpi)} MPI), inside the band; srcLinks cite CRSS 2024; the comments state ${perM.toFixed(3)}; the src does not claim that no national rate exists.
Resultata: band [${h.lo}, ${h.hi}]; srcLinks ${JSON.stringify(h.srcLinks)}; comments ${comments.includes(perM.toFixed(3)) ? "state" : "do not state"} it; src ${h.src}`);
  }
}

// --- INSIDE_ONLY: the crashes an empty human car would spare (2026-12-25) ---
// Beside the multiples of the metrics that count people hurt, the page prints
// what each would be if human cars were empty as often as the line's
// robotaxis (crashla.js bandIfEmpty; if-empty.qual). An empty car would crash
// all the same, but a crash that hurt only its own people would then hurt
// nobody, and would not count. INSIDE_ONLY is the share of those crashes among
// the ones each Humans (AV cities) range counts, at the range's two edges, to
// two decimals:
//  - OWN_PEOPLE_ONLY, CRSS 2024 (CRSS2024CSV.zip), weighted, over the urban
//    non-interstate passenger vehicles the hospitalization ratios take: of the
//    vehicles in crashes that hurt someone, the share in which nobody outside
//    that vehicle was hurt, by class of crash: `vru`, with someone on foot or
//    on a bike (PER_TYP 5-7) or a motorcycle (another vehicle's BODY_TYP
//    80-89); `one`, one vehicle and nobody else; `rest`, every other. Hurt is
//    INJSEV_IM 1-5; transported, HOSPITAL 1-6 or INJSEV_IM 3-4; seriously hurt,
//    INJSEV_IM 3-4. Over all classes: 0.375, 0.410 and 0.394, each with a 95%
//    sampling error of 1.1 to 2.4 points (a jackknife over CRSS's 39 areas).
//  - CRASH_MIX, the area whose rate sets an edge (by HUB_AREAS) weighs them by
//    its own crashes: the shares of the hub's benchmark rate in its crash types
//    Pedestrian, Cyclist and Motorcycle together, and in Single Vehicle (the
//    same CSV3, rows "Aggregate Crash Type", Dynamic). For hospital transports
//    those are the observed injury rate's, times CRSS's transports per injury
//    crash of the class (TRANSPORTS_PER_INJURY). With each area's rate lowered
//    by its own share, the same areas set the edges whatever the share of empty
//    miles; but for serious injury above 75% San Antonio would set the high
//    one, at most 3% above Phoenix's.
//  - at-fault injury: the range takes 94% of injury crashes at the low edge and
//    50% at the high one to be the driver's fault, a crash of one vehicle
//    always (the 50%'s own basis): those are taken whole, the others at the one
//    share that makes up the rest.
//  - OWN_DEAD_ONLY, FARS 2024 (FARS2024NationalCSV.zip), urban, each fatal
//    crash split evenly among its vehicles, as the page counts one: the share
//    in which only that vehicle's own people died, for passenger vehicles (the
//    low edge) and for all vehicles (the high one). The range itself is one
//    national rate at two dates, so no area sets its edges.
// The metrics that count a crash whoever it hurt hold 0 at both edges. Read
// from the source files and recomputed on 2026-12-25.
const OWN_PEOPLE_ONLY = {
  injury: { vru: 0.0011, one: 0.9808, rest: 0.3466 },
  transport: { vru: 0.0034, one: 0.9895, rest: 0.3879 },
  serious: { vru: 0.0100, one: 0.9852, rest: 0.4051 },
};
const TRANSPORTS_PER_INJURY = { vru: 0.7358, one: 0.6312, rest: 0.4983 };
const CRASH_MIX = { // [vru, one]
  injury: { "SF Bay Area": [0.2895, 0.0729], "Phoenix (Maricopa)": [0.0799, 0.0554] },
  observed: { "SF Bay Area": [0.2905, 0.0732], "Los Angeles": [0.1301, 0.0796] },
  serious: { "SF Bay Area": [0.5553, 0.0872], "Phoenix (Maricopa)": [0.2801, 0.0821] },
};
const OWN_DEAD_ONLY = { passenger: 0.4125, all: 0.4487 };
{
  const mixOf = (kind, area) => {
    const m = CRASH_MIX[kind][area];
    assert.ok(m !== undefined,
      `Replicata: find the mix of crash classes of ${area}, whose rate sets an edge of the AV-cities range by HUB_AREAS, in this qual's CRASH_MIX.${kind}.
Expectata: its shares, read from the same CSV3 as its rate.
Resultata: CRASH_MIX.${kind} holds ${JSON.stringify(Object.keys(CRASH_MIX[kind]))}.`);
    return { vru: m[0], one: m[1], rest: 1 - m[0] - m[1] };
  };
  const classes = ["vru", "one", "rest"], sum = xs => xs.reduce((a, b) => a + b, 0);
  const weigh = (mix, own) => sum(classes.map(c => mix[c] * own[c])) / sum(classes.map(c => mix[c]));
  // The areas with the highest and the lowest rate, by a rate of its row.
  const edges = rateOf => { const by = Object.entries(HUB_AREAS).sort((a, b) => rateOf(b[1]) - rateOf(a[1])); return [by[0][0], by.at(-1)[0]]; };
  const [injLo, injHi] = edges(r => r[0]), [serLo, serHi] = edges(r => r[3]);
  const [hospLo] = edges(r => Math.max(r[1] * CRSS2024.hospPerInjury, r[2] * CRSS2024.hospPerAirbag));
  const [, hospHi] = edges(r => Math.min(r[1] * CRSS2024.hospPerInjury, r[2] * CRSS2024.hospPerAirbag));
  const transported = area => { const m = mixOf("observed", area); return Object.fromEntries(classes.map(c => [c, m[c] * TRANSPORTS_PER_INJURY[c]])); };
  const atFault = (area, share) => {
    const m = mixOf("injury", area), others = (share - m.one) / (1 - m.one);
    return weigh({ vru: m.vru * others, one: m.one, rest: m.rest * others }, OWN_PEOPLE_ONLY.injury);
  };
  const none = { lo: 0, hi: 0 }, two = (lo, hi) => ({ lo: Number(lo.toFixed(2)), hi: Number(hi.toFixed(2)) });
  const want = {
    all: none, nonstationary: none, roadwayNonstationary: none, atfault: none,
    injury: two(weigh(mixOf("injury", injLo), OWN_PEOPLE_ONLY.injury), weigh(mixOf("injury", injHi), OWN_PEOPLE_ONLY.injury)),
    atfaultInjury: two(atFault(injLo, 0.94), atFault(injHi, 0.5)),
    hospitalization: two(weigh(transported(hospLo), OWN_PEOPLE_ONLY.transport), weigh(transported(hospHi), OWN_PEOPLE_ONLY.transport)),
    airbag: none,
    seriousInjury: two(weigh(mixOf("serious", serLo), OWN_PEOPLE_ONLY.serious), weigh(mixOf("serious", serHi), OWN_PEOPLE_ONLY.serious)),
    fatality: two(OWN_DEAD_ONLY.passenger, OWN_DEAD_ONLY.all),
  };
  const got = JSON.parse(vm.runInContext(`JSON.stringify(typeof INSIDE_ONLY === "undefined" ? null : INSIDE_ONLY)`, ctx));
  assert.deepEqual(got, want,
    `Replicata: derive, for each metric's AV-cities range, the share of the human cars in its crashes in which only that car's own people were hurt, at its two edges, from CRSS 2024's shares by class of crash, each edge's area's own mix of those classes (the hub's CSV3) and FARS 2024, and read crashla.js's INSIDE_ONLY.
Expectata: ${JSON.stringify(want)} (edges set by ${JSON.stringify({ injury: [injLo, injHi], hospitalization: [hospLo, hospHi], seriousInjury: [serLo, serHi] })}).
Resultata: ${JSON.stringify(got)}.`);
}

console.log("qual pass: AV-cities injury/airbag/serious-injury+ bands pinned to the Waymo hub per-area rates (thru Sep 2026, eleven areas); geomean centrals ~match the blended benchmark; Hospitalization+ bands pinned to CRSS 2024; all-incidents, nonstationary, non-parking-lot and at-fault bands of both cohorts re-derived from their sources, parking lots included; HumansUS fatality band pinned to the FARS 2024 deaths/fatal-crash numerators; Uber/Lyft fatality band re-derived from the two reports' rates over FARS 2024's vehicles per fatal crash; INSIDE_ONLY re-derived from CRSS 2024, the edge areas' crash mixes and FARS 2024");
