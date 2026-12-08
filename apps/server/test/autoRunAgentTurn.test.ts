import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "@luka-ai-hub/core";
import { createAgyTurn, type AgentTurnInput } from "../src/autoRun/agentTurn.js";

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
