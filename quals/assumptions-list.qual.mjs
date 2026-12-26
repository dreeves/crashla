// The page's list of its assumptions (the human, 2026-11-20: "can we get all
// such assumptions clearly listed in one place on the page?"): the section
// #sec-assumptions, between the summary cards' section (#sec-summary) and the
// sanity section (#sec-sanity), drawn once at init by crashla.js
// renderAssumptions from one constant, ASSUMPTIONS: per group
// (ASSUMPTION_GROUPS) a table whose rows give an entry's text, green AI text,
// and where its value is set. Every figure a text shows is read live from
// crashla.js (its constants, the VMT rows) or held as a literal in the entry's
// values, which this qual checks against its source. Spec, in a DOM stub (1-9)
// and in Chromium, Firefox and WebKit (10):
//  1. Structure: the groups are tesla, waymo, zoox, reporting, incidents,
//     model, humans and growth, in that order, each with a title and at least
//     one entry; every entry has a unique kebab-case id, a known group, a text
//     function, a values object and where pairs [file, names], the file named.
//  2. Render: renderAssumptions gives, with no intro (the human emptied it on
//     2026-11-21: "goes without saying, I think"; until then a green
//     month-note paragraph came first), per group an h3 and a .table-wrap holding
//     table#assumptions-<group>, whose header row has the two column headers
//     and whose body has one row tr#assumption-<id> per entry, in ASSUMPTIONS
//     order: its first cell td.ai-text holding the entry's text with its
//     links as this qual draws them (rationale-links.mjs, apart from
//     crashla.js), its second plain, the where pairs. No text holds
//     "undefined", "NaN", "null", "Infinity", "[object" or a "{" left from a
//     placeholder.
//  3. Inventory: INVENTORY below and ASSUMPTIONS hold the same entries, and
//     for each, INVENTORY names exactly the entry's values.
//  4. Values: each value equals its source, read by its kind: py (an
//     expression on data/slurp.py, data/faultrate.py or data/waymo_vmt.py,
//     all read by one python3 run), qual (top-level consts of a qual, each
//     initializer evaluated in a fresh vm with the consts it names; the
//     figures of Tesla's counter and its split by day are recomputed here
//     from the camera qual's consts, the camera series of the tables saved
//     in data/snapshots, read through quals/camera-table.mjs, and data/vmt.csv,
//     apart from that qual's own computation: the block counterRule below.
//     Since the tables entered data/snapshots on 2026-11-20 the camera
//     qual's weekly rates are no longer a literal, and since 2026-12-04 the
//     rule is the split of Tesla's counter miles, where it was the cameras
//     calibrated on Tesla's miles in every city), rel (a
//     relation recomputed on data/vmt.csv, data/waymo-ca.csv,
//     data/waymo-ca-sources.json, a qual's consts or the app's), or doc (no
//     file computes it: DOC pins each such value, so a new one, or a changed
//     one, is added deliberately; a figure a model qual uses is read from a
//     named top-level const of it, not pinned here, since 2026-11-20).
//     CLAIMS checks the words and live figures of a text that no value
//     holds.
//  5. Where: each pair resolves: a crashla.js name is defined in it; a .py
//     file's names are attributes of its module; a qual's names are declared
//     in it; data/README.md's are headings of it; data/vmt.csv's are a line,
//     with or without a span of its months ("<line> <YYYY-MM> – <YYYY-MM>");
//     any other file exists, a .json file's names keys of its entries.
//  6. Registries: every human band of METRIC_DEFS (the derived
//     HumansRideshare bands included) is in exactly one entry's bands; every
//     helmer of FLEET_FORECAST, MILES_FORECAST and RIDES_FORECAST is in some
//     entry's forecasts; each constant of TEXT_CONSTANTS is read by some
//     entry's text.
//  7. Months: every line-month of data/vmt.csv, ghost months included, lies
//     in a span some entry covers for its line, each span's ends months of
//     that line. A release that adds a month turns this red until the entry
//     for the month's method covers it (data/README.md, Each NHTSA release).
//  8. Constants: every module-level UPPER_CASE name of the three Python
//     builders, and every top-level UPPER_CASE const of the three model quals
//     (tesla-camera-miles, zoox-vmt-model, waymo-vmt-model), is named in some
//     entry's where or listed in NOT_ASSUMPTIONS with a one-word reason (its
//     words in REASONS); NOT_ASSUMPTIONS names nothing that is gone or that a
//     where names.
//  9. Credit and links: no web address stands outside a markdown link in any
//     text; every link to robotaxitracker.com has its address as its text and
//     sits in a text that names Robotaxi Tracker; every link has a form the
//     page draws (rationale-links.mjs DRAWN_LINK, crashla.js RATIONALE_LINK).
// 10. In Chromium, Firefox and WebKit (the default view, 1200x900, and for
//     (d) also 641, 375 and 320 px wide):
//     (a) #sec-assumptions sits right after #sec-summary and right before
//     #sec-sanity, and its heading collapses it with x= listing assumptions,
//     which a reload keeps, and opens it again with x= dropping it; (b) each
//     text run inside AI text is drawn in the AI ink (--ai-ink) and its AI
//     text dotted-underlined, and no other run (headings, column headers,
//     where cells) is in the AI ink or under a dotted underline; with forced
//     colors (emulated) only the marks are checked; (c) every link inside
//     the entries, and one more that the app's rationaleHtml draws into the
//     first entry's text cell for the check (so a list with no link is
//     still checked), keeps the AI ink at rest and hovered, with a solid
//     underline; (d) at 1200, 641 (the narrowest width at which the where
//     column sits beside the text), 375 and 320 px wide, no assumptions
//     table needs a sideways pan in its box, no where cell breaks a line
//     between two word characters (an identifier split across lines), and
//     every where cell has room for at least WHERE_MIN_CHARS characters a
//     line (a column squeezed to a few characters a line, as the derivations
//     column once was, audit 2026-10-04 #21, is unreadable); (e) no page
//     errors.
// No wording is checked: the texts' words are free, and only their figures
// (values, CLAIMS) and links are read.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { appScript, dataScript } from "./load-app.mjs";
import { parseCsv } from "./csv-parse.mjs";
import { LINK, DRAWN_LINK, rationaleMarkup, escText } from "./rationale-links.mjs";
import { ENGINES, serveRepo, openPage, drawnAll } from "./browser.mjs";
import { CAMERA_SERIES } from "./camera-table.mjs";
import { TESLA_PAGE_PART } from "./tesla-page-part.mjs";

const DEF = "?f=All&s=-&a=1&c=HumansAV.Tesla.Waymo&m=atfault";
const GROUPS = ["tesla", "waymo", "zoox", "reporting", "incidents", "model", "humans", "growth"];
const DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const nextMonth = m => { const n = +m.slice(0, 4) * 12 + +m.slice(5, 7); return `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, "0")}`; };
const daysIn = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
const round = (x, places) => Math.round(x * 10 ** places) / 10 ** places;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- The app in a DOM stub whose nodes escape text as a browser's do --------
class Stub {
  constructor() { this._h = ""; }
  set textContent(v) { this._h = String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  get textContent() { return this._h; }
  set innerHTML(v) { this._h = v; }
  get innerHTML() { return this._h; }
}
const nodes = new Map();
const ctx = vm.createContext({ console, document: {
  getElementById: id => (nodes.has(id) || nodes.set(id, new Stub()), nodes.get(id)),
  createElement: () => new Stub() } });
vm.runInContext(dataScript, ctx, { filename: "data.js" });
vm.runInContext(appScript, ctx, { filename: "crashla.js" });
const app = src => vm.runInContext(src, ctx);
const appJson = src => JSON.parse(app(`JSON.stringify(${src})`));
app("incidents = INCIDENT_DATA; vmtRows = parseVmtCsv(VMT_CSV_TEXT); ghostVmtRows = parseGhostVmtCsv(GHOST_VMT_CSV_TEXT); fullMonthSeries = monthSeriesData();");
assert.ok(app(`typeof ASSUMPTIONS !== "undefined" && typeof ASSUMPTION_GROUPS !== "undefined" && typeof ASSUMPTION_COLUMNS !== "undefined" &&
  typeof renderAssumptions === "function"`),
  `Replicata: load crashla.js and read ASSUMPTIONS, ASSUMPTION_GROUPS, ASSUMPTION_COLUMNS and renderAssumptions.
Expectata: the page's list of assumptions: its entries, its groups, its two column headers and the function that draws the section.
Resultata: ${["ASSUMPTIONS", "ASSUMPTION_GROUPS", "ASSUMPTION_COLUMNS", "renderAssumptions"].filter(n => app(`typeof ${n}`) === "undefined").join(", ")} undefined.`);
const entries = app("ASSUMPTIONS");
const groups = appJson("ASSUMPTION_GROUPS");
const byId = new Map([...entries].map(e => [e.id, e]));
const valuesOf = id => JSON.parse(JSON.stringify(byId.get(id).values));
const problems = [];

// --- data/vmt.csv, data/waymo-ca.csv, data/waymo-ca-sources.json ------------
const vmtCsv = parseCsv(fs.readFileSync("data/vmt.csv", "utf8"));
assert.deepEqual(vmtCsv[0].slice(0, 8), ["helmer", "month", "vmt", "helmer_cumulative_vmt", "kyoom_min", "kyoom_max", "vmt_min", "vmt_max"],
  "data/vmt.csv's first eight columns are helmer, month, vmt, helmer_cumulative_vmt, kyoom_min, kyoom_max, vmt_min and vmt_max");
const csvRows = vmtCsv.slice(1).map(r => ({ line: r[0], month: r[1], vmt: +r[2], cume: +r[3], kmin: +r[4], kmax: +r[5], vmin: +r[6], vmax: +r[7] }));
const row = (line, month) => {
  const r = csvRows.find(x => x.line === line && x.month === month);
  assert.ok(r !== undefined, `data/vmt.csv has no ${line} row for ${month}`);
  return r;
};
const lineRows = line => csvRows.filter(r => r.line === line).sort((a, b) => (a.month < b.month ? -1 : 1));
const span = (line, from, to) => lineRows(line).filter(r => r.month >= from && r.month <= to);
const before = r => { const all = lineRows(r.line); return all[all.findIndex(x => x.month === r.month) - 1]; };
const LINES = { tesla: "Tesla", teslanomonitor: "TeslaNoMonitor", waymo: "Waymo", zoox: "Zoox" };
const caCsv = parseCsv(fs.readFileSync("data/waymo-ca.csv", "utf8"));
const caSources = JSON.parse(fs.readFileSync("data/waymo-ca-sources.json", "utf8"));

// --- A qual's top-level consts ------------------------------------------------
// The scanner reads past strings, template literals, comments, regular-
// expression literals and brackets to the end of a declarator, a "," or ";"
// outside them. It tells a regular expression's "/" from division by what
// comes before it: an operator, an opening bracket, a "," or ";", or one of
// the keywords after which an expression starts (REGEX_AFTER: `return
// /x/.test(s)`); after anything else (a name, a number, a closing bracket) it
// reads division. Limits, none of which the model quals' top-level consts
// use: a template literal's ${...} holding a backquote, a regular expression
// after a closing bracket (`if (a) /x/.test(s)`), and a division after a
// property named like one of those keywords (`a.in / 2`). A declarator read
// wrongly stops this qual, at "a declarator runs to the file's end" or when
// constOf evaluates the cut initializer (until 2026-11-20 a regular
// expression after `return` did, though the keyword was not read).
const REGEX_AFTER = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "instanceof", "yield", "await"]);
function declaratorEnd(src, i) {
  let depth = 0, prev = "=";
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); assert.ok(i >= 0, "a line comment runs to the file's end"); continue; }
    if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i) + 1; continue; }
    if (c === "'" || c === '"' || c === "`") {
      for (i++; src[i] !== c; i++) if (src[i] === "\\") i++;
      prev = c; continue;
    }
    // The word just before this character, if one ends there (the optional
    // group matches the empty string where none does).
    const word = c === "/" ? /([A-Za-z_$][\w$]*)?\s*$/.exec(src.slice(Math.max(0, i - 40), i))[1] : undefined;
    if (c === "/" && ("(,=:[!&|?{};+-*%<>~^".includes(prev) || REGEX_AFTER.has(word))) {
      let inClass = false;
      for (i++; inClass || src[i] !== "/"; i++) {
        if (src[i] === "\\") i++;
        else if (src[i] === "[") inClass = true;
        else if (src[i] === "]") inClass = false;
      }
      prev = "/"; continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (depth === 0 && (c === "," || c === ";")) return i;
    if (!/\s/.test(c)) prev = c;
  }
  return assert.fail(`a declarator runs to the file's end at ${i}`);
}
const DECLS = new Map();
function constDeclarations(file) {
  if (DECLS.has(file)) return DECLS.get(file);
  const src = fs.readFileSync(file, "utf8");
  const decls = new Map();
  for (const m of src.matchAll(/^const\s/gm)) {
    let i = m.index + m[0].length;
    for (;;) {
      const head = /^\s*([A-Za-z_$][\w$]*)\s*=(?!=)\s*/.exec(src.slice(i, i + 200));
      if (head === null) break; // a destructuring declaration
      const end = declaratorEnd(src, i + head[0].length);
      assert.ok(!decls.has(head[1]), `${file} declares the const ${head[1]} twice at its top level`);
      decls.set(head[1], src.slice(i + head[0].length, end).trim());
      if (src[end] === ";") break;
      i = end + 1;
    }
  }
  DECLS.set(file, decls);
  return decls;
}
// A const's value: its initializer evaluated in a fresh vm, with each const of
// the same file it names evaluated first (a name the file does not declare
// stops this qual).
const VALUES = new Map();
function constOf(file, name, chain = []) {
  const key = `${file} ${name}`;
  if (VALUES.has(key)) return VALUES.get(key);
  const decls = constDeclarations(file);
  assert.ok(decls.has(name), `${file} declares no top-level const ${name}`);
  assert.ok(!chain.includes(name), `${file}'s const ${name} depends on itself (${chain.join(" -> ")})`);
  const sandbox = vm.createContext({});
  for (;;) {
    try {
      const value = vm.runInContext(`(${decls.get(name)})`, sandbox);
      VALUES.set(key, value);
      return value;
    } catch (e) {
      const missing = e !== null && e.name === "ReferenceError" ? /^(\S+) is not defined$/.exec(e.message) : null;
      assert.ok(missing !== null && decls.has(missing[1]),
        `Replicata: evaluate ${file}'s top-level const ${name} (${decls.get(name).slice(0, 120)}).\nExpectata: a value, from literals and the file's other consts.\nResultata: ${e}.`);
      sandbox[missing[1]] = constOf(file, missing[1], [...chain, name]);
    }
  }
}
const CAMERA = "quals/tesla-camera-miles.qual.mjs", ZOOX = "quals/zoox-vmt-model.qual.mjs", WAYMO = "quals/waymo-vmt-model.qual.mjs";
const PROVENANCE = "quals/tesla-vmt-provenance.qual.mjs", FLOOR = "quals/tesla-unsupervised-floor.qual.mjs";
const EVERY_MODE = "quals/tesla-every-mode.mjs";
const HUMANS = "quals/human-benchmark-provenance.qual.mjs", MARKET = "quals/tesla-forecast-inputs.qual.mjs";
// The figures of Tesla's counter and its split by day
// (tesla-camera-miles.qual.mjs, rules 1 to 6 and 9), recomputed here apart
// from that qual's own computation: from its consts (the counter's two
// bases and its later readings on Austin's clock, Tesla's measured weeks in
// every city and in Austin, the t table, the drift, no-data and page/deck
// constants, its months), the camera series of the saved tables, whose
// whole weeks' Cybercab means are the camera qual's CAMERA_WEEKS (both read
// them through quals/camera-table.mjs), the part of
// a month Tesla's page measured (quals/tesla-page-part.mjs), the
// monitor-aboard miles a month (quals/tesla-every-mode.mjs) and
// data/vmt.csv's Tesla rows of the month before the camera qual's MONTHS.
// Until 2026-12-04 this block recomputed the rule that qual then held, the
// cameras calibrated on Tesla's miles in every city (TESLA_WEEKS) and every
// unmeasured day estimated from them; until the tables entered
// data/snapshots on 2026-11-20, CAMERA_WEEKS was a literal that constOf
// evaluated.
const thousand = x => Math.round(x / 1000) * 1000;
const counterRule = (() => {
  const bases = constOf(CAMERA, "COUNTER"), allCities = constOf(CAMERA, "TESLA_WEEKS"), austinWeeks = constOf(CAMERA, "AUSTIN_WEEKS");
  const t = constOf(CAMERA, "T975"), noData = constOf(CAMERA, "NO_DATA"), gap = constOf(CAMERA, "PAGE_DECK_GAP");
  const projectedMonth = bases.to.day.slice(0, 7);
  const months = constOf(CAMERA, "MONTHS").filter(month => month < projectedMonth);
  const rates = Object.fromEntries(Object.entries(CAMERA_SERIES.weeks).map(([monday, w]) => [monday, w.mean]));
  const sum = xs => xs.reduce((a, b) => a + b, 0);
  // Rule 2's calibration: Tesla's weekly Austin miles over the week's mean
  // camera rate, in the weeks both series cover.
  const cal = Object.keys(austinWeeks).sort(), n = cal.length;
  cal.forEach(w => assert.ok(w in rates, `the camera series (the saved tables through ${CAMERA_SERIES.newest}) has no whole week of ${w}, a week Tesla's page measured (${CAMERA} AUSTIN_WEEKS)`));
  const ratios = cal.map(w => austinWeeks[w] / rates[w]);
  const mean = sum(ratios.map(r => Math.log(r))) / n;
  const s = Math.sqrt(sum(ratios.map(r => (Math.log(r) - mean) ** 2)) / (n - 1));
  const K = Math.exp(mean), term = t[n - 1] * s * Math.sqrt(1 + 1 / n);
  const middle = sum(cal.flatMap(w => [0, 1, 2, 3, 4, 5, 6].map(i => Date.parse(w) + (i + 0.5) * DAY))) / (7 * n);
  const halfWidth = day => Math.hypot(term, constOf(CAMERA, "Z975") * constOf(CAMERA, "DRIFT") *
    Math.sqrt(Math.abs(Date.parse(day) + DAY / 2 - middle) / DAY / constOf(CAMERA, "MONTH_DAYS")));
  // Rule 1's span: each day after the first base's through the second
  // base's, the last counted for its share. Rule 2's Austin miles on each,
  // with rule 5's low and high factors; a day after the table's last whole
  // week (held) takes that week's rate and the no-data factors.
  const lastWeek = Object.keys(rates).sort().at(-1), tableThrough = iso(Date.parse(lastWeek) + 6 * DAY);
  const mondayOf = day => iso(Date.parse(day) - (new Date(Date.parse(day)).getUTCDay() + 6) % 7 * DAY);
  const span = [];
  for (let d = Date.parse(bases.from.day) + DAY; d <= Date.parse(bases.to.day); d += DAY) {
    const day = iso(d), held = day > tableThrough, week = held ? lastWeek : mondayOf(day);
    assert.ok(week in rates, `the camera series (the saved tables through ${CAMERA_SERIES.newest}) has no whole week of ${week} for ${day}, a day of the counter's span (${CAMERA} COUNTER) at or before the table's last whole week`);
    const [lo, hi] = held ? noData : [Math.exp(-halfWidth(day)), Math.exp(halfWidth(day))];
    const share = day === bases.to.day ? bases.to.share : 1;
    span.push({ day, share, held, lo, hi, austin: K * rates[week] / 7 * share });
  }
  // Rule 3: the other cities' pace rises in a straight line from their last
  // measured week's average to the end value that makes their days, with
  // Austin's, sum to a total; a day's miles are the pace at the middle of
  // its counted part times that part. Austin's days at factor(day) times
  // their central miles.
  const othersStart = (allCities[cal.at(-1)] - austinWeeks[cal.at(-1)]) / 7;
  const length = sum(span.map(d => d.share)), counted = bases.to.miles - bases.from.miles;
  const splitOf = (total, factor) => {
    const austin = span.map(d => d.austin * factor(d));
    const rise = 2 * (total - sum(austin) - othersStart * length) / length ** 2;
    let x = 0;
    const days = span.map((d, i) => {
      const others = (othersStart + rise * (x + d.share / 2)) * d.share;
      x += d.share;
      return { day: d.day, austin: austin[i], others };
    });
    const othersEnd = othersStart + rise * length;
    return { days, rise, austin: sum(austin), others: sum(days.map(d => d.others)), othersEnd, endPace: austin.at(-1) / span.at(-1).share + othersEnd };
  };
  const central = splitOf(counted, () => 1), austinLow = splitOf(counted, d => d.lo), austinHigh = splitOf(counted, d => d.hi);
  // Rule 4: a month's miles under a split, the part Tesla's page measured
  // (none in a month it has no entry for) plus its days' miles.
  const monthOf = (split, month) => (month in TESLA_PAGE_PART ? TESLA_PAGE_PART[month].miles : 0) +
    sum(split.days.filter(d => d.day.slice(0, 7) === month).map(d => d.austin + d.others));
  // Rule 5: a month's lowest and highest split, and its range with the
  // page/deck gap in quadrature.
  const rangeOf = month => {
    const [c, a, b] = [central, austinLow, austinHigh].map(split => monthOf(split, month));
    const splitLo = Math.min(c, a, b), splitHi = Math.max(c, a, b);
    return { c, splitLo, splitHi, lo: c * Math.exp(-Math.hypot(Math.log(c / splitLo), gap)), hi: c * Math.exp(Math.hypot(Math.log(splitHi / c), gap)) };
  };
  // Rule 6: the monitor-aboard miles of the rows through the counter's date
  // (the every-mode line's cumulative less the no-monitor line's in the month
  // before MONTHS, then MONITOR_ABOARD a month by its days), and the split of
  // the counter's miles less them, Austin as in the central split.
  const monthBefore = iso(Date.parse(`${months[0]}-01`) - DAY).slice(0, 7);
  let aboard = row("tesla", monthBefore).cume - row("teslanomonitor", monthBefore).cume;
  for (let d = Date.parse(`${months[0]}-01`); d <= Date.parse(bases.to.day); d += DAY)
    aboard += constOf(EVERY_MODE, "MONITOR_ABOARD") / daysIn(iso(d).slice(0, 7)) * (iso(d) === bases.to.day ? bases.to.share : 1);
  const other = splitOf(counted - aboard, () => 1);
  // Rule 9: Tesla's later readings of the counter, on Austin's clock (UTC
  // less Central Standard Time's offset, in ms as this block's days), the
  // newest giving the miles since the second base (read) and, for the days
  // from it to the end of the projected month (rest), the pace it states.
  const cst = constOf(CAMERA, "CST");
  const readings = constOf(CAMERA, "READINGS").map(r => ({ ...r, at: Date.parse(r.hour) - cst.offsetMs, pace: r.perMs * DAY }));
  const last = readings.at(-1);
  const rest = (Date.parse(`${projectedMonth}-01`) + daysIn(projectedMonth) * DAY - last.at) / DAY;
  return { bases, months, projectedMonth, cal, n, K, within: Math.max(...ratios.map(r => Math.abs(r / K - 1))), term, middle, halfWidth,
    span, firstDay: span[0].day, lastCovered: [span.at(-1).day, tableThrough].sort()[0],
    othersStart, counted, central, austinLow, austinHigh, monthOf, rangeOf, aboard, other,
    readings, last, read: last.miles - bases.to.miles, rest };
})();
// Zoox's December 2025 Las Vegas rate: the path's two binding statements put
// December's miles at the 1.25M floor less the 1M crossing at Nov 30.
const zooxRate = () => (constOf(ZOOX, "S0")[0] - constOf(ZOOX, "CROSS") -
  constOf(ZOOX, "CA_DMV")["2025-11"] * constOf(ZOOX, "CPUC_DEC_2025") / constOf(ZOOX, "CPUC_NOV_2025")) / 31;
