import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const base = dirname(fileURLToPath(import.meta.url));
const read = file => readFileSync(resolve(base, file), "utf8");
const m = JSON.parse(read("measurements.json"));
const files = readdirSync(resolve(base, "references")).sort();
assert.equal(m.choices.length, 31);
assert.equal(m.code, "B-1.hy.g.1.1.1.0.2.1.2.1.1.0.1.0.7e.0.1.0.1.1.1.0.1.1.1.0.78.0.0.0");
assert.equal(m.inter, true);
assert.equal(files.length, 52);
assert.deepEqual(Object.keys(m.frames).sort(), files);
const gallery = read("gallery.md");
for (const name of files) {
  const bytes = readFileSync(resolve(base, "references", name));
  const mac = name.endsWith("-mac.png");
  assert.match(name, /-(phone|mac)\.png$/);
  assert(files.includes(name.replace(/-(phone|mac)\.png$/, mac ? "-phone.png" : "-mac.png")));
  assert(gallery.includes("(references/" + name + ")"), name);
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(bytes.readUInt32BE(16), mac ? 1200 : 390);
  assert.equal(bytes.readUInt32BE(20), mac ? 740 : 844);
}
for (const [state, increment] of Object.entries({clean: 0, running: 1, needs: 3, failed: 2, morning: 2})) {
  for (const d of ["mac", "phone"]) {
    const f = m.frames[state + "-" + d + ".png"];
    assert.deepEqual(f.bar, d === "mac" ? [410,305,646,130] : [16,358,358,128]);
    assert.equal(f.controls, (d === "mac" ? 14 : 6) + increment);
  }
}
for (const line of read("SHA256SUMS").trim().split("\n")) {
  const [expected, file] = line.split("  ");
  assert.equal(createHash("sha256").update(readFileSync(resolve(base, file))).digest("hex"), expected, file);
}
for (const file of [...readdirSync(base).filter(x => x.endsWith(".md")), "sessions/README.md"]) {
  for (const [, href] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
    if (/^https?:/.test(href)) continue;
    const [path, anchor] = href.split("#");
    const target = resolve(base, dirname(file), path);
    assert(existsSync(target), file + " -> " + href);
    if (anchor) assert(readFileSync(target, "utf8").includes("## " + anchor + "\n"), href);
  }
}
for (const id of ["10a","10b","10c","10d","10e","10f","11","12a","12b","13","16","20"]) {
  assert(read("kickoffs.md").includes("Execute only Calm " + id + " ("));
  assert(read("sessions/README.md").includes("| " + id + " |"));
}
for (const [file, prefix, count] of [["proof.md","P",20],["routes.md","R",27]]) {
  for (let i = 1; i <= count; i++) assert(read(file).includes("| " + prefix + String(i).padStart(2,"0") + " |"));
}
process.stdout.write("Workspace B verified: 31 settings, 26 frame pairs, 27 routes, 20 cases, 12 kickoffs, hashes and local links.\n");
