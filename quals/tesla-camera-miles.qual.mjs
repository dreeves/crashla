// Tesla's miles for the days its own page has not measured come from the
// data in hand, with no growth assumed (the human, 2026-11-16: "i don't like
// the idea of assuming continued growth. we should just make the best
// estimates we can based on the data we have. assume as little as possible.
// maybe we have to assume that robotaxitracker is consistent? whatever the
// uncertainty is, the confidence bands should reflect that").
//
// Since 2026-12-04 the data in hand includes a second reading of Tesla's own:
// the live counter of "Miles Driven Autonomously" on tesla.com/robotaxi and
// on its Robotaxi Safety Report page was given a new base on Dec 2, 2026
// (COUNTER below). The human: "ok, let's trust tesla's counter"; on how its
// miles fall by month, "but 2 sounds more principled, incorporating all
// available evidence to get the best possible estimates" (of a split shaped
// by the cameras over one that used Tesla's two paces alone), and "ok" to
// the form this qual recomputes: the cameras for Austin alone, the other
// cities as the remainder. Until then the cameras, calibrated on Tesla's
// miles in every city, set the whole estimate; that rule gave 4,562,000
// miles for Oct 19-Dec 2, 2026, where the counter gives 7,046,554 (the
// cameras see Austin, and most of the growth was in other cities).
//
// The data. (a) Tesla's counter: its base and the base's date are constants
// of tesla.com's footer script ("DWP-22979: Robotaxi FSD miles (N mi as of
// DATE)", robotaxiMilesStart, robotaxiStartEpochTime,
// robotaxiMilesPerMillisecond), read from the Wayback Machine's captures of
// the script (Nov 27, 2026 for the first base; Dec 3 and Dec 5 for the
// second) and entered by hand. The first base, 3,112,541 at the end of Oct
// 18, is the safety page's total of miles with no safety monitor in the
// vehicle, and both pages show the counter under the label the safety page
// gives that total. Since Dec 14-15 the script reads the counter from an
// API, hourly readings with a pace (READINGS below; rule 9). (b) Tesla's safety page, as of Oct 18, 2026: its
// no-monitor miles by week, in every city (TESLA_WEEKS) and in Austin
// (AUSTIN_WEEKS), entered by hand. (c) Robotaxi Tracker's Camera watch
// (https://robotaxitracker.com/cameras, credit Robotaxi Tracker,
// https://robotaxitracker.com) counts Cybercabs per 1,000 vehicles on
// Austin's public traffic cameras each UTC day. A person copies the page's
// "Show data" table from a browser, and data/slurp.py's camera step saves
// the copy in data/snapshots (robotaxitracker-cameras-YYYYMMDD.tsv; no
// script fetches the site). CAMERA_WEEKS below is the mean of the camera
// series' daily Cybercab rate over each whole Monday-Sunday week, rounded to
// four decimals, read through quals/camera-table.mjs (data/slurp.py's own
// reader, which stops on a file that is not such a table; the series merges
// the saved tables, each day from the newest that holds it, since a table
// shows only its last 30 days since December 2026; until 2026-12-16 the
// newest table alone, which then held every day from Sep 15).
//
// So a newer table whose whole weeks differ from the last one's in a week this
// qual reads, a calibration week (AUSTIN_WEEKS) or one holding a day of the
// counter's span (a week it completes, or one it changes: the site can
// reprocess its days), changes the rows this qual recomputes: it then fails
// until data/vmt.csv's Tesla rows are redone from that table (data/README.md,
// Ghost months; the camera step names such weeks when it saves a table). A
// week wholly after the span moves no row here. MONTHS must name every Tesla
// month of data/vmt.csv from its first on (asserted below), and every day of
// such a month must be accounted for exactly once. Past the second counter
// base, Tesla's later readings are taken as read, and past the newest its
// stated pace is held flat; only this extrapolated portion takes the factor
// PACE_FACTOR, keeping the earlier portions' range intact (rule 9; until
// 2026-12-15, before the readings, the second base's own pace was held from
// the base on).
//
// The rule this qual recomputes (data/README.md, Ghost months):
//   1. Tesla's no-monitor miles between the counter's two bases are the
//      difference of the bases (7,046,554 for Oct 19 to Dec 2, 2026, 11:00
//      Pacific: 44 days and 13/24 of Dec 2 on Austin's clock; the hour
//      gained on Nov 1 is not counted).
//   2. Austin's miles on each of those days are K x its week's mean camera
//      rate / 7. K, the miles per unit of camera rate, is the geometric mean
//      over the weeks both series cover of (Tesla's weekly Austin miles / the
//      week's mean camera rate). A day past the camera's last whole week gets
//      the last week's rate: no growth, no fall. Only whole Monday-Sunday
//      weeks enter CAMERA_WEEKS, each mean taken over seven days (asserted
//      below).
//   3. The other cities take the rest of the counter's miles, as a daily pace
//      that rises in a straight line from their last measured week's average
//      (TESLA_WEEKS less AUSTIN_WEEKS, over 7) on the first day to the one
//      end value that makes all the days sum to the counter's miles. Checked
//      below: the split's pace on the counter's date is within a quarter of
//      the pace Tesla's counter runs at from that date.
//   4. A month's miles: the part Tesla's page measured (quals/tesla-page-part
//      .mjs), as is, plus its days' Austin and other-city miles.
//   5. Range, the split's part. Each Austin day has the range the cameras'
//      days have had since 2026-11-20: x e^(-w) to x e^(w), with
//      w = sqrt((t x s x sqrt(1 + 1/n))^2 + (1.96 x 0.07)^2 x h), the first
//      term the calibration's (n the number of weeks both series cover, s the
//      sample standard deviation of ln(weekly Austin miles / camera rate)
//      over them, t Student's 97.5% point at n - 1 degrees of freedom: the
//      95% prediction interval for one new week), the second drift since the
//      calibration, in the site's Cybercab detector or cameras or in the
//      ratio itself, which nothing measures (the human, 2026-11-20: "yes
//      please to accounting for the detector uncertainty/drift"): 0.07 is the
//      repo's drift prior, ln per square root of a month, from Zoox's band
//      formula (data/README.md, Ghost months), an assumed number with no data
//      behind it; h is the day's distance in months (days / 30.44) from the
//      middle of the calibration weeks (the mean of their days) to the day's
//      own middle. A day past the camera's last whole week has x0.5 to x2,
//      the README's rule for days with no data. Austin's days are taken at
//      their low edges together and at their high edges together (their
//      errors taken as moving together), the other cities taking the rest of
//      the counter's miles each time (rule 3), so what Austin loses the other
//      cities gain. A month's low and high are the lowest and the highest of
//      its three splits (central, Austin low, Austin high), widened on a log
//      scale by 0.066 in quadrature for the gap between Tesla's page and its
//      deck.
//   6. Range, the counter's scope. The counter's second base could count
//      every mode since the June 2025 launch (Tesla's posts call it "10
//      million autonomous miles" and "our entire fleet", and the rows'
//      every-mode total on that date, 10.05M, is within 1.1% of it). Read so,
//      the no-monitor miles between the bases are the counter's miles less
//      every monitor-aboard mile of the rows (the every-mode line's
//      cumulative less the no-monitor line's in the month before MONTHS,
//      plus 33,000 a month from then to the counter's date). A month's floor
//      is the lower of rule 5's low and the month's miles under that reading
//      (rule 3's split of the smaller total, Austin as in the central
//      split), widened like every edge by 0.066 on a log scale for the gap
//      between Tesla's page and its deck. Tesla's safety page labels the
//      counter as it labels its no-monitor total, so the central keeps the
//      no-monitor reading. Checked below on data/vmt.csv's rows themselves
//      (the human, 2026-12-04: "make sure the error bars are wide enough to
//      cover both possibilities"): on both lines each month's miles and each
//      cumulative lie inside the row's range under the no-monitor reading,
//      under the every-mode reading, and under the every-mode reading in the
//      form the counter's own pace gives it, which rule 3's straight line
//      does not reach there: the other cities flat at their last measured
//      pace, then rising in a straight line to the pace the counter runs at
//      less Austin's (a late rise, as when Dallas's Cybercabs arrived in the
//      last days of November). Until this check the floor was that reading's
//      month with no allowance, which left the late-rise form's November
//      2.8% under it. A range this lopsided has a cost once a rate reads it
//      (the page's mileage prior, one-humped, then sits between the two
//      readings: about 8% under the central for the no-monitor line through
//      November), so a month that rests wholly on the split may enter the
//      rates only by a decision: asserted below, this qual stops at the
//      release that makes such a month a counted row of data/vmt.js while
//      this rule stands (the human, 2026-12-04, of plans to forget: "sure").
//   7. The every-mode line: the no-monitor line's figures plus the
//      monitor-aboard miles, the two ranges combined in quadrature on both
//      edges (quals/tesla-every-mode.mjs, which quals/tesla-unsupervised-floor
//      .qual.mjs shares for July-September): central = the no-monitor
//      central + 33,000 (June 2026's monitor-aboard remainder); floor =
//      central x e^-sqrt(ln(no-monitor central / no-monitor floor)^2 +
//      ln(central / no-monitor central)^2); top = central x
//      e^sqrt(ln(no-monitor top / no-monitor central)^2 + ln(1.27 x
//      no-monitor central / central)^2).
//   8. Figures are rounded to 1,000; cumulatives and their bands chain on the
//      month before.
//   9. After the second base (since 2026-12-15, the human's "yes" to redoing
//      December on Tesla's new counter figures): Tesla's later readings of
//      the counter (READINGS) are taken as rule 1 takes the bases, so the
//      miles from the second base to the newest reading are their
//      difference, all in that reading's month (asserted); they widen by the
//      page/deck 0.066 with the month's split days (rule 5), and under the
//      counter's other reading (rule 6) lose the monitor-aboard miles of
//      their days. Past the newest reading its stated pace (milesPerMs) is
//      held flat to the month's end, its days ranging from x1/PACE_FACTOR to
//      xPACE_FACTOR that pace, and under rule 6's other reading the tail
//      loses the monitor-aboard miles of its days too. A reading's stated
//      pace is the average of the seven days before it (since 2026-12-24,
//      when readings a week apart could be compared: checked below, each
//      within PACE_WEEK_GAP of the miles the counter added over that week),
//      so holding the newest one flat holds the last whole week's average,
//      weekdays and weekend alike. (Until then the header noted only that
//      the average between two readings had run above both their paces, as a
//      trailing average does while the fleet grows: Dec 2-9, 302,272 a day
//      against 232,122 and 292,779; Dec 9-14, 392,203 against 292,779 and
//      367,620.)
//
// Replicata/Expectata/Resultata are in each assertion's message.
import assert from "node:assert/strict";
import fs from "node:fs";
import { CAMERA_SERIES } from "./camera-table.mjs";
import { TESLA_PAGE_PART } from "./tesla-page-part.mjs";
import { MONITOR_ABOARD, everyMode } from "./tesla-every-mode.mjs";

