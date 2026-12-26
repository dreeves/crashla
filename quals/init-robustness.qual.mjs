// The page draws in a hidden or zero-width iframe and in a very narrow
// window, and recovers once it has width (audit 2026-10-04 #32). Init used to
// measure the charts' column first and assert it had width, then lay out the
// charts, and only after them build the incident browser, the sanity section
// and the URL state and register the listeners, the tooltips, the
// collapsible sections and the markets. So in a display:none iframe the
// measurement threw ("the charts' column has no width") and, shown later, the
// page stayed blank: no charts, cards, rows, sanity tables or colophon,
// markets stuck "Loading...", dead toggles. In a window of ~136 CSS px or
// less the charts' layout threw ("drawLogXTicks: mapX must grow with x"),
// and widening recovered nothing. Now init sets up everything that is not a
// chart first, the charts draw at their column's width (no narrower than
// CHART_MIN_W, scaled down into a narrower column), a page with no width
// draws them at CHART_MIN_W, and the resize that gives it width redraws them;
// the column assert stays for a viewport at least CHART_MIN_W wide whose
// column has no width.
// It also draws in a Firefox with Navigation Timing turned off
// (dom.enable_performance_navigation_timing false), which lists no navigation
// entry: on 2026-10-05 init read that entry, to tell a reload or a return
// through the history from a fresh load, and asserted that it existed, so
// there it drew nothing (until later that day, when init went back to building
// every view at load on every load; load-order.qual).
// And it draws, with no error shown, in a browser that blocks storage, where
// it cannot note its height for a reader's return (since 2026-12-25;
// index.html's script, scroll-restore.qual).
import assert from "node:assert/strict";
import { ENGINES, serveRepo, drawnAll } from "./browser.mjs";

// What a document drew. (An element's textContent is a string, so the
// '|| ""' each of the two reads below carried until 2026-11-06 never fired.)
const SUMMARY = () => {
  const q = s => document.querySelectorAll(s).length;
  return {
    charts: q("svg.month-svg"), cards: q(".mpi-card"), rows: q("#incidents-body tr"),
    markets: q("#predmarket-panel .pm-card"), sanity: document.getElementById("sanity-checks").textContent.length,
    colophon: document.getElementById("colophon").textContent.length > 0,
    chartViewW: typeof chartViewW === "number" ? chartViewW : null,
    // The assumptions list's rows and its entries (since 2026-11-20).
    assumptions: q("#assumptions-list tr[id^='assumption-']"),
    entries: typeof ASSUMPTIONS === "undefined" ? 0 : ASSUMPTIONS.length,
  };
};
const drewAll = s => s.charts >= 6 && s.cards >= 6 && s.rows > 100 && s.markets > 10 && s.sanity > 5000 && s.colophon &&
  s.entries > 0 && s.assumptions === s.entries;
// A section heading toggles its section.
const TOGGLES = async () => {
  const sec = document.getElementById("sec-browser");
  const before = sec.classList.contains("collapsed");
  sec.querySelector(".sec-toggle").click();
  const after = sec.classList.contains("collapsed");
  if (after !== before) sec.querySelector(".sec-toggle").click();
  return after !== before;
};

// The frame of the page's one iframe, waited for up to 5 s and then required
// (until 2026-11-04 a frame that never appeared failed as a TypeError, "Cannot
// read properties of null", naming no frame).
async function pageFrame(page, where) {
  let frame;
  for (let i = 0; i < 100 && !frame; i++) {
    frame = page.frames().find(f => f.url().startsWith(server.url));
    if (!frame) await page.waitForTimeout(50);
  }
  assert.ok(frame !== undefined,
    `Replicata: ${where}, and wait up to 5 s for its frame.
Expectata: a frame whose URL is under ${server.url}.
Resultata: the page's frames ${JSON.stringify(page.frames().map(f => f.url()))}.`);
  return frame;
}

