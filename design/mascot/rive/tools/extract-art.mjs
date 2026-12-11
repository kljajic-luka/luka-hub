/* global console */
// Turns the cleaned pixel pack into rig parts for the pixel buddy.
//
//   node design/mascot/rive/tools/extract-art.mjs
//
// Reads design/mascot/pixel-pack (64x64 layers per state) and writes:
//   design/mascot/rive/buddy/art/*.png    cropped parts, 1 px transparent pad (Rive)
//   design/mascot/rive/buddy/art.json     where each part sits on the 64 grid
//   apps/web/src/mascot/rig/atlas.png     the same parts packed in one image
//   apps/web/src/mascot/rig/parts.ts      atlas rectangles and the state map
//   design/mascot/rive/previews/rig_vs_composite.png   composite | rig | diff
//
// No new art is drawn here. Pixels only move between layers:
//   - the S1 body keeps its mittens' inner halves; they move to the hand parts
//     so hands can move without leaving pixels behind;
//   - stray pixels in the eye layers (sparkles, keyboard keys, lens specks)
//     move to the state's fx, so blinking only touches the eyes;
//   - each state's fx splits into pieces (sparkles, dots, sparks) that can
//     show and hide on their own;
//   - S3's lit keyboard keys (violet pixels on the keyboard rows) become two
//     overlay parts, left and right paw; under them the body shows the
//     keyboard's outline colour, which reads as a pressed key.
import { mkdirSync, readFileSync, writeFileSync as writeFile } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createImage, encodePng } from "./png.mjs";

// The app's rig art is Soot v2 now (design/mascot/v2/build-rig.mjs, ADR 0049). This v1 tool
// only touches apps/web/src/mascot/rig when asked to with --write-rig.
const WRITE_RIG = process.argv.includes("--write-rig");
const writeFileSync = (file, data) => {
  if (!WRITE_RIG && String(file).includes(join("apps", "web", "src", "mascot", "rig"))) return;
  writeFile(file, data);
};
import {
  alphaAt,
  blit,
  components,
  crop,
  fill,
  hexToRgba,
  keepPixels,
  loadPng,
  opaqueBox,
  savePng,
  upscale
} from "./raster.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACK = join(HERE, "../../pixel-pack");
const OUT = join(HERE, "../buddy");
const ART = join(OUT, "art");
const PREVIEWS = join(HERE, "../previews");
const WEB = join(HERE, "../../../../apps/web/src/mascot/rig");
const SIZE = 64;

const manifest = JSON.parse(readFileSync(join(PACK, "manifest.json"), "utf8"));
const stateById = Object.fromEntries(manifest.states.map((s) => [s.key, s]));
const OUTLINE = hexToRgba(manifest.palette.outline);
const VIOLET = hexToRgba(manifest.palette.violet);

// Which body each state stands on. "core" is the S1 body without mittens;
// the others carry pose detail that lives in the body layer (see README).
const BODY_OF = {
  idle: "core",
  thinking: "own",
  typing: "own",
  terminal: "core",
  searching: "own",
  waiting: "core",
  celebrating: "core",
  dizzy: "core"
};

function layer(state, name) {
  const rel = state.layers[name];
  if (!rel) return createImage(SIZE, SIZE);
  return loadPng(join(PACK, `${rel}_64.png`));
}

function union(...imgs) {
  const out = createImage(SIZE, SIZE);
  for (const img of imgs) blit(out, img, 0, 0);
  return out;
}

function subtract(img, ...masks) {
  const out = createImage(SIZE, SIZE);
  out.data.set(img.data);
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (masks.some((m) => m.data[i * 4 + 3] > 0)) out.data.fill(0, i * 4, i * 4 + 4);
  }
  return out;
}

function select(img, pred) {
  const out = createImage(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (alphaAt(img, x, y) === 0 || !pred(x, y, img.data.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4))) continue;
      const o = (y * SIZE + x) * 4;
      out.data.set(img.data.subarray(o, o + 4), o);
    }
  }
  return out;
}

function count(img) {
  let n = 0;
  for (let i = 0; i < SIZE * SIZE; i++) if (img.data[i * 4 + 3] > 0) n++;
  return n;
}

