#!/usr/bin/env node
/* global console */
// Builds the pixel buddy's rig art from Soot v2 (design/mascot/v2/soot.mjs):
//   apps/web/src/mascot/rig/atlas.png   every part packed in one image
//   apps/web/src/mascot/rig/parts.ts    atlas rectangles and the state map
//
// The art is drawn on a 32 grid and placed on the rig's 64 grid at 2x (one art pixel =
// 2 x 2 rig pixels, as the v1 pack was), feet on the rig's ground line. Body, hands and
// eyes are separate parts so the motion spec (rig/motion.ts) can move them.
//
//   node design/mascot/v2/build-rig.mjs
import { Buffer } from "node:buffer";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createImage, encodePng } from "../rive/tools/png.mjs";
import { CARD_BOXES, IDLE_EYES, baseKey, idleBases } from "../../../apps/web/src/mascot/rig/idleSpec.ts";
import { INK32, N, RIG_BODIES as BODIES, RIG_POSES as STATES, soot } from "./soot.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, "..", "..", "..", "apps", "web", "src", "mascot", "rig");
const GRID = 64, K = 2, BASELINE_Y = 56, CENTRE_X = 32;
const DY = BASELINE_Y - N * K; // the art's feet are on its last row

const rgba = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255];
function colour(c, eye) {
  const [E, e] = eye === "apricot" ? ["#ffae85", "#c87b5b"] : INK32.eyes[eye];
  // Z: the sleep Z, in the dim grey the mock draws it with.
  return rgba(c === "E" ? E : c === "e" ? e : c === "Z" ? INK32.eyes.dim[0] : INK32[c]);
}

/** Cells of `grid` that differ from `base` (a layer drawn on top of it), optionally one side only. */
function layer(grid, base, side = 0) {
  const cells = [];
  grid.forEach((row, y) => row.split("").forEach((c, x) => {
    if (c === "." || (base && base[y][x] === c)) return;
    if (side < 0 && x >= N / 2) return;
    if (side > 0 && x < N / 2) return;
    cells.push([x, y, c]);
  }));
  return cells;
}

/** A part image at 2x with its top-left on the 64 grid. */
function part(cells, eye = "lilac") {
  if (!cells.length) return null;
  const x0 = Math.min(...cells.map((c) => c[0])), y0 = Math.min(...cells.map((c) => c[1]));
  const x1 = Math.max(...cells.map((c) => c[0])) + 1, y1 = Math.max(...cells.map((c) => c[1])) + 1;
  const img = createImage((x1 - x0) * K, (y1 - y0) * K);
  for (const [x, y, c] of cells) {
    const px = colour(c, eye);
    for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) img.data.set(px, (((y - y0) * K + j) * img.width + (x - x0) * K + i) * 4);
  }
  return { img, x: x0 * K, y: y0 * K + DY };
}

const parts = {};
const add = (name, p) => { if (p && !parts[name]) parts[name] = p; return p ? name : null; };
// Workspace B, fuller(frame). Keep Idle C's changes relative to the standing radii.
// Cut the surviving original hand pixels separately so the existing tracks can move them.
function layers(shape, hands, home, seated, dim = false, raised = false) {
  const original = soot({ ...shape, hands, eyes: "none" });
  const naked = { hands: "none", eyes: "none" };
  if (!home) return { bare: soot({ ...shape, ...naked }), withHands: original };
  const larger = dim ? { a: 15, b: 9, tufts: "droop" } : seated ? { a: 14, b: 9 } :
    { a: (shape.a ?? 12) + 2, b: (shape.b ?? 10.5) + 2, tufts: shape.tufts };
  const bare = soot({ ...larger, ...naked });
  const grid = bare.map((row) => [...row]);
  if (raised) {
    [".bb.", "bbbb", "bbbb", ".ss.", ".b..", ".b..", ".b.."].forEach((row, j) => {
      [...row].forEach((c, i) => { if (c !== ".") grid[10 + j][28 + i] = c; });
    });
  }
  for (const [x, y, c] of layer(original)) if (grid[y][x] === ".") grid[y][x] = c;
  return { bare, withHands: grid.map((row) => row.join("")) };
}

