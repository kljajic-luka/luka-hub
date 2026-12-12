#!/usr/bin/env node
/* global process, console */
// Records a real `codex app-server` JSON-RPC exchange for the replay tests (kickoff slice 2).
// usage: node record.mjs out.jsonl '[["method",{params}],...]' [prompt cwd sandbox effort model]
// Every line is { dir: "out" | "in", m: <message> }. Server requests (approvals) are declined.
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";

const [out, callsJson, prompt, cwd, sandbox, effort, model] = process.argv.slice(2);
writeFileSync(out, "");
const child = spawn(process.env.CODEX_BIN || "codex", ["app-server"], { stdio: ["pipe", "pipe", "pipe"] });
const log = (dir, m) => appendFileSync(out, JSON.stringify({ dir, m }) + "\n");
const pending = new Map();
let buf = "";
let id = 0;
let onNote = () => {};

child.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    log("in", m);
    if (m.id !== undefined && m.method) {
      const res = { id: m.id, result: { decision: "decline" } };
      log("out", res);
      child.stdin.write(JSON.stringify(res) + "\n");
      continue;
    }
    if (m.id !== undefined && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else onNote(m);
  }
});
child.stderr.on("data", (d) => process.stderr.write(d));

const call = (method, params) =>
  new Promise((resolve) => {
    const m = { jsonrpc: "2.0", id: ++id, method, params };
    pending.set(id, resolve);
    log("out", m);
    child.stdin.write(JSON.stringify(m) + "\n");
  });

await call("initialize", { clientInfo: { name: "luka_hub", title: "Luka Hub", version: "0.1.0" }, capabilities: null });
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "initialized" }) + "\n");
for (const [method, params] of JSON.parse(callsJson || "[]")) {
  const r = await call(method, params);
  console.log(method, JSON.stringify(r).slice(0, 4000));
}
if (prompt) {
  const t = await call("thread/start", {
    cwd,
    sandbox: sandbox || "read-only",
    approvalPolicy: "never",
    ...(model ? { model } : {})
  });
  const threadId = t.result.thread.id;
  const done = new Promise((resolve) => {
    onNote = (m) => {
      if (m.method === "turn/completed") resolve(m);
    };
  });
  await call("turn/start", {
    threadId,
    input: [{ type: "text", text: prompt, text_elements: [] }],
    ...(effort ? { effort } : {})
  });
  const c = await done;
  console.log("completed", JSON.stringify(c).slice(0, 600));
}
child.kill();
