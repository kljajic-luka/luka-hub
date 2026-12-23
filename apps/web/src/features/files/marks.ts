import { coerceFileMarks, MAX_PIN_NOTE, MAX_PINS, roundSpot, type FileMark, type FilePin } from "@luka-ai-hub/core/fileMarks";
import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import type { Point } from "./gesture.ts";

/** What Luka marked in files and has not sent yet (ADR 0082 slice 08). Pure: `useFileMarks.ts` keeps it. */
export type Marks = readonly FileMark[];
export const NO_MARKS: Marks = [];

/** A mark names a version, so a file without one cannot have any. A running page has no fixed spots. */
export function canMark(file: Output): { pick: boolean; point: boolean } {
  const whole = Boolean(file.version) && file.state !== "making" && !file.generating && !file.missing;
  return { pick: whole && (file.kind === "image" || file.kind === "mockup"), point: whole && file.kind === "image" };
}

const isOf = (mark: FileMark, file: Output) => mark.id === file.id && mark.version === file.version;
const pins = (marks: Marks) => marks.filter((mark): mark is FilePin => mark.kind === "pin");
export const picked = (marks: Marks, file: Output) => marks.some((mark) => mark.kind === "pick" && isOf(mark, file));
export const pinsOn = (marks: Marks, file: Output) => pins(marks).filter((pin) => isOf(pin, file));

/** One pick at a time. The same file again takes it off. */
export function togglePick(marks: Marks, file: Output): Marks {
  const rest = pins(marks);
  return picked(marks, file) ? rest : [{ kind: "pick", id: file.id, version: file.version!, title: file.title }, ...rest];
}

const inside = (at: number) => roundSpot(Math.min(100, Math.max(0, at)));
const nextNumber = (all: Marks) => Math.max(0, ...pins(all).map((pin) => pin.n)) + 1;

/** Null: there are as many as a message can carry. */
export function addPin(marks: Marks, file: Output, spot: Point): { marks: Marks; n: number } | null {
  if (pins(marks).length >= MAX_PINS) return null;
  const n = nextNumber(marks);
  return { n, marks: [...marks, { kind: "pin", n, id: file.id, version: file.version!, title: file.title, x: inside(spot.x), y: inside(spot.y), note: "" }] };
}

export function changePin(marks: Marks, n: number, change: Partial<Pick<FilePin, "x" | "y" | "note">>): Marks {
  return marks.map((mark) => {
    if (mark.kind !== "pin" || mark.n !== n) return mark;
    const next = { ...mark, ...change };
    return { ...next, x: inside(next.x), y: inside(next.y), note: next.note.slice(0, MAX_PIN_NOTE) };
  });
}

/** The others keep their numbers: his words may name them already. */
export const takeOff = (marks: Marks, gone: FileMark): Marks =>
  marks.filter((mark) => (gone.kind === "pin" ? mark.kind !== "pin" || mark.n !== gone.n : mark.kind !== "pick"));

/**
 * A message that comes back into the box brings its marks. Its points keep their numbers, and those
 * that were set since get new ones. The pick that was made last stays.
 */
export function joinMarks(back: Marks, here: Marks): { marks: Marks; dropped: number } {
  const pick = [...here, ...back].find((mark) => mark.kind === "pick");
  const all: FileMark[] = pins(back);
  for (const pin of pins(here)) all.push({ ...pin, n: nextNumber(all) });
  return { marks: [...(pick ? [pick] : []), ...all.slice(0, MAX_PINS)], dropped: Math.max(0, all.length - MAX_PINS) };
}

const KEY = "luka-hub-file-marks-v1";
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** By thread, on this device only. */
export function loadFileMarks(storage: StorageLike | undefined): Record<string, Marks> {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).flatMap(([thread, value]) => {
      const marks = Array.isArray(value) ? coerceFileMarks(value) : null;
      return marks?.length ? [[thread, marks]] : [];
    }));
  } catch {
    return {};
  }
}

export function saveFileMarks(storage: StorageLike | undefined, all: Record<string, Marks>): void {
  try {
    const kept = Object.entries(all).filter(([, marks]) => marks.length > 0);
    if (kept.length === 0) storage?.removeItem(KEY);
    else storage?.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // They stay in the page when the browser keeps nothing.
  }
}
