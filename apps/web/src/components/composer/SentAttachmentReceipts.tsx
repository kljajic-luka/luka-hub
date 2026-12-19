import * as Dialog from "@radix-ui/react-dialog";
import type { MessageAttachmentReceipt } from "@luka-ai-hub/core/attachments";
import { ChevronDown, Download, File, FileCode2, FileText, Image as ImageIcon, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchAttachmentContentBlob } from "../../api.ts";
import { fileTypeLabel, formatTileBytes } from "../../utils/attachmentTileStrip.ts";
import { collapsesSentFiles, RECEIPT_TEXT_PREVIEW_BYTES, receiptDeliveryLabel, receiptOmission, receiptPreviewKind, sentFilesSummary } from "../../utils/attachmentSend.ts";
import { SheetGrabber } from "../SheetGrabber.tsx";
import { OriginalPicture, PictureThumb } from "./AttachmentPicture.tsx";

interface Scope {
  workspaceId: string;
  threadId: string;
}

function ReceiptIcon({ kind }: { kind: MessageAttachmentReceipt["kind"] }) {
  const Icon = kind === "image" ? ImageIcon : kind === "code" ? FileCode2 : kind === "text" || kind === "pdf" || kind === "ooxml" ? FileText : File;
  return <Icon aria-hidden className="h-4 w-4 shrink-0 text-fg-3" />;
}

function copyLabel(receipt: MessageAttachmentReceipt) {
  const copy = receipt.workspaceCopy;
  if (!copy) return null;
  return copy.status === "saved" ? `Saved to ${copy.relPath}` : copy.reason ?? "Workspace copy skipped.";
}

