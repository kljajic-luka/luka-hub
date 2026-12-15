/* global Buffer */
/**
 * Sent files follow the thread across engines (PR 16 / ADR 0064 decision 15). On the QA hub
 * with fake Claude, Codex and Antigravity: draft tiles stay through every switch; the handoff
 * brief preview lists earlier files by name and id, without contents; Codex gets that list
 * once and asks for a file with a `hub-files` block; one tap adds it to the draft; a sent chip
 * still opens after the switches; Antigravity and the way back to Claude never get the
 * file's text or a picture again by themselves.
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / \
 *     --script ops/qa/scripts/attachment-continuity.mjs --claude-fake --codex-fake --agy-fake --out /tmp/pr16-shots
 */
import fs from "node:fs";
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';
const HEADER = "## Files sent earlier in this thread";

const readLog = (file) => (file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : []);

export default async function ({ page, width, theme, assert, control, codexFakeLog, agyFakeLog, shot }) {
  const policy = await page.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");
  assert.ok(codexFakeLog && agyFakeLog, "run with --codex-fake --agy-fake");
  const tag = `${width}-${theme}`;
  const marker = `CONTINUITY-${tag}-BODY`;
  const briefName = `brief-${tag}.md`;
  const draftName = `draft-${tag}.md`;
  const briefText = Array.from({ length: 12 }, (_, i) => `${marker} line ${i + 1}: the plan keeps the export stable.`).join("\n");

  const until = async (expression, what, ms = 25_000) => {
    const end = Date.now() + ms;
    while (!(await page.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("continuity-failed");
        assert.fail(`${what}\n${await page.evaluate(`document.querySelector("main")?.innerText.slice(-900) ?? ""`)}`);
      }
      await page.sleep(80);
    }
  };
  const attach = (name, text) =>
    page.evaluate(`(async () => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const dt = new DataTransfer();
      dt.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)}, { type: "text/markdown" }));
      t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);
  const switchEngine = async (labelPart) => {
    await page.click('button[aria-label*="Open agent status"]');
    await page.waitFor('[role="dialog"] button, .menu button', 5_000);
    const clicked = await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll('[role="dialog"] button, .menu button')].find((b) => b.innerText.includes(${JSON.stringify(labelPart)}));
      btn?.click();
      return Boolean(btn);
    })()`);
    assert.ok(clicked, `could not find engine button "${labelPart}"`);
    await page.sleep(250);
    await page.press("Escape");
  };
  const tiles = `[...document.querySelectorAll('[data-attachment-tile]')].map((t) => t.innerText)`;
  const send = async (text) => {
    await setDraft(page, text);
    await page.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await page.press("Enter");
  };
  const lastReply = `([...document.querySelectorAll('[data-message-id]')].at(-1)?.innerText ?? "")`;
  const replyTo = async (text, expected, what) =>
    until(
      `(() => {
        const tail = [...document.querySelectorAll('[data-message-id]')].slice(-2);
        return tail.length === 2 && tail[0].innerText.includes(${JSON.stringify(text)}) && tail[1].innerText.includes(${JSON.stringify(expected)});
      })()`,
      what
    );

  await openSampleThread(page, width);
  await clearTiles(page);
  await setDraft(page, "");
  await switchEngine("Claude Code");

  await control(`${tag}: a file sent on Claude; a draft tile stays through Codex, Antigravity and back`, async () => {
    await attach(briefName, briefText);
    await until(
      `[...document.querySelectorAll('[data-attachment-tile][data-tile-state="ready"]')].some((t) => t.innerText.includes(${JSON.stringify(briefName)}))`,
      "brief tile is ready to send"
    );
    const first = `Read the brief ${tag}`;
    await send(first);
    await until(`[...document.querySelectorAll('[data-sent-attachment]')].some((b) => b.innerText.includes(${JSON.stringify(briefName)}))`, "sent chip for the brief");
    await until(`!${lastReply}.includes(${JSON.stringify(first)}) && document.querySelectorAll('[data-message-id]').length >= 2`, "Claude replies");

    await attach(draftName, "a draft that is not sent yet\nsecond line\n");
    await until(`${tiles}.some((t) => t.includes(${JSON.stringify(draftName)}))`, "draft tile appears");
    for (const engine of ["Codex", "Antigravity", "Claude Code", "Codex"]) {
      await switchEngine(engine);
      await until(`${tiles}.length === 1 && ${tiles}[0].includes(${JSON.stringify(draftName)})`, `draft tile stays after switching to ${engine}`);
    }
    await page.sleep(200);
    await shot("continuity-draft-kept");
    await clearTiles(page);
  });

  await control(`${tag}: the handoff brief preview lists the file by name and id, never its text`, async () => {
    const opened = await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.innerText.includes("Preview / Edit handoff brief"));
      btn?.click();
      return Boolean(btn);
    })()`);
    assert.ok(opened, "the handoff bar offers the brief preview after a switch");
    const brief = `([...document.querySelectorAll('section[aria-label="Agent handoff"] textarea')].at(-1)?.value ?? "")`;
    await until(`${brief}.includes(${JSON.stringify(HEADER)})`, "brief preview shows the list");
    const text = await page.evaluate(brief);
    const section = text.slice(text.indexOf(HEADER)).split("\n\n## ")[0];
    assert.match(section, new RegExp(`- att_[a-z0-9_-]+ "${briefName.replace(/[.]/g, "\\.")}" \\(text, \\d+ B\\), Claude got: Text sent`));
    assert.ok(!text.includes(marker), "the brief carries no file text");
    assert.ok(!section.includes("/"), "the list holds no paths when nothing is left out");
    await page.evaluate(`(() => {
      const ta = [...document.querySelectorAll('section[aria-label="Agent handoff"] textarea')].at(-1);
      ta.scrollIntoView({ block: "center" });
      // A copy with the same width and font measures where the wrapped list starts.
      const style = getComputedStyle(ta);
      const mirror = document.createElement("div");
      for (const key of ["fontFamily", "fontSize", "lineHeight", "letterSpacing", "paddingLeft", "paddingRight", "paddingTop", "borderLeftWidth", "borderRightWidth"]) {
        mirror.style[key] = style[key];
      }
      Object.assign(mirror.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word", boxSizing: "border-box", width: ta.clientWidth + "px" });
      mirror.textContent = ta.value.slice(0, ta.value.indexOf(${JSON.stringify(HEADER)}));
      document.body.append(mirror);
      ta.scrollTop = mirror.scrollHeight - parseFloat(style.paddingTop);
      mirror.remove();
      return true;
    })()`);
    await page.sleep(200);
    await shot("continuity-brief-preview");
  });

  await control(`${tag}: Codex gets the list once, asks for the file, and one tap adds it`, async () => {
    const before = readLog(codexFakeLog).length;
    const ask = `Codex, go on ${tag} read-earlier`;
    await send(ask);
    await replyTo(ask, "I need the newest one again.", "Codex sees the list and asks for the file");
    const calls = readLog(codexFakeLog);
    assert.equal(calls.length, before + 1, "one Codex turn");
    const turn = calls.at(-1);
    assert.ok(turn.text.includes(HEADER) && turn.text.includes(briefName), "Codex got the list");
    assert.ok(!turn.text.includes(marker), "Codex did not get the file's text");
    assert.equal(turn.imageCount, 0, "no picture went along");
    await until(`Boolean([...document.querySelectorAll('[data-message-id]')].at(-1)?.querySelector('[data-file-request] [data-file-request-add]'))`, "request card with Add to message on the newest reply");
    assert.ok(!(await page.evaluate(lastReply)).includes("hub-files"), "the block is not shown as text");
    await page.evaluate(`([...document.querySelectorAll('[data-file-request]')].at(-1).scrollIntoView({ block: "center" }), true)`);
    await page.sleep(200);
    await shot("continuity-request-card");

    // The same engine again: the list is not sent a second time.
    const again = `Codex, one more ${tag}`;
    await send(again);
    await replyTo(again, "Resumed Codex thread", "Codex resumes");
    assert.ok(!readLog(codexFakeLog).at(-1).text.includes(HEADER), "no list on a same-engine turn");

    await page.evaluate(`([...document.querySelectorAll('[data-file-request] [data-file-request-add]')].at(-1).click(), true)`);
    await until(`${tiles}.length === 1 && ${tiles}[0].includes(${JSON.stringify(briefName)})`, "the file joins the draft");
    await until(`[...document.querySelectorAll('[data-file-request-add]')].at(-1)?.innerText.includes("Added to your message")`, "button says it was added");
    await page.evaluate(`([...document.querySelectorAll('[data-file-request]')].at(-1).scrollIntoView({ block: "center" }), true)`);
    await page.sleep(200);
    await shot("continuity-request-added");
    const sendAgain = `Here it is ${tag}`;
    await send(sendAgain);
    await replyTo(sendAgain, "Resumed Codex thread", "Codex gets it on his send");
    assert.ok(readLog(codexFakeLog).at(-1).text.includes(marker), "his send carries the file's text");
  });

  await control(`${tag}: Antigravity and the way back to Claude: list only, and the earlier chip still opens`, async () => {
    await switchEngine("Antigravity");
    const before = readLog(agyFakeLog).length;
    const go = `Antigravity, continue ${tag}`;
    await send(go);
    await replyTo(go, "listed, no contents.", "Antigravity sees the list");
    const turn = readLog(agyFakeLog).slice(before).at(-1);
    assert.ok(turn.text.includes(HEADER) && !turn.text.includes(marker), "Antigravity got the list, not the text");
    assert.equal(turn.stagedFiles.length, 0, "nothing staged");

    await switchEngine("Claude Code");
    const back = `Back to Claude ${tag}`;
    await send(back);
    await until(`(() => {
      const tail = [...document.querySelectorAll('[data-message-id]')].slice(-2);
      return tail.length === 2 && tail[0].innerText.includes(${JSON.stringify(back)}) && tail[1].innerText.trim().length > 0 && !tail[1].querySelector('[aria-busy="true"]');
    })()`, "Claude answers");

    const chip = `[...document.querySelectorAll('[data-sent-attachment]')].find((b) => b.innerText.includes(${JSON.stringify(briefName)}))`;
    await page.evaluate(`(${chip}.scrollIntoView({ block: "center" }), ${chip}.click(), true)`);
    await until(`Boolean(document.querySelector('[data-sent-attachment-viewer]'))`, "the earlier chip opens");
    await until(`(document.querySelector('[data-sent-attachment-viewer]')?.innerText ?? "").includes(${JSON.stringify(`${marker} line 1`)})`, "its original text shows");
    assert.ok(
      await page.evaluate(`(() => { const v = document.querySelector('[data-sent-attachment-viewer]'); return v.scrollWidth <= v.clientWidth + 1; })()`),
      "nothing overflows sideways"
    );
    await page.sleep(200);
    await shot("continuity-chip-after-switch");
    await page.press("Escape");
    await until(`!document.querySelector('[data-sent-attachment-viewer]')`, "viewer closes");
    assert.equal(Buffer.byteLength(await page.evaluate(lastReply)) > 0, true);
  });
}
