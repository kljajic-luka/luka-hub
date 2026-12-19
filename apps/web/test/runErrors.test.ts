import { describe, expect, it } from "vitest";
import { classifyRunError } from "../src/utils/runErrors.ts";

describe("classifyRunError", () => {
  it("maps quota errors with alternate Agy account suggestion", () => {
    const parsed = classifyRunError("You've hit your quota limit", {
      agent: "antigravity",
      activeAgySlot: 1,
      agyAccounts: [
        {
          slot: 1,
          label: "A1",
          email: "a1@example.com",
          signedIn: true,
          active: true,
          quota: {
            source: "live",
            observedAt: null,
            activeGroup: "Gemini",
            groups: [{ name: "Gemini", windows: [{ window: "5h", usedFraction: 1, resetsAt: null, status: "rejected" }] }]
          }
        },
        {
          slot: 2,
          label: "A2",
          email: "a2@example.com",
          signedIn: true,
          active: false,
          quota: {
            source: "live",
            observedAt: null,
            activeGroup: "Gemini",
            groups: [{ name: "Gemini", windows: [{ window: "5h", usedFraction: 0.2, resetsAt: null, status: "allowed" }] }]
          }
        }
      ]
    });
    expect(parsed.kind).toBe("quota");
    expect(parsed.actions[0]?.id).toBe("switch_account");
    expect(parsed.actions[0]?.targetSlot).toBe(2);
    expect(parsed.actions.some((a) => a.id === "ask_other_agent" && a.targetAgent === "claude")).toBe(true);
  });

  it("maps context-full errors to Compact session", () => {
    const parsed = classifyRunError("maximum context length exceeded", { agent: "claude" });
    expect(parsed.kind).toBe("context_full");
    expect(parsed.actions[0]?.id).toBe("compact");
    expect(parsed.actions.some((a) => a.targetAgent === "antigravity")).toBe(true);
  });

  it("maps interrupted runs to Continue session", () => {
    const parsed = classifyRunError("Run interrupted", { interrupted: true, agent: "antigravity" });
    expect(parsed.kind).toBe("interrupted");
    expect(parsed.actions[0]?.id).toBe("continue_session");
  });

  it("maps rate-limited and unknown errors into calm copy with zero em/en dashes", () => {
    const rate = classifyRunError("HTTP 429 rate limit exceeded", {
      agent: "claude",
      usage: { status: "rate_limited", code: "rate_limited", label: "429", retryAfterSeconds: 30 }
    });
    expect(rate.kind).toBe("rate_limit");
    expect(rate.summary).toContain("30s");

    const unk = classifyRunError("Weird crash XYZ");
    expect(unk.kind).toBe("unknown");
    expect(unk.rawDetail).toBe("Weird crash XYZ");
    expect(/[—–]/.test(`${rate.headline} ${rate.summary} ${unk.headline} ${unk.summary}`)).toBe(false);
  });
});

it("separates Claude expiry from quota, outages and unreachable login", () => {
  for (const [message, kind] of [["Login reached its time limit", "auth"], ["Not logged in", "auth"],
    ["OAuth token has expired", "auth"], ["Login timeout", "network"], ["529 overloaded", "overloaded"],
    ["429 too many requests", "rate_limit"], ["usage limit", "quota"]]) {
    expect(classifyRunError(message!, { agent: "claude" }).kind).toBe(kind);
  }
});

it("a browser's own word for a Mac that did not answer never blames the engine (F64)", () => {
  for (const raw of ["Load failed", "Failed to fetch", "Lost connection to the hub; the agent keeps running on the server."]) {
    const c = classifyRunError(raw, { agent: "claude" });
    expect(c.kind).toBe("network");
    expect(c.headline).not.toMatch(/claude/i);
  }
});
