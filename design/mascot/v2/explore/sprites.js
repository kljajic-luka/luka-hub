// Companion v2 character exploration (ADR 0048, slices E5/E6).
// Every sprite is a 16 x 16 grid of art pixels, shown at whole-number scales only
// (16 pt = x1, 32 pt = x2, 64 pt = x4).
//
// Grid letters: . empty · b body · s body shade · l body light · E eye (colour set by
// the frame: lilac, amber or dim) · W white ring · K socket · A amber pixel
/* eslint-disable */
const pad = (rows) => {
  const out = rows.map((r) => r.padEnd(16, ".").slice(0, 16));
  while (out.length < 16) out.unshift("................");
  return out;
};
const put = (grid, x, y, rows) => {
  const g = grid.map((r) => r.split(""));
  rows.forEach((row, j) =>
    row.split("").forEach((c, i) => {
      if (c !== " " && g[y + j] && x + i >= 0 && x + i < 16) g[y + j][x + i] = c;
    })
  );
  return g.map((r) => r.join(""));
};
const up = (grid, n = 1) => [...grid.slice(n), ...Array(n).fill("................")];
const flip = (grid) => grid.map((r) => r.split("").reverse().join(""));

// ───────────────────────── A · Soot (front, two big eyes, tufts, mitten hands)
const A_STAND = pad([
  "......b..b......",
  "....lbbbbbbb....",
  "...lbbbbbbbbb...",
  "..lbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  ".bbbbbbbbbbbbbb.",
  ".bbsbbbbbbbbsbb.",
  "...bbbbbbbbbb...",
  "...ssssssssss...",
  "....ssssssss...."
]);
const A_NOHAND_R = put(A_STAND, 12, 11, ["bb..", "s..."]);
const A_SIT = pad([
  "......b..b......",
  "....lbbbbbbb....",
  "..llbbbbbbbbbb..",
  ".lbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  "bbbsbbbbbbbbsbbb",
  "bbsbbbbbbbbbbsbb",
  "..ssssssssssss..",
  "...ssssssssss..."
]);
const A_SLUMP = pad([
  "....lbbbbbbb....",
  "..blbbbbbbbbbb..",
  ".blbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  "bbsbbbbbbbbbbsbb",
  "bbsbbbbbbbbbbsbb",
  "..ssssssssssss..",
  "...ssssssssss..."
]);
const EYE3 = ["EEW", "EEE", "EEE"];
const eyes2 = (g, x1, x2, y, rows) => put(put(g, x1, y, rows), x2, y, rows);
const A = {
  key: "A",
  name: "Soot",
  line: "Today's buddy, redrawn chunky: a round soot ball with two tufts, two big eyes and mitten hands.",
  frames: {
    idle: { g: eyes2(A_STAND, 4, 9, 7, EYE3), eye: "lilac" },
    blink: { g: eyes2(A_STAND, 4, 9, 9, ["EEE"]), eye: "lilac" },
    work1: { g: eyes2(A_STAND, 5, 10, 8, EYE3), eye: "lilac" },
    work2: { g: put(eyes2(A_STAND, 5, 10, 8, EYE3), 0, 10, ["bb", "..b"]), eye: "lilac" },
    sit: { g: eyes2(A_SIT, 4, 9, 10, ["EEE", "EEE"]), eye: "lilac" },
    needs: { g: put(eyes2(A_NOHAND_R, 4, 9, 6, EYE3), 14, 7, ["bb", "bb"]), eye: "amber" },
    needs2: { g: put(eyes2(A_NOHAND_R, 4, 9, 6, EYE3), 14, 6, ["bb", "bb", "b "]), eye: "amber" },
    done: { g: up(eyes2(A_STAND, 4, 9, 8, [" E ", "E E"]), 1), eye: "lilac" },
    failed: { g: eyes2(A_SLUMP, 4, 9, 11, ["EEE"]), eye: "dim" }
  }
};

// ───────────────────────── B · Peeker (side view while it works, turns to face you)
const B_STAND = pad([
  "...bb...........",
  "...bbbbbbbbb....",
  "..lbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbbb.",
  "..bbbbbbbbbbbbb.",
  "..bbbbbbbbbbbb..",
  "bbbbbbbbbbbbbb..",
  ".bsbbbbbbbbbs...",
  "...sssssssss....",
  "...ss....ss.....",
  "...ss....ss....."
]);
const B_STEP = put(B_STAND, 0, 14, ["....ss..ss......", ".....ss.ss......"]);
const B_FRONT = pad([
  "...bb......bb...",
  "...bbbbbbbbbb...",
  "..lbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..sbbbbbbbbbbs..",
  "...ssssssssss...",
  "...ss......ss...",
  "...ss......ss..."
]);
const B_SIT = pad([
  "...bb...........",
  "...bbbbbbbbb....",
  "..lbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbbb.",
  "..bbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbb..",
  "bbbbbbbbbbbbbb..",
  "bbsbbbbbbbbbbs..",
  ".sssssssssssss.."
]);
const B_SLUMP = pad([
  "...bbbbbbbbb....",
  ".bblbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbbb.",
  "..bbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbb..",
  "bbbbbbbbbbbbbb..",
  "bbsbbbbbbbbbbs..",
  ".sssssssssssss.."
]);
const EYE23 = ["EW", "EE", "EE"];
const B = {
  key: "B",
  name: "Peeker",
  line: "Seen from the side while it works: one eye, an ear, a tail, two feet. It turns to face you when it needs you.",
  frames: {
    idle: { g: put(B_STAND, 9, 6, EYE23), eye: "lilac" },
    blink: { g: put(B_STAND, 9, 8, ["EE"]), eye: "lilac" },
    work1: { g: put(B_STAND, 10, 7, EYE23), eye: "lilac" },
    work2: { g: put(B_STEP, 10, 7, EYE23), eye: "lilac" },
    sit: { g: put(B_SIT, 9, 10, ["EE", "EE"]), eye: "lilac" },
    needs: { g: eyes2(B_FRONT, 4, 10, 6, EYE23), eye: "amber" },
    needs2: { g: up(eyes2(B_FRONT, 4, 10, 6, EYE23), 1), eye: "amber" },
    done: { g: up(put(B_STAND, 8, 7, [" EE ", "E  E"]), 1), eye: "lilac" },
    failed: { g: put(B_SLUMP, 9, 12, ["EE"]), eye: "dim" }
  }
};

