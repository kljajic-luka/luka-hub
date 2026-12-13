/* global fetch, process */
/**
 * A scratch hub refuses every Claude turn until the personal account is confirmed (ADR 0060).
 * Luka allowed the rehearsals to confirm it themselves on 2026-12-12, on a scratch hub only
 * and only behind the check below. The email is read from the CLI's own status, compared and
 * passed to the scratch hub; it is never printed or stored by this script.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const WORK = /hireai|nebcore|nebguard/i;

/** The signed-in account's email, after checking that it is a personal one. Never print it. */
export function personalClaudeEmail(claudeConfigDir) {
  const status = JSON.parse(
    execFileSync("claude", ["auth", "status", "--json"], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: claudeConfigDir } })
  );
  assert.equal(status.loggedIn, true, "the personal Claude profile is signed in");
  assert.ok(typeof status.email === "string" && status.email.includes("@"), "the CLI names the account");
  assert.ok(!WORK.test(`${status.email} ${status.orgName ?? ""}`), "the signed-in Claude account is not a work account");
  return status.email;
}

export async function confirmPersonalClaude(base, claudeConfigDir) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/, "only a scratch hub on this machine is confirmed");
  const email = personalClaudeEmail(claudeConfigDir);
  const post = async (action, value) => {
    const res = await fetch(`${base}/api/accounts/claude/connection`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ owner: randomUUID(), action, ...(value ? { value } : {}) })
    });
    return (await res.json()).state;
  };
  const before = await post("status");
  if (before === "ready" || before === "unavailable") return before;
  assert.equal(before, "confirm", "the scratch hub asks to confirm the account");
  const after = await post("confirm", email);
  assert.equal(after, "ready", "the scratch hub accepted the personal account");
  return after;
}
