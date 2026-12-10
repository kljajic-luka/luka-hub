import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { adjacentPrompt, currentPrompt, promptPreview } from "../utils/promptJump.ts";

interface PromptJumpOptions {
  scrollRef: RefObject<HTMLElement | null>;
  threadKey: string | null;
  messages: ReadonlyArray<{ id: string; role: string; content: string }>;
  navigateToHistory: (target: HTMLElement, block: ScrollLogicalPosition) => void;
  jumpToLatest: () => void;
}

function promptRows(scroll: HTMLElement) {
  const rows = [...scroll.querySelectorAll<HTMLElement>("[data-user-prompt]")];
  const origin = scroll.getBoundingClientRect().top;
  return { rows, tops: rows.map((row) => row.getBoundingClientRect().top - origin) };
}

/** Moves between Luka's own prompts: ⌥↑ / ⌥↓, or a tick on the rail. */
export function usePromptJump({ scrollRef, threadKey, messages, navigateToHistory, jumpToLatest }: PromptJumpOptions) {
  const [activePrompt, setActivePrompt] = useState(0);
  const prompts = useMemo(
    () => messages.filter((m) => m.role === "user").map((m) => ({ id: m.id, preview: promptPreview(m.content) })),
    [messages]
  );

  const jumpToPrompt = useCallback(
    (index: number) => {
      const row = scrollRef.current && promptRows(scrollRef.current).rows[index];
      if (row) navigateToHistory(row, "start");
    },
    [navigateToHistory, scrollRef]
  );

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      setActivePrompt(currentPrompt(promptRows(scroll).tops, scroll.clientHeight));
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
  }, [prompts.length, scrollRef, threadKey]);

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
      const index = adjacentPrompt(promptRows(scroll).tops, direction);
      event.preventDefault();
      if (index >= 0) jumpToPrompt(index);
      else if (direction === "next") jumpToLatest();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [jumpToLatest, jumpToPrompt, scrollRef]);

  return { prompts, activePrompt, jumpToPrompt };
}
