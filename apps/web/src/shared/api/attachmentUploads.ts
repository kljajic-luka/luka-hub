import type {
  AttachmentBlobSummary, AttachmentImageSize, AttachmentSafetyReport, AttachmentSendItemInput, AttachmentSendPreview, AttachmentStorageSummary,
  AttachmentUploadRecord
} from "@luka-ai-hub/core/attachments";
import type { ThreadMode } from "../types/workspace.ts";
import { ApiError, apiJson, getSavedToken, readErrorText } from "./client.ts";

export interface AttachmentUploadScopeInput {
  workspaceId: string;
  threadId?: string | null;
}

export interface InitAttachmentUploadPayload {
  upload: AttachmentUploadRecord;
  quota: AttachmentStorageSummary;
  idempotent: boolean;
}

export interface FetchAttachmentUploadPayload {
  upload: AttachmentUploadRecord;
}

export interface CompleteAttachmentUploadPayload {
  attachment: AttachmentBlobSummary;
  safetyReport: AttachmentSafetyReport | null;
  upload: AttachmentUploadRecord;
  quota: AttachmentStorageSummary;
  idempotent: boolean;
}

export interface AbortAttachmentUploadPayload {
  upload: AttachmentUploadRecord;
}

function buildUploadScopeQuery(scope: AttachmentUploadScopeInput): string {
  const params = new URLSearchParams();
  params.set("workspaceId", scope.workspaceId);
  if (scope.threadId) {
    params.set("threadId", scope.threadId);
  }
  return params.toString();
}

export async function initAttachmentUpload(
  input: {
    workspaceId: string;
    threadId?: string | null;
    filename: string;
    mimeType?: string;
    expectedBytes: number;
    expectedSha256?: string | null;
    clientUploadKey?: string | null;
    chunkSize?: number;
  },
  signal?: AbortSignal
): Promise<InitAttachmentUploadPayload> {
  return apiJson<InitAttachmentUploadPayload>("/api/attachments/uploads", {
    method: "POST",
    signal,
    body: JSON.stringify({
      workspaceId: input.workspaceId,
      threadId: input.threadId ?? undefined,
      filename: input.filename,
      ...(input.mimeType ? { mimeType: input.mimeType } : {}),
      expectedBytes: input.expectedBytes,
      ...(input.expectedSha256 ? { expectedSha256: input.expectedSha256 } : {}),
      ...(input.clientUploadKey ? { clientUploadKey: input.clientUploadKey } : {}),
      ...(input.chunkSize !== undefined ? { chunkSize: input.chunkSize } : {})
    })
  });
}

export async function fetchAttachmentUploadStatus(
  uploadId: string,
  scope: AttachmentUploadScopeInput,
  signal?: AbortSignal
): Promise<FetchAttachmentUploadPayload> {
  return apiJson<FetchAttachmentUploadPayload>(
    `/api/attachments/uploads/${encodeURIComponent(uploadId)}?${buildUploadScopeQuery(scope)}`,
    { signal }
  );
}

export async function uploadAttachmentChunk(input: {
  uploadId: string;
  scope: AttachmentUploadScopeInput;
  offset: number;
  chunk: ArrayBuffer;
  signal?: AbortSignal;
}): Promise<FetchAttachmentUploadPayload> {
  const headers: Record<string, string> = {
    "content-type": "application/octet-stream",
    "x-upload-offset": String(input.offset)
  };
  const token = getSavedToken();
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  const res = await fetch(
    `/api/attachments/uploads/${encodeURIComponent(input.uploadId)}/chunks?${buildUploadScopeQuery(input.scope)}`,
    {
      method: "PUT",
      headers,
      body: input.chunk,
      signal: input.signal
    }
  );
  const text = await res.text();
  let data: (FetchAttachmentUploadPayload & { error?: string }) | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as FetchAttachmentUploadPayload & { error?: string };
    } catch {
      if (!res.ok) {
        throw new ApiError(res.status, text || `Chunk upload failed (${res.status})`);
      }
      throw new ApiError(res.status, "Invalid JSON response from chunk upload");
    }
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `Chunk upload failed (${res.status})`, data ?? undefined);
  }
  return (data ?? {}) as FetchAttachmentUploadPayload;
}

