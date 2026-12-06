import { ArrowDown, ArrowUpRight, X } from "lucide-react";
import type { AgentActivityItem, MascotManifestResponse, MascotState } from "../types.ts";
import { MascotBtwPopover } from "./MascotBtwPopover.tsx";
import { MascotSprite } from "./MascotSprite.tsx";

interface RoamingMascotDockProps {
  visible: boolean;
  state: MascotState;
  title: string;
  subtitle: string;
  isFinishedBanner?: boolean;
  isCurrentThread?: boolean;
  manifest?: MascotManifestResponse | null;
  threadId?: string | null;
  workspaceId?: string;
  agent?: string | null;
  runId?: string | null;
  activity: AgentActivityItem[];
  partialText?: string;
  startedAt?: string;
  onJump: () => void;
  onDismiss?: () => void;
  onOpenMascotLab?: () => void;
}

export function RoamingMascotDock({
  visible,
  state,
  title,
  subtitle,
  isFinishedBanner,
  isCurrentThread,
  manifest,
  threadId,
  workspaceId,
  agent,
  runId,
  activity,
  partialText,
  startedAt,
  onJump,
  onDismiss,
  onOpenMascotLab
}: RoamingMascotDockProps) {
  if (!visible) return null;

  return (
    <div
      className="anim-spring-in fixed bottom-[92px] right-4 z-30 flex max-w-[calc(100vw-32px)] items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 pr-2.5 shadow-[var(--shadow-elevated)] sm:bottom-[100px] sm:right-6"
      role="status"
    >
      <MascotBtwPopover
        state={state}
        narration={title}
        manifest={manifest}
        threadId={threadId}
        workspaceId={workspaceId}
        agent={agent}
        runId={runId}
        activity={activity}
        partialText={partialText}
        startedAt={startedAt}
        onOpenMascotLab={onOpenMascotLab}
        side="top"
        align="end"
        surface="dock"
        trigger={
          <button
            type="button"
            aria-label="Ask roaming companion /btw"
            title="Click for /btw check-in"
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-105 active:scale-95 ${
              isFinishedBanner
                ? "bg-[rgba(74,222,128,0.16)] ring-1 ring-[rgba(74,222,128,0.45)]"
                : "bg-[var(--accent-soft)] ring-1 ring-[rgba(139,140,255,0.3)]"
            }`}
          >
            <MascotSprite state={state} size={28} manifest={manifest} />
          </button>
        }
      />

      <button
        type="button"
        onClick={onJump}
        className="flex min-w-0 items-center gap-2 rounded-full px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-hover)]"
      >
        <div className="min-w-0">
          <div className="max-w-[190px] truncate text-[12px] font-medium text-[var(--text-primary)]">
            {title}
          </div>
          <div className="max-w-[190px] truncate text-[10.5px] text-[var(--text-muted)]">
            {subtitle}
          </div>
        </div>
        {isCurrentThread ? (
          <ArrowDown className="h-3.5 w-3.5 shrink-0 text-[var(--accent-fg)]" />
        ) : (
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent-fg)]" />
        )}
      </button>

      {isFinishedBanner && onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss companion notification"
          className="btn-icon btn-icon-sm !h-6 !w-6 shrink-0"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
