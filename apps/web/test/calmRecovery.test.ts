import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageList } from "../src/components/MessageList.tsx";
import { ProofPart } from "../src/features/proof/ProofPart.tsx";
import type { ProofState, ProofView } from "../src/shared/types/proof.ts";
import type { ThreadMessage } from "../src/types.ts";
import { bannerRepeatsCard, calmRecoveryActions, showCalmFailedFooter } from "../src/utils/calmRecovery.ts";
import { classifyRunError } from "../src/utils/runErrors.ts";

type Metadata = NonNullable<ThreadMessage["metadata"]>;

const name = (a: ReturnType<typeof calmRecoveryActions>["more"][number]) => (a.kind === "run" ? a.action.label : a.label);
/** "Lead* · More: a, b": the card's one lead action, then what waits under More (ADR 0075 F41). */
const labels = (raw: string, ctx: Parameters<typeof classifyRunError>[1] = {}, canHandOff = true, opts: { canRun?: boolean; canFix?: boolean } = {}) => {
  const { primary, more } = calmRecoveryActions(classifyRunError(raw, ctx), { canHandOff, ...opts });
  return `${primary ? `${name(primary)}*` : "-"}${more.length ? ` · More: ${more.map(name).join(", ")}` : ""}`;
};

describe("the recovery card's actions with Calm UI on", () => {
  it("leads with one action and keeps the rest under More, in a stable order", () => {
    expect(labels("agy exited with code 1", { agent: "antigravity" })).toBe("Retry* · More: Continue, Hand off");
    expect(labels("Run interrupted by server restart", { agent: "claude", interrupted: true })).toBe("Continue* · More: Retry, Hand off");
    expect(labels("fetch failed", { agent: "claude" })).toBe("Retry* · More: Continue, Hand off");
    expect(labels("429 too many requests", { agent: "claude" })).toBe("Retry* · More: Continue, Hand off");
  });

  it("never names another engine on a button: Hand off opens that choice", () => {
    for (const raw of ["agy exited with code 1", "overloaded", "401 unauthorized", "context window is full", "ENOENT"]) {
      expect(labels(raw, { agent: "antigravity" })).not.toMatch(/Ask /);
    }
  });

  it("leads with the fix only this failure has", () => {
    expect(labels("prompt is too long: maximum context", { agent: "claude" })).toBe("Compact session* · More: Hand off");
    expect(labels("spawn agy ENOENT", { agent: "antigravity" })).toBe("Hand off*");
    expect(labels("401 unauthorized", { agent: "antigravity" })).toBe("Hand off* · More: Continue, Retry");
    const accounts = [
      { slot: 1, label: "A1", signedIn: true, quota: { groups: [] } },
      { slot: 3, label: "A3", signedIn: true, quota: { groups: [] } }
    ] as unknown as NonNullable<Parameters<typeof classifyRunError>[1]>["agyAccounts"];
    expect(labels("429 rate limit", { agent: "antigravity", agyAccounts: accounts, activeAgySlot: 1 })).toBe("Switch to A3* · More: Continue, Retry, Hand off");
  });

  it("drops Hand off where there is no one to hand to", () => {
    expect(labels("agy exited with code 1", { agent: "antigravity" }, false)).toBe("Retry* · More: Continue");
    expect(labels("401 unauthorized", { agent: "antigravity" }, false)).toBe("Retry* · More: Continue");
    expect(labels("spawn agy ENOENT", { agent: "antigravity" }, false)).toBe("-");
  });

  it("offers no Continue or Retry when the hub says the engine cannot run (F42)", () => {
    expect(labels("agy exited with code 1", { agent: "antigravity" }, true, { canRun: false, canFix: true })).toBe("Hand off* · More: Open Health");
    expect(labels("Run interrupted", { agent: "codex", interrupted: true }, true, { canRun: false })).toBe("Hand off*");
    expect(labels("agy exited with code 1", { agent: "antigravity" }, false, { canRun: false, canFix: true })).toBe("Open Health*");
    // Unknown is no evidence: the default runs.
    expect(labels("agy exited with code 1", { agent: "antigravity" }, false, {})).toBe("Retry* · More: Continue");
  });

  it("a setup Claude cannot run with leads with the hand-off, then Health (F41)", () => {
    const raw = "CLAUDE_CONFIG_DIR points at the host default ~/.claude. Set CLAUDE_CONFIG_DIR to a dedicated personal dir, then sign in with your personal account.";
    expect(labels(raw, { agent: "claude" }, true, { canFix: true })).toBe("Hand off* · More: Open Health");
    expect(labels(raw, { agent: "claude" }, false, { canFix: true })).toBe("Open Health*");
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
    expect(showCalmFailedFooter({ hasProse: false, files: 0, steps: 0, proof: true })).toBe(true);
  });
});

function render(
  calm: boolean,
  reply: { content: string; metadata: Metadata },
  handoffOpen: boolean | null = false,
  extra: { onDismissFailure?: () => void; earlier?: { content: string; metadata: Metadata }; proof?: ProofState } = {}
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
    proof: extra.proof && createElement(ProofPart, { view: { state: extra.proof, checkChanged: [], run: null } as unknown as ProofView, onOpen: () => undefined }),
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
  it("is the card alone: one lead, More, no Failed after line, no footer", () => {
    const html = render(true, bare);
    expect(text(html)).toContain("Antigravity hit a snag");
    expect(text(html)).toMatch(/Retry More Details/);
    expect(html).toContain('data-recovery-more="" aria-expanded="false"');
    expect(text(html)).not.toMatch(/Failed/);
    expect(html).not.toContain('data-run-footer=""');
    // Hand off waits under More until it is opened.
    expect(html).not.toContain('data-recovery-action="handoff"');
    expect(html).not.toContain("data-test-panel");
  });

  it("opens the hand-off details inside the card, with one primary button", () => {
    const html = render(true, bare, true);
    // Open hand-off details keep More open, so their own button is in view.
    expect(html).toContain('data-recovery-action="handoff" aria-expanded="true"');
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

  it("keeps the state of the hub's check, on the latest turn only (ADR 0081)", () => {
    const html = render(true, bare, false, { earlier: bare, proof: "failed" });
    expect(html.split('data-run-footer=""')).toHaveLength(2);
    expect(html.indexOf('data-run-footer=""')).toBeGreaterThan(html.lastIndexOf("data-recovery-card"));
    expect(html.slice(html.indexOf('data-run-footer=""'))).toContain('data-proof="failed"');
    // Nothing to prove is nothing to offer: the card stays alone.
    expect(render(true, bare, false)).not.toContain('data-run-footer=""');
  });

  it("has no Hand off button where nobody can take the turn", () => {
    expect(text(render(true, bare, null))).toMatch(/Retry More Details/);
    expect(render(true, bare, null)).not.toContain('data-recovery-action="handoff"');
  });

  it("offers Dismiss, quiet and last, while the thread holds the failure (F14)", () => {
    const html = render(true, bare, false, { onDismissFailure: () => undefined });
    expect(text(html)).toMatch(/Retry More Details Dismiss/);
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
    expect(text(html)).not.toMatch(/the other agent/);
    expect(text(html)).toContain("Failed after 4s");
    expect(html).not.toContain("data-recovery-card");
  });
});
