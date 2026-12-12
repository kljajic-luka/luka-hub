/* global console, performance, TextEncoder */
// Measure the actual slice 2 implementation using the slice 1 linked checkout.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { Reviews } from "../../../apps/server/dist/uncommitted.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "changes-timing-"));
const store = new Reviews();
const quantiles = samples => {
  const cold = samples[0];
  const warm = samples.slice(1).sort((a, b) => a - b);
  return [cold, warm[14], warm[28]].map(n => +n.toFixed(2));
};
try {
  const cwd = execFileSync("python3", ["-B", "-c", `
from benchmark import seed, content, Path
import sys
root = Path(sys.argv[1])
cwd = seed(root)
for i in range(25):
    (cwd / 'measure' / str(i)).write_bytes(content(i, 1, 40960))
for i in range(31):
    (root / str(i)).write_bytes(content(0, i+2, 40960))
print(cwd)`, root], { cwd: import.meta.dirname, encoding: "utf8" }).trim();
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd, encoding: "utf8" }).trim();
  const s = { cwd, root: path.join(root, "repo"), branch, workspaceId: "qa", threadId: "measure" };
  const captures = [], bodies = [];
  let bytes;
  for (let i = 0; i < 31; i++) {
    fs.copyFileSync(path.join(root, String(i)), path.join(cwd, "measure/0"));
    const start = performance.now();
    const summary = await store.summary(s);
    bytes = new TextEncoder().encode(JSON.stringify(summary)).length;
    captures.push(performance.now() - start);
    assert.equal(summary.changedCount, 25);
    assert.equal(summary.totalAdditions, 12800);
    assert.equal(summary.totalDeletions, 12800);
    const then = performance.now();
    const body = await store.body(s, summary.id, summary.files[0].bodyKey);
    bodies.push(performance.now() - then);
    assert.equal(body.diff.match(/^\+(?!\+\+)/gm).length, 512);
  }
  console.log(JSON.stringify({ captureMs: quantiles(captures), bodyMs: quantiles(bodies), bytes }));
} finally {
  await store.collect(Infinity);
  fs.rmSync(root, { recursive: true, force: true });
}
