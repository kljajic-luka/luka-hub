import { describe, expect, it } from "vitest";
import {
  atRest, doubleTapped, dragMeans, holds, isZoomed, letGo, mostZoom, panned, pinched, pulled, spotUnder, WHOLE, zoomAbout, type DragPlace
} from "../src/features/files/gesture.ts";

/** What fingers on an open file mean (ADR 0082 slice 07). The hands are in `ops/qa/scripts/files-touch.mjs` and `FilesUITests`. */
const still = { x: 0, y: 0 };
const both = { previous: true, next: true };
const view = { width: 390, height: 560 };

describe("what a drag means", () => {
  const file: DragPlace = { fingers: 1, zoomed: false, edge: false, atTop: true };

  it("nothing yet while a finger only trembles", () => {
    expect(dragMeans({ x: 3, y: -4 }, file)).toBeNull();
    expect(dragMeans({ x: 0, y: 5 }, { ...file, zoomed: true })).toBeNull();
  });

  it("sideways goes to another file and down closes, also when it is a little askew", () => {
    expect(dragMeans({ x: -12, y: 7 }, file)).toBe("step");
    expect(dragMeans({ x: 12, y: -7 }, file)).toBe("step");
    expect(dragMeans({ x: 7, y: 12 }, file)).toBe("close");
  });

  it("up does nothing, and down scrolls a text that is not at its top", () => {
    expect(dragMeans({ x: 0, y: -20 }, file)).toBe("nothing");
    expect(dragMeans({ x: 0, y: 20 }, { ...file, atTop: false })).toBe("nothing");
    expect(dragMeans({ x: 20, y: 0 }, { ...file, atTop: false })).toBe("step");
  });

  it("sideways on a wide table scrolls the table", () => {
    expect(dragMeans({ x: -20, y: 0 }, { ...file, wide: true })).toBe("nothing");
    expect(dragMeans({ x: 0, y: 20 }, { ...file, wide: true })).toBe("close");
    expect(dragMeans({ x: 20, y: 0 }, { ...file, wide: true, edge: true })).toBe("back");
  });

  it("a zoomed picture moves, in every direction", () => {
    for (const by of [{ x: -30, y: 0 }, { x: 30, y: 0 }, { x: 0, y: 30 }, { x: 0, y: -30 }]) {
      expect(dragMeans(by, { ...file, zoomed: true })).toBe("pan");
    }
  });

  it("from the left edge it is the way back, also out of a zoomed picture", () => {
    expect(dragMeans({ x: 20, y: 3 }, { ...file, edge: true })).toBe("back");
    expect(dragMeans({ x: 20, y: 3 }, { ...file, edge: true, zoomed: true })).toBe("back");
    expect(dragMeans({ x: 3, y: 20 }, { ...file, edge: true })).toBe("close");
    expect(dragMeans({ x: -20, y: 3 }, { ...file, edge: true })).toBe("step");
  });

  it("two fingers are no drag", () => {
    expect(dragMeans({ x: -40, y: 0 }, { ...file, fingers: 2 })).toBe("nothing");
  });
});

describe("what letting go does", () => {
  it("past the middle it goes on, before it stays", () => {
    expect(letGo("step", { x: -210, y: 0 }, still, view, both)).toBe("next");
    expect(letGo("step", { x: 210, y: 0 }, still, view, both)).toBe("previous");
    expect(letGo("step", { x: -150, y: 0 }, still, view, both)).toBe("stay");
  });

  it("a flick is enough, and one that was turned around is not", () => {
    expect(letGo("step", { x: -40, y: 0 }, { x: -1200, y: 0 }, view, both)).toBe("next");
    expect(letGo("step", { x: -250, y: 0 }, { x: 300, y: 0 }, view, both)).toBe("stay");
    expect(letGo("step", { x: 30, y: 0 }, { x: -1200, y: 0 }, view, both)).toBe("stay");
  });

  it("there is nothing after the last file or before the first", () => {
    expect(letGo("step", { x: -300, y: 0 }, still, view, { previous: true, next: false })).toBe("stay");
    expect(letGo("step", { x: 300, y: 0 }, still, view, { previous: false, next: true })).toBe("stay");
  });

  it("down closes after a quarter of the height, and from the edge after half the width", () => {
    expect(letGo("close", { x: 0, y: 150 }, still, view, both)).toBe("close");
    expect(letGo("close", { x: 0, y: 120 }, still, view, both)).toBe("stay");
    expect(letGo("close", { x: 0, y: 200 }, { x: 0, y: -400 }, view, both)).toBe("stay");
    expect(letGo("back", { x: 200, y: 0 }, still, view, both)).toBe("close");
    expect(letGo("back", { x: 100, y: 0 }, still, view, both)).toBe("stay");
  });

  it("a pan and a drag that is not ours never change the file", () => {
    for (const means of ["pan", "nothing"] as const) expect(letGo(means, { x: -390, y: 560 }, { x: -3000, y: 3000 }, view, both)).toBe("stay");
  });

  it("the files follow the finger, and resist at both ends", () => {
    expect(pulled(-120, 390, both)).toBe(-120);
    expect(pulled(120, 390, both)).toBe(120);
    const past = pulled(-120, 390, { previous: true, next: false });
    expect(past).toBeLessThan(-40);
    expect(past).toBeGreaterThan(-70);
    expect(Math.abs(pulled(5000, 390, { previous: false, next: true }))).toBeLessThan(390);
  });
});

