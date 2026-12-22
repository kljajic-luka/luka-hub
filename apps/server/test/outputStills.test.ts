import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, type TestContext } from "vitest";
import { getRunOutputsDir } from "../src/outputs.js";
import { createRunFiles } from "../src/runFiles/service.js";
import type { StillAnswer, StillTools } from "../src/runFiles/stillTools.js";
import { filesHub, forgivingTools, png, sleep } from "./helpers/filesRun.js";

/**
 * The small copy of a picture and the poster of a design (ADR 0082 slice 03): made beside the
 * run from the hub's own copy, never in the way of "ready", and gone with its version.
 */
const PAGE = "<!doctype html><html><body><h1>Lagoon</h1></body></html>";
const POLL = { timeout: 8_000, interval: 25 };
const small = (name: string): StillAnswer => ({ ok: true, mime: "image/jpeg", width: 1600, height: 900, tint: "#336699", data: Buffer.from(`small ${name}`).toString("base64") });

/** Notes what it was asked, and answers when the test says so. */
function fakeStills(answer: (job: { kind: "picture" | "poster"; body: string; signal: AbortSignal }) => Promise<StillAnswer | { ok: false; reason: "malformed" | "too_heavy" | "unavailable" }>) {
  const asked: Array<{ kind: string; file: string; body: string }> = [];
  let now = 0;
  const most = { picture: 0, poster: 0 };
  const job = (kind: "picture" | "poster") => async (file: string, signal: AbortSignal) => {
    const body = await fs.readFile(file, "latin1");
    asked.push({ kind, file, body });
    now += 1;
    most[kind] = Math.max(most[kind], now);
    try {
      return await answer({ kind, body, signal });
    } finally {
      now -= 1;
    }
  };
  const tools: StillTools = { picture: job("picture"), poster: job("poster") };
  return { tools, asked, most };
}

async function setup(t: TestContext, stillTools: StillTools | null, filesInReply = true) {
  const h = await filesHub({ filesInReply, stillTools });
  t.onTestFinished(h.close);
  const runId = "run-stills-1";
  // The hub's own service serves the routes. This one saves, as the end of a run does.
  const files = createRunFiles({ hubDir: h.hubDir, db: h.db, filesInReply, imageTools: forgivingTools, stillTools });
  t.onTestFinished(files.close);
  const dir = getRunOutputsDir(h.hubDir, runId);
  const save = async (all: Record<string, Buffer | string>) => {
    await fs.mkdir(dir, { recursive: true });
    for (const [name, body] of Object.entries(all)) await fs.writeFile(path.join(dir, name), body);
    return (await files.index({ runId, workspaceId: "global", threadId: h.thread.id, messageId: "m1", agent: "claude" })).records;
  };
  const get = (id: string) => h.db.getRunOutput(id)!;
  const still = (id: string, v: number | string = 1) => h.req(`/api/outputs/${id}/still?v=${v}`);
  const copies = () => fs.readdir(path.join(path.dirname(dir), "versions"), { recursive: true }).then((names) => names.sort());
  return { h, files, dir, runId, save, get, still, copies };
}

