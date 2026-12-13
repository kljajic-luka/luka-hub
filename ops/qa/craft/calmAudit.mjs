import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { bootHub } from "../hub.mjs";
import { openSampleThread } from "../openThread.mjs";
import { measure, settleSurface, visibleControls } from "./calm.mjs";

export async function auditCalm(browser, scratch, out) {
  const samples = [];
  if (out) fs.mkdirSync(out, { recursive: true });
  for (const fixture of ["legacy", "idle", "active"]) {
    const legacy = fixture === "legacy";
    const hub = await bootHub(path.join(scratch, fixture), { calmFixture: fixture, autoRuns: legacy });
    try {
      for (const theme of ["dark", "light"]) for (const width of [1440, 390]) {
        const page = await browser.page();
        const mobile = width === 390;
        try {
          await page.setViewport({ width, height: mobile ? 844 : 900, mobile, scale: mobile ? 2 : 1 });
          await page.setMedia({ theme, reducedMotion: false });
          await page.addInitScript(`localStorage.clear(); sessionStorage.clear();
            localStorage.setItem("luka_hub_theme_v2","1");
            localStorage.setItem("luka_hub_theme", "${theme}");
            localStorage.setItem("luka_hub_sidebar_open_projects",'["qa-rhythm","qa-studio"]');
            ${!legacy ? 'localStorage.setItem("calmUi","1");' : ""}`);
          await page.goto(hub.base);
          await page.waitFor(`[data-calm-ui="${!legacy}"] [data-craft="home"]`);
          if (!legacy) {
            await page.waitFor(`[data-usage-pill][title*="${fixture === "idle" ? 22 : 95}%"]`);
            if (!mobile) await page.waitFor('aside [data-project-row="qa-studio"]');
          }
          for (const surface of ["home", "thread"]) {
            if (surface === "thread") await openSampleThread(page, width);
            if (surface === "thread" && fixture === "active") {
              await page.waitFor('[data-review-badge][title*="1 changed file (+2 −0)"]');
            }
            await page.sleep(900);
            await settleSurface(page);
            const name = [fixture, surface, width, theme].join("-");
            if (out) await page.screenshot(path.join(out, name + ".png"));
            const m = await measure(page, legacy);
            const sample = { name, fixture, surface, width, theme, ...m };
            samples.push(sample);
            if (out) fs.writeFileSync(path.join(out, name + ".json"), JSON.stringify(sample, null, 2));
            assert(m.exposed > 0 && m.total > 0, name);
            if (legacy) assert.equal(m.historical.length, mobile ? (surface === "home" ? 17 : 24) : (surface === "home" ? 40 : 47), name);
            if (!legacy && surface === "thread") {
              const active = fixture === "active";
              assert.equal(m.controls.some(c => c.label === "Send answer"), active, name);
              assert.equal(m.controls.some(c => c.label === "Review changes"), active, name);
              if (!mobile && !active) assert.equal(m.controls.filter(c => c.row).length, 8, name);
              const plusOne = await page.evaluate(`(() => {
                const button = document.createElement("button");
                button.style.cssText = "position:fixed;left:50%;top:50%;z-index:2147483647";
                button.textContent = "Probe";
                document.querySelector("header").append(button);
                const controls = (${visibleControls})();
                button.remove();
                return controls.length;
              })()`);
              assert.equal(plusOne, m.total + 1, name);
            }
          }
        } finally {
          await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
          await page.close();
        }
      }
    } finally {
      hub.child.kill("SIGKILL");
    }
  }
  return samples;
}