// Tesla's counter (rule 1): each base's miles and day. from: "3,112,541 mi as
// of 10/18/2026 23:59:59 CT", the whole of Oct 18. to: "10,159,095 mi as of
// 12/02/2026 11:00:00 PT", 13:00 in Austin, so 13/24 of Dec 2 (share); pace
// is the miles a day the counter adds from then (0.0026866 a millisecond).
const COUNTER = { from: { day: "2026-10-18", miles: 3112541 }, to: { day: "2026-12-02", share: 13 / 24, miles: 10159095, pace: 232122 } };
// Tesla's later readings of the counter (rule 9): since Dec 14-15, 2026 the
// pages' script reads it from an API (/cuaverse/api/fsd/robotaxi-counter-params,
// comment DWP-24315), which gives totalMiles as of the hour lastMileageHourUtc
// and milesPerMs, the pace from then. The first is the script's fallback,
// "the API response for 2026-12-09T00:00:00Z" (the Wayback capture of the
// script of Dec 15, 08:10 UTC); the others are the API's responses in the
// Wayback Machine's daily captures of Dec 15 to Dec 23 (that day's second, of
// 20:10 UTC), each giving the reading of 17:00 UTC of the day before or, in
// the last, of the day. Entered by hand, as the bases are.
const READINGS = [
  { hour: "2026-12-09T00:00:00Z", miles: 12035701.515, perMs: 0.003388646264880953 },
  { hour: "2026-12-14T17:00:00Z", miles: 14274525.821, perMs: 0.004254858559854498 },
  { hour: "2026-12-15T17:00:00Z", miles: 14641584.229, perMs: 0.004438040954034392 },
  { hour: "2026-12-16T17:00:00Z", miles: 14977080.486, perMs: 0.0045384670254629625 },
  { hour: "2026-12-17T17:00:00Z", miles: 15267871.567, perMs: 0.004455050960648149 },
  { hour: "2026-12-18T17:00:00Z", miles: 15628163.079, perMs: 0.004407537786044974 },
  { hour: "2026-12-19T17:00:00Z", miles: 16053254.373, perMs: 0.004345083396164021 },
  { hour: "2026-12-20T17:00:00Z", miles: 16537694.769, perMs: 0.0043186886607142864 },
  { hour: "2026-12-21T17:00:00Z", miles: 16874810.508, perMs: 0.004302072460317461 },
  { hour: "2026-12-22T17:00:00Z", miles: 17220018.714, perMs: 0.00426545309027778 },
  { hour: "2026-12-23T17:00:00Z", miles: 17577351.847, perMs: 0.004296012771164023 },
];
// How far a reading's stated pace may lie from the average of the seven days
// before it (rule 9): Dec 21-23's three lie within 0.1%.
const PACE_WEEK_GAP = 0.01;
// Austin's clock in winter: Central Standard Time, UTC-6, from Nov 1, 2026
// to Mar 14, 2027.
const CST = { offsetMs: 6 * 3600000, from: "2026-11-01T07:00:00Z", to: "2027-03-14T08:00:00Z" };
// Tesla's safety page as of Oct 18, 2026: no-monitor miles of the weeks both
// series cover, in every city and in Austin.
const TESLA_WEEKS = { "2026-09-21": 258043, "2026-09-28": 334281, "2026-10-05": 430621, "2026-10-12": 557694 };
const AUSTIN_WEEKS = { "2026-09-21": 189713, "2026-09-28": 255101, "2026-10-05": 336748, "2026-10-12": 437800 };
// The camera series' whole weeks (rule 2): each mean of seven days.
const shortWeeks = Object.entries(CAMERA_SERIES.weeks).filter(([, w]) => w.days !== 7);
assert.deepEqual(shortWeeks, [],
  `Replicata: read the whole Monday-Sunday weeks of the camera series (the saved tables through ${CAMERA_SERIES.newest}) through quals/camera-table.mjs.
Expectata: each week's Cybercab mean taken over its seven days.
Resultata: ${JSON.stringify(shortWeeks)}.`);
const CAMERA_WEEKS = Object.fromEntries(Object.entries(CAMERA_SERIES.weeks).map(([monday, w]) => [monday, w.mean]));
// Tesla's page for the part of a month it has measured (Oct 1-18, 2026: 4
// days of the week of Sep 28, then two weeks), from the one place that holds
// the figure, which data/slurp.py's PREPRINT_LIST must equal
// (quals/tesla-page-part.mjs; until 2026-11-21 a literal here).
const MEASURED = TESLA_PAGE_PART;
const MONTHS = ["2026-10", "2026-11", "2026-12"];
const PAGE_DECK_GAP = 0.066, NO_DATA = [0.5, 2];
// The unmeasured pace can fall or rise by a factor of two. The first observed
// rebase changed it from 79,669 to 232,122 miles per day (2.91x); the
// readings since have stated 292,779 on Dec 9 and 367,620 to 392,124 from
// Dec 14 to Dec 23 (rule 9).
const PACE_FACTOR = 2;
// The drift term (rule 5): ln per square root of a month, at 1.96 for 95%,
// over months of 30.44 days, as Zoox's band formula has them.
const DRIFT = 0.07, Z975 = 1.96, MONTH_DAYS = 30.44;
// The sanity range of rule 3's check: the split's pace on the counter's date
// over the counter's own pace.
const PACE_RANGE = [0.75, 1.25];
// Student's t, 97.5% point, by degrees of freedom.
const T975 = { 1: 12.7062047, 2: 4.30265273, 3: 3.18244631, 4: 2.77644511, 5: 2.57058184, 6: 2.44691185,
               7: 2.36462425, 8: 2.30600414, 9: 2.26215716, 10: 2.22813885, 11: 2.20098516, 12: 2.17881283 };

