// craft-allow-file hex: pixel-art palette of Soot's work props (identity art, ADR 0048 decision 7, ADR 0078).
// Soot's work scenes, on a canvas of CSS pixels 74 high. Soot himself is the shipped v2 atlas; only
// the props are drawn here. Every function is a pure picture of one moment: the player owns time.
import { type CiState } from "@luka-ai-hub/core/ciEvidence";
import { ciPosition } from "../../utils/sootScene.ts";
import { RIG_ART } from "../rig/parts.ts";
import type { RigState } from "../rig/motion.ts";
import { type SceneFrame, sceneMs } from "./player.ts";

export const SCENE_HEIGHT = 74;

/** Hub tokens, read from the page when a movement starts. */
export interface SceneTint {
  accent: string;
  quiet: string;
  line: string;
  good: string;
  bad: string;
  page: string;
}

const INK = { light: "#35353f", mid: "#686874", top: "#868699" };
const FLOOR = 59;

class Pen {
  constructor(readonly g: CanvasRenderingContext2D, readonly atlas: CanvasImageSource, readonly tint: SceneTint) {}

  box(x: number, y: number, w: number, h: number, color: string): void {
    this.g.fillStyle = color;
    this.g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }
  line(x: number, y: number, toX: number, toY: number, color: string, width = 2): void {
    const { g } = this;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(toX, toY);
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
  }
  ring(x: number, y: number, r: number, color: string): void {
    const { g } = this;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.stroke();
  }
  /** A filled shape from x, y pairs. */
  shape(color: string, ...points: number[]): void {
    const { g } = this;
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0; i < points.length; i += 2) g.lineTo(points[i]!, points[i + 1]!);
    g.closePath();
    g.fill();
  }
  shadow(x: number, width = 40): void {
    this.box(x - width / 2, FLOOR, width, 2, this.tint.line);
  }
  /** An atlas part at its own place on the 64 grid. */
  part(key: string | null, x: number, y: number, size = 1): void {
    const a = key ? RIG_ART.parts[key] : undefined;
    if (a) this.g.drawImage(this.atlas, a.sx, a.sy, a.w, a.h, Math.round(x + a.x * size), Math.round(y + a.y * size), a.w * size, a.h * size);
  }
  /** Soot in one of the rig's own poses, feet at `y`. `raise` lowers the hand he is lifting. */
  soot(x: number, y: number, state: RigState, size = 1, raise = 0): void {
    const art = RIG_ART.states[state];
    const left = x - RIG_ART.centreX * size;
    const top = y - 54 * size;
    this.part(art.body, left, top, size);
    this.part(art.eyes.open, left, top, size);
    this.part(art.handL, left, top, size);
    this.part(art.handR, left, top + raise, size);
  }
  /** His body alone, leaning and squashed, for the scenes where the paws hold something. */
  actor(x: number, y: number, pose: { lean: number; stretch: number; gaze: number; lift: number; eyes: string }): void {
    const { g } = this;
    g.save();
    g.translate(x, y);
    g.rotate(pose.lean);
    g.scale(0.89 / pose.stretch, 0.92 * pose.stretch);
    this.part("body_core", -32, -54);
    this.part(pose.eyes, -32 + pose.gaze, -54 + pose.lift);
    g.restore();
  }
  paw(x: number, y: number): void {
    this.box(x - 6, y - 3, 12, 7, INK.light);
    this.box(x - 4, y - 5, 8, 12, INK.light);
    this.box(x - 5, y - 3, 10, 6, INK.mid);
    this.box(x - 3, y - 4, 6, 8, INK.mid);
    this.box(x - 3, y - 4, 5, 2, INK.top);
  }
}

