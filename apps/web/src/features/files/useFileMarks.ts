import { fileMarksKey } from "@luka-ai-hub/core/fileMarks";
import { useCallback, useMemo, useRef, useState } from "react";
import { safeLocalStorage } from "../../utils/queuedTexts.ts";
import { joinMarks, loadFileMarks, NO_MARKS, saveFileMarks, takeOff, type Marks } from "./marks.ts";

type Change = (marks: Marks) => Marks;

/** The marks of the message he is writing, in the thread on screen. */
export interface MarksHere {
  list: Marks;
  change: (update: Change) => void;
}

/** What waits in each thread's message box, as its draft does: kept on this device, also after a reload. */
export function useFileMarks({ threadId, showToast }: { threadId: string | null; showToast: (message: string) => void }) {
  const [all, setAll] = useState(() => loadFileMarks(safeLocalStorage()));
  const now = useRef(all);
  const change = useCallback((thread: string, update: Change) => {
    const { [thread]: before = NO_MARKS, ...others } = now.current;
    const next = update(before);
    if (next === before) return;
    now.current = next.length ? { ...others, [thread]: next } : others;
    saveFileMarks(safeLocalStorage(), now.current);
    setAll(now.current);
  }, []);

  const list = (threadId && all[threadId]) || NO_MARKS;
  const here = useMemo<MarksHere | null>(
    () => (threadId ? { list, change: (update) => change(threadId, update) } : null),
    [threadId, list, change]
  );
  /** They went with a message. One he changed since stays. */
  const sent = useCallback((thread: string, marks: Marks) => {
    if (!marks.length) return;
    const keys = new Set(marks.map((mark) => fileMarksKey([mark])));
    change(thread, (cur) => cur.filter((mark) => !keys.has(fileMarksKey([mark]))));
  }, [change]);
  /** The message did not go, or is being changed: its marks are in the box again. */
  const giveBack = useCallback((thread: string, marks: Marks | undefined) => {
    if (!marks?.length) return;
    change(thread, (cur) => {
      const joined = joinMarks(marks, cur);
      if (joined.dropped) showToast(`A message takes 8 points. ${joined.dropped === 1 ? "One was" : `${joined.dropped} were`} left out.`);
      return joined.marks;
    });
  }, [change, showToast]);
  return { list, here, sent, giveBack, takeOff: (mark: Marks[number]) => here?.change((cur) => takeOff(cur, mark)) };
}
