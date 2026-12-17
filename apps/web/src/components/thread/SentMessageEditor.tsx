import { useRef, useState } from "react";
import type { MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";
import { closeSentEdit, setSentEditText, type SentEdit } from "../../utils/sentEdits.ts";

/** The pencil under a sent message; the editor gives focus back to it on close. */
export const SENT_EDIT_LABEL = "Edit as new message";

export function focusSentEditor(messageId: string): void {
  window.requestAnimationFrame(() => {
    const field = document.querySelector<HTMLTextAreaElement>(`[data-sent-editor="${CSS.escape(messageId)}"] textarea`);
    if (!field) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollIntoView({ block: "nearest" });
  });
}

function focusPencil(messageId: string): void {
  window.requestAnimationFrame(() => {
    const row = document.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
    row?.querySelector<HTMLElement>(`[data-sent-disclosure], button[aria-label="${SENT_EDIT_LABEL}"]`)
      ?.focus({ preventScroll: true });
  });
}

/**
 * Edit a sent message in its own box (ADR 0075 F67). The composer, its draft, files and selection
 * are not touched. Send adds a new message at the end; the original stays as it was.
 */
export function SentMessageEditor({
  messageId,
  edit,
  files,
  engineLabel,
  onSend
}: {
  messageId: string;
  edit: SentEdit;
  /** The message's files, when they go again too (attachments on). */
  files?: MessageAttachmentReceipt[];
  engineLabel: string;
  /** Resolves once the hub took it (or it waits in the queue); throws with what to tell him. */
  onSend: (text: string, files?: MessageAttachmentReceipt[]) => Promise<void>;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Two taps in one frame both see `sending` false: the ref sends once.
  const inFlight = useRef(false);
  const canSend = Boolean(edit.text.trim() || files?.length) && !sending;

  const cancel = () => {
    if (inFlight.current) return;
    closeSentEdit(messageId);
    focusPencil(messageId);
  };

  const send = async () => {
    if (inFlight.current || !(edit.text.trim() || files?.length)) return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    try {
      // The words at the moment of the tap: the field is read-only until the hub answers.
      await onSend(edit.text.trim(), files);
      closeSentEdit(messageId);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Not sent. Your edit is still here; try again.");
      focusSentEditor(messageId);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const fileNames = files?.map((f) => f.filename).join(", ");

  return (
    <div
      data-sent-editor={messageId}
      role="group"
      aria-label="Editing your message"
      className="mt-1.5 w-full min-w-[min(20rem,100%)] rounded-2xl border border-hairline bg-surface-raised p-2.5"
    >
      <textarea
        aria-label="Edit as a new message"
        aria-describedby={`sent-edit-hint-${messageId}`}
        value={edit.text}
        readOnly={sending}
        rows={3}
        onChange={(e) => {
          setError(null);
          setSentEditText(messageId, e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancel();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send();
          }
        }}
        className="block max-h-[40vh] min-h-[4.5rem] w-full resize-y bg-transparent px-1.5 py-1 text-base leading-relaxed text-fg placeholder:text-fg-3 focus:outline-none sm:text-title"
      />
      <p id={`sent-edit-hint-${messageId}`} className="px-1.5 pt-1 text-meta text-fg-3">
        Sends a new message to {engineLabel}. The original stays.
        {fileNames ? ` With ${files!.length === 1 ? "its file" : `its ${files!.length} files`}: ${fileNames}.` : ""}
      </p>
      {error && (
        <p role="alert" className="px-1.5 pt-1 text-meta text-danger-fg">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <button type="button" className="btn btn-ghost min-h-[44px] sm:pointer-fine:min-h-9" disabled={sending} onClick={cancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary min-h-[44px] sm:pointer-fine:min-h-9"
          disabled={!canSend}
          aria-busy={sending || undefined}
          onClick={() => void send()}
        >
          Send as new message
        </button>
      </div>
    </div>
  );
}
