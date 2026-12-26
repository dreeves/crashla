// What police said, where NHTSA's record leaves a severity unknown
// (2026-12-25; the human's "ok" to "Should the page adopt that rule and show
// where this crash's severity comes from?", after a panel of five had agreed
// on the rule: AGENTS.md, ledger 2026-12-25 (later 2) and (later 3)).
//
// The rule, one for every company: NHTSA's severity field and the report's
// own narrative decide wherever they say how badly anyone was hurt. Where the
// field says Unknown and the narrative says only that someone was taken to a
// hospital, what police said about that crash decides, whether the press or
// the company passes it on, and every such report is searched for it. Police
// calling an injury serious, severe, critical or life-threatening make it
// Serious W/ Hospitalization; with no words that say how bad it was, the crash
// keeps the page's convention, Minor W/ Hospitalization.
//
// Spec:
//   1. Recounted from the newest snapshots and data/incidents.js, apart from
//      slurp's own check: the reports filed Unknown that are stored as a
//      hospital transport are exactly the ones data/slurp.py's two tables
//      name, each in one of them. POLICE_SEVERITY holds a report whose
//      severity police gave, POLICE_SILENT one that was searched and stays on
//      the convention; an entry is (police's words, the page they were read
//      at), both empty in POLICE_SILENT where the search found none. And no
//      report filed Unknown whose narrative says someone was transported is
//      stored as anything but a hospital transport (it would be searched by
//      nobody).
//   2. The stored severity follows the words. In POLICE_SEVERITY it is Serious
//      W/ Hospitalization where they call an injury serious, severe, critical
//      or life-threatening, and Minor W/ Hospitalization where they call it
//      minor; words that do neither ("non-life-threatening", "in stable
//      condition") settle nothing, so their report is in POLICE_SILENT, where
//      every report is stored Minor W/ Hospitalization. (An injury the police
//      code for a suspected serious one covers without any of those words, a
//      broken leg, say, turns this red: add its words to SERIOUS here.)
//   3. slurp.check_police_severity stops the run, before anything is written,
//      on a report filed Unknown and stored as a hospital transport that no
//      search covers, on one in both tables, on an entry for a report whose
//      filing gives a severity (police words never replace one), and on a
//      silent report stored as more than the convention.
//   4. A record whose severity police gave carries `policeSeverity: true`, a
//      second AV of the same crash too, and no other record does.
//   5. The incident browser leads such a row's narrative with the label of the
//      record mark for that field (RECORD_MARKS; the label is read from the
//      app, its words are not), and the page refuses any other value of it.
//   6. The page's list of assumptions states the rule, its sources and its
//      effect: quals/assumptions-list.qual.mjs, incidents-police-severity.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { appScript } from "./load-app.mjs";
import { SLURP_OFFLINE_PY } from "./slurp-offline.mjs";

