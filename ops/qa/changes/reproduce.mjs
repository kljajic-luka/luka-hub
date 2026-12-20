/* global console, fetch, window, URL, performance, document, MutationObserver, requestAnimationFrame */
// ADR 0058. Check the real committed DOM, animation frames and independent Git state.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { connect, findChrome, launchChrome } from "../cdp.mjs";
import { bootHub, ensureBuild } from "../hub.mjs";
import { liveReview } from "./live-review.mjs";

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
  const pubs = new Map();
  const stats = window.stats = { commits: 0, mutations: 0, frames: 0, pairs: 0, scopes: {}, errors: [], bodies: 0, folded: 0, events: [] };
  const now = () => Math.round(performance.now());
  const fail = reason => { if (stats.errors.length < 10) stats.errors.push([reason, now()]); };
  const labels = { thread: "This thread", uncommitted: "Uncommitted", last: "Last turn", branch: "Branch" };
  const sides = { thread: "thread:", uncommitted: "net:", last: "turn:", branch: "branch:" };
  const sample = kind => {
    const active = document.querySelector("[data-review-thread]")?.dataset.reviewThread;
    if (!ids[active]) return;
    stats[kind]++;
    const badge = document.querySelector("[data-review-badge]");
    const list = document.querySelector('[data-craft="changes-review"]');
    const drawer = document.querySelector("[data-review-drawer]");
    const rows = [...list?.querySelectorAll("[data-net-list] [data-review-file]") ?? []];
    const shown = list ?? badge;
    if (drawer && ![...pubs.values()].some(p => p.threadId === active && p.uncommitted?.id === drawer.dataset.reviewDrawer && p.uncommitted.revision === Number(drawer.dataset.revision))) fail("drawer");
    if (!shown) return;
    // A past turn without saved lines, or a comparison still loading, shows no rows and claims nothing.
    if (list?.dataset.scope === "expired" || shown.dataset.state === "loading") {
      if (rows.length || list?.querySelector("[data-hunk]") || /No changes/.test(list?.textContent ?? "")) fail("false empty or leftover");
      return;
    }
    const folder = shown.dataset.folder === "main" ? "main" : active;
    const pub = pubs.get(folder + "|" + shown.dataset.revision);
    if (!pub) {
      if (rows.length || badge?.dataset.reviewBadge) fail("wrong checkout");
      return;
    }
    const scope = shown.dataset.scope;
    if (scope === "preview") {
      const keys = pub.thread?.preview?.files.map(f => f.bodyKey) ?? [];
      if (list.dataset.reviewId !== pub.thread?.preview?.id || rows.map(r => r.dataset.bodyKey).join() !== keys.join()) fail("preview");
      stats.previews = (stats.previews ?? 0) + 1;
      return;
    }
    if (badge && list && (badge.dataset.scope !== scope || badge.dataset.revision !== list.dataset.revision || badge.dataset.folder !== list.dataset.folder)) fail("badge and list disagree");
    if (shown.dataset.checkout !== (pub.uncommitted?.checkout ?? undefined)) fail("checkout");
    const snap = scope === "uncommitted" ? pub.uncommitted : pub[scope]?.view;
    const count = list?.querySelector("[data-uncommitted-count]");
    if (count && folder !== "main" && Number(count.textContent) !== pub.uncommitted.files.length) fail("secondary count");
    if (!snap) {
      if (rows.length) fail("rows without a comparison");
      return;
    }
    const n = snap.files.length;
    const staged = scope === "uncommitted" ? snap.staged.length : 0;
    if (shown.dataset.state === "ready" && Boolean(badge) !== Boolean(n || staged)) fail("missing badge");
    if (badge && (badge.title !== `Review ${labels[scope]}: ${n} changed file${n === 1 ? "" : "s"} (+${snap.totalAdditions} −${snap.totalDeletions})` ||
        badge.dataset.reviewBadge !== snap.id)) fail("badge");
    if (!list) return;
    if (list.dataset.reviewId !== snap.id) fail("list identity");
    stats.pairs++;
    stats.scopes[scope] = (stats.scopes[scope] ?? 0) + 1;
    const sums = [0, 0];
    if (rows.length !== n) fail("row count");
    rows.forEach((el, i) => {
      const row = snap.files[i];
      if (!row || el.dataset.reviewFile !== sides[scope] + row.path || el.dataset.bodyKey !== row.bodyKey) return fail("wrong row");
      const counts = [...el.querySelectorAll("button[aria-expanded] .tabular-nums span")].map(e => Number(e.textContent.slice(1)));
      // A file without line counts (renamed, binary, protected) says so in their place.
      if (row.label) counts.splice(0, 2, ...(el.textContent.includes(row.label) ? [row.additions, row.deletions] : []));
      if (counts[0] !== row.additions || counts[1] !== row.deletions) fail("row counts");
      sums[0] += counts[0]; sums[1] += counts[1];
      const added = [...el.querySelectorAll("[data-kind=add]")];
      if (window.expectedBody && snap.id !== window.beforeBody && el.querySelector("[data-hunk]")) {
        if (added.length !== 15 || added.some(l => !l.textContent.includes(window.expectedBody))) fail("stale hunk");
      }
      // A past turn's lines are its own, whatever is on disk now.
      if (window.frozen && added.length) {
        const text = added.map(l => l.textContent).join(" ");
        if (scope === "last" ? !text.includes(window.frozen.then) || text.includes(window.frozen.now) : text.includes(window.frozen.gone)) fail("historical body");
        else stats.historical = (stats.historical ?? 0) + 1;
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
    const thread = url.searchParams.get("threadId");
    const checkout = thread ? ids[thread] : "main";
    if (!checkout || !url.pathname.startsWith("/api/git/")) return original(...args);
    if (url.pathname === "/api/git/body") {
      stats.bodies++;
      const key = url.searchParams.get("key");
      // An open row's next lines are loaded just before its new counts are shown, so match its file.
      const open = new Set([...document.querySelectorAll("[data-review-file] [aria-expanded=true], [data-craft=review-screen]")]
        .map(e => (e.dataset.file ?? e.closest("[data-review-file]").dataset.reviewFile).replace(/^\w+:/, "")));
      const rows = [...pubs.values()].flatMap(p => [p.uncommitted, p.thread?.view, p.thread?.preview, p.last?.view, p.branch?.view]
        .flatMap(v => [...v?.files ?? [], ...v?.staged ?? [], ...v?.work ?? []]));
      if (!rows.some(r => r.bodyKey === key && open.has(r.path))) stats.folded++;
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
    if (url.pathname !== "/api/git/changes") return original(...args);
    const held = window.hold === checkout;
    if (held) {
      window.hold = null;
      args[1] = { ...args[1], signal: undefined };
    }
    const start = now();
    stats.asked = (stats.asked ?? 0) + 1;
    const response = await original(...args);
    // The same publication again: the page keeps the one it has.
    if (response.status === 304) {
      const event = { checkout, start, received: now(), same: true, held };
      stats.events.push(event);
      if (held) await new Promise(r => window.release = r);
      event.delivered = now();
      return response;
    }
    const data = await response.clone().json();
    if (!response.ok || data.threadId !== thread || (thread && data.uncommitted && !data.uncommitted.worktreePath?.endsWith("/" + thread))) {
      fail("response"); return response;
    }
    pubs.set((thread ?? "main") + "|" + data.revision, data);
    const event = { checkout, start, received: now(), revision: data.revision, files: data.uncommitted?.files.length, error: data.error ?? undefined, held };
    stats.events.push(event);
    if (held) await new Promise(r => window.release = r);
    event.delivered = now();
    return response;
  };
}

// The page helpers every scenario uses.
const list = 'document.querySelector(\'[data-craft="changes-review"]\')';
function helpers(page) {
  const until = async (expr) => {
    for (let n = 0; n < 250; n++) {
      if (await page.evaluate(expr)) return;
      await page.sleep(40);
    }
    throw new Error("Timeout waiting for " + expr + "\n" + await page.evaluate(`JSON.stringify({ list: { ...${list}?.dataset }, text: ${list}?.innerText?.slice(0, 400), badge: document.querySelector("[data-review-badge]")?.title, errors: window.stats?.errors })`));
  };
  const reload = () => page.evaluate(`document.querySelector('[aria-label="Reload changes"]').click()`);
  const scope = async (label) => {
    const primary = label === "This thread" || label === "Uncommitted";
    if (!primary) {
      await page.evaluate(`${list}.querySelector('[aria-label^="More comparisons"]').click()`);
      await until(`Boolean(document.querySelector('[data-craft="scope-more"]'))`);
    }
    await page.evaluate(`[...${primary ? `${list}.querySelectorAll('[role=tab]')` : `document.querySelectorAll('[data-craft="scope-more"] button')`}].find(b => b.textContent.startsWith(${JSON.stringify(label)})).click()`);
    await until(`${list}.dataset.scope === ${JSON.stringify({ "This thread": "thread", Uncommitted: "uncommitted", "Last turn": "last", Branch: "branch" }[label])}`);
  };
  return { until, reload, scope };
}

/** Git's own answer through a private index: every path from a commit to the files on disk. */
function truth(cwd, from, to) {
  const index = path.join(scratch, "truth-index");
  fs.rmSync(index, { force: true });
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
  if (!to) {
    git("read-tree", "HEAD");
    git("add", "-A");
  }
  const rows = (to ? git("diff", "--numstat", "-M", from, to) : git("diff", "--cached", "--numstat", "-M", from)).trim().split("\n").filter(Boolean).map(l => l.split("\t"));
  return { files: rows.length, add: rows.reduce((n, r) => n + Number(r[0]), 0), del: rows.reduce((n, r) => n + Number(r[1]), 0) };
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
    const { until, reload, scope } = helpers(page);
    // No editing turn has run here, so This thread says so and never borrows the Uncommitted files.
    await until("window.stats.events.some(e => e.checkout === 'A' && e.delivered)");
    assert.equal(await page.evaluate("Boolean(document.querySelector('[data-review-badge]'))"), false);
    await page.press("Meta+Shift+d");
    await until(`${list}?.dataset.scope === "thread" && ${list}.textContent.includes("No editing turn yet")`);
    assert.equal(await page.evaluate("document.querySelectorAll('[data-net-list] [data-review-file]').length"), 0);
    await scope("Uncommitted");
    await page.waitFor(badge);
    await page.click('[data-craft="inspector"] button[aria-keyshortcuts="Escape"]');
    await until(`!${list}`);
    await page.evaluate(`window.clicked = performance.now(); document.querySelector('${badge}').click()`);
    await until(`${list}?.dataset.scope === "uncommitted" && window.stats.openMs !== undefined`);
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
      await until(`${list}?.dataset.scope === "thread"`);
      await scope("Uncommitted");
      assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: dirs.B, encoding: "utf8" }), "");
    }
    await until(`${list}?.dataset.reviewId && ${list}.dataset.scope === "uncommitted"`);
    if (name === "mixed") {
      const check = async (add, staged) => {
        await until(`document.querySelector("[data-review-badge]")?.title === "Review Uncommitted: 1 changed file (+${add} −0)" && Boolean(document.querySelector("[data-review-badge]")?.textContent.includes("staged")) === ${Boolean(staged)}`);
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
      assert.equal(await page.evaluate(`document.querySelector('${badge}').title`), "Review Uncommitted: 1 changed file (+15 −0)");
      await page.click('[data-craft="inspector"] button[aria-keyshortcuts="Escape"]');
      await page.waitFor('[data-card="changes"]');
      assert.ok(await page.evaluate(`document.querySelector('[data-card="changes"]').textContent.includes("+15 −0")`));
      await page.click('[data-card="changes"]');
      // Finishing lives inside Changes (iPhone audit F48) and reads no file bodies to offer it.
      await page.waitFor('[data-craft="changes-finish"]');
      assert.equal(await page.evaluate(`[...document.querySelectorAll("button")].some((b) => b.textContent.includes("Commit…"))`), false);
      assert.equal(await page.evaluate("window.stats.bodies"), 0);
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
        assert.equal(await page.evaluate(`document.querySelector('${badge}').title`), "Review Uncommitted: 0 changed files (+0 −0)");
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

/**
 * Slice 3: real editing turns through the hub, then every comparison against Git. The agent is the
 * replay CLI, which edits the turn's checkout with a shell, so no model runs.
 */
async function history(browser, root) {
  const replay = path.join(scratch, "turn.jsonl");
  fs.writeFileSync(replay, "");
  const hub = await bootHub(root, { agyReplay: replay });
  const page = await browser.page();
  const call = async (url, body) => {
    const response = await fetch(hub.base + url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
    const text = await response.text();
    assert.ok(response.ok, `${url}: ${text.slice(0, 300)}`);
    return text;
  };
  const turn = async (threadId, run) => {
    const id = "conv-" + threadId;
    fs.writeFileSync(replay, [
      { replay: { everyTurn: true } },
      { event: "init", conversation_id: id, init: { model: "gemini-4-hydrogen", permission_mode: "accept-edits" } },
      { replay: { run } },
      { event: "step_update", step_update: { conversation_id: id, step_index: 1, state: "DONE", step_type: "agent_response", text_delta: "Done." } },
      { event: "result", result: { conversation_id: id, status: "SUCCESS", response: "Done.", duration_seconds: 0.1, num_turns: 1 } }
    ].map(l => JSON.stringify(l)).join("\n"));
    const events = await call("/api/chat/stream", { workspaceId: "qa-rhythm", threadId, agent: "antigravity", prompt: "Edit the files.", mode: "edit" });
    const done = events.split("\n").filter(l => l.startsWith("data:")).map(l => JSON.parse(l.slice(5))).findLast(d => d.type === "done");
    assert.ok(done?.review?.runId, "The turn was not saved: " + events.slice(-600));
    return done;
  };
  try {
    const threads = {};
    for (const key of ["A", "B"]) threads[key] = JSON.parse(await call("/api/threads", { workspaceId: "qa-rhythm", title: `History ${key}`, agent: "antigravity", mode: "edit" }));
    const id = k => (threads[k].thread ?? threads[k]).id;
    const commit = "git -c user.name=QA -c user.email=qa@example.invalid commit -qm";
    const first = await turn(id("A"), `for n in 1 2 3; do printf 'one\\ntwo\\n' > h$n.txt; done; git add h1.txt h2.txt h3.txt; ${commit} three; printf 'one\\n' > h4.txt; printf 'first\\n' > h5.txt`);
    assert.equal(first.changedFiles.length, 5);
    await turn(id("B"), "printf 'other\\n' > b.txt");
    const dir = k => path.join(root, "projects/rhythm/.worktrees", id(k));
    const found = k => fs.existsSync(dir(k)) ? dir(k) : execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: path.join(root, "projects/rhythm"), encoding: "utf8" }).split("\n").filter(l => l.startsWith("worktree ")).map(l => l.slice(9)).find(d => d.endsWith(id(k)));
    const cwd = found("A");
    const main = path.join(root, "projects/rhythm");
    const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    const base = git("merge-base", "HEAD", execFileSync("git", ["rev-parse", "HEAD"], { cwd: main, encoding: "utf8" }).trim());
    for (const n of [1, 2, 3]) fs.writeFileSync(path.join(main, `unrelated-${n}.txt`), "main\n");

    await page.setViewport({ width: 1440, height: 900, mobile: false, scale: 1 });
    await page.addInitScript(`localStorage.clear(); (${observe})(${JSON.stringify({ [id("A")]: "A", [id("B")]: "B" })})`);
    await page.goto(hub.base);
    await page.clickText("History A");
    const { until, reload, scope } = helpers(page);
    const titled = (label, t) => `Review ${label}: ${t.files} changed file${t.files === 1 ? "" : "s"} (+${t.add} −${t.del})`;
    const agrees = async (label, t, count) => {
      await until(`${list}.querySelectorAll("[data-net-list] [data-review-file]").length === ${t.files} && ${t.files ? `document.querySelector("[data-review-badge]")?.title === ${JSON.stringify(titled(label, t))}` : `!document.querySelector("[data-review-badge]")`}`);
      if (count !== undefined) await until(`${list}.querySelector("[data-uncommitted-count]")?.textContent === "${count}"`);
    };
    const thread = () => truth(cwd, base);
    const live = () => truth(cwd, "HEAD");
    const openRow = async (key) => {
      await page.evaluate(`${list}.querySelector('[data-review-file="${key}"] button[aria-expanded=false]')?.click()`);
      await until(`Boolean(${list}.querySelector('[data-review-file="${key}"] [data-hunk]'))`);
    };

    // The default, and the approved five, two, zero example.
    await page.waitFor(badge);
    assert.equal(await page.evaluate(`document.querySelector("[data-review-badge]").title`), titled("This thread", thread()));
    await page.evaluate(`window.clicked = performance.now(); document.querySelector("[data-review-badge]").click()`);
    await until(`${list}?.dataset.scope === "thread" && window.stats.openMs !== undefined`);
    assert.equal(thread().files, 5);
    assert.equal(live().files, 2);
    // Both signed totals stay readable beside the wide review.
    assert.ok(await page.evaluate(`(() => { const b = document.querySelector("[data-review-badge]").getBoundingClientRect(); const h = document.querySelector('[data-craft="thread-header"]').getBoundingClientRect(); return b.right <= h.right && b.left >= h.left; })()`), "the badge is cut off");
    await agrees("This thread", thread(), 2);
    assert.equal(await page.evaluate("window.stats.bodies"), 0);
    await scope("Uncommitted");
    await agrees("Uncommitted", live(), 2);
    await scope("Last turn");
    await agrees("Last turn", thread(), 2);
    await scope("Branch");
    await agrees("Branch", truth(cwd, base, "HEAD"), 2);
    assert.equal(truth(cwd, base, "HEAD").files, 3);
    await until("window.stats.scopes.branch > 10");

    // A response from before a commit arrives after the one from after it, across a scope switch.
    await page.evaluate('window.hold = "A"');
    await scope("This thread");
    await reload();
    await until("window.stats.events.some(e => e.checkout === 'A' && e.held && !e.delivered)");
    git("add", "-A");
    git("commit", "-qm", "rest");
    await scope("Uncommitted");
    await reload();
    await agrees("Uncommitted", { files: 0, add: 0, del: 0 }, 0);
    await page.evaluate("window.release()");
    await page.sleep(160);
    await agrees("Uncommitted", { files: 0, add: 0, del: 0 }, 0);
    await scope("This thread");
    await agrees("This thread", thread(), 0);
    assert.equal(thread().files, 5);

    // Main folder: its own publication, held while the reader goes back to the thread.
    await scope("Uncommitted");
    await page.evaluate('window.hold = "main"; document.querySelector(\'[data-craft="main-folder"]\').click()');
    await until("window.stats.events.some(e => e.checkout === 'main' && e.held)");
    assert.equal(await page.evaluate("document.querySelectorAll('[data-net-list] [data-review-file]').length"), 0);
    await page.evaluate("window.release()");
    assert.ok(truth(main, "HEAD").files > 3);
    await agrees("Uncommitted", truth(main, "HEAD"));
    assert.equal(await page.evaluate(`${list}.dataset.folder`), "main");
    assert.ok(await page.evaluate(`document.querySelector("[data-review-badge]").textContent.includes("Main folder")`));
    await openRow("net:unrelated-1.txt");
    assert.equal(await page.evaluate("document.querySelectorAll('[data-craft=hunk-actions] button').length"), 0);
    await scope("This thread");
    await agrees("This thread", thread(), 0);
    await scope("Uncommitted");
    await agrees("Uncommitted", live(), 0);

    // A second turn, then a hand edit. Last turn keeps the turn's own lines, also after a reload.
    await turn(id("A"), "printf 'second\\n' > h5.txt");
    await page.evaluate('window.frozen = { then: "second", now: "by hand", gone: "never" }; true');
    await scope("Last turn");
    await agrees("Last turn", { files: 1, add: 1, del: 1 });
    await openRow("turn:h5.txt");
    fs.writeFileSync(path.join(cwd, "h5.txt"), "by hand\n");
    await reload();
    await until("window.stats.historical > 3");
    await agrees("Last turn", { files: 1, add: 1, del: 1 }, 1);
    await openRow("turn:h5.txt");
    assert.ok(await page.evaluate(`${list}.querySelector("[data-kind=add]").textContent.includes("second")`));
    assert.equal(await page.evaluate("document.querySelectorAll('[data-craft=hunk-actions] button').length"), 0);
    await scope("This thread");
    await openRow("thread:h5.txt");
    await until(`${list}.querySelector("[data-kind=add]")?.textContent.includes("by hand")`);

    // Comments from two comparisons stay in one batch, and a Viewed mark belongs to its comparison.
    const comment = async (text) => {
      await page.evaluate(`${list}.querySelector('[data-kind=add] [data-craft="comment-plus"]').click()`);
      await page.waitFor('[data-craft="review-comment"] textarea');
      await page.type('[data-craft="review-comment"] textarea', text);
      await page.clickText("Add comment");
    };
    const batch = async (n) => until(`document.querySelector('[data-craft="comment-batch"]')?.textContent.includes("${n} comment")`);
    await comment("On this thread");
    await batch(1);
    await page.evaluate(`${list}.querySelector('[data-review-file="thread:h1.txt"] input').click()`);
    await until(`${list}.textContent.includes("1 of 5 viewed")`);
    await scope("Uncommitted");
    await batch(1);
    await until(`${list}.textContent.includes("0 of 1 viewed")`);
    await openRow("net:h5.txt");
    await comment("On uncommitted");
    await batch(2);
    await scope("This thread");
    await batch(2);
    await until(`${list}.textContent.includes("1 of 5 viewed")`);

    // The first turn's chip has no saved lines left. It explains, and never shows current ones.
    await page.clickText("History B");
    await page.clickText("History A");
    await until(`[...document.querySelectorAll(".edit-chip")].filter(b => b.textContent.includes("h5.txt")).length === 2`);
    await page.sleep(400);
    const bodies = await page.evaluate("window.stats.bodies");
    await page.evaluate(`[...document.querySelectorAll(".edit-chip")].find(b => b.textContent.includes("h1.txt")).click()`);
    await until(`${list}?.dataset.scope === "expired" && ${list}.textContent.includes("not saved")`);
    assert.equal(await page.evaluate("document.querySelectorAll('[data-net-list] [data-review-file]').length"), 0);
    assert.equal(await page.evaluate("window.stats.bodies"), bodies);
    // The second turn's chip opens exactly its own comparison.
    await page.evaluate(`[...document.querySelectorAll(".edit-chip")].findLast(b => b.textContent.includes("h5.txt")).click()`);
    await until(`${list}?.dataset.scope === "last" && Boolean(${list}.querySelector('[data-review-file="turn:h5.txt"] [data-hunk]'))`);

    // Reversed threads: B's answer is late while the reader is back on A.
    await page.evaluate('window.hold = "B"');
    await page.clickText("History B");
    await until("window.stats.events.some(e => e.checkout === 'B' && e.held)");
    assert.equal(await page.evaluate("Boolean(document.querySelector('[data-review-badge]'))"), false);
    await page.clickText("History A");
    await until(`document.querySelector("[data-review-badge]")?.dataset.scope === "last"`);
    await page.evaluate("window.release()");
    await page.sleep(160);
    if (!(await page.evaluate(`Boolean(${list})`))) await page.press("Meta+Shift+d");
    await until(`${list}?.dataset.scope === "last"`);

    // Revert everything the thread did in a later commit.
    git("checkout", "-q", base, "--", ".");
    git("rm", "-qf", "--cached", "h1.txt", "h2.txt", "h3.txt", "h4.txt", "h5.txt");
    for (const n of [1, 2, 3, 4, 5]) fs.rmSync(path.join(cwd, `h${n}.txt`));
    git("commit", "-qm", "revert the thread");
    assert.deepEqual(thread(), { files: 0, add: 0, del: 0 });
    await scope("This thread");
    await reload();
    await agrees("This thread", thread(), 0);
    await until(`${list}.textContent.includes("No changes")`);

    // Someone else's commit under the branch is not this thread's work: hold, then start fresh.
    git("reset", "-q", "--hard", git("commit-tree", "HEAD^{tree}", "-p", base, "-m", "upstream"));
    await reload();
    await until(`${list}.dataset.state === "held" && ${list}.textContent.includes("Base changed")`);
    assert.ok(await page.evaluate(`!document.querySelector("[data-review-badge]").innerText.includes("+0") && !${list}.innerText.includes("No changes")`));
    const press = text => page.evaluate(`[...${list}.querySelectorAll("button")].find(b => b.textContent === ${JSON.stringify(text)}).click()`);
    await press("Preview");
    await until("window.stats.previews > 0");
    await press("Back to last trusted");
    await press("Start fresh");
    await until(`${list}.dataset.state === "ready"`);

    // Fast-forward before the first edit. The open review must follow saves and
    // the commit without a reload or counting the incoming lines as ours.
    const incoming = git("commit-tree", base + "^{tree}", "-p", "HEAD", "-m", "sync");
    git("update-ref", "refs/remotes/origin/main", incoming);
    git("merge", "--ff-only", "origin/main");
    fs.writeFileSync(path.join(cwd, "local.txt"), "one\n");
    await agrees("This thread", { files: 1, add: 1, del: 0 }, 1);
    fs.appendFileSync(path.join(cwd, "local.txt"), "two\n");
    await agrees("This thread", { files: 1, add: 2, del: 0 }, 1);
    git("add", "local.txt");
    git("commit", "-qm", "local");
    await agrees("This thread", { files: 1, add: 2, del: 0 }, 0);

    // Hit the panel's own button where the pointer actually lands. In overlay
    // mode the toolbar toggle is entirely behind Changes.
    for (const width of [1440, 1050]) {
      await page.setViewport({ width, height: 900, mobile: false, scale: 1 });
      await until(`${list}?.dataset.scope === "thread"`);
      const [x, y] = await page.evaluate(`(() => {
        const r = document.querySelector('[aria-label="Close inspector"]').getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      })()`);
      await page.mouseDown(x, y);
      await page.mouseUp(x, y);
      await until(`!document.querySelector('[data-craft="inspector"]') && document.querySelector('[data-review-thread]').dataset.reviewThread === "${id("A")}"`);
      if (width === 1440) await page.click(badge);
    }

    await page.sleep(120);
    const stats = await page.evaluate("window.stats");
    console.log(JSON.stringify({ name: "history", ...stats, events: stats.events.length }));
    assert.deepEqual(stats.errors, []);
    assert.equal(stats.folded, 0);
    for (const s of ["thread", "uncommitted", "last", "branch"]) assert.ok(stats.scopes[s] > 10, s);
    const old = stats.events.find(e => e.held);
    assert.ok(stats.events.some(e => e.checkout === old.checkout && e.start > old.start && e.delivered < old.delivered), "reversed");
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
  const only = process.argv[2];
  for (const name of ["commit", "switch", "cancel", "newline", "mixed"]) if (!only || only === name) await run(browser, name, path.join(scratch, name));
  if (!only || only === "history") await history(browser, path.join(scratch, "history"));
  if (!only || only === "live") await liveReview(browser, path.join(scratch, "live"), { observe, helpers, truth });
} finally {
  await browser?.shutdown();
  browser?.close();
  chrome?.kill("SIGKILL");
  await fs.promises.rm(scratch, { recursive: true, force: true, maxRetries: 5 });
}