const DAY = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const weekOf = day => {                       // the Monday on or before an ISO day
  const ms = Date.parse(day), dow = (new Date(ms).getUTCDay() + 6) % 7;
  return iso(ms - dow * DAY);
};
const sum = xs => xs.reduce((a, b) => a + b, 0);
const whole = x => Math.round(x).toLocaleString("en-US");
const calWeeks = Object.keys(AUSTIN_WEEKS).sort();
assert.deepEqual(Object.keys(TESLA_WEEKS).sort(), calWeeks, "TESLA_WEEKS and AUSTIN_WEEKS must hold the same weeks");
calWeeks.forEach(w => assert.ok(w in CAMERA_WEEKS, `no camera rate for Tesla's measured week ${w}`));
const n = calWeeks.length;
assert.ok(n - 1 in T975, `no t value for ${n - 1} degrees of freedom`);
const logs = calWeeks.map(w => Math.log(AUSTIN_WEEKS[w] / CAMERA_WEEKS[w]));
const mean = sum(logs) / n;
const s = Math.sqrt(sum(logs.map(x => (x - mean) ** 2)) / (n - 1));
const K = Math.exp(mean), cal = T975[n - 1] * s * Math.sqrt(1 + 1 / n);
const CAMERA = [Math.exp(-cal), Math.exp(cal)];
const lastCameraWeek = Object.keys(CAMERA_WEEKS).sort().at(-1);
// The middle of the calibration weeks: the mean of their days' middles.
const middle = sum(calWeeks.flatMap(w => [0, 1, 2, 3, 4, 5, 6].map(i => Date.parse(w) + (i + 0.5) * DAY))) / (7 * n);
// A camera-covered day's half-width in ln miles (rule 5), d the day's start
// in ms (so d + DAY / 2 its middle).
const halfWidth = d => Math.hypot(cal, Z975 * DRIFT * Math.sqrt(Math.abs(d + DAY / 2 - middle) / DAY / MONTH_DAYS));
const factorsAt = d => `x${Math.exp(-halfWidth(d)).toFixed(3)} to x${Math.exp(halfWidth(d)).toFixed(3)} on ${iso(d)}`;
// The last calibration week ends where the counter's first base stands, and
// the page's measured part of that month ends there too.
assert.equal(iso(Date.parse(calWeeks.at(-1)) + 6 * DAY), COUNTER.from.day, "the last calibration week must end on the day of the counter's first base");
const spanStart = Date.parse(COUNTER.from.day) + DAY, spanEnd = Date.parse(COUNTER.to.day);

