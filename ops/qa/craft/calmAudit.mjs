import fs from "node:fs";
import path from "node:path";
import { bootHub } from "../hub.mjs";
import { openSampleThread } from "../openThread.mjs";
import { measure, settleSurface, visibleControls } from "./calm.mjs";

export const CALM_FIXTURES = ["legacy", "idle", "active"];
export const CALM_THEMES = ["dark", "light"];
export const CALM_WIDTHS = [1440, 390];
export const CALM_SURFACES = ["home", "thread"];

/** Historical baseline control counts from ADR 0066 slice 01 (never relax these). */
export const HISTORICAL_BASELINES = {
  "home-1440": 40,
  "thread-1440": 47,
  "home-390": 17,
  "thread-390": 24
};

/** Rollout complexity budgets from ADR 0066 (advisory until slice 20). */
export const CALM_BUDGETS = {
  "thread-1440": { fixed: 12, idle: 18, active: 22, exposed: 350 },
  "home-1440": { fixed: 8, idle: 14, active: 18, exposed: 220 },
  "thread-390": { fixed: 9, idle: 9, active: 12, exposed: 180 },
  "home-390": { fixed: 6, idle: 6, active: 10, exposed: 120 }
};

export const EXPECTED_CALM_SAMPLES = CALM_FIXTURES.flatMap((fixture) =>
  CALM_THEMES.flatMap((theme) =>
    CALM_WIDTHS.flatMap((width) =>
      CALM_SURFACES.map((surface) => ({
        name: [fixture, surface, width, theme].join("-"),
        fixture,
        surface,
        width,
        theme
      }))
    )
  )
);

