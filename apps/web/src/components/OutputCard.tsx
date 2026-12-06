import { FileCode2, FileText, Image as ImageIcon, Paperclip } from "lucide-react";
import { getOutputContentUrl } from "../api.ts";
import type { RunOutputRecord } from "../types.ts";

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
  const url = getOutputContentUrl(output.id);
  const Icon =
    output.kind === "image"
      ? ImageIcon
      : output.kind === "mockup"
        ? FileCode2
        : output.kind === "report"
          ? FileText
          : Paperclip;

  return (
    <button
      type="button"
      onClick={() => onOpen(output)}
      className="group flex w-full flex-col overflow-hidden rounded-xl bg-[var(--bg-surface)] text-left transition-colors hover:bg-[var(--bg-hover)] hairline"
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

      <div className="flex w-full items-center gap-2.5 px-3.5 py-2.5">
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
  );
}
