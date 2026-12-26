import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { appScript, dataScript } from "./load-app.mjs";
import { parseCsv } from "./csv-parse.mjs";
import { rationaleMarkup } from "./rationale-links.mjs";
import { ENGINES, serveRepo, openPage } from "./browser.mjs";
import { markLabel } from "./page-text.mjs";

// Ghost months (2026-10-26; human: "could we get ghosty estimates of October
// (in general, whatever the current month is) VMT on the VMT graphs?
// carefully research what the error bars should be"). A ghost month is a
// month after NHTSA's data-through month for which data/vmt.csv holds rows:
// the month in progress, or a finished month no NHTSA release has reached.
// slurp.py writes those rows verbatim to a second segment of data/vmt.js
// (GHOST_VMT_CSV_TEXT), which only the VMT charts, the VMT sources table (since
// 2026-10-27) and the growth charts' history points read. Since 2026-11-21
// that segment also holds the pending line-months' rows: months at or before
// the data-through month that no rate counts yet, because NHTSA's reports for
// them are still arriving and no dated list covers them
// (quals/pending-months.qual.mjs holds that rule and which rows they are);
// the page draws both kinds the same way, each with its own note (a ghost
// month's VMT_GHOST_NOTE, a pending month's VMT_PENDING_NOTE). When the date
// window ends at the slider's last month (the newest month with an analysis
// row; until 2026-11-21 that was always the data-through month), each VMT
// chart (a company's own and the combined one) continues into the months
// after it, drawn faded (class
// month-ghost on the dot, the error bar and a dashed stretch of the line), in
// both the Monthly and Cumulative views, each faded dot's tooltip giving the
// month's miles, its range and its note in place of an incident count. No rate,
// card, slider month or other chart sees a ghost month. slurp.py stops when
// the month after the data-through month has no rows (so every release
// brings the next month's estimate), when a ghost month lacks a line's row,
// and on a row for a month that has not begun (a forecast, not miles driven).
// In the same windows the sanity section's VMT sources table lists each such
// row's rationale after its line's analysis months, headed by its month and
// its note (anti-magic: shown and marked, not left out); the ghost note
// is the human's English, so the notes sit outside the table's AI-text colour.
// A window that ends earlier shows only its own months: no ghost month, and a
// pending row only where its month lies inside the window.

const problems = [];

