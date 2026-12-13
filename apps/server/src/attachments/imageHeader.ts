/**
 * What a picture says about itself before anything is decoded (ADR 0064 decision 11): its
 * format, its stored size and whether the file is all there. Only these few bytes decide
 * whether the hub opens it at all, so a picture that would unpack to gigabytes is refused here.
 */

export type ImageFormat = "jpeg" | "png" | "webp" | "gif" | "heic";

export interface ImageHeader {
  format: ImageFormat;
  /** As stored, before it is turned upright. */
  width: number;
  height: number;
  /** False: the end of the file is missing. */
  complete: boolean;
}

/** Null: not one of the five formats, or its header makes no sense. */
export function readImageHeader(buf: Buffer): ImageHeader | null {
  try {
    const header = jpeg(buf) ?? png(buf) ?? gif(buf) ?? webp(buf) ?? heic(buf);
    return header && header.width > 0 && header.height > 0 ? header : null;
  } catch {
    // A read past the end: the header itself is cut.
    return null;
  }
}

/** The picture itself: after its header, so the small preview inside EXIF does not count. */
function jpeg(buf: Buffer): ImageHeader | null {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let size: { width: number; height: number } | null = null;
  for (let at = 2; at < buf.length; ) {
    if (buf[at] !== 0xff) return null;
    const marker = buf[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xda) return size && { format: "jpeg", ...size, complete: buf.lastIndexOf(Buffer.from([0xff, 0xd9])) > at };
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) size = { height: buf.readUInt16BE(at + 5), width: buf.readUInt16BE(at + 7) };
    at += 2 + buf.readUInt16BE(at + 2);
  }
  return size && { format: "jpeg", ...size, complete: false };
}

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const IEND = 0x49454e44;

function png(buf: Buffer): ImageHeader | null {
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE) || buf.toString("latin1", 12, 16) !== "IHDR") return null;
  const size = { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  let complete = false;
  for (let at = 8; at + 12 <= buf.length; ) {
    const end = at + 12 + buf.readUInt32BE(at);
    complete = buf.readUInt32BE(at + 4) === IEND && end <= buf.length;
    if (complete) break;
    at = end;
  }
  return { format: "png", ...size, complete };
}

/** Only the first frame is used, so a later one that is cut costs nothing. */
function gif(buf: Buffer): ImageHeader | null {
  if (!/^GIF8[79]a$/.test(buf.toString("latin1", 0, 6))) return null;
  const size = { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let at = 13 + table(buf[10]!);
  const skipBlocks = () => {
    while (buf.readUInt8(at) !== 0) at += 1 + buf[at]!;
    at += 1;
  };
  try {
    while (buf.readUInt8(at) === 0x21) {
      at += 2;
      skipBlocks();
    }
    if (buf[at] !== 0x2c) return { format: "gif", ...size, complete: false };
    at += 10 + table(buf.readUInt8(at + 9)) + 1;
    skipBlocks();
    return { format: "gif", ...size, complete: true };
  } catch {
    return { format: "gif", ...size, complete: false };
  }
}

function webp(buf: Buffer): ImageHeader | null {
  if (buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WEBP") return null;
  const complete = 8 + buf.readUInt32LE(4) <= buf.length;
  switch (buf.toString("latin1", 12, 16)) {
    case "VP8X":
      return { format: "webp", width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1, complete };
    case "VP8L": {
      const bits = buf.readUInt32LE(21);
      return { format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, complete };
    }
    case "VP8 ":
      return { format: "webp", width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, complete };
    default:
      return null;
  }
}

const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]);
interface Box {
  type: string;
  start: number;
  end: number;
}

/** The boxes between two places. The last one can claim more bytes than there are. */
function boxes(buf: Buffer, from: number, to: number): Box[] {
  const found: Box[] = [];
  for (let at = from; at + 8 <= to && found.length < 4096; ) {
    let size = buf.readUInt32BE(at);
    let start = at + 8;
    if (size === 1) {
      size = Number(buf.readBigUInt64BE(at + 8));
      start += 8;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < start - at) break;
    found.push({ type: buf.toString("latin1", at + 4, at + 8), start, end: at + size });
    at += size;
  }
  return found;
}

/** A photo is stored in tiles. The largest size any part names is the one of the whole picture. */
function heic(buf: Buffer): ImageHeader | null {
  if (buf.toString("latin1", 4, 8) !== "ftyp" || !HEIC_BRANDS.has(buf.toString("latin1", 8, 12))) return null;
  const top = boxes(buf, 0, buf.length);
  const inside = (parent: Box | undefined, type: string, skip = 0) =>
    parent && boxes(buf, parent.start + skip, Math.min(parent.end, buf.length)).find((box) => box.type === type);
  const properties = inside(inside(top.find((box) => box.type === "meta"), "iprp", 4), "ipco");
  if (!properties) return null;
  let size = { width: 0, height: 0 };
  for (const box of boxes(buf, properties.start, Math.min(properties.end, buf.length))) {
    if (box.type !== "ispe") continue;
    const part = { width: buf.readUInt32BE(box.start + 4), height: buf.readUInt32BE(box.start + 8) };
    if (part.width * part.height > size.width * size.height) size = part;
  }
  return { format: "heic", ...size, complete: top.every((box) => box.end <= buf.length) };
}

const PNG_PICTURE_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "sRGB", "IDAT", "IEND"]);

/**
 * A picture the hub encoded, with nothing in it but the picture. The system's encoder writes
 * small blocks of its own into every file; this keeps only what is needed to draw it.
 */
export function withoutMetadata(bytes: Buffer): Buffer {
  const kept: Buffer[] = [];
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    kept.push(PNG_SIGNATURE);
    for (let at = 8; at + 12 <= bytes.length; ) {
      const end = at + 12 + bytes.readUInt32BE(at);
      if (PNG_PICTURE_CHUNKS.has(bytes.toString("latin1", at + 4, at + 8))) kept.push(bytes.subarray(at, end));
      at = end;
    }
    return Buffer.concat(kept);
  }
  kept.push(bytes.subarray(0, 2));
  for (let at = 2; at + 4 <= bytes.length; ) {
    const marker = bytes[at + 1]!;
    if (marker === 0xda) {
      kept.push(bytes.subarray(at));
      break;
    }
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    // Application blocks hold EXIF, GPS, color profiles and editor notes. A comment holds words.
    if (marker !== 0xfe && !(marker >= 0xe1 && marker <= 0xef)) kept.push(bytes.subarray(at, end));
    at = end;
  }
  return Buffer.concat(kept);
}
