import fs from "node:fs/promises";
import { ATTACHMENT_IMAGE_MAX_PIXELS, POSTER_SIZE } from "@luka-ai-hub/core";
import { hasSystemScripts, type ImageRefusal, OSASCRIPT, runSystemScript } from "../attachments/images.js";
import { IMAGE_SCRIPT } from "../attachments/imageScript.js";
import { sandboxed, sealed } from "../attachments/isolated.js";
import { POSTER_SCRIPT } from "./posterScript.js";

/** A small picture of a file. `width` and `height` are those of the file, upright. */
export interface StillAnswer {
  ok: true;
  width: number;
  height: number;
  /** The average colour, #rrggbb. Null for a picture one can see through. */
  tint: string | null;
  mime: "image/jpeg" | "image/png";
  /** Base64. */
  data: string;
}

/** What only the system can do. Tests bring their own, and other systems have none. */
export interface StillTools {
  picture(file: string, signal: AbortSignal): Promise<StillAnswer | ImageRefusal>;
  /** An HTML file, drawn offline. */
  poster(file: string, signal: AbortSignal): Promise<StillAnswer | ImageRefusal>;
}

const MiB = 1024 * 1024;
export const STILL_BYTES = 150 * 1024;
const PICTURE = { stillEdge: 1280, stillShort: 640, stillMax: 4096, maxPixels: ATTACHMENT_IMAGE_MAX_PIXELS };
/** `settleMs`: how long a page may draw itself after it has loaded. */
const POSTER = { ...POSTER_SIZE, loadMs: 5_000, settleMs: 800 };
const MAX_PAGE_BYTES = 64 * MiB;
const LIMITS = {
  picture: { timeoutMs: 20_000, maxRssBytes: 1024 * MiB, maxOutputBytes: MiB },
  // A page of 22 MB took 0.9 s and 410 MB (measured 2026-12-22).
  poster: { timeoutMs: 10_000, maxRssBytes: 1024 * MiB, maxOutputBytes: MiB }
};

/** ImageIO and WebKit of this Mac, each in its sandbox. Null on other systems. */
export function macStillTools(limits: Partial<typeof LIMITS> = {}): StillTools | null {
  if (!hasSystemScripts()) return null;
  const all = { ...LIMITS, ...limits };
  const args = (script: string, options: object) => ["-l", "JavaScript", "-e", script, JSON.stringify({ stillBytes: STILL_BYTES, ...options })];
  return {
    picture: (file, signal) =>
      runSystemScript<StillAnswer>({
        command: sandboxed(OSASCRIPT, args(IMAGE_SCRIPT, { job: "still", ...PICTURE }), { folders: [] }), file, limits: all.picture, signal
      }),
    async poster(file, signal) {
      if ((await fs.stat(file)).size > MAX_PAGE_BYTES) return { ok: false, reason: "too_heavy" };
      return runSystemScript<StillAnswer>({ command: sealed(OSASCRIPT, args(POSTER_SCRIPT, POSTER)), file, limits: all.poster, signal });
    }
  };
}