function diffCount(a, b) {
  let n = 0;
  for (let i = 0; i < SIZE * SIZE * 4; i += 4) {
    const sameAlpha = (a.data[i + 3] > 0) === (b.data[i + 3] > 0);
    const sameColour = a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2];
    if (!sameAlpha || (a.data[i + 3] > 0 && !sameColour)) n++;
  }
  return n;
}

// 4-connected components (eyes use 4-connectivity so diagonal specks split off).
function components4(img) {
  const seen = new Uint8Array(SIZE * SIZE);
  const result = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (seen[y * SIZE + x] || alphaAt(img, x, y) === 0) continue;
      const pixels = [];
      const stack = [[x, y]];
      seen[y * SIZE + x] = 1;
      while (stack.length) {
        const [cx, cy] = stack.pop();
        pixels.push([cx, cy]);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
          if (seen[ny * SIZE + nx] || alphaAt(img, nx, ny) === 0) continue;
          seen[ny * SIZE + nx] = 1;
          stack.push([nx, ny]);
        }
      }
      const xs = pixels.map((p) => p[0]);
      const ys = pixels.map((p) => p[1]);
      result.push({ pixels, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1] });
    }
  }
  return result;
}

function inside(box, outer, margin) {
  return box[0] >= outer[0] - margin && box[1] >= outer[1] - margin && box[2] <= outer[2] + margin && box[3] <= outer[3] + margin;
}

/**
 * Split one eye layer into the eye and stray pixels: the largest 4-connected
 * shape is the eye, and anything inside its box (1 px margin) belongs to it.
 * Each layer is one eye, so a centred eye (S4's) is never mistaken for the
 * other side's.
 */
function cleanEye(eye) {
  const parts = components4(eye);
  if (!parts.length) return { eye, stray: createImage(SIZE, SIZE) };
  const main = parts.reduce((a, b) => (b.pixels.length > a.pixels.length ? b : a));
  const keep = [];
  const stray = [];
  for (const p of parts) (inside(p.box, main.box, 1) ? keep : stray).push(...p.pixels);
  return { eye: keepPixels(eye, keep), stray: keepPixels(eye, stray) };
}

// Blink frames, the same mechanical rule the pack used for S1's blink_half and
// blink_line (build_pack.py), applied per eye to every eye shape that blinks.
const BLINKS = new Set(["idle", "thinking", "typing", "terminal", "searching", "waiting"]);

