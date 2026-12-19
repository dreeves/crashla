// A report filed with another report's narrative (2026-12-18; audit finding
// A5 of 2026-12-17, re-read against NHTSA's row).
//
// A narrative copy is a crash report whose narrative is, word for word, the
// narrative of another report of a different crash: its coded fields describe
// its own crash and its narrative the other report's. Waymo's 30270-17432
// (OCT-2026: Scottsdale, 16:14, the Waymo turning left at 19 mph, a heavy
// truck) was filed with the narrative of 30270-17431, the report numbered
// before it (Phoenix, 19:17, the Waymo stopped at a pedestrian beacon and
// rear-ended by a car). Until 2026-12-18 nothing noticed: the incident
// browser showed the Phoenix narrative under the Scottsdale crash, and the
// fault raters, told to go with the narrative where a field contradicts it,
// rated the Phoenix crash for it.
//
// Spec (the human, 2026-12-18: "ok", to an entry and a stop in data/slurp.py,
// a re-rating of the report on its coded fields alone and a label on its
// narrative in the incident browser):
//   1. In the newest snapshots, no two reports of different crashes by Waymo,
//      Tesla or Zoox carry one narrative, but the pairs data/slurp.py's
//      NARRATIVE_COPIES lists ({the copy: the report whose narrative it is}),
//      recounted here apart from slurp's own check. Where a listed copy's
//      narrative states a clock time, it is the other report's coded time,
//      not the copy's (an entry listed backwards).
//   2. slurp.check_narrative_copies stops the run on an unlisted pair,
//      whitespace aside, and on a listed entry that no longer holds (the
//      copy was re-filed with its own narrative, a report of the pair is not
//      filed, or the two are one crash); it passes two reports of one crash,
//      another company's report, and a narrative only an earlier version
//      shared. main() runs it before anything is written.
//   3. A listed copy's record carries `narrativeOf`, the other report's ID,
//      and is otherwise its own row's; no other record carries the field.
//      Once the copy is re-filed with its own narrative and its entry is
//      dropped, its record carries none.
//   4. The incident browser leads a narrative copy's narrative with the label
//      of the record mark for that field (RECORD_MARKS; the label is read
//      from the app, its words are not), and no other row's. The page
//      refuses a record whose narrativeOf is not another report's ID.
//   5. The fault raters' case for a narrative copy holds its coded fields and
//      none of the filed narrative: quals/fault-ratings.qual.mjs, which also
//      holds every rating on file to its report's current case.
//
// No check needs a live entry: when the copy is re-filed with its own
// narrative and its entry goes, the synthetic cases still cover the rule.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { appScript } from "./load-app.mjs";
import { SLURP_OFFLINE_PY } from "./slurp-offline.mjs";

