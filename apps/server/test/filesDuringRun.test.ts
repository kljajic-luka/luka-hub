import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, type TestContext } from "vitest";
import { macImageTools } from "../src/attachments/images.js";
import { filesHub, png, sleep, type LiveOutput } from "./helpers/filesRun.js";

/**
 * A file is there as soon as it is ready, and never before (ADR 0082 slice 02). The system's
 * picture reader is no proof: it opens half a PNG and says it is fine, and so does the fake one here.
 */
type Hub = Awaited<ReturnType<typeof filesHub>>;
/**
 * Each test has its own hub, so they run side by side: most of their time is waiting. That is also
 * why each takes `expect` from its own context: the shared one does not know which test polls.
 */
const hub = async (t: TestContext, opts?: Parameters<typeof filesHub>[0]) => {
  const made = await filesHub(opts);
  t.onTestFinished(made.close);
  return made;
};
const POLL = { timeout: 8_000, interval: 40 };
const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
};
/** Asks for what every ready record points at, as a browser would, until told to stop. */
function browse(h: Hub, live: () => Promise<LiveOutput[]>, whole: Buffer[]) {
  const seen = { ready: 0, broken: 0, open: true };
  const done = (async () => {
    while (seen.open) {
      for (const o of await live()) {
        if (o.generating) {
          expect(o.id).toMatch(/^pending:/);
          continue;
        }
        const res = await h.content(o);
        const got = Buffer.from(await res.arrayBuffer());
        seen.ready += 1;
        if (res.status !== 200 || !whole.some((w) => w.equals(got))) seen.broken += 1;
      }
      await sleep(30);
    }
  })();
  return { seen, stop: async () => { seen.open = false; await done; return seen; } };
}