const NEW = "synthetic-transport";
const py = SLURP_OFFLINE_PY + String.raw`
NEW = ${JSON.stringify(NEW)}
out = {'defined': [name for name in ('POLICE_SEVERITY', 'POLICE_SILENT', 'check_police_severity') if hasattr(slurp, name)]}
if len(out['defined']) < 3:
    print(json.dumps(out)); raise SystemExit
SAID, SILENT, STORED = slurp.POLICE_SEVERITY, slurp.POLICE_SILENT, slurp.SEVERITY_OVERRIDE
out['said'], out['silent'] = SAID, SILENT

# 1. The recount: each stored report's severity beside its latest filing's.
latest = {}
for r in slurp.filed_incident_rows(ROWS):
    if r['Report ID'] not in latest or int(r['Report Version']) > int(latest[r['Report ID']]['Report Version']):
        latest[r['Report ID']] = r
records = [r for name in ('INCIDENT_DATA', 'PENDING_INCIDENT_DATA')
           for r in json.loads(_segment(TEXT['incidents.js'], f'/* {name}_START */', f'/* {name}_END */'))]
out['records'] = len(records)
out['unknown'] = {r['reportId']: {'stored': r['severity'], 'transported': 'transported' in latest[r['reportId']]['Narrative']}
                  for r in records if 'secondOf' not in r and latest[r['reportId']]['Highest Injury Severity Alleged'].strip() == 'Unknown'}
out['marked'] = sorted(r['reportId'] for r in records if 'policeSeverity' in r)
out['markedWant'] = sorted(r['reportId'] for r in records if r.get('secondOf', r['reportId']) in SAID)
out['markedValues'] = sorted({json.dumps(r['policeSeverity']) for r in records if 'policeSeverity' in r})

# 3. The check itself, with one thing changed in the tables at a time.
def verdict(**patch):
    saved = {k: getattr(slurp, k) for k in patch}
    for k, v in patch.items(): setattr(slurp, k, v)
    try:
        slurp.check_police_severity(); return ''
    except AssertionError as e:
        return str(e)[:1500]
    finally:
        for k, v in saved.items(): setattr(slurp, k, v)
without = lambda table, rid: {k: v for k, v in table.items() if k != rid}
FOUND = ('a synthetic statement: critical injuries', 'https://example.org/')
base_stored = {'s-said': ('Unknown', 'Serious W/ Hospitalization'), 's-silent': ('Unknown', 'Minor W/ Hospitalization'),
               's-hurt': ('Unknown', 'Minor W/O Hospitalization'), 's-filed': ('Minor', 'Minor W/ Hospitalization')}
small = lambda said={'s-said': FOUND}, silent={'s-silent': ('', '')}, **stored: verdict(
    POLICE_SEVERITY=said, POLICE_SILENT=silent, SEVERITY_OVERRIDE={**base_stored, **{k.replace('_', '-'): v for k, v in stored.items()}})
out['passes'] = {'the tables as they are': verdict(), 'one report police spoke of and one searched in vain': small(),
                 'police words that make a transport minor': small(s_said=('Unknown', 'Minor W/ Hospitalization'))}
out['stops'] = {
    'a transport nobody searched': [small(silent={}), 's-silent'],
    'a report in both tables': [small(silent={'s-silent': ('', ''), 's-said': ('', '')}), 's-said'],
    'police words on a report with no transport': [small(said={'s-said': FOUND, 's-hurt': FOUND}), 's-hurt'],
    'police words on a report whose filing gives a severity': [small(said={'s-said': FOUND, 's-filed': FOUND}), 's-filed'],
    'a search entry for a report with no stored severity': [small(silent={'s-silent': ('', ''), 's-none': ('', '')}), 's-none'],
    'a silent report stored as serious': [small(s_silent=('Unknown', 'Serious W/ Hospitalization')), 's-silent'],
    'a silent report stored as moderate': [small(s_silent=('Unknown', 'Moderate W/ Hospitalization')), 's-silent'],
}

# 3 and 4. main(), offline: a new in-scope report of the data-through month,
# filed Unknown, whose narrative states a transport, rated so that the stop on
# an unrated incident cannot be the one that names it.
t = template(slurp.NHTSA_DATA_THROUGH_DATE[:7])
fault_line = [l for l in TEXT['faultfrac.csv'].split('\n') if l.startswith(t['Report ID'] + ',')]
assert len(fault_line) == 1, ('one data/faultfrac.csv row for the template', t['Report ID'], len(fault_line))
rated = TEXT['faultfrac.csv'].rstrip('\n') + '\n' + NEW + fault_line[0][len(t['Report ID']):] + '\n'
report = clone(t, NEW, **{'Highest Injury Severity Alleged': 'Unknown', 'Narrative': t['Narrative'] + ' The driver of the synthetic car was transported to a hospital with unknown injuries.'})
def run(stored, **police):
    res = run_main([report], fault_text=rated, SEVERITY_OVERRIDE=dict(STORED, **{NEW: ('Unknown', stored)}), **police)
    every = {r['reportId']: r for r in (res['incidents'] or []) + (res['pending'] or [])}
    return {'stop': res['stop'][:1500], 'changed': res['changed'], 'severity': every.get(NEW, {}).get('severity'),
            'marked': sorted(rid for rid, r in every.items() if 'policeSeverity' in r)}
out['unsearched'] = run('Minor W/ Hospitalization')
out['searched'] = run('Minor W/ Hospitalization', POLICE_SILENT=dict(SILENT, **{NEW: ('', '')}))
out['found'] = run('Serious W/ Hospitalization', POLICE_SEVERITY=dict(SAID, **{NEW: FOUND}))
print(json.dumps(out))
`;
const run = spawnSync("python3", ["-B", "-c", py], { cwd: new URL("..", import.meta.url), encoding: "utf8", maxBuffer: 1 << 28 });
assert.equal(run.status, 0,
  `Replicata: read data/slurp.py's two tables of what police said, call its check of them and run its main() offline on the newest snapshots.
Expectata: python exits 0.
Resultata: exit ${run.status}; ${run.stderr.slice(-1500)}`);
const S = JSON.parse(run.stdout.trim().split("\n").at(-1));
assert.equal(S.defined.length, 3,
  `Replicata: read POLICE_SEVERITY, POLICE_SILENT and check_police_severity in data/slurp.py.
Expectata: the reports filed Unknown with a stated hospital transport whose severity police gave, those searched in vain, and the check that every such report is in one of the two.
Resultata: defined: ${JSON.stringify(S.defined)}.`);

