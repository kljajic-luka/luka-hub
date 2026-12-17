/**
 * Search before and while typing (ADR 0075 F29 and S06, audit 05 session 07). Before this, an
 * empty search opened on three review chains, "Ask @ops" and "That effect was annoying" sat in
 * the default list, project rows showed folder paths, and words in messages found nothing.
 */
import { describe, expect, it } from "vitest";
import { actionWords, commandWords } from "../src/commands/actionWords.ts";
import { buildCommands, type CommandActions, type CommandState } from "../src/commands/appCommands.ts";
import type { MessageSearchHit } from "../src/shared/api/search.ts";
import { CHAIN_PRESETS } from "../src/utils/format.ts";
import { authorizedHits, foldText, rankCommands, recentThreads } from "../src/utils/localSearch.ts";
import { findPassage } from "../src/utils/passageJump.ts";

const state: CommandState = {
  workspaces: [
    { id: "rhythm", name: "Rhythm", kind: "repo", path: "/Users/someone/projects/rhythm" },
    { id: "global", name: "Global Brain", kind: "brain", path: "/b" }
  ],
  personas: [{ id: "ops", handle: "@ops", role: "Ops & Infra" }],
  chains: CHAIN_PRESETS,
  theme: "dark",
  calmUi: true,
  soundEnabled: false,
  pendingReviewCount: 0,
  inspectorOpen: false,
  sidebarCollapsed: false,
  inThread: true,
  activeWorkspaceId: "rhythm",
  touch: true,
  mascotLab: true,
  usage: true
};
const commands = (over: Partial<CommandState> = {}) => buildCommands({ ...state, ...over }, () => ({}) as CommandActions);
const ids = (list: ReturnType<typeof rankCommands>) => list.map((r) => r.command.id);

const thread = (id: string, updatedAt: string, over: Record<string, unknown> = {}) => ({
  id, workspaceId: "rhythm", title: id, updatedAt, archivedAt: null, autoRunId: undefined, ...over
});
const hit = (threadId: string, workspaceId = "rhythm"): MessageSearchHit => ({
  threadId, workspaceId, messageId: `m-${threadId}`, passage: 0, passageId: `m-${threadId}:0`, role: "user",
  snippet: "it sounds harsh in headphones", ranges: [[19, 29]], matches: 2, createdAt: "2026-12-17T00:00:00Z"
});

describe("empty search", () => {
  it("starts with recent work, newest first, without the open, archived or hidden threads", () => {
    const threads = [
      thread("old", "2026-12-01"), thread("open", "2026-12-17"), thread("new", "2026-12-16"),
      thread("archived", "2026-12-15", { archivedAt: "2026-12-15" }), thread("job", "2026-12-14", { autoRunId: "r" })
    ];
    expect(recentThreads(threads, "open").map((t) => t.id)).toEqual(["new", "old"]);
    expect(recentThreads(threads, null, 1).map((t) => t.id)).toEqual(["open"]);
  });

  it("keeps developer commands out and puts the open thread's actions first under its name", () => {
    const ranked = rankCommands(commands(), "", { threadTitle: "Practice streaks" });
    const list = ids(ranked);
    for (const dev of ["persona-ops", "cap-adr", "cap-state", "annoying-effect", "toggle-calm-ui", "mascot-lab", "grok-safe-pack", "sync-brain"]) {
      expect(list).not.toContain(dev);
    }
    expect(list.some((id) => id.startsWith("chain-"))).toBe(false);
    expect(list.slice(0, 5)).toEqual(["hand-off", "diff-drawer", "open-outputs", "transcript-detail", "open-context"]);
    expect(ranked[0]!.group).toBe("In Practice streaks");
    expect(ranked[5]!.group).toBe("Navigation");
  });

  it("leads with the ways into work on Home, and never shows a folder path", () => {
    const home = commands({ inThread: false });
    const ranked = rankCommands(home, "");
    expect(ids(ranked).slice(0, 4)).toEqual(["new-thread", "next-needs-you", "auto-runs", "home"]);
    expect(home.find((c) => c.id === "ws-rhythm")?.hint).toBeUndefined();
    expect(home.filter((c) => /^[~/]/.test(c.hint ?? "")).map((c) => c.id)).toEqual([]);
  });

  it("lists Distill only while it has something to review", () => {
    expect(ids(rankCommands(commands(), ""))).not.toContain("distill-review");
    expect(ids(rankCommands(commands({ pendingReviewCount: 3 }), ""))).toContain("distill-review");
  });
});

