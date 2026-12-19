import { Loader2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ThreadMessage, ThreadRecord } from "../../types.ts";
import { isLiveQuestionCard } from "../../utils/decisions.ts";
import { replyPanelNote, type ReplyCheck } from "../../utils/replyArrival.ts";
import type { SendTarget } from "../../utils/sendTargets.ts";
import { QuestionFlow, type QuestionFlowProps } from "./QuestionFlow.tsx";

/** The question a thread waits on: its newest card that still takes an answer. */
function waitingCard(messages: readonly ThreadMessage[] | undefined): ThreadMessage | null {
  if (!messages) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === "assistant" && m.metadata?.questions?.length && isLiveQuestionCard(messages, m.id)) return m;
  }
  return null;
}

const GAP = 10;
const EDGE = 12;
const WIDTH = 460;

interface Props {
  thread: ThreadRecord;
  projectName: string;
  /** The thread's messages as this page has them; loaded, not opened, when Reply asked. */
  messages: ThreadMessage[] | undefined;
  loading: boolean;
  loadError: string | null;
  /**
   * An answer sent from here that the hub never acknowledged: `checking` and `failed` hold the
   * card back (no second Send) until the thread says where it went; `missing`: it never arrived.
   */
  check?: ReplyCheck | null;
  /** The thread holds the answer this page sent earlier and never heard back about. */
  arrived?: boolean;
  /** Reads the thread again after a failed check; never sends. */
  onRetryCheck?: () => void;
  /** The Reply that opened the panel: the panel sits beside it and gives it the focus back. */
  trigger: HTMLElement | null;
  /** The dock's right edge in this page, in px. */
  dockRight: number;
  /** Narrow screens: a sheet from the bottom instead of a panel beside the dock. */
  sheet: boolean;
  sendTargets?: SendTarget[];
  onSubmit: (messageId: string, ...args: Parameters<QuestionFlowProps["onSubmit"]>) => Promise<void>;
  /** `sent`: the hub took the answer. `dismiss`: closed, the draft kept. */
  onClose: (reason: "sent" | "dismiss") => void;
  onOpenThread: () => void;
}

/**
 * Reply (ADR 0079 decision 3): the waiting question of a thread that is not on screen, answered
 * beside the dock. The thread on screen, its scroll, its run, the inspector and the message bar
 * stay as they are; the answer is the same draft and the same send as the card in the thread.
 */
export function ReplyPanel({ thread, projectName, messages, loading, loadError, check = null, arrived = false, onRetryCheck, trigger, dockRight, sheet, sendTargets, onSubmit, onClose, onOpenThread }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const waiting = useMemo(() => waitingCard(messages), [messages]);
  // While an unconfirmed answer is checked, its card stays away: one press, one answer.
  const card = check === "checking" || check === "failed" ? null : waiting;
  const [top, setTop] = useState<number | null>(null);
  const triggerTop = useRef(trigger?.getBoundingClientRect().top ?? EDGE);

  // Beside its Reply, as high as it can go without leaving the window.
  useLayoutEffect(() => {
    if (sheet) return;
    const place = () => {
      const h = ref.current?.offsetHeight ?? 0;
      const want = triggerTop.current - 18;
      setTop(Math.max(EDGE, Math.min(want, window.innerHeight - h - EDGE)));
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [sheet]);

  // A press anywhere else closes it and keeps the draft; another Reply opens its own.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el || ref.current?.contains(el)) return;
      if (el.closest("[data-row-reply],[data-project-reply],[data-send-menu],[role='menu']")) return;
      onClose("dismiss");
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  // Nothing to answer here yet (loading, gone, failed): Esc still closes and Retry or the first control has the keyboard.
  useEffect(() => {
    if (card) return;
    (ref.current?.querySelector<HTMLElement>("[data-retry-check]") ?? ref.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [card, loading, check]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.preventDefault();
      onClose("dismiss");
      return;
    }
    // Tab stays in the panel while it is open.
    if (e.key !== "Tab" || !ref.current) return;
    const focusable = [...ref.current.querySelectorAll<HTMLElement>("button:not([disabled]),textarea:not([disabled]),input:not([disabled]),[tabindex='0']")]
      .filter((el) => el.getClientRects().length > 0 && !el.closest("[inert],[hidden]"));
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  const heading = `${projectName} / ${thread.title}`;
  const note = replyPanelNote({ check, loading, loadError, arrived });
  const style = sheet ? undefined : {
    left: dockRight + GAP,
    top: top ?? triggerTop.current,
    width: `min(${WIDTH}px, calc(100vw - ${dockRight + GAP + EDGE}px))`,
    maxHeight: `calc(100dvh - ${EDGE * 2}px)`,
    visibility: top === null ? ("hidden" as const) : undefined
  };

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-label={`Reply to ${thread.title} in ${projectName}`}
      data-reply-panel={thread.id}
      onKeyDown={onKeyDown}
      style={style}
      className={sheet
        ? "dock-settle fixed inset-x-0 bottom-0 z-[60] flex max-h-[85dvh] flex-col rounded-t-2xl border-t border-hairline bg-surface-raised pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-elevated)]"
        : "dock-settle fixed z-[60] flex flex-col overflow-hidden rounded-reply border border-hairline bg-surface-raised shadow-[var(--shadow-elevated)]"}
    >
      {card ? (
        <>
        {check === "missing" && (
          <p role="status" data-reply-note="missing" className="px-[18px] pt-[14px] text-meta text-fg-2">
            Your answer did not reach the hub. Nothing was stored, so you can send it again.
          </p>
        )}
        <QuestionFlow
          key={card.id}
          variant="dock"
          messageId={card.id}
          questions={card.metadata!.questions!}
          heading={heading}
          busy={false}
          threadId={thread.id}
          sendTargets={sendTargets}
          micPlace="Reply"
          autoFocus
          onClose={() => onClose("dismiss")}
          onSubmit={async (...args) => {
            await onSubmit(card.id, ...args);
            onClose("sent");
          }}
        />
        </>
      ) : (
        <div className="flex flex-col gap-[10px] px-[18px] py-[16px]">
          <p className="text-ui font-semibold text-fg [overflow-wrap:anywhere]">{heading}</p>
          <p role="status" data-reply-note={check ?? undefined} className={note.busy ? "flex items-center gap-[8px] text-meta text-fg-2" : "text-meta text-fg-2"}>
            {note.busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {note.text}
          </p>
          <div className="flex justify-end gap-[8px]">
            <button type="button" className="btn btn-ghost min-h-[44px] sm:pointer-fine:min-h-[32px]" onClick={() => onClose("dismiss")}>Close</button>
            <button type="button" className={`btn ${note.retry ? "btn-ghost" : "btn-primary"} min-h-[44px] sm:pointer-fine:min-h-[32px]`} onClick={onOpenThread}>Open thread</button>
            {note.retry && onRetryCheck && (
              <button type="button" data-retry-check className="btn btn-primary min-h-[44px] sm:pointer-fine:min-h-[32px]" onClick={onRetryCheck}>Retry</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
