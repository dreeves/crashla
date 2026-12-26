import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { parseCsv } from "./csv-parse.mjs";

// The reviewed authoring model must actually reach the master, rather than
// leaving an old monthly profile beneath new provenance prose. California
// source/calibration checks live separately in waymo-allocation.qual; published
// anchor checks remain in waymo-vmt-provenance.qual. Since 2026-10-31 (open
// question 15, "Rebuild on Waymo's figures") the model covers the series from
// its July 2021 start; until then it began at July 2024 and the earlier rows
// kept an older ramp that did not follow Waymo's figures.
const [caHeader, ...caMonths] = parseCsv(fs.readFileSync("data/waymo-ca.csv", "utf8"));
const totalCol = caHeader.indexOf("total");
assert.ok(totalCol >= 0,
  `Replicata: read the column names in data/waymo-ca.csv.
Expectata: a total column for combined deployment and pilot miles.
Resultata: ${caHeader.join(",")}.`);
const expected = JSON.parse(execFileSync("python3", ["data/waymo_vmt.py"], {encoding: "utf8"}));
const names = ["helmer", "month", "vmt", "helmer_cumulative_vmt", "kyoom_min", "kyoom_max", "vmt_min", "vmt_max", "rationale"];
const master = parseCsv(fs.readFileSync("data/vmt.csv", "utf8")).slice(1)
  .filter(r => r[0] === "waymo")
  .map(r => Object.fromEntries(names.map((k, i) => [k, i >= 2 && i <= 7 ? +r[i] : r[i]])));
assert.deepEqual([expected.length, expected[0].month, expected[expected.length - 1].month], [57, "2021-07", "2026-03"],
  `Replicata: run data/waymo_vmt.py.
Expectata: 57 months, July 2021 through March 2026.
Resultata: ${expected.length} months, ${expected[0]?.month} through ${expected[expected.length - 1]?.month}.`);
const fields = names.slice(2);
const mismatches = expected.flatMap(r => {
  const actual = master.find(m => m.month === r.month);
  assert.ok(actual, `Replicata: find Waymo ${r.month}. Expectata: model month exists. Resultata: missing.`);
  return fields.filter(k => actual[k] !== r[k]).map(k => `${r.month} ${k}: master ${actual[k]}, model ${r[k]}`);
});
assert.deepEqual(mismatches, [],
  `Replicata: recompute July 2021–March 2026 from measured California miles plus anchor-conserving residual allocation.
Expectata: every monthly central, cumulative, band and rationale in the master matches the documented authoring model.
Resultata: ${mismatches.join("; ")}.`);

// Independently derive each knot's cumulative envelope from its published
// figure's precision, explicitly excluded miles and the pre-series offset
// (central 205,000, range 150,000-260,000; data/README.md, Waymo anchors):
// central = figure - 205,000, bounds = [figure low - 260,000, figure high -
// 150,000]. Until 2026-10-31 the offset was a fixed 150,000 and the June,
// July and December 2024 knots kept the rounded milestones' centrals (22M,
// 25M, 50M less 150,000) inside envelopes stretched to hold them; until
// 2026-11-02 its central was the range's floor, 150,000 (open question 20(b)).
const OFFSET = {central: 205000, lo: 150000, hi: 260000};
// [month, figure, minus, plus, residue]: the figure's range is [figure -
// minus, figure + plus]; January 2025's central keeps the series' one-mile
// ledger residue.
for (const [month, published, minus, plus, residue] of [
  ["2021-12", 422400, 600, 600, 0],          // Table 2: three significant figures per city-year
  ["2022-12", 946400, 1150, 1150, 0],
  ["2023-07", 3868506, 35560, 0, 0],          // Swiss Re: "to 8/1/2023" may hold Aug 1
  ["2023-10", 7140000, 0, 10000, 0],          // "over 7.14 million"
  ["2023-12", 10066400, 11650, 11650, 0],
  ["2024-06", 22199000, 2000, 2000 + 5500, 0], // CSV1: four values to 1,000; Mountain View omitted
  ["2024-07", 25308000, 2000, 2000 + 5500, 0],
  ["2024-09", 33103000, 2000, 2000 + 5500, 0],
  ["2024-12", 50083000, 2000, 2000 + 5500, 0],
  ["2025-01", 56700000, 500, 500 + 9250, 1],   // the paper's total; Mountain View and Atlanta listed apart
]) {
  const row = master.find(r => r.month === month);
  const central = published - OFFSET.central + residue;
  const bounds = [published - minus - OFFSET.hi, published + plus - OFFSET.lo];
  assert.deepEqual([row.helmer_cumulative_vmt, row.kyoom_min, row.kyoom_max], [central, ...bounds],
    `Replicata: derive ${month}'s cumulative envelope from published miles, rounding, explicitly excluded cities and the pre-series offset.
Expectata: central ${central}, bounds ${bounds}.
Resultata: ${JSON.stringify(row)}.`);
}

