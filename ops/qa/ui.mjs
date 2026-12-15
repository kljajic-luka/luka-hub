/**
 * Which layout a QA page starts in (ADR 0071, Calm slice 20a). Calm is the default, so a run
 * with no flag shows the Calm path. The legacy path stays testable behind `--legacy` (or
 * `QA_UI=legacy`) until the Mac legacy layout is removed in slice 20b.
 *
 * At a wide window Calm is the app's own default, so nothing is stored and the run proves the
 * default itself. A narrow window stays legacy in the shipped app until slices 12b and 13 are
 * merged, so a QA page there stores an explicit "1": it shows the Calm path the next slices build.
 */
import process from "node:process";

export const NARROW = 900;

/** "calm" unless the run asked for legacy by flag or `QA_UI=legacy`. */
export function qaUi(env = process.env, flag = false) {
  return flag || env.QA_UI === "legacy" ? "legacy" : "calm";
}

/**
 * A script for `page.addInitScript`: stores the layout choice before the app's own code runs,
 * only when the page has none, so a check that flips the layout or reloads keeps its choice.
 */
export function uiInitScript(ui) {
  const value = ui === "legacy" ? "0" : "1";
  const when = ui === "legacy" ? "true" : `innerWidth < ${NARROW}`;
  return `try { if (${when} && localStorage.getItem("calmUi") === null) localStorage.setItem("calmUi", "${value}"); } catch {}`;
}