/** The files of a sent message. Each opens the original the hub kept, not a local copy. */
export function SentAttachmentReceipts({ receipts, scope, sending, align = "end", detail }: {
  receipts: MessageAttachmentReceipt[];
  scope: Scope | null;
  /** The hub has not confirmed the message yet: what the agent read is not known. */
  sending: boolean;
  /** His messages sit on the right; an agent's request on the left. */
  align?: "start" | "end";
  /** Says something else under the name than what reached the agent. */
  detail?: (receipt: MessageAttachmentReceipt) => string;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const openedFrom = useRef<HTMLButtonElement | null>(null);
  const open = receipts.find((r) => r.attachmentId === openId) ?? null;
  const narrow = useNarrow();
  const grouped = collapsesSentFiles(receipts.length, narrow);
  const [expanded, setExpanded] = useState(false);
  const pictures = receipts.filter((r) => r.kind === "image").slice(0, 3);
  const summary = grouped ? sentFilesSummary(receipts, sending) : "";
  return (
    <>
      {grouped && (
        <div className={`sent-att-list${align === "start" ? " sent-att-list-start" : ""}`}>
          <button
            type="button"
            data-sent-group
            aria-expanded={expanded}
            aria-label={`${summary}. ${expanded ? "Hide" : "Show"} each file`}
            onClick={() => setExpanded((v) => !v)}
            className="sent-att-chip sent-att-group press"
          >
            {pictures.length > 0 ? (
              <span className="att-summary-thumbs" aria-hidden>
                {pictures.map((r) => (
                  <span key={r.attachmentId} className="att-summary-thumb">
                    <PictureThumb attachmentId={r.attachmentId} scope={scope}>
                      <ReceiptIcon kind={r.kind} />
                    </PictureThumb>
                  </span>
                ))}
              </span>
            ) : (
              <ReceiptIcon kind={receipts[0]!.kind} />
            )}
            <span className="min-w-0 text-left text-meta text-fg">{summary}</span>
            <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-fg-3${expanded ? " rotate-180" : ""}`} />
          </button>
        </div>
      )}
      {(!grouped || expanded) && <ul data-sent-attachments aria-label="Files in this message" className={`sent-att-list${align === "start" ? " sent-att-list-start" : ""}`}>
        {receipts.map((receipt) => (
          <li key={receipt.attachmentId} className="min-w-0">
            <button
              type="button"
              data-sent-attachment={receipt.attachmentId}
              disabled={!scope}
              onClick={(e) => {
                openedFrom.current = e.currentTarget;
                setOpenId(receipt.attachmentId);
              }}
              aria-label={`Open ${receipt.filename}, ${formatTileBytes(receipt.sizeBytes)}${sending ? "" : `, ${detail ? detail(receipt) : receiptDeliveryLabel(receipt)}`}${!sending && copyLabel(receipt) ? `, ${copyLabel(receipt)}` : ""}`}
              className="sent-att-chip press"
            >
              {receipt.kind === "image" ? (
                <span className="att-thumb sent-att-thumb">
                  <PictureThumb attachmentId={receipt.attachmentId} scope={scope}>
                    <ReceiptIcon kind={receipt.kind} />
                  </PictureThumb>
                </span>
              ) : (
                <ReceiptIcon kind={receipt.kind} />
              )}
              <span className="min-w-0 text-left">
                <span className="block truncate text-meta font-medium text-fg">{receipt.filename}</span>
                <span className="block truncate text-caption text-fg-3">
                  {formatTileBytes(receipt.sizeBytes)}
                  {sending ? "" : ` · ${detail ? detail(receipt) : receiptDeliveryLabel(receipt)}`}
                </span>
                {!sending && copyLabel(receipt) && <span className="block break-all text-caption text-fg-2">{copyLabel(receipt)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>}
      <Dialog.Root open={Boolean(open)} onOpenChange={(next) => !next && setOpenId(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
          <Dialog.Content
            data-sent-attachment-viewer
            aria-describedby={undefined}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              openedFrom.current?.focus({ preventScroll: true });
            }}
            className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-2xl bg-surface-overlay px-5 pb-5 pt-2 shadow-[var(--shadow-elevated)] sm:inset-x-auto sm:bottom-auto sm:left-[calc(50%-20rem)] sm:top-[9vh] sm:w-[40rem] sm:rounded-xl sm:pt-5"
          >
            <SheetGrabber className="sm:hidden" />
            {open && scope && <ReceiptViewer key={open.attachmentId} receipt={open} scope={scope} />}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

/** A phone narrower than 400 px groups two files already (decision D7). */
function useNarrow(): boolean {
  const query = "(max-width: 399px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.(query).matches));
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const update = () => setNarrow(list.matches);
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, []);
  return narrow;
}

type Content =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "idle" }
  | { phase: "ready"; url: string; text: string | null; cut: boolean };

function ReceiptViewer({ receipt, scope }: { receipt: MessageAttachmentReceipt; scope: Scope }) {
  const preview = receiptPreviewKind(receipt);
  const omission = receiptOmission(receipt);
  const [wanted, setWanted] = useState(preview !== "none");
  const [content, setContent] = useState<Content>({ phase: wanted ? "loading" : "idle" });
  const { attachmentId } = receipt;
  const { workspaceId, threadId } = scope;

  useEffect(() => {
    if (!wanted) return;
    const ac = new AbortController();
    let url: string | null = null;
    setContent({ phase: "loading" });
    void (async () => {
      const blob = await fetchAttachmentContentBlob(attachmentId, { workspaceId, threadId }, ac.signal);
      const text = preview === "text" ? await blob.slice(0, RECEIPT_TEXT_PREVIEW_BYTES).text() : null;
      if (ac.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setContent({ phase: "ready", url, text, cut: blob.size > RECEIPT_TEXT_PREVIEW_BYTES });
    })().catch((err: unknown) => {
      if (!ac.signal.aborted) setContent({ phase: "error", message: err instanceof Error ? err.message : "Could not open this file" });
    });
    return () => {
      ac.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [wanted, attachmentId, workspaceId, threadId, preview]);

  const note = (message: string) => <p className="px-4 text-center text-ui text-fg-2">{message}</p>;
  return (
    <>
      <div className="flex items-center justify-between gap-2 pb-2 pt-2 sm:pt-0">
        <div className="flex min-w-0 items-center gap-2">
          <ReceiptIcon kind={receipt.kind} />
          <Dialog.Title className="truncate text-title font-semibold tracking-[-0.01em] text-fg">{receipt.filename}</Dialog.Title>
        </div>
        <Dialog.Close asChild>
          <button type="button" aria-label="Close file" className="btn-icon btn-icon-sm hit-44">
            <X className="h-4 w-4" />
          </button>
        </Dialog.Close>
      </div>
      <p className="text-meta text-fg-3">
        {fileTypeLabel(receipt.mimeType, receipt.filename)} · {formatTileBytes(receipt.sizeBytes)} · {receiptDeliveryLabel(receipt)}
      </p>
      {copyLabel(receipt) && <p className="break-all text-meta text-fg-2">{copyLabel(receipt)}</p>}
      {omission && (
        <p data-receipt-omission className="mt-1 text-meta text-fg-2">
          {omission}
        </p>
      )}
      <div className="sent-att-body">
        {content.phase === "loading" && (
          <span role="status" className="inline-flex items-center gap-2 text-ui text-fg-3">
            <Loader2 aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
            Opening…
          </span>
        )}
        {content.phase === "error" && <div role="alert">{note(content.message)}</div>}
        {receipt.kind === "image" && (content.phase === "idle" || (content.phase === "ready" && preview === "none")) && (
          <OriginalPicture
            url={null}
            why={`The original is ${formatTileBytes(receipt.sizeBytes)}.`}
            attachmentId={attachmentId}
            filename={receipt.filename}
            scope={scope}
          />
        )}
        {receipt.kind !== "image" && content.phase === "idle" && note("No preview for this file. You can download the original.")}
        {content.phase === "ready" &&
          (content.text !== null ? (
            <pre tabIndex={0} aria-label={`Contents of ${receipt.filename}`} className="sent-att-text">
              {content.text}
              {content.cut ? "\n… The preview ends here. Download the file to see the rest." : ""}
            </pre>
          ) : preview === "image" ? (
            <OriginalPicture url={content.url} attachmentId={attachmentId} filename={receipt.filename} scope={scope} />
          ) : (
            receipt.kind !== "image" && note("The file is ready to save.")
          ))}
      </div>
      <div className="mt-4 flex justify-end">
        {content.phase === "ready" ? (
          <a href={content.url} download={receipt.filename} className="btn btn-primary btn-sm hit-44">
            <Download aria-hidden className="h-3.5 w-3.5" />
            Download original
          </a>
        ) : (
          content.phase === "idle" && (
            <button type="button" onClick={() => setWanted(true)} className="btn btn-primary btn-sm hit-44">
              <Download aria-hidden className="h-3.5 w-3.5" />
              Get the file
            </button>
          )
        )}
      </div>
    </>
  );
}
