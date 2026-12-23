import { describe, expect, it } from "vitest";
import {
  LEGACY_HOME_DRAFT,
  PENDING_SEND_TTL_MS,
  homeDraftKey,
  homeDraftWorkspace,
  idsForSend,
  isUnboundDraft,
  loadPendingSends,
  planDraftMove,
  resolveDraftKey,
  savePendingSends,
  type PendingSend,
  type SendIntent
} from "../src/utils/draftRouting.ts";

const HUB = "ws_hub";
const RITAM = "ws_ritam";

describe("which draft the composer holds (P03, P08, P18)", () => {
  it("keeps a draft per project with Calm UI: words for Luka Hub never show in MaliRitam", () => {
    const drafts = { [homeDraftKey(HUB)]: "Run the Inbox checks.\nThen the sidebar." };
    expect(resolveDraftKey({ calm: true, threadId: null, workspaceId: HUB, drafts })).toBe(homeDraftKey(HUB));
    expect(resolveDraftKey({ calm: true, threadId: null, workspaceId: RITAM, drafts })).toBe(homeDraftKey(RITAM));
    expect(drafts[homeDraftKey(RITAM)]).toBeUndefined();
  });

  it("a thread's draft is the thread's, in either mode", () => {
    for (const calm of [true, false]) {
      expect(resolveDraftKey({ calm, threadId: "t1", workspaceId: HUB, drafts: { [homeDraftKey(HUB)]: "x", [LEGACY_HOME_DRAFT]: "y" } })).toBe("t1");
    }
  });

  it("with Calm UI off nothing changes, until a project has its own draft: then that one shows", () => {
    expect(resolveDraftKey({ calm: false, threadId: null, workspaceId: HUB, drafts: {} })).toBe(LEGACY_HOME_DRAFT);
    expect(resolveDraftKey({ calm: false, threadId: null, workspaceId: HUB, drafts: { [LEGACY_HOME_DRAFT]: "old" } })).toBe(LEGACY_HOME_DRAFT);
    // Written with Calm UI on, then the switch went off: still in front of him, never lost.
    expect(resolveDraftKey({ calm: false, threadId: null, workspaceId: HUB, drafts: { [homeDraftKey(HUB)]: "new" } })).toBe(homeDraftKey(HUB));
  });

  it("a legacy draft shows where no project draft is, is never copied, and is marked without a project", () => {
    const drafts = { [LEGACY_HOME_DRAFT]: "written before projects" };
    const key = resolveDraftKey({ calm: true, threadId: null, workspaceId: RITAM, drafts });
    expect(key).toBe(LEGACY_HOME_DRAFT);
    expect(isUnboundDraft(key, true)).toBe(true);
    expect(isUnboundDraft(key, false)).toBe(false);
    // A project's own draft wins; the legacy one waits, untouched.
    const both = { ...drafts, [homeDraftKey(HUB)]: "mine" };
    expect(resolveDraftKey({ calm: true, threadId: null, workspaceId: HUB, drafts: both })).toBe(homeDraftKey(HUB));
    expect(Object.keys(both)).toHaveLength(2);
  });

  it("reads the project back out of a key and nothing else", () => {
    expect(homeDraftWorkspace(homeDraftKey("ws:with:colons"))).toBe("ws:with:colons");
    expect(homeDraftWorkspace(LEGACY_HOME_DRAFT)).toBeNull();
    expect(homeDraftWorkspace(":__hub__")).toBeNull();
    expect(homeDraftWorkspace("thread-1")).toBeNull();
  });
});

describe("moving a draft (R23, P08)", () => {
  const base = { fromName: "Luka Hub", toName: "MaliRitam", files: 0, busy: null } as const;

  it("moves the words whole and leaves nothing behind", () => {
    const drafts = { [homeDraftKey(HUB)]: "Two lines\nof words" };
    const move = planDraftMove({ ...base, drafts, from: homeDraftKey(HUB), toWorkspaceId: RITAM });
    expect(move).toEqual({ status: "moved", to: homeDraftKey(RITAM), drafts: { [homeDraftKey(RITAM)]: "Two lines\nof words" } });
  });

  it("binds a legacy draft to the project he names", () => {
    const move = planDraftMove({ ...base, drafts: { [LEGACY_HOME_DRAFT]: "old" }, from: LEGACY_HOME_DRAFT, toWorkspaceId: RITAM });
    expect(move).toMatchObject({ status: "moved", drafts: { [homeDraftKey(RITAM)]: "old" } });
    expect((move as { drafts: Record<string, string> }).drafts[LEGACY_HOME_DRAFT]).toBeUndefined();
  });

  it("keeps both drafts when the destination has one, and says why", () => {
    const drafts = { [homeDraftKey(HUB)]: "mine", [homeDraftKey(RITAM)]: "theirs" };
    const move = planDraftMove({ ...base, drafts, from: homeDraftKey(HUB), toWorkspaceId: RITAM });
    expect(move).toEqual({ status: "blocked", reason: "MaliRitam already has an unsent draft. Both are kept: send or clear one first." });
  });

  it("never carries files across projects, never moves a busy draft or a thread's own", () => {
    const drafts = { [homeDraftKey(HUB)]: "with a file" };
    const from = homeDraftKey(HUB);
    expect(planDraftMove({ ...base, drafts, from, toWorkspaceId: RITAM, files: 1 })).toMatchObject({ status: "blocked", reason: expect.stringContaining("files stay with Luka Hub") });
    for (const busy of ["sending", "tidy", "voice"] as const) {
      expect(planDraftMove({ ...base, drafts, from, toWorkspaceId: RITAM, busy }).status).toBe("blocked");
    }
    expect(planDraftMove({ ...base, drafts: { t1: "x" }, from: "t1", toWorkspaceId: RITAM }).status).toBe("blocked");
  });

  it("an empty draft just changes destination, and the same project is no move", () => {
    expect(planDraftMove({ ...base, drafts: {}, from: homeDraftKey(HUB), toWorkspaceId: RITAM })).toMatchObject({ status: "moved", to: homeDraftKey(RITAM) });
    expect(planDraftMove({ ...base, drafts: {}, from: homeDraftKey(HUB), toWorkspaceId: HUB })).toEqual({ status: "same" });
  });
});

