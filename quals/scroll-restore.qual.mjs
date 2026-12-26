// A reload, and a return through the history, put the reader back where they
// were, in Chromium, Firefox and WebKit, on a desktop and on phones: once the
// page has built every view again, a section the reader had scrolled to the
// top of the window, past the incident box, is at the top again (or the page
// is scrolled as far as it goes). The browser restores that place itself
// (history.scrollRestoration "auto"); Firefox and WebKit restore it while the
// page loads and not after.
//  - On 2026-10-05 (audit #25) the page built the incident table, the sanity
//    section and the growth charts after its first frame, after the load, so
//    in Firefox and WebKit a reload or a return put the reader where the
//    shorter page could take them: up to ~29,000 px short of the growth
//    section and ~650 px short of the sanity section, and in WebKit 56-119 px
//    past the markets heading (until the second review of 2026-10-05, for
//    reloads and returns; the page builds every view at load since).
//  - The incident box is laid out only near the screen (content-visibility)
//    and is at its cap until it is first drawn (80vh; 50vh under a coarse
//    pointer since 2026-10-31, decision #22; read from the box's max-height):
//    right for a box its rows fill to its cap, which comes back exactly; a
//    short table's box, drawn at its own height while the reader scrolled past
//    it, comes back undrawn at its cap, so a section below it is allowed to
//    come back off by the room its rows leave in the box (its cap minus its
//    drawn height; for two rows 546 px
//    in WebKit at 1200x900, 475 px on a Pixel 7, 336 px on an iPhone 14, and
//    none in Chromium at 1200x900 or in Firefox), and not otherwise
//    (accepted by the human on 2026-10-05, over laying a short table's box
//    out always, which made some filter clicks slower; load-order.qual).
//    That offset is allowed, not required.
//  - WebKit puts the reader in place while data/incidents.js is still on its
//    way, as far down as the bare page then goes, and on a return through the
//    history does not try again: with the file 400 ms late a reader who left
//    at the sanity section came back ~20,000 px short of it, and on an
//    overloaded laptop at any delay (AGENTS.md, ledger 2026-12-25). So the
//    page notes its height for the tab as it is left and holds that much room
//    until it has loaded (index.html, the script that opens the body). In a
//    first version that same day the reader was in place early, but where the
//    bare page's last headings were in view (#sec-markets) WebKit's scroll
//    anchoring then kept a heading still while the sections above it filled,
//    and put the reader ~1,000 px too far down; so the room is held with
//    anchoring off. The page named late has both on every way back to it: its
//    data late, and its load event a second after that, so that it is laid
//    out with its views drawn and its room still held.
// A fresh load starts at the top (or at its fragment: fragment-landing.qual)
// and is not checked here. The reload is the page's own location.reload()
// and the return history.back() from another page of the site: Playwright's
// reload in Firefox is a fresh navigation (navigation type "navigate"),
// which starts at the top.
import assert from "node:assert/strict";
import { ENGINES, devices, serveRepo, openPage, drawnAll } from "./browser.mjs";

