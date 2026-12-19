import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CompanyHub } from "../src/components/CompanyHub.tsx";
import { KickoffPlanCard } from "../src/components/KickoffPlanCard.tsx";
import { MessageList } from "../src/components/MessageList.tsx";
import { StartProjectCard } from "../src/components/StartProjectCard.tsx";
import type { AccountSnapshot, AgentTelemetry, KickoffPlanData, ThreadMessage } from "../src/types.ts";
import { buildKickoffBuildPrompt, hasKickoffBuildStarted, pickCodingTeammate, pickDefaultTeammate, resolveTeammateChoices } from "../src/utils/dayOne.ts";

const makeAgent = (id: string, available: boolean, overrides: Partial<AgentTelemetry> = {}): AgentTelemetry => ({
  id,
  displayName: id === "antigravity" ? "Antigravity" : id === "claude" ? "Claude Code" : "Grok Bot",
  capabilities: ["chat", "code"],
  stub: id === "grok",
  mode: "cli",
  available,
  statusLabel: available ? "Ready" : "Unavailable",
  turns: 0,
  rateLimitedTurns: 0,
  errorTurns: 0,
  lastStatus: available ? "ok" : "error",
  lastUsedAt: null,
  lastHint: null,
  suggestedHandoffTo: null,
  ...overrides
});

const makeAccount = (agent: "antigravity" | "claude", usedFraction: number, activeLabel?: string): AccountSnapshot => ({
  agent,
  displayName: agent === "antigravity" ? "Antigravity" : "Claude Code",
  available: true,
  models: [],
  selection: { model: "default", effort: "medium" },
  ...(agent === "antigravity" && activeLabel
    ? {
        activeAccount: 1,
        agyAccounts: [{
          slot: 1, label: activeLabel, email: "luka@example.com", signedIn: true, active: true,
          quota: { source: "agy", updatedAt: "2026-12-08T10:00:00.000Z", activeGroup: "Gemini", groups: [] }
        }]
      }
    : {}),
  quota: {
    source: "cli",
    updatedAt: "2026-12-08T10:00:00.000Z",
    activeGroup: "Primary",
    groups: [{ name: "Primary", windows: [{ window: "5h", label: "5h", usedFraction }] }]
  }
});

