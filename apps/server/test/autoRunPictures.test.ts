import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changedBox, cropBox, pickPictures, viewOrder, type ShotSet } from "../src/autoRun/pictures.js";
import { decodePng, encodePng, type Raster } from "../src/company/imageDiff.js";

/** Before and after on the job page (ADR 0065, slice 4): what changed, and only that. */

type Box = [x: number, y: number, w: number, h: number, shade: number];

function image(width: number, height: number, boxes: Box[] = []): Raster {
  const data = Buffer.alloc(width * height * 3, 20);
  for (const [x, y, w, h, shade] of boxes) for (let r = y; r < y + h; r += 1) data.fill(shade, (r * width + x) * 3, (r * width + x + w) * 3);
  return { width, height, channels: 3, data };
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function set(shots: { route: string; width: number; theme: string; image: Raster }[]): ShotSet {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pictures-"));
  dirs.push(dir);
  return {
    dir,
    shots: shots.map(({ image: raster, ...s }, i) => {
      fs.writeFileSync(path.join(dir, `${i}.png`), encodePng(raster));
      return { ...s, file: `${i}.png` };
    })
  };
}

describe("what changed", () => {
  it("finds the box of a change and nothing when the pictures are the same", () => {
    const before = image(390, 800);
    expect(changedBox([before], [image(390, 800)])).toBeNull();
    expect(changedBox([before], [image(390, 800, [[80, 400, 160, 40, 220]])])).toEqual({ x: 80, y: 400, w: 160, h: 40 });
  });

  it("a few pixels an eye cannot see are not a change, a whole patch in a slightly new shade is", () => {
    const before = [image(1440, 900), image(1440, 900)];
    // The edge of a pulsing dot, as two builds of the hub drew it on 2026-12-14: 4 pixels a cell, 30 of 765 apart.
    const edge: Box[] = [[24, 136, 4, 1, 30], [24, 144, 4, 1, 30], [24, 200, 4, 1, 30]];
    expect(changedBox(before, [image(1440, 900, edge), image(1440, 900, edge)])).toBeNull();
    const shade: Box = [80, 400, 160, 40, 30];
    expect(changedBox(before, [image(1440, 900, [shade]), image(1440, 900, [shade])])).toEqual({ x: 80, y: 400, w: 160, h: 40 });
  });

  it("a clock that moves by itself is not the change", () => {
    const clock = (shade: number): Box => [16, 16, 24, 16, shade];
    const change: Box = [80, 400, 160, 40, 220];
    const before = [image(390, 800, [clock(90)]), image(390, 800, [clock(120)])];
    expect(changedBox(before, [image(390, 800, [clock(200)]), image(390, 800, [clock(240)])])).toBeNull();
    expect(changedBox(before, [image(390, 800, [clock(200), change]), image(390, 800, [clock(240), change])])).toEqual({ x: 80, y: 400, w: 160, h: 40 });
  });

  it("crops in the frame's shape, with room around it, inside the screenshot", () => {
    const at = cropBox({ x: 350, y: 780, w: 24, h: 16 }, { width: 390, height: 800 });
    expect(at).toEqual({ x: 130, y: 650, w: 260, h: 150 });
    const wide = cropBox({ x: 0, y: 0, w: 1440, h: 60 }, { width: 1440, height: 900 });
    expect(wide.x + wide.w).toBeLessThanOrEqual(1440);
    expect(wide.y + wide.h).toBeLessThanOrEqual(900);
  });
});

describe("which view", () => {
  const shots = [
    { file: "a.png", route: "/", width: 1440, theme: "light" },
    { file: "b.png", route: "/", width: 390, theme: "dark" },
    { file: "c.png", route: "/settings", width: 1440, theme: "dark" }
  ];
  it("the one Luka saw it in first", () => {
    expect(viewOrder(shots, { route: "/settings", width: 1512, theme: "dark" })[0]).toEqual({ route: "/settings", width: 1440, theme: "dark" });
    expect(viewOrder(shots, { route: "/" })[0]).toEqual({ route: "/", width: 390, theme: "dark" });
  });

  it("takes the first view that shows the change, same route, width and theme on both sides", () => {
    const plain = { route: "/", width: 390, theme: "dark" };
    const mac = { route: "/", width: 1440, theme: "dark" };
    const change: Box = [600, 300, 80, 40, 220];
    const before = set([{ ...plain, image: image(390, 800) }, { ...mac, image: image(1440, 900) }]);
    const after = set([{ ...plain, image: image(390, 800) }, { ...mac, image: image(1440, 900, [change]) }]);
    const pair = pickPictures([before], [after], { width: 390 });
    expect(pair?.info).toEqual({ route: "/", width: 1440, theme: "dark", w: 260, h: 150 });
    const [b, a] = [decodePng(pair!.before)!, decodePng(pair!.after)!];
    expect([b.width, b.height, a.width, a.height]).toEqual([260, 150, 260, 150]);
    expect(b.data.reduce((m, v) => Math.max(m, v), 0)).toBe(20);
    expect(a.data.reduce((m, v) => Math.max(m, v), 0)).toBe(220);
    expect(pickPictures([before], [before])).toBeNull();
  });

  it("an unreadable picture is only missing", () => {
    const good = set([{ route: "/", width: 390, theme: "dark", image: image(390, 800) }]);
    fs.writeFileSync(path.join(good.dir, "0.png"), "png");
    expect(pickPictures([good], [good])).toBeNull();
  });
});