const COPY = "synthetic-narrative-copy";
const py = SLURP_OFFLINE_PY + String.raw`
import re
COPY = ${JSON.stringify(COPY)}
out = {'table': getattr(slurp, 'NARRATIVE_COPIES', None), 'hasCheck': hasattr(slurp, 'check_narrative_copies')}
if out['table'] is None or not out['hasCheck']:
    print(json.dumps(out)); raise SystemExit
TABLE = slurp.NARRATIVE_COPIES

# 1. The recount: the newest filing of every report by the three companies,
# grouped by narrative (runs of whitespace as one space), each group's
# reports by crash (a report's Same Incident ID, or its own Report ID for a
# report SPLIT_SAME_INCIDENT_REPORTS lists).
latest = {}
for r in slurp.filed_incident_rows(slurp.newest_report_rows()):
    if r['Reporting Entity'].strip() in slurp.HELMER_SHORT and (
            r['Report ID'] not in latest or int(r['Report Version']) > int(latest[r['Report ID']]['Report Version'])):
        latest[r['Report ID']] = r
crash = lambda r: r['Report ID'] if r['Report ID'] in slurp.SPLIT_SAME_INCIDENT_REPORTS else r['Same Incident ID']
groups = collections.defaultdict(lambda: collections.defaultdict(list))
for rid, r in latest.items():
    groups[' '.join(r['Narrative'].split())][crash(r)].append(rid)
out['reports'] = len(latest)
out['shared'] = sorted(sorted(rid for rids in crashes.values() for rid in rids) for crashes in groups.values() if len(crashes) > 1)
def minutes(text):
    m = re.search(r'\b\d{1,2}:(\d{2})\s*[AaPp]\.?\s*[Mm]\b', text[:400])
    return None if m is None else m.group(1)
coded = lambda rid: latest[rid]['Incident Time (24:00)'].strip()[-2:]
out['direction'] = {copy: {'stated': minutes(latest[copy]['Narrative']), 'copy': coded(copy), 'owner': coded(owner)}
                    for copy, owner in TABLE.items() if copy in latest and owner in latest}

# 2. The check itself, on a few rows at a time.
def row(rid, iid, narrative, entity='Waymo LLC', version='1'):
    return {'Report ID': rid, 'Report Version': version, 'Same Incident ID': iid, 'Reporting Entity': entity, 'Narrative': narrative}
def verdict(rows, table):
    saved = slurp.NARRATIVE_COPIES
    slurp.NARRATIVE_COPIES = table
    try:
        slurp.check_narrative_copies(rows)
        return ''
    except AssertionError as e:
        return str(e)[:1500]
    finally:
        slurp.NARRATIVE_COPIES = saved
A, B = 'The AV stopped at a signal. A car struck its rear.', 'The AV turned left. A truck struck its side.'
spaced = '  The AV  stopped at a signal.\r\n\r\nA car struck\tits rear. '
one, two, three = row('s-1', 'i-1', A), row('s-2', 'i-2', A), row('s-3', 'i-3', A)
out['stops'] = {
    'two crashes, one narrative, no entry': verdict([one, two], {}),
    'the same, the copy spaced differently': verdict([one, row('s-2', 'i-2', spaced)], {}),
    'three crashes, one narrative, one entry': verdict([one, two, three], {'s-2': 's-1'}),
    'an entry whose copy now has its own narrative': verdict([one, row('s-2', 'i-2', B)], {'s-2': 's-1'}),
    'an entry whose copy was re-filed with its own narrative': verdict([one, two, row('s-2', 'i-2', B, version='2')], {'s-2': 's-1'}),
    'an entry whose other report is not filed': verdict([two], {'s-2': 's-1'}),
    'an entry whose copy is not filed': verdict([one], {'s-2': 's-1'}),
    'an entry for two reports of one crash': verdict([one, row('s-2', 'i-1', A)], {'s-2': 's-1'}),
    'an entry naming a third report while two others share the narrative': verdict([one, two, row('s-9', 'i-9', B)], {'s-2': 's-9'}),
}
out['passes'] = {
    'two crashes, one narrative, listed': verdict([one, two], {'s-2': 's-1'}),
    'the same, the copy spaced differently': verdict([one, row('s-2', 'i-2', spaced)], {'s-2': 's-1'}),
    'three crashes, one narrative, both copies listed': verdict([one, two, three], {'s-2': 's-1', 's-3': 's-1'}),
    'two reports of one crash': verdict([one, row('s-2', 'i-1', A)], {}),
    'two crashes, two narratives': verdict([one, row('s-2', 'i-2', B)], {}),
    'another company with the same narrative': verdict([one, row('s-2', 'i-2', A, entity='Transdev')], {}),
    'a narrative only an earlier version shared': verdict([one, two, row('s-2', 'i-2', B, version='2')], {}),
    'no rows': verdict([], {}),
}

# 2 and 3. main(), offline: a new in-scope report with the template's
# narrative, rated (so the stop on an unrated incident cannot be the one that
# names it).
t = template(slurp.NHTSA_DATA_THROUGH_DATE[:7])
fault_line = [l for l in TEXT['faultfrac.csv'].split('\n') if l.startswith(t['Report ID'] + ',')]
assert len(fault_line) == 1, ('one data/faultfrac.csv row for the template', t['Report ID'], len(fault_line))
rated = TEXT['faultfrac.csv'].rstrip('\n') + '\n' + COPY + fault_line[0][len(t['Report ID']):] + '\n'
copy = clone(t, COPY, Narrative=t['Narrative'])
own = clone(t, COPY)
listed = dict(TABLE, **{COPY: t['Report ID']})
records = lambda res: {r['reportId']: r for r in (res['incidents'] or []) + (res['pending'] or [])}
marked = lambda res: {rid: r['narrativeOf'] for rid, r in records(res).items() if 'narrativeOf' in r}
brief = lambda res: {'stop': res['stop'][:1500], 'changed': res['changed']}
out['template'] = t['Report ID']
out['ownNarrative'] = own['Narrative'] != t['Narrative']
out['unlisted'] = brief(run_main([copy], fault_text=rated))
with_entry = run_main([copy], fault_text=rated, NARRATIVE_COPIES=listed)
without = run_main([own], fault_text=rated)
strip = lambda rec: {k: v for k, v in (rec or {}).items() if k not in ('narrativeOf', 'narrative')}
out['listed'] = dict(brief(with_entry), marked=marked(with_entry), stored=COPY in records(with_entry),
                     sameNarrative=records(with_entry).get(COPY, {}).get('narrative') == records(with_entry).get(t['Report ID'], {}).get('narrative'),
                     restAsOwnRow=strip(records(with_entry).get(COPY)) == strip(records(without).get(COPY)) and COPY in records(without))
corrected = dict(copy, **{'Report Version': '2', 'Narrative': own['Narrative']})
out['corrected'] = brief(run_main([copy, corrected], fault_text=rated, NARRATIVE_COPIES=listed))
after = run_main([copy, corrected], fault_text=rated)
out['afterCorrection'] = dict(brief(after), marked=marked(after), stored=COPY in records(after))
out['unfiled'] = brief(run_main(NARRATIVE_COPIES=dict(TABLE, **{'no-such-report': t['Report ID']})))
base = run_main()
out['baseline'] = dict(brief(base), marked=marked(base),
                       expected={c: o for c, o in TABLE.items() if c in records(base)})
print(json.dumps(out))
`;
const run = spawnSync("python3", ["-B", "-c", py], { cwd: new URL("..", import.meta.url), encoding: "utf8", maxBuffer: 1 << 28 });
assert.equal(run.status, 0,
  `Replicata: read data/slurp.py's NARRATIVE_COPIES and run its narrative-copy check and its main() offline on the newest snapshots.
Expectata: python exits 0.
Resultata: exit ${run.status}; ${run.stderr.slice(-1500)}`);
const S = JSON.parse(run.stdout.trim().split("\n").at(-1));
assert.ok(S.table !== null && typeof S.table === "object" && S.hasCheck,
  `Replicata: read NARRATIVE_COPIES and check_narrative_copies in data/slurp.py.
Expectata: the reviewed table of reports filed with another report's narrative ({the copy: the report whose narrative it is}) and the check that reads it.
Resultata: NARRATIVE_COPIES ${JSON.stringify(S.table)}; check_narrative_copies ${S.hasCheck ? "defined" : "missing"}.`);

