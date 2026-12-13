import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GrokBotAdapter,
  RepoHubStore,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { HubDatabase } from "../src/db.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";

class MockAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  constructor(readonly id: string, readonly displayName: string, readonly stub = false) {}
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    return { agent: this.id, text: `mock:${req.prompt}` };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    yield { type: "delta", agent: this.id, text: `mock:${req.prompt}` };
    yield { type: "done", agent: this.id };
  }
  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}):${payload.output}` };
  }
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function startStorageServer(opts: Partial<AppServerDeps> = {}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-st-"));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "brain");
  const projectsRoot = path.join(rootDir, "projects");
  const repoDir = path.join(projectsRoot, "demo-repo");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });
  await fs.mkdir(repoDir, { recursive: true });
  await fs.writeFile(path.join(repoDir, "keep.txt"), "workspace-sentinel", "utf8");

  const store = new RepoHubStore(hubDir);
  await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { server, db } = createAppServer({
    adapters: [new MockAdapter("claude", "Claude Code"), grok],
    contextStore: store,
    hubDir,
    grokBotAdapter: grok,
    brainDir,
    projectsRoot,
    dbPath: path.join(rootDir, "hub.sqlite"),
    ...opts
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await fs.rm(rootDir, { recursive: true, force: true });
  });

  const ws = db.upsertWorkspace({ id: "ws_1", name: "Demo", path: repoDir, kind: "repo", defaultAgent: "claude" });
  const t1 = db.createThread({ workspaceId: ws.id, title: "T1", activeAgent: "claude" });
  const t2 = db.createThread({ workspaceId: ws.id, title: "T2", activeAgent: "claude" });
  return { baseUrl: `http://127.0.0.1:${port}`, db, hubDir, repoDir, ws, t1, t2, rootDir };
}

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