// The July 2026-on rows rest on the hub's release of Dec 16, 2026 (data
// through September 2026, eleven areas; data/README.md, Waymo anchors), since
// 2026-12-17. California stays on CPUC's basis: the filed miles times q2Ratio
// within CA_BAND (the hub's four California counties came to 0.9265 of CPUC's
// statewide miles in Q3, and CPUC's count, every driverless mile under the
// permits, is the one the crash counts match). Maricopa, Travis and Atlanta
// are the hub's measured Q3 increments (HUB_Q3) split by the prior monthly
// shape (SHAPE) within MEASURED_SPLIT, as Q2's were. The six counties the
// release added (Miami-Dade, Dallas, Harris, Bexar, Orange, Davidson) have
// the lifetime miles SIX_LIFETIME through September, shared out by their
// in-scope reports (REPORTS, recounted below): through March and through June
// they give the March and June 2026 knots' E (with each share's 95% Wilson
// interval), the rest falls in Q3; Denver, Las Vegas and Tampa, which the hub
// does not benchmark, count at the same miles per report (their range: the
// exact Poisson intervals of their reports and of the six's). Q3's newer
// metros are split by the prior monthly shape too. The September knot is the
// hub's total plus E: California's CPUC-basis miles beyond the hub's four
// counties in Q3 (CA_HUB_Q3), within CA_BAND, and Denver, Las Vegas and
// Tampa. Until 2026-12-17 the three mature metros were extrapolated from the
// hub's Q2 rates within [0.75, 1.25] (MATURE_BAND) and the newer metros
// estimated from their reports at a young-market 6.6 per million miles
// (E_RATE, 4.5-9.5), less San Diego's share of their reports (SAN_DIEGO),
// since San Diego is in CPUC's statewide filing; the six's measured lifetime
// rate is 5.03.
const q2Ratio = 30625484 / 28957564; // Q2 California hub miles / CPUC miles
// The judged parts of the July-December 2026 rows (data/vmt.csv's
// rationales; data/README.md, Waymo anchors and Ghost months), named so that
// the page's list of assumptions (crashla.js ASSUMPTIONS) is checked against
// them (quals/assumptions-list.qual.mjs reads these consts).
//
// PAUSES: the weather pauses taken off whose miles are judged from an app's
// availability record, by month and part. Each month of data/vmt.csv after
// September needs an entry (an empty one where nothing is judged off), or
// this qual stops on it (below).
//
// TIMED_PAUSES: the pauses whose place and length are known (local clock
// times): each costs its place's share of Waymo's U.S. miles, as these rows
// count them (placeShare, below), at the line's pace over its hours. The two
// Bay Area ride-hailing pauses of November; Los Angeles's 12 hours, assumed
// between two app observations a day apart; Denver's four snow days. A Bay
// Area or Los Angeles share is the hub's measured Q3 miles there
// (HUB_Q3_PLACES, from thousands in its CSV1 files: 99,105 thru September
// and 82,421 thru June; 82,461 and 67,098) over its four California
// counties', times California's share of the rows' Q3 miles; Denver's is its
// one of the 22 September reports in the newer metros outside San Diego
// (SEPTEMBER_NEWER, recounted below) as its share of their September miles.
// All of December's came before STATED.through. Until 2026-12-24 (audit) the
// November and December pauses were priced at the hub's own Q3 miles an hour
// there (627,000, 83,000 and 23,000 miles), below the rows' basis for
// California and below the paces those months ran at. The freeway restriction
// of Nov 11 has no separate deduction (the November row explains why).
//
// STATED: since 2026-12-24 the months after September rest on Waymo's
// year-end post of Dec 22, 2026
// (https://waymo.com/blog/2026/12/2026-year-in-review/): "Today the Waymo
// Driver travels more than 7 million miles every week, and last week,
// provided more than 925,000 rides. Our expansions this year brought our
// lifetime mileage to over 420 million fully autonomous miles, with more than
// half of those miles driven this year." Both are floors, each read as at
// least its figure and under the next one at the same rounding (430 million;
// 8 million), as of Dec 21, the last whole day before the post. The rule: the
// least steady growth that meets both. Miles a day rise in a straight line
// from September's pace before its weather deduction, at the middle of
// September, to Dec 21, the slope the smallest that puts the lifetime total,
// from September's knot and less the pauses, at 420 million by the end of Dec
// 21 and the last seven days at 7 million; then the line's last pace is held
// flat (no growth or fall assumed where nothing is stated). The two floors
// agree: at the slope the lifetime figure needs, the last week runs at 7.08
// million.
//
// MONTH_SHAPE: how far, on a log scale, a month may lie from that line given
// the total: data/waymo_vmt.py's ALLOC, its allowance for a month of a
// three-month interval (asserted), checked below for this very method on
// California's measured months. A month's range combines it, in quadrature,
// with the range of the miles from October 1 through Dec 21: at least 420
// million less September's knot at its high edge, at most what the line gives
// when the last week runs at 8 million.
//
// GHOST_BAND: for a month after the one the post covers, whose central holds
// that last pace: the range e^-(lo[0] + lo[1] k) to e^(hi[0] + hi[1] k) times
// it, k months past December 2026, from k-month-ahead backtests (data/README
// .md, Ghost months). Until 2026-12-24 it was the range of October to
// December, k counted from Q3 2026, and those months held September's pace
// flat plus judged allowances for openings and added service area (OPENINGS:
// 170,000 in October, 380,000 in November and 490,000 in December), which
// gave 25,263,000, 24,201,000 and 25,647,000 miles: 411.7 million lifetime
// miles on Dec 21, under Waymo's floor.
const CA_BAND = [0.97, 1.03];
const MEASURED_SPLIT = [0.9, 1.1];
const HUB = { mar: 220613000, jun: 271329379, sep: 339101659 }; // CSV4 totals (Sep: CSV1's All Locations reads 339.098M; its Miami-Dade 4.017M against CSV4's 4.020M)
const HUB_Q3 = { maricopa: 10004302.40, travis: 5846808.48, atlanta: 3388183.87 };
const CA_HUB_Q3 = 32047324.17; // LA + San Francisco + San Mateo + Santa Clara, CSV4 Sep less Jun
const SHAPE = { maricopa: [3.95, 4.2, 4.2], travis: [1.85, 1.90, 1.95], atlanta: [1.26, 1.36, 1.43], newer: [2.0, 2.3, 2.85] };
const SIX_LIFETIME = 16485662;
const REPORTS = { six: { "2026-Q1": 14, "2026-Q2": 27, "2026-Q3": 42 }, others: { "2026-Q3": 6 } };
const Q3_MONTHS = ["2026-07", "2026-08", "2026-09"];
const newerSepShare = SHAPE.newer[2] / SHAPE.newer.reduce((a, b) => a + b, 0);
const PAUSES = {
  "2026-09": { phoenix: 100000 },
  "2026-10": { phoenix: 50000, storms: 50000, rain: 70000 },
  "2026-11": {},
  "2026-12": {},
};
const TIMED_PAUSES = [
  { month: "2026-11", place: "bayArea", from: "2026-11-18T11:00Z", hours: 22 },
  { month: "2026-11", place: "bayArea", from: "2026-11-23T04:00Z", hours: 61 },
  { month: "2026-12", place: "losAngeles", from: "2026-12-01T12:00Z", hours: 12 },
  { month: "2026-12", place: "denver", from: "2026-12-04T00:00Z", hours: 96 },
];
const HUB_Q3_PLACES = { bayArea: 1000 * (99105 - 82421), losAngeles: 1000 * (82461 - 67098) };
const SEPTEMBER_NEWER = { reports: 22, denver: 1 };
const STATED = { through: "2026-12-21", lifetime: [420000000, 430000000], weekly: [7000000, 8000000] };
const MONTH_SHAPE = 0.2;
const GHOST_BAND = { lo: [0.17, 0.028], hi: [0.15, 0.02] };
const total = parts => Object.values(parts).reduce((a, b) => a + b, 0);
// 95% intervals: Wilson's for a share of reports; the exact (Garwood) one for
// a Poisson count, from its CDF by bisection.
const Z = 1.959963984540054;
const wilson = (x, n) => {
  const p = x / n, d = 1 + Z * Z / n, c = (p + Z * Z / (2 * n)) / d;
  const h = Z * Math.sqrt(p * (1 - p) / n + Z * Z / (4 * n * n)) / d;
  return [c - h, c + h];
};
const poissonCdf = (k, mu) => { let t = Math.exp(-mu), sum = t; for (let j = 1; j <= k; j++) { t *= mu / j; sum += t; } return sum; };
const garwood = k => {
  const solve = (f, a, b) => { for (let i = 0; i < 200; i++) { const m = (a + b) / 2; if (f(m)) a = m; else b = m; } return (a + b) / 2; };
  const lo = k === 0 ? 0 : solve(mu => 1 - poissonCdf(k - 1, mu) < 0.025, 1e-9, k);
  return [lo, solve(mu => poissonCdf(k, mu) > 0.025, k, 10 * k + 20)];
};
const down1k = x => 1000 * Math.floor(x / 1000), up1k = x => 1000 * Math.ceil(x / 1000), r1k = x => 1000 * Math.round(x / 1000);
// The recount (since 2026-11-21 for Q3's San Diego split; since 2026-12-17
// January-September 2026 by group): the in-scope Waymo reports of each month
// in data/incidents.js, counted and pending alike (the records slurp writes
// from the newest snapshots, which quals/slurp-release-metadata.qual.mjs holds
// to them byte for byte), one per report (a second AV's record, secondOf,
// repeats its report), by place. Every place is listed below in one group:
// the hub's eight counties of June 2026, California outside them (CPUC's
// statewide filing holds its miles), the six counties the Dec-16 release
// added, or Denver, Las Vegas and Tampa. An unlisted place stops this qual
// until it is listed; a changed count of the six's or the others' by quarter
// stops it until the knots and rows are redone.
const GROUPS = {
  hub: ["Phoenix, AZ", "Tempe, AZ", "Scottsdale, AZ", "Chandler, AZ", "Mesa, AZ", "Paradise Valley, AZ",
    "San Francisco, CA", "Redwood City, CA", "Palo Alto, CA", "Sunnyvale, CA", "San Mateo, CA", "Mountain View, CA", "San Jose, CA",
    "San Bruno, CA", "Menlo Park, CA", "San Carlos, CA", "Burlingame, CA", "Daly City, CA", "South San Francisco, CA", "Santa Clara, CA",
    "Los Angeles, CA", "West Hollywood, CA", "Beverly Hills, CA", "Culver City, CA", "Santa Monica, CA", "Marina del Rey, CA",
    "Inglewood, CA", "Montebello, CA", "Lennox, CA", "Venice, CA", "Austin, TX", "Atlanta, GA"],
  california: ["San Diego, CA"],
  six: ["Miami, FL", "Miami Beach, FL", "North Miami, FL", "Dallas, TX", "Houston, TX", "San Antonio, TX", "Orlando, FL", "Nashville, TN"],
  others: ["Denver, CO", "Las Vegas, NV", "Tampa, FL"],
};
const quarterOf = month => `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5, 7)) / 3)}`;
{
  const all = Object.values(GROUPS).flat();
  assert.equal(new Set(all).size, all.length, "Replicata: read this qual's place groups. Expectata: no place in two groups. Resultata: a place is listed twice.");
  const incidentsJs = fs.readFileSync("data/incidents.js", "utf8");
  const arrayOf = name => {
    const start = `/* ${name}_START */`, from = incidentsJs.indexOf(start), to = incidentsJs.indexOf(`/* ${name}_END */`);
    assert.ok(from >= 0 && to > from, `Replicata: find ${name} in data/incidents.js. Expectata: between its start and end markers. Resultata: not found.`);
    return JSON.parse(incidentsJs.slice(from + start.length, to));
  };
  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP"].map((m, i) => [`${m}-2026`, `2026-${String(i + 1).padStart(2, "0")}`]);
  const reports = [...arrayOf("INCIDENT_DATA"), ...arrayOf("PENDING_INCIDENT_DATA")]
    .filter(r => r.helmer === "Waymo" && r.secondOf === undefined && MONTHS.some(([label]) => label === r.date));
  const places = reports.map(r => ({ place: `${r.city}, ${r.state}`, month: MONTHS.find(([label]) => label === r.date)[1] }));
  const unlisted = [...new Set(places.filter(p => !all.includes(p.place)).map(p => `${p.month} ${p.place}`))];
  assert.deepEqual(unlisted, [],
    `Replicata: list the places of the in-scope Waymo reports of January-September 2026 in data/incidents.js.
Expectata: each in one of this qual's groups (the hub's counties: Maricopa, San Francisco, San Mateo, Santa Clara, Los Angeles, Travis, Fulton and DeKalb; California outside them; the six counties the hub added on Dec 16, 2026; Denver, Las Vegas and Tampa).
Resultata: unlisted ${JSON.stringify(unlisted)}.`);
  const counted = {};
  for (const group of ["six", "others"]) {
    counted[group] = {};
    for (const p of places.filter(p => GROUPS[group].includes(p.place))) counted[group][quarterOf(p.month)] = (counted[group][quarterOf(p.month)] ?? 0) + 1;
  }
  const newerSeptember = places.filter(p => p.month === "2026-09" && [...GROUPS.six, ...GROUPS.others].includes(p.place));
  const september = { reports: newerSeptember.length, denver: newerSeptember.filter(p => p.place === "Denver, CO").length };
  assert.deepEqual(september, SEPTEMBER_NEWER,
    `Replicata: recount the in-scope Waymo reports of September 2026 in the newer metros outside San Diego, and Denver's among them, in data/incidents.js.
Expectata: ${JSON.stringify(SEPTEMBER_NEWER)}, which sets Denver's share of Waymo's miles for its December snow pause.
Resultata: ${JSON.stringify(september)}.`);
  assert.deepEqual(counted, REPORTS,
    `Replicata: recount the in-scope Waymo reports of the six counties the hub added on Dec 16, 2026 and of Denver, Las Vegas and Tampa, by quarter of 2026, in data/incidents.js.
Expectata: the counts this qual's REPORTS holds, ${JSON.stringify(REPORTS)}, on which the March, June and September 2026 knots and the July-September rows rest. A changed count (a late report is enough) moves them: redo REPORTS, data/waymo_vmt.py's March and June knots, the rows of data/vmt.csv from October 2025 on, their rationales, quals/waymo-vmt-provenance.qual.mjs's knots and data/README.md's Waymo anchors (Each NHTSA release, step 4).
Resultata: ${JSON.stringify(counted)}.`);
}
const sixAll = Object.values(REPORTS.six).reduce((a, b) => a + b, 0);
const perReport = SIX_LIFETIME / sixAll;
const share = x => ({ best: r1k(SIX_LIFETIME * x / sixAll), lo: down1k(SIX_LIFETIME * wilson(x, sixAll)[0]), hi: up1k(SIX_LIFETIME * wilson(x, sixAll)[1]) });
const eMar = share(REPORTS.six["2026-Q1"]);
const eJun = share(REPORTS.six["2026-Q1"] + REPORTS.six["2026-Q2"]);
const sixQ3 = SIX_LIFETIME - eJun.best;
const q3Wilson = wilson(REPORTS.six["2026-Q3"], sixAll).map(w => SIX_LIFETIME * w);
const g83 = garwood(sixAll), gOthers = garwood(REPORTS.others["2026-Q3"]);
const othersQ3 = Math.round(REPORTS.others["2026-Q3"] * perReport);
const othersLo = gOthers[0] * SIX_LIFETIME / g83[1], othersHi = gOthers[1] * SIX_LIFETIME / g83[0];
const newer = { best: sixQ3 + othersQ3, lo: q3Wilson[0] + othersLo, hi: q3Wilson[1] + othersHi };
const sum = xs => xs.reduce((a, b) => a + b, 0);
const q3 = new Map();
Q3_MONTHS.forEach((month, i) => {
  const filed = Number(caMonths.find(r => r[0] === month)[totalCol]);
  const ca = filed * q2Ratio;
  const mature = sum(Object.entries(HUB_Q3).map(([k, q]) => q * SHAPE[k][i] / sum(SHAPE[k])));
  const s = SHAPE.newer[i] / sum(SHAPE.newer);
  q3.set(month, [ca + mature + newer.best * s, ca * CA_BAND[0] + mature * MEASURED_SPLIT[0] + newer.lo * s * MEASURED_SPLIT[0],
    ca * CA_BAND[1] + mature * MEASURED_SPLIT[1] + newer.hi * s * MEASURED_SPLIT[1]]);
});
const caQ3 = sum(Q3_MONTHS.map(month => Number(caMonths.find(r => r[0] === month)[totalCol]) * q2Ratio));
const eSep = { best: Math.round(caQ3 - CA_HUB_Q3 + othersQ3), lo: down1k(caQ3 * CA_BAND[0] - CA_HUB_Q3 + othersLo), hi: up1k(caQ3 * CA_BAND[1] - CA_HUB_Q3 + othersHi) };
const wantedMonthly = Array.from(q3, ([month, miles]) => [month, ...miles.map(Math.round)]);
const septemberBeforePhoenixPause = q3.get("2026-09")[0] + total(PAUSES["2026-09"]);
// Each paused place's share of Waymo's U.S. miles, as these rows count them.
const placeShare = {
  ...Object.fromEntries(Object.entries(HUB_Q3_PLACES).map(([place, miles]) => [place, miles / CA_HUB_Q3 * caQ3 / sum(Q3_MONTHS.map(month => q3.get(month)[0]))])),
  denver: newer.best * newerSepShare * SEPTEMBER_NEWER.denver / SEPTEMBER_NEWER.reports / septemberBeforePhoenixPause,
};
// The months after September, each as data/vmt.csv has a waymo row for it:
// the straight line of miles a day that Waymo's year-end figures set (STATED,
// above), less the month's pauses, judged and timed. A month with no entry in PAUSES has no
// rule, and stops this qual.
const monthNumber = month => 12 * Number(month.slice(0, 4)) + Number(month.slice(5, 7));
const daysIn = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const carried = master.map(r => r.month).filter(month => month > "2026-09");
const missingMonths = Object.keys(PAUSES).filter(month => month > "2026-09" && !carried.includes(month));
assert.deepEqual(missingMonths, [],
  `Replicata: look up each month after September 2026 of this qual's PAUSES in the master VMT table.
Expectata: a full-month estimate for each, including the month in progress.
Resultata: missing ${JSON.stringify(missingMonths)}.`);
const unruled = carried.filter(month => !(month in PAUSES));
assert.deepEqual(unruled, [],
  `Replicata: list data/vmt.csv's waymo months after 2026-09 and look each up in this qual's PAUSES.
Expectata: an entry for each month (the pauses judged off, in miles by part; an empty entry where there are none): a month after September follows the rule this qual recomputes, the line Waymo's year-end figures set, less those (data/README.md, Ghost months).
Resultata: no entry for ${JSON.stringify(unruled)} (the rows: ${JSON.stringify(master.filter(r => unruled.includes(r.month)).map(r => [r.month, r.vmt, r.vmt_min, r.vmt_max]))}).`);
const DAY = 86400000;
const daysBetween = (first, last) => Array.from({ length: (last - first) / DAY + 1 }, (_, i) => first + i * DAY);
const daysOf = month => daysBetween(Date.parse(`${month}-01`), Date.parse(`${month}-${daysIn(month)}`));
// middleOf: the middle of a month. elapsed: the days from a time to the
// middle of a day.
const middleOf = month => Date.parse(`${month}-01`) + daysIn(month) * DAY / 2;
const elapsed = (day, from) => (day + DAY / 2 - from) / DAY;
const startPace = septemberBeforePhoenixPause / daysIn("2026-09");
const lastStated = Date.parse(STATED.through);
const statedDays = daysBetween(Date.parse("2026-10-01"), lastStated);
const sinceSeptember = day => elapsed(day, middleOf("2026-09"));
// Each timed pause as the days of all of Waymo's U.S. driving it cost
// (lost) and the days from mid-September to its middle (at): on a straight
// line its miles are those days times the pace at its middle.
const timed = TIMED_PAUSES.map(p => ({ ...p, lost: placeShare[p.place] * p.hours / 24, at: (Date.parse(p.from) + p.hours * DAY / 48 - middleOf("2026-09")) / DAY }));
const misplaced = TIMED_PAUSES.filter(p => !(p.from.slice(0, 7) === p.month && Date.parse(p.from) + p.hours * DAY / 24 <= lastStated + DAY && p.month in PAUSES));
assert.deepEqual(misplaced, [],
  `Replicata: read TIMED_PAUSES. Expectata: each starts in its month, a month of PAUSES, and ends by the end of ${STATED.through}, the span the line is drawn through. Resultata: ${JSON.stringify(misplaced)}.`);
