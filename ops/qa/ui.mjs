/**
 * Which layout a QA page starts in (ADR 0071, Calm slices 20a and 20b). Calm is the default, so a
 * run with no flag shows the Calm path.
 *
 * A wide window has only the Calm layout since slice 20b: nothing is stored there and the run
 * proves the app's own default. `--legacy` (or `QA_UI=legacy`) is retired for the Mac path and
 * now reaches only a narrow page, where the legacy layout stays until the next slice. A narrow
 * window is legacy by default in the shipped app, so without the flag a QA page there stores an
 * explicit "1": it shows the Calm path the next slices build.
 */
import process from "node:process";

export const NARROW = 900;

/** "calm" unless the run asked for the narrow legacy layout by flag or `QA_UI=legacy`. */
export function qaUi(env = process.env, flag = false) {
  return flag || env.QA_UI === "legacy" ? "legacy" : "calm";
}

/**
 * A script for `page.addInitScript`: stores the layout choice before the app's own code runs,
 * only on a narrow page and only when the page has none, so a check that flips the layout or
 * reloads keeps its choice. A wide page is always Calm, so it stores nothing.
 */
export function uiInitScript(ui) {
  const value = ui === "legacy" ? "0" : "1";
  return `try { if (innerWidth < ${NARROW} && localStorage.getItem("calmUi") === null) localStorage.setItem("calmUi", "${value}"); } catch {}`;
}
