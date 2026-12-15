// craft-allow-file hex: companion pixel-art palette (identity art, ADR 0048 decision 7).
import type { SidebarRowState } from "./sidebarGroups.ts";

/**
 * Mini Soot (ADR 0066 decision 3, Board 1 Sidebar B): one still 16 px pose per thread state,
 * drawn on the 16 grid of `design/mascot/v2/explore/sprites.js`. Idle has no pose: the slot
 * stays empty. Amber eyes belong to Needs you alone.
 *
 * Grid letters: `.` empty, `b` body, `s` shade, `l` light, `E` eye, `W` eye glint.
 */
export type MiniSootState = Exclude<SidebarRowState, "idle">;
type EyeTone = "lilac" | "amber" | "dim";

const SIZE = 16;
const EMPTY = ".".repeat(SIZE);

const pad = (rows: string[]): string[] => {
  const out = rows.map((r) => r.padEnd(SIZE, ".").slice(0, SIZE));
  while (out.length < SIZE) out.unshift(EMPTY);
  return out;
};
const put = (grid: string[], x: number, y: number, rows: string[]): string[] => {
  const g = grid.map((r) => r.split(""));
  rows.forEach((row, j) =>
    row.split("").forEach((c, i) => {
      if (c !== " " && g[y + j] && x + i >= 0 && x + i < SIZE) g[y + j]![x + i] = c;
    })
  );
  return g.map((r) => r.join(""));
};
const up = (grid: string[], n = 1): string[] => [...grid.slice(n), ...Array<string>(n).fill(EMPTY)];
const eyes = (grid: string[], x1: number, x2: number, y: number, rows: string[]): string[] => put(put(grid, x1, y, rows), x2, y, rows);

const STAND = pad([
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
const NO_RIGHT_HAND = put(STAND, 12, 11, ["bb..", "s..."]);
const SLUMP = pad([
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
const EYE = ["EEW", "EEE", "EEE"];

export const MINI_SOOT: Record<MiniSootState, { grid: string[]; eye: EyeTone }> = {
  // Eyes down and to the side: looking at the work.
  working: { grid: eyes(STAND, 5, 10, 8, EYE), eye: "lilac" },
  // Eyes up, one hand raised.
  "needs-you": { grid: put(eyes(NO_RIGHT_HAND, 4, 9, 6, EYE), 14, 7, ["bb", "bb"]), eye: "amber" },
  // Happy eyes, one pixel off the ground.
  "done-unreviewed": { grid: up(eyes(STAND, 4, 9, 8, [" E ", "E E"]), 1), eye: "lilac" },
  // Slumped, eyes shut and dim.
  error: { grid: eyes(SLUMP, 4, 9, 11, ["EEE"]), eye: "dim" }
};

const INK: Record<string, string> = { b: "#4b4b54", s: "#383840", l: "#62626c", W: "#ffffff" };
const EYES: Record<EyeTone, string> = { lilac: "#b3b1fc", amber: "#fdbe45", dim: "#97979e" };

/** One SVG path per colour, each pixel run a 1 px tall rectangle on whole pixels. */
export function miniSootPaths(state: MiniSootState, home = false): Array<{ fill: string; d: string }> {
  const { grid, eye } = MINI_SOOT[state];
  const eyeFill = home && eye === "amber" ? "#ffae85" : EYES[eye];
  const byFill = new Map<string, string>();
  grid.forEach((row, y) => {
    let x = 0;
    while (x < SIZE) {
      const c = row[x]!;
      let end = x + 1;
      while (end < SIZE && row[end] === c) end += 1;
      if (c !== ".") {
        const fill = c === "E" ? eyeFill : INK[c]!;
        byFill.set(fill, `${byFill.get(fill) ?? ""}M${x} ${y}h${end - x}v1h-${end - x}z`);
      }
      x = end;
    }
  });
  return [...byFill].map(([fill, d]) => ({ fill, d }));
}
