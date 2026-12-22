import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GrokBotAdapter } from "@luka-ai-hub/core";
import { getRunOutputsDir, indexRunOutputs } from "../src/outputs.js";
import { createAppServer } from "../src/server.js";

/**
 * Every file of a run gets a record, and a link opens only through one (ADR 0082 slice 01):
 * a link out of the folder, a replaced folder, a hidden name and another thread's run stay closed.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function setup() {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-reply-files-"));
  const hubDir = path.join(rootDir, "hub");
  const outside = path.join(rootDir, "outside");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { app, db } = createAppServer({
    adapters: [grok], grokBotAdapter: grok, hubDir, brainDir: path.join(rootDir, "brain"),
    projectsRoot: path.join(rootDir, "projects"), extraAllowedRoots: [hubDir], getRemoteAddress: () => "127.0.0.1"
  });
  cleanups.push(async () => {
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });
  const thread = (title: string) => db.createThread({ workspaceId: "global", title, activeAgent: "claude", mode: "ask" });
  const mine = thread("Mine");
  const runId = "run-files-1";
  const dir = getRunOutputsDir(hubDir, runId);
  const write = async (...paths: string[]) => {
    for (const rel of paths) {
      await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await fs.writeFile(path.join(dir, rel), `# ${rel}`);
    }
  };
  const get = (pathname: string) =>
    app.fetch(new Request(`http://127.0.0.1:3001${pathname}`, { headers: { host: "127.0.0.1:3001" } }));
  /** What a click on a link to this path asks the hub. */
  const lookUp = async (rel: string, threadId = mine.id, run = runId) => {
    const res = await get(`/api/outputs?${new URLSearchParams({ threadId, runId: run, path: rel }).toString()}`);
    return ((await res.json()) as { outputs: Array<{ id: string; relPath: string; missing?: boolean }> }).outputs;
  };
  const index = () => indexRunOutputs({ hubDir, db, runId, workspaceId: "global", threadId: mine.id, messageId: "m1", agent: "claude" });
  return { db, dir, outside, mine, other: thread("Other"), write, get, lookUp, index };
}

describe("indexing a run's files", () => {
  it("saves all 106, the top folder first, then folder by folder in natural order", async () => {
    const { index, write } = await setup();
    await write("Start-Here.html", "Handoff.zip", ...Array.from({ length: 103 }, (_, i) => `Plan/sessions/S${i + 1}.md`), "a/b/c/d/deep.md");
    const { records, found } = await index();
    expect(found).toBe(106);
    const paths = records.map((r) => r.relPath);
    expect(paths).toHaveLength(106);
    expect(paths.slice(0, 5)).toEqual(["Handoff.zip", "Start-Here.html", "a/b/c/d/deep.md", "Plan/sessions/S1.md", "Plan/sessions/S2.md"]);
    expect(paths.at(-1)).toBe("Plan/sessions/S103.md");
  });

  it("stops at 500 records, keeps the top folder's files and says how many there were", async () => {
    const { index, write } = await setup();
    await write(...Array.from({ length: 509 }, (_, i) => `a/${i}.txt`), "z-start.html");
    const { records, found } = await index();
    expect(records).toHaveLength(500);
    expect(found).toBe(510);
    expect(records[0]!.relPath).toBe("z-start.html");
  });

  it("leaves node_modules, hidden files and links out of the records and the count", async () => {
    const { dir, index, outside, write } = await setup();
    await write("a.md", ".env", ".cache/b.md", "node_modules/pkg/index.js", "app/node_modules/pkg/index.js");
    await fs.writeFile(path.join(outside, "secret.md"), "secret");
    await fs.symlink(path.join(outside, "secret.md"), path.join(dir, "link.md"));
    await fs.symlink(outside, path.join(dir, "linked"));
    const { records, found } = await index();
    expect(records.map((r) => r.relPath)).toEqual(["a.md"]);
    expect(found).toBe(1);
  });

  it("removes an empty outputs folder, and never one that still holds something", async () => {
    const { dir, index, write } = await setup();
    await write("node_modules/pkg/index.js");
    expect(await index()).toEqual({ records: [], found: 0 });
    expect(await fs.readFile(path.join(dir, "node_modules/pkg/index.js"), "utf8")).toContain("index.js");
    await fs.rm(path.join(dir, "node_modules"), { recursive: true });
    await index();
    await expect(fs.lstat(dir)).rejects.toThrow(/ENOENT/);
  });

  it("knows clips, PDFs and packages by type, still sends them as plain bytes, and reads only a report's start", async () => {
    const { get, index, write, dir } = await setup();
    await write("a.mp4", "b.mov", "c.webm", "d.pdf", "e.zip", "f.bin");
    await fs.writeFile(path.join(dir, "g.log"), "x".repeat(20_000));
    const { records } = await index();
    expect(records.map((r) => [r.kind, r.mimeType])).toEqual([
      ["file", "video/mp4"], ["file", "video/quicktime"], ["file", "video/webm"], ["file", "application/pdf"],
      ["file", "application/zip"], ["file", "application/octet-stream"], ["report", "text/plain; charset=utf-8"]
    ]);
    expect(records.at(-1)!.previewText).toBe(`${"x".repeat(397)}...`);
    expect((await get(`/api/outputs/${records[0]!.id}/content`)).headers.get("content-type")).toBe("application/octet-stream");
  });
});