const sigmaOf = h => constOf(ZOOX, "sigmaOf")(h);

// --- The Python builders, in one python3 run -------------------------------
const PY_EXPRS = {
  offset: "list(waymo_vmt.OFFSET)",
  knots: "{k[0]: list(k[1:]) for k in waymo_vmt.KNOTS}",
  floors: "[list(f) for f in waymo_vmt.FLOORS]",
  alloc: "waymo_vmt.ALLOC",
  longWidth: "waymo_vmt.LONG_INTERVAL_WIDTH",
  calibratedMonths: "waymo_vmt.CALIBRATED_MONTHS",
  ln2: "math.log(2)",
  // The premise that a month's five-day reports are all in by the release
  // after its first, measured on the saved releases (late_five_day() below):
  // {month: the in-scope five-day-track incidents whose first filing its
  // second release lacks}.
  lateFiveDay: "late_five_day()",
  arrivals: "slurp.MONTHLY_ARRIVAL_OBSERVATIONS",
  lags: "slurp.MONTHLY_ARRIVAL_LAG",
  preprintList: "slurp.PREPRINT_LIST",
  preprintOperator: "slurp.PREPRINT_OPERATOR_TYPE",
  preprintType: "slurp.PREPRINT_REPORT_TYPE",
  preprintVersion: "slurp.PREPRINT_REPORT_VERSION",
  listAbsent: "list(slurp.LIST_ABSENT_COLUMNS)",
  listCounts: "list_counts()",
  operatorOverrides: "sorted(slurp.OPERATOR_TYPE_OVERRIDE)",
  operatorScope: "{k: sorted(v) for k, v in slurp.PUBLIC_SERVICE_OPERATOR_TYPES.items()}",
  teleop: "sorted(slurp.TELEOP_DRIVEN_REPORTS)",
  teleopOnList: "len(set(slurp.TELEOP_DRIVEN_REPORTS) & slurp.TESLA_NO_MONITOR_REPORTS)",
  additions: "len(slurp.TESLA_NO_MONITOR_ADDITIONS)",
  remoteKept: "len(slurp.REMOTE_LANGUAGE_ADS_DRIVEN)",
  manualKept: "len(slurp.SAFETY_DRIVER_LANGUAGE_ADS_DRIVEN)",
  misfiled: "len(slurp.MISFILED_ADS_REPORTS)",
  hubThrough: 'slurp.WAYMO_HUB["through"]',
  splits: "len(slurp.SPLIT_SAME_INCIDENT_REPORTS)",
  superseded: "len(slurp.SUPERSEDED_REPORTS)",
  contactAgreement: "slurp.CONTACT_AREA_MIN_AGREEMENT",
  raters: "[faultrate.RATERS, faultrate.MODEL, faultrate.EFFORT]",
  monthlyFirstAirbags: "monthly_first_airbags()",
  // The vehicles counted in Waymo's January 2025 San Francisco fatal crash
  // (its narrative's count), and each Roadway Type's class.
  fatalCrashVehicles: 'slurp.VEHICLES_INVOLVED["30270-9724"][0]',
  roadwayClass: "slurp.ROADWAY_CLASS",
  // Whether a filed belt field means a passenger was aboard.
  paxClass: "slurp.PAX_CLASS",
  // Tesla's own-fleet reports in NHTSA's driver-assistance file, the
  // fatality alleged in Austin in July 2026 in its OTHER file (own_fleet(),
  // other_fatal() below); the reports whose stored severity a review made a
  // serious one; the reports whose severity police gave (their words and
  // where they were read), how many were searched for such words, and the
  // severities stored for all those filed Unknown.
  ownFleet: "own_fleet()",
  otherFatal: "other_fatal()",
  madeSerious: 'sorted(r for r, (_, stored) in slurp.SEVERITY_OVERRIDE.items() if stored.startswith("Serious"))',
  policeSaid: "slurp.POLICE_SEVERITY",
  policeSearched: "len(slurp.POLICE_SEVERITY) + len(slurp.POLICE_SILENT)",
  unknownStored: '[stored for filed, stored in slurp.SEVERITY_OVERRIDE.values() if filed == "Unknown"]',
};
const PY = String.raw`
import ast, csv, importlib.util, json, math, re, sys
def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
slurp = load("slurp", "data/slurp.py")
faultrate = load("faultrate", "data/faultrate.py")
waymo_vmt = load("waymo_vmt", "data/waymo_vmt.py")
MODULES = {"data/slurp.py": slurp, "data/faultrate.py": faultrate, "data/waymo_vmt.py": waymo_vmt}
def monthly_first_airbags():
    # In-scope airbag incidents whose crash's first filing is a Monthly
    # report (an incident's track is its first filing's Report Type,
    # REPORT_TRACK; a re-filing takes the report it replaced).
    rows = [r for r in slurp.newest_report_rows() if r["Report Type"].strip() != slurp.PREPRINT_REPORT_TYPE]
    filed = slurp.filed_incident_rows(rows)
    first = {r["Report ID"]: r["Report Type"].strip() for r in filed if int(r["Report Version"]) == 1}
    replaced = {new: old for old, new in slurp.SUPERSEDED_REPORTS.items()}
    text = open("data/incidents.js").read()
    start = text.index("/* INCIDENT_DATA_START */") + len("/* INCIDENT_DATA_START */")
    records = {r["reportId"]: r for r in json.loads(text[start:text.index("/* INCIDENT_DATA_END */")])}
    ids = [r["Report ID"] for r in slurp.public_service_incidents(filed).values()]
    return sorted(rid for rid in ids if rid in records and records[rid]["airbagAny"]
                  and slurp.REPORT_TRACK.get(first.get(replaced.get(rid, rid))) == "monthly")
def tesla_filings(prefix):
    # The latest filing of each Tesla report in the newest saved copy of one
    # of NHTSA's other files.
    with open(slurp.latest_snapshot_path(prefix), newline="", encoding="utf-8-sig") as f:
        rows = [r for r in csv.DictReader(f) if r["Report ID"].strip()]
    return [r for r in slurp.latest_filings(rows).values() if r["Reporting Entity"].strip() == "Tesla, Inc."]
def own_fleet():
    # Reports with a commercial or test driver aboard, in the ADAS file.
    return [{"id": r["Report ID"], "month": slurp.nhtsa_month_to_iso(r["Incident Date"].strip()),
             "city": f'{r["City"].strip()}, {r["State"].strip()}',
             "severity": r["Highest Injury Severity Alleged"].strip(),
             "airbag": "Yes" in r["Any Air Bags Deployed?"]}
            for r in tesla_filings("nhtsa-adas") if r["Driver / Operator Type"].strip() == "In-Vehicle (Commercial / Test)"]
def other_fatal():
    # Reports alleging a death in Austin in July 2026, in the OTHER file, and
    # their operator types.
    return [[r["Report ID"], r["Driver / Operator Type"].strip()] for r in tesla_filings("nhtsa-other")
            if r["City"].strip() == "Austin" and r["Incident Date"].strip() == "JUL-2026"
            and r["Highest Injury Severity Alleged"].strip().startswith("Fatal")]
def late_five_day():
    # For each incident month whose second release data/snapshots holds (the
    # last saved copy of NHTSA's current ADS file whose newest incident month
    # is the month after it) and is not the newest release (a month at its
    # second release has had no later one to grow in): the in-scope
    # five-day-track incidents of that month in the newest saved file whose
    # crash's first filing that second release lacks. An incident's track is
    # its first filing's Report Type (REPORT_TRACK), a re-filing taking the
    # report it replaced (SUPERSEDED_REPORTS), as in monthly_first_airbags().
    paths = [*slurp.LEGACY_SNAPSHOT_PATHS["nhtsa-current"], *sorted(slurp.SNAPSHOT_DIR.glob("nhtsa-current-*.csv"))]
    releases = {}
    for path in paths:
        with open(path, newline="", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        releases[max(slurp.nhtsa_month_to_iso(r["Incident Date"].strip()) for r in rows if r["Incident Date"].strip())] = rows
    newest = slurp.filed_incident_rows(releases[max(releases)])
    first = {r["Report ID"]: r["Report Type"].strip() for r in newest if int(r["Report Version"]) == 1}
    replaced = {new: old for old, new in slurp.SUPERSEDED_REPORTS.items()}
    late = {}
    for month in sorted(releases):
        second = slurp.month_shift(month, 1)
        if second not in releases or second == max(releases):
            continue
        held = {r["Report ID"] for r in releases[second]}
        late[month] = sorted(r["Report ID"] for r in slurp.public_service_incidents(newest).values()
                             if slurp.nhtsa_month_to_iso(r["Incident Date"].strip()) == month
                             and slurp.REPORT_TRACK.get(first.get(replaced.get(r["Report ID"], r["Report ID"]))) == "five_day"
                             and replaced.get(r["Report ID"], r["Report ID"]) not in held)
    return late
def list_counts():
    # The company list's rows (its newest snapshot, list_rows()) and its
    # preprints, the rows whose Report ID none of NHTSA's newest rows holds
    # (preprint_rows()).
    return [len(slurp.list_rows(slurp.latest_list_path())), len(slurp.preprint_rows(slurp.newest_snapshot_rows()))]
request = json.load(sys.stdin)
env = {"slurp": slurp, "faultrate": faultrate, "waymo_vmt": waymo_vmt, "math": math, "monthly_first_airbags": monthly_first_airbags,
       "list_counts": list_counts, "late_five_day": late_five_day, "own_fleet": own_fleet, "other_fatal": other_fatal}
upper = {}
for path in MODULES:
    names = []
    for node in ast.parse(open(path).read()).body:
        targets = node.targets if isinstance(node, ast.Assign) else [node.target] if isinstance(node, ast.AnnAssign) else []
        for target in targets:
            for name in ([target] if isinstance(target, ast.Name) else target.elts if isinstance(target, ast.Tuple) else []):
                if isinstance(name, ast.Name) and re.fullmatch(r"[A-Z][A-Z0-9_]*", name.id):
                    names.append(name.id)
    upper[path] = names
out = {"values": {key: eval(expr, env) for key, expr in request["values"].items()},
       "attrs": {path: {n: hasattr(MODULES[path], n) for n in names} for path, names in request["attrs"].items()},
       "upper": upper}
json.dump(out, sys.stdout, default=lambda o: sorted(o) if isinstance(o, (set, frozenset)) else list(o))
`;
const wherePyNames = {};
for (const e of entries) for (const [file, names] of e.where) {
  if (file.endsWith(".py")) (wherePyNames[file] ??= []).push(...names.split(", ").filter(n => n !== ""));
}
const py = JSON.parse(execFileSync("python3", ["-c", PY], { input: JSON.stringify({ values: PY_EXPRS, attrs: wherePyNames }), encoding: "utf8", maxBuffer: 1 << 26 }));
const pv = key => py.values[key];

// --- The inventory: each entry's values and their sources -------------------
// py: value = f(the python expression's result, the entry's values); qual: value =
// f(the named consts of a qual, the entry's values); rel: check(value, the entry's
// values) gives a list of problems; doc: no machine source (DOC below).
const pyv = (key, f = x => x) => ({ kind: "py", expected: v => f(pv(key), v) });
const qual = (f) => ({ kind: "qual", expected: f });
const rel = check => ({ kind: "rel", check });
const doc = () => ({ kind: "doc" });
// The month the release of Waymo's hub the rows rest on runs through
// (data/slurp.py, WAYMO_HUB). An entry whose figures are read from that
// release's files gives it, so the next release turns the entry red until
// its figures are read again.
const atHub = rel(v => { const hub = pv("hubThrough"); return `${hub.slice(0, 4)}-${hub.slice(4)}` === v ? [] : [`data/slurp.py WAYMO_HUB is through ${hub}: read this entry's figures again from that release (data/README.md, Each NHTSA release, step 9)`]; });
const within = (got, want, tolerance) => Math.abs(got - want) <= tolerance * Math.abs(want);
const NO_MONITOR = () => constOf(FLOOR, "NO_MONITOR");
// A model qual's [low, high] multipliers that run pct% either way.
const evenBand = ([lo, hi], pct, name) => round(100 * (1 - lo), 9) === pct && round(100 * (hi - 1), 9) === pct ? [] : [`${WAYMO} ${name} is [${lo}, ${hi}], not ${pct}% either way`];
// Each paused place's share of Waymo's U.S. miles (quals/waymo-vmt-model
// .qual.mjs, TIMED_PAUSES), from the rows: the hub's Q3 miles there over its
// California counties', times California's filed Q3 miles at q2Ratio over the
// Q3 rows; and Denver's, its share of the newer metros' September reports
// times those metros' miles, the September row less California's and the
// three mature metros', over that row before its pauses.
const waymoPlaceShares = () => {
  const q2 = constOf(WAYMO, "q2Ratio"), places = constOf(WAYMO, "HUB_Q3_PLACES"), newer = constOf(WAYMO, "SEPTEMBER_NEWER"), sep = row("waymo", "2026-09").vmt;
  const usQ3 = span("waymo", "2026-07", "2026-09").reduce((s, r) => s + r.vmt, 0), tot = caCsv[0].indexOf("total");
  const mature = Object.entries(constOf(WAYMO, "HUB_Q3")).reduce((s, [k, q]) => { const shape = constOf(WAYMO, "SHAPE")[k]; return s + q * shape[2] / shape.reduce((a, b) => a + b, 0); }, 0);
  return { ...Object.fromEntries(Object.entries(places).map(([k, miles]) => [k, miles / constOf(WAYMO, "CA_HUB_Q3") * filedQ3() * q2 / usQ3])),
    denver: (sep - +caCsv.find(r => r[0] === "2026-09")[tot] * q2 - mature) * newer.denver / newer.reports / (sep + total(constOf(WAYMO, "PAUSES")["2026-09"])) };
};
// The line of miles a day that Waymo's year-end figures set from September
// 2026's pace (quals/waymo-vmt-model.qual.mjs, STATED), in closed form, apart
// from that qual's sum over the days: with n days from October 1 through the
// stated day, their middle lies 15 + n / 2 days after mid-September, and the
// last week's 15 + n - 3.5. A timed pause takes out its place's share of the
// days it lasted, at its middle.
const waymoRule = () => {
  const stated = constOf(WAYMO, "STATED"), pauses = constOf(WAYMO, "PAUSES"), anchors = valuesOf("waymo-hub-anchors");
  const start = (row("waymo", "2026-09").vmt + total(pauses["2026-09"])) / 30;
  const n = (Date.parse(stated.through) - Date.parse("2026-09-30")) / DAY;
  const judged = ["2026-10", "2026-11", "2026-12"].reduce((s, m) => s + total(pauses[m]), 0);
  const sep = constOf(WAYMO, "HUB").sep + anchors.sepE, at = { middle: 15 + n / 2, week: 15 + n - 3.5, last: 15 + n - 0.5 };
  const toWeek = weekly => (weekly / 7 - start) / at.week;
  const shares = waymoPlaceShares();
  const timed = constOf(WAYMO, "TIMED_PAUSES").map(p => ({ ...p, lost: shares[p.place] * p.hours / 24, at: (Date.parse(p.from) - Date.parse("2026-09-16")) / DAY + p.hours / 48 }));
  const days = n - timed.reduce((s, p) => s + p.lost, 0), elapsed = n * at.middle - timed.reduce((s, p) => s + p.lost * p.at, 0);
  const slope = Math.max((stated.lifetime[0] - sep + judged - days * start) / elapsed, toWeek(stated.weekly[0]));
  const pausedAt = place => timed.filter(p => p.place === place).reduce((s, p) => s + p.lost * (start + slope * p.at), 0);
  return { n, start, pausedAt, end: start + slope * at.last, week: 7 * (start + slope * at.week), since: days * start + slope * elapsed - judged,
    lo: stated.lifetime[0] - constOf(WAYMO, "HUB").sep - anchors.sepHi, hi: days * start + toWeek(stated.weekly[1]) * elapsed - judged };
};
// California's measured months rebuilt the same way, three at a time from
// their total and the pace of the month before them: ln(measured / rebuilt).
const caRebuilt = from => {
  const tot = caCsv[0].indexOf("total"), ca = caCsv.slice(1).map(r => ({ days: daysIn(r[0]), month: r[0], miles: +r[tot] }));
  return ca.flatMap((s, i) => {
    const next = ca.slice(i + 1, i + 4);
    if (s.month < from || next.length < 3) return [];
    let t = s.days / 2;
    const mids = next.map(m => { const mid = t + m.days / 2; t += m.days; return mid; });
    const pace = s.miles / s.days, sum = f => next.reduce((acc, m, j) => acc + f(m, j), 0);
    const rise = (sum(m => m.miles) - pace * sum(m => m.days)) / sum((m, j) => m.days * mids[j]);
    return next.map((m, j) => Math.log(m.miles / (m.days * (pace + rise * mids[j]))));
  });
};
// CPUC's filed California miles, deployment and pilot, of July to September
// 2026.
const filedQ3 = () => ["2026-07", "2026-08", "2026-09"].reduce((s, m) => s + +caCsv.find(r => r[0] === m)[caCsv[0].indexOf("total")], 0);
// The sum of a model qual's named parts (its PAUSES' month).
const total = parts => Object.values(parts).reduce((a, b) => a + b, 0);
// The month Tesla's robotaxis started in each city, by data/vmt.csv's
// rationales (tesla 2026-04, 2026-07 and 2026-11) and @robotaxi's posts.
const TESLA_CITY_START = { "Austin, TX": "2025-06", "Dallas, TX": "2026-04", "Houston, TX": "2026-04", "Miami, FL": "2026-07", "Orlando, FL": "2026-07",
  "Tampa, FL": "2026-07", "Fort Worth, TX": "2026-11", "San Antonio, TX": "2026-11" };