// The days driven from October 1 through the stated day, and their elapsed
// days summed, the timed pauses' taken out.
const drivenDays = statedDays.length - sum(timed.map(p => p.lost));
const elapsedSum = sum(statedDays.map(sinceSeptember)) - sum(timed.map(p => p.lost * p.at));
const judgedMiles = sum(Object.entries(PAUSES).filter(([month]) => month > "2026-09" && month <= STATED.through.slice(0, 7)).map(([, parts]) => total(parts)));
const lifetimeAt = e => HUB.sep + e;                       // at the end of September
// The slopes (miles a day, each day) that meet the two floors.
const lifetimeSlope = (STATED.lifetime[0] - lifetimeAt(eSep.best) + judgedMiles - drivenDays * startPace) / elapsedSum;
const weekSlope = weekly => (weekly / 7 - startPace) / (sum(statedDays.slice(-7).map(sinceSeptember)) / 7);
const slope = Math.max(lifetimeSlope, weekSlope(STATED.weekly[0]));
const paceOn = day => startPace + slope * sinceSeptember(Math.min(day, lastStated));
const timedMiles = month => sum(timed.filter(p => p.month === month).map(p => p.lost * (startPace + slope * p.at)));
const statedMiles = {
  best: drivenDays * startPace + slope * elapsedSum - judgedMiles,
  lo: STATED.lifetime[0] - lifetimeAt(eSep.hi),
  hi: drivenDays * startPace + weekSlope(STATED.weekly[1]) * elapsedSum - judgedMiles,
};
assert.ok(slope > 0 && statedMiles.lo < statedMiles.best && statedMiles.best < statedMiles.hi && lifetimeAt(eSep.best) + statedMiles.hi < STATED.lifetime[1],
  `Replicata: draw the line of miles a day from September 2026's pace that meets Waymo's year-end floors (STATED), and take the miles from October 1 through ${STATED.through} on it, at their low edge (the lifetime floor less September's knot at its high edge) and at their high edge (the line to ${STATED.weekly[1]} miles in the last week).
Expectata: a rising line, its miles inside their range, and the lifetime total at the high edge still under ${STATED.lifetime[1]}, so the two figures read alike.
Resultata: ${JSON.stringify({ slope, statedMiles, lifetimeAtHigh: lifetimeAt(eSep.best) + statedMiles.hi })}.`);
// MONTH_SHAPE is the builder's allowance for a month of a three-month
// interval, and covers this method's error on California's measured months:
// each month from January 2024 on that three measured months follow, the
// three rebuilt from their total on the straight line from that month's pace
// (June 2025's shutdown the misses).
{
  const alloc = /^ALLOC = ([\d.]+)/m.exec(fs.readFileSync("data/waymo_vmt.py", "utf8"));
  assert.ok(alloc !== null && Number(alloc[1]) === MONTH_SHAPE,
    `Replicata: read ALLOC in data/waymo_vmt.py, the log half-width of a month in a three-month interval.
Expectata: this qual's MONTH_SHAPE, ${MONTH_SHAPE}.
Resultata: ${alloc && alloc[1]}.`);
  const ca = caMonths.map(r => ({ month: r[0], miles: Number(r[totalCol]) }));
  const errors = ca.flatMap((start, i) => {
    const next = ca.slice(i + 1, i + 4);
    if (start.month < "2024-01" || next.length < 3) return [];
    const pace = start.miles / daysIn(start.month), days = next.flatMap(m => daysOf(m.month));
    const since = day => elapsed(day, middleOf(start.month));
    const rise = (sum(next.map(m => m.miles)) - days.length * pace) / sum(days.map(since));
    return next.map(m => ({ from: start.month, month: m.month, error: Math.log(m.miles / sum(daysOf(m.month).map(day => pace + rise * since(day)))) }));
  });
  const missed = errors.filter(e => Math.abs(e.error) > MONTH_SHAPE);
  assert.ok(errors.length >= 90 && 1 - missed.length / errors.length >= 0.9,
    `Replicata: for each month of data/waymo-ca.csv from January 2024 on, rebuild the next three measured months from their total on the straight line of miles a day from that month's pace, and compare each with its measured miles.
Expectata: at least 90 rebuilt months, at least 90% of them within ${MONTH_SHAPE} on a log scale (a coarse guard, as quals/waymo-allocation.qual.mjs's).
Resultata: ${errors.length} months, ${missed.length} outside: ${JSON.stringify(missed)}.`);
}
const shapeBand = [Math.hypot(MONTH_SHAPE, Math.log(statedMiles.best / statedMiles.lo)), Math.hypot(MONTH_SHAPE, Math.log(statedMiles.hi / statedMiles.best))];
for (const month of carried) {
  const k = monthNumber(month) - monthNumber(STATED.through.slice(0, 7));   // months past the one the post covers
  const best = sum(daysOf(month).map(paceOn)) - total(PAUSES[month]) - timedMiles(month);
  const [down, up] = k > 0 ? [GHOST_BAND.lo[0] + GHOST_BAND.lo[1] * k, GHOST_BAND.hi[0] + GHOST_BAND.hi[1] * k] : shapeBand;
  wantedMonthly.push([month, ...[best, best * Math.exp(-down), best * Math.exp(up)].map(r1k)]);
}
const actualMonthly = wantedMonthly.map(([month]) => {
  const row = master.find(r => r.month === month);
  return [month, row.vmt, row.vmt_min, row.vmt_max];
});
assert.deepEqual(actualMonthly, wantedMonthly,
  `Replicata: combine filed Q3 California miles with the hub's measured Q3 counties and the newer metros' share of their reports, and run each later month of data/vmt.csv (${carried.join(", ")}) on the line from September's pace that meets Waymo's year-end figures (STATED: ${Math.round(startPace)} miles a day in mid-September to ${Math.round(paceOn(lastStated))} on ${STATED.through}, then flat), less that month's PAUSES and TIMED_PAUSES (${carried.map(month => `${month} ${Math.round(timedMiles(month))}`).join(", ")}).
Expectata: monthly US miles and bounds ${JSON.stringify(wantedMonthly)}.
Resultata: ${JSON.stringify(actualMonthly)}.`);

