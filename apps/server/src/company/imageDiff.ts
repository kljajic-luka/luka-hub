import zlib from "node:zlib";

/**
 * Compares two simulator screenshots (ADR 0045, decision 10) with nothing but zlib. Reads
 * the PNGs the simulator writes (8-bit RGB or RGBA, not interlaced); anything else counts
 * as changed, so Luka looks at it.
 */

export interface Raster {
  width: number;
  height: number;
  channels: 3 | 4;
  /** Unfiltered pixels, row after row. */
  data: Buffer;
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
/** The status bar (clock, battery) changes on its own: the top of the screen is not compared. */
export const STATUS_BAR = 0.075;
/** Summed channel difference below this is anti-aliasing, not a change. */
const TOLERANCE = 24;

export function decodePng(png: Buffer): Raster | null {
  if (png.length < 8 || !png.subarray(0, 8).equals(SIGNATURE)) return null;
  let width = 0;
  let height = 0;
  let channels: 3 | 4 = 3;
  const idat: Buffer[] = [];
  for (let at = 8; at + 8 <= png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, color, , , interlace] = [body[8], body[9], body[10], body[11], body[12]];
      if (depth !== 8 || (color !== 2 && color !== 6) || interlace !== 0) return null;
      channels = color === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (!width || !height || width * height > 40_000_000) return null;
  let raw: Buffer;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) return null;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? data[to + x - channels] : 0;
      const up = y > 0 ? data[to + x - stride] : 0;
      let value = raw[from + x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const upLeft = y > 0 && x >= channels ? data[to + x - stride - channels] : 0;
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      data[to + x] = value & 0xff;
    }
  }
  return { width, height, channels, data };
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
  return Buffer.concat([head, body, crc]);
}

export function encodePng(r: Raster): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(r.width, 0);
  header.writeUInt32BE(r.height, 4);
  header[8] = 8;
  header[9] = r.channels === 4 ? 6 : 2;
  const stride = r.width * r.channels;
  const raw = Buffer.alloc((stride + 1) * r.height);
  for (let y = 0; y < r.height; y += 1) r.data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export interface Comparison {
  /** Share of the compared pixels that differ, 0 to 1. A different size is 1. */
  changed: number;
  /** The new screen faded, with what changed in magenta. */
  highlight?: Buffer;
}

/** How far apart, in pixel rows, a scroll step may stop from one run to the next. */
const MAX_SCROLL = 300;
/** An offset is believed only when it explains this much of the difference. */
const SCROLL_EXPLAINS = 0.8;

/** Pixels of row `y` of `b` that differ from row `from` of `a`, looking at every `step`th. */
function rowDiffers(a: Raster, b: Raster, y: number, from: number, step: number): number {
  let n = 0;
  for (let x = 0; x < a.width; x += step) {
    const p = (from * a.width + x) * a.channels;
    const q = (y * b.width + x) * b.channels;
    if (Math.abs(a.data[p] - b.data[q]) + Math.abs(a.data[p + 1] - b.data[q + 1]) + Math.abs(a.data[p + 2] - b.data[q + 2]) > TOLERANCE) n += 1;
  }
  return n;
}

/**
 * The one vertical offset that lines a scroll screenshot up with main's, or 0. Bars that do
 * not scroll still match at no offset, so each row takes whichever fits.
 */
function scrollOffset(a: Raster, b: Raster, top: number): number {
  const score = (d: number) => {
    let sum = 0;
    for (let y = top; y < a.height; y += 7) {
      const still = rowDiffers(a, b, y, y, 6);
      sum += d && still && y + d >= top && y + d < a.height ? Math.min(still, rowDiffers(a, b, y, y + d, 6)) : still;
    }
    return sum;
  };
  const unmoved = score(0);
  let best = 0;
  let lowest = unmoved;
  for (let d = -MAX_SCROLL; d <= MAX_SCROLL; d += 1) {
    const s = d ? score(d) : unmoved;
    if (s < lowest || (s === lowest && Math.abs(d) < Math.abs(best))) [best, lowest] = [d, s];
  }
  return lowest <= unmoved * (1 - SCROLL_EXPLAINS) ? best : 0;
}

export function comparePng(before: Buffer, after: Buffer, opts: { scrolls?: boolean } = {}): Comparison {
  if (before.equals(after)) return { changed: 0 };
  const a = decodePng(before);
  const b = decodePng(after);
  if (!a || !b || a.width !== b.width || a.height !== b.height) return { changed: 1 };
  const top = Math.floor(a.height * STATUS_BAR);
  const offset = opts.scrolls ? scrollOffset(a, b, top) : 0;

  // Which row of main each row is compared with, and how many of its pixels differ there.
  const source = new Int32Array(a.height);
  const count = new Int32Array(a.height);
  for (let y = top; y < a.height; y += 1) {
    source[y] = y;
    count[y] = rowDiffers(a, b, y, y, 1);
    if (!offset || !count[y] || y + offset < top || y + offset >= a.height) continue;
    const moved = rowDiffers(a, b, y, y + offset, 1);
    if (moved < count[y]) [source[y], count[y]] = [y + offset, moved];
  }

  // The strip that scrolled into view has nothing to be compared with: leave out that one band.
  let skipFrom = a.height;
  const strip = offset ? Math.abs(offset) + 12 : 0;
  if (strip) {
    let sum = 0;
    let most = 0;
    for (let y = top; y < a.height; y += 1) {
      sum += count[y] - (y - strip >= top ? count[y - strip] : 0);
      if (sum > most) [most, skipFrom] = [sum, Math.max(top, y - strip + 1)];
    }
  }

  const out = Buffer.alloc(b.width * b.height * 3);
  let changed = 0;
  for (let y = 0; y < a.height; y += 1) {
    const compared = y >= top && count[y] > 0 && !(y >= skipFrom && y < skipFrom + strip);
    for (let x = 0; x < a.width; x += 1) {
      const i = y * a.width + x;
      const p = (source[y] * a.width + x) * a.channels;
      const q = i * b.channels;
      const differs = compared && Math.abs(a.data[p] - b.data[q]) + Math.abs(a.data[p + 1] - b.data[q + 1]) + Math.abs(a.data[p + 2] - b.data[q + 2]) > TOLERANCE;
      if (differs) {
        changed += 1;
        out[i * 3] = 230;
        out[i * 3 + 1] = 0;
        out[i * 3 + 2] = 200;
      } else {
        for (let c = 0; c < 3; c += 1) out[i * 3 + c] = 160 + (b.data[q + c] * 3) / 8;
      }
    }
  }
  const share = changed / (a.width * (a.height - top));
  return { changed: share, ...(changed ? { highlight: encodePng({ width: b.width, height: b.height, channels: 3, data: out }) } : {}) };
}
