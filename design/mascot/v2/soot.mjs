// Soot, the Luka Hub companion (v2), on a 32 x 32 grid. Luka picked this character, the ink body,
// lilac eyes that turn amber only on Needs you, and the finer grid on 2026-12-11 (ADR 0048, E5/E6).
// Shown at 32 pt (x1) and 64 pt (x2); the 16 pt size uses the chunky 16-grid sprite in
// explore/sprites.js, so nothing is ever scaled by a fraction. The app icon is built from this head
// (design/icon/build.mjs).
// Letters: b body · s shade · l light · E eye · e eye shade · W glint
export const N = 32;
export function soot({ a = 12, b = 10.5, tufts = "up", hands = "low", eyes = "open", eyeDx = 0, eyeDy = 0, lift = 0, fuzz = true }) {
  const m = Array.from({ length: N }, () => Array(N).fill("."));
  const cy = 31.5 - b, cx = 16;
  const inside = (x, y) => {
    const dx = Math.abs(x + 0.5 - cx) / a, dy = (y + 0.5 - cy) / b;
    const n = dy > 0 ? 3.2 : 2.3;
    return Math.pow(dx, n) + Math.pow(Math.abs(dy), n) <= 1;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (inside(x, y)) m[y][x] = "b";
  const top = (x) => { for (let y = 0; y < N; y++) if (m[y][x] !== ".") return y; return N; };
  // Tufts: two short soot spikes, joined down to the body.
  const spike = (x, h) => { const t = top(x); for (let y = t - h; y < t; y++) if (y >= 0) m[y][x] = "b"; };
  if (tufts === "up") { spike(12, 3); spike(13, 1); spike(19, 3); spike(18, 1); spike(15, 1); }
  if (tufts === "droop") { spike(9, 1); spike(8, 1); spike(22, 1); spike(23, 1); }
  // Soot fuzz: a few single pixels just outside the outline.
  if (fuzz) for (const [x, y] of [[cx - a - 1, cy - 2], [cx + a, cy - 3], [cx - a, cy + 3], [cx + a - 1, cy + 4]]) {
    const xi = Math.round(x), yi = Math.round(y);
    if (m[yi] && m[yi][xi] === "." && (m[yi][xi + 1] === "b" || m[yi][xi - 1] === "b")) m[yi][xi] = "b";
  }
  // Shading.
  const g = m.map((r) => r.slice());
  const has = (x, y) => y >= 0 && y < N && x >= 0 && x < N && m[y][x] !== ".";
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (!has(x, y)) continue;
    if (!has(x, y + 1) || !has(x, y + 2) || (x > cx + 2 && y > cy && !has(x + 1, y))) g[y][x] = "s";
    else if (x < cx && y < cy && (!has(x - 1, y) || !has(x, y - 1)) && has(x + 1, y) && has(x, y + 1)) g[y][x] = "l";
  }
  const put = (x, y, rows) => rows.forEach((row, j) => row.split("").forEach((c, i) => { if (c !== " " && g[y + j] && x + i >= 0 && x + i < N) g[y + j][x + i] = c; }));
  // Mitten hands.
  const edge = (y, side) => { if (side < 0) { for (let x = 0; x < N; x++) if (has(x, y)) return x; } else { for (let x = N - 1; x >= 0; x--) if (has(x, y)) return x; } return cx; };
  const MIT = [" bb ", "bbbb", "bbbb", " ss "];
  const hand = (y, side) => { const e = edge(y + 1, side); put(side < 0 ? Math.max(0, e - 3) : Math.min(N - 4, e), y, MIT); if (side < 0) put(Math.max(0, e - 3) + 3, y + 1, ["s", "s"]); else put(Math.min(N - 4, e), y + 1, ["s", "s"]); };
  const base = Math.round(cy + b * 0.35);
  if (hands === "low") { hand(base, -1); hand(base, 1); }
  if (hands === "step") { hand(base - 1, -1); hand(base + 1, 1); }
  if (hands === "rest") { hand(27, -1); hand(27, 1); }
  if (hands === "wave1") { hand(base, -1); hand(Math.round(cy - b * 0.75), 1); }
  if (hands === "wave2") { hand(base, -1); hand(Math.round(cy - b * 0.75) - 2, 1); }
  if (hands === "cheer") { hand(Math.round(cy - b * 0.55), -1); hand(Math.round(cy - b * 0.55), 1); }
  // Eyes.
  const ey = Math.round(cy - 2.5) + eyeDy, lx = 8 + eyeDx, rx = 18 + eyeDx;
  const EYES = {
    open: [" EEEE ", "EEEEWW", "EEEEWW", "EEEEEE", "eEEEEE", " eeEE "],
    half: ["      ", "      ", "EEEEEE", "EEEEWE", "eEEEEE", " eeEE "],
    blink: ["      ", "      ", "      ", " EEEE ", "eeeeee", "      "],
    happy: ["      ", "  EE  ", " EEEE ", "EE  EE", "E    E", "      "],
    flat: ["      ", "      ", "      ", "EEEEEE", " eeee ", "      "],
    none: []
  };
  put(lx, ey, EYES[eyes]); put(rx, ey, EYES[eyes]);
  let rows = g.map((r) => r.join(""));
  if (lift) rows = [...rows.slice(lift), ...Array(lift).fill(".".repeat(N))];
  return rows;
}
export const SOOT32 = {
  idle: { g: soot({}), eye: "lilac" },
  blink: { g: soot({ eyes: "blink" }), eye: "lilac" },
  look: { g: soot({ eyeDx: -2 }), eye: "lilac" },
  work1: { g: soot({ eyeDx: 1, eyeDy: 1 }), eye: "lilac" },
  work2: { g: soot({ eyeDx: 1, eyeDy: 1, hands: "step", lift: 1 }), eye: "lilac" },
  sit: { g: soot({ a: 13.5, b: 8.5, eyes: "half", hands: "rest" }), eye: "lilac" },
  sitBlink: { g: soot({ a: 13.5, b: 8.5, eyes: "blink", hands: "rest" }), eye: "lilac" },
  needs: { g: soot({ eyeDy: -1, hands: "wave1" }), eye: "amber" },
  needs2: { g: soot({ eyeDy: -1, hands: "wave2" }), eye: "amber" },
  done: { g: soot({ eyes: "happy", hands: "cheer", lift: 2 }), eye: "lilac" },
  failed: { g: soot({ a: 14, b: 7.5, tufts: "droop", eyes: "flat", hands: "rest" }), eye: "dim" }
};
export const INK32 = { b: "#4b4b54", s: "#383840", l: "#62626c", W: "#ffffff",
  eyes: { lilac: ["#b3b1fc", "#8f8de6"], amber: ["#fdbe45", "#e09a1f"], dim: ["#97979e", "#77777e"] } };
