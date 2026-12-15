import { readFileSync } from "node:fs";
import vm from "node:vm";

// Run Workspace B's actual transform. It recognizes the seated pose by object identity.
const board = readFileSync(new URL("../../../docs/ideas/2026-12-14-home-workspace/workspace.html", import.meta.url), "utf8");
const source = board.slice(board.indexOf("function fuller(frame)"), board.indexOf("function initFinish()"));
const makeFuller = vm.runInNewContext(`(soot, SOOT32) => { ${source}; return fuller; }`) as
  (draw: (shape: object) => string[], frames: { sit: Frame | null }) => (frame: Frame) => Frame;
interface Frame { g: string[]; eye: string }

export function fullerReference(frame: Frame, seated: boolean, draw: (shape: object) => string[]) {
  return makeFuller(draw, { sit: seated ? frame : null })(frame).g;
}