describe("the limits of a pinch", () => {
  const box = { width: 366, height: 536 };
  const shown = { width: 248, height: 536 };

  it("goes to the picture's own pixels, at least three times and at most eight", () => {
    expect(mostZoom(shown, { width: 1240 })).toBe(5);
    expect(mostZoom(shown, { width: 300 })).toBe(3);
    expect(mostZoom(shown, {})).toBe(3);
    expect(mostZoom(shown, { width: 9000 })).toBe(8);
  });

  it("gives a little past both limits and comes back to them", () => {
    expect(pinched(2, 5)).toBe(2);
    expect(pinched(0.5, 5)).toBeCloseTo(0.825);
    expect(pinched(10, 5)).toBeGreaterThan(5);
    expect(pinched(10, 5)).toBeLessThan(6.1);
    expect(atRest({ scale: 0.8, x: 12, y: -9 }, 5, shown, box)).toEqual(WHOLE);
    expect(atRest({ scale: 6, x: 0, y: 0 }, 5, shown, box)).toEqual({ scale: 5, x: 0, y: 0 });
  });

  it("the spot under the fingers stays under them, also when they move", () => {
    const spot = { x: 60, y: -100 };
    const zoom = zoomAbout(WHOLE, 2, spot);
    expect(zoom).toEqual({ scale: 2, x: -60, y: 100 });
    expect(zoomAbout(zoom, 1, spot)).toEqual({ scale: 1, x: 0, y: 0 });
    const moved = zoomAbout(WHOLE, 2, spot, { x: 80, y: -100 });
    expect(moved.x - zoom.x).toBe(20);
  });

  it("rests with no empty side that the picture could fill", () => {
    // Twice as large it is 496 by 1072: 65 px to each side and 268 px up and down.
    expect(atRest({ scale: 2, x: 400, y: -900 }, 5, shown, box)).toEqual({ scale: 2, x: 65, y: -268 });
    expect(atRest({ scale: 2, x: 20, y: 30 }, 5, shown, box)).toEqual({ scale: 2, x: 20, y: 30 });
    // 1.2 times as large it is still narrower than its box, so it stays in the middle.
    expect(atRest({ scale: 1.2, x: 50, y: 0 }, 5, shown, box).x).toBe(0);
  });

  it("under one finger it follows, and resists past its edge", () => {
    const zoom = { scale: 2, x: 0, y: 0 };
    expect(panned(zoom, { x: 40, y: -100 }, shown, box)).toEqual({ scale: 2, x: 40, y: -100 });
    const past = panned(zoom, { x: 165, y: 0 }, shown, box).x;
    expect(past).toBeGreaterThan(65);
    expect(past).toBeLessThan(65 + 100);
  });

  it("a double tap goes closer to that spot, and back to the whole picture", () => {
    const near = doubleTapped(WHOLE, { x: 0, y: -200 }, 5, shown, box);
    expect(near).toEqual({ scale: 2.5, x: 0, y: 300 });
    expect(isZoomed(near)).toBe(true);
    expect(doubleTapped(near, { x: 0, y: 0 }, 5, shown, box)).toEqual(WHOLE);
    expect(doubleTapped({ scale: 1.3, x: 0, y: 0 }, { x: 0, y: 0 }, 5, shown, box)).toEqual(WHOLE);
  });
});

describe("a finger that is held", () => {
  const file: DragPlace = { fingers: 1, zoomed: false, edge: false, atTop: true };

  it("sets a point when it stays where it is, also when it trembles and on a zoomed picture", () => {
    expect(holds({ x: 0, y: 0 }, 500, file)).toBe(true);
    expect(holds({ x: 3, y: -4 }, 500, { ...file, zoomed: true })).toBe(true);
  });

  it("does not while it is a tap, a drag or one of two", () => {
    expect(holds({ x: 0, y: 0 }, 250, file)).toBe(false);
    expect(holds({ x: 0, y: 14 }, 900, file)).toBe(false);
    expect(holds({ x: 0, y: 0 }, 900, { ...file, fingers: 2 })).toBe(false);
  });
});

describe("the spot under a finger", () => {
  const shown = { width: 300, height: 200 };
  const box = { width: 390, height: 560 };

  it("is in percent from the left and top edge", () => {
    expect(spotUnder({ x: 0, y: 0 }, WHOLE, shown)).toEqual({ x: 50, y: 50 });
    expect(spotUnder({ x: -150, y: -100 }, WHOLE, shown)).toEqual({ x: 0, y: 0 });
    expect(spotUnder({ x: 75, y: 50 }, WHOLE, shown)).toEqual({ x: 75, y: 75 });
    expect(spotUnder({ x: 0.4, y: 0 }, WHOLE, shown)!.x).toBe(50.1);
  });

  it("is the same spot after the picture was made larger and moved", () => {
    const at = { x: 60, y: -40 };
    const spot = spotUnder(at, WHOLE, shown)!;
    // Closer, about that very spot: it is still under the finger.
    const near = zoomAbout(WHOLE, 2.5, at);
    expect(spotUnder(at, near, shown)).toEqual(spot);
    // Moved under one finger: the spot went as far as the picture did.
    const moved = panned(near, { x: -30, y: 24 }, shown, box);
    expect(spotUnder({ x: at.x + moved.x - near.x, y: at.y + moved.y - near.y }, moved, shown)).toEqual(spot);
    // A double tap somewhere else, and back to the whole picture.
    const tapped = doubleTapped(WHOLE, { x: -90, y: 70 }, 6, shown, box);
    expect(spotUnder({ x: tapped.x + at.x * tapped.scale, y: tapped.y + at.y * tapped.scale }, tapped, shown)).toEqual(spot);
  });

  it("is nowhere beside the picture, and nowhere before its size is known", () => {
    expect(spotUnder({ x: 151, y: 0 }, WHOLE, shown)).toBeNull();
    expect(spotUnder({ x: 0, y: -101 }, WHOLE, shown)).toBeNull();
    expect(spotUnder({ x: 0, y: 0 }, WHOLE, { width: 0, height: 0 })).toBeNull();
  });
});