// Tesla's own-fleet reports in the driver-assistance file from a city after
// its robotaxis started there: the ones no filing rules out as a robotaxi
// trip.
const maybeRobotaxi = rows => rows.filter(r => r.month >= (TESLA_CITY_START[r.city] ?? "9999-12"));
// The flat Las Vegas rate, in miles a driving day from January 1 to August 5,
// 2026, that Zoox's three statements allow whatever the total on Dec 31,
// 2025 inside its own (quals/zoox-vmt-model.qual.mjs, S0, S1 and S2):
// California's miles and the January outage as that qual has them.
const zooxFlatRates = () => {
  const cpuc = constOf(ZOOX, "CPUC"), f = constOf(ZOOX, "DMV_FACTOR"), pause = constOf(ZOOX, "LV_PAUSE");
  const [s0, s1, s2] = ["S0", "S1", "S2"].map(n => constOf(ZOOX, n));
  const to = (last, day) => Object.keys(cpuc).filter(m => m <= last).sort().reduce((acc, m) => {
    const part = m === last ? day / daysIn(m) : 1;
    return { ca: acc.ca + f * cpuc[m] * part, days: acc.days + (daysIn(m) - (pause[m] ?? 0)) * part };
  }, { ca: 0, days: 0 });
  const mar = to("2026-03", 24), aug = to("2026-08", 5);
  const rate = (statement, start, span) => (statement - start - span.ca) / span.days;
  return [Math.max(rate(s1[0], s0[1], mar), rate(s2[0], s0[1], aug)), Math.min(rate(s1[1], s0[0], mar), rate(s2[1], s0[0], aug))];
};
const INVENTORY = {
  // Tesla's one spoken total of the Austin fleet's miles, on its Q3-2025
  // call, against the chart's rows interpolated to that day, to the
  // thousand.
  "tesla-deck-reading": {
    callDay: doc(), spoken: doc(),
    chart: rel((v, all) => {
      const month = all.callDay.slice(0, 7), r = row("tesla", month), got = before(r).cume + r.vmt * +all.callDay.slice(8) / daysIn(month);
      return thousand(got) === v ? [] : [`the rows interpolated to the end of ${all.callDay} give ${got}`];
    }),
  },
  "tesla-deck-ranges": {
    cumLo: rel(v => span("tesla", "2025-09", "2026-06").filter(r => r.kmin !== Math.round(v * r.cume)).map(r => `tesla ${r.month}: kyoom_min ${r.kmin}, not round(${v} x ${r.cume})`)),
    cumHi: rel(v => span("tesla", "2025-09", "2026-06").filter(r => r.kmax !== Math.round(v * r.cume)).map(r => `tesla ${r.month}: kyoom_max ${r.kmax}, not round(${v} x ${r.cume})`)),
    monLo: rel(v => span("tesla", "2025-09", "2026-06").filter(r => r.vmin !== Math.round(Math.max(v * r.vmt, r.kmin - before(r).kmax))).map(r => `tesla ${r.month}: vmt_min ${r.vmin}, not round(max(${v} x ${r.vmt}, ${r.kmin} - ${before(r).kmax}))`)),
    monHi: rel(v => span("tesla", "2025-09", "2026-06").filter(r => r.vmax !== Math.round(Math.min(v * r.vmt, r.kmax - before(r).kmin))).map(r => `tesla ${r.month}: vmt_max ${r.vmax}, not round(min(${v} x ${r.vmt}, ${r.kmax} - ${before(r).kmin}))`)),
  },
  "tesla-launch-months": {
    augLo: qual(() => Math.min(...constOf(PROVENANCE, "DECK_READINGS")["2025-08"])),
    augHi: qual(() => Math.max(...constOf(PROVENANCE, "DECK_READINGS")["2025-08"])),
  },
  "tesla-bay-area": {},
  "tesla-drivers-seat": {},
  "tesla-no-monitor-scope": { allModesFrom: qual(() => nextMonth(constOf(PROVENANCE, "PINS").at(-1)[0])) },
  "tesla-no-monitor-band": {
    pct: rel(v => Object.entries(NO_MONITOR()).flatMap(([month, [page, deck]]) => {
      const r = row("teslanomonitor", month), f = 1 + v / 100;
      const want = [page, Math.max(Math.floor(Math.min(page, deck) / f), Math.floor(page / 2)), Math.ceil(Math.max(page, deck) * f)];
      return same([r.vmt, r.vmin, r.vmax], want) ? [] : [`teslanomonitor ${month}: vmt, vmt_min, vmt_max ${[r.vmt, r.vmin, r.vmax]}, the page and deck readings ${page} and ${deck} give ${want}`];
    })),
  },
  // The every-mode rule's two figures, read from the module both Tesla model
  // quals share (since 2026-11-23, when the floor joined the top in the
  // quadrature rule; until then MONITOR_ABOARD was the camera qual's, and
  // July-September's tops were checked against the higher no-monitor reading
  // times the cap, which the rule gave within 1.2%).
  "tesla-monitor-aboard": {
    held: rel(v => [
      ...(constOf(EVERY_MODE, "MONITOR_ABOARD") === v ? [] : [`${EVERY_MODE} MONITOR_ABOARD is ${constOf(EVERY_MODE, "MONITOR_ABOARD")}`]),
      ...span("tesla", "2026-07", "2026-09").filter(r => r.vmt !== Math.round((row("teslanomonitor", r.month).vmt + v) / 1000) * 1000).map(r => `tesla ${r.month}: vmt ${r.vmt}, not the no-monitor ${row("teslanomonitor", r.month).vmt} + ${v} to 1,000`),
      ...span("tesla", "2026-10", "2026-11").filter(r => r.vmt - row("teslanomonitor", r.month).vmt !== v).map(r => `tesla ${r.month}: vmt ${r.vmt}, not the no-monitor ${row("teslanomonitor", r.month).vmt} + ${v}`),
    ]),
    shareTop: rel(v => {
      const deck = row("tesla", "2026-06").vmt, page = row("teslanomonitor", "2026-06").vmt;
      return [
        ...(constOf(EVERY_MODE, "MONITOR_ABOARD_CAP") === v ? [] : [`${EVERY_MODE} MONITOR_ABOARD_CAP is ${constOf(EVERY_MODE, "MONITOR_ABOARD_CAP")}`]),
        ...(round(deck / page, 2) === v ? [] : [`June 2026's all-modes miles over its no-monitor miles, ${deck} / ${page}, are ${deck / page}, not ${v} to two decimals`]),
      ];
    }),
  },
  // Tesla's counter (the camera qual's COUNTER): the day through which
  // Tesla's page had measured, which is the day its first base stands at the
  // end of, and the two bases.
  "tesla-counter": {
    pageThrough: rel(v => [
      ...(counterRule.bases.from.day === v ? [] : [`${CAMERA} COUNTER's first base stands at the end of ${counterRule.bases.from.day}`]),
      ...(Object.values(TESLA_PAGE_PART).some(part => part.through === v) ? [] : [`quals/tesla-page-part.mjs holds no month measured through ${v}: ${JSON.stringify(TESLA_PAGE_PART)}`]),
    ]),
    readOn: doc(),
    from: qual(() => counterRule.bases.from.miles),
    to: qual(() => counterRule.bases.to.miles),
    toDay: qual(() => counterRule.bases.to.day),
    // The second base's hour on Austin's clock: the share of its day counted.
    toHour: qual(() => round(24 * counterRule.bases.to.share, 9)),
  },
  // What the counter's second base counts, the one entry on that question:
  // the span between the bases (its first day, the second base's day), the
  // second base and the rise between the two; under the other reading, the
  // monitor-aboard miles of the rows through the second base's day and the
  // rise less them, each to the mile; the every-mode total the rows gave on
  // that day under the rule this replaced (no file holds it now: DOC) and
  // how far under the base it lies, in percent to a decimal; and the months
  // the camera qual recomputes, whose miles under the two readings the text
  // reads from the rows (CLAIMS).
  "tesla-counter-scope": {
    from: qual(() => counterRule.firstDay),
    to: qual(() => counterRule.bases.to.day),
    base: qual(() => counterRule.bases.to.miles),
    counted: qual(() => counterRule.counted),
    aboard: qual(() => Math.round(counterRule.aboard)),
    left: qual(() => Math.round(counterRule.counted - counterRule.aboard)),
    oldTotal: doc(),
    pct: rel((v, all) => round(100 * (counterRule.bases.to.miles / all.oldTotal - 1), 1) === v ? [] : [`the counter's second base ${counterRule.bases.to.miles} is ${100 * (counterRule.bases.to.miles / all.oldTotal - 1)}% above ${all.oldTotal}`]),
    months: qual(() => counterRule.months),
    // Those months' miles under the other reading, to the thousand, and the
    // allowance the floors take under them (the camera qual's rule 6).
    otherMiles: qual(() => counterRule.months.map(m => thousand(counterRule.monthOf(counterRule.other, m)))),
    gap: qual(() => constOf(CAMERA, "PAGE_DECK_GAP")),
  },
  // The central split of the counter's miles: Austin's and the other cities'
  // totals and the split's pace at the counter's date, each to the thousand;
  // the other cities' pace at its two ends; the pace the counter runs at, and
  // the range of it the camera qual holds the split's pace to.
  "tesla-counter-split": {
    austin: qual(() => thousand(counterRule.central.austin)),
    others: qual(() => thousand(counterRule.central.others)),
    start: qual(() => Math.round(counterRule.othersStart)),
    end: qual(() => Math.round(counterRule.central.othersEnd)),
    endPace: qual(() => thousand(counterRule.central.endPace)),
    pace: qual(() => counterRule.bases.to.pace),
    paceLo: qual(() => constOf(CAMERA, "PACE_RANGE")[0]),
    paceHi: qual(() => constOf(CAMERA, "PACE_RANGE")[1]),
  },
  "tesla-camera-ratio": {
    K: qual(() => Math.round(counterRule.K)),
    n: qual(() => counterRule.n),
    calFrom: qual(() => counterRule.cal[0]),
    calTo: qual(() => iso(Date.parse(counterRule.cal.at(-1)) + 6 * DAY)),
    // Each calibration week's ratio lies within this many percent of their
    // geometric mean (the largest distance, rounded up).
    within: qual(() => Math.ceil(100 * counterRule.within)),
  },
  "tesla-camera-calibration": {
    lo: qual(() => round(Math.exp(-counterRule.term), 2)),
    hi: qual(() => round(Math.exp(counterRule.term), 2)),
    n: qual(() => counterRule.n),
  },
  "tesla-camera-drift": {
    z: qual(() => constOf(CAMERA, "Z975")),
    drift: rel(v => [
      ...(constOf(CAMERA, "DRIFT") === v ? [] : [`${CAMERA} DRIFT is ${constOf(CAMERA, "DRIFT")}`]),
      ...(within(Math.sqrt(sigmaOf(1) ** 2 - sigmaOf(0) ** 2), v, 1e-9) ? [] : [`Zoox's sigma's drift term is ${Math.sqrt(sigmaOf(1) ** 2 - sigmaOf(0) ** 2)}`]),
    ]),
    mid: rel(v => counterRule.middle % DAY === 0 && iso(counterRule.middle) === v ? [] : [`the calibration weeks' middle is ${new Date(counterRule.middle).toISOString()}, not the start of ${v}`]),
    // The first day of the counter's span and its last day in a whole week
    // of the newest camera table, each with its factors.
    fDay: qual(() => counterRule.firstDay),
    lDay: qual(() => counterRule.lastCovered),
    fLo: qual(() => round(Math.exp(-counterRule.halfWidth(counterRule.firstDay)), 2)),
    fHi: qual(() => round(Math.exp(counterRule.halfWidth(counterRule.firstDay)), 2)),
    lLo: qual(() => round(Math.exp(-counterRule.halfWidth(counterRule.lastCovered)), 2)),
    lHi: qual(() => round(Math.exp(counterRule.halfWidth(counterRule.lastCovered)), 2)),
    noLo: qual(() => constOf(CAMERA, "NO_DATA")[0]),
    noHi: qual(() => constOf(CAMERA, "NO_DATA")[1]),
  },
  // December's split miles through the second base, that base's day and
  // pace, the newest reading's miles, its rise over the second base, its
  // day and hour on Austin's clock, the days and hours left in the month,
  // the pace it states, and the projected days' factor.
  "tesla-counter-projection": {
    covered: qual(() => Math.round(counterRule.monthOf(counterRule.central, counterRule.projectedMonth))),
    baseDay: qual(() => counterRule.bases.to.day),
    basePace: qual(() => counterRule.bases.to.pace),
    readMiles: qual(() => Math.round(counterRule.last.miles)),
    read: qual(() => Math.round(counterRule.read)),
    readDay: qual(() => iso(counterRule.last.at)),
    readHour: qual(() => new Date(counterRule.last.at).getUTCHours()),
    restDays: qual(() => Math.floor(counterRule.rest)),
    restHours: qual(() => Math.round(counterRule.rest % 1 * 24)),
    pace: qual(() => counterRule.last.pace),
    factor: qual(() => constOf(CAMERA, "PACE_FACTOR")),
  },
  "tesla-oct-nov-ranges": {
    gap: rel(v => {
      const gaps = Object.entries(NO_MONITOR()).filter(([m]) => m >= "2026-04").map(([, [page, deck]]) => Math.log(deck / page));
      const rms = Math.sqrt(gaps.reduce((a, g) => a + g * g, 0) / gaps.length);
      return [
        ...(constOf(CAMERA, "PAGE_DECK_GAP") === v ? [] : [`${CAMERA} PAGE_DECK_GAP is ${constOf(CAMERA, "PAGE_DECK_GAP")}`]),
        ...(round(1.96 * rms, 3) === v ? [] : [`1.96 x the RMS of ln(deck/page) over April-September 2026 is ${1.96 * rms}`]),
      ];
    }),
    // Each month the camera qual recomputes: the lowest and the highest of
    // its three splits (central, Austin's days at their low edges, at their
    // high edges), to the thousand, before the gap widens them.
    months: qual(() => Object.fromEntries(counterRule.months.map(m => [m, [thousand(counterRule.rangeOf(m).splitLo), thousand(counterRule.rangeOf(m).splitHi)]]))),
  },
  "waymo-definition": {
    oldFrom: rel(v => { const old = caSources.filter(s => s.program === "pilot" && s.field !== "TotalVMTZEV").flatMap(s => s.months).sort(); return old[0] === v ? [] : [`the first month of CPUC's older pilot figures is ${old[0]}`]; }),
    oldTo: rel(v => { const old = caSources.filter(s => s.program === "pilot" && s.field !== "TotalVMTZEV").flatMap(s => s.months).sort(); return old.at(-1) === v ? [] : [`the last month of CPUC's older pilot figures is ${old.at(-1)}`]; }),
    // CPUC's deployment miles start then: the first month its deployment
    // field (TotalVMTZEV) is read, and data/waymo-ca.csv's deployment column
    // is 0 before it and above 0 from it.
    depFrom: rel(v => {
      const first = caSources.filter(s => s.program === "deployment").flatMap(s => s.months).sort()[0];
      const dep = caCsv[0].indexOf("deployment");
      const wrong = caCsv.slice(1).filter(r => (r[0] < v) !== (+r[dep] === 0)).map(r => r[0]);
      return [...(first === v ? [] : [`the first month of CPUC's deployment figures is ${first}`]),
        ...(wrong.length === 0 ? [] : [`data/waymo-ca.csv's deployment column is 0 exactly before ${v}, not in ${wrong.join(", ")}`])];
    }),
  },
  "waymo-hub-anchors": {
    eBest: rel((v, all) => { const [c, lo] = pv("knots")["2026-06"]; return Math.abs((c - lo) - (v - all.eLo)) <= 10000 ? [] : [`the June 2026 knot's central sits ${c - lo} above its low edge, E's best ${v - all.eLo} above its low`]; }),
    eLo: rel((v, all) => { const [, lo, hi] = pv("knots")["2026-06"]; return hi - lo === all.eHi - v ? [] : [`the June 2026 knot's range is ${hi - lo} wide, E's ${all.eHi - v}`]; }),
    eHi: rel((v, all) => { const [, lo, hi] = pv("knots")["2026-06"]; return hi - lo === v - all.eLo ? [] : [`the June 2026 knot's range is ${hi - lo} wide, E's ${v - all.eLo}`]; }),
    // September 2026's knot (since 2026-12-17): the hub's total through
    // September plus E, less the pre-series offset, as data/vmt.csv's row.
    sepE: rel(v => { const r = row("waymo", "2026-09"), want = constOf(WAYMO, "HUB").sep + v - constOf(WAYMO, "OFFSET").central; return Math.abs(r.cume - want) <= 1000 ? [] : [`September 2026's cumulative is ${r.cume}, the hub's total plus E less the offset ${want}`]; }),
    sepLo: rel(v => { const r = row("waymo", "2026-09"), want = constOf(WAYMO, "HUB").sep + v - constOf(WAYMO, "OFFSET").hi; return r.kmin === want ? [] : [`September 2026's kyoom_min is ${r.kmin}, the knot's ${want}`]; }),
    sepHi: rel(v => { const r = row("waymo", "2026-09"), want = constOf(WAYMO, "HUB").sep + v - constOf(WAYMO, "OFFSET").lo; return r.kmax === want ? [] : [`September 2026's kyoom_max is ${r.kmax}, the knot's ${want}`]; }),
    decAtlanta: doc(), decE: doc(),
  },
  "waymo-e-size": {
    lifetime: qual(() => constOf(WAYMO, "SIX_LIFETIME")),
    reports: rel(v => { const n = Object.values(constOf(WAYMO, "REPORTS").six).reduce((a, b) => a + b, 0); return n === v ? [] : [`REPORTS holds ${n} reports of the six metros`]; }),
    q1: rel(v => constOf(WAYMO, "REPORTS").six["2026-Q1"] === v ? [] : [`REPORTS holds ${constOf(WAYMO, "REPORTS").six["2026-Q1"]} for 2026-Q1`]),
    h1: rel(v => { const r = constOf(WAYMO, "REPORTS").six; return r["2026-Q1"] + r["2026-Q2"] === v ? [] : [`REPORTS holds ${r["2026-Q1"] + r["2026-Q2"]} through 2026-Q2`]; }),
    rate: rel((v, all) => round(all.reports / all.lifetime * 1e6, 2) === v ? [] : [`${all.reports} reports over ${all.lifetime} miles is ${all.reports / all.lifetime * 1e6} per million`]),
  },
  "waymo-pre-series": { c: pyv("offset", x => x[0]), lo: pyv("offset", x => x[1]), hi: pyv("offset", x => x[2]) },
  "waymo-early-figures": {
    o714: pyv("knots", k => k["2023-10"][2]),
    floor: rel((v, all) => pv("floors").some(([m, f]) => m === all.floorMonth && f === v) ? [] : [`data/waymo_vmt.py FLOORS has no (${all.floorMonth}, ${v})`]),
    floorMonth: rel((v, all) => pv("floors").some(([m, f]) => m === v && f === all.floor) ? [] : [`data/waymo_vmt.py FLOORS has no (${v}, ${all.floor})`]),
    jLo: rel(v => { const k = pv("knots"); const want = Math.floor(1000000 + 10 * v * (1000000 - k["2022-12"][2]) / 21); return k["2023-01"][1] === want ? [] : [`January 2023's low knot ${k["2023-01"][1]}, the rule at ${v} gives ${want}`]; }),
    jHi: rel(v => { const k = pv("knots"); const want = Math.ceil(1002600 + 10 * v * (1002600 - k["2022-12"][1]) / 21); return k["2023-01"][2] === want ? [] : [`January 2023's high knot ${k["2023-01"][2]}, the rule at ${v} gives ${want}`]; }),
  },
  "waymo-allocation": {
    alloc: pyv("alloc"),
    caFrom: rel(v => caCsv[1][0] === v ? [] : [`data/waymo-ca.csv starts at ${caCsv[1][0]}`]),
  },
  "waymo-california-ratio": {
    q2: qual(() => round(constOf(WAYMO, "q2Ratio"), 4)), q1: doc(), ca: rel(v => evenBand(constOf(WAYMO, "CA_BAND"), v, "CA_BAND")),
    // The hub's four California counties' Q3 2026 miles over CPUC's filed Q3.
    filed: rel(v => Math.round(filedQ3()) === v ? [] : [`CPUC's filed Q3 2026 miles are ${filedQ3()}`]),
    rows: rel(v => Math.round(filedQ3() * constOf(WAYMO, "q2Ratio")) === v ? [] : [`CPUC's filed Q3 2026 miles times q2Ratio are ${filedQ3() * constOf(WAYMO, "q2Ratio")}`]),
    hub: rel(v => Math.round(constOf(WAYMO, "CA_HUB_Q3")) === v ? [] : [`CA_HUB_Q3 is ${constOf(WAYMO, "CA_HUB_Q3")}`]),
    q3: rel(v => { const tot = caCsv[0].indexOf("total"); const filed = ["2026-07", "2026-08", "2026-09"].reduce((s, m) => s + +caCsv.find(r => r[0] === m)[tot], 0); const r = constOf(WAYMO, "CA_HUB_Q3") / filed; return round(r, 4) === v ? [] : [`CA_HUB_Q3 over CPUC's filed Q3 is ${r}`]; }),
  },
  "waymo-county-extrapolation": { pct: rel(v => evenBand(constOf(WAYMO, "MEASURED_SPLIT"), v, "MEASURED_SPLIT")) },
  "waymo-weather": {
    sep: qual(() => total(constOf(WAYMO, "PAUSES")["2026-09"])), oct: qual(() => total(constOf(WAYMO, "PAUSES")["2026-10"])),
    nov: qual(() => thousand(waymoRule().pausedAt("bayArea"))), denver: qual(() => thousand(waymoRule().pausedAt("denver"))),
    losAngeles: qual(() => thousand(waymoRule().pausedAt("losAngeles"))),
    bayShare: qual(() => round(100 * waymoPlaceShares().bayArea, 1)), laShare: qual(() => round(100 * waymoPlaceShares().losAngeles, 1)),
  },
  // Since 2026-12-24 October to December follow the line Waymo's year-end
  // figures set (the model qual's STATED), recomputed here in closed form
  // (waymoRule, below).
  "waymo-projection": {
    post: qual(() => iso(Date.parse(constOf(WAYMO, "STATED").through) + DAY)),
    through: qual(() => constOf(WAYMO, "STATED").through),
    lifetime: qual(() => constOf(WAYMO, "STATED").lifetime[0]),
    weekly: qual(() => constOf(WAYMO, "STATED").weekly[0]),
    start: qual(() => Math.round(waymoRule().start)),
    end: qual(() => Math.round(waymoRule().end)),
    week: qual(() => round(waymoRule().week / 1e6, 2)),
    // Had the lifetime figure left out California's CPUC-basis miles beyond
    // the hub's four counties (Q3's measured, the days since at Q3's rate).
    higher: qual(() => {
      const tot = caCsv[0].indexOf("total");
      const beyond = ["2026-07", "2026-08", "2026-09"].reduce((s, m) => s + +caCsv.find(r => r[0] === m)[tot], 0) * constOf(WAYMO, "q2Ratio") - constOf(WAYMO, "CA_HUB_Q3");
      return Math.round(100 * beyond * (1 + waymoRule().n / 92) / waymoRule().since);
    }),
  },
  "waymo-ghost-range": {
    shape: qual(() => constOf(WAYMO, "MONTH_SHAPE")),
    caFrom: qual(() => "2024-01"),
    inside: qual(() => caRebuilt("2024-01").filter(e => Math.abs(e) <= constOf(WAYMO, "MONTH_SHAPE")).length),
    tested: qual(() => caRebuilt("2024-01").length),
    sinceLo: qual(() => Math.round(waymoRule().lo)),
    sinceHi: qual(() => Math.round(waymoRule().hi)),
    top: qual(() => constOf(WAYMO, "STATED").weekly[1]),
  },
  "zoox-statements": { s0: qual(() => constOf(ZOOX, "S0")), s1: qual(() => constOf(ZOOX, "S1")), s2: qual(() => constOf(ZOOX, "S2")) },
  "zoox-path": { rateLo: qual(() => Math.ceil(zooxFlatRates()[0])), rateHi: qual(() => Math.floor(zooxFlatRates()[1])) },
  "zoox-flat-rate": {
    rate: qual(() => round(zooxRate(), 2)),
    pause: qual(() => constOf(ZOOX, "LV_PAUSE")["2026-01"]),
    cap: doc(), nhtsaCars: doc(),
  },
  "zoox-early-las-vegas": {},
  "zoox-pre-series": {
    pre: qual(() => constOf(ZOOX, "PRE_C")),
    ca: qual(() => { const [lo, hi] = constOf(ZOOX, "PRE"); return Math.round(lo - (hi - lo) / 1.5 / 2); }),
    lv: qual(() => { const [lo, hi] = constOf(ZOOX, "PRE"); return Math.round((hi - lo) / 1.5); }),
  },
  "zoox-december-california": {
    dec: qual(() => Math.round(constOf(ZOOX, "CA_2025")["2025-12"])),
    decLo: qual(() => Math.round(constOf(ZOOX, "CA_2025_LO")["2025-12"])),
    decHi: qual(() => Math.round(constOf(ZOOX, "CA_2025_HI")["2025-12"])),
    share: rel(v => within(constOf(ZOOX, "CA_2025_HI")["2025-12"], constOf(ZOOX, "CPUC_DEC_2025") / v, 1e-12) ? [] : [`December's high edge is not CPUC's December over ${v}`]),
  },
  "zoox-dmv-factor": {
    f: qual(() => constOf(ZOOX, "DMV_FACTOR")),
    // The range is the model qual's dmvFactorRange (since 2026-11-21: until
    // then lo was held only through September's floor, rounded to the
    // thousand, which 1.04 gives too), its middle the factor, and it sets
    // September 2026's edges.
    lo: rel(v => {
      const r = row("zoox", "2026-09"), range = constOf(ZOOX, "dmvFactorRange");
      const want = Math.round((constOf(ZOOX, "CPUC")["2026-09"] * v + 30 * zooxRate() * 0.5) / 1000) * 1000;
      return [...(range[0] === v ? [] : [`${ZOOX} dmvFactorRange is ${JSON.stringify(range)}`]),
        ...(r.vmin === want ? [] : [`zoox 2026-09 vmt_min ${r.vmin}, CPUC x ${v} plus half the rest gives ${want}`])];
    }),
    hi: rel(v => {
      const r = row("zoox", "2026-09"), range = constOf(ZOOX, "dmvFactorRange");
      const want = Math.round((constOf(ZOOX, "CPUC")["2026-09"] * v + 30 * zooxRate() * 2) / 1000) * 1000;
      const ratio = round(constOf(ZOOX, "CA_DMV")["2025-11"] / constOf(ZOOX, "CPUC_NOV_2025"), 2);
      return [...(range.length === 2 && range[1] === v ? [] : [`${ZOOX} dmvFactorRange is ${JSON.stringify(range)}`]),
        ...(within((range[0] + range[1]) / 2, constOf(ZOOX, "DMV_FACTOR"), 1e-12) ? [] : [`${ZOOX} DMV_FACTOR ${constOf(ZOOX, "DMV_FACTOR")} is not the middle of dmvFactorRange ${JSON.stringify(range)}`]),
        ...(r.vmax === want ? [] : [`zoox 2026-09 vmt_max ${r.vmax}, CPUC x ${v} plus twice the rest gives ${want}`]),
        ...(ratio === v ? [] : [`November 2025's DMV/CPUC ratio is ${ratio}`])];
    }),
    lastCpuc: qual(() => Object.keys(constOf(ZOOX, "CPUC")).sort().at(-1)),
    g: qual(() => round((Math.exp(constOf(ZOOX, "GROWTH")) - 1) * 100, 1)),
  },
  "zoox-range-formula": (() => {
    const fits = (v, all) => [0, 1, 2.5].every(h => within(sigmaOf(h) ** 2, all.r ** 2 + all.d ** 2 * h + all.n ** 2, 1e-12)) ? [] : [`${ZOOX} sigmaOf(h)^2 is not ${all.r}^2 + ${all.d}^2 h + ${all.n}^2`];
    return { r: rel(fits), d: rel(fits), n: rel(fits) };
  })(),
  "zoox-no-data": {
    lo: rel(v => v === valuesOf("zoox-dmv-factor").lo ? [] : ["differs from zoox-dmv-factor's lo"]),
    hi: rel(v => v === valuesOf("zoox-dmv-factor").hi ? [] : ["differs from zoox-dmv-factor's hi"]),
    noLo: rel(v => [...(constOf(ZOOX, "NO_DATA")[0] === v ? [] : [`${ZOOX} NO_DATA is ${constOf(ZOOX, "NO_DATA")}`]),
      ...span("zoox", "2026-10", "2026-12").filter(r => r.vmin !== v * r.vmt).map(r => `zoox ${r.month}: vmt_min ${r.vmin}, not ${v} x ${r.vmt}`)]),
    noHi: rel(v => [...(constOf(ZOOX, "NO_DATA")[1] === v ? [] : [`${ZOOX} NO_DATA is ${constOf(ZOOX, "NO_DATA")}`]),
      ...span("zoox", "2026-10", "2026-12").filter(r => r.vmax !== v * r.vmt).map(r => `zoox ${r.month}: vmt_max ${r.vmax}, not ${v} x ${r.vmt}`)]),
  },
  "zoox-carry": { lo: qual(() => constOf(ZOOX, "CARRY")[0]), hi: qual(() => constOf(ZOOX, "CARRY")[1]) },
  "reporting-month-rule": {},
  // The first month the premise is measured on, and the months it failed for.
  "reporting-five-day": {
    from: pyv("lateFiveDay", late => Object.keys(late).sort()[0]),
    late: pyv("lateFiveDay", late => Object.keys(late).filter(m => late[m].length > 0).sort()),
  },
  "reporting-earlier-months": {
    month: pyv("arrivals", a => Object.entries(a.Waymo).filter(([, c]) => c.length === 2).sort((x, y) => y[1][1] - x[1][1])[0][0]),
    late: pyv("arrivals", (a, v) => a.Waymo[v.month][1]),
    of: pyv("arrivals", (a, v) => a.Waymo[v.month][0] + a.Waymo[v.month][1]),
  },
  "reporting-sgo-exemption": {},
  "reporting-unfiled": { audit: doc(), opened: doc() },
  "incidents-operator-scope": { n: pyv("operatorOverrides", o => o.length) },
  "incidents-remote-driving": { n: pyv("teleop", t => t.length), remote: pyv("remoteKept"), manual: pyv("manualKept") },
  "incidents-no-monitor-list": { teleop: pyv("teleopOnList"), additions: pyv("additions") },
  "incidents-other-files": {
    n: pyv("misfiled"),
    own: pyv("ownFleet", rows => maybeRobotaxi(rows).length),
    from: pyv("ownFleet", rows => maybeRobotaxi(rows).map(r => r.month).sort()[0]),
    to: pyv("ownFleet", rows => maybeRobotaxi(rows).map(r => r.month).sort().at(-1)),
    cities: pyv("ownFleet", rows => [...new Set(maybeRobotaxi(rows).map(r => r.city.split(",")[0]))].sort()),
    transports: pyv("ownFleet", rows => maybeRobotaxi(rows).filter(r => r.severity.endsWith("W/ Hospitalization")).length),
    airbags: pyv("ownFleet", rows => maybeRobotaxi(rows).filter(r => r.airbag).length),
  },
  "incidents-preprints": {
    through: pyv("preprintList", p => p.through),
    operator: pyv("preprintOperator"),
    type: pyv("preprintType"),
    version: pyv("preprintVersion"),
    blank: pyv("listAbsent"),
    // The list's crashes NHTSA's files hold: its rows less its preprints.
    published: pyv("listCounts", ([rows, preprints]) => rows - preprints),
  },
  "incidents-second-cars": {},
  "incidents-latest-filing": {},
  "incidents-narrative-copies": {},
  "incidents-stationary": {},
  "incidents-contact-areas": { agree: pyv("contactAgreement", a => round(100 * a, 6)) },
  "incidents-severity": {},
  // The reports searched for what police said of the injuries (filed Unknown,
  // a transport stated), the others filed Unknown, and how many of those
  // allege an injury.
  "incidents-police-severity": {
    searched: pyv("policeSearched"),
    others: pyv("unknownStored", all => all.filter(s => !s.endsWith(" W/ Hospitalization")).length),
    hurt: pyv("unknownStored", all => all.filter(s => s === "Minor W/O Hospitalization").length),
  },
  "incidents-police-tempe": {},
  "incidents-airbag": { through: atHub, differ: doc(), shows: doc(), pctLo: doc(), pctHi: doc() },
  "incidents-fatal-fraction": { narrative: pyv("fatalCrashVehicles"), outside: doc() },
  "incidents-passengers": {},
  "fault-criterion": {},
  "fault-raters": { raters: pyv("raters", r => r[0]), model: pyv("raters", r => r[1]), effort: pyv("raters", r => r[2]) },
  "model-constant-rate": {},
  "model-prior": {},
  "model-miles-prior": {},
  "model-window-range": {},
  "model-fault-mixture": {},
  "model-benchmark-readings": {},
  "model-dispersion": {},
  // Crashed vehicles per million miles in AV cities: raised for crashes
  // without a police report, reported to police on roads, and those with the
  // parking lots' (the band's own two edges and the rate between them).
  "humans-all-incidents": {
    adjusted: qual(() => constOf(HUMANS, "KUSANO_ADJUSTED")),
    police: qual(() => round(roadRate("HumansAV", () => 1), 2)),
    withLots: qual(() => round(roadRate("HumansAV", kind => 1 + lotsPerRoad(kind)), 2)),
  },
  "humans-stopped": {
    av: rel(v => stoppedBands("HumansAV", v, constOf(HUMANS, "CRSS2024").stoppedAV)),
    us: rel(v => stoppedBands("HumansUS", v, constOf(HUMANS, "CRSS2024").stoppedUS)),
  },
  // NHTSA's telephone survey: its shares of crashes in parking lots, each with
  // its 95% range, and the parking-lot crashes reported to police as a percent
  // of those on roads.
  "humans-parking-lots": {
    damage: qual(() => constOf(HUMANS, "LOT_SURVEY").damageOnly.share), damageCi: qual(() => constOf(HUMANS, "LOT_SURVEY").damageOnly.ci),
    injury: qual(() => constOf(HUMANS, "LOT_SURVEY").injury.share), injuryCi: qual(() => constOf(HUMANS, "LOT_SURVEY").injury.ci),
    addDamage: qual(() => Math.round(100 * lotsPerRoad("damageOnly"))), addInjury: qual(() => Math.round(100 * lotsPerRoad("injury"))),
  },
  // Waymo's own mark, report by report, of the crashes the human rates' unit
  // leaves out.
  "humans-in-transport": { through: atHub, shared: doc(), out: doc(), otherLo: doc(), otherHi: doc() },
  // The claims rates of the high edges and what they are worked out from.
  "humans-at-fault": {
    claims: qual(() => round(claimsRate("HumansAV"), 3)), usClaims: qual(() => round(claimsRate("HumansUS"), 3)),
    waymoClaims: qual(() => round(constOf(HUMANS, "SWISS_RE").waymoClaims / constOf(HUMANS, "SWISS_RE").waymoMilesM, 3)),
    below: qual(() => constOf(HUMANS, "SWISS_RE").pctBelow2024),
    per100: qual(() => constOf(HUMANS, "US_CLAIMS").per100CarYears), milesPerCar: qual(() => constOf(HUMANS, "US_CLAIMS").milesPerCar),
    withDoors: qual(() => constOf(HUMANS, "SWISS_RE").withDoors),
  },
  "humans-at-fault-injury": {
    p: rel(v => ["HumansAV", "HumansUS"].flatMap(cohort => within(band("atfaultInjury", cohort).lo, band("injury", cohort).lo / (v / 100), 0.01) ? [] : [`${cohort}: at-fault injury lo ${band("atfaultInjury", cohort).lo}, injury lo / ${v}%`])),
    half: rel(v => ["HumansAV", "HumansUS"].flatMap(cohort => within(band("atfaultInjury", cohort).hi, band("injury", cohort).hi / (v / 100), 0.01) ? [] : [`${cohort}: at-fault injury hi ${band("atfaultInjury", cohort).hi}, injury hi / ${v}%`])),
  },
  // Waymo's own list of serious crashes, coded from police reports: its
  // published rate over the hub's miles through the release's month.
  "humans-hub-areas": {
    through: atHub,
    open: doc(),
    police: rel(v => { const n = app("WAYMO_PUBLISHED_IPMM.ssi") * constOf(WAYMO, "HUB").sep / 1e6; return Math.abs(n - v) < 0.05 ? [] : [`Waymo's published serious-injury+ rate over the hub's miles is ${n} crashes`]; }),
  },
  "humans-hospitalization": {
    rInj: qual(() => round(constOf(HUMANS, "CRSS2024").hospPerInjury, 3)),
    rAb: qual(() => round(constOf(HUMANS, "CRSS2024").hospPerAirbag, 3)),
    usHosp: rel(v => v === valuesOf("humans-us-severe").hosp ? [] : ["differs from humans-us-severe's hosp"]),
    unknown: doc(),
  },
  "humans-us-severe": {
    // The US injury band runs from the police-reported rate to it raised by
    // this share: its edges' ratio, to the nearest percent.
    inj: rel(v => { const us = band("injury", "HumansUS"), share = 100 * (1 - us.lo / us.hi); return Math.round(share) === v ? [] : [`Humans (US average) injury ${us.lo}-${us.hi}: its low edge sits ${share}% below its high`]; }),
    hosp: rel(v => [...(round(100 * constOf(HUMANS, "BLINCOE2023_INJURY_UNREPORTED"), 1) === v ? [] : [`${HUMANS} BLINCOE2023_INJURY_UNREPORTED is ${constOf(HUMANS, "BLINCOE2023_INJURY_UNREPORTED")}`]),
      ...(within(band("hospitalization", "HumansUS").lo, band("hospitalization", "HumansUS").hi * (1 - v / 100), 0.001) ? [] : [`Humans (US average) hospitalization+ lo ${band("hospitalization", "HumansUS").lo} is not its hi x (1 - ${v}%)`])]),
  },
  "humans-fatality": {
    peak: rel(v => within(band("fatality", "HumansAV").lo, 1e8 / v, 0.01) ? [] : [`Humans (AV cities) fatality lo ${band("fatality", "HumansAV").lo}, not 1e8 / ${v}`]),
    floor: rel(v => within(band("fatality", "HumansAV").hi, 1e8 / v, 0.01) ? [] : [`Humans (AV cities) fatality hi ${band("fatality", "HumansAV").hi}, not 1e8 / ${v}`]),
    r24: doc(),
    // Fatal crashes against deaths: the US band's edges are FARS 2024's
    // deaths and fatal crashes per mile, so their ratio is the share fewer.
    pct: rel(v => { const us = band("fatality", "HumansUS"), fewer = 100 * (1 - us.lo / us.hi); return Math.round(fewer) === v ? [] : [`Humans (US average) fatality ${us.lo}-${us.hi}: fatal crashes ${fewer}% fewer than deaths`]; }),
  },
  "humans-fatality-other": {},
  "humans-rideshare-fatal-basis": { uberLater: doc() },
  "humans-rideshare-lean": {},
  "humans-constant": { fall: rel(v => { const f = valuesOf("humans-fatality"); return Math.round(100 * (f.peak - f.r24) / f.peak) === v ? [] : [`humans-fatality's ${f.peak} and ${f.r24} give a fall of ${100 * (f.peak - f.r24) / f.peak}%`]; }) },
  "humans-comparator": { austinSep: doc() },
  "humans-occupancy": { from: doc(), to: doc(), emptyMiles: doc(), overAll: doc(), overNewer: doc() },
  "humans-surface-streets": {},
  "growth-date": {},
  "growth-band-reading": {},
  "growth-tesla-scenarios": {},
  // The market price the weights were fit to until 2026-12-16 and its last
  // trade, history that no figure reads now (the fit went with it).
  "growth-tesla-weights": { price: doc(), lastTrade: doc() },
  "growth-eyes-off": {},
  "growth-car-equivalents": {
    uLo: rel(v => carEquivalentRanges(v, valuesOf("growth-car-equivalents").uHi)),
    uHi: rel(v => carEquivalentRanges(valuesOf("growth-car-equivalents").uLo, v)),
    juneCars: rel(v => { const perCar = row("tesla", "2026-06").vmt / daysIn("2026-06") / v, rate = app("TESLA_MILES_PER_CAR_DAY"); return within(perCar, rate, 0.05) ? [] : [`June 2026's miles over ${v} cars are ${perCar.toFixed(1)} a car-day, not within 5% of ${rate}`]; }),
  },
  "growth-tesla-path": {},
  "growth-tesla-rides": {},
  "growth-waymo-fleet": { plan: doc() },
  "growth-waymo-miles-rides": {},
  "growth-zoox": { limit: rel(v => { const hi = appJson(`FLEET_FORECAST.find(f => f.helmer === "Zoox").components.map(c => c.parts[0].hi)`); return same(hi, [v]) ? [] : [`Zoox's fleet forecast tops ${hi}`]; }) },
  // Waymo's December 2026 fleet point: its stated count, and the cars its
  // stated weekly miles take at September's miles per car (that month's row
  // over FLEET_HISTORY's count), to the hundred, the point's low edge.
  "growth-history": {
    ridersLo: doc(), ridersHi: doc(),
    stated: rel(v => { const p = appJson("FLEET_HISTORY.Waymo").find(x => x.month === "2026-12"); return p.best === v ? [] : [`FLEET_HISTORY Waymo 2026-12 is ${JSON.stringify(p)}`]; }),
    driving: rel(v => {
      const at = month => appJson("FLEET_HISTORY.Waymo").find(x => x.month === month);
      const cars = Math.round(constOf(WAYMO, "STATED").weekly[0] / 7 / (row("waymo", "2026-09").vmt / 30 / at("2026-09").best) / 100) * 100;
      return [...(cars === v ? [] : [`Waymo's stated weekly miles take ${cars} cars at September's miles per car`]),
        ...(at("2026-12").lo === v ? [] : [`FLEET_HISTORY Waymo 2026-12's low edge is ${at("2026-12").lo}`])];
    }),
  },
  "growth-floor": {},
  "growth-trajectory": {},
};
// The human bands, from the app.
function band(metric, cohort) { return appJson(`METRIC_BY_KEY[${JSON.stringify(metric)}].humanMPI[${JSON.stringify(cohort)}]`); }
// The nonstationary band is the all-incidents one over one minus the share
// stopped in the roadway (the non-parking-lot band too until 2026-12-24, when
// its edges took different parking-lot steps; the provenance qual derives it).
function stoppedBands(cohort, value, share) {
  return [...(round(100 * share, 1) === value ? [] : [`${HUMANS} CRSS2024's stopped share for ${cohort} is ${share}`]),
    ...["lo", "hi"].filter(e => !within(band("nonstationary", cohort)[e], band("all", cohort)[e] / (1 - share), 0.01))
      .map(e => `${cohort} nonstationary ${e} ${band("nonstationary", cohort)[e]}, not all incidents' ${band("all", cohort)[e]} / (1 - ${share})`)];
}
// The provenance qual's rates behind the all-incidents and at-fault bands: a
// cohort's crashed vehicles per million miles reported to police on roads,
// damage-only and injury crashes each times factor(kind); the survey's crashes
// in parking lots per crash on a road, among those reported to police; and
// at-fault property damage claims per million miles.
function roadRate(cohort, factor) { return Object.entries(constOf(HUMANS, "ROAD_CRASHES")[cohort]).reduce((n, [kind, rate]) => n + rate * factor(kind), 0); }
function lotsPerRoad(kind) { const s = constOf(HUMANS, "LOT_SURVEY")[kind]; return s.reportedLot / s.reportedRoad; }
function claimsRate(cohort) {
  const swiss = constOf(HUMANS, "SWISS_RE"), us = constOf(HUMANS, "US_CLAIMS");
  return { HumansAV: swiss.waymoClaims / swiss.waymoMilesM / (1 - swiss.pctBelow2024 / 100), HumansUS: us.per100CarYears / 100 / us.milesPerCar * 1e6 }[cohort];
}
// Tesla's fleet points for the months from October 2026 (the camera months
// until 2026-12-04; their miles are now the split of Tesla's counter): miles
// a day over 180 a car-day, the range the miles band and utilization uLo-uHi
// a car-day combined as independent errors, rounded outward.
function carEquivalentRanges(uLo, uHi) {
  const rate = app("TESLA_MILES_PER_CAR_DAY"), fleet = appJson("FLEET_HISTORY.Tesla");
  return appJson('vmtLineMonths("Tesla")').filter(month => month >= "2026-10").flatMap(month => {
    const r = row("tesla", month), best = r.vmt / daysIn(month) / rate, point = fleet.find(p => p.month === month);
    const lo = best * Math.exp(-Math.hypot(Math.log(r.vmt / r.vmin), Math.log(uHi / rate)));
    const hi = best * Math.exp(Math.hypot(Math.log(r.vmax / r.vmt), Math.log(rate / uLo)));
    return point !== undefined && point.lo === Math.floor(lo) && point.hi === Math.ceil(hi) ? [] : [`FLEET_HISTORY Tesla ${month} ${JSON.stringify(point)}, its miles at ${uLo}-${uHi} a car-day give ${lo.toFixed(2)} to ${hi.toFixed(2)}`];
  });
}
// The values with no machine source, each pinned here (a new one is added,
// and a changed one changed, deliberately).
// Since 2026-11-20 (review) the figures the model quals use are read from
// their named consts (CA_BAND, MEASURED_SPLIT, PAUSES, STATED, CARRY), not
// pinned here, and since the camera tables entered
// data/snapshots (2026-11-20) the table's last week is read from the newest:
// what is left is a date or a measurement no file holds (the day Tesla's
// safety page was last read; the every-mode total the rows gave under the
// rule Tesla's counter replaced on 2026-12-04; a figure from data/README.md's
// tables or a source's text).
const DOC = [
  // Ashok Elluswamy on Tesla's Q3-2025 call: "we continue to operate our
  // fleet in Austin without anyone in the driver's seat, and we have covered
  // more than a quarter million miles with that".
  ["tesla-deck-reading", "callDay", "2025-10-22"], ["tesla-deck-reading", "spoken", 250000],
  ["tesla-counter", "readOn", "2026-12-21"],
  ["tesla-counter-scope", "oldTotal", 10050000],
  ["waymo-hub-anchors", "decAtlanta", 3500000], ["waymo-hub-anchors", "decE", 3700000],
  ["waymo-california-ratio", "q1", 1.04],
  ["zoox-flat-rate", "cap", 100], ["zoox-flat-rate", "nhtsaCars", 600],
  // NHTSA's opening resume of its audit of Tesla's crash reporting
  // (https://static.nhtsa.gov/odi/inv/2025/INOA-AQ25002-18184.pdf).
  ["reporting-unfiled", "audit", "AQ25002"], ["reporting-unfiled", "opened", "2025-08-19"],
  // Waymo's own crash list (its Safety Impact hub's CSV2, the release of Dec
  // 16, 2026, read 2026-12-24) against the page's records, over the reports
  // both hold (one record a report; data/README.md, pipeline step 9): the
  // stored airbag values it differs from, and what using it would do to
  // Waymo's miles per airbag crash, in the default window and in full, with
  // and without the two it leaves out as not in transport (7 and 5 of 1,970
  // on the release of September, the 2026-11-20 audit's A8). Then the
  // reports it marks as not in transport or not struck (its column "Is NHTSA
  // Reportable In-Transport"), and their share of the page's injury (2.7%),
  // hospitalization+ (2.9%), airbag (2.1%) and at-fault (1.3%) counts.
  ["incidents-airbag", "differ", 9], ["incidents-airbag", "shows", 7], ["incidents-airbag", "pctLo", 4], ["incidents-airbag", "pctHi", 7],
  ["humans-in-transport", "shared", 2262], ["humans-in-transport", "out", 119], ["humans-in-transport", "otherLo", 1], ["humans-in-transport", "otherHi", 3],
  // The vehicles outside reports count in Waymo's January 2025 San Francisco
  // fatal crash (firefighters, by CBS San Francisco, KTVU and ABC7; Koopman's
  // own count), which the page does not use (the human, 2026-11-21).
  ["incidents-fatal-fraction", "outside", 7],
  ["humans-hospitalization", "unknown", 3.5],
  // Waymo's release notes of Dec 16, 2026: with the three crashes it holds
  // open until a police crash report comes (30270-13817, two cars, -16028 and
  // -16670) counted as serious, "the total crash count would be 8", not 4.
  ["humans-hub-areas", "open", 8],
  ["humans-fatality", "r24", 1.01],
  ["humans-comparator", "austinSep", 72.5],
  // Uber's US Safety Report for 2021 and 2022, its table of motor vehicle
  // deaths per 100M miles on its platform: 0.58 (2017-18), 0.62 (2019-20)
  // and 0.87 (2021-22); read 2026-12-24.
  ["humans-rideshare-fatal-basis", "uberLater", 0.87],
  // Waymo's California driverless miles by period, deployment and pilot, in
  // CPUC's quarterly files (data/waymo-ca-sources.json has their addresses):
  // of 135.5 million from June 2025 to September 2026, 55.35% in Period 3, a
  // rider aboard; read 2026-12-24. (Until 2026-12-25 the text gave Philip
  // Koopman's "up to a factor of 3" for the effect, a bound for people inside
  // the car alone.)
  ["humans-occupancy", "from", "2025-06"], ["humans-occupancy", "to", "2026-09"], ["humans-occupancy", "emptyMiles", 44.6],
  // Swiss Re's study of liability claims over 220.7 million of Waymo's miles
  // (Waymo, Dec 10, 2026, https://waymo.com/blog/2026/12/swissre220milestudy/):
  // bodily-injury claims 20.8 times fewer than all insured cars', 18.4 times
  // fewer than those of model year 2020 or later.
  ["humans-occupancy", "overAll", 20.8], ["humans-occupancy", "overNewer", 18.4],
  ["growth-waymo-fleet", "plan", 20000],
  // Manifold's "Will Tesla have more autonomous vehicles providing ridehailing
  // than Waymo on Dec 31 2027?" (will-tesla-have-more-autonomous-veh-qLuQQPP6Cy):
  // 0.184638 and its last trade, read from Manifold's API on 2026-12-16.
  ["growth-tesla-weights", "price", 18.46], ["growth-tesla-weights", "lastTrade", "2026-10-23"],
  ["growth-history", "ridersLo", 1.2], ["growth-history", "ridersHi", 2],
];