describe("a still copy", () => {
  it("is made from the hub's copy, with the upright size and a tint, and is cached for good", async (t) => {
    const fake = fakeStills(({ kind }) => Promise.resolve(small(kind)));
    const s = await setup(t, fake.tools);
    const [page, home] = await s.save({ "home.png": png(1), "a.html": PAGE });
    await expect.poll(() => [s.get(home!.id).still, s.get(page!.id).still], POLL).toEqual([true, true]);
    expect(s.get(home!.id)).toMatchObject({ width: 1600, height: 900, tint: "#336699" });
    // A poster has the size of the window it was taken in, which says nothing about the page.
    expect(s.get(page!.id)).not.toHaveProperty("width");
    expect(fake.asked.map((job) => job.kind).sort()).toEqual(["picture", "poster"]);
    expect(fake.asked.every((job) => job.file.includes(`${path.sep}versions${path.sep}`))).toBe(true);
    const res = await s.still(home!.id);
    expect([res.status, res.headers.get("content-type"), res.headers.get("cache-control"), res.headers.get("x-content-type-options"), await res.text()])
      .toEqual([200, "image/jpeg", "private, max-age=31536000, immutable", "nosniff", "small picture"]);
    expect(await (await s.still(page!.id)).text()).toBe("small poster");
  });

  it("does not hold up the file: until it is there a picture answers with its original, not cached", async (t) => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const s = await setup(t, fakeStills(async ({ kind }) => (await gate, small(kind))).tools);
    const whole = png(1);
    const [page, home] = await s.save({ "home.png": whole, "a.html": PAGE });
    expect(home).not.toHaveProperty("still");
    const early = await s.still(home!.id);
    expect([early.status, early.headers.get("cache-control"), early.headers.get("content-type")]).toEqual([200, "private, no-store", "image/png"]);
    expect(Buffer.from(await early.arrayBuffer()).equals(whole)).toBe(true);
    // A design never answers with itself where a picture is expected.
    const none = await s.still(page!.id);
    expect([none.status, none.headers.get("cache-control")]).toEqual([404, "private, no-store"]);
    open();
    await expect.poll(() => s.get(page!.id).still, POLL).toBe(true);
    expect((await s.still(page!.id)).status).toBe(200);
  });

  it("two pictures at once, but one poster at a time", async (t) => {
    let now = 0;
    let most = 0;
    const s = await setup(t, fakeStills(async ({ kind }) => {
      if (kind === "poster") most = Math.max(most, (now += 1));
      await sleep(30);
      if (kind === "poster") now -= 1;
      return small(kind);
    }).tools);
    const records = await s.save({ "a.html": `${PAGE}<!--a-->`, "b.html": `${PAGE}<!--b-->`, "c.htm": `${PAGE}<!--c-->` });
    await expect.poll(() => records.every((r) => s.get(r.id).still), POLL).toBe(true);
    expect(most).toBe(1);
  });

  it("is only for pictures and designs", async (t) => {
    const fake = fakeStills(({ kind }) => Promise.resolve(small(kind)));
    const s = await setup(t, fake.tools);
    const records = await s.save({ "notes.md": "# Notes", "logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'></svg>", "cut.png": png(1).subarray(0, 900) });
    await sleep(60);
    expect(fake.asked).toEqual([]);
    const answers = await Promise.all(records.map(async (r) => [r.relPath, (await s.still(r.id)).status]));
    // A drawing is small already, and is its own still.
    expect(Object.fromEntries(answers)).toEqual({ "notes.md": 404, "logo.svg": 200, "cut.png": 404 });
  });

  it("that fails is not tried for ever, and the record says so", async (t) => {
    const fake = fakeStills(({ body }) => Promise.resolve({ ok: false, reason: body.includes("loop") ? "too_heavy" : "malformed" }));
    const s = await setup(t, fake.tools);
    const [loop, page] = await s.save({ "a-loop.html": `${PAGE}<!--loop-->`, "b.html": PAGE });
    await expect.poll(() => [s.get(loop!.id).still, s.get(page!.id).still], POLL).toEqual([false, false]);
    // Time and memory can also be a busy Mac, so that one gets a second try.
    expect(fake.asked.filter((job) => job.body.includes("loop"))).toHaveLength(2);
    expect(fake.asked).toHaveLength(3);
    for (let i = 0; i < 3; i += 1) expect((await s.still(page!.id)).status).toBe(404);
    await sleep(60);
    expect(fake.asked).toHaveLength(3);
  });

  it("that was lost in a restart is made when a tile asks for it", async (t) => {
    const off = await setup(t, fakeStills(() => Promise.resolve({ ok: false, reason: "unavailable" })).tools);
    const [home] = await off.save({ "home.png": png(1) });
    await sleep(80);
    expect(off.get(home!.id)).not.toHaveProperty("still");
    const again = createRunFiles({ hubDir: off.h.hubDir, db: off.h.db, filesInReply: true, imageTools: forgivingTools, stillTools: fakeStills(({ kind }) => Promise.resolve(small(kind))).tools });
    t.onTestFinished(again.close);
    expect(await again.stillOf(off.get(home!.id), 1)).toBeNull();
    await expect.poll(() => off.get(home!.id).still, POLL).toBe(true);
    expect(await again.stillOf(off.get(home!.id), 1)).toMatchObject({ mime: "image/jpeg" });
  });
});

