import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isSessionVar, scrubSessionEnv } from "../../../ops/qa/testEnv.mjs";

// The setup file in vitest.config.ts (ops/qa/testSetup.mjs, ADR 0072) gives every
// test file a temporary home and drops the hub session's variables.

const realHome = os.userInfo().homedir;

describe("the test env", () => {
  it("points os.homedir() at a fresh temporary folder, not the real home", () => {
    const home = os.homedir();
    expect(home).toBe(process.env.HOME);
    expect(home).not.toBe(realHome);
    expect(path.basename(home)).toMatch(/^hub-test-home-/);
    expect(home.startsWith(os.tmpdir()) || home.startsWith(`/private${os.tmpdir()}`)).toBe(true);
  });

  it("lands a write to os.homedir() in the temporary folder", () => {
    const name = `.hub-test-env-probe-${process.pid}`;
    // Checked first, so a broken setup never writes into the real home.
    expect(os.homedir()).not.toBe(realHome);
    writeFileSync(path.join(os.homedir(), name), "probe");
    expect(readFileSync(path.join(process.env.HOME!, name), "utf8")).toBe("probe");
    expect(existsSync(path.join(realHome, name))).toBe(false);
  });

  it("hides the hub's git guard and webhooks from the test and its child processes", () => {
    expect(process.env.GIT_CONFIG_COUNT).toBeUndefined();
    expect(process.env.GIT_CONFIG_KEY_0).toBeUndefined();
    expect(process.env.GIT_CONFIG_VALUE_0).toBeUndefined();
    expect(Object.keys(process.env).filter((name) => name.startsWith("GROK_BOT_WEBHOOK_"))).toEqual([]);

    const child = JSON.parse(
      execFileSync(
        process.execPath,
        ["-e", "console.log(JSON.stringify({ home: require('os').homedir(), count: process.env.GIT_CONFIG_COUNT ?? null }))"],
        { encoding: "utf8" }
      )
    );
    expect(child).toEqual({ home: os.homedir(), count: null });
  });

  it("gives git a test identity and no hooks path from the real config", () => {
    const git = (...args: string[]) => {
      try {
        return execFileSync("git", args, { encoding: "utf8" }).trim();
      } catch {
        return "";
      }
    };
    expect(git("config", "--global", "user.email")).toBe("test@localhost");
    expect(git("config", "core.hooksPath")).toBe("");
  });

  it("removes exactly the session variables from an env", () => {
    const env: Record<string, string> = {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.hooksPath",
      GIT_CONFIG_VALUE_0: "/hub/git-hooks",
      GROK_BOT_WEBHOOK_URL_GROK_PM: "https://example.invalid/pm",
      GROK_BOT_WEBHOOK_AUTH_HEADER: "hmac_t_v1",
      GROK_WEBHOOK_URL: "https://example.invalid/old",
      HUB_TOKEN: "t",
      CLAUDE_CONFIG_DIR: "/home/x/.claude-personal",
      CODEX_HOME: "/home/x/.codex",
      GH_CONFIG_DIR: "/home/x/.config/gh",
      PATH: "/usr/bin",
      GIT_AUTHOR_NAME: "ci",
      GIT_DIR: "/repo/.git",
      GROK_API_KEY_HINT: "kept"
    };
    expect(scrubSessionEnv(env).sort()).toEqual([
      "CLAUDE_CONFIG_DIR",
      "CODEX_HOME",
      "GH_CONFIG_DIR",
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_KEY_0",
      "GIT_CONFIG_VALUE_0",
      "GROK_BOT_WEBHOOK_AUTH_HEADER",
      "GROK_BOT_WEBHOOK_URL_GROK_PM",
      "GROK_WEBHOOK_URL",
      "HUB_TOKEN"
    ]);
    expect(env).toEqual({ PATH: "/usr/bin", GIT_AUTHOR_NAME: "ci", GIT_DIR: "/repo/.git", GROK_API_KEY_HINT: "kept" });
    expect(isSessionVar("GIT_CONFIG_NOSYSTEM")).toBe(false);
  });
});
