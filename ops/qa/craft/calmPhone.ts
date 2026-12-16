// Run after npm run build with node ops/qa/craft/calmPhone.ts. No app or live hub required.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchChrome, findChrome, connect } from "../cdp.mjs";
import { accessibilityIssues } from "./calm.mjs";
import { withHub, openCalmPage, clickDrawn, setCalm } from "./calmPage.mjs";
import { openSampleThread, setDraft } from "../openThread.mjs";

const dir = mkdtempSync(join(tmpdir(), "calm-phone-"));
const projects = 'button[aria-label="Open projects and threads"]';
const inbox = "[data-phone-inbox]";
const field = 'textarea[aria-label="Message"]';
const header = '[data-craft="thread-header"]';
const chrome = await launchChrome(findChrome(), join(dir, "chrome"));
const browser = await connect(chrome.wsUrl);
const checkHeader = async (page: Awaited<ReturnType<typeof openCalmPage>>, count: number) => {
  const sizes = await page.evaluate(
    `[...document.querySelectorAll('${header} button')].filter(b=>b.offsetWidth).map(b=>[b.offsetWidth,b.offsetHeight])`
  );
  assert.equal(sizes.length, count, JSON.stringify(sizes));
  assert(
    sizes.every(([w, h]) => w >= 44 && h >= 44),
    JSON.stringify(sizes)
  );
};

