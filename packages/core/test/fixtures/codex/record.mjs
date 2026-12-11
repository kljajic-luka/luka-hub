// usage: node rpc.mjs out.jsonl '[["method",{params}],...]' [turnPrompt cwd sandbox]
import { spawn } from "node:child_process";
import { writeFileSync, appendFileSync } from "node:fs";
const [out, callsJson, prompt, cwd, sandbox, effort] = process.argv.slice(2);
writeFileSync(out, "");
const child = spawn("codex", ["app-server"], { stdio: ["pipe", "pipe", "pipe"] });
let buf = ""; let id = 0; const pending = new Map();
const log = (dir, m) => appendFileSync(out, JSON.stringify({ dir, m }) + "\n");
let onNote = () => {};
child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); log("in", m);
  if (m.id !== undefined && m.method) { // server request
    const res = { id: m.id, result: { decision: "decline" } }; log("out", res); child.stdin.write(JSON.stringify(res) + "\n"); continue; }
  if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else onNote(m); } });
child.stderr.on("data", (d) => process.stderr.write(d));
const call = (method, params) => new Promise((r) => { const m = { jsonrpc: "2.0", id: ++id, method, params }; pending.set(id, r); log("out", m); child.stdin.write(JSON.stringify(m) + "\n"); });
const r0 = await call("initialize", { clientInfo: { name: "luka_hub", title: "Luka Hub", version: "0.1.0" }, capabilities: null });
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "initialized" }) + "\n");
for (const [method, params] of JSON.parse(callsJson || "[]")) { const r = await call(method, params); console.log(method, JSON.stringify(r).slice(0, 4000)); }
if (prompt) {
  const t = await call("thread/start", { cwd, sandbox: sandbox || "read-only", approvalPolicy: "never" });
  const threadId = t.result.thread.id;
  const done = new Promise((r) => { onNote = (m) => { if (m.method === "turn/completed") r(m); }; });
  await call("turn/start", { threadId, input: [{ type: "text", text: prompt, text_elements: [] }], ...(effort ? { effort } : {}) });
  const c = await done; console.log("completed", JSON.stringify(c).slice(0, 600));
}
child.kill();
