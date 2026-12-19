/**
 * The one status line in the phone's file tray (iPhone audit F57 B, decision D6).
 *
 * Between the thread and the bar there is the tray row and this line, nothing else: upload
 * progress, a picker opening, a long paste, a hand-off brief or the cost of the files each say
 * themselves here, one at a time, and their detail opens from the line. A warning that needs him
 * is never replaced by a calmer line (ADR 0064 §9), so blocking states rank first.
 */

import type { NativePickerSource } from "./nativeComposer.ts";

type ComposerStatusKind = "blocking" | "longPaste" | "picking" | "upload" | "handoff" | "cost";

export interface ComposerStatusInput {
  /** A file that cannot go as it is (blocked, quarantined, needs choosing again, failed). */
  blocking?: string | null;
  /** A long paste waits for "Attach as file" or "Keep as text" (decision D3). */
  longPaste?: boolean;
  /** A native picker was asked to open and has not answered yet. */
  picking?: NativePickerSource | null;
  /** Files still being added. */
  upload?: { done: number; total: number } | null;
  /** The thread changes engine on the next send and carries a brief. */
  handoff?: { engine: string } | null;
  /** What the files cost or how they go (`buildAttachmentCostHint`), when it is not a refusal. */
  cost?: { text: string; tone: "attention" | "neutral" } | null;
}

export interface ComposerStatus {
  kind: ComposerStatusKind;
  text: string;
  tone: "danger" | "attention" | "neutral";
}

const SOURCE_WORDS: Record<NativePickerSource, string> = {
  photos: "Opening Photos…",
  camera: "Opening Camera…",
  files: "Opening Files…"
};

/** The single most important line, or null when nothing needs saying. Pure: same input, same line. */
export function pickComposerStatus(input: ComposerStatusInput): ComposerStatus | null {
  if (input.blocking) return { kind: "blocking", text: input.blocking, tone: "danger" };
  if (input.longPaste) return { kind: "longPaste", text: "Long paste. Attach it as a file?", tone: "neutral" };
  if (input.picking) return { kind: "picking", text: SOURCE_WORDS[input.picking], tone: "neutral" };
  const upload = input.upload;
  if (upload && upload.total > 0 && upload.done < upload.total) {
    return { kind: "upload", text: `Adding ${Math.min(upload.done + 1, upload.total)} of ${upload.total}`, tone: "neutral" };
  }
  if (input.cost?.tone === "attention") return { kind: "cost", text: input.cost.text, tone: "attention" };
  if (input.handoff) return { kind: "handoff", text: `Next send goes to ${input.handoff.engine} with a brief`, tone: "neutral" };
  if (input.cost) return { kind: "cost", text: input.cost.text, tone: "neutral" };
  return null;
}

/** States of a tile that block or change what Send does, in the words the line uses. */
export function blockingTileLine(states: readonly string[]): string | null {
  const count = (state: string) => states.filter((s) => s === state).length;
  const parts: string[] = [];
  const blocked = count("blocked");
  const held = count("quarantined");
  const reselect = count("needs_reselect");
  const failed = count("error");
  if (blocked) parts.push(blocked === 1 ? "1 file can't be sent" : `${blocked} files can't be sent`);
  if (held) parts.push(held === 1 ? "1 file is held for a check" : `${held} files are held for a check`);
  if (reselect) parts.push(reselect === 1 ? "1 file needs choosing again" : `${reselect} files need choosing again`);
  if (failed) parts.push(failed === 1 ? "1 file didn't upload" : `${failed} files didn't upload`);
  return parts.length ? parts.join(" · ") : null;
}
