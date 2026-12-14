import fs from "node:fs";
import path from "node:path";
import { decodePng, encodePng, type Raster } from "../company/imageDiff.js";

/**
 * Before and after for the job page (ADR 0065, slice 4): the QA kit's screenshots of main and
 * of the change, at the same route, width and theme, cropped to what changed.
 *
 * Two shots of the same build are never quite the same (a clock, a blinking caret), so a
 * second set of either side says what moves by itself, and that never counts as the change.
 * Pictures are a courtesy: nothing here decides about a proof or a merge.
 */

/** One screenshot as `shots.json` lists it. */
export interface ShotRef {
  file?: string;
  route?: string;
  width?: number;
  theme?: string;
}

/** A folder of screenshots from one run of the kit. */
export interface ShotSet {
  dir: string;
  shots: readonly ShotRef[];
}

/** Where Luka saw the problem, so the pictures show that view when the change is visible there. */
export interface PictureHint {
  route?: string;
  width?: number;
  theme?: "light" | "dark";
}

export interface PictureInfo {
  route: string;
  width: number;
  theme: "light" | "dark";
  /** The size of both pictures, in CSS pixels. */
  w: number;
  h: number;
}

export interface PicturePair {
  info: PictureInfo;
  before: Buffer;
  after: Buffer;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Summed channel difference below this is anti-aliasing, not a change. */
const TOLERANCE = 24;
/** Above this an eye sees a single pixel change. Between the two it takes a patch of them. */
const CLEAR = 60;
const PATCH = 0.25;
/** The grid the change is looked for on, in CSS pixels. */
const CELL = 8;
/** Fewer changed cells than this is noise. */
const MIN_CELLS = 2;
const PAD = 24;
const MIN_W = 260;
const MIN_H = 150;

/**
 * Which cells of two screenshots differ, or with `seen` only those where an eye would see it.
 * Null when the sizes are not the same.
 */
function diffCells(a: Raster, b: Raster, cell: number, seen = false): { cols: number; rows: number; on: Uint8Array } | null {
  if (a.width !== b.width || a.height !== b.height) return null;
  const cols = Math.ceil(a.width / cell);
  const rows = Math.ceil(a.height / cell);
  const count = new Uint16Array(cols * rows);
  const clear = new Uint16Array(cols * rows);
  for (let y = 0; y < a.height; y += 1) {
    const row = Math.floor(y / cell) * cols;
    for (let x = 0; x < a.width; x += 1) {
      const p = (y * a.width + x) * a.channels;
      const q = (y * b.width + x) * b.channels;
      const d = Math.abs(a.data[p] - b.data[q]) + Math.abs(a.data[p + 1] - b.data[q + 1]) + Math.abs(a.data[p + 2] - b.data[q + 2]);
      if (d <= TOLERANCE) continue;
      count[row + Math.floor(x / cell)] += 1;
      if (d > CLEAR) clear[row + Math.floor(x / cell)] += 1;
    }
  }
  const least = Math.max(2, Math.round(cell * cell * 0.03));
  const patch = cell * cell * PATCH;
  return { cols, rows, on: Uint8Array.from(count, (n, i) => ((seen ? clear[i] >= least || n >= patch : n >= least) ? 1 : 0)) };
}

/**
 * Where the change is visible, in image pixels: the box around every cell that differs
 * between before and after and does not also differ between two shots of the same side.
 */
export function changedBox(before: readonly Raster[], after: readonly Raster[], scale = 1): Rect | null {
  const cell = CELL * scale;
  const [b0, b1] = before;
  const [a0, a1] = after;
  if (!b0 || !a0) return null;
  const first = diffCells(b0, a0, cell, true);
  if (!first) return null;
  const { cols, rows } = first;
  const real = first.on.slice();
  const again = b1 || a1 ? diffCells(b1 ?? b0, a1 ?? a0, cell) : null;
  if (again) for (let i = 0; i < real.length; i += 1) real[i] &= again.on[i];
  for (const [x, y] of [[b0, b1], [a0, a1]] as const) {
    const noise = y ? diffCells(x, y, cell) : null;
    if (!noise) continue;
    // What moves by itself takes its neighbours with it: a clock's next digit is as wide as this one.
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (!noise.on[r * cols + c]) continue;
        for (let dr = -1; dr <= 1; dr += 1) for (let dc = -1; dc <= 1; dc += 1) if (r + dr >= 0 && r + dr < rows && c + dc >= 0 && c + dc < cols) real[(r + dr) * cols + c + dc] = 0;
      }
    }
  }
  let [left, top, right, bottom, cells] = [cols, rows, -1, -1, 0];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (!real[r * cols + c]) continue;
      cells += 1;
      [left, right] = [Math.min(left, c), Math.max(right, c)];
      [top, bottom] = [Math.min(top, r), Math.max(bottom, r)];
    }
  }
  if (cells < MIN_CELLS) return null;
  const x = left * cell;
  const y = top * cell;
  return { x, y, w: Math.min(b0.width, (right + 1) * cell) - x, h: Math.min(b0.height, (bottom + 1) * cell) - y };
}

