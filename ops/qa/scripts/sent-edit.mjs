/**
 * Editing a sent message keeps the unsent draft (ADR 0075 F67, iPhone audit 05 session 02).
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / --widths 1440,390 --themes light \
 *     --script ops/qa/scripts/sent-edit.mjs --agy-replay ops/qa/fixtures/agy-interrupted-stream.jsonl
 *
 * In "Practice streaks" (Antigravity; the replay's first turn breaks off, later ones answer at once) the pencil under
 * a sent message opens its own editor. The composer's draft, its files in their order and its
 * selection stay as they were through Cancel, a failed send, a thread switch, a reload, a send
 * while a reply runs (it queues as a new message, apart from the queued chips' own Edit) and a
 * send from a second device. "Send as new message" adds one message, never two, and never
 * changes the one it came from. The shot is the open editor above an unsent draft.
 */
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';
const PENCIL = 'button[aria-label="Edit as new message"], button[aria-label="Edit and resend"]';
const LAUNCHER = `${PENCIL}, [data-sent-disclosure]`;
const EDITOR = 'textarea[aria-label="Edit as a new message"]';
const CHIPS = "[data-queued-chip]";

export default async function ({ page, width, theme, route, base, assert, control, openDevice, shot }) {
  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");
  const tag = `${width}-${theme}`;

  const until = async (p, expression, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (!(await p.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("edit-failed");
        assert.fail(`${what}\n${await p.evaluate(`document.querySelector("main").innerText.slice(-700)`)}`);
      }
      await p.sleep(60);
    }
  };
  const composer = (p) => p.evaluate(`(() => {
    const t = document.querySelector(${JSON.stringify(COMPOSER)});
    return { value: t.value, start: t.selectionStart, end: t.selectionEnd };
  })()`);
  const select = (p, start, end) => p.evaluate(`(() => {
    const t = document.querySelector(${JSON.stringify(COMPOSER)});
    t.focus();
    t.setSelectionRange(${start}, ${end});
    return true;
  })()`);
  const tileNames = `[...document.querySelectorAll("[data-attachment-tile]")].map((t) => /[\\w-]+\\.\\w+/.exec(t.getAttribute("aria-label") ?? t.innerText)?.[0] ?? "")`;
  const ready = (p, n) => until(p, `document.querySelectorAll('[data-attachment-tile][data-tile-state="ready"]').length === ${n}`, `${n} files are ready`);
  const paste = (p, files) => p.evaluate(`(() => {
    const t = document.querySelector(${JSON.stringify(COMPOSER)});
    t.focus();
    const dt = new DataTransfer();
    for (const [name, text] of ${JSON.stringify(files)}) dt.items.add(new File([text], name, { type: "text/plain" }));
    t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    return true;
  })()`);
  /** The pencil under the message picked below (every width shares one hub, so the newest one). */
  let target = { id: "", text: "" };
  const openEditor = async (p) => {
    const row = `document.querySelector(${JSON.stringify(`[data-message-id="${target.id}"]`)})`;
    const trigger = `${row}.querySelector("[data-sent-disclosure]")`;
    const touch = await p.evaluate(`Boolean(${trigger})`);
    if (touch) await p.evaluate(`(${trigger}.click(), true)`);
    // The phone popover lives outside the settled row. Only use this bubble's own controls.
    const owner = touch ? `document.getElementById(${trigger}.getAttribute("aria-controls"))` : row;
    const pencil = `${owner}?.querySelector(${JSON.stringify(PENCIL)})`;
    await until(p, `Boolean(${pencil})`, "the selected message offers Edit");
    await p.evaluate(`(${pencil}.click(), true)`);
    await p.sleep(150);
  };
  const editorValue = (p) => p.evaluate(`document.querySelector(${JSON.stringify(EDITOR)})?.value ?? null`);
  const typeInEditor = (p, text) => p.evaluate(`(() => {
    const t = document.querySelector(${JSON.stringify(EDITOR)});
    t.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ${JSON.stringify(text)});
    t.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`);
  const editorButton = (p, label) => p.evaluate(`(() => {
    const b = [...document.querySelectorAll("[data-sent-editor] button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)});
    if (!b || b.disabled) return false;
    b.click();
    return true;
  })()`);
  const sentCount = (text) => page.evaluate(`fetch("/api/threads").then((r) => r.json())
    .then((d) => fetch("/api/threads/" + d.threads.find((t) => t.title.includes("Practice streaks")).id)).then((r) => r.json())
    .then((d) => d.messages.filter((m) => m.role === "user" && m.content === ${JSON.stringify(text)}).length)`);
  const idle = () => until(page, `fetch("/api/runs/active").then((r) => r.json()).then((d) => d.runs.length === 0)`, "no run is left", 30_000);
  const openThread = async (p, title) => {
    const desktop = width >= 900;
    const scope = desktop ? "aside" : '[role="dialog"]';
    if (!desktop) {
      await p.waitFor('button[aria-label="Open projects and threads"]', 10_000);
      await p.click('button[aria-label="Open projects and threads"]');
    }
    await p.waitFor(`${scope} [data-craft="sidebar-row"]`, 10_000);
    await p.evaluate(`(() => {
      [...document.querySelectorAll(${JSON.stringify(`${scope} [data-craft="sidebar-row"] button`)})]
        .find((b) => b.textContent.includes(${JSON.stringify(title)})).click();
      return true;
    })()`);
    await until(p, `[...document.querySelectorAll("h1, h2, header")].some((h) => h.textContent.includes(${JSON.stringify(title)}))`, `${title} is open`);
    await p.sleep(300);
  };

  // Every shot shares one hub: start from an empty composer and no edit left open.
  await idle();
  await page.evaluate(`(sessionStorage.removeItem("luka-hub-sent-edits-v1"), true)`);
  await page.goto(`${base}${route}`);
  await openSampleThread(page, width);
  await clearTiles(page);
  await setDraft(page, "");

  target = await page.evaluate(`(() => {
    const row = [...document.querySelectorAll("[data-user-prompt]")].filter((r) => !r.dataset.messageId.startsWith("local-") && r.querySelector(${JSON.stringify(LAUNCHER)})).pop();
    return { id: row.dataset.messageId, text: row.querySelector(".whitespace-pre-wrap").textContent };
  })()`);
  const ORIGINAL = target.text;
  const originalCount = await sentCount(ORIGINAL);
  const draft = `unsent words ${tag}`;
  const [z, a] = [`z-${tag}.ts`, `a-${tag}.md`];

  await control(`${tag}: the pencil opens its own editor and keeps the draft, its files and its selection`, async () => {
    await paste(page, [[z, "const z = 1;"], [a, "# a"]]);
    await ready(page, 2);
    await setDraft(page, draft);
    await select(page, 2, 8);
    await openEditor(page);
    const after = await composer(page);
    assert.equal(after.value, draft, "the draft is untouched");
    assert.deepEqual([after.start, after.end], [2, 8], "the selection is untouched");
    assert.deepEqual(await page.evaluate(tileNames), [z, a], "the files keep their order");
    assert.equal(await editorValue(page), ORIGINAL, "the editor holds the sent words");
    const labels = await page.evaluate(`[...document.querySelectorAll("[data-sent-editor] button")].map((b) => b.textContent.trim())`);
    assert.deepEqual(labels, ["Cancel", "Send as new message"]);
    assert.match(await page.evaluate(`document.querySelector("[data-sent-editor]").innerText`), /original stays/i);
    if (width < 900) {
      const rects = await page.evaluate(`[...document.querySelectorAll("[data-sent-editor] button")].map((b) => b.getBoundingClientRect().height)`);
      for (const h of rects) assert.ok(h >= 44, `a 44 px target (${h})`);
    }
    await page.sleep(300);
    await shot("sent-edit");
  });

  await control(`${tag}: Cancel and Escape close it and change nothing`, async () => {
    await typeInEditor(page, "changed my mind");
    assert.ok(await editorButton(page, "Cancel"));
    await until(page, `!document.querySelector(${JSON.stringify(EDITOR)})`, "the editor closed");
    assert.equal((await composer(page)).value, draft);
    assert.equal(await sentCount("changed my mind"), 0);
    await openEditor(page);
    assert.equal(await editorValue(page), ORIGINAL, "Cancel forgot the change");
    await page.press("Escape");
    await until(page, `!document.querySelector(${JSON.stringify(EDITOR)})`, "Escape closed the editor");
    await until(page, `document.activeElement?.matches(${JSON.stringify(LAUNCHER)}) && document.activeElement.closest("[data-message-id]")?.dataset.messageId === ${JSON.stringify(target.id)}`, "focus returned to the same message");
    assert.equal((await composer(page)).value, draft);
  });

  const edited = `edited ${tag}: count a day once I practise five minutes`;

  await control(`${tag}: a thread switch and a reload keep the edit and the draft`, async () => {
    await openEditor(page);
    await typeInEditor(page, edited);
    await openThread(page, "Onboarding copy for the first lesson");
    await openThread(page, "Practice streaks on the home screen");
    await until(page, `document.querySelector(${JSON.stringify(EDITOR)})?.value === ${JSON.stringify(edited)}`, "the edit is back after a switch");
    assert.equal((await composer(page)).value, draft);
    await page.goto(`${base}${route}`);
    await openSampleThread(page, width);
    await until(page, `document.querySelector(${JSON.stringify(EDITOR)})?.value === ${JSON.stringify(edited)}`, "the edit is back after a reload");
    await until(page, `document.querySelector(${JSON.stringify(COMPOSER)}).value === ${JSON.stringify(draft)}`, "the draft is back after a reload");
    await ready(page, 2);
    assert.deepEqual(await page.evaluate(tileNames), [z, a]);
  });

  await control(`${tag}: a send the hub does not take keeps the edit and the draft`, async () => {
    await page.evaluate(`(() => {
      const real = window.fetch;
      window.fetch = (input, init) => {
        if (String(input).includes("/api/chat/stream")) {
          window.fetch = real;
          return Promise.reject(new TypeError("Load failed"));
        }
        return real(input, init);
      };
      return true;
    })()`);
    assert.ok(await editorButton(page, "Send as new message"));
    await until(page, `Boolean(document.querySelector("[data-sent-editor] [role=alert]"))`, "the editor says it was not sent");
    assert.equal(await editorValue(page), edited);
    assert.equal((await composer(page)).value, draft);
    assert.equal(await sentCount(edited), 0);
  });

  await control(`${tag}: Send as new message adds one message and keeps the draft`, async () => {
    // Two taps in one frame send once.
    await page.evaluate(`(() => {
      const b = [...document.querySelectorAll("[data-sent-editor] button")].find((x) => x.textContent.trim() === "Send as new message");
      b.click();
      b.click();
      return true;
    })()`);
    await until(page, `!document.querySelector(${JSON.stringify(EDITOR)})`, "the editor closed after the send");
    await idle();
    assert.equal(await sentCount(edited), 1, "one new message");
    assert.equal(await sentCount(ORIGINAL), originalCount, "the original stays");
    assert.equal((await composer(page)).value, draft);
    assert.deepEqual(await page.evaluate(tileNames), [z, a]);
  });

  await control(`${tag}: while a reply runs it queues as a new message, apart from a queued chip's Edit`, async () => {
    const mine = (await composer(page)).value;
    await openEditor(page);
    const queued = `queued edit ${tag}`;
    await typeInEditor(page, queued);
    // A slow turn from a second device keeps the thread busy here.
    const other = await openDevice();
    await openSampleThread(other, width);
    await until(page, `fetch("/api/runs/active").then((r) => r.json()).then((d) => d.runs.length === 0)`, "idle before the slow turn");
    await clearTiles(other);
    await paste(other, [[`slow-${tag}.txt`, "s"]]);
    await ready(other, 1);
    await setDraft(other, "[wait 8s] go on");
    await other.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await other.press("Enter");
    await until(page, `fetch("/api/runs/active").then((r) => r.json()).then((d) => d.runs.length === 1)`, "the slow turn runs");
    assert.ok(await editorButton(page, "Send as new message"));
    await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 1`, "it waits as a queued message");
    assert.equal((await composer(page)).value, mine, "the draft stays while it queues");
    assert.ok(await page.evaluate(`Boolean(document.querySelector('${CHIPS} button[aria-label="Edit queued message"]'))`), "the chip keeps its own Edit");
    await idle();
    await until(page, `document.querySelectorAll(${JSON.stringify(CHIPS)}).length === 0`, "the queued edit went out", 20_000);
    await idle();
    assert.equal(await sentCount(queued), 1);
    assert.equal((await composer(page)).value, mine);
    await other.close?.();
  });

  await control(`${tag}: an edit sent from one device leaves the other's draft alone`, async () => {
    const other = await openDevice();
    await openSampleThread(other, width);
    await clearTiles(other);
    await setDraft(other, `other device ${tag}`);
    const fromHere = `from this device ${tag}`;
    await openEditor(page);
    await typeInEditor(page, fromHere);
    assert.ok(await editorButton(page, "Send as new message"));
    await until(page, `!document.querySelector(${JSON.stringify(EDITOR)})`, "sent");
    await idle();
    assert.equal((await composer(other)).value, `other device ${tag}`);
    // An idle thread on the other device shows it once opened again; its draft is still its own.
    await openThread(other, "Onboarding copy for the first lesson");
    await openThread(other, "Practice streaks on the home screen");
    await until(other, `document.querySelector("main").innerText.includes(${JSON.stringify(fromHere)})`, "the other device shows it", 20_000);
    assert.equal((await composer(other)).value, `other device ${tag}`);
    assert.equal(await sentCount(fromHere), 1);
    await setDraft(other, "");
    await other.close?.();
  });

  await clearTiles(page);
  await setDraft(page, "");
}