// 1. The newest snapshots hold no pair the table lacks, and no entry is backwards.
const pairs = Object.entries(S.table).map(pair => [...pair].sort()).sort();
assert.deepEqual(S.shared, pairs,
  `Replicata: take the newest filing of each of the ${S.reports} reports by Waymo, Tesla and Zoox in the newest snapshots (NHTSA's rows and the preprints) and group them by narrative, runs of whitespace as one space.
Expectata: no narrative is carried by reports of two different crashes, but the pairs NARRATIVE_COPIES lists: ${JSON.stringify(pairs)}.
Resultata: ${JSON.stringify(S.shared)}.`);
const backwards = Object.entries(S.direction).filter(([, d]) => d.stated !== null && d.stated === d.copy && d.stated !== d.owner).map(([copy]) => copy);
assert.deepEqual(backwards, [],
  `Replicata: for each NARRATIVE_COPIES entry, read the clock time its narrative states against the coded time of the entry's two reports.
Expectata: where the narrative states a time, it is not the copy's coded time while differing from the other report's (the narrative belongs to the report whose fields it fits).
Resultata: entries listed backwards: ${JSON.stringify(backwards)}; ${JSON.stringify(S.direction)}.`);

// 2. The check on a few rows.
const silent = Object.entries(S.stops).filter(([, stop]) => !/NARRATIVE_COPIES/.test(stop)).map(([name]) => name);
assert.deepEqual(silent, [],
  `Replicata: call slurp.check_narrative_copies on a few synthetic rows, once per case: ${Object.keys(S.stops).join("; ")}.
Expectata: each stops the run, naming NARRATIVE_COPIES.
Resultata: no such stop for ${JSON.stringify(Object.fromEntries(Object.entries(S.stops).filter(([name]) => silent.includes(name))))}.`);
const loud = Object.entries(S.passes).filter(([, stop]) => stop !== "");
assert.deepEqual(loud, [],
  `Replicata: call slurp.check_narrative_copies on a few synthetic rows, once per case: ${Object.keys(S.passes).join("; ")}.
Expectata: none stops the run.
Resultata: stopped: ${JSON.stringify(Object.fromEntries(loud))}.`);

