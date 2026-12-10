import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { copyToClipboard } from "../utils/format.ts";
import { haptic } from "../utils/haptics.ts";

interface CopyFieldButtonProps {
  value: string;
  label?: string;
  className?: string;
  compact?: boolean;
}

/**
 * One-tap Copy button for text inputs and textareas (ADR 0039).
 * Hidden while empty so fields stay calm until there is text to copy.
 */
export function CopyFieldButton({
  value,
  label = "field text",
  className = "",
  compact = false
}: CopyFieldButtonProps) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!value.trim()) return null;

  async function handleCopy() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const ok = await copyToClipboard(value);
    haptic(ok ? "success" : "error");
    setStatus(ok ? "copied" : "error");
    timerRef.current = setTimeout(() => {
      setStatus("idle");
      timerRef.current = null;
    }, 1500);
  }

  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        void handleCopy();
      }}
      aria-label={
        status === "copied"
          ? `Copied ${label}`
          : status === "error"
            ? `Copy failed for ${label}`
            : `Copy ${label}`
      }
      title={status === "copied" ? "Copied" : `Copy ${label}`}
      className={`btn-icon btn-icon-sm hit-44 shrink-0 ${compact ? "!h-7 !w-7" : "!h-8 !w-8"} ${
        status === "copied"
          ? "text-[var(--status-ok)]"
          : status === "error"
            ? "text-[var(--status-err)]"
            : "text-[var(--text-muted)]"
      } ${className}`}
    >
      {status === "copied" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

/** Wraps an input or textarea with a corner Copy button when non-empty. */
export function FieldWithCopy({
  value,
  label,
  multiline = false,
  className = "",
  children
}: {
  value: string;
  label?: string;
  multiline?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`relative ${className}`}>
      {children}
      {value.trim() && (
        <CopyFieldButton
          value={value}
          label={label}
          compact
          className={`!absolute right-1.5 ${multiline ? "top-1.5" : "top-1/2 -translate-y-1/2"} bg-[var(--bg-card)]/90 backdrop-blur-sm`}
        />
      )}
    </div>
  );
}