describe("the ids of a send (P09)", () => {
  let n = 0;
  const mint = () => `id-${++n}`;
  const intent = (over: Partial<SendIntent> = {}): SendIntent => ({ workspaceId: HUB, threadId: null, text: "Hello", fileIds: [], agent: "claude", ...over });
  const pending = (over: Partial<PendingSend> = {}): PendingSend => ({ intent: intent(), sendId: "s-1", createId: "c-1", threadId: null, at: 0, ...over });

  it("a first send gets a send id and a new-thread reservation; a thread's send no reservation", () => {
    expect(idsForSend(null, intent(), mint)).toMatchObject({ createId: expect.any(String), threadId: null, same: false, reconcileFirst: null });
    expect(idsForSend(null, intent({ threadId: "t1" }), mint)).toMatchObject({ createId: null, threadId: "t1" });
  });

  it("the same send after a lost answer reuses both ids, before and after the thread exists", () => {
    expect(idsForSend(pending(), intent(), mint)).toEqual({ sendId: "s-1", createId: "c-1", threadId: null, reconcileFirst: null, same: true });
    const made = pending({ threadId: "t-new" });
    // From Home, and from the new thread he is now looking at.
    expect(idsForSend(made, intent(), mint)).toEqual({ sendId: "s-1", createId: null, threadId: "t-new", reconcileFirst: null, same: true });
    expect(idsForSend(made, intent({ threadId: "t-new" }), mint)).toMatchObject({ sendId: "s-1", threadId: "t-new", same: true });
  });

  it("changed words get a new send id but the same thread, and the earlier send is checked first", () => {
    const made = pending({ threadId: "t-new" });
    const ids = idsForSend(made, intent({ text: "Hello again" }), mint);
    expect(ids.sendId).not.toBe("s-1");
    expect(ids).toMatchObject({ threadId: "t-new", createId: null, reconcileFirst: made, same: false });
    // Before a thread existed nothing could have been sent: keep the reservation, no check.
    expect(idsForSend(pending(), intent({ agent: "codex" }), mint)).toMatchObject({ createId: "c-1", threadId: null, reconcileFirst: null, same: false });
  });

  it("files are part of the payload, in order", () => {
    const withFiles = pending({ intent: intent({ fileIds: ["a", "b"] }) });
    expect(idsForSend(withFiles, intent({ fileIds: ["a", "b"] }), mint).same).toBe(true);
    expect(idsForSend(withFiles, intent({ fileIds: ["b", "a"] }), mint).same).toBe(false);
  });

  it("what he marked in files is part of it too: another point is another message", () => {
    const marked = pending({ intent: intent({ marks: "a" }) });
    expect(idsForSend(marked, intent({ marks: "a" }), mint).same).toBe(true);
    expect(idsForSend(marked, intent({ marks: "b" }), mint).same).toBe(false);
    expect(idsForSend(marked, intent(), mint).same).toBe(false);
  });

  it("another project or another thread starts fresh", () => {
    expect(idsForSend(pending(), intent({ workspaceId: RITAM }), mint)).toMatchObject({ same: false, reconcileFirst: null, threadId: null });
    expect(idsForSend(pending({ threadId: "t-new", intent: intent({ threadId: null }) }), intent({ threadId: "t-other" }), mint)).toMatchObject({ threadId: "t-other", reconcileFirst: null, same: false });
  });
});

describe("pending sends on this device (refresh)", () => {
  function memory() {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
  }

  it("survive a reload, drop after a day and ignore what they cannot read", () => {
    const store = memory();
    const p: PendingSend = { intent: { workspaceId: HUB, threadId: null, text: "Hi", fileIds: [], agent: "claude" }, sendId: "s", createId: "c", threadId: null, at: 1000 };
    savePendingSends({ [homeDraftKey(HUB)]: p }, store);
    expect(loadPendingSends(2000, store)).toEqual({ [homeDraftKey(HUB)]: p });
    expect(loadPendingSends(1000 + PENDING_SEND_TTL_MS, store)).toEqual({});
    store.setItem("luka-hub-pending-sends-v1", JSON.stringify({ a: { sendId: 1 }, b: p }));
    expect(Object.keys(loadPendingSends(2000, store))).toEqual(["b"]);
    store.setItem("luka-hub-pending-sends-v1", "{not json");
    expect(loadPendingSends(2000, store)).toEqual({});
    savePendingSends({}, store);
    expect(store.data.size).toBe(0);
  });
});