const lastCovered = Math.min(Date.parse(lastCameraWeek) + 6 * DAY, spanEnd);

// The counter's span (rule 1): its days, each [start in ms, share of the day counted].
const SPAN = [];
for (let d = spanStart; d <= spanEnd; d += DAY) SPAN.push([d, d === spanEnd ? COUNTER.to.share : 1]);
const D = sum(SPAN.map(([, share]) => share));
const COUNTED = COUNTER.to.miles - COUNTER.from.miles;
// Rule 9's readings on Austin's clock (in ms, as this qual's days stand for
// Austin's: an ISO day at 00:00 UTC is its start in Austin), each after the
// one before it (the second base before the first), with more miles than it
// and a pace above 0, all in Central Standard Time and in the second base's
// month: a reading in a later month needs a rule for dividing its miles
// among months.
const reset = spanEnd + COUNTER.to.share * DAY;
const READ = READINGS.map(r => ({ ...r, at: Date.parse(r.hour) - CST.offsetMs, pace: r.perMs * DAY }));
{
  const readProblems = [];
  READ.forEach((r, i) => {
    const before = i === 0 ? { hour: `the second base (${COUNTER.to.day})`, at: reset, miles: COUNTER.to.miles } : READ[i - 1];
    if (!(r.hour >= CST.from && r.hour < CST.to)) readProblems.push(`${r.hour} is outside Central Standard Time (${CST.from} to ${CST.to})`);
    if (!(r.at > before.at && r.miles > before.miles && r.pace > 0)) readProblems.push(`${r.hour}: ${r.miles} miles at ${r.pace} a day, against ${before.miles} at ${before.hour}`);
    if (iso(r.at).slice(0, 7) !== COUNTER.to.day.slice(0, 7)) readProblems.push(`${r.hour} is not in ${COUNTER.to.day.slice(0, 7)}, the second base's month`);
  });
  assert.deepEqual(readProblems, [],
    `Replicata: read READINGS, Tesla's counter readings after its second base (${COUNTER.to.day}), on Austin's clock.
Expectata: each after the one before it, with more miles and a pace above 0, in Central Standard Time and in the second base's month (a reading in a later month needs a rule for dividing its miles among months: put it to the human).
Resultata:\n  ${readProblems.join("\n  ")}`);
}
const LAST = READ.at(-1);
// A stated pace is the average of the seven days before its reading (rule 9),
// wherever READINGS holds the reading a week earlier. It also catches a
// mistyped entry.
{
  const weeks = READ.flatMap(r => READ.filter(q => r.at - q.at === 7 * DAY).map(q => ({ hour: r.hour, stated: r.pace, week: (r.miles - q.miles) / 7 })));
  const off = weeks.filter(w => !(Math.abs(w.stated / w.week - 1) <= PACE_WEEK_GAP));
  assert.deepEqual(off, [],
    `Replicata: take each of READINGS whose reading of seven days earlier is there too, and set the pace it states (milesPerMs, here a day) against a seventh of the miles between the two.
Expectata: within ${100 * PACE_WEEK_GAP}%: the pace Tesla states is the last seven days' average, which is what the days after the newest reading are held at. If Tesla has changed what it states, restate rule 9.
Resultata: ${JSON.stringify(off)}.`);
}
// Austin's miles on each day of the span (rule 2): [miles, low factor, high factor].
const austinDay = (d, share) => {
  const w = weekOf(iso(d)), covered = w in CAMERA_WEEKS;
  assert.ok(covered || w > lastCameraWeek, `day ${iso(d)} falls in a week before the camera series with no rate`);
  const miles = K * CAMERA_WEEKS[covered ? w : lastCameraWeek] / 7 * share;
  return covered ? [miles, Math.exp(-halfWidth(d)), Math.exp(halfWidth(d))] : [miles, ...NO_DATA];
};
const AUSTIN = SPAN.map(([d, share]) => austinDay(d, share));
const nextCameraWeek = Date.parse(lastCameraWeek) + 7 * DAY;
assert.deepEqual(austinDay(nextCameraWeek, 0.5), [K * CAMERA_WEEKS[lastCameraWeek] / 7 * 0.5, 0.5, 2],
  "The first half-day beyond the last whole camera week must retain half a day's miles at that week's pace, with the half-to-double range");
