#!/usr/bin/env node
/* global Buffer, console, document, fetch, getComputedStyle, NodeFilter, URL, window */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { RepoHubStore } from "@luka-ai-hub/core";
import { connect, findChrome, launchChrome } from "./cdp.mjs";
import { qaUi, uiInitScript } from "./ui.mjs";

process.removeAllListeners("warning");

/**
 * Replays recorded `apps/server/test/fixtures/research/` files through the built server
 * and web UI, capturing 1440px and 390px (light + dark) screenshots for every Deep Research
 * card state (`sent`, `plan_started`, `researching`, `ready`, `failed`) with zero network
 * or webhook calls (ADR 0044 slice 2).
 */

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const FIXTURES = path.join(ROOT, "apps/server/test/fixtures/research");
const fixture = (name) => fs.readFileSync(path.join(FIXTURES, name));
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "QA Kit",
  GIT_AUTHOR_EMAIL: "qa@example.invalid",
  GIT_COMMITTER_NAME: "QA Kit",
  GIT_COMMITTER_EMAIL: "qa@example.invalid"
};

function parseOutDir(argv) {
  const idx = argv.indexOf("--out");
  return idx >= 0 && argv[idx + 1] ? path.resolve(argv[idx + 1]) : path.resolve("qa-research-shots");
}

class InMemoryDrop {
  constructor() {
    this.files = new Map();
    this.fetch = async (url, init) => {
      const method = init?.method ?? "GET";
      const { pathname } = new URL(url);
      const prefix = "/repos/kljajic-luka/hub-drop/contents/";
      if (!pathname.startsWith(prefix)) {
        return { status: 404, headers: { get: () => null }, json: async () => ({ message: "Not Found" }), text: async () => "" };
      }
      const rel = decodeURIComponent(pathname.slice(prefix.length));
      if (method === "PUT") {
        const body = JSON.parse(init?.body ?? "{}");
        this.files.set(rel, Buffer.from(body.content, "base64"));
        return { status: 201, headers: { get: () => null }, json: async () => ({}), text: async () => "{}" };
      }
      const exact = this.files.get(rel);
      if (exact) {
        return {
          status: 200,
          headers: { get: () => null },
          json: async () => ({ type: "file", name: path.basename(rel), path: rel, encoding: "base64", content: exact.toString("base64") }),
          text: async () => ""
        };
      }
      const dirPrefix = rel.endsWith("/") ? rel : `${rel}/`;
      const entries = [...this.files.keys()]
        .filter((k) => k.startsWith(dirPrefix) && !k.slice(dirPrefix.length).includes("/"))
        .map((k) => ({ name: path.basename(k), path: k, type: "file" }));
      if (entries.length > 0) {
        return { status: 200, headers: { get: () => null }, json: async () => entries, text: async () => "" };
      }
      return { status: 404, headers: { get: () => null }, json: async () => ({ message: "Not Found" }), text: async () => "" };
    };
  }

  seed(runId, name, fixtureName = name, overrideText = null) {
    const buf = overrideText !== null ? Buffer.from(overrideText, "utf8") : fixture(fixtureName);
    const finalBuf = name === "status.json" ? Buffer.from(buf.toString("utf8").replace("{{id}}", runId), "utf8") : buf;
    this.files.set(`research/${runId}/${name}`, finalBuf);
  }
}

