// What a multiple would be if human cars were empty as often (2026-12-25).
// A human car always holds its driver, and a robotaxi is often empty, with
// nobody inside to hurt, so at the same crash rate it hurts fewer people. The
// human ranges and the multiples make no allowance for that. Six reviewers of
// "should the human ranges move for it?" did not agree, and all six would sign
// off on keeping both and stating the size of it beside them (AGENTS.md open
// question 51); asked "Should the page print, next to each injury-type
// multiple, what it would be if human cars were empty as often, and mark any
// verdict that would change?", the human: "sounds good". So:
//  1. Who was aboard. Each line-month tallies its crashes with somebody in the
//     robotaxi (`aboard`) and with nobody (`empty`): a passenger by the filed
//     belt field, or Tesla's safety monitor, who is in the car on every Tesla
//     trip off the no-monitor line and can be hurt as a passenger can. A
//     report that says neither counts in neither.
//  2. The share. A window's emptyShare is the 95% interval (Wilson's) of the
//     share of the line's crashes with nobody aboard, which stands for the
//     share of its miles with nobody aboard. With no crash to go by it is 0
//     to 1.
//  3. The range. bandIfEmpty is a metric's Humans (AV cities) range with each
//     edge's rate less that share times INSIDE_ONLY, the share of the human
//     cars in such crashes in which only that car's own people were hurt (its
//     figures are human-benchmark-provenance.qual's): the smaller product at
//     the low edge, the larger at the high one. The metrics that count a crash
//     whoever it hurt hold 0 there, so their ranges do not move.
//  4. The cards. Under each multiple of a metric that counts people hurt, and
//     under no other and on no human card, one line: AI text, then the
//     multiple and 95% interval multiplierInterval gives on that range, in the
//     cards' format, color and prior-only marking; then a hint whose tooltip,
//     AI text, gives what it rests on. The multiples themselves are as before
//     (summary-cards.qual).
//  5. The sensitivity table. A verdict that would change on that range is
//     marked in its own cell, after its badge: the badge of the verdict it
//     would be, and AI text giving the injury crashes the line's row rests on;
//     no other verdict is marked.
// Words are free: figures, classes and badges are read, not sentences.
import assert from "node:assert/strict";
import vm from "node:vm";
import { appScript, dataScript } from "./load-app.mjs";