/** The change with some room around it, in the shape of the page's picture frames, inside the screenshot. */
export function cropBox(box: Rect, image: { width: number; height: number }, scale = 1): Rect {
  let w = Math.max(box.w + 2 * PAD * scale, MIN_W * scale);
  let h = Math.max(box.h + 2 * PAD * scale, MIN_H * scale);
  const aspect = MIN_W / MIN_H;
  if (w / h < aspect) w = h * aspect;
  else h = w / aspect;
  w = Math.min(Math.round(w), image.width);
  h = Math.min(Math.round(h), image.height);
  const at = (from: number, size: number, length: number, max: number) => Math.min(Math.max(0, Math.round(from + length / 2 - size / 2)), max - size);
  return { x: at(box.x, w, box.w, image.width), y: at(box.y, h, box.h, image.height), w, h };
}

export function crop(r: Raster, box: Rect): Raster {
  const data = Buffer.alloc(box.w * box.h * r.channels);
  for (let y = 0; y < box.h; y += 1) {
    const from = ((box.y + y) * r.width + box.x) * r.channels;
    r.data.copy(data, y * box.w * r.channels, from, from + box.w * r.channels);
  }
  return { width: box.w, height: box.h, channels: r.channels, data };
}

interface View {
  route: string;
  width: number;
  theme: "light" | "dark";
}

/** Every view of a set, the one Luka saw it in first; then phone before Mac, and dark before light. */
export function viewOrder(shots: readonly ShotRef[], hint: PictureHint = {}): View[] {
  const views = shots.filter((s): s is Required<ShotRef> => Boolean(s.file && s.route && s.width && (s.theme === "light" || s.theme === "dark"))).map((s) => ({ route: s.route, width: s.width, theme: s.theme as View["theme"] }));
  const widths = (hint.width ?? 0) >= 700 ? [1440, 390] : [390, 1440];
  const rank = (v: View) => {
    const at = widths.indexOf(v.width);
    return (hint.route && v.route !== hint.route ? 100 : 0) + (at < 0 ? widths.length : at) * 10 + (v.theme === (hint.theme ?? "dark") ? 0 : 1);
  };
  return views.sort((a, b) => rank(a) - rank(b));
}

function read(set: ShotSet | undefined, view: View): Raster | null {
  const shot = set?.shots.find((s) => s.route === view.route && s.width === view.width && s.theme === view.theme);
  if (!set || !shot?.file) return null;
  try {
    return decodePng(fs.readFileSync(path.join(set.dir, path.basename(shot.file))));
  } catch {
    return null;
  }
}

/**
 * The pair to show: the first view, in `viewOrder`, where the change can be seen. Null when no
 * view shows it.
 */
export function pickPictures(before: readonly ShotSet[], after: readonly ShotSet[], hint?: PictureHint): PicturePair | null {
  if (!before[0] || !after[0]) return null;
  for (const view of viewOrder(after[0].shots, hint)) {
    const b = before.map((s) => read(s, view)).filter((r): r is Raster => r !== null);
    const a = after.map((s) => read(s, view)).filter((r): r is Raster => r !== null);
    if (!b[0] || !a[0]) continue;
    const scale = Math.max(1, Math.round(a[0].width / view.width));
    const box = changedBox(b, a, scale);
    if (!box) continue;
    const at = cropBox(box, a[0], scale);
    return { info: { ...view, w: Math.round(at.w / scale), h: Math.round(at.h / scale) }, before: encodePng(crop(b[0], at)), after: encodePng(crop(a[0], at)) };
  }
  return null;
}