// The default view (the incident box full: its cap) and a short table
// (Tesla's incidents of May 2026, two rows: the box shorter than its cap).
const PAGES = {
  // (#sec-assumptions, between the summary and sanity sections, since 2026-11-20.)
  default: { query: "?f=All&s=-&a=1&c=HumansAV.Tesla.Waymo&m=atfault", short: false, late: false,
    sections: ["#sec-browser", "#sec-markets", "#sec-assumptions", "#sec-sanity", "#sec-fleet"] },
  short: { query: "?f=Tesla&s=-&a=1&c=HumansAV.Tesla.Waymo&m=atfault&d=2026-05.2026-05", short: true, late: false,
    sections: ["#sec-markets", "#sec-sanity", "#sec-fleet"] },
  // The default view on a slow connection (since 2026-12-25): its incident
  // data, 4.6 MB, arrives LATE_MS after it is asked for, and an image added
  // here holds its load event back LOAD_MS more. Meanwhile a style that is not
  // the page's is set on its body, as a translation widget sets one.
  late: { query: "?f=All&s=-&a=1&c=HumansAV.Tesla.Waymo&m=atfault", short: false, late: true,
    sections: ["#sec-markets", "#sec-sanity", "#sec-fleet"] },
};
const LATE_MS = 400;
const LOAD_MS = 1000;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function slowConnection(page) {
  await page.route(/\/data\/incidents\.js$/, async route => { await wait(LATE_MS); await route.continue(); });
  await page.route(/\/slow\.svg$/, async route => {
    await wait(LATE_MS + LOAD_MS);
    await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  });
  await page.addInitScript(() => {
    if (location.pathname !== "/") return;
    new Image().src = "/slow.svg";
    addEventListener("DOMContentLoaded", () => document.body.style.setProperty("--theirs", "kept"));
  });
}
const CONFIGS = {
  chromium: [["1200x900", { viewport: { width: 1200, height: 900 } }], ["Pixel 7", devices["Pixel 7"]]],
  firefox: [["1200x900", { viewport: { width: 1200, height: 900 } }], ["412x915", { viewport: { width: 412, height: 915 } }]],
  webkit: [["1200x900", { viewport: { width: 1200, height: 900 } }], ["iPhone 14", devices["iPhone 14"]]],
};
// Each way leaves the page and comes back to it, and names the navigation
// type the page then reads (a document kept in the back/forward cache would
// still read the first load's "navigate", and would test nothing here).
const WAYS = {
  "location.reload()": {
    type: "reload",
    go: async page => { await Promise.all([page.waitForEvent("load"), page.evaluate(() => location.reload())]); },
  },
  "history.back()": {
    type: "back_forward",
    go: async (page, server) => {
      await page.goto(server.url + "favicon.svg", { waitUntil: "load" });
      await Promise.all([page.waitForEvent("load"), page.evaluate(() => history.back())]);
    },
  },
};
const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300)))));

