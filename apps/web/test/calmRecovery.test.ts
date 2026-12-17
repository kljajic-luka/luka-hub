import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageList } from "../src/components/MessageList.tsx";
import type { ThreadMessage } from "../src/types.ts";
import { bannerRepeatsCard, calmRecoveryActions, showCalmFailedFooter } from "../src/utils/calmRecovery.ts";
import { classifyRunError } from "../src/utils/runErrors.ts";

type Metadata = NonNullable<ThreadMessage["metadata"]>;

const labels = (raw: string, ctx: Parameters<typeof classifyRunError>[1] = {}, canHandOff = true) =>
  calmRecoveryActions(classifyRunError(raw, ctx), { canHandOff }).map((a) =>
    `${a.kind === "handoff" ? a.label : a.action.label}${(a.kind === "handoff" ? a.primary : a.action.primary) ? "*" : ""}`
  );

describe("the recovery card's actions with Calm UI on", () => {
  it("offers Continue, Retry and Hand off, with one primary", () => {
    expect(labels("agy exited with code 1", { agent: "antigravity" })).toEqual(["Continue", "Retry*", "Hand off"]);
    expect(labels("Run interrupted by server restart", { agent: "claude", interrupted: true })).toEqual(["Continue*", "Retry", "Hand off"]);
    expect(labels("fetch failed", { agent: "claude" })).toEqual(["Continue", "Retry*", "Hand off"]);
    expect(labels("429 too many requests", { agent: "claude" })).toEqual(["Continue", "Retry*", "Hand off"]);
  });

  it("never names another engine on a button: Hand off opens that choice", () => {
    for (const raw of ["agy exited with code 1", "overloaded", "401 unauthorized", "context window is full", "ENOENT"]) {
      expect(labels(raw, { agent: "antigravity" }).join(" ")).not.toMatch(/Ask /);
    }
  });

  it("leads with the fix only this failure has", () => {
    expect(labels("prompt is too long: maximum context", { agent: "claude" })).toEqual(["Compact session*", "Hand off"]);
    expect(labels("spawn agy ENOENT", { agent: "antigravity" })).toEqual(["Hand off*"]);
    expect(labels("401 unauthorized", { agent: "antigravity" })).toEqual(["Continue", "Retry", "Hand off*"]);
    const accounts = [
      { slot: 1, label: "A1", signedIn: true, quota: { groups: [] } },
      { slot: 3, label: "A3", signedIn: true, quota: { groups: [] } }
    ] as unknown as NonNullable<Parameters<typeof classifyRunError>[1]>["agyAccounts"];
    expect(labels("429 rate limit", { agent: "antigravity", agyAccounts: accounts, activeAgySlot: 1 })).toEqual(["Switch to A3*", "Continue", "Retry", "Hand off"]);
  });

  it("drops Hand off where there is no one to hand to", () => {
    expect(labels("agy exited with code 1", { agent: "antigravity" }, false)).toEqual(["Continue", "Retry*"]);
    expect(labels("401 unauthorized", { agent: "antigravity" }, false)).toEqual(["Continue", "Retry*"]);
    expect(labels("spawn agy ENOENT", { agent: "antigravity" }, false)).toEqual([]);
  });
});

describe("one failure, two places", () => {
  it("hides the banner only when it repeats the latest reply's failure", () => {
    const failed = { metadata: { error: "agy exited with code 1" } };
    expect(bannerRepeatsCard("agy exited with code 1", failed)).toBe(true);
    expect(bannerRepeatsCard("Error: agy exited with code 1 ", failed)).toBe(true);
    expect(bannerRepeatsCard("Failed to switch mode", failed)).toBe(false);
    expect(bannerRepeatsCard("agy exited with code 1", { metadata: {} })).toBe(false);
    expect(bannerRepeatsCard("agy exited with code 1", null)).toBe(false);
    expect(bannerRepeatsCard(null, failed)).toBe(false);
  });

  it("keeps a failed turn's footer only when it has something to offer", () => {
    expect(showCalmFailedFooter({ hasProse: false, files: 0, steps: 0 })).toBe(false);
    expect(showCalmFailedFooter({ hasProse: true, files: 0, steps: 0 })).toBe(true);
    expect(showCalmFailedFooter({ hasProse: false, files: 2, steps: 0 })).toBe(true);
    expect(showCalmFailedFooter({ hasProse: false, files: 0, steps: 3 })).toBe(true);
  });
});

