import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

/** The QA kit's animated-PNG writer (ADR 0048 Phase C recordings). */

const APNG = pathToFileURL(path.resolve(import.meta.dirname, "../../../ops/qa/apng.mjs")).href;
type Frame = { png: Buffer; ms: number };
const load = async () => (await import(APNG)) as { writeApng: (file: string, frames: Frame[]) => { frames: number; width: number; height: number } };

function chunk(type: string, data: Buffer) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** A 2×1 RGB PNG of one grey level. */
function png(level: number) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.from([0, level, level, level, level, level, level]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

function chunkTypes(buf: Buffer) {
  const types: string[] = [];
  for (let at = 8; at < buf.length; ) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const crc = buf.readUInt32BE(at + 8 + length);
    expect(crc).toBe(zlib.crc32(buf.subarray(at + 4, at + 8 + length)) >>> 0);
    types.push(type);
    at += 12 + length;
  }
  return types;
}

describe("writeApng", () => {
  it("writes valid APNG chunks and merges identical frames", async () => {
    const { writeApng } = await load();
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "apng-")), "a.png");
    const info = writeApng(file, [
      { png: png(10), ms: 100 },
      { png: png(10), ms: 100 },
      { png: png(200), ms: 100 }
    ]);
    expect(info).toEqual({ frames: 2, bytes: fs.statSync(file).size, width: 2, height: 1 });
    const buf = fs.readFileSync(file);
    expect(chunkTypes(buf)).toEqual(["IHDR", "acTL", "fcTL", "IDAT", "fcTL", "fdAT", "IEND"]);
    const actl = buf.indexOf("acTL", 0, "latin1");
    expect(buf.readUInt32BE(actl + 4)).toBe(2);
    // The merged first frame lasts 200 ms.
    const fctl = buf.indexOf("fcTL", 0, "latin1");
    expect(buf.readUInt16BE(fctl + 4 + 20)).toBe(200);
  });

  it("refuses frames of another size", async () => {
    const { writeApng } = await load();
    const other = Buffer.from(png(5));
    other.writeUInt32BE(3, 16);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "apng-")), "b.png");
    expect(() => writeApng(file, [{ png: png(1), ms: 50 }, { png: chunkFix(other), ms: 50 }])).toThrow(/not 2×1/);
  });
});

/** Re-signs the IHDR after a manual edit so only the size differs. */
function chunkFix(buf: Buffer) {
  const len = buf.readUInt32BE(8);
  buf.writeUInt32BE(zlib.crc32(buf.subarray(12, 16 + len)) >>> 0, 16 + len);
  return buf;
}
