/**
 * What a key in the composer does (ADR 0048 C6, report 5.5). While a run is going:
 * ⏎ queues the message as a chip, ⌘⏎ (Ctrl+⏎) stops the run and sends it now (Luka's choice,
 * 2026-12-11), and Esc stops. Idle: ⏎ and ⌘⏎ send. ↑ in an empty composer brings back the
 * last prompt. ⇧⏎ is a new line, and a key in the middle of IME composition is never a command.
 */
export type ComposerAction = "send" | "queue" | "steer" | "stop" | "restore-last" | null;

export interface ComposerKey {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
}

export interface ComposerState {
  running: boolean;
  hasText: boolean;
  /** Files alone can be sent too (ADR 0064). */
  hasAttachments?: boolean;
}

export function composerKeyAction(e: ComposerKey, s: ComposerState): ComposerAction {
  if (e.isComposing) return null;
  const hasDraft = s.hasText || Boolean(s.hasAttachments);
  const command = Boolean(e.metaKey || e.ctrlKey);
  if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
    if (!hasDraft) return null;
    if (!s.running) return "send";
    return command ? "steer" : "queue";
  }
  if (e.key === "Escape" && !command && !e.shiftKey && !e.altKey) return s.running ? "stop" : null;
  if (e.key === "ArrowUp" && !command && !e.shiftKey && !e.altKey && !hasDraft) return "restore-last";
  return null;
}
