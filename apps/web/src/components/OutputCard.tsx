import { raster } from "@luka-ai-hub/core/runOutputs";
import { Check, Copy, FileCode2, FileText, Image as ImageIcon, Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchOutputText } from "../api.ts";
import { Still } from "../features/files/index.ts";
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
  onOpen: (output: RunOutputRecord, button?: HTMLButtonElement) => void;
}

export function OutputCard({ output, compact = false, onOpen }: OutputCardProps) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copying" | "copied" | "error">("idle");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const state = output.generating ? "generating" : output.missing ? "missing" : "done";
  const ready = state === "done";
  const status = output.generating ? "Generating" : output.missing ? "File unavailable" : "Open";
  // A design saved without versions, or one that cannot be drawn, is its title.
  const poster = output.kind === "mockup" && Boolean(output.version) && output.still !== false;
  const name = compact ? output.relPath : output.filename;
  const copyable = ready && isTextCopyableOutput(output);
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
      fetchText: () => fetchOutputText(output),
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
    <div
      data-output-state={state}
      data-output-path={output.relPath}
      className={`group relative flex w-full flex-col overflow-hidden rounded-lg bg-surface-raised transition-colors hairline ${ready ? "hover:bg-surface-hover" : ""}`}
    >
      <button
        type="button"
        disabled={!ready}
        aria-label={`${status}, ${name}, ${output.kind}`}
        onClick={event => onOpen(output, event.currentTarget)}
        className="flex w-full flex-col text-left"
      >
        {(output.kind === "image" || poster) && !compact && (
          <div className="relative flex h-40 w-full items-center justify-center overflow-hidden bg-surface-canvas">
            {ready && <Still
              output={output}
              alt={output.title}
              className={`h-full w-full ${poster ? "object-cover object-top" : "object-contain"} transition-transform duration-[var(--dur-select)] ease-[var(--ease-out)] group-hover:scale-[1.02]`}
            >
              {poster && <Icon aria-hidden className="h-6 w-6 text-fg-3" />}
            </Still>}
          </div>
        )}

        {output.kind === "report" && !compact && (
          <div className="w-full border-b border-hairline bg-surface-raised px-3.5 py-2.5 font-mono text-caption leading-relaxed text-fg-3">
            <div className="line-clamp-3 h-[3lh] break-words">{ready && output.previewText}</div>
          </div>
        )}

        <div className={`flex w-full items-center gap-2.5 py-2.5 pl-3.5 ${copyable ? "pr-12" : "pr-3.5"}`}>
          {raster(output) && ready && compact ? (
            <Still output={output} alt={output.title} className="h-9 w-9 shrink-0 rounded-md bg-surface-canvas object-cover" />
          ) : (
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-raised text-fg-2">
              <Icon className="h-4 w-4" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className={`${compact ? "break-all" : "truncate"} text-ui font-medium ${output.generating ? "shimmer-text" : output.missing ? "text-fg-3 line-through" : "text-fg"}`}>
              {output.title}
            </div>
            <div className={`flex ${compact ? "flex-wrap" : ""} items-center gap-1.5 text-caption text-fg-3`}>
              {ready ? (
                <>
                  <span className="uppercase">{output.kind}</span>
                  <span>·</span>
                  <span className={compact ? "break-all font-mono" : "truncate font-mono"}>{output.filename}</span>
                  <span>·</span>
                  <span className="shrink-0">{formatBytes(output.sizeBytes)}</span>
                </>
              ) : <span className="truncate">{status}</span>}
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
              ? `Copied ${name}`
              : copyStatus === "error"
                ? `Copy failed for ${name}`
                : `Copy ${name}`
          }
          title={
            copyStatus === "copied"
              ? "Copied"
              : copyStatus === "error"
                ? "Copy failed"
                : "Copy file contents"
          }
          className="btn-icon btn-icon-sm hit-44 absolute right-2 bottom-2.5 text-fg-3 hover:text-fg"
        >
          {copyStatus === "copied" ? (
            <Check className="h-3.5 w-3.5 text-success-fg" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      )}
    </div>
  );
}