// The other cities' pace on the first day (rule 3).
const OTHERS_START = (TESLA_WEEKS[calWeeks.at(-1)] - AUSTIN_WEEKS[calWeeks.at(-1)]) / 7;
// One split of a total over the span: Austin's days at factor 0 (central), 1
// (their low edges) or 2 (their high edges), the other cities on a straight
// line of pace from OTHERS_START (rules 2 and 3). Returns each day's miles
// and the pace at the span's end.
const split = (edge, total) => {
  const austin = AUSTIN.map(p => p[0] * [1, p[1], p[2]][edge]);
  const rise = 2 * (total - sum(austin) - OTHERS_START * D) / D ** 2;    // the pace's rise a day
  let x = 0;
  const days = SPAN.map(([d, share], i) => {
    const others = OTHERS_START * share + rise * ((x + share) ** 2 - x ** 2) / 2;
    x += share;
    return { day: iso(d), austin: austin[i], others };
  });
  return { days, rise, othersEnd: OTHERS_START + rise * D, austinEnd: austin.at(-1) / SPAN.at(-1)[1] };
};
const SPLITS = [0, 1, 2].map(edge => split(edge, COUNTED));
const splitProblems = [];
SPLITS.forEach((sp, edge) => {
  const total = sum(sp.days.map(d => d.austin + d.others));
  if (Math.abs(total - COUNTED) > 1e-3) splitProblems.push(`split ${edge}: its days sum to ${total}, not the counter's ${COUNTED}`);
  if (!(sp.rise >= 0)) splitProblems.push(`split ${edge}: the other cities' pace falls (${sp.rise.toFixed(1)} a day each day)`);
});
const endPace = SPLITS[0].austinEnd + SPLITS[0].othersEnd;
if (!(endPace >= PACE_RANGE[0] * COUNTER.to.pace && endPace <= PACE_RANGE[1] * COUNTER.to.pace))
  splitProblems.push(`the central split's pace on ${COUNTER.to.day} is ${whole(endPace)} miles a day (Austin ${whole(SPLITS[0].austinEnd)}, the other cities ${whole(SPLITS[0].othersEnd)}), outside x${PACE_RANGE[0]} to x${PACE_RANGE[1]} of the counter's ${whole(COUNTER.to.pace)}`);