// --- 1. Structure -----------------------------------------------------------
{
  const ids = [...entries].map(e => e.id);
  const out = [];
  if (!same(groups.map(g => g.id), GROUPS)) out.push(`the groups are ${JSON.stringify(groups.map(g => g.id))}`);
  for (const g of groups) if (typeof g.title !== "string" || g.title.trim() === "") out.push(`group ${g.id} has no title`);
  for (const g of GROUPS) if (!entries.some(e => e.group === g)) out.push(`group ${g} has no entry`);
  if (new Set(ids).size !== ids.length) out.push(`ids twice: ${ids.filter((id, i) => ids.indexOf(id) !== i)}`);
  for (const e of entries) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id)) out.push(`id ${JSON.stringify(e.id)} is not kebab-case`);
    if (!GROUPS.includes(e.group)) out.push(`${e.id}: unknown group ${e.group}`);
    if (typeof e.text !== "function") out.push(`${e.id}: text is not a function`);
    if (e.values === null || typeof e.values !== "object" || Array.isArray(e.values)) out.push(`${e.id}: values is not an object`);
    if (!Array.isArray(e.where) || e.where.length === 0 || !e.where.every(w => Array.isArray(w) && w.length === 2 && typeof w[0] === "string" && w[0] !== "" && typeof w[1] === "string"))
      out.push(`${e.id}: where is not a list of [file, names] pairs`);
  }
  problems.push(...out.map(p => `1 structure: ${p}`));
}

