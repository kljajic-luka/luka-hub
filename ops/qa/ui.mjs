/**
 * Which layout a QA page starts in (ADR 0071, Calm slices 20a, 20b and 21). Calm is the default
 * at every width, so a run with no flag stores nothing and shows the app's own default.
 *
 * A wide window has only the Calm layout since slice 20b. `--legacy` (or `QA_UI=legacy`) reaches
 * only a narrow page, where it stores an explicit "0": the legacy layout a stored choice still
 * keeps until it is removed.
 */
import process from "node:process";

export const NARROW = 900;

/** "calm" unless the run asked for the narrow legacy layout by flag or `QA_UI=legacy`. */
export function qaUi(env = process.env, flag = false) {
  return flag || env.QA_UI === "legacy" ? "legacy" : "calm";
}

/**
 * A script for `page.addInitScript`: stores the legacy choice before the app's own code runs, only
 * on a narrow page and only when the page has none, so a check that flips the layout or reloads
 * keeps its choice. Calm stores nothing: it is the default at every width (plan slice 21).
 */
export function uiInitScript(ui) {
  if (ui !== "legacy") return "";
  return `try { if (innerWidth < ${NARROW} && localStorage.getItem("calmUi") === null) localStorage.setItem("calmUi", "0"); } catch {}`;
}
