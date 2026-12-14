import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageList } from "../src/components/MessageList.tsx";
import { buildCommands, type CommandState } from "../src/commands/appCommands.ts";
import type { ThreadMessage } from "../src/types.ts";
import { calmFooterLead } from "../src/utils/turnAnatomy.ts";

type Metadata = NonNullable<ThreadMessage["metadata"]>;

const edited: Metadata = {
  model: "claude-sonnet-5-5",
  effort: "high",
  durationMs: 18_000,
  worktreeBranch: "feat/streaks",
  changedFiles: [{ path: "src/streaks.ts", additions: 2, deletions: 0 }]
} as Metadata;

function render(calm: boolean, metadata: Metadata, extra: { agent?: string; calmSheet?: boolean; second?: boolean } = {}) {
  const messages: ThreadMessage[] = [
    { id: "u1", threadId: "t1", role: "user", content: "Count practice days.", createdAt: "2026-12-11T10:00:00.000Z" } as ThreadMessage,
    { id: "a1", threadId: "t1", role: "assistant", agent: extra.agent ?? "claude", content: "Added a streak helper.", createdAt: "2026-12-11T10:00:18.000Z", metadata } as ThreadMessage,
    ...(extra.second
      ? [
          { id: "u2", threadId: "t1", role: "user", content: "And the tests?", createdAt: "2026-12-11T10:01:00.000Z" } as ThreadMessage,
          { id: "a2", threadId: "t1", role: "assistant", agent: "claude", content: "They pass.", createdAt: "2026-12-11T10:01:04.000Z", metadata: { model: "claude-sonnet-5-5", durationMs: 4000 } } as ThreadMessage
        ]
      : [])
  ];
  return renderToStaticMarkup(createElement(MessageList, {
    messages,
    calm,
    calmSheet: extra.calmSheet,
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
    onAnswerQuestions: async () => undefined
  }));
}

const text = (html: string) => html.replace(/<[^>]+>/g, "");
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("calm finished replies (ADR 0066 slice 06)", () => {
  it("leads the footer with who answered and for how long", () => {
    expect(calmFooterLead({ who: "Sonnet 5.5", kind: "finished", workedMs: 18_000 })).toEqual(["Sonnet 5.5", "18s"]);
    expect(calmFooterLead({ who: "Sonnet 5.5", kind: "finished", workedMs: 400 })).toEqual(["Sonnet 5.5"]);
    expect(calmFooterLead({ who: "Sonnet 5.5", kind: "stopped", workedMs: 63_000 })).toEqual(["Sonnet 5.5", "Stopped after 1m 3s"]);
    // A failed turn's card says it failed; the footer never repeats it.
    expect(calmFooterLead({ who: null, kind: "failed", workedMs: 0 })).toEqual([]);
    expect(calmFooterLead({ who: "Sonnet 5.5", kind: "failed", workedMs: 4_000 })).toEqual(["Sonnet 5.5", "4s"]);
    expect(calmFooterLead({ who: " ", kind: "finished", workedMs: null })).toEqual(["Finished"]);
  });

  it("is unchanged with Calm UI off: model chip, branch, Worked for, three actions", () => {
    const html = render(false, edited);
    expect(html).toContain("Sonnet 5.5 · High");
    expect(html).toContain("feat/streaks");
    expect(text(html)).toContain("Worked for 18s");
    expect(html).toContain('aria-label="Copy message"');
    expect(html).toContain('aria-label="Hand off to another agent"');
    expect(html).toContain('aria-label="More actions"');
    expect(html).not.toContain("data-reply-actions");
  });

  it("puts model and duration in plain text and leaves Copy and More", () => {
    const html = render(true, edited);
    const footer = html.slice(html.indexOf("data-run-footer"));
    expect(text(footer)).toContain(">Sonnet 5.5·18s·");
    expect(text(html)).not.toContain("Worked for");
    // The thinking level and the branch move to the line's tooltip.
    expect(html).toContain('title="Claude · Sonnet 5.5 · High · feat/streaks · ');
    expect(html).not.toContain("rounded-full bg-surface-raised px-2 py-0.5 text-caption");
    expect(html).toContain('aria-label="Copy reply"');
    expect(html).toContain('aria-label="Reply options"');
    expect(html).not.toContain('aria-label="Hand off to another agent"');
    expect(count(footer, "<button")).toBe(3);
  });

  it("keeps the edited file and Review changes", () => {
    const html = render(true, edited);
    expect(html).toContain("streaks.ts");
    expect(html).toContain("Review changes");
    expect(text(html)).toContain("1 file");
  });

  it("shows the two actions at rest on the newest reply only, and never unmounts the older ones", () => {
    const html = render(true, edited, { second: true });
    expect(count(html, "data-reply-actions")).toBe(2);
    expect(count(html, 'data-force="true"')).toBe(1);
    expect(html.lastIndexOf('data-force="true"')).toBeGreaterThan(html.indexOf('data-message-id="a2"'));
    expect(count(html, 'aria-label="Reply options"')).toBe(2);
  });

  it("keeps the line above the prose only for what the footer cannot say", () => {
    expect(render(true, edited)).not.toContain("mb-2 flex min-w-0 items-center gap-2");
    const persona = render(true, { ...edited, personaHandle: "@critic", personaRole: "Strategist" } as Metadata, { agent: "grok" });
    expect(persona).toContain("@critic");
    expect(persona).toContain("Strategist");
    const stopped = render(true, { ...edited, cancelled: true } as Metadata);
    expect(text(stopped)).toContain("Sonnet 5.5·Stopped after 18s·");
    expect(text(stopped)).not.toMatch(/Stopped(?! after)/);
  });

  it("opens the options as a sheet on a phone", () => {
    expect(render(true, edited, { calmSheet: true })).toContain('aria-haspopup="dialog"');
    expect(render(true, edited)).toContain('aria-haspopup="menu"');
  });

  it("offers Hand off on ⇧⌘H only with Calm UI on, in a thread", () => {
    const state = { workspaces: [], personas: [], chains: [], theme: "dark", calmUi: true, soundEnabled: false, pendingReviewCount: 0, inspectorOpen: false, sidebarCollapsed: false, inThread: true, activeWorkspaceId: null, touch: false, mascotLab: false } as CommandState;
    let ran = 0;
    const actions = () => ({ handOffLatest: () => { ran += 1; } }) as never;
    const on = buildCommands(state, actions).find((c) => c.id === "hand-off");
    expect(on?.shortcut).toEqual({ code: "KeyH", cmd: true, shift: true });
    on?.run();
    expect(ran).toBe(1);
    expect(buildCommands({ ...state, calmUi: false }, actions).some((c) => c.id === "hand-off")).toBe(false);
    expect(buildCommands({ ...state, inThread: false }, actions).some((c) => c.id === "hand-off")).toBe(false);
    const keys = buildCommands(state, actions).flatMap((c) => [c.shortcut, ...(c.aliases ?? [])]).filter(Boolean).map((k) => JSON.stringify(k));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