function render(
  calm: boolean,
  reply: { content: string; metadata: Metadata },
  handoffOpen: boolean | null = false,
  extra: { onDismissFailure?: () => void; earlier?: { content: string; metadata: Metadata } } = {}
) {
  const messages: ThreadMessage[] = [
    ...(extra.earlier ? [{ id: "a0", threadId: "t1", role: "assistant", agent: "antigravity", createdAt: "2026-12-14T09:00:04.000Z", ...extra.earlier } as ThreadMessage] : []),
    { id: "u1", threadId: "t1", role: "user", content: "Sync the practice log.", createdAt: "2026-12-14T10:00:00.000Z" } as ThreadMessage,
    { id: "a1", threadId: "t1", role: "assistant", agent: "antigravity", createdAt: "2026-12-14T10:00:04.000Z", ...reply } as ThreadMessage
  ];
  return renderToStaticMarkup(createElement(MessageList, {
    messages,
    calm,
    pendingGrokRequests: [],
    personas: [],
    busy: false,
    streamingMessageId: null,
    preserveAnchorDuringToggle: (_p: HTMLElement | null, toggle: () => void) => toggle(),
    onHandoff: async () => undefined,
    onCaptureFromMessage: async () => undefined,
    onSubmitGrokReply: async () => undefined,
    onOpenFileDiff: () => undefined,
    onOpenOutput: () => undefined,
    onAnswerQuestions: async () => undefined,
    onRunErrorAction: () => undefined,
    onDismissFailure: extra.onDismissFailure,
    recoveryHandoff: handoffOpen === null ? null : {
      messageId: "a1",
      open: handoffOpen,
      onToggle: () => undefined,
      panel: createElement("div", { "data-test-panel": "" }, "Hand off to Claude")
    }
  }));
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const bare = { content: "Error: agy exited with code 1", metadata: { error: "agy exited with code 1", durationMs: 4_000 } as Metadata };

describe("a failed turn in the thread with Calm UI on", () => {
  it("is the card alone: three buttons, no Failed after line, no footer", () => {
    const html = render(true, bare);
    expect(text(html)).toContain("Antigravity hit a snag");
    expect(text(html)).toMatch(/Continue Retry Hand off Details/);
    expect(text(html)).not.toMatch(/Failed/);
    expect(html).not.toContain('data-run-footer=""');
    expect(html).toContain('data-recovery-action="handoff" aria-expanded="false"');
    expect(html).not.toContain("data-test-panel");
  });

  it("opens the hand-off details inside the card, with one primary button", () => {
    const html = render(true, bare, true);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("data-test-panel");
    const card = html.slice(html.indexOf("data-recovery-card"));
    expect(card.slice(0, card.indexOf("data-test-panel"))).not.toContain("btn-primary");
  });

  it("keeps the footer of a failed turn that wrote something, without the word Failed", () => {
    const html = render(true, { content: "Half of the sync is in place.", metadata: { error: "agy exited with code 1", durationMs: 4_000, model: "gemini-4-hydrogen" } as Metadata });
    expect(html).toContain('data-run-footer=""');
    expect(text(html.slice(html.indexOf('data-run-footer=""')))).not.toMatch(/Failed/);
    expect(html).toContain("Copy reply");
  });

  it("has no Hand off button where nobody can take the turn", () => {
    expect(text(render(true, bare, null))).toMatch(/Continue Retry Details/);
  });

  it("offers Dismiss, quiet and last, while the thread holds the failure (F14)", () => {
    const html = render(true, bare, false, { onDismissFailure: () => undefined });
    expect(text(html)).toMatch(/Continue Retry Hand off Details Dismiss/);
    expect(html).toContain('data-recovery-action="dismiss"');
    // Without a held failure (dismissed, or a later run succeeded) there is nothing to dismiss.
    expect(html.split('data-recovery-action="dismiss"')).toHaveLength(2);
    expect(render(true, bare)).not.toContain('data-recovery-action="dismiss"');
  });

  it("offers Dismiss only on the latest failed turn, the one the failure is about", () => {
    const html = render(true, bare, false, { onDismissFailure: () => undefined, earlier: bare });
    expect(html.split("data-recovery-card").length - 1).toBe(2);
    expect(html.split('data-recovery-action="dismiss"').length - 1).toBe(1);
    expect(html.indexOf('data-recovery-action="dismiss"')).toBeGreaterThan(html.lastIndexOf("data-recovery-card"));
  });

  it("is unchanged with Calm UI off", () => {
    const html = render(false, bare);
    expect(text(html)).toMatch(/Retry Ask Claude Details/);
    expect(text(html)).toContain("Failed after 4s");
    expect(html).not.toContain("data-recovery-card");
  });
});