// 2 and 3. main(): the stops come before anything is written, and the record carries the field.
assert.ok(S.ownNarrative,
  `Replicata: make a synthetic copy of report ${S.template} under a new Report ID with quals/slurp-offline.mjs's clone().
Expectata: the copy has a narrative of its own, as a report of another crash has.
Resultata: it carries the template's narrative.`);
assert.ok(/NARRATIVE_COPIES/.test(S.unlisted.stop) && S.unlisted.stop.includes(COPY) && S.unlisted.stop.includes(S.template) && S.unlisted.changed.length === 0,
  `Replicata: run slurp.main() offline on the newest snapshots plus a new in-scope, rated Waymo report (${COPY}) that carries report ${S.template}'s narrative under its own Same Incident ID.
Expectata: the run stops, naming both reports and NARRATIVE_COPIES, and writes nothing.
Resultata: ${S.unlisted.stop === "" ? "completed" : JSON.stringify(S.unlisted.stop.slice(0, 400))}; rewrote ${JSON.stringify(S.unlisted.changed)}.`);
assert.ok(S.listed.stop === "" && S.listed.stored && S.listed.marked[COPY] === S.template && S.listed.sameNarrative && S.listed.restAsOwnRow
    && JSON.stringify(Object.keys(S.listed.marked).sort()) === JSON.stringify([...Object.keys(S.baseline.expected), COPY].sort()),
  `Replicata: run the same with NARRATIVE_COPIES also listing ${COPY}: ${S.template}.
Expectata: the run completes; ${COPY}'s record carries narrativeOf ${JSON.stringify(S.template)} and the narrative as filed (the other report's), and is otherwise the record the same report gives with a narrative of its own; no record outside the table carries narrativeOf.
Resultata: ${S.listed.stop === "" ? "completed" : "stopped: " + JSON.stringify(S.listed.stop.slice(0, 300))}; stored ${S.listed.stored}; narrativeOf by record ${JSON.stringify(S.listed.marked)}; same narrative ${S.listed.sameNarrative}; rest as its own row ${S.listed.restAsOwnRow}.`);
assert.ok(/NARRATIVE_COPIES/.test(S.corrected.stop) && S.corrected.stop.includes(COPY) && S.corrected.changed.length === 0,
  `Replicata: run it again with a second version of ${COPY} that has a narrative of its own (a corrected filing), the entry still listed.
Expectata: the run stops, naming the entry and NARRATIVE_COPIES (the entry goes, and data/faultrate.py then rates the report on its narrative), and writes nothing.
Resultata: ${S.corrected.stop === "" ? "completed" : JSON.stringify(S.corrected.stop.slice(0, 400))}; rewrote ${JSON.stringify(S.corrected.changed)}.`);
assert.ok(S.afterCorrection.stop === "" && S.afterCorrection.stored && !(COPY in S.afterCorrection.marked),
  `Replicata: run it once more with the entry dropped.
Expectata: the run completes and ${COPY}'s record carries no narrativeOf.
Resultata: ${S.afterCorrection.stop === "" ? "completed" : "stopped: " + JSON.stringify(S.afterCorrection.stop.slice(0, 300))}; stored ${S.afterCorrection.stored}; narrativeOf by record ${JSON.stringify(S.afterCorrection.marked)}.`);
assert.ok(/NARRATIVE_COPIES/.test(S.unfiled.stop) && S.unfiled.stop.includes("no-such-report") && S.unfiled.changed.length === 0,
  `Replicata: run slurp.main() offline on the newest snapshots with a NARRATIVE_COPIES entry for a report no file holds ("no-such-report").
Expectata: the run stops, naming the entry and NARRATIVE_COPIES, and writes nothing.
Resultata: ${S.unfiled.stop === "" ? "completed" : JSON.stringify(S.unfiled.stop.slice(0, 400))}; rewrote ${JSON.stringify(S.unfiled.changed)}.`);
assert.ok(S.baseline.stop === "" && JSON.stringify(S.baseline.marked) === JSON.stringify(S.baseline.expected),
  `Replicata: run slurp.main() offline on the newest snapshots.
Expectata: it completes, and the records that carry narrativeOf are NARRATIVE_COPIES' entries among the stored records: ${JSON.stringify(S.baseline.expected)}.
Resultata: ${S.baseline.stop === "" ? "completed" : "stopped: " + JSON.stringify(S.baseline.stop.slice(0, 300))}; ${JSON.stringify(S.baseline.marked)}.`);