/** The book faces Soot: we see both covers and the spine, and the page turns behind them. */
function read(pen: Pen, x: number, t: number): void {
  pen.shadow(x, 58);
  pen.soot(x, 51, "searching");
  const leaf = (color: string, ...points: number[]) => pen.shape(color, ...points.map((v, i) => Math.round(i % 2 ? v : x + v)));
  for (const d of [-1, 1]) {
    leaf("#bdbad7", 0, 44, d * 9, 40, d * 22, 39, d * 22, 59, 0, 65);
    leaf("#f1eddf", 0, 44, d * 8, 39, d * 21, 37, d * 21, 58, 0, 64);
  }
  // From his right, which is our left, to his left.
  const turn = Math.PI * Math.min(1, Math.max(0, (t * 8 - 4) / 11));
  const curl = Math.sin(turn);
  const edge = -21 * Math.cos(turn);
  leaf("#f7f4e9", 0, 44, edge * 0.5 - 4 * curl, 40 - 8 * curl, edge, 37 - 14 * curl, edge, 57 - 14 * curl, 0, 64);
  leaf("#d6cfe8", 0, 44, edge * 0.5 - 4 * curl, 40 - 8 * curl, edge, 37 - 14 * curl, edge * 0.5 - 3 * curl, 42 - 8 * curl);
  for (const d of [-1, 1]) {
    leaf(d === 1 ? "#8178cf" : "#7067bb", 0, 46, d * 24, 40, d * 24, 61, 0, 67);
    pen.line(x + d * 4, 46, x + d * 21, 42, "#b2aaff", 1);
    pen.box(x + d * 24 - 4, 47, 8, 9, "#42424c");
    pen.box(x + d * 24 - 3, 47, 6, 6, "#696974");
  }
  pen.box(x - 2, 45, 4, 22, "#564fa0");
}

/** The screen faces Soot; hinge and back lid face us. Two bursts of typing with a glance between. */
function edit(pen: Pen, x: number, t: number): void {
  const typing = t < 1.28 || (t > 2.11 && t < 3.11);
  const beat = typing ? Math.sin(t * 23) : 0;
  const looks = t > 1.28 && t < 2.11;
  pen.shadow(x - 7, 98);
  pen.actor(x - 22, 53, {
    lean: (looks ? -0.055 : 0.055) + 0.018 * beat, stretch: 1 + 0.022 * beat, gaze: 4, lift: looks ? -4 : -2,
    eyes: t > 3.16 && t < 3.28 ? "eyes_typing_line" : "eyes_typing"
  });
  const shape = (color: string, ...points: number[]) => pen.shape(color, ...points.map((v, i) => (i % 2 ? v : Math.round(x) + v)));
  shape("#77768d", -32, 54, 3, 47, 30, 55, -5, 66, -32, 58);
  shape("#aaaabb", -32, 54, 4, 46, 32, 54, -6, 63);
  for (let row = 0; row < 3; row++) for (let key = 0; key < 5; key++) pen.box(x - 28 + row * 5 + key * 5, 53 + row * 2 - key, 4, 2, "#373748");
  pen.paw(x - 26, 50 + beat * 3);
  pen.paw(x - 9, 48 - beat * 3);
  shape("#45455b", -7, 64, 0, 35, 42, 27, 34, 56);
  shape("#c5c4d8", -5, 62, 2, 34, 43, 27, 36, 55);
  shape("#84849c", -5, 63, 2, 36, 43, 29, 36, 56);
  shape("#73738e", -5, 63, 43, 29, 36, 56);
  shape("#545469", -6, 63, 36, 55, 36, 58, -6, 66);
  pen.line(x - 1, 63, x + 30, 57, "#333445");
  pen.box(x - 25, 57, 4, 2, "#424258");
  pen.box(x - 19, 59, 4, 2, "#424258");
  pen.box(x + 15, 44, 3, 5, "#ebe9ff");
  pen.box(x + 21, 43, 3, 5, "#ebe9ff");
  if (typing) {
    pen.box(x - 14, 35 + beat, 2, 4, "#b2aaff");
    pen.box(x - 9, 32 - beat, 2, 4, "#b2aaff");
  }
}

