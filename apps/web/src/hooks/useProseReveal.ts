import { animate } from "motion";
import { useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "../motion/governor.ts";
import { durationToken } from "../motion/tokens.ts";

/** A repaired link, a replaced snapshot or a remount must never replay existing prose. */
export function appendedLength(previous: string, next: string) {
  return next.startsWith(previous) ? next.length - previous.length : 0;
}

// Walk backwards only through the appended suffix. Static ranges keep their offsets when
// React updates a text node. No spans, layout reads, cursor changes or extra React paints.
function proseRanges(root: Element, count: number) {
  const ranges: StaticRange[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  walker.currentNode = root;
  let node = walker.lastChild() as Text | null;
  while (node && count > 0) {
    const start = Math.max(0, node.length - count);
    const text = node.data.slice(start);
    if (text.trim() && !node.parentElement?.closest("pre, code, table, button, a, kbd, svg, .md-file-chip")) {
      ranges.push(new StaticRange({ startContainer: node, startOffset: start, endContainer: node, endOffset: node.length }));
    }
    count -= node.length;
    node = walker.previousNode() as Text | null;
  }
  return ranges;
}

// Only the ink changes. Share a small fixed palette across concurrent bursts. The final
// phase uses the unmodified foreground. Selection paints above these custom highlights.
function reveal(ranges: StaticRange[], done: () => void) {
  let phase = -1;
  function paint(value: number) {
    const next = Math.floor(value);
    if (phase === next) return;
    const key = "prose-" + phase;
    const old = CSS.highlights.get(key);
    if (old) {
      for (const range of ranges) old.delete(range);
      if (!old.size) CSS.highlights.delete(key);
    }
    phase = next;
    if (phase >= 10) return;
    const name = "prose-" + phase;
    const ink = CSS.highlights.get(name);
    if (ink) for (const range of ranges) ink.add(range);
    else CSS.highlights.set(name, new Highlight(...ranges));
  }
  paint(0);
  const animation = animate(0, 10, {
    duration: durationToken("--dur-prose", 150),
    ease: [0.23, 1, 0.32, 1], // --ease-out
    onUpdate: paint,
    onComplete: () => { paint(10); done(); }
  });
  return () => { animation.stop(); paint(10); };
}

export function useProseReveal(source: string, live: boolean) {
  const article = useRef<HTMLElement>(null);
  const previous = useRef({ source, rendered: "" });
  const active = useRef<Set<() => void> | null>(null);
  useLayoutEffect(() => {
    if (!live) return;
    const animations = active.current = new Set<() => void>();
    const clear = () => {
      for (const stop of animations) stop();
      animations.clear();
    };
    document.addEventListener("visibilitychange", clear);
    return () => { document.removeEventListener("visibilitychange", clear); clear(); };
  }, [live]);
  useLayoutEffect(() => {
    if (!live || !CSS.highlights || typeof Highlight === "undefined" || typeof StaticRange === "undefined") return;
    const root = article.current?.querySelector(".md-stream");
    const rendered = root?.textContent ?? "";
    const before = previous.current;
    previous.current = { source, rendered };
    if (!root || document.hidden || prefersReducedMotion() || !appendedLength(before.source, source)) return;
    const ranges = proseRanges(root, appendedLength(before.rendered, rendered));
    if (!ranges.length) return;
    const animations = active.current;
    if (!animations) return;
    const stop = reveal(ranges, () => animations.delete(stop));
    animations.add(stop);
  }, [source, live]);
  return article;
}
