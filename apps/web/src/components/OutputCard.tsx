import { Check, Copy, FileCode2, FileText, Image as ImageIcon, Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchOutputText, getOutputContentUrl } from "../api.ts";
import type { RunOutputRecord } from "../types.ts";
import { copyToClipboard } from "../utils/format.ts";
import { copyOutputToClipboard, isTextCopyableOutput } from "../utils/outputCopy.ts";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface OutputCardProps {
  output: RunOutputRecord;
  compact?: boolean;
  onOpen: (output: RunOutputRecord) => void;
}

export function OutputCard({ output, compact = false, onOpen }: OutputCardProps) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const url = getOutputContentUrl(output.id);
  const copyable = isTextCopyableOutput(output);
  const Icon =
    output.kind === "image"
      ? ImageIcon
      : output.kind === "mockup"
        ? FileCode2
        : output.kind === "report"
          ? FileText
          : Paperclip;

  async function handleQuickCopy() {
    if (!copyable || copyStatus === "copying") return;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus("copying");
    const result = await copyOutputToClipboard({
      outputId: output.id,
      fetchText: fetchOutputText,
      copyText: copyToClipboard
    });
    if (result.ok) {
      setCopyStatus("copied");
      copyTimerRef.current = setTimeout(() => {
        setCopyStatus("idle");
        copyTimerRef.current = null;
      }, 2000);
    } else {
      setCopyStatus("error");
      copyTimerRef.current = setTimeout(() => {
        setCopyStatus("idle");
        copyTimerRef.current = null;
      }, 2500);
    }
  }

  return (
    <div className="group relative flex w-full flex-col overflow-hidden rounded-xl bg-[var(--bg-surface)] transition-colors hover:bg-[var(--bg-hover)] hairline">
      <button
        type="button"
        onClick={() => onOpen(output)}
        className="flex w-full flex-col text-left"
      >
        {output.kind === "image" && !compact && (
          <div className="relative flex h-40 w-full items-center justify-center overflow-hidden bg-[var(--bg-canvas)]">
            <img
              src={url}
              alt={output.title}
              loading="lazy"
              className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
            />
          </div>
        )}

        {output.kind === "report" && output.previewText && !compact && (
          <div className="line-clamp-3 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--text-muted)]">
            {output.previewText}
          </div>
        )}

        <div className={`flex w-full items-center gap-2.5 py-2.5 pl-3.5 ${copyable ? "pr-12" : "pr-3.5"}`}>
          {output.kind === "image" && compact ? (
            <img
              src={url}
              alt={output.title}
              loading="lazy"
              className="h-9 w-9 shrink-0 rounded-lg bg-[var(--bg-canvas)] object-cover"
            />
          ) : (
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-card)] text-[var(--text-secondary)]">
              <Icon className="h-4 w-4" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
              {output.title}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-subtle)]">
              <span className="uppercase">{output.kind}</span>
              <span>·</span>
              <span className="truncate font-mono">{output.filename}</span>
              <span>·</span>
              <span className="shrink-0">{formatBytes(output.sizeBytes)}</span>
            </div>
          </div>
        </div>
      </button>

      {copyable && (
        <button
          type="button"
          disabled={copyStatus === "copying"}
          onClick={() => void handleQuickCopy()}
          aria-label={
            copyStatus === "copied"
              ? `Copied ${output.filename}`
              : copyStatus === "error"
                ? `Copy failed for ${output.filename}`
                : `Copy ${output.filename}`
          }
          title={
            copyStatus === "copied"
              ? "Copied"
              : copyStatus === "error"
                ? "Copy failed"
                : "Copy file contents"
          }
          className="btn-icon btn-icon-sm absolute right-2 bottom-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          {copyStatus === "copied" ? (
            <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      )}
    </div>
  );
}
