// A plan to forget (the human, 2026-12-04, asked whether the wait for Waymo to
// link its September 2026 data file had one: "do we have a plan-to-forget for
// this? (see blog.beeminder.com/forget)"; then "sure" to this check). Waymo's
// rows rest on the data files its Safety Impact hub links
// (https://waymo.com/safety/impact/; data/README.md, Waymo anchors). A newer
// release must not pass unnoticed, and nobody is to remember to look: at the
// end of every run by hand, data/slurp.py's hub_watch_step() reads the hub
// page and stops, with what to do, unless the page links data files through
// exactly the month the anchors rest on (WAYMO_HUB's through). It runs last,
// after main() has written its files and after the camera step, never inside
// main() (the quals run main() offline), so a stop there leaves the run's
// files as written and keeps coming back, run after run, until the rows are
// re-anchored and the constant is moved (quals/waymo-vmt-provenance.qual.mjs
// holds the constant to the newest anchor).
//
// This qual makes no request: the step takes the function that reads a page,
// and every case here hands it a made-up page; python's urlopen is replaced by
// one that fails the run.
//
// Replicata/Expectata/Resultata are in each assertion's message.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const py = String.raw`
import ast, contextlib, importlib.util, io, json, pathlib, urllib.request
def _no_network(*a, **k): raise RuntimeError('this qual must make no request')
urllib.request.urlopen = _no_network
spec = importlib.util.spec_from_file_location('slurp_hub', 'data/slurp.py')
slurp = importlib.util.module_from_spec(spec); spec.loader.exec_module(slurp)
H = slurp.WAYMO_HUB
BASE = 'https://storage.googleapis.com/waymo-uploads/files/documents/safety/safety-impact-data/'
NAMES = ['CSV1%20-%20RO%20Miles%20per%20Location%20202009-{m}-2022benchmark.csv',
         'CSV2%20-%20Crashes%20with%20SGO%20ID%20and%20Group%20Membership%20202009-{m}-2022benchmark.csv',
         'CSV3%20-%20Collision%20Counts%20and%20Comparison%20to%20Benchmarks%20202009-{m}-2022benchmark.csv',
         'CSV4%20-%20Miles%20and%20Benchmark%20Crashes%20for%20Dynamic%20Benchmark%20202009-{m}-2022benchmark_v2.csv']
def page(months):
    links = ''.join(f'<a href="{BASE}{name.format(m=m)}">CSV{i + 1}</a>\n' for i, (name, m) in enumerate(zip(NAMES, months)))
    return ('<html><body><p>data through June 2026</p>' + links +
            f'<a href="{BASE}Waymo_Safety_Impact_Data_Hub_Release_Notes_20261002.pdf">notes</a></body></html>')
def later(m):                      # the month three months after YYYYMM
    y, mo = int(m[:4]), int(m[4:]) + 3
    return f'{y + (mo - 1) // 12}{(mo - 1) % 12 + 1:02d}'
NOW, NEXT = H['through'], later(H['through'])
PAGES = {'same': page([NOW] * 4), 'newer': page([NEXT] * 4), 'mixed': page([NEXT, NEXT, NOW, NOW]),
         'older': page(['202603'] * 4), 'none': '<html><body>no data files here, only notes of 20261002 and 202009-202606 in plain text</body></html>'}
out = {'through': NOW, 'next': NEXT, 'url': H['url']}
out['months'] = {k: slurp.hub_linked_months(v) for k, v in PAGES.items()}
def step(read):
    calls = []
    def reading(url):
        calls.append(url)
        return read(url)
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            slurp.hub_watch_step(read=reading)
        stop = None
    except AssertionError as e:
        msg, ctx = getattr(e, 'stop', (str(e), None))
        stop = {'message': msg, 'figures': None if ctx is None else {k: str(v) for k, v in ctx.items()}}
    return {'stop': stop, 'calls': calls, 'printed': buf.getvalue()}
out['steps'] = {k: step(lambda url, v=v: v) for k, v in PAGES.items()}
def _fails(url): raise OSError('no route to host')
out['steps']['unreadable'] = step(_fails)
def _fault(url): raise ValueError('a fault in the reader')
try:
    with contextlib.redirect_stdout(io.StringIO()):
        slurp.hub_watch_step(read=_fault)
    out['fault'] = 'returned'
except ValueError: out['fault'] = 'ValueError'
except AssertionError: out['fault'] = 'AssertionError'
# the wiring
src = pathlib.Path('data/slurp.py').read_text()
mod = ast.parse(src)
blocks = [n for n in mod.body if isinstance(n, ast.If) and ast.unparse(n.test) == "__name__ == '__main__'"]
out['mainBody'] = [ast.unparse(s) for s in blocks[0].body] if len(blocks) == 1 else []
inside = {id(n) for b in blocks for n in ast.walk(b)}
out['otherNames'] = sorted({f'line {n.lineno}' for n in ast.walk(mod) if id(n) not in inside and
                            ((isinstance(n, ast.Name) and n.id == 'hub_watch_step') or (isinstance(n, ast.Attribute) and n.attr == 'hub_watch_step'))})
