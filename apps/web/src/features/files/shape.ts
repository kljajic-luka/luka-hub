import type { RunOutputRecord as Output } from "../../shared/types/messages.ts";

/** A poster is always 1280 x 800, and its record has no size (Files 03). */
const POSTER = 1.6;
/** For a picture whose size the hub does not know yet. */
const UNKNOWN = 4 / 3;
const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

function ratioOf({ kind, width, height }: Output): number {
  return kind === "mockup" ? POSTER : width && height ? width / height : UNKNOWN;
}

export interface Box {
  /** Width by height of the space a picture gets. */
  ratio: number;
  /** A small picture does not stand in a large empty box, nor is it blown up. */
  height?: number;
}

/**
 * The space of each picture of a figure, from their records alone and before any of them loads.
 * One is as wide as the words. In a row all are as tall as the tallest. In a strip each has its own.
 */
export function boxesOf(files: Output[], shape: "one" | "row" | "strip"): Box[] {
  const ratios = files.map(ratioOf);
  if (shape === "strip") return ratios.map((ratio) => ({ ratio: between(0.5, ratio, 1.8) }));
  if (shape === "row") return ratios.map(() => ({ ratio: between(0.62, Math.min(...ratios), 1.8) }));
  const [file] = files;
  return [{ ratio: between(0.5, ratios[0]!, 4), ...(file!.kind === "image" && file!.height ? { height: file!.height } : {}) }];
}
