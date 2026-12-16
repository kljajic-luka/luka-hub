import type { RunOutputRecord } from "../types.ts";
import { getAgentVisual } from "./format.ts";

/**
 * Which files the Inspector may show (ADR 0075 F40): only the open thread's. Home has no
 * thread, so it lists none, whatever project the page last loaded. A file from another
 * project or thread never shows, even when a late response put it in the list.
 */
export interface FileScope {
  workspaceId: string;
  threadId: string | null;
}

export function filesInScope<T extends Pick<RunOutputRecord, "workspaceId" | "threadId">>(files: readonly T[], scope: FileScope): T[] {
  if (!scope.threadId) return [];
  return files.filter((f) => f.threadId === scope.threadId && f.workspaceId === scope.workspaceId);
}

export const scopeKey = (scope: FileScope): string => `${scope.workspaceId}\u0000${scope.threadId ?? ""}`;

/**
 * Opening a file waits for the hub to say it is still there. Only the newest request may
 * open, and only while its thread is still the one on screen: a slow answer must not open
 * one thread's file over the next.
 */
export function createOpenGate() {
  let latest = 0;
  return {
    begin(key: string): (currentKey: string) => boolean {
      const mine = ++latest;
      return (currentKey) => mine === latest && currentKey === key;
    },
    cancel(): void {
      latest += 1;
    }
  };
}

/**
 * A file name short enough for a chip, cut in the middle so the start and the extension
 * stay: "click-sound-woodb….wav" and "click-sound-rimsh….wav" stay apart.
 */
export function shortFileName(name: string, max = 20): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 6 ? name.slice(dot) : "";
  const head = Math.max(1, max - ext.length - 1);
  return `${name.slice(0, head)}…${ext}`;
}

const KIND_LABEL: Record<RunOutputRecord["kind"], string> = { image: "Image", mockup: "Mockup", report: "Report", file: "File" };

/** "waveform.svg · Image · Claude": the engine by its product name, as everywhere else. */
export function outputSubtitle(output: Pick<RunOutputRecord, "filename" | "kind" | "agent">): string {
  return [output.filename, KIND_LABEL[output.kind], output.agent ? getAgentVisual(output.agent).shortName : null].filter(Boolean).join(" · ");
}

/** Where the file is on the hub's Mac, from the hub's folder: shown on demand. */
export function outputPath(output: Pick<RunOutputRecord, "runId" | "relPath">): string {
  return `.hub/runs/${output.runId}/outputs/${output.relPath}`;
}
