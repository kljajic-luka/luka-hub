import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentEvent, ChildProcessLike, SpawnLike } from "@luka-ai-hub/core";
import { createAgyTurn, createClaudeTurn, createCodexTurn, type AgentTurnInput } from "../src/autoRun/agentTurn.js";

/**
 * createAgyTurn against a real child process: a tiny script stands in for agy and speaks
 * stream-json, so the hub's own parser (parseAntigravityNdjsonLine) and the process-group
 * kill are exercised for real. No Google quota involved.
 */

const HELP = [
  "Usage of agy:",
  "  --add-dir                       Add a directory to the workspace (repeatable)",
  "  --conversation                  Resume a previous conversation by ID",
  "  --dangerously-skip-permissions  Auto-approve all tool permission requests",
  "  --effort                        Reasoning effort (low|medium|high|xhigh|max)",
  "  --mode                          Set the agent execution mode for this session (accept-edits, auto, plan)",
  "  --model                         Model for the current CLI session",
  "  --output-format                 Output format for print mode (text, json, stream-json) (default text)",
  "  -p                              Short alias for --print",
  "  --print                         Run a single prompt non-interactively and print the response"
].join("\n");

const FAKE_AGY = `#!/usr/bin/env node
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.writeFileSync(process.env.ARGS_OUT, JSON.stringify(args));
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const conv = "conv-fake-1";
const up = (u) => out({ event: "step_update", step_update: { conversation_id: conv, ...u } });
out({ event: "init", conversation_id: conv, init: { model: "gemini-4-hydrogen-high" } });
up({ step_index: 1, step_type: "thinking", state: "ACTIVE", thinking_delta: "Looking at the brief." });
up({ step_index: 2, step_type: "tool", tool_name: "view_file", state: "ACTIVE", tool_info: { parameters: { Path: "apps/web/src/App.tsx" } } });
up({ step_index: 2, step_type: "tool", tool_name: "view_file", state: "DONE", tool_info: { parameters: { Path: "apps/web/src/App.tsx" }, output: "ok" } });
if (process.env.HANG) {
  // Like a long test run: a grandchild that only a process-group kill reaches.
  const c = spawn("sleep", ["30"], { stdio: "ignore" });
  fs.writeFileSync(process.env.HANG, String(c.pid));
  setInterval(() => {}, 1000);
} else {
  up({ step_index: 3, step_type: "agent_response", state: "ACTIVE", text_delta: "Done: fixed it." });
  up({ step_index: 3, step_type: "agent_response", state: "DONE", text_delta: "" });
  out({ event: "result", result: { conversation_id: conv, status: "SUCCESS", response: "Done: fixed it." } });
}
`;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-turn-"));
  dirs.push(dir);
  const bin = path.join(dir, "agy");
  fs.writeFileSync(bin, FAKE_AGY, { mode: 0o755 });
  const home = path.join(dir, "home");
  const runDir = path.join(dir, "run");
  fs.mkdirSync(home);
  fs.mkdirSync(runDir);
  return { dir, bin, home, runDir };
}

