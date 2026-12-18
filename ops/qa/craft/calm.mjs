/* global document */
import axe from "axe-core";

// Keep this self-contained. The Mac probe evaluates it in both WebKit documents.
export function visibleControls(doc = document, legacy = false) {
  const selector = 'button,a[href],input,textarea,select,summary,[role="button"],[role="tab"],[role="switch"],[role="menuitem"],[role="link"],[role="checkbox"],[role="radio"]';
  const view = doc.defaultView;
  const controls = [];
  for (const el of doc.querySelectorAll(selector)) {
    if (el.parentElement?.closest('button,a[href],[role="button"],[role="link"]')) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (x < 0 || x >= view.innerWidth || y < 0 || y >= view.innerHeight || !el.contains(doc.elementFromPoint(x, y))) continue;
    let opacity = 1;
    for (let p = el; p; p = legacy ? null : p.parentElement) {
      const style = view.getComputedStyle(p);
      if (style.visibility === "hidden" || style.display === "none") opacity = 0;
      opacity *= Number(style.opacity);
    }
    if (opacity < 0.05) continue;
    const region = el.closest('[role="dialog"]') ? "dialog" : el.closest('aside,[data-craft="sidebar"]') ? "sidebar"
      : el.closest("form")?.querySelector("textarea") ? "composer"
      : el.closest("article[data-message-id]") ? "message" : el.closest("header") ? "header"
      : el.closest("footer") ? "footer" : "main";
    const label = el.getAttribute("aria-label") || el.title || el.textContent.trim().slice(0, 60) || el.tagName;
    controls.push({ region, label, row: Boolean(el.closest('[data-project-row],[data-craft="sidebar-row"][data-state]')) && !el.matches("[data-project-new]") });
  }
  return controls;
}

/** Counts and axe findings of a page the caller has settled. */
export async function measure(page, legacy) {
  const controls = await page.evaluate(`(${visibleControls})()`);
  const historical = legacy ? await page.evaluate(`(${visibleControls})(document, true)`) : undefined;
  const regions = {};
  for (const { region } of controls) regions[region] = (regions[region] ?? 0) + 1;
  const { nodes } = await page.cdp("Accessibility.getFullAXTree");
  const exposed = nodes.filter(n => !n.ignored).length;
  const issues = await axeFindings(page);
  const fixed = controls.filter(c => !c.row).length;
  return { total: controls.length, fixed, regions, exposed, controls, historical, issues };
}

// A late thread update can mount a new title during the first fade. Wait for
// a quiet interval, including replacement animations, without stopping live loops.
export async function settleSurface(page) {
  await page.evaluate(`(async () => {
    const start = performance.now();
    let quiet = start;
    while (performance.now() - start < 3500) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (document.getAnimations().some(a => a.playState === "running" && a.effect?.getComputedTiming().endTime < 1000)) {
        quiet = performance.now();
      } else if (performance.now() - quiet >= 300) return true;
    }
    throw new Error("Calm surface never settled");
  })()`);
}

/** Settles first: text halfway through a fade has a contrast nobody is shown. */
export async function accessibilityIssues(page) {
  await settleSurface(page);
  return axeFindings(page);
}

async function axeFindings(page) {
  await page.evaluate(axe.source);
  return page.evaluate(`axe.run(document, {
    runOnly: { type: "tag", values: ["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"] },
    resultTypes: ["violations"]
  }).then(r => r.violations.flatMap(v => v.nodes.map(n => ({ rule: v.id, target: n.target, reason: n.failureSummary }))))`);
}
