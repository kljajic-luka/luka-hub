import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useRunFiles } from "../../hooks/useRunFiles.ts";
import type { FromWall, Opened } from "../../shared/types/stage.ts";
import type { RunOutputRecord as Output, ThreadMessage } from "../../shared/types/messages.ts";
import { holdNativeKeyboard } from "../../utils/nativeComposer.ts";
import { outputRuns } from "../../utils/outputCollections.ts";
import { besideFile, clampStage, readStageWidth, STAGE_MIN, stageFiles, stageKey, stageMax, stageWidth, wayBack, writeStageWidth } from "./stage.ts";

const FIELD = "input, textarea, select, [contenteditable='true']";
const MESSAGE_BOX = '[data-craft="composer"] textarea';
const OPENERS = "[data-file-tile], [data-file-name], [data-file-report]";
const COVERS = '[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';
const OWN_ARROWS = '[role="separator"], [role="tablist"], [role="radiogroup"], .segmented, [data-craft="sidebar"], video, audio';

/** The focus is in the message box, or in the answer that takes its place. */
export const typing = () => Boolean(document.activeElement?.matches("footer textarea, footer input"));

const pathOf = (el: HTMLElement) => el.dataset.fileTile ?? el.dataset.fileReport ?? el.title;

/** Finds the opener again after the run ended and its file moved from the row into the words. */
function followOpener(button: HTMLElement | null): () => HTMLElement | null {
  const article = button?.closest("article");
  const [path, name] = button ? [pathOf(button), "fileName" in button.dataset] : [];
  let last = button;
  return () => {
    if (last?.isConnected || !article || !path) return last?.isConnected ? last : null;
    const same = [...article.querySelectorAll<HTMLElement>(OPENERS)].filter((el) => pathOf(el) === path);
    last = same.find((el) => "fileName" in el.dataset === name) ?? same[0] ?? null;
    return last;
  };
}

/** In a narrow thread the pictures of a row become a strip. The clicked one stays in it. */
function showInStrip(el: HTMLElement): void {
  const strip = el.closest(".file-figure-row");
  if (!strip) return;
  const [tile, view] = [el.getBoundingClientRect(), strip.getBoundingClientRect()];
  // To where the strip rests by itself, else it goes back to its first picture.
  if (tile.right > view.right || tile.left < view.left) strip.scrollLeft += tile.left - view.left - 4;
}

const windowWidth = () => window.innerWidth;
function onResize(changed: () => void) {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
}

interface StageInputs {
  /** The switch `filesInReply`, with a thread on screen. */
  on: boolean;
  /** In the one right slot. Else it lies over the thread. */
  beside: boolean;
  scope: string;
  opened: Opened | null;
  setOpened: (next: Opened | null) => void;
  /** Called right before something else takes the slot. */
  leaving: RefObject<(() => void) | null>;
  messages: ThreadMessage[];
  threadOutputs: Output[];
  streamingMessageId: string | null;
  sidebar: number;
  holdInPlace: (find: () => Element | null) => void;
  letGo: () => void;
}

const NONE: Output[] = [];
const nowhere = () => null;

