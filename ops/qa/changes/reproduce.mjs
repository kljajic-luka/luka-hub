/* global console, window, URL, performance, document, MutationObserver, requestAnimationFrame */
// ADR 0058. Check the real committed DOM, animation frames and independent Git state.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { bootHub, ensureBuild } from "../hub.mjs";

const badge = 'button[title^="Review "][title*=" changed file"]';
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "changes-repro-"));
// Fixture commits must stay inside scratch even when started by a Git hook.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("GIT_")) delete process.env[key];
}
const identity = { NAME: "Changes QA", EMAIL: "qa@example.invalid" };
for (const role of ["AUTHOR", "COMMITTER"]) {
  for (const [key, value] of Object.entries(identity)) process.env[`GIT_${role}_${key}`] = value;
}
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";

// Delay delivery of a real response, without changing its content. Never log paths or patches.
function observe(ids) {
  const original = window.fetch;
  const summaries = new Map();
  const stats = window.stats = { commits: 0, mutations: 0, frames: 0, pairs: 0, errors: [], bodies: 0, folded: 0, events: [] };
  const now = () => Math.round(performance.now());
  const fail = reason => { if (stats.errors.length < 10) stats.errors.push([reason, now()]); };
  const sample = kind => {
    const active = document.querySelector("[data-review-thread]")?.dataset.reviewThread;
    if (!ids[active]) return;
    stats[kind]++;
    const badge = document.querySelector("[data-review-badge]");
    const list = document.querySelector('[data-craft="changes-review"]');
    const drawer = document.querySelector("[data-review-drawer]");
    const id = badge?.dataset.reviewBadge ?? list?.dataset.reviewId ?? drawer?.dataset.reviewDrawer;
    if (!id) {
      if (list?.querySelector("[data-review-file]") || list?.textContent.includes("No changes")) fail("false empty or leftover");
      return;
    }
    const snap = summaries.get(id);
    if (!snap || snap.threadId !== active) return fail("wrong checkout");
    const n = snap.files.length;
    if (Boolean(badge) !== Boolean(n || snap.staged.length)) fail("missing badge");
    if (badge && (badge.title !== `Review ${n} changed file${n === 1 ? "" : "s"} (+${snap.totalAdditions} −${snap.totalDeletions})` ||
        badge.dataset.checkout !== snap.checkout || Number(badge.dataset.revision) !== snap.revision)) fail("badge");
    if (drawer && (drawer.dataset.reviewDrawer !== id || Number(drawer.dataset.revision) !== snap.revision)) fail("drawer");
    if (!list) return;
    if (list.dataset.reviewId !== id || Number(list.dataset.revision) !== snap.revision || list.dataset.checkout !== snap.checkout) fail("list identity");
    if (list.dataset.scope !== "all") return;
    stats.pairs++;
    const rows = [...list.querySelectorAll("[data-net-list] [data-review-file]")];
    const sums = [0, 0];
    if (rows.length !== n) fail("row count");
    rows.forEach((el, i) => {
      const row = snap.files[i];
      if (!row || el.dataset.reviewFile !== "net:" + row.path || el.dataset.bodyKey !== row.bodyKey) return fail("wrong row");
      const counts = [...el.querySelectorAll("button[aria-expanded] .tabular-nums span")].map(e => Number(e.textContent.slice(1)));
      if (counts[0] !== row.additions || counts[1] !== row.deletions) fail("row counts");
      sums[0] += counts[0]; sums[1] += counts[1];
      if (window.expectedBody && id !== window.beforeBody && el.querySelector("[data-hunk]")) {
        const added = [...el.querySelectorAll("[data-kind=add]")];
        if (added.length !== 15 || added.some(l => !l.textContent.includes(window.expectedBody))) fail("stale hunk");
      }
      if (el.querySelector("button[aria-expanded=false]") && el.querySelector("[data-hunk]")) fail("folded DOM");
    });
    if (sums[0] !== snap.totalAdditions || sums[1] !== snap.totalDeletions) fail("reduction");
    if (window.clicked && stats.openMs === undefined && kind === "frames") stats.openMs = now() - window.clicked;
    if (window.expanded && stats.bodyMs === undefined && kind === "frames" && list.querySelector("[data-hunk]")) stats.bodyMs = now() - window.expanded;
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, inject: () => 1,
    onCommitFiberRoot: () => sample("commits"), onCommitFiberUnmount() {}, checkDCE() {} };
  new MutationObserver(() => sample("mutations")).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  requestAnimationFrame(function tick() { sample("frames"); requestAnimationFrame(tick); });
  window.fetch = async (...args) => {
    const url = new URL(args[0].url ?? args[0], window.location.href);
    const checkout = ids[url.searchParams.get("threadId")];
    if (!checkout || !url.pathname.startsWith("/api/git/")) return original(...args);
    if (url.pathname === "/api/git/body") {
      stats.bodies++;
      const key = url.searchParams.get("key");
      if (!document.querySelector(`[data-body-key="${key}"] [aria-expanded=true]`)) stats.folded++;
      if (window.delayBody) {
        window.delayBody = false;
        const response = await original(args[0], { ...args[1], signal: undefined });
        await new Promise(resolve => window.releaseBody = resolve);
        stats.reversedBody = true;
        return response;
      }
      return original(...args);
    }
    if (url.pathname === "/api/git/diff") stats.folded++;
    if (url.pathname !== "/api/git/uncommitted") return original(...args);
    const held = window.hold === checkout;
    if (held) {
      window.hold = null;
      args[1] = { ...args[1], signal: undefined };
    }
    const start = now();
    const response = await original(...args);
    const data = await response.clone().json();
    if (!response.ok || !data.worktreePath?.endsWith("/" + data.threadId) || ids[data.threadId] !== checkout) {
      fail("response"); return response;
    }
    summaries.set(data.id, data);
    const event = { checkout, start, received: now(), revision: data.revision, files: data.files.length, held };
    stats.events.push(event);
    if (held) await new Promise(r => window.release = r);
    event.delivered = now();
    return response;
  };
}