function eyePart(shape, kind, home, lift, tone = "lilac") {
  const pixels = layer(soot({ ...shape, hands: "none", eyes: kind })).filter(([, , c]) => "EeW".includes(c));
  return part(home ? pixels.map(([x, y, c]) => [x + (x < 16 ? -1 : 1), y - lift, c]) : pixels,
    home && tone === "amber" ? "apricot" : tone);
}

function buildStates(home) {
  const addState = (name, p) => add(home ? "home_" + name : name, p);
  const states = {};
  for (const [name, s] of Object.entries(STATES)) {
    const shape = BODIES[s.body];
    const { bare, withHands } = layers(shape, s.hands, home, s.body === "sit", s.eye === "dim", s.eye === "amber");
    const body = addState(`body_${s.body}`, part(layer(bare, null)));
    const handL = addState(`hand_${name}_l`, part(layer(withHands, bare, -1)));
    const handR = addState(`hand_${name}_r`, part(layer(withHands, bare, 1)));
    const eyes = (kind) => eyePart({ ...shape, eyeDx: s.eyeDx, eyeDy: s.eyeDy }, kind, home, s.body === "core" ? 2 : 1, s.eye);
    const open = addState(`eyes_${name}`, eyes(s.eyes));
    let half = null, line = null;
    if (s.blink) {
      half = addState(`eyes_${name}_half`, eyes("half"));
      line = addState(`eyes_${name}_line`, eyes("blink"));
    } else if (s.sleepy) {
      // Sitting: the lids are already half down, so a blink only closes them.
      half = addState(`eyes_${name}_half`, eyes("blink"));
      line = addState(`eyes_${name}_line`, eyes("blink"));
    }
    states[name] = { body, handL, handR, eyes: { open, half, line }, fx: [], fxReveal: [], keys: null };
  }
  return states;
}

const states = buildStates(false);
const homeStates = buildStates(true);

// Life at rest (ADR 0066 slice 07): every body with hands that the mock's Idle C draws, cut the
// same way, plus the four eye frames and the sleep Z. A piece that already exists is reused.
const byImage = new Map();
const imageKey = (p) => `${p.img.width}x${p.img.height}:${Buffer.from(p.img.data.buffer, p.img.data.byteOffset, p.img.data.byteLength).toString("base64")}`;
for (const [name, p] of Object.entries(parts)) if (!byImage.has(imageKey(p))) byImage.set(imageKey(p), name);
const reuse = (name, p) => {
  if (!p) return null;
  const key = imageKey(p);
  if (!byImage.has(key)) { parts[name] = p; byImage.set(key, name); }
  return byImage.get(key);
};
const slug = (key) => key.replace(/[:.]/g, "_");
/** The row `soot()` puts the eyes on for a body of height `b`. */
const eyeRow = (b) => Math.round(31.5 - b - 2.5);
function buildIdle(home) {
  const piece = (name, p) => reuse(home ? "home_" + name : name, p);
  const idle = { bases: {}, eyes: {}, z: null, card: null };
  for (const base of idleBases()) {
    const key = baseKey(base);
    const shape = { a: base.a, b: base.b, tufts: base.tufts };
    const seated = base.b === BODIES.sit.b;
    const { bare, withHands } = layers(shape, base.hands, home, seated);
    const ops = [];
    const put = (name, p) => { if (p) ops.push({ part: piece(name, p), x: p.x, y: p.y }); };
    put(`idle_body_${slug(`${base.a}:${base.b}:${base.tufts}`)}`, part(layer(bare, null)));
    put(`idle_hand_${slug(key)}_l`, part(layer(withHands, bare, -1)));
    put(`idle_hand_${slug(key)}_r`, part(layer(withHands, bare, 1)));
    idle.bases[key] = { ops, eyeY: eyeRow(base.b) - (home ? (seated ? 1 : 2) : 0) };
  }
  for (const kind of IDLE_EYES) {
    const p = eyePart({}, kind, home, 0);
    // `y` is for eye row 0; a pose adds its own row, two rig pixels each.
    idle.eyes[kind] = { part: piece(`idle_eyes_${kind}`, p), x: p.x, y: p.y - eyeRow(10.5) * K };
  }
  const z = part([[0, 0], [1, 0], [2, 0], [1, 1], [0, 2], [1, 2], [2, 2]].map(([x, y]) => [x + 29, y + 11, "Z"]));
  idle.z = reuse("idle_z", z);
  // The summary card (slice 09): the eyes' two lilacs and the ink, as the mock fills them.
  const card = new Map();
  for (const b of CARD_BOXES) for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) card.set(`${b.x + i},${b.y + j}`, [b.x + i, b.y + j, b.colour]);
  idle.card = reuse("idle_card", part([...card.values()]));
  return idle;
}
const idle = buildIdle(false);
const homeIdle = buildIdle(true);

