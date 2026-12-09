import type { HandoffIntentMode } from "@luka-ai-hub/core";
import type { DeltaPatch, HandoffPointer, LivingHandoffLedger } from "./types.js";

export const HANDOFF_TOKEN_LIMIT = 1_500;
export const INVALIDATED_FILES_HEADER = "## INVALIDATED FILES — RE-READ BEFORE EDITING";
export const CRITIQUE_HEADER =
  "## Independent audit\nReview the cumulative change against the user's goal and decisions. Inspect the patch and relevant files, verify independently, and report concrete findings with file and line references.";

export function estimateHandoffTokens(text: string): number {
  // Approximation shared by routing, preview and offline replay. Weight punctuation and
  // multibyte text separately so code, paths and non-English text budget more conservatively.
  const words = text.match(/[a-zA-Z0-9 \t]+|[^a-zA-Z0-9 \t]/gu) ?? [];
  return words.reduce((sum, word) => sum + (/^[a-zA-Z0-9 \t]+$/.test(word)
    ? Math.ceil(word.length / 3)
    : Buffer.byteLength(word)), 0);
}

export function pointerLine(pointer: HandoffPointer): string {
  return `${pointer.path} (${pointer.lines} lines — ${pointer.summary})`;
}

export function budgetSections(sections: string[][], overflowPath?: string): string {
  const complete = sections.filter((section) => section.length > 1).flatMap((section) => [...section, ""]).join("\n").trim();
  if (estimateHandoffTokens(complete) <= HANDOFF_TOKEN_LIMIT) return complete;
  const notice = overflowPath ? `\n\nRead the complete handoff evidence at ${overflowPath}.` : "\n\nAdditional entries omitted.";
  let result = "";
  for (const [heading, ...entries] of sections) {
    let addedHeading = false;
    for (const rawEntry of entries) {
      const entry = heading === "## Goal" && estimateHandoffTokens(rawEntry) > 250
        ? `${rawEntry.slice(0, 500)}…`
        : rawEntry;
      const block = addedHeading ? `\n${entry}` : `${result ? "\n\n" : ""}${heading}\n${entry}`;
      if (estimateHandoffTokens(result + block + notice) > HANDOFF_TOKEN_LIMIT) continue;
      result += block;
      addedHeading = true;
    }
  }
  return result + notice;
}

function fileLines(ledger: LivingHandoffLedger, includeHunks: boolean): string[] {
  return ledger.git.files.map((file) => `- ${JSON.stringify(file.path)} ${file.status} (+${file.additions ?? "?"}/−${file.deletions ?? "?"})${includeHunks && file.hunks.length ? ` — ${file.hunks.join("; ")}` : ""}`);
}

function verificationLines(ledger: LivingHandoffLedger, intent: HandoffIntentMode): string[] {
  return ledger.verification.flatMap((receipt) => {
    const brief = `- ${receipt.command} — exit ${receipt.exitCode ?? "unreported"}${receipt.failed ? " (failed)" : ""}${receipt.pointer ? ` → ${pointerLine(receipt.pointer)}` : ""}${intent === "critique" ? "" : ` — ${receipt.summary}`}`;
    return intent === "unstick" && receipt.failed && receipt.output ? [brief, receipt.output] : [brief];
  });
}

export function ledgerSections(ledger: LivingHandoffLedger, intent: HandoffIntentMode): string[][] {
  const decisions = ["## Pinned user decisions and constraints", ...ledger.pinnedDecisions.map((decision) => `- ${decision}`)];
  const verification = ["## Verification truth", ...verificationLines(ledger, intent)];
  const goal = ["## Goal", ledger.goal];
  if (intent === "critique") {
    return [
      [CRITIQUE_HEADER.split("\n")[0]!, CRITIQUE_HEADER.split("\n")[1]!],
      goal, decisions, verification,
      ["## Cumulative diff", ...ledger.pointers.filter((p) => p.summary === "cumulative Git patch").map(pointerLine), ...fileLines(ledger, false)]
    ];
  }
  const git = ledger.git;
  const lastError = ledger.lastError;
  return [
    goal,
    decisions,
    ["## Last turn failure", ...(lastError && intent === "unstick"
      ? [...(lastError.pointer ? [pointerLine(lastError.pointer)] : []), lastError.text]
      : lastError ? [lastError.text.slice(0, 200)] : [])],
    verification,
    ["## Workspace and Git truth",
      git.head ? `Branch ${git.branch ?? "(detached)"} · base ${git.base ?? git.head} · HEAD ${git.head}` : "Git evidence unavailable.",
      ...git.commits.map((commit) => `- ${commit}`), ...fileLines(ledger, true)],
    ["## Evidence pointers", ...ledger.pointers.map(pointerLine)],
    ["## Recent turns (newest first)", ...ledger.recentTurns.map((turn) => `- User: ${turn.user}\n  Assistant: ${turn.assistant}`)]
  ];
}

export function renderLivingHandoffLedger(ledger: LivingHandoffLedger, intent: HandoffIntentMode, overflowPath?: string): string {
  return budgetSections(ledgerSections(ledger, intent), overflowPath);
}

export function renderDeltaPatch(delta: DeltaPatch, intent: HandoffIntentMode, overflowPath?: string): string {
  return budgetSections([
    [INVALIDATED_FILES_HEADER, ...(delta.invalidatedFiles.length
      ? delta.invalidatedFiles.map((file) => `- ${JSON.stringify(file)}`) : ["None"])],
    ...ledgerSections(delta.ledger, intent)
  ], overflowPath);
}