assert.deepEqual(splitProblems, [],
  `Replicata: split the ${whole(COUNTED)} miles between Tesla's two counter bases (${COUNTER.from.day} to ${COUNTER.to.day}) by the rule in this qual's header, with Austin's days central, at their low edges and at their high edges.
Expectata: each split's days sum to the counter's miles, the other cities' pace never falls, and the central split's pace on the counter's date is within x${PACE_RANGE[0]} to x${PACE_RANGE[1]} of the pace the counter runs at (if not, the straight line of rule 3 no longer fits what Tesla states: put the rule to the human).
Resultata:\n  ${splitProblems.join("\n  ")}`);

// data/vmt.csv: helmer, month, vmt, cumulative, cumulative low, cumulative high, vmt low, vmt high, rationale
const rows = {};
for (const line of fs.readFileSync(new URL("../data/vmt.csv", import.meta.url), "utf8").split("\n")) {
  const f = line.split(",");
  if (f[0] === "tesla" || f[0] === "teslanomonitor") rows[`${f[0]}|${f[1]}`] = f.slice(2, 8).map(Number);
}
// Every Tesla month from MONTHS' first on, on both lines, is one this qual
// recomputes.
for (const line of ["teslanomonitor", "tesla"]) {
  const months = Object.keys(rows).map(k => k.split("|")).filter(([l, m]) => l === line && m >= MONTHS[0]).map(([, m]) => m).sort();
  assert.deepEqual(months, MONTHS,
    `Replicata: list data/vmt.csv's ${line} months from ${MONTHS[0]} on, and this qual's MONTHS.
Expectata: the same months: each rests on Tesla's counter and the split of its miles (data/README.md, Ghost months), so MONTHS names each, and this qual recomputes its row (add a new month to MONTHS with its rows).
Resultata: data/vmt.csv ${JSON.stringify(months)}; MONTHS ${JSON.stringify(MONTHS)}.`);
}
// Rule 6's watch: no month that rests wholly on the split (one with no part
// Tesla's page measured) is among data/vmt.js's analysis rows, the rows the
// rates count.
{
  const js = fs.readFileSync(new URL("../data/vmt.js", import.meta.url), "utf8");
  const analysis = js.slice(js.indexOf("/* VMT_CSV_START */"), js.indexOf("/* GHOST_VMT_CSV_START */"));
  assert.ok(analysis.includes("\nteslanomonitor,") && analysis.includes("\ntesla,"), "data/vmt.js's analysis segment holds no Tesla rows: its markers moved");
  const counted = MONTHS.filter(month => !(month in MEASURED)).flatMap(month => ["teslanomonitor", "tesla"].filter(line => analysis.includes(`\n${line},${month},`)).map(line => `${line} ${month}`));
  assert.deepEqual(counted, [],
    `Replicata: list the rows of data/vmt.js's analysis segment (the rows the rates count) for Tesla's two lines in the months this qual recomputes that Tesla's page measured no part of (${MONTHS.filter(month => !(month in MEASURED)).join(", ")}).
Expectata: none while rule 6 stands: such a month's floor reaches the other reading of Tesla's counter, which pulls the page's mileage prior under the central once a rate reads it (AGENTS.md, open question 44(e)). If Tesla's safety page or a deck has shown which reading holds, redo the rows on it and drop rule 6; if not, put the choice to the human (this floor, a narrower one, or a prior with two readings) and restate this check with the answer.
Resultata: counted now: ${JSON.stringify(counted)}.`);
}
// The counter's other reading (rule 6): the monitor-aboard miles of the rows
// through the counter's date, and the split of the counter's miles less them.
const monthBefore = iso(Date.parse(MONTHS[0] + "-01") - DAY).slice(0, 7);
const daysIn = month => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
for (const line of ["teslanomonitor", "tesla"]) assert.ok(rows[`${line}|${monthBefore}`], `data/vmt.csv has no ${line} row for ${monthBefore}`);
let ABOARD = rows[`tesla|${monthBefore}`][1] - rows[`teslanomonitor|${monthBefore}`][1];
for (let d = Date.parse(MONTHS[0] + "-01"); d <= spanEnd; d += DAY)
  ABOARD += MONITOR_ABOARD / daysIn(iso(d).slice(0, 7)) * (d === spanEnd ? COUNTER.to.share : 1);
