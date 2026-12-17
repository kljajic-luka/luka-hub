// shots.mjs --script ops/qa/scripts/calm-update.mjs --widths 1440,390 --themes dark
export default async function ({ page, base, width, assert, shot }) {
  await page.addInitScript(`
    if (${width} < 768) {
      window.__lukaNativeCalmUi = true;
      window.open = () => null; // Exercise the fallback sheet in this document.
      window.__lukaCalmRoot = window.__lukaNativeSheet = 1;
      window.webkit = { messageHandlers: { lukaApp: { postMessage() {} } } };
    }
    const original = window.fetch;
    window.posts = 0;
    window.update = { enabled: false };
    window.fetch = async (url, options) => {
      if (new URL(url, location.href).pathname !== "/api/hub/update") return original(url, options);
      if (options?.method === "POST") {
        window.posts++;
        window.update.status = "updating";
      }
      return Response.json(window.update);
    };
  `);
  await page.goto(base);
  await page.waitFor(width < 768 ? "[data-phone-more-tools]" : "[data-home-project]", 15000);
  // ADR 0075 F18: never an update button in the header, idle or ready. A ready update is news
  // (the Mac Inbox, iPhone Settings' dot) and always a tool; applying it still asks first.
  const header = 'header button[aria-label="Update available"], header button[aria-label="Up to date"]';
  const none = async () => assert.equal(await page.evaluate(`document.querySelectorAll('${header}').length`), 0);
  await none();
  await shot("before");
  const refresh = (patch) => page.evaluate(`(() => {
    window.update = { enabled: true, running: "abc", behind: 1, canApply: true,
      status: "idle", blockers: [], changes: [], native: {}, latest: "def", ...${JSON.stringify(patch)} };
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  await refresh({ behind: 0 });
  await page.sleep(300);
  await none();
  const cardButton = 'section[aria-labelledby="hub-update-heading"] button';
  if (width < 768) {
    await page.click("[data-phone-more-tools]");
    await page.waitFor('[data-tool="update"]');
    await page.click('[data-tool="update"]');
  } else {
    await page.press("Meta+1");
    await page.waitFor("[data-mac-inbox]");
    // Up to date: the update is a tool, not Inbox news.
    assert.equal(await page.evaluate(`document.querySelector('[data-inbox-entry="update"]')`), null);
    await refresh({ behind: 1 });
    await page.waitFor('[data-inbox-entry="update"][data-inbox-group="report"]');
    await page.click('[data-inbox-entry="update"]');
  }
  await refresh({ canApply: false, blockers: ["A chat is working."] });
  await page.waitFor(cardButton + ":disabled");
  assert.ok(await page.evaluate('document.body.innerText.includes("A chat is working.")'));
  assert.equal(await page.evaluate("window.posts"), 0);
  await none();
  await refresh({});
  await page.waitFor(cardButton + ":enabled");
  await shot("after");
  await page.click(cardButton);
  await page.sleep(250);
  assert.equal(await page.evaluate("window.posts"), 1);
  await none();
}
