import { MAX_PINS, type FilePin } from "@luka-ai-hub/core/fileMarks";
import { Check, MapPin, X } from "lucide-react";
import {
  useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject
} from "react";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import { hapticFor } from "../../utils/haptics.ts";
import { focusNativeComposer } from "../../utils/nativeComposer.ts";
import { spotUnder, WHOLE, type Point } from "./gesture.ts";
import { addPin, canMark, changePin, NO_MARKS, picked, pinsOn, takeOff, togglePick } from "./marks.ts";
import type { MarksHere } from "./useFileMarks.ts";

/**
 * "Go with Lagoon" and numbered points on the open file (ADR 0082 slice 08). A click on a picture
 * sets a point, and so does a finger that is held. The button sets one in the middle, for a keyboard
 * and VoiceOver, and the two sliders in the note move it.
 */

/** A pointer that moves less than this wanted to press the point, not to drag it. */
const DRAG = 4;
const percent = (at: number) => `${Math.round(at)}%`;
const saidAs = (pin: FilePin) => `Point ${pin.n}, ${percent(pin.x)} from the left, ${percent(pin.y)} from the top${pin.note.trim() ? `: ${pin.note.trim()}` : ""}`;

const focusPin = (n: number) => document.querySelector<HTMLElement>(`[data-files-stage] [data-pin="${n}"]`)?.focus({ preventScroll: true });

function toMessageBox() {
  document.querySelector<HTMLTextAreaElement>('[data-craft="composer"] textarea')?.focus({ preventScroll: true });
  focusNativeComposer();
}

/** One point. It can be dragged, since a finger covers what it points at. */
function Pin({ pin, open, press, move, remove }: { pin: FilePin; open: boolean; press: () => void; move: (to: Point) => void; remove: () => void }) {
  const [at, setAt] = useState<Point | null>(null);
  const from = useRef<{ x: number; y: number; picture: DOMRect; moved: boolean } | null>(null);
  const onDown = (e: PointerEvent<HTMLButtonElement>) => {
    const picture = e.currentTarget.closest(".file-picture")?.getBoundingClientRect();
    if (!picture || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = { x: e.clientX, y: e.clientY, picture, moved: false };
  };
  const onMove = (e: PointerEvent) => {
    const start = from.current;
    if (!start) return;
    const by = { x: e.clientX - start.x, y: e.clientY - start.y };
    start.moved ||= Math.hypot(by.x, by.y) > DRAG;
    const inside = (to: number) => Math.min(100, Math.max(0, to));
    if (start.moved) setAt({ x: inside(pin.x + (by.x / start.picture.width) * 100), y: inside(pin.y + (by.y / start.picture.height) * 100) });
  };
  const onUp = () => {
    if (at) move(at);
    setAt(null);
  };
  const { x, y } = at ?? pin;
  return (
    <button type="button" data-pin={pin.n} data-open={open || undefined} className="file-pin" style={{ left: `${x}%`, top: `${y}%` }}
      aria-label={saidAs(pin)} aria-expanded={open} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onClick={(e) => {
        e.stopPropagation();
        // The click that ends a drag means nothing more.
        const dragged = from.current?.moved;
        from.current = null;
        if (!dragged) press();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Backspace" && e.key !== "Delete") return;
        e.preventDefault();
        remove();
      }}>
      <span aria-hidden>{pin.n}</span>
    </button>
  );
}

function Note({ pin, focus, touch, change, leave, remove }: {
  pin: FilePin; focus: boolean; touch: boolean;
  change: (to: Partial<Pick<FilePin, "x" | "y" | "note">>) => void;
  /** `escape`: a point without a note goes, and one with a note only closes. */
  leave: (how: "done" | "escape") => void;
  remove: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) field.current?.focus({ preventScroll: true });
  }, [focus, pin.n]);
  const onKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || (e.key !== "Escape" && e.key !== "Enter")) return;
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "BUTTON") return;
    // Escape would also stop the run, and Enter is not a send yet.
    e.preventDefault();
    e.stopPropagation();
    leave(e.key === "Enter" ? "done" : "escape");
  };
  const slider = (axis: "x" | "y", label: string, edge: string) => (
    <input type="range" min={0} max={100} step={1} value={Math.round(pin[axis])} aria-label={label} aria-valuetext={`${percent(pin[axis])} from the ${edge}`}
      onChange={(e) => change({ [axis]: Number(e.target.value) })} />
  );
  const low = pin.y > 50;
  return (
    <div role="group" aria-label={`Point ${pin.n}`} data-low={low || undefined} data-touch={touch || undefined} className="file-note" onKeyDown={onKey}
      onClick={(e) => e.stopPropagation()} style={{ "--x": `${pin.x}%`, "--y": `${pin.y}%` } as CSSProperties}>
      <span aria-hidden className="file-note-number">{pin.n}</span>
      <input ref={field} value={pin.note} onChange={(e) => change({ note: e.target.value })} aria-label={`Note for point ${pin.n}`}
        placeholder="What about this spot?" enterKeyHint="done" autoComplete="off" className="file-note-field" />
      <span className="file-note-move">
        {slider("x", `Move point ${pin.n} left or right`, "left")}
        {slider("y", `Move point ${pin.n} up or down`, "top")}
      </span>
      <button type="button" onClick={remove} aria-label={`Remove point ${pin.n}`} title="Remove" className="btn-icon btn-icon-sm hit-44">
        <X aria-hidden className="h-4 w-4" />
      </button>
    </div>
  );
}