// 3. The data as committed: data/incidents.js's two arrays.
const data = vm.createContext({});
vm.runInContext(fs.readFileSync("data/incidents.js", "utf8"), data);
const stored = vm.runInContext("[...INCIDENT_DATA, ...PENDING_INCIDENT_DATA]", data);
const byId = new Map(stored.map(r => [r.reportId, r]));
const committed = Object.fromEntries(stored.filter(r => r.narrativeOf !== undefined).map(r => [r.reportId, r.narrativeOf]));
assert.deepEqual(committed, S.baseline.expected,
  `Replicata: list the records of data/incidents.js (counted and pending, ${stored.length}) that carry narrativeOf.
Expectata: NARRATIVE_COPIES' entries among the stored records, each naming its other report: ${JSON.stringify(S.baseline.expected)} (regenerate data/incidents.js: data/README.md, Regeneration).
Resultata: ${JSON.stringify(committed)}.`);
const apart = Object.entries(committed).filter(([copy, owner]) => byId.has(owner) && byId.get(owner).narrative !== byId.get(copy).narrative).map(([copy]) => copy);
assert.deepEqual(apart, [],
  `Replicata: compare each stored narrative copy's narrative with its other report's, where data/incidents.js holds both.
Expectata: the same text.
Resultata: they differ for ${JSON.stringify(apart)}.`);