function createScriptedAdapter() {
  let turn = 0;
  return {
    id: "claude",
    displayName: "Claude Code",
    capabilities: ["code", "chat"],
    mode: "mock",
    stub: false,
    async available() {
      return true;
    },
    async send(req) {
      return { agent: "claude", text: `ok:${req.prompt}` };
    },
    async *stream() {
      turn += 1;
      const text = turn === 1
        ? [
            "Sending your Deep Research prompt now.",
            "",
            "````hub-research",
            '{ "title": "Premium motion feel: what makes a hybrid app feel native in 2026", "area": "ux", "topic": "premium-motion-feel", "depth": "max", "parent": null }',
            "---",
            "Research what makes scrolling and springs in a hybrid app feel native on iOS in 2026.",
            "````"
          ].join("\n")
        : [
            "Summary of key findings:",
            "- Native scroll containers preserve iOS rubber-band momentum.",
            "- Platform-tuned springs carry gesture velocity cleanly.",
            "",
            "```hub-questions",
            JSON.stringify([
              {
                id: "P01",
                question: "[P01] Use the native scroll container for long lists?",
                multiSelect: false,
                options: [
                  { label: "Adopt", reason: "Matches iOS rubber-band momentum natively", recommended: true },
                  { label: "Park (Reopen when: virtualization changes)", reason: "Reopen when: virtualization changes" },
                  { label: "Reject", reason: "Already handled" }
                ]
              }
            ]),
            "```"
          ].join("\n");
      yield { type: "start", agent: "claude" };
      yield { type: "message", agent: "claude", text };
      yield { type: "done", agent: "claude", text };
    },
    async handoff(from, payload) {
      return { agent: "claude", text: `handoff(${from}):${payload.output}` };
    }
  };
}

function createFakePrRunner(bareDir) {
  let prNum = 0;
  const prs = [];
  return async (bin, args, cwd) => {
    if (bin === "git") {
      const effectiveArgs =
        args[0] === "push"
          ? ["-c", "core.hooksPath=/dev/null", ...args.map((a) => (a === "origin" ? bareDir : a))]
          : args[0] === "fetch"
            ? args.map((a) => (a === "origin" ? bareDir : a))
            : args;
      try {
        const stdout = execFileSync("git", effectiveArgs, { cwd, env: { ...process.env, ...GIT_IDENTITY }, stdio: "pipe" }).toString("utf8");
        return { stdout, stderr: "", exitCode: 0 };
      } catch (err) {
        return { stdout: "", stderr: String(err), exitCode: 1 };
      }
    }
    if (bin === "gh") {
      if (args[0] === "api") return { stdout: "kljajic-luka\n", stderr: "", exitCode: 0 };
      if (args[0] === "pr" && args[1] === "create") {
        prNum += 1;
        const head = args[args.indexOf("--head") + 1] ?? "docs/research-ux-premium-motion-feel";
        prs.push({ number: prNum, head, merged: false });
        return { stdout: `https://github.com/kljajic-luka/test-repo/pull/${prNum}\n`, stderr: "", exitCode: 0 };
      }
      if (args[0] === "pr" && args[1] === "view") {
        const target = args[2];
        const found = prs.find((p) => String(p.number) === target || p.head === target);
        if (!found) return { stdout: "", stderr: "no pull requests found", exitCode: 1 };
        return {
          stdout: JSON.stringify({
            number: found.number,
            url: `https://github.com/kljajic-luka/test-repo/pull/${found.number}`,
            title: "docs(research): Premium motion feel",
            state: found.merged ? "MERGED" : "OPEN",
            isDraft: false,
            mergeable: "MERGEABLE",
            headRefName: found.head,
            baseRefName: "main",
            statusCheckRollup: [{ name: "verify", status: "COMPLETED", conclusion: "SUCCESS" }]
          }),
          stderr: "",
          exitCode: 0
        };
      }
      if (args[0] === "pr" && args[1] === "merge") {
        const num = Number(args[2]);
        const found = prs.find((p) => p.number === num);
        if (found) found.merged = true;
        return { stdout: "", stderr: "", exitCode: 0 };
      }
    }
    return { stdout: "", stderr: "unsupported", exitCode: 1 };
  };
}

