import { startTransition, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";

export type MountHistory = (id?: string) => void;

// MessageList is keyed by thread. Keep the boundary fixed when live messages append.
// A jump can open a second small window. The background fill eventually joins them.
export function useThreadHistory(messages: readonly { id: string; role: string }[], eager: boolean, ref: Ref<MountHistory>, onMount?: RefObject<(() => void) | null>) {
  const list = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState(() => {
    if (eager || messages.length <= 40) return 0;
    let i = messages.length;
    let prompts = 0;
    const count = Math.max(8, Math.ceil(window.innerHeight / 64));
    while (i && (messages.length - i < count || prompts < 3)) {
      if (messages[--i]!.role === "user") prompts++;
    }
    return i;
  });
  const [requested, setRequested] = useState<Set<number>>(() => new Set());
  useImperativeHandle(ref, () => (id) => {
    if (!start) return;
    if (!id) {
      flushSync(() => setStart(0));
      return;
    }
    const index = messages.findIndex(m => m.id === id);
    if (index < 0 || index >= start || requested.has(index)) return;
    const next = new Set(requested);
    for (let i = Math.max(0, index - 4); i < Math.min(start, index + 12); i++) next.add(i);
    flushSync(() => setRequested(next));
  }, [messages, requested, start]);

  const previous = useRef(start);
  useLayoutEffect(() => {
    // Correct scrollTop before content-visibility can skip the reader’s row.
    if (previous.current !== start) onMount?.current?.();
    previous.current = start;
    const el = list.current;
    const main = el?.closest("main");
    if (start && el && main && el.offsetHeight <= main.clientHeight) setStart(Math.max(0, start - 16));
  }, [start, onMount]);

  useEffect(() => {
    if (!start) return;
    // Yield a paint between commits. React can interrupt the render for user input.
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => startTransition(() => setStart(n => Math.max(0, n - 12))), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [start]);
  return { list, start, requested };
}
