/* global process */
/**
 * Accessibility modes gallery (ADR 0048 E2): a thread with its inspector open, with one
 * accessibility flag on, or with keyboard focus on a toolbar control to show the ring.
 *
 *   A11Y_FLAG=reduce-transparency npm run craft:gallery -- --slice e2-reduce-transparency --route / --script ops/qa/scripts/a11y-modes.mjs
 *   A11Y_FLAG=increase-contrast | reduce-motion | focus
 *
 * The flag is set the way the Mac and iPhone shells set it (`window.__lukaSetNativeA11y`), and
 * also as a plain attribute so the "before" build (which has no bridge) gets the same page.
 */
import openInspector from "./inspector.mjs";

const NATIVE = {
  "reduce-transparency": { reduceTransparency: true },
  "increase-contrast": { increaseContrast: true },
  "reduce-motion": { reduceMotion: true }
};

export default async function (ctx) {
  const { page } = ctx;
  await openInspector(ctx);
  const flag = process.env.A11Y_FLAG ?? "focus";
  if (NATIVE[flag]) {
    await page.evaluate(`(() => {
      const f = ${JSON.stringify(NATIVE[flag])};
      if (window.__lukaSetNativeA11y) window.__lukaSetNativeA11y(f);
      else document.documentElement.setAttribute(${JSON.stringify(`data-${flag}`)}, "true");
      return true;
    })()`);
    await page.sleep(300);
  }
  if (flag === "focus" || flag === "increase-contrast") {
    // Keyboard focus on the composer's first control after the text field.
    await page.evaluate(`(() => { document.querySelector('textarea[aria-label="Message"]')?.focus(); return true; })()`);
    await page.press("Tab");
    await page.sleep(250);
  }
}
