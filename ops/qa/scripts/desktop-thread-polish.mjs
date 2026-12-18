/* global document, window, Response, location, URL */
// Run with shots.mjs --claude-fake --calm-fixture idle. All responses and capture are disposable.
import { openSampleThread, setDraft } from "../openThread.mjs";
import { until } from "../wait.mjs";

const PAYLOAD = "  Try these words  \n\nČuvaj 😀\t尾 \n";
const fence = String.fromCharCode(96).repeat(3);
const MARKDOWN = "Not copied.\n\n" + fence + "prompt\n" + PAYLOAD + fence + "\n\n[Read guide](README.md)\n\nOutside the payload.";
function install(markdown) {
  const original = window.fetch.bind(window);
  window.fixtureWrites = 0;
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.origin);
    const method = init?.method || "GET";
    const res = await original(input, init);
    const json = data => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    const extend = a => {
      if (a?.agent !== "claude" || !a.models?.length) return;
      const options = a.models.slice();
      a.models = [...options, ...Array.from({ length: 9 }, (_, i) => ({ ...options[0], id: "qa-" + i, label: "Fixture only " + i }))];
      options[options.length - 1].label = "Long fixture label for reading and window width";
    };
    if (method !== "GET" && url.pathname.endsWith("/selection")) window.fixtureWrites++;
    if (url.pathname === "/api/accounts" || url.pathname.startsWith("/api/accounts/claude")) {
      if (!res.ok) return res;
      const data = await res.json();
      if (data.accounts) data.accounts.forEach(extend); else extend(data);
      return json(data);
    }
    if (method !== "GET") return res;
    if (url.pathname === "/api/threads" && res.ok) {
      const data = await res.json();
      for (const thread of data.threads) if (thread.title === "Practice streaks on the home screen") thread.threadKind = "brainstorm";
      return json(data);
    }
    if (url.pathname.endsWith("/say-back")) {
      window.qaRecapAt ??= Date.now() + 2200;
      return json({model:{available:true,model:"fixture",running:false},card:null,filing:false,autoAt:new Date(window.qaRecapAt).toISOString()});
    }
    if (/^\/api\/threads\/[^/]+$/.test(url.pathname) && res.ok) {
      const data = await res.json();
      if (data.thread?.title === "Practice streaks on the home screen") {
        data.thread.threadKind = "brainstorm";
        const msg = data.messages.find(m => m.role === "assistant");
        if (msg) msg.content = markdown;
      }
      return json(data);
    }
    if (url.pathname === "/api/git/file" && url.searchParams.get("filePath")?.endsWith("README.md")) {
      return json({ content: "# A synthetic guide\n\n" + markdown, path: "README.md", sizeBytes: 120 });
    }
    return res;
  };
}
export default async function ({ page, width, theme, base, record, assert }) {
  const read = fn => page.evaluate("(" + fn + ")()");
  await page.addInitScript("(" + install + ")(" + JSON.stringify(MARKDOWN) + ")");
  await page.goto(base + "/");
  if (width < 900) {
    await openSampleThread(page, width);
    assert.equal(await read(() => !!document.querySelector(".iris-model-list,[data-iris-menu],form[data-calm=true]")), false, "no desktop control on narrow/mobile");
    return;
  }
  await page.press("Meta+n");
  await page.waitFor('form[data-home="b"]');
  const metrics = () => read(() => {
    const form = document.querySelector("form[data-calm=true]"), t = form.querySelector("textarea");
    form.style.width = "min(624px,100%)";
    const r = form.getBoundingClientRect(), field = t.getBoundingClientRect();
    const plus = form.querySelector("[data-calm-plus]").getBoundingClientRect();
    const tools = form.querySelector("[data-composer-controls]").getBoundingClientRect();
    return { w:r.width, editor:field.width, h:field.height, y:field.bottom, plus:plus.top, actions:tools.top,
      overflow:t.scrollHeight-t.clientHeight, within:tools.right <= r.right+1 };
  });
  const verify = m => { assert.ok(m.editor >= m.w - 45 && m.y <= Math.min(m.plus,m.actions)+1 && m.within, JSON.stringify(m)); };
  verify(await metrics());
  const label = "QA first " + width + " " + theme;
  await setDraft(page, label);
  await page.press("Enter");
  await until(page, "document.querySelector('article[data-message-id]') && !document.querySelector('form[data-home=b]')", 20000, "real first send created a thread");
  verify(await metrics());
  await until(page, "!document.querySelector('button[aria-label=\"Sending message\"]')", 10000, "first turn accepted");
  await page.cdp("Browser.grantPermissions",{ origin: new URL(base).origin, permissions:["clipboardReadWrite","clipboardSanitizedWrite"] });
  async function pasteFollowUp(text) {
    await read(() => {const t=document.querySelector("textarea[aria-label=Message]"); t.focus(); t.select(); return true;});
    await page.evaluate("navigator.clipboard.writeText(" + JSON.stringify(text) + ")");
    const key = {key:"v", code:"KeyV", modifiers:4, windowsVirtualKeyCode:86};
    await page.cdp("Input.dispatchKeyEvent", {...key, type:"rawKeyDown", commands:["Paste"]});
    await page.cdp("Input.dispatchKeyEvent", {...key, type:"keyUp"});
    await until(page, "document.querySelector('textarea[aria-label=Message]').value === " + JSON.stringify(text),
      3000, "the browser paste inserted the original text");
    const m = await metrics();
    verify(m);
    assert.ok(m.h <= 201 && m.overflow > 0, "only the bounded text field scrolls");
    await page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
    const caret = await read(() => {
      const t = document.querySelector("textarea[aria-label=Message]");
      return {focused:document.activeElement === t, end:t.selectionEnd, len:t.value.length, y:t.scrollTop, viewport:t.clientHeight, content:t.scrollHeight, padding:parseFloat(window.getComputedStyle(t).paddingBottom)};
    });
    assert.ok(caret.focused && caret.end === caret.len && caret.y + caret.viewport >= caret.content - caret.padding - 2,
      "the pasted draft ends with the caret in view: " + JSON.stringify(caret));
    return m;
  }
  await pasteFollowUp(("Follow-up · synthetic pasted paragraph.\n").repeat(28));
  await openSampleThread(page,width);
  await page.waitFor(".jade-copy button");
  await page.waitFor("header .recap-trigger");
  assert.ok(await read(()=>/Recap scheduled|Waiting for recap/.test(document.querySelector(".recap-trigger").textContent)));
  await until(page,"document.querySelector('.recap-trigger').textContent === 'Waiting for recap'", 5000, "a passed deadline does not assert the server started");
  await page.click(".recap-trigger");
  const recap = await read(()=>document.querySelector(".recap-panel").textContent);
  assert.ok(recap.includes("dictated first prompt") && recap.includes("quiet period") && !recap.includes("Automatic filing is on"));
  await page.press("Escape");
  async function exact(scope) {
    const where = scope+" .jade-copy";
    const button = where+" button";
    const point = await page.evaluate("(()=>{const b=document.querySelector("+JSON.stringify(button)+");b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
    await page.cdp("Input.dispatchMouseEvent",{type:"mousePressed",...point,button:"left",clickCount:1});
    await page.cdp("Input.dispatchMouseEvent",{type:"mouseReleased",...point,button:"left",clickCount:1});
    await until(page, "document.querySelector("+JSON.stringify(where+" button")+").textContent==='Copied 3 lines'",5000,scope+" receipt follows successful copy");
    assert.equal(await page.evaluate("navigator.clipboard.readText()"),PAYLOAD,"exact clipboard bytes, not chrome or renderer newline");
    const receipt=await page.evaluate("document.querySelector("+JSON.stringify(where+" [role=status]")+").textContent");
    assert.ok(receipt.includes("Try") && receipt.includes("尾"),receipt);
  }
  await exact("main");
  await page.click("main .md a[href='README.md']");
  await page.waitFor(".mdfile-article .jade-copy");
  await page.sleep(300); // the sheet is presented before a physical click
  await exact(".mdfile-article");
  // Only on this disposable page: force both clipboard paths to refuse.
  await read(()=>{window.restoreClipboard=Object.getOwnPropertyDescriptor(window.navigator,"clipboard");
    window.originalCopy=document.execCommand;
    Object.defineProperty(window.navigator,"clipboard",{configurable:true,value:{writeText:async()=>{throw new Error("fixture denial");}}});
    document.execCommand=function(name,...args){return name==="copy"?false:window.originalCopy.call(document,name,...args);};return true;});
  await page.click(".mdfile-article .jade-copy button");
  await page.waitFor(".mdfile-article .jade-copy textarea");
  assert.equal(await read(()=>{const t=document.querySelector(".mdfile-article .jade-copy textarea");return t.value.slice(t.selectionStart,t.selectionEnd);}),PAYLOAD);
  await read(()=>{delete window.navigator.clipboard;if(window.restoreClipboard)Object.defineProperty(window.navigator,"clipboard",window.restoreClipboard);
    document.execCommand=window.originalCopy;return true;});
  await page.press("Escape");
  // Never append these test turns to the shared reader/recap fixture. Return to the
  // thread actually created by this viewport's first prompt, just as its author would.
  await page.clickText(label);
  await until(page, "[...document.querySelectorAll('[data-user-prompt]')].some(a=>a.textContent.includes(" + JSON.stringify(label) + "))",
    10000, "the first prompt's thread reopened");
  await page.click("[data-calm-engine]");
  await page.waitFor(".iris-model-list");
  await read(() => {
    const provider=[...document.querySelectorAll(".pair-providers button")].find(b=>b.querySelector(".pair-name")?.textContent.includes("Claude"));
    provider?.click();return !!provider;
  });
  await until(page,"document.querySelectorAll('.iris-model-list [role=option]').length >= 10",5000,"fixture catalog available: "+await read(()=>document.querySelector(".pair-menu")?.textContent));
  const listState=()=>read(()=>{
    const l=document.querySelector(".iris-model-list"),r=l.getBoundingClientRect(),row=l.querySelector("[aria-selected=true]");
    const pane=document.querySelector("main");
    return {x:r.x+r.width*.35,y:r.y+r.height*.5,at:l.scrollTop,end:l.scrollHeight-l.clientHeight,selected:row?.textContent,thread:pane.scrollTop,writes:window.fixtureWrites,hit:document.elementFromPoint(r.x+r.width*.35,r.y+r.height*.5)?.outerHTML.slice(0,110)};
  });
  const first=await listState(); assert.ok(first.end>0,"fixture includes both ends");
  const scroll=async d=>{const p=await listState();await page.wheel(p.x,p.y,d);await page.sleep(350);};
  await page.sleep(250);
  for (const distance of [1900, 1900, -1900, -1900]) {
    await scroll(distance);
    const state = await listState();
    assert.ok(distance > 0 ? Math.abs(state.at - state.end) <= 1 : state.at <= 1, JSON.stringify(state));
    assert.deepEqual([state.selected,state.writes,state.thread],[first.selected,first.writes,first.thread],
      "wheel only browses, even at a boundary");
  }
  await Promise.all([record("model-scroll",{seconds:2, fps:6}), (async()=>{await page.sleep(250);await scroll(450);await scroll(-450);})()]);

  await read(()=>{document.querySelector(".iris-model-list [aria-selected=true]").focus();return true;});
  const dir=await read(()=>document.activeElement.previousElementSibling ? "ArrowUp":"ArrowDown");
  await page.press(dir);
  assert.equal((await listState()).writes,first.writes,"arrows do not save");
  const target=await read(()=>document.activeElement.textContent);
  await page.press("Enter");
  await until(page,"document.querySelector('.iris-model-list [aria-selected=true]')?.textContent === "+JSON.stringify(target),5000,"confirmed pair selected");
  await page.press("Escape");
  assert.equal(await read(()=>document.activeElement.hasAttribute("data-calm-engine")),true,"Escape returns focus");
  await page.click("[data-calm-engine]");assert.equal((await listState()).selected,target,"selection survives reopen");
  // Use the longest label on a real selectable model, then paste another full editor.
  await read(()=>{const b=[...document.querySelectorAll(".iris-model-list button")].find(el=>el.textContent.startsWith("Long fixture"));b.click();return true;});
  await until(page,"document.querySelector('.iris-model-list [aria-selected=true]')?.textContent.startsWith('Long fixture')",6000,"long catalog label confirmed");
  await page.press("Escape");
  for (let i = 0; i < 2; i++) {
    const marker = "QA long-label follow-up " + i + " " + width + " " + theme;
    const text = marker + "\n" + ("A long pasted line. ".repeat(4) + "\n").repeat(28);
    await pasteFollowUp(text);
    await page.press("Enter");
    await until(page, "[...document.querySelectorAll('[data-user-prompt][data-message-id]')].some(a=>a.textContent.includes(" + JSON.stringify(marker) + "))",
      15000, "the pasted follow-up was sent to this thread");
    await until(page, "!document.querySelector('button[aria-label^=Stop],button[aria-label=\"Sending message\"]')", 20000, "the synthetic turn finished");
  }
}