// 1. Every such report is in one table, and nothing else is.
const problems = [];
const tables = { POLICE_SEVERITY: S.said, POLICE_SILENT: S.silent };
const transports = Object.keys(S.unknown).filter(rid => S.unknown[rid].stored.endsWith(" W/ Hospitalization")).sort();
const searched = [...Object.keys(S.said), ...Object.keys(S.silent)].sort();
if (JSON.stringify(searched) !== JSON.stringify(transports)) problems.push(
  `the tables name ${JSON.stringify(searched)}; the ${transports.length} reports filed Unknown and stored as a hospital transport are ${JSON.stringify(transports)}`);
problems.push(...Object.entries(S.unknown).filter(([, r]) => r.transported && !r.stored.endsWith(" W/ Hospitalization"))
  .map(([rid, r]) => `${rid}, filed Unknown, says someone was transported and is stored as ${JSON.stringify(r.stored)}`));
const wellFormed = ([words, page]) => words.trim() === words && words !== "" && /^https:\/\/\S+$/.test(page);
for (const [name, table] of Object.entries(tables)) for (const [rid, entry] of Object.entries(table)) {
  const empty = entry.length === 2 && entry[0] === "" && entry[1] === "";
  if (!(entry.length === 2 && wellFormed(entry)) && !(name === "POLICE_SILENT" && empty)) problems.push(`${name} ${rid} is ${JSON.stringify(entry)}`);
}
assert.deepEqual(problems, [],
  `Replicata: list the reports of data/incidents.js (${S.records} records) whose latest filing gives the severity as Unknown, and data/slurp.py's POLICE_SEVERITY and POLICE_SILENT.
Expectata: the two tables together name each of them that is stored as a hospital transport, once, and no other report; every one whose narrative says someone was transported is stored so; and each entry is (police's words, the https address they were read at), both empty only in POLICE_SILENT.
Resultata: ${problems.length} problems:\n${problems.join("\n")}`);

// 2. The severity the words give.
const SERIOUS = /(?<!non[- ])\b(?:serious|severe|critical|life[- ]threatening)/i, MINOR = /\bminor\b/i;
const stored = rid => S.unknown[rid].stored;
const settled = words => SERIOUS.test(words) ? "Serious W/ Hospitalization" : MINOR.test(words) ? "Minor W/ Hospitalization" : null;
const unlike = [
  ...Object.entries(S.said).filter(([rid, [words]]) => settled(words) !== stored(rid)).map(([rid, [words]]) => `POLICE_SEVERITY ${rid}, stored ${JSON.stringify(stored(rid))}: ${JSON.stringify(words)}`),
  ...Object.entries(S.silent).filter(([rid, [words]]) => settled(words) !== null || stored(rid) !== "Minor W/ Hospitalization").map(([rid, [words]]) => `POLICE_SILENT ${rid}, stored ${JSON.stringify(stored(rid))}: ${JSON.stringify(words)}`)];
assert.deepEqual(unlike, [],
  `Replicata: read each report's police words beside its stored severity.
Expectata: in POLICE_SEVERITY, words that call an injury serious, severe, critical or life-threatening beside Serious W/ Hospitalization, and words that call it minor beside Minor W/ Hospitalization; in POLICE_SILENT, no such words, beside Minor W/ Hospitalization, the page's convention.
Resultata: ${unlike.join("; ")}.`);

