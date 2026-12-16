import * as Popover from "@radix-ui/react-popover";
import { Check } from "lucide-react";
import { createContext, useContext, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

/**
 * A pull-down menu for the calm layout (ADR 0066): the title menu, and later the bar's and a
 * reply's. A real `role="menu"`: ↑ ↓ Home End move, a letter jumps to the next item that
 * starts with it, Esc closes and gives the focus back to the button. VoiceOver reads it as a
 * menu with its item count.
 */

const CloseContext = createContext<() => void>(() => undefined);

const items = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter((el) => !el.hasAttribute("disabled"));

function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  // A field inside a menu keeps its own keys.
  if ((e.target as HTMLElement).closest("input, textarea")) return;
  const list = items(e.currentTarget);
  if (list.length === 0) return;
  const at = list.indexOf(document.activeElement as HTMLElement);
  let next = -1;
  if (e.key === "ArrowDown") next = (at + 1) % list.length;
  else if (e.key === "ArrowUp") next = (at - 1 + list.length) % list.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = list.length - 1;
  else if (e.key.length === 1 && e.key !== " ") {
    const letter = e.key.toLowerCase();
    const from = [...list.slice(at + 1), ...list.slice(0, at + 1)];
    const hit = from.find((el) => (el.textContent ?? "").trim().toLowerCase().startsWith(letter));
    next = hit ? list.indexOf(hit) : -1;
  }
  if (next < 0) return;
  e.preventDefault();
  list[next]!.focus();
}

export function Menu({
  open,
  onOpenChange,
  trigger,
  label,
  align = "start",
  alignOffset = 0,
  side = "bottom",
  width = "w-[225px]",
  container,
  children
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** One button; it gets `aria-haspopup="menu"` and `aria-expanded`. */
  trigger: ReactElement;
  /** What VoiceOver calls the menu. */
  label: string;
  align?: "start" | "end";
  /** Moves the menu along its edge, in px (the reply's menu starts left of its button). */
  alignOffset?: number;
  side?: "top" | "bottom";
  width?: string;
  /** Where the menu is drawn: the iPhone's native sheet has its own root (ADR 0048 F5). */
  container?: HTMLElement | null;
  children: ReactNode;
}) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild aria-haspopup="menu">
        {trigger}
      </Popover.Trigger>
      <Popover.Portal container={container ?? undefined}>
        <Popover.Content
          role="menu"
          aria-label={label}
          aria-orientation="vertical"
          side={side}
          align={align}
          alignOffset={alignOffset}
          sideOffset={6}
          collisionPadding={12}
          onKeyDown={onMenuKey}
          // The menu takes focus so ↓ reaches its first item; only items draw the ring, as on iPhone and Mac.
          className={`menu anim-pop focus-visible:outline-none ${width}`}
        >
          <CloseContext.Provider value={() => onOpenChange(false)}>{children}</CloseContext.Provider>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function MenuItem({
  children,
  onSelect,
  shortcut,
  value,
  checked,
  keepOpen = false,
  disabled = false,
  ...rest
}: {
  children: ReactNode;
  onSelect: () => void;
  /** Shown at the right, as the Mac menus print it (⌘K). */
  shortcut?: string;
  /** The current setting, shown before the shortcut ("Normal", "On"). */
  value?: string;
  /** Present: the item is a switch and reads as checked or not. */
  checked?: boolean;
  /** A setting stays open so its new value can be seen; an action closes the menu. */
  keepOpen?: boolean;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-keyshortcuts"?: string;
  "data-menu-item"?: string;
}) {
  const close = useContext(CloseContext);
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      disabled={disabled}
      className="menu-item"
      onClick={() => {
        if (!keepOpen) close();
        onSelect();
      }}
      {...rest}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {value && <span className="shrink-0 text-meta text-fg-2">{value}</span>}
      {checked && !value && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      {shortcut && (
        <span aria-hidden className="shrink-0 text-meta tabular-nums text-fg-3">
          {shortcut}
        </span>
      )}
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="menu-sep" />;
}