export async function completeAttachmentUpload(input: {
  uploadId: string;
  scope: AttachmentUploadScopeInput;
  expectedSha256?: string | null;
  signal?: AbortSignal;
}): Promise<CompleteAttachmentUploadPayload> {
  return apiJson<CompleteAttachmentUploadPayload>(
    `/api/attachments/uploads/${encodeURIComponent(input.uploadId)}/complete`,
    {
      method: "POST",
      signal: input.signal,
      body: JSON.stringify({
        workspaceId: input.scope.workspaceId,
        threadId: input.scope.threadId ?? undefined,
        ...(input.expectedSha256 ? { expectedSha256: input.expectedSha256 } : {})
      })
    }
  );
}

async function fetchAttachmentBlob(path: string, cache: RequestCache, failed: string, signal?: AbortSignal): Promise<Blob> {
  const token = getSavedToken();
  const res = await fetch(`/api/attachments/${path}`, {
    cache,
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    signal
  });
  if (!res.ok) throw new ApiError(res.status, (await readErrorText(res)) || `${failed} (${res.status})`);
  return res.blob();
}

/** The original of a sent file. The sign-in goes in a header, never in the address. */
export function fetchAttachmentContentBlob(
  attachmentId: string,
  scope: { workspaceId: string; threadId?: string | null },
  signal?: AbortSignal
): Promise<Blob> {
  return fetchAttachmentBlob(`${encodeURIComponent(attachmentId)}/content?${buildUploadScopeQuery(scope)}`, "no-store", "Could not open this file", signal);
}

/** A picture the hub made of an attachment: upright, bounded and without metadata. */
export function fetchAttachmentPictureBlob(
  attachmentId: string,
  what: "thumbnail" | AttachmentImageSize,
  scope: { workspaceId: string; threadId?: string | null },
  signal?: AbortSignal
): Promise<Blob> {
  const query = buildUploadScopeQuery(scope);
  const path = what === "thumbnail" ? `thumbnail?${query}` : `picture?size=${what}&${query}`;
  return fetchAttachmentBlob(`${encodeURIComponent(attachmentId)}/${path}`, "default", "Could not open this picture", signal);
}

export async function abortAttachmentUpload(
  uploadId: string,
  scope: AttachmentUploadScopeInput
): Promise<AbortAttachmentUploadPayload> {
  return apiJson<AbortAttachmentUploadPayload>(
    `/api/attachments/uploads/${encodeURIComponent(uploadId)}?${buildUploadScopeQuery(scope)}`,
    { method: "DELETE" }
  );
}

/** Read-only "What the agent sees" preview built on the hub from the real send formatter. */
export async function previewAttachmentSend(
  input: {
    workspaceId: string;
    threadId?: string | null;
    agent: string;
    persona?: string;
    mode?: ThreadMode;
    prompt?: string;
    explicitTarget?: boolean;
    switchAgent?: boolean;
    attachments: AttachmentSendItemInput[];
    pictureSecretApprovals?: string[];
  },
  signal?: AbortSignal
): Promise<AttachmentSendPreview> {
  return apiJson<AttachmentSendPreview>("/api/attachments/preview", {
    method: "POST",
    signal,
    body: JSON.stringify({
      workspaceId: input.workspaceId,
      threadId: input.threadId ?? undefined,
      agent: input.agent,
      ...(input.persona ? { persona: input.persona } : {}),
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
      ...(input.explicitTarget ? { explicitTarget: true } : {}),
      ...(input.switchAgent ? { switchAgent: true } : {}),
      ...(input.pictureSecretApprovals?.length
        ? { pictureSecretApprovals: input.pictureSecretApprovals }
        : {}),
      attachments: input.attachments
    })
  });
}
