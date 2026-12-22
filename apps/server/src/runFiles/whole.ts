import { constants } from "node:fs";
import fs from "node:fs/promises";
import { crc32, createInflate } from "node:zlib";
import { ATTACHMENT_IMAGE_MAX_PIXELS } from "@luka-ai-hub/core";
import { type ImageHeader, readImageHeader } from "../attachments/imageHeader.js";

/**
 * Whether a file is all there, by what its own format says about its end (ADR 0082). The system's
 * picture reader cannot answer this: it fills what is missing with gray and calls the picture
 * fine, also for a PNG with a hole in the middle (measured 2026-12-22).
 */

const MAX_PICTURE_BYTES = 64 * 1024 * 1024;
const MAX_JSON_BYTES = 4 * 1024 * 1024;
/** Longer than any run of zeros that compressed picture data holds. A gap still to be written is. */
const HOLE = Buffer.alloc(4096);

/** Reads `length` bytes at `from`. A place before the start or after the end gives what there is. */
async function readPart(file: fs.FileHandle, from: number, length: number): Promise<Buffer> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, Math.max(0, from));
  return buffer.subarray(0, bytesRead);
}

/**
 * The picture's header when the file is complete, else null. `strict` is for a file that may
 * still be written: a gap of zeros then counts as missing, which a one-colour JPEG can also have.
 */
export async function wholePicture(path: string, size: number, strict: boolean): Promise<ImageHeader | null> {
  if (size > MAX_PICTURE_BYTES) return null;
  const bytes = await fs.readFile(path);
  const header = readImageHeader(bytes);
  if (!header?.complete || header.width * header.height > ATTACHMENT_IMAGE_MAX_PIXELS) return null;
  if (header.format === "png") return (await wholePng(bytes, header)) ? header : null;
  // The header reader looks at a GIF's first frame only; a browser plays them all.
  if (header.format === "gif" && bytes.at(-1) !== 0x3b) return null;
  return strict && bytes.includes(HOLE) ? null : header;
}

/** Every block matches its checksum, and the pixels unpack to a full picture. */
async function wholePng(bytes: Buffer, { width, height }: ImageHeader): Promise<boolean> {
  const pixels: Buffer[] = [];
  for (let at = 8; at + 12 <= bytes.length; ) {
    const end = at + 12 + bytes.readUInt32BE(at);
    if (end > bytes.length || crc32(bytes.subarray(at + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return false;
    if (bytes.toString("latin1", at + 4, at + 8) === "IDAT") pixels.push(bytes.subarray(at + 8, end - 4));
    at = end;
    if (bytes.toString("latin1", end - 8, end - 4) === "IEND") break;
  }
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[bytes[25]!];
  if (!channels) return false;
  // An interlaced picture is a little larger than this, never smaller.
  const expected = (Math.ceil((width * channels * bytes[24]!) / 8) + 1) * height;
  let unpacked = 0;
  const inflate = createInflate();
  try {
    const done = (async () => {
      for await (const part of inflate) if ((unpacked += (part as Buffer).length) > expected * 2) return;
    })();
    done.catch(() => undefined);
    for (const part of pixels) inflate.write(part);
    inflate.end();
    await done;
    return unpacked >= expected;
  } catch {
    return false;
  } finally {
    inflate.destroy();
  }
}

/** Top-level boxes that fill the file exactly, with the index among them. */
async function wholeClip(file: fs.FileHandle, size: number): Promise<boolean> {
  let indexed = false;
  for (let at = 0, boxes = 0; at < size && boxes < 10_000; boxes += 1) {
    const head = await readPart(file, at, 16);
    if (head.length < 8) return false;
    let length = head.readUInt32BE(0);
    if (length === 1) length = head.length === 16 ? Number(head.readBigUInt64BE(8)) : 0;
    else if (length === 0) length = size - at;
    if (length < 8 || at + length > size) return false;
    indexed ||= head.toString("latin1", 4, 8) === "moov";
    at += length;
  }
  return indexed;
}

/**
 * Whether a file that is no picture has reached its end. Plain text has no end mark, so for that
 * only time can tell, and this says yes.
 */
export async function wholeFile(path: string, size: number, mimeType: string): Promise<boolean> {
  const file = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const tail = (length: number) => readPart(file, size - length, Math.min(length, size)).then((part) => part.toString("latin1"));
  try {
    switch (mimeType.split(";")[0]) {
      case "image/svg+xml":
        return /<\/svg\s*>\s*(?:<!--[^]*-->\s*)*$/i.test(await tail(4096));
      case "text/html":
        // The closing tag is optional in HTML, but whoever writes the first one writes the last.
        return !/<html[\s>]/i.test((await readPart(file, 0, 4096)).toString("latin1")) || /<\/html\s*>/i.test(await tail(4096));
      case "application/pdf":
        return (await tail(1024)).includes("%%EOF");
      case "application/zip":
        return (await tail(65_557)).includes("PK\u0005\u0006");
      case "video/mp4":
      case "video/quicktime":
        return await wholeClip(file, size);
      case "application/json":
        if (size > MAX_JSON_BYTES) return /[\]}]\s*$/.test(await tail(64));
        try {
          JSON.parse(await file.readFile("utf8"));
          return true;
        } catch {
          return false;
        }
      default:
        return true;
    }
  } finally {
    await file.close();
  }
}