const server = await serveRepo();
const problems = [];
try {
  for (const [engineName, engine] of Object.entries(ENGINES)) {
    const browser = await engine.launch();
    try {
      // 1. An iframe hidden (display:none) or zero-width at load, shown later.
      for (const [what, style] of [["display:none", "display:none;width:900px;height:700px"], ["width:0", "width:0;height:700px;border:0"]]) {
        const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
        await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, route => route.abort("internetdisconnected"));
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", err => errors.push(err.message));
        await page.setContent(`<iframe id="f" style="${style}" src="${server.url}"></iframe>`);
        const frame = await pageFrame(page, `in ${engineName}, load the page in an iframe styled ${style}`);
        await frame.waitForFunction(() => document.readyState === "complete");
        await frame.waitForFunction(() => document.querySelector(".pm-refresh") !== null &&
          document.querySelector(".pm-refresh").getAttribute("aria-disabled") !== "true", null, { timeout: 30000 }).catch(() => {});
        await page.evaluate(() => { const f = document.getElementById("f"); f.style.display = "block"; f.style.width = "900px"; });
        await frame.waitForFunction(() => typeof chartViewW === "number" && chartViewW > 500, null, { timeout: 10000 }).catch(() => {});
        // The views below the charts (built at load).
        await frame.waitForFunction(drawnAll, null, { timeout: 10000 }).catch(() => {});
        const shown = await frame.evaluate(SUMMARY);
        const toggles = await frame.evaluate(TOGGLES);
        if (!drewAll(shown) || !toggles || shown.chartViewW < 500) problems.push(`${engineName}, iframe ${what} at load then shown 900 px wide: ${JSON.stringify({ shown, toggles })}; want every chart, card, row, market, the sanity section and a row for each entry of the assumptions list drawn, the charts at the shown width, and the section toggles working`);
        if (errors.length > 0) problems.push(`${engineName}, iframe ${what}: page errors ${JSON.stringify(errors)}`);
        await context.close();
      }
      // 2. A 130 CSS px window, widened to 1200.
      {
        const context = await browser.newContext({ viewport: { width: 130, height: 800 } });
        await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, route => route.abort("internetdisconnected"));
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", err => errors.push(err.message));
        await page.goto(server.url, { waitUntil: "load" });
        await page.waitForFunction(() => document.querySelector(".pm-refresh") !== null &&
          document.querySelector(".pm-refresh").getAttribute("aria-disabled") !== "true", null, { timeout: 30000 }).catch(() => {});
        await page.waitForFunction(drawnAll, null, { timeout: 10000 }).catch(() => {});
        const narrow = await page.evaluate(SUMMARY);
        await page.setViewportSize({ width: 1200, height: 800 });
        await page.waitForFunction(() => typeof chartViewW === "number" && chartViewW === 900, null, { timeout: 10000 }).catch(() => {});
        const wide = await page.evaluate(SUMMARY);
        const toggles = await page.evaluate(TOGGLES);
        if (!drewAll(narrow) || !drewAll(wide) || wide.chartViewW !== 900 || !toggles) problems.push(`${engineName}, 130 px window widened to 1200: ${JSON.stringify({ narrow, wide, toggles })}; want everything drawn at 130 px (the charts at their narrowest layout) and the charts redrawn at 900 units once widened, toggles working`);
        if (errors.length > 0) problems.push(`${engineName}, 130 px window: page errors ${JSON.stringify(errors)}`);
        await context.close();
      }
      // 3. The assert still catches a column that collapses on a page with
      // width: style.css served with the column forced to zero width.
      {
        const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
        await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, route => route.abort("internetdisconnected"));
        await context.route(/style\.css$/, async route => {
          const res = await route.fetch();
          await route.fulfill({ response: res, body: (await res.text()) + "\n#month-panel { width: 0; overflow: hidden; }\n" });
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", err => errors.push(err.message));
        await page.goto(server.url, { waitUntil: "load" });
        await page.waitForTimeout(500);
        if (!errors.some(e => /the charts' column has no width/.test(e))) problems.push(`${engineName}, a 1200 px page whose column CSS forces to zero width: page errors ${JSON.stringify(errors)}; want "the charts' column has no width"`);
        await context.close();
      }
      // 4. A browser that blocks storage: a sandboxed iframe, whose every use
      // of sessionStorage throws. The page draws, and shows no error then or
      // as it is left (the pagehide event, sent to it here).
      {
        const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
        await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, route => route.abort("internetdisconnected"));
        const page = await context.newPage();
        await page.setContent(`<iframe sandbox="allow-scripts" style="width:900px;height:700px;border:0" src="${server.url}"></iframe>`);
        const frame = await pageFrame(page, `in ${engineName}, load the page in a sandboxed iframe`);
        await frame.waitForFunction(() => document.readyState === "complete");
        await frame.waitForFunction(() => document.querySelector(".pm-refresh") !== null &&
          document.querySelector(".pm-refresh").getAttribute("aria-disabled") !== "true", null, { timeout: 30000 }).catch(() => {});
        await frame.waitForFunction(drawnAll, null, { timeout: 10000 }).catch(() => {});
        const blocked = await frame.evaluate(() => { try { return sessionStorage === null; } catch { return true; } });
        const drawn = await frame.evaluate(SUMMARY);
        const toggles = await frame.evaluate(TOGGLES);
        const banner = await frame.evaluate(() => {
          window.dispatchEvent(new PageTransitionEvent("pagehide"));
          const b = document.getElementById("url-banner");
          return b.hidden ? null : b.textContent.replace(/\s+/g, " ").trim();
        });
        if (!blocked) problems.push(`${engineName}, a sandboxed iframe: sessionStorage works there, so this case tests nothing`);
        if (!drewAll(drawn) || !toggles) problems.push(`${engineName}, storage blocked: ${JSON.stringify({ drawn, toggles })}; want every chart, card, row, market, the sanity section and the assumptions list's rows drawn, and the toggles working`);
        if (banner !== null) problems.push(`${engineName}, storage blocked: the banner shows ${JSON.stringify(banner)}; want no banner`);
        await context.close();
      }
    } finally {
      await browser.close();
    }
  }
  // 5. Firefox with Navigation Timing off: no navigation entry.
  {
    const browser = await ENGINES.firefox.launch({ firefoxUserPrefs: { "dom.enable_performance_navigation_timing": false } });
    try {
      const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
      await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, route => route.abort("internetdisconnected"));
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", err => errors.push(err.message));
      await page.goto(server.url, { waitUntil: "load" });
      await page.waitForFunction(() => document.querySelector(".pm-refresh") !== null &&
        document.querySelector(".pm-refresh").getAttribute("aria-disabled") !== "true", null, { timeout: 30000 }).catch(() => {});
      await page.waitForFunction(drawnAll, null, { timeout: 10000 }).catch(() => {});
      const entries = await page.evaluate(() => performance.getEntriesByType("navigation").length);
      const drawn = await page.evaluate(SUMMARY);
      if (entries !== 0) problems.push(`firefox with dom.enable_performance_navigation_timing false lists ${entries} navigation entries, so this case tests nothing`);
      if (!drewAll(drawn)) problems.push(`firefox with Navigation Timing off: ${JSON.stringify(drawn)}; want every chart, card, row, market, the sanity section and the assumptions list's rows drawn`);
      if (errors.length > 0) problems.push(`firefox with Navigation Timing off: page errors ${JSON.stringify(errors)}`);
      await context.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
for (const p of problems) console.error(p);
assert.ok(problems.length === 0,
  `Replicata: in Chromium, Firefox and WebKit, load the page in an iframe styled display:none (then width:0), show it 900 px wide; load it in a 130 CSS px window, then widen it to 1200; and load it at 1200 px with style.css forcing #month-panel to zero width. Load it in a sandboxed iframe, where storage is blocked, and send it the pagehide event. Then load it at 1200 px in a Firefox launched with dom.enable_performance_navigation_timing false.
Expectata: no page error; every chart, summary card, incident row, market card, the sanity section and a row for each entry of the assumptions list drawn; the charts at the shown width (900 units once the column allows); the section toggles working. And a 1200 px page whose stylesheet collapses the charts' column still fails loudly ("the charts' column has no width"). With storage blocked it draws everything too and shows no banner. The Firefox without Navigation Timing (no navigation entry) draws everything too, with no page error.
Resultata: ${problems.length} problems:
${problems.join("\n")}`);
console.log("qual pass: the page draws in a hidden or zero-width iframe and in a 130 px window, and redraws its charts once it has width, in Chromium, Firefox and WebKit, draws with no error shown where storage is blocked, and draws in a Firefox that lists no navigation entry");