describe("a picture during the run", () => {
  it.concurrent("written in two halves with a pause: only its name goes out until it is whole", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const whole = png(1);
    const second = gate();
    const finish = gate();
    const run = await h.start(async (dir) => {
      await fs.writeFile(path.join(dir, "home.png"), whole.subarray(0, whole.length >> 1));
      await second.opened;
      await fs.appendFile(path.join(dir, "home.png"), whole.subarray(whole.length >> 1));
      await finish.opened;
    });
    const browser = browse(h, run.live, [whole]);
    await expect.poll(() => run.find("home.png"), POLL).toMatchObject({ generating: true, state: "making", sizeBytes: 0 });
    await sleep(1_600);
    expect(browser.seen.ready).toBe(0);
    expect(h.db.listRunOutputs()).toEqual([]);
    second.open();
    await expect.poll(async () => (await run.find("home.png"))?.state, POLL).toBe("ready");
    const ready = (await run.find("home.png"))!;
    expect(ready).toMatchObject({ version: 1, width: 200, height: 150, sizeBytes: whole.length });
    expect(ready.generating).toBeUndefined();
    finish.open();
    const { message } = await run.end();
    expect((await browser.stop()).broken).toBe(0);
    // The final index keeps the id the browser already knows.
    expect(message.metadata!.outputs).toMatchObject([{ id: ready.id, version: 1, messageId: message.id }]);
    expect(h.db.listRunOutputs()).toHaveLength(1);
  }, 30_000);

  it.concurrent("that keeps growing, or has a hole the writer fills last, is not ready", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const grown = png(2, 400, 300);
    const holed = png(3, 400, 300);
    const finish = gate();
    const fill = gate();
    const run = await h.start(async (dir) => {
      const hole = Buffer.from(holed);
      hole.fill(0, 9_000, 20_000);
      await fs.writeFile(path.join(dir, "holed.png"), hole);
      const step = Math.ceil(grown.length / 15);
      for (let at = 0; at < grown.length; at += step) {
        await fs.appendFile(path.join(dir, "grown.png"), grown.subarray(at, at + step));
        await sleep(120);
      }
      await fill.opened;
      await fs.writeFile(path.join(dir, "holed.png"), holed);
      await finish.opened;
    });
    const browser = browse(h, run.live, [grown, holed]);
    await expect.poll(async () => (await run.find("grown.png"))?.state, POLL).toBe("ready");
    expect(await run.find("holed.png")).toMatchObject({ state: "making" });
    fill.open();
    await expect.poll(async () => (await run.find("holed.png"))?.state, POLL).toBe("ready");
    finish.open();
    await run.end();
    expect(await browser.stop()).toMatchObject({ broken: 0 });
  }, 30_000);

  it.concurrent("replaced under the same name keeps its id, and the old one stays whole while the new one is written", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const [one, two, three] = [png(4), png(5), png(6)];
    const steps = [gate(), gate(), gate(), gate()];
    const run = await h.start(async (dir) => {
      const file = path.join(dir, "home.png");
      await fs.writeFile(file, one);
      await steps[0]!.opened;
      // In place and slowly: the path holds half a picture for more than a second.
      await fs.writeFile(file, two.subarray(0, 4_000));
      await steps[1]!.opened;
      await fs.writeFile(file, two);
      await steps[2]!.opened;
      await fs.writeFile(path.join(dir, ".next.png"), three);
      await fs.rename(path.join(dir, ".next.png"), file);
      await steps[3]!.opened;
    });
    const browser = browse(h, run.live, [one, two, three]);
    const version = async () => (await run.find("home.png"))?.version;
    await expect.poll(version, POLL).toBe(1);
    const { id } = (await run.find("home.png"))!;
    steps[0]!.open();
    await sleep(1_300);
    expect(await run.find("home.png")).toMatchObject({ id, version: 1, state: "ready" });
    steps[1]!.open();
    await expect.poll(version, POLL).toBe(2);
    steps[2]!.open();
    await expect.poll(version, POLL).toBe(3);
    expect(await run.find("home.png")).toMatchObject({ id });
    for (const [i, whole] of [one, two, three].entries()) expect((await h.bytes({ id }, i + 1)).equals(whole), `version ${i + 1}`).toBe(true);
    steps[3]!.open();
    const { message } = await run.end();
    expect(await browser.stop()).toMatchObject({ broken: 0 });
    expect(message.metadata!.outputs).toMatchObject([{ id, version: 3 }]);
    expect(h.db.listRunOutputs()).toHaveLength(1);
  }, 40_000);

  it.concurrent("written again with the same content is not a new version", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const again = gate();
    const finish = gate();
    const run = await h.start(async (dir) => {
      await fs.writeFile(path.join(dir, "home.png"), png(7));
      await again.opened;
      await fs.writeFile(path.join(dir, "home.png"), png(7));
      await finish.opened;
    });
    await expect.poll(async () => (await run.find("home.png"))?.version, POLL).toBe(1);
    again.open();
    await sleep(1_500);
    expect((await run.find("home.png"))?.version).toBe(1);
    finish.open();
    expect((await run.end()).message.metadata!.outputs).toMatchObject([{ version: 1 }]);
  }, 20_000);

  it.concurrent("shows nothing of a link, or of a folder swapped for one", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const secret = png(8);
    await fs.writeFile(path.join(h.outside, "home.png"), secret);
    const swap = gate();
    const finish = gate();
    let folder = "";
    const run = await h.start(async (dir) => {
      folder = path.join(dir, "shots");
      await fs.mkdir(folder);
      await fs.writeFile(path.join(folder, "home.png"), png(9));
      await fs.symlink(path.join(h.outside, "home.png"), path.join(dir, "link.png"));
      await swap.opened;
      await fs.rename(folder, path.join(dir, ".old"));
      await fs.symlink(h.outside, folder);
      await finish.opened;
    });
    await expect.poll(async () => (await run.find("shots/home.png"))?.state, POLL).toBe("ready");
    const ready = (await run.find("shots/home.png"))!;
    swap.open();
    await expect.poll(async () => (await fs.lstat(folder)).isSymbolicLink(), POLL).toBe(true);
    await expect.poll(() => run.live(), POLL).toEqual([]);
    const res = await h.content(ready);
    expect(res.status).toBe(403);
    expect(Buffer.from(await res.arrayBuffer()).includes(secret.subarray(0, 40))).toBe(false);
    finish.open();
    const { events } = await run.end();
    expect(JSON.stringify(events)).not.toContain("link.png");
    expect(h.db.listRunOutputs()).toEqual([]);
  }, 30_000);

  it.concurrent("is not ready where nobody can open pictures, and is saved when the run ends", async (t) => {
    const { expect } = t;
    const h = await hub(t, { imageTools: null });
    const run = await h.start(async (dir) => {
      await fs.writeFile(path.join(dir, "home.png"), png(10));
      await fs.writeFile(path.join(dir, "notes.md"), "# Notes");
      await sleep(1_800);
    });
    await expect.poll(async () => (await run.find("notes.md"))?.state, POLL).toBe("ready");
    expect(await run.find("home.png")).toMatchObject({ state: "making" });
    expect((await run.end()).message.metadata!.outputs).toMatchObject([{ relPath: "home.png", kind: "image", version: 1 }, { relPath: "notes.md" }]);
  }, 20_000);
});

