/**
 * iPhone audit 16, recovery actions (ADR 0075 F41, F42, F43, F47, S10, S11, S19): the pure rules
 * and the rendered cards. The handlers' tap-time checks are proven in the browser and simulator
 * scripts (ops/qa/scripts/recovery-actions.mjs).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KickoffPlanCard } from "../src/components/KickoffPlanCard.tsx";
import { EngineHold } from "../src/components/EngineHold.tsx";
import { MessageList } from "../src/components/MessageList.tsx";
import type { AgentTelemetry, ThreadMessage } from "../src/types.ts";
import { failureIsCurrent, heldFailureCopy, heldFailureId, showsHeldFailure, supersededFailures } from "../src/utils/calmRecovery.ts";
import { calmStatus } from "../src/utils/calmStatus.ts";
import { defaultHandoffTarget, engineCapability, holdsDispatch, readyAlternatives } from "../src/utils/engineCapability.ts";
import { queuedAfterNotAccepted, type QueuedPrompt } from "../src/utils/followUps.ts";
import { plainEngineReason, sanitizeDetail } from "../src/utils/plainReason.ts";
import { classifyRunError } from "../src/utils/runErrors.ts";

const CONFIG_DIR = "CLAUDE_CONFIG_DIR points at the host default ~/.claude. Set CLAUDE_CONFIG_DIR to a dedicated personal dir (e.g. ~/.claude-personal), then run `CLAUDE_CONFIG_DIR=~/.claude-personal claude` once and sign in with your personal account.";

const agent = (over: Partial<AgentTelemetry>): AgentTelemetry => ({
  id: "claude", displayName: "Claude Code", capabilities: [], stub: false, mode: "cli", available: true,
  turns: 0, rateLimitedCount: 0, errorCount: 0, totalContextChars: 0, totalOutputChars: 0, lastStatus: "ok",
  lastSignalCode: null, lastCooldownUntil: null, lastHint: null, suggestedHandoffTo: null, lastUsedAt: null,
  pendingCount: 0, statusLabel: "Ready", ...over
} as AgentTelemetry);

describe("F41 and S10: the failure card's words", () => {
  it("never points to an Accounts panel the inspector does not have", () => {
    for (const raw of ["401 unauthorized", "Not logged in", "OAuth token has expired", CONFIG_DIR]) {
      for (const who of ["claude", "codex", "antigravity"]) {
        const parsed = classifyRunError(raw, { agent: who });
        expect(`${parsed.headline} ${parsed.summary}`).not.toMatch(/Accounts panel|Inspector/i);
      }
    }
  });

  it("never says 'the other agent': it names the engines that can take the turn, Codex included", () => {
    const raws = ["usage limit", "429 too many requests", "529 overloaded", "401 unauthorized", "spawn claude ENOENT", "fetch failed", "Weird crash", CONFIG_DIR];
    for (const raw of raws) {
      const plain = classifyRunError(raw, { agent: "claude" });
      expect(`${plain.headline} ${plain.summary}`).not.toMatch(/other agent/i);
      const named = classifyRunError(raw, { agent: "claude", alternatives: ["Antigravity", "Codex"] });
      expect(named.summary).not.toMatch(/other agent/i);
    }
    expect(classifyRunError("401 unauthorized", { agent: "claude", alternatives: ["Antigravity", "Codex"] }).summary)
      .toBe("Claude is not signed in on the Mac. Antigravity or Codex can take this turn.");
    expect(classifyRunError("401 unauthorized", { agent: "codex" }).summary).toBe("Codex is not signed in on the Mac. Sign in on the Mac, then try again.");
  });

  it("reads Claude's personal-config refusal as a setup, not a sign-in", () => {
    const parsed = classifyRunError(CONFIG_DIR, { agent: "claude", alternatives: ["Codex"] });
    expect(parsed.kind).toBe("setup");
    expect(parsed.headline).toBe("Claude is not set up on the Mac");
    expect(parsed.summary).toBe("Claude is not set up for your personal account on the Mac. Codex can take this turn.");
    // The precise words stay for Details (F43).
    expect(parsed.rawDetail).toContain("CLAUDE_CONFIG_DIR");
  });
});

describe("F43: plain words on the card, sanitized Details", () => {
  it("masks a planted home folder, tokens, keys and stack frames, and keeps the meaning", () => {
    const planted = [
      "Error: spawn /Users/someone/.local/bin/claude ENOENT",
      "    at ChildProcess._handle.onexit (node:internal/child_process:285:19)",
      "    at async runTurn (/Users/someone/projects/hub/apps/server/dist/runs.js:12:3)",
      "Authorization: Bearer abcdefghijklmnop1234567890",
      "ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
      "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 and xoxb-1234567890-abcdefghij",
      "GITHUB_TOKEN='secret value here' commit 0123456789abcdef0123456789abcdef01234567",
      "/home/runner/work and C:\\Users\\someone\\AppData"
    ].join("\n");
    const out = sanitizeDetail(planted);
    expect(out).not.toMatch(/someone|runner|sk-ant|ghp_|xoxb-|abcdefghijklmnop1234567890|secret value|0123456789abcdef0123/);
    expect(out).not.toMatch(/^\s+at /m);
    expect(out).toContain("spawn ~/.local/bin/claude ENOENT");
    expect(out).toContain("Bearer •••");
    expect(out).toContain("ANTHROPIC_API_KEY=•••");
    expect(sanitizeDetail("x".repeat(5000)).length).toBeLessThanOrEqual(1200);
  });

  it("the card's Details are sanitized before they render", () => {
    const parsed = classifyRunError("spawn /Users/someone/bin/agy ENOENT\n    at f (/Users/someone/x.js:1:1)", { agent: "antigravity" });
    expect(parsed.rawDetail).toBe("spawn ~/bin/agy ENOENT");
    expect(parsed.headline).toBe("Antigravity is not installed on the Mac");
  });

  it("says why an engine cannot run in one plain sentence, inventing nothing", () => {
    expect(plainEngineReason("claude", CONFIG_DIR, "Claude Code")).toBe("Claude is not set up for your personal account on the Mac.");
    expect(plainEngineReason("codex", "Codex app-server exited (code 1)")).toBe("Codex stopped on the Mac.");
    expect(plainEngineReason("antigravity", "spawn agy ENOENT")).toBe("Antigravity is not installed on the Mac.");
    expect(plainEngineReason("codex", "Not logged in")).toBe("Codex needs you to sign in on the Mac.");
    expect(plainEngineReason("codex", "something odd")).toBe("Codex is not available on the Mac.");
    expect(plainEngineReason("codex", undefined)).toBe("Codex is not available on the Mac.");
  });
});

describe("F42: what an engine can do now", () => {
  const agents = [
    agent({ id: "claude", available: false, unavailableReason: CONFIG_DIR }),
    agent({ id: "codex", displayName: "Codex", available: true }),
    agent({ id: "antigravity", displayName: "Antigravity", available: true })
  ];

  it("holds only on confirmed trouble; unknown never blocks", () => {
    const claude = engineCapability("claude", { agents });
    expect(holdsDispatch(claude)).toBe(true);
    expect(claude.state === "unavailable" && claude.reason).toBe("Claude is not set up for your personal account on the Mac.");
    expect(engineCapability("codex", { agents }).state).toBe("ready");
    // Telemetry never read, an engine the hub did not list, a persona, the Mac not answering: unknown.
    expect(engineCapability("claude", { agents: null }).state).toBe("unknown");
    expect(engineCapability("grok", { agents }).state).toBe("unknown");
    expect(engineCapability("claude", { agents, hubAnswers: false }).state).toBe("unknown");
    // Claude's own sign-in: signed out holds; a failed check does not.
    const signedIn = [agent({ id: "claude" })];
    expect(engineCapability("claude", { agents: signedIn, claudeSignIn: "missing" })).toMatchObject({ state: "unavailable", signIn: true });
    expect(engineCapability("claude", { agents: signedIn, claudeSignIn: "unknown" }).state).toBe("ready");
    expect(engineCapability("claude", { agents: signedIn, claudeSignIn: "unavailable" }).state).toBe("ready");
  });

  it("names ready alternatives only, Codex included and never preselected ahead of the others", () => {
    const cap = (id: string) => engineCapability(id, { agents });
    expect(readyAlternatives("claude", cap)).toEqual(["antigravity", "codex"]);
    expect(readyAlternatives("antigravity", cap)).toEqual(["codex"]);
    expect(readyAlternatives("codex", (id) => engineCapability(id, { agents: [agent({ id: "claude" }), agent({ id: "codex", displayName: "Codex" })] }))).toEqual(["claude"]);
    // Unknown is not offered as a way on: a hand-off is offered only where it is known to work.
    expect(readyAlternatives("claude", (id) => engineCapability(id, { agents: null }))).toEqual([]);
  });

  it("Start building waits with the reason, and Enter on the card does not approve", () => {
    const html = renderToStaticMarkup(createElement(KickoffPlanCard, {
      plan: { v1Summary: "Week two", startingStep: "Monday", nextSteps: ["Wednesday"] },
      busy: false, buildStarted: false, hasUnansweredQuestions: false, waiting: true, mode: "edit", canStartBuild: true,
      buildHeld: "Claude is not set up for your personal account on the Mac.",
      onStartBuilding: () => undefined, defaultOpen: true
    }));
    expect(html).toMatch(/data-plan-approve="true" disabled=""/);
    expect(html).toContain("Claude is not set up for your personal account on the Mac.");
  });

  it("the bar's hold says why, keeps the draft and offers the fix and each ready engine", () => {
    const html = renderToStaticMarkup(createElement(EngineHold, {
      reason: "Claude is not set up for your personal account on the Mac.",
      alternatives: ["antigravity", "codex"], note: "Your draft stays here.", onChoose: () => undefined, onFix: () => undefined
    }));
    const words = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    expect(words).toBe("Claude is not set up for your personal account on the Mac. Your draft stays here. Open Health Use Antigravity Use Codex");
  });
});

const base = { threadId: "t1", createdAt: "2026-12-19T10:00:00.000Z" };
function list(messages: ThreadMessage[], extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(createElement(MessageList, {
    messages, calm: true, pendingGrokRequests: [], personas: [], busy: false, streamingMessageId: null,
    preserveAnchorDuringToggle: (_p: HTMLElement | null, toggle: () => void) => toggle(),
    onHandoff: async () => undefined, onCaptureFromMessage: async () => undefined, onSubmitGrokReply: async () => undefined,
    onOpenFileDiff: () => undefined, onOpenOutput: () => undefined, onAnswerQuestions: async () => undefined,
    onRunErrorAction: () => undefined, onOpenHealth: () => undefined,
    recoveryCapability: () => ({ canRun: true, alternatives: ["Codex"] }),
    ...extra
  }));
}
const failed = { ...base, id: "a1", role: "assistant", agent: "claude", content: "", metadata: { error: "401 unauthorized" } } as ThreadMessage;
const ask = { ...base, id: "u1", role: "user", content: "Sync the practice log." } as ThreadMessage;

describe("S11: an old failure is a record once a later turn went on", () => {
  it("draws the old card with its reason and Details, and nothing that could send", () => {
    const later = [ask, failed,
      { ...base, id: "u2", role: "user", content: "Sync the practice log." } as ThreadMessage,
      { ...base, id: "a2", role: "assistant", agent: "codex", content: "Synced.", metadata: { handoff: { fromAgent: "claude", toAgent: "codex" } } } as ThreadMessage];
    const html = list(later);
    const card = html.slice(html.indexOf("data-recovery-card"));
    expect(html).toContain("data-recovery-superseded");
    expect(card).toContain("Details");
    expect(html).not.toMatch(/data-recovery-action="(retry|continue_session|handoff|ask_other_agent)"/);
    expect(html).not.toContain("data-recovery-more");
    expect(supersededFailures(later)).toEqual(new Set(["a1"]));
  });

  it("keeps the latest failure actionable, and its card names who can take the turn", () => {
    const html = list([ask, failed]);
    expect(html).not.toContain("data-recovery-superseded");
    expect(html).toContain('data-recovery-action="retry"');
    expect(html).toContain("Codex can take this turn.");
  });

  it("at the tap, only the thread's latest turn may act (a newer turn from anywhere wins)", () => {
    expect(failureIsCurrent([ask, failed], "a1")).toBe(true);
    expect(failureIsCurrent([ask, failed, { ...ask, id: "u2" }], "a1")).toBe(false);
    expect(failureIsCurrent([ask, failed, { ...failed, id: "a2" }], "a1")).toBe(false);
    expect(failureIsCurrent([ask], heldFailureId("u1"))).toBe(true);
    expect(failureIsCurrent([ask, failed], heldFailureId("u1"))).toBe(false);
  });

  it("offers no Retry on an engine the hub calls unavailable (F42)", () => {
    const html = list([ask, failed], { recoveryCapability: () => ({ canRun: false, alternatives: [] }) });
    expect(html).not.toMatch(/data-recovery-action="(retry|continue_session)"/);
    expect(html).toContain('data-recovery-action="health"');
  });
});

describe("F47: a failure the hub holds without a saved reply", () => {
  it("draws the same card under the message, with Retry, and invents no cause", () => {
    const html = list([ask], { heldFailure: { reason: "The hub restarted during the run", agent: "antigravity" }, onDismissFailure: () => undefined });
    expect(html).toContain("data-held-failure");
    expect(html).toContain("The run stopped when the hub restarted");
    expect(html).toContain('data-recovery-action="retry"');
    expect(html).toContain('data-recovery-action="dismiss"');
    expect(html).not.toMatch(/Antigravity (hit|is|needs)/);
  });

  it("draws nothing extra while a reply exists or a run is on", () => {
    expect(list([ask, failed], { heldFailure: { reason: "x", agent: "claude" } })).not.toContain("data-held-failure");
    expect(list([ask], { heldFailure: { reason: "x", agent: "claude" }, busy: true })).not.toContain("data-held-failure");
  });

  it("puts the hub's own line in Details unless it only repeats an older turn's failure", () => {
    expect(heldFailureCopy("The run failed", { repeatsEarlier: false })).toEqual({ headline: "The run stopped before replying", summary: "No reply was saved for this message.", detail: "The run failed" });
    expect(heldFailureCopy(CONFIG_DIR.slice(0, 120), { repeatsEarlier: true }).detail).toBe("The hub saved no reply for this message.");
  });
});

// Review of session 16, item 3: a failure the hub holds is not shown while a turn runs there.
describe("held failure while another device runs a turn", () => {
  it("shows no held failure while a run is active or the hub says working", () => {
    expect(showsHeldFailure({ status: "working", failed: "The hub restarted during the run" }, false)).toBe(false);
    expect(showsHeldFailure({ status: "error" }, true)).toBe(false);
    expect(showsHeldFailure({ status: "error" }, false)).toBe(true);
    expect(showsHeldFailure({ status: "idle", failed: "The run failed" }, false)).toBe(true);
    expect(showsHeldFailure(undefined, false)).toBe(false);
  });
});

// Review of session 16, item 5: the status says the hold once, as the bar does.
describe("plan status while Start building is held", () => {
  const input = { streaming: false, activity: [], hasError: false, errorRecoverable: false, pendingQuestions: 0, isPendingGrok: false, recentlyFinished: false, changedFiles: 0, planWaiting: true };
  it("says the plan waits for the engine, not only that it waits for approval", () => {
    const held = calmStatus({ ...input, planHeld: "Claude" });
    expect(held.kind).toBe("needs-you");
    expect(held.text).toBe("Needs you · Plan waits: Claude cannot run");
    expect(held.announce).toBe("Needs you. The plan waits: Claude cannot run on the Mac.");
    expect(calmStatus(input).text).toBe("Needs you · Plan waiting for your approval");
  });
});

// Re-review of 16, item 2 (AGENTS.md): Codex is picked by hand, never offered first.
describe("Codex is never the preselected recovery target", () => {
  it("leaves Codex unpressed in the bar's hold when it is the only ready engine", () => {
    const html = renderToStaticMarkup(createElement(EngineHold, { reason: "Claude is not set up for your personal account on the Mac.", alternatives: ["codex"], onChoose: () => undefined, onFix: () => undefined }));
    expect(html).toContain("Use Codex");
    expect(html).not.toContain("btn-primary");
  });
  it("preselects the first engine that is not Codex, and nothing when only Codex is left", () => {
    expect(defaultHandoffTarget(["antigravity", "codex"], undefined)).toBe("antigravity");
    expect(defaultHandoffTarget(["codex"], undefined)).toBeUndefined();
    expect(defaultHandoffTarget(["codex"], "codex")).toBe("codex");
    expect(defaultHandoffTarget(["antigravity", "codex"], "codex")).toBe("codex");
    expect(defaultHandoffTarget(["antigravity"], "codex")).toBe("antigravity");
  });
});

// Re-review of 16, item 4: a queued follow-up the hub gate kept back was not sent.
describe("a queued follow-up the hub gate kept back", () => {
  const item = { id: "q1", text: "And the restore keys", agent: "claude", threadId: "t1" } as QueuedPrompt;
  it("stays queued, not unconfirmed, when nothing left the page", () => {
    const next = queuedAfterNotAccepted(item, { status: 503, code: "hub_unreachable" });
    expect(next.unconfirmed).toBeFalsy();
    expect(next.paused).toBeFalsy();
  });
  it("is unconfirmed when the send may have reached the hub", () => {
    expect(queuedAfterNotAccepted(item, { status: undefined, code: undefined })).toMatchObject({ paused: true, unconfirmed: true });
  });
});