/** Time, body centre, lean, stretch, grip x and y, shaft angle: a failed lift, the strain, the hit. */
const HAMMER: ReadonlyArray<readonly [number, number, number, number, number, number, number]> = [
  [0, -36, 0.12, 0.93, -10, 40, 0.1],
  [0.27, -38, 0.08, 0.85, -11, 41, 0.07],
  [0.66, -46, -0.14, 1.04, -16, 38, -0.51],
  [0.87, -40, 0.07, 0.91, -11, 42, -0.15],
  [1.06, -42, 0.04, 0.84, -12, 42, -0.18],
  [1.51, -50, -0.18, 1.1, -23, 43, -1.22],
  [1.85, -51, -0.27, 1.08, -29, 45, -1.77],
  [2.1, -50, -0.22, 1.06, -27, 44, -1.65],
  [2.24, -46, -0.12, 1.12, -25, 43, -1.8],
  [2.36, -39, 0.11, 1.08, -14, 39, -1.15],
  [2.46, -29, 0.32, 0.79, -10, 40, 0.1],
  [2.52, -26, 0.37, 0.72, -10, 42, 0.1],
  [2.66, -34, 0.09, 1.01, -11, 37, -0.32],
  [2.8, -31, 0.2, 0.87, -10, 40, 0.1],
  [2.98, -38, -0.02, 1.02, -10, 38, -0.02],
  [3.17, -35, 0.15, 0.91, -10, 40, 0.1],
  [3.45, -36, 0.12, 0.93, -10, 40, 0.1]
];
const HIT = 2.46;
const SWING_ROW = 10;

function build(pen: Pen, middle: number, t: number): void {
  const { g, tint } = pen;
  const x = Math.round(middle);
  const row = Math.max(1, HAMMER.findIndex((pose) => pose[0] > t));
  const [a, b] = [HAMMER[row - 1]!, HAMMER[row]!];
  let r = (t - a[0]) / (b[0] - a[0]);
  // The swing speeds up into the anvil and the squash is straight; everything else eases.
  if (row === SWING_ROW) r *= r;
  else if (row !== SWING_ROW + 1) r = r * r * (3 - 2 * r);
  const at = (i: number) => a[i]! + (b[i]! - a[i]!) * r;
  const shake = t > 1.5 && t < 2.15 ? Math.sin(t * 57) : 0;
  const since = t - HIT;
  const dent = since >= 0 && since < 0.28 ? 3 * Math.sin(since * 36) * Math.exp(-since * 10) : 0;
  const [body, lean, stretch] = [at(1), at(2), at(3)];
  const [gripX, gripY, angle] = [at(4) + shake, at(5), at(6) + shake * 0.036];

  pen.shadow(x - 10, 132);
  pen.box(x + 9, 55 + dent, 39, 7, "#545564");
  pen.box(x + 8, 54 + dent, 41, 3, tint.accent);
  const strains = (t > 0.42 && t < 0.85) || (t > 1.12 && t < 1.94) || (since >= 0 && since < 0.23);
  pen.actor(x + body + shake - 5, 57, {
    lean, stretch, gaze: -1, lift: angle < -1 ? -5 : -6,
    eyes: strains ? "eyes_terminal_line" : since > 0.23 && since < 0.58 ? "eyes_terminal_half" : "eyes_terminal"
  });
  if (t > 1.24 && t < 2.12) {
    const drop = (t - 1.24) * 16;
    pen.box(x + body - 19, 18 + drop, 3, 5, "#8dd5ed");
    pen.box(x + body - 20, 21 + drop, 5, 3, "#8dd5ed");
  }
  if (since >= 0 && since < 0.32) {
    const q = since / 0.32;
    g.globalAlpha = 1 - q;
    for (const d of [-1, 1]) {
      pen.line(x + 26 + d * (11 + 18 * q), 49 - 10 * q, x + 26 + d * (17 + 18 * q), 45 - 10 * q, tint.accent);
      pen.box(x + 26 + d * (13 + 25 * q), 50 - 8 * Math.sin(q * 3), 3, 3, tint.quiet);
    }
    g.globalAlpha = 1;
  }
  if (t > 2.34 && t < HIT) {
    g.strokeStyle = tint.accent;
    g.globalAlpha = 0.6;
    g.beginPath();
    g.arc(x + gripX, gripY, 42, angle - 0.78, angle - 0.14);
    g.stroke();
    g.globalAlpha = 1;
  }
  g.save();
  g.translate(x + gripX, gripY);
  g.rotate(angle);
  pen.box(-11, -3, 48, 7, "#855944");
  pen.box(-11, -3, 47, 4, "#e6aa75");
  pen.box(-12, -4, 4, 9, "#b17a59");
  pen.box(27, -11, 15, 23, "#59576d");
  pen.box(28, -9, 13, 17, "#89869e");
  pen.box(29, -9, 4, 16, "#b3aec9");
  pen.box(25, -12, 19, 5, "#aba3ec");
  pen.box(25, 7, 19, 5, "#afa8ee");
  pen.box(25, 7, 19, 2, "#d8d3ff");
  pen.paw(-5, 1);
  pen.paw(7, 1);
  g.restore();
}

