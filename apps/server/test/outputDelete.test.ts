import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GrokBotAdapter } from "@luka-ai-hub/core";
import { createAppServer } from "../src/server.js";

/**
 * Deleting a file from the viewer (ADR 0075 F71, iPhone audit 05 session 03): only the run's
 * own regular file goes. A path that changed since the run, a link, a folder swapped for a
 * link, or a folder is never followed, and a refused delete keeps the row.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function setup() {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-output-delete-"));
  const hubDir = path.join(rootDir, "hub");
  const outside = path.join(rootDir, "outside");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { app, db } = createAppServer({
    adapters: [grok],
    grokBotAdapter: grok,
    hubDir,
    brainDir: path.join(rootDir, "brain"),
    projectsRoot: path.join(rootDir, "projects"),
    extraAllowedRoots: [hubDir],
    getRemoteAddress: () => "127.0.0.1"
  });
  cleanups.push(async () => {
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });
  const req = (pathname: string, init?: RequestInit) =>
    app.fetch(new Request(`http://127.0.0.1:3001${pathname}`, { ...init, headers: { host: "127.0.0.1:3001" } }));
  const runDir = (runId: string) => path.join(hubDir, ".hub", "runs", runId, "outputs");
  /** A file on disk and its row, as a run's final scan leaves them. */
  const add = async (runId: string, relPath: string, body = "x") => {
    const abs = path.join(runDir(runId), relPath);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, body);
    return db.addRunOutput({
      runId, workspaceId: "global", threadId: null, messageId: null, agent: "claude", kind: "report",
      title: path.basename(relPath), filename: path.basename(relPath), relPath, mimeType: "text/markdown",
      sizeBytes: body.length, previewText: null
    });
  };
  const rows = () => db.listRunOutputs().map((o) => o.relPath).sort();
  return { req, db, add, rows, runDir, outside };
}

const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

describe("DELETE /api/outputs/:id", () => {
  it("removes the run's own file and its row, and nothing beside it", async () => {
    const { req, add, rows, runDir } = await setup();
    const a = await add("run-temp-1", "notes/a.md", "keep me apart");
    await add("run-temp-1", "notes/b.md");
    const res = await req(`/api/outputs/${a.id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, removed: "file" });
    expect(await exists(path.join(runDir("run-temp-1"), "notes/a.md"))).toBe(false);
    expect(await exists(path.join(runDir("run-temp-1"), "notes/b.md"))).toBe(true);
    expect(rows()).toEqual(["notes/b.md"]);
  });

  it("takes only the row when the file has moved since the run, and leaves the moved file", async () => {
    const { req, add, rows, runDir } = await setup();
    const a = await add("run-temp-2", "a.md");
    await fs.rename(path.join(runDir("run-temp-2"), "a.md"), path.join(runDir("run-temp-2"), "renamed.md"));
    const res = await req(`/api/outputs/${a.id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, removed: "record" });
    expect(await exists(path.join(runDir("run-temp-2"), "renamed.md"))).toBe(true);
    expect(rows()).toEqual([]);
  });

  it("never follows a folder that was swapped for a link after the run", async () => {
    const { req, add, rows, runDir, outside } = await setup();
    const a = await add("run-temp-3", "shots/a.md");
    // The same name waits outside; the run's folder now points there.
    await fs.writeFile(path.join(outside, "a.md"), "not the hub's");
    await fs.rm(path.join(runDir("run-temp-3"), "shots"), { recursive: true });
    await fs.symlink(outside, path.join(runDir("run-temp-3"), "shots"));
    const res = await req(`/api/outputs/${a.id}`, { method: "DELETE" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/left a\.md in place/);
    expect(await fs.readFile(path.join(outside, "a.md"), "utf8")).toBe("not the hub's");
    expect(rows()).toEqual(["shots/a.md"]);
    // Nor is it read through that link.
    expect((await req(`/api/outputs/${a.id}/content`)).status).toBe(403);
  });

  it("never removes a link or what it points at", async () => {
    const { req, add, rows, runDir, outside } = await setup();
    const a = await add("run-temp-4", "a.md");
    await fs.writeFile(path.join(outside, "target.md"), "protected");
    await fs.rm(path.join(runDir("run-temp-4"), "a.md"));
    await fs.symlink(path.join(outside, "target.md"), path.join(runDir("run-temp-4"), "a.md"));
    const res = await req(`/api/outputs/${a.id}`, { method: "DELETE" });
    expect(res.status).toBe(409);
    expect(await exists(path.join(runDir("run-temp-4"), "a.md"))).toBe(true);
    expect(await fs.readFile(path.join(outside, "target.md"), "utf8")).toBe("protected");
    expect(rows()).toEqual(["a.md"]);
  });

  it("never removes a folder that took the file's place", async () => {
    const { req, add, rows, runDir } = await setup();
    const a = await add("run-temp-5", "a.md");
    await fs.rm(path.join(runDir("run-temp-5"), "a.md"));
    await fs.mkdir(path.join(runDir("run-temp-5"), "a.md"));
    await fs.writeFile(path.join(runDir("run-temp-5"), "a.md", "inner.md"), "inside");
    expect((await req(`/api/outputs/${a.id}`, { method: "DELETE" })).status).toBe(409);
    expect(await exists(path.join(runDir("run-temp-5"), "a.md", "inner.md"))).toBe(true);
    expect(rows()).toEqual(["a.md"]);
  });

  it("answers 404 for a row that is already gone, and deletes once", async () => {
    const { req, add } = await setup();
    const a = await add("run-temp-6", "a.md");
    expect((await req(`/api/outputs/${a.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await req(`/api/outputs/${a.id}`, { method: "DELETE" })).status).toBe(404);
  });
});
