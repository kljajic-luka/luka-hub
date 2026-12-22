/** What the hub's own run of a project's check says about a thread's code (ADR 0081). */
export type ProofState = "none" | "proven" | "failed" | "unchecked" | "recheck" | "checking";

export interface ProofView {
  state: ProofState;
  /** Why, in a sentence, for every state but `proven`. */
  reason: string | null;
  /** The command he confirmed for this project. */
  check: { command: string; confirmedAt: string; durationMs: number } | null;
  /** Parts of the check that differ in this thread from the ones he confirmed. */
  checkChanged: string[];
  suggestions: { command: string; detail: string }[];
  /** The check takes long, so it starts on a tap only. */
  waits: boolean;
  /** Which moment this is about: `start of the hub:number`. A page that heard a newer one asks again. */
  mark: string;
  /** The engine that last changed this code, if the hub saw it. */
  writer: string | null;
  run: {
    id: string;
    command: string;
    outcome: "running" | "passed" | "failed" | "void" | "refused" | "timeout" | "stopped" | "interrupted" | "died" | "stale";
    exitCode: number | null;
    attempts: number;
    /** The first failing lines. */
    failure: string;
    /** The end of the output, when it was asked for. */
    log: string;
    durationMs: number | null;
    /** He can say that this run is the project's check. */
    confirmable: boolean;
  } | null;
}

/** The hub asks before it runs this command, or will not run it at all. */
export interface ProofNeeds {
  needs: { kind: string; reason: string };
}
