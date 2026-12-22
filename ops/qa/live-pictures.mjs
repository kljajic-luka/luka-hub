/* global Buffer */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import zlib from "node:zlib";

/**
 * Pictures written the slow ways a tool writes them, for the check that only whole ones reach the
 * browser (ADR 0082 slice 02). Each file is written again every round, so each is a new version.
 */

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), data.length + 8);
  return out;
};

/** A screenshot-sized PNG: smooth areas, noisy ones, and different bytes for each seed. */
function picture(seed, width = 1440, height = 900) {
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height, 40 + ((seed * 37) % 180));
  for (let y = 0; y < height; y += 1) {
    raw[y * row] = 0;
    if (y % 3 === 0) crypto.randomFillSync(raw, y * row + 1, 900);
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))
  ]);
}

/** How a file comes to be, each with a pause longer than the hub's two looks. */
const WAYS = {
  async halves(file, bytes) {
    fs.writeFileSync(file, bytes.subarray(0, bytes.length >> 1));
    await sleep(1300);
    fs.appendFileSync(file, bytes.subarray(bytes.length >> 1));
  },
  async "all but the end"(file, bytes) {
    fs.writeFileSync(file, bytes.subarray(0, -20));
    await sleep(1300);
    fs.appendFileSync(file, bytes.subarray(-20));
  },
  async "a gap in the middle"(file, bytes) {
    const [from, to] = [bytes.length >> 2, bytes.length >> 1];
    const holed = Buffer.from(bytes);
    holed.fill(0, from, to);
    fs.writeFileSync(file, holed);
    await sleep(1300);
    const fd = fs.openSync(file, "r+");
    fs.writeSync(fd, bytes, from, to - from, from);
    fs.closeSync(fd);
  },
  async "a slow stream"(file, bytes) {
    fs.writeFileSync(file, "");
    for (let i = 0; i < 8; i += 1) {
      fs.appendFileSync(file, bytes.subarray(Math.floor((bytes.length * i) / 8), Math.floor((bytes.length * (i + 1)) / 8)));
      if (i < 7) await sleep(150);
    }
  },
  async "a finished file moved in"(file, bytes) {
    fs.writeFileSync(`${file}.part`, bytes);
    await sleep(100);
    fs.renameSync(`${file}.part`, file);
  }
};

/** Writes for `rounds` rounds and notes in `log` when each picture was whole. */
export async function writeLivePictures(dir, rounds, log) {
  const names = ["home.png", "settings.png", "thread.png"];
  const ways = Object.entries(WAYS);
  const written = [];
  let turn = 0;
  for (let round = 0; round < rounds; round += 1) {
    for (const name of names) {
      const bytes = picture(turn);
      const [way, write] = ways[turn % ways.length];
      turn += 1;
      await write(path.join(dir, name), bytes);
      written.push({ name, way, at: Date.now(), size: bytes.length, sha: crypto.createHash("sha256").update(bytes).digest("hex") });
      fs.writeFileSync(log, JSON.stringify(written));
      await sleep(500);
    }
  }
  await sleep(2500);
  return `Wrote ${names.length} pictures ${rounds} times.`;
}