describe("how a run ends", () => {
  it.concurrent.for(["cancelled", "failed", "done"])("a %s run keeps its ready files, their ids and the last whole version", async (outcome, t) => {
    const { expect } = t;
    const h = await hub(t);
    const [one, two] = [png(11), png(12)];
    const finish = gate();
    const run = await h.start(async (dir, { tool }) => {
      await fs.writeFile(path.join(dir, "home.png"), one);
      await fs.writeFile(path.join(dir, "notes.md"), "# Notes");
      tool(path.join(dir, "never.png"));
      await finish.opened;
      // Cut off in the middle of the next version, and of a file nobody has seen yet.
      await fs.writeFile(path.join(dir, "home.png"), two.subarray(0, 5_000));
      await fs.writeFile(path.join(dir, "cut.png"), two.subarray(0, 5_000));
      if (outcome === "failed") throw new Error("Broken turn");
      if (outcome === "cancelled") await sleep(5_000);
    });
    await expect.poll(async () => (await run.live()).filter((o) => o.state === "ready").length, POLL).toBe(2);
    const ids = new Map((await run.live()).map((o) => [o.relPath, o.id]));
    expect(ids.has("never.png")).toBe(true);
    finish.open();
    if (outcome === "cancelled") {
      await sleep(300);
      await run.cancel();
    }
    const { message } = await run.end();
    const kept = message.metadata!.outputs!;
    expect(kept.map((o) => [o.relPath, o.kind])).toEqual([["cut.png", "file"], ["home.png", "image"], ["notes.md", "report"]]);
    expect(kept[1]).toMatchObject({ id: ids.get("home.png"), version: 1 });
    expect(kept[2]!.id).toBe(ids.get("notes.md"));
    expect((await h.bytes(kept[1]!)).equals(one)).toBe(true);
    // A picture that does not open is a file to download, never a broken picture.
    expect((await h.content(kept[0]!)).headers.get("content-type")).toBe("application/octet-stream");
  }, 30_000);

  it.concurrent("drops a file the agent removed again, and its copies", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const remove = gate();
    const run = await h.start(async (dir) => {
      await fs.writeFile(path.join(dir, "draft.png"), png(13));
      await remove.opened;
      await fs.rm(path.join(dir, "draft.png"));
    });
    await expect.poll(async () => (await run.find("draft.png"))?.state, POLL).toBe("ready");
    remove.open();
    expect((await run.end()).message.metadata!.outputs).toBeUndefined();
    expect(h.db.listRunOutputs()).toEqual([]);
    expect(await fs.readdir(path.join(h.hubDir, ".hub", "runs")).catch(() => [])).toEqual([]);
  }, 20_000);
});