out['reader'] = [ast.unparse(s) for s in next(n for n in mod.body if isinstance(n, ast.FunctionDef) and n.name == 'fetch_text').body if not (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant))]
print(json.dumps(out))
`;
const run = spawnSync("python3", ["-B", "-c", py], { cwd: new URL("..", import.meta.url), encoding: "utf8", maxBuffer: 1 << 26 });
assert.equal(run.status, 0,
  `Replicata: load data/slurp.py in python3 with urlopen replaced by one that fails, and drive hub_linked_months() and hub_watch_step() with made-up hub pages.
Expectata: python exits 0.
Resultata: exit ${run.status}; ${(run.stderr || run.stdout).trim().split("\n").slice(-6).join("\n")}`);
const S = JSON.parse(run.stdout);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- 1. The constant ------------------------------------------------------------
assert.ok(/^\d{6}$/.test(S.through) && S.url === "https://waymo.com/safety/impact/",
  `Replicata: read data/slurp.py's WAYMO_HUB.
Expectata: through a month as YYYYMM, the form the hub's file names carry, and url Waymo's Safety Impact hub.
Resultata: through ${JSON.stringify(S.through)}, url ${JSON.stringify(S.url)}.`);

// --- 2. The months a page links -------------------------------------------------
const wantMonths = { same: [S.through], newer: [S.next], mixed: [S.through, S.next], older: ["202603"], none: [] };
assert.ok(same(S.months, wantMonths),
  `Replicata: give hub_linked_months() five made-up hub pages: four data-file links through the anchors' month (${S.through}); four through the next quarter's (${S.next}); two and two; four through 202603; and a page with no data-file link, whose text still holds "20261002" and "202009-202606" outside any link.
Expectata: the data-through months of the linked data files, sorted, each once: ${JSON.stringify(wantMonths)} (the release notes' date and text outside a data file's address are no month).
Resultata: ${JSON.stringify(S.months)}.`);

// --- 3. The step ----------------------------------------------------------------
// It reads the hub's own address once. With the anchors' month linked and no
// other it says so and returns; otherwise it stops, and the stop's figures
// name the months the page links and the month the anchors rest on. A page
// that cannot be read stops the same way, with the error (an OSError: no
// network, a refusal, a timeout); any other exception is a fault and is left
// to show as one.
const stepProblems = [];
for (const [name, r] of Object.entries(S.steps)) {
  if (!same(r.calls, [S.url])) stepProblems.push(`${name}: read ${JSON.stringify(r.calls)}, not the hub's address once`);
  const stops = r.stop !== null;
  if (stops !== (name !== "same")) stepProblems.push(`${name}: ${stops ? "stopped" : "did not stop"}`);
  if (name === "same" && r.printed.trim() === "") stepProblems.push("same: printed nothing");
  if (stops && r.stop.figures === null) stepProblems.push(`${name}: its stop is no must() (no figures): ${r.stop.message}`);
  const figures = Object.values(r.stop?.figures ?? {}).join(" | ");
  if (stops && name !== "unreadable" && !(wantMonths[name].every(m => figures.includes(m)) && figures.includes(S.through)))
    stepProblems.push(`${name}: its stop's figures (${figures}) do not name the linked months ${JSON.stringify(wantMonths[name])} and the anchors' month ${S.through}`);
  if (name === "unreadable" && !figures.includes("no route to host")) stepProblems.push(`unreadable: its stop's figures (${figures}) do not give the error`);
}
if (S.fault !== "ValueError") stepProblems.push(`a reader that raises ValueError: the step ${S.fault === "returned" ? "returned" : "turned it into a stop"}`);
assert.deepEqual(stepProblems, [],
  `Replicata: run hub_watch_step(read=...) on each made-up page, on a reader that raises OSError("no route to host"), and on one that raises ValueError.
Expectata: each run reads WAYMO_HUB's url once; the page linking the anchors' month alone passes with a line printed; every other page stops with a must() whose figures name the months linked and the anchors' month; the OSError stops with the error among its figures; the ValueError passes through unchanged.
Resultata:\n  ${stepProblems.join("\n  ")}`);

// --- 4. The wiring ---------------------------------------------------------------
assert.ok(S.mainBody.at(-1) === "hub_watch_step(read=fetch_text)" && S.mainBody.includes("main()") && S.mainBody.indexOf("main()") < S.mainBody.length - 1 &&
  S.otherNames.length === 0,
  `Replicata: read data/slurp.py's syntax tree: its if __name__ == "__main__": block, and every name hub_watch_step outside it.
Expectata: one such block, whose last statement is hub_watch_step(read=fetch_text), after main(); and the step named nowhere else but its own def (main() never calls it: the quals run main() offline).
Resultata: body ${JSON.stringify(S.mainBody)}; other uses at ${JSON.stringify(S.otherNames)}.`);
assert.ok(S.reader.length === 1 && /urllib\.request\.urlopen\(url, timeout=\d+\)/.test(S.reader[0]),
  `Replicata: read fetch_text(), the reader the __main__ block hands the step.
Expectata: one statement that opens the address it is given with urllib.request.urlopen and a timeout, and nothing else.
Resultata: ${JSON.stringify(S.reader)}.`);

console.log(`qual pass: slurp's hub watch reads Waymo's hub once at the end of a run by hand and stops unless it links data files through ${S.through} alone (5 made-up pages, an unreadable one and a faulty reader; no request made)`);