function auditPageDOM() {
  const scrollWidth = document.documentElement.scrollWidth;
  const innerWidth = window.innerWidth;
  const overflow = scrollWidth > innerWidth + 1 ? { scrollWidth, innerWidth, delta: scrollWidth - innerWidth } : null;

  const parseColor = (str) => {
    if (!str || str === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    const srgb = str.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/i);
    if (srgb) {
      const aRaw = srgb[4];
      const a = aRaw ? (aRaw.endsWith("%") ? parseFloat(aRaw) / 100 : parseFloat(aRaw)) : 1;
      return { r: parseFloat(srgb[1]) * 255, g: parseFloat(srgb[2]) * 255, b: parseFloat(srgb[3]) * 255, a };
    }
    const rgb = str.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
    if (rgb) {
      const aRaw = rgb[4];
      const a = aRaw ? (aRaw.endsWith("%") ? parseFloat(aRaw) / 100 : parseFloat(aRaw)) : 1;
      return { r: parseFloat(rgb[1]), g: parseFloat(rgb[2]), b: parseFloat(rgb[3]), a };
    }
    return null;
  };
  const blendOver = (fg, bg) => {
    const a = Math.max(0, Math.min(1, fg.a));
    return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
  };
  const luminance = ({ r, g, b }) => {
    const ch = [r, g, b].map((v) => {
      const c = Math.max(0, Math.min(255, v)) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const contrastRatio = (c1, c2) => {
    const l1 = luminance(c1);
    const l2 = luminance(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const baseFallback =
    document.documentElement.getAttribute("data-theme") === "light"
      ? { r: 247, g: 247, b: 250, a: 1 }
      : { r: 11, g: 11, b: 13, a: 1 };

  const contrastIssues = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const text = (node.nodeValue ?? "").trim();
    if (!text || !/[A-Za-z0-9]/.test(text)) continue;
    const el = node.parentElement;
    if (!el) continue;
    if (el.closest('[aria-hidden="true"], [hidden], [disabled], [aria-disabled="true"], .sr-only')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;

    let hidden = false;
    let opacityProduct = 1;
    const chain = [];
    for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const st = getComputedStyle(cur);
      if (st.display === "none" || st.visibility === "hidden") {
        hidden = true;
        break;
      }
      const op = parseFloat(st.opacity);
      if (!Number.isNaN(op)) {
        if (op < 0.05) {
          hidden = true;
          break;
        }
        opacityProduct *= op;
      }
      const cr = cur.getBoundingClientRect();
      if (st.overflow === "hidden" && (cr.width <= 2 || cr.height <= 2)) {
        hidden = true;
        break;
      }
      chain.push({ st });
    }
    if (hidden) continue;

    const elStyle = chain[0].st;
    const fgRaw = parseColor(elStyle.color);
    if (!fgRaw) continue;
    let bg = baseFallback;
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const layer = parseColor(chain[i].st.backgroundColor);
      if (layer && layer.a > 0) bg = blendOver(layer, bg);
    }
    const fg = blendOver({ ...fgRaw, a: fgRaw.a * opacityProduct }, bg);
    const ratio = contrastRatio(fg, bg);
    const fontSize = parseFloat(elStyle.fontSize) || 14;
    const fontWeight = parseInt(elStyle.fontWeight, 10) || 400;
    const required = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700) ? 3.0 : 4.5;
    if (ratio < required - 0.05) {
      const key = `${text.slice(0, 32)}|${el.tagName}|${Math.round(ratio * 10)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      contrastIssues.push({
        text: text.slice(0, 50),
        ratio: Number(ratio.toFixed(2)),
        required,
        tag: el.tagName.toLowerCase(),
        fg: `rgb(${Math.round(fg.r)},${Math.round(fg.g)},${Math.round(fg.b)})`,
        bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`
      });
    }
  }
  return { overflow, contrastIssues };
}

async function waitFor(fn, ms = 6_000) {
  const until = Date.now() + ms;
  for (;;) {
    const val = fn();
    if (val) return val;
    if (Date.now() > until) throw new Error("Timed out");
    await delay(25);
  }
}