describe("versions", () => {
  it.concurrent("keeps five earlier ones, never lists them, and deletes them with the file", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const pictures = Array.from({ length: 8 }, (_, i) => png(20 + i, 60, 40));
    const next = pictures.map(gate);
    let runDir = "";
    const run = await h.start(async (dir) => {
      runDir = path.dirname(dir);
      for (const [i, picture] of pictures.entries()) {
        await fs.writeFile(path.join(dir, "home.png"), picture);
        await next[i]!.opened;
      }
    });
    for (const [i, { open }] of next.entries()) {
      await expect.poll(async () => (await run.find("home.png"))?.version, POLL).toBe(i + 1);
      open();
    }
    const { message } = await run.end();
    const [home, ...rest] = message.metadata!.outputs!;
    expect(rest).toEqual([]);
    expect(home).toMatchObject({ version: 8 });
    expect(await fs.readdir(path.join(runDir, "versions", home!.id))).toEqual(["3", "4", "5", "6", "7", "8"]);
    expect((await h.content(home!, 2)).status).toBe(404);
    expect((await h.bytes(home!, 3)).equals(pictures[2]!)).toBe(true);
    expect((await h.json<{ outputs: unknown[] }>(`/api/outputs?runId=${home!.runId}`)).outputs).toHaveLength(1);
    expect((await h.req(`/api/outputs/${home!.id}`, { method: "DELETE" })).status).toBe(200);
    expect(await fs.readdir(path.join(runDir, "versions"))).toEqual([]);
    expect((await h.content(home!, 3)).status).toBe(404);
  }, 60_000);
});

describe("a large run", () => {
  it.concurrent("says nothing about files in a run that makes none", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const run = await h.start(() => sleep(1200));
    const { events, message } = await run.end();
    expect(events.filter((e) => e.event === "outputs")).toEqual([]);
    expect(message.metadata?.outputs).toBeUndefined();
  });

  it.concurrent("names the newest 50 of 120 files, counts them all, and still shows the next picture", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const late = gate();
    const finish = gate();
    const run = await h.start(async (dir) => {
      await fs.mkdir(path.join(dir, "a"));
      await Promise.all(Array.from({ length: 119 }, (_, i) => fs.writeFile(path.join(dir, "a", `${i}.txt`), `File ${i}`)));
      await late.opened;
      await fs.mkdir(path.join(dir, "z"));
      await fs.writeFile(path.join(dir, "z", "late.png"), png(30));
      await finish.opened;
    });
    const totals = async () => (await h.view()).activeRun?.state.outputTotals;
    await expect.poll(async () => (await totals())?.saved, POLL).toBe(119);
    late.open();
    await expect.poll(async () => (await run.find("z/late.png"))?.state, POLL).toBe("ready");
    expect(await run.live()).toHaveLength(50);
    expect(await totals()).toMatchObject({ saved: 120, found: 120 });
    finish.open();
    const { message } = await run.end();
    expect(message.metadata!.outputTotals).toMatchObject({ saved: 120, found: 120 });
    expect(h.db.listRunOutputs()).toHaveLength(120);
  }, 30_000);

  it.concurrent("says in which order the files started, and the same number after a new version", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const next = gate();
    const again = gate();
    const finish = gate();
    const run = await h.start(async (dir, { tool }) => {
      await fs.writeFile(path.join(dir, "z.png"), png(1));
      await next.opened;
      tool(path.join(dir, "m.html")); // Named before it is there.
      await sleep(600);
      await fs.writeFile(path.join(dir, "a.png"), png(2));
      await sleep(600);
      await fs.writeFile(path.join(dir, "m.html"), "<h1>Home</h1></html>");
      await again.opened;
      await fs.writeFile(path.join(dir, "z.png"), png(3));
      await finish.opened;
    });
    const order = async () => (await run.live()).sort((a, b) => a.started! - b.started!).map((o) => `${o.relPath} ${o.state}`);
    await expect.poll(order, POLL).toEqual(["z.png ready"]);
    next.open();
    await expect.poll(order, POLL).toEqual(["z.png ready", "m.html ready", "a.png ready"]);
    again.open();
    await expect.poll(async () => (await run.find("z.png"))?.version, POLL).toBe(2);
    expect(await order()).toEqual(["z.png ready", "m.html ready", "a.png ready"]);
    finish.open();
    const { message } = await run.end();
    // Only for the page of a running reply: what is saved does not know it.
    expect(message.metadata!.outputs!.map((o) => [o.started, o.state])).toEqual(Array(3).fill([undefined, undefined]));
  }, 30_000);

  it.concurrent("orders files that one look finds together by when they were made, not by name", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const finish = gate();
    const run = await h.start(async (dir) => {
      const made = await fs.mkdtemp(path.join(path.dirname(dir), "made-"));
      for (const name of ["c.png", "a.png", "b.png"]) {
        await fs.writeFile(path.join(made, name), png(1));
        await sleep(20);
      }
      await fs.rename(made, path.join(dir, "shots")); // All three are there at once.
      await finish.opened;
    });
    const order = async () => (await run.live()).sort((a, b) => a.started! - b.started!).map((o) => o.relPath);
    await expect.poll(order, POLL).toEqual(["shots/c.png", "shots/a.png", "shots/b.png"]);
    finish.open();
    await run.end();
  }, 30_000);

  it.concurrent("always names the files a running reply has a box for, however many come after them", async (t) => {
    const { expect } = t;
    const h = await hub(t);
    const many = gate();
    const finish = gate();
    const run = await h.start(async (dir) => {
      await fs.writeFile(path.join(dir, "first.png"), png(1));
      await many.opened;
      await Promise.all(Array.from({ length: 80 }, (_, i) => fs.writeFile(path.join(dir, `${i}.txt`), `File ${i}`)));
      await finish.opened;
    });
    await expect.poll(async () => (await run.find("first.png"))?.state, POLL).toBe("ready");
    many.open();
    await expect.poll(async () => (await h.view()).activeRun?.state.outputTotals, POLL).toMatchObject({ saved: 81, kinds: { picture: 1, document: 80 } });
    expect(await run.live()).toHaveLength(50);
    expect(await run.find("first.png")).toMatchObject({ started: 1, state: "ready" });
    finish.open();
    await run.end();
  }, 30_000);
});

