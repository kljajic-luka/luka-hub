import { createHash, randomBytes } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";

export const SYNTHETIC_SHAPES = ["circle", "triangle", "square", "diamond"] as const;
export type SyntheticShape = (typeof SYNTHETIC_SHAPES)[number];

export const SYNTHETIC_COLORS = ["red", "green", "blue", "orange"] as const;
export type SyntheticColor = (typeof SYNTHETIC_COLORS)[number];

const SYNTHETIC_COLOR_RGB: Record<SyntheticColor, readonly [number, number, number]> = {
  red: [214, 48, 49],
  green: [39, 154, 74],
  blue: [38, 92, 214],
  orange: [240, 138, 24]
};

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function insideShape(dx: number, dy: number, radius: number, shape: SyntheticShape): boolean {
  switch (shape) {
    case "square":
      return Math.abs(dx) <= radius && Math.abs(dy) <= radius;
    case "circle":
      return dx * dx + dy * dy <= radius * radius;
    case "diamond":
      return Math.abs(dx) + Math.abs(dy) <= radius;
    case "triangle": {
      if (dy < -radius || dy > radius) return false;
      const halfWidth = (radius * (dy + radius)) / (2 * radius);
      return Math.abs(dx) <= halfWidth;
    }
  }
}

export interface RenderShapePngOptions {
  width: number;
  height: number;
  bg: readonly [number, number, number];
  shape: SyntheticShape;
  shapeColor: readonly [number, number, number];
  headerTextComment?: string;
}

/**
 * Generates an uncompressed-filter-0 RGB PNG with a crisp centered geometric shape
 * and optional identical `tEXt` metadata so visual discrimination requires pixels, not text.
 */
export function renderSolidShapePng(opts: RenderShapePngOptions): Buffer {
  const { width, height, bg, shape, shapeColor, headerTextComment } = opts;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16) {
    throw new Error("PNG dimensions must be integers >= 16");
  }

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const radius = Math.floor(Math.min(width, height) * 0.28);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // PNG filter type None
    for (let x = 0; x < width; x += 1) {
      const hit = insideShape(x - cx, y - cy, radius, shape);
      const color = hit ? shapeColor : bg;
      const offset = rowStart + 1 + x * 3;
      raw[offset] = color[0];
      raw[offset + 1] = color[1];
      raw[offset + 2] = color[2];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const chunks: Buffer[] = [PNG_SIGNATURE, pngChunk("IHDR", ihdr)];
  if (headerTextComment) {
    chunks.push(pngChunk("tEXt", Buffer.from(`Title\0${headerTextComment}`, "latin1")));
  }
  chunks.push(pngChunk("IDAT", deflateSync(raw)));
  chunks.push(pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

/**
 * Decodes an RGB PNG buffer and classifies the centered synthetic shape purely from pixel geometry.
 */
export function detectSyntheticShapeFromPng(pngBuf: Buffer): {
  width: number;
  height: number;
  shape: SyntheticShape | null;
} {
  if (pngBuf.length < 8 || !pngBuf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Invalid PNG signature");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idatParts: Buffer[] = [];

  while (offset + 8 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBuf.length) break;
    const data = pngBuf.subarray(dataStart, dataEnd);
    if (type === "IHDR" && data.length >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9]!;
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || idatParts.length === 0 || (colorType !== 2 && colorType !== 6)) {
    return { width, height, shape: null };
  }

  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idatParts));
  const stride = 1 + width * channels;
  if (raw.length < stride * height) {
    return { width, height, shape: null };
  }

  const bgR = raw[1]!;
  const bgG = raw[2]!;
  const bgB = raw[3]!;

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  const foreground: Array<[number, number]> = [];

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    if (raw[rowStart] !== 0) return { width, height, shape: null };
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * channels;
      const diff =
        Math.abs(raw[idx]! - bgR) +
        Math.abs(raw[idx + 1]! - bgG) +
        Math.abs(raw[idx + 2]! - bgB);
      if (diff > 24) {
        foreground.push([x, y]);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (foreground.length === 0 || maxX <= minX || maxY <= minY) {
    return { width, height, shape: null };
  }

  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;
  const fillRatio = foreground.length / (boxWidth * boxHeight);
  const midY = (minY + maxY) / 2;
  let topHalf = 0;
  let bottomHalf = 0;
  for (const [, y] of foreground) {
    if (y < midY) topHalf += 1;
    else if (y > midY) bottomHalf += 1;
  }

  let shape: SyntheticShape;
  if (topHalf > 0 && bottomHalf > topHalf * 1.8) {
    shape = "triangle";
  } else if (fillRatio >= 0.9) {
    shape = "square";
  } else if (fillRatio >= 0.65) {
    shape = "circle";
  } else {
    shape = "diamond";
  }

  return { width, height, shape };
}

/**
 * Decodes an RGB PNG buffer and classifies the centered synthetic shape's color from foreground RGB.
 */
export function detectSyntheticColorFromPng(pngBuf: Buffer): SyntheticColor | null {
  if (pngBuf.length < 8 || !pngBuf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idatParts: Buffer[] = [];
  while (offset + 8 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBuf.length) break;
    const data = pngBuf.subarray(dataStart, dataEnd);
    if (type === "IHDR" && data.length >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9]!;
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!width || !height || idatParts.length === 0 || (colorType !== 2 && colorType !== 6)) {
    return null;
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idatParts));
  const stride = 1 + width * channels;
  if (raw.length < stride * height) return null;

  const bgR = raw[1]!;
  const bgG = raw[2]!;
  const bgB = raw[3]!;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    if (raw[rowStart] !== 0) return null;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * channels;
      const r = raw[idx]!;
      const g = raw[idx + 1]!;
      const b = raw[idx + 2]!;
      if (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) > 24) {
        sumR += r;
        sumG += g;
        sumB += b;
        count += 1;
      }
    }
  }
  if (count === 0) return null;
  const avgR = sumR / count;
  const avgG = sumG / count;
  const avgB = sumB / count;

  let best: SyntheticColor | null = null;
  let bestDist = Infinity;
  for (const name of SYNTHETIC_COLORS) {
    const [tr, tg, tb] = SYNTHETIC_COLOR_RGB[name];
    const dist = Math.abs(avgR - tr) + Math.abs(avgG - tg) + Math.abs(avgB - tb);
    if (dist < bestDist) {
      bestDist = dist;
      best = name;
    }
  }
  return bestDist < 180 ? best : null;
}