/** One sprint from end to end for a burst of output, then he catches his breath where he stopped. */
function terminal(pen: Pen, width: number, t: number, laps: number): void {
  const { g, tint } = pen;
  const way = laps % 2 === 0 && laps > 0 ? -1 : 1;
  // Shown without a sprint yet: he is at the start.
  const done = laps ? Math.min(1, t / 1.05) : 0;
  const speed = Math.sin(done * Math.PI);
  const x = 34 + (width - 68) * (0.5 - 0.5 * way * Math.cos(done * Math.PI));
  const breath = laps && t > 1.05 ? Math.sin(Math.min(1, (t - 1.05) * 2) * Math.PI) : 0;
  pen.box(16, 55, width - 32, 2, tint.line);
  pen.shadow(x, 32);
  g.save();
  g.translate(x, 54);
  g.scale(way * 0.78, 0.78);
  const step = Math.sin(t * 30) * speed;
  pen.actor(0, -Math.abs(step) * 7, { lean: 0.28 * speed, stretch: 1 - 0.11 * breath, gaze: 2, lift: 0, eyes: breath > 0.5 ? "eyes_terminal_half" : "eyes_terminal" });
  pen.paw(-21 + step * 9, -9 - 4 * speed + step * 5);
  pen.paw(21 - step * 9, -9 - 3 * speed - step * 5);
  // The trail ends where the canvas does.
  const room = (way > 0 ? x : width - x) / 0.78 - 1;
  if (speed > 0.08) for (let i = 0; i < 3; i++) {
    const near = 31 + i * 3;
    const length = Math.min(22 * speed, room - near);
    if (length > 2) pen.box(-near - length, -30 + i * 8, length, 2, i ? tint.quiet : tint.accent);
  }
  g.restore();
}

function cucumber(pen: Pen, x: number, y: number, turn: number): void {
  const { g } = pen;
  g.save();
  g.translate(x, y);
  g.rotate(turn);
  for (const [r, color] of [[10, "#356c48"], [8.4, "#99cc70"], [6.5, "#d7ef99"]] as const) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();
  }
  for (let seed = 0; seed < 3; seed++) {
    g.rotate((Math.PI * 2) / 3);
    pen.box(-1, 2, 2, 3, "#85b75b");
  }
  g.restore();
}