class ElementStub {
  constructor(tagName) { this.tagName = tagName; this._text = ""; this._html = ""; }
  set textContent(v) {
    this._text = v;
    this._html = String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  get textContent() { return this._text; }
  set innerHTML(v) { this._html = v; }
  get innerHTML() { return this._html; }
}
const ctx = vm.createContext({
  console,
  document: { getElementById: () => new ElementStub("div"), createElement: tag => new ElementStub(tag) },
});
// The app inside one function that holds the built-ins it uses as its own
// constants: a vm context looks up each `Math` on its global object through
// node, which made this qual's quadrature some 30 times slower (6.3 s of CPU
// for the month series alone, against 0.2 s this way). `look` evaluates an
// expression in the app's scope; shown holds the window being read.
const look = vm.runInContext(`(() => {
  const {Math, Number, Array, Object, String, JSON, Map, Set, WeakMap, Intl, Date, RegExp, Boolean, Error} = globalThis;
  let shown = null;
  ${dataScript}
  ${appScript}
  return expr => eval(expr);
})()`, ctx, { filename: "crashla.js" });
const missing = ["INSIDE_ONLY", "bandIfEmpty", "wilson95"].filter(n => look(`typeof ${n}`) === "undefined");
assert.deepEqual(missing, [],
  `Replicata: load crashla.js and look for INSIDE_ONLY (per metric, the share of human cars' crashes of that kind that hurt only their own people), wilson95 (a share's 95% interval) and bandIfEmpty (a metric's human range if human cars were empty as often).
Expectata: all three.
Resultata: missing ${JSON.stringify(missing)}.`);
look(`
  incidents = INCIDENT_DATA;
  vmtRows = parseVmtCsv(VMT_CSV_TEXT);
  faultData = buildFaultDataFromIncidents(INCIDENT_DATA);
  fullMonthSeries = monthSeriesData();
`);
const run = expr => JSON.parse(JSON.stringify(look(expr)));
const LINES = run("ADS_SERIES"), KEYS = run("METRIC_KEYS"), INSIDE = run("INSIDE_ONLY"), PREFIX = run("AI_TEXT_PREFIX");
const BANDS = run("Object.fromEntries(METRIC_DEFS.map(m => [m.key, {lo: m.humanMPI.HumansAV.lo, hi: m.humanMPI.HumansAV.hi}]))");
const LABELS = run("Object.fromEntries(ALL_HELMERS.map(h => [h, helmerLabel(h)]))");
const VERDICTS = run("Object.fromEntries(Object.entries(STRESS_VERDICT_META).map(([k, m]) => [k, {label: m.label, cls: m.className}]))");
const problems = [];

// --- 1. Who was aboard, recounted -------------------------------------------
const records = run(`INCIDENT_DATA.map(r => ({helmer: r.helmer, series: r.series, month: monthKeyFromIncidentLabel(r.date),
  passenger: PAX_PRESENT.has(r.belted) ? "yes" : PAX_NONE.has(r.belted) ? "no" : "unsaid", injury: INJURY_SEVERITIES.has(r.severity)}))`);
const inCar = r => r.helmer === "Tesla" && !r.series.includes("TeslaNoMonitor") ? "yes" : r.passenger;
const tally = (line, from, to) => {
  const own = records.filter(r => r.series.includes(line) && r.month >= from && r.month <= to);
  return { aboard: own.filter(r => inCar(r) === "yes").length, empty: own.filter(r => inCar(r) === "no").length, injury: own.filter(r => r.injury).length };
};
const months = run("fullMonthSeries.months"), last = months[months.length - 1];
const perMonth = run(`fullMonthSeries.points.flatMap((p, i) => ADS_SERIES.filter(h => p.helmers[h] !== null)
  .map(h => ({line: h, month: fullMonthSeries.months[i], aboard: p.helmers[h].incidents.aboard, empty: p.helmers[h].incidents.empty})))`);
const badMonths = perMonth.filter(m => { const t = tally(m.line, m.month, m.month); return m.aboard !== t.aboard || m.empty !== t.empty; });
assert.ok(perMonth.length > 100 && badMonths.length === 0,
  `Replicata: read each line-month's tallies of crashes with somebody aboard and with nobody (its incidents' aboard and empty) and recount them from the incidents.
Expectata: over 100 line-months, each as recounted: a passenger by the filed belt field, or on a Tesla report off the no-monitor line its safety monitor; a report that says neither in neither.
Resultata: ${perMonth.length} line-months, ${badMonths.length} wrong, e.g. ${JSON.stringify(badMonths.slice(0, 3).map(m => ({ ...m, want: tally(m.line, m.month, m.month) })))}.`);
// The recount can tell a monitor from an empty car: Tesla's every-mode line
// holds reports with a monitor and no passenger, which count as somebody.
const monitorOnly = records.filter(r => r.series.includes("Tesla") && inCar(r) === "yes" && r.passenger === "no").length;
assert.ok(monitorOnly > 0,
  `Replicata: count the Tesla reports off the no-monitor line that were filed with no passenger.
Expectata: at least one, so that the tallies above test the monitor's rule.
Resultata: ${monitorOnly}.`);

// --- 2. The share's interval, by its definition ------------------------------
// Wilson's interval holds the shares p for which k lies within 1.96 standard
// errors of n p: its ends solve (k - n p)^2 = 1.96^2 n p (1 - p).
const SHARES = [[0, 0], [0, 5], [5, 5], [1, 3], [21, 39], [733, 1499]];
for (const [k, n] of SHARES) {
  const s = run(`wilson95(${k}, ${n})`);
  const residual = p => (k - n * p) ** 2 - 1.96 ** 2 * n * p * (1 - p);
  const ends = n === 0 ? s.lo === 0 && s.hi === 1 : [s.lo, s.hi].every(p => Math.abs(residual(p)) < 1e-6 * n * n) && s.lo <= k / n + 1e-12 && s.hi >= k / n - 1e-12 && s.hi - s.lo > 1e-3;
  if (!ends) problems.push(`2 share: wilson95(${k}, ${n}) is ${JSON.stringify(s)}`);
}

// --- 3. The range -------------------------------------------------------------
const wantBand = (key, s) => ({ lo: BANDS[key].lo / (1 - s.lo * INSIDE[key].lo), hi: BANDS[key].hi / (1 - s.hi * INSIDE[key].hi) });
const near = (x, y) => Math.abs(x - y) <= 1e-9 * Math.abs(y);
if (JSON.stringify(Object.keys(INSIDE)) !== JSON.stringify(KEYS)) problems.push(`3 range: INSIDE_ONLY's metrics are ${JSON.stringify(Object.keys(INSIDE))}, the page's ${JSON.stringify(KEYS)}`);
for (const key of KEYS.filter(k => k in INSIDE)) {
  for (const s of [{ lo: 0, hi: 0 }, { lo: 0.4, hi: 0.6 }, { lo: 1, hi: 1 }]) {
    const got = run(`bandIfEmpty(${JSON.stringify(key)}, ${JSON.stringify(s)})`), want = wantBand(key, s);
    if (!near(got.lo, want.lo) || !near(got.hi, want.hi)) problems.push(`3 range: bandIfEmpty(${key}, ${JSON.stringify(s)}) is ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}
const HURT = KEYS.filter(k => INSIDE[k].hi > 0);

// --- 4 and 5. What the cards and the table show, over several windows --------
const decode = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const text = html => decode(html.replace(/<[^>]*>/g, ""));
const figures = s => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []);
const whole = n => Math.round(n).toLocaleString("en-US");
const sig3 = n => Number(n.toPrecision(3));
const ratio = n => sig3(n).toLocaleString("en-US", { minimumSignificantDigits: 3, maximumSignificantDigits: 3 });
const verdictOf = (est, b) => est.lo / b.hi > 1 ? "safer" : est.hi / b.lo < 1 ? "worse" : "ambiguous";
const WINDOWS = [[run("DEFAULT_START_MONTH"), last], [months[0], last], [last, last], ["2025-06", "2025-11"], ["2024-05", "2024-10"]];
let lines = 0, marks = 0, colorsLost = 0;
for (const [from, to] of WINDOWS) {
  // One slice a window: its summary rows are computed once and shared.
  look(`shown = sliceSeries(fullMonthSeries, ${months.indexOf(from)}, ${months.indexOf(to)})`);
  const win = `${from}..${to}`;
  const rows = run(`windowSummaryRows(shown).filter(r => ADS_SERIES.includes(r.helmer)).map(r => ({helmer: r.helmer, miles: r.vmtBest > 0,
    share: r.emptyShare, ests: Object.fromEntries(METRIC_KEYS.map(k => [k, r.mpiEstimates[k] && {k: r.mpiEstimates[k].k, lo: r.mpiEstimates[k].lo, hi: r.mpiEstimates[k].hi}]))}))`);
  const cards = look("renderMpiSummaryCards(shown)").split(/(?=<div class="mpi-card(?: [^"]*)?" style=)/).filter(p => p.startsWith('<div class="mpi-card'));
  const cardOf = Object.fromEntries(cards.map(p => [text((/<div class="mpi-card-helmer">([^<]*)<\/div>/.exec(p) ?? ["", ""])[1]), p]));
  for (const [helmer, label] of Object.entries(LABELS)) {
    const card = cardOf[label];
    if (card === undefined) { problems.push(`4 cards: ${win}: no card named ${JSON.stringify(label)}`); continue; }
    const chunks = Object.fromEntries(card.split(/(?=<div class="mpi-card-metric)/).slice(1).map(c => [(/data-metric="([^"]+)"/.exec(c) ?? [])[1], c]));
    const row = rows.find(r => r.helmer === helmer);
    for (const key of KEYS) {
      const where = `${win} ${helmer} ${key}`, found = [...(chunks[key] ?? "").matchAll(/<div class="mpi-card-if-empty">([\s\S]*?)<\/div>/g)].map(m => m[1]);
      const wanted = row !== undefined && row.miles && HURT.includes(key) ? 1 : 0;
      if (found.length !== wanted) { problems.push(`4 cards: ${where}: ${found.length} estimate lines, want ${wanted}`); continue; }
      if (wanted === 0) continue;
      lines++;
      // The share and the range recomputed here, from the recount above.
      const t = tally(helmer, from, to), s = run(`wilson95(${t.empty}, ${t.empty + t.aboard})`), b = wantBand(key, s);
      if (!near(row.share.lo + 1, s.lo + 1) || !near(row.share.hi, s.hi)) problems.push(`2 share: ${where}: emptyShare ${JSON.stringify(row.share)}, want ${JSON.stringify(s)} (${t.empty} of ${t.empty + t.aboard})`);
      const mult = run(`(() => { const r = windowSummaryRows(shown).find(r => r.helmer === ${JSON.stringify(helmer)}); return multiplierInterval(r.mpiEstimates[${JSON.stringify(key)}], ${JSON.stringify(b)}); })()`);
      const span = /<span class="mpi-card-mult([^"]*)"([^>]*)>([^<]*)<\/span>/.exec(found[0]);
      const hint = /<span class="if-empty-hint"([^>]*)>/.exec(found[0]);
      if (span === null || hint === null) { problems.push(`4 cards: ${where}: ${span === null ? "no multiple" : "no hint"} in ${JSON.stringify(found[0].slice(0, 200))}`); continue; }
      const shownInterval = figures(text(found[0].slice(found[0].indexOf(span[0]) + span[0].length))).slice(0, 2);
      if (span[3] !== `${ratio(mult.median)}x` || JSON.stringify(shownInterval) !== JSON.stringify([ratio(mult.lo), ratio(mult.hi)]))
        problems.push(`4 cards: ${where}: shows ${JSON.stringify(text(found[0]))}, want ${ratio(mult.median)}x and ${ratio(mult.lo)}x to ${ratio(mult.hi)}x`);
      const wantCls = row.ests[key].k === 0 ? "prior-only" : sig3(mult.lo) > 1 ? "safer" : sig3(mult.hi) < 1 ? "worse" : "";
      if (span[1].trim() !== wantCls) problems.push(`4 cards: ${where}: ${span[3]} (${ratio(mult.lo)}x to ${ratio(mult.hi)}x, k = ${row.ests[key].k}) has class ${JSON.stringify(span[1].trim())}, want ${JSON.stringify(wantCls)}`);
      // The words are AI text, and stand before the multiple.
      const ai = /<span class="ai-text">([\s\S]*?)<\/span>/.exec(found[0]);
      if (ai === null || text(ai[1]).trim() === "" || ai.index > span.index) problems.push(`4 cards: ${where}: no AI text before the multiple in ${JSON.stringify(found[0].slice(0, 160))}`);
      // The hint's tooltip: AI text, with what the estimate rests on.
      const tip = decode((/data-tip="([^"]*)"/.exec(hint[1]) ?? ["", ""])[1]), pct = x => String(Math.round(100 * x));
      const rests = [whole(t.empty), whole(t.empty + t.aboard), pct(s.lo), pct(s.hi), pct(INSIDE[key].lo), pct(INSIDE[key].hi), whole(BANDS[key].lo), whole(BANDS[key].hi), whole(sig3(b.lo)), whole(sig3(b.hi))];
      const unsaid = rests.filter(f => !figures(tip).includes(f));
      if (!tip.startsWith(PREFIX) || unsaid.length > 0) problems.push(`4 cards: ${where}: the hint's tooltip ${tip.startsWith(PREFIX) ? "" : `does not open with ${JSON.stringify(PREFIX)}; it `}lacks ${JSON.stringify(unsaid)} of ${JSON.stringify(rests)} in ${JSON.stringify(tip.slice(0, 120))}`);
      if (row.ests[key].k > 0 && / safer/.test((/<span class="mpi-card-mult([^"]*)"/.exec(chunks[key]) ?? ["", ""])[1]) && wantCls === "") colorsLost++;
    }
  }
  // The table's rows are the lines' metrics with an estimate, in order
  // (stress-test.qual); a verdict cell is its seventh.
  const table = look("renderStressTestTable(shown)");
  const body = (/<table[^>]*\bid="sanity-stress"[^>]*>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(table) ?? ["", ""])[1];
  const cells = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(m => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1]));
  const wantRows = rows.filter(r => r.miles).flatMap(r => KEYS.filter(k => r.ests[k] !== null).map(key => ({ r, key })));
  if (cells.length !== wantRows.length) { problems.push(`5 table: ${win}: ${cells.length} rows, want ${wantRows.length}`); continue; }
  wantRows.forEach(({ r, key }, i) => {
    const where = `${win} ${r.helmer} ${key}`, t = tally(r.helmer, from, to), est = r.ests[key];
    const now = verdictOf(est, BANDS[key]), then = verdictOf(est, wantBand(key, run(`wilson95(${t.empty}, ${t.empty + t.aboard})`)));
    const cell = cells[i][6], mark = /<div class="stress-if-empty">([\s\S]*?)<\/div>/.exec(cell);
    if ((mark !== null) !== (now !== then)) { problems.push(`5 table: ${where}: ${now} now, ${then} on the range if human cars were empty as often, and ${mark === null ? "no mark" : `the mark ${JSON.stringify(text(mark[1]))}`}`); return; }
    if (mark === null) return;
    marks++;
    const badge = /<span class="stress-badge ([^"]*)"[^>]*>([^<]*)<\/span>/.exec(mark[1]), ai = /<span class="ai-text">([\s\S]*?)<\/span>/.exec(mark[1]);
    if (cell.indexOf('class="stress-badge') > cell.indexOf(mark[0]) || badge === null || !badge[1].split(" ").includes(VERDICTS[then].cls) || decode(badge[2]) !== VERDICTS[then].label)
      problems.push(`5 table: ${where}: the mark after the verdict's badge should carry the badge ${JSON.stringify(VERDICTS[then])}: ${JSON.stringify(cell.slice(0, 260))}`);
    if (ai === null || !figures(text(ai[1])).includes(whole(t.injury))) problems.push(`5 table: ${where}: the mark's AI text does not give the ${t.injury} injury crashes the row rests on: ${JSON.stringify(text(mark[1]))}`);
    if (!/<span class="if-empty-hint"/.test(mark[1])) problems.push(`5 table: ${where}: the mark has no hint`);
  });
}