// --- 1. The data: the master's ghost-month rows, verbatim, and only there --
const master = parseCsv(fs.readFileSync("data/vmt.csv", "utf8"));
const vmtJs = fs.readFileSync("data/vmt.js", "utf8");
const incJs = fs.readFileSync("data/incidents.js", "utf8");
const segment = (start, end) => {
  const a = vmtJs.indexOf(start), b = vmtJs.indexOf(end);
  assert.ok(a >= 0 && b > a,
    `Replicata: find the ${start} ... ${end} segment in data/vmt.js.
Expectata: present, as slurp.py writes it.
Resultata: ${a < 0 ? "no start marker" : "no end marker after it"}.`);
  return vmtJs.slice(a + start.length, b).trim().replace(/^`/, "").replace(/`$/, "").trim();
};
const ghostCsv = parseCsv(segment("/* GHOST_VMT_CSV_START */", "/* GHOST_VMT_CSV_END */"));
const analysisCsv = parseCsv(segment("/* VMT_CSV_START */", "/* VMT_CSV_END */"));
// The data-through month is read, never assumed (until 2026-11-06 an
// incidents.js without its marked date stopped here on a TypeError naming
// nothing).
const dataThroughMatch = /NHTSA_DATA_THROUGH_DATE_START \*\/\s*"(\d{4}-\d{2})-\d{2}"/.exec(incJs);
assert.ok(dataThroughMatch !== null,
  `Replicata: read NHTSA_DATA_THROUGH_DATE in data/incidents.js, the "YYYY-MM-DD" after its /* NHTSA_DATA_THROUGH_DATE_START */ marker.
Expectata: one, the month after which data/vmt.csv's rows are ghost months.
Resultata: none in ${JSON.stringify(incJs.slice(0, 300))}.`);
const dataThrough = dataThroughMatch[1];
const nextMonth = m => {
  const [y, mo] = m.split("-").map(Number);
  return `${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, "0")}`;
};
// The master's numbers may carry thousands separators; slurp writes plain integers.
const norm = r => [r[0], r[1], ...r.slice(2, 8).map(c => String(Number(c.replace(/,/g, "")))), r[8]];
const wantGhost = master.slice(1).filter(r => r[1] > dataThrough).map(norm);
assert.deepEqual(ghostCsv[0], master[0],
  `Replicata: read the header of data/vmt.js's ghost segment.
Expectata: data/vmt.csv's header (${master[0].join(",")}): the ghost rows are master rows.
Resultata: ${JSON.stringify(ghostCsv[0])}.`);
// The segment's rows after the data-through month are the ghost months'; its
// rows at or before it are the pending line-months' (which, and that they are
// the master's too: quals/pending-months.qual.mjs).
const ghostPart = ghostCsv.slice(1).filter(r => r[1] > dataThrough);
assert.deepEqual(ghostPart, wantGhost,
  `Replicata: compare the rows of data/vmt.js's ghost segment for months after the data-through month ${dataThrough} with data/vmt.csv's.
Expectata: the same rows, in the master's order, numbers as plain integers.
Resultata: ${ghostPart.length} rows, want ${wantGhost.length}; first ${JSON.stringify(ghostPart[0]?.slice(0, 8))}.`);
const ghostMonths = [...new Set(wantGhost.map(r => r[1]))].sort();
const lines = [...new Set(master.slice(1).map(r => r[0]))].sort();
assert.ok(ghostMonths.length >= 1 && ghostMonths[0] === nextMonth(dataThrough),
  `Replicata: list data/vmt.csv's months after NHTSA's data-through month ${dataThrough}.
Expectata: at least ${nextMonth(dataThrough)}, the month after it (each release brings the next month's estimate).
Resultata: ${JSON.stringify(ghostMonths)}.`);
ghostMonths.forEach((m, i) => {
  if (i > 0 && m !== nextMonth(ghostMonths[i - 1])) problems.push(`ghost months skip from ${ghostMonths[i - 1]} to ${m}`);
  const have = wantGhost.filter(r => r[1] === m).map(r => r[0]).sort();
  if (JSON.stringify(have) !== JSON.stringify(lines)) problems.push(`ghost month ${m} has rows for ${have.join("/")}, want ${lines.join("/")}`);
});
const leaked = analysisCsv.slice(1).filter(r => r[1] > dataThrough).map(r => `${r[0]} ${r[1]}`);
if (leaked.length) problems.push(`data/vmt.js's analysis segment holds ghost-month rows: ${leaked.join(", ")}`);