/** The spa lounger: towel, cucumber slices, slow breath. News lifts one slice for a moment. */
function background(pen: Pen, middle: number, t: number, update: boolean): void {
  const { g, tint } = pen;
  const breath = (1 - Math.cos(t * 1.54)) / 2;
  const lift = breath * 1.6 - (update ? 0 : Math.exp(-3 * t) * Math.cos(7 * t) * 3);
  const peek = update && t < 2 ? Math.min(1, t * 5, (2 - t) * 3) : 0;
  const [teak, gold, mint, foam] = ["#b88159", "#dcab79", "#a1cdc3", "#e5f2e8"];
  g.save();
  g.translate(Math.round(middle), 0);
  pen.box(-76, 66, 150, 2, tint.line);
  for (const leg of [-47, 32]) {
    pen.line(leg, 54, leg - 7, 66, teak, 5);
    pen.line(leg + 1, 54, leg + 12, 66, teak, 4);
  }
  pen.shape(teak, -74, 21, -68, 17, -20, 48, 19, 46, 62, 36, 66, 42, 21, 56, -22, 58);
  pen.shape(gold, -73, 19, -68, 15, -21, 45, 16, 44, 64, 34, 66, 39, 18, 51, -22, 54);
  pen.shape("#6c9c94", -70, 14, -62, 9, -17, 40, 22, 38, 59, 29, 63, 35, 19, 47, -21, 50);
  pen.shape(mint, -68, 12, -61, 7, -17, 37, 22, 36, 59, 27, 60, 31, 18, 43, -20, 46);
  pen.line(-64, 9, -22, 38, foam);
  pen.line(22, 36, 57, 28, foam);
  pen.shape(foam, -66, 17, -56, 9, -37, 21, -45, 32);
  g.save();
  g.translate(-30 + peek * 3, 27 - lift);
  g.rotate(-0.48 + 0.22 * peek);
  pen.paw(-23, -5);
  pen.part("body_core", -32, -31, 0.96);
  if (peek > 0.35) pen.part("eyes_idle", -32, -32, 0.96);
  pen.shape("#bed8d4", -26, -6, -25, -15, -18, -21, -8, -23, 11, -21, 21, -16, 24, -9, 22, -4, 3, -10, -13, -7);
  pen.shape("#f7f9f1", -26, -8, -24, -16, -16, -21, -7, -23, 8, -21, 18, -19, 23, -12, 23, -7, 4, -12, -13, -9);
  pen.shape("#cae2df", -20, -20, -10, -21, 9, -10, 2, -10);
  pen.shape("#ebf5f0", -9, -13, 12, -22, 18, -19, 0, -10);
  cucumber(pen, -12, 1, -t * 0.06);
  cucumber(pen, 10, 1 - 16 * peek, 0.5 + 0.12 * breath + peek);
  g.restore();
  pen.shape("#b9d8d5", -13, 40, 2, 25 - lift, 16, 26 - lift, 32, 31, 44, 29, 47, 42, 12, 50, -7, 50);
  pen.shape("#f3f7ed", -13, 38, 1, 24 - lift, 16, 24 - lift, 32, 30, 45, 28, 44, 35, 13, 41, -7, 44);
  pen.shape("#83b8ae", -7, 35, 1, 24 - lift, 6, 24 - lift, -3, 38);
  pen.box(52, 27, 8, 6, foam);
  pen.box(54, 25, 5, 3, foam);
  pen.line(-40, 42, 0, 46, gold, 5);
  pen.line(-4, 45, -7, 55, teak, 4);
  pen.paw(-14, 43 - lift * 0.5);
  g.restore();
}

function clock(pen: Pen, x: number): void {
  pen.ring(x, 36, 12, pen.tint.quiet);
  pen.line(x, 36, x, 28, pen.tint.quiet);
  pen.line(x, 36, x + 6, 39, pen.tint.quiet);
}

function checkpoint(pen: Pen, x: number, size: number, state: CiState): void {
  const { tint } = pen;
  const half = size / 2;
  const fill = state === "passed" ? tint.good : state === "failed" ? tint.bad : state === "running" ? tint.accent : tint.line;
  pen.box(x - half, 56 - half, size, size, fill);
  if (size < 9) return;
  const mark = size / 14;
  if (state === "passed") {
    pen.line(x - 5 * mark, 55, x - mark, 55 + 4 * mark, tint.page);
    pen.line(x - mark, 55 + 4 * mark, x + 6 * mark, 55 - 4 * mark, tint.page);
  } else if (state === "failed") {
    pen.box(x - 1, 51, 2, 6, tint.page);
    pen.box(x - 1, 59, 2, 2, tint.page);
  } else if (state === "skipped" || state === "cancelled" || state === "superseded") pen.box(x - 3, 55, 6, 2, tint.quiet);
}

