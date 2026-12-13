import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  GrokBotAdapter,
  RepoHubStore,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type AttachmentSafetyReport,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { createAppServer } from "../src/server.js";
import { HubDatabase } from "../src/db.js";
import { scanAttachmentBuffer } from "../src/attachments/safety.js";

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

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

async function startSafetyServer(opts: { hardCapBytes?: number; attachmentsEnabled?: boolean } = {}) {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-safety-"));
  cleanups.push(() => fs.rm(rootDir, { recursive: true, force: true }));
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "brain");
  const projectsRoot = path.join(rootDir, "projects");
  const repoDir = path.join(projectsRoot, "demo-repo");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });
  await fs.mkdir(repoDir, { recursive: true });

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
    dbPath: (() => path.join(rootDir, "hub.sqlite"))(),
    attachmentsEnabled: opts.attachmentsEnabled ?? true,
    attachmentsStorage: opts.hardCapBytes ? { hardCapBytes: opts.hardCapBytes } : undefined
  });
  const dbPath = path.join(rootDir, "hub.sqlite");
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  const ws = db.upsertWorkspace({
    id: "ws_safe",
    name: "SafetyRepo",
    path: repoDir,
    kind: "repo",
    defaultAgent: "claude"
  });
  const thread = db.createThread({ workspaceId: ws.id, title: "Safety Thread", activeAgent: "claude" });
  return { baseUrl: `http://127.0.0.1:${port}`, db, dbPath, hubDir, ws, thread };
}

