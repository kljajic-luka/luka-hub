/**
 * What ⌘K and phone search show before and while Luka types (ADR 0075 F29 and S06, audit 05
 * session 07). Pure, so session 10's palette and native search reuse it as is:
 *
 * - an empty query starts with recent work, then the actions that fit where he is;
 * - developer commands (review chains, personas, ADR drafts, effect counters) stay out of the
 *   empty list and are found by typing, so nothing is removed;
 * - message passages from the hub show only for threads this device lists now, so a deleted,
 *   hidden or moved thread loses its snippet and its count at once.
 */
import { fuzzyMatch, historyScore, type HistoryEntry } from "./paletteModes.ts";
import { commandWords } from "../commands/actionWords.ts";
import { PALETTE_GROUPS, type AppCommand } from "../commands/appCommands.ts";
import type { MessageSearchHit } from "../shared/api/search.ts";
import type { ThreadRecord } from "../types.ts";

/** Lower case without accents, as the hub's index folds them ("đ" stays a letter). */
export function foldText(text: string): string {
  let out = "";
  for (const ch of text) {
    const folded = ch.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    out += folded.length === ch.length ? folded : ch.length === 1 ? (folded[0] ?? " ") : ch;
  }
  return out;
}

const words = (text: string) => foldText(text).split(/[^\p{L}\p{N}@./-]+/u).filter(Boolean);

type RecentThread = Pick<ThreadRecord, "id" | "updatedAt" | "archivedAt" | "autoRunId">;

/** The newest threads, not the open one, not archived. */
export function recentThreads<T extends RecentThread>(threads: readonly T[], openThreadId: string | null, limit = 5): T[] {
  return threads
    .filter((t) => t.id !== openThreadId && !t.archivedAt && !t.autoRunId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

export interface AuthorizedHit<T> {
  hit: MessageSearchHit;
  thread: T;
}

/**
 * Hits for threads this device may open now: listed, in the same project as when the hub found
 * them, and not already shown as a title match. Everything else is dropped with its snippet.
 */
export function authorizedHits<T extends Pick<ThreadRecord, "id" | "workspaceId" | "autoRunId">>(
  hits: readonly MessageSearchHit[],
  threads: readonly T[],
  shown: ReadonlySet<string> = new Set()
): Array<AuthorizedHit<T>> {
  const byId = new Map(threads.map((t) => [t.id, t]));
  return hits.flatMap((hit) => {
    const thread = byId.get(hit.threadId);
    if (!thread || thread.autoRunId || thread.workspaceId !== hit.workspaceId || shown.has(thread.id)) return [];
    return [{ hit, thread }];
  });
}

/** In a thread these lead; elsewhere the ways into work do (find.png, ADR 0075). */
const THREAD_ACTIONS = ["hand-off", "diff-drawer", "open-outputs", "transcript-detail", "open-context"];
const HOME_ACTIONS = ["new-thread", "next-needs-you", "auto-runs", "usage"];

export interface RankedCommand {
  command: AppCommand;
  /** The heading it shows under: its own group, or the open thread's for the actions that act on it. */
  group: string;
}

export interface CommandContext {
  /** The open thread's title, when a thread is open. */
  threadTitle?: string | null;
  history?: readonly HistoryEntry[];
  now?: number;
  fuzzy?: boolean;
}

function contextRank(id: string, ctx: CommandContext): number {
  const lead = ctx.threadTitle ? THREAD_ACTIONS : HOME_ACTIONS;
  const at = lead.indexOf(id);
  return at < 0 ? lead.length : at;
}

/** How well a command's name fits the query; null when nothing about it does. */
function matchRank(command: AppCommand, query: string, fuzzy: boolean): number | null {
  const terms = words(query);
  if (!terms.length) return null;
  const label = foldText(command.label);
  const phrase = terms.join(" ");
  const labelWords = words(command.label);
  const hay = foldText([command.label, command.group, command.hint ?? "", commandWords(command.id)].join(" "));
  if (fuzzy && terms.length === 1 && phrase.length >= 2 && phrase.length <= 3) {
    // A compressed name ("td" → Tidy, "dn" → density) or its initials ("ho" → Hand off)
    // beats an incidental substring in "show", but not an exact name or a label prefix.
    if (label === phrase) return 0;
    if (label.startsWith(phrase)) return 1;
    if (labelWords.map(w => w[0]).join("").startsWith(phrase)) return 1.25;
    if (labelWords.some(w => w.startsWith(phrase[0]!) && (fuzzyMatch(w, phrase)?.cost ?? Infinity) <= 5)) return 1.75;
  }
  if (!terms.every((t) => hay.includes(t))) {
    const match = fuzzy && fuzzyMatch(command.label, query);
    return match ? 5 + match.cost : null;
  }
  if (label === phrase) return 0;
  if (label.startsWith(phrase)) return 1;
  if (terms.every((t) => labelWords.some((w) => w.startsWith(t)))) return 2;
  if (terms.every((t) => label.includes(t))) return 3;
  return 4;
}

/**
 * The palette's actions. Empty: no developer commands, the actions on the open thread first under
 * its name, then the stable groups. Typed: every command, best name first; ties keep the
 * contextual and registry order, so nothing jumps between two keystrokes that rank it the same.
 */
export function rankCommands(commands: readonly AppCommand[], query: string, ctx: CommandContext = {}): RankedCommand[] {
  const listed = commands.filter((c) => !c.menuOnly);
  const order = new Map(listed.map((c, i) => [c.id, i]));
  const usage = (id: string) => historyScore(ctx.history ?? [], id, ctx.now ?? 0);
  const groupAt = (c: AppCommand) => PALETTE_GROUPS.indexOf(c.group);
  const here = (c: AppCommand) => Boolean(ctx.threadTitle) && THREAD_ACTIONS.includes(c.id);
  const heading = (c: AppCommand) => (here(c) ? `In ${ctx.threadTitle}` : c.group);
  if (!query.trim()) {
    return listed
      .filter((c) => !c.advanced)
      .sort((a, b) => Number(here(b)) - Number(here(a))
        || (here(a) ? contextRank(a.id, ctx) - contextRank(b.id, ctx) : 0)
        || groupAt(a) - groupAt(b)
        || (a.group === "Navigation" ? contextRank(a.id, ctx) - contextRank(b.id, ctx) : 0)
        || usage(b.id) - usage(a.id) || order.get(a.id)! - order.get(b.id)!)
      .map((command) => ({ command, group: heading(command) }));
  }
  return listed
    .flatMap((command) => {
      const rank = matchRank(command, query, ctx.fuzzy ?? false);
      return rank === null ? [] : [{ command, rank }];
    })
    .sort((a, b) => a.rank - b.rank
      || usage(b.command.id) - usage(a.command.id)
      || contextRank(a.command.id, ctx) - contextRank(b.command.id, ctx)
      || order.get(a.command.id)! - order.get(b.command.id)!)
    .map(({ command }) => ({ command, group: "Actions" }));
}
