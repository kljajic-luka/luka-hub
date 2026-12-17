/**
 * What Home B says above its message bar (ADR 0067, Calm slice 10e). Pure: Home's one state
 * (slice 10a) and the brief this surface showed (slice 10d) in, one story out. The story never
 * decides what may be done in one tap: the hub did (slice 10c), and the projection carries it.
 *
 * The rules the story keeps (the slice's stop conditions):
 * - A command never vanishes: every action the lead fact offers has a control, and Context or
 *   Inspect is always there for a wait or a failure.
 * - Silence only when healthy: nothing above the bar means every required source is current and
 *   nothing waits. Checking is said, never clear.
 * - The story is placed apart from the editor, so a story coming or going moves no text.
 */
import type { HomeFact, HomeFactKind, HomeProjection } from "./homeState.ts";
import type { OfferShown } from "./morningOffer.ts";

/** A typed command for the action's owner. The story never parses a label to pick one. */
export type HomeStoryCommand =
  | { type: "answer"; optionId: "a" | "b" }
  | { type: "context"; threadId: string; workspaceId?: string }
  | { type: "open-thread"; threadId: string; workspaceId?: string }
  | { type: "retry" }
  | { type: "inspect"; threadId: string; workspaceId?: string }
  | { type: "auto-runs" }
  | { type: "review-plan"; date: string }
  | { type: "later" }
  // Only an explicit dismissal settles a failure (ADR 0075 F14).
  | { type: "dismiss"; threadId: string }
  | { type: "inbox" }
  | { type: "usage"; agent?: string };

interface HomeStoryAction {
  id: string;
  label: string;
  /** `primary` is the filled iris button; `option` an answer; `quiet` a text button. */
  tone: "primary" | "option" | "quiet";
  command: HomeStoryCommand;
  disabled?: boolean;
  /** The option this device already sent, shown pressed while the hub settles it. */
  pressed?: boolean;
}

type HomeStoryKind = "clear" | "checking" | "blocker" | "needs" | "failed" | "running" | "morning";

/** Soot's pose beside the bar. Quiet and Off draw the same truth as text. */
type HomeStoryPose = "idle" | "needs" | "failed" | "working";

export interface HomeStory {
  kind: HomeStoryKind;
  /** The kind and where it is: "Needs you · MaliRitam / One-tap logging". */
  eyebrow: string | null;
  /** The question or the diagnosis, 22/560. */
  title: string | null;
  /** The consequence or the safety of a retry. */
  detail: string | null;
  /** The brief's project lines (morning only). */
  lines: Array<{ project: string | null; action: string }>;
  actions: HomeStoryAction[];
  /** The one line beside Soot on the bar's edge: running work, or checking. */
  line: { text: string; command: HomeStoryCommand | null } | null;
  /** What this device's command is doing, said once per phase. */
  notice: string | null;
  /** Other urgent things, "1 needs you · 1 failed", one route to Inbox. */
  more: { text: string; command: HomeStoryCommand } | null;
  /** Usage or health: survives running, waiting and failure; never blocks a send. */
  warning: { text: string; command: HomeStoryCommand } | null;
  pose: HomeStoryPose;
  /** The one live-region sentence for this story. The same story says nothing again. */
  announce: string;
}

export interface HomeStoryNames {
  project: (workspaceId: string | undefined) => string | null;
  thread: (threadId: string | undefined) => string | null;
  agent: (agentId: string | undefined) => string | null;
}

const MORE_LABEL: Partial<Record<HomeFactKind, (n: number) => string>> = {
  "health-blocker": (n) => `${n} blocked`,
  wait: (n) => `${n} needs you`,
  "auto-run-needs-you": (n) => `${n} auto-run needs you`,
  failure: (n) => `${n} failed`
};

const EMPTY: Omit<HomeStory, "kind" | "pose" | "announce"> = {
  eyebrow: null,
  title: null,
  detail: null,
  lines: [],
  actions: [],
  line: null,
  notice: null,
  more: null,
  warning: null
};

