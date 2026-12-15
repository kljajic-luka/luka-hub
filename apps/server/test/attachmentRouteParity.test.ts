/** HTTP snapshots recorded against the inline attachment and output routes before A4. */
import fs from "node:fs/promises";
import path from "node:path";
import { ATTACHMENT_MAX_CHUNK_BYTES } from "@luka-ai-hub/core";
import { describe, expect, it } from "vitest";
import { ensureRunOutputsDir } from "../src/outputs.js";
import { startServer } from "./helpers/attachmentHub.js";

const attachments = "/api/attachments";

function stable(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "<time>")
      .replace(/\b(upl|att|drf|dcf|ref)_[a-f0-9]{32}\b/g, "<$1>");
  }
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, stable(entry)]));
  }
  return value;
}

async function response(res: Response) {
  const type = res.headers.get("content-type") ?? "";
  const body = type.includes("application/json") ? stable(await res.json()) : await res.text();
  return { status: res.status, body };
}

async function fileResponse(res: Response) {
  const headers = [
    "content-type", "content-length", "content-disposition", "content-security-policy",
    "x-content-type-options", "cache-control"
  ];
  return {
    ...await response(res),
    headers: Object.fromEntries(headers.map((key) => [key, res.headers.get(key)]))
  };
}

describe("attachment and output route parity with the inline routes", () => {
  it("keeps the disabled feature gate, global body limit and independent outputs", async () => {
    const s = await startServer({ attachmentsEnabled: false });
    const chunkUrl = `${s.baseUrl}${attachments}/uploads/upl_missing/chunks`;
    expect(await response(await fetch(chunkUrl, { method: "PUT", body: "hello" }))).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Attachments feature is disabled",
        },
        "status": 404,
      }
    `);
    expect(await response(await fetch(chunkUrl, {
      method: "PUT",
      body: Buffer.alloc(ATTACHMENT_MAX_CHUNK_BYTES + 1)
    }))).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Request body too large",
        },
        "status": 413,
      }
    `);
    expect(await response(await fetch(`${s.baseUrl}/api/outputs?workspaceId=${s.ws1.id}`))).toMatchInlineSnapshot(`
      {
        "body": {
          "outputs": [],
          "workspaceId": "ws_1",
        },
        "status": 200,
      }
    `);
  });

  it("keeps capability mode, offline fixture validation and the live probe fallback", async () => {
    const s = await startServer({ alwaysEdit: true });
    const result = await fetch(`${s.baseUrl}${attachments}/capabilities?mode=ask`);
    const { enabled, mode, agents, localConverters } = await result.json();
    // Converter paths and availability depend on the host.
    expect({
      status: result.status, enabled, mode,
      agents: agents.map((agent: { agent: string }) => agent.agent), pdfTextTool: localConverters.pdf.textTool
    }).toMatchInlineSnapshot(`
      {
        "agents": [
          "claude",
          "codex",
          "antigravity",
        ],
        "enabled": true,
        "mode": "ask",
        "pdfTextTool": "pdf.js",
        "status": 200,
      }
    `);
    expect(await response(await fetch(`${s.baseUrl}${attachments}/capabilities/fixtures`, {
      method: "POST",
      body: "{"
    }))).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Invalid JSON request body",
        },
        "status": 400,
      }
    `);
    expect(await response(await s.request(`${attachments}/capabilities/probe`, { agent: "codex" }))).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Live capability probing is not available on this hub.",
        },
        "status": 503,
      }
    `);
  });

  it("keeps upload, quota, content headers and scoped mutations", async () => {
    const s = await startServer();
    const scope = { workspaceId: s.ws1.id };
    const query = new URLSearchParams(scope);
    const get = (route: string, method = "GET") =>
      fetch(`${s.baseUrl}${attachments}${route}?${query}`, { method });
    expect(await response(await get("/storage"))).toMatchInlineSnapshot(`
      {
        "body": {
          "byWorkspace": [],
          "derivedBytes": 0,
          "hardCapBytes": 10737418240,
          "originalBytes": 0,
          "partialUploadBytes": 0,
          "paused": false,
          "usedBytes": 0,
          "warnBytes": 8589934592,
          "warning": false,
        },
        "status": 200,
      }
    `);

    const init = await s.request(`${attachments}/uploads`, {
      ...scope, filename: "notes.txt", mimeType: "text/plain", expectedBytes: 5
    });
    const { upload } = (await init.clone().json()) as { upload: { id: string; attachmentId: string } };
    expect(await response(init)).toMatchInlineSnapshot(`
      {
        "body": {
          "idempotent": false,
          "quota": {
            "byWorkspace": [
              {
                "blobCount": 0,
                "derivedBytes": 0,
                "originalBytes": 0,
                "partialUploadBytes": 5,
                "totalBytes": 5,
                "uploadCount": 1,
                "workspaceId": "ws_1",
              },
            ],
            "derivedBytes": 0,
            "hardCapBytes": 10737418240,
            "originalBytes": 0,
            "partialUploadBytes": 5,
            "paused": false,
            "usedBytes": 5,
            "warnBytes": 8589934592,
            "warning": false,
          },
          "upload": {
            "attachmentId": "<att>",
            "chunkSize": 1048576,
            "clientUploadKey": null,
            "createdAt": "<time>",
            "declaredMime": "text/plain",
            "expectedBytes": 5,
            "expectedSha256": null,
            "expiresAt": "<time>",
            "filename": "notes.txt",
            "id": "<upl>",
            "receivedBytes": 0,
            "reservedBytes": 5,
            "state": "uploading",
            "threadId": null,
            "updatedAt": "<time>",
            "workspaceId": "ws_1",
          },
        },
        "status": 201,
      }
    `);
    const uploadPath = `/uploads/${upload.id}`;
    expect(await response(await get(uploadPath))).toMatchInlineSnapshot(`
      {
        "body": {
          "upload": {
            "attachmentId": "<att>",
            "chunkSize": 1048576,
            "clientUploadKey": null,
            "createdAt": "<time>",
            "declaredMime": "text/plain",
            "expectedBytes": 5,
            "expectedSha256": null,
            "expiresAt": "<time>",
            "filename": "notes.txt",
            "id": "<upl>",
            "receivedBytes": 0,
            "reservedBytes": 5,
            "state": "uploading",
            "threadId": null,
            "updatedAt": "<time>",
            "workspaceId": "ws_1",
          },
        },
        "status": 200,
      }
    `);
    const append = (body: BodyInit) => fetch(`${s.baseUrl}${attachments}${uploadPath}/chunks?${query}`, {
      method: "PUT", headers: { "x-upload-offset": "0" }, body
    });
    expect(await response(await append(Buffer.alloc(ATTACHMENT_MAX_CHUNK_BYTES + 1)))).toMatchInlineSnapshot(`
      {
        "body": {
          "code": "chunk_too_large",
          "error": "Chunk exceeds maximum chunk size",
        },
        "status": 413,
      }
    `);
    expect(await response(await append("hello"))).toMatchInlineSnapshot(`
      {
        "body": {
          "upload": {
            "attachmentId": "<att>",
            "chunkSize": 1048576,
            "clientUploadKey": null,
            "createdAt": "<time>",
            "declaredMime": "text/plain",
            "expectedBytes": 5,
            "expectedSha256": null,
            "expiresAt": "<time>",
            "filename": "notes.txt",
            "id": "<upl>",
            "receivedBytes": 5,
            "reservedBytes": 5,
            "state": "uploading",
            "threadId": null,
            "updatedAt": "<time>",
            "workspaceId": "ws_1",
          },
        },
        "status": 200,
      }
    `);
    expect(await response(await s.request(`${attachments}${uploadPath}/complete`, scope))).toMatchInlineSnapshot(`
      {
        "body": {
          "attachment": {
            "createdAt": "<time>",
            "declaredMime": "text/plain",
            "derivedBytes": 0,
            "detectedMime": "text/plain",
            "filename": "notes.txt",
            "finalizedAt": "<time>",
            "id": "<att>",
            "parentAttachmentId": null,
            "safetyStatus": "clean",
            "sha256": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
            "sizeBytes": 5,
            "status": "ready",
            "threadId": null,
            "updatedAt": "<time>",
            "workspaceId": "ws_1",
          },
          "idempotent": false,
          "quota": {
            "byWorkspace": [
              {
                "blobCount": 1,
                "derivedBytes": 0,
                "originalBytes": 5,
                "partialUploadBytes": 0,
                "totalBytes": 5,
                "uploadCount": 0,
                "workspaceId": "ws_1",
              },
            ],
            "derivedBytes": 0,
            "hardCapBytes": 10737418240,
            "originalBytes": 5,
            "partialUploadBytes": 0,
            "paused": false,
            "usedBytes": 5,
            "warnBytes": 8589934592,
            "warning": false,
          },
          "safetyReport": {
            "blindSpots": [],
            "canApproveWarning": false,
            "canRedact": false,
            "declaredMime": "text/plain",
            "detectedKind": "text",
            "detectedMime": "text/plain",
            "extensionMismatch": false,
            "findings": [],
            "redactedAttachmentId": null,
            "reviewedAt": null,
            "reviewerDecision": null,
            "scannedAt": "<time>",
            "status": "clean",
          },
          "upload": {
            "attachmentId": "<att>",
            "chunkSize": 1048576,
            "clientUploadKey": null,
            "createdAt": "<time>",
            "declaredMime": "text/plain",
            "expectedBytes": 5,
            "expectedSha256": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
            "expiresAt": "<time>",
            "filename": "notes.txt",
            "id": "<upl>",
            "receivedBytes": 5,
            "reservedBytes": 0,
            "state": "completed",
            "threadId": null,
            "updatedAt": "<time>",
            "workspaceId": "ws_1",
          },
        },
        "status": 200,
      }
    `);

    const file = `/${upload.attachmentId}`;
    expect(await response(await get(file))).toMatchInlineSnapshot(`
      {
        "body": {
          "attachment": {
            "createdAt": "<time>",
            "declaredMime": "text/plain",
            "derivedBytes": 0,
            "detectedMime": "text/plain",
            "filename": "notes.txt",
            "finalizedAt": "<time>",
            "id": "<att>",
            "parentAttachmentId": null,
            "safetyStatus": "clean",
            "sha256": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
            "sizeBytes": 5,
            "status": "ready",
            "threadId": null,
            "updatedAt": "<time>",
            "workspaceId": "ws_1",
          },
          "refs": [],
          "safetyReport": {
            "blindSpots": [],
            "canApproveWarning": false,
            "canRedact": false,
            "declaredMime": "text/plain",
            "detectedKind": "text",
            "detectedMime": "text/plain",
            "extensionMismatch": false,
            "findings": [],
            "redactedAttachmentId": null,
            "reviewedAt": null,
            "reviewerDecision": null,
            "scannedAt": "<time>",
            "status": "clean",
          },
        },
        "status": 200,
      }
    `);
    expect(await fileResponse(await get(`${file}/content`))).toMatchInlineSnapshot(`
      {
        "body": "hello",
        "headers": {
          "cache-control": "private, no-store",
          "content-disposition": "attachment; filename="notes.txt"; filename*=UTF-8''notes.txt",
          "content-length": "5",
          "content-security-policy": null,
          "content-type": "text/plain",
          "x-content-type-options": "nosniff",
        },
        "status": 200,
      }
    `);
    expect(await response(await get(`${file}/thumbnail`))).toMatchInlineSnapshot(`
      {
        "body": "",
        "status": 204,
      }
    `);
    expect(await response(await fetch(`${s.baseUrl}${attachments}${file}/picture?${query}&size=unknown`))).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "size must be original, balanced or compact",
        },
        "status": 400,
      }
    `);
    expect(await response(await s.request(`${attachments}${file}/safety/approve`, scope))).toMatchInlineSnapshot(`
      {
        "body": {
          "attachment": {
            "createdAt": "<time>",
            "declaredMime": "text/plain",
            "derivedBytes": 25,
            "detectedMime": "text/plain",
            "filename": "notes.txt",
            "finalizedAt": "<time>",
            "id": "<att>",
            "parentAttachmentId": null,
            "safetyStatus": "clean",
            "sha256": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
            "sizeBytes": 5,
            "status": "ready",
            "threadId": null,
            "updatedAt": "<time>",
            "workspaceId": "ws_1",
          },
          "safetyReport": {
            "blindSpots": [],
            "canApproveWarning": false,
            "canRedact": false,
            "declaredMime": "text/plain",
            "detectedKind": "text",
            "detectedMime": "text/plain",
            "extensionMismatch": false,
            "findings": [],
            "redactedAttachmentId": null,
            "reviewedAt": null,
            "reviewerDecision": null,
            "scannedAt": "<time>",
            "status": "clean",
          },
        },
        "status": 200,
      }
    `);
    expect(await response(await s.request(`${attachments}${file}/safety/redact`, scope))).toMatchInlineSnapshot(`
      {
        "body": {
          "code": "cannot_redact",
          "error": "No redactable secret patterns found in attachment",
        },
        "status": 400,
      }
    `);
    expect(await response(await get(file, "DELETE"))).toMatchInlineSnapshot(`
      {
        "body": {
          "ok": true,
        },
        "status": 200,
      }
    `);

    const aborted = await s.request(`${attachments}/uploads`, {
      ...scope, filename: "abort.txt", mimeType: "text/plain", expectedBytes: 1
    });
    const { upload: other } = (await aborted.json()) as { upload: { id: string } };
    expect(await response(await get(`/uploads/${other.id}`, "DELETE"))).toMatchInlineSnapshot(`
      {
        "body": {
          "upload": {
            "attachmentId": "<att>",
            "chunkSize": 1048576,
            "clientUploadKey": null,
            "createdAt": "<time>",
            "declaredMime": "text/plain",
            "expectedBytes": 1,
            "expectedSha256": null,
            "expiresAt": "<time>",
            "filename": "abort.txt",
            "id": "<upl>",
            "receivedBytes": 0,
            "reservedBytes": 0,
            "state": "aborted",
            "threadId": null,
            "updatedAt": "<time>",
            "workspaceId": "ws_1",
          },
        },
        "status": 200,
      }
    `);
  });

  it("matches named draft, conflict and preview routes", async () => {
    const s = await startServer();
    const scope = { workspaceId: s.ws1.id, preThreadKey: "ptk_parity_01" };
    const draftPath = `${attachments}/drafts`;
    const draftUrl = `${s.baseUrl}${draftPath}?${new URLSearchParams(scope)}`;
    expect(await response(await fetch(draftUrl))).toMatchInlineSnapshot(`
      {
        "body": {
          "conflicts": [],
          "draft": {
            "clearedAtRevision": null,
            "createdAt": "<time>",
            "id": "",
            "items": [],
            "preThreadKey": "ptk_parity_01",
            "revision": 0,
            "text": "",
            "threadId": null,
            "updatedAt": "<time>",
            "updatedByDevice": null,
            "workspaceId": "ws_1",
          },
        },
        "status": 200,
      }
    `);
    expect(await response(await s.request(draftPath, { ...scope, baseRevision: 0, text: "First", items: [] }, "PUT"))).toMatchInlineSnapshot(`
      {
        "body": {
          "conflicts": [],
          "draft": {
            "clearedAtRevision": null,
            "createdAt": "<time>",
            "id": "<drf>",
            "items": [],
            "preThreadKey": "ptk_parity_01",
            "revision": 1,
            "text": "First",
            "threadId": null,
            "updatedAt": "<time>",
            "updatedByDevice": null,
            "workspaceId": "ws_1",
          },
        },
        "status": 200,
      }
    `);
    expect(await response(await s.request(`${draftPath}/import`, { ...scope, text: "Old draft" }))).toMatchInlineSnapshot(`
      {
        "body": {
          "conflict": {
            "baseRevision": 0,
            "createdAt": "<time>",
            "deviceId": null,
            "draftId": "<drf>",
            "id": "<dcf>",
            "items": [],
            "preThreadKey": "ptk_parity_01",
            "resolvedAt": null,
            "serverRevision": 1,
            "source": "legacy_import",
            "status": "open",
            "text": "Old draft",
            "threadId": null,
            "workspaceId": "ws_1",
          },
          "conflicts": [
            {
              "baseRevision": 0,
              "createdAt": "<time>",
              "deviceId": null,
              "draftId": "<drf>",
              "id": "<dcf>",
              "items": [],
              "preThreadKey": "ptk_parity_01",
              "resolvedAt": null,
              "serverRevision": 1,
              "source": "legacy_import",
              "status": "open",
              "text": "Old draft",
              "threadId": null,
              "workspaceId": "ws_1",
            },
          ],
          "draft": {
            "clearedAtRevision": null,
            "createdAt": "<time>",
            "id": "<drf>",
            "items": [],
            "preThreadKey": "ptk_parity_01",
            "revision": 1,
            "text": "First",
            "threadId": null,
            "updatedAt": "<time>",
            "updatedByDevice": null,
            "workspaceId": "ws_1",
          },
          "outcome": "conflict_preserved",
        },
        "status": 200,
      }
    `);
    expect(await response(await s.request(`${draftPath}/conflicts/dcf_12345678/resolve`, {
      ...scope, action: "keep_current"
    }))).toMatchInlineSnapshot(`
      {
        "body": {
          "code": "conflict_not_found",
          "error": "Unknown draft conflict: dcf_12345678",
        },
        "status": 404,
      }
    `);
    expect(await response(await s.request(`${draftPath}/promote`, { ...scope, threadId: "missing" }))).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Unknown thread: missing",
        },
        "status": 404,
      }
    `);
    expect(await response(await fetch(draftUrl, { method: "DELETE" }))).toMatchInlineSnapshot(`
      {
        "body": {
          "conflicts": [
            {
              "baseRevision": 0,
              "createdAt": "<time>",
              "deviceId": null,
              "draftId": "<drf>",
              "id": "<dcf>",
              "items": [],
              "preThreadKey": "ptk_parity_01",
              "resolvedAt": null,
              "serverRevision": 1,
              "source": "legacy_import",
              "status": "open",
              "text": "Old draft",
              "threadId": null,
              "workspaceId": "ws_1",
            },
          ],
          "draft": {
            "clearedAtRevision": null,
            "createdAt": "<time>",
            "id": "<drf>",
            "items": [],
            "preThreadKey": "ptk_parity_01",
            "revision": 2,
            "text": "",
            "threadId": null,
            "updatedAt": "<time>",
            "updatedByDevice": null,
            "workspaceId": "ws_1",
          },
        },
        "status": 200,
      }
    `);
    expect(await response(await s.request(`${attachments}/preview`, {
      workspaceId: s.ws1.id, agent: "claude", mode: "ask", prompt: "Review this", attachments: []
    }))).toMatchInlineSnapshot(`
      {
        "body": {
          "appendix": "",
          "blocks": [],
          "engine": "claude",
          "estimateUncertain": false,
          "estimatedAddedTokens": 0,
          "heavy": {
            "approvalKey": "v1:claude:",
            "estimatedAddedTokens": 0,
            "imageCount": 0,
            "imageThreshold": 10,
            "nativeImageCount": 0,
            "reasons": [],
            "required": false,
            "tokenThreshold": 10000,
          },
          "imageCount": 0,
          "inlineBytes": 0,
          "inlineLimitBytes": 131072,
          "perFileInlineLimitBytes": 49152,
          "prompt": "Review this",
          "supported": true,
          "totalBytes": 0,
        },
        "status": 200,
      }
    `);
  });

  it("lists and serves HTML outputs, keeps HEAD behavior and deletes the output", async () => {
    const s = await startServer({ attachmentsEnabled: false });
    const markup = "<p>Run output</p>";
    const runId = "run_parity";
    const outputDir = await ensureRunOutputsDir(s.hubDir, runId);
    await fs.writeFile(path.join(outputDir, "preview.html"), markup);
    const output = s.db.addRunOutput({
      id: "preview", runId, workspaceId: s.ws1.id, kind: "mockup", title: "Preview",
      filename: "preview.html", relPath: "preview.html", mimeType: "text/html; charset=utf-8", sizeBytes: markup.length
    });
    const listUrl = `${s.baseUrl}/api/outputs?workspaceId=${s.ws1.id}&kind=mockup`;
    const recordUrl = `${s.baseUrl}/api/outputs/${output.id}`;
    expect(await response(await fetch(listUrl))).toMatchInlineSnapshot(`
      {
        "body": {
          "outputs": [
            {
              "agent": null,
              "createdAt": "<time>",
              "filename": "preview.html",
              "id": "preview",
              "kind": "mockup",
              "messageId": null,
              "mimeType": "text/html; charset=utf-8",
              "previewText": null,
              "relPath": "preview.html",
              "runId": "run_parity",
              "sizeBytes": 17,
              "threadId": null,
              "title": "Preview",
              "workspaceId": "ws_1",
            },
          ],
          "workspaceId": "ws_1",
        },
        "status": 200,
      }
    `);
    expect(await fileResponse(await fetch(`${recordUrl}/content`))).toMatchInlineSnapshot(`
      {
        "body": "<p>Run output</p>",
        "headers": {
          "cache-control": "private, max-age=3600",
          "content-disposition": null,
          "content-length": "17",
          "content-security-policy": "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data: blob:;",
          "content-type": "text/html; charset=utf-8",
          "x-content-type-options": "nosniff",
        },
        "status": 200,
      }
    `);
    expect(await response(await fetch(`${recordUrl}/content`, { method: "HEAD" }))).toMatchInlineSnapshot(`
      {
        "body": "",
        "status": 200,
      }
    `);
    expect(await response(await fetch(recordUrl, { method: "DELETE" }))).toMatchInlineSnapshot(`
      {
        "body": {
          "ok": true,
        },
        "status": 200,
      }
    `);
    expect(await response(await fetch(`${recordUrl}/content`))).toMatchInlineSnapshot(`
      {
        "body": {
          "error": "Unknown output: preview",
        },
        "status": 404,
      }
    `);
  });
});
