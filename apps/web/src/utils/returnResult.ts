// ADR 0066 decision 6, slice 09: what finished while Luka was away, said once when he is back.
// Pure: no DOM, no timers. `useReturnResult.ts` watches the window and keeps the record.
import { companionDoneText } from "./companionEvents.ts";
import { shortLine, type CalmStatus, type CalmStatusKind } from "./calmStatus.ts";

/** Back within this time Soot wakes and shows the card. After it the line alone says it. */
export const RETURN_ANIMATES_MS = 2 * 60 * 60_000;
/** Finished work leaves the line after this, as a finish in view does. */
export const RETURN_DONE_MS = 6500;

/** The worst first: the order the line and Soot follow. */
export const RETURN_OUTCOMES = ["needs-you", "failed", "done"] as const;
export type ReturnOutcome = (typeof RETURN_OUTCOMES)[number];

export interface ReturnItem {
  threadId: string;
  outcome: ReturnOutcome;
  /** When it began, ms. */
  at: number;
  /** Seen to end on this page: the hub may already call the thread reviewed. */
  noted?: boolean;
  /** Left from an earlier return: still in the line, but not read out again. */
  told?: boolean;
}

/** This device's record of being away. It outlives a reload, so a return is told once. */
export interface AwayRecord {
  leftAt: number | null;
  /** Everything up to here has been told, or ended while he was looking. */
  seenUntil: number;
}

export interface ReturnResult {
  /** One per time away: an effect about it never plays twice. */
  id: string;
  awayMs: number;
  items: ReturnItem[];
}

interface HubStatus {
  threadId: string;
  status: string;
  since: string;
}

const HUB_OUTCOME: Record<string, ReturnOutcome | undefined> = { "needs-you": "needs-you", error: "failed", "done-unreviewed": "done" };

/**
 * One item per thread that ended, failed or began to wait after he left. The hub's word wins
 * over this page's note; a thread that works again has no result yet.
 */
export function collectReturn(away: AwayRecord, statuses: readonly HubStatus[], noted: readonly ReturnItem[], running: ReadonlySet<string>): ReturnItem[] {
  if (away.leftAt === null) return [];
  const after = Math.max(away.leftAt, away.seenUntil);
  const items = new Map<string, ReturnItem>();
  for (const item of noted) if (item.at > after) items.set(item.threadId, { ...item, noted: true });
  for (const s of statuses) {
    const outcome = HUB_OUTCOME[s.status];
    // A wait he already knew about is not news, but it is never hidden behind a "done" either.
    if (!outcome) continue;
    const at = Date.parse(s.since);
    if (at > after) items.set(s.threadId, { threadId: s.threadId, outcome, at });
    else if (outcome === "needs-you") items.delete(s.threadId);
  }
  for (const id of running) items.delete(id);
  return [...items.values()].sort((a, b) => a.at - b.at);
}

/**
 * What is still true: a wait that was answered or a failure that was seen elsewhere leaves.
 * `running` is when each thread's run began. The page's list may lag behind the hub, so only a
 * run that began after the result replaces it.
 */
export function stillTrue(items: readonly ReturnItem[], statuses: ReadonlyMap<string, { status: string }>, running: ReadonlyMap<string, number>): ReturnItem[] {
  return items.filter((item) => {
    if ((running.get(item.threadId) ?? 0) > item.at) return false;
    if (item.outcome === "done" || item.noted) return true;
    return HUB_OUTCOME[statuses.get(item.threadId)?.status ?? ""] === item.outcome;
  });
}

/** Wake, hop and card: only for a return within two hours to nothing but finished work. */
export function returnAnimates(result: ReturnResult, shown: CalmStatusKind): boolean {
  return shown === "done" && result.awayMs <= RETURN_ANIMATES_MS && result.items.length > 0 && result.items.every((i) => i.outcome === "done");
}

const LEAD: Record<ReturnOutcome, string> = { "needs-you": "Needs you", failed: "Failed", done: "Done" };
const count = (outcome: ReturnOutcome, n: number, more = ""): string =>
  outcome === "needs-you" ? `${n}${more} ${n === 1 ? "needs" : "need"} you` : `${n}${more} ${outcome}`;

export interface ComposeContext {
  /** The thread in view. */
  threadId: string | null;
  changedFiles: number;
  /** The name of a thread Luka can open, or null: nothing is said about one he can't. */
  titleOf: (threadId: string) => string | null;
}

export interface ComposedStatus {
  status: CalmStatus;
  /** The thread a click opens, when the line is about another one. */
  open: string | null;
  /** What VoiceOver hears once about the return, or "" when the thread's own status says it. */
  announce: string;
}

/**
 * The thread's own status and everything that ended meanwhile, as one line. The worst outcome
 * leads, and the thread's own question always keeps its own words.
 */
export function composeReturn(own: CalmStatus, items: readonly ReturnItem[], ctx: ComposeContext): ComposedStatus {
  const others = items.flatMap((item) => {
    const title = item.threadId === ctx.threadId ? null : ctx.titleOf(item.threadId);
    return title ? [{ ...item, title }] : [];
  });
  const mine = items.find((item) => item.threadId === ctx.threadId);
  let self = own;
  if (own.kind === "idle" && mine?.outcome === "done") {
    const text = companionDoneText(ctx.changedFiles);
    self = { kind: "done", text, announce: text.replace(" · ", ". ") };
  }
  const selfNews = self === own ? "" : self.announce;
  if (!others.length) return { status: self, open: null, announce: selfNews };

  const tally = (list: readonly { outcome: ReturnOutcome }[], more: ReturnOutcome | null = null) =>
    RETURN_OUTCOMES.flatMap((outcome) => {
      const n = list.filter((i) => i.outcome === outcome).length;
      return n ? [count(outcome, n, outcome === more ? " more" : "")] : [];
    }).join(" · ");
  const worst = RETURN_OUTCOMES.find((outcome) => others.some((i) => i.outcome === outcome))!;
  // The oldest wait first; for finished work the newest.
  const ofWorst = others.filter((i) => i.outcome === worst);
  const target = worst === "done" ? ofWorst.at(-1)! : ofWorst[0]!;
  const fresh = others.filter((i) => !i.told);
  const news = fresh.length === 1 ? `${LEAD[fresh[0]!.outcome]}. ${fresh[0]!.title}` : tally(fresh).replaceAll(" · ", ", ");
  const announce = selfNews && news ? `${selfNews}. Also ${news}` : selfNews || news;

  // A run in view keeps its live step; the rest stands behind it.
  if (self.kind === "working") return { status: { ...self, extra: tally(others) }, open: target.threadId, announce };
  const ownLeads = self.kind === "needs-you" || (self.kind === "failed" && worst !== "needs-you");
  if (ownLeads) return { status: { ...self, text: `${self.text} · ${tally(others, self.kind as ReturnOutcome)}` }, open: null, announce };

  const all = self.kind === "idle" ? others : [...others, { outcome: self.kind as ReturnOutcome }];
  const away = worst === "done" && (self.kind === "idle" || mine) ? " while you were away" : "";
  const text = all.length === 1 ? `${LEAD[target.outcome]} · ${shortLine(target.title)}` : `${tally(all)}${away}`;
  return { status: { kind: worst, text, announce: own.announce }, open: target.threadId, announce };
}