function where(fact: HomeFact, names: HomeStoryNames): string | null {
  const project = names.project(fact.target?.workspaceId);
  const thread = names.thread(fact.target?.threadId);
  if (project && thread) return `${project} / ${thread}`;
  return project ?? thread;
}

function joined(...parts: Array<string | null | undefined>): string {
  return parts.filter((p): p is string => Boolean(p)).join(" · ");
}

/** "Monday, 14 December" in the hub's own date, never shifted by the device's zone. */
export function briefDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  const parts = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).formatToParts(Date.UTC(y, m - 1, d));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")}`;
}

function warningOf(p: HomeProjection, names: HomeStoryNames): HomeStory["warning"] {
  const w = p.warning;
  if (!w) return null;
  const agent = names.agent(w.target?.agent);
  if (w.kind === "usage-exhausted") return { text: joined(agent ? `${agent} is out of usage` : "Out of usage", w.detail), command: { type: "usage", ...(w.target?.agent ? { agent: w.target.agent } : {}) } };
  if (w.kind === "usage-warning") return { text: joined(agent ? `${agent} usage` : "Usage", w.detail), command: { type: "usage", ...(w.target?.agent ? { agent: w.target.agent } : {}) } };
  if (w.kind === "auto-run-sign-in") return { text: w.detail ?? "An auto-run needs a sign-in", command: { type: "auto-runs" } };
  return { text: w.detail ?? "An agent needs attention", command: { type: "inbox" } };
}

function moreOf(p: HomeProjection): HomeStory["more"] {
  const parts = p.otherUrgent.map(({ kind, count }) => MORE_LABEL[kind]?.(count)).filter((s): s is string => Boolean(s));
  return parts.length ? { text: parts.join(" · "), command: { type: "inbox" } } : null;
}

/**
 * Home B's story. `shown` is the brief this surface showed (slice 10d); the projection only lets
 * a brief lead once that is so, so a brief never interrupts twice.
 */
export function homeStory(p: HomeProjection | null, shown: OfferShown | null, names: HomeStoryNames): HomeStory {
  const story = leadStory(p, shown, names);
  // A command still out for something that no longer leads stays said until the hub settles it.
  const out = p?.inline;
  if (!story.notice && out && out.phase !== "ready" && out.offer.threadId !== p?.primary?.target?.threadId) story.notice = out.notice ?? null;
  return story;
}

