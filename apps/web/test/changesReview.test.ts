import { describe, expect, it } from "vitest";
import {
  MORE_SCOPES,
  PRIMARY_SCOPES,
  activeScope,
  isViewed,
  liveScope,
  scopeWithFile,
  selectScope,
  splitViewFor,
  turnSaved,
  viewedCount,
  type ChangesScope
} from "../src/utils/changesReview.ts";
import { validPublication } from "../src/hooks/useChanges.ts";
import { publication, row, uncommitted, view } from "./changesFixture.ts";

const paths = (scope: ChangesScope, p = publication()) => selectScope(scope, p).view?.files.map((f) => f.path) ?? null;

describe("Changes comparisons (ADR 0058)", () => {
  it("opens on This thread, keeps Uncommitted beside it and the other two under More", () => {
    expect(activeScope(undefined, "t")).toBe("thread");
    expect(activeScope("last", "t")).toBe("last");
    expect(activeScope("last", null)).toBe("uncommitted");
    expect(PRIMARY_SCOPES).toEqual(["thread", "uncommitted"]);
    expect(MORE_SCOPES).toEqual(["last", "branch"]);
  });

  it("reads each comparison from its own files, and never moves on because one is empty", () => {
    expect(paths("thread")).toHaveLength(5);
    expect(paths("uncommitted")).toEqual(["d", "e"]);
    expect(paths("last")).toEqual(["e"]);
    const committed = publication({ uncommitted: uncommitted([]) });
    expect(paths("thread", committed)).toHaveLength(5);
    expect(paths("uncommitted", committed)).toEqual([]);
    const reverted = publication({ thread: { state: "ready", view: view("thread", []) } });
    expect(selectScope("thread", reverted)).toMatchObject({ scope: "thread", status: "ready", view: { files: [] } });
  });

  it("Branch loads on its own instead of showing another comparison meanwhile", () => {
    expect(selectScope("branch", publication())).toMatchObject({ view: null, status: "loading" });
    expect(selectScope("branch", publication({ branch: { state: "unavailable", reason: "No single merge base", view: null } })))
      .toMatchObject({ view: null, status: "unavailable", note: "No single merge base" });
    const ready = selectScope("branch", publication({ branch: { state: "ready", target: "main", view: view("branch", [row("a")]) } }));
    expect(ready).toMatchObject({ status: "ready", note: "Committed since main" });
  });

  it("holds the last trusted version when the base moves, with a preview and a fresh start", () => {
    const held = selectScope("thread", publication({
      thread: { state: "moved", reason: "The branch was reset.", view: view("trusted", [row("a")]), preview: view("preview", [row("a"), row("z")]) }
    }));
    expect(held).toMatchObject({ status: "held", track: "Start fresh", view: { id: "trusted" }, preview: { id: "preview" } });
    expect(held.note).toContain("Base changed");
    expect(selectScope("thread", publication({ thread: { state: "replaced", view: null } })).note).toContain("Folder replaced");
  });

  it("says a legacy, failed or expired start is unavailable and offers Track from now", () => {
    for (const state of ["legacy", "failed", "expired"] as const) {
      const s = selectScope("thread", publication({ thread: { state, reason: "Why", view: null } }));
      expect(s).toMatchObject({ view: null, status: "unavailable", note: "Why", track: "Track from now" });
    }
    const none = selectScope("thread", publication({ thread: { state: "none", view: null } }));
    expect(none).toMatchObject({ view: null, status: "empty" });
    expect(none.note).toContain("No editing turn yet");
    expect(none.track).toBeUndefined();
  });

  it("keeps an unreadable or offline comparison apart from an empty one", () => {
    expect(selectScope("uncommitted", null)).toMatchObject({ view: null, status: "loading" });
    expect(selectScope("uncommitted", null, "Offline")).toMatchObject({ view: null, status: "unavailable", note: "Offline" });
    expect(selectScope("uncommitted", publication({ uncommitted: null, error: "Folder is gone" }))).toMatchObject({ view: null, status: "unavailable", note: "Folder is gone" });
    expect(selectScope("thread", publication(), "Offline")).toMatchObject({ status: "stale", view: { id: "thread" } });
  });

  it("says how the last turn ended, and that a restart cut a later one off", () => {
    const last = publication().last!;
    expect(selectScope("last", publication({ last: { ...last, status: "cancelled" } })).note).toContain("Stopped");
    expect(selectScope("last", publication({ last: { ...last, status: "error" } })).note).toContain("error");
    expect(selectScope("last", publication({ last: { ...last, interrupted: true } })).note).toContain("restart");
    expect(selectScope("last", publication({ last: { state: "unavailable", reason: "Storage is full", view: null } })))
      .toMatchObject({ view: null, status: "unavailable", note: "Storage is full" });
  });

  it("opens a past turn only from its own saved comparison", () => {
    expect(turnSaved("r1", publication())).toBe(true);
    expect(turnSaved("r0", publication())).toBe(false);
    expect(turnSaved(null, publication())).toBe(false);
    expect(turnSaved("r1", null)).toBe(false);
    expect(turnSaved("r1", publication({ last: { state: "unavailable", runId: "r1", view: null } }))).toBe(false);
  });

  it("finds a live file in This thread first, then in Uncommitted", () => {
    expect(scopeWithFile("a", publication())).toBe("thread");
    expect(scopeWithFile("x", publication({ uncommitted: uncommitted([row("x")]) }))).toBe("uncommitted");
    expect(scopeWithFile("gone", publication())).toBeNull();
    expect(liveScope(publication())).toBe("thread");
    expect(liveScope(publication({ thread: { state: "legacy", view: null } }))).toBe("uncommitted");
  });

  it("uses a publication whole or not at all", () => {
    expect(validPublication(publication(), "w", "t")).toBe(true);
    expect(validPublication(publication(), "w", "other")).toBe(false);
    expect(validPublication(publication(), "other", "t")).toBe(false);
    expect(validPublication(publication({ uncommitted: uncommitted([row("a")], { threadId: null }) }), "w", "t")).toBe(false);
    expect(validPublication(publication({ uncommitted: uncommitted([row("a")], { changedCount: 2 }) }), "w", "t")).toBe(false);
    const wrong = { ...view("thread", [row("a")]), totalAdditions: 9 };
    expect(validPublication(publication({ thread: { state: "ready", view: wrong } }), "w", "t")).toBe(false);
    expect(validPublication(publication({ last: { state: "ready", view: wrong } }), "w", "t")).toBe(false);
    expect(validPublication(publication({ thread: { state: "moved", view: null, preview: wrong } }), "w", "t")).toBe(false);
  });

  it("splits only at a pane width of 900 px or more", () => {
    expect(splitViewFor(899)).toBe(false);
    expect(splitViewFor(900)).toBe(true);
  });

  it("a Viewed mark lapses when the file's content changes", () => {
    const marks = { "net:ci.yml": "abc" };
    expect(isViewed(marks, "net:ci.yml", "abc")).toBe(true);
    expect(isViewed(marks, "net:ci.yml", "abd")).toBe(false);
    expect(isViewed(marks, "thread:ci.yml", "abc")).toBe(false);
    expect(viewedCount(marks, [{ key: "net:ci.yml", fingerprint: "abc" }, { key: "net:x", fingerprint: "1" }])).toEqual({ viewed: 1, total: 2 });
  });
});
