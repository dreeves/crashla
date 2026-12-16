import assert from "node:assert/strict";
import vm from "node:vm";
import { appScript, dataScript } from "./load-app.mjs";

// Tesla's growth forecasts (for GROWTH_FORECAST_DATE) may not sit below what
// Tesla's newest measurements already imply: the path's start held flat. The
// start (TESLA_PATH_START) is the day after data/vmt.csv's newest Tesla month,
// that month's cumulative and its late-month rate, since 2026-12-16 the pace
// Tesla's newest counter reading states plus the month's monitor-aboard
// miles a day (quals/growth-ghost-month.qual.mjs holds it to the rows, and
// quals/assumptions-list.qual.mjs its reading to the camera qual's newest).
// - Miles: the robotaxi lane's median is at least the start's cumulative plus
//   its daily miles held flat through the day before the forecast date. A
//   median below that assumes a decline no data show.
// - Fleet: the robotaxi lane's median is at least the start's daily miles
//   over TESLA_MILES_PER_CAR_DAY, the cars driving on a typical day at that
//   pace.
// The floors follow each newer reading or month, so a forecast that falls
// behind the data turns this red until it is re-authored. Since 2026-12-16,
// when Tesla's scenarios were rebuilt on the December 2026 pace (the human:
// "yes to rebuilding tesla scenarios"). From 2026-10-23 to 2026-12-16 the
// floors rested on October 2026's measurements: the cumulative through Oct 18
// (data/vmt.csv's end-September cumulative plus Tesla's 1,179,333 no-monitor
// miles for Oct 1-18) plus the week to Oct 18 (557,694 miles) held flat, and
// that week's 79,669 miles a day over ~180 miles per vehicle-day, ~442
// vehicles (2026-10-23: the forecasts of 2026-09-04/26 had scenario A reach
// 5.5M cumulative miles and 240 vehicles by Jan 1, both overtaken by
// mid-October once tesla.com/robotaxi/safety published weekly miles).
const ctx = vm.createContext({
  console, Math, Number, Float64Array, Map, Object,
  document: {
    getElementById() { return { textContent: "", innerHTML: "" }; },
    createElement() { return { textContent: "", innerHTML: "" }; },
  },
});
vm.runInContext(dataScript, ctx, { filename: "data.js" });
vm.runInContext(appScript, ctx, { filename: "crashla.js" });
vm.runInContext("vmtRows = parseVmtCsv(VMT_CSV_TEXT);", ctx);
const FORECAST_DATE = vm.runInContext("GROWTH_FORECAST_DATE", ctx);
const start = JSON.parse(vm.runInContext("JSON.stringify(TESLA_PATH_START)", ctx));
const PER_CAR_DAY = vm.runInContext("TESLA_MILES_PER_CAR_DAY", ctx);
// The days from the start through the day before the forecast date, whole.
const DAYS_TO_FORECAST = (Date.parse(FORECAST_DATE) - Date.parse(start.day)) / 86400000;
assert.ok(Number.isInteger(DAYS_TO_FORECAST) && DAYS_TO_FORECAST > 0 && start.cumulative > 0 && start.milesPerDay > 0 && PER_CAR_DAY > 0,
  `Replicata: read TESLA_PATH_START, TESLA_MILES_PER_CAR_DAY and GROWTH_FORECAST_DATE in crashla.js.
Expectata: a start before the forecast date by whole days, with a positive cumulative and daily miles, and a positive miles a car-day.
Resultata: ${JSON.stringify(start)}, ${PER_CAR_DAY}, ${FORECAST_DATE}.`);
const milesFloor = start.cumulative + start.milesPerDay * DAYS_TO_FORECAST;
const fleetFloor = start.milesPerDay / PER_CAR_DAY;
// The robotaxi lane is read, never assumed (until 2026-11-06 a metric
// without one stopped this qual on a TypeError naming nothing). assert is
// crashla.js's, which throws its message with the details appended.
const med = JSON.parse(vm.runInContext(`JSON.stringify(Object.fromEntries(["miles", "fleet"].map(m => {
  const curves = fleetDistributionCurves(m);
  const lane = curves.find(c => c.key === "robotaxi");
  assert(lane !== undefined, "Replicata: draw the growth forecast's lanes on " + m + " (fleetDistributionCurves) and find Tesla's robotaxi lane (key \\"robotaxi\\").\\nExpectata: one, its median the forecast this check floors.\\nResultata: none; the lanes' keys are", curves.map(c => c.key));
  return [m, lane.median];
})))`, ctx));

const fmt = n => Math.round(n).toLocaleString("en-US");
assert.ok(med.miles >= milesFloor && med.fleet >= fleetFloor,
  `Replicata: read Tesla's robotaxi-lane medians for cumulative miles and fleet size on the forecast date (${FORECAST_DATE}).
Expectata: miles median >= ${fmt(milesFloor)} (TESLA_PATH_START's cumulative, ${fmt(start.cumulative)} on ${start.day}, plus its ${fmt(start.milesPerDay)} miles a day held flat for the ${DAYS_TO_FORECAST} days through the day before the forecast date); fleet median >= ${fmt(fleetFloor)} (those daily miles at ${PER_CAR_DAY} miles a car-day).
Resultata: miles median ${fmt(med.miles)}, fleet median ${fmt(med.fleet)}.`);

console.log(`qual pass: Tesla's ${FORECAST_DATE} medians (${fmt(med.miles)} miles, ${fmt(med.fleet)} car-equivalents) sit at or above its path's start held flat (miles floor ${fmt(milesFloor)} over ${DAYS_TO_FORECAST} days from ${start.day}; fleet floor ${fmt(fleetFloor)})`);
