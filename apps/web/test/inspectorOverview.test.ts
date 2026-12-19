import { describe, expect, it } from "vitest";
import type { AgentTelemetry } from "../src/types.ts";
import { selectScope } from "../src/utils/changesReview.ts";
import { publication, row, uncommitted, view } from "./changesFixture.ts";
import {
  changesSummary,
  contextSummary,
  healthSummary
} from "../src/utils/inspectorOverview.ts";

const agent = (over: Partial<AgentTelemetry>): AgentTelemetry => ({
  id: "claude",
  displayName: "Claude",
  capabilities: [],
  stub: false,
  mode: "cli",
  available: true,
  turns: 3,
  rateLimitedCount: 0,
  errorCount: 0,
  totalContextChars: 0,
  totalOutputChars: 0,
  lastStatus: "ok",
  lastSignalCode: null,
  lastCooldownUntil: null,
  lastHint: null,
  suggestedHandoffTo: null,
  lastUsedAt: null,
  pendingCount: 0,
  statusLabel: "Ready",
  ...over
});

describe("Session overview headlines (ADR 0048 D2)", () => {
  it("Changes names the selected comparison with its own totals", () => {
    const p = publication();
    expect(changesSummary(selectScope("thread", p), p)).toMatchObject({ files: 5, counts: "+10 −5", line: "This thread · 5 files · 1 in last turn" });
    expect(changesSummary(selectScope("uncommitted", p), p)).toMatchObject({ files: 2, counts: "+2 −0", line: "Uncommitted · 2 files · 1 in last turn" });
    expect(changesSummary(selectScope("last", p), p)!.line).toBe("Last turn · 1 file");
  });

  it("Changes says when nothing changed, how many commits wait to merge, and shimmers while loading", () => {
    const p = publication({ uncommitted: uncommitted([]), thread: { state: "ready", view: view("t", []) }, last: null, aheadCommits: 3 });
    expect(changesSummary(selectScope("thread", p), p)).toMatchObject({ counts: null, line: "This thread · No changes · 3 commits to merge" });
    expect(changesSummary(selectScope("thread", null), null)).toBeNull();
    const blocked = { ...row(".env.example", 0, 0), label: "Protected" };
    const mixed = publication({ uncommitted: uncommitted([blocked, row("d")]) });
    expect(changesSummary(selectScope("uncommitted", mixed), mixed)).toMatchObject({ files: 2, partial: true, counts: "+1 −0, partial" });
    const only = publication({ uncommitted: uncommitted([blocked]) });
    expect(changesSummary(selectScope("uncommitted", only), only)).toMatchObject({ files: 1, counts: "not counted", line: "Uncommitted · 1 file · 1 in last turn" });
    expect(changesSummary(null, null)!.line).toBe("No changes");
  });

  it("Context shows the same % as the composer ring", () => {
    expect(contextSummary({ usedTokens: 84_000, windowTokens: 200_000, fraction: 0.42, memoryFiles: 3 })).toEqual({
      percent: 42,
      line: "84K of 200K · 3 memory files"
    });
    expect(contextSummary({ usedTokens: null, windowTokens: null, fraction: 0, memoryFiles: 1 })).toEqual({
      percent: null,
      line: "Nothing loaded yet · 1 memory file"
    });
  });

  it("Health is one line when everything is OK", () => {
    expect(healthSummary({ agents: [agent({})], runningCount: 2, activeAgentId: "claude" })).toEqual({
      tone: "ok",
      line: "All OK · 2 agents running",
      problems: []
    });
    expect(healthSummary({ agents: [], runningCount: 0 }).line).toBe("All OK");
  });

  it("Health ignores agents this thread doesn't use, and leads with the worst problem", () => {
    const grok = agent({ id: "grok", displayName: "Grok", available: false, unavailableReason: "No webhook" });
    expect(healthSummary({ agents: [agent({}), grok], runningCount: 0, activeAgentId: "claude" }).tone).toBe("ok");
    const now = Date.parse("2026-12-11T12:00:00Z");
    const limited = agent({ lastStatus: "rate_limited", lastCooldownUntil: "2026-12-11T12:30:00Z" });
    const h = healthSummary({ agents: [limited], runningCount: 0, activeAgentId: "claude", threadError: "The model rate-limited the run", contextPercent: 85, now });
    expect(h.tone).toBe("error");
    expect(h.line).toBe("Last run failed: The model rate-limited the run");
    expect(h.problems.map((p) => p.tone)).toEqual(["error", "warn", "warn"]);
    expect(healthSummary({ agents: [limited], runningCount: 0, now: now + 3_600_000 }).tone).toBe("ok");
  });

  it("F44: never All OK on unknown or conflicting evidence; the Mac connection apart from the engines", () => {
    // The audit's card: telemetry never read, or the selected engine missing from it.
    expect(healthSummary({ agents: null, runningCount: 0, activeAgentId: "claude" })).toMatchObject({ tone: "unknown", line: "Checking…" });
    expect(healthSummary({ agents: [], runningCount: 0, activeAgentId: "claude" })).toMatchObject({ tone: "unknown", line: "Engine status unknown" });
    // Claude Code unavailable one tap deeper: the card names it, in plain words (F43).
    const down = agent({ available: false, unavailableReason: "Not signed in" });
    expect(healthSummary({ agents: [down], runningCount: 0, activeAgentId: "claude" })).toMatchObject({ tone: "warn", line: "Claude needs you to sign in on the Mac" });
    const setup = agent({ available: false, unavailableReason: "CLAUDE_CONFIG_DIR points at the host default ~/.claude. Set CLAUDE_CONFIG_DIR to a dedicated personal dir." });
    expect(healthSummary({ agents: [setup], runningCount: 0, activeAgentId: "claude" }).line).toBe("Claude is not set up for your personal account on the Mac");
    // An engine the thread runs now counts even when another one is selected.
    const codex = agent({ id: "codex", displayName: "Codex", readinessError: "Codex app-server exited" });
    expect(healthSummary({ agents: [agent({}), codex], runningCount: 1, activeAgentId: "claude", usedAgentIds: ["codex"] }).line)
      .toBe("Codex is not ready on the Mac");
    // Claude's own sign-in: signed out is a problem.
    expect(healthSummary({ agents: [agent({})], runningCount: 0, activeAgentId: "claude", claudeSignIn: "missing" }).line).toBe("Claude is signed out");
    // A Mac that does not answer is the one problem, and no engine is blamed for it.
    const lost = healthSummary({ agents: [down], runningCount: 0, activeAgentId: "claude", hub: { kind: "lost", host: "Mac" } });
    expect(lost).toMatchObject({ tone: "error", line: "Mac unreachable" });
    expect(JSON.stringify(lost)).not.toContain("Claude");
    expect(healthSummary({ agents: [agent({})], runningCount: 0, activeAgentId: "claude", hub: { kind: "back", host: "Hub" } }).tone).toBe("unknown");
    expect(healthSummary({ agents: [agent({})], runningCount: 0, activeAgentId: "claude", hub: { kind: "ok", host: "Mac" } }).line).toBe("All OK");
  });

  it("F44: an unread Claude sign-in is not All OK in a thread that uses Claude, and stays out of others", () => {
    const unread = healthSummary({ agents: [agent({})], runningCount: 0, activeAgentId: "claude", claudeSignIn: "unknown" });
    expect(unread).toMatchObject({ tone: "unknown", line: "Claude sign-in not checked" });
    expect(unread.line).not.toContain("All OK");
    expect(healthSummary({ agents: [agent({})], runningCount: 0, activeAgentId: "claude", claudeSignIn: "ready" }).line).toBe("All OK");
    const other = agent({ id: "codex", displayName: "Codex" });
    expect(healthSummary({ agents: [agent({}), other], runningCount: 0, activeAgentId: "codex", claudeSignIn: "unknown" }).line).toBe("All OK");
  });

  it("F44: Claude mid sign-in needs you, and a sign-in not read yet is Checking, never All OK", () => {
    const at = (claudeSignIn: string) => healthSummary({ agents: [agent({})], runningCount: 0, activeAgentId: "claude", claudeSignIn });
    expect(at("waiting")).toMatchObject({ tone: "warn", line: "Claude sign-in needs you" });
    expect(at("confirm")).toMatchObject({ tone: "warn", line: "Claude sign-in needs you" });
    expect(at("checking")).toMatchObject({ tone: "unknown", line: "Checking…" });
    // The hub answered that it does not manage Claude's sign-in: no evidence either way.
    expect(at("unavailable").line).toBe("All OK");
    const other = agent({ id: "codex", displayName: "Codex" });
    expect(healthSummary({ agents: [agent({}), other], runningCount: 0, activeAgentId: "codex", claudeSignIn: "waiting" }).line).toBe("All OK");
  });

  it("Health shows a Claude guard alarm even in a thread on another agent (ADR 0051)", () => {
    const alarmed = agent({
      alerts: [{ id: "bare-default", level: "error", title: "Claude Code now runs -p in bare mode", line: "Turns are stopped.", since: "2026-12-11T10:00:00Z" }]
    });
    const h = healthSummary({ agents: [alarmed], runningCount: 0, activeAgentId: "antigravity" });
    expect(h).toMatchObject({ tone: "error", line: "Claude Code now runs -p in bare mode. Turns are stopped." });
  });
});

