import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageList } from "../src/components/MessageList.tsx";
import { ResearchCard, deriveResearchDisplayState } from "../src/components/ResearchCard.tsx";
import type { ResearchRunRecord, RunOutputRecord, ThreadMessage } from "../src/types.ts";

function makeRun(overrides: Partial<ResearchRunRecord> = {}): ResearchRunRecord {
  return {
    id: "2026-12-14-premium-motion-feel-a1b2c3",
    threadId: "thread-1",
    workspaceId: "ws-1",
    messageId: "msg-1",
    sentBy: "claude",
    depth: "standard",
    title: "Premium motion feel: what makes a hybrid app feel native in 2026",
    area: "ux",
    topic: "premium-motion-feel",
    parent: null,
    agentPrompt: "Research iOS hybrid scroll and spring physics.",
    sentPrompt: "Research iOS hybrid scroll and spring physics.\n\n## Report format (required)\n...",
    briefIncluded: false,
    status: "sent",
    note: null,
    chatUrl: null,
    planSeen: false,
    planText: null,
    startedAt: "2026-12-14T09:00:00.000Z",
    retryAnchorAt: null,
    researchSeenAt: null,
    nextCollectAt: "2026-12-14T09:15:00.000Z",
    finishedAt: null,
    folder: null,
    ledgerPrefix: null,
    claimsCount: null,
    claimsError: null,
    error: null,
    outputId: null,
    decisionMessageId: null,
    prBranch: null,
    prNumber: null,
    prUrl: null,
    prStatus: null,
    prError: null,
    createdAt: "2026-12-14T09:00:00.000Z",
    updatedAt: "2026-12-14T09:00:00.000Z",
    ...overrides
  };
}

function makeOutput(): RunOutputRecord {
  return {
    id: "out-research-1",
    runId: "research-2026-12-14-premium-motion-feel-a1b2c3",
    workspaceId: "ws-1",
    threadId: "thread-1",
    messageId: "msg-sys-1",
    agent: "hub",
    kind: "report",
    title: "Premium motion feel: what makes a hybrid app feel native in 2026",
    filename: "2026-12-14-ux-premium-motion-feel.md",
    relPath: "2026-12-14-ux-premium-motion-feel.md",
    mimeType: "text/markdown; charset=utf-8",
    sizeBytes: 2400,
    previewText: "Hybrid apps feel native when scrolling, springs and touch response match the platform.",
    createdAt: "2026-12-14T09:31:00.000Z"
  };
}

