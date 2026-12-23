import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { prefersReducedMotion } from "../../motion/governor.ts";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import {
  atRest, doubleTapped, dragMeans, EDGE, HOLD_MS, holds, isZoomed, letGo, mostZoom, panned, pinched, pulled, spotUnder, WHOLE, zoomAbout, type DragMeans,
  type DragPlace, type Ends, type Point, type Zoom
} from "./gesture.ts";
import { slide } from "./travel.ts";

/**
 * Fingers on the open file (ADR 0082 slice 07). `gesture.ts` says what they mean. This listens and
 * moves the page, without a render in between, so that the file is under the finger in each frame.
 */

/** Between one file and the next. The same number is in `files.css`. */
const GAP = 16;
/** Speed is what the finger did last, not since it began. */
const LATELY_MS = 90;
const TAP_MS = 300;
const ELSEWHERE = '[role="dialog"], [role="menu"], input, textarea, select, .file-pin, .file-note';

interface Inputs {
  stage: RefObject<HTMLElement | null>;
  /** What holds the files side by side. */
  track: RefObject<HTMLElement | null>;
  file: Output;
  ends: Ends;
  step: (by: 1 | -1) => void;
  close: () => void;
  /** A finger was held on this spot of the picture, in percent. Not set: it takes no points. */
  hold?: (spot: Point) => void;
}

interface Held {
  from: Point;
  since: number;
  /** It set a point, so letting go means nothing more. */
  set?: boolean;
  at: DragPlace;
  means: DragMeans | null;
  /** Where the finger was lately, for its speed. */
  lately: Array<Point & { t: number }>;
  /** Where the files were when a finger caught them on their way. */
  track: number;
  zoom: Zoom;
  /** Two fingers: how far apart they were, and the spot between them. */
  pinch: { apart: number; spot: Point } | null;
}

/** What lies on the picture and keeps its size reads `--zoom`. */
const counter = (el: HTMLElement, scale: number) => (scale === 1 ? el.style.removeProperty("--zoom") : el.style.setProperty("--zoom", String(scale)));
const drawn = (z: Zoom) => (z.scale === 1 && !z.x && !z.y ? "" : `translate(${z.x}px, ${z.y}px) scale(${z.scale})`);

/** Where an element is right now, also in the middle of a move, which ends here. */
function caught(el: HTMLElement): Zoom {
  const m = new DOMMatrix(getComputedStyle(el).transform);
  for (const move of el.getAnimations()) move.cancel();
  return { scale: m.a, x: m.e, y: m.f };
}

/** Goes on from `from` to the place the element now has. */
function settle(el: HTMLElement, from: string, to: string, zoom?: [number, number]): void {
  el.style.transform = to;
  if (zoom) counter(el, zoom[1]);
  if (prefersReducedMotion() || from === to) return;
  el.animate({ transform: [from || "none", to || "none"], ...(zoom ? { "--zoom": zoom.map(String) } : {}) }, slide());
}

function placeUnder(target: Element, view: Element): Pick<DragPlace, "atTop" | "wide"> {
  const place = { atTop: true, wide: false };
  for (let el: Element | null = target; el && view.contains(el); el = el.parentElement) {
    if (el.scrollTop > 0) place.atTop = false;
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) place.wide = true;
  }
  return place;
}