// Pack the parts in rows, one transparent pixel apart.
const names = Object.keys(parts).sort((a, b) => parts[b].img.height - parts[a].img.height || a.localeCompare(b));
const WIDTH = 160;
let x = 1, y = 1, rowH = 0;
const rects = {};
for (const n of names) {
  const { img } = parts[n];
  if (x + img.width + 1 > WIDTH) { x = 1; y += rowH + 1; rowH = 0; }
  rects[n] = { sx: x, sy: y, w: img.width, h: img.height, x: parts[n].x, y: parts[n].y };
  x += img.width + 1;
  rowH = Math.max(rowH, img.height);
}
const atlas = createImage(WIDTH, y + rowH + 1);
for (const n of names) {
  const { img } = parts[n], r = rects[n];
  for (let j = 0; j < img.height; j++) atlas.data.set(img.data.subarray(j * img.width * 4, (j + 1) * img.width * 4), ((r.sy + j) * atlas.width + r.sx) * 4);
}
for (const [n, r] of Object.entries(rects)) {
  // Held out to Soot's right, past the grid: the canvas has room for it (RIG_PAD in renderer.ts).
  if (n === idle.card) continue;
  if (r.x < 0 || r.y < (n.startsWith("home_") ? DY : 0) || r.x + r.w > GRID || r.y + r.h > GRID) throw new Error(`${n} leaves the ${GRID} grid: ${JSON.stringify(r)}`);
}
writeFileSync(join(WEB, "atlas.png"), encodePng(atlas));

const sortedRects = Object.fromEntries(Object.keys(rects).sort().map((k) => [k, rects[k]]));
const ts = `// Generated by design/mascot/v2/build-rig.mjs from design/mascot/v2/soot.mjs (Soot v2, ADR 0049).
// Do not edit by hand: change the art or the tool and run it again.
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
  /** Effect pieces, left to right. Soot v2 has none (no sparkles, ADR 0048). */
  fx: string[];
  /** Effect piece indexes, nearest the body first. */
  fxReveal: number[];
  /** Typing key lights for the left and right paw. Soot v2 has none. */
  keys: { l: string; r: string } | null;
}

/** A piece of a pose with its top-left on the 64 grid. */
export interface RigPlacedPart {
  part: string;
  x: number;
  y: number;
}

/** Life at rest (ADR 0066 slice 07): the poses of the mock's Idle C, see idleSpec.ts. */
export interface RigIdleArt {
  /** A body with its hands, by \`baseKey\`. \`eyeY\` is the art row its eyes sit on. */
  bases: Record<string, { ops: RigPlacedPart[]; eyeY: number }>;
  /** The eye frames. \`y\` is for art row 0: add two rig pixels for each row. */
  eyes: Record<string, RigPlacedPart>;
  /** The sleep Z. */
  z: string;
  /** The summary card of a return (slice 09). */
  card: string;
}

export interface RigArt {
  grid: number;
  baselineY: number;
  centreX: number;
  atlas: { width: number; height: number };
  parts: Record<string, RigPart>;
  states: Record<RigState, RigStateArt>;
  idle: RigIdleArt;
}

export const RIG_ART: RigArt = ${JSON.stringify({ grid: GRID, baselineY: BASELINE_Y, centreX: CENTRE_X, atlas: { width: atlas.width, height: atlas.height }, parts: sortedRects, states, idle }, null, 2)};
export const HOME_ART: RigArt = {
  ...RIG_ART,
  states: ${JSON.stringify(homeStates, null, 2)},
  idle: ${JSON.stringify(homeIdle, null, 2)}
};
`;
writeFileSync(join(WEB, "parts.ts"), ts);
console.log(`atlas ${atlas.width}x${atlas.height}, ${names.length} parts -> ${join(WEB, "atlas.png")}`);