async function run(browser, name, root) {
  const hub = await bootHub(root, {});
  const page = await browser.page();
  try {
    const { HubDatabase } = await import("../../../apps/server/dist/db.js");
    const { ensureThreadWorktree } = await import("../../../apps/server/dist/git.js");
    const db = new HubDatabase(path.join(root, ".hub/hub.sqlite"));
    const ids = {};
    const dirs = {};
    const titles = { A: "Onboarding copy for the first lesson", B: "Practice streaks on the home screen" };
    try {
      for (const [key, title] of Object.entries(titles)) {
        const { id } = db.listThreads("qa-rhythm").find(t => t.title === title);
        const { worktreePath, worktreeBranch } = await ensureThreadWorktree({
          repoPath: path.join(root, "projects/rhythm"), threadId: id, threadTitle: title
        });
        db.updateThread(id, { worktreePath, worktreeBranch });
        ids[id] = key;
        dirs[key] = worktreePath;
      }
    } finally {
      db.close();
    }
    const git = (...args) => execFileSync("git", args, { cwd: dirs.A, encoding: "utf8" }).trim();
    const head = () => git("rev-parse", "--short", "HEAD");
    const before = head();
    const sibling = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: dirs.B, encoding: "utf8" }).trim();
    assert.equal(sibling, before);
    assert.notEqual(dirs.A, dirs.B);
    const file = path.join(dirs.A, "README.md");
    if (name === "mixed") {
      fs.appendFileSync(file, "stage A\n");
      git("add", "README.md");
      fs.appendFileSync(file, "work B\n");
    } else if (name === "newline") fs.writeFileSync(path.join(dirs.A, "new.txt"), "line\n".repeat(15));
    else if (name === "cancel") {
      const old = fs.readFileSync(file);
      fs.writeFileSync(file, old.toString().replace("# Rhythm", "# Beat"));
      git("add", "README.md");
      fs.writeFileSync(file, old);
      assert.equal(git("diff", "--numstat", "HEAD"), "");
    } else fs.appendFileSync(file, "change\n");

    await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
    await page.addInitScript(`localStorage.clear(); (${observe})(${JSON.stringify(ids)})`);
    await page.goto(hub.base);
    await page.clickText(titles.A);
    await page.waitFor(badge);
    const until = async (expr) => {
      for (let n = 0; n < 200; n++) {
        if (await page.evaluate(expr)) return;
        await page.sleep(40);
      }
      throw new Error("Timeout waiting for " + expr);
    };
    const reload = () => page.evaluate(`document.querySelector('[aria-label="Reload changes"]').click()`);
    const list = 'document.querySelector(\'[data-craft="changes-review"]\')';
    await page.evaluate(`window.clicked = performance.now(); document.querySelector('${badge}').click()`);
    await until(`${list}?.dataset.scope === "all" && window.stats.openMs !== undefined`);
    assert.equal(await page.evaluate("window.stats.bodies"), 0);
    assert.equal(await page.evaluate("!!document.querySelector('[data-hunk]')"), false);
    if (name === "commit" || name === "newline") {
      await page.evaluate('window.hold = "A"');
      await reload();
      await until("window.stats.events.some(e=>e.held && !e.delivered)");
      const previous = await page.evaluate(`${list}.dataset.reviewId`);
      if (name === "commit") {
        git("commit", "-qam", "test: settle");
        assert.notEqual(head(), before);
        assert.equal(git("status", "--porcelain"), "");
      } else {
        fs.writeFileSync(path.join(dirs.A, "new.txt"), "next\n".repeat(15));
      }
      await reload();
      await until(`${list}?.dataset.reviewId && ${list}.dataset.reviewId !== "${previous}"`);
      await page.evaluate("window.release()");
      await page.sleep(140);
      assert.notEqual(await page.evaluate(`${list}.dataset.reviewId`), previous);
    }
    if (name === "switch") {
      await page.evaluate('window.hold = "B"');
      await page.clickText(titles.B);
      await until("window.stats.events.some(e=>e.checkout==='B' && e.held)");
      assert.equal(await page.evaluate('!!document.querySelector("[data-review-badge]")'), false);
      await page.evaluate("window.release()");
      if (!(await page.evaluate(`Boolean(${list})`))) await page.press("Meta+Shift+d");
      assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: dirs.B, encoding: "utf8" }), "");
    }
    await until(`${list}?.dataset.reviewId && ${list}.dataset.scope === "all"`);
    if (name === "mixed") {
      const check = async (add, staged) => {
        await until(`document.querySelector("[data-review-badge]")?.title === "Review 1 changed file (+${add} −0)" && Boolean(document.querySelector("[data-review-badge]")?.textContent.includes("staged")) === ${Boolean(staged)}`);
        assert.equal(git("diff", "--numstat", "HEAD"), add + "\t0\tREADME.md");
        assert.equal(git("diff", "--cached", "--numstat"), staged ? staged + "\t0\tREADME.md" : "");
      };
      const action = async (side, label) => {
        const row = `[data-review-file="${side}:README.md"]`;
        await page.waitFor(row);
        if (await page.evaluate(`!!document.querySelector('${row} [aria-expanded=false]')`)) await page.click(row + " button");
        await until(`[...document.querySelectorAll('${row} [data-craft=hunk-actions] button')].some(b=>b.textContent==='${label}'&&!b.disabled)`);
        await page.evaluate(`[...document.querySelectorAll('${row} [data-craft=hunk-actions] button')].find(b=>b.textContent==='${label}').click()`);
      };
      await check(2, 1);
      await page.clickText("Review staging");
      await action("work", "Revert");
      await check(1, 1);
      await page.clickText("Undo");
      await check(2, 1);
      await action("work", "Stage");
      await until(`!document.querySelector('[data-review-file="work:README.md"]')`);
      await check(2, 2);
      await action("staged", "Unstage");
      await check(2, 0);
    } else if (name === "newline") {
      const truth = spawnSync("git", ["diff", "--no-index", "--numstat", "/dev/null", "new.txt"], { cwd: dirs.A, encoding: "utf8" });
      assert.equal(truth.status, 1);
      assert.match(truth.stdout, /^15\s+0/);
      assert.equal(await page.evaluate(`document.querySelector('${badge}').title`), "Review 1 changed file (+15 −0)");
      await page.click('[data-craft="inspector"] button[aria-keyshortcuts="Escape"]');
      await page.waitFor('[data-card="changes"]');
      assert.ok(await page.evaluate(`document.querySelector('[data-card="changes"]').textContent.includes("+15 −0")`));
      await page.click('[data-card="changes"]');
      await page.clickText("Commit…");
      await page.waitFor("[data-review-drawer]");
      assert.equal(await page.evaluate("window.stats.bodies"), 0);
      await page.click('[aria-label="Close diff drawer"]');
      await page.evaluate('window.expanded = performance.now(); document.querySelector("[data-review-file] button").click()');
      await until("window.stats.bodyMs !== undefined");
      assert.equal(await page.evaluate('[...document.querySelectorAll("[data-kind=add]")].filter(el=>el.textContent.includes("next")).length'), 15);
      // Reverse two exact body deliveries while the same path stays expanded.
      await page.evaluate(`window.delayBody = true; window.beforeBody = ${list}.dataset.reviewId; true`);
      fs.writeFileSync(path.join(dirs.A, "new.txt"), "late\n".repeat(15));
      await reload();
      await until("Boolean(window.releaseBody)");
      await page.evaluate(`window.beforeBody = ${list}.dataset.reviewId; window.expectedBody = "last"; true`);
      fs.writeFileSync(path.join(dirs.A, "new.txt"), "last\n".repeat(15));
      await reload();
      await until(`${list}.dataset.reviewId !== window.beforeBody && document.querySelector("[data-kind=add]")?.textContent.includes("last")`);
      await page.evaluate("window.releaseBody()");
      await until("window.stats.reversedBody");
    } else {
      assert.equal(await page.evaluate("document.querySelectorAll('[data-net-list] [data-review-file]').length"), 0);
      if (name === "cancel") {
        assert.equal(git("diff", "--numstat", "HEAD"), "");
        assert.match(git("diff", "--cached", "--numstat"), /^1\s+1/);
        assert.equal(await page.evaluate(`document.querySelector('${badge}').title`), "Review 0 changed files (+0 −0)");
        await page.clickText("Review staging");
        assert.equal(await page.evaluate('document.querySelectorAll("[data-staging] [data-review-file]").length'), 2);
        assert.equal(await page.evaluate("window.stats.bodies"), 0);
        await page.evaluate('document.querySelectorAll("[data-staging] [data-review-file] button").forEach(b=>b.click())');
        await until('document.querySelectorAll("[data-staging] [data-hunk]").length===2');
      } else {
        assert.equal(await page.evaluate(`document.querySelector('${badge}') === null`), true);
        await until(`${list}.textContent.includes("No changes")`);
      }
    }
    await page.sleep(120);
    const stats = await page.evaluate("window.stats");
    console.log(JSON.stringify({ name, ...stats }));
    assert.ok(stats.commits && stats.mutations && stats.frames && stats.pairs);
    assert.equal(stats.folded, 0);
    assert.deepEqual(stats.errors, []);
    if (name === "commit" || name === "newline") {
      const old = stats.events.find(e => e.held);
      assert.ok(stats.events.some(e => e.start > old.start && e.delivered < old.delivered));
    }
  } finally {
    hub.child.kill("SIGKILL");
    await page.close();
  }
}

let chrome, browser;
try {
  ensureBuild(scratch);
  const { wsUrl } = await launchChrome(findChrome(), path.join(scratch, "chrome"), { onSpawn: c => chrome = c });
  browser = await connect(wsUrl);
  for (const name of ["commit", "switch", "cancel", "newline", "mixed"]) await run(browser, name, path.join(scratch, name));
} finally {
  await browser?.shutdown();
  browser?.close();
  chrome?.kill("SIGKILL");
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
