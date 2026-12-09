import process from "node:process";

const bar = '[aria-label="Agent handoff"]';
const preview = `${bar} textarea`;

export default async function ({ page, assert, control }) {
  await control("Thread has a real Git diff", async () => {
    await page.waitFor('textarea[aria-label="Message"]');
    await page.click('button[title^="Review 1 changed file"]');
    await page.waitFor('[role="dialog"]');
  });
  await page.clickText("Review diff with Claude");
  await page.waitFor(bar);
  assert.equal(await page.evaluate(`document.querySelector('${bar} [aria-pressed="true"]')?.textContent.trim()`), "Critique");
  assert.equal(await page.evaluate('document.activeElement?.getAttribute("aria-label")'), "Message");
  assert.match(await page.evaluate('document.querySelector(\'textarea[aria-label="Message"]\').value'), /Review the cumulative diff/);

  await page.clickText("Preview / Edit handoff brief");
  await page.waitFor(`${bar} :not([hidden]) > textarea`);
  const generated = await page.evaluate(`document.querySelector('${preview}').value`);
  assert.match(generated, /Independent audit/);
  assert.match(generated, /src\/streaks\.ts/);
  assert.doesNotMatch(generated, /Added a \*\*streak\*\* helper/);
  await page.type(preview, "Check keyboard behavior.");
  assert.match(await page.evaluate(`document.querySelector('${preview}').value`), /Check keyboard behavior/);
  await page.clickText("Reset brief");
  assert.equal(await page.evaluate(`document.querySelector('${preview}').value`), generated);
  await page.clickText("Unstick");
  assert.equal(await page.evaluate(`document.querySelector('${bar} [aria-pressed="true"]')?.textContent.trim()`), "Unstick");
  await page.clickText("Critique");
  await page.waitFor(`${bar} :not([hidden]) > textarea`);
  if (process.env.HANDOFF_QA_SURFACE === "drawer") {
    await page.click('button[title^="Review 1 changed file"]');
    await page.waitFor('[role="dialog"]');
    assert.match(await page.evaluate('document.querySelector(\'[role="dialog"]\').innerText'), /Review diff with Claude/);
  }
}
