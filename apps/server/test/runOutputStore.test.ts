import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import zlib from "node:zlib";
import { describe, expect, it, type TestContext } from "vitest";
import { HubDatabase } from "../src/db.js";
import { takeCopy } from "../src/runFiles/copies.js";
import { getRunOutputsDir } from "../src/outputs.js";
import { wholeFile, wholePicture } from "../src/runFiles/whole.js";
import { png } from "./helpers/filesRun.js";

async function scratch(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-run-outputs-"));
  t.onTestFinished(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
const file = (relPath: string, over: { id?: string; runId?: string; threadId?: string } = {}) => ({
  runId: "run-1", workspaceId: "w", kind: "image" as const, title: relPath, filename: relPath, relPath, mimeType: "image/png", sizeBytes: 1, ...over
});

describe("the run_outputs migration", () => {
  it("adds its columns to an older database, and merges two rows for one file into the newest", async (t) => {
    const dbPath = path.join(await scratch(t), "hub.sqlite");
    const before = new HubDatabase(dbPath);
    before.upsertWorkspace({ id: "w", name: "W", path: "/tmp/w", kind: "repo" });
    const thread = before.createThread({ workspaceId: "w", title: "T" });
    const ids = ["old-row", "new-row", "other-row"];
    before.close();
    // The table as it was before ADR 0082, with a duplicate the live hub never had.
    const raw = new DatabaseSync(dbPath);
    raw.exec("DROP TABLE run_output_versions; DROP INDEX idx_outputs_run_path;");
    for (const column of ["version", "width", "height", "content_hash", "tint"]) raw.exec(`ALTER TABLE run_outputs DROP COLUMN ${column}`);
    const add = raw.prepare(`INSERT INTO run_outputs (id, run_id, workspace_id, thread_id, kind, title, filename, rel_path, mime_type, created_at) VALUES (?, 'run-1', 'w', ?, 'image', 't', 'f', ?, 'image/png', ?)`);
    add.run(ids[0]!, thread.id, "a.png", "2026-12-01T00:00:00Z");
    add.run(ids[1]!, thread.id, "a.png", "2026-12-02T00:00:00Z");
    add.run(ids[2]!, thread.id, "b.png", "2026-12-01T00:00:00Z");
    raw.prepare(`INSERT INTO messages (id, thread_id, role, content, metadata_json, created_at) VALUES ('m', ?, 'assistant', 'x', ?, '2026-12-02T00:00:00Z')`)
      .run(thread.id, JSON.stringify({ outputs: [{ id: ids[0] }, { id: ids[2] }] }));
    raw.close();

    for (const start of ["first", "second"]) {
      const db = new HubDatabase(dbPath);
      expect(db.listRunOutputs({ runId: "run-1" }).map((o) => o.id).sort(), start).toEqual(["new-row", "other-row"]);
      expect(db.listRunOutputs()[0]).not.toHaveProperty("version");
      // The message that named the older row still has its file.
      expect(db.listMessages(thread.id)[0]!.metadata!.outputs).toEqual([{ id: "new-row" }, { id: "other-row" }]);
      db.close();
    }
  });

  it("holds one row per run and path, whoever saves it", (t) => {
    const db = new HubDatabase(":memory:");
    t.onTestFinished(() => db.close());
    db.upsertWorkspace({ id: "w", name: "W", path: "/tmp/w", kind: "repo" });
    const first = db.addRunOutput(file("a.png"));
    expect(db.addRunOutput({ ...file("a.png"), sizeBytes: 9 })).toMatchObject({ id: first.id, sizeBytes: 9 });
    const place = () => undefined;
    expect(db.runOutputs.saveVersion({ ...file("a.png"), contentHash: "h1" }, place).record).toMatchObject({ id: first.id, version: 1 });
    expect(db.addRunOutput(file("a.png", { runId: "run-2" })).id).not.toBe(first.id);
    expect(db.listRunOutputs()).toHaveLength(2);
  });

  it("saves no version whose copy could not be put in place", (t) => {
    const db = new HubDatabase(":memory:");
    t.onTestFinished(() => db.close());
    db.upsertWorkspace({ id: "w", name: "W", path: "/tmp/w", kind: "repo" });
    const { record } = db.runOutputs.saveVersion({ ...file("a.png"), contentHash: "h1" }, () => undefined);
    expect(() => db.runOutputs.saveVersion({ ...file("a.png"), contentHash: "h2" }, () => { throw new Error("no room"); })).toThrow("no room");
    expect(() => db.runOutputs.saveVersion({ ...file("b.png"), contentHash: "h3" }, () => { throw new Error("no room"); })).toThrow("no room");
    expect(db.listRunOutputs()).toMatchObject([{ id: record.id, version: 1 }]);
    expect(db.runOutputs.version(record.id, 2)).toBeNull();
  });
});

describe("the copy of a run's file", () => {
  it("is never taken through a link, also when the file or its folder was swapped after the look", async (t) => {
    const hubDir = await scratch(t);
    const outside = path.join(hubDir, "outside");
    const root = getRunOutputsDir(hubDir, "run-1");
    await fs.mkdir(outside);
    await fs.mkdir(path.join(root, "real"), { recursive: true });
    await fs.writeFile(path.join(outside, "a.txt"), "secret");
    await fs.writeFile(path.join(root, "real", "a.txt"), "mine");
    await fs.symlink(outside, path.join(root, "folder"));
    await fs.symlink(path.join(outside, "a.txt"), path.join(root, "a.txt"));
    for (const relPath of ["folder/a.txt", "a.txt", "../../../outside/a.txt", "gone.txt"]) {
      expect(await takeCopy(hubDir, "run-1", relPath), relPath).toBeNull();
    }
    const copy = (await takeCopy(hubDir, "run-1", "real/a.txt"))!;
    expect(await fs.readFile(copy.path, "utf8")).toBe("mine");
    await copy.discard();
    expect(await fs.readdir(path.dirname(copy.path))).toEqual([]);
  });
});

describe("whether a file is whole", () => {
  const check = async (t: TestContext, bytes: Buffer, mimeType?: string) => {
    const at = path.join(await scratch(t), "f");
    await fs.writeFile(at, bytes);
    return mimeType ? wholeFile(at, bytes.length, mimeType) : Boolean(await wholePicture(at, bytes.length, true));
  };

  it("a PNG: no cut, no hole and no missing pixels gets through", async (t) => {
    const whole = png(1, 60, 40);
    expect(await check(t, whole)).toBe(true);
    // Every length there is, as a writer that stops anywhere would leave it.
    const at = path.join(await scratch(t), "f");
    for (let length = 0; length < whole.length; length += Math.max(1, Math.floor(whole.length / 400))) {
      await fs.writeFile(at, whole.subarray(0, length));
      expect(await wholePicture(at, length, false), `${length} of ${whole.length} bytes`).toBeNull();
    }
    const hole = Buffer.from(whole);
    hole.fill(0, 100, 140);
    expect(await check(t, hole)).toBe(false);
    // Every checksum is right, but the pixels end early.
    const idat = whole.readUInt32BE(33);
    const short = zlib.deflateSync(zlib.inflateSync(whole.subarray(41, 41 + idat)).subarray(0, 900));
    const block = Buffer.concat([Buffer.alloc(4), Buffer.from("IDAT"), short, Buffer.alloc(4)]);
    block.writeUInt32BE(short.length);
    block.writeUInt32BE(zlib.crc32(block.subarray(4, -4)), block.length - 4);
    expect(await check(t, Buffer.concat([whole.subarray(0, 33), block, whole.subarray(-12)]))).toBe(false);
  });

  it("a JPEG, GIF and WebP need their end, and a gap of zeros is still to be written", async (t) => {
    const jpeg = Buffer.concat([
      Buffer.from("ffd8ffc0000b080010001001011100", "hex"), Buffer.from("ffda0008010100003f00", "hex"), Buffer.alloc(9000, 0x55), Buffer.from("ffd9", "hex")
    ]);
    expect(await check(t, jpeg)).toBe(true);
    expect(await check(t, jpeg.subarray(0, -2))).toBe(false);
    const gap = Buffer.from(jpeg);
    gap.fill(0, 2000, 7000);
    expect(await check(t, gap)).toBe(false);
    const frame = Buffer.from("2c000000000100010000" + "0202440100", "hex");
    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.from("01000100000000", "hex"), frame, frame]);
    // The first frame is all there, and a browser would play a cut second one.
    expect(await check(t, gif)).toBe(false);
    expect(await check(t, Buffer.concat([gif, Buffer.from(";")]))).toBe(true);
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([22, 0, 0, 0]), Buffer.from("WEBPVP8X"), Buffer.from("0a0000000000000009000009 0000".replace(" ", ""), "hex")]);
    expect(await check(t, webp)).toBe(true);
    expect(await check(t, webp.subarray(0, -4))).toBe(false);
  });

  it.for<[string, string, string]>([
    ["image/svg+xml", "<svg xmlns='x'><g></g></svg>\n<!-- made by hand -->\n", "<svg xmlns='x'><g></g>"],
    ["text/html; charset=utf-8", "<!doctype html><html><body>Hi</body></html>\n", "<!doctype html><html><body>Hi"],
    ["application/pdf", "%PDF-1.7\n1 0 obj\nstartxref\n9\n%%EOF\n", "%PDF-1.7\n1 0 obj"],
    ["application/zip", "PK\u0003\u0004data PK\u0005\u0006" + "\0".repeat(18), "PK\u0003\u0004data"],
    ["application/json; charset=utf-8", '{"a":[1,2]}\n', '{"a":[1,2'],
    ["video/mp4", "\0\0\0\x10ftypmp42\0\0\0\0\0\0\0\x08moov", "\0\0\0\x10ftypmp42\0\0\0\0\0\0\0\x20moov"]
  ])("%s ends as its format says", async ([mimeType, whole, cut], t) => {
    expect(await check(t, Buffer.from(whole, "latin1"), mimeType)).toBe(true);
    expect(await check(t, Buffer.from(cut, "latin1"), mimeType)).toBe(false);
  });

  it("HTML that never opens a page tag, and plain text, only need to be quiet", async (t) => {
    expect(await check(t, Buffer.from("<h1>Hi</h1><p>One"), "text/html; charset=utf-8")).toBe(true);
    expect(await check(t, Buffer.from("# Notes"), "text/markdown; charset=utf-8")).toBe(true);
  });
});