try {
  await withHub(join(dir, "hub"), { calmFixture: "idle" }, async (hub) => {
    const page = await openCalmPage(browser, hub.base, { width: 390, thread: false });
    const escape = async () => {
      await page.press("Escape");
      await page.sleep(400);
    };
    await checkHeader(page, 2);
    await setDraft(page, "Home draft");
    await clickDrawn(page, inbox);
    await page.click('[data-inbox-filter="followUp"]');
    await page.click('[data-inbox-entry="health"]');
    await page.waitFor('[aria-label="Preview"]');
    await escape();
    assert(await page.evaluate('document.activeElement.dataset.inboxEntry==="health"'));
    await escape();
    assert(await page.evaluate('document.activeElement.innerText==="Inbox"'));
    await clickDrawn(page, projects);
    await page.waitFor("[data-edit-map]");
    await page.click("[data-edit-map]");
    await page.clickText("Back");
    await page.waitFor("[data-edit-map]");
    assert(await page.evaluate('document.activeElement.hasAttribute("data-edit-map")'));
    await page.clickText("Open drawer");
    await page.waitFor('[role="dialog"] aside, [role="dialog"] [data-craft="sidebar-row"]');
    assert.equal(await page.evaluate('document.querySelectorAll(\'[role="dialog"][data-state="open"]\').length'), 1);
    await escape();
    assert(await page.evaluate(`document.activeElement.matches('${projects}')`));
    await openSampleThread(page, 390);
    await page.sleep(400);
    await checkHeader(page, 3);
    await clickDrawn(page, '[data-craft="title-menu"]');
    await page.waitFor('[data-menu-item="search"]');
    await clickDrawn(page, '[data-menu-item="update"]');
    await page.waitFor('[aria-label="Preview"]');
    assert.equal(await page.evaluate(`document.querySelector('[aria-label="Preview"] h2').innerText`), "Hub update");
    await escape();
    assert(await page.evaluate('document.activeElement.dataset.inboxEntry==="update"'));
    await escape();
    await clickDrawn(page, 'button[aria-label^="Open inspector"]');
    await page.waitFor('[role="dialog"]');
    await escape();
    assert(await page.evaluate(`document.activeElement.matches('[aria-label^="Open inspector"]')`));
    await clickDrawn(page, '[aria-label="Back"]');
    await page.waitFor(projects);
    assert.equal(await page.evaluate(`document.querySelector('${field}').value`), "Home draft");
    await setCalm(page, false);
    await page.waitFor('[data-calm-ui="false"]');
    await page.close();

    for (const version of [0, 1, 2]) {
      const p = await browser.page();
      await p.setViewport({ width: 390, height: 844, mobile: true, scale: 1 });
      await p.addInitScript(`
        window.__lukaNativeCalmUi=true;
        window.__lukaNativeSheet=1;
        if (${version}===1) window.__lukaNativeComposer=3;
        ${version ? "window.__lukaCalmRoot=1;" : ""}
        window.sent=[];
        window.webkit={messageHandlers:{lukaApp:{postMessage:m=>sent.push(m)}}};
        window.open=()=> {
          if (${version}===2) return null;
          const frame=document.createElement("iframe");
          frame.style="position:absolute;top:100vh;width:390px;height:720px";
          document.body.append(frame);
          return window.child=frame.contentWindow;
        };`);
      await p.goto(hub.base);
      await p.waitFor('[data-craft="home"]');
      await p.sleep(600);
      if (!version) {
        assert.equal(await p.evaluate('!!document.querySelector("[data-home=b]")'), false);
        await p.click(projects);
        await p.waitFor('[role="dialog"] [data-craft="sidebar-row"]');
      } else {
        await p.click(inbox);
        if (version === 2) {
          await p.waitFor("[data-inbox-entry]");
          assert.equal(await p.evaluate('sent.some(m=>m.cmd==="sheet"&&m.open)'), false);
        } else {
          assert.equal(await p.evaluate('document.querySelectorAll("textarea[aria-label=Message]").length'), 0);
          assert(await p.evaluate('sent.some(m=>m.cmd==="composer" && m.state.visible)'));
          assert.deepEqual(await p.evaluate('sent.filter(m=>m.cmd==="sheet"&&m.open)'), [
            { cmd: "sheet", open: true, id: "inbox", detent: "large", retarget: true }
          ]);
          assert.equal(await p.evaluate('document.querySelectorAll("[data-inbox-entry]").length'), 0);
          assert(await p.evaluate('!!child.document.querySelector("[data-inbox-entry]")'));
          // A parent modal suspends the sheet. A late dismissal cannot consume it.
          await p.evaluate('document.body.style.pointerEvents="none"');
          await p.sleep(80);
          assert.equal(await p.evaluate('sent.findLast(m=>m.cmd==="sheet").open'), false);
          await p.evaluate('window.__lukaSheet({type:"dismissed",id:"inbox"}); document.body.style.pointerEvents=""');
          await p.sleep(80);
          assert.equal(await p.evaluate('sent.findLast(m=>m.cmd==="sheet").id'), "inbox");
          await p.evaluate('window.__lukaSheet({type:"dismissed",id:"inbox"})');
          await p.sleep(350);
          assert.equal(await p.evaluate("document.activeElement.innerText"), "Inbox");
          await p.click(projects);
          assert(await p.evaluate('!!child.document.querySelector("[data-edit-map]")'));
          await p.evaluate('window.__lukaSheet({type:"dismissed",id:"inbox"})');
          assert(await p.evaluate('!!child.document.querySelector("[data-edit-map]")'));
          await p.evaluate(`child.document.querySelector('[data-craft="sidebar-row"] button').click()`);
          await p.waitFor('[data-craft="title-menu"]');
          await p.sleep(400);
          const revision = await p.evaluate('sent.findLast(m=>m.cmd==="calmBack" && m.enabled)?.revision');
          assert.equal(typeof revision, "number");
          await p.evaluate(`window.__lukaCalmBack({revision:${revision - 1}})`);
          assert(await p.evaluate(`!!document.querySelector('[data-craft="title-menu"]')`));
          await p.evaluate(`window.__lukaCalmBack({revision:${revision}}); window.__lukaCalmBack?.({revision:${revision}})`);
          await p.waitFor(inbox);
          assert.equal(await p.evaluate('sent.filter(m=>m.cmd==="calmBack" && !m.enabled).length'), 1);
        }
      }
      await p.close();
    }
  });
  await withHub(join(dir, "active"), { calmFixture: "active" }, async (hub) => {
    const active = await openCalmPage(browser, hub.base, { width: 390, thread: false });
    await checkHeader(active, 2);
    await openSampleThread(active, 390);
    await active.waitFor('[data-craft="title-menu"]');
    await active.waitFor('[data-review-badge]');
    await checkHeader(active, 3);
    assert.deepEqual(await accessibilityIssues(active), []);
    await active.close();
  });
} finally {
  await browser.shutdown();
  browser.close();
  chrome.child.kill();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