describe("typed search", () => {
  it("still finds every developer command by name", () => {
    expect(ids(rankCommands(commands(), "ask @ops"))[0]).toBe("persona-ops");
    expect(ids(rankCommands(commands(), "draft adr"))[0]).toBe("cap-adr");
    expect(ids(rankCommands(commands(), "annoying"))).toContain("annoying-effect");
    expect(ids(rankCommands(commands(), "claude ux")).some((id) => id.startsWith("chain-"))).toBe(true);
  });

  it("understands the words people use, the same words More tools knows", () => {
    expect(ids(rankCommands(commands(), "quota"))[0]).toBe("usage");
    expect(ids(rankCommands(commands(), "diff"))[0]).toBe("diff-drawer");
    expect(ids(rankCommands(commands(), "handoff"))[0]).toBe("hand-off");
    expect(ids(rankCommands(commands(), "density"))[0]).toBe("transcript-detail");
    expect(commandWords("usage")).toBe(actionWords("usage"));
    expect(commandWords("auto-runs")).toBe(actionWords("jobs"));
  });

  it("puts an exact name before a name that only contains the words", () => {
    const list = ids(rankCommands(commands(), "new thread"));
    expect(list[0]).toBe("new-thread");
    expect(ids(rankCommands(commands(), "files"))[0]).toBe("open-outputs");
  });

  it("finds tucked actions by compact queries without leaving thread-only rows on Home", () => {
    for (const [query, id] of [["td", "tidy-prompt"], ["ho", "hand-off"], ["dn", "transcript-detail"]]) {
      expect(ids(rankCommands(commands(), query!, { fuzzy: true, threadTitle: "Practice" })).slice(0, 2)).toContain(id);
    }
    const home = commands({ hasThread: false });
    expect(home.map(c => c.id)).not.toContain("hand-off");
    expect(home.map(c => c.id)).not.toContain("transcript-detail");
    expect(ids(rankCommands(home, "preferences"))).toContain("settings");
  });

  it("folds accents the way the hub does", () => {
    expect(foldText("Šetnja ĐAK")).toBe("setnja đak");
    expect(foldText("Šetnja").length).toBe("Šetnja".length);
  });
});

describe("message hits", () => {
  it("shows only threads this device lists now, in the project the hub saw", () => {
    const threads = [thread("kept", "2026-12-17"), thread("moved", "2026-12-17", { workspaceId: "studio" }), thread("job", "2026-12-17", { autoRunId: "r" })];
    const hits = [hit("kept"), hit("deleted"), hit("moved"), hit("job")];
    expect(authorizedHits(hits, threads).map((h) => h.thread.id)).toEqual(["kept"]);
    // A thread already shown by its title is not shown twice.
    expect(authorizedHits(hits, threads, new Set(["kept"]))).toEqual([]);
  });

  it("drops a snippet as soon as its thread leaves the list", () => {
    const hits = [hit("a"), hit("b")];
    const before = authorizedHits(hits, [thread("a", "x"), thread("b", "x")]);
    const after = authorizedHits(hits, [thread("b", "x")]);
    expect(before.map((h) => h.thread.id)).toEqual(["a", "b"]);
    expect(after.map((h) => h.thread.id)).toEqual(["b"]);
  });
});

describe("jump to the passage", () => {
  // The element API findPassage uses; the browser check (ops/qa/scripts/local-search.mjs) runs the real DOM.
  const block = (text: string, nested = false) => ({ textContent: text, querySelector: () => (nested ? {} : null) });
  const message = (...blocks: ReturnType<typeof block>[]) =>
    ({ textContent: blocks.map((b) => b.textContent).join(" "), querySelectorAll: () => blocks, querySelector: () => null }) as unknown as HTMLElement;

  it("marks the innermost block that says the words", () => {
    const li = block("The woodblock is round.", true);
    const inner = block("The woodblock is round.");
    const rim = block("The rimshot cuts through in headphones.");
    const m = message(block("Two sounds"), li, inner, rim);
    expect(findPassage(m, ["headphones"])).toBe(rim);
    expect(findPassage(m, ["woodblock"])).toBe(inner);
    expect(findPassage(m, ["rimshot", "headph"])).toBe(rim);
    expect(findPassage(m, ["eadphones"])).toBe(m);
  });

  it("marks a sent message's bubble, not its row of buttons", () => {
    const bubble = { textContent: "it sounds harsh in headphones" };
    const row = { textContent: bubble.textContent, querySelectorAll: () => [], querySelector: () => bubble } as unknown as HTMLElement;
    expect(findPassage(row, ["headphones"])).toBe(bubble);
  });
});