export interface Pointing {
  /** At the start of the file's actions. */
  buttons: ReactNode;
  /** Over the picture, in its own box. */
  over: ReactNode;
  /** On a touch screen the open note lies at the edge of the file, where no finger covers it. */
  strip: ReactNode;
  /** A click on the picture. Not set: it takes no points. */
  click?: (e: MouseEvent<HTMLElement>) => void;
  hold?: (spot: Point) => void;
  escape: () => boolean;
}

export function usePointing({ file, marks, touch, body, showToast }: {
  file: Output | null; marks: MarksHere | null; touch: boolean; body: RefObject<HTMLElement | null>; showToast: (message: string) => void;
}): Pointing {
  const can = file && marks ? canMark(file) : { pick: false, point: false };
  const list = marks?.list ?? NO_MARKS;
  const pins = file && can.point ? pinsOn(list, file) : [];
  /** Whose note is open, and whether the note was asked for, so that it takes the keyboard. */
  const [opened, setOpened] = useState<{ file: string; n: number; focus: boolean } | null>(null);
  const place = `${file?.id}/${file?.version}`;
  const open = opened?.file === place ? pins.find((pin) => pin.n === opened.n) : undefined;

  const add = (spot: Point, focus: boolean) => {
    if (!file || !marks) return;
    const next = addPin(list, file, spot);
    if (!next) return void showToast(`A message takes ${MAX_PINS} points. Send these first, or take one off.`);
    marks.change(() => next.marks);
    setOpened({ file: place, n: next.n, focus });
    return next.n;
  };
  const middle = () => {
    const n = add({ x: 50, y: 50 }, !touch);
    // The keyboard of a phone would cover the picture, and the point is to be moved first.
    if (touch && n) requestAnimationFrame(() => focusPin(n));
  };
  const remove = (pin: FilePin) => {
    marks?.change((cur) => takeOff(cur, pin));
    setOpened(null);
    body.current?.focus({ preventScroll: true });
  };
  const leave = (pin: FilePin, how: "done" | "escape") => {
    if (how === "escape" && !pin.note.trim()) return remove(pin);
    setOpened(null);
    if (how === "done") toMessageBox();
    // From here Escape takes the point off.
    else focusPin(pin.n);
  };
  const note = open && (
    <Note pin={open} focus={opened!.focus} touch={touch} remove={() => remove(open)} leave={(how) => leave(open, how)}
      change={(to) => marks?.change((cur) => changePin(cur, open.n, to))} />
  );
  const isPicked = Boolean(file && can.pick && picked(list, file));

  return {
    buttons: can.pick && file && marks ? (
      <>
        {can.point && (
          <button type="button" data-craft="file-point" onClick={middle} className="btn btn-ghost btn-sm hit-44"
            aria-label={`Point at a spot in ${file.title}`} title={touch ? "Point at a spot. Holding a finger on the picture does it too" : "Point at a spot. A click on the picture does it too"}>
            <MapPin aria-hidden className="h-3.5 w-3.5" />
            <span>Point</span>
          </button>
        )}
        <button type="button" data-craft="file-pick" aria-pressed={isPicked} onClick={() => marks.change((cur) => togglePick(cur, file))}
          className="btn btn-ghost btn-sm hit-44 file-pick" aria-label={`Go with ${file.title}`} title={isPicked ? "Take it off your message" : `Puts "Go with ${file.title}" on your message`}>
          <Check aria-hidden className="h-3.5 w-3.5" />
          <span>{isPicked ? "Picked" : "Pick"}</span>
        </button>
      </>
    ) : null,
    over: can.point && (
      <>
        {pins.map((pin) => (
          <Pin key={pin.n} pin={pin} open={pin === open} remove={() => remove(pin)}
            press={() => (pin === open ? remove(pin) : setOpened({ file: place, n: pin.n, focus: !touch }))}
            move={(to) => marks?.change((cur) => changePin(cur, pin.n, to))} />
        ))}
        {!touch && note}
      </>
    ),
    strip: touch && note,
    ...(can.point ? {
      click: (e: MouseEvent<HTMLElement>) => {
        // A tap has its meaning in `useTouch.ts`. Beside that it only closes an open note.
        if (touch) return setOpened(null);
        const box = e.currentTarget.getBoundingClientRect();
        const spot = spotUnder({ x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 }, WHOLE, box);
        if (spot) add(spot, true);
      },
      hold: (spot: Point) => {
        hapticFor("long-press");
        add(spot, false);
      }
    } : {}),
    escape: () => {
      const focused = document.activeElement?.closest<HTMLElement>("[data-files-stage] [data-pin]")?.dataset.pin;
      const pin = open ?? pins.find(({ n }) => String(n) === focused);
      if (!pin) return false;
      if (pin === open) leave(pin, "escape");
      else remove(pin);
      return true;
    }
  };
}