async function main() {
  const outDir = parseOutDir(process.argv.slice(2));
  fs.mkdirSync(outDir, { recursive: true });
  const chromeBin = findChrome();
  if (!chromeBin) throw new Error("Chrome not found");

  const { createAppServer } = await import(path.join(ROOT, "apps/server/dist/server.js"));
  const { AccountsService } = await import(path.join(ROOT, "apps/server/dist/accounts.js"));
  const { PersonalToolsMonitor } = await import(path.join(ROOT, "apps/server/dist/tools.js"));

  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), "luka-research-shots-"));
  const hubDir = path.join(scratch, "hub");
  const bareDir = path.join(scratch, "origin.git");
  const repoDir = path.join(scratch, "repo");
  await fsp.mkdir(hubDir, { recursive: true });
  await fsp.mkdir(bareDir, { recursive: true });
  const git = (cwd, args) =>
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      env: { ...process.env, ...GIT_IDENTITY },
      stdio: "pipe"
    });
  git(bareDir, ["init", "--bare", "-b", "main"]);
  git(scratch, ["clone", bareDir, repoDir]);
  fs.mkdirSync(path.join(repoDir, "docs/research"), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, "docs/research/README.md"),
    "# Research\n\n| Report | Date | Area | Depth | About |\n|---|---|---|---|---|\n\n| Area | What goes there |\n|---|---|\n| `ux` | UX |\n"
  );
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-m", "init"]);
  git(repoDir, ["push", "-u", "origin", "main"]);
  git(repoDir, ["remote", "set-url", "origin", "https://github.com/kljajic-luka/test-repo.git"]);
  git(repoDir, ["fetch", bareDir, "main:refs/remotes/origin/main"]);

  const store = new RepoHubStore(hubDir);
  await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });
  const stateDir = path.join(hubDir, ".hub");
  await fsp.mkdir(stateDir, { recursive: true });
  const accounts = new AccountsService({ stateDir, agyBin: "/usr/bin/false", claudeBin: "/usr/bin/false" });
  const drop = new InMemoryDrop();
  const { server, db, researchService } = createAppServer({
    adapters: [createScriptedAdapter()],
    contextStore: store,
    accounts,
    autoRun: { repoDir, stateDir, agyBin: "/usr/bin/false" },
    toolsMonitor: new PersonalToolsMonitor(async () => ({ code: 0, stdout: "", stderr: "" })),
    hubDir,
    brainDir: path.join(scratch, "brain"),
    projectsRoot: scratch,
    webDistDir: path.join(ROOT, "apps/web/dist"),
    grokDrop: { repo: "kljajic-luka/hub-drop", token: "github_pat_fake", replies: false, fetch: drop.fetch },
    research: {
      webhookUrl: "https://example.invalid/grok-gemini",
      fetch: async () => ({ ok: true, status: 202, statusText: "Accepted" }),
      buildBrief: async () => "",
      runPrCmd: createFakePrRunner(bareDir)
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  let chrome;
  let browser;
  const shots = [];
  const consoleErrors = [];
  const httpErrors = [];
  const overflowIssues = [];
  const contrastIssues = [];

  try {
    const ws = db.upsertWorkspace({ id: "ws-qa", name: "Rhythm", path: repoDir, kind: "repo" });
    const tMain = db.createThread({ workspaceId: ws.id, title: "Motion research", activeAgent: "claude" });
    const tFail = db.createThread({ workspaceId: ws.id, title: "Failed run recovery", activeAgent: "claude" });

    // Start primary run via real chat turn ("send it").
    await (await fetch(`${base}/api/chat/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: tMain.id, agent: "claude", prompt: "Looks good, send it (max)" })
    })).text();
    const run = await waitFor(() => db.researchRuns.listForThread(tMain.id)[0]);

    // Seed a second run for the `failed` state.
    const failedRun = await researchService.submit({
      block: {
        title: "Offline audio cache: best iOS strategy for 2026",
        area: "ux",
        topic: "offline-audio-cache",
        depth: "standard",
        parent: null,
        prompt: "Compare AVAssetDownloadURLSession and manual FileManager caching."
      },
      threadId: tFail.id,
      workspaceId: ws.id,
      messageId: null,
      sentBy: "claude"
    });
    drop.seed(failedRun.id, "status.json", "status-failed.json");
    await researchService.tick();

    const { wsUrl } = await launchChrome(chromeBin, path.join(scratch, "chrome"), { onSpawn: (c) => (chrome = c) });
    browser = await connect(wsUrl);

    const captureState = async (stateSlug, expectedState, threadId, verifyFn) => {
      for (const width of [1440, 390]) {
        for (const theme of ["light", "dark"]) {
          const mobile = width < 700;
          const file = `research-${stateSlug}-${width}-${theme}.png`;
          const page = await browser.page();
          try {
            await page.setViewport({ width, height: width >= 1024 ? 900 : 844, mobile, scale: mobile ? 2 : 1 });
            await page.setMedia({ theme, reducedMotion: true });
            await page.addInitScript(uiInitScript(qaUi()));
            await page.goto(`${base}/?thread=${encodeURIComponent(threadId)}`);
            await page.waitFor(`[data-research-state="${expectedState}"]`, 12_000);
            await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true");
            await page.sleep(250);
            await page.evaluate(`document.querySelector('[data-research-state="${expectedState}"]')?.scrollIntoView({ block: 'start' })`);
            if (verifyFn) await verifyFn(page);
            await page.sleep(150);
            await page.screenshot(path.join(outDir, file));
            const audit = await page.evaluate(`(${auditPageDOM.toString()})()`);
            if (audit?.overflow) overflowIssues.push({ file, width, theme, ...audit.overflow });
            for (const c of audit?.contrastIssues ?? []) contrastIssues.push({ file, width, theme, ...c });
            shots.push({ file, state: stateSlug, width, theme });
            console.log(`  captured ${file}`);
          } finally {
            for (const message of page.errors) consoleErrors.push({ file, message });
            for (const h of page.httpErrors) httpErrors.push({ file, ...h });
            await page.close();
          }
        }
      }
    };

    // 1. Sent
    await captureState("sent", "sent", tMain.id);

    // 2. Plan started (plan.md saved, note empty) + verify folded plan opens & closes cleanly
    drop.seed(run.id, "plan.md");
    drop.seed(
      run.id,
      "status.json",
      "status-researching.json",
      JSON.stringify({
        request_id: run.id,
        state: "researching",
        chat_url: "https://gemini.google.com/app/1a2b3c4d5e6f",
        note: "",
        updated_at: "2026-12-14T09:02:00Z"
      })
    );
    await researchService.tick();
    await captureState("plan-started", "plan_started", tMain.id, async (page) => {
      const btn = '[data-research-state="plan_started"] button[aria-expanded]';
      assert.equal(await page.evaluate(`document.querySelector('${btn}')?.getAttribute('aria-expanded')`), "false");
      await page.click(btn);
      assert.equal(await page.evaluate(`document.querySelector('${btn}')?.getAttribute('aria-expanded')`), "true");
      await page.click(btn);
      assert.equal(await page.evaluate(`document.querySelector('${btn}')?.getAttribute('aria-expanded')`), "false");
    });

    // 3. Researching (live progress note)
    drop.seed(run.id, "status.json", "status-researching.json");
    await researchService.tick();
    await captureState("researching", "researching", tMain.id);

    // 4. Report ready (OutputCard + decision cards + PR badge)
    drop.seed(run.id, "status.json", "status-done.json");
    drop.seed(run.id, "report.md");
    drop.seed(run.id, "sources.md");
    drop.seed(run.id, "assets/fig-01-frame-drops.png");
    await researchService.tick();
    await waitFor(() => {
      const r = researchService.get(run.id);
      return r && r.outputId && r.decisionMessageId && r.prStatus ? r : null;
    });
    await captureState("ready", "ready", tMain.id);

    // 5. Failed (Collect again + Copy prompt for the Gemini app)
    await captureState("failed", "failed", tFail.id);

    const summary = {
      ok:
        consoleErrors.length === 0 &&
        httpErrors.length === 0 &&
        overflowIssues.length === 0 &&
        contrastIssues.length === 0,
      shotsCount: shots.length,
      shots,
      consoleErrors,
      httpErrors,
      overflowIssues,
      contrastIssues
    };
    fs.writeFileSync(path.join(outDir, "research-shots.json"), `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`Summary: ${shots.length} shots, ok=${summary.ok}`);
    if (!summary.ok) {
      console.error(JSON.stringify(summary, null, 2));
      process.exitCode = 1;
    }
  } finally {
    researchService?.stop();
    if (browser) await browser.shutdown().catch(() => undefined);
    chrome?.kill("SIGKILL");
    await new Promise((r) => server.close(() => r()));
    db.close();
    await fsp.rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