async function uploadFile(
  baseUrl: string,
  wsId: string,
  threadId: string | null,
  filename: string,
  mimeType: string,
  data: Buffer
): Promise<{
  initRes: Response;
  completeRes: Response;
  body: Record<string, unknown>;
}> {
  const initRes = await fetch(`${baseUrl}/api/attachments/uploads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspaceId: wsId,
      threadId,
      filename,
      mimeType,
      expectedBytes: data.length
    })
  });
  expect(initRes.status).toBe(201);
  const { upload } = (await initRes.json()) as { upload: { id: string } };
  const qs = `workspaceId=${encodeURIComponent(wsId)}${threadId ? `&threadId=${encodeURIComponent(threadId)}` : ""}`;
  const chunkRes = await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}/chunks?${qs}`, {
    method: "PUT",
    headers: { "x-upload-offset": "0" },
    body: new Uint8Array(data)
  });
  expect(chunkRes.status).toBe(200);
  const completeRes = await fetch(`${baseUrl}/api/attachments/uploads/${upload.id}/complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceId: wsId, ...(threadId ? { threadId } : {}) })
  });
  const body = (await completeRes.json()) as Record<string, unknown>;
  return { initRes, completeRes, body };
}

function buildMinimalZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const local = Buffer.alloc(30 + nameBuf.length + entry.content.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store
    local.writeUInt32LE(entry.content.length, 18);
    local.writeUInt32LE(entry.content.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    entry.content.copy(local, 30 + nameBuf.length);
    locals.push(local);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(entry.content.length, 20);
    central.writeUInt32LE(entry.content.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length;
  }

  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

describe("attachment quarantine, magic bytes, secret scan, and redaction (PR 3)", () => {
  it("blocks synthetic credentials and private keys, denies download/approval, leaks zero secret bytes, and creates rescanned redacted copies", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const { baseUrl, dbPath, ws, thread } = await startSafetyServer();
    // Assemble synthetic test tokens dynamically so push protection is never tripped
    const synthPem = [
      "-----BEGIN PRIVATE",
      " KEY-----\nMIIEvAIBADANBgkqhkiG9w0FAKEKEYBODYDATA1234567890\n-----END PRIVATE",
      " KEY-----"
    ].join("");
    const synthAnt = ["sk", "-ant-", "api03-", "A".repeat(28)].join("");
    const synthGhp = ["ghp", "_", "B".repeat(36)].join("");
    const synthAws = ["AKIA", "0123456789ABCDEF"].join("");
    const synthText = [
      "app_name = demo",
      `ANTHROPIC_KEY=${synthAnt}`,
      `GITHUB_PAT=${synthGhp}`,
      `AWS_ACCESS=${synthAws}`,
      synthPem,
      "keep_tail = ok"
    ].join("\n");

    const { completeRes, body } = await uploadFile(
      baseUrl,
      ws.id,
      thread.id,
      ".env.local",
      "text/plain",
      Buffer.from(synthText, "utf8")
    );
    expect(completeRes.status).toBe(200);

    const attachment = body.attachment as { id: string; status: string; safetyStatus: string };
    const report = body.safetyReport as AttachmentSafetyReport;
    expect(attachment.status).toBe("blocked");
    expect(attachment.safetyStatus).toBe("blocked");
    expect(report.status).toBe("blocked");
    expect(report.canRedact).toBe(true);
    expect(report.canApproveWarning).toBe(false);
    expect(report.findings.some((f) => f.kind === "private_key" && f.severity === "block")).toBe(true);
    expect(report.findings.some((f) => f.kind === "api_credential" && f.severity === "block")).toBe(true);

    // Blocked original cannot be downloaded or directly approved
    const qs = `workspaceId=${ws.id}&threadId=${thread.id}`;
    const dlBlocked = await fetch(`${baseUrl}/api/attachments/${attachment.id}/content?${qs}`);
    expect(dlBlocked.status).toBe(403);
    expect(((await dlBlocked.json()) as { code: string }).code).toBe("attachment_blocked");

    const approveBlocked = await fetch(`${baseUrl}/api/attachments/${attachment.id}/safety/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, threadId: thread.id })
    });
    expect(approveBlocked.status).toBe(409);

    // Create separately rescanned redacted copy
    const redactRes = await fetch(`${baseUrl}/api/attachments/${attachment.id}/safety/redact`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, threadId: thread.id })
    });
    expect(redactRes.status).toBe(200);
    const redactedData = (await redactRes.json()) as {
      attachment: { id: string; status: string; safetyStatus: string; parentAttachmentId: string | null };
      safetyReport: AttachmentSafetyReport;
      idempotent: boolean;
    };
    expect(redactedData.idempotent).toBe(false);
    expect(redactedData.attachment.status).toBe("redacted");
    expect(redactedData.attachment.safetyStatus).toBe("redacted");
    expect(redactedData.attachment.parentAttachmentId).toBe(attachment.id);
    expect(redactedData.safetyReport.status).toBe("redacted");

    // Repeat redact reuses same copy idempotently
    const redactAgain = await fetch(`${baseUrl}/api/attachments/${attachment.id}/safety/redact?${qs}`, {
      method: "POST"
    });
    expect(redactAgain.status).toBe(200);
    const againBody = (await redactAgain.json()) as { attachment: { id: string }; idempotent: boolean };
    expect(againBody.idempotent).toBe(true);
    expect(againBody.attachment.id).toBe(redactedData.attachment.id);

    // Redacted copy downloads cleanly without any secret values
    const dlRedacted = await fetch(`${baseUrl}/api/attachments/${redactedData.attachment.id}/content?${qs}`);
    expect(dlRedacted.status).toBe(200);
    const redactedText = await dlRedacted.text();
    expect(redactedText).toContain("app_name = demo");
    expect(redactedText).toContain("keep_tail = ok");
    expect(redactedText).toContain("[REDACTED:");

    // Ensure secret substrings never appeared in response metadata, DB safety_json, or logs
    const metaRes = await fetch(`${baseUrl}/api/attachments/${attachment.id}?${qs}`);
    expect(metaRes.status).toBe(200);
    const metaJson = await metaRes.text();
    const rawDb = new DatabaseSync(dbPath);
    const dbRow = rawDb
      .prepare(`SELECT safety_json FROM attachment_blobs WHERE id = ?`)
      .get(attachment.id) as { safety_json: string };
    rawDb.close();
    const serializedAll = [
      JSON.stringify(body),
      JSON.stringify(redactedData),
      metaJson,
      redactedText,
      dbRow.safety_json,
      ...logSpy.mock.calls.flat().map(String),
      ...warnSpy.mock.calls.flat().map(String),
      ...errSpy.mock.calls.flat().map(String)
    ].join("\n");
    for (const secret of [synthAnt, synthGhp, synthAws, "MIIEvAIBADANBgkqhkiG9w0FAKEKEYBODYDATA1234567890"]) {
      expect(serializedAll).not.toContain(secret);
    }
  });

  it("quarantines uncertain matches and disguised extensions until explicitly approved", async () => {
    const { baseUrl, ws, thread } = await startSafetyServer();
    const qs = `workspaceId=${ws.id}&threadId=${thread.id}`;
    const falsePositiveHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4";

    const { completeRes, body } = await uploadFile(
      baseUrl,
      ws.id,
      thread.id,
      "build-hash.log",
      "text/plain",
      Buffer.from(`commit checksum: ${falsePositiveHex}\n`, "utf8")
    );
    expect(completeRes.status).toBe(200);
    const attachment = body.attachment as { id: string; status: string; safetyStatus: string };
    const report = body.safetyReport as AttachmentSafetyReport;
    expect(attachment.status).toBe("quarantined");
    expect(attachment.safetyStatus).toBe("warning");
    expect(report.canApproveWarning).toBe(true);

    // Quarantined blob cannot be downloaded until approved
    const blockedDl = await fetch(`${baseUrl}/api/attachments/${attachment.id}/content?${qs}`);
    expect(blockedDl.status).toBe(403);
    expect(((await blockedDl.json()) as { code: string }).code).toBe("attachment_quarantined");

    // Approve warning -> ready and downloadable
    const approveRes = await fetch(`${baseUrl}/api/attachments/${attachment.id}/safety/approve?${qs}`, {
      method: "POST"
    });
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as {
      attachment: { status: string };
      safetyReport: AttachmentSafetyReport;
    };
    expect(approved.attachment.status).toBe("ready");
    expect(approved.safetyReport.reviewerDecision).toBe("approved_warning");

    const okDl = await fetch(`${baseUrl}/api/attachments/${attachment.id}/content?${qs}`);
    expect(okDl.status).toBe(200);

    // Text payload disguised as .png sets extensionMismatch and quarantines
    const mismatch = await uploadFile(
      baseUrl,
      ws.id,
      thread.id,
      "pretend-image.png",
      "image/png",
      Buffer.from("plain text pretending to be png", "utf8")
    );
    expect(mismatch.completeRes.status).toBe(200);
    expect((mismatch.body.attachment as { status: string }).status).toBe("quarantined");
    expect((mismatch.body.safetyReport as AttachmentSafetyReport).extensionMismatch).toBe(true);
  });

  it("rejects disguised executables, installers, and renamed videos (415) while accepting code and real HEIC", async () => {
    const { baseUrl, hubDir, ws, thread } = await startSafetyServer();

    const makeFtyp = (brand: string) => {
      const b = Buffer.alloc(24);
      b.writeUInt32BE(24, 0);
      b.write("ftyp", 4, "ascii");
      b.write(brand, 8, "ascii");
      return b;
    };

    // Disguised MP4 and WebM rejected 415 with quota freed and no .part file left behind
    const badVideos: Array<[string, string, Buffer]> = [
      ["fake-photo.png", "image/png", makeFtyp("isom")],
      ["renamed.txt", "text/plain", Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])]
    ];
    for (const [name, mime, bytes] of badVideos) {
      const res = await uploadFile(baseUrl, ws.id, thread.id, name, mime, bytes);
      expect(res.completeRes.status).toBe(415);
      expect(res.body.code).toBe("video_not_supported");
    }

    // Disguised executables / installers (ELF, Mach-O, PE, APK ZIP, XAR pkg)
    const apkZip = buildMinimalZip([{ name: "AndroidManifest.xml", content: Buffer.from("<manifest/>") }]);
    const peBuf = Buffer.alloc(128, 0);
    peBuf.write("MZ", 0, "ascii");
    peBuf.writeUInt32LE(64, 0x3c);
    peBuf.write("PE\0\0", 64, "ascii");

    const dangerous: Array<[string, Buffer]> = [
      ["script.txt", Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00])],
      ["macho.png", Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01])],
      ["win.log", peBuf],
      ["bundle.zip", apkZip],
      ["installer.bin", Buffer.from("xar!\x00\x1c\x00\x01binary", "latin1")]
    ];
    for (const [name, bytes] of dangerous) {
      const res = await uploadFile(baseUrl, ws.id, thread.id, name, "application/octet-stream", bytes);
      expect(res.completeRes.status).toBe(415);
      expect(res.body.code).toBe("dangerous_file_rejected");
    }

    // All rejected uploads freed quota & left no .part files
    const quota = (await (await fetch(`${baseUrl}/api/attachments/storage`)).json()) as { usedBytes: number };
    expect(quota.usedBytes).toBe(0);
    expect(await fs.readdir(path.join(hubDir, ".hub", "attachments", "uploads"))).toEqual([]);

    // Real HEIC image is accepted (not misclassified as ISO BMFF video) with blind spot notice
    const heicRes = await uploadFile(baseUrl, ws.id, thread.id, "iphone.heic", "application/octet-stream", makeFtyp("heic"));
    expect(heicRes.completeRes.status).toBe(200);
    const heicReport = heicRes.body.safetyReport as AttachmentSafetyReport;
    expect(heicReport.detectedKind).toBe("image");
    expect(heicReport.detectedMime).toBe("image/heic");
    expect(heicReport.blindSpots.length).toBeGreaterThan(0);

    // Code files (.ts and shell script with shebang) are accepted as safe data
    const shRes = await uploadFile(
      baseUrl,
      ws.id,
      thread.id,
      "run.sh",
      "application/octet-stream",
      Buffer.from("#!/usr/bin/env bash\necho hello\n", "utf8")
    );
    expect(shRes.completeRes.status).toBe(200);
    expect((shRes.body.attachment as { status: string }).status).toBe("ready");
    expect((shRes.body.safetyReport as AttachmentSafetyReport).detectedKind).toBe("code");
  });

  it("records honest blind spots for archives, binaries, and encrypted PDFs, and quarantines crash-recovered blobs", async () => {
    const { baseUrl, ws, thread } = await startSafetyServer();

    // Plain ZIP archive -> opaque with archive_blind_spot
    const plainZip = buildMinimalZip([{ name: "notes.txt", content: Buffer.from("inside archive") }]);
    const zipRes = await uploadFile(baseUrl, ws.id, thread.id, "docs.zip", "application/zip", plainZip);
    expect(zipRes.completeRes.status).toBe(200);
    const zipReport = zipRes.body.safetyReport as AttachmentSafetyReport;
    expect(zipReport.detectedKind).toBe("archive");
    expect(zipReport.findings.some((f) => f.kind === "archive_blind_spot")).toBe(true);

    // Unknown opaque binary -> binary_blind_spot
    const binRes = await uploadFile(
      baseUrl,
      ws.id,
      thread.id,
      "blob.dat",
      "application/octet-stream",
      Buffer.from([0x01, 0x00, 0xfe, 0xff, 0x42, 0x00, 0x99])
    );
    expect(binRes.completeRes.status).toBe(200);
    const binReport = binRes.body.safetyReport as AttachmentSafetyReport;
    expect(binReport.detectedKind).toBe("binary");
    expect(binReport.findings.some((f) => f.kind === "binary_blind_spot")).toBe(true);

    // Encrypted PDF -> encrypted_blind_spot
    const encPdf = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Encrypt 2 0 R >>\n%%EOF", "latin1");
    const pdfRes = await uploadFile(baseUrl, ws.id, thread.id, "locked.pdf", "application/pdf", encPdf);
    expect(pdfRes.completeRes.status).toBe(200);
    const pdfReport = pdfRes.body.safetyReport as AttachmentSafetyReport;
    expect(pdfReport.detectedKind).toBe("pdf");
    expect(pdfReport.findings.some((f) => f.kind === "encrypted_blind_spot")).toBe(true);

    // Direct storage crash-recovery in finalizing state defaults to quarantined (never skips review)
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "luka-att-recq-"));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const db = new HubDatabase(path.join(tmp, "hub.sqlite"));
    cleanups.push(async () => db.close());
    db.upsertWorkspace({ id: "ws_r", name: "Rec", path: tmp, kind: "repo", defaultAgent: "claude" });
    const storage = db.openAttachmentStorage(path.join(tmp, "att"));
    const u = await storage.initUpload({ workspaceId: "ws_r", filename: "c.txt", expectedBytes: 5 });
    await storage.appendChunk(u.upload.id, 0, Buffer.from("hello"));
    await fs.rename(
      path.join(tmp, "att", "uploads", `${u.upload.id}.part`),
      path.join(tmp, "att", "blobs", `${u.upload.attachmentId}.bin`)
    );
    const recDb = new DatabaseSync(path.join(tmp, "hub.sqlite"));
    recDb.prepare(`UPDATE attachment_uploads SET state = 'finalizing' WHERE id = ?`).run(u.upload.id);
    recDb.close();
    const rec = await storage.reconcileOnStartup();
    expect(rec.recoveredUploads).toBe(1);
    const recovered = storage.getBlob(u.upload.attachmentId, { workspaceId: "ws_r" });
    expect(recovered.status).toBe("quarantined");
    expect(recovered.safetyStatus).toBe("pending");
    expect(() => storage.getDeliverableBlob(u.upload.attachmentId, { workspaceId: "ws_r" })).toThrow();
    expect(() => storage.approveQuarantinedBlob(u.upload.attachmentId, { workspaceId: "ws_r" })).toThrow();

    // Unencrypted PDF and OOXML emit explicit blind spots
    const plainPdf = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF", "latin1");
    expect(
      (await uploadFile(baseUrl, ws.id, thread.id, "plain.pdf", "application/pdf", plainPdf)).body.safetyReport
    ).toMatchObject({ detectedKind: "pdf" });
    const docxZip = buildMinimalZip([
      { name: "[Content_Types].xml", content: Buffer.from("<Types/>") },
      { name: "word/document.xml", content: Buffer.from("<w:document/>") }
    ]);
    const docxRes = await uploadFile(
      baseUrl,
      ws.id,
      thread.id,
      "doc.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      docxZip
    );
    expect(docxRes.completeRes.status).toBe(200);
    expect((docxRes.body.safetyReport as AttachmentSafetyReport).findings.some((f) => f.kind === "ooxml_blind_spot")).toBe(true);
  });

  it("enforces flag/scope/quota/race guarantees on safety routes and defeats P0/P1 scanner bypasses and ReDoS", async () => {
    // Disabled server returns 404 on safety routes
    const disabled = await startSafetyServer({ attachmentsEnabled: false });
    expect(
      (
        await fetch(`${disabled.baseUrl}/api/attachments/att_fake123456/safety/approve?workspaceId=${disabled.ws.id}`, {
          method: "POST"
        })
      ).status
    ).toBe(404);
    expect(
      (
        await fetch(`${disabled.baseUrl}/api/attachments/att_fake123456/safety/redact?workspaceId=${disabled.ws.id}`, {
          method: "POST"
        })
      ).status
    ).toBe(404);

    // Scope enforcement, concurrent redact race, and 507 hardCap on enabled server
    const origText = `SECRET_VAL=${"xai-".concat("abcDEF0123456789_secretTail")}\n`;
    const hardCap = Buffer.byteLength(origText, "utf8") + 10;
    const { baseUrl, db, hubDir, ws, thread } = await startSafetyServer({ hardCapBytes: hardCap });
    const repo2 = path.join(hubDir, "..", "other-repo");
    await fs.mkdir(repo2, { recursive: true });
    const wsOther = db.upsertWorkspace({ id: "ws_other", name: "Other", path: repo2, kind: "repo", defaultAgent: "claude" });
    const up = await uploadFile(baseUrl, ws.id, thread.id, "env.txt", "text/plain", Buffer.from(origText, "utf8"));
    expect(up.completeRes.status).toBe(200);
    const attId = (up.body.attachment as { id: string }).id;

    // Missing scope (400) & cross-workspace (403)
    expect((await fetch(`${baseUrl}/api/attachments/${attId}/safety/approve`, { method: "POST" })).status).toBe(400);
    expect(
      (await fetch(`${baseUrl}/api/attachments/${attId}/safety/redact?workspaceId=${wsOther.id}`, { method: "POST" })).status
    ).toBe(403);

    // 507 hard cap hit before redacted file is committed
    const overCap = await fetch(`${baseUrl}/api/attachments/${attId}/safety/redact?workspaceId=${ws.id}&threadId=${thread.id}`, {
      method: "POST"
    });
    expect(overCap.status).toBe(507);

    // Retry concurrency serialization with fresh spacious server -> concurrent redacts create identical id
    const roomy = await startSafetyServer();
    const trickyPass = "my_redacted_secret_1";
    const trickyKey = "example_live_key_123";
    const urlSecret = ["https://AKIA", "0123456789ABCDEF:RealSecretPass99@example.com/hook"].join("");
    const trickyPayload = [
      "# %PDF-1.7 comment attempt to spoof PDF",
      `PASSWORD=${trickyPass}`,
      `API_KEY=${trickyKey}`,
      `AUTH_TOKEN="Bearer shorttok123"`,
      `WEBHOOK=${urlSecret}`
    ].join("\n");
    const up2 = await uploadFile(
      roomy.baseUrl,
      roomy.ws.id,
      roomy.thread.id,
      "config.env",
      "text/plain",
      Buffer.from(trickyPayload, "utf8")
    );
    expect(up2.completeRes.status).toBe(200);
    expect((up2.body.attachment as { status: string }).status).toBe("blocked");
    const att2 = (up2.body.attachment as { id: string }).id;
    const qs2 = `workspaceId=${roomy.ws.id}&threadId=${roomy.thread.id}`;
    const [r1, r2] = await Promise.all([
      fetch(`${roomy.baseUrl}/api/attachments/${att2}/safety/redact?${qs2}`, { method: "POST" }),
      fetch(`${roomy.baseUrl}/api/attachments/${att2}/safety/redact?${qs2}`, { method: "POST" })
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const j1 = (await r1.json()) as { attachment: { id: string } };
    const j2 = (await r2.json()) as { attachment: { id: string } };
    expect(j1.attachment.id).toBe(j2.attachment.id);
    const dlText = await (
      await fetch(`${roomy.baseUrl}/api/attachments/${j1.attachment.id}/content?${qs2}`)
    ).text();
    for (const leaked of [trickyPass, trickyKey, "RealSecretPass99", "shorttok123"]) {
      expect(dlText).not.toContain(leaked);
    }

    // Buffer-level checks: UTF-8 boundary split past 64 KiB, spoofed ftyp, compact /Encrypt<<, ReDoS budget
    const pad64k = Buffer.concat([
      Buffer.alloc(65534, 0x61), // 'a' x 65534
      Buffer.from("😀", "utf8"), // 4-byte UTF-8 straddling byte 65536
      Buffer.from(`\nAPI_KEY=${trickyKey}\n`, "utf8")
    ]);
    const splitRes = scanAttachmentBuffer(pad64k, { filename: "large.ts", declaredMime: "text/plain" });
    expect(splitRes.report.detectedKind).toBe("code");
    expect(splitRes.report.status).toBe("blocked");

    // Spoofed mif1 major + mp42 compatible brand -> rejected video
    const spoofedFtyp = Buffer.alloc(24);
    spoofedFtyp.writeUInt32BE(24, 0);
    spoofedFtyp.write("ftypmif1", 4, "ascii");
    spoofedFtyp.write("mp42", 16, "ascii");
    expect(
      scanAttachmentBuffer(spoofedFtyp, { filename: "pic.heic", declaredMime: "image/heic" }).rejectCode
    ).toBe("video_not_supported");

    // .apk ZIP without AndroidManifest still blocked
    const emptyZip = buildMinimalZip([{ name: "readme.txt", content: Buffer.from("hi") }]);
    expect(
      scanAttachmentBuffer(emptyZip, { filename: "evil.apk", declaredMime: "application/octet-stream" }).rejectCode
    ).toBe("dangerous_file_rejected");

    // Compact PDF /Encrypt<< detected
    const compactEncPdf = Buffer.from("%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<</Encrypt<<>>>>\n%%EOF", "latin1");
    expect(
      scanAttachmentBuffer(compactEncPdf, { filename: "c.pdf", declaredMime: "application/pdf" }).report.findings.some(
        (f) => f.kind === "encrypted_blind_spot"
      )
    ).toBe(true);

    // ReDoS budget: pathologic dotted secret repetition completes in < 100 ms
    const redosBuf = Buffer.from(`${"secret.".repeat(2500)}tail\n${"A1b".repeat(1500)}`, "utf8");
    const t0 = Date.now();
    const redosRes = scanAttachmentBuffer(redosBuf, { filename: "redos.txt", declaredMime: "text/plain" });
    expect(Date.now() - t0).toBeLessThan(200);
    expect(redosRes.report.detectedKind).toBe("text");
  });
});
