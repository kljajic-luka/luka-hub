/* global Buffer */
/**
 * Documents in the composer: pick pages 2 and 4, see what is left out and the estimate drop,
 * honest reasons for scans, locked and damaged files, and a real send (PR 11 / ADR 0064).
 *
 *   HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/shots.mjs --route / \
 *     --script ops/qa/scripts/attachment-documents.mjs \
 *     --agy-replay ops/qa/fixtures/agy-interrupted-stream.jsonl --out /tmp/pr11-shots
 */
import { docxParagraph, makeDocx, makePdf } from "../documentFixtures.mjs";
import { clearTiles, openSampleThread, setDraft } from "../openThread.mjs";

const COMPOSER = 'textarea[aria-label="Message"]';
const VIEWER = "[data-attachment-viewer]";
const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const page = (title, lines) => `${title}\n${Array.from({ length: lines }, (_, i) => `${title}, line ${i + 1}: plain words that fill the page.`).join("\n")}`;

export default async function ({ page: tab, width, theme, assert, control, shot }) {
  const policy = await tab.evaluate(`fetch("/api/me").then((r) => r.json()).then((d) => d.policy)`);
  assert.equal(policy?.attachments, true, "run with HUB_ATTACHMENTS_TEST_ONLY=on");
  const tag = `${width}-${theme}`;

  const until = async (expression, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (!(await tab.evaluate(expression))) {
      if (Date.now() >= end) {
        await shot("documents-failed");
        assert.fail(`${what}\n${await tab.evaluate(`(document.querySelector(${JSON.stringify(VIEWER)}) ?? document.querySelector("main"))?.innerText.slice(-900) ?? ""`)}`);
      }
      await tab.sleep(80);
    }
  };
  const attach = (files) =>
    tab.evaluate(`(() => {
      const t = document.querySelector(${JSON.stringify(COMPOSER)});
      t.focus();
      const dt = new DataTransfer();
      for (const f of ${JSON.stringify(files.map(([name, type, bytes]) => ({ name, type, data: bytes.toString("base64") })))}) {
        dt.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      }
      t.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      return true;
    })()`);
  const tileText = (n) => `(document.querySelector('[data-attachment-tile]:nth-child(${n})')?.innerText ?? "")`;
  const open = async (n) => {
    await tab.click(`[data-attachment-tile]:nth-child(${n}) [data-tile-trigger]`);
    await tab.waitFor(VIEWER, 5_000);
    await until(`Boolean(document.querySelector('[data-agent-sees-payload], [data-agent-sees-metadata-only]'))`, "the viewer shows what the agent gets");
  };
  const close = async () => {
    await tab.press("Escape");
    await until(`!document.querySelector(${JSON.stringify(VIEWER)})`, "viewer closes");
  };
  const payload = `(document.querySelector('[data-agent-sees-payload]')?.textContent ?? "")`;
  const tokens = `(document.querySelector('[data-agent-sees-tokens]')?.innerText ?? "")`;

  await openSampleThread(tab, width);
  await clearTiles(tab);
  await setDraft(tab, "");
  const plan = `plan-${tag}.pdf`;

  await control(`${tag}: pages 2 and 4 of a PDF, with marks for the rest and a smaller estimate`, async () => {
    await attach([[plan, PDF, makePdf([page("Alpha", 45), page("Bravo", 3), page("Charlie", 45), page("Delta", 3), { scan: true }])]]);
    // Page 5 is a scan, so the label does not claim the whole file.
    await until(`${tileText(1)}.includes("Pages 1-4 sent")`, "the tile says which pages go along");
    await open(1);
    assert.match(await tab.evaluate(`document.querySelector(${JSON.stringify(VIEWER)}).innerText`), /PDF · .* · 5 pages/, "page count in the header");
    await until(`${payload}.includes("[Page 5 has no readable text")`, "a scanned page is named as one");
    assert.equal(await tab.evaluate(`document.querySelector('[data-page="5"]').dataset.empty`), "true");
    const before = await tab.evaluate(tokens);
    const panel = await tab.evaluate(`document.querySelector('[data-agent-sees-panel]').getBoundingClientRect().height`);
    assert.ok(panel >= 180, `the text has room to be read (${Math.round(panel)} px)`);
    await tab.sleep(250);
    await shot("pdf-all-pages");

    await tab.click('[data-page="2"]');
    await tab.click('[data-page="4"]');
    await until(`${payload}.includes("[Page 3 left out: the user did not pick it]")`, "the page between is marked");
    const text = await tab.evaluate(payload);
    assert.ok(text.indexOf("Bravo") > 0 && text.indexOf("Bravo") < text.indexOf("Delta"), "page 2 comes before page 4");
    assert.ok(!text.includes("Alpha") && !text.includes("Charlie"), "pages that were not picked are not there");
    await until(`/~/.test(${tokens}) && ${tokens} !== ${JSON.stringify(before)}`, `the estimate changes from ${before}`);
    const count = (label) => parseFloat(/~([\d.]+)/.exec(label)[1]) * (/~[\d.]+k/i.test(label) ? 1000 : 1);
    const after = await tab.evaluate(tokens);
    assert.ok(count(after) < count(before) / 2, `the estimate drops (${before} to ${after})`);
    assert.equal(await tab.evaluate(`document.querySelector('[data-page-picker] input').value`), "2, 4", "the field follows the buttons");
    await tab.sleep(250);
    await shot("pdf-pages-2-4");
    await close();
    await until(`${tileText(1)}.includes("Pages 2, 4 sent")`, "the tile names the pages");
  });

  await control(`${tag}: typed pages, a wrong one, and back to all`, async () => {
    await open(1);
    const type = async (value) => {
      await tab.evaluate(`(() => {
        const input = document.querySelector('[data-page-picker] input');
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      })()`);
      await tab.press("Enter");
    };
    await type("9");
    await until(`document.querySelector('[data-page-picker] [role="alert"]')?.innerText === "The last page is 5."`, "a page that does not exist is named");
    assert.ok((await tab.evaluate(payload)).includes("Bravo"), "a wrong choice changes nothing");
    await tab.sleep(150);
    await shot("pages-error");
    await type("1-2");
    await until(`${payload}.includes("Alpha") && ${payload}.includes("[Pages 3-5 left out")`, "typed pages are applied");
    await tab.click("[data-all-pages]");
    await until(`${payload}.includes("Charlie") && document.querySelector('[data-page-picker] input').value === ""`, "all pages again");
    await type("2, 4");
    await until(`${payload}.includes("[Page 3 left out")`, "pages 2 and 4 again");
    await close();
    // The choice is part of the draft, so a reload and every other device have it.
    await tab.sleep(900);
    const saved = await tab.evaluate(`(async () => {
      const id = localStorage.getItem("luka_last_thread_id");
      const { threads } = await (await fetch("/api/threads")).json();
      const thread = threads.find((t) => t.id === id);
      const { draft } = await (await fetch("/api/attachments/drafts?" + new URLSearchParams({ workspaceId: thread.workspaceId, threadId: id }))).json();
      return draft.items[0]?.selection;
    })()`);
    assert.deepEqual(saved, { pageRange: "2, 4" }, "the draft keeps the pages");
  });

  await control(`${tag}: sends the picked pages, and the receipt says the same`, async () => {
    await setDraft(tab, "compare the two pages");
    await tab.evaluate(`document.querySelector(${JSON.stringify(COMPOSER)}).focus()`);
    await tab.press("Enter");
    await until(`document.querySelector("main").innerText.includes(${JSON.stringify(`I got 1 file: ${plan}`)})`, "the agent got it", 20_000);
    const chip = `[...document.querySelectorAll('[data-sent-attachment]')].find((b) => b.innerText.includes(${JSON.stringify(plan)}))`;
    await until(`${chip}?.innerText.includes("Pages 2, 4 sent")`, "the receipt uses the same words");
    await tab.evaluate(`(${chip}.scrollIntoView({ block: "center" }), ${chip}.click(), true)`);
    await until(`document.querySelector('[data-receipt-omission]')?.innerText.includes("pages 2, 4 of 5")`, "the sent file says which pages went");
    await tab.sleep(250);
    await shot("sent-pages");
    await tab.press("Escape");
    await until(`!document.querySelector('[data-sent-attachment-viewer]')`, "receipt closes");
  });

  await control(`${tag}: a scan, a locked and a damaged PDF and an old Word file say why, and a DOCX reads`, async () => {
    await clearTiles(tab);
    const oldWord = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600)]);
    await attach([
      [`scan-${tag}.pdf`, PDF, makePdf([{ scan: true }, { scan: true }])],
      [`locked-${tag}.pdf`, PDF, makePdf(["hidden"], { password: "pw" })],
      [`broken-${tag}.pdf`, PDF, Buffer.from("%PDF-1.7\nnot a real one \u0000")],
      [`old-${tag}.doc`, "application/msword", oldWord],
      [`notes-${tag}.docx`, DOCX, makeDocx(`${docxParagraph("Release notes", "Heading1")}${docxParagraph("Everything the team agreed on.")}<w:p><w:r><w:drawing/></w:r></w:p>`)]
    ]);
    await until(`${tileText(5)}.includes("Text sent")`, "the DOCX is read");
    for (const [n, reason, name] of [[1, /probably a scan/, "scan"], [2, /locked with a password/, "locked"], [3, /damaged/, "damaged"], [4, /Old Word files/, "old-word"]]) {
      assert.ok((await tab.evaluate(tileText(n))).includes("Name only"), `tile ${n} says name only`);
      await open(n);
      assert.match(await tab.evaluate(`document.querySelector('[data-agent-sees-metadata-only]').innerText`), reason);
      assert.equal(await tab.evaluate(`Boolean(document.querySelector('[data-page-picker]'))`), false, `${name}: no pages to pick`);
      if (name === "scan" || name === "locked") {
        await tab.sleep(250);
        await shot(`reason-${name}`);
      }
      await close();
    }
    await open(5);
    assert.match(await tab.evaluate(payload), /1 \| # Release notes\n2 \| Everything the team agreed on\./);
    assert.equal(await tab.evaluate(`Boolean(document.querySelector('[data-page-picker]'))`), false, "a DOCX has no fixed pages to pick");
    assert.match(await tab.evaluate(`document.querySelector('[data-agent-sees-note]').innerText`), /Not included: 1 picture/);
    await tab.sleep(250);
    await shot("docx");
    await close();
    await clearTiles(tab);
  });
}