describe("private resumable attachment storage (PR 2)", () => {
  it("gates all storage routes off with 404 when flag is disabled and leaves .hub/attachments uncreated", async () => {
    const { baseUrl, hubDir, ws } = await startStorageServer({ attachmentsEnabled: false });

    expect((await fetch(`${baseUrl}/api/attachments/storage`)).status).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/uploads`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: ws.id, filename: "a.txt", expectedBytes: 5 })
        })
      ).status
    ).toBe(404);
    await expect(fs.access(path.join(hubDir, ".hub", "attachments"))).rejects.toThrow();

    // Ordinary JSON bodyLimit (2 MiB) remains enforced
    const oversizedJson = JSON.stringify({ text: "x".repeat(2 * 1024 * 1024 + 100) });
    const bigRes = await fetch(`${baseUrl}/api/threads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversizedJson
    });
    expect(bigRes.status).toBe(413);
  });

  it("enforces exact size limits, 1 byte over, and rejects video extensions/MIME", async () => {
    const { baseUrl, ws } = await startStorageServer({
      attachmentsEnabled: true,
      attachmentsStorage: { maxFileBytes: 1024 }
    });

    const exact = await fetch(`${baseUrl}/api/attachments/uploads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: ws.id,
        filename: "exact.bin",
        mimeType: "application/octet-stream",
        expectedBytes: 1024
      })
    });
    expect(exact.status).toBe(201);

    const over = await fetch(`${baseUrl}/api/attachments/uploads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: ws.id,
        filename: "over.bin",
        mimeType: "application/octet-stream",
        expectedBytes: 1025
      })
    });
    expect(over.status).toBe(413);

    const vidMime = await fetch(`${baseUrl}/api/attachments/uploads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: ws.id,
        filename: "clip.bin",
        mimeType: "video/mp4",
        expectedBytes: 100
      })
    });
    expect(vidMime.status).toBe(415);

    const vidExt = await fetch(`${baseUrl}/api/attachments/uploads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: ws.id,
        filename: "movie.mov",
        mimeType: "application/octet-stream",
        expectedBytes: 100
      })
    });
    expect(vidExt.status).toBe(415);
  });

  it("supports resumable chunked uploads, offset recovery, digest verification, idempotent keys, and private permissions", async () => {
    const { baseUrl, hubDir, repoDir, ws, t1, t2 } = await startStorageServer({
      attachmentsEnabled: true
    });
    const payload = Buffer.from("Hello world across two resumable chunks!!", "utf8");
    const part1 = payload.subarray(0, 15);
    const part2 = payload.subarray(15);
    const digest = sha256(payload);

    // 1. Init with clientUploadKey
    const initRes = await fetch(`${baseUrl}/api/attachments/uploads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: ws.id,
        threadId: t1.id,
        filename: "../../evil\x00path/note.txt",
        mimeType: "text/plain",
        expectedBytes: payload.length,
        expectedSha256: digest,
        clientUploadKey: "client-key-1"
      })
    });
    expect(initRes.status).toBe(201);
    const initData = (await initRes.json()) as {
      upload: { id: string; attachmentId: string; filename: string; receivedBytes: number };
    };
    expect(initData.upload.filename).toBe("note.txt");
    const uploadId = initData.upload.id;

    // Duplicate clientUploadKey returns same upload without double-reserving quota
    const dupInit = await fetch(`${baseUrl}/api/attachments/uploads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: ws.id,
        threadId: t1.id,
        filename: "../../evil\x00path/note.txt",
        mimeType: "text/plain",
        expectedBytes: payload.length,
        clientUploadKey: "client-key-1"
      })
    });
    expect(dupInit.status).toBe(200);
    expect(((await dupInit.json()) as { upload: { id: string } }).upload.id).toBe(uploadId);

    // 2. Upload chunk 1
    const c1 = await fetch(`${baseUrl}/api/attachments/uploads/${uploadId}/chunks?workspaceId=${ws.id}&threadId=${t1.id}`, {
      method: "PUT",
      headers: { "x-upload-offset": "0" },
      body: part1
    });
    expect(c1.status).toBe(200);

    // Wrong offset returns 409 with expectedOffset
    const wrong = await fetch(`${baseUrl}/api/attachments/uploads/${uploadId}/chunks?workspaceId=${ws.id}&threadId=${t1.id}`, {
      method: "PUT",
      headers: { "x-upload-offset": "0" },
      body: part2
    });
    expect(wrong.status).toBe(409);
    expect(((await wrong.json()) as { expectedOffset: number }).expectedOffset).toBe(part1.length);

    // Cross-thread access blocked
    expect(
      (await fetch(`${baseUrl}/api/attachments/uploads/${uploadId}?threadId=${t2.id}`)).status
    ).toBe(403);

    // Resume after querying status
    const statusRes = await (
      await fetch(`${baseUrl}/api/attachments/uploads/${uploadId}?workspaceId=${ws.id}&threadId=${t1.id}`)
    ).json() as {
      upload: { receivedBytes: number };
    };
    expect(statusRes.upload.receivedBytes).toBe(part1.length);

    const c2 = await fetch(`${baseUrl}/api/attachments/uploads/${uploadId}/chunks?workspaceId=${ws.id}&threadId=${t1.id}`, {
      method: "PUT",
      headers: { "x-upload-offset": String(statusRes.upload.receivedBytes) },
      body: part2
    });
    expect(c2.status).toBe(200);

    // Complete upload
    const comp = await fetch(`${baseUrl}/api/attachments/uploads/${uploadId}/complete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, threadId: t1.id })
    });
    expect(comp.status).toBe(200);
    const compData = (await comp.json()) as {
      attachment: { id: string; sha256: string; sizeBytes: number };
    };
    expect(compData.attachment.sha256).toBe(digest);
    expect(compData.attachment.sizeBytes).toBe(payload.length);

    // Permissions & location outside repo/worktree
    const attRoot = path.join(hubDir, ".hub", "attachments");
    const dirMode = (await fs.stat(attRoot)).mode & 0o777;
    expect(dirMode).toBe(0o700);
    const blobMode = (await fs.stat(path.join(attRoot, "blobs", `${compData.attachment.id}.bin`))).mode & 0o777;
    expect(blobMode).toBe(0o600);
    expect(await fs.readdir(repoDir)).toEqual(["keep.txt"]);

    // Content route enforces thread scope + nosniff
    expect(
      (await fetch(`${baseUrl}/api/attachments/${compData.attachment.id}/content?threadId=${t2.id}`)).status
    ).toBe(403);
    const contentRes = await fetch(
      `${baseUrl}/api/attachments/${compData.attachment.id}/content?workspaceId=${ws.id}&threadId=${t1.id}`
    );
    expect(contentRes.status).toBe(200);
    expect(contentRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await contentRes.arrayBuffer()).equals(payload)).toBe(true);
  });

  it("rejects digest mismatches, handles concurrent quota races, and warns/pauses cleanly", async () => {
    const { baseUrl, ws } = await startStorageServer({
      attachmentsEnabled: true,
      attachmentsStorage: {
        maxFileBytes: 200,
        warnBytes: 80,
        hardCapBytes: 150
      }
    });

    // Race two 100-byte uploads when hardCap is 150 -> exactly one succeeds (201) and one fails (507)
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/attachments/uploads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: ws.id, filename: "r1.bin", expectedBytes: 100 })
      }),
      fetch(`${baseUrl}/api/attachments/uploads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: ws.id, filename: "r2.bin", expectedBytes: 100 })
      })
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 507]);

    const winner = await (r1.status === 201 ? r1 : r2).json() as {
      upload: { id: string };
      quota: { warning: boolean; paused: boolean; partialUploadBytes: number };
    };
    expect(winner.quota.warning).toBe(true);
    expect(winner.quota.paused).toBe(false);
    expect(winner.quota.partialUploadBytes).toBe(100);

    // Digest mismatch aborts upload and frees reserved quota
    const badBytes = Buffer.alloc(100, 0x41);
    await fetch(`${baseUrl}/api/attachments/uploads/${winner.upload.id}/chunks?workspaceId=${ws.id}`, {
      method: "PUT",
      headers: { "x-upload-offset": "0" },
      body: badBytes
    });
    const badComplete = await fetch(`${baseUrl}/api/attachments/uploads/${winner.upload.id}/complete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, expectedSha256: "0".repeat(64) })
    });
    expect(badComplete.status).toBe(400);

    const quotaAfter = await (await fetch(`${baseUrl}/api/attachments/storage`)).json() as {
      usedBytes: number;
      partialUploadBytes: number;
    };
    expect(quotaAfter.usedBytes).toBe(0);
    expect(quotaAfter.partialUploadBytes).toBe(0);
  });

  it("reconciles crashes on startup, protects all active ref kinds from 24h cleanup, and releases on thread delete without touching workspaces", async () => {
    let nowMs = Date.parse("2026-12-13T10:00:00.000Z");
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-clean-"));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const dbPath = path.join(tmp, "hub.sqlite");
    const storageRoot = path.join(tmp, "attachments");
    const workspaceDir = path.join(tmp, "repo");
    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.writeFile(path.join(workspaceDir, "important.txt"), "keep me", "utf8");

    const db = new HubDatabase(dbPath);
    cleanups.push(async () => db.close());
    db.upsertWorkspace({ id: "ws_c", name: "Clean", path: workspaceDir, kind: "repo", defaultAgent: "claude" });
    const t = db.createThread({ workspaceId: "ws_c", title: "Thread", activeAgent: "claude" });

    const storage = db.openAttachmentStorage(storageRoot, {
      abandonedTtlMs: 24 * 60 * 60 * 1000,
      now: () => nowMs
    });

    // 1. Create an abandoned partial upload + orphan disk files
    const abandoned = await storage.initUpload({
      workspaceId: "ws_c",
      filename: "abandoned.txt",
      expectedBytes: 20
    });
    await storage.appendChunk(abandoned.upload.id, 0, Buffer.from("hello"));
    await fs.writeFile(path.join(storageRoot, "uploads", "upl_orphan_disk.part"), "junk");
    // Simulate crash shortening .part file to 3 bytes
    await fs.truncate(path.join(storageRoot, "uploads", `${abandoned.upload.id}.part`), 3);
    const rec = await storage.reconcileOnStartup();
    expect(rec.reconciledPartSizes).toBe(1);
    expect(rec.removedOrphanFiles).toBe(1);
    expect(storage.getUpload(abandoned.upload.id).receivedBytes).toBe(3);

    // 2. Create 6 referenced blobs (one per protected ref kind) + 1 unreferenced blob
    const refKinds = ["draft", "conflict", "message", "queue", "scheduled_retry", "active_turn"] as const;
    const protectedIds: string[] = [];
    for (const kind of refKinds) {
      const data = Buffer.from(`content-${kind}`);
      const u = await storage.initUpload({
        workspaceId: "ws_c",
        threadId: t.id,
        filename: `${kind}.txt`,
        expectedBytes: data.length
      });
      await storage.appendChunk(u.upload.id, 0, data);
      const done = await storage.completeUpload(u.upload.id);
      storage.addRef({ attachmentId: done.blob.id, refKind: kind, refId: `ref_${kind}`, scope: { workspaceId: "ws_c" } });
      protectedIds.push(done.blob.id);
    }

    const unrefData = Buffer.from("orphan-blob");
    const uUnref = await storage.initUpload({
      workspaceId: "ws_c",
      filename: "unref.txt",
      expectedBytes: unrefData.length
    });
    await storage.appendChunk(uUnref.upload.id, 0, unrefData);
    const unrefDone = await storage.completeUpload(uUnref.upload.id);

    // Deleting referenced blob directly refuses with 409
    await expect(storage.deleteBlob(protectedIds[0]!)).rejects.toMatchObject({ status: 409 });

    // Advance clock +25 hours -> abandoned upload and unreferenced blob purged; all 6 ref kinds survive!
    nowMs += 25 * 60 * 60 * 1000;
    const cleaned = await storage.cleanupExpired(nowMs);
    expect(cleaned.expiredUploads).toBe(1);
    expect(cleaned.purgedBlobs).toBe(1);
    expect(storage.getUpload(abandoned.upload.id).state).toBe("expired");
    expect(() => storage.getBlob(unrefDone.blob.id)).toThrow();
    for (const id of protectedIds) {
      expect(storage.getBlob(id).id).toBe(id);
    }

    expect(storage.releaseThreadRefs(t.id)).toBe(6);
    const cleanedAfterThread = await storage.cleanupExpired(nowMs + 1000);
    expect(cleanedAfterThread.purgedBlobs).toBe(6);
    expect(await fs.readFile(path.join(workspaceDir, "important.txt"), "utf8")).toBe("keep me");
  });

  it("enforces mandatory cross-workspace scope, validates MIME/types/Unicode headers, and isolates disabled chunk limits", async () => {
    // Disabled chunk route uses global 2 MiB limit (not 4 MiB chunk_too_large) and returns 404 for small chunks
    const disabled = await startStorageServer({ attachmentsEnabled: false });
    const disabledBigChunk = await fetch(
      `${disabled.baseUrl}/api/attachments/uploads/upl_fake123456/chunks?workspaceId=${disabled.ws.id}`,
      {
        method: "PUT",
        headers: { "x-upload-offset": "0" },
        body: Buffer.alloc(2 * 1024 * 1024 + 256, 0x41)
      }
    );
    expect(disabledBigChunk.status).toBe(413);
    const disabledBigJson = (await disabledBigChunk.json()) as { error?: string; code?: string };
    expect(disabledBigJson.error).toBe("Request body too large");
    expect(disabledBigJson.code).toBeUndefined();

    const disabledSmallChunk = await fetch(
      `${disabled.baseUrl}/api/attachments/uploads/upl_fake123456/chunks?workspaceId=${disabled.ws.id}`,
      {
        method: "PUT",
        headers: { "x-upload-offset": "0" },
        body: Buffer.from("hi")
      }
    );
    expect(disabledSmallChunk.status).toBe(404);

    // Enabled server strict validation
    const { baseUrl, db, rootDir, ws } = await startStorageServer({ attachmentsEnabled: true });
    const repoB = path.join(rootDir, "repo-b");
    await fs.mkdir(repoB, { recursive: true });
    const wsB = db.upsertWorkspace({ id: "ws_2", name: "Second", path: repoB, kind: "repo", defaultAgent: "claude" });
    const tB = db.createThread({ workspaceId: wsB.id, title: "Foreign", activeAgent: "claude" });

    // Non-string JSON fields return 400 cleanly instead of 500
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/uploads`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: 123, filename: "x.txt", expectedBytes: 5 })
        })
      ).status
    ).toBe(400);

    // Invalid / CRLF MIME types rejected 400
    for (const badMime of ["text/plain\r\nX-Evil: 1", "notamime"]) {
      const badMimeRes = await fetch(`${baseUrl}/api/attachments/uploads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: ws.id, filename: "x.txt", mimeType: badMime, expectedBytes: 5 })
      });
      expect(badMimeRes.status).toBe(400);
    }

    // Unicode filename upload (pre-thread: threadId = null) in ws
    const unicodeName = "Screen Shot — 测试 😀.txt";
    const data = Buffer.from("unicode-attachment-body", "utf8");
    const initRes = await fetch(`${baseUrl}/api/attachments/uploads`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: ws.id,
        filename: unicodeName,
        mimeType: "text/plain; charset=utf-8",
        expectedBytes: data.length,
        clientUploadKey: "unicode-key"
      })
    });
    expect(initRes.status).toBe(201);
    const { upload } = (await initRes.json()) as { upload: { id: string; attachmentId: string } };

    // Missing scope rejected (400) across routes
    expect((await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}`)).status).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}/chunks`, {
          method: "PUT",
          headers: { "x-upload-offset": "0" },
          body: data
        })
      ).status
    ).toBe(400);

    // Foreign workspace threadId against threadId:null upload rejected (403)
    expect(
      (await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}?threadId=${tB.id}`)).status
    ).toBe(403);

    // Upload chunk and verify query/body conflict rejected on /complete (400)
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}/chunks?workspaceId=${ws.id}`, {
          method: "PUT",
          headers: { "x-upload-offset": "0" },
          body: data
        })
      ).status
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}/complete?workspaceId=${ws.id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: wsB.id })
        })
      ).status
    ).toBe(400);

    const completedRes = await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}/complete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id })
    });
    expect(completedRes.status).toBe(200);
    const { attachment } = (await completedRes.json()) as { attachment: { id: string; sha256: string } };

    // Double-complete with mismatched digest fails 400 (never silently returns 200)
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}/complete`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: ws.id, expectedSha256: "f".repeat(64) })
        })
      ).status
    ).toBe(400);

    // Foreign thread / missing scope refused on blob endpoints; legitimate Unicode download returns RFC 5987 header
    expect((await fetch(`${baseUrl}/api/attachments/${attachment.id}`)).status).toBe(400);
    expect((await fetch(`${baseUrl}/api/attachments/${attachment.id}?threadId=${tB.id}`)).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/attachments/${attachment.id}/content?threadId=${tB.id}`)).status).toBe(403);
    const dl = await fetch(`${baseUrl}/api/attachments/${attachment.id}/content?workspaceId=${ws.id}`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("text/plain");
    const disp = dl.headers.get("content-disposition") ?? "";
    expect(disp).toContain("filename*=");
    expect(disp).toContain(encodeURIComponent(unicodeName));
    expect(Buffer.from(await dl.arrayBuffer()).equals(data)).toBe(true);
  });

  it("rejects symlink dirs, truncates oversized .part files on reconcile, handles clientUploadKey edges, and cascades workspace delete & thread move", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-sec-"));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    // 1. Symlinked storage dir rejected
    const symlinkTarget = path.join(tmp, "outside");
    await fs.mkdir(symlinkTarget, { recursive: true });
    const symlinkStorage = path.join(tmp, "att-sym");
    await fs.mkdir(symlinkStorage, { recursive: true });
    await fs.symlink(symlinkTarget, path.join(symlinkStorage, "uploads"));
    const symDb = new HubDatabase(path.join(tmp, "sym.sqlite"));
    cleanups.push(async () => symDb.close());
    const symStore = symDb.openAttachmentStorage(symlinkStorage);
    await expect(symStore.reconcileOnStartup()).rejects.toMatchObject({ code: "invalid_storage_dir" });

    // 2. Oversized .part truncated on reconcile, clientUploadKey conflicts & deleted-blob key reuse
    const storeDb = new HubDatabase(path.join(tmp, "main.sqlite"));
    cleanups.push(async () => storeDb.close());
    const repo1 = path.join(tmp, "r1");
    const repo2 = path.join(tmp, "r2");
    await fs.mkdir(repo1, { recursive: true });
    await fs.mkdir(repo2, { recursive: true });
    const ws1 = storeDb.upsertWorkspace({ id: "ws_1", name: "One", path: repo1, kind: "repo", defaultAgent: "claude" });
    const ws2 = storeDb.upsertWorkspace({ id: "ws_2", name: "Two", path: repo2, kind: "repo", defaultAgent: "claude" });
    const t1 = storeDb.createThread({ workspaceId: ws1.id, title: "MoveMe", activeAgent: "claude" });
    const storageRoot = path.join(tmp, "attachments");
    const store = storeDb.openAttachmentStorage(storageRoot);

    const payload = Buffer.from("exact10b!!", "utf8");
    const digest = sha256(payload);
    const up = await store.initUpload({
      workspaceId: ws1.id,
      threadId: t1.id,
      filename: "t.txt",
      mimeType: "text/plain",
      expectedBytes: payload.length,
      expectedSha256: digest,
      clientUploadKey: "ck-1"
    });
    // clientUploadKey conflict when mimeType or sha256 disagrees
    await expect(
      store.initUpload({
        workspaceId: ws1.id,
        threadId: t1.id,
        filename: "t.txt",
        mimeType: "application/json",
        expectedBytes: payload.length,
        clientUploadKey: "ck-1"
      })
    ).rejects.toMatchObject({ status: 409, code: "upload_key_conflict" });

    // Simulate oversized .part on disk -> reconcile truncates back to expectedBytes so completion succeeds cleanly
    await fs.writeFile(path.join(storageRoot, "uploads", `${up.upload.id}.part`), Buffer.concat([payload, Buffer.from("EXTRA")]));
    const rec = await store.reconcileOnStartup();
    expect(rec.reconciledPartSizes).toBe(1);
    const done = await store.completeUpload(up.upload.id);
    expect(done.blob.sha256).toBe(digest);

    // Moving thread between workspaces updates attachment scope consistently
    store.addRef({ attachmentId: done.blob.id, refKind: "draft", refId: "d1", scope: { workspaceId: ws1.id, threadId: t1.id } });
    storeDb.moveThread(t1.id, ws2.id);
    expect(() => store.getBlob(done.blob.id, { workspaceId: ws1.id })).toThrow();
    expect(store.getBlob(done.blob.id, { workspaceId: ws2.id, threadId: t1.id }).workspaceId).toBe(ws2.id);

    // Release refs on ws2 & delete blob -> reusing clientUploadKey now starts a fresh upload (never returns deleted attachment)
    expect(await store.releaseWorkspaceRefs(ws2.id)).toBe(1);
    await store.deleteBlob(done.blob.id, { workspaceId: ws2.id });
    const reused = await store.initUpload({
      workspaceId: ws1.id,
      threadId: t1.id,
      filename: "t.txt",
      mimeType: "text/plain",
      expectedBytes: payload.length,
      clientUploadKey: "ck-1"
    });
    expect(reused.idempotent).toBe(false);
    expect(reused.upload.id).not.toBe(up.upload.id);
  });
});