function errorText(err) {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Splits Calm audit measurements into independent results so a historical baseline
 * discrepancy never aborts or masks integrity, accessibility, count, or budget checks.
 */
export function evaluateCalmAudit({ samples = [], errors = [], expected = EXPECTED_CALM_SAMPLES } = {}) {
  const byName = new Map();
  const duplicateNames = [];
  for (const sample of samples) {
    if (byName.has(sample.name)) duplicateNames.push(sample.name);
    byName.set(sample.name, sample);
  }
  const errorByName = new Map(errors.map((e) => [e.name, e.error]));

  // 1. Measurement integrity: every expected sample completed with valid counts, invariants & +1 probe.
  const missing = [];
  const integrityFailures = [];
  for (const spec of expected) {
    if (!byName.has(spec.name)) {
      missing.push(spec.name);
      const cause = errorByName.get(spec.name);
      integrityFailures.push(`missing expected sample ${spec.name}${cause ? `: ${cause}` : ""}`);
    }
  }
  for (const name of duplicateNames) {
    integrityFailures.push(`duplicate sample ${name}`);
  }
  for (const err of errors) {
    if (byName.has(err.name)) {
      integrityFailures.push(`sample error on ${err.name}: ${err.error}`);
    }
  }
  for (const s of samples) {
    if (!(s.exposed > 0 && s.total > 0)) {
      integrityFailures.push(`${s.name}: invalid counts (total=${s.total}, exposed=${s.exposed})`);
    }
    if (s.fixture !== "legacy" && s.surface === "thread") {
      const active = s.fixture === "active";
      const controls = Array.isArray(s.controls) ? s.controls : [];
      const hasSendAnswer = controls.some((c) => c.label === "Send answer");
      if (hasSendAnswer !== active) {
        integrityFailures.push(`${s.name}: expected Send answer=${active}, got ${hasSendAnswer}`);
      }
      const hasReviewChanges = controls.some((c) => c.label === "Review changes");
      if (hasReviewChanges !== active) {
        integrityFailures.push(`${s.name}: expected Review changes=${active}, got ${hasReviewChanges}`);
      }
      if (!s.probe || s.probe.error) {
        integrityFailures.push(`${s.name}: +1 probe failed${s.probe?.error ? `: ${s.probe.error}` : ""}`);
      } else if (s.probe.after !== s.total + 1) {
        integrityFailures.push(`${s.name}: +1 probe returned ${s.probe.after}, expected ${s.total + 1}`);
      }
    }
  }

  // ADR 0066 slice 11: the calm Mac sidebar. One row per thread on every sample; at idle nine
  // controls: Collapse, New thread, Inbox, two projects and four threads.
  for (const s of samples) {
    if (s.fixture === "legacy" || s.width === 390) continue;
    const controls = Array.isArray(s.controls) ? s.controls : [];
    const rows = controls.filter((c) => c.row && c.region === "sidebar").map((c) => c.label);
    const twice = [...new Set(rows.filter((label, i) => rows.indexOf(label) !== i))];
    if (twice.length) integrityFailures.push(`${s.name}: sidebar row shown twice: ${twice.join(" | ")}`);
    if (s.fixture !== "idle") continue;
    if (rows.length !== 6) integrityFailures.push(`${s.name}: expected 6 sidebar rows on idle desktop, got ${rows.length}`);
    const sidebar = controls.filter((c) => c.region === "sidebar").length;
    if (sidebar !== 9) integrityFailures.push(`${s.name}: expected 9 sidebar controls on idle desktop, got ${sidebar}`);
  }

  const integrity = {
    pass: integrityFailures.length === 0,
    expectedCount: expected.length,
    measuredCount: samples.length,
    missing,
    errors,
    summary: integrityFailures.length === 0
      ? `${samples.length}/${expected.length} expected samples complete, +1 probe and fixture invariants ok`
      : `${integrityFailures.length} integrity failure(s) (${samples.length}/${expected.length} samples measured, ${missing.length} missing)`,
    details: integrityFailures
  };

  // 2. Current accessibility: WCAG 2.2 A/AA axe violations across every measured sample.
  const violations = samples.flatMap((s) =>
    (s.issues ?? []).map((i) => `${s.name} ${i.rule} ${(i.target ?? []).join(" ")}: ${i.reason}`)
  );
  const a11yNotes = missing.length > 0
    ? [`incomplete matrix: ${samples.length}/${expected.length} samples audited (${missing.length} missing)`]
    : [];
  const accessibility = {
    pass: violations.length === 0 && samples.length > 0,
    auditedCount: samples.length,
    expectedCount: expected.length,
    violations,
    summary: samples.length === 0
      ? `0/${expected.length} samples audited (no accessibility data collected)`
      : `${violations.length} axe violation(s) across ${samples.length}/${expected.length} samples`,
    details: [...a11yNotes, ...violations]
  };

  // 3. Historical reproduction: legacy control counts vs slice 01 baseline (independent, non-aborting).
  const expectedLegacy = expected.filter((e) => e.fixture === "legacy");
  const historicalMismatches = [];
  const historicalRows = [];
  let historicalChecked = 0;
  for (const spec of expectedLegacy) {
    const s = byName.get(spec.name);
    const baseline = HISTORICAL_BASELINES[`${spec.surface}-${spec.width}`];
    if (!s || !Array.isArray(s.historical)) {
      historicalMismatches.push(`${spec.name}: missing historical measurement (baseline ${baseline})`);
      continue;
    }
    historicalChecked += 1;
    const actual = s.historical.length;
    const delta = actual - baseline;
    const deltaText = delta === 0 ? "matches baseline" : `drift ${delta > 0 ? "+" : ""}${delta}`;
    historicalRows.push(`${s.name}: ${actual} vs baseline ${baseline} (${deltaText})`);
    if (actual !== baseline) {
      historicalMismatches.push(`${s.name}: ${actual} !== ${baseline} (${delta > 0 ? "+" : ""}${delta})`);
    }
  }
  const historical = {
    pass: historicalMismatches.length === 0 && historicalChecked === expectedLegacy.length && expectedLegacy.length > 0,
    checkedCount: historicalChecked,
    expectedCount: expectedLegacy.length,
    mismatches: historicalMismatches,
    summary: historicalMismatches.length === 0
      ? `${historicalChecked}/${expectedLegacy.length} legacy samples match historical baseline`
      : `${historicalMismatches.length}/${expectedLegacy.length} legacy baseline drift(s) (non-blocking against live tree)`,
    details: historicalRows
  };

  // 4. Count measurement: per-sample control, fixed chrome, AX node, and region measurements.
  const countRows = samples.map(
    (s) =>
      `${s.name} ${s.historical ? `historical ${s.historical.length}, ` : ""}${s.total} visible${s.fixture === "idle" ? `, ${s.fixed} fixed` : ""}, AX ${s.exposed}, ${JSON.stringify(s.regions)}`
  );
  const counts = {
    pass: samples.length === expected.length && samples.every((s) => s.total > 0 && s.exposed > 0),
    measuredCount: samples.length,
    expectedCount: expected.length,
    summary: `${samples.length}/${expected.length} samples measured`,
    details: countRows
  };

  // 5. Rollout budgets: Calm complexity caps (advisory until ADR 0066 slice 20).
  const budgetOverruns = [];
  let budgetChecked = 0;
  for (const s of samples) {
    if (s.fixture === "legacy") continue;
    const cap = CALM_BUDGETS[`${s.surface}-${s.width}`];
    if (!cap) continue;
    budgetChecked += 1;
    if (s.fixture === "idle") {
      if (s.fixed > cap.fixed) budgetOverruns.push(`${s.name}: fixed ${s.fixed} > cap ${cap.fixed} (+${s.fixed - cap.fixed})`);
      if (s.total > cap.idle) budgetOverruns.push(`${s.name}: visible ${s.total} > idle cap ${cap.idle} (+${s.total - cap.idle})`);
      if (s.exposed > cap.exposed) budgetOverruns.push(`${s.name}: AX ${s.exposed} > cap ${cap.exposed} (+${s.exposed - cap.exposed})`);
    } else if (s.fixture === "active") {
      if (s.total > cap.active) budgetOverruns.push(`${s.name}: visible ${s.total} > active cap ${cap.active} (+${s.total - cap.active})`);
    }
  }
  const expectedBudgetSamples = expected.filter((e) => e.fixture !== "legacy").length;
  const budgets = {
    pass: budgetOverruns.length === 0 && budgetChecked === expectedBudgetSamples && expectedBudgetSamples > 0,
    checkedCount: budgetChecked,
    expectedCount: expectedBudgetSamples,
    overruns: budgetOverruns,
    summary: budgetOverruns.length === 0
      ? `${budgetChecked}/${expectedBudgetSamples} Calm samples within rollout budgets`
      : `${budgetOverruns.length} budget overrun(s) across ${budgetChecked}/${expectedBudgetSamples} Calm samples`,
    details: budgetOverruns
  };

  return { samples, errors, integrity, accessibility, historical, counts, budgets };
}

export async function auditCalm(browser, scratch, out) {
  const samples = [];
  const errors = [];
  if (out) fs.mkdirSync(out, { recursive: true });

  for (const fixture of CALM_FIXTURES) {
    const legacy = fixture === "legacy";
    let hub;
    try {
      hub = await bootHub(path.join(scratch, fixture), { calmFixture: fixture, autoRuns: legacy });
    } catch (err) {
      const msg = `bootHub failed for ${fixture}: ${errorText(err)}`;
      for (const theme of CALM_THEMES) {
        for (const width of CALM_WIDTHS) {
          for (const surface of CALM_SURFACES) {
            errors.push({ name: [fixture, surface, width, theme].join("-"), fixture, surface, width, theme, error: msg });
          }
        }
      }
      continue;
    }

    try {
      for (const theme of CALM_THEMES) {
        for (const width of CALM_WIDTHS) {
          const mobile = width === 390;
          let page;
          try {
            page = await browser.page();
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
          } catch (err) {
            const msg = errorText(err);
            for (const surface of CALM_SURFACES) {
              errors.push({ name: [fixture, surface, width, theme].join("-"), fixture, surface, width, theme, error: msg });
            }
            if (page) {
              await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
              await page.close().catch(() => undefined);
            }
            continue;
          }

          try {
            for (const surface of CALM_SURFACES) {
              const name = [fixture, surface, width, theme].join("-");
              try {
                if (surface === "thread") await openSampleThread(page, width);
                if (surface === "thread" && fixture === "active") {
                  await page.waitFor('[data-review-badge][title*="1 changed file (+2 −0)"]');
                }
                await page.sleep(900);
                await settleSurface(page);
                if (out) await page.screenshot(path.join(out, `${name}.png`));
                const m = await measure(page, legacy);
                let probe;
                if (!legacy && surface === "thread") {
                  try {
                    const after = await page.evaluate(`(() => {
                      const button = document.createElement("button");
                      button.style.cssText = "position:fixed;left:50%;top:50%;z-index:2147483647";
                      button.textContent = "Probe";
                      document.querySelector("header").append(button);
                      const controls = (${visibleControls})();
                      button.remove();
                      return controls.length;
                    })()`);
                    probe = { before: m.total, after };
                  } catch (probeErr) {
                    probe = { before: m.total, after: null, error: errorText(probeErr) };
                  }
                }
                const sample = { name, fixture, surface, width, theme, ...m, ...(probe ? { probe } : {}) };
                samples.push(sample);
                if (out) fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(sample, null, 2));
              } catch (err) {
                errors.push({ name, fixture, surface, width, theme, error: errorText(err) });
              }
            }
          } finally {
            await page.evaluate("localStorage.clear(); sessionStorage.clear()").catch(() => undefined);
            await page.close().catch(() => undefined);
          }
        }
      }
    } finally {
      hub.child.kill("SIGKILL");
    }
  }

  const evaluated = evaluateCalmAudit({ samples, errors });
  if (out) {
    fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(evaluated, null, 2));
  }
  return evaluated;
}
