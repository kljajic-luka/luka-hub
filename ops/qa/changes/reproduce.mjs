/* global console, window, URL, performance, TextEncoder */
// Characterization only. Replace the mismatch assertions at cutover (ADR 0058).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
  window.events = [];
  window.fetch = async (...args) => {
    const url = new URL(args[0].url ?? args[0], window.location.href);
    const checkout = ids[url.searchParams.get("threadId")];
    if (!checkout || !/^\/api\/git\/(status|diff)$/.test(url.pathname)) return original(...args);
    const kind = url.pathname.endsWith("status") ? "status" : url.searchParams.has("staged") ? "index" : "disk";
    const start = Math.round(performance.now());
    const response = await original(...args);
    const data = await response.clone().json();
    if (!response.ok || !data.worktreePath?.endsWith("/" + data.threadId) || ids[data.threadId] !== checkout) {
      throw new Error("Wrong checkout or failed response");
    }
    const event = { checkout, kind, start, received: Math.round(performance.now()), files: data.files.length,
      counts: kind === "status" ? [data.totalAdditions, data.totalDeletions] : undefined,
      bytes: kind === "status" ? undefined : new TextEncoder().encode(data.diff).length };
    window.events.push(event);
    if (checkout === "B" && kind === "status" && window.hold) await window.hold;
    event.delivered = Math.round(performance.now());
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
    if (name === "newline") fs.writeFileSync(path.join(dirs.A, "new.txt"), "line\n".repeat(15));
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
    await until('window.events.some(e => e.checkout === "A" && e.kind === "status" && e.delivered)');
    if (name === "commit") {
      git("commit", "-qam", "test: settle");
      assert.notEqual(head(), before);
      assert.equal(git("status", "--porcelain"), "");
      // Confirm the cache still answers dirty after the external commit.
      await page.evaluate(`fetch("/api/git/status?workspaceId=qa-rhythm&threadId=${Object.keys(ids)[0]}").then(r=>r.ok)`);
    }
    if (name === "switch") {
      await page.evaluate("window.hold = new Promise(r => window.release = r); true");
      await page.clickText(titles.B);
      await until('window.events.some(e => e.checkout === "B" && !e.delivered)');
    }
    await page.click(badge);
    await until(`!!document.querySelector('[data-craft="viewed-count"]')?.textContent`);
    const frame = await page.evaluate(`(() => {
      const r = document.querySelector('[data-craft="changes-review"]');
      const rows = [...r.querySelectorAll('[data-review-file]')];
      return { at: Math.round(performance.now()), badge: document.querySelector('${badge}')?.title,
        scope: r.querySelector('[aria-selected=true]').textContent, header: r.querySelector('[data-craft="viewed-count"]').textContent,
        rows: rows.map(el => [el.dataset.reviewFile.split(':')[0], ...[...el.querySelectorAll(':scope > div:first-child .tabular-nums span')].map(s=>s.textContent)]) };
    })()`);
    if (name === "switch") {
      await page.evaluate("window.release()");
      await until(`!document.querySelector('${badge}')`);
    }
    const events = await page.evaluate("window.events");
    const first = events.find(e => e.checkout === "A" && e.kind === "status");
    const ageAtFrameMs = [frame.at - first.received, frame.at - first.start];
    console.log(JSON.stringify({ name, before, after: head(), sibling, ageAtFrameMs, events, frame }));
    assert.equal(frame.scope, "All");
    const status = events.filter(e => e.kind === "status" && e.checkout === "A");
    const patches = events.filter(e => e.kind !== "status" && e.checkout === (name === "switch" ? "B" : "A"));
    assert.ok(["disk", "index"].every(k => patches.some(p => p.kind === k && p.delivered <= frame.at)));
    if (name === "commit" || name === "switch") {
      assert.equal(frame.badge, "Review 1 changed file (+1 −0)");
      assert.equal(frame.header, "No changes");
      assert.deepEqual(frame.rows, []);
      assert.ok(patches.every(p => p.bytes === 0));
      if (name === "commit") {
        assert.ok(status.length >= 2 && status.at(-1).files === 1);
        assert.ok(patches.every(p => p.files === 1 && p.received - status[0].start < 3000));
      } else assert.ok(events.some(e => e.checkout === "B" && e.kind === "status" && e.files === 0 && e.delivered >= frame.at));
    } else if (name === "cancel") {
      assert.equal(frame.badge, "Review 1 changed file (+2 −2)");
      assert.deepEqual(frame.rows, [["staged", "+1", "−1"], ["work", "+1", "−1"]]);
    } else {
      assert.equal(frame.badge, "Review 1 changed file (+15 −0)");
      assert.deepEqual(frame.rows, [["work", "+16", "−0"]]);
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
  for (const name of ["commit", "switch", "cancel", "newline"]) await run(browser, name, path.join(scratch, name));
} finally {
  await browser?.shutdown();
  browser?.close();
  chrome?.kill("SIGKILL");
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