function leadStory(p: HomeProjection | null, shown: OfferShown | null, names: HomeStoryNames): HomeStory {
  if (!p) return { ...EMPTY, kind: "checking", pose: "idle", line: { text: "Checking", command: null }, announce: "" };
  const warning = warningOf(p, names);
  const more = moreOf(p);
  const fact = p.primary;
  const checking = p.headline === "checking";
  const checkingLine = checking ? { text: "Reconnecting", command: null } : null;

  if (!fact) {
    if (checking) return { ...EMPTY, kind: "checking", pose: "idle", line: { text: "Checking", command: null }, warning, more, announce: "" };
    return { ...EMPTY, kind: "clear", pose: "idle", warning, more, announce: "" };
  }

  const threadId = fact.target?.threadId;
  const workspaceId = fact.target?.workspaceId;
  const at = where(fact, names);
  const thread = threadId ? { threadId, ...(workspaceId ? { workspaceId } : {}) } : null;

  switch (fact.kind) {
    case "health-blocker": {
      const agent = names.agent(fact.target?.agent);
      return {
        ...EMPTY,
        kind: "blocker",
        pose: "needs",
        eyebrow: joined("Needs you", agent),
        title: fact.detail ?? "An agent cannot run",
        actions: [{ id: "inbox", label: "Open Inbox", tone: "quiet", command: { type: "inbox" } }],
        line: checkingLine,
        more,
        warning,
        announce: joined("Needs you", fact.detail)
      };
    }
    case "wait":
    case "auto-run-needs-you": {
      const auto = fact.kind === "auto-run-needs-you";
      const inline = p.inline?.kind === "answer" && p.inline.offer.threadId === threadId ? p.inline : null;
      const question = inline?.offer.question ?? fact.detail ?? (auto ? "An auto-run is waiting on you" : "A thread is waiting on you");
      const actions: HomeStoryAction[] = [];
      if (inline) {
        const settled = inline.phase === "ready" || inline.phase === "conflict" || inline.phase === "refused";
        for (const o of inline.offer.options) {
          actions.push({
            id: `answer-${o.id}`,
            label: o.label,
            tone: "option",
            command: { type: "answer", optionId: o.id },
            ...(settled ? {} : { disabled: true }),
            ...(inline.chosen === o.id ? { pressed: true } : {})
          });
        }
      }
      if (auto) actions.push({ id: "context", label: "Open auto-run", tone: "quiet", command: { type: "auto-runs" } });
      else if (thread) actions.push({ id: "context", label: inline ? "Context" : "Open thread", tone: "quiet", command: { type: "context", ...thread } });
      else actions.push({ id: "context", label: "Open Inbox", tone: "quiet", command: { type: "inbox" } });
      return {
        ...EMPTY,
        kind: "needs",
        pose: "needs",
        eyebrow: joined("Needs you", auto ? "Auto-run" : at),
        title: question,
        actions,
        line: checkingLine,
        notice: inline && inline.phase !== "ready" ? (inline.notice ?? null) : null,
        more,
        warning,
        announce: joined("Needs you", question)
      };
    }
    case "failure": {
      const inline = p.inline?.kind === "retry" && p.inline.offer.threadId === threadId ? p.inline : null;
      const actions: HomeStoryAction[] = [];
      if (inline && (inline.phase === "ready" || inline.phase === "pending")) {
        actions.push({ id: "retry", label: "Retry", tone: "primary", command: { type: "retry" }, ...(inline.phase === "pending" ? { disabled: true } : {}) });
      }
      if (thread) actions.push({ id: "inspect", label: "Inspect failure", tone: "quiet", command: { type: "inspect", ...thread } });
      else actions.push({ id: "inspect", label: "Open Inbox", tone: "quiet", command: { type: "inbox" } });
      if (thread) actions.push({ id: "dismiss", label: "Dismiss", tone: "quiet", command: { type: "dismiss", threadId: thread.threadId } });
      const title = inline?.offer.diagnosis ?? fact.detail ?? "The run failed";
      return {
        ...EMPTY,
        kind: "failed",
        pose: "failed",
        eyebrow: joined("Failed", at),
        title,
        // A retry is offered only when the hub's record shows the turn did nothing.
        detail: inline ? "Nothing was changed. You can retry safely." : "Open it to see what changed before trying again.",
        actions,
        line: checkingLine,
        notice: inline && inline.phase !== "ready" ? (inline.notice ?? null) : null,
        more,
        warning,
        announce: joined("Failed", title)
      };
    }
    case "working":
    case "auto-run-working": {
      const auto = fact.kind === "auto-run-working";
      const text = joined("Running", auto ? "Auto-run" : at);
      return {
        ...EMPTY,
        kind: "running",
        pose: "working",
        line: { text, command: auto ? { type: "auto-runs" } : thread ? { type: "open-thread", ...thread } : null },
        more,
        warning,
        announce: text
      };
    }
    case "brief": {
      if (!shown) return { ...EMPTY, kind: checking ? "checking" : "clear", pose: "idle", line: checkingLine, more, warning, announce: "" };
      return {
        ...EMPTY,
        kind: "morning",
        pose: "idle",
        eyebrow: joined("Morning brief", briefDay(shown.date), shown.stale ? "Last checked" : null),
        lines: shown.lines.slice(0, 2).map((l) => ({ project: l.project, action: l.action })),
        // With no project lines the headline says it instead of filler.
        title: shown.lines.length ? null : shown.headline,
        actions: [
          { id: "review-plan", label: "Review plan", tone: "primary", command: { type: "review-plan", date: shown.date } },
          { id: "later", label: "Later", tone: "quiet", command: { type: "later" } }
        ],
        line: checkingLine,
        more,
        warning,
        announce: joined("Morning brief", shown.headline)
      };
    }
    default:
      return { ...EMPTY, kind: checking ? "checking" : "clear", pose: "idle", line: checkingLine, more, warning, announce: "" };
  }
}
