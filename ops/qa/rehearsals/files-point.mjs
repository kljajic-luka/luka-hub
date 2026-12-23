#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
/**
 * One real message with two points on a picture, per engine (ADR 0082 slice 08), on a scratch hub.
 *
 *   node ops/qa/rehearsals/files-point.mjs --dry                      a stand-in engine, spends nothing
 *   node ops/qa/rehearsals/files-point.mjs claude codex antigravity   one small Ask turn on each
 *
 * Ask Luka before a run without `--dry`: it uses his subscriptions, through their own unmodified
 * CLIs and sign-ins (Claude in ~/.claude-personal, Codex on ChatGPT, Antigravity on the Google
 * account that is active in his hub, whose folder is linked for the turn). It reads no token.
 * The fake Claude makes the files first, so the only real turns are the ones with the points.
 * It prints what the engine was told and what it answered. Read the answers: point 1 is on the pale
 * yellow sun, point 2 on the dark bar at the top. The scratch folder is deleted at the end.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bootHub, ensureBuild, ROOT } from "../hub.mjs";

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const engines = dry ? ["claude"] : args.filter((a) => !a.startsWith("--"));
assert.ok(engines.length > 0 && engines.every((e) => ["claude", "codex", "antigravity"].includes(e)), "name the engines (claude, codex, antigravity), or pass --dry");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-point-"));
const claudeDir = path.join(os.homedir(), ".claude-personal");
const state = path.join(scratch, ".hub");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = randomBytes(24).toString("hex");
let base = "";
const api = async (url, body) => {
  const res = await fetch(`${base}${url}`, { headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  assert.ok(res.ok, `${url} ${res.status} ${text.slice(0, 300)}`);
  return text;
};
const get = async (url, body) => JSON.parse(await api(url, body));
let hub = null;

try {
  ensureBuild(scratch);
  process.env.HUB_FILES_IN_REPLY = "on";
  const fake = await bootHub(scratch, { claudeFake: true, realImages: true });
  base = fake.base;
  const { workspaceId } = (await get("/api/threads")).threads.find((t) => t.title === "Onboarding copy for the first lesson");
  const made = [];
  for (const engine of engines) {
    const { thread } = await get("/api/threads", { workspaceId, title: `Points for ${engine}`, activeAgent: "claude", mode: "ask" });
    await api("/api/chat/stream", { agent: "claude", explicitTarget: true, prompt: "qa-files-touch", threadId: thread.id, workspaceId, mode: "ask" });
    const { outputs } = await get(`/api/outputs?threadId=${thread.id}`);
    made.push({ engine, threadId: thread.id, file: outputs.find((o) => o.filename === "lagoon.png") });
  }

  if (!dry) {
    // The same data again, now with the real engines.
    fake.child.kill("SIGTERM");
    await sleep(1500);
    if (engines.includes("antigravity")) {
      const live = path.join(mainCheckout(), ".hub");
      const { active } = JSON.parse(fs.readFileSync(path.join(live, "agy-accounts.json"), "utf8"));
      fs.writeFileSync(path.join(state, "agy-accounts.json"), JSON.stringify({ active, emails: {} }));
      fs.symlinkSync(path.join(live, "agy-accounts"), path.join(state, "agy-accounts"));
    }
    const port = 41_000 + Math.floor(Math.random() * 2000);
    const log = fs.openSync(path.join(scratch, "real.log"), "a");
    const off = Object.fromEntries(["BRAIN_REFRESH", "BRAIN_CAPTURE", "RETRO", "THREAD_NAMES", "SELF_UPDATE", "AUTO_UPDATE", "AUTO_RUNS", "COMPANY_RUNS", "COMPANY_SWEEPS"].map((name) => [`HUB_${name}`, "off"]));
    hub = spawn(process.execPath, [path.join(ROOT, "apps/server/dist/index.js")], {
      cwd: scratch, stdio: ["ignore", log, log],
      // No webhook, token or API key from this shell reaches it.
      env: {
        ...off, PATH: process.env.PATH, HOME: os.homedir(), USER: os.userInfo().username, LOGNAME: os.userInfo().username, TMPDIR: os.tmpdir(),
        PORT: String(port), HOST: "127.0.0.1", HUB_TOKEN: token, HUB_DIR: scratch, HUB_DB_PATH: path.join(state, "hub.sqlite"),
        WEB_DIST_DIR: path.join(ROOT, "apps/web/dist"), BRAIN_DIR: path.join(scratch, "brain"), PROJECTS_ROOT: path.join(scratch, "projects"),
        CLAUDE_CONFIG_DIR: claudeDir, WHISPER_SERVER_BIN: "/usr/bin/false", LOCAL_MODEL_PATH: path.join(scratch, "none.gguf"),
        HUB_VOICE: "false", HUB_MORNING_BRIEF: "false", HUB_WATCH_REPOS: "-", HUB_FILES_IN_REPLY: "on", HUB_ATTACHMENTS_TEST_ONLY: "on",
        PERSONAL_GIT_NAME: "QA Kit", PERSONAL_GIT_EMAIL: "qa@example.invalid"
      }
    });
    base = `http://127.0.0.1:${port}`;
    for (let i = 0; !(await fetch(`${base}/api/health`).then((r) => r.ok, () => false)); i += 1) {
      assert.ok(hub.exitCode === null && i < 150, "the scratch hub did not come up");
      await sleep(200);
    }
  } else hub = fake.child;

  for (const { engine, threadId, file } of made) {
    const pin = (n, x, y, note) => ({ kind: "pin", n, id: file.id, version: file.version ?? 1, title: "Lagoon", x, y, note });
    const prompt = "In one line per point: which file is it, and what is drawn exactly there (shape and colour)? Then say which of the two you would make warmer, following my notes. Change nothing.";
    await api("/api/chat/stream", { agent: engine, explicitTarget: true, prompt, threadId, workspaceId, mode: "ask", fileMarks: [pin(1, 74, 35, "make this one warmer"), pin(2, 28, 22.5, "keep this as it is")] });
    const { messages } = await get(`/api/threads/${threadId}`);
    const [sent, reply] = [messages.findLast((m) => m.role === "user"), messages.findLast((m) => m.role === "assistant")];
    assert.equal(sent.content, prompt, "his words stay as he wrote them");
    assert.equal(sent.metadata.fileMarks.marks.length, 2);
    console.log(`\n=== ${engine} was told (as the thread keeps it, a picture engine gets the crops as pictures)\n${sent.metadata.fileMarks.text}\n\n=== ${engine} answered\n${reply.content}`);
  }
} finally {
  hub?.kill("SIGTERM");
  await sleep(1500);
  if (hub && hub.exitCode === null) hub.kill("SIGKILL");
  // The link goes first: what it points to is his.
  fs.rmSync(path.join(state, "agy-accounts"), { force: true });
  fs.rmSync(scratch, { recursive: true, force: true });
  // The Claude CLI keeps a session folder per working folder: drop the ones of this scratch hub.
  const projects = path.join(claudeDir, "projects");
  for (const name of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    if (name.includes(path.basename(scratch))) fs.rmSync(path.join(projects, name), { recursive: true, force: true });
  }
}
process.exit(0);

/** The main checkout, where the live hub keeps its account folders. */
function mainCheckout() {
  const gitFile = path.join(ROOT, ".git");
  if (fs.statSync(gitFile).isDirectory()) return ROOT;
  return path.resolve(fs.readFileSync(gitFile, "utf8").replace("gitdir:", "").trim(), "..", "..", "..");
}