/** The stage (ADR 0082 decision 3): one open file beside the thread, or over it in a narrow window. */
export function useStage({ on, beside, scope, opened: any, setOpened, leaving, messages, threadOutputs, streamingMessageId, sidebar, holdInPlace, letGo }: StageInputs) {
  const opened = on && any?.scope === scope ? any : null;
  const now = useRef(opened);
  now.current = opened;

  // The newest records of the file's run: its reply's, or the thread's for a reply that is not here.
  const runId = opened?.file.runId;
  const reply = useMemo(() => (runId ? messages.findLast((m) => m.metadata?.outputs?.some((o) => o.runId === runId)) : undefined), [messages, runId]);
  const live = Boolean(reply && reply.id === streamingMessageId);
  const totals = live ? undefined : reply?.metadata?.outputTotals;
  const kept = useMemo(() => {
    if (!runId) return NONE;
    const from = (reply?.metadata?.outputs ?? threadOutputs).filter((o) => o.runId === runId);
    return outputRuns(from, live)[0]?.outputs ?? NONE;
  }, [runId, reply, threadOutputs, live]);
  const run = useRunFiles(kept, totals?.runId === runId ? totals?.runId : undefined);
  const files = useMemo(
    () => (runId ? stageFiles({ text: reply?.content ?? "", files: kept, totals, live }, run.files.length ? run.files : kept) : NONE),
    [runId, reply?.content, kept, totals, live, run.files]
  );
  const at = files.findIndex((f) => f.id === opened?.file.id);
  const file = opened && (files[at] ?? opened.file);

  // Nothing stays open that was in the list and is not any more: it is deleted, or gone from the disk.
  const listed = useRef(0);
  const whole = !run.loading && !run.retry;
  useEffect(() => {
    if (at >= 0) listed.current = opened!.click;
    else if (opened && whole && listed.current === opened.click) setOpened(null);
  }, [opened, at, whole, setOpened]);
  useEffect(() => {
    if (any && any.scope !== scope) setOpened(null);
  }, [any, scope, setOpened]);

  const finder = useRef<{ opener: Opened["opener"]; find: () => Element | null } | null>(null);
  const hold = useCallback(() => {
    const opener = now.current?.opener;
    if (!opener) return;
    if (finder.current?.opener !== opener) {
      let width = -1;
      finder.current = {
        opener,
        find: () => {
          const el = opener();
          const wide = el?.closest(".thread-scroller")?.clientWidth;
          // One in the inspector's list has no place in the thread.
          if (!el || wide === undefined) return null;
          if (wide !== width) showInStrip(el);
          width = wide;
          return el;
        }
      };
    }
    holdInPlace(finder.current.find);
  }, [holdInPlace]);
  leaving.current = () => {
    if (now.current && beside) hold();
  };

  const clicks = useRef(0);
  const open = useCallback((next: Output, button: HTMLElement | null, wall?: FromWall) => {
    wall?.close();
    now.current = { file: next, scope, opener: followOpener(button), wall, click: ++clicks.current };
    if (beside) hold();
    setOpened(now.current);
  }, [scope, beside, hold, setOpened]);

  /** On a touch screen the file goes back to its place. It returns what to do once the page has changed. */
  const leave = useRef<(() => (() => void) | undefined) | null>(null);
  const close = useCallback((how: "escape" | "close" = "close") => {
    const was = now.current;
    if (!was) return;
    if (beside) hold();
    const after = how === "close" ? leave.current?.() : undefined;
    if (after) {
      flushSync(() => setOpened(null));
      after();
    } else setOpened(null);
    if (was.wall && wayBack(how, true) === "wall") return was.wall.reopen(was.file.relPath);
    if (typing()) return;
    // After the page has changed: the inspector's own list is hidden until then.
    requestAnimationFrame(() => {
      if (now.current || typing()) return;
      (was.opener() ?? document.querySelector<HTMLElement>("[data-thread-scroll]"))?.focus({ preventScroll: true });
    });
  }, [beside, hold, setOpened]);

  const step = useCallback((by: 1 | -1) => {
    const next = now.current && besideFile(files, now.current.file.id, by);
    if (next) setOpened({ ...now.current!, file: next });
  }, [files, setOpened]);

  /** Closes what is open inside the file first. The view sets it. */
  const escape = useRef<(() => boolean) | null>(null);
  const isOpen = Boolean(opened);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const field = target?.closest(FIELD);
      const action = stageKey(e, {
        field: !field ? null : field.matches(MESSAGE_BOX) ? "message" : "other",
        covered: Boolean(document.querySelector(COVERS)),
        tidying: field?.getAttribute("aria-busy") === "true",
        ownArrows: Boolean(target?.closest(OWN_ARROWS)) || Boolean(target && target.scrollWidth > target.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(target).overflowX))
      });
      if (!action) return;
      // First of all listeners, so that Escape does not also stop the run or close the wall it opens.
      e.preventDefault();
      e.stopPropagation();
      if (action !== "close") step(action === "next" ? 1 : -1);
      else if (!escape.current?.()) close("escape");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, step, close]);

  // A click on a file or in the stage leaves the caret and the selection in the message box.
  useEffect(() => {
    if (!on) return;
    const keep = (e: MouseEvent) => {
      const hit = e.button === 0 && typing() && (e.target as Element | null)?.closest?.(`${OPENERS}, .file-queue-open, [data-files-stage] button`);
      if (hit) e.preventDefault();
    };
    // In the app the field is not in the page, and it has to know before the tap lands.
    const hold = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest?.(FIELD) && target?.closest?.(`${OPENERS}, .file-queue-open, [data-files-stage]`)) holdNativeKeyboard();
    };
    window.addEventListener("mousedown", keep);
    window.addEventListener("pointerdown", hold, { passive: true });
    return () => {
      window.removeEventListener("mousedown", keep);
      window.removeEventListener("pointerdown", hold);
    };
  }, [on]);

  const area = useSyncExternalStore(onResize, windowWidth) - sidebar;
  const [saved, setSaved] = useState(readStageWidth);
  const width = stageWidth(saved, area);
  const slot = {
    width,
    min: Math.min(STAGE_MIN, stageMax(area)),
    max: stageMax(area),
    label: "Open file",
    resizeLabel: "Open file width",
    clamp: (px: number) => clampStage(px, area),
    onResize: (px: number) => {
      hold();
      setSaved(px);
    },
    onResizeEnd: (px: number | null) => {
      hold();
      setSaved(px);
      writeStageWidth(px);
    }
  };

  /** The slot has its width. A picture that was held on the way back is free again. */
  const settled = useCallback(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!now.current) letGo();
    }));
  }, [letGo]);
  // Over the thread nothing got narrower, so there is nothing to hold.
  useLayoutEffect(() => {
    if (on && !beside) letGo();
  }, [on, beside, letGo]);
  const marked = useMemo(() => (on ? { id: file?.id ?? null } : null), [on, file?.id]);

  const takes = useCallback((button: HTMLElement | null) => on && !button?.closest('[role="dialog"]'), [on]);
  return { marked, takes, open, close, step, settled, escape, leave, opener: opened?.opener ?? nowhere, slot, click: opened?.click ?? 0, file, files, at };
}