// The knots of 2026: March's (from data/waymo_vmt.py, whose model the master
// matches above) is the hub's total plus E, the six's share of their
// lifetime miles through March, less the offset; June's and September's are
// the chain's knots below.
{
  const mar = master.find(r => r.month === "2026-03");
  const want = [HUB.mar + eMar.best - OFFSET.central, HUB.mar + eMar.lo - OFFSET.hi, HUB.mar + eMar.hi - OFFSET.lo];
  assert.deepEqual([mar.helmer_cumulative_vmt, mar.kyoom_min, mar.kyoom_max], want,
    `Replicata: derive March 2026's cumulative and band from the hub's 220,613,000 plus the six counties' share of their lifetime miles through March (${REPORTS.six["2026-Q1"]} of ${sixAll} reports), less the offset.
Expectata: ${JSON.stringify(want)} (data/waymo_vmt.py's 2026-03 knot).
Resultata: ${JSON.stringify([mar.helmer_cumulative_vmt, mar.kyoom_min, mar.kyoom_max])}.`);
}
// The authored rows after the model (April 2026 on) chain their cumulative
// bands from the model's March 2026 knot with their own monthly bands, each
// knot (June and September 2026: the hub's total plus E, less the offset's
// range; December 2026: Waymo's year-end lifetime figure) bounding its month,
// then back from each knot to the months before it.
{
  const after = master.filter(r => r.month > "2026-03");
  const mar = master.find(r => r.month === "2026-03");
  // December 2026's: the post's lifetime range at the end of Dec 21 plus the
  // held days after it, each way by MONTH_SHAPE, to the thousand outward.
  const heldMiles = sum(daysOf("2026-12").filter(day => day > lastStated).map(paceOn));
  const knots = {
    "2026-06": [HUB.jun + eJun.lo - OFFSET.hi, HUB.jun + eJun.hi - OFFSET.lo],
    "2026-09": [HUB.sep + eSep.lo - OFFSET.hi, HUB.sep + eSep.hi - OFFSET.lo],
    "2026-12": [down1k(STATED.lifetime[0] + heldMiles * Math.exp(-MONTH_SHAPE)) - OFFSET.hi, up1k(STATED.lifetime[1] + heldMiles * Math.exp(MONTH_SHAPE)) - OFFSET.lo],
  };
  const chain = [];
  let prev = {kmin: mar.kyoom_min, kmax: mar.kyoom_max};
  for (const r of after) {
    const knot = knots[r.month] ?? [-Infinity, Infinity];
    prev = {month: r.month, kmin: Math.max(prev.kmin + r.vmt_min, knot[0]), kmax: Math.min(prev.kmax + r.vmt_max, knot[1])};
    chain.push(prev);
  }
  for (let i = chain.length - 1; i > 0; i--) {
    chain[i - 1].kmin = Math.max(chain[i - 1].kmin, chain[i].kmin - after[i].vmt_max);
    chain[i - 1].kmax = Math.min(chain[i - 1].kmax, chain[i].kmax - after[i].vmt_min);
  }
  const off = after.flatMap((r, i) => r.kyoom_min === chain[i].kmin && r.kyoom_max === chain[i].kmax ? []
    : [`${r.month}: [${r.kyoom_min}, ${r.kyoom_max}], chain [${chain[i].kmin}, ${chain[i].kmax}]`]);
  assert.deepEqual(off, [],
    `Replicata: chain Waymo's April 2026-on cumulative bands from the model's March 2026 knot and the June, September and December 2026 knots.
Expectata: each row's band is the chain's.
Resultata: ${off.join("; ")}.`);
  const centrals = ["2026-06", "2026-09"].map(month => {
    const e = month === "2026-06" ? eJun : eSep, hub = month === "2026-06" ? HUB.jun : HUB.sep;
    const row = master.find(r => r.month === month);
    return { month, cume: row.helmer_cumulative_vmt, target: hub + e.best - OFFSET.central };
  }).filter(c => Math.abs(c.cume - c.target) > 0.001 * c.target);
  assert.deepEqual(centrals, [],
    `Replicata: compare the June and September 2026 cumulatives with the hub's total plus E less the offset's central.
Expectata: each within 0.1% (E June ${eJun.best}, September ${eSep.best}).
Resultata: ${JSON.stringify(centrals)}.`);
}
console.log(`qual pass: Waymo's rows from July 2021 reproduce the measured-California/residual model and source-precision knots, from April 2026 the hub's thru-Sep-2026 release with California on CPUC's basis, and from October the straight line of miles a day that meets Waymo's figures of Dec 22, 2026 (${Math.round(startPace).toLocaleString("en-US")} in mid-September to ${Math.round(paceOn(lastStated)).toLocaleString("en-US")} on ${STATED.through}, the last week at ${(sum(statedDays.slice(-7).map(paceOn)) / 1e6).toFixed(2)}M, the timed pauses ${timed.map(p => `${p.place} ${Math.round(p.lost * (startPace + slope * p.at)).toLocaleString("en-US")}`).join(", ")}, each month x${Math.exp(-shapeBand[0]).toFixed(3)} to x${Math.exp(shapeBand[1]).toFixed(3)})`);