it("keeps index-only work distinct from clean, stale, held and unavailable", () => {
  const p = publication({ uncommitted: uncommitted([], { clean: false, staged: [row("one", 1, 1, "staged")] }), last: null });
  const line = (scope: "thread" | "uncommitted", value: typeof p | null, error?: string) => changesSummary(selectScope(scope, value, error), value)!.line;
  expect(changesSummary(selectScope("uncommitted", p), p)).toMatchObject({ files: 0, counts: null, line: "Uncommitted · No net changes · 1 staged" });
  expect(line("uncommitted", p, "offline")).toContain("Stale");
  expect(line("uncommitted", null, "gone")).toContain("Unavailable");
  expect(line("thread", publication({ thread: { state: "legacy", view: null } }))).toContain("Unavailable");
  expect(line("thread", publication({ thread: { state: "moved", view: view("t", [row("a")]) } }))).toContain("Base changed");
});

it("names a mixed preview without reporting an old zero as the current thread total", () => {
  const p = publication({ thread: { state: "moved", view: view("old", []), preview: view("live", [row("incoming"), row("mine")]) }, last: null });
  const held = selectScope("thread", p);
  expect(held.view).toBeNull();
  expect(held.note).toContain("2 files, 2 additions");
  expect(changesSummary(held, p)).toMatchObject({ counts: null, line: "This thread · Base changed · 2 files in preview" });
});