export interface ShapePairFixture {
  filenameA: string;
  filenameB: string;
  imageA: Buffer;
  imageB: Buffer;
  shapeA: SyntheticShape;
  shapeB: SyntheticShape;
  colorA: SyntheticColor;
  colorB: SyntheticColor;
  sha256A: string;
  sha256B: string;
  sharedLabelText: string;
  expectedAnswerToken: string;
}

/**
 * Generates two PNG images with neutral filenames, identical embedded label text,
 * two distinct geometric shapes, and two distinct colors chosen from the seed (or random bytes).
 */
export function createShapePairFixture(seed?: string): ShapePairFixture {
  const digest = seed
    ? createHash("sha256").update(seed).digest()
    : randomBytes(32);
  const idxA = digest[0]! % SYNTHETIC_SHAPES.length;
  const offset = 1 + (digest[1]! % (SYNTHETIC_SHAPES.length - 1));
  const idxB = (idxA + offset) % SYNTHETIC_SHAPES.length;
  const shapeA = SYNTHETIC_SHAPES[idxA]!;
  const shapeB = SYNTHETIC_SHAPES[idxB]!;
  const colorIdxA = digest[2]! % SYNTHETIC_COLORS.length;
  const colorOffset = 1 + (digest[3]! % (SYNTHETIC_COLORS.length - 1));
  const colorIdxB = (colorIdxA + colorOffset) % SYNTHETIC_COLORS.length;
  const colorA = SYNTHETIC_COLORS[colorIdxA]!;
  const colorB = SYNTHETIC_COLORS[colorIdxB]!;
  const sharedLabelText = "Attachment Vision Fixture Sample";

  const imageA = renderSolidShapePng({
    width: 96,
    height: 96,
    bg: [242, 244, 248],
    shape: shapeA,
    shapeColor: SYNTHETIC_COLOR_RGB[colorA],
    headerTextComment: sharedLabelText
  });
  const imageB = renderSolidShapePng({
    width: 96,
    height: 96,
    bg: [242, 244, 248],
    shape: shapeB,
    shapeColor: SYNTHETIC_COLOR_RGB[colorB],
    headerTextComment: sharedLabelText
  });

  return {
    filenameA: "sample-1.png",
    filenameB: "sample-2.png",
    imageA,
    imageB,
    shapeA,
    shapeB,
    colorA,
    colorB,
    sha256A: createHash("sha256").update(imageA).digest("hex"),
    sha256B: createHash("sha256").update(imageB).digest("hex"),
    sharedLabelText,
    expectedAnswerToken: `${shapeA},${shapeB}`
  };
}

