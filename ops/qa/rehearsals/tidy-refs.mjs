#!/usr/bin/env node
/* global console, fetch, performance, process, TextDecoder, setTimeout */
/**
 * Do Tidy up's references point at the right files (ADR 0061, slice 3)? A scratch hub with two
 * workspaces, a clone of this repository and a clone of Rhythm, each with one made-up "reading
 * edge" record planted in its own shape. Every case in `tidy-refs.cases.json` (made-up
 * prompts) is tidied for real and its final references are compared with the expected files.
 *
 *   node ops/qa/rehearsals/tidy-refs.mjs [--rhythm ~/projects/MaliRitam] [--only id,id] [--runs 1] [--unplanted]
 *
 * `--unplanted` leaves the made-up records out: neither repository has a reading edge record,
 * so the two cases about it must then pick nothing.
 *
 * The clean call is real: Claude Sonnet at low effort on the personal login in
 * ~/.claude-personal, about 3,500 input tokens a case. Build first. Both sources are only read:
 * the clones live in a temp folder that is deleted at the end. The live hub is never touched.
 * Exit code 1: more than 1 in 5 references wrong, or median first words over 1.5 s.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

import { ROOT } from "../hub.mjs";
import { confirmPersonalClaude } from "./personal-claude.mjs";

const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const only = option("--only", "") ? new Set(option("--only", "").split(",")) : null;
const runs = Math.max(1, Number.parseInt(option("--runs", "1"), 10) || 1);
const unplanted = argv.includes("--unplanted");
const rhythm = path.resolve(option("--rhythm", path.join(os.homedir(), "projects", "MaliRitam")));
const CLAUDE_CONFIG_DIR = path.join(os.homedir(), ".claude-personal");
const SCR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "luka-hub-refs-")));
const { plant, cases } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "tidy-refs.cases.json"), "utf8"));

const HUB = path.join(SCR, "hub");
fs.mkdirSync(path.join(HUB, ".hub"), { recursive: true });
fs.mkdirSync(path.join(SCR, "brain"), { recursive: true });
assert.ok(!HUB.startsWith(ROOT), "the scratch hub is outside this checkout");

const clones = {};
for (const [name, source] of [["hub", ROOT], ["rhythm", rhythm]]) {
  const dir = path.join(SCR, "projects", name);
  execFileSync("git", ["clone", "-q", "--no-hardlinks", source, dir], { stdio: "pipe" });
  if (!unplanted) {
    const { file, text } = plant[name];
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.appendFileSync(path.join(dir, file), text);
    execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "pipe" });
  }
  clones[name] = dir;
}

const port = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => {
    const { port: p } = srv.address();
    srv.close(() => resolve(p));
  });
});
const base = `http://127.0.0.1:${port}`;
const hubLog = path.join(SCR, "hub.log");
const logFd = fs.openSync(hubLog, "a");
const hub = spawn(process.execPath, [path.join(ROOT, "apps/server/dist/index.js")], {
  cwd: HUB,
  stdio: ["ignore", logFd, logFd],
  env: {
    PATH: process.env.PATH,
    HOME: os.homedir(),
    USER: os.userInfo().username,
    LOGNAME: os.userInfo().username,
    TMPDIR: os.tmpdir(),
    PORT: String(port),
    HOST: "127.0.0.1",
    HUB_DIR: HUB,
    HUB_DB_PATH: path.join(HUB, ".hub", "hub.sqlite"),
    BRAIN_DIR: path.join(SCR, "brain"),
    PROJECTS_ROOT: path.join(SCR, "projects"),
    CLAUDE_CONFIG_DIR,
    AGY_BIN: "/usr/bin/false",
    WHISPER_SERVER_BIN: "/usr/bin/false",
    LOCAL_MODEL_PATH: path.join(SCR, "no-model.gguf"),
    HUB_BRAIN_REFRESH: "off",
    HUB_BRAIN_CAPTURE: "off",
    HUB_VOICE: "false",
    HUB_RETRO: "off",
    HUB_THREAD_NAMES: "off",
    HUB_MORNING_BRIEF: "false",
    HUB_SELF_UPDATE: "off",
    HUB_AUTO_UPDATE: "off",
    HUB_AUTO_RUNS: "off",
    HUB_COMPANY_RUNS: "off",
    HUB_COMPANY_SWEEPS: "off",
    HUB_WATCH_REPOS: "-",
    PERSONAL_GIT_NAME: "QA Kit",
    PERSONAL_GIT_EMAIL: "qa@example.invalid"
  }
});
process.on("exit", () => {
  hub.kill("SIGKILL");
  fs.rmSync(SCR, { recursive: true, force: true });
  // The Claude CLI keeps a session folder per working folder: drop the ones of this scratch hub.
  const projects = path.join(CLAUDE_CONFIG_DIR, "projects");
  for (const name of fs.existsSync(projects) ? fs.readdirSync(projects) : []) {
    if (name.includes(path.basename(SCR))) fs.rmSync(path.join(projects, name), { recursive: true, force: true });
  }
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(130));

const deadline = Date.now() + 40_000;
for (;;) {
  if (hub.exitCode !== null) throw new Error(`the scratch hub exited: ${fs.readFileSync(hubLog, "utf8").slice(-1500)}`);
  if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
  if (Date.now() > deadline) throw new Error("the scratch hub did not come up");
  await new Promise((r) => setTimeout(r, 200));
}
console.log(`personal Claude account on the scratch hub: ${await confirmPersonalClaude(base, CLAUDE_CONFIG_DIR)}`);

const post = (pathname, body) => fetch(`${base}${pathname}`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) });
const workspaces = {};
for (const [name, dir] of Object.entries(clones)) {
  const res = await post("/api/workspaces", { path: dir });
  const body = await res.json();
  assert.ok(body.workspace?.id, `workspace ${name}: ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  workspaces[name] = body.workspace.id;
}

async function tidy(text, workspaceId) {
  const started = performance.now();
  const res = await post("/api/prompt/tidy/stream", { text, workspaceId });
  assert.ok(res.ok && res.body, `the hub answered ${res.status}`);
  const run = { firstMs: null, refs: { refs: [], choices: [], superseded: [] }, status: null, error: null };
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let at;
    while ((at = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const raw = /^data: (.+)$/m.exec(block)?.[1];
      if (!event || !raw) continue;
      const data = JSON.parse(raw);
      if (event === "delta" && run.firstMs === null) run.firstMs = performance.now() - started;
      else if (event === "refs") run.refs = data;
      else if (event === "done") Object.assign(run, { status: data.status, error: data.error ?? null });
    }
  }
  return run;
}

const planted = Object.values(plant).map((p) => p.expect);
const chosen = cases.filter((c) => !only || only.has(c.id)).map((c) => (unplanted ? { ...c, expect: c.expect.filter((p) => !planted.includes(p)) } : c));
const rows = [];
for (let run = 0; run < runs; run++) {
  for (const c of chosen) {
    const got = await tidy(c.text, workspaces[c.repo]);
    const refs = got.refs.refs.map((r) => r.path);
    const replaced = got.refs.superseded.map((r) => r.path);
    const offered = got.refs.choices.flatMap((ch) => ch.options.map((o) => o.path));
    const wrong = [...refs.filter((p) => !c.expect.includes(p)), ...replaced.filter((p) => !(c.superseded ?? []).includes(p))];
    const missed = [...c.expect.filter((p) => !refs.includes(p) && !offered.includes(p)), ...(c.superseded ?? []).filter((p) => !replaced.includes(p))];
    const row = { id: c.id, status: got.status, firstMs: Math.round(got.firstMs ?? -1), picked: refs.length + replaced.length, wrong: wrong.length, asked: got.refs.choices.length, pass: got.status === "done" && !wrong.length && !missed.length };
    rows.push(row);
    console.log(`${row.pass ? "ok  " : "FAIL"} ${c.id} ${row.firstMs} ms${got.error ? ` (${got.error})` : ""}`);
    if (!row.pass || row.asked) console.log(`     refs=${JSON.stringify(refs)} superseded=${JSON.stringify(replaced)} offered=${JSON.stringify(offered)}`);
  }
}

const times = rows.map((r) => r.firstMs).filter((ms) => ms >= 0).sort((a, b) => a - b);
const median = times.length ? (times.length % 2 ? times[times.length >> 1] : (times[times.length / 2 - 1] + times[times.length / 2]) / 2) : null;
const picked = rows.reduce((n, r) => n + r.picked, 0);
const wrong = rows.reduce((n, r) => n + r.wrong, 0);
console.log(
  JSON.stringify({
    cases: rows.length,
    resolved: rows.filter((r) => r.pass).length,
    picked,
    wrong,
    wrongShare: picked ? Math.round((wrong / picked) * 100) / 100 : 0,
    askedWhichOne: rows.reduce((n, r) => n + r.asked, 0),
    firstWordMs: { median, min: times[0], max: times.at(-1) }
  })
);
process.exit(wrong * 5 > picked || median === null || median > 1500 ? 1 : 0);