/** The checks GitHub named, in its order. Soot sits at the first open one, or at the failed one. */
function ci(pen: Pen, width: number, frame: SceneFrame): void {
  const checks = frame.scene.ci?.checks ?? [];
  const state = frame.scene.ci?.state;
  if (!checks.length) {
    pen.shadow(width / 2 - 26);
    pen.soot(width / 2 - 26, 58, state === "failed" ? "dizzy" : "sitting");
    return clock(pen, width / 2 + 28);
  }
  const { tint } = pen;
  const gap = checks.length > 1 ? (width - 48) / (checks.length - 1) : 0;
  const place = (i: number) => (checks.length > 1 ? 24 + Math.min(i, checks.length - 1) * gap : width / 2);
  const here = ciPosition(checks);
  const before = frame.at === null || !frame.from?.ci ? here : ciPosition(frame.from.ci.checks);
  const u = frame.at === null ? 1 : Math.min(1, frame.at / (sceneMs(frame.scene) / 1000));
  pen.box(place(0), 55, place(checks.length - 1) - place(0), 2, tint.line);
  pen.box(place(0), 55, place(here) - place(0), 2, tint.good);
  const size = checks.length > 1 ? Math.max(4, Math.min(14, gap - 4)) : 14;
  checks.forEach((check, i) => checkpoint(pen, place(i), size, check.state));
  const x = place(before) + (place(here) - place(before)) * u * u * (3 - 2 * u);
  pen.soot(x, 49 - 7 * Math.sin(u * Math.PI), state === "failed" ? "dizzy" : "sitting", 0.75);
  if (here < checks.length && state !== "failed") pen.box(place(here) - 10, 66, 20, 2, tint.accent);
}

function success(pen: Pen, x: number, t: number): void {
  const { tint } = pen;
  const hop = t < 0.75 ? 7 * Math.sin((t / 0.75) * Math.PI) : 0;
  pen.shadow(x - 17);
  pen.soot(x - 17, 58 - hop, "celebrating");
  const flagY = 58 - hop * 1.6;
  pen.box(x + 12, flagY - 38, 2, 38, tint.quiet);
  for (let i = 0; i < 6; i++) {
    const wave = Math.round(2 * Math.sin(t * 8 * 0.33 + i) * Math.max(0, 1 - t / 1.25));
    pen.box(x + 14 + i * 4, flagY - 38 + wave, 4, 14 - i, tint.good);
  }
}

/** Draws one moment of a scene. The canvas is `width` by `SCENE_HEIGHT` CSS pixels. */
export function drawScene(g: CanvasRenderingContext2D, atlas: CanvasImageSource, tint: SceneTint, width: number, frame: SceneFrame): void {
  const { scene, laps } = frame;
  const pen = new Pen(g, atlas, tint);
  const x = width / 2;
  const t = frame.at ?? sceneMs(scene) / 1000;
  g.clearRect(0, 0, width, SCENE_HEIGHT);
  switch (scene.kind) {
    case "read": return read(pen, x, t);
    case "edit": return edit(pen, x, t);
    case "build": return build(pen, x, t);
    case "terminal": return terminal(pen, width, t, laps);
    case "background": return background(pen, x, t, Boolean(scene.update));
    case "ci": return ci(pen, width, frame);
    case "success": return success(pen, x, t);
    case "needs":
      pen.shadow(x);
      return pen.soot(x, 58, "waiting", 1, 14 * Math.pow(1 - Math.min(1, t / 0.5), 2));
    case "working":
      pen.shadow(x);
      return pen.soot(x, 58, "thinking");
    case "quiet":
      pen.shadow(x - 26);
      pen.soot(x - 26, 58, "sitting");
      return clock(pen, x + 28);
    case "lost":
      pen.shadow(x - 26);
      pen.soot(x - 26, 58, "sitting");
      pen.line(x + 12, 36, x + 24, 36, tint.quiet);
      pen.line(x + 33, 36, x + 45, 36, tint.quiet);
      return pen.line(x + 33, 24, x + 23, 48, tint.bad);
  }
}
