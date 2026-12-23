import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, type TestContext } from "vitest";
import { getRunOutputsDir } from "../src/outputs.js";
import { createRunFiles } from "../src/runFiles/service.js";
import { filesHub, forgivingTools, png } from "./helpers/filesRun.js";

/** What a file's URL answers (ADR 0082 slice 02): streamed, in ranges, and one version for good. */
async function savedFile(t: TestContext, relPath: string, bodies: Array<Buffer | string>, filesInReply = true) {
  const h = await filesHub({ filesInReply });
  t.onTestFinished(h.close);
  const runId = "run-content-1";
  const files = createRunFiles({ hubDir: h.hubDir, db: h.db, filesInReply, imageTools: forgivingTools });
  const abs = path.join(getRunOutputsDir(h.hubDir, runId), relPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  for (const body of bodies) {
    await fs.writeFile(abs, body);
    await files.index({ runId, workspaceId: "global", threadId: h.thread.id, messageId: "m1", agent: "claude" });
  }
  const [output] = h.db.listRunOutputs({ runId });
  return { h, abs, runId, files, output: output! };
}
const CLIP = Buffer.concat([
  Buffer.from("00000010667479706d70343200000000", "hex"), Buffer.from("000000086d6f6f76", "hex"),
  Buffer.from("000003e86d646174", "hex"), Buffer.alloc(992, 7)
]);

describe("a clip in ranges, as Safari asks for it", () => {
  it.for<[string, number, number, number]>([
    ["bytes=0-1", 206, 0, 2], ["bytes=100-", 206, 100, 1024], ["bytes=-24", 206, 1000, 1024], ["bytes=1000-99999", 206, 1000, 1024],
    ["bytes=0-0", 206, 0, 1], ["bytes=0-1,5-6", 200, 0, 1024], ["bytes=9-3", 200, 0, 1024], ["lines=1-2", 200, 0, 1024]
  ])("%s", async ([range, status, from, to], t) => {
    const { h, output } = await savedFile(t, "clip.mp4", [CLIP]);
    const res = await h.content(output, 1, { headers: { range } });
    expect(res.status).toBe(status);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-length")).toBe(String(to - from));
    expect(res.headers.get("content-range")).toBe(status === 206 ? `bytes ${from}-${to - 1}/1024` : null);
    expect(Buffer.from(await res.arrayBuffer()).equals(CLIP.subarray(from, to))).toBe(true);
  });

  it("refuses a range outside the file and says how long it is", async (t) => {
    const { h, output } = await savedFile(t, "clip.mp4", [CLIP]);
    for (const range of ["bytes=1024-", "bytes=-0"]) {
      const res = await h.content(output, 1, { headers: { range } });
      expect([res.status, res.headers.get("content-range")], range).toEqual([416, "bytes */1024"]);
    }
  });

  it("answers HEAD with the same headers and no body, and an empty file with nothing", async (t) => {
    const { h, output } = await savedFile(t, "clip.mp4", [CLIP]);
    const head = await h.content(output, 1, { method: "HEAD" });
    expect([head.status, head.headers.get("content-length"), (await head.arrayBuffer()).byteLength]).toEqual([200, "1024", 0]);
    const empty = await savedFile(t, "empty.txt", [""]);
    const res = await empty.h.content(empty.output);
    expect([res.status, res.headers.get("content-length"), await res.text()]).toEqual([200, "0", ""]);
  });
});

describe("a version in the URL", () => {
  it("is cached for good, each one with its own content; without it the page asks again", async (t) => {
    const [one, two] = [png(1), png(2)];
    const { h, output } = await savedFile(t, "home.png", [one, two]);
    expect(output.version).toBe(2);
    for (const [i, whole] of [one, two].entries()) {
      const res = await h.content(output, i + 1);
      expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(Buffer.from(await res.arrayBuffer()).equals(whole)).toBe(true);
    }
    const plain = await h.content({ id: output.id });
    expect(plain.headers.get("cache-control")).toBe("private, no-cache");
    expect(Buffer.from(await plain.arrayBuffer()).equals(two)).toBe(true);
    const etag = plain.headers.get("etag")!;
    expect((await h.content({ id: output.id }, undefined, { headers: { "if-none-match": etag } })).status).toBe(304);
    // A part of an older version is never glued to the current one.
    expect((await h.content(output, 2, { headers: { range: "bytes=0-9", "if-range": '"other"' } })).status).toBe(200);
    expect((await h.content(output, 2, { headers: { range: "bytes=0-9", "if-range": etag } })).status).toBe(206);
  });

  it.for(["3", "0", "-1", "1.5", "x", "1;2"])("%s was never saved: 404", async (v, t) => {
    const { h, output } = await savedFile(t, "home.png", [png(1), png(2)]);
    expect((await h.req(`/api/outputs/${output.id}/content?v=${encodeURIComponent(v)}`)).status).toBe(404);
  });

  it("stays what it was while the file is being written again", async (t) => {
    const whole = png(1);
    const { h, abs, output } = await savedFile(t, "home.png", [whole]);
    await fs.writeFile(abs, "half");
    for (const res of [await h.content(output), await h.content({ id: output.id })]) {
      expect(Buffer.from(await res.arrayBuffer()).equals(whole)).toBe(true);
    }
  });

  it("closes when the file goes, turns into a link, or its copy does", async (t) => {
    const { h, abs, runId, output } = await savedFile(t, "home.png", [png(1)]);
    const secret = path.join(h.outside, "secret.txt");
    await fs.writeFile(secret, "secret");
    const copy = path.join(h.hubDir, ".hub", "runs", runId, "versions", output.id, "1");
    await fs.rm(copy);
    await fs.symlink(secret, copy);
    expect(await (await h.content(output)).text()).not.toContain("secret");
    await fs.rm(abs);
    expect((await h.content(output)).status).toBe(404);
    await fs.symlink(secret, abs);
    expect((await h.content(output)).status).toBe(403);
  });
});

describe("an agent's page on a touch screen", () => {
  const PAGE = "<!doctype html><title>Home</title><h1>Hello</h1>";
  const touch = (h: Awaited<ReturnType<typeof savedFile>>["h"], id: string, init?: RequestInit, more = "&v=1") => h.req(`/api/outputs/${id}/content?touch${more}`, init);

  it("comes whole, with the hub's script after it and in the same box", async (t) => {
    const { h, output } = await savedFile(t, "home.html", [PAGE]);
    const plain = await h.content(output, 1);
    expect(await plain.text()).toBe(PAGE);
    const res = await touch(h, output.id);
    const body = await res.text();
    expect(body.startsWith(PAGE)).toBe(true);
    expect(body.slice(PAGE.length).trim()).toMatch(/^<script>[\s\S]+hubTouch[\s\S]+<\/script>$/);
    expect(res.headers.get("content-length")).toBe(String(Buffer.byteLength(body)));
    expect(res.headers.get("content-security-policy")).toBe(plain.headers.get("content-security-policy"));
    expect(res.headers.get("content-security-policy")).toMatch(/^sandbox allow-scripts;/);
    const head = await touch(h, output.id, { method: "HEAD" });
    expect([head.headers.get("content-length"), await head.text()]).toEqual([String(Buffer.byteLength(body)), ""]);
  });

  it("has its own tag, so the page without the script is never taken for it", async (t) => {
    const { h, output } = await savedFile(t, "home.html", [PAGE]);
    const [own, plain] = [(await touch(h, output.id)).headers, (await h.content(output, 1)).headers];
    expect(own.get("cache-control")).toBe("private, no-cache");
    expect(own.get("etag")).not.toBe(plain.get("etag"));
    const again = (etag: string | null) => touch(h, output.id, { headers: { "if-none-match": etag! } }).then((r) => r.status);
    expect([await again(own.get("etag")), await again(plain.get("etag"))]).toEqual([304, 200]);
    expect((await touch(h, output.id, { headers: { range: "bytes=0-1" } })).status).toBe(200);
  });

  it("changes no other file", async (t) => {
    for (const [name, body] of [["notes.md", "# Notes"], ["logo.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>']] as const) {
      const { h, output } = await savedFile(t, name, [body]);
      expect(await (await touch(h, output.id)).text(), name).toBe(body);
    }
  });

  it("works for an empty page", async (t) => {
    const { h, output } = await savedFile(t, "empty.html", [""]);
    expect((await (await touch(h, output.id)).text()).trim()).toMatch(/^<script>/);
  });
});

describe("a file saved with the switch off", () => {
  it("is served from the run's folder as before, now with ranges", async (t) => {
    const { h, output, runId } = await savedFile(t, "notes.md", ["# Notes"], false);
    expect(output.version).toBeUndefined();
    const res = await h.content(output);
    expect([res.status, res.headers.get("cache-control"), res.headers.get("etag"), await res.text()]).toEqual([200, "private, max-age=3600", null, "# Notes"]);
    expect(await (await h.content(output, undefined, { headers: { range: "bytes=2-" } })).text()).toBe("Notes");
    expect(await fs.readdir(path.join(h.hubDir, ".hub", "runs", runId))).toEqual(["outputs"]);
  });
});