const server = await serveRepo();
const problems = [];
const results = [];
try {
  for (const [engineName, configs] of Object.entries(CONFIGS)) {
    const browser = await ENGINES[engineName].launch();
    try {
      for (const [what, options] of configs) {
        for (const [pageName, { query, short, late, sections }] of Object.entries(PAGES)) {
          const page = await openPage(browser, server.url + query, options);
          if (late) await slowConnection(page);
          for (const [way, { type, go }] of Object.entries(WAYS)) {
            for (const sel of sections) {
              // The reader scrolls down past the incident box (on screen, so
              // drawn) to the section, and leaves. The box is drawn once its
              // rows are no longer skipped: Chromium draws it as it scrolls
              // in, WebKit in the second frame after, Firefox in the third.
              const left = await page.evaluate(async sel => {
                const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                const box = document.querySelector(".table-scroll");
                box.scrollIntoView({ block: "center" });
                const row = document.querySelector("#incidents-body tr");
                for (let i = 0; !row.checkVisibility({ contentVisibilityAuto: true }); i++) {
                  if (i === 30) throw new Error("the incident box was not drawn within 30 frames of being scrolled into view");
                  await new Promise(r => requestAnimationFrame(r));
                }
                await frame();
                const boxHeight = box.getBoundingClientRect().height;
                document.querySelector(sel).scrollIntoView();
                await frame();
                window.__left = true;  // gone once the page is loaded again
                return { scrollY: document.scrollingElement.scrollTop, href: location.href, boxHeight, cap: parseFloat(getComputedStyle(box).maxHeight) };
              }, sel);
              const where = `${engineName} ${what} ${pageName} ${way} at ${sel}`;
              if (left.boxHeight < left.cap - 1 !== short) problems.push(`${where}: the incident box was drawn ${Math.round(left.boxHeight)} px tall (its cap ${Math.round(left.cap)} px), not ${short ? "shorter than" : "at"} its cap: this page no longer tests ${short ? "a short" : "a full"} box`);
              await go(page, server);
              await page.waitForFunction(drawnAll);
              await settle(page);
              const at = await page.evaluate(sel => {
                const se = document.scrollingElement;
                const top = document.querySelector(sel).getBoundingClientRect().top;
                return { top, scrollY: se.scrollTop, want: Math.min(top + se.scrollTop, se.scrollHeight - se.clientHeight),
                  type: performance.getEntriesByType("navigation")[0].type, kept: window.__left === true, href: location.href };
              }, sel);
              results.push(`${where}: top ${Math.round(at.top)}, scrollY ${Math.round(left.scrollY)} -> ${Math.round(at.scrollY)} (want ${Math.round(at.want)}), ${at.type}`);
              if (at.type !== type || at.kept) problems.push(`${where}: the page came back as navigation type ${JSON.stringify(at.type)}${at.kept ? ", the same document (back/forward cache)" : ""}, not as a ${JSON.stringify(type)} load of a new document, so the check did not run`);
              // How far below the window's top the section came back, and the
              // most it may: none with a full box, the room a short table's
              // rows leave in its box with a short one.
              const off = at.want - at.scrollY;
              const room = short ? left.cap - left.boxHeight : 0;
              if (!(off >= -1 && off <= room + 1)) problems.push(`${where}: the section's top is ${Math.round(at.top)} px below the window's top, scrolled to ${Math.round(at.scrollY)} px (left at ${Math.round(left.scrollY)} px) where ${Math.round(at.want)} px puts it at the top${short ? ` (allowed: up to ${Math.round(room)} px below it, the room the table's rows leave in its ${Math.round(left.cap)} px box)` : ""}`);
              if (at.href !== left.href) problems.push(`${where}: the address changed from ${left.href} to ${at.href}`);
            }
          }
          // The room the page held for the return is given back once it has
          // loaded: a section collapsed after that shortens the page by itself.
          const { body, fell, theirs } = await page.evaluate(() => {
            const height = () => document.documentElement.scrollHeight, toggle = document.querySelector("#sec-sanity .sec-toggle");
            const body = document.querySelector("#sec-sanity .sec-body").offsetHeight, open = height();
            toggle.click();
            const shut = height();
            toggle.click();
            return { body, fell: open - shut, theirs: document.body.style.getPropertyValue("--theirs") };
          });
          if (fell < body - 1) problems.push(`${engineName} ${what} ${pageName}: collapsing #sec-sanity after the last return made the page ${Math.round(fell)} px shorter, not by its ${Math.round(body)} px: the page still holds room it does not fill`);
          if (late && theirs !== "kept") problems.push(`${engineName} ${what} ${pageName}: the style set on the body while the page loaded reads ${JSON.stringify(theirs)} after the last return, not "kept": the page took off more than the room it held`);
          if (page.errors.length > 0) problems.push(`${engineName} ${what} ${pageName}: page errors ${JSON.stringify(page.errors)}`);
          await page.context().close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
for (const p of problems) console.error(p);
assert.ok(problems.length === 0,
  `Replicata: in Chromium, Firefox and WebKit, at 1200x900 and on a phone (Pixel 7, Firefox at 412x915, iPhone 14), open ${PAGES.default.query} (the default view) and ${PAGES.short.query} (a two-row incident table) fresh and wait until every view is built; then, for each of ${PAGES.default.sections.join(", ")} in turn (on the second page those below the incident box), scroll the incident box into view and then the section to the top of the window, and either reload from the page (location.reload()) or go to another page of the site and come back (history.back()), and wait until every view is built again. Do the same on the default view for ${PAGES.late.sections.join(" and ")}, with data/incidents.js arriving ${LATE_MS} ms late on every way back and the load event ${LOAD_MS} ms after it, a custom property set on the body in between. After the last return to each page collapse #sec-sanity.
Expectata: each time, the page a new load of navigation type "reload" or "back_forward", the address unchanged, no page error; on the default page (the incident box drawn at its cap, 80vh or under a coarse pointer 50vh) the section's top back at the top of the window (or the page scrolled as far as it goes); on the two-row page (its box drawn shorter) the section's top at most the room its rows leave in the box below that (its cap minus the box's drawn height), and not above it. The page as much shorter as the section it collapsed was tall, and the custom property still set.
Resultata: ${problems.length} problems in ${results.length} returns:
${problems.join("\n")}`);
console.log(`qual pass: ${results.length} reloads and returns through the history put the reader back where they were (with a short incident table, within the room its rows leave in its box), its incident data on time or ${LATE_MS} ms late, in three engines, desktop and phone`);