const OTHER_READING = split(0, COUNTED - ABOARD);
assert.ok(OTHER_READING.rise >= 0, `under the counter's other reading the other cities' pace falls (${OTHER_READING.rise.toFixed(1)} a day each day): put rule 6 to the human`);
// That reading in the form the counter's pace gives it (rule 6): Austin as in
// the central split, the other cities flat at OTHERS_START and then rising in
// a straight line to the counter's pace less Austin's on its date, the rise
// as long as their miles allow.
const lateRise = total => {
  const austin = AUSTIN.map(p => p[0]);
  const rest = total - sum(austin), end = COUNTER.to.pace - austin.at(-1) / SPAN.at(-1)[1];
  const length = 2 * (rest - OTHERS_START * D) / (end - OTHERS_START);      // the rise's days
  assert.ok(end > OTHERS_START && length > 0 && length <= D,
    `the late-rise form of the counter's other reading does not fit the span: the other cities would rise from ${whole(OTHERS_START)} to ${whole(end)} miles a day over ${length.toFixed(1)} of its ${D.toFixed(1)} days; put rule 6 to the human`);
  const through = x => OTHERS_START * x + (end - OTHERS_START) / length * Math.max(0, x - (D - length)) ** 2 / 2;   // their miles through day x
  let x = 0;
  return { length, end, days: SPAN.map(([d, share], i) => { const others = through(x + share) - through(x); x += share; return { day: iso(d), austin: austin[i], others }; }) };
};
const LATE_RISE = lateRise(COUNTED - ABOARD);