// --- 2. Render --------------------------------------------------------------
const texts = new Map([...entries].map(e => [e.id, e.text(e.values)]));
{
  const html = app("renderAssumptions()");
  const [col0, col1] = appJson("ASSUMPTION_COLUMNS");
  const want = groups.map(g =>
    `<h3>${escText(g.title)}</h3><div class="table-wrap"><table class="source-table vmt-sources" id="assumptions-${g.id}"><thead><tr><th>${escText(col0)}</th><th>${escText(col1)}</th></tr></thead><tbody>` +
    [...entries].filter(e => e.group === g.id).map(e => `<tr id="assumption-${e.id}"><td class="ai-text derivation">${rationaleMarkup(texts.get(e.id))}</td><td>${escText(e.where.map(([file, names]) => `${file} ${names}`.trim()).join("; "))}</td></tr>`).join("") +
    "</tbody></table></div>").join("");
  if (html !== want) {
    let i = 0; while (i < want.length && html[i] === want[i]) i++;
    problems.push(`2 render: renderAssumptions() differs from the headings, tables and rows built from ASSUMPTIONS at character ${i}: ${JSON.stringify(html.slice(Math.max(0, i - 80), i + 80))} where ${JSON.stringify(want.slice(Math.max(0, i - 80), i + 80))}`);
  }
  if (typeof col0 !== "string" || col0.trim() === "" || typeof col1 !== "string" || col1.trim() === "") problems.push("2 render: an empty column header");
  for (const [id, text] of texts) {
    const bad = ["undefined", "NaN", "null", "Infinity", "[object", "{"].filter(w => text.includes(w));
    if (bad.length > 0 || text.trim() === "") problems.push(`2 render: ${id}'s text ${text.trim() === "" ? "is empty" : `holds ${JSON.stringify(bad)}`}`);
  }
}

// --- 3. Inventory -----------------------------------------------------------
{
  const ids = [...entries].map(e => e.id).sort(), listed = Object.keys(INVENTORY).sort();
  if (!same(ids, listed)) problems.push(`3 inventory: entries without an inventory line ${JSON.stringify(ids.filter(id => !listed.includes(id)))}, inventory lines without an entry ${JSON.stringify(listed.filter(id => !ids.includes(id)))}`);
  for (const id of ids.filter(i => listed.includes(i))) {
    const names = Object.keys(valuesOf(id)).sort(), specs = Object.keys(INVENTORY[id]).sort();
    if (!same(names, specs)) problems.push(`3 inventory: ${id}'s values ${JSON.stringify(names)}, its inventory ${JSON.stringify(specs)}`);
  }
}

// --- 4. Values --------------------------------------------------------------
const counts = { py: 0, qual: 0, rel: 0, doc: 0 };
{
  for (const [id, specs] of Object.entries(INVENTORY).filter(([i]) => byId.has(i))) {
    const values = valuesOf(id);
    for (const [name, spec] of Object.entries(specs).filter(([n]) => n in values)) {
      counts[spec.kind]++;
      const v = values[name];
      if (spec.kind === "rel") problems.push(...spec.check(v, values).map(p => `4 values: ${id} ${name} = ${JSON.stringify(v)}: ${p}`));
      else if (spec.kind === "doc") {
        if (!DOC.some(([i, n, d]) => i === id && n === name && same(d, v))) problems.push(`4 values: ${id} ${name} = ${JSON.stringify(v)} has no machine source and is not pinned in DOC`);
      } else {
        const want = spec.expected(values);
        if (!same(v, want)) problems.push(`4 values: ${id} ${name} = ${JSON.stringify(v)}, its source (${spec.kind}) gives ${JSON.stringify(want)}`);
      }
    }
  }
  const docSpecs = Object.entries(INVENTORY).flatMap(([id, specs]) => Object.entries(specs).filter(([, s]) => s.kind === "doc").map(([name]) => `${id} ${name}`)).sort();
  const pinned = DOC.map(([id, name]) => `${id} ${name}`).sort();
  if (!same(docSpecs, pinned)) problems.push(`4 values: the values marked doc ${JSON.stringify(docSpecs)}, DOC pins ${JSON.stringify(pinned)}`);
}