describe("Day one teammate selection", () => {
  it("prefers healthy Antigravity with active account badge when both coding teammates are ready", () => {
    const choices = resolveTeammateChoices(
      [makeAgent("antigravity", true), makeAgent("claude", true), makeAgent("grok", true)],
      [makeAccount("antigravity", 0.25, "A1"), makeAccount("claude", 0.1)]
    );
    expect(choices[0]).toMatchObject({ id: "antigravity", subtitle: "Ready · A1", tone: "ok" });
    expect(pickDefaultTeammate(choices)).toBe("antigravity");
  });

  it("allows a manual Codex pick but never defaults to Codex, even as the only ready engine", () => {
    const agents = [makeAgent("antigravity", false), makeAgent("claude", false), makeAgent("codex", true)];
    const choices = resolveTeammateChoices(agents, []);
    expect(choices.find((choice) => choice.id === "codex")).toMatchObject({ available: true });
    expect(pickDefaultTeammate(choices)).not.toBe("codex");
    expect(pickCodingTeammate(agents)).toBeNull();
    expect(resolveTeammateChoices([], []).some((choice) => choice.available)).toBe(false);
  });

  it("leaves Grok out when the server does not register it (Grok Bot off)", () => {
    const choices = resolveTeammateChoices([makeAgent("antigravity", true), makeAgent("claude", true)], []);
    expect(choices.map((c) => c.id)).toEqual(["antigravity", "claude"]);
  });

  it("falls back to Claude when Antigravity is unavailable or low on quota", () => {
    const unavail = resolveTeammateChoices(
      [makeAgent("antigravity", false, { unavailableReason: "Sign in to Google AI Pro first." }), makeAgent("claude", true), makeAgent("grok", true)],
      [makeAccount("claude", 0.2)]
    );
    // Plain words (ADR 0075 F43): the hub's own sentence stays in Health's Details.
    expect(unavail[0]).toMatchObject({ id: "antigravity", available: false, tone: "err", reason: "Antigravity needs you to sign in on the Mac." });
    expect(pickDefaultTeammate(unavail)).toBe("claude");

    const low = resolveTeammateChoices(
      [makeAgent("antigravity", true), makeAgent("claude", true), makeAgent("grok", true)],
      [makeAccount("antigravity", 0.92, "A1"), makeAccount("claude", 0.2)]
    );
    expect(low[0]).toMatchObject({ id: "antigravity", tone: "warn", subtitle: "A1 · 8% left" });
    expect(pickDefaultTeammate(low)).toBe("claude");
  });

  it("falls back to Grok PM when both coding teammates are unavailable", () => {
    const agents = [makeAgent("antigravity", false), makeAgent("claude", false), makeAgent("grok", true)];
    expect(pickDefaultTeammate(resolveTeammateChoices(agents, null))).toBe("grok");
    expect(pickCodingTeammate(agents)).toBeNull();
  });

  it("renders StartProjectCard with teammate picker, readiness status, and 44px touch targets", () => {
    const html = renderToStaticMarkup(createElement(StartProjectCard, {
      prominent: true,
      agents: [makeAgent("antigravity", false, { unavailableReason: "Run agy login first." }), makeAgent("claude", true), makeAgent("grok", true)],
      accounts: [makeAccount("claude", 0.1)],
      onStart: async () => undefined
    }));
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain("First teammate");
    expect(html).toContain("Unavailable");
    expect(html).toContain("Claude");
    expect(html).toContain("Ready");
    expect(html).toContain("min-h-[44px]");
  });

  it("omits the redundant empty Projects card when there are zero projects and zero discovered repos", () => {
    const html = renderToStaticMarkup(createElement(CompanyHub, {
      workspaces: [], discovered: [], threads: [], resumableThreads: [], openedBriefDate: null,
      onBriefVerdictSaved: () => undefined, onResumeThread: () => undefined, brainSyncStatus: null,
      brainSyncBusy: false, lastBrainSyncResult: null, onSyncBrain: async () => undefined,
      onOpenWorkspace: () => undefined, onNewThread: () => undefined, onRegisterRepo: async () => undefined,
      onStartProject: async () => undefined, onSaveRoles: async () => undefined, onOpenBrainTab: () => undefined
    }));
    expect(html).toContain("What do you want to get started?");
    expect(html).not.toContain("No projects yet");
  });
});