// 3. The check, alone and in main().
const loud = Object.entries(S.passes).filter(([, stop]) => stop !== "");
assert.deepEqual(loud, [],
  `Replicata: call slurp.check_police_severity on these tables: ${Object.keys(S.passes).join("; ")}.
Expectata: none stops the run.
Resultata: stopped: ${JSON.stringify(Object.fromEntries(loud))}.`);
const quiet = Object.entries(S.stops).filter(([, [stop, rid]]) => !(/POLICE_S/.test(stop) && stop.includes(rid)));
assert.deepEqual(quiet, [],
  `Replicata: call slurp.check_police_severity on synthetic tables, one fault at a time: ${Object.keys(S.stops).join("; ")}.
Expectata: each stops the run, naming the report and the tables.
Resultata: no such stop for ${JSON.stringify(Object.fromEntries(quiet))}.`);
assert.ok(/POLICE_S/.test(S.unsearched.stop) && S.unsearched.stop.includes(NEW) && S.unsearched.changed.length === 0,
  `Replicata: run slurp.main() offline on the newest snapshots plus a new report filed Unknown (${NEW}) whose narrative says a driver was transported to a hospital, with a SEVERITY_OVERRIDE entry and nothing in either police table.
Expectata: the run stops, naming the report and the tables, and writes nothing: it has not been searched.
Resultata: ${S.unsearched.stop === "" ? "completed" : JSON.stringify(S.unsearched.stop.slice(0, 400))}; rewrote ${JSON.stringify(S.unsearched.changed)}.`);
const now = JSON.stringify(S.markedWant);
assert.ok(S.searched.stop === "" && S.searched.severity === "Minor W/ Hospitalization" && JSON.stringify(S.searched.marked) === now,
  `Replicata: run it again with the report in POLICE_SILENT, ("", "").
Expectata: the run completes; the report is stored Minor W/ Hospitalization, and the records that carry policeSeverity are those of the crashes in POLICE_SEVERITY, a second AV's too: ${now}.
Resultata: ${S.searched.stop === "" ? "completed" : "stopped: " + JSON.stringify(S.searched.stop.slice(0, 300))}; stored ${JSON.stringify(S.searched.severity)}; the field is on ${JSON.stringify(S.searched.marked)}.`);
assert.ok(S.found.stop === "" && S.found.severity === "Serious W/ Hospitalization" && JSON.stringify(S.found.marked) === JSON.stringify([...S.markedWant, NEW].sort()),
  `Replicata: run it once more with police words for the report in POLICE_SEVERITY and Serious W/ Hospitalization in SEVERITY_OVERRIDE.
Expectata: the run completes; the report is stored as serious and carries policeSeverity too.
Resultata: ${S.found.stop === "" ? "completed" : "stopped: " + JSON.stringify(S.found.stop.slice(0, 300))}; stored ${JSON.stringify(S.found.severity)}; the field is on ${JSON.stringify(S.found.marked)}.`);

// 4. The records as committed.
assert.deepEqual([S.marked, S.markedValues], [S.markedWant, S.markedWant.length > 0 ? ["true"] : []],
  `Replicata: list the records of data/incidents.js that carry policeSeverity, and its values.
Expectata: true on every record of a crash in POLICE_SEVERITY, a second AV's record too (its secondOf names the report), and on no other: ${JSON.stringify(S.markedWant)} (regenerate data/incidents.js: data/README.md, Regeneration).
Resultata: ${JSON.stringify(S.marked)}, values ${S.markedValues.join(", ")}.`);

// 5. The incident browser's label, and the page's check of the field.
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this._html = ""; this.classList = { toggle() { return false; } }; }
  set textContent(v) { this._html = esc(v); }
  get textContent() { return this._html; }
  set innerHTML(v) { this._html = v; this.children = []; }
  get innerHTML() { return this._html; }
  appendChild(c) { this.children.push(c); return c; }
  replaceChildren(...c) { this.children = c; }
  addEventListener() {}
  setAttribute() {}
  querySelector() { return new El("td"); }
}
const nodes = new Map();
const app = vm.createContext({ console, Math, document: {
  getElementById: id => nodes.get(id) || (nodes.set(id, new El("div")), nodes.get(id)),
  createElement: tag => new El(tag), activeElement: new El("body") } });
