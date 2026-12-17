import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type HTMLAttributes, type MutableRefObject } from "react";
import { DENSITY_LABEL, nextDensity, type Density } from "../../utils/turnAnatomy.ts";
import { showNativeMenuFrom } from "../../commands/nativeMenus.ts";
import { Menu, MenuItem } from "./Menu.tsx";

/**
 * The calm Mac title bar's one control beside the inspector button (ADR 0066 decision 1, mock
 * board 1 "Thread B"): `Project / Thread ⌄`. Only actions on this thread live here (ADR 0075 F35).
 * App-wide tools remain available through the command registry.
 */
export function ThreadTitleMenu({
  phone,
  project,
  thread,
  density,
  onDensity,
  onRename,
  onTogglePin,
  onChanges,
  onSearch,
  longPress
}: {
  phone?: { usage: string | null; nativeRename: boolean };
  project: string;
  /** Null on a thread that has no message yet: there is nothing to rename or pin. */
  thread: { id: string; title: string; pinned: boolean } | null;
  /** Null when the thread has no transcript to fold. */
  density: Density | null;
  onDensity: (d: Density) => void;
  onRename: (title: string) => void;
  onTogglePin: () => void;
  onChanges: () => void;
  onSearch: () => void;
  /** iPhone: a long press on the title opens the hidden Craft Lab (ADR 0048 §4, ADR 0075 F35). */
  longPress?: { handlers: HTMLAttributes<HTMLButtonElement>; fired: MutableRefObject<boolean> };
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

  const rename = () => {
    if (phone?.nativeRename && thread) {
      // HubWebView owns the native UIAlertController; cancelling it never writes.
      const value = window.prompt("Rename thread", thread.title)?.trim();
      if (value && value.length <= 120 && value !== thread.title) onRename(value);
      requestAnimationFrame(() => button.current?.focus());
    } else setRenaming(true);
  };

  const rows = thread ? [
    { id: "rename", label: "Rename", run: rename },
    { id: "pin", label: thread.pinned ? "Unpin thread" : "Pin thread", run: onTogglePin },
    { id: "changes", label: "Changes", run: onChanges },
    ...(density ? [{ id: "density", label: "Transcript density", run: () => onDensity(nextDensity(density)) }] : [])
  ] : [{ id: "search", label: "Search or jump to…", run: onSearch }];
  const identity = useRef(thread?.id);
  identity.current = thread?.id;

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
          {...(phone ? longPress?.handlers : undefined)}
          onClickCapture={e => {
            if (phone && longPress?.fired.current) {
              // The press already opened Craft Lab; its release opens no menu.
              longPress.fired.current = false;
              e.preventDefault();
              e.stopPropagation();
              return;
            }
            // The Mac keeps the web menu: its ⌃O hint, a density row that stays open, and the
            // real-click title bar proof (ADR 0066 slice 04). The phone takes the native menu.
            if (!phone) return;
            const openedFor = thread?.id;
            const nativeRows = rows.map(row => ({
              label: row.id === "density" && density ? row.label + ": " + DENSITY_LABEL[density] : row.label,
              run: () => { if (identity.current === openedFor && button.current?.isConnected) row.run(); }
            }));
            if (!showNativeMenuFrom(e.currentTarget, nativeRows, { phone: !!phone })) return;
            e.preventDefault();
            e.stopPropagation();
          }}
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
      {rows.map(row => (
        <MenuItem key={row.id} data-menu-item={row.id} onSelect={row.run}
          keepOpen={row.id === "density"} value={row.id === "density" && density ? DENSITY_LABEL[density] : undefined}
          shortcut={row.id === "density" ? "⌃O" : row.id === "search" ? "⌘K" : undefined}>
          {row.label}
        </MenuItem>
      ))}
    </Menu>
  );
}
