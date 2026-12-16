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
  await page.waitFor(width < 768 ? "[data-phone-inbox]" : "[data-home-project]", 15000);
  const available = 'header button[aria-label="Update available"]';
  const current = 'header button[aria-label="Up to date"]';
  assert.equal(await page.evaluate(`document.querySelectorAll('${available},${current}').length`), 0);
  await shot("before");
  const refresh = (patch) => page.evaluate(`(() => {
    window.update = { enabled: true, running: "abc", behind: 1, canApply: true,
      status: "idle", blockers: [], changes: [], native: {}, latest: "def", ...${JSON.stringify(patch)} };
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  await refresh({ behind: 0 });
  if (width < 768) {
    const cardButton = 'section[aria-labelledby="hub-update-heading"] button';
    await page.click("[data-phone-inbox]");
    await page.waitFor('[data-inbox-entry="update"]');
    await page.click('[data-inbox-entry="update"]');
    await page.waitFor('[aria-label="Preview"]');
    await refresh({ canApply: false, blockers: ["A chat is working."] });
    await page.waitFor(cardButton + ":disabled");
    assert.ok(await page.evaluate('document.body.innerText.includes("A chat is working.")'));
    assert.equal(await page.evaluate("window.posts"), 0);
    assert.equal(await page.evaluate(`document.querySelectorAll('${available},${current}').length`), 0);
    await refresh({});
    await page.waitFor(cardButton + ":enabled");
    await shot("after");
    await page.click(cardButton);
    await page.sleep(250);
    assert.equal(await page.evaluate("window.posts"), 1);
    assert.equal(await page.evaluate(`document.querySelector('${cardButton}')`), null);
    return;
  }
  await page.waitFor(current + ":disabled");
  await refresh({ canApply: false, blockers: ["A chat is working."] });
  await page.waitFor(available);
  await shot("after");
  await page.click(available);
  assert.ok(await page.evaluate('document.body.innerText.includes("A chat is working.")'));
  assert.equal(await page.evaluate("window.posts"), 0);
  await refresh({});
  await page.sleep(150);
  await page.click(available);
  await page.waitFor(available + '[aria-busy=true]:disabled');
  assert.equal(await page.evaluate("window.posts"), 1);
  const size = await page.evaluate(`(() => { const b = document.querySelector('${available}'); return [b.offsetWidth, b.offsetHeight]; })()`);
  assert.deepEqual(size, [44, 44]);
}
