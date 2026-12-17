import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DENSITY_LABEL, nextDensity, type Density } from "../../utils/turnAnatomy.ts";
import { Menu, MenuItem, MenuSeparator } from "./Menu.tsx";

/**
 * The calm Mac title bar's one control beside the inspector button (ADR 0066 decision 1, mock
 * board 1 "Thread B"): `Project / Thread ⌄`. Its menu holds what the title bar used to show
 * all the time: rename, pin, transcript detail, sounds, search, usage, auto-runs and the flag.
 */
export function ThreadTitleMenu({
  phone,
  project,
  thread,
  density,
  onDensity,
  soundEnabled,
  onToggleSound,
  onRename,
  onTogglePin,
  onSearch,
  onUsage,
  onAutoRuns,
  onFriction
}: {
  phone?: { usage: string | null; drawer: () => void; inbox: () => void; newThread: () => void; changes?: () => void; lab: () => void };
  project: string;
  /** Null on a thread that has no message yet: there is nothing to rename or pin. */
  thread: { id: string; title: string; pinned: boolean } | null;
  /** Null when the thread has no transcript to fold. */
  density: Density | null;
  onDensity: (d: Density) => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onRename: (title: string) => void;
  onTogglePin: () => void;
  onSearch: () => void;
  /** Absent for an agent without a subscription account. */
  onUsage?: () => void;
  onAutoRuns?: () => void;
  onFriction: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // Esc and Enter both blur the field; only one of them may save.
  const settled = useRef(false);

  // Another thread opened: its name is not the one being typed.
  useEffect(() => setRenaming(false), [thread?.id]);
  useEffect(() => {
    if (!renaming) return;
    settled.current = false;
    field.current?.focus();
    field.current?.select();
  }, [renaming]);

  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    const next = field.current?.value.trim() ?? "";
    setRenaming(false);
    if (save && thread && next && next !== thread.title) onRename(next);
    // After React has put the button back.
    requestAnimationFrame(() => button.current?.focus());
  };

  if (renaming && thread) {
    return (
      <div className="calm-title flex min-w-0 flex-1 items-center gap-1.5 sm:flex-initial">
        <span className="shrink-0 text-ui text-fg-3">{project}</span>
        <span className="shrink-0 text-fg-3">/</span>
        <input
          ref={field}
          defaultValue={thread.title}
          aria-label="Thread name"
          data-craft="title-rename"
          maxLength={120}
          size={Math.min(60, Math.max(12, thread.title.length + 2))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              finish(true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              finish(false);
            }
          }}
          onBlur={() => finish(true)}
          className="field h-7 min-w-0 px-1.5 text-ui font-semibold text-fg"
        />
      </div>
    );
  }

  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      label="Thread menu"
      width={phone ? "w-[270px] max-h-[75dvh] overflow-y-auto [&_.menu-item]:min-h-[44px]" : "w-[260px]"}
      trigger={
        <button
          ref={button}
          type="button"
          data-craft="title-menu"
          style={phone ? { minHeight: 44, justifyContent: "center" } : undefined}
          aria-label={phone && thread
            ? `${thread.title}${phone.usage ? " " + phone.usage : ""}. ${project}. Thread menu`
            : `${thread ? `${project} / ${thread.title}` : project}. Thread menu`}
          title={thread ? thread.title : "Thread menu"}
          className="calm-title thread-header-vt group flex min-w-0 flex-1 items-center gap-1.5 rounded-md text-left transition-colors hover:bg-surface-hover data-[state=open]:bg-surface-hover sm:flex-initial"
        >
          {(!phone || !thread) && <span className={`truncate text-ui ${thread ? "text-fg-3" : "font-semibold text-fg"}`}>{project}</span>}
          {thread && (
            <>
              {!phone && <span className="text-fg-3">/</span>}
              <span className="min-w-0 truncate text-ui font-semibold text-fg sm:max-w-[420px]">{thread.title}</span>
            </>
          )}
          {phone?.usage && <span className="shrink-0 text-meta text-fg-2">{" "}{phone.usage}</span>}
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-3" aria-hidden />
        </button>
      }
    >
      {thread && (
        <p className="max-h-[25dvh] overflow-y-auto whitespace-normal px-3 py-2 text-meta font-medium text-fg [overflow-wrap:anywhere]">
          {thread.title}
        </p>
      )}
      {phone && (
        <>
          <MenuItem onSelect={phone.drawer}>Projects and threads</MenuItem>
          <MenuItem data-menu-item="all-work" onSelect={phone.inbox}>All work</MenuItem>
          <MenuItem onSelect={phone.newThread}>New thread</MenuItem>
          {phone.changes && <MenuItem onSelect={phone.changes}>Review changes</MenuItem>}
          <MenuSeparator />
        </>
      )}
      {thread && (
        <>
          <MenuItem data-menu-item="rename" onSelect={() => setRenaming(true)}>
            Rename
          </MenuItem>
          <MenuItem data-menu-item="pin" onSelect={onTogglePin}>
            {thread.pinned ? "Unpin thread" : "Pin thread"}
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      {density && (
        <MenuItem
          data-menu-item="density"
          keepOpen
          value={DENSITY_LABEL[density]}
          shortcut="⌃O"
          aria-keyshortcuts="Control+O"
          onSelect={() => onDensity(nextDensity(density))}
        >
          Transcript density
        </MenuItem>
      )}
      <MenuItem data-menu-item="sound" keepOpen checked={soundEnabled} value={soundEnabled ? "On" : "Off"} onSelect={onToggleSound}>
        Sounds
      </MenuItem>
      <MenuSeparator />
      <MenuItem data-menu-item="search" shortcut="⌘K" onSelect={onSearch}>
        Search or jump to…
      </MenuItem>
      {onUsage && (
        <MenuItem data-menu-item="usage" onSelect={onUsage}>
          Usage and limits
        </MenuItem>
      )}
      {onAutoRuns && (
        <MenuItem data-menu-item="auto-runs" onSelect={onAutoRuns}>
          Auto-runs
        </MenuItem>
      )}
      <MenuItem data-menu-item="friction" onSelect={onFriction}>
        This got in my way…
      </MenuItem>
      {phone && <MenuItem onSelect={phone.lab}>Craft Lab</MenuItem>}
    </Menu>
  );
}
