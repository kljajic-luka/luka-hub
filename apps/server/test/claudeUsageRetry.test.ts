import { afterEach, beforeEach, expect, it } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readerFailure } from "../src/quotaDiagnostics.js";
import { buildClaudeChildEnv } from "@luka-ai-hub/core";
import { personalEnv } from "../src/kickoffTurns.js";
import { liveClaudeUsage, usageEnv } from "../src/claudeKickoff.js";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "claude-usage-retry-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A stand-in for the `claude` TUI: it only speaks the few screens ops/claude-window.py waits for. */
function fakeClaude(crashFirst: boolean) {
  const clock = (ms: number) => {
    const d = new Date(Date.now() + ms);
    const h = d.getHours() % 12 || 12;
    return `${h}:${String(d.getMinutes()).padStart(2, "0")}${d.getHours() < 12 ? "am" : "pm"}`;
  };
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const weekAt = new Date(Date.now() + 3 * 86_400_000);
  const day = `${weekAt.toLocaleString("en-US", { month: "short" })} ${weekAt.getDate()}`;
  const screen = `Current session 15% used Resets ${clock(3_600_000)} (${zone}) ` +
    `Current week (all models) 2% used Resets ${day} at ${clock(0)} (${zone}) Usage credits are off Esc to close`;
  const marker = join(dir, "crashed");
  const bin = join(dir, "claude");
  writeFileSync(bin, `#!/bin/bash
if [ "${crashFirst ? "1" : "0"}" = 1 ] && [ ! -f "${marker}" ]; then touch "${marker}"; exit 1; fi
echo "Claude Max ❯"
read -n 6
echo "Show session cost"
read -n 1
while true; do echo "${screen}"; sleep 0.3; done
`);
  chmodSync(bin, 0o755);
  return { bin, marker };
}
const env = () => ({ PATH: process.env.PATH, HOME: process.env.HOME, CLAUDE_CONFIG_DIR: dir });

it("reads both windows through the shipped terminal reader", async () => {
  const { bin } = fakeClaude(false);
  const reading = await liveClaudeUsage(bin, env());
  expect(reading.windows.map(w => w.window), "both windows are read").toEqual(["5h", "week"]);
}, 30_000);

it("tries the terminal reader once more when the first attempt dies", async () => {
  const { bin, marker } = fakeClaude(true);
  const outcome = await liveClaudeUsage(bin, env()).catch((error: unknown) => error);
  expect(existsSync(marker), "the first attempt really died").toBe(true);
  expect(outcome instanceof Error, "a single dead attempt does not fail the refresh").toBe(false);
}, 40_000);

it("only passes known usage reader codes to the log and UI", () => {
  expect(readerFailure("loading\n").code).toBe("loading");
  for (const raw of ["unexpected user@example.invalid", "format\nprivate", "constructor", "__proto__"]) {
    expect(readerFailure(raw).code).toBe("unavailable");
  }
});

it("allows cold usage reads with individual privacy controls only in the screen reader", () => {
  const turns = buildClaudeChildEnv({ PATH: process.env.PATH, ANTHROPIC_API_KEY: "fake" }, { claudeConfigDir: dir });
  const reader = usageEnv(turns);
  expect(reader).not.toHaveProperty("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC");
  expect(reader).not.toHaveProperty("ANTHROPIC_API_KEY");
  expect(reader).toMatchObject({
    CLAUDE_CONFIG_DIR: dir, DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_FEEDBACK_COMMAND: "1",
    DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1", CLAUDE_CODE_DISABLE_FEATURE_FLAGS: "1"
  });
  expect(personalEnv(turns).CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
});
