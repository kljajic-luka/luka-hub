/**
 * What fingers on an open file mean (ADR 0082 slice 07). Pure: `useTouch.ts` listens and draws,
 * and only does what these say. Distances are in px, speeds in px a second.
 */
import { roundSpot } from "@luka-ai-hub/core/fileMarks";

export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}

/** To the next file, out of the file, back from the screen's edge, around a zoomed picture, or not ours. */
export type DragMeans = "step" | "close" | "back" | "pan" | "nothing";

export interface DragPlace {
  fingers: number;
  zoomed: boolean;
  /** It began at the left edge of the screen, where the system's back swipe begins. */
  edge: boolean;
  /** Nothing under the finger can scroll up any more. Else a finger that goes down scrolls. */
  atTop: boolean;
  /** A wide table or a line of code under the finger scrolls sideways itself. */
  wide?: boolean;
}

/** Below this a finger that means to tap may tremble. */
const SLOP = 6;
/** How far from the edge the system's own back swipe begins. */
export const EDGE = 20;

/** Null: too early to say. Once it is said it stays until the finger is up. */
export function dragMeans({ x, y }: Point, at: DragPlace): DragMeans | null {
  if (at.fingers !== 1) return "nothing";
  if (Math.hypot(x, y) < SLOP) return null;
  const sideways = Math.abs(x) > Math.abs(y);
  if (at.edge && sideways && x > 0) return "back";
  if (at.zoomed) return "pan";
  if (sideways) return at.wide ? "nothing" : "step";
  return y > 0 && at.atTop ? "close" : "nothing";
}

/** A tap, a drag and a double tap have their meaning, so a finger that stays sets a point (slice 08). */
export const HOLD_MS = 450;

/** Said once the finger was down for `ms`, with how far it got. */
export function holds(moved: Point, ms: number, at: DragPlace): boolean {
  return ms >= HOLD_MS && dragMeans(moved, at) === null;
}

/** The app's own back swipe has the same rule (`NavState.commits`): where it would come to rest decides. */
function goesThrough(moved: number, speed: number, size: number): boolean {
  return moved > 0 && speed > -50 && moved + speed * 0.18 > size / 2;
}

export interface Ends {
  previous: boolean;
  next: boolean;
}

/** What letting go does. A drag that was turned around does nothing, or goes the other way. */
export function letGo(means: DragMeans, moved: Point, speed: Point, view: Size, ends: Ends): "next" | "previous" | "close" | "stay" {
  if (means === "step") {
    if (ends.next && goesThrough(-moved.x, -speed.x, view.width)) return "next";
    if (ends.previous && goesThrough(moved.x, speed.x, view.width)) return "previous";
  }
  if (means === "back" && goesThrough(moved.x, speed.x, view.width)) return "close";
  // A thumb has no room for half a screen downwards.
  if (means === "close" && goesThrough(moved.y, speed.y, view.height / 2)) return "close";
  return "stay";
}

/** Further than it goes: it follows less and less, and never more than `size`. */
function resisted(past: number, size: number): number {
  const by = Math.abs(past);
  return Math.sign(past) * (1 - 1 / ((by * 0.55) / size + 1)) * size;
}

/** Where the files stand while a finger pulls them sideways. At both ends of the list it resists. */
export function pulled(x: number, width: number, ends: Ends): number {
  return (x < 0 ? ends.next : ends.previous) ? x : resisted(x, width);
}

/** A picture, larger by `scale` and moved by `x` and `y` from the middle of its box. */
export interface Zoom extends Point {
  scale: number;
}
export const WHOLE: Zoom = { scale: 1, x: 0, y: 0 };
export const isZoomed = (zoom: Zoom) => zoom.scale > 1.01;

/** Large enough to see its own pixels, and at least three times. */
export function mostZoom(shown: Size, own: Partial<Size>): number {
  return Math.min(8, Math.max(3, (own.width ?? 0) / Math.max(1, shown.width)));
}

/** While two fingers hold it: a little past both limits, to feel them. */
export function pinched(scale: number, most: number): number {
  if (scale < 1) return 1 - (1 - scale) * 0.35;
  return scale > most ? most * (scale / most) ** 0.25 : scale;
}

/** `from`, in the new scale, with the spot that was under `held` now under `now`. Both from the middle of the box. */
export function zoomAbout(from: Zoom, scale: number, held: Point, now: Point = held): Zoom {
  const by = scale / from.scale;
  return { scale, x: now.x - (held.x - from.x) * by, y: now.y - (held.y - from.y) * by };
}

function reach(scale: number, shown: Size, box: Size): Point {
  return { x: Math.max(0, (shown.width * scale - box.width) / 2), y: Math.max(0, (shown.height * scale - box.height) / 2) };
}

/** A zoomed picture under one finger. Past its own edge it resists. */
export function panned(zoom: Zoom, by: Point, shown: Size, box: Size): Zoom {
  const most = reach(zoom.scale, shown, box);
  const along = (at: number, limit: number, size: number) => (Math.abs(at) <= limit ? at : Math.sign(at) * limit + resisted(at - Math.sign(at) * limit, size));
  return { scale: zoom.scale, x: along(zoom.x + by.x, most.x, box.width), y: along(zoom.y + by.y, most.y, box.height) };
}

/** Where a picture comes to rest: inside both limits, with no empty side that it could fill. */
export function atRest(zoom: Zoom, most: number, shown: Size, box: Size): Zoom {
  const scale = Math.min(most, Math.max(1, zoom.scale));
  if (!isZoomed({ ...zoom, scale })) return WHOLE;
  const by = scale / zoom.scale;
  const limit = reach(scale, shown, box);
  const inside = (at: number, max: number) => Math.min(max, Math.max(-max, at * by)) || 0;
  return { scale, x: inside(zoom.x, limit.x), y: inside(zoom.y, limit.y) };
}

/** A double tap goes back to the whole picture. On the whole picture it goes closer to that spot. */
export function doubleTapped(zoom: Zoom, spot: Point, most: number, shown: Size, box: Size): Zoom {
  return isZoomed(zoom) ? WHOLE : atRest(zoomAbout(WHOLE, Math.min(2.5, most), spot), most, shown, box);
}

/** The spot of the picture under `at`, in percent from its left and top edge. `at` is from the middle of the box. */
export function spotUnder(at: Point, zoom: Zoom, shown: Size): Point | null {
  const along = (from: number, moved: number, size: number) => ((from - moved) / zoom.scale / size + 0.5) * 100;
  const spot = { x: along(at.x, zoom.x, shown.width), y: along(at.y, zoom.y, shown.height) };
  // Written so that a picture without a size has no spots.
  const inside = (percent: number) => percent >= 0 && percent <= 100;
  return inside(spot.x) && inside(spot.y) ? { x: roundSpot(spot.x), y: roundSpot(spot.y) } : null;
}
