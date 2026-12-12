/* global console, performance, setTimeout */
// ADR 0058 slice 3. Boundary latency, storage growth, collection and recovery on a disposable
// checkout. CPU and memory come from /usr/bin/time around the same run. No paths are logged.
import assert from "node:assert/strict";
import { execFileSync, fork, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { ChangeHistory, ARCHIVE_RETENTION_MS } from "../../../apps/server/dist/changeHistory.js";
import { HubDatabase } from "../../../apps/server/dist/db.js";
import { Reviews } from "../../../apps/server/dist/uncommitted.js";

const MiB = 1024 ** 2;
const self = fileURLToPath(import.meta.url);
const RUNS = 30;
let later = 0;
const round = (n) => +n.toFixed(1);
/** One cold sample, then nearest-rank p50 and p95 of the warm ones. */
const quantiles = ([cold, ...warm]) => {
  warm.sort((a, b) => a - b);
  return { cold: round(cold), p50: round(warm[Math.ceil(warm.length * 0.5) - 1]), p95: round(warm[Math.ceil(warm.length * 0.95) - 1]), runs: warm.length };
};
const timed = async (list, work) => {
  const t = performance.now();
  const value = await work();
  list.push(performance.now() - t);
  return value;
};
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=QA", "-c", "user.email=qa@example.invalid", ...args], { cwd, encoding: "utf8" });
const seed = (root) => execFileSync("python3", ["-B", "-c", `
from benchmark import seed, content, Path
import sys
root = Path(sys.argv[1])
cwd = seed(root)
for i in range(31):
    (root / str(i)).write_bytes(content(0, i + 2, 40960))
print(cwd)`, root], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
/** Allocated blocks, each hard-linked file once: what the disk really gave up. */
const allocated = (dir) => Number(execFileSync("du", ["-sk", dir], { encoding: "utf8" }).split("\t")[0]) / 1024;
const open = (root, db, budget) => {
  const reviews = new Reviews(60_000, 256 * MiB, path.join(root, "store"), budget, ChangeHistory.pins(db.changeHistory));
  return [reviews, new ChangeHistory({ store: db.changeHistory, reviews, now: () => Date.now() + later })];
};

async function measure(root) {
  const cwd = seed(root);
  const repo = path.join(root, "repo");
  const branch = git(cwd, "branch", "--show-current").trim();
  const db = new HubDatabase(path.join(root, "hub.sqlite"));
  db.upsertWorkspace({ id: "qa", name: "QA", path: repo, kind: "repo" });
  const thread = () => db.createThread({ workspaceId: "qa", title: "T", activeAgent: "claude", mode: "edit" }).id;
  const select = (threadId) => ({ workspaceId: "qa", threadId, root: repo, cwd, branch });
  let [reviews, history] = open(root, db);
  const out = { files: git(cwd, "ls-files").split("\n").length - 1 };
  const s = select(thread());
  const write = (n, i) => fs.copyFileSync(path.join(root, String(i)), path.join(cwd, "measure", String(n)));

  // A thread of 31 turns. Each edits three 40 KiB files; every fifth turn commits.
  const begin = [], finish = [], growth = [];
  for (let i = 0; i <= RUNS; i++) {
    await timed(begin, () => history.begin(s, "r" + i, false));
    for (const n of [0, 1, 2]) write(i % 5 + n, i);
    if (i % 5 === 4) git(cwd, "commit", "-qam", "turn " + i);
    const ended = await timed(finish, () => history.finish(s, "r" + i, "completed"));
    assert.equal(ended.review.reason, undefined);
    assert.equal(ended.files.length, 3);
    growth.push(reviews.storage().pinnedBytes);
  }
  Object.assign(out, { beginMs: quantiles(begin), finishMs: quantiles(finish),
    threadMiB: { afterFirstTurn: round(growth[0] / MiB), afterLastTurn: round(growth.at(-1) / MiB), peak: round(Math.max(...growth) / MiB), disk: round(allocated(path.join(root, "store"))), captures: reviews.storage().pinned } });

  // Every comparison from one capture, after one more file edit each time.
  const publish = [], body = [];
  let bytes = 0;
  for (let i = 0; i <= RUNS; i++) {
    write(9, i);
    const p = await timed(publish, () => history.publish(s, { legacy: false, branch: "main" }));
    assert.equal(p.thread.state, "ready");
    assert.equal(p.last.state, "ready");
    assert.equal(p.branch.state, "ready");
    bytes = JSON.stringify(p).length;
    const row = p.last.view.files[0];
    const { diff } = await timed(body, () => reviews.body(s, p.last.view.id, row.bodyKey));
    assert.ok(diff.includes("@@"));
  }
  Object.assign(out, { publishMs: quantiles(publish), historicalBodyMs: quantiles(body), publicationBytes: bytes });
  await reviews.collect(Infinity);

  // Twenty more threads with one turn each in the same checkout.
  const ids = [];
  for (let i = 0; i < 20; i++) {
    const other = select(thread());
    ids.push(other.threadId);
    await history.begin(other, "o" + i, false);
    write(20, i);
    await history.finish(other, "o" + i, "completed");
  }
  out.twentyOneThreadsMiB = { accounted: round(reviews.storage().pinnedBytes / MiB), disk: round(allocated(path.join(root, "store"))) };

  // Kill a hub in the middle of a capture, then start again.
  await reviews.close();
  const child = fork(self, ["crash", root, JSON.stringify(select(ids[0]))], { stdio: "ignore", execArgv: ["--no-warnings"] });
  await new Promise((resolve) => child.once("message", resolve));
  await new Promise((resolve) => setTimeout(resolve, 60));
  child.kill("SIGKILL");
  await new Promise((resolve) => child.once("exit", resolve));
  await new Promise((resolve) => setTimeout(resolve, 600));
  const before = fs.readdirSync(path.join(root, "store")).length;
  const recovery = [];
  await timed(recovery, async () => { [reviews, history] = open(root, db); await history.recover(); });
  const left = fs.readdirSync(path.join(root, "store")).length;
  assert.equal(left, reviews.storage().pinned);
  assert.equal(history.state(ids[0]).turn, undefined);
  assert.ok(history.state(ids[0]).interrupted);
  assert.equal((await history.publish(select(ids[1]), { legacy: false })).thread.state, "ready");
  out.recovery = { ms: round(recovery[0]), threads: 21, capturesKept: left, orphansRemoved: before - left };
  await reviews.collect(Infinity);

  // Archive ten for eight days, delete the rest.
  const held = reviews.storage().pinnedBytes;
  for (const id of ids.slice(0, 10)) db.setThreadArchived(id, true);
  later = ARCHIVE_RETENTION_MS + 1000;
  const sweep = [], forget = [];
  await timed(sweep, () => history.sweep());
  const swept = reviews.storage().pinnedBytes;
  assert.ok(swept < held);
  assert.equal(history.state(ids[0]).missing.code, "expired");
  for (const id of [...ids.slice(10), s.threadId]) await timed(forget, () => history.forget(id));
  for (const id of ids.slice(0, 10)) await history.forget(id);
  out.collection = { expireTenMs: round(sweep[0]), releasedMiB: round((held - swept) / MiB), deleteMs: quantiles(forget), leftMiB: round(allocated(path.join(root, "store"))) };
  assert.equal(reviews.storage().pinnedBytes, 0);

  // A full store refuses with a reason and the turn still runs.
  await reviews.close();
  [reviews, history] = open(root, db, 65 * MiB);
  const full = [];
  for (let i = 0; i < 12; i++) {
    const other = select(thread());
    await history.begin(other, "f" + i, false);
    write(20, i + 5);
    full.push((await history.finish(other, "f" + i, "completed")).review.reason);
  }
  const refused = full.filter(Boolean);
  assert.ok(refused.length > 0 && refused.every((r) => /full/.test(r)));
  assert.ok(reviews.storage().pinnedBytes <= 65 * MiB);
  out.pressure = { budgetMiB: 65, saved: full.length - refused.length, refused: refused.length, pinnedMiB: round(reviews.storage().pinnedBytes / MiB) };
  await reviews.close();
  db.close();
  console.log(JSON.stringify(out));
}

const [mode, root, selection] = process.argv.slice(2);
if (mode === "crash") {
  const db = new HubDatabase(path.join(root, "hub.sqlite"));
  const [, history] = open(root, db);
  const s = JSON.parse(selection);
  await history.begin(s, "crashed", false);
  void history.finish(s, "crashed", "completed");
  process.send("running");
} else if (mode === "run") {
  await measure(root);
} else {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "changes-history-")));
  try {
    const run = spawnSync("/usr/bin/time", ["-l", process.execPath, "--no-warnings", self, "run", scratch], { encoding: "utf8", maxBuffer: 64 * MiB });
    if (run.status !== 0) throw new Error(run.stderr.slice(-3000));
    const usage = (name) => Number(new RegExp(`([\\d.]+)\\s+${name}`).exec(run.stderr)?.[1]);
    console.log(JSON.stringify({ ...JSON.parse(run.stdout), process: { wallS: usage("real"), userS: usage("user"), sysS: usage("sys"), maxRssMiB: round(usage("maximum resident set size") / MiB) } }));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
}
