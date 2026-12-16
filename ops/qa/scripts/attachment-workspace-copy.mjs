/** Run with HUB_ATTACHMENTS_TEST_ONLY=on and --claude-fake --codex-fake --agy-fake. */
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const composer = 'textarea[aria-label="Message"]';
const viewer = "[data-attachment-viewer]";

export default async function ({ page, width, theme, route, base, assert, control, shot }) {
  const tag = `${width}-${theme}`;
  const until = async (expression, label) => {
    const deadline = Date.now() + 20_000;
    while (!(await page.evaluate(expression))) {
      if (Date.now() > deadline) {
        await shot("workspace-copy-failed");
        assert.fail(label);
      }
      await page.sleep(100);
    }
  };
  const close = () => page.click(`${viewer} button[aria-label="Close attachment preview"]`);
  const attached = (n) => until(`document.querySelectorAll('[data-attachment-tile][data-tile-state="ready"]').length === ${n}`, `${n} ready files`);
  const destinationButtons = "[data-attachment-workspace-destination] button";
  const setPath = (relative) => page.evaluate(`(() => {
    const field = document.querySelector("[data-attachment-workspace-destination] input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(relative)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  await page.goto(`${base}${route}`);
  await openSampleThread(page, width);
  await clearTiles(page);
  await setDraft(page, `Read the three samples ${tag}`);
  const name = `selected-${tag}.txt`;
  await page.evaluate(`(() => {
    const data = new DataTransfer();
    for (const name of ${JSON.stringify([name, `agent-a-${tag}.txt`, `agent-b-${tag}.txt`])}) {
      data.items.add(new File(["Workspace copy QA fixture"], name, { type: "text/plain" }));
    }
    document.querySelector(${JSON.stringify(composer)}).dispatchEvent(new ClipboardEvent("paste", {
      clipboardData: data, bubbles: true, cancelable: true
    }));
    return true;
  })()`);
  await attached(3);
  const open = async () => {
    await page.evaluate(`[...document.querySelectorAll("[data-tile-trigger]")].find((b) => b.textContent.includes(${JSON.stringify(name)})).click()`);
    await page.waitFor(destinationButtons, 10_000);
  };
  await control(`${tag}: choose a worktree and cancel a collision`, async () => {
    await open();
    await page.clickText("Also add to workspace");
    const prepare = `[...document.querySelectorAll("${viewer} button")].find((b) => b.textContent === "Prepare worktree")`;
    const confirm = `[...document.querySelectorAll("${viewer} button")].some((b) => b.textContent === "Confirm workspace destination")`;
    await until(`Boolean(${prepare}) || ${confirm}`, "the target is visible or can be prepared");
    await page.evaluate(`${prepare}?.click()`);
    await until(confirm, "the worktree target can be confirmed");
    await setPath("README.md");
    await until(`document.querySelector("${viewer}")?.textContent.includes("A file already exists")`, "the existing tracked path asks what to do");
    await shot("workspace-collision");
    await close();
    await page.evaluate(`document.querySelector(${JSON.stringify(composer)}).focus()`);
    await page.press("Enter");
    await page.waitFor(viewer, 10_000);
    await attached(3);
  });
  await control(`${tag}: keep both and save only the selected file`, async () => {
    await until(`document.querySelector("${viewer}")?.textContent.includes("A file already exists")`, "the collision is available after retry");
    await page.clickText("Keep both");
    await until(`document.querySelector("${viewer}")?.textContent.includes("Workspace destination confirmed.")`, "the numbered path is confirmed");
    const savedPath = await page.evaluate(`document.querySelector("[data-attachment-workspace-destination] input").value`);
    assert.match(savedPath, /^README \(\d+\)\.md$/);
    await shot("workspace-confirmed");
    await close();
    await page.evaluate(`document.querySelector(${JSON.stringify(composer)}).focus()`);
    await page.press("Enter");
    const sent = `[...document.querySelectorAll("[data-message-id]:has([data-sent-attachment])")].at(-1)`;
    await until(`${sent}?.textContent.includes(${JSON.stringify(`Saved to ${savedPath}`)})`, "the sent chip names the saved path");
    assert.equal(await page.evaluate(`${sent}.querySelectorAll("[data-sent-attachment]").length`), 3);
    assert.equal(await page.evaluate(`${sent}.textContent.split("Saved to ").length - 1`), 1);
    await shot("workspace-sent");
  });
}