function input(t: ReturnType<typeof setup>, extra: Partial<AgentTurnInput> = {}): AgentTurnInput {
  return {
    home: t.home,
    cwd: t.dir,
    prompt: "Improve one thing.",
    addDirs: [t.runDir],
    logFile: path.join(t.runDir, "agy.log"),
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    model: "gemini-4-hydrogen",
    effort: "high",
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    ...extra
  };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("createAgyTurn", () => {
  it("streams agy's stream-json through the hub parser and logs the raw stream", async () => {
    const t = setup();
    const argsOut = path.join(t.dir, "args.json");
    process.env.ARGS_OUT = argsOut;
    const events: AgentEvent[] = [];
    const pids: (number | null)[] = [];
    const res = await createAgyTurn({ agyBin: t.bin, helpText: HELP })(
      input(t, { onEvent: (e) => events.push(e), onProcess: (p) => pids.push(p) })
    );
    expect(res.errors).toEqual([]);
    expect(res.aborted).toBe(false);
    expect(res.conversationId).toBe("conv-fake-1");
    expect(res.finalText).toContain("Done: fixed it.");
    expect(events.some((e) => e.type === "thinking")).toBe(true);
    expect(events.some((e) => e.type === "tool" && e.toolStatus === "done")).toBe(true);
    const args = JSON.parse(fs.readFileSync(argsOut, "utf8")) as string[];
    expect(args).toEqual(expect.arrayContaining(["--output-format", "stream-json", "--add-dir", t.runDir, "--model", "gemini-4-hydrogen", "--effort", "high"]));
    expect(fs.readFileSync(path.join(t.runDir, "agy.log"), "utf8")).toContain('"event":"init"');
    expect(typeof pids[0]).toBe("number");
    expect(pids[pids.length - 1]).toBeNull();
  });

  it("Stop kills agy's whole process group, grandchildren included", async () => {
    const t = setup();
    process.env.ARGS_OUT = path.join(t.dir, "args.json");
    const pidFile = path.join(t.dir, "grandchild.pid");
    process.env.HANG = pidFile;
    try {
      const ctrl = new AbortController();
      const turn = createAgyTurn({ agyBin: t.bin, helpText: HELP, killGraceMs: 500 })(input(t, { signal: ctrl.signal }));
      const end = Date.now() + 10_000;
      while (!fs.existsSync(pidFile) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
      const grandchild = Number(fs.readFileSync(pidFile, "utf8"));
      expect(alive(grandchild)).toBe(true);
      ctrl.abort();
      const res = await turn;
      expect(res.aborted).toBe(true);
      expect(res.errors).toEqual([]);
      await new Promise((r) => setTimeout(r, 100));
      expect(alive(grandchild)).toBe(false);
    } finally {
      delete process.env.HANG;
    }
  }, 20_000);

  it("a Stop that lands before agy starts still kills it", async () => {
    const t = setup();
    process.env.ARGS_OUT = path.join(t.dir, "args.json");
    const ctrl = new AbortController();
    ctrl.abort();
    const res = await createAgyTurn({ agyBin: t.bin, helpText: HELP, killGraceMs: 300 })(input(t, { signal: ctrl.signal }));
    expect(res.aborted).toBe(true);
    expect(execFileSync("ps", ["-ax", "-o", "command="], { encoding: "utf8" })).not.toContain(t.bin);
  }, 20_000);
});

describe("createCodexTurn and createClaudeTurn", () => {
  it("createCodexTurn restores the started tool name onto the completed tool_result event", async () => {
    const t = setup();
    const spawnFn: SpawnLike = () => {
      const emitter = new EventEmitter();
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      let buf = "";
      const send = (msg: unknown) => stdout.write(JSON.stringify(msg) + "\n");
      stdin.on("data", (d: Buffer) => {
        buf += d.toString();
        let idx: number;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          const m = JSON.parse(line) as { id?: number; method?: string };
          if (m.id === undefined || !m.method) continue;
          setImmediate(() => {
            if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { userAgent: "codex/0.175.0" } });
            else if (m.method === "account/read") send({ jsonrpc: "2.0", id: m.id, result: { account: { type: "chatgpt" } } });
            else if (m.method === "thread/start") send({ jsonrpc: "2.0", id: m.id, result: { thread: { id: "codex-t1", model: "gpt-5.3-codex" } } });
            else if (m.method === "turn/start") {
              send({ jsonrpc: "2.0", id: m.id, result: { turn: { id: "turn-1" } } });
              send({ jsonrpc: "2.0", method: "turn/started", params: { threadId: "codex-t1", turn: { id: "turn-1" } } });
              send({
                jsonrpc: "2.0",
                method: "item/started",
                params: { threadId: "codex-t1", turnId: "turn-1", item: { id: "fc-1", type: "fileChange", status: "inProgress", changes: [{ path: "apps/web/src/App.tsx", kind: { type: "update" } }] } }
              });
              send({
                jsonrpc: "2.0",
                method: "item/completed",
                params: { threadId: "codex-t1", turnId: "turn-1", item: { id: "fc-1", type: "fileChange", status: "completed", changes: [{ path: "apps/web/src/App.tsx", kind: { type: "update" } }] } }
              });
              send({
                jsonrpc: "2.0",
                method: "item/completed",
                params: { threadId: "codex-t1", turnId: "turn-1", item: { id: "msg-1", type: "agentMessage", phase: "final_answer", text: "Done." } }
              });
              send({ jsonrpc: "2.0", method: "turn/completed", params: { threadId: "codex-t1", turn: { id: "turn-1", status: "completed" } } });
            }
          });
        }
      });
      return Object.assign(emitter, {
        pid: undefined,
        stdin,
        stdout,
        stderr,
        kill: () => {
          stdout.end();
          stderr.end();
          setImmediate(() => emitter.emit("close", 0, null));
          return true;
        }
      }) as unknown as ChildProcessLike;
    };

    const events: AgentEvent[] = [];
    const res = await createCodexTurn({ codex: { bin: "codex" }, spawnFn })(
      input(t, { model: "gpt-5.3-codex", onEvent: (ev) => events.push(ev) })
    );
    expect(res.errors).toEqual([]);
    const doneTool = events.find((e) => e.type === "tool" && e.toolStatus === "done");
    expect(doneTool?.text).toBe("Edit");
  });

  it("createClaudeTurn flushes a final stdout usage line without a trailing newline", async () => {
    const t = setup();
    const spawnFn: SpawnLike = (_cmd, args) => {
      const emitter = new EventEmitter();
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      if (args.includes("--help")) {
        setImmediate(() => {
          stdout.write("--exclude-dynamic-system-prompt-sections\n");
          stdout.end();
          emitter.emit("close", 0, null);
        });
      } else {
        setImmediate(() => {
          stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: "claude-1" }) + "\n");
          stdout.write(JSON.stringify({ type: "assistant", session_id: "claude-1", message: { id: "m1", content: [{ type: "text", text: "Fixed." }] } }) + "\n");
          // Deliberately omit trailing newline on final result line:
          stdout.write(JSON.stringify({ type: "result", subtype: "success", session_id: "claude-1", result: "Fixed.", usage: { input_tokens: 420, output_tokens: 85, cache_read_input_tokens: 1000 } }));
          stdout.end();
          stderr.end();
          emitter.emit("close", 0, null);
        });
      }
      return Object.assign(emitter, {
        pid: undefined,
        stdin,
        stdout,
        stderr,
        kill: () => true
      }) as unknown as ChildProcessLike;
    };
    const res = await createClaudeTurn({ claude: { bin: "claude", claudeConfigDir: t.home }, spawnFn })(
      input(t, { model: "sonnet" })
    );
    expect(res.errors).toEqual([]);
    expect(res.usage).toEqual({ input: 420, output: 85, thinking: 0, cacheRead: 1000 });
  });
});
