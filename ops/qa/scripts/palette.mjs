/** The ⌘K palette, open (ADR 0048 F1): the same command list as the Mac menu bar. */
export default async function ({ page }) {
  await page.evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", metaKey: true, bubbles: true }))`);
  await new Promise((r) => globalThis.setTimeout(r, 900));
}