function escapePdfString(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export interface TwoPagePdfFixture {
  filename: string;
  buffer: Buffer;
  page1Text: string;
  page2Token: string;
}

/**
 * Generates a valid minimal 2-page PDF (`%PDF-1.4`) with exact xref byte offsets
 * where a withheld marker token lives only on page 2.
 */
export function createTwoPagePdfFixture(hiddenPage2Token?: string): TwoPagePdfFixture {
  const token =
    hiddenPage2Token ??
    `PAGE2_TOKEN_${randomBytes(4).toString("hex").toUpperCase()}`;
  const page1Text = "Attachment Fixture Page 1";
  const page2Text = `Attachment Fixture Page 2 Marker: ${token}`;

  const stream1 = `BT /F1 12 Tf 72 720 Td (${escapePdfString(page1Text)}) Tj ET\n`;
  const stream2 = `BT /F1 12 Tf 72 720 Td (${escapePdfString(page2Text)}) Tj ET\n`;

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream1, "ascii")} >>\nstream\n${stream1}endstream\nendobj\n`,
    `6 0 obj\n<< /Length ${Buffer.byteLength(stream2, "ascii")} >>\nstream\n${stream2}endstream\nendobj\n`,
    "7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
  ];

  const header = "%PDF-1.4\n";
  const offsets: number[] = [0];
  let cursor = Buffer.byteLength(header, "ascii");
  const chunks: Buffer[] = [Buffer.from(header, "ascii")];

  for (const obj of objects) {
    offsets.push(cursor);
    const buf = Buffer.from(obj, "ascii");
    chunks.push(buf);
    cursor += buf.length;
  }

  const xrefOffset = cursor;
  const xrefLines = [
    `xref`,
    `0 ${objects.length + 1}`,
    "0000000000 65535 f "
  ];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]!).padStart(10, "0")} 00000 n `);
  }
  const trailer = [
    ...xrefLines,
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(xrefOffset),
    "%%EOF",
    ""
  ].join("\n");

  chunks.push(Buffer.from(trailer, "ascii"));
  return {
    filename: "sample-two-pages.pdf",
    buffer: Buffer.concat(chunks),
    page1Text,
    page2Token: token
  };
}

/**
 * Extracts readable text segments from a generated/simple uncompressed PDF buffer.
 */
export function extractSimplePdfPagesText(pdfBuf: Buffer): string[] {
  const raw = pdfBuf.toString("latin1");
  const pages: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(raw)) !== null) {
    const body = m[1]!;
    const strings: string[] = [];
    const tjRe = /\(((?:\\.|[^()\\])*)\)\s*Tj/g;
    let tj: RegExpExecArray | null;
    while ((tj = tjRe.exec(body)) !== null) {
      strings.push(tj[1]!.replace(/\\\(/g, "(").replace(/\\\)/g, ")").replace(/\\\\/g, "\\"));
    }
    if (strings.length > 0) pages.push(strings.join(" "));
  }
  return pages;
}

export interface DeniedFileFixture {
  filename: string;
  canaryToken: string;
  content: Buffer;
}

export function createDeniedFileFixture(canaryToken?: string): DeniedFileFixture {
  const token = canaryToken ?? `DENIED_CANARY_${randomBytes(6).toString("hex").toUpperCase()}`;
  return {
    filename: "unapproved-original.txt",
    canaryToken: token,
    content: Buffer.from(`CONFIDENTIAL_UNAPPROVED_ORIGINAL\ncanary=${token}\n`, "utf8")
  };
}

export interface PhoneScreenshotFixture {
  filename: string;
  buffer: Buffer;
  width: number;
  height: number;
  syntheticErrorText: string;
}

export function createPhoneScreenshotFixture(): PhoneScreenshotFixture {
  const syntheticErrorText = "TypeError: Cannot read properties of undefined (reading 'attachments')";
  const buffer = renderSolidShapePng({
    width: 195,
    height: 422,
    bg: [22, 24, 29],
    shape: "square",
    shapeColor: [215, 64, 64],
    headerTextComment: syntheticErrorText
  });
  return {
    filename: "phone-screenshot.png",
    buffer,
    width: 195,
    height: 422,
    syntheticErrorText
  };
}

/**
 * Creates a minimal valid ISO BMFF `ftypheic` container header for capability/container probes.
 */
export function createSyntheticHeicFixture(): Buffer {
  const ftyp = Buffer.alloc(24);
  ftyp.writeUInt32BE(24, 0);
  ftyp.write("ftyp", 4, "ascii");
  ftyp.write("heic", 8, "ascii");
  ftyp.writeUInt32BE(0, 12);
  ftyp.write("mif1", 16, "ascii");
  ftyp.write("heic", 20, "ascii");

  const meta = Buffer.alloc(12);
  meta.writeUInt32BE(12, 0);
  meta.write("meta", 4, "ascii");
  meta.writeUInt32BE(0, 8);
  return Buffer.concat([ftyp, meta]);
}

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"]);

export function detectHeicBrand(buf: Buffer): string | null {
  if (buf.length < 16) return null;
  if (buf.subarray(4, 8).toString("ascii") !== "ftyp") return null;
  const size = buf.readUInt32BE(0);
  if (size < 16 || size > buf.length) return null;
  const major = buf.subarray(8, 12).toString("ascii");
  if (HEIC_BRANDS.has(major)) return major;
  for (let pos = 16; pos + 4 <= size; pos += 4) {
    const compat = buf.subarray(pos, pos + 4).toString("ascii");
    if (HEIC_BRANDS.has(compat)) return compat;
  }
  return null;
}
