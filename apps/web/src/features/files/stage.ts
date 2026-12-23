import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";
import type { StorageLike } from "../../utils/inspectorPrefs.ts";
import { placeFiles, type ReplyFiles } from "./placement.ts";

/**
 * The rules of the stage (ADR 0082 slice 06): which files it goes through, what a key does, where
 * closing goes and how wide it is. The page only does what these say.
 */

export interface StageReply extends ReplyFiles {
  text: string;
  /** The run still works. */
  live: boolean;
}

/**
 * A run's files in the order the reader meets them: the ones the reply names, then the others.
 * While the run works there are only the ready ones, in the order they started. `every` is all of
 * them, for a large run whose reply keeps a few.
 */
export function stageFiles({ text, files, totals, live }: StageReply, every: Output[] = files): Output[] {
  const there = (file: Output) => !file.missing && !file.generating;
  if (live) return files.filter(there).sort((a, b) => (a.started ?? 0) - (b.started ?? 0));
  const inOrder = new Map<string, Output>();
  const add = (file: Output | null) => {
    if (file && !inOrder.has(file.id)) inOrder.set(file.id, file);
  };
  for (const p of placeFiles({ text, files, totals })) {
    if (p.draw === "name" || p.draw === "report") add(p.file);
    else if (p.draw === "figure") p.files.forEach(add);
    else if (p.draw === "queue") p.items.forEach((item) => add(item.file));
  }
  // The reply's own record of a file is the newer one.
  const own = new Map(files.map((file) => [file.id, file]));
  every.forEach((file) => add(own.get(file.id) ?? file));
  return [...inOrder.values()].filter(there);
}

/** The next file, or the one before. Null at both ends: the list does not start over. */
export function besideFile(files: Output[], id: string, step: 1 | -1): Output | null {
  const at = files.findIndex((file) => file.id === id);
  return at < 0 ? null : (files[at + step] ?? null);
}

export interface KeyPlace {
  /** The field that has the focus: the message box, or one with keys of its own. */
  field: "message" | "other" | null;
  /** A menu or a dialog lies over the page. */
  covered: boolean;
  /** Tidy up writes into the message box, and Escape cancels that. */
  tidying: boolean;
  /** The focus is on something that left and right change, like the edge that sets the width. */
  ownArrows: boolean;
}
type Key = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing">;

export function stageKey(e: Key, at: KeyPlace): "close" | "next" | "previous" | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || at.covered || at.field === "other") return null;
  if (e.key === "Escape") return at.tidying ? null : "close";
  if (at.field || at.ownArrows) return null;
  return e.key === "ArrowRight" ? "next" : e.key === "ArrowLeft" ? "previous" : null;
}

/** Escape goes back one step, and the wall is one. Close goes back to the thread. */
export function wayBack(how: "escape" | "close", fromWall: boolean): "wall" | "opener" {
  return how === "escape" && fromWall ? "wall" : "opener";
}

const SHARE = 0.58;
export const STAGE_MIN = 420;
const THREAD_MIN = 380;

/** The most the stage takes of the area it shares with the thread. */
export const stageMax = (area: number) => (area < STAGE_MIN + THREAD_MIN ? Math.round(area / 2) : area - THREAD_MIN);

export function clampStage(px: number, area: number): number {
  const max = stageMax(area);
  return Math.round(Math.min(max, Math.max(Math.min(STAGE_MIN, max), Number.isFinite(px) ? px : area * SHARE)));
}

/** `saved`: the width it was dragged to. A window too small for it gets less, and it stays saved. */
export const stageWidth = (saved: number | null, area: number) => clampStage(saved ?? area * SHARE, area);

const KEY = "luka_hub_stage_width";
const onDevice = (): StorageLike => localStorage;

export function readStageWidth(storage?: StorageLike): number | null {
  try {
    const px = Number.parseFloat((storage ?? onDevice()).getItem(KEY) ?? "");
    return Number.isFinite(px) ? px : null;
  } catch {
    return null;
  }
}

/** Null: back to its share of the window. */
export function writeStageWidth(px: number | null, storage?: StorageLike): void {
  try {
    (storage ?? onDevice()).setItem(KEY, px === null ? "" : String(Math.round(px)));
  } catch {
    // Private mode: the width lasts as long as the page.
  }
}