describe("Day one kickoff plan card and Step 1 build transition", () => {
  const plan: KickoffPlanData = {
    v1Summary: "A single-page sourdough bakery site with menu and pickup requests.",
    startingStep: "Scaffold index.html and menu.json.",
    nextSteps: ["Add the pickup form.", "Verify mobile layout."]
  };

  it("detects when building has started vs when only kickoff questions were answered", () => {
    const kickoffMsg: ThreadMessage = {
      id: "m-kickoff", threadId: "t-1", role: "assistant", agent: "antigravity", content: "Plan ready.",
      metadata: { kickoffPlan: plan, questions: [{ id: "q1", question: "Pickup hours?", options: [{ label: "9-5", recommended: true }] }], questionAnswers: { q1: "9-5" } },
      createdAt: "2026-12-08T10:00:00.000Z"
    };
    expect(hasKickoffBuildStarted([kickoffMsg], "m-kickoff")).toBe(false);

    const afterReply: ThreadMessage[] = [
      kickoffMsg,
      { id: "m-u1", threadId: "t-1", role: "user", agent: "luka", content: 'My choice for "Pickup hours?": 9-5', metadata: null, createdAt: "2026-12-08T10:01:00.000Z" },
      { id: "m-a2", threadId: "t-1", role: "assistant", agent: "antigravity", content: "Got it.", metadata: null, createdAt: "2026-12-08T10:01:05.000Z" }
    ];
    expect(hasKickoffBuildStarted(afterReply, "m-kickoff")).toBe(false);
    expect(hasKickoffBuildStarted([...afterReply, { id: "m-u2", threadId: "t-1", role: "user", agent: "luka", content: "Let's build step 1.", metadata: null, createdAt: "2026-12-08T10:02:00.000Z" }], "m-kickoff")).toBe(true);
  });

  it("keeps only authored words in the bubble and discloses just the user-facing request", () => {
    const render = (metadata: ThreadMessage["metadata"]) => renderToStaticMarkup(createElement(MessageList, {
      messages: [{ id: "u", threadId: "t-1", role: "user", agent: "luka", content: "Public kickoff template", metadata,
        createdAt: "2026-12-16T00:00:00Z" }],
      pendingGrokRequests: [], personas: [], busy: false, streamingMessageId: null, threadId: "t-1",
      canEdit: true, threadMode: "ask", onHandoff: async () => undefined, onCaptureFromMessage: async () => undefined,
      onCopyForGrok: async () => undefined, onSubmitGrokReply: async () => undefined, onOpenFileDiff: () => undefined,
      onOpenOutput: () => undefined, onSaveWhatWeLearned: () => undefined, onAnswerQuestions: async () => undefined
    }));
    const html = render({ projectStart: { kind: "kickoff", intention: "Our little bakery" }, packedPrompt: "Private context" });
    expect(html).toContain("Our little bakery");
    expect(html).not.toContain("Public kickoff template");
    expect(html).toContain("View full prompt");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Private context");
    const build = render({ projectStart: { kind: "build", planId: "plan" } });
    expect(build).toContain("Start building");
    expect(build).not.toContain("Copy message");
    expect(render(null)).not.toContain("View full prompt");
  });

  it("builds a grounded Step-1 prompt and renders KickoffPlanCard cleanly", () => {
    const prompt = buildKickoffBuildPrompt(plan, [{ question: "Pickup hours?", answer: "9-5" }]);
    expect(prompt).toContain("Scaffold index.html and menu.json.");
    expect(prompt).toContain(plan.v1Summary!);
    expect(prompt).toContain("- Pickup hours? -> 9-5");

    const kickoffMsg: ThreadMessage = {
      id: "m-kickoff", threadId: "t-1", role: "assistant", agent: "claude", content: "Here is your kickoff plan.",
      metadata: { kickoffPlan: plan, runSummary: { summary: "Drafted plan", source: "rules", files: [], checks: [], stepCount: 0 } },
      createdAt: "2026-12-08T10:00:00.000Z"
    };
    const html = renderToStaticMarkup(createElement(MessageList, {
      messages: [kickoffMsg], pendingGrokRequests: [], personas: [], busy: false, streamingMessageId: null,
      threadId: "t-1", canEdit: true, threadMode: "ask", onStartKickoffStep: async () => undefined,
      onHandoff: async () => undefined, onCaptureFromMessage: async () => undefined, onCopyForGrok: async () => undefined,
      onSubmitGrokReply: async () => undefined, onOpenFileDiff: () => undefined, onOpenOutput: () => undefined,
      onSaveWhatWeLearned: () => undefined, onAnswerQuestions: async () => undefined
    }));
    expect(html).toContain("Waiting for your approval");
    expect(html).toContain("Review plan");
    expect(html).toContain("Start building");
    expect(html).toContain("Switches to Edit and builds in a separate copy");
    expect(html).not.toContain("Save what we learned?");

    const startedHtml = renderToStaticMarkup(createElement(KickoffPlanCard, {
      plan, busy: false, buildStarted: true, hasUnansweredQuestions: false, waiting: false, mode: "edit", canStartBuild: true, onStartBuilding: async () => undefined
    }));
    expect(startedHtml).toContain("Plan · Started");
    expect(startedHtml).not.toContain("Start building");
  });
});