// data/incidents.js first, as on the page: the record check reads its ROADWAY_CLASS.
vm.runInContext(fs.readFileSync("data/incidents.js", "utf8"), app, { filename: "data/incidents.js" });
vm.runInContext(appScript, app, { filename: "crashla.js" });
// A stored Waymo record with no mark of its own; a copy of it whose severity
// police gave; and that copy's second AV: what slurp writes for such a crash.
const MARKS = JSON.parse(vm.runInContext("JSON.stringify(RECORD_MARKS)", app));
const all = JSON.parse(vm.runInContext("JSON.stringify([...INCIDENT_DATA, ...PENDING_INCIDENT_DATA])", app));
const plain = all.find(r => r.helmer === "Waymo" && !["secondOf", "preprint", "narrativeOf", "policeSeverity"].some(field => r[field] !== undefined));
assert.ok(plain, "Replicata: pick a stored Waymo record with no mark. Expectata: one. Resultata: none.");
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const [abbr, year] = plain.date.split("-");
const marked = { ...plain, reportId: NEW, incidentId: NEW, policeSeverity: true };
const second = { ...marked, reportId: `${NEW}-B`, secondOf: NEW };
app.SAMPLE = [plain, marked, second];
app.MONTH = `${year}-${String(MONTHS.indexOf(abbr) + 1).padStart(2, "0")}`;
vm.runInContext(`
incidents = SAMPLE;
faultData = buildFaultDataFromIncidents(incidents);
vmtRows = [{helmer: "Waymo", month: MONTH, vmtMin: 1, vmtBest: 1, vmtMax: 1}];
activeSeries = { months: [MONTH] };
renderTable();
`, app);
const mark = MARKS.filter(m => m.field === "policeSeverity"), labels = MARKS.map(m => m.label);
assert.ok(mark.length === 1 && typeof mark[0].label === "string" && mark[0].label.trim() !== "" && new Set(labels).size === labels.length,
  `Replicata: read crashla.js's RECORD_MARKS, the incident browser's record marks.
Expectata: one mark for the field policeSeverity, with a label of its own.
Resultata: ${JSON.stringify(mark)} among the labels ${JSON.stringify(labels)}.`);
const label = esc(mark[0].label), secondLabel = esc(MARKS.find(m => m.field === "secondOf").label), narrative = esc(plain.narrative);
const shown = nodes.get("incidents-body").children.map(tr => (tr.innerHTML.match(/<span id="narr-text-[^"]*">([^<]*)/) || [])[1] ?? null);
const [ofPlain, ofMarked, ofSecond] = shown;
const opens = (text, wanted) => text !== null && text.endsWith(narrative) && JSON.stringify(labels.map(esc).filter(l => text.slice(0, -narrative.length).includes(l)).sort()) === JSON.stringify([...wanted].sort());
assert.ok(shown.length === 3 && ofPlain === narrative && opens(ofMarked, [label]) && opens(ofSecond, [label, secondLabel]),
  `Replicata: render the incident browser's rows for report ${plain.reportId}, for a copy of it that carries policeSeverity, and for that copy's second AV.
Expectata: the report's row shows its narrative alone; the copy's shows the policeSeverity mark's label before it, and the second AV's that label and the second AV's.
Resultata: label ${JSON.stringify(mark[0].label)}; the rows' narratives open ${JSON.stringify(shown.map(s => s && s.slice(0, 120)))}.`);
app.PLAIN = plain;
app.CASES = [["absent", {}, true], ["true", { policeSeverity: true }, true], ["false", { policeSeverity: false }, false],
  ["a string", { policeSeverity: "police" }, false], ["null", { policeSeverity: null }, false]].map(([name, fields, want]) => [name, { ...plain, reportId: NEW, ...fields }, want]);
const verdicts = JSON.parse(vm.runInContext(`JSON.stringify(CASES.map(([name, record, want]) => {
  let accepted = true;
  try { checkIncidentRecord(record, [PLAIN, record]); } catch (error) { accepted = false; }
  return [name, accepted, want];
}))`, app));
const wrong = verdicts.filter(([, accepted, want]) => accepted !== want).map(([name, accepted]) => `${name}: ${accepted ? "accepted" : "refused"}`);
assert.deepEqual(wrong, [],
  `Replicata: give crashla.js's checkIncidentRecord a record whose policeSeverity is, in turn: ${verdicts.map(([name]) => name).join("; ")}.
Expectata: accepted when the field is absent or true, refused otherwise.
Resultata: ${JSON.stringify(wrong)}.`);

console.log(`qual pass: each of the ${transports.length} reports filed Unknown with a stated hospital transport was searched for what police said of the injuries (they said how bad in ${Object.keys(S.said).length}: ${JSON.stringify(Object.fromEntries(Object.keys(S.said).map(rid => [rid, stored(rid)])))}); slurp stops on one that was not, on police words for a report whose filing gives a severity, and on a silent one stored as more than the convention; the ${S.marked.length} records whose severity police gave are marked in the incident browser`);
