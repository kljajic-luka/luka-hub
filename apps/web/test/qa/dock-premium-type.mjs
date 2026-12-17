const TITLE = "[data-nav-row] span.truncate";
const COMPOSER = 'textarea[aria-label="Message"]';

const read = (sel) =>
  `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const s = getComputedStyle(el); return { size: parseFloat(s.fontSize), tracking: s.letterSpacing === "normal" ? 0 : parseFloat(s.letterSpacing), weight: Number(s.fontWeight) }; })()`;

export default async function ({ page, width, assert, control }) {
  if (width < 768) return; // the iPhone scale stays as it is: Apple's larger sizes and no iOS focus zoom
  await page.waitFor(COMPOSER);
  await page.waitFor(TITLE);
  const title = await page.evaluate(read(TITLE));
  const field = await page.evaluate(read(COMPOSER));

  await control("Weights stay 400 to 600 and the sizes are real", async () => {
    assert.ok(title && field, "dock title and thread box found");
    assert.ok(title.weight >= 400 && title.weight <= 600, "dock weight is 400 to 600");
    assert.ok(field.size >= 12, "thread box text is at least 12 px");
  });

  assert.ok(title.size < 13, `left dock titles are smaller than 13 px (got ${title.size})`);
  assert.ok(title.tracking < 0, `left dock titles carry Apple's tight tracking (got ${title.tracking}px)`);
  assert.ok(field.size < 15, `thread box text is smaller than 15 px (got ${field.size})`);
  assert.ok(field.tracking < 0, `thread box text carries Apple's tight tracking (got ${field.tracking}px)`);
}