export function drawSoot32(ctx, frame, x, y, scale) {
  frame.g.forEach((row, j) => row.split("").forEach((c, i) => {
    if (c === ".") return;
    const [E, e] = INK32.eyes[frame.eye];
    ctx.fillStyle = c === "E" ? E : c === "e" ? e : INK32[c];
    ctx.fillRect(x + i * scale, y + j * scale, scale, scale);
  }));
}

/** Body shapes the rig uses (arguments to soot()). */
export const RIG_BODIES = {
  core: {},
  sit: { a: 13.5, b: 8.5 },
  slump: { a: 14, b: 7.5, tufts: "droop" }
};
/**
 * The rig's rest pose per state: which body, where the hands rest, which eye art, the eye
 * colour and where the eyes look. build-rig.mjs cuts the parts from these; the web tests
 * rebuild each pose from the parts and compare.
 */
export const RIG_POSES = {
  idle: { body: "core", hands: "low", eyes: "open", eye: "lilac", blink: true },
  thinking: { body: "core", hands: "low", eyes: "open", eye: "lilac", eyeDy: -1, blink: true },
  typing: { body: "core", hands: "low", eyes: "open", eye: "lilac", eyeDy: 1, blink: true },
  terminal: { body: "core", hands: "low", eyes: "open", eye: "lilac", eyeDx: 1, blink: true },
  searching: { body: "core", hands: "step", eyes: "open", eye: "lilac", blink: true },
  waiting: { body: "core", hands: "wave1", eyes: "open", eye: "amber", eyeDy: -1, blink: true },
  celebrating: { body: "core", hands: "cheer", eyes: "happy", eye: "lilac" },
  dizzy: { body: "slump", hands: "rest", eyes: "flat", eye: "dim" },
  sitting: { body: "sit", hands: "rest", eyes: "half", eye: "lilac", sleepy: true }
};