describe("a link in a reply", () => {
  it("finds the saved file of this thread by run and path", async () => {
    const { get, index, lookUp, write } = await setup();
    await write("Plan/home 1.png", "Plan/home 2.png");
    await index();
    const [hit, ...rest] = await lookUp("Plan/home 2.png");
    expect(rest).toEqual([]);
    expect(hit).toMatchObject({ relPath: "Plan/home 2.png" });
    expect(hit!.missing).toBeUndefined();
    expect((await get(`/api/outputs/${hit!.id}/content`)).status).toBe(200);
  });

  it("stays closed for another thread and another run", async () => {
    const { index, lookUp, mine, other, write } = await setup();
    await write("a.md");
    await index();
    expect(await lookUp("a.md", other.id)).toEqual([]);
    expect(await lookUp("a.md", mine.id, "run-files-2")).toEqual([]);
  });

  it("stays closed for hidden names, links and paths that climb out of the folder", async () => {
    const { dir, index, lookUp, outside, write } = await setup();
    await write("a.md", ".env", ".hidden/b.md");
    await fs.writeFile(path.join(outside, "secret.md"), "secret");
    await fs.symlink(path.join(outside, "secret.md"), path.join(dir, "link.md"));
    await index();
    for (const rel of [".env", ".hidden/b.md", "link.md", "../../../../outside/secret.md", "./a.md", "Plan/../a.md", path.join(dir, "a.md")]) {
      expect(await lookUp(rel), rel).toEqual([]);
    }
  });

  it("closes when the file or its folder is replaced with a link after the run", async () => {
    const { dir, get, index, lookUp, outside, write } = await setup();
    await write("shots/a.md", "b.md");
    await index();
    await fs.writeFile(path.join(outside, "a.md"), "not the run's");
    await fs.rm(path.join(dir, "shots"), { recursive: true });
    await fs.symlink(outside, path.join(dir, "shots"));
    await fs.rm(path.join(dir, "b.md"));
    await fs.symlink(path.join(outside, "a.md"), path.join(dir, "b.md"));
    for (const rel of ["shots/a.md", "b.md"]) {
      const [hit] = await lookUp(rel);
      expect(hit!.missing, rel).toBe(true);
      const res = await get(`/api/outputs/${hit!.id}/content`);
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("not the run's");
    }
  });

  it("does not loosen the workspace file route, which refuses every hub path", async () => {
    const { get, index, mine, write } = await setup();
    await write("a.md");
    await index();
    const file = new URLSearchParams({ threadId: mine.id, filePath: ".hub/runs/run-files-1/outputs/a.md" });
    expect((await get(`/api/git/file?${file.toString()}`)).status).toBe(400);
  });
});