describe("ResearchCard", () => {
  it("derives all five display states cleanly", () => {
    expect(deriveResearchDisplayState(makeRun({ status: "sent" }))).toBe("sent");
    expect(deriveResearchDisplayState(makeRun({ status: "researching", planSeen: true, note: null }))).toBe("plan_started");
    expect(
      deriveResearchDisplayState(makeRun({ status: "researching", planSeen: true, note: "Researching 38 websites" }))
    ).toBe("researching");
    expect(deriveResearchDisplayState(makeRun({ status: "ready" }))).toBe("ready");
    expect(deriveResearchDisplayState(makeRun({ status: "failed" }))).toBe("failed");
  });

  it("renders Sent, Plan started, Researching, Report ready, and Failed states with weekly count", () => {
    const sentHtml = renderToStaticMarkup(createElement(ResearchCard, { run: makeRun(), weeklyRuns: 1 }));
    expect(sentHtml).toContain("Sent");
    expect(sentHtml).toContain("1 run this week");
    expect(sentHtml).toContain("Waiting for the Gemini Grok Bot");

    const planHtml = renderToStaticMarkup(
      createElement(ResearchCard, {
        run: makeRun({
          status: "researching",
          depth: "max",
          planSeen: true,
          planText: "(1) Find native iOS scroll specs."
        }),
        weeklyRuns: 3
      })
    );
    expect(planHtml).toContain('data-research-state="plan_started"');
    expect(planHtml).toContain("Max");
    expect(planHtml).toContain("3 runs this week");
    expect(planHtml).toContain('aria-expanded="false"');

    const researchingHtml = renderToStaticMarkup(
      createElement(ResearchCard, {
        run: makeRun({
          status: "researching",
          planSeen: true,
          planText: "(1) Find native iOS scroll specs.",
          note: "Researching 38 websites: comparing scroll physics",
          chatUrl: "https://gemini.google.com/app/1a2b3c4d5e6f"
        }),
        weeklyRuns: 3
      })
    );
    expect(researchingHtml).toContain('data-research-state="researching"');
    expect(researchingHtml).toContain("Researching 38 websites: comparing scroll physics");
    expect(researchingHtml).toContain("Open in Gemini");

    const readyHtml = renderToStaticMarkup(
      createElement(ResearchCard, {
        run: makeRun({
          status: "ready",
          planSeen: true,
          planText: "(1) Find native iOS scroll specs.",
          folder: "2026-12-14-ux-premium-motion-feel",
          claimsCount: 5,
          outputId: "out-research-1",
          prNumber: 105,
          prUrl: "https://github.com/kljajic-luka/luka-hub/pull/105",
          prStatus: "merged"
        }),
        weeklyRuns: 3,
        linkedOutput: makeOutput(),
        onOpenOutput: () => undefined
      })
    );
    expect(readyHtml).toContain('data-research-state="ready"');
    expect(readyHtml).toContain("2026-12-14-ux-premium-motion-feel");
    expect(readyHtml).toContain("5 claims parsed");
    expect(readyHtml).toContain("PR #105 · Merged");
    expect(readyHtml).toContain("2026-12-14-ux-premium-motion-feel.md");

    const failedHtml = renderToStaticMarkup(
      createElement(ResearchCard, {
        run: makeRun({
          status: "failed",
          error: "Deep Research is unavailable right now."
        }),
        weeklyRuns: 2,
        onCollectAgain: () => undefined
      })
    );
    expect(failedHtml).toContain('data-research-state="failed"');
    expect(failedHtml).toContain("Deep Research is unavailable right now.");
    expect(failedHtml).toContain("Collect again");
    expect(failedHtml).toContain("Copy prompt for the Gemini app");
  });

  it("replaces multiple research status notices in MessageList with a single ResearchCard", () => {
    const run = makeRun({ status: "researching", note: "Reading 12 sources" });
    const messages: ThreadMessage[] = [
      {
        id: "m1",
        threadId: "thread-1",
        role: "system",
        agent: "hub",
        content: "Deep Research sent",
        metadata: { researchRun: run.id, researchEvent: "sent", researchStatus: "sent" },
        createdAt: "2026-12-14T09:00:00.000Z"
      },
      {
        id: "m2",
        threadId: "thread-1",
        role: "system",
        agent: "hub",
        content: "Deep Research started",
        metadata: { researchRun: run.id, researchEvent: "researching", researchStatus: "researching" },
        createdAt: "2026-12-14T09:04:00.000Z"
      }
    ];
    const html = renderToStaticMarkup(
      createElement(MessageList, {
        messages,
        pendingGrokRequests: [],
        personas: [],
        busy: false,
        streamingMessageId: null,
        preserveAnchorDuringToggle: (_el, fn) => fn(),
        onHandoff: async () => undefined,
        onCaptureFromMessage: async () => undefined,
        onSubmitGrokReply: async () => undefined,
        onOpenFileDiff: () => undefined,
        onOpenOutput: () => undefined,
        onAnswerQuestions: async () => undefined,
        researchRuns: [run],
        researchWeeklyRuns: 2
      })
    );
    const cardMatches = html.match(/data-research-card=/g) ?? [];
    expect(cardMatches).toHaveLength(1);
    expect(html).toContain("Reading 12 sources");
  });
});
