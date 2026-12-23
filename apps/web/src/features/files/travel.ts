import { prefersReducedMotion } from "../../motion/governor.ts";
import { durationToken } from "../../motion/tokens.ts";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { meets, partIn } from "./flight.ts";

/**
 * A file on a touch screen comes from the place it was tapped and goes back there (ADR 0082 slice
 * 07). Only the picture travels, the rest fades. Without motion both are simply there.
 */

type Opener = () => HTMLElement | null;
const easing = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "ease-out";
export const slide = () => ({ duration: durationToken("--dur-slide", 300) * 1000, easing: easing("--spring-slide") });
/** When a picture that comes in is in its place. */
export const arrived = () => (prefersReducedMotion() ? 0 : slide().duration + 60);
const fade = () => ({ duration: durationToken("--dur-exit", 180) * 1000, easing: "ease-out" });

const LIFT = "[data-here] .file-lift";
const around = (stage: Element) => stage.querySelectorAll<HTMLElement>(".file-ground, .file-stage-head");
const middle = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** The small picture in the thread, when the reader can see all of it. */
function smallPicture(place: HTMLElement | null): HTMLElement | null {
  const picture = place?.querySelector<HTMLElement>("img");
  const views = [place?.closest(".thread-scroller"), place?.closest(".file-figure-row")].filter((el): el is Element => Boolean(el));
  if (!picture || !views[0]) return null;
  const box = picture.getBoundingClientRect();
  if (!box.width) return null;
  // Half of it is enough: the stage cuts the rest off where the thread does.
  const seen = views.every((el) => {
    const view = el.getBoundingClientRect();
    if (!meets(box, view)) return false;
    const part = partIn(box, view);
    return part.width * part.height > (box.width * box.height) / 2;
  });
  return seen ? picture : null;
}

/** What moves the large picture, which stands in the middle of `lift`, to where the small one is. */
function onto(lift: HTMLElement, small: Element): string | null {
  const large = lift.querySelector(".file-picture");
  if (!large) return null;
  lift.style.transform = "none";
  const [from, to] = [large.getBoundingClientRect(), small.getBoundingClientRect()];
  lift.style.transform = "";
  if (!from.width) return null;
  const [a, b] = [middle(from), middle(to)];
  return `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(${to.width / from.width})`;
}

/** The place in the thread is empty while its picture is on the way, so it is never in two places. */
const empty = (small: HTMLElement, timing: KeyframeAnimationOptions) => void small.animate({ opacity: [0, 0] }, timing);

export function arrive(stage: HTMLElement, opener: Opener): void {
  if (prefersReducedMotion() || document.hidden) return;
  const lift = stage.querySelector<HTMLElement>(LIFT);
  const small = smallPicture(opener());
  const from = lift && small && onto(lift, small);
  for (const el of around(stage)) el.animate({ opacity: [0, 1] }, fade());
  if (!lift) return;
  if (!from) return void lift.animate({ opacity: [0, 1] }, fade());
  const timing = slide();
  lift.animate({ transform: [from, "none"] }, timing);
  empty(small, timing);
}

/** The thread's place, to know later whether it moved. */
export const placeOf = (scroller: Element | null) => (scroller ? `${Math.round(scroller.scrollTop)}:${scroller.clientHeight}` : "");

interface Leaving {
  file: Output;
  opener: Opener;
  /** The thread stands where it stood when the file was opened. */
  same: boolean;
  /** The finger pulled it out sideways. */
  sideways: boolean;
}

/**
 * Asked right before the page takes the stage away. The function it returns is for right after:
 * the page is free at once, and what was on the stage leaves on its own.
 */
export function depart(stage: HTMLElement, { file, opener, same, sideways }: Leaving): (() => void) | undefined {
  const parent = stage.parentElement;
  if (!parent || prefersReducedMotion() || document.hidden) return undefined;
  const lift = stage.querySelector<HTMLElement>(LIFT);
  const now = lift && getComputedStyle(lift).transform;
  return () => {
    if (stage.isConnected) return;
    // An agent's page would start again in its new place.
    for (const frame of stage.querySelectorAll("iframe")) frame.remove();
    stage.inert = true;
    stage.ariaHidden = "true";
    stage.removeAttribute("data-files-stage");
    parent.append(stage);
    const place = opener();
    const own = place?.closest("article")?.querySelector<HTMLElement>(`[data-file-tile="${CSS.escape(file.relPath)}"]`);
    const small = same && !sideways ? smallPicture(place?.title === file.relPath ? place : own ?? null) : null;
    const to = lift && small && onto(lift, small);
    const moves: Animation[] = [];
    const go = (el: Element, frames: PropertyIndexedKeyframes, timing: KeyframeAnimationOptions) => moves.push(el.animate(frames, { ...timing, fill: "forwards" }));
    if (sideways) go(stage, { transform: [stage.style.transform || "none", "translateX(100%)"] }, slide());
    else {
      for (const el of around(stage)) go(el, { opacity: [Number(el.style.opacity || 1), 0] }, fade());
      if (to) {
        go(lift, { transform: [now ?? "none", to] }, slide());
        empty(small, slide());
      } else if (lift) go(lift, { opacity: [1, 0] }, fade());
    }
    void Promise.allSettled(moves.map((move) => move.finished)).then(() => stage.remove());
  };
}
