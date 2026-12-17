/* global console */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

/** M04: compare the same 390px Home touch from two built checkouts, with an inert, local CLI.
 * CHROME_BIN=/path/to/chrome node ops/qa/phone-home-send.mjs /path/to/parent /path/to/candidate
 * Counts actual requests; 'paint' is the first frame with the matching optimistic DOM bubble
 * and visible bounds, not physical display or UIKit timing. Never target a live Hub. */
const roots = process.argv.slice(2);
assert.equal(roots.length, 2, "supply two local, already-built checkouts");
const samples = Number(process.env.HUB_QA_SAMPLES ?? 50);
assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 100);
const load = (root, file) => import(pathToFileURL(path.join(path.resolve(root), "ops/qa", file)));
const { launchChrome, findChrome, connect } = await load(roots[1], "cdp.mjs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "phone-home-send-"));
const chrome = await launchChrome(findChrome(), path.join(dir, "browser"));
const browser = await connect(chrome.wsUrl);
async function fixture(root, label, work) {
  const { withHub, openCalmPage, closeCalmPage } = await load(root, "craft/calmPage.mjs");
  const { setDraft } = await load(root, "openThread.mjs");
  const data = [];
  await withHub(path.join(dir, label), { calmFixture: "idle", claudeFake: true }, async ({ base }) => {
    const sampleOnce = async (i) => {
      const page = await openCalmPage(browser, base, { width: 390, thread: false, calm: true });
      try {
        const words = "Fixture " + label + " " + i;
        await setDraft(page, words);
        const c = await page.evaluate(`(() => {
          const button = document.querySelector('button[aria-label="Send message"]');
          if (!button || button.disabled) throw Error("Home send not available");
          const result = window.__homeTiming = { requests: 0, start: null, dispatch: null, paint: null, maxGap: 0, shifts: 0, moves: 0 };
          const observer = new PerformanceObserver(list => {
            if (result.start !== null) for (const entry of list.getEntries()) result.shifts += entry.value;
          });
          observer.observe({type: "layout-shift", buffered: false});
          const animate = Element.prototype.animate;
          Element.prototype.animate = function(frames,timing) {
            if (result.start !== null && timing.duration === 260 && this.matches("[data-message-text],[data-phone-editor]")) result.moves++;
            return animate.call(this,frames,timing);
          };
          let previous = 0, running = true;
          const gaps = now => {
            if (!running) return;
            if (result.start !== null && previous >= result.start) result.maxGap = Math.max(result.maxGap,now-previous);
            previous=now; requestAnimationFrame(gaps);
          };
          requestAnimationFrame(gaps);
          window.__endTiming=()=>{ running=false; observer.disconnect(); return {...result}; };
          button.addEventListener("click", () => { result.start = performance.now(); }, { capture:true, once:true });
          const original = window.fetch.bind(window);
          window.fetch = (input, init) => {
            if (String(input).endsWith("/api/chat/stream")) {
              result.requests++; result.dispatch = performance.now() - result.start;
            }
            return original(input, init);
          };
          const frame = () => {
            const node = [...document.querySelectorAll("[data-user-prompt]")].find(el => el.textContent.includes(${JSON.stringify(words)}));
            if (result.start !== null && node?.getBoundingClientRect().height) result.paint = performance.now() - result.start;
            else requestAnimationFrame(frame);
          }; requestAnimationFrame(frame);
          const {x,y,width,height} = button.getBoundingClientRect();
          return {x:x+width/2,y:y+height/2};
        })()`);
        await page.cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
        await page.cdp("Input.dispatchTouchEvent", { type:"touchStart",touchPoints:[c] });
        await page.cdp("Input.dispatchTouchEvent", { type:"touchEnd",touchPoints:[] });
        const sample = await page.evaluate(`new Promise((resolve,reject) => {
          const end = performance.now()+10000;
          const read = () => {
            const r=window.__homeTiming;
            if (r.paint !== null && r.dispatch !== null) resolve({...r});
            else if (performance.now()>end) reject(Error("Missing send or bubble: "+JSON.stringify(r)));
            else requestAnimationFrame(read);
          }; read();
        })`);
        assert.equal(sample.requests, 1);
        await page.sleep(300);
        const complete = await page.evaluate("window.__endTiming()");
        assert.equal(complete.requests, 1, "one touch produced more than one dispatch");
        if (i >= 0) data.push(complete);
      } finally { await closeCalmPage(page); }
    };
    await work(sampleOnce);
  });
  const quantile = (key,q) => Math.round(data.map(row => row[key]).sort((a,b)=>a-b)[Math.ceil(q*data.length)-1]*100)/100;
  console.log(JSON.stringify({ label, samples: data.length, requests: data.reduce((n,r)=>n+r.requests,0),
    dispatchMs: [quantile("dispatch",.5),quantile("dispatch",.95)], firstBubbleFrameMs: [quantile("paint",.5),quantile("paint",.95)],
    maxFrameGapP95Ms: quantile("maxGap",.95), layoutShiftsP95: quantile("shifts",.95), animatedSends: data.filter(r=>r.moves>0).length }));
}
try {
  await fixture(roots[0], "parent", parent => fixture(roots[1], "candidate", async candidate => {
    await parent(-1); await candidate(-1);
    for (let i=0;i<samples;i++) {
      if (i%2) { await candidate(i); await parent(i); } else { await parent(i); await candidate(i); }
    }
  }));
}
finally { await browser.close(); chrome.child?.kill(); }
