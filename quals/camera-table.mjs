// Robotaxi Tracker's camera series: the Camera watch tables saved in
// data/snapshots (robotaxitracker-cameras-YYYYMMDD.tsv; credit Robotaxi
// Tracker, https://robotaxitracker.com, the page
// https://robotaxitracker.com/cameras), merged, each day from the newest table
// that holds it, for the quals that read it: quals/tesla-camera-miles.qual.mjs
// (its weekly rates, which set Austin's days in the split of Tesla's counter
// miles) and quals/assumptions-list.qual.mjs (its own recomputation of that
// split, and the camera entries' figures). A person copies each table from
// the page in a browser and data/slurp.py's camera step saves it; no script
// fetches the site. The series is read through data/slurp.py's own reader,
// camera_series() (each saved table through camera_table_days(), which stops
// on a file that is not such a table), and its whole weeks through
// camera_week_means(), so the quals and the step read the tables one way.
// One python3 run, at import:
//   newest   the newest saved table's path from the repo's root
//   savedOn  the local date its name gives, the day it was saved (YYYY-MM-DD)
//   tables   every saved table's path, oldest first
//   days     the series' days, newest first: {day: YYYY-MM-DD, values:
//            {column: a number, or null before the column's detector started}}
//   weeks    each whole Monday-Sunday week's mean Cybercab rate, to four
//            decimals: {its Monday: {mean, days: the count of days averaged}}
// The newest table's path is checked here against a listing of data/snapshots
// of its own: the last robotaxitracker-cameras-*.tsv by name, the newest by
// the date in it. (Until 2026-11-20, when the tables entered data/snapshots,
// the camera qual held the weekly means, copied by hand, and the assumptions
// qual pinned the figures of the week in progress. Until 2026-12-16, when
// Robotaxi Tracker's table came to show only its last 30 days, this module
// read the newest table alone, as NEWEST_CAMERA_TABLE.)
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const PY = String.raw`
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("slurp_camera_table", "data/slurp.py")
slurp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(slurp)
path, saved_on, _text, _days = slurp.newest_camera_table()
days = slurp.camera_series()
json.dump({"newest": slurp.relpath(path), "savedOn": saved_on.isoformat(),
           "tables": [slurp.relpath(p) for p, _on in slurp.saved_camera_tables()],
           "days": [{"day": day.isoformat(), "values": values} for day, values in days],
           "weeks": {monday: {"mean": mean, "days": n} for monday, (mean, n) in slurp.camera_week_means(days).items()}},
          sys.stdout)
`;

export const CAMERA_SERIES = JSON.parse(execFileSync("python3", ["-B", "-c", PY],
  { cwd: new URL("..", import.meta.url), encoding: "utf8", maxBuffer: 1 << 24 }));

const saved = fs.readdirSync(new URL("../data/snapshots/", import.meta.url)).filter(name => /^robotaxitracker-cameras-.*\.tsv$/.test(name)).sort();
assert.ok(CAMERA_SERIES.newest === `data/snapshots/${saved.at(-1)}` &&
  JSON.stringify(CAMERA_SERIES.tables) === JSON.stringify(saved.map(name => `data/snapshots/${name}`)),
  `Replicata: read the saved camera tables through data/slurp.py's newest_camera_table() and saved_camera_tables() (quals/camera-table.mjs), and list data/snapshots' robotaxitracker-cameras-*.tsv files.
Expectata: the newest table read is the last of them by name, the newest by the date in its name, and the tables read are all of them, oldest first.
Resultata: newest ${CAMERA_SERIES.newest}, tables ${JSON.stringify(CAMERA_SERIES.tables)}; the files, by name: ${JSON.stringify(saved)}.`);
