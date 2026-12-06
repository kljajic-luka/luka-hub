// Small raster helpers for 64x64 pixel-art layers (RGBA, nearest only).
import { readFileSync, writeFileSync } from "node:fs";
import { createImage, decodePng, encodePng } from "./png.mjs";

export function loadPng(path) {
  return decodePng(readFileSync(path));
}

export function savePng(path, img) {
  writeFileSync(path, encodePng(img));
}

export function alphaAt(img, x, y) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return 0;
  return img.data[(y * img.width + x) * 4 + 3];
}

export function cloneImage(img) {
  return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
}

/** Bounding box of opaque pixels as [x0, y0, x1, y1] (x1/y1 exclusive), or null. */
export function opaqueBox(img) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (alphaAt(img, x, y) === 0) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
}

export function crop(img, [x0, y0, x1, y1]) {
  const out = createImage(x1 - x0, y1 - y0);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const s = (y * img.width + x) * 4;
      const d = ((y - y0) * out.width + (x - x0)) * 4;
      out.data.set(img.data.subarray(s, s + 4), d);
    }
  }
  return out;
}

/**
 * Connected components of opaque pixels. radius 1 is 8-connectivity; a larger
 * radius also joins pixels with up to radius - 1 empty pixels between them
 * (a sparkle drawn as separate dots stays one piece).
 */
export function components(img, radius = 1) {
  const seen = new Uint8Array(img.width * img.height);
  const result = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = y * img.width + x;
      if (seen[i] || alphaAt(img, x, y) === 0) continue;
      const pixels = [];
      const stack = [[x, y]];
      seen[i] = 1;
      while (stack.length) {
        const [cx, cy] = stack.pop();
        pixels.push([cx, cy]);
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= img.width || ny >= img.height) continue;
            const ni = ny * img.width + nx;
            if (seen[ni] || alphaAt(img, nx, ny) === 0) continue;
            seen[ni] = 1;
            stack.push([nx, ny]);
          }
        }
      }
      const xs = pixels.map((p) => p[0]);
      const ys = pixels.map((p) => p[1]);
      result.push({
        pixels,
        box: [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1]
      });
    }
  }
  return result;
}

/** Copy only the given pixel list from src into a fresh canvas of the same size. */
export function keepPixels(src, pixels) {
  const out = createImage(src.width, src.height);
  for (const [x, y] of pixels) {
    const o = (y * src.width + x) * 4;
    out.data.set(src.data.subarray(o, o + 4), o);
  }
  return out;
}

export function boxesOverlap(a, b) {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

/** Draw src onto dst at (dx, dy), alpha-over, nearest. */
export function blit(dst, src, dx, dy) {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const tx = x + dx;
      const ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= dst.width || ty >= dst.height) continue;
      const s = (y * src.width + x) * 4;
      const a = src.data[s + 3] / 255;
      if (a === 0) continue;
      const d = (ty * dst.width + tx) * 4;
      for (let c = 0; c < 3; c++) dst.data[d + c] = Math.round(src.data[s + c] * a + dst.data[d + c] * (1 - a));
      dst.data[d + 3] = Math.max(dst.data[d + 3], src.data[s + 3]);
    }
  }
}

export function fill(img, rgba) {
  for (let i = 0; i < img.width * img.height; i++) img.data.set(rgba, i * 4);
}

/** Nearest-neighbour integer upscale. */
export function upscale(img, k) {
  const out = createImage(img.width * k, img.height * k);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const s = (Math.floor(y / k) * img.width + Math.floor(x / k)) * 4;
      out.data.set(img.data.subarray(s, s + 4), (y * out.width + x) * 4);
    }
  }
  return out;
}

export function hexToRgba(hex) {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
}