// --- 2. slurp.py's guards, on synthetic masters -----------------------------
// The real master's call passes the master's newest month as the month slurp
// runs in: the run month only bounds the master from above (no row for a
// month that has not begun), and the newest month is the earliest run month
// the master can pass, so the check holds on whatever day the qual runs.
// Until 2026-10-31 it passed the literal '2026-10', which a correct November
// row (data/README.md, Each NHTSA release, step 4) would have failed (audit
// 2026-10-30, QT-01); the run-month guard itself is tested on the synthetic
// masters below.
const py = String.raw`
import csv, importlib.util, io, json
spec = importlib.util.spec_from_file_location('slurp_ghost', 'data/slurp.py')
slurp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(slurp)
master = open('data/vmt.csv').read()
newest_month = max(r[1].strip() for r in list(csv.reader(io.StringIO(master)))[1:] if any(c.strip() for c in r))
H = 'helmer,month,vmt,helmer_cumulative_vmt,kyoom_min,kyoom_max,vmt_min,vmt_max,rationale'
def row(h, m, v): return f'{h},{m},{v},{v},{v},{v},{v},{v},r'
def text(*rows): return '\n'.join([H, *rows]) + '\n'
# The analysis rows of a synthetic master (ghost_vmt_csv's fourth argument,
# since 2026-11-21: the segment holds every master row that is not one of
# them): every line's months at or before the data-through month, but for
# <pending>.
def analysis(raw, last, pending=()):
    keys = {(slurp._canonical_helmer(r[0].strip()), r[1].strip()) for r in list(csv.reader(io.StringIO(raw)))[1:] if r and r[1].strip() <= last}
    return keys - set(pending)
def stop(raw, last, run, pending=()):
    try:
        slurp.ghost_vmt_csv(raw, last, run, analysis(raw, last, pending))
    except AssertionError as e:
        return str(e)
    return ''
vmt = slurp.parse_vmt_values(master)
T = slurp.NHTSA_DATA_THROUGH_DATE[:7]
real_analysis = set(slurp.month_sources(vmt, T, slurp.preprint_coverage(vmt)))
fine = text(row('waymo', '2031-01', 5), row('zoox', '2031-01', 5), row('waymo', '2031-02', 5), row('zoox', '2031-02', 5))
rows_of = lambda out: [r[:2] for r in list(csv.reader(io.StringIO(out)))[1:]]
out = {
    'real': slurp.ghost_vmt_csv(master, T, newest_month, real_analysis),
    'none': stop(text(row('waymo', '2031-01', 5), row('zoox', '2031-01', 5)), '2031-01', '2031-02'),
    'partial': stop(text(row('waymo', '2031-01', 5), row('zoox', '2031-01', 5), row('waymo', '2031-02', 5)), '2031-01', '2031-02'),
    'future': stop(text(row('waymo', '2031-01', 5), row('waymo', '2031-02', 5), row('waymo', '2031-03', 5)), '2031-01', '2031-02'),
    'fine': stop(fine, '2031-01', '2031-02'),
    'fineRows': rows_of(slurp.ghost_vmt_csv(fine, '2031-01', '2031-02', analysis(fine, '2031-01'))),
    'pendingRows': rows_of(slurp.ghost_vmt_csv(fine, '2031-01', '2031-02', analysis(fine, '2031-01', [('Zoox', '2031-01')]))),
}
# An observation can arrive before NHTSA's next release. The date of the
# observation matters even if the table was copied in a later month.
def projection_outcome():
    try:
        slurp.check_projection_month()
    except AssertionError as e:
        return str(e)
    return ''
def projection_stop(observed, ca_month):
    from unittest.mock import patch
    import datetime, pathlib, tempfile
    with tempfile.TemporaryDirectory() as directory:
        root = pathlib.Path(directory)
        (root / 'waymo-ca.csv').write_text('month,total\n' + ca_month + ',1\n')
        table = (root / 'camera.tsv', datetime.date(2031, 3, 2), '', [(datetime.date.fromisoformat(observed), {})])
        with patch.object(slurp, 'newest_camera_table', return_value=table), patch.object(slurp, 'DATA_DIR', root), patch.object(slurp, 'read_vmt_master', return_value=fine):
            return projection_outcome()
out['cameraAhead'] = projection_stop('2031-03-01', '2031-01')
out['filingAhead'] = projection_stop('2031-02-28', '2031-03')
out['lateCopy'] = projection_stop('2031-02-28', '2031-01')
out['realProjection'] = projection_outcome()
try:
    slurp.ghost_vmt_csv(fine, '2031-01', '2031-02', analysis(fine, '2031-01') | {('Waymo', '2031-02')})
    out['aheadAnalysis'] = ''
except AssertionError as e:
    out['aheadAnalysis'] = str(e)
print(json.dumps(out))
`;
const run = spawnSync("python3", ["-c", py], { cwd: new URL("..", import.meta.url), encoding: "utf8" });
assert.equal(run.status, 0,
  `Replicata: call slurp.ghost_vmt_csv on the real master and on synthetic ones.
Expectata: it exists and runs.
Resultata: exit ${run.status}; stderr ${run.stderr.slice(-1500)}.`);
const guards = JSON.parse(run.stdout);
assert.equal(guards.realProjection, "",
  `Replicata: set the newest day of the saved camera tables and the newest month of data/waymo-ca.csv against data/vmt.csv's newest month (slurp.check_projection_month()).
Expectata: data/vmt.csv reaches that month. If it does not, observations of a new month have arrived: add every line's full-month estimate for it (data/README.md, Each NHTSA release, step 4, and "Ghost months" for each line's rule).
Resultata: slurp stops: ${guards.realProjection}`);
assert.ok(guards.cameraAhead.includes("2031-03") && guards.filingAhead.includes("2031-03") && guards.lateCopy === "",
  `Replicata: leave projections through February and save a March camera observation, a March CPUC mileage filing, or a February observation copied in March.
Expectata: the first two require a March projection. The February observation leaves February current.
Resultata: ${JSON.stringify([guards.cameraAhead, guards.filingAhead, guards.lateCopy])}.`);
if (guards.real !== segment("/* GHOST_VMT_CSV_START */", "/* GHOST_VMT_CSV_END */"))
  problems.push("slurp.ghost_vmt_csv on the real master differs from data/vmt.js's ghost segment");
