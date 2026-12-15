import fs from "node:fs";
import path from "node:path";
import { visibleControls } from "./calm.mjs";

// Only the scratch server serves this copy. XCTest reports several real WebKit
// popovers as "Other", so count the actual document, then add the SwiftUI hits.
export function nativeFixture(root, scratch, fixture, phone = false) {
  const webDist = path.join(scratch, "calm-web");
  fs.cpSync(path.join(root, "apps/web/dist"), webDist, { recursive: true });
  const index = path.join(webDist, "index.html");
  const script = `
    window.qaVisibleControls = ${visibleControls};
    if (!${phone}) localStorage.setItem("calmUi", "${fixture === "legacy" ? 0 : 1}");
    localStorage.setItem("luka_hub_sidebar_open_projects",'["qa-rhythm","qa-studio"]');
    if (${phone}) {
      const result = document.createElement("span");
      result.className = "sr-only";
      document.body.append(result);
      setInterval(() => {
        const controls = window.qaVisibleControls();
        const regions = {};
        for (const {region} of controls) regions[region] = (regions[region] || 0) + 1;
        const text = "CalmWeb " + controls.length + " " + JSON.stringify(regions) + " flag=" + document.querySelector("[data-calm-ui]")?.dataset.calmUi + " iw=" + innerWidth + " mm=" + matchMedia("(max-width: 767.98px)").matches;
        if (result.textContent !== text) result.textContent = text;
      }, 250);
    }`;
  fs.writeFileSync(path.join(webDist, "calm-qa.js"), script);
  fs.writeFileSync(index, fs.readFileSync(index, "utf8").replace("</body>", '<script src="/calm-qa.js"></script></body>'));
  return { webDist, calmFixture: fixture, autoRuns: fixture === "legacy" };
}
