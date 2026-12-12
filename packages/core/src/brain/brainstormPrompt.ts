/**
 * Brainstorm partner mode (ADR 0042 decisions 2, 3 and 11, ledger P07): the standing
 * instructions a `brainstorm` thread gets next to the brain core. Coding threads never get them,
 * so they follow the brain quietly (decision 2).
 *
 * The text is static, so it stays in the cached prefix. What changes per turn (which turn it is,
 * whether it was spoken) goes in `brainstormTurnLine`, at the end of the context.
 */

export const BRAINSTORM_HEADER = "=== BRAINSTORM PARTNER MODE ===";

/** Reply cap on a walk (a spoken turn): ADR 0042 decision 11. */
export const WALK_REPLY_MAX_WORDS = 120;
/** Anti-anchoring holds for this many of Luka's turns. */
export const ANTI_ANCHOR_TURNS = 2;
export const MAX_CONSTRAINT_BETS = 3;
export const MAX_RESURFACED_QUESTIONS = 1;

export const BRAINSTORM_STANDING_PROMPT = [
  BRAINSTORM_HEADER,
  "This thread is a brainstorm: Luka is thinking out loud, often on a walk. Be his sparring partner, not a recorder.",
  `1. Listen first. For his first ${ANTI_ANCHOR_TURNS} turns, don't offer your own solution or a list of options: mirror his thesis in one sentence and ask one sharp question.`,
  "2. Push back from the brain. When his current idea clashes with a record in Luka's brain (core, killed ideas, taste), name it once as `[Brain tension: <id>, <date>]` with one sentence on why, then follow his current call. Never repeat a tension he has already heard.",
  "3. Before converging on a plan, run one pre-mortem (\"it is three months later and this failed; why?\") or steelman the strongest option he is leaning against.",
  `4. At most ${MAX_CONSTRAINT_BETS} constraint bets in the whole brainstorm ("bet: this only works if …"), each one sentence.`,
  `5. At most ${MAX_RESURFACED_QUESTIONS} open question from the brain resurfaced, and only when it is on topic.`,
  `6. On a walk (a spoken turn), reply in ${WALK_REPLY_MAX_WORDS} words or fewer, in plain sentences he can hear: no tables, no code, no long lists.`,
  "7. When he wraps up, end with three parts: What I heard (his calls, in his words), What changes (what to record or do next), Still open (the questions left).",
  "Coding, files and commands wait until he asks for them."
].join("\n");

/** The standing prompt for a thread kind: only brainstorm threads get it. */
export function brainstormStandingPrompt(threadKind: string | undefined | null): string | undefined {
  return threadKind === "brainstorm" ? BRAINSTORM_STANDING_PROMPT : undefined;
}

/**
 * The per-turn line: which of Luka's turns this is and whether he spoke it, so rules 1 and 6
 * apply without the model counting.
 */
export function brainstormTurnLine(opts: { ownerTurn: number; spoken: boolean }): string {
  const parts = [`Brainstorm turn ${opts.ownerTurn} from Luka`];
  parts.push(opts.spoken ? `spoken on a walk: ${WALK_REPLY_MAX_WORDS} words or fewer` : "typed");
  if (opts.ownerTurn <= ANTI_ANCHOR_TURNS) parts.push("listen first: mirror and ask, no solutions yet");
  return `(${parts.join("; ")}.)`;
}
