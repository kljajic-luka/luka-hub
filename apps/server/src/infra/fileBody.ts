import { constants } from "node:fs";
import fs from "node:fs/promises";
import { Readable } from "node:stream";

/** The part of a file one `Range` header asks for. Null: not a single range, so all of it goes out. */
function byteRange(header: string | undefined, size: number): { start: number; end: number } | "outside" | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header?.trim() ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const last = match[2] ? Number(match[2]) : Infinity;
  if (!match[1]) return last > 0 && size > 0 ? { start: Math.max(0, size - last), end: size - 1 } : "outside";
  const start = Number(match[1]);
  if (last < start) return null;
  return start < size ? { start, end: Math.min(last, size - 1) } : "outside";
}

/**
 * Answers GET and HEAD with a file, read as it goes out: a clip can be larger than the hub's
 * memory should be. Safari plays a clip only when ranges work. Throws ENOENT when the file is gone
 * and ELOOP when it is a link. `tail` goes out after the file, which then has no ranges.
 */
export async function fileBody(req: Request, absPath: string, headers: Record<string, string>, tail?: Buffer): Promise<Response> {
  const file = await fs.open(absPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  let streaming = false;
  try {
    const { size } = await file.stat();
    const all = { ...headers, "accept-ranges": tail ? "none" : "bytes" };
    const { etag } = headers;
    if (etag && req.headers.get("if-none-match")?.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)) {
      return new Response(null, { status: 304, headers: all });
    }
    if (tail) {
      const init = { status: 200, headers: { ...all, "content-length": String(size + tail.length) } };
      if (req.method === "HEAD") return new Response(null, init);
      const start = size ? file.createReadStream({ start: 0, end: size - 1 }) : null;
      streaming = Boolean(start);
      const parts = async function* () {
        if (start) yield* start;
        yield tail;
      };
      return new Response(Readable.toWeb(Readable.from(parts(), { objectMode: false })) as unknown as ReadableStream<Uint8Array>, init);
    }
    const ifRange = req.headers.get("if-range");
    const range = ifRange && ifRange !== etag ? null : byteRange(req.headers.get("range") ?? undefined, size);
    if (range === "outside") return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    const { start, end } = range ?? { start: 0, end: size - 1 };
    const init = {
      status: range ? 206 : 200,
      headers: { ...all, "content-length": String(end - start + 1), ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) }
    };
    if (req.method === "HEAD" || size === 0) return new Response(null, init);
    // `end` is fixed now, so a file that grows meanwhile sends no more than it announced.
    const body = Readable.toWeb(file.createReadStream({ start, end })) as unknown as ReadableStream<Uint8Array>;
    streaming = true;
    return new Response(body, init);
  } finally {
    if (!streaming) await file.close();
  }
}