export function useTouch(inputs: Inputs): void {
  const now = useRef(inputs);
  now.current = inputs;
  const { file } = inputs;
  const zoom = useRef<Zoom>(WHOLE);
  /** A finger took the files to the next one. The page draws it now, and they go on from here. */
  const onward = useRef<number | null>(null);

  useLayoutEffect(() => {
    zoom.current = WHOLE;
    const track = now.current.track.current;
    if (!track) return;
    const from = onward.current;
    onward.current = null;
    for (const move of track.getAnimations()) move.cancel();
    if (from === null) track.style.transform = "";
    else settle(track, `translateX(${from}px)`, "");
  }, [file.id]);

  useEffect(() => {
    let held: Held | null = null;
    let tapped: (Point & { t: number }) | null = null;
    let waiting: ReturnType<typeof setTimeout> | undefined;

    const parts = () => {
      const { stage, track } = now.current;
      const root = stage.current;
      const lift = root?.querySelector<HTMLElement>("[data-here] .file-lift");
      return root && track.current && lift ? { root, track: track.current, lift, view: track.current.getBoundingClientRect() } : null;
    };
    const isPicture = () => now.current.file.kind === "image";
    const sizes = (p: NonNullable<ReturnType<typeof parts>>) => {
      const picture = p.lift.querySelector<HTMLElement>(".file-picture");
      const shown = { width: picture?.offsetWidth ?? 0, height: picture?.offsetHeight ?? 0 };
      return { shown, box: { width: p.lift.offsetWidth, height: p.lift.offsetHeight }, most: mostZoom(shown, now.current.file) };
    };
    const fromMiddle = (at: Point, view: DOMRect): Point => ({ x: at.x - view.left - view.width / 2, y: at.y - view.top - view.height / 2 });

    /** How much of the page around the file is still there, while the finger takes it down. */
    const ground = (p: NonNullable<ReturnType<typeof parts>>, there: number | null) => {
      for (const el of p.root.querySelectorAll<HTMLElement>(".file-ground, .file-stage-head")) {
        const was = getComputedStyle(el).opacity;
        for (const move of el.getAnimations()) move.cancel();
        el.style.opacity = there === null ? "" : String(there);
        if (there === null && was !== "1" && !prefersReducedMotion()) el.animate({ opacity: [Number(was), 1] }, slide());
      }
    };
    /** Without motion the next file shows through instead of coming closer. */
    const through = (p: NonNullable<ReturnType<typeof parts>>, x: number | null) => {
      for (const pane of p.track.querySelectorAll<HTMLElement>(".file-pane")) {
        const side = Number(pane.style.getPropertyValue("--i"));
        const share = x === null ? 0 : Math.min(1, Math.abs(x) / p.view.width);
        pane.style.opacity = x === null ? "" : side === 0 ? String(1 - share) : side === -Math.sign(x) ? String(share) : "0";
      }
    };

    const down = (from: Point, at: DragPlace) => {
      const p = parts();
      if (!p) return;
      const track = caught(p.track).x;
      p.track.style.transform = track ? `translateX(${track}px)` : "";
      zoom.current = caught(p.lift);
      p.lift.style.transform = drawn(zoom.current);
      const zoomed = isPicture() && isZoomed(zoom.current);
      // One that is caught on its way is already a swipe.
      const since = performance.now();
      held = { from, since, at: { ...at, zoomed }, means: track ? "step" : null, lately: [{ ...from, t: since }], track, zoom: zoom.current, pinch: null };
      clearTimeout(waiting);
      if (now.current.hold && isPicture()) waiting = setTimeout(hold, HOLD_MS + 10);
    };

    /** The finger is still where it went down: that spot is what he means. */
    const hold = () => {
      const p = held && !held.pinch && !held.means && parts();
      if (!held || !p || !p.lift.querySelector(".file-picture[data-sized]")) return;
      const last = held.lately.at(-1)!;
      if (!holds({ x: last.x - held.from.x, y: last.y - held.from.y }, performance.now() - held.since, held.at)) return;
      const spot = spotUnder(fromMiddle(held.from, p.view), zoom.current, sizes(p).shown);
      if (!spot) return;
      held.means = "nothing";
      held.set = true;
      now.current.hold?.(spot);
    };

    /** True: the finger is ours, and nothing else may use it. */
    const move = (to: Point): boolean => {
      const p = held && parts();
      if (!held || !p) return false;
      const by = { x: to.x - held.from.x, y: to.y - held.from.y };
      held.means ??= dragMeans(by, held.at);
      const { means } = held;
      if (!means) return false;
      if (means === "nothing") return false;
      held.lately = [...held.lately.filter(({ t }) => t > performance.now() - LATELY_MS), { ...to, t: performance.now() }];
      const still = prefersReducedMotion();
      if (means === "step") {
        const x = pulled(held.track + by.x, p.view.width, now.current.ends);
        if (still) through(p, x);
        else p.track.style.transform = `translateX(${x}px)`;
      } else if (means === "pan") {
        const { shown, box } = sizes(p);
        zoom.current = panned(held.zoom, by, shown, box);
        p.lift.style.transform = drawn(zoom.current);
        counter(p.lift, zoom.current.scale);
      } else if (means === "back") {
        if (still) p.root.style.opacity = String(1 - (Math.max(0, by.x) / p.view.width) * 0.6);
        else p.root.style.transform = `translateX(${Math.max(0, by.x)}px)`;
      } else {
        const share = Math.min(1, Math.max(0, by.y) / p.view.height);
        ground(p, 1 - share);
        if (!still) p.lift.style.transform = drawn({ x: by.x, y: Math.max(0, by.y), scale: 1 - share * 0.35 });
      }
      return true;
    };

    const speed = (): Point => {
      const lately = held!.lately.filter(({ t }) => t > performance.now() - LATELY_MS);
      const [first, last] = [lately[0], lately.at(-1)];
      const s = first && last ? (last.t - first.t) / 1000 : 0;
      return s > 0.008 ? { x: (last!.x - first!.x) / s, y: (last!.y - first!.y) / s } : { x: 0, y: 0 };
    };

    const up = (at: Point | null) => {
      const p = held && parts();
      if (!held || !p) return void (held = null);
      const { means, from, track, lately } = held;
      const last = lately.at(-1)!;
      const by = { x: track + last.x - from.x, y: last.y - from.y };
      const { ends, step, close } = now.current;
      const does = at && means ? letGo(means, by, speed(), p.view, ends) : "stay";
      held = null;
      if (does === "next" || does === "previous") {
        const to = does === "next" ? 1 : -1;
        through(p, null);
        onward.current = new DOMMatrix(getComputedStyle(p.track).transform).e + to * (p.view.width + GAP);
        flushSync(() => step(to));
        // The list changed under the finger, and there is no such file any more.
        if (onward.current !== null) {
          onward.current = null;
          settle(p.track, p.track.style.transform, "");
        }
        return;
      }
      if (does === "close") return close();
      if (means === "step") {
        through(p, null);
        settle(p.track, p.track.style.transform, "");
      } else if (means === "pan") {
        const { shown, box, most } = sizes(p);
        rest(p, atRest(zoom.current, most, shown, box));
      } else if (means === "back") {
        p.root.style.opacity = "";
        settle(p.root, p.root.style.transform, "");
      } else if (means === "close") {
        ground(p, null);
        settle(p.lift, p.lift.style.transform, "");
      } else if (!means && at) tap(p, at);
    };

    const rest = (p: NonNullable<ReturnType<typeof parts>>, to: Zoom) => {
      const was = zoom.current.scale;
      zoom.current = to;
      settle(p.lift, p.lift.style.transform, drawn(to), [was, to.scale]);
    };

    const tap = (p: NonNullable<ReturnType<typeof parts>>, at: Point) => {
      const before = tapped;
      tapped = { ...at, t: performance.now() };
      if (!isPicture() || !before || tapped.t - before.t > TAP_MS || Math.hypot(at.x - before.x, at.y - before.y) > 40) return;
      tapped = null;
      const { shown, box, most } = sizes(p);
      rest(p, doubleTapped(zoom.current, fromMiddle(at, p.view), most, shown, box));
    };

    const between = ([a, b]: TouchList | Touch[]): { apart: number; at: Point } => ({
      apart: Math.max(1, Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY)),
      at: { x: (a!.clientX + b!.clientX) / 2, y: (a!.clientY + b!.clientY) / 2 }
    });
    const pinchFrom = (touches: TouchList) => {
      const p = parts();
      if (!p) return;
      // A swipe or a way out that a second finger joins goes back first.
      if (held?.means && held.means !== "pan" && held.means !== "nothing") up(null);
      if (!isPicture()) return void (held = null);
      const { apart, at } = between(touches);
      zoom.current = caught(p.lift);
      p.lift.style.transform = drawn(zoom.current);
      held = {
        from: at, since: performance.now(), at: { fingers: 2, zoomed: true, edge: false, atTop: true }, means: "nothing", lately: [], track: 0, zoom: zoom.current,
        pinch: { apart, spot: fromMiddle(at, p.view) }
      };
    };

    const onStart = (e: TouchEvent) => {
      const { stage, track } = now.current;
      const view = track.current;
      const target = e.target as Element | null;
      if (!view || !target || !stage.current) return;
      // Also when both land in the same moment, with no first finger before them.
      if (e.touches.length === 2 && [...e.touches].every((t) => view.contains(t.target as Node))) return pinchFrom(e.touches);
      if (e.touches.length > 1) return;
      const touch = e.touches[0]!;
      const edge = touch.clientX <= EDGE;
      const inside = view.contains(target);
      if ((!inside && !edge) || target.closest(ELSEWHERE)) return;
      down({ x: touch.clientX, y: touch.clientY }, { fingers: 1, zoomed: false, edge, ...(inside ? placeUnder(target, view) : { atTop: false, wide: true }) });
    };
    const onMove = (e: TouchEvent) => {
      if (!held) return;
      const p = held.pinch && e.touches.length >= 2 ? parts() : null;
      if (held.pinch && p) {
        const { apart, at } = between(e.touches);
        const { most } = sizes(p);
        zoom.current = zoomAbout(held.zoom, pinched((held.zoom.scale * apart) / held.pinch.apart, most), held.pinch.spot, fromMiddle(at, p.view));
        p.lift.style.transform = drawn(zoom.current);
        counter(p.lift, zoom.current.scale);
        if (e.cancelable) e.preventDefault();
        return;
      }
      const touch = e.touches[0]!;
      if (move({ x: touch.clientX, y: touch.clientY }) && e.cancelable) e.preventDefault();
    };
    const onEnd = (e: TouchEvent) => {
      clearTimeout(waiting);
      if (!held) return;
      // Else the click that follows would close the note it just opened.
      if (held.set && e.cancelable) e.preventDefault();
      const touch = e.changedTouches[0]!;
      const p = held.pinch && parts();
      if (p && held.pinch) {
        const { shown, box, most } = sizes(p);
        const left = e.touches[0];
        // One finger stays: it goes on as a pan from here, and the picture rests when it is up too.
        if (left && isZoomed(zoom.current)) {
          held = { from: { x: left.clientX, y: left.clientY }, since: performance.now(), at: { fingers: 1, zoomed: true, edge: false, atTop: true }, means: "pan", lately: [{ x: left.clientX, y: left.clientY, t: performance.now() }], track: 0, zoom: zoom.current, pinch: null };
          return;
        }
        held = null;
        return rest(p, atRest(zoom.current, most, shown, box));
      }
      up(e.type === "touchcancel" ? null : { x: touch.clientX, y: touch.clientY });
    };

    /** A drag that began on an agent's running page, told by the script the hub put after it. */
    const onPage = (e: MessageEvent) => {
      const frame = now.current.track.current?.querySelector<HTMLIFrameElement>("[data-here] iframe");
      const say = e.data as { hubTouch?: unknown; x?: unknown; y?: unknown; left?: unknown } | null;
      if (!frame || e.source !== frame.contentWindow || !say || typeof say !== "object" || !say.hubTouch) return;
      const [x, y, left] = [say.x, say.y, say.left].map((v) => (typeof v === "number" && Number.isFinite(v) ? v : 0)) as [number, number, number];
      if (say.hubTouch === "down") down({ x, y }, { fingers: 1, zoomed: false, edge: frame.getBoundingClientRect().left + left <= EDGE, atTop: true });
      else if (say.hubTouch === "move") move({ x, y });
      else if (say.hubTouch === "up" || say.hubTouch === "cancel") up(say.hubTouch === "up" ? { x, y } : null);
    };
    // Safari's own pinch would make the whole page larger.
    const noPageZoom = (e: Event) => {
      if (now.current.stage.current?.contains(e.target as Node)) e.preventDefault();
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd, { passive: false });
    document.addEventListener("touchcancel", onEnd);
    document.addEventListener("gesturestart", noPageZoom, { passive: false });
    window.addEventListener("message", onPage);
    return () => {
      clearTimeout(waiting);
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
      document.removeEventListener("gesturestart", noPageZoom);
      window.removeEventListener("message", onPage);
    };
  }, []);
}
