import type { ProofView } from "../../shared/types/proof.ts";
import { durationText } from "../../utils/runCommand.ts";
import type { Trust } from "./proofWatch.ts";

type Tone = "good" | "bad" | "quiet";

/** The one state on the finished line, and what a screen reader hears for it. */
export function proofLabel(view: ProofView): { text: string; spoken: string; tone: Tone } | null {
  switch (view.state) {
    case "none": return null;
    case "proven": return view.run && view.run.attempts > 1
      ? { text: `Proven on the ${view.run.attempts === 2 ? "2nd" : "3rd"} try`, spoken: `Proven: the project's check passed on this code on try ${view.run.attempts}`, tone: "good" }
      : { text: "Proven", spoken: "Proven: the project's check passed on this code", tone: "good" };
    case "failed": return { text: "Failed", spoken: "Failed: the project's check fails on this code", tone: "bad" };
    case "recheck": return { text: "Needs recheck", spoken: "Needs recheck: the last result is not about this code", tone: "quiet" };
    case "checking": return { text: "Checking…", spoken: "The project's check is running", tone: "quiet" };
    case "unchecked": return { text: "Unchecked", spoken: "Unchecked: no check result for this code", tone: "quiet" };
  }
}

/** What the finished line can say now, or null when that is nothing. "Proven" stands only while it is sure. */
export function lineView(view: ProofView | null, trust: Trust, sure: boolean): ProofView | null {
  return view && proofLabel(view) && (sure || (trust !== "old" && view.state !== "proven")) ? view : null;
}

/** The line under the sheet's title: which command, how long it took. */
export function proofSummary(view: ProofView): string {
  const command = view.run?.command ?? view.check?.command;
  if (!command) return "The hub runs one command that says whether this project works.";
  const ms = view.state === "checking" ? null : view.run?.durationMs;
  return typeof ms === "number" ? `${command} · ${durationText(ms)}` : command;
}

/** What the engine gets for "Fix it": the command and the first failing lines, and nothing to guess. */
export function fixPrompt(run: NonNullable<ProofView["run"]>): string {
  const lines = run.failure.trim() || "It printed nothing.";
  const longest = Math.max(2, ...[...lines.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return [
    `The hub ran this project's check on your changes and it failed: \`${run.command}\` ended with exit code ${run.exitCode ?? "unknown"}.`,
    "The first failing lines:",
    `${fence}text\n${lines}\n${fence}`,
    "Find the cause and fix it in the code. Leave the check itself as it is. If the check is what is wrong, say so instead of changing it."
  ].join("\n\n");
}

/** What an open sheet shows of an answer that may be old by now: everything but its "Proven". What happened is not known yet either. */
export function sheetView(view: ProofView, sure: boolean): ProofView {
  return sure || view.state !== "proven" ? view : { ...view, state: "none", reason: "Not known yet whether this still holds." };
}

/** Something did not work, or the hub asks before it runs exactly this command. */
export interface ProofNote {
  text: string;
  about?: string;
  risky?: boolean;
}

/** A question is about one text. Once he changes the command it is gone, and "Run it anyway" with it. */
export function noteFor(note: ProofNote | null, typed: string | null): ProofNote | null {
  return note && (!note.about || typed === null || note.about === typed.trim()) ? note : null;
}
