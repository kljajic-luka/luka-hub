import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import type { MountHistory } from "./useThreadHistory.ts";
import type { ThreadMessage } from "../types.ts";
import { attachmentSendLabel } from "../utils/attachmentSend.ts";
import { historyStep, currentPrompt, promptPreview } from "../utils/promptJump.ts";
import { answerReplyIds } from "../utils/questionCard.ts";

interface PromptJumpOptions {
  mountHistory: RefObject<MountHistory | null>;
  scrollRef: RefObject<HTMLElement | null>;
  threadKey: string | null;
  messages: ReadonlyArray<Pick<ThreadMessage, "id" | "role" | "content" | "metadata">>;
  navigateToHistory: (target: HTMLElement, block: ScrollLogicalPosition) => void;
  jumpToLatest: () => void;
}

function promptRows(scroll: HTMLElement) {
  const rows = [...scroll.querySelectorAll<HTMLElement>("[data-user-prompt]")];
  const origin = scroll.getBoundingClientRect().top;
  return { rows, tops: rows.map((row) => row.getBoundingClientRect().top - origin) };
}

/** Moves between Luka's own prompts: ⌥↑ / ⌥↓, or a tick on the rail. */
export function usePromptJump({ mountHistory, scrollRef, threadKey, messages, navigateToHistory, jumpToLatest }: PromptJumpOptions) {
  const [activePrompt, setActivePrompt] = useState(0);
  const prompts = useMemo(
    () => { const answers = answerReplyIds(messages); return messages.filter((m) => m.role === "user" && !answers.has(m.id)).map((m) => ({ id: m.id, preview: promptPreview(m.content || attachmentSendLabel(m.metadata?.attachments ?? [])) })); },
    [messages]
  );

  const indexById = useMemo(() => new Map(prompts.map((p, i) => [p.id, i])), [prompts]);
  const jumpToPrompt = useCallback(
    (index: number) => {
      const id = prompts[index]?.id;
      if (!id) return;
      mountHistory.current?.(id);
      const row = scrollRef.current?.querySelector<HTMLElement>(`[data-user-prompt][data-message-id="${CSS.escape(id)}"]`);
      if (row) navigateToHistory(row, "start");
    },
    [mountHistory, navigateToHistory, prompts, scrollRef]
  );

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const { rows, tops } = promptRows(scroll);
      const id = rows[currentPrompt(tops, scroll.clientHeight)]?.dataset.messageId;
      setActivePrompt(id ? indexById.get(id) ?? 0 : 0);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroll.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroll.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [indexById, scrollRef, threadKey]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const target = event.target;
      if (target instanceof Element && target.closest("[role=dialog]")) return;
      // In a field with text, ⌥↑ / ⌥↓ keep their editing meaning.
      if ((target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) && target.value) return;
      const scroll = scrollRef.current;
      if (!scroll) return;
      const direction = event.key === "ArrowUp" ? "previous" : "next";
      const { rows, tops } = promptRows(scroll);
      const indices = rows.map(row => indexById.get(row.dataset.messageId!)!);
      const index = historyStep(tops, indices, direction, prompts.length);
      event.preventDefault();
      if (index >= 0) jumpToPrompt(index);
      else if (direction === "next") jumpToLatest();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [indexById, jumpToLatest, jumpToPrompt, prompts.length, scrollRef]);

  return { prompts, activePrompt, jumpToPrompt };
}
