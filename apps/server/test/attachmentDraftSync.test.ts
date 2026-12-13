import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ATTACHMENT_MAX_FILES_PER_MESSAGE,
  ATTACHMENT_MAX_MESSAGE_BYTES,
  GrokBotAdapter,
  RepoHubStore,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type AttachmentDraftItem,
  type AttachmentDraftRecord,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { AttachmentStorageError } from "../src/attachments/storage.js";
import { createAppServer, type AppServerDeps } from "../src/server.js";

class MockAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  constructor(readonly id: string, readonly displayName: string) {}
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

async function startDraftServer(
  opts: Partial<AppServerDeps> & { rootDir?: string; seedInitial?: boolean } = {}
) {
  const ownsRoot = !opts.rootDir;
  const rootDir = opts.rootDir ?? (await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-drf-")));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "brain");
  const projectsRoot = path.join(rootDir, "projects");
  const repo1 = path.join(projectsRoot, "repo-1");
  const repo2 = path.join(projectsRoot, "repo-2");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });
  await fs.mkdir(repo1, { recursive: true });
  await fs.mkdir(repo2, { recursive: true });

  const store = new RepoHubStore(hubDir);
  if (opts.seedInitial !== false) {
    await store.writeState({ done: [], inFlight: [], next: [], openQuestions: [] });
  }
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { server, db } = createAppServer({
    adapters: [new MockAdapter("claude", "Claude Code"), grok],
    contextStore: store,
    hubDir,
    grokBotAdapter: grok,
    brainDir,
    projectsRoot,
    dbPath: path.join(rootDir, "hub.sqlite"),
    attachmentsEnabled: true,
    ...opts
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  let closed = false;
  const stop = async (removeRoot = false) => {
    if (!closed) {
      closed = true;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    }
    if (removeRoot) {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  };
  cleanups.push(() => stop(ownsRoot));

  const ws1 = db.upsertWorkspace({
    id: "ws_1",
    name: "Repo One",
    path: repo1,
    kind: "repo",
    defaultAgent: "claude"
  });
  const ws2 = db.upsertWorkspace({
    id: "ws_2",
    name: "Repo Two",
    path: repo2,
    kind: "repo",
    defaultAgent: "claude"
  });

  const existingThreads = db.listThreads(ws1.id);
  const t1 =
    existingThreads.find((t) => t.title === "Thread 1") ??
    db.createThread({ workspaceId: ws1.id, title: "Thread 1", activeAgent: "claude" });
  const t2 =
    existingThreads.find((t) => t.title === "Thread 2") ??
    db.createThread({ workspaceId: ws1.id, title: "Thread 2", activeAgent: "claude" });

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    rootDir,
    hubDir,
    db,
    ws1,
    ws2,
    t1,
    t2,
    stop
  };
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

async function uploadCompletedFile(
  baseUrl: string,
  opts: {
    workspaceId: string;
    threadId?: string | null;
    filename: string;
    mimeType?: string;
    content: string | Buffer;
  }
) {
  const bytes = typeof opts.content === "string" ? Buffer.from(opts.content, "utf8") : opts.content;
  const initRes = await fetch(`${baseUrl}/api/attachments/uploads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspaceId: opts.workspaceId,
      ...(opts.threadId ? { threadId: opts.threadId } : {}),
      filename: opts.filename,
      mimeType: opts.mimeType ?? "text/plain",
      expectedBytes: bytes.length,
      expectedSha256: sha256Hex(bytes)
    })
  });
  expect(initRes.status).toBe(201);
  const initBody = (await initRes.json()) as { upload: { id: string; attachmentId: string } };

  const chunkUrl = `${baseUrl}/api/attachments/uploads/${initBody.upload.id}/chunks?workspaceId=${encodeURIComponent(
    opts.workspaceId
  )}${opts.threadId ? `&threadId=${encodeURIComponent(opts.threadId)}` : ""}`;
  const chunkRes = await fetch(chunkUrl, {
    method: "PUT",
    headers: { "x-upload-offset": "0" },
    body: bytes
  });
  expect(chunkRes.status).toBe(200);

  const completeRes = await fetch(`${baseUrl}/api/attachments/uploads/${initBody.upload.id}/complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspaceId: opts.workspaceId,
      ...(opts.threadId ? { threadId: opts.threadId } : {})
    })
  });
  expect(completeRes.status).toBe(200);
  const completeBody = (await completeRes.json()) as {
    attachment: { id: string; sizeBytes: number; declaredMime: string };
    upload: { id: string };
  };
  return {
    attachmentId: completeBody.attachment.id,
    uploadId: completeBody.upload.id,
    sizeBytes: completeBody.attachment.sizeBytes,
    mimeType: completeBody.attachment.declaredMime
  };
}

function makeDraftItem(overrides: Partial<AttachmentDraftItem> = {}): AttachmentDraftItem {
  return {
    clientItemId: overrides.clientItemId ?? "itm_1",
    attachmentId: overrides.attachmentId ?? null,
    uploadId: overrides.uploadId ?? null,
    filename: overrides.filename ?? "notes.txt",
    mimeType: overrides.mimeType ?? "text/plain",
    sizeBytes: overrides.sizeBytes ?? 12,
    acknowledgedBytes: overrides.acknowledgedBytes ?? 0,
    state: overrides.state ?? "pending_local",
    destination: overrides.destination ?? "agent_only",
    workspaceRelPath: overrides.workspaceRelPath ?? null,
    selection: overrides.selection ?? null,
    statusNote: overrides.statusNote ?? null,
    safetyStatus: overrides.safetyStatus ?? null,
    sha256: overrides.sha256 ?? null
  };
}