// The words and live figures of a text that no value holds, checked where
// they are set.
// A text's figures, its links' addresses aside.
const textFigures = text => text.replace(/\]\([^)]*\)/g, "]").match(/\d+(?:\.\d+)?/g).map(Number);
const CLAIMS = {
  "tesla-deck-reading": () => {
    const last = constOf(PROVENANCE, "PINS").at(-1);
    return last[0] === "2026-06" && row("tesla", "2026-06").cume === last[1] ? [] : [`the deck pins end at ${last}, the text at June 2026 (${row("tesla", "2026-06").cume})`];
  },
  "tesla-launch-months": () => {
    const deck = constOf(PROVENANCE, "DECK_READINGS"), floor = constOf(PROVENANCE, "CALL_FLOOR_JUL_2025");
    const allowed = deck["2025-07"].filter(x => x >= floor), jun = row("tesla", "2025-06"), aug = row("tesla", "2025-08");
    return [...(same(allowed, [row("tesla", "2025-07").cume]) ? [] : [`July's readings at or above the call's ${floor} are ${allowed}, the row ${row("tesla", "2025-07").cume}`]),
      ...(deck["2025-06"].every(x => x >= jun.kmin && x <= jun.kmax) ? [] : [`June's band ${jun.kmin}-${jun.kmax} leaves out a reading of ${deck["2025-06"]}`]),
      ...(aug.cume > Math.max(...deck["2025-08"]) && aug.cume < 1.05 * Math.max(...deck["2025-08"]) ? [] : [`August's ${aug.cume} is not a little above every reading of ${deck["2025-08"]}`])];
  },
  // Tesla's rates count the counter's miles in full: each line the entry
  // covers has rows the rates count (vmtRows) from the month of the last day
  // Tesla's page measured, and every one of them is complete. A newer list of
  // Tesla's that puts a month on its coverage turns this red, which is when
  // the text needs restating. Until 2026-12-18 the text said Tesla's list
  // covered October, and this checked each list row's miles against the
  // list's (preprints.qual.mjs checks that too); after the Dec 15, 2026
  // release no row was on a list's coverage, so it passed whatever the text
  // said (audit A3 of 2026-12-17). Until 2026-12-04 it was the
  // tesla-camera-ratio entry's claim, of the camera estimate.
  "tesla-counter": () => {
    const from = valuesOf("tesla-counter").pageThrough.slice(0, 7);
    const rows = appJson(`vmtRows.filter(r => r.month >= ${JSON.stringify(from)}).map(r => [r.helmer, r.month, isCompleteRow(r)])`);
    return Object.keys(byId.get("tesla-counter").covers).flatMap(line => {
      const own = rows.filter(([helmer]) => helmer === line);
      return [...(own.length > 0 ? [] : [`${line} has no row the rates count from ${from}`]),
        ...own.filter(([, , complete]) => !complete).map(([, month]) => `${line} ${month} counts on a list's coverage, not in full`)];
    });
  },
  // The split the text describes: the other cities' pace never falls, their
  // days and Austin's sum to the counter's miles, the split's pace at the
  // counter's date lies in the camera qual's range of the pace the counter
  // runs at (its one check), and each month the camera qual recomputes has
  // the central split's miles, to the thousand, on the no-monitor line (the
  // text reads the months' miles from the rows): October and November 2026,
  // the months the text names, the counter's second base falling in the
  // December it puts the rest in.
  "tesla-counter-split": () => {
    const c = counterRule.central, [lo, hi] = constOf(CAMERA, "PACE_RANGE"), pace = counterRule.bases.to.pace;
    return [
      ...(c.rise >= 0 ? [] : [`the other cities' pace falls by ${-c.rise} miles a day each day`]),
      ...(Math.abs(c.austin + c.others - counterRule.counted) <= 1e-3 ? [] : [`the split's days sum to ${c.austin + c.others}, the counter's miles are ${counterRule.counted}`]),
      ...(c.endPace >= lo * pace && c.endPace <= hi * pace ? [] : [`the split ends at ${c.endPace} miles a day, outside ${lo} to ${hi} times the counter's ${pace}`]),
      ...counterRule.months.filter(m => thousand(counterRule.monthOf(c, m)) !== row("teslanomonitor", m).vmt)
        .map(m => `teslanomonitor ${m}: vmt ${row("teslanomonitor", m).vmt}, the central split gives ${counterRule.monthOf(c, m)}`),
      ...(same(counterRule.months, ["2026-10", "2026-11"]) && counterRule.bases.to.day.slice(0, 7) === "2026-12" ? [] :
        [`the camera qual's months are ${JSON.stringify(counterRule.months)} and the counter's second base is of ${counterRule.bases.to.day}, where the text gives October's and November's miles and puts the rest in December`]),
    ];
  },
  // The projected month's no-monitor central is the split's miles of its
  // days through the second base, the newest reading's rise over that base
  // (rule 9) and that reading's stated pace for the rest of the month; both
  // edges cover the rest's pace range. The app's TESLA_COUNTER_LATEST, which
  // its fleet whisker and forecast path read, is that newest reading. Until
  // 2026-12-15 the central held the second base's pace for every day after
  // it.
  "tesla-counter-projection": () => {
    const {projectedMonth, central, monthOf, last, read, rest} = counterRule;
    const tail = rest * last.pace, allocated = monthOf(central, projectedMonth);
    const factor = constOf(CAMERA, "PACE_FACTOR"), r = row("teslanomonitor", projectedMonth);
    const latest = appJson("TESLA_COUNTER_LATEST");
    return [
      ...(thousand(allocated + read + tail) === r.vmt ? [] : [`the counter split's ${allocated}, the newest reading's rise of ${read} and ${rest} days at ${last.pace} give ${allocated + read + tail} miles; the row has ${r.vmt}`]),
      ...(r.vmin <= allocated + read + tail / factor + 500 && r.vmax >= allocated + read + tail * factor - 500 ? [] : [`the row's ${r.vmin} to ${r.vmax} misses the rest's pace range (${allocated + read + tail / factor} to ${allocated + read + tail * factor})`]),
      ...(latest.hour === last.hour && latest.miles === last.miles && latest.pace === last.pace ? [] : [`TESLA_COUNTER_LATEST is ${JSON.stringify(latest)}, the camera qual's newest reading ${JSON.stringify({ hour: last.hour, miles: last.miles, pace: last.pace })}`]),
    ];
  },
  // Each month's top on the no-monitor line is its highest split widened by
  // the gap, to the thousand (rounded either way: within 1,000 of it; the
  // text reads the tops from the rows).
  "tesla-oct-nov-ranges": () => counterRule.months.filter(m => !(Math.abs(row("teslanomonitor", m).vmax - counterRule.rangeOf(m).hi) < 1000))
    .map(m => `teslanomonitor ${m}: vmt_max ${row("teslanomonitor", m).vmax}, its highest split and the gap give ${counterRule.rangeOf(m).hi}`),
  // What the scope entry says of the months the camera qual recomputes. Each
  // month's floor on the no-monitor line is its miles under the other
  // reading less the page/deck allowance (times e^-PAGE_DECK_GAP; until the
  // floors took that allowance on 2026-12-04, those miles themselves), to
  // the thousand (rounded either way: within 1,000 of it), those miles
  // below the low edge the split's own range gives, and its central the
  // miles under the no-monitor reading, to the thousand (the text reads both
  // from the rows). And both Tesla lines' ranges reach down to the other
  // reading: its miles for the month (on the every-mode line with the
  // monitor-aboard miles a month) lie between the row's floor, less the
  // rounding to the thousand, and its top, and its running total from the
  // month before the first of those months lies in the row's cumulative
  // range, less that rounding for each month. Under that reading too the
  // other cities' pace must not fall.
  "tesla-counter-scope": () => {
    const other = counterRule.other, held = constOf(EVERY_MODE, "MONITOR_ABOARD");
    const before = iso(Date.parse(`${counterRule.months[0]}-01`) - DAY).slice(0, 7);
    const out = [];
    for (const [line, extra] of [["teslanomonitor", 0], ["tesla", held]]) {
      let running = row(line, before).cume;
      counterRule.months.forEach((m, i) => {
        const r = row(line, m), reading = counterRule.monthOf(other, m) + extra;
        running += reading;
        if (!(reading >= r.vmin - 500 && reading <= r.vmax)) out.push(`${line} ${m}: the other reading's ${reading} miles lie outside the row's range ${r.vmin} to ${r.vmax}`);
        if (!(running >= r.kmin - 500 * (i + 1) && running <= r.kmax)) out.push(`${line} ${m}: the other reading's running total ${running} lies outside the row's cumulative range ${r.kmin} to ${r.kmax}`);
      });
    }
    return [...out,
      ...counterRule.months.filter(m => !(counterRule.monthOf(other, m) < counterRule.rangeOf(m).lo && Math.abs(row("teslanomonitor", m).vmin - counterRule.monthOf(other, m) * Math.exp(-constOf(CAMERA, "PAGE_DECK_GAP"))) < 1000))
        .map(m => `teslanomonitor ${m}: vmt_min ${row("teslanomonitor", m).vmin}; the other reading gives ${counterRule.monthOf(other, m)}, ${counterRule.monthOf(other, m) * Math.exp(-constOf(CAMERA, "PAGE_DECK_GAP"))} with the page/deck allowance, the split's own range a low edge of ${counterRule.rangeOf(m).lo}`),
      ...counterRule.months.filter(m => thousand(counterRule.monthOf(counterRule.central, m)) !== row("teslanomonitor", m).vmt)
        .map(m => `teslanomonitor ${m}: vmt ${row("teslanomonitor", m).vmt}, the no-monitor reading gives ${counterRule.monthOf(counterRule.central, m)}`),
      ...(other.rise >= 0 ? [] : [`under the other reading the other cities' pace falls by ${-other.rise} miles a day each day`])];
  },
  "waymo-pre-series": () => app("PRE_SERIES_OFFSET.Waymo.range") === pv("offset")[2] - pv("offset")[1] ? [] : ["PRE_SERIES_OFFSET.Waymo.range is not OFFSET's range"],
  // November deducts only the Bay Area storm pauses. There is no separate
  // mileage adjustment for the nationwide freeway restriction of Nov 11.
  "waymo-projection": () => ["2026-11", "2026-12"].every(m => total(constOf(WAYMO, "PAUSES")[m]) === 0) ? [] : [`${WAYMO} judges a pause of November or December in miles, which the weather entry does not describe`],
  "waymo-allocation": () => pv("longWidth") === pv("ln2") && pv("calibratedMonths") === 6 ? [] : [`LONG_INTERVAL_WIDTH ${pv("longWidth")} (half to twice is ln 2), CALIBRATED_MONTHS ${pv("calibratedMonths")}`],
  "zoox-statements": () => constOf(ZOOX, "CROSS") === 1000000 ? [] : [`the crossing statement is ${constOf(ZOOX, "CROSS")}, not the millionth mile`],
  "zoox-path": () => same([...constOf(ZOOX, "BINDING")].sort(), ["1M not crossed before Dec 1, 2025", "Dec 31, 2025 at least 1.25M"]) && constOf(ZOOX, "S0")[0] === 1250000 ? [] : [`the binding statements are ${JSON.stringify(constOf(ZOOX, "BINDING"))}`],
  "zoox-pre-series": () => {
    const [lo, hi] = constOf(ZOOX, "PRE"), first = lineRows("zoox")[0].month;
    const crashes = app(`INCIDENT_DATA.filter(r => r.helmer === "Zoox").map(r => monthKeyFromIncidentLabel(r.date)).sort()[0]`);
    return [...(app("PRE_SERIES_OFFSET.Zoox.range") === Math.floor(hi - lo) ? [] : ["PRE_SERIES_OFFSET.Zoox.range is not the pre-series band's width, floored"]),
      ...(first === crashes ? [] : [`the Zoox series starts ${first}, its first crash ${crashes}`])];
  },
  "zoox-early-las-vegas": () => span("zoox", "2024-05", "2025-05").filter(r => Math.abs(r.vmin - 0.75 * r.vmt) > 1 || Math.abs(r.vmax - 1.5 * r.vmt) > 1)
    .map(r => `zoox ${r.month}: ${r.vmin}-${r.vmax} is not 0.75 to 1.5 times ${r.vmt} (California plus half to twice as much again)`),
  // The line-months the text names as pending: data/vmt.csv's rows at or
  // before NHTSA's data-through month that neither NHTSA's file completes (a
  // month before it, less the company's Monthly-report lag) nor the company
  // list covers (each line of the list's company, in the list's month), by
  // the rule as this qual restates it; the text reads the page's own second
  // segment.
  "reporting-month-rule": () => {
    const T = app("NHTSA_DATA_THROUGH_DATE").slice(0, 7), list = pv("preprintList"), lags = pv("lags");
    const monthNumber = m => +m.slice(0, 4) * 12 + +m.slice(5, 7);
    const company = line => appJson("ADS_HELMERS").find(h => LINES[line].startsWith(h));
    const listCompany = appJson("ADS_HELMERS").find(h => list.entity.startsWith(h));
    const want = csvRows.filter(r => r.month <= T && !(monthNumber(r.month) <= monthNumber(T) - 1 - lags[company(r.line)])
      && !(company(r.line) === listCompany && r.month === list.through.slice(0, 7))).map(r => `${LINES[r.line]} ${r.month}`).sort();
    const got = appJson(`ghostVmtRows.filter(r => r.month <= NHTSA_DATA_THROUGH_DATE.slice(0, 7)).map(r => r.helmer + " " + r.month)`).sort();
    return same(got, want) ? [] : [`the page's pending line-months are ${JSON.stringify(got)}, the rule gives ${JSON.stringify(want)}`];
  },
  "reporting-earlier-months": () => Object.values(pv("lags")).every(l => l === 0) ? [] : [`MONTHLY_ARRIVAL_LAG is ${JSON.stringify(pv("lags"))}, not none`],
  "reporting-five-day": () => pv("monthlyFirstAirbags").length >= 1 ? [] : ["no in-scope airbag crash was first filed in a Monthly report"],
  // The figures of the crashes of the kind the Third Amended SGO exempts
  // (crashla.js SGO_EXEMPT_KIND, which this entry and the sanity section's
  // note print), recounted from the incidents: Waymo's, before the month the
  // carve-out took effect, the AV stopped or parked at 0 mph, a motor vehicle
  // as crash partner (VEHICLE_PARTNERS: every "Crash With" value Waymo has
  // filed is listed here as a motor vehicle or not, so a new one stops this
  // check) that was itself neither stopped nor parked, nobody injured. Their
  // mean fault, and their share of Waymo's at-fault mass in the twelve months
  // before that month, each to the percent; fault sums in twentieths (the
  // values sit on the 0.05 grid).
  "reporting-sgo-exemption": () => {
    const k = appJson(`typeof SGO_EXEMPT_KIND === "undefined" ? null : SGO_EXEMPT_KIND`);
    if (k === null) return ["crashla.js has no SGO_EXEMPT_KIND, the figures of Waymo's crashes of the exempted kind that the entry and the sanity section's note state"];
    const VEHICLE_PARTNERS = ["Passenger Car", "SUV", "Pickup Truck", "Heavy Truck", "Van", "Bus", "Motorcycle", "First Responder Vehicle"];
    const OTHER_PARTNERS = ["Other, see Narrative", "Other Fixed Object", "Animal", "Pole / Tree", "Non-Motorist: Cyclist", "Non-Motorist: Other",
      "Non-Motorist: Pedestrian", "Non-Motorist: Scooter - Skateboard"];
    const waymo = appJson(`INCIDENT_DATA.filter(r => r.helmer === "Waymo").map(r => ({ month: monthKeyFromIncidentLabel(r.date), partner: r.crashWith,
      still: r.speed === 0 && SV_STATIONARY.has(r.svMovement), partnerMoving: !SV_STATIONARY.has(r.cpMovement), injured: INJURY_SEVERITIES.has(r.severity),
      twentieths: Math.round(r.fault.faultfrac * FAULT_GRID) }))`);
    const unlisted = [...new Set(waymo.map(r => r.partner))].filter(p => !VEHICLE_PARTNERS.includes(p) && !OTHER_PARTNERS.includes(p));
    const kind = r => r.still && VEHICLE_PARTNERS.includes(r.partner) && r.partnerMoving && !r.injured;
    const mass = rows => rows.reduce((a, r) => a + r.twentieths, 0) / app("FAULT_GRID");
    const before = waymo.filter(r => r.month < k.before && kind(r));
    const yearFrom = `${+k.before.slice(0, 4) - 1}${k.before.slice(4)}`;
    const year = waymo.filter(r => r.month >= yearFrom && r.month < k.before);
    const fault = 100 * mass(before) / before.length, share = 100 * mass(year.filter(kind)) / mass(year);
    // The kind's and the other reports' counts per million of Waymo's miles
    // in the twelve months before the exemption and in the months of
    // k.after, to a decimal, and the words that rest on them: beyond the
    // others' fall the kind fell by more than a third and under a half, and
    // had it fallen only as they did there would be about a quarter (a fifth
    // to three tenths) more reports, so that much fewer miles per incident.
    const perMillion = (from, to, f) => waymo.filter(r => r.month >= from && r.month <= to && f(r)).length / span("waymo", from, to).reduce((a, r) => a + r.vmt / 1e6, 0);
    const others = r => !kind(r), lastBefore = iso(Date.parse(`${k.before}-01`) - DAY).slice(0, 7);
    const [k0, k1] = [[yearFrom, lastBefore], k.after ?? ["", ""]].map(([a, b]) => perMillion(a, b, kind)), [o0, o1] = [[yearFrom, lastBefore], k.after ?? ["", ""]].map(([a, b]) => perMillion(a, b, others));
    const beyond = 1 - k1 / k0 / (o1 / o0), lower = 1 - (k1 + o1) / (k0 * o1 / o0 + o1);
    return [...(same(k.perMillion, [k0, k1].map(x => round(x, 1))) && same(k.othersPerMillion, [o0, o1].map(x => round(x, 1))) ? [] :
        [`per million miles Waymo's reports of that kind go ${k0} -> ${k1} and its others ${o0} -> ${o1} from the year before ${k.before} to ${JSON.stringify(k.after)}; SGO_EXEMPT_KIND says ${JSON.stringify([k.perMillion, k.othersPerMillion])}`]),
      ...(beyond > 1 / 3 && beyond < 1 / 2 && lower > 0.2 && lower < 0.3 ? [] : [`that kind fell ${100 * beyond}% beyond the others' fall, and with it falling only as they did Waymo's miles per incident would be ${100 * lower}% lower: not "more than a third" and "about a quarter"`]),
      ...unlisted.map(p => `Waymo's crash partner ${JSON.stringify(p)} is listed neither as a motor vehicle nor as another kind`),
      ...(Math.round(fault) === k.faultPct ? [] : [`Waymo's ${before.length} crashes of the exempted kind before ${k.before} average ${fault.toFixed(2)}% fault, SGO_EXEMPT_KIND.faultPct says ${k.faultPct}`]),
      ...(Math.round(share) === k.massPct ? [] : [`they carried ${mass(year.filter(kind))} of Waymo's ${mass(year)} at-fault mass from ${yearFrom} to the month before ${k.before}, ${share.toFixed(2)}%; SGO_EXEMPT_KIND.massPct says ${k.massPct}`])];
  },
  // Each company's incidents in parking facilities, their share of its
  // at-fault count, and the injury crashes among them: the text carries them
  // all.
  "humans-parking-lots": () => {
    const text = texts.get("humans-parking-lots") ?? "", figures = text.replace(/,(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    const rows = appJson(`INCIDENT_DATA.map(r => ({ helmer: r.helmer, road: r.road, fault: Math.round(r.fault.faultfrac * FAULT_GRID), injured: INJURY_SEVERITIES.has(r.severity) }))`);
    const inLot = r => pv("roadwayClass")[r.road] === "parking", mass = rs => rs.reduce((a, r) => a + r.fault, 0);
    const want = appJson("ADS_HELMERS").flatMap(h => {
      const own = rows.filter(r => r.helmer === h), lot = own.filter(inLot);
      return [lot.length, own.length, Math.round(100 * mass(lot) / mass(own))];
    });
    const hurt = [rows.filter(r => r.injured && inLot(r)).length, rows.filter(r => r.injured).length];
    return [...want, ...hurt].every(n => figures.includes(n)) ? [] : [`the text does not carry each of ${JSON.stringify([...want, ...hurt])} (per company: incidents in parking facilities, incidents, those facilities' percent of the at-fault count; then injury crashes in them and in all)`];
  },
  // The bands the text describes: the low edge is the all-incidents one (every
  // crash the driver's fault) and the high edge a million miles over the
  // claims rate. And Waymo's at-fault crashes per million miles by the page's
  // fault values, over every counted month, which the text sets against its
  // claims rate: carried to two decimals, and larger.
  "humans-at-fault": () => {
    const v = valuesOf("humans-at-fault"), figures = texts.get("humans-at-fault").replace(/,(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g).map(Number);
    const fault = appJson(`INCIDENT_DATA.filter(r => r.helmer === "Waymo").map(r => Math.round(r.fault.faultfrac * FAULT_GRID))`).reduce((a, x) => a + x, 0) / app("FAULT_GRID");
    const counted = appJson(`vmtRows.filter(r => r.helmer === "Waymo").map(r => r.month)`);
    const rate = fault / lineRows("waymo").filter(r => counted.includes(r.month)).reduce((a, r) => a + r.vmt / 1e6, 0);
    return [...["HumansAV", "HumansUS"].flatMap(cohort => {
      const all = band("all", cohort), b = band("atfault", cohort);
      return b.lo === all.lo && within(b.hi, 1e6 / claimsRate(cohort), 0.005) ? [] : [`${cohort}: at-fault ${b.lo}-${b.hi}, all incidents from ${all.lo}, one claim every ${1e6 / claimsRate(cohort)} miles`];
    }), ...(figures.includes(round(rate, 2)) && rate > v.waymoClaims ? [] : [`Waymo's fault values give ${rate} at-fault crashes per million miles, which the text does not carry or which is not above its ${v.waymoClaims} claims`])];
  },
  // The crash the text calls an alleged fatality is in the OTHER file, coded
  // Consumer; and the counts the text gives for Tesla are the page's own and
  // the page's own plus those reports'.
  "incidents-other-files": () => {
    const v = valuesOf("incidents-other-files"), text = texts.get("incidents-other-files"), fatal = pv("otherFatal");
    const own = appJson(`INCIDENT_DATA.filter(r => r.helmer === "Tesla").map(r => ({ hosp: HOSPITALIZATION_SEVERITIES.has(r.severity), airbag: r.airbagAny }))`);
    const [hosp, airbag] = [own.filter(r => r.hosp).length, own.filter(r => r.airbag).length];
    const figures = text.match(/\d+/g).map(Number);
    return [...(fatal.length === 1 && fatal[0][1] === "Consumer" ? [] : [`NHTSA's OTHER file's alleged fatalities in Austin in July 2026 are ${JSON.stringify(fatal)}`]),
      ...[hosp, hosp + v.transports, airbag, airbag + v.airbags].filter(n => !figures.includes(n)).map(n => `the text does not carry ${n}, of Tesla's hospitalization+ ${hosp} and airbag ${airbag} counts and the same with those reports`)];
  },
  // Waymo's crashes the page counts as serious or worse through the hub
  // release's month.
  "humans-hub-areas": () => {
    const n = appJson(`INCIDENT_DATA.filter(r => r.helmer === "Waymo" && SERIOUS_INJURY_SEVERITIES.has(r.severity) && monthKeyFromIncidentLabel(r.date) <= ${JSON.stringify(valuesOf("humans-hub-areas").through ?? "")}).length`);
    return texts.get("humans-hub-areas").match(/\d+/g).map(Number).includes(n) ? [] : [`the text does not carry the page's ${n}`];
  },
  "incidents-operator-scope": () => [
    ...(same(pv("operatorScope"), { "Tesla, Inc.": ["In-Vehicle (Commercial / Test)", "None", "Remote (Commercial / Test)"], "Waymo LLC": ["None", "Remote (Commercial / Test)"], "Zoox, Inc.": ["None", "Remote (Commercial / Test)"] }) ? [] : [`the counted modes are ${JSON.stringify(pv("operatorScope"))}`]),
    ...pv("operatorOverrides").filter(id => !id.startsWith("30270-")).map(id => `${id} is not a Waymo report`)],
  "incidents-remote-driving": () => pv("teleop").filter(id => !id.startsWith("13781-")).map(id => `${id} is not a Tesla report`),
  // The page's preprint records are the list's preprints (the text counts
  // the records, data/incidents.js; the list, data/slurp.py).
  "incidents-preprints": () => {
    const records = app(`INCIDENT_DATA.filter(r => r.preprint === true).length`);
    return records === pv("listCounts")[1] ? [] : [`data/incidents.js holds ${records} preprint records, the company list ${pv("listCounts")[1]} preprints`];
  },
  "incidents-latest-filing": () => pv("splits") === 1 && pv("superseded") === 1 ? [] : [`${pv("splits")} split crashes and ${pv("superseded")} re-filings, not one each`],
  // "Unknown" has the class of "Street", a road, and not "Parking Lot"'s, in
  // data/slurp.py's table; and the page's table, whose parking facilities the
  // text lists, is that table.
  "incidents-stationary": () => {
    const table = pv("roadwayClass"), page = appJson("ROADWAY_CLASS");
    return table.Unknown === table.Street && table.Street !== table["Parking Lot"] && same(Object.entries(page).sort(), Object.entries(table).sort()) ? [] :
      [`data/slurp.py ROADWAY_CLASS ${JSON.stringify(table)} does not class "Unknown" with "Street" and apart from "Parking Lot", or the page's table differs: ${JSON.stringify(page)}`];
  },
  // The crash the text names: Waymo's fatal crash of January 2025 in San
  // Francisco, stored with the narrative's count, which is under the outside
  // one.
  "incidents-fatal-fraction": () => {
    const v = valuesOf("incidents-fatal-fraction");
    const got = appJson(`INCIDENT_DATA.filter(r => r.reportId === "30270-9724").map(r => ({helmer: r.helmer, date: r.date, city: r.city, severity: r.severity, vehicles: r.vehiclesInvolved}))`);
    return same(got, [{ helmer: "Waymo", date: "JAN-2025", city: "San Francisco", severity: "Fatality", vehicles: v.narrative }]) && v.narrative < v.outside ? [] :
      [`report 30270-9724 is ${JSON.stringify(got)}, not Waymo's fatal crash of January 2025 in San Francisco with ${v.narrative} vehicles, fewer than the outside reports' ${v.outside}`];
  },
  "incidents-severity": () => {
    const s = appJson("SEVERITY_INFO");
    return s.Serious.hosp === true && s["Minor W/ Hospitalization"].hosp === true && s["Moderate W/ Hospitalization"].hosp === true &&
      s.Minor.injury === true && s.Moderate.injury === true && s.Minor.hosp === undefined && s.Moderate.hosp === undefined ? [] : ["SEVERITY_INFO does not read 'W/ Hospitalization' and a bare 'Serious' as a transport and a bare 'Minor' and 'Moderate' as an injury without one"];
  },
  // The crashes whose severity police gave are the two the rule's text and
  // Tempe's tell, each with a link to the page its words were read at; and the
  // text gives how many of the searched reports are left at the guess.
  "incidents-police-severity": () => {
    const said = pv("policeSaid"), text = texts.get("incidents-police-severity"), both = text + texts.get("incidents-police-tempe");
    const left = pv("policeSearched") - Object.keys(said).length;
    const told = appJson(`INCIDENT_DATA.filter(r => r.policeSeverity === true).map(r => [r.secondOf ?? r.reportId, r.helmer, r.date, r.city, r.severity])`).sort();
    const tempe = ["30270-13817", "Waymo", "JAN-2026", "Tempe", "Serious W/ Hospitalization"], vegas = ["30610-16953", "Zoox", "SEP-2026", "Las Vegas", "Minor W/ Hospitalization"];
    return [...(same(told, [tempe, tempe, vegas]) && same(Object.keys(said).sort(), ["30270-13817", "30610-16953"]) && same(pv("madeSerious"), ["30270-13817"]) ? [] :
        [`police gave the severity of ${JSON.stringify(Object.keys(said))}, stored as ${JSON.stringify(told)}, and reviews made ${JSON.stringify(pv("madeSerious"))} serious, where the texts tell of Waymo's Tempe crash, for two cars, and Zoox's in Las Vegas`]),
      ...Object.entries(said).filter(([, [, page]]) => !both.includes(`](${page})`)).map(([rid, [, page]]) => `the texts do not link ${page}, where police's words on ${rid} were read`),
      ...(textFigures(text).includes(left) ? [] : [`the text does not carry ${left}, the searched reports that police words did not settle`])];
  },
  // Tempe's text links the news report that points the other way too (its
  // three people "in stable condition"), which the panel's reviewers asked
  // for, and carries Waymo's serious injury+ multiple in the default window,
  // its median, and the same with the crash's cars out of their month's count,
  // with its 95% interval (reworked here from the month series, where the page
  // takes them off the window's count).
  "incidents-police-tempe": () => {
    const text = texts.get("incidents-police-tempe"), figures = textFigures(text);
    const multiples = appJson(`(() => {
      const from = fullMonthSeries.months.indexOf(DEFAULT_START_MONTH), human = METRIC_BY_KEY.seriousInjury.humanMPI.HumansAV;
      const multiple = taken => {
        const series = sliceSeries(fullMonthSeries, from, fullMonthSeries.months.length - 1);
        for (const r of taken) series.points.find(p => p.month === monthKeyFromIncidentLabel(r.date)).helmers.Waymo.incidents.seriousInjury -= 1;
        return multiplierInterval(monthlySummaryRows(series).find(r => r.helmer === "Waymo").mpiEstimates.seriousInjury, human);
      };
      const {median, lo, hi} = multiple(INCIDENT_DATA.filter(r => r.helmer === "Waymo" && r.policeSeverity === true && r.severity.startsWith("Serious")));
      return [multiple([]).median, median, lo, hi].map(ratioShown);
    })()`);
    return [...["https://www.abc15.com/news/region-southeast-valley/tempe/multi-vehicle-crash-involving-waymo-cars-shuts-down-baseline-road-in-tempe"].filter(page => !text.includes(`](${page})`))
        .map(page => `the text does not link ${page}, the report on Tempe that points the other way`),
      ...multiples.filter(x => !figures.includes(x)).map(x => `the text does not carry ${x}, of Waymo's serious injury+ multiple since ${app("DEFAULT_START_MONTH")} and the one without Tempe, its median and interval: ${JSON.stringify(multiples)}`)];
  },
  // The band's inputs in crashla.js are the source figures the provenance
  // qual pins, and the band is Uber's and Lyft's rates over FARS 2024's
  // vehicles per fatal crash (to its three significant figures).
  // Waymo's counted crashes with a passenger aboard and with none, by
  // data/slurp.py's class of the filed belt field, and the share of each in
  // which someone alleged an injury: the text carries all four figures, and
  // the gap between the two shares is wider than INSIDE_ONLY's largest share
  // for injury crashes would give, as it says. Then the share of its California
  // crashes with none over the months of the filed miles beside it, within two
  // points of theirs, since the text says that they agree; the span of
  // INSIDE_ONLY over the metrics it is above 0 for; and Waymo's injury multiple
  // over only the miles and crashes with a passenger aboard, from the default
  // window's start, to a tenth (since 2026-12-25).
  "humans-occupancy": () => {
    const cls = pv("paxClass"), v = valuesOf("humans-occupancy"), inside = appJson("INSIDE_ONLY"), start = app("DEFAULT_START_MONTH");
    const rows = appJson(`INCIDENT_DATA.filter(r => r.helmer === "Waymo").map(r => ({ belted: r.belted, state: r.state, month: monthKeyFromIncidentLabel(r.date), injured: INJURY_SEVERITIES.has(r.severity) }))`);
    const split = crashes => ["present", "none"].map(kind => crashes.filter(r => cls[r.belted] === kind));
    const [aboard, empty] = split(rows).map(crashes => ({ n: crashes.length, pct: round(100 * crashes.filter(r => r.injured).length / crashes.length, 1) }));
    const [caRider, caEmpty] = split(rows.filter(r => r.state === "CA" && r.month >= v.from && r.month <= v.to)).map(c => c.length);
    const caPct = round(100 * caEmpty / (caRider + caEmpty), 1);
    const shares = Object.values(inside).filter(s => s.hi > 0), span = [Math.min(...shares.map(s => s.lo)), Math.max(...shares.map(s => s.hi))].map(x => Math.round(100 * x));
    const [rider, none] = split(rows.filter(r => r.month >= start)), counted = appJson(`vmtRows.filter(r => r.helmer === "Waymo").map(r => r.month)`);
    const miles = lineRows("waymo").filter(r => r.month >= start && counted.includes(r.month)).reduce((a, r) => a + r.vmt, 0), b = band("injury", "HumansAV");
    const occupied = round(miles * rider.length / (rider.length + none.length) / rider.filter(r => r.injured).length / Math.sqrt(b.lo * b.hi), 1);
    const want = [aboard.n, aboard.pct, empty.n, empty.pct, caPct, ...span, occupied];
    const figures = texts.get("humans-occupancy").replace(/,(?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g).map(Number);
    return [...(empty.pct < aboard.pct * (1 - inside.injury.hi) ? [] : [`an injury is alleged in ${aboard.pct}% of Waymo's crashes with a passenger aboard and ${empty.pct}% of those with none, no wider a gap than INSIDE_ONLY's ${inside.injury.hi}`]),
      ...(Math.abs(caPct - v.emptyMiles) <= 2 ? [] : [`${caPct}% of Waymo's California crash reports over ${v.from} to ${v.to} had no passenger, against ${v.emptyMiles}% of its miles there`]),
      ...want.filter(x => !figures.includes(x)).map(x => `the text does not carry ${x}, of ${JSON.stringify({ aboard, empty, caPct, span, occupied })}`)];
  },
  "humans-rideshare-fatal-basis": () => {
    const rates = appJson("RIDESHARE_FATALITY_RATES"), fars = appJson("FARS_2024_FATAL_CRASHES");
    const reports = constOf(HUMANS, "RIDESHARE_REPORTS"), source = constOf(HUMANS, "FARS2024_FATAL");
    const lyft = reports.lyft.years.reduce((n, [deaths]) => n + deaths, 0) / reports.lyft.years.reduce((n, [deaths, rate]) => n + deaths / rate, 0);
    const b = band("fatality", "HumansRideshare"), factor = source.vehicles / source.crashes;
    return rates.uber === reports.uber.rate && within(rates.lyft, lyft, 1e-12) && fars.vehicles === source.vehicles && fars.crashes === source.crashes
      && within(b.lo, 1e8 / lyft * factor, 0.005) && within(b.hi, 1e8 / reports.uber.rate * factor, 0.005) ? [] :
      [`crashla.js's rates ${JSON.stringify(rates)} and FARS counts ${JSON.stringify(fars)} against ${HUMANS}'s ${JSON.stringify({ uber: reports.uber.rate, lyft })} and ${JSON.stringify({ vehicles: source.vehicles, crashes: source.crashes })}; the band ${b.lo}-${b.hi} against ${1e8 / lyft * factor}-${1e8 / reports.uber.rate * factor}`];
  },
  "model-prior": () => {
    // Jeffreys: with no incidents the rate times the miles is Gamma(1/2, 1),
    // half a chi-square of one degree of freedom (its 97.5%, 2.5% and 50%
    // points 5.023886187, 0.000982069117 and 0.454936423).
    const got = appJson(`[0.975, 0.025, 0.5].map(p => 1 / gammaquant(mixtureComponents(0, null)[0].a, 1, p))`);
    const want = [5.023886187314888, 0.0009820691171752583, 0.454936423119572].map(x => 2 / x);
    return got.every((g, i) => within(g, want[i], 1e-6)) ? [] : [`the prior's multiples ${got}, half a chi-square gives ${want}`];
  },
  "model-miles-prior": () => {
    const r = appJson(`(() => { const s = splitPriorSigmas(55000, 170000, 340000), nodes = vmtPriorNodes(55000, 170000, 340000, 1);
      const split = nodes.lnv.indexOf(s.mu, 1); const pLo = s.sigmaLo / (s.sigmaLo + s.sigmaHi);
      return {pLo, below: 2 * pLo * normalCdf(-(s.mu - Math.log(55000)) / s.sigmaLo), above: 2 * (1 - pLo) * normalCdf(-(Math.log(340000) - s.mu) / s.sigmaHi),
        lowHalf: nodes.w.slice(0, split).reduce((a, b) => a + b, 0)}; })()`);
    const ratio = Math.log(170000 / 55000) / Math.log(340000 / 170000);
    return within(1 - r.below - r.above, 0.95, 0.001 / 0.95) && within(r.below / r.above, ratio, 1e-9) && within(r.lowHalf, r.pLo, 1e-6) ? [] :
      [`the band [55,000, 170,000, 340,000]: ${(1 - r.below - r.above).toFixed(5)} between its edges, the outside split ${(r.below / r.above).toFixed(4)} (its sides' widths ${ratio.toFixed(4)}), the low half's nodes ${r.lowHalf} of the weight (want ${r.pLo})`];
  },
  "growth-band-reading": () => {
    const r = appJson(`(() => { const c = FLEET_FORECAST.find(f => f.helmer === "Zoox").components[0], b = c.parts[0];
      return {lo: componentAt(c, Math.log(b.lo)).p, hi: componentAt(c, Math.log(b.hi)).q, sides: Math.log(b.best / b.lo) / Math.log(b.hi / b.best)}; })()`);
    return within(1 - r.lo - r.hi, 0.9, 0.001 / 0.9) && within(r.lo / r.hi, r.sides, 1e-6) ? [] : [`Zoox's fleet band holds ${1 - r.lo - r.hi} between its edges, the outside split ${r.lo / r.hi} (its sides' widths ${r.sides})`];
  },
  // The projected month's exit pace holds the newest counter reading's
  // stated rate (until 2026-12-15 the second base's) plus the monitor-aboard
  // miles per day. Of the robotaxi scenarios' daily miles on the
  // forecast date, scenario A's low edge alone lies below that rate (the
  // text says the miles a day fall along it; a scenario re-authored above the
  // start, or another edge under it, turns this red until the text follows).
  "growth-tesla-path": () => {
    const start = appJson("TESLA_PATH_START"), day = iso(Date.parse(start.day) - DAY);
    const rate = counterRule.last.pace + constOf(EVERY_MODE, "MONITOR_ABOARD") / daysIn(day.slice(0, 7));
    const under = appJson(`TESLA_ROBOTAXI_SCENARIOS.flatMap((s, i) => ["lo", "best", "hi"].filter(edge => s[edge] < TESLA_PATH_START.milesPerDay).map(edge => i + " " + edge))`);
    return [...(Math.abs(start.milesPerDay - rate) <= 1 ? [] :
        [`TESLA_PATH_START runs at ${start.milesPerDay} miles a day from ${start.day}; the newest counter reading's pace held through ${day} plus the monitor-aboard miles a day gives ${rate}`]),
      ...(same(under, ["0 lo"]) ? [] : [`the scenario edges (TESLA_ROBOTAXI_SCENARIOS: scenario index and edge) below the path's starting rate of ${start.milesPerDay} miles a day are ${JSON.stringify(under)}, where the text names scenario A's low edge alone`])];
  },
  "growth-tesla-weights": () => app("TESLA_EYES_OFF.weight") === constOf(MARKET, "C_WEIGHT") ? [] : [`TESLA_EYES_OFF.weight ${app("TESLA_EYES_OFF.weight")}, the judged C_WEIGHT ${constOf(MARKET, "C_WEIGHT")} (quals/tesla-forecast-inputs.qual.mjs)`],
};
for (const [id, check] of Object.entries(CLAIMS)) {
  if (!byId.has(id)) problems.push(`4 claims: no entry ${id}`);
  else problems.push(...check().map(p => `4 claims: ${id}: ${p}`));
}

// --- 5. Where ---------------------------------------------------------------
{
  const readme = fs.readFileSync("data/README.md", "utf8");
  const headings = [...readme.matchAll(/^#{1,6} (.+)$/gm)].map(m => m[1].trim());
  for (const e of entries) for (const [file, names] of e.where) {
    const list = names === "" ? [] : names.split(", ");
    const where = `5 where: ${e.id} ${file} ${JSON.stringify(names)}`;
    if (!fs.existsSync(file)) { problems.push(`${where}: no such file`); continue; }
    if (file === "crashla.js") problems.push(...list.filter(n => app(`typeof ${n}`) === "undefined").map(n => `${where}: crashla.js defines no ${n}`));
    else if (file.endsWith(".py")) problems.push(...list.filter(n => py.attrs[file][n] !== true).map(n => `${where}: ${file} has no attribute ${n}`));
    else if (file.startsWith("quals/")) {
      const src = fs.readFileSync(file, "utf8");
      problems.push(...list.filter(n => !constDeclarations(file).has(n) && !new RegExp(`^(?:function|let|var)\\s+${n}\\b`, "m").test(src)).map(n => `${where}: ${file} declares no ${n} at its top level`));
    } else if (file === "data/README.md") problems.push(...list.filter(n => !headings.includes(n)).map(n => `${where}: data/README.md has no heading ${JSON.stringify(n)}`));
    else if (file === "data/vmt.csv") {
      const m = /^(\w+)(?: (\d{4}-\d{2}) – (\d{4}-\d{2}))?$/.exec(names);
      const months = m === null ? [] : lineRows(m[1]).map(r => r.month);
      if (m === null || months.length === 0 || (m[2] !== undefined && !(months.includes(m[2]) && months.includes(m[3]) && m[2] <= m[3]))) problems.push(`${where}: not a line of data/vmt.csv, or months of it ("<line> <YYYY-MM> – <YYYY-MM>")`);
    } else if (file.endsWith(".json")) {
      const json = JSON.parse(fs.readFileSync(file, "utf8"));
      problems.push(...list.filter(n => !(Array.isArray(json) && json.every(x => n in x))).map(n => `${where}: not a key of every entry of ${file}`));
    } else problems.push(...list.map(n => `${where}: names ${n} in a file this qual does not read`));
  }
}

// --- 6. Registries ----------------------------------------------------------
{
  const bands = appJson("METRIC_DEFS.flatMap(m => Object.keys(m.humanMPI).map(c => m.key + ' ' + c))").sort();
  const described = [...entries].flatMap(e => (e.bands ? JSON.parse(JSON.stringify(e.bands)) : []).map(([m, c]) => `${m} ${c}`));
  problems.push(...bands.filter(b => described.filter(d => d === b).length !== 1).map(b => `6 registries: the human band ${b} is in ${described.filter(d => d === b).length} entries' bands, not one`));
  problems.push(...described.filter(d => !bands.includes(d)).map(d => `6 registries: an entry's bands name ${d}, no human band`));
  const tables = appJson(`Object.entries({FLEET_FORECAST, MILES_FORECAST, RIDES_FORECAST}).flatMap(([t, rows]) => rows.map(r => t + " " + r.helmer))`);
  const forecasts = [...entries].flatMap(e => (e.forecasts ? JSON.parse(JSON.stringify(e.forecasts)) : []).map(([t, h]) => `${t} ${h}`));
  problems.push(...tables.filter(t => !forecasts.includes(t)).map(t => `6 registries: no entry's forecasts describe ${t}`));
  problems.push(...forecasts.filter(f => !tables.includes(f)).map(f => `6 registries: an entry's forecasts name ${f}, no forecast`));
  const TEXT_CONSTANTS = ["TESLA_MILES_PER_CAR_DAY", "TESLA_MILES_PER_RIDE", "TESLA_RIDE_BASIS", "TESLA_ROBOTAXI_SCENARIOS", "TESLA_EYES_OFF",
    "TESLA_PATH_START", "GROWTH_FORECAST_DATE", "FLEET_HISTORY", "RIDES_HISTORY", "RIDESHARE_WORST", "RIDESHARE_BEST", "PRE_SERIES_OFFSET",
    "DISPERSION_LIMITS", "FAULT_GRID", "SEVERITY_INFO", "CI_MASS_DEFAULT_PCT", "RIDESHARE_FATALITY_RATES", "FARS_2024_FATAL_CRASHES", "ROADWAY_CLASS",
    "SGO_EXEMPT_KIND", "INSIDE_ONLY"];
  const sources = [...entries].map(e => e.text.toString());
  problems.push(...TEXT_CONSTANTS.filter(c => !sources.some(s => new RegExp(`\\b${c}\\b`).test(s))).map(c => `6 registries: no entry's text reads ${c}`));
}

// --- 7. Months --------------------------------------------------------------
{
  const spans = [...entries].flatMap(e => Object.entries(e.covers ? JSON.parse(JSON.stringify(e.covers)) : {}).map(([line, [from, to]]) => ({ id: e.id, line, from, to })));
  for (const s of spans) {
    const csvLine = Object.keys(LINES).find(l => LINES[l] === s.line);
    const months = csvLine === undefined ? [] : lineRows(csvLine).map(r => r.month);
    if (!(months.includes(s.from) && months.includes(s.to) && s.from <= s.to)) problems.push(`7 months: ${s.id} covers ${s.line} ${s.from}-${s.to}, not months of that line`);
  }
  const uncovered = csvRows.filter(r => !spans.some(s => s.line === LINES[r.line] && r.month >= s.from && r.month <= s.to));
  if (uncovered.length > 0) problems.push(`7 months: no entry covers ${uncovered.map(r => `${r.line} ${r.month}`).join(", ")} (each new month needs the entry for its estimate method to cover it)`);
}

// --- 8. Constants -----------------------------------------------------------
const REASONS = { path: "a file or folder", url: "an address fetched", format: "the form of a file or record", measured: "a measured figure or date",
  guard: "a check that stops a run", tripwire: "a pattern that stops a run for review", regex: "a pattern", reviewed: "a reviewed list behind a check",
  scope: "which companies or files the page reads", correction: "a reviewed data fix that moves no figure", derived: "computed from other constants",
  check: "a qual's own copy or check", unit: "a unit", internal: "a run setting",
  future: "a rule for months no row holds yet (such a row needs an entry to cover it: check 7)" };
const NOT_ASSUMPTIONS = {
  "data/slurp.py": {
    DATA_DIR: "path", ROOT_DIR: "path", SNAPSHOT_DIR: "path", LEGACY_SNAPSHOT_PATHS: "path", NHTSA_ADS_CSV_URL: "url", NHTSA_ADS_ARCHIVE_URL: "url",
    NHTSA_ADAS_CSV_URL: "url", NHTSA_OTHER_CSV_URL: "url",
    NHTSA_DATA_THROUGH_DATE: "measured", INCIDENT_JS: "path", VMT_JS: "path", VMT_MASTER: "path", FAULT_INPUT: "path", FAULT_CSV_FIELDS: "format",
    FAULT_MASTER_FIELDS: "format", FIELDS: "format", KEY_MAP: "format", CONTACT_AREA_LABELS: "format", CONTACT_AREA_NARRATIVE_TESTS: "guard",
    CONTACT_AREA_MIN_MATCHES: "guard", HELMER_SHORT: "scope", NARRATIVE_BOILERPLATE: "format", NARRATIVE_UNCHANGED_PREAMBLE: "format",
    NARRATIVE_MOJIBAKE: "format", NARRATIVE_TYPOS: "format", NARRATIVE_AIRBAG_CORRECTION: "format", LOCATION_OVERRIDE: "correction",
    PAX_NO: "format", PAX_BELTED: "format", PAX_BELT_UNSTATED: "format", PAX_CLASS: "format", OCCUPANCY_PATTERN: "tripwire",
    OCCUPANCY_LANGUAGE_REVIEWED: "reviewed", AIRBAG_PATTERN: "tripwire", AIRBAG_LANGUAGE_REVIEWED: "reviewed", SECOND_INVOLVEMENT_SUFFIX: "format", SECOND_AV_PATTERN: "tripwire", SECOND_AV_REVIEWED: "reviewed",
    ARCHIVE_COLUMN_MAP: "format", ARCHIVE_ABSENT_COLUMNS: "format", NHTSA_SOURCES: "url", NON_ADS_SOURCES: "url", LIST_COLUMNS: "format",
    LIST_NO_CONTACT_AREA: "format", XLSX_NS: "format", XLSX_EPOCH: "format", FAULT_GRID: "guard",
    MONTH_ABBR_TO_NUM: "format", EXPECTED_REPORT_TYPES: "guard", NEGATIVE_FILING_TYPES: "format", EXPECTED_DRIVER_TYPES: "guard",
    EXPECTED_SEVERITIES: "guard", EXPECTED_HELMERS: "guard", TELEOP_PATTERN: "tripwire",
    // the hub watch at the end of a run by hand (quals/hub-watch.qual.mjs): the
    // page and the month of the files Waymo's rows rest on, which
    // quals/waymo-vmt-provenance.qual.mjs holds to the newest anchor
    WAYMO_HUB: "guard",
    SECOND_INVOLVEMENT_COLUMNS: "format", SECOND_INVOLVEMENT_CONTACTS: "format", SERIES_COMPANY: "format", DERIVED_SERIES_REPORTS: "format",
    SAFETY_DRIVER_PATTERN: "tripwire", INCIDENT_DATE_RE: "regex", SUBMISSION_DATE_RE: "regex",
  },
  "data/faultrate.py": {
    REASON_MAX: "format", WORKERS: "internal", ATTEMPTS: "guard", CRITERION: "path", RATINGS: "path", RATING_FIELDS: "format", SCHEMA: "format",
    COMPANIES: "format", COMPANY_RE: "regex", ANY_COMPANY_RE: "regex", CASE_FORMAT: "format", SECOND_LINE: "format", NOT_STATED: "format",
  },
  "data/waymo_vmt.py": { ROOT: "path", ALLOCATION_NOTE: "format", EARLY_NOTE: "format" },
  [CAMERA]: { MONTHS: "scope", DAY: "unit", CST: "unit", K: "derived", CAMERA: "derived", SPAN: "derived", D: "derived", COUNTED: "derived",
    READ: "derived", LAST: "derived", AUSTIN: "derived", PACE_WEEK_GAP: "check" },
  [ZOOX]: {
    CA_DMV: "measured", CPUC_NOV_2025: "measured", CPUC_DEC_2025: "measured", CPUC: "measured", LAST_CPUC_MONTH: "derived", M: "derived",
    N: "derived", CA: "derived", LV_DAYS: "derived", U_MAY: "derived", B: "derived", T: "derived", M25: "derived", LV: "derived",
    SHAPES: "check", M26: "derived", FIRST: "derived", AHEAD: "derived", SERIES: "check",
  },
  [WAYMO]: { OFFSET: "check", Q3_MONTHS: "scope", GROUPS: "reviewed", Z: "unit", DAY: "unit", GHOST_BAND: "future" },
};
{
  const whereNames = {};
  for (const e of entries) for (const [file, names] of e.where) {
    whereNames[file] ??= new Set();
    for (const n of names.split(", ").filter(x => x !== "")) whereNames[file].add(n);
  }
  const upper = { ...py.upper };
  for (const file of [CAMERA, ZOOX, WAYMO]) upper[file] = [...constDeclarations(file).keys()].filter(n => /^[A-Z][A-Z0-9_]*$/.test(n));
  for (const [file, names] of Object.entries(upper)) {
    const named = whereNames[file] ?? new Set(), listed = NOT_ASSUMPTIONS[file] ?? {};
    problems.push(...names.filter(n => !named.has(n) && !(n in listed)).map(n => `8 constants: ${file} ${n} is named in no entry's where and not listed in NOT_ASSUMPTIONS`));
    problems.push(...Object.keys(listed).filter(n => !names.includes(n)).map(n => `8 constants: NOT_ASSUMPTIONS lists ${file} ${n}, which it does not declare`));
    problems.push(...Object.keys(listed).filter(n => named.has(n)).map(n => `8 constants: NOT_ASSUMPTIONS lists ${file} ${n}, which an entry's where names`));
    problems.push(...Object.entries(listed).filter(([, r]) => !(r in REASONS)).map(([n, r]) => `8 constants: ${file} ${n}'s reason ${JSON.stringify(r)} is not one of ${Object.keys(REASONS).join(", ")}`));
  }
  problems.push(...Object.keys(NOT_ASSUMPTIONS).filter(f => !(f in upper)).map(f => `8 constants: NOT_ASSUMPTIONS lists ${f}, which this qual does not read`));
}

// --- 9. Credit and links ----------------------------------------------------
let links = 0;
{
  for (const [id, text] of texts) {
    const outside = text.replace(LINK, " ");
    problems.push(...[...outside.matchAll(/(?:https?:\/\/|www\.)\S*|\b[\w-]+\.(?:com|org|gov|net|es)\b\S*/g)].map(m => `9 links: ${id}: the address ${JSON.stringify(m[0])} stands outside a link`));
    for (const m of text.matchAll(LINK)) {
      links++;
      if (!new RegExp(`^${DRAWN_LINK.source}$`).test(m[0])) problems.push(`9 links: ${id}: ${m[0]} is not a form the page draws`);
      if (/robotaxitracker\.com/.test(m[2]) && !(m[1] === m[2] && /Robotaxi Tracker/.test(text))) problems.push(`9 links: ${id}: ${m[0]} must show its address as its text, in a text naming Robotaxi Tracker`);
    }
  }
  const pageForm = new RegExp(`^${app("RATIONALE_LINK.source")}$`);
  problems.push(...[...texts].flatMap(([id, text]) => [...text.matchAll(LINK)].filter(m => !pageForm.test(m[0])).map(m => `9 links: ${id}: ${m[0]} does not fit crashla.js's RATIONALE_LINK`)));
}

for (const p of problems) console.error(p);
assert.ok(problems.length === 0,
  `Replicata: load crashla.js in a DOM stub, render the assumptions section (renderAssumptions) and read ASSUMPTIONS against INVENTORY, DOC, CLAIMS and NOT_ASSUMPTIONS in this qual, data/vmt.csv, data/waymo-ca.csv, data/waymo-ca-sources.json, data/README.md, the Python builders (one python3 run) and the quals the entries cite.
Expectata: the structure, render, inventory, values, claims, where pairs, registries, month coverage, constants and links of this qual's header (1-9).
Resultata: ${problems.length} problems:
${problems.join("\n")}`);

// --- 10. In Chromium, Firefox and WebKit -------------------------------------
// Each text run in the section: inside AI text (an .ai-text element in the
// list) or not, its color and fill, its AI text's own decoration, and for a
// run outside AI text the nearest element at or above it drawing a dotted
// underline.
const scan = () => {
  const probe = document.createElement("span");
  probe.style.color = "var(--ai-ink)";
  document.body.appendChild(probe);
  const aiInk = getComputedStyle(probe).color;
  probe.remove();
  const dotted = s => /\bunderline\b/.test(s.getPropertyValue("text-decoration-line")) && s.getPropertyValue("text-decoration-style") === "dotted";
  const dottedAt = el => { for (let e = el; e !== null; e = e.parentElement) if (dotted(getComputedStyle(e))) return e.tagName.toLowerCase() + (e.id ? "#" + e.id : ""); return null; };
  const list = document.getElementById("assumptions-list");
  const runs = [];
  const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
    if (n.textContent.trim() === "") continue;
    const el = n.parentElement, ai = el.closest(".ai-text"), s = getComputedStyle(el);
    const inAi = ai !== null && list.contains(ai);
    runs.push({ text: n.textContent.trim().slice(0, 30), ai: inAi, tag: el.tagName, color: s.color, fill: s.getPropertyValue("-webkit-text-fill-color"),
      aiDotted: inAi ? dotted(getComputedStyle(ai)) : null, dottedAt: inAi ? null : dottedAt(el) });
  }
  return { aiInk, forced: matchMedia("(forced-colors: active)").matches, runs,
    rows: list.querySelectorAll("tr[id^='assumption-']").length };
};
const marks = (tag, r) => [
  ...r.runs.filter(x => x.ai && !x.aiDotted).map(x => `${tag} AI text ${JSON.stringify(x.text)} is not dotted-underlined`),
  ...r.runs.filter(x => !x.ai && x.dottedAt !== null).map(x => `${tag} ${x.tag} ${JSON.stringify(x.text)} sits under a dotted underline (${x.dottedAt})`),
  ...(r.runs.some(x => x.ai) && r.runs.some(x => !x.ai) ? [] : [`${tag} the section's runs are all ${r.runs.some(x => x.ai) ? "AI text" : "plain"}`]),
];
const inks = (tag, r) => [
  ...r.runs.filter(x => x.fill !== x.color).map(x => `${tag} ${JSON.stringify(x.text)} is filled ${x.fill}, drawn ${x.color}`),
  ...r.runs.filter(x => x.ai && x.color !== r.aiInk).map(x => `${tag} AI text ${JSON.stringify(x.text)} is drawn ${x.color}, not the AI ink ${r.aiInk}`),
  ...r.runs.filter(x => !x.ai && x.color === r.aiInk).map(x => `${tag} ${x.tag} ${JSON.stringify(x.text)} is drawn in the AI ink`),
];
// (d) The tables' fit and their where cells, at each width: each table's box
// against its width; for each row's where cell (its last cell), the
// characters a line it holds room for (its content box's width over its
// text's mean character width: the sum of the characters' boxes over their
// count), and the first line break that falls between two word characters of
// its text (a line starts where a character's box sits more than 2 px below
// the last box before it; the character before the break is read from the
// text, so a break at a space is none). 641 px is the narrowest width at
// which the column sits beside its text (style.css: below 40rem it goes
// under it). At 320 px the column held room for about 5-8 characters a line
// and split 92 of 95 rows' names, and at 1200 px it split 17-26 (until
// 2026-11-20).
const WIDTHS = [1200, 641, 375, 320];
const WHERE_MIN_CHARS = 16;
const whereLayout = () => {
  const list = document.getElementById("assumptions-list");
  const range = document.createRange();
  const cells = [...list.querySelectorAll("tr[id^='assumption-']")].map(tr => {
    const cell = tr.cells[tr.cells.length - 1];
    let lines = 0, top = null, last = "", split = null, drawn = 0, width = 0;
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
      for (let i = 0; i < n.textContent.length; i++) {
        range.setStart(n, i); range.setEnd(n, i + 1);
        const box = [...range.getClientRects()].find(r => r.width > 0);
        const ch = n.textContent[i];
        if (box !== undefined) { drawn++; width += box.width; }
        if (box !== undefined && (top === null || box.top > top + 2)) {
          if (top !== null && split === null && /\w/.test(last) && /\w/.test(ch)) split = `${last}|${ch}`;
          lines++;
          top = box.top;
        }
        last = ch;
      }
    }
    const s = getComputedStyle(cell);
    const room = cell.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    return { id: tr.id, lines, split, room: room / (width / drawn) };
  });
  return { cells, wraps: [...list.querySelectorAll(".table-wrap")].map(w => ({ id: w.firstElementChild.id, scroll: w.scrollWidth, client: w.clientWidth })) };
};
const layoutProblems = (tag, m) => [
  ...m.wraps.filter(w => w.scroll > w.client).map(w => `${tag} #${w.id} is ${w.scroll} px wide in its ${w.client} px box`),
  ...m.cells.filter(c => c.lines === 0).map(c => `${tag} #${c.id}'s where cell draws no line`),
  ...m.cells.filter(c => c.split !== null).map(c => `${tag} #${c.id}'s where cell breaks a line inside a name (${c.split})`),
  ...m.cells.filter(c => !(c.room >= WHERE_MIN_CHARS)).map(c => `${tag} #${c.id}'s where cell has room for ${c.room.toFixed(1)} characters a line, under ${WHERE_MIN_CHARS}`),
];
// For the pass line: the room of the narrowest where cell.
const narrowest = m => `room for ${Math.min(...m.cells.map(c => c.room)).toFixed(1)} characters a line or more`;
const server = await serveRepo();
const browserProblems = [], seen = [];
const assumptionCount = [...entries].length;
for (const [engine, launcher] of Object.entries(ENGINES)) {
  const browser = await launcher.launch();
  const page = await openPage(browser, server.url + DEF, { viewport: { width: 1200, height: 900 } });
  const tag = `[${engine}]`;
  // (a)
  const order = await page.evaluate(() => [...document.querySelectorAll("section.collapsible")].map(s => s.id));
  const at = order.indexOf("sec-assumptions");
  if (!(at > 0 && order[at - 1] === "sec-summary" && order[at + 1] === "sec-sanity")) browserProblems.push(`${tag} the sections are ${order.join(", ")}`);
  const state = () => page.evaluate(() => ({ collapsed: document.getElementById("sec-assumptions").classList.contains("collapsed"),
    x: new URL(location.href).searchParams.get("x") ?? "" }));
  await page.locator("#sec-assumptions .sec-toggle").click();
  const shut = await state();
  if (!(shut.collapsed && shut.x.split(".").includes("assumptions"))) browserProblems.push(`${tag} a click on the heading leaves ${JSON.stringify(shut)}, want it collapsed and x= listing assumptions`);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(drawnAll);
  const kept = await state();
  if (!(kept.collapsed && kept.x.split(".").includes("assumptions"))) browserProblems.push(`${tag} reloaded, the section reads ${JSON.stringify(kept)}, want it still collapsed`);
  await page.locator("#sec-assumptions .sec-toggle").click();
  const open = await state();
  if (open.collapsed || open.x.split(".").includes("assumptions")) browserProblems.push(`${tag} a second click leaves ${JSON.stringify(open)}, want it open and x= without assumptions`);
  // (b), (d)
  const own = await page.evaluate(scan);
  if (own.forced) browserProblems.push(`${tag} the page is in forced colors before any emulation`);
  if (own.rows !== assumptionCount) browserProblems.push(`${tag} the section draws ${own.rows} rows, ASSUMPTIONS holds ${assumptionCount}`);
  browserProblems.push(...marks(tag, own), ...inks(tag, own));
  // (d) at each width, on a page of its own
  const layouts = [];
  for (const width of WIDTHS) {
    const at = await openPage(browser, server.url + DEF, { viewport: { width, height: 900 } });
    const m = await at.evaluate(whereLayout);
    browserProblems.push(...layoutProblems(`${tag} [${width} px]`, m), ...at.errors.map(e => `${tag} [${width} px] page error: ${e}`));
    layouts.push(`${width} px: ${narrowest(m)}`);
    await at.context().close();
  }
  // (c) The entries' own links, and one more drawn by the app's own
  // rationaleHtml into the first entry's text cell for this check (removed
  // after it), so the check reads a link in the section's cells whatever the
  // entries hold (open question 39 may take Robotaxi Tracker's links out).
  const realLinks = await page.locator("#assumptions-list .ai-text a").count();
  const added = await page.evaluate(() => {
    const cell = document.querySelector("#assumptions-list tr[id^='assumption-'] td.ai-text");
    const span = document.createElement("span");
    span.id = "assumptions-qual-link";
    span.innerHTML = " " + rationaleHtml("[data/README.md, Ghost months](data/#ghost-months)");
    cell.appendChild(span);
    return span.querySelectorAll("a").length;
  });
  if (added !== 1) browserProblems.push(`${tag} rationaleHtml drew ${added} links from one markdown link`);
  const linkCount = realLinks + added;
  for (let i = 0; i < linkCount; i++) {
    const link = page.locator("#assumptions-list .ai-text a").nth(i);
    const read = () => link.evaluate(a => {
      const probe = document.createElement("span"); probe.style.color = "var(--ai-ink)"; document.body.appendChild(probe);
      const ink = getComputedStyle(probe).color; probe.remove();
      const s = getComputedStyle(a);
      return { text: a.textContent, ink, color: s.color, line: s.textDecorationLine, style: s.textDecorationStyle, hovered: a.matches(":hover") };
    });
    await page.mouse.move(0, 0);
    const rest = await read();
    await link.hover();
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 250)))));
    const hover = await read();
    for (const [when, l] of [["at rest", rest], ["hovered", hover]]) {
      if (l.color !== l.ink) browserProblems.push(`${tag} link ${JSON.stringify(l.text)} ${when} is drawn ${l.color}, not the AI ink ${l.ink}`);
      if (!(/\bunderline\b/.test(l.line) && l.style === "solid")) browserProblems.push(`${tag} link ${JSON.stringify(l.text)} ${when} is decorated "${l.line} ${l.style}", want a solid underline`);
    }
    if (!hover.hovered) browserProblems.push(`${tag} link ${JSON.stringify(hover.text)}: the pointer is on it but it does not match :hover`);
  }
  await page.evaluate(() => document.getElementById("assumptions-qual-link").remove());
  await page.mouse.move(0, 0);
  // (b) in forced colors: the marks only
  await page.emulateMedia({ forcedColors: "active" });
  const forced = await page.evaluate(scan);
  if (!forced.forced) browserProblems.push(`${tag} matchMedia does not report forced colors after emulateMedia({forcedColors: "active"})`);
  browserProblems.push(...marks(`${tag} [forced colors]`, forced));
  // (e)
  browserProblems.push(...page.errors.map(e => `${tag} page error: ${e}`));
  seen.push(`${engine} ${own.rows} rows, ${own.runs.length} text runs, ${realLinks} links and one added; ${layouts.join("; ")}`);
  await browser.close();
}
await server.close();
// The engines this run drove, by name (quals/browser.mjs ENGINES; until
// 2026-11-20 the pass line named all three whatever ran).
const ENGINE_NAMES = { chromium: "Chromium", firefox: "Firefox", webkit: "WebKit" };
assert.ok(Object.keys(ENGINES).every(e => e in ENGINE_NAMES), `quals/browser.mjs ENGINES holds an engine this qual has no name for: ${Object.keys(ENGINES)}`);
const engineList = new Intl.ListFormat("en-GB", { type: "conjunction" }).format(Object.keys(ENGINES).map(e => ENGINE_NAMES[e]));
for (const p of browserProblems) console.error(p);
assert.ok(browserProblems.length === 0,
  `Replicata: load the default view in ${engineList} at 1200x900; read the sections' order; click the assumptions heading, reload, click it again; read every text run in #assumptions-list and each link in its AI text at rest and hovered; then emulate forced colors and read the runs again; and at ${WIDTHS.join(", ")} px wide read each table's box and each where cell's lines.
Expectata: #sec-assumptions right after #sec-summary and right before #sec-sanity; collapsed with x= listing assumptions after the click and the reload, open with x= dropping it after the second click; one row per entry; AI text drawn in the AI ink and dotted-underlined, every other run in another ink and under no dotted underline (in forced colors, the same marks); each link in the AI ink at rest and hovered, with a solid underline; at each width no table wider than its box, no where cell breaking a line inside a name, and each where cell with room for at least ${WHERE_MIN_CHARS} characters a line; no page errors.
Resultata: ${browserProblems.length} problems:
${browserProblems.join("\n")}`);

console.log(`qual pass: the assumptions section lists ${assumptionCount} entries in ${groups.length} groups; ${Object.values(counts).reduce((a, b) => a + b, 0)} values match their sources (${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(", ")}), ${Object.keys(CLAIMS).length} entries' words and live figures their claims; every data/vmt.csv line-month is covered, every human band and forecast described, every builder and model-qual constant classified, ${links} links in the page's forms; ${seen.join("; ")}: AI text in the AI ink with a dotted underline, its links solid-underlined in it, nothing else in it or dotted, in ${engineList}`);