// The verdict on that range, on synthetic CIs around its thresholds: live data
// may hold none near one, or none that changes.
const share = { lo: 0.5, hi: 0.5 }, moved = wantBand("injury", share), B = BANDS.injury;
const RULE = [[moved.hi * 1.01, moved.hi * 9, "safer", "safer"], [moved.hi * 0.99, moved.hi * 9, "safer", "ambiguous"], [B.hi * 0.99, moved.hi * 9, "ambiguous", "ambiguous"],
  [B.lo / 9, B.lo * 0.99, "worse", "worse"], [B.lo / 9, moved.lo * 0.99, "ambiguous", "worse"], [B.lo / 9, moved.lo * 1.01, "ambiguous", "ambiguous"]];
for (const [lo, hi, now, then] of RULE) {
  const got = run(`(() => { const s = helmerHumanStress({helmer: "Waymo", emptyShare: ${JSON.stringify(share)}, mpiEstimates: {injury: {k: 3, lo: ${lo}, hi: ${hi}}}}, "injury"); return [s.verdictKey, s.ifEmptyKey]; })()`);
  if (got[0] !== now || got[1] !== then) problems.push(`5 table: a CI of ${whole(lo)} to ${whole(hi)}, with half the line's miles empty, reads ${JSON.stringify(got)}, want ${JSON.stringify([now, then])}`);
}

