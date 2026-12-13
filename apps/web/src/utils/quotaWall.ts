import type { AccountAgentId, AccountSnapshot, ThreadMessage } from "../types.ts";
import { pct, windowRemaining } from "./capacity.ts";
import { getAgentVisual } from "./format.ts";

/**
 * The out-of-usage card (agents plan, slice d; ADR 0057 decision 4). Pure, so every state of
 * the card is decided in one place and tested without a browser. The hub composes the request
 * that is sent again; the page only picks who gets it.
 */

/** What `GET /api/threads/:id/quota-wall/:messageId` returns. */
export interface QuotaWallView {
  agent: string;
  window: "5h" | "week";
  /** When the limit reopens (ISO); null when nothing says. */
  resetAt: string | null;
  /** False when the time is an older reading or only the error's own words. */
  confirmed: boolean;
  passed: boolean;
  /** Why the hub cannot wait for this reset; null when it can. */
  waitNote: string | null;
  wait: {
    id: string;
    state: "waiting" | "running" | "done" | "failed" | "missed" | "cancelled" | "unknown";
    /** When the hub sends it (ms). */
    dueAt: number;
    result: string | null;
  } | null;
  /** The request as it is sent again, per engine. Empty when the hub found no request. */
  prompts: Partial<Record<AccountAgentId, string>>;
}

export interface WallTarget {
  agent: AccountAgentId;
  name: string;
  /** 0..1 left on its tighter window; null when the hub has no reading. */
  left: number | null;
}

const ENGINES: readonly AccountAgentId[] = ["claude", "codex", "antigravity"];
/** A target must have more than this left, or the request would stop again at once. */
const MIN_LEFT = 0.02;

/** What is left on an engine's tighter window, 0..1; null with no reading. */
function tighterLeft(snap: AccountSnapshot | undefined, now: number): number | null {
  if (!snap) return null;
  const group = snap.quota.groups.find((g) => g.name === snap.quota.activeGroup) ?? snap.quota.groups[0];
  const left = (["5h", "week"] as const)
    .map((window) => windowRemaining(group?.windows.find((w) => w.window === window), now))
    .filter((value): value is number => value !== null);
  return left.length ? Math.min(...left) : null;
}

/**
 * The best engine to carry the request on: the one with the most room. An engine with no
 * reading ranks after every engine that shows room, and a used-up engine is never offered.
 * Codex counts here because a tap on the card is a pick by hand.
 */
export function wallTarget(opts: {
  from: string;
  accounts: AccountSnapshot[] | null;
  isAvailable: (agent: AccountAgentId) => boolean;
  now?: number;
}): WallTarget | null {
  const now = opts.now ?? Date.now();
  const ranked = ENGINES.filter((agent) => agent !== opts.from && opts.isAvailable(agent))
    .map((agent) => ({
      agent,
      name: getAgentVisual(agent).shortName,
      left: tighterLeft(opts.accounts?.find((a) => a.agent === agent), now)
    }))
    .filter((target) => target.left === null || target.left > MIN_LEFT)
    // A stable sort keeps the menu's order (Claude, Codex, Antigravity) between equals.
    .sort((a, b) => (b.left ?? -1) - (a.left ?? -1));
  return ranked[0] ?? null;
}

/**
 * `wallTarget` with today's accounts and engines filled in. It is made out here, not in `App`,
 * because a callback memoized there keeps that whole render alive, and two that renew in turn
 * keep every render before them.
 */
export function wallTargetFor(accounts: AccountSnapshot[] | null, agents: readonly { id: string; available: boolean }[] | undefined) {
  return (from: string) => wallTarget({ from, accounts, isAvailable: (id) => agents?.find((a) => a.id === id)?.available ?? false });
}

export type WallAction =
  | { id: "continue"; label: string; primary: boolean; agent: AccountAgentId; prompt: string }
  | { id: "retry"; label: string; primary: boolean; agent: AccountAgentId; prompt: string }
  | { id: "wait"; label: string; primary: boolean }
  | { id: "cancel_wait"; label: string; primary: boolean }
  | { id: "reload"; label: string; primary: boolean };

export interface WallCard {
  headline: string;
  /** One to three plain sentences, each on its own line. */
  lines: string[];
  /** At most three. */
  actions: WallAction[];
  /** When the page should ask the hub again (ms); null when nothing is expected to change. */
  recheckAt: number | null;
}

/** "at 15:45" today, "Sun at 00:43" on another day. */
function when(ms: number, now: number): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const sameDay = at.toDateString() === new Date(now).toDateString();
  return sameDay ? `at ${time}` : `${at.toLocaleDateString([], { weekday: "short" })} at ${time}`;
}

const limitName = (window: QuotaWallView["window"]) => (window === "week" ? "weekly limit" : "5-hour limit");

function isEngine(agent: string): agent is AccountAgentId {
  return (ENGINES as readonly string[]).includes(agent);
}

/**
 * Every state of the card. `load` is "loading" until the hub answered, "slow" once that took
 * longer than 300 ms, and "failed" when it did not answer.
 */
