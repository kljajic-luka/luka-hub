/**
 * Animated PNG from PNG frames (ADR 0048 Phase C recordings). No ffmpeg or gifski on the
 * Mac mini, and GitHub plays APNG inline in a PR body, so the QA kit records motion by
 * capturing PNG frames over CDP and joining them here with nothing but node:zlib.
 *
 *   writeApng(file, [{ png: Buffer, ms: 100 }, ...])
 *
 * Every frame must have the first frame's size. Identical consecutive frames merge into one
 * longer frame, so a still stretch costs nothing.
 */
import { Buffer } from "node:buffer";
import fs from "node:fs";
import zlib from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunks(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  const out = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    out.push({ type, data: png.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  return out;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
};

export function writeApng(file, frames) {
  if (frames.length === 0) throw new Error("no frames");
  const parsed = [];
  for (const f of frames) {
    const cs = chunks(f.png);
    const ihdr = cs.find((c) => c.type === "IHDR").data;
    const idat = Buffer.concat(cs.filter((c) => c.type === "IDAT").map((c) => c.data));
    const last = parsed.at(-1);
    if (last && last.idat.equals(idat)) last.ms += f.ms;
    else parsed.push({ ihdr, idat, ms: f.ms });
  }
  const ihdr = parsed[0].ihdr;
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const out = [SIGNATURE, chunk("IHDR", ihdr), chunk("acTL", Buffer.concat([u32(parsed.length), u32(0)]))];
  let seq = 0;
  parsed.forEach((f, i) => {
    if (f.ihdr.readUInt32BE(0) !== width || f.ihdr.readUInt32BE(4) !== height) throw new Error(`frame ${i} is not ${width}×${height}`);
    const fctl = Buffer.alloc(26);
    fctl.writeUInt32BE(seq++, 0);
    fctl.writeUInt32BE(width, 4);
    fctl.writeUInt32BE(height, 8);
    fctl.writeUInt32BE(0, 12);
    fctl.writeUInt32BE(0, 16);
    fctl.writeUInt16BE(Math.max(1, Math.min(65535, Math.round(f.ms))), 20);
    fctl.writeUInt16BE(1000, 22);
    fctl.writeUInt8(0, 24); // dispose: none
    fctl.writeUInt8(0, 25); // blend: source
    out.push(chunk("fcTL", fctl));
    if (i === 0) out.push(chunk("IDAT", f.idat));
    else out.push(chunk("fdAT", Buffer.concat([u32(seq++), f.idat])));
  });
  out.push(chunk("IEND", Buffer.alloc(0)));
  const buf = Buffer.concat(out);
  fs.writeFileSync(file, buf);
  return { frames: parsed.length, bytes: buf.length, width, height };
}
