import type { RunOutputRecord } from "../types.ts";
import { fetchOutputs } from "../api.ts";

/**
 * A path in a reply that points into a run's outputs folder (ADR 0082). It only names a run and
 * a file; whether that file may open is the hub's answer, from its saved records.
 */
export interface OutputTarget {
  runId: string;
  relPath: string;
}

const IN_OUTPUTS = /(?:^|\/)\.hub\/runs\/([A-Za-z0-9_-]{4,100})\/outputs\/(.+)$/;
/** A path on this Mac: absolute, or from the hub's folder. Never a web address or a command. */
const LOCAL = /^(?:file:\/\/\/|\/(?!\/)|(?:\.\/)?\.hub\/)/;

/** The run and file of a decoded path, or null when it leads anywhere else. */
export function outputTarget(path: string): OutputTarget | null {
  const hit = IN_OUTPUTS.exec(path);
  return hit ? { runId: hit[1]!, relPath: hit[2]!.replace(/:\d+(?:-\d+)?$/, "") } : null;
}

export function isOutputHref(href: string): boolean {
  return LOCAL.test(href) && outputTarget(href) !== null;
}

/** Inline code that is one whole path to a file: not a command, a pattern or a folder. */
export function isOutputPathText(text: string): boolean {
  return isOutputHref(text) && !/[*<>{}$|"\n]/.test(text) && /\.\w+(?::\d+(?:-\d+)?)?$/.test(text);
}

/**
 * The saved file a path stands for, or what to say when it does not open. The hub answers from
 * the records of this thread only, so another thread's run, a hidden name and a path that climbs
 * out of the folder all have no answer (ADR 0082).
 */
export async function findOutput(
  target: OutputTarget, threadId: string, opensWhen: "ready" | "done" | null
): Promise<{ output: RunOutputRecord } | { message: string }> {
  let found: RunOutputRecord[];
  try {
    found = await fetchOutputs({ threadId, runId: target.runId, path: target.relPath });
  } catch {
    return { message: "The hub didn't answer. Try again." };
  }
  const output = found[0];
  if (output && !output.missing) return { output };
  if (!output && opensWhen) return { message: opensWhen === "ready" ? "This file isn't ready yet. Try again in a moment." : "This file opens when the run is done." };
  return { message: "File unavailable. It isn't saved with this thread." };
}
