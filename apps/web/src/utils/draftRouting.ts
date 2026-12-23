/**
 * Where an unsent draft belongs, and what a send of it is (ADR 0067, Calm slice 10b). Pure, so
 * the page decides from what it holds and a test can replay every case.
 *
 * A draft in a thread is keyed by the thread's id, as before. A draft for a new thread used to
 * share one key (`__hub__`) across every project, so words typed for one project showed up, and
 * could be sent, in another. With Calm UI each project has its own (`<workspaceId>:__hub__`, the
 * key its files already use). The old key is never rewritten: it stays readable, is shown as a
 * draft without a project, and needs Luka to name the project before it can go anywhere.
 */

/** The one draft for a new thread before Calm UI, shared by every project. */
export const LEGACY_HOME_DRAFT = "__hub__";

/** The draft for a new thread in this project. The same key the project's files use. */
export function homeDraftKey(workspaceId: string): string {
  return `${workspaceId}:${LEGACY_HOME_DRAFT}`;
}

/** The project a new-thread draft belongs to, or null for a thread's draft or the legacy one. */
export function homeDraftWorkspace(key: string): string | null {
  const suffix = `:${LEGACY_HOME_DRAFT}`;
  return key.endsWith(suffix) && key.length > suffix.length ? key.slice(0, -suffix.length) : null;
}

export function isHomeDraftKey(key: string): boolean {
  return key === LEGACY_HOME_DRAFT || homeDraftWorkspace(key) !== null;
}

/**
 * The key the composer reads and writes. A project's own draft wins over the legacy one, so the
 * legacy draft is shown only where nothing else is, and never copied: one mutable copy at a time.
 * With Calm UI off the legacy key is used as before, unless this project already has its own
 * draft (written while Calm UI was on): switching back never hides his words.
 */
export function resolveDraftKey(opts: {
  calm: boolean;
  threadId: string | null | undefined;
  workspaceId: string | null | undefined;
  drafts: Readonly<Record<string, string>>;
}): string {
  if (opts.threadId) return opts.threadId;
  if (!opts.workspaceId) return LEGACY_HOME_DRAFT;
  const own = homeDraftKey(opts.workspaceId);
  if (opts.drafts[own]) return own;
  if (opts.drafts[LEGACY_HOME_DRAFT]) return LEGACY_HOME_DRAFT;
  return opts.calm ? own : LEGACY_HOME_DRAFT;
}

/** A draft that has no project yet: it may not be sent until Luka names one. */
export function isUnboundDraft(key: string, calm: boolean): boolean {
  return calm && key === LEGACY_HOME_DRAFT;
}

/** Why a draft cannot move now, if something is still working on it. */
export type DraftBusy = "sending" | "tidy" | "voice" | null;

export type DraftMove =
  | { status: "same" }
  | { status: "moved"; drafts: Record<string, string>; to: string }
  | { status: "blocked"; reason: string };

/**
 * "Move this draft here": the only way a draft changes project. Words move whole, so the
 * selection and undo stay with the field. Files never cross projects (they live in one
 * repository), a busy draft stays where it is, and a project that already has a draft keeps it:
 * both are kept and nothing is merged.
 */
export function planDraftMove(opts: {
  drafts: Readonly<Record<string, string>>;
  from: string;
  toWorkspaceId: string;
  fromName: string;
  toName: string;
  files: number;
  busy: DraftBusy;
}): DraftMove {
  const to = homeDraftKey(opts.toWorkspaceId);
  if (opts.from === to) return { status: "same" };
  if (!isHomeDraftKey(opts.from)) return { status: "blocked", reason: "This draft belongs to its thread. Copy the words to start a new one." };
  if (opts.busy === "sending") return { status: "blocked", reason: "This draft is being sent. Wait for it to arrive." };
  if (opts.busy === "tidy") return { status: "blocked", reason: "Finish or close Tidy up before moving this draft." };
  if (opts.busy === "voice") return { status: "blocked", reason: "Stop the recording before moving this draft." };
  if (opts.files > 0) {
    return { status: "blocked", reason: `The files stay with ${opts.fromName}. Remove them first, or send there.` };
  }
  const text = opts.drafts[opts.from] ?? "";
  if (!text) return { status: "moved", drafts: { ...opts.drafts }, to };
  if (opts.drafts[to]) {
    return { status: "blocked", reason: `${opts.toName} already has an unsent draft. Both are kept: send or clear one first.` };
  }
  const drafts = { ...opts.drafts, [to]: text };
  delete drafts[opts.from];
  return { status: "moved", drafts, to };
}

