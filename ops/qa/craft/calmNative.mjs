import fs from "node:fs";
import path from "node:path";
import { visibleControls } from "./calm.mjs";

// Shared by Chromium and the Mac scratch WebView. The row extends behind the
// trailing buttons, so only the space before their group is a drag candidate.
export function titleBarSpot(doc) {
  const title = doc.querySelector('[data-craft="title-menu"]');
  if (!title) return null;
  const row = title.closest(".titlebar-row");
  const r = title.getBoundingClientRect();
  const end = row.querySelector("[data-titlebar-actions]").getBoundingClientRect().left;
  const y = r.top + r.height / 2;
  const width = end - r.right;
  return {
    x: r.left + r.width / 2, y, width,
    free: width > 0 && doc.elementFromPoint(r.right + width / 2, y) === row
  };
}

// Only the scratch server serves this copy. XCTest reports several real WebKit
// popovers as "Other", so count the actual document, then add the SwiftUI hits.
export function nativeFixture(root, scratch, fixture, phone = false) {
  const webDist = path.join(scratch, "calm-web");
  fs.cpSync(path.join(root, "apps/web/dist"), webDist, { recursive: true });
  const index = path.join(webDist, "index.html");
  const script = `
    window.qaTitleBarSpot = ${titleBarSpot};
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