assert.ok(problems.length === 0 && lines >= 60 && HURT.length === 5,
  `Replicata: over the windows ${WINDOWS.map(w => w.join(" to ")).join(", ")}, render the summary cards and the sensitivity table, recount from the incidents each line's crashes with nobody aboard, and recompute the human range if human cars were empty as often.
Expectata: (2) each share is Wilson's 95% interval of the recount, 0 to 1 with no crash to go by; (3) bandIfEmpty raises each edge by the share times INSIDE_ONLY, and the metrics that count a crash whoever it hurt do not move; (4) exactly the ${HURT.length} metrics that count people hurt carry one estimate line on each robotaxi card with miles (at least 60 lines in all), with AI text, the multiple and interval on that range in the cards' format, color and prior-only marking, and a hint whose tooltip gives its inputs; (5) exactly the verdicts that range would change are marked, each with the verdict it would be, the row's injury crashes and a hint.
Resultata: ${lines} lines, ${HURT.length} metrics, ${problems.length} problems: ${JSON.stringify(problems.slice(0, 10), null, 1)}.`);

console.log(`qual pass: ${lines} card lines over ${WINDOWS.length} windows give each injury-type multiple if human cars were empty as often (${colorsLost} lose their multiple's color), and ${marks} verdicts of the sensitivity table that this would change are marked`);