function roundHalfEven(v) {
  const f = Math.floor(v);
  const d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

function blinkHalf(eyesPerSide) {
  const out = createImage(SIZE, SIZE);
  for (const one of eyesPerSide) {
    const box = opaqueBox(one);
    if (!box) continue;
    const cut = box[1] + Math.floor((box[3] - box[1]) / 2);
    blit(out, select(one, (x, y) => y >= cut), 0, 0);
  }
  return out;
}

function blinkLine(eyesPerSide) {
  const out = createImage(SIZE, SIZE);
  for (const one of eyesPerSide) {
    const box = opaqueBox(one);
    if (!box) continue;
    const [x0, y0, x1, y1] = box;
    const cy = roundHalfEven((y0 + y1) / 2) - 1;
    for (let x = x0 + 1; x < x1 - 1; x++) {
      for (const y of [cy, cy + 1]) out.data.set(VIOLET, (y * SIZE + x) * 4);
    }
  }
  return out;
}

// --- S1: split mittens off the body -------------------------------------
const s1 = stateById.idle;
const s1Body = layer(s1, "body");
// Mitten region on the left (mirrored for the right), read off the 64 px art:
// rows 42-43 up to x=10, rows 44-49 up to x=12, rows 50-51 up to x=10.
function mittenLeft(x, y) {
  if (y >= 42 && y <= 43) return x <= 10;
  if (y >= 44 && y <= 49) return x <= 12;
  if (y >= 50 && y <= 51) return x <= 10;
  return false;
}
const inMitten = (x, y) => mittenLeft(x, y) || mittenLeft(SIZE - 1 - x, y);
const coreBody = select(s1Body, (x, y) => !inMitten(x, y));

// Horizontal extent of the core body per row: anything outside it is hand.
const coreSpan = [];
for (let y = 0; y < SIZE; y++) {
  let l = Infinity;
  let r = -1;
  for (let x = 0; x < SIZE; x++) {
    if (alphaAt(coreBody, x, y) === 0) continue;
    l = Math.min(l, x);
    r = Math.max(r, x);
  }
  coreSpan.push(r < 0 ? null : [l, r]);
}
const outsideCore = (x, y) => !coreSpan[y] || x < coreSpan[y][0] || x > coreSpan[y][1];

function expand(box, m) {
  return box ? [box[0] - m, box[1] - m, box[2] + m, box[3] + m] : null;
}
const inBox = (b, x, y) => b && x >= b[0] && y >= b[1] && x < b[2] && y < b[3];

// --- fx pieces --------------------------------------------------------------------
// Pieces are pixels within 2 px of each other (a sparkle drawn as loose dots
// stays one piece), listed left to right. The reveal order lists them nearest
// the body centre first, for the pop-in when a state starts.
const FX_JOIN_RADIUS = 2;
const BODY_CENTRE = [manifest.body_centre_x, 34];

function fxPieces(fx) {
  const found = components(fx, FX_JOIN_RADIUS).map((c) => ({ ...c, img: keepPixels(fx, c.pixels) }));
  found.sort((a, b) => a.box[0] - b.box[0] || a.box[1] - b.box[1]);
  const centre = (c) => [(c.box[0] + c.box[2]) / 2, (c.box[1] + c.box[3]) / 2];
  const dist = (c) => Math.hypot(centre(c)[0] - BODY_CENTRE[0], centre(c)[1] - BODY_CENTRE[1]);
  const reveal = found.map((c, i) => [i, dist(c)]).sort((a, b) => a[1] - b[1]).map(([i]) => i);
  return { pieces: found.map((c) => c.img), reveal };
}

// --- S3 keyboard key lights --------------------------------------------------------
// Rows 50 and below of the typing body are the keyboard. Its violet pixels are
// lit keys; the left half belongs to the left paw, the right half to the right.
const KEYBOARD_TOP = 50;
const isViolet = (px) => px[0] === VIOLET[0] && px[1] === VIOLET[1] && px[2] === VIOLET[2];

function splitKeys(body) {
  const lit = (side) => select(body, (x, y, px) => y >= KEYBOARD_TOP && isViolet(px) && (x < SIZE / 2 ? 0 : 1) === side);
  const keysL = lit(0);
  const keysR = lit(1);
  const base = createImage(SIZE, SIZE);
  base.data.set(body.data);
  for (const k of [keysL, keysR]) {
    for (let i = 0; i < SIZE * SIZE; i++) if (k.data[i * 4 + 3] > 0) base.data.set(OUTLINE, i * 4);
  }
  return { base, keysL, keysR };
}

// --- per state ---------------------------------------------------------------
const parts = {}; // name -> 64 canvas
const states = {};

for (const state of manifest.states) {
  const key = state.key;
  const composite = loadPng(join(PACK, state.composite));
  const left = cleanEye(layer(state, "eyes_l"));
  const right = cleanEye(layer(state, "eyes_r"));
  const eyes = union(left.eye, right.eye);
  const fx = union(layer(state, "fx"), left.stray, right.stray);
  const a = state.anchors;
  const zoneL = expand(a.hand_l_bbox, 3);
  const zoneR = expand(a.hand_r_bbox, 3);
  const rest = subtract(composite, eyes, fx);
  let handL = select(rest, (x, y) => inBox(zoneL, x, y) && outsideCore(x, y) && x < SIZE / 2);
  let handR = select(rest, (x, y) => inBox(zoneR, x, y) && outsideCore(x, y) && x >= SIZE / 2);
  if (key === "typing") {
    // The paws are strokes on the keyboard here; they stay in the body.
    handL = createImage(SIZE, SIZE);
    handR = createImage(SIZE, SIZE);
  }
  let body = BODY_OF[key] === "core" ? coreBody : subtract(rest, handL, handR);
  let keys = null;
  if (key === "typing") {
    const split = splitKeys(body);
    body = split.base;
    parts.keys_typing_l = split.keysL;
    parts.keys_typing_r = split.keysR;
    keys = { l: "keys_typing_l", r: "keys_typing_r" };
  }
  if (BODY_OF[key] !== "core") parts[`body_${key}`] = body;
  parts[`eyes_${key}`] = eyes;
  if (BLINKS.has(key)) {
    parts[`eyes_${key}_half`] = blinkHalf([left.eye, right.eye]);
    parts[`eyes_${key}_line`] = blinkLine([left.eye, right.eye]);
  }
  if (count(handL)) parts[`hand_${key}_l`] = handL;
  if (count(handR)) parts[`hand_${key}_r`] = handR;
  const { pieces, reveal } = fxPieces(fx);
  const fxNames = pieces.map((img, i) => {
    parts[`fx_${key}_${i}`] = img;
    return `fx_${key}_${i}`;
  });
  const keyParts = keys ? [parts[keys.l], parts[keys.r]] : [];
  const rig = union(body, ...keyParts, handL, handR, eyes, ...pieces);
  states[key] = {
    body: BODY_OF[key] === "core" ? "body_core" : `body_${key}`,
    handL: count(handL) ? `hand_${key}_l` : null,
    handR: count(handR) ? `hand_${key}_r` : null,
    eyes: `eyes_${key}`,
    blink: BLINKS.has(key) ? { half: `eyes_${key}_half`, line: `eyes_${key}_line` } : null,
    fx: fxNames,
    fxReveal: reveal,
    keys,
    strayEyePixels: count(left.stray) + count(right.stray),
    diffVsComposite: diffCount(rig, composite)
  };
  states[key].composite = composite;
  states[key].rig = rig;
}
parts.body_core = coreBody;

// --- write parts (Rive) ------------------------------------------------------------
mkdirSync(ART, { recursive: true });
mkdirSync(PREVIEWS, { recursive: true });
const placed = {};
const tight = {};
for (const [name, img] of Object.entries(parts)) {
  const box = opaqueBox(img);
  if (!box) continue;
  tight[name] = { box, img: crop(img, box) };
  const padded = [box[0] - 1, box[1] - 1, box[2] + 1, box[3] + 1];
  const canvas = createImage(SIZE + 2, SIZE + 2);
  blit(canvas, img, 1, 1);
  const out = crop(canvas, [padded[0] + 1, padded[1] + 1, padded[2] + 1, padded[3] + 1]);
  savePng(join(ART, `${name}.png`), out);
  placed[name] = { file: `art/${name}.png`, x: padded[0], y: padded[1], width: out.width, height: out.height };
}

const summary = {};
for (const [key, s] of Object.entries(states)) {
  const { composite: _composite, rig: _rig, ...rest } = s;
  summary[key] = rest;
}
writeFileSync(
  join(OUT, "art.json"),
  JSON.stringify({ grid: SIZE, baselineY: manifest.baseline_y, centreX: manifest.body_centre_x, parts: placed, states: summary }, null, 2) + "\n"
);

// --- atlas (web) ---------------------------------------------------------------------
// Shelf packing, tallest first, 1 px gutter so no part can bleed into another.
const ATLAS_W = 128;
const order = Object.keys(tight).sort((a, b) => tight[b].img.height - tight[a].img.height || a.localeCompare(b));
const rects = {};
let cx = 1;
let cy = 1;
let shelf = 0;
for (const name of order) {
  const { img } = tight[name];
  if (cx + img.width + 1 > ATLAS_W) {
    cx = 1;
    cy += shelf + 1;
    shelf = 0;
  }
  rects[name] = { sx: cx, sy: cy, w: img.width, h: img.height, x: tight[name].box[0], y: tight[name].box[1] };
  cx += img.width + 1;
  shelf = Math.max(shelf, img.height);
}
const atlas = createImage(ATLAS_W, cy + shelf + 1);
for (const [name, r] of Object.entries(rects)) blit(atlas, tight[name].img, r.sx, r.sy);
mkdirSync(WEB, { recursive: true });
writeFileSync(join(WEB, "atlas.png"), encodePng(atlas));

const webStates = Object.fromEntries(
  Object.entries(summary).map(([key, s]) => [
    key,
    {
      body: s.body,
      handL: s.handL,
      handR: s.handR,
      eyes: { open: s.eyes, half: s.blink?.half ?? null, line: s.blink?.line ?? null },
      fx: s.fx,
      fxReveal: s.fxReveal,
      keys: s.keys
    }
  ])
);
const sortedRects = Object.fromEntries(Object.keys(rects).sort().map((k) => [k, rects[k]]));
const ts = `// Generated by design/mascot/rive/tools/extract-art.mjs from design/mascot/pixel-pack.
// Do not edit by hand: change the pack or the tool and run it again.
import type { RigState } from "./motion.ts";

/** A part's rectangle in atlas.png (sx, sy, w, h) and its top-left on the 64 grid (x, y). */
export interface RigPart {
  sx: number;
  sy: number;
  w: number;
  h: number;
  x: number;
  y: number;
}

export interface RigStateArt {
  body: string;
  handL: string | null;
  handR: string | null;
  eyes: { open: string; half: string | null; line: string | null };
  /** Effect pieces, left to right. */
  fx: string[];
  /** Effect piece indexes, nearest the body first. */
  fxReveal: number[];
  /** Typing key lights for the left and right paw. */
  keys: { l: string; r: string } | null;
}

export interface RigArt {
  grid: number;
  baselineY: number;
  centreX: number;
  atlas: { width: number; height: number };
  parts: Record<string, RigPart>;
  states: Record<RigState, RigStateArt>;
}

export const RIG_ART: RigArt = ${JSON.stringify(
  {
    grid: SIZE,
    baselineY: manifest.baseline_y,
    centreX: manifest.body_centre_x,
    atlas: { width: atlas.width, height: atlas.height },
    parts: sortedRects,
    states: webStates
  },
  null,
  2
)};
`;
writeFileSync(join(WEB, "parts.ts"), ts);

// --- contact sheet: composite | rig | difference, 4x on the dark preview bg ---
const K = 4;
const cell = SIZE * K;
const gap = 8;
const sheet = createImage(3 * cell + 4 * gap, manifest.states.length * (cell + gap) + gap);
fill(sheet, hexToRgba("#16171a"));
const red = hexToRgba("#ff4d6d");
manifest.states.forEach((state, row) => {
  const { composite, rig } = states[state.key];
  const diff = createImage(SIZE, SIZE);
  for (let i = 0; i < SIZE * SIZE * 4; i += 4) {
    const differs = composite.data[i + 3] !== rig.data[i + 3] || composite.data[i] !== rig.data[i] || composite.data[i + 1] !== rig.data[i + 1];
    if (differs) diff.data.set(red, i);
    else if (rig.data[i + 3]) diff.data.set([60, 60, 66, 255], i);
  }
  const y = gap + row * (cell + gap);
  blit(sheet, upscale(composite, K), gap, y);
  blit(sheet, upscale(rig, K), gap * 2 + cell, y);
  blit(sheet, upscale(diff, K), gap * 3 + cell * 2, y);
});
savePng(join(PREVIEWS, "rig_vs_composite.png"), sheet);

for (const [key, s] of Object.entries(summary)) {
  console.log(
    `${key.padEnd(12)} diff=${String(s.diffVsComposite).padStart(4)} stray=${s.strayEyePixels} body=${s.body} ` +
      `hands=${[s.handL, s.handR].filter(Boolean).join(",") || "-"} fx=${s.fx.length} reveal=${s.fxReveal.join(",")}${s.keys ? " keys" : ""}`
  );
}
// The JS port of the blink rule must reproduce the pack's own S1 frames.
const packHalf = loadPng(join(PACK, "rig/eyes/blink_half_pair_64.png"));
const packLine = loadPng(join(PACK, "rig/eyes/blink_line_pair_64.png"));
console.log(`blink rule vs pack S1: half diff=${diffCount(parts.eyes_idle_half, packHalf)} line diff=${diffCount(parts.eyes_idle_line, packLine)}`);
console.log(`${Object.keys(placed).length} parts -> ${ART}`);
console.log(`atlas ${atlas.width}x${atlas.height} -> ${join(WEB, "atlas.png")}`);
