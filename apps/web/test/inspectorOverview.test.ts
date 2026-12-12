import { describe, expect, it } from "vitest";
import type { AgentTelemetry, FileChangeSummary, GitStatusResult, ThreadMessage } from "../src/types.ts";
import {
  changesSummary,
  contextSummary,
  healthSummary,
  lastTurnChangedFiles
} from "../src/utils/inspectorOverview.ts";

const file = (path: string, additions: number, deletions: number): FileChangeSummary => ({
  path,
  status: "M",
  staged: false,
  unstaged: true,
  untracked: false,
  additions,
  deletions
});

const status = (files: FileChangeSummary[], extra: Partial<GitStatusResult> = {}): GitStatusResult => ({
  branch: "main",
  clean: files.length === 0,
  ahead: 0,
  behind: 0,
  worktreePath: null,
  worktreeBranch: null,
  isWorktree: false,
  files,
  changedCount: files.length,
  ...extra
});

const msg = (role: ThreadMessage["role"], changedFiles?: FileChangeSummary[], pending = false): ThreadMessage => ({
  id: Math.random().toString(36),
  threadId: "t1",
  role,
  agent: role === "assistant" ? "claude" : null,
  content: "",
  metadata: { changedFiles, ...(pending ? { pending } : {}) } as ThreadMessage["metadata"],
  createdAt: new Date().toISOString()
});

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
  it("Changes sums the numstat counts and counts files the last turn touched", () => {
    const files = [file("src/cache.ts", 40, 8), file("ci.yml", 12, 3), file("README.md", 4, 0)];
    const s = changesSummary(status(files), [file("src/cache.ts", 40, 8), file("gone.ts", 1, 0)]);
    expect(s.counts).toBe("+56 −11");
    expect(s.line).toBe("3 files · 1 in last turn");
    expect(changesSummary(status([file("a.ts", 1, 0)])).line).toBe("1 file");
  });

  it("Changes says clean, or how many commits wait to merge", () => {
    expect(changesSummary(status([])).line).toBe("No changes");
    expect(changesSummary(null).counts).toBeNull();
    const merged = changesSummary(status([], { isWorktree: true, aheadCommits: 3 }));
    expect(merged.line).toBe("Clean · 3 commits to merge");
  });

  it("the last turn is the newest finished assistant message", () => {
    const a = [file("a.ts", 1, 0)];
    const b = [file("b.ts", 1, 0)];
    expect(lastTurnChangedFiles([msg("assistant", a), msg("user"), msg("assistant", b)])).toEqual(b);
    expect(lastTurnChangedFiles([msg("assistant", a), msg("assistant", b, true)])).toEqual(a);
    expect(lastTurnChangedFiles([msg("assistant", a), msg("assistant")])).toEqual([]);
    expect(lastTurnChangedFiles([])).toEqual([]);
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

  it("Health shows a Claude guard alarm even in a thread on another agent (ADR 0051)", () => {
    const alarmed = agent({
      alerts: [{ id: "bare-default", level: "error", title: "Claude Code now runs -p in bare mode", line: "Turns are stopped.", since: "2026-12-11T10:00:00Z" }]
    });
    const h = healthSummary({ agents: [alarmed], runningCount: 0, activeAgentId: "antigravity" });
    expect(h).toMatchObject({ tone: "error", line: "Claude Code now runs -p in bare mode. Turns are stopped." });
  });
});

it("keeps index-only work distinct from clean, stale and unavailable", () => {
  const canceled = { ...status([]), clean: false, staged: [file("one", 1, 1)] };
  expect(changesSummary(canceled)).toMatchObject({ files: 0, counts: null, line: "No net changes · 1 staged" });
  expect(changesSummary(canceled, [], "offline").line).toContain("Stale");
  expect(changesSummary(null, [], "gone").line).toContain("Unavailable");
  const mixed = { ...canceled, files: [file("one", 1, 1)] };
  expect(changesSummary(mixed)).toMatchObject({ files: 1, counts: "+1 −1" });
});