// 4. The incident browser's label, and the page's check of the field.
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
// A stored Waymo record with no mark of its own, and a copy of it under
// another Report ID that carries narrativeOf: what slurp writes for a copy.
const owner = stored.find(r => r.helmer === "Waymo" && r.secondOf === undefined && r.preprint === undefined && r.narrativeOf === undefined);
assert.ok(owner, "Replicata: pick a stored Waymo record with no mark. Expectata: one. Resultata: none.");
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const [abbr, year] = owner.date.split("-");
app.SAMPLE = [owner, { ...owner, reportId: COPY, incidentId: COPY, narrativeOf: owner.reportId }];
app.MONTH = `${year}-${String(MONTHS.indexOf(abbr) + 1).padStart(2, "0")}`;
vm.runInContext(`
incidents = SAMPLE;
faultData = buildFaultDataFromIncidents(incidents);
vmtRows = [{helmer: "Waymo", month: MONTH, vmtMin: 1, vmtBest: 1, vmtMax: 1}];
activeSeries = { months: [MONTH] };
renderTable();
`, app);
const marks = JSON.parse(vm.runInContext(`JSON.stringify(RECORD_MARKS.filter(mark => mark.field === "narrativeOf"))`, app));
const labels = JSON.parse(vm.runInContext(`JSON.stringify(RECORD_MARKS.map(mark => mark.label))`, app));
assert.ok(marks.length === 1 && typeof marks[0].label === "string" && marks[0].label.trim() !== "" && new Set(labels).size === labels.length,
  `Replicata: read crashla.js's RECORD_MARKS, the incident browser's record marks.
Expectata: one mark for the field narrativeOf, with a label of its own.
Resultata: ${JSON.stringify(marks)} among the labels ${JSON.stringify(labels)}.`);
const label = marks[0].label;
const shown = nodes.get("incidents-body").children.map(tr => (tr.innerHTML.match(/<span id="narr-text-[^"]*">([^<]*)/) || [])[1] ?? null);
const narrative = esc(owner.narrative);
assert.ok(shown.length === 2 && shown[0] === narrative && shown[1] === esc(label) + " " + narrative,
  `Replicata: render the incident browser's rows for report ${owner.reportId} and for a record that carries its narrative with narrativeOf ${JSON.stringify(owner.reportId)}.
Expectata: the report's row shows its narrative as before; the copy's row shows the same narrative after the narrativeOf mark's label, so it is not read as an account of that row's crash.
Resultata: label ${JSON.stringify(label)}; narrative spans start ${JSON.stringify(shown.map(s => s && s.slice(0, 80)))}.`);
app.CASES = [
  ["absent", { ...owner, reportId: COPY }, true],
  ["another report's ID", { ...owner, reportId: COPY, narrativeOf: owner.reportId }, true],
  ["its own Report ID", { ...owner, reportId: COPY, narrativeOf: COPY }, false],
  ["an empty string", { ...owner, reportId: COPY, narrativeOf: "" }, false],
  ["true", { ...owner, reportId: COPY, narrativeOf: true }, false],
  ["a number", { ...owner, reportId: COPY, narrativeOf: 17431 }, false],
  ["null", { ...owner, reportId: COPY, narrativeOf: null }, false],
];
app.OWNER = owner;
const verdicts = JSON.parse(vm.runInContext(`JSON.stringify(CASES.map(([name, record, want]) => {
  let accepted = true;
  try { checkIncidentRecord(record, [OWNER, record]); } catch (error) { accepted = false; }
  return [name, accepted, want];
}))`, app));
const wrong = verdicts.filter(([, accepted, want]) => accepted !== want).map(([name, accepted]) => `${name}: ${accepted ? "accepted" : "refused"}`);
assert.deepEqual(wrong, [],
  `Replicata: give crashla.js's checkIncidentRecord a record whose narrativeOf is, in turn: ${verdicts.map(([name]) => name).join("; ")}.
Expectata: accepted when the field is absent or another report's ID, refused otherwise.
Resultata: ${JSON.stringify(wrong)}.`);

console.log(`qual pass: no two crashes share a narrative among ${S.reports} reports by the three companies but NARRATIVE_COPIES' ${pairs.length} (${JSON.stringify(S.table)}); slurp stops on an unlisted pair and on an entry that no longer holds; a copy's record carries narrativeOf and the incident browser labels its narrative`);