// ───────────────────────── C · Iris (front, one big eye whose pupil does the acting)
const C_STAND = pad([
  "....lbbbbbbb....",
  "...lbbbbbbbbb...",
  "..lbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..sbbbbbbbbbbs..",
  "...ssssssssss...",
  "...ss......ss...",
  "...ss......ss..."
]);
const C_STEP = put(C_STAND, 0, 14, ["....ss....ss....", ".....ss....ss..."]);
const C_SIT = pad([
  "....lbbbbbbb....",
  "...lbbbbbbbbb...",
  "..lbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  ".sbbbbbbbbbbbbs.",
  "..ssssssssssss.."
]);
const C_SLUMP = pad([
  "....lbbbbbbb....",
  "..llbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  "..bbbbbbbbbbbb..",
  ".bbbbbbbbbbbbbb.",
  ".bbbbbbbbbbbbbb.",
  ".sbbbbbbbbbbbbs.",
  "..ssssssssssss.."
]);
const BALL = (px, py) => {
  const r = ["EEEE", "EEEE", "EEEE", "EEEE"].map((s) => s.split(""));
  for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) r[py + j][px + i] = "K";
  return r.map((s) => s.join(""));
};
const C = {
  key: "C",
  name: "Iris",
  line: "One big eye. The pupil does the acting: it follows the work, looks up at you, closes to a line. Closest to today's ring-and-dot icon.",
  frames: {
    idle: { g: put(C_STAND, 6, 6, BALL(1, 1)), eye: "lilac" },
    blink: { g: put(C_STAND, 6, 8, ["EEEE"]), eye: "lilac" },
    work1: { g: put(C_STAND, 6, 6, BALL(2, 2)), eye: "lilac" },
    work2: { g: put(C_STEP, 6, 6, BALL(2, 2)), eye: "lilac" },
    sit: { g: put(C_SIT, 6, 9, ["EEEE", "EKKE"]), eye: "lilac" },
    needs: { g: put(put(C_STAND, 6, 5, BALL(1, 0)), 14, 7, ["bb", "bb"]), eye: "amber" },
    needs2: { g: put(put(C_STAND, 6, 5, BALL(1, 0)), 14, 6, ["bb", "bb", "b "]), eye: "amber" },
    done: { g: up(put(C_STAND, 6, 7, [" EE ", "E  E"]), 1), eye: "lilac" },
    failed: { g: put(C_SLUMP, 6, 11, ["EEEE"]), eye: "dim" }
  }
};

const DIRECTIONS = [A, B, C];

// Craft tokens (docs/research/2026-12-11-ux-premium-craft, section 4.1), dark theme hexes.
const TOKENS = {
  canvas: "#131316", sidebar: "#0d0d10", raised: "#1b1b1f", hover: "#222227", selected: "#292a2e",
  textPrimary: "#ebebee", textSecondary: "#b5b5bb", textTertiary: "#97979e", textDisabled: "#68686f",
  accent: "#6764c7", accentText: "#b3b1fc", attention: "#fdbe45", attentionTint: "#342b1d",
  lightCanvas: "#fbfcfd", lightRaised: "#ffffff", lightText: "#1a1a1e"
};
// Body colourways. Ink = UI greys two steps above `surface-selected`; Lilac = the icon's head colour.
const WAYS = {
  ink: { b: "#4b4b54", s: "#383840", l: "#62626c", W: "#ffffff", K: "#131316", A: TOKENS.attention, eyes: { lilac: "#b3b1fc", amber: TOKENS.attention, dim: "#97979e" } },
  lilac: { b: "#dcd9fb", s: "#b3b1fc", l: "#f4f3ff", W: "#6764c7", K: "#f4f3ff", A: TOKENS.attention, eyes: { lilac: "#2a2850", amber: "#b26a00", dim: "#8a88b0" } },
  // Icon preview: white-lilac head on the iris field, amber eye.
  icon: { b: "#eeecff", s: "#cfccf7", l: "#ffffff", W: "#ffe7a8", K: "#2a2850", A: TOKENS.attention, eyes: { lilac: TOKENS.attention, amber: TOKENS.attention, dim: TOKENS.attention } }
};

function drawSprite(ctx, frame, way, x, y, scale, eyeOverride) {
  const w = WAYS[way];
  frame.g.forEach((row, j) =>
    row.split("").forEach((c, i) => {
      if (c === ".") return;
      ctx.fillStyle = c === "E" ? w.eyes[eyeOverride || frame.eye] : w[c];
      ctx.fillRect(x + i * scale, y + j * scale, scale, scale);
    })
  );
}
if (typeof module !== "undefined") module.exports = { DIRECTIONS, TOKENS, WAYS };
