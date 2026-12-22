/* global Buffer */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import zlib from "node:zlib";

/**
 * Pictures written the slow ways a tool writes them, for the check that only whole ones reach the
 * browser (ADR 0082 slices 02 and 03). Each file is written again every round, so each is a new version.
 */

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), data.length + 8);
  return out;
};

/** A PNG of rows that `fill(raw, start, y)` colours, three bytes for each pixel. */
function pngRows(width, height, fill) {
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y += 1) fill(raw, y * row + 1, y);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))
  ]);
}

/** A PNG whose every pixel is `colour(x, y)`. */
export const pngOf = (width, height, colour) => pngRows(width, height, (raw, start, y) => {
  for (let x = 0; x < width; x += 1) raw.set(colour(x, y), start + x * 3);
});

/** A screenshot-sized PNG: smooth areas, noisy ones, and different bytes for each seed. */
const picture = (seed, width = 1440, height = 900) => pngRows(width, height, (raw, start, y) => {
  raw.fill(40 + ((seed * 37) % 180), start, start + width * 3);
  if (y % 3 === 0) crypto.randomFillSync(raw, start, 900);
});

function design(size) {
  const photo = picture(500, 1200, 800).toString("base64");
  const photos = Array.from({ length: Math.ceil(size / photo.length) }, () => photo);
  return `<!doctype html><html><head><title>Lagoon</title><style>
    @keyframes in{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
    body{margin:0;padding:64px;background:#0b3d4a;color:#fff;font:20px/1.5 system-ui}h1{font-size:72px;margin:0 0 32px;animation:in .8s .4s both}
    main{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}img{width:100%;border-radius:16px}</style></head>
    <body><h1>Lagoon</h1><main id="all"></main><script>for (const one of ${JSON.stringify(photos)}) {
      const img = new Image(); img.src = "data:image/png;base64," + one; document.getElementById("all").append(img); }</script></body></html>`;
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
  // A design as heavy as a real one, which draws itself: its tile needs a poster (slice 03).
  const page = design(22_000_000);
  fs.writeFileSync(path.join(dir, "lagoon.html"), page);
  written.push({ name: "lagoon.html", way: "a design", at: Date.now(), size: page.length });
  fs.writeFileSync(log, JSON.stringify(written));
  await sleep(4000);
  return `Wrote ${names.length} pictures ${rounds} times.`;
}
