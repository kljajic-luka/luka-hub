import { animate, cubicBezier } from "motion";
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
      // Walking backwards through nodes, then reversing once, keeps reading order.
      const words = Array.from(text.matchAll(/\S+/gu));
      for (const word of words.reverse()) {
        const offset = start + word.index;
        ranges.push(new StaticRange({ startContainer: node, startOffset: offset, endContainer: node, endOffset: offset + word[0].length }));
      }
    }
    count -= node.length;
    node = walker.previousNode() as Text | null;
  }
  return ranges.reverse();
}

// Only the ink changes. Share a small fixed palette across concurrent bursts. The final
// phase uses the unmodified foreground. Selection paints above these custom highlights.
function reveal(ranges: StaticRange[], done: () => void) {
  const duration = durationToken("--dur-prose", 230);
  const spread = ranges.length > 1 ? durationToken("--dur-prose-spread", 115) : 0;
  const ease = cubicBezier(0.23, 1, 0.32, 1); // --ease-out
  const phases = ranges.map(() => -1);
  function paint(time: number) {
    ranges.forEach((range, index) => {
      const start = spread * index / Math.max(1, ranges.length - 1);
      const phase = phases[index]!;
      const next = time >= start + duration ? 10 : Math.floor(10 * ease(Math.max(0, time - start) / duration));
      if (phase === next) return;
      const key = "prose-" + phase;
      const old = CSS.highlights.get(key);
      if (old) {
        old.delete(range);
        if (!old.size) CSS.highlights.delete(key);
      }
      phases[index] = next;
      if (next === 10) return;
      const name = "prose-" + next;
      const ink = CSS.highlights.get(name);
      if (ink) ink.add(range);
      else CSS.highlights.set(name, new Highlight(range));
    });
  }
  paint(0);
  const finish = () => paint(duration + spread);
  const animation = animate(0, duration + spread, {
    duration: duration + spread,
    ease: "linear",
    onUpdate: paint,
    onComplete: () => { finish(); done(); }
  });
  return () => { animation.stop(); finish(); };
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
    const selection = () => { if (!document.getSelection()?.isCollapsed) clear(); };
    document.addEventListener("selectionchange", selection);
    return () => {
      document.removeEventListener("visibilitychange", clear);
      document.removeEventListener("selectionchange", selection);
      clear();
    };
  }, [live]);
  useLayoutEffect(() => {
    if (!live || !CSS.highlights || typeof Highlight === "undefined" || typeof StaticRange === "undefined") return;
    const root = article.current?.querySelector(".md-stream");
    const rendered = root?.textContent ?? "";
    const before = previous.current;
    previous.current = { source, rendered };
    const animations = active.current;
    if (!root || !animations) return;
    if (!source.startsWith(before.source) || !rendered.startsWith(before.rendered)) {
      for (const cancel of animations) cancel();
      animations.clear();
      return;
    }
    if (document.hidden || prefersReducedMotion() || !document.getSelection()?.isCollapsed || !appendedLength(before.source, source)) return;
    const ranges = proseRanges(root, appendedLength(before.rendered, rendered));
    if (!ranges.length) return;
    const stop = reveal(ranges, () => animations.delete(stop));
    animations.add(stop);
  }, [source, live]);
  return article;
}