/** What Luka asked to send, taken once when he pressed Send. */
export interface SendIntent {
  workspaceId: string;
  /** The thread it goes to, or null for a new one. */
  threadId: string | null;
  text: string;
  /** File ids, in order. */
  fileIds: readonly string[];
  /** What he marked in files, as `fileMarksKey` says it. Not set: nothing. */
  marks?: string;
  agent: string;
}

/**
 * A send whose answer has not come back. It keeps the ids it used, so trying again is the same
 * request: the hub hands back the thread it already made and the turn it already started.
 */
export interface PendingSend {
  intent: SendIntent;
  sendId: string;
  /** The new-thread reservation, for a draft that had no thread. */
  createId: string | null;
  /** The thread the reservation made, once the hub said so. */
  threadId: string | null;
  /** When it was first tried, to drop old entries. */
  at: number;
  /** The draft revision its files came from (ADR 0064), kept so a retry claims the same one. */
  draft?: { target: unknown; revision?: number; preThreadKey?: string };
}

export interface SendIds {
  sendId: string;
  createId: string | null;
  /** A thread made for this draft by an earlier try: send there, make no other. */
  threadId: string | null;
  /** The earlier try sent other words to that thread: ask the hub what became of it first. */
  reconcileFirst: PendingSend | null;
  /** Reuses the earlier send as it was. */
  same: boolean;
}

function samePayload(a: SendIntent, b: SendIntent): boolean {
  return a.workspaceId === b.workspaceId && a.text === b.text && a.agent === b.agent && a.marks === b.marks && a.fileIds.join("\n") === b.fileIds.join("\n");
}

/**
 * The ids for a send. The same words, files, marks and engine as a send whose answer was lost reuse its
 * ids. Different ones get a new send id, but a thread already made for this draft is still used,
 * so a draft never makes two threads; the earlier send is then checked before this one goes.
 */
export function idsForSend(pending: PendingSend | null | undefined, intent: SendIntent, mint: () => string): SendIds {
  const fresh = (): SendIds => ({ sendId: mint(), createId: intent.threadId ? null : mint(), threadId: intent.threadId, reconcileFirst: null, same: false });
  if (!pending || pending.intent.workspaceId !== intent.workspaceId) return fresh();
  const reserved = pending.threadId;
  // A thread's own draft only ever goes to that thread.
  if (intent.threadId && intent.threadId !== reserved && intent.threadId !== pending.intent.threadId) return fresh();
  const threadId = intent.threadId ?? reserved;
  if (samePayload(pending.intent, intent)) {
    return { sendId: pending.sendId, createId: threadId ? null : pending.createId, threadId, reconcileFirst: null, same: true };
  }
  return {
    sendId: mint(),
    createId: threadId ? null : pending.createId,
    threadId,
    // Before the thread existed nothing could have been sent: only a known thread needs a check.
    reconcileFirst: threadId ? pending : null,
    same: false
  };
}

/** Pending sends older than this are dropped: their outcome is long settled on the hub. */
export const PENDING_SEND_TTL_MS = 24 * 60 * 60 * 1000;

const PENDING_KEY = "luka-hub-pending-sends-v1";

function isPending(value: unknown): value is PendingSend {
  const p = value as PendingSend | null;
  return Boolean(
    p && typeof p === "object" && typeof p.sendId === "string" && typeof p.at === "number" &&
      p.intent && typeof p.intent.workspaceId === "string" && typeof p.intent.text === "string" && Array.isArray(p.intent.fileIds)
  );
}

/** Pending sends by draft key, kept on this device so a reload retries with the same ids. */
export function loadPendingSends(now = Date.now(), storage: Pick<Storage, "getItem"> | null = safeStorage()): Record<string, PendingSend> {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(PENDING_KEY) ?? "null");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter(([, p]) => isPending(p) && now - p.at < PENDING_SEND_TTL_MS)
    ) as Record<string, PendingSend>;
  } catch {
    return {};
  }
}

export function savePendingSends(map: Readonly<Record<string, PendingSend>>, storage: Pick<Storage, "setItem" | "removeItem"> | null = safeStorage()): void {
  try {
    if (Object.keys(map).length === 0) storage?.removeItem(PENDING_KEY);
    else storage?.setItem(PENDING_KEY, JSON.stringify(map));
  } catch {
    // Without storage a reload forgets the ids; the hub still refuses a changed payload.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