if (!/2031-02/.test(guards.none)) problems.push(`no rows after the data-through month: slurp ${guards.none ? `stopped with ${JSON.stringify(guards.none.slice(0, 120))}` : "passed"}, want a stop naming 2031-02`);
if (!/zoox/.test(guards.partial)) problems.push(`a ghost month without zoox's row: slurp ${guards.partial ? `stopped with ${JSON.stringify(guards.partial.slice(0, 120))}` : "passed"}, want a stop naming zoox`);
if (!/2031-03/.test(guards.future)) problems.push(`a row for 2031-03 in a 2031-02 run: slurp ${guards.future ? `stopped with ${JSON.stringify(guards.future.slice(0, 120))}` : "passed"}, want a stop naming 2031-03`);
if (guards.fine !== "") problems.push(`a complete ghost month: slurp stopped with ${JSON.stringify(guards.fine.slice(0, 120))}`);
if (JSON.stringify(guards.fineRows) !== JSON.stringify([["waymo", "2031-02"], ["zoox", "2031-02"]]))
  problems.push(`with every month through 2031-01 an analysis row, the segment holds ${JSON.stringify(guards.fineRows)}, want the 2031-02 rows`);
if (JSON.stringify(guards.pendingRows) !== JSON.stringify([["zoox", "2031-01"], ["waymo", "2031-02"], ["zoox", "2031-02"]]))
  problems.push(`with zoox's 2031-01 no analysis row (pending), the segment holds ${JSON.stringify(guards.pendingRows)}, want that row, then the 2031-02 rows, in the master's order`);
if (!/2031-02/.test(guards.aheadAnalysis)) problems.push(`an analysis row for 2031-02, after the data-through month 2031-01: slurp ${guards.aheadAnalysis ? `stopped with ${JSON.stringify(guards.aheadAnalysis.slice(0, 120))}` : "passed"}, want a stop naming 2031-02`);

