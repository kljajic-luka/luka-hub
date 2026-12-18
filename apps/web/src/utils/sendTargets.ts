import type { AccountAgentId, AccountSnapshot, MessageMetadata } from "../types.ts";
import { pct, windowRemaining } from "./capacity.ts";
import { getAgentVisual } from "./format.ts";

/**
 * Send and continue on another engine (ADR 0057). Pure, so the menu opens from what the page
 * already holds and never waits on the network.
 */

/** The engines a thread can move to, in the order the menu lists them. */
const ENGINES: readonly AccountAgentId[] = ["claude", "codex", "antigravity"];

export interface SendTarget {
  agent: AccountAgentId;
  name: string;
  /** "42% left", or null when the hub has no usage reading for this engine. */
  usage: string | null;
}

/** What is left on an engine's tighter window, as the menu says it. */
export function usageLeft(snap: AccountSnapshot | undefined, now = Date.now()): string | null {
  if (!snap) return null;
  const group = snap.quota.groups.find((g) => g.name === snap.quota.activeGroup) ?? snap.quota.groups[0];
  const five = windowRemaining(group?.windows.find((w) => w.window === "5h"), now);
  const week = windowRemaining(group?.windows.find((w) => w.window === "week"), now);
  if (five === null && week === null) return null;
  // The week is named only when it is the window that will stop the turn first.
  if (week !== null && (five === null || week < five)) return `${pct(week)}% of the week left`;
  return `${pct(five as number)}% left`;
}

/** Every available engine but the one the thread is on. Empty when the thread is on no engine of its own. */
export function sendTargets(opts: {
  current: string;
  accounts: AccountSnapshot[] | null;
  isAvailable: (agent: AccountAgentId) => boolean;
  now?: number;
}): SendTarget[] {
  if (!ENGINES.includes(opts.current as AccountAgentId)) return [];
  return ENGINES.filter((agent) => agent !== opts.current && opts.isAvailable(agent)).map((agent) => ({
    agent,
    name: getAgentVisual(agent).shortName,
    usage: usageLeft(opts.accounts?.find((a) => a.agent === agent), opts.now)
  }));
}

/** One menu row as plain text, for the native menus. */
export function sendTargetLabel(target: SendTarget): string {
  return target.usage ? `${target.name} · ${target.usage}` : target.name;
}

export interface SeamLine {
  /** "Claude to Codex", or "Codex to Claude · resumed" when the engine picked its session back up. */
  label: string;
  turnSeq: number;
  fellBack: boolean;
}

/**
 * The timeline line of a turn that moved the thread to another engine. Null for a turn on the
 * same engine and for turns saved before the hub kept the turn number.
 */
export function seamLine(handoff: MessageMetadata["handoff"] | undefined): SeamLine | null {
  if (!handoff?.fromAgent || !handoff.toAgent || handoff.fromAgent === handoff.toAgent) return null;
  if (typeof handoff.turnSeq !== "number") return null;
  const fellBack = Boolean(handoff.fellBack);
  const resumed = handoff.syncMode === "resume_delta" && !fellBack;
  return {
    label: `${getAgentVisual(handoff.fromAgent).shortName} to ${getAgentVisual(handoff.toAgent).shortName}${resumed ? " · resumed" : ""}`,
    turnSeq: handoff.turnSeq,
    fellBack
  };
}

/** The sheet's one line under its title: who to whom, what kind of brief, how large. */
export function briefSummary(
  brief: { fromAgent: string | null; toAgent: string; syncMode: "fresh_ledger" | "resume_delta"; estimatedTokens: number },
  fellBack: boolean
): string {
  const from = brief.fromAgent ? `${getAgentVisual(brief.fromAgent).shortName} to ` : "To ";
  const kind = fellBack
    ? "full brief, its session did not reopen"
    : brief.syncMode === "resume_delta" ? "resumed, only what changed" : "full brief";
  return `${from}${getAgentVisual(brief.toAgent).shortName} · ${kind} · about ${brief.estimatedTokens.toLocaleString("en-US")} tokens`;
}

/**
 * The engine picked in the bar is the one answering now: whatever brief the switch needed has
 * been sent. The panel that offered to edit it has nothing left to offer; the turn's own line
 * ("Claude to Antigravity · View brief") is the one entry (ADR 0075 F37). Another engine picked
 * during the run is a new switch, and its panel shows.
 */
export function handoffSent(
  messages: ReadonlyArray<{ id: string; role: string; agent?: string | null }>,
  streamingMessageId: string | null,
  selectedAgent: string
): boolean {
  if (!streamingMessageId) return false;
  const running = messages.find((message) => message.id === streamingMessageId);
  return running?.role === "assistant" && running.agent === selectedAgent;
}
