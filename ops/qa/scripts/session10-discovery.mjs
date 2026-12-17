/** Session 10: the user-visible web path, and a simulated bridge separately from native proof. */
export default async function ({ page, width, assert, shot }) {
  await page.evaluate(`(localStorage.setItem("calmUi", "1"), window.dispatchEvent(new Event("luka:calmUi")), true)`);
  await page.waitFor('[data-calm-ui="true"]', 15000);
  await page.sleep(1200);
  const box = 'input[role="combobox"]';
  const set = async value => {
    await page.evaluate(`(() => {
      const el = document.querySelector('${box}');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event("input", {bubbles:true})); return true;
    })()`);
  };
  const open = async () => { await page.press("Meta+k"); await page.waitFor(box, 5000); };
  await page.evaluate(`(() => { const visible = [...document.querySelectorAll("textarea:not([disabled]),header button:not([disabled]),button:not([disabled])")]
      .filter(el=>el.getClientRects().length && !el.closest("[inert],[aria-hidden=true]"));
    const field = visible[0]; field.focus(); window.discoveryInvoker=document.activeElement;
    if (window.discoveryInvoker !== field) throw new Error("fixture control did not take focus: "+field.outerHTML.slice(0,140)); return true; })()`);
  await open();
  const requests = () => page.evaluate(`performance.getEntriesByType("resource").filter(e => e.name.includes("/api/search/messages")).length`);
  const before = await requests();
  for (const [q, id] of [[">settings", "settings"], ["@Rhythm", "ws-"], ["/usage", "usage"]]) {
    await set(q);
    await page.waitFor(`[data-command^="${id}"]`, 4000);
    if (q[0] === ">") assert.ok(await page.evaluate(`!!document.querySelector('[data-command="settings"] mark')`), "matched letters highlighted");
  }
  await page.sleep(300);
  assert.equal(await requests(), before, "scoped queries never reach the message index");
  await shot?.("scoped-quick-actions");
  await page.press("Escape");
  await page.sleep(300);
  const focus = await page.evaluate(`({ same: document.activeElement===window.discoveryInvoker, before:window.discoveryInvoker?.outerHTML?.slice(0,120), after:document.activeElement?.outerHTML?.slice(0,120) })`);
  assert.ok(focus.same, "Escape restores focus: " + JSON.stringify(focus));
  if (width < 800) return;

  await page.evaluate(`(() => {
    window.__lukaNativeDiscovery = true;
    window.nativeDiscoveryMessages = [];
    window.webkit = { ...window.webkit, messageHandlers: { ...window.webkit?.messageHandlers, lukaApp: {
      postMessage(v) { if (v.cmd === "discovery") window.nativeDiscoveryMessages.push(v); }
    }}};
    return true;
  })()`);
  await page.press("Meta+k");
  await page.sleep(300);
  const initial = await page.evaluate('window.nativeDiscoveryMessages.find(m => m.op === "open")');
  assert.ok(initial && initial.session, "native capability receives an open ticket");
  assert.equal(await page.evaluate(`document.querySelectorAll('${box}').length`), 0, "native search has no web input duplicate");
  await page.evaluate(`window.__lukaDiscoveryReply({ session: ${JSON.stringify(initial.session)}, kind:"query", revision:1, query:">settings" })`);
  await page.sleep(150);
  const result = await page.evaluate('window.nativeDiscoveryMessages.filter(m => m.op === "rows").at(-1)');
  assert.equal(result.revision, 1);
  assert.ok(result.rows.some(r => r.id === "settings" && r.ranges.length > 0));
  await page.evaluate(`window.__lukaDiscoveryReply({ session: ${JSON.stringify(initial.session)}, kind:"choose", revision:0, id:"settings" })`);
  assert.equal(await page.evaluate('window.nativeDiscoveryMessages.filter(m => m.op === "close").length'), 0, "stale native choice cannot run");
  await page.evaluate(`window.__lukaDiscoveryReply({ session: ${JSON.stringify(initial.session)}, kind:"cancel", revision:1 })`);
  await page.sleep(100);
  assert.equal(await page.evaluate('window.nativeDiscoveryMessages.filter(m => m.op === "close").length'), 1);
}
