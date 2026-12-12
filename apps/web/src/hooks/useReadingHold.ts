import { Component, useCallback, useEffect, useRef, type ReactNode, type RefObject } from "react";
import { nearestKey } from "../utils/reviewRows.ts";
import { scrollerOf } from "../utils/scroller.ts";

/** Scrolled further than this means the list is being read, not just open. */
const AT_TOP = 40;
/** A press that turns into a click still needs the row it started on. */
const PRESS_MS = 350;

interface Controls {
  setReading: (on: boolean) => void;
  accept: () => Promise<void>;
  release: () => void;
}

/**
 * Tells the feed while someone reads (ADR 0058, slice 4): something is open, the list is scrolled,
 * text is selected or a finger is down. The badge, list and lines then stay one publication until
 * "Updates available" is used or the review closes. Returns whether that is so right now.
 */
export function useReadingHold(root: RefObject<HTMLElement | null>, controls: Controls, open: boolean, pending: boolean): () => boolean {
  const state = useRef({ open: false, scrolled: false, selecting: false, pressing: false });
  const waiting = useRef(pending);
  waiting.current = pending;
  const reading = useCallback(() => Object.values(state.current).some(Boolean), []);
  const { setReading, accept, release } = controls;
  const sync = useCallback(() => setReading(reading()), [setReading, reading]);

  useEffect(() => {
    state.current.open = open;
    sync();
  }, [open, sync]);

  useEffect(() => {
    const el = root.current;
    const scroller = scrollerOf(el);
    if (!el) return;
    const doc = el.ownerDocument;
    const set = (key: keyof typeof state.current, on: boolean) => {
      if (state.current[key] === on) return;
      state.current[key] = on;
      sync();
    };
    const onScroll = () => set("scrolled", (scroller?.scrollTop ?? 0) > AT_TOP);
    const onSelect = () => {
      const s = doc.getSelection();
      set("selecting", Boolean(s && !s.isCollapsed && s.anchorNode && el.contains(s.anchorNode)));
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let held = false;
    const onDown = () => {
      clearTimeout(timer);
      held = waiting.current;
      set("pressing", true);
    };
    const onUp = () => {
      if (!state.current.pressing) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        set("pressing", false);
        // An update that only waited for this press has nothing left to wait for.
        if (!held && waiting.current && !reading()) void accept();
      }, PRESS_MS);
    };
    onScroll();
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    doc.addEventListener("selectionchange", onSelect);
    el.addEventListener("pointerdown", onDown, true);
    for (const type of ["pointerup", "pointercancel"]) doc.addEventListener(type, onUp, true);
    return () => {
      clearTimeout(timer);
      scroller?.removeEventListener("scroll", onScroll);
      doc.removeEventListener("selectionchange", onSelect);
      el.removeEventListener("pointerdown", onDown, true);
      for (const type of ["pointerup", "pointercancel"]) doc.removeEventListener(type, onUp, true);
    };
  }, [root, sync, accept, reading]);

  // Closing the review, or reading another folder's, lets the badge go back to the newest state.
  useEffect(() => () => release(), [release]);
  return reading;
}

interface Place {
  keys: string[];
  key: string | null;
  top: number;
  /** The lower edge of what covers the top of the list. */
  edge: number;
  focus: string | null;
}
const rowsIn = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-net-list] [data-review-file]")];
const keyOf = (el: Element | null | undefined) => el?.closest("[data-review-file]")?.getAttribute("data-review-file") ?? null;

/**
 * Keeps the reader's place when a publication is swapped for another: the first visible row, or the
 * nearest one that is left, stays where it was, and focus never falls out of the list. A class,
 * because only `getSnapshotBeforeUpdate` sees the page right before React changes it.
 */
export class KeepPlace extends Component<{ root: RefObject<HTMLElement | null>; scope: string; revision?: number; reading: () => boolean; children?: ReactNode }> {
  override getSnapshotBeforeUpdate(prev: KeepPlace["props"]): Place | null {
    const { root, scope, revision, reading } = this.props;
    const el = root.current;
    if (!el || prev.scope !== scope || prev.revision === revision) return null;
    const rows = rowsIn(el);
    const keys = rows.map((r) => r.dataset.reviewFile!);
    const active = el.ownerDocument.activeElement;
    const focus = active && el.contains(active) ? keyOf(active) : null;
    const scroller = scrollerOf(el);
    const edge = reading() && scroller ? scroller.getBoundingClientRect().top + (el.querySelector("[data-review-head]")?.getBoundingClientRect().height ?? 0) : null;
    const at = edge === null ? undefined : rows.find((r) => r.getBoundingClientRect().bottom > edge);
    return { keys, key: at?.dataset.reviewFile ?? null, top: at?.getBoundingClientRect().top ?? 0, edge: edge ?? 0, focus };
  }

  override componentDidUpdate(_prev: unknown, _state: unknown, place: Place | null) {
    const el = this.props.root.current;
    if (!place || !el) return;
    const rows = new Map(rowsIn(el).map((r) => [r.dataset.reviewFile!, r]));
    const scroller = scrollerOf(el);
    if (place.key && scroller) {
      const to = nearestKey(place.keys, place.key, new Set(rows.keys()));
      // The same row returns to the same point. A neighbour of a long open row must not land above the screen.
      const top = to === place.key ? place.top : Math.max(place.top, place.edge);
      const now = to && rows.get(to)!.getBoundingClientRect().top;
      if (typeof now === "number" && Math.abs(now - top) >= 1) scroller.scrollTop += now - top;
    }
    const lost = place.focus && (el.ownerDocument.activeElement === el.ownerDocument.body || !el.ownerDocument.activeElement);
    const near = lost ? nearestKey(place.keys, place.focus!, new Set(rows.keys())) : null;
    if (near) rows.get(near)!.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }

  override render() { return this.props.children ?? null; }
}