// A month's no-monitor miles (rules 4 to 6): central, floor and top.
const unit = 1000, round = x => Math.round(x / unit) * unit;
const noMonitor = month => {
  const first = Date.parse(month + "-01");
  const measured = MEASURED[month] ?? { miles: 0, through: iso(first - DAY) };
  assert.ok(!(month in MEASURED) || Date.parse(measured.through) < spanStart,
    `Replicata: read the part of ${month} Tesla's page measured (quals/tesla-page-part.mjs: through ${measured.through}) against the counter's span, which starts ${iso(spanStart)}.
Expectata: the measured part ends before the span starts, so no day is counted twice (a page that has measured days inside the span replaces the split for them: restate this qual's rule with the human).
Resultata: it runs through ${measured.through}.`);
  // A base or a reading can fall partway through a day. The split covers the
  // days through the second base (its day for its share), the readings the
  // time from the second base to the newest reading (rule 9), and the newest
  // reading's stated pace is carried for the exact balance of the month.
  const end = first + daysIn(month) * DAY;
  const readDays = Math.max(0, (Math.min(end, LAST.at) - Math.max(reset, first)) / DAY);
  const readMiles = readDays > 0 ? LAST.miles - COUNTER.to.miles : 0;
  const projectedDays = Math.max(0, (end - Math.max(LAST.at, first)) / DAY);
  const inMonth = day => day.slice(0, 7) === month;
  const splitDays = sum(SPAN.filter(([d]) => inMonth(iso(d))).map(([, share]) => share));
  const pageDays = (Date.parse(measured.through) + DAY - first) / DAY;
  assert.ok(Math.abs(pageDays + splitDays + readDays + projectedDays - daysIn(month)) < 1e-7,
    `Tesla ${month}: measured, allocated, read and projected days must cover the month exactly once`);
  const of = sp => measured.miles + sum(sp.days.filter(d => inMonth(d.day)).map(d => d.austin + d.others)) + readMiles;
  const [c, a, b] = SPLITS.map(of);
  // Covered months always have allocated miles. A month entirely beyond the
  // reset requires new dated evidence before it can be projected.
  assert.ok(c > 0, `no counter or safety-page miles in ${month}`);
  const lo = c * Math.exp(-Math.hypot(Math.log(c / Math.min(c, a, b)), PAGE_DECK_GAP));
  const hi = c * Math.exp(Math.hypot(Math.log(Math.max(c, a, b) / c), PAGE_DECK_GAP));
  // Under the counter's other reading (rule 6) its rises count every mode, so
  // the monitor-aboard miles of the read time come off them, as of the tail.
  const aboardRead = MONITOR_ABOARD * readDays / daysIn(month);
  const other = of(OTHER_READING) - aboardRead;
  const tail = projectedDays * LAST.pace;
  const aboardTail = MONITOR_ABOARD * projectedDays / daysIn(month);
  return {
    c: c + tail,
    lo: Math.min(lo + tail / PACE_FACTOR, other * Math.exp(-PAGE_DECK_GAP) + (tail - aboardTail) / PACE_FACTOR),
    hi: hi + tail * PACE_FACTOR,
    other: other + tail - aboardTail,
    late: of(LATE_RISE) - aboardRead + tail - aboardTail,
  };
};
// Each line: its name, its figures from the no-monitor line's (rule 7), and
// the monitor-aboard miles a month it adds to them.
const problems = [], outside = [];
for (const [line, est, aboard] of [["teslanomonitor", band => band, 0], ["tesla", everyMode, MONITOR_ABOARD]]) {
  let [, cume, cumeLo, cumeHi] = rows[`${line}|${monthBefore}`];
  // The line's cumulative miles under each reading of the counter (rule 6).
  const readings = { "no-monitor": cume, "every-mode": cume, "every-mode (late rise)": cume };
  MONTHS.forEach((month, i) => {
    const nm = noMonitor(month), e = est(nm), want = [round(e.c), 0, 0, 0, round(e.lo), round(e.hi)];
    cume += want[0]; cumeLo += want[4]; cumeHi += want[5];
    [want[1], want[2], want[3]] = [cume, cumeLo, cumeHi];
    const got = rows[`${line}|${month}`];
    if (got.some((x, i) => x !== want[i]))
      problems.push(`${line} ${month}: expected ${want.join(", ")}; the row has ${got.join(", ")}`);
    // Both readings inside the row's ranges (rule 6), to half the rounding of
    // each month chained.
    for (const [reading, miles] of [["no-monitor", nm.c + aboard], ["every-mode", nm.other + aboard], ["every-mode (late rise)", nm.late + aboard]]) {
      readings[reading] += miles;
      for (const [what, value, lo, hi, slack] of [["miles", miles, got[4], got[5], unit / 2], ["cumulative", readings[reading], got[2], got[3], (i + 1) * unit / 2]])
        if (!(value >= lo - slack && value <= hi + slack))
          outside.push(`${line} ${month}: under the ${reading} reading its ${what} are ${whole(value)}, outside the row's ${whole(lo)} to ${whole(hi)}`);
    }
  });
}
const summary = `K = ${whole(K)} Austin miles per unit of camera rate over ${n} weeks; Austin ${whole(sum(SPLITS[0].days.map(d => d.austin)))} of the counter's ${whole(COUNTED)} miles, the other cities' pace ${whole(OTHERS_START)} to ${whole(SPLITS[0].othersEnd)} a day; camera-covered days ${factorsAt(spanStart)} to ${factorsAt(lastCovered)}, the calibration term alone x${CAMERA[0].toFixed(3)} to x${CAMERA[1].toFixed(3)}; x${NO_DATA[0]} to x${NO_DATA[1]} past the camera week; after the second base, Tesla's ${READ.length} later readings through ${LAST.hour} (${whole(LAST.miles - COUNTER.to.miles)} miles), then their newest pace, the last week's average, ${whole(LAST.pace)} a day, with a factor-of-${PACE_FACTOR} range; the counter's other reading leaves ${whole(COUNTED - ABOARD)} miles`;
assert.deepEqual(problems, [],
  `Replicata: recompute Tesla's rows of ${MONTHS.join(" and ")} (both lines) from Tesla's counter, its four measured weeks, the weekly camera rates of Robotaxi Tracker's camera series (the saved tables through ${CAMERA_SERIES.newest}: ${Object.keys(CAMERA_WEEKS).length} whole weeks, through ${iso(Date.parse(lastCameraWeek) + 6 * DAY)}) and the rule in this qual's header, and compare with data/vmt.csv (miles, cumulative, cumulative low, cumulative high, miles low, miles high).
Expectata: the rows equal the recomputation (${summary}).
Resultata:\n  ${problems.join("\n  ")}`);
assert.deepEqual(outside, [],
  `Replicata: take each Tesla line's miles of ${MONTHS.join(" and ")}, and its cumulative miles through each, under both readings of the counter's second base (miles with no safety monitor aboard, ${whole(COUNTED)} between the bases; every mode since launch, which leaves ${whole(COUNTED - ABOARD)}, split on rule 3's straight line and with the other cities' pace flat for ${(D - LATE_RISE.length).toFixed(1)} days and then rising to ${whole(LATE_RISE.end)} a day, the counter's pace less Austin's), and compare them with the ranges of data/vmt.csv's rows (miles low and high, cumulative low and high).
Expectata: each inside its row's range, to half the rows' rounding (${unit / 2} miles a month): the ranges carry the question of which reading is Tesla's (the human, 2026-12-04: "make sure the error bars are wide enough to cover both possibilities").
Resultata:\n  ${outside.join("\n  ")}`);
console.log(`qual pass: Tesla's rows of ${MONTHS.join(" and ")} hold both readings of the counter inside their ranges and equal the split of Tesla's counter miles from the camera series' ${Object.keys(CAMERA_WEEKS).length} whole weeks (through ${CAMERA_SERIES.newest}) (${summary})`);