describe("cross-device draft sync, conflicts, and legacy import (PR 4)", () => {
  it("gates all 6 /api/attachments/drafts* routes with 404 when attachmentsEnabled is false", async () => {
    const { baseUrl, ws1, t1 } = await startDraftServer({ attachmentsEnabled: false });

    expect(
      (await fetch(`${baseUrl}/api/attachments/drafts?workspaceId=${ws1.id}&threadId=${t1.id}`)).status
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/drafts`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: ws1.id, threadId: t1.id, baseRevision: 0, text: "hi", items: [] })
        })
      ).status
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/drafts/import`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: ws1.id, threadId: t1.id, text: "legacy" })
        })
      ).status
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/drafts/promote`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            workspaceId: ws1.id,
            preThreadKey: "ptk_12345678",
            threadId: t1.id
          })
        })
      ).status
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/drafts/conflicts/dcf_12345678/resolve`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            workspaceId: ws1.id,
            threadId: t1.id,
            action: "keep_current"
          })
        })
      ).status
    ).toBe(404);
    expect(
      (
        await fetch(`${baseUrl}/api/attachments/drafts?workspaceId=${ws1.id}&threadId=${t1.id}`, {
          method: "DELETE"
        })
      ).status
    ).toBe(404);
  });

  it("persists ordered draft items, selection, destination, and conflicts across server restart", async () => {
    const first = await startDraftServer();
    const sharedRoot = first.rootDir;
    const f1 = await uploadCompletedFile(first.baseUrl, {
      workspaceId: first.ws1.id,
      threadId: first.t1.id,
      filename: "spec.pdf",
      mimeType: "application/pdf",
      content: "%PDF-1.4\n%fake-pdf-body\n"
    });
    const f2 = await uploadCompletedFile(first.baseUrl, {
      workspaceId: first.ws1.id,
      threadId: first.t1.id,
      filename: "notes.txt",
      mimeType: "text/plain",
      content: "hello notes"
    });

    const save1 = await fetch(`${first.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: first.ws1.id,
        threadId: first.t1.id,
        baseRevision: 0,
        deviceId: "mac_main",
        text: "Review attached spec and notes",
        items: [
          makeDraftItem({
            clientItemId: "item_a",
            attachmentId: f1.attachmentId,
            destination: "workspace_copy",
            workspaceRelPath: "docs/spec.pdf",
            selection: { pages: [2, 4], pageRange: "2,4", mode: "extract" }
          }),
          makeDraftItem({
            clientItemId: "item_b",
            attachmentId: f2.attachmentId,
            destination: "agent_only"
          })
        ]
      })
    });
    expect(save1.status).toBe(200);
    const body1 = (await save1.json()) as { draft: AttachmentDraftRecord };
    expect(body1.draft.revision).toBe(1);
    expect(body1.draft.items.map((i) => i.attachmentId)).toEqual([f1.attachmentId, f2.attachmentId]);
    expect(body1.draft.items[0]?.selection).toEqual({ pages: [2, 4], pageRange: "2,4", mode: "extract" });
    expect(body1.draft.items[0]?.workspaceRelPath).toBe("docs/spec.pdf");

    // Stale conflict created before restart
    const conflictSave = await fetch(`${first.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: first.ws1.id,
        threadId: first.t1.id,
        baseRevision: 0,
        deviceId: "iphone_1",
        text: "Phone offline draft",
        items: []
      })
    });
    expect(conflictSave.status).toBe(409);

    await first.stop(false);

    // Reopen on same SQLite & storage directory
    const second = await startDraftServer({ rootDir: sharedRoot, seedInitial: false });
    cleanups.push(() => fs.rm(sharedRoot, { recursive: true, force: true }));

    const reloadedRes = await fetch(
      `${second.baseUrl}/api/attachments/drafts?workspaceId=${second.ws1.id}&threadId=${second.t1.id}`
    );
    expect(reloadedRes.status).toBe(200);
    const reloaded = (await reloadedRes.json()) as {
      draft: AttachmentDraftRecord;
      conflicts: Array<{ id: string; text: string; source: string }>;
    };
    expect(reloaded.draft.revision).toBe(1);
    expect(reloaded.draft.text).toBe("Review attached spec and notes");
    expect(reloaded.draft.items.map((i) => i.clientItemId)).toEqual(["item_a", "item_b"]);
    expect(reloaded.draft.items[0]?.destination).toBe("workspace_copy");
    expect(reloaded.draft.items[0]?.selection).toEqual({
      pages: [2, 4],
      pageRange: "2,4",
      mode: "extract"
    });
    expect(reloaded.conflicts).toHaveLength(1);
    expect(reloaded.conflicts[0]?.text).toBe("Phone offline draft");
    expect(reloaded.conflicts[0]?.source).toBe("concurrent_edit");
  });

  it("preserves both versions on concurrent edit race and protects draft + conflict blobs from 24h cleanup", async () => {
    let fakeNow = 1_700_000_000_000;
    const srv = await startDraftServer({
      attachmentsStorage: { abandonedTtlMs: 24 * 60 * 60_000, now: () => fakeNow }
    });

    const blobDraft = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "draft-only.txt",
      content: "draft content"
    });
    const blobConflict = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "conflict-only.txt",
      content: "conflict content"
    });
    const blobUnref = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "abandoned.txt",
      content: "orphan content"
    });

    // Device A saves rev 1
    const resA = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        deviceId: "mac",
        text: "Mac version",
        items: [makeDraftItem({ clientItemId: "c_a", attachmentId: blobDraft.attachmentId })]
      })
    });
    expect(resA.status).toBe(200);

    // Device B saves stale rev 0 concurrently -> 409 draft_conflict, MUST commit conflict row + ref!
    const resB = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        deviceId: "iphone",
        text: "Phone version",
        items: [makeDraftItem({ clientItemId: "c_b", attachmentId: blobConflict.attachmentId })]
      })
    });
    expect(resB.status).toBe(409);
    const conflictBody = (await resB.json()) as {
      code: string;
      draft: AttachmentDraftRecord;
      conflict: { id: string };
      conflicts: Array<{ id: string }>;
    };
    expect(conflictBody.code).toBe("draft_conflict");
    expect(conflictBody.draft.text).toBe("Mac version");
    expect(conflictBody.conflict).toBeTruthy();
    expect(conflictBody.conflicts).toHaveLength(1);

    // Advance clock past 24 hours and run cleanupExpired via storage instance
    fakeNow += 25 * 60 * 60_000;
    const storage = srv.db.openAttachmentStorage(path.join(srv.hubDir, ".hub", "attachments"), {
      abandonedTtlMs: 24 * 60 * 60_000,
      now: () => fakeNow
    });
    const cleaned = await storage.cleanupExpired(fakeNow);
    expect(cleaned.purgedBlobs).toBe(1);
    expect(() => storage.getBlob(blobUnref.attachmentId)).toThrow();
    expect(storage.getBlob(blobDraft.attachmentId).id).toBe(blobDraft.attachmentId);
    expect(storage.getBlob(blobConflict.attachmentId).id).toBe(blobConflict.attachmentId);

    // Resolve keep_current -> releases conflict ref so conflict-only blob expires cleanly on next sweep
    const keepRes = await fetch(
      `${srv.baseUrl}/api/attachments/drafts/conflicts/${conflictBody.conflict.id}/resolve`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: srv.ws1.id,
          threadId: srv.t1.id,
          action: "keep_current"
        })
      }
    );
    expect(keepRes.status).toBe(200);
    const cleaned2 = await storage.cleanupExpired(fakeNow);
    expect(cleaned2.purgedBlobs).toBe(1);
    expect(() => storage.getBlob(blobConflict.attachmentId)).toThrow();
    expect(storage.getBlob(blobDraft.attachmentId).id).toBe(blobDraft.attachmentId);
  });

  it("validates conflict resolution baseRevision, stale/post-send races, and deterministic merge", async () => {
    const srv = await startDraftServer();
    const f1 = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "one.txt",
      content: "one"
    });
    const f2 = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "two.txt",
      content: "two"
    });

    // Rev 1
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "Draft A",
        items: [makeDraftItem({ clientItemId: "shared_id", attachmentId: f1.attachmentId })]
      })
    });

    // Conflict from stale rev 0 (also uses same clientItemId "shared_id" for a different file!)
    const cRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "Draft B",
        items: [makeDraftItem({ clientItemId: "shared_id", attachmentId: f2.attachmentId })]
      })
    });
    expect(cRes.status).toBe(409);
    const { conflict } = (await cRes.json()) as { conflict: { id: string } };

    // Omitted baseRevision on use_conflict/merge -> 400 invalid_revision
    const noRevRes = await fetch(
      `${srv.baseUrl}/api/attachments/drafts/conflicts/${conflict.id}/resolve`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: srv.ws1.id,
          threadId: srv.t1.id,
          action: "merge"
        })
      }
    );
    expect(noRevRes.status).toBe(400);
    expect(((await noRevRes.json()) as { code: string }).code).toBe("invalid_revision");

    // Stale baseRevision (0 vs 1) -> 409 draft_conflict, conflict stays open
    const staleRes = await fetch(
      `${srv.baseUrl}/api/attachments/drafts/conflicts/${conflict.id}/resolve`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: srv.ws1.id,
          threadId: srv.t1.id,
          action: "use_conflict",
          baseRevision: 0
        })
      }
    );
    expect(staleRes.status).toBe(409);
    expect(((await staleRes.json()) as { code: string }).code).toBe("draft_conflict");

    // Merge at current baseRevision 1 succeeds & deduplicates colliding clientItemId cleanly
    const mergeRes = await fetch(
      `${srv.baseUrl}/api/attachments/drafts/conflicts/${conflict.id}/resolve`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: srv.ws1.id,
          threadId: srv.t1.id,
          action: "merge",
          baseRevision: 1
        })
      }
    );
    expect(mergeRes.status).toBe(200);
    const merged = (await mergeRes.json()) as {
      draft: AttachmentDraftRecord;
      conflicts: unknown[];
    };
    expect(merged.draft.revision).toBe(2);
    expect(merged.draft.text).toBe("Draft A\n\n---\n\nDraft B");
    expect(merged.draft.items).toHaveLength(2);
    expect(new Set(merged.draft.items.map((i) => i.clientItemId)).size).toBe(2);
    expect(merged.conflicts).toHaveLength(0);

    // Re-resolving same conflict -> 409 conflict_already_resolved
    const repeatRes = await fetch(
      `${srv.baseUrl}/api/attachments/drafts/conflicts/${conflict.id}/resolve`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: srv.ws1.id,
          threadId: srv.t1.id,
          action: "keep_current"
        })
      }
    );
    expect(repeatRes.status).toBe(409);

    // Also verify resolveConflict returns 409 draft_already_sent after send
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 2,
        text: "Updated rev 3",
        items: []
      })
    });
    const c2Res = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 2,
        text: "Offline alt",
        items: []
      })
    });
    const { conflict: c2 } = (await c2Res.json()) as { conflict: { id: string } };
    const sentRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        reason: "sent",
        expectedRevision: 3
      })
    });
    expect(sentRes.status).toBe(200);

    const resolvePostSend = await fetch(
      `${srv.baseUrl}/api/attachments/drafts/conflicts/${c2.id}/resolve`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId: srv.ws1.id,
          threadId: srv.t1.id,
          action: "use_conflict",
          baseRevision: 3
        })
      }
    );
    expect(resolvePostSend.status).toBe(409);
    expect(((await resolvePostSend.json()) as { code: string }).code).toBe("draft_already_sent");
  });

  it("rejects late post-send zombie writes with 409 draft_already_sent even after blob purge", async () => {
    let fakeNow = 1_700_000_000_000;
    const srv = await startDraftServer({
      attachmentsStorage: { abandonedTtlMs: 24 * 60 * 60_000, now: () => fakeNow }
    });
    const f1 = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "sent.txt",
      content: "sent file bytes"
    });

    // Save rev 1 with f1
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "Before send",
        items: [makeDraftItem({ clientItemId: "c1", attachmentId: f1.attachmentId })]
      })
    });

    // Send clears the draft (revision becomes 2, clearedAtRevision = 2) and releases draft ref
    const delRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        reason: "sent",
        expectedRevision: 1
      })
    });
    expect(delRes.status).toBe(200);
    const cleared = (await delRes.json()) as { draft: AttachmentDraftRecord };
    expect(cleared.draft.revision).toBe(2);
    expect(cleared.draft.clearedAtRevision).toBe(2);

    // Purge f1 after 25 hours
    fakeNow += 25 * 60 * 60_000;
    const storage = srv.db.openAttachmentStorage(path.join(srv.hubDir, ".hub", "attachments"), {
      abandonedTtlMs: 24 * 60 * 60_000,
      now: () => fakeNow
    });
    const cleanup = await storage.cleanupExpired(fakeNow);
    expect(cleanup.purgedBlobs).toBe(1);

    // Stale offline device writes with baseRevision 1 referencing the NOW-PURGED blob f1!
    // MUST return 409 draft_already_sent (NOT 404 attachment_not_found), preserve text as post_send conflict, and keep draft cleared.
    const zombieRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 1,
        deviceId: "offline_phone",
        text: "Offline post-send edits",
        items: [makeDraftItem({ clientItemId: "c1", attachmentId: f1.attachmentId })]
      })
    });
    expect(zombieRes.status).toBe(409);
    const zombieBody = (await zombieRes.json()) as {
      code: string;
      draft: AttachmentDraftRecord;
      conflict: { source: string; text: string; items: AttachmentDraftItem[] };
    };
    expect(zombieBody.code).toBe("draft_already_sent");
    expect(zombieBody.draft.text).toBe("");
    expect(zombieBody.draft.items).toEqual([]);
    expect(zombieBody.conflict.source).toBe("post_send");
    expect(zombieBody.conflict.text).toBe("Offline post-send edits");
    expect(zombieBody.conflict.items[0]?.state).toBe("needs_reselect");
    expect(zombieBody.conflict.items[0]?.attachmentId).toBeNull();

    // Fresh post-send save at baseRevision === 2 succeeds cleanly
    const freshRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 2,
        text: "Brand new next draft",
        items: []
      })
    });
    expect(freshRes.status).toBe(200);
    expect(((await freshRes.json()) as { draft: AttachmentDraftRecord }).draft.revision).toBe(3);
  });

  it("hydrates purged/expired/out-of-scope items as needs_reselect so subsequent saves succeed", async () => {
    let fakeNow = 1_700_000_000_000;
    const srv = await startDraftServer({
      attachmentsStorage: { abandonedTtlMs: 60_000, now: () => fakeNow }
    });
    const f1 = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "temp.txt",
      content: "temp"
    });
    const t2File = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t2.id,
      filename: "other-thread.txt",
      content: "other"
    });

    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "Has blob",
        items: [makeDraftItem({ clientItemId: "c1", attachmentId: f1.attachmentId })]
      })
    });

    // Simulate direct storage ref removal & purge
    const storage = srv.db.openAttachmentStorage(path.join(srv.hubDir, ".hub", "attachments"), {
      abandonedTtlMs: 60_000,
      now: () => fakeNow
    });
    storage.removeRef(f1.attachmentId, "draft", (await (await fetch(`${srv.baseUrl}/api/attachments/drafts?workspaceId=${srv.ws1.id}&threadId=${srv.t1.id}`)).json() as { draft: AttachmentDraftRecord }).draft.id);
    fakeNow += 120_000;
    await storage.cleanupExpired(fakeNow);

    // GET hydrates purged blob as needs_reselect
    const getRes = await fetch(
      `${srv.baseUrl}/api/attachments/drafts?workspaceId=${srv.ws1.id}&threadId=${srv.t1.id}`
    );
    expect(getRes.status).toBe(200);
    const hydrated = (await getRes.json()) as { draft: AttachmentDraftRecord };
    expect(hydrated.draft.items[0]?.state).toBe("needs_reselect");
    expect(hydrated.draft.items[0]?.attachmentId).toBeNull();
    expect(hydrated.draft.items[0]?.uploadId).toBeNull();
    expect(hydrated.draft.items[0]?.acknowledgedBytes).toBe(0);

    // Subsequent PUT carrying the hydrated needs_reselect item succeeds cleanly
    const saveAfter = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: hydrated.draft.revision,
        text: "Edited text with stale item",
        items: hydrated.draft.items
      })
    });
    expect(saveAfter.status).toBe(200);

    // Inject an out-of-scope attachmentId directly into a pre-thread draft row in SQLite
    const ptk = "ptk_scope_test_1234";
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        preThreadKey: ptk,
        baseRevision: 0,
        text: "Pre thread",
        items: []
      })
    });
    const store = srv.db.openAttachmentDraftStore(storage);
    // Inject thread-scoped blob directly in DB to verify read hydration scopes cleanly
    const rawDraftRow = srv.db["db"]
      .prepare(`SELECT id FROM attachment_drafts WHERE workspace_id = ? AND pre_thread_key = ?`)
      .get(srv.ws1.id, ptk) as { id: string };
    srv.db["db"]
      .prepare(`UPDATE attachment_drafts SET items_json = ? WHERE id = ?`)
      .run(
        JSON.stringify([makeDraftItem({ clientItemId: "rogue", attachmentId: t2File.attachmentId })]),
        rawDraftRow.id
      );
    const hydratedPre = store.getDraft({ workspaceId: srv.ws1.id, preThreadKey: ptk });
    expect(hydratedPre.draft.items[0]?.state).toBe("needs_reselect");
    expect(hydratedPre.draft.items[0]?.attachmentId).toBeNull();
  });

  it("rejects cross-uploadId hijack, cross-scope items, and syncs mimeType from blob.declaredMime", async () => {
    const srv = await startDraftServer();
    const f1 = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "real.txt",
      mimeType: "text/plain",
      content: "hello"
    });
    const f2 = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "other.txt",
      mimeType: "text/plain",
      content: "world"
    });
    const ws2File = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws2.id,
      filename: "ws2.txt",
      content: "foreign workspace"
    });

    // Mismatched uploadId (f1) and attachmentId (f2) -> 400 upload_attachment_mismatch
    const mismatchRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "hijack",
        items: [
          makeDraftItem({
            clientItemId: "c1",
            uploadId: f1.uploadId,
            attachmentId: f2.attachmentId
          })
        ]
      })
    });
    expect(mismatchRes.status).toBe(400);
    expect(((await mismatchRes.json()) as { code: string }).code).toBe("upload_attachment_mismatch");

    // Thread-scoped attachment in pre-thread draft -> 403 forbidden_thread
    const preThreadHijack = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        preThreadKey: "ptk_12345678",
        baseRevision: 0,
        text: "hijack",
        items: [makeDraftItem({ clientItemId: "c1", attachmentId: f1.attachmentId })]
      })
    });
    expect(preThreadHijack.status).toBe(403);
    expect(((await preThreadHijack.json()) as { code: string }).code).toBe("forbidden_thread");

    // Cross-workspace attachment -> 403 forbidden_workspace
    const crossWs = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "cross ws",
        items: [makeDraftItem({ clientItemId: "c1", attachmentId: ws2File.attachmentId })]
      })
    });
    expect(crossWs.status).toBe(403);
    expect(((await crossWs.json()) as { code: string }).code).toBe("forbidden_workspace");

    // Completed uploadId alone (without attachmentId) syncs attachmentId and blob.declaredMime
    const syncRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "uploadId only",
        items: [
          makeDraftItem({
            clientItemId: "c1",
            uploadId: f1.uploadId,
            attachmentId: null,
            mimeType: "application/octet-stream"
          })
        ]
      })
    });
    expect(syncRes.status).toBe(200);
    const synced = (await syncRes.json()) as { draft: AttachmentDraftRecord };
    expect(synced.draft.items[0]?.attachmentId).toBe(f1.attachmentId);
    expect(synced.draft.items[0]?.mimeType).toBe("text/plain");
    expect(synced.draft.items[0]?.state).toBe("ready");
  });

  it("promotes pre-thread drafts safely, enforces target non-empty 409, scopes refs, and handles mid-flight upload race", async () => {
    const srv = await startDraftServer();
    const ptk = "ptk_promote_main_1";
    const otherPtk = "ptk_promote_other_2";

    const preFile = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      filename: "pre.txt",
      content: "pre thread file"
    });
    const sharedOtherFile = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      filename: "other.txt",
      content: "other pre thread file"
    });

    // Unrelated pre-thread draft referencing preFile too (e.g. if a user had another draft or separate attachment)
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        preThreadKey: otherPtk,
        baseRevision: 0,
        text: "Unrelated pre draft",
        items: [makeDraftItem({ clientItemId: "other_item", attachmentId: sharedOtherFile.attachmentId })]
      })
    });

    // Save pre-thread draft + conflict
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        preThreadKey: ptk,
        baseRevision: 0,
        text: "Main pre draft",
        items: [makeDraftItem({ clientItemId: "main_item", attachmentId: preFile.attachmentId })]
      })
    });

    // Target t1 currently has non-empty draft -> promote MUST fail with 409 target_draft_not_empty
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "Target already has text",
        items: []
      })
    });
    const failPromote = await fetch(`${srv.baseUrl}/api/attachments/drafts/promote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        preThreadKey: ptk,
        threadId: srv.t1.id
      })
    });
    expect(failPromote.status).toBe(409);
    expect(((await failPromote.json()) as { code: string }).code).toBe("target_draft_not_empty");

    // On t2, create an empty cleared shell at rev 4 so we verify revision monotonicity + clearedAtRevision preservation
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t2.id,
        baseRevision: 0,
        text: "temp1",
        items: []
      })
    });
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t2.id,
        baseRevision: 1,
        text: "temp2",
        items: []
      })
    });
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t2.id,
        reason: "sent",
        expectedRevision: 2
      })
    });

    // Promote ptk -> t2
    const okPromote = await fetch(`${srv.baseUrl}/api/attachments/drafts/promote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        preThreadKey: ptk,
        threadId: srv.t2.id
      })
    });
    expect(okPromote.status).toBe(200);
    const promoted = (await okPromote.json()) as { promoted: boolean; draft: AttachmentDraftRecord };
    expect(promoted.promoted).toBe(true);
    expect(promoted.draft.threadId).toBe(srv.t2.id);
    expect(promoted.draft.preThreadKey).toBeNull();
    expect(promoted.draft.revision).toBeGreaterThanOrEqual(4);
    expect(promoted.draft.clearedAtRevision).toBe(3);

    // Unrelated pre-thread draft's ref still has thread_id = NULL!
    const storage = srv.db.openAttachmentStorage(path.join(srv.hubDir, ".hub", "attachments"));
    const otherRefs = storage.listRefs(sharedOtherFile.attachmentId);
    expect(otherRefs).toHaveLength(1);
    expect(otherRefs[0]?.threadId).toBeNull();

    // Promoted blob now belongs to t2 and has draft ref in t2
    expect(storage.getBlob(preFile.attachmentId, { workspaceId: srv.ws1.id, threadId: srv.t2.id }).threadId).toBe(
      srv.t2.id
    );
    const promotedRefs = storage.listRefs(preFile.attachmentId);
    expect(promotedRefs[0]?.threadId).toBe(srv.t2.id);

    // Mid-flight completeUpload race with promotePreThreadDraft
    const draftsStore = srv.db.openAttachmentDraftStore(storage);
    const midPtk = "ptk_midflight_race_1";
    const midThread = srv.db.createThread({ workspaceId: srv.ws1.id, title: "Midflight Thread" });
    const midPayload = Buffer.from("midflight upload data", "utf8");
    const initMid = await storage.initUpload({
      workspaceId: srv.ws1.id,
      filename: "mid.txt",
      mimeType: "text/plain",
      expectedBytes: midPayload.length,
      expectedSha256: sha256Hex(midPayload)
    });
    await storage.appendChunk(initMid.upload.id, 0, midPayload, { workspaceId: srv.ws1.id });
    draftsStore.saveDraft({
      target: { workspaceId: srv.ws1.id, preThreadKey: midPtk },
      baseRevision: 0,
      text: "Uploading midflight",
      items: [makeDraftItem({ clientItemId: "mid_item", uploadId: initMid.upload.id, state: "uploading" })]
    });

    let hookEntered!: () => void;
    let releaseHook!: () => void;
    const hookEnteredPromise = new Promise<void>((r) => {
      hookEntered = r;
    });
    const releaseHookPromise = new Promise<void>((r) => {
      releaseHook = r;
    });

    const completePromise = storage.completeUpload(initMid.upload.id, {
      scope: { workspaceId: srv.ws1.id },
      onBeforePublish: async () => {
        hookEntered();
        await releaseHookPromise;
        return { status: "ready", safetyStatus: "clean" };
      }
    });

    await hookEnteredPromise;
    // Promote while completeUpload is paused inside onBeforePublish
    const promotedMid = draftsStore.promotePreThreadDraft({
      workspaceId: srv.ws1.id,
      preThreadKey: midPtk,
      threadId: midThread.id
    });
    expect(promotedMid.promoted).toBe(true);
    releaseHook();

    const completedMid = await completePromise;
    expect(completedMid.blob.threadId).toBe(midThread.id);
    // Reading promoted draft upgrades item to completed blob & attaches draft ref on re-hydrate/save
    const loadedMid = draftsStore.getDraft({ workspaceId: srv.ws1.id, threadId: midThread.id });
    expect(loadedMid.draft.items[0]?.attachmentId).toBe(completedMid.blob.id);
    expect(loadedMid.draft.items[0]?.state).toBe("ready");

    // Pre-promote completed upload (draft stored uploadId while uploading, upload completed before promote)
    // immediately receives promoted threadId + draft ref inside promotePreThreadDraft!
    const preDonePtk = "ptk_pre_done_ref_1";
    const preDoneThread = srv.db.createThread({ workspaceId: srv.ws1.id, title: "PreDone Thread" });
    const preDonePayload = Buffer.from("completed before promote", "utf8");
    const initPreDone = await storage.initUpload({
      workspaceId: srv.ws1.id,
      filename: "predone.txt",
      mimeType: "text/plain",
      expectedBytes: preDonePayload.length,
      expectedSha256: sha256Hex(preDonePayload)
    });
    await storage.appendChunk(initPreDone.upload.id, 0, preDonePayload, { workspaceId: srv.ws1.id });
    draftsStore.saveDraft({
      target: { workspaceId: srv.ws1.id, preThreadKey: preDonePtk },
      baseRevision: 0,
      text: "Will complete before promote",
      items: [makeDraftItem({ clientItemId: "pd_item", uploadId: initPreDone.upload.id, state: "uploading" })]
    });
    const completedPreDone = await storage.completeUpload(initPreDone.upload.id, {
      scope: { workspaceId: srv.ws1.id }
    });
    expect(storage.listRefs(completedPreDone.blob.id)).toHaveLength(0);
    const promotedPreDone = draftsStore.promotePreThreadDraft({
      workspaceId: srv.ws1.id,
      preThreadKey: preDonePtk,
      threadId: preDoneThread.id
    });
    expect(promotedPreDone.promoted).toBe(true);
    expect(promotedPreDone.draft.items[0]?.attachmentId).toBe(completedPreDone.blob.id);
    const preDoneRefs = storage.listRefs(completedPreDone.blob.id);
    expect(preDoneRefs).toHaveLength(1);
    expect(preDoneRefs[0]?.refKind).toBe("draft");
    expect(preDoneRefs[0]?.threadId).toBe(preDoneThread.id);

    // Target thread with empty text/items PLUS an open conflict MUST reject promote with 409 target_draft_not_empty
    const conflictTargetThread = srv.db.createThread({ workspaceId: srv.ws1.id, title: "TargetWithConflict" });
    draftsStore.saveDraft({
      target: { workspaceId: srv.ws1.id, threadId: conflictTargetThread.id },
      baseRevision: 0,
      text: "Temp text",
      items: []
    });
    draftsStore.clearDraft({
      target: { workspaceId: srv.ws1.id, threadId: conflictTargetThread.id },
      reason: "sent",
      expectedRevision: 1
    });
    expect(() =>
      draftsStore.saveDraft({
        target: { workspaceId: srv.ws1.id, threadId: conflictTargetThread.id },
        baseRevision: 1,
        text: "Late conflict on empty cleared thread",
        items: []
      })
    ).toThrow();
    const blockedPtk = "ptk_blocked_target_1";
    draftsStore.saveDraft({
      target: { workspaceId: srv.ws1.id, preThreadKey: blockedPtk },
      baseRevision: 0,
      text: "Source draft",
      items: []
    });
    let promoteErr: unknown = null;
    try {
      draftsStore.promotePreThreadDraft({
        workspaceId: srv.ws1.id,
        preThreadKey: blockedPtk,
        threadId: conflictTargetThread.id
      });
    } catch (err) {
      promoteErr = err;
    }
    expect(promoteErr).toBeInstanceOf(AttachmentStorageError);
    expect((promoteErr as AttachmentStorageError).status).toBe(409);
    expect((promoteErr as AttachmentStorageError).code).toBe("target_draft_not_empty");
  });

  it("imports legacy drafts non-destructively, ignores cleared drafts, and deduplicates conflicts", async () => {
    const srv = await startDraftServer();

    // 1. Empty draft -> seeds rev 1
    const imp1 = await fetch(`${srv.baseUrl}/api/attachments/drafts/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: srv.ws1.id, threadId: srv.t1.id, text: "Legacy text" })
    });
    expect(imp1.status).toBe(200);
    const body1 = (await imp1.json()) as { outcome: string; draft: AttachmentDraftRecord };
    expect(body1.outcome).toBe("imported");
    expect(body1.draft.revision).toBe(1);
    expect(body1.draft.text).toBe("Legacy text");

    // 2. Identical text -> unchanged
    const impSame = await fetch(`${srv.baseUrl}/api/attachments/drafts/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: srv.ws1.id, threadId: srv.t1.id, text: "Legacy text" })
    });
    expect(((await impSame.json()) as { outcome: string }).outcome).toBe("unchanged");

    // 3. Differing legacy text -> conflict_preserved (deduped on repeat)
    const impDiff1 = await fetch(`${srv.baseUrl}/api/attachments/drafts/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: srv.ws1.id, threadId: srv.t1.id, text: "Other browser draft" })
    });
    const diffBody1 = (await impDiff1.json()) as {
      outcome: string;
      conflict: { id: string; source: string };
      conflicts: unknown[];
    };
    expect(diffBody1.outcome).toBe("conflict_preserved");
    expect(diffBody1.conflict.source).toBe("legacy_import");
    expect(diffBody1.conflicts).toHaveLength(1);

    const impDiff2 = await fetch(`${srv.baseUrl}/api/attachments/drafts/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: srv.ws1.id, threadId: srv.t1.id, text: "Other browser draft" })
    });
    expect(((await impDiff2.json()) as { conflicts: unknown[] }).conflicts).toHaveLength(1);

    // 4. Sent draft is never resurrected by legacy import
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: srv.ws1.id, threadId: srv.t2.id, reason: "sent" })
    });
    const impCleared = await fetch(`${srv.baseUrl}/api/attachments/drafts/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: srv.ws1.id, threadId: srv.t2.id, text: "Zombie legacy" })
    });
    const clearedBody = (await impCleared.json()) as { outcome: string; draft: AttachmentDraftRecord };
    expect(clearedBody.outcome).toBe("ignored_cleared");
    expect(clearedBody.draft.text).toBe("");
  });

  it("rejects malformed JSON bodies (null/array/primitive) with 400 and enforces limits (20 files, 150 MiB, video)", async () => {
    const srv = await startDraftServer();

    for (const badBody of ["null", "[]", '"hello"', "42"]) {
      for (const [url, method] of [
        [`${srv.baseUrl}/api/attachments/drafts`, "PUT"],
        [`${srv.baseUrl}/api/attachments/drafts/import`, "POST"],
        [`${srv.baseUrl}/api/attachments/drafts/promote`, "POST"],
        [`${srv.baseUrl}/api/attachments/drafts/conflicts/dcf_12345678/resolve`, "POST"],
        [`${srv.baseUrl}/api/attachments/drafts`, "DELETE"]
      ] as const) {
        const res = await fetch(url, {
          method,
          headers: { "content-type": "application/json" },
          body: badBody
        });
        expect(res.status).toBe(400);
      }
    }

    // > 20 files -> 400
    const tooMany = Array.from({ length: ATTACHMENT_MAX_FILES_PER_MESSAGE + 1 }, (_, i) =>
      makeDraftItem({ clientItemId: `item_${i}`, filename: `f_${i}.txt`, sizeBytes: 10 })
    );
    const tooManyRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "21 files",
        items: tooMany
      })
    });
    expect(tooManyRes.status).toBe(400);
    expect(((await tooManyRes.json()) as { code: string }).code).toBe("too_many_files");

    // > 150 MiB total across 4 files -> 413
    const overTotal = Array.from({ length: 4 }, (_, i) =>
      makeDraftItem({
        clientItemId: `big_${i}`,
        filename: `big_${i}.bin`,
        sizeBytes: Math.floor(ATTACHMENT_MAX_MESSAGE_BYTES / 4) + 1024
      })
    );
    const overTotalRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "over 150 MiB",
        items: overTotal
      })
    });
    expect(overTotalRes.status).toBe(413);
    expect(((await overTotalRes.json()) as { code: string }).code).toBe("message_too_large");

    // Video extension/MIME -> 415
    const videoRes = await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "video",
        items: [makeDraftItem({ clientItemId: "vid", filename: "clip.mp4", mimeType: "video/mp4" })]
      })
    });
    expect(videoRes.status).toBe(415);
  });

  it("propagates workspace_id on moveThread and cleans up drafts, conflicts, and refs on thread/workspace delete", async () => {
    let fakeNow = 1_700_000_000_000;
    const srv = await startDraftServer({
      attachmentsStorage: { abandonedTtlMs: 60_000, now: () => fakeNow }
    });

    const f1 = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws1.id,
      threadId: srv.t1.id,
      filename: "move.txt",
      content: "move me"
    });
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "Thread draft",
        items: [makeDraftItem({ clientItemId: "m1", attachmentId: f1.attachmentId })]
      })
    });
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws1.id,
        threadId: srv.t1.id,
        baseRevision: 0,
        text: "Conflict draft",
        items: [makeDraftItem({ clientItemId: "m2", attachmentId: f1.attachmentId })]
      })
    });

    // Move t1 from ws1 to ws2
    const moveRes = await fetch(`${srv.baseUrl}/api/threads/${srv.t1.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: srv.ws2.id })
    });
    expect(moveRes.status).toBe(200);

    const movedDraftRes = await fetch(
      `${srv.baseUrl}/api/attachments/drafts?workspaceId=${srv.ws2.id}&threadId=${srv.t1.id}`
    );
    expect(movedDraftRes.status).toBe(200);
    const movedBody = (await movedDraftRes.json()) as {
      draft: AttachmentDraftRecord;
      conflicts: unknown[];
    };
    expect(movedBody.draft.workspaceId).toBe(srv.ws2.id);
    expect(movedBody.draft.items[0]?.attachmentId).toBe(f1.attachmentId);
    expect(movedBody.conflicts).toHaveLength(1);

    // Delete t1 -> drafts, conflicts, and draft/conflict refs are cleaned up so blob purges after TTL
    const delThread = await fetch(`${srv.baseUrl}/api/threads/${srv.t1.id}`, { method: "DELETE" });
    expect(delThread.status).toBe(200);
    const storage = srv.db.openAttachmentStorage(path.join(srv.hubDir, ".hub", "attachments"), {
      abandonedTtlMs: 60_000,
      now: () => fakeNow
    });
    expect(storage.listRefs(f1.attachmentId)).toHaveLength(0);
    fakeNow += 120_000;
    const purgedAfterThreadDelete = await storage.cleanupExpired(fakeNow);
    expect(purgedAfterThreadDelete.purgedBlobs).toBe(1);

    // Also verify DELETE /api/workspaces/:id cleans up pre-thread drafts and refs in ws2
    const fWs2 = await uploadCompletedFile(srv.baseUrl, {
      workspaceId: srv.ws2.id,
      filename: "ws2-pre.txt",
      content: "ws2 pre-thread"
    });
    await fetch(`${srv.baseUrl}/api/attachments/drafts`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: srv.ws2.id,
        preThreadKey: "ptk_ws2_cleanup_1",
        baseRevision: 0,
        text: "WS2 pre draft",
        items: [makeDraftItem({ clientItemId: "w2", attachmentId: fWs2.attachmentId })]
      })
    });
    const delWs2 = await fetch(`${srv.baseUrl}/api/workspaces/${srv.ws2.id}`, { method: "DELETE" });
    expect(delWs2.status).toBe(200);
    expect(storage.listRefs(fWs2.attachmentId)).toHaveLength(0);
  });
});