// --- 3. The charts ----------------------------------------------------------
class ElementStub {
  constructor(tagName) {
    this.tagName = tagName; this.children = []; this.className = ""; this.dataset = {}; this.listeners = {};
    this._innerHTML = ""; this._textContent = ""; this.style = {}; this.value = "0"; this.classList = { toggle() {} };
  }
  // escHtml() relies on textContent assignment escaping into innerHTML
  set textContent(v) { this._textContent = v; this._innerHTML = String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  get textContent() { return this._textContent; }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  addEventListener(type, fn) { this.listeners[type] = [...(this.listeners[type] || []), fn]; }
  setAttribute(k, v) { this[k] = v; }
  querySelector() { return new ElementStub("queried"); }
  set innerHTML(v) { this._innerHTML = v; this.children = []; }
  get innerHTML() { return this._innerHTML; }
}
const nodes = new Map();
const ctx = vm.createContext({
  console, Math, Number, Set, JSON,
  document: {
    getElementById: id => (nodes.has(id) || nodes.set(id, new ElementStub("div")), nodes.get(id)),
    createElement: tag => new ElementStub(tag),
  },
});
vm.runInContext(dataScript, ctx, { filename: "data.js" });
vm.runInContext(appScript, ctx, { filename: "crashla.js" });
vm.runInContext(`
  incidents = INCIDENT_DATA;
  vmtRows = parseVmtCsv(VMT_CSV_TEXT);
  ghostVmtRows = parseGhostVmtCsv(GHOST_VMT_CSV_TEXT);
  faultData = buildFaultDataFromIncidents(INCIDENT_DATA);
  fullMonthSeries = monthSeriesData();`, ctx);
const app = JSON.parse(vm.runInContext(`JSON.stringify({
  lines: ADS_SERIES, all: ALL_HELMERS, months: fullMonthSeries.months, defaultStart: DEFAULT_START_MONTH,
  labels: Object.fromEntries(ADS_SERIES.map(h => [h, helmerLabel(h)])),
  note: VMT_GHOST_NOTE, pendingNote: VMT_PENDING_NOTE, edge: VMT_RANGE_EDGE,
  ghost: ghostVmtRows.map(r => ({helmer: r.helmer, month: r.month, best: r.vmtBest, lo: r.vmtMin, hi: r.vmtMax, cume: r.vmtCume, kmin: r.kyoomMin, kmax: r.kyoomMax, rationale: r.rationale, note: r.note})),
})`, ctx));
// The slider's last month: the newest month with an analysis row, at or
// before the data-through month (the data-through month itself until
// 2026-11-21, when it always had rows).
const frontier = app.months[app.months.length - 1];
const newestAnalysis = analysisCsv.slice(1).map(r => r[1]).sort().at(-1);
if (frontier !== newestAnalysis || !(frontier <= dataThrough)) problems.push(`the slider's months end at ${frontier}, want the newest month with an analysis row, ${newestAnalysis}, at or before the data-through month ${dataThrough}`);
if (app.months.some(m => ghostMonths.includes(m))) problems.push(`the slider's months include a ghost month: ${app.months.filter(m => ghostMonths.includes(m))}`);
// The app's rows of the second segment are the segment's, each with the note
// of its kind: a ghost month's VMT_GHOST_NOTE, a pending month's
// VMT_PENDING_NOTE.
const wantRows = ghostCsv.slice(1).map(r => `${r[0]}|${r[1]}|${r[2]}|${r[6]}|${r[7]}|${r[3]}|${r[4]}|${r[5]}`).sort();
const gotRows = app.ghost.map(g => `${g.helmer.toLowerCase()}|${g.month}|${g.best}|${g.lo}|${g.hi}|${g.cume}|${g.kmin}|${g.kmax}`).sort();
if (JSON.stringify(gotRows) !== JSON.stringify(wantRows)) problems.push(`parseGhostVmtCsv gives ${gotRows.length} rows that differ from the segment's ${wantRows.length} (first ${gotRows[0]} vs ${wantRows[0]})`);
const misnoted = app.ghost.filter(g => g.note !== (g.month > dataThrough ? app.note : app.pendingNote)).map(g => `${g.helmer} ${g.month}`);
if (misnoted.length > 0 || app.note === app.pendingNote) problems.push(`second-segment rows whose note is not their kind's (VMT_GHOST_NOTE after ${dataThrough}, VMT_PENDING_NOTE at or before it): ${misnoted.join(", ")}`);

const render = (cumulative, [first, final]) => JSON.parse(vm.runInContext(`(() => {
  for (const h of ALL_HELMERS) monthHelmerEnabled[h] = true;
  vmtCumulative = ${cumulative};
  monthRangeStart = fullMonthSeries.months.indexOf(${JSON.stringify(first)});
  monthRangeEnd = fullMonthSeries.months.indexOf(${JSON.stringify(final)});
  renderWindowedViews();
  return JSON.stringify({
    own: Object.fromEntries(ADS_SERIES.map(h => [h, renderHelmerMonthlyChart(activeSeries, h)])),
    combined: document.getElementById("chart-vmt-combined").innerHTML,
    mpi: document.getElementById("chart-mpi-all").innerHTML,
    dist: document.getElementById("chart-distributions").innerHTML,
    cards: document.getElementById("mpi-summary-cards").innerHTML,
  });
})()`, ctx));

const fmt = n => Math.round(n).toLocaleString("en-US");
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unesc = s => s.replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const ghostDots = markup => [...markup.matchAll(/<circle class="month-dot month-ghost" cx="([^"]*)" cy="([^"]*)"/g)].map(m => [+m[1], +m[2]]);
const ghostErrs = markup => (markup.match(/<line class="month-err month-ghost"/g) || []).length;
const solidPaths = markup => [...markup.matchAll(/<path class="month-vmt-line" d="([^"]*)"/g)].map(m => m[1]);
const ghostPaths = markup => [...markup.matchAll(/<path class="month-vmt-line month-ghost" d="([^"]*)"/g)].map(m => m[1]);
const points = d => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(m => [+m[1], +m[2]]);
const tips = markup => [...markup.matchAll(/data-tip="([^"]*)"/g)].map(m => m[1]);
const monthLabels = markup => [...markup.matchAll(/<text class="month-tick" x="[^"]*" y="[^"]*" text-anchor="middle">(\d{4}-\d{2})<\/text>/g)].map(m => m[1]);
const yTop = markup => Math.max(...[...markup.matchAll(/<text class="month-tick" x="[^"]*" y="[^"]*" text-anchor="end">([^<]*)<\/text>/g)]
  .map(m => { const s = m[1]; const k = s.endsWith("M") ? 1e6 : s.endsWith("K") ? 1e3 : 1; return parseFloat(s.replace(/,/g, "")) * k; }));
const DEFAULT_WINDOW = [app.defaultStart, frontier];
const BEFORE = [app.defaultStart, app.months[app.months.length - 2]];
// A tooltip line's figures (numbers, with their thousands separators). The
// tooltips' words around the figures are the human's to change, so a ghost
// month's targets are checked by their lines' figures and the app's labels:
// a range end's tooltip is its month, its miles and its end's label
// (VMT_RANGE_EDGE); the dot's, its month, its miles, its range (low then high)
// and the ghost note (VMT_GHOST_NOTE). Until 2026-10-29 they were pinned
// whole, with the words "miles" and "Range:".
const figures = line => line.match(/\d[\d,]*(?:\.\d+)?/g) || [];
const tipIs = (tip, month, figs, last) => {
  const l = tip.split("\n");
  return l.length === figs.length + 2 && l[0] === month && l[l.length - 1] === last &&
    figs.every((f, i) => JSON.stringify(figures(l[i + 1])) === JSON.stringify(f));
};

for (const cumulative of [false, true]) {
  const view = cumulative ? "Cumulative" : "Monthly";
  const at = render(cumulative, DEFAULT_WINDOW);
  for (const h of app.lines) {
    const rows = app.ghost.filter(g => g.helmer === h).sort((a, b) => (a.month < b.month ? -1 : 1));
    for (const [where, markup] of [[`${h}'s own chart`, at.own[h]], ["the combined chart", at.combined]]) {
      // Whether a target's accessible name is the one this chart gives it: on
      // the combined chart its line's label beside its tip, in any words
      // (markLabel; until 2026-11-07 pinned to "<label> · <tip>", separator
      // and all), on a company's own chart its tip.
      const named = (name, tip) => where === "the combined chart"
        ? markLabel(name, tip, app.lines.map(k => esc(app.labels[k]))) === esc(app.labels[h]) : name === tip;
      // Each target: its tip (unescaped) and whether its accessible name is
      // the one this chart gives it.
      const targets = [...markup.matchAll(/data-tip="([^"]*)" tabindex="0" aria-label="([^"]*)"/g)]
        .map(m => ({ tip: unesc(m[1]), named: named(m[2], m[1]) }));
      for (const g of rows) {
        const [best, lo, hi] = cumulative ? [g.cume, g.kmin, g.kmax] : [g.best, g.lo, g.hi];
        const want = [
          [`low end (${fmt(lo)}, ${app.edge.lo})`, t => tipIs(t, g.month, [[fmt(lo)]], app.edge.lo)],
          [`high end (${fmt(hi)}, ${app.edge.hi})`, t => tipIs(t, g.month, [[fmt(hi)]], app.edge.hi)],
          [`dot (${fmt(best)}, range ${fmt(lo)} – ${fmt(hi)}, its note)`, t => tipIs(t, g.month, [[fmt(best)], [fmt(lo), fmt(hi)]], g.note)],
        ];
        for (const [what, is] of want) if (!targets.some(t => t.named && is(t.tip))) problems.push(`${view}, ${where}: no target for ${h} ${g.month}'s ${what}`);
        if (yTop(markup) < hi) problems.push(`${view}, ${where}: y axis tops out at ${yTop(markup)}, under ${h} ${g.month}'s high end ${hi}`);
      }
    }
    const own = at.own[h];
    if (ghostDots(own).length !== rows.length) problems.push(`${view}, ${h}'s own chart: ${ghostDots(own).length} faded dots, want ${rows.length} (one per month of its rows in the second segment)`);
    if (ghostErrs(own) !== 3 * rows.length) problems.push(`${view}, ${h}'s own chart: ${ghostErrs(own)} faded error-bar lines, want ${3 * rows.length}`);
    const solid = solidPaths(own), dashed = ghostPaths(own);
    if (solid.length !== 1 || dashed.length !== 1) problems.push(`${view}, ${h}'s own chart: ${solid.length} solid and ${dashed.length} dashed lines, want one each`);
    else {
      const s = points(solid[0]), d = points(dashed[0]), dots = ghostDots(own);
      if (d.length !== rows.length + 1) problems.push(`${view}, ${h}'s own chart: the dashed stretch has ${d.length} points, want ${rows.length + 1} (its newest analysis month's point, then each faded month's)`);
      else if (JSON.stringify(d[0]) !== JSON.stringify(s[s.length - 1])) problems.push(`${view}, ${h}'s own chart: the dashed stretch starts at ${d[0]}, not at the solid line's last point ${s[s.length - 1]}`);
      else if (JSON.stringify(d.slice(1)) !== JSON.stringify(dots)) problems.push(`${view}, ${h}'s own chart: the dashed stretch runs through ${JSON.stringify(d.slice(1))}, the faded dots sit at ${JSON.stringify(dots)}`);
    }
    const labels = monthLabels(own);
    if (labels[labels.length - 1] !== ghostMonths[ghostMonths.length - 1]) problems.push(`${view}, ${h}'s own chart: last month label ${labels[labels.length - 1]}, want ${ghostMonths[ghostMonths.length - 1]}`);
    if (!own.includes(esc(app.note))) problems.push(`${view}, ${h}'s own chart: no ghost note`);
  }
  if (ghostDots(at.combined).length !== app.ghost.length) problems.push(`${view}, the combined chart: ${ghostDots(at.combined).length} faded dots, want ${app.ghost.length}`);
  for (const [what, markup] of [["the MPI chart", at.mpi], ["the distribution chart", at.dist], ["the summary cards", at.cards]]) {
    const hit = ghostMonths.filter(m => markup.includes(m));
    if (hit.length || markup.includes("month-ghost")) problems.push(`${view}: ${what} mentions ghost month ${hit.join(", ") || "(class month-ghost)"}`);
  }
  // A window that ends before the slider's last month shows only its own
  // months: no ghost month, and of the second segment only the rows inside it
  // (a pending month there; none on today's data).
  const before = render(cumulative, BEFORE);
  const inside = app.ghost.filter(g => g.month >= BEFORE[0] && g.month <= BEFORE[1]);
  for (const [where, markup, want] of [...app.lines.map(h => [`${h}'s own chart`, before.own[h], inside.filter(g => g.helmer === h).length]), ["the combined chart", before.combined, inside.length]]) {
    if (ghostDots(markup).length !== want || markup.includes(esc(app.note)) || monthLabels(markup).some(m => m > BEFORE[1]))
      problems.push(`${view}, window ${BEFORE.join("..")}, ${where}: ${ghostDots(markup).length} faded dots (want ${want}, its second-segment rows inside the window), ${markup.includes(esc(app.note)) ? "a ghost note" : "no ghost note"}, month labels through ${monthLabels(markup).at(-1)}`);
  }
}

// --- 3b. The VMT sources table ---------------------------------------------
// The window's rows' rationales, per line, in month order; when the window
// ends at the newest NHTSA month, the line's ghost rows follow, each as
// "<month> (<note>): <rationale>" with the note in a vmt-ghost-note span, the
// rationale's text escaped and each of its links to data/README.md's
// sections an a element (since 2026-11-05: quals/rationale-links.mjs,
// rationaleMarkup; until then the whole rationale was escaped text).
// The table is found by its id, sanity-vmt-sources (by its heading's words
// until 2026-10-29).
const sources = window => {
  const html = JSON.parse(vm.runInContext(`(() => {
  monthRangeStart = fullMonthSeries.months.indexOf(${JSON.stringify(window[0])});
  monthRangeEnd = fullMonthSeries.months.indexOf(${JSON.stringify(window[1])});
  renderWindowedViews();
  buildSanityChecks();
  return JSON.stringify(document.getElementById("sanity-checks").innerHTML);
})()`, ctx));
  const table = /<table[^>]*\bid="sanity-vmt-sources"[^>]*>([\s\S]*?)<\/table>/.exec(html);
  assert.ok(table !== null,
    `Replicata: build the sanity section for ${window.join("..")} and find the VMT sources table (id sanity-vmt-sources).
Expectata: present.
Resultata: none.`);
  return table[1];
};
// Table text is escaped as textContent is (crashla.js escHtml): &, < and >,
// not quotes.
const escText = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cellOf = (section, label) => {
  const m = new RegExp(`<tr>\\s*<td>${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</td>\\s*<td class="ai-text">([\\s\\S]*?)</td>\\s*</tr>`).exec(section);
  return m ? m[1] : null;
};
{
  const at = sources(DEFAULT_WINDOW);
  for (const h of app.lines) {
    const cell = cellOf(at, escText(app.labels[h]));
    const want = app.ghost.filter(g => g.helmer === h).sort((a, b) => (a.month < b.month ? -1 : 1))
      .map(g => `${g.month} (<span class="vmt-ghost-note">${escText(g.note)}</span>): ${rationaleMarkup(g.rationale)}`);
    if (cell === null) problems.push(`VMT sources, window ${DEFAULT_WINDOW.join("..")}: no row for ${h}`);
    else if (!cell.endsWith(want.join("<br>")) || !cell.slice(0, cell.length - want.join("<br>").length).endsWith("<br>"))
      problems.push(`VMT sources, window ${DEFAULT_WINDOW.join("..")}, ${h}: the cell does not end with its second-segment rows' entries after its analysis months' (want ${JSON.stringify(want.join("<br>").slice(0, 120))}...)`);
  }
  const before = sources(BEFORE);
  const inside = app.ghost.filter(g => g.month >= BEFORE[0] && g.month <= BEFORE[1]).length;
  if ((before.match(/vmt-ghost-note/g) || []).length !== inside || ghostMonths.some(m => before.includes(`${m} (`) || before.includes(`${m}:`)))
    problems.push(`VMT sources, window ${BEFORE.join("..")}: ${(before.match(/vmt-ghost-note/g) || []).length} noted entries (want ${inside}, the second-segment rows inside the window), or a ghost month listed`);
}

// --- 4. The faded look ------------------------------------------------------
const css = fs.readFileSync("style.css", "utf8");
const rule = sel => (new RegExp(`(^|\\n)${sel.replace(/\./g, "\\.")}\\s*\\{([^}]*)\\}`).exec(css) || [])[2] || "";
const ghostOpacity = /opacity:\s*([\d.]+)/.exec(rule(".month-ghost"));
if (!ghostOpacity || !(+ghostOpacity[1] > 0 && +ghostOpacity[1] < 1)) problems.push(`style.css: .month-ghost sets no opacity between 0 and 1 (${JSON.stringify(rule(".month-ghost"))})`);
if (!/color:\s*var\(--ink\)/.test(rule(".ai-text .vmt-ghost-note"))) problems.push(`style.css: .ai-text .vmt-ghost-note does not set color: var(--ink) (the ghost note is the human's English, not AI text): ${JSON.stringify(rule(".ai-text .vmt-ghost-note"))}`);
if (!/stroke-dasharray:\s*\d/.test(rule(".month-vmt-line.month-ghost"))) problems.push(`style.css: .month-vmt-line.month-ghost sets no stroke-dasharray (${JSON.stringify(rule(".month-vmt-line.month-ghost"))})`);

// --- 5. The page itself loads the ghost months ------------------------------
const server = await serveRepo();
const browser = await ENGINES.chromium.launch();
const page = await openPage(browser, server.url + "?f=All&s=-&a=1&c=HumansAV.Tesla.Waymo&m=atfault", { viewport: { width: 1200, height: 900 } });
const live = await page.evaluate(() => ({
  own: document.querySelectorAll("#chart-helmer-series .month-dot.month-ghost").length,
  combined: document.querySelectorAll("#chart-vmt-combined .month-dot.month-ghost").length,
}));
const shownLines = ["Tesla", "Waymo"]; // this view's companies
const wantFaded = app.ghost.filter(g => shownLines.includes(g.helmer)).length;
if (live.own !== wantFaded || live.combined !== wantFaded)
  problems.push(`the page (default view, Tesla and Waymo): ${live.own} faded dots in the companies' charts and ${live.combined} in the combined chart, want ${wantFaded} each (their rows in the second segment)`);
if (page.errors.length) problems.push(`the page threw: ${page.errors.join("; ")}`);
await browser.close();
await server.close();

assert.deepEqual(problems, [],
  `Replicata: compare data/vmt.js's ghost segment with data/vmt.csv; call slurp.ghost_vmt_csv on synthetic masters; render the VMT charts (every line checked, Monthly and Cumulative) for the default window and for one ending a month earlier; read style.css; load the page.
Expectata: past the data-through month ${dataThrough} the ghost segment holds exactly the master's rows, a full set of lines from the month after it, none in the analysis segment; slurp stops on a missing next month, a missing line, a not-yet-begun month and an analysis row past the data-through month, and writes a pending row with the ghost rows; in a window ending at the slider's last month (${frontier}) each VMT chart continues through ${ghostMonths.join(", ")} with a faded dot, a faded error bar and a dashed stretch of its line for each of its rows in the segment, its targets carrying the month's miles, range and note (a ghost month's or a pending month's), and the VMT sources table lists each such row's rationale after its line's analysis months, headed by its month and its note (styled as the human's text); no ghost month in a window ending earlier or in any other view; .month-ghost faded and its line dashed; the page draws them at load.
Resultata: ${problems.length} problems:
${problems.slice(0, 15).join("\n")}`);

console.log(`qual pass: ghost months ${ghostMonths.join(", ")} (after NHTSA's ${dataThrough}) and the segment's ${app.ghost.filter(g => g.month <= dataThrough).length} pending rows are drawn faded on every VMT chart, each with its kind's note, and listed in the VMT sources table from data/vmt.js's ghost segment, and nowhere else`);