describe("a version that is replaced while its still copy is made", () => {
  it("keeps its own, and never lends it to the new one", async (t) => {
    const gates = new Map<string, () => void>();
    const s = await setup(t, fakeStills(async ({ body }) => {
      const mark = /version (\w+)/.exec(body)![1]!;
      await new Promise<void>((resolve) => gates.set(mark, resolve));
      return small(mark);
    }).tools);
    const [first] = await s.save({ "a.html": `${PAGE}<!--version one-->` });
    await expect.poll(() => gates.has("one"), POLL).toBe(true);
    const [second] = await s.save({ "a.html": `${PAGE}<!--version two-->` });
    expect(second).toMatchObject({ id: first!.id, version: 2 });
    gates.get("one")!();
    await expect.poll(() => gates.has("two"), POLL).toBe(true);
    expect(s.get(first!.id)).not.toHaveProperty("still");
    expect((await s.still(first!.id, 2)).status).toBe(404);
    expect(await (await s.still(first!.id, 1)).text()).toBe("small one");
    gates.get("two")!();
    await expect.poll(() => s.get(first!.id).still, POLL).toBe(true);
    expect(await (await s.still(first!.id, 2)).text()).toBe("small two");
  });

  it("goes with its version, and all of them with the file, also one that was still being made", async (t) => {
    let hold = false;
    let release = () => {};
    const s = await setup(t, fakeStills(async ({ kind }) => {
      if (hold) await new Promise<void>((resolve) => (release = resolve));
      return small(kind);
    }).tools);
    let id = "";
    for (let i = 1; i <= 7; i += 1) {
      id = (await s.save({ "home.png": png(i, 40, 30) }))[0]!.id;
      await expect.poll(() => s.get(id).still, POLL).toBe(true);
    }
    const kept = [2, 3, 4, 5, 6, 7].flatMap((v) => [`${id}/${v}`, `${id}/${v}.still`]);
    await expect.poll(s.copies, POLL).toEqual([id, ...kept].sort());
    expect((await s.still(id, 1)).status).toBe(404);
    hold = true;
    await s.save({ "home.png": png(8, 40, 30) });
    await expect.poll(() => String(release).includes("=> {}"), POLL).toBe(false);
    expect((await s.h.req(`/api/outputs/${id}`, { method: "DELETE" })).status).toBe(200);
    release();
    await sleep(80);
    expect(await s.copies()).toEqual([]);
  });

  it("is not served through a link", async (t) => {
    const s = await setup(t, fakeStills(({ kind }) => Promise.resolve(small(kind))).tools);
    const [page] = await s.save({ "a.html": PAGE });
    await expect.poll(() => s.get(page!.id).still, POLL).toBe(true);
    const secret = path.join(s.h.outside, "secret.txt");
    await fs.writeFile(secret, "secret");
    const file = path.join(path.dirname(s.dir), "versions", page!.id, "1.still");
    await fs.rm(file);
    await fs.symlink(secret, file);
    const res = await s.still(page!.id);
    expect([res.status, (await res.text()).includes("secret")]).toEqual([404, false]);
  });
});

describe("during the run", () => {
  it("a picture is ready first, and the next snapshot says that the small copy is there", async (t) => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const h = await filesHub({ stillTools: fakeStills(async ({ kind }) => (await gate, small(kind))).tools });
    t.onTestFinished(h.close);
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const run = await h.start(async (dir) => {
      await fs.writeFile(path.join(dir, "home.png"), png(1));
      await finished;
    });
    await expect.poll(async () => (await run.find("home.png"))?.state, POLL).toBe("ready");
    expect(await run.find("home.png")).not.toHaveProperty("still");
    open();
    await expect.poll(async () => (await run.find("home.png"))?.still, POLL).toBe(true);
    expect(await run.find("home.png")).toMatchObject({ state: "ready", version: 1, tint: "#336699" });
    finish();
    expect((await run.end()).message.metadata!.outputs).toMatchObject([{ still: true, version: 1, tint: "#336699" }]);
  }, 20_000);

  it("a reply that was saved before its still copy knows it when the thread is read again", async (t) => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const h = await filesHub({ stillTools: fakeStills(async ({ kind }) => (await gate, small(kind))).tools });
    t.onTestFinished(h.close);
    const run = await h.start((dir) => fs.writeFile(path.join(dir, "a.html"), PAGE));
    const kept = (await run.end()).message.metadata!.outputs![0]!;
    expect(kept).not.toHaveProperty("still");
    open();
    await expect.poll(async () => (await h.view()).messages.at(-1)!.metadata!.outputs![0]!.still, POLL).toBe(true);
  }, 20_000);
});

describe("with filesInReply off", () => {
  it("makes nothing, and says nothing about it", async (t) => {
    const fake = fakeStills(({ kind }) => Promise.resolve(small(kind)));
    const s = await setup(t, fake.tools, false);
    const records = await s.save({ "home.png": png(1), "a.html": PAGE });
    await sleep(60);
    expect(fake.asked).toEqual([]);
    expect(await fs.readdir(path.dirname(s.dir))).toEqual(["outputs"]);
    for (const record of records) expect(s.get(record.id)).not.toHaveProperty("still");
    expect((await s.still(records[0]!.id)).status).toBe(404);
  });
});
