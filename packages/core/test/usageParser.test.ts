import { describe, expect, it } from "vitest";
import {
  classifyUsageSignal,
  formatCooldownLabel,
  parseRetryAfterSeconds,
  scrubPersonalEnv
} from "../src/adapters/usageParser.js";

describe("usageParser", () => {
  it("scrubs company env vars while keeping personal keys", () => {
    const clean = scrubPersonalEnv({
      PATH: "/usr/bin",
      HIREAI_API_KEY: "secret",
      NEBCORE_TOKEN: "secret",
      NEBGUARD_ENDPOINT: "https://internal",
      PERSONAL_VAR: "keep-me"
    });
    expect(clean.PATH).toBe("/usr/bin");
    expect(clean.PERSONAL_VAR).toBe("keep-me");
    expect(clean.HIREAI_API_KEY).toBeUndefined();
    expect(clean.NEBCORE_TOKEN).toBeUndefined();
    expect(clean.NEBGUARD_ENDPOINT).toBeUndefined();
  });

  it("parses concrete retry-after and clock reset signals into cooldownUntil", () => {
    const now = new Date("2026-12-06T12:00:00.000Z");

    const sec = parseRetryAfterSeconds("HTTP 429 Too Many Requests; retry-after: 120", now);
    expect(sec.retryAfterSeconds).toBe(120);
    expect(sec.cooldownUntil).toBe("2026-12-06T12:02:00.000Z");

    const mins = parseRetryAfterSeconds("Rate limit reached. Try again in 15 minutes.", now);
    expect(mins.retryAfterSeconds).toBe(900);
    expect(mins.cooldownUntil).toBe("2026-12-06T12:15:00.000Z");

    const iso = parseRetryAfterSeconds("Usage limit resets at 2026-12-06T14:30:00.000Z", now);
    expect(iso.cooldownUntil).toBe("2026-12-06T14:30:00.000Z");
    expect(iso.retryAfterSeconds).toBe(9000);

    const none = parseRetryAfterSeconds("Unknown rate limit error without timing", now);
    expect(none.retryAfterSeconds).toBeUndefined();
    expect(none.cooldownUntil).toBeUndefined();
  });

  it("classifies honest usage signals without fabricating percentages", () => {
    const now = new Date("2026-12-06T12:00:00.000Z");

    const ready = classifyUsageSignal({
      agentId: "claude",
      rawUsage: { inputTokens: 120, outputTokens: 45 }
    });
    expect(ready.status).toBe("ok");
    expect(ready.label).toBe("Ready");
    expect(ready.inputTokens).toBe(120);

    const pending = classifyUsageSignal({ agentId: "grok", pending: true });
    expect(pending.status).toBe("pending");
    expect(pending.label).toBe("Pending");

    const rateLimited = classifyUsageSignal({
      agentId: "antigravity",
      error: "429 RESOURCE_EXHAUSTED: retry in 5 minutes",
      now
    });
    expect(rateLimited.status).toBe("rate_limited");
    expect(rateLimited.code).toBe("quota_exceeded");
    expect(rateLimited.suggestedHandoffTo).toBe("claude");
    expect(rateLimited.label).toBe(formatCooldownLabel("2026-12-06T12:05:00.000Z"));
    expect(rateLimited.label).toMatch(/^Cooldown until \d{2}:\d{2}$/);

    const bareLimit = classifyUsageSignal({
      agentId: "claude",
      error: "You hit your limit"
    });
    expect(bareLimit.status).toBe("rate_limited");
    expect(bareLimit.label).toBe("Rate-limited");
    expect(bareLimit.suggestedHandoffTo).toBe("antigravity");

    const authErr = classifyUsageSignal({
      agentId: "claude",
      error: "Not logged in - authentication failed"
    });
    expect(authErr.status).toBe("error");
    expect(authErr.code).toBe("auth_error");
    expect(authErr.label).toBe("Error");
  });
  it("knows Claude Code's own words at its session and weekly limits", () => {
    // Printed by `claude -p` 2.1.340, which then exits without waiting.
    const now = new Date(2026, 11, 12, 14, 0, 0);
    for (const text of [
      "You've hit your session limit · resets 3:45pm",
      "You've hit your weekly limit · resets Dec 15, 9am",
      "You've hit your Opus limit · resets 3:45pm",
      "You've hit your usage limit",
      "You've hit your limit · resets 3pm",
      "Claude usage limit reached"
    ]) {
      const signal = classifyUsageSignal({ agentId: "claude", error: text, now });
      expect([text, signal.status, signal.code]).toEqual([text, "rate_limited", "quota_exceeded"]);
    }
    const session = classifyUsageSignal({ agentId: "claude", error: "You've hit your session limit · resets 3:45pm", now });
    expect(session.cooldownUntil).toBe(new Date(2026, 11, 12, 15, 45, 0).toISOString());
    expect(parseRetryAfterSeconds("You've hit your limit · resets 3pm", now).cooldownUntil).toBe(new Date(2026, 11, 12, 15, 0, 0).toISOString());
    expect(parseRetryAfterSeconds("resets 12am", now).cooldownUntil).toBe(new Date(2026, 11, 13, 0, 0, 0).toISOString());
    // A bare number is no clock time.
    expect(parseRetryAfterSeconds("resets 3 times a day", now)).toEqual({});
    // Other errors that mention limits stay what they were.
    expect(classifyUsageSignal({ agentId: "claude", error: "The file is over the size limit" }).code).toBe("exit_error");
  });
});
