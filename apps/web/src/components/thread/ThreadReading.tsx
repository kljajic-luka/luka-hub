import * as Popover from "@radix-ui/react-popover";
import { ArrowDown } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ThreadMessage } from "../../types.ts";

/** A real text node, not a button over the text: dragging and the native selection menu still work. */
export function SentBubble({ text, actions }: { text: string; actions: ReactNode }) {
  const [open, setOpen] = useState(false);
  const editing = useRef(false);
  const words = <div className="whitespace-pre-wrap break-words">{text}</div>;
  const style = "sent-bubble max-w-full rounded-2xl rounded-br-sm px-4 py-2.5 text-title leading-relaxed text-fg";
  if (!actions) return <div data-message-text className={style}>{words}</div>;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <div
          data-message-text
          data-sent-disclosure
          role="button"
          tabIndex={0}
          className={style}
          onClick={(event) => {
            const selection = window.getSelection();
            if (event.detail && selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true)) {
              event.preventDefault();
            }
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            if (!event.repeat) event.currentTarget.click();
          }}
        >
          {words}
        </div>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Message actions"
          side="bottom"
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="menu !min-w-0"
          onClick={(event) => {
            if ((event.target as Element).closest("[data-sent-edit-action]")) {
              editing.current = true;
              setOpen(false);
            }
          }}
          onCloseAutoFocus={(event) => {
            // The editor owns focus after Edit. Escape still returns to the original words.
            if (editing.current) event.preventDefault();
            editing.current = false;
          }}
        >
          {actions}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Tail = Pick<ThreadMessage, "id" | "role" | "content">;

export function hasNewOutput(seen: Tail | undefined, tail: Tail | undefined) {
  return !!tail && tail.role === "assistant" && !!tail.content &&
    (tail.id !== seen?.id || tail.content !== seen.content);
}

/** Compare against the same viewport before and after the dock takes up space. */
export function showLatest(distance: number, height: number, dock: number, unread: boolean) {
  const viewport = height + dock;
  const gap = distance - dock;
  return height > 0 && gap > 0 && (unread || gap >= viewport);
}

/** Mounted only while detached. Returning to latest or changing threads resets the read point. */
export function LatestDock({ scrollRef, tail, busy, touch, onJump }: {
  scrollRef: RefObject<HTMLElement | null>;
  tail?: Tail;
  busy: boolean;
  touch: boolean;
  onJump: (focus: boolean) => void;
}) {
  const [seen] = useState(() => tail);
  const [visible, setVisible] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const unread = hasNewOutput(seen, tail);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const distance = el.scrollHeight - el.clientHeight - el.scrollTop;
      setVisible(showLatest(distance, el.clientHeight, dock.current?.offsetHeight ?? 0, unread));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    el.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => {
      el.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [scrollRef, unread]);

  // Keep the desktop stream-shift gate: a 1px wheel interruption exposes the return immediately.
  if (!visible && (touch || !busy)) return null;
  return (
    <div ref={dock} className="flex shrink-0 justify-end px-4" data-latest-dock>
      <button
        type="button"
        aria-label="Jump to latest"
        title="Jump to latest"
        className="btn min-h-[44px] min-w-[44px] !rounded-full bg-surface-overlay hairline"
        onClick={(event) => onJump(event.detail === 0)}
      >
        <ArrowDown className="h-4 w-4" aria-hidden />
        <span className={touch ? "sr-only" : undefined}>Jump to latest</span>
      </button>
    </div>
  );
}