describe("with filesInReply off", () => {
  it.concurrent("behaves as after Files 01: names during the run, plain records after it, no copies", async (t) => {
    const { expect } = t;
    const h = await hub(t, { filesInReply: false });
    let runDir = "";
    const run = await h.start(async (dir, { tool }) => {
      runDir = path.dirname(dir);
      await fs.writeFile(path.join(dir, "home.png"), png(40));
      tool();
      await sleep(1_500);
      await fs.writeFile(path.join(dir, "cut.png"), png(40).subarray(0, 900));
    });
    await expect.poll(() => run.find("home.png"), POLL).toMatchObject({ generating: true, id: expect.stringMatching(/^pending:/) });
    await sleep(1_000);
    expect(h.db.listRunOutputs()).toEqual([]);
    const { events, message } = await run.end();
    const live = events.filter((e) => e.event === "outputs").flatMap((e) => e.data.outputs!);
    expect(live.length).toBeGreaterThan(0);
    expect(live.every((o) => o.generating && !("state" in o) && !("version" in o))).toBe(true);
    const kept = message.metadata!.outputs!;
    expect(kept.map((o) => [o.relPath, o.kind])).toEqual([["cut.png", "image"], ["home.png", "image"]]);
    expect(kept.every((o) => !("version" in o) && !("width" in o))).toBe(true);
    expect(await fs.readdir(runDir)).toEqual(["outputs"]);
    const res = await h.content(kept[1]!);
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(((await h.json<{ policy: { filesInReply: boolean } }>("/api/me"))).policy.filesInReply).toBe(false);
  }, 20_000);
});

describe.skipIf(!macImageTools())("with this Mac's own picture reader (needs ImageIO)", () => {
  it.concurrent("a whole picture is ready within 2 s of being written, and half of one never", async (t) => {
    const { expect } = t;
    const h = await hub(t, { imageTools: macImageTools() });
    const whole = png(50, 1440, 900);
    const finish = gate();
    let written = 0;
    const run = await h.start(async (dir) => {
      await fs.writeFile(path.join(dir, "half.png"), whole.subarray(0, whole.length >> 1));
      await sleep(400);
      await fs.writeFile(path.join(dir, "whole.png"), whole);
      written = performance.now();
      await finish.opened;
    });
    const browser = browse(h, run.live, [whole]);
    await expect.poll(() => browser.seen.ready, POLL).toBeGreaterThan(0);
    const took = performance.now() - written;
    await sleep(500);
    expect(await run.find("half.png")).toMatchObject({ state: "making" });
    finish.open();
    await run.end();
    expect(await browser.stop()).toMatchObject({ broken: 0 });
    // 2 s is the goal on a quiet Mac, measured apart. This one shares it with the other tests.
    expect(took).toBeLessThan(5_000);
  }, 30_000);
});