export function wallCard(input: {
  agent: string;
  /** The failed reply is still the last thing in the thread. */
  isLast: boolean;
  load: "loading" | "slow" | "failed" | "ready";
  view: QuotaWallView | null;
  target: WallTarget | null;
  now: number;
}): WallCard {
  const name = getAgentVisual(input.agent).shortName;
  const headline = `${name} is out of usage`;
  const { view, target, now } = input;

  if (!view) {
    if (input.load === "failed") {
      return {
        headline,
        lines: ["The hub did not answer, so the reset time is not known."],
        actions: [{ id: "reload", label: "Check again", primary: true }],
        recheckAt: null
      };
    }
    if (!input.isLast && input.load === "ready") {
      return { headline, lines: ["The thread has moved on."], actions: [], recheckAt: null };
    }
    return { headline, lines: input.load === "slow" ? ["Checking when the limit resets."] : [], actions: [], recheckAt: null };
  }

  const limit = limitName(view.window);
  const resetAt = view.resetAt ? Date.parse(view.resetAt) : null;
  const passed = view.passed || (resetAt !== null && resetAt <= now);
  const resetLine = resetAt === null
    ? `The provider has not said when its ${limit} resets.`
    : passed
      ? view.confirmed ? `Its ${limit} has reset.` : `Its ${limit} should have reset ${when(resetAt, now)} (unconfirmed).`
      : view.confirmed ? `Its ${limit} resets ${when(resetAt, now)}.` : `Its ${limit} should reset ${when(resetAt, now)} (unconfirmed).`;

  const own = isEngine(view.agent) ? view.prompts[view.agent] : undefined;
  const onward = target ? view.prompts[target.agent] : undefined;
  const carryOn = (primary: boolean): WallAction[] =>
    target && onward ? [{ id: "continue", label: `Continue on ${target.name}`, primary, agent: target.agent, prompt: onward }] : [];
  const again = (primary: boolean): WallAction[] =>
    own && isEngine(view.agent) ? [{ id: "retry", label: `Try again on ${name}`, primary, agent: view.agent, prompt: own }] : [];
  const targetLine = !onward || !target
    ? "No other engine has room right now."
    : target.left === null
      ? `${target.name} can carry on; the hub has no usage reading for it.`
      : `${target.name} has the most room, ${pct(target.left)}% left.`;

  const wait = view.wait && view.wait.state !== "cancelled" ? view.wait : null;
  if (wait?.state === "waiting") {
    return {
      headline,
      lines: [
        `The hub sends this request to ${name} ${when(wait.dueAt, now)}, one minute after the reset.`,
        "A new message in this thread cancels it."
      ],
      actions: [{ id: "cancel_wait", label: "Cancel wait", primary: false }, ...carryOn(false)],
      recheckAt: Math.max(now + 2_000, wait.dueAt + 2_000)
    };
  }
  if (wait?.state === "running") {
    return { headline, lines: [`The hub is sending this request to ${name} now.`], actions: [], recheckAt: now + 3_000 };
  }
  if (wait?.state === "done") {
    return { headline, lines: [wait.result ?? `Sent to ${name} after the reset.`], actions: [], recheckAt: null };
  }
  if (wait) {
    const line = wait.state === "missed"
      ? "The hub or this Mac was off at the reset, so the request was not sent. The hub never sends it late."
      : wait.state === "unknown"
        ? `The hub stopped while it was sending this request. Check the thread before you send it again.`
        : wait.result ?? "The hub could not send this request at the reset.";
    // After an unknown end nothing is the obvious next step, so no button is the main one.
    const sure = wait.state !== "unknown";
    return {
      headline,
      lines: [line],
      actions: input.isLast ? [...again(sure), ...carryOn(false)] : [],
      recheckAt: null
    };
  }

  if (!input.isLast) return { headline, lines: ["The thread has moved on."], actions: [], recheckAt: null };
  if (!own) return { headline, lines: [resetLine, "The hub found no request to send again."], actions: [], recheckAt: null };

  if (passed) {
    return { headline, lines: [resetLine], actions: [...again(true), ...carryOn(false)], recheckAt: null };
  }
  const canWait = view.waitNote === null;
  return {
    headline,
    lines: [
      resetLine,
      targetLine,
      // With no time at all the first line already says why the hub cannot wait.
      ...(!canWait && resetAt !== null && view.waitNote ? [view.waitNote] : [])
    ],
    actions: [
      ...carryOn(true),
      ...(canWait ? [{ id: "wait" as const, label: "Wait for reset", primary: !(target && onward) }] : [])
    ],
    recheckAt: resetAt !== null ? resetAt + 2_000 : null
  };
}

/** Whether a failed turn gets this card: it ended on a subscription limit of one of the engines. */
export function isQuotaWall(kind: string, agent: string | null | undefined): boolean {
  return kind === "quota" && Boolean(agent) && isEngine(agent as string);
}

/** A reply that a usage limit stopped. The turn was not stuck, so the next one carries on. */
export function isUsageLimitStop(msg: ThreadMessage | undefined): boolean {
  const code = msg?.metadata?.usage?.code;
  return code === "quota_exceeded" || code === "rate_limited";
}
