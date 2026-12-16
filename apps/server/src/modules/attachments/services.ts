import { recoverWorkspaceCopies } from "../../attachments/workspaceCopy.js";
import { agyImageStagingRoot, sweepStaleAgyImageStagingDirs } from "@luka-ai-hub/core";
import path from "node:path";
import type { AppServerDeps } from "../../appServerDeps.js";
import { DocumentReader } from "../../attachments/documents.js";
import { PictureReader } from "../../attachments/images.js";
import type { HubDatabase } from "../../db.js";
import { HttpError } from "../../infra/http.js";

/** The private attachment stores, their readers and the hourly cleanup (ADR 0070 A8). */
export function createAttachmentServices(deps: AppServerDeps, db: HubDatabase, hubDir: string) {
  const attachments = deps.attachmentsEnabled
    ? db.openAttachmentStorage(
        deps.attachmentsStorage?.rootDir ?? path.join(hubDir, ".hub", "attachments"),
        {
          maxFileBytes: deps.attachmentsStorage?.maxFileBytes,
          warnBytes: deps.attachmentsStorage?.warnBytes,
          hardCapBytes: deps.attachmentsStorage?.hardCapBytes,
          abandonedTtlMs: deps.attachmentsStorage?.abandonedTtlMs,
          now: deps.attachmentsStorage?.now
        }
      )
    : undefined;
  const documents = attachments
    ? new DocumentReader(attachments, { limits: deps.attachmentsStorage?.documentLimits, now: deps.attachmentsStorage?.now })
    : undefined;
  const pictures = attachments
    ? new PictureReader(attachments, { tools: deps.attachmentsStorage?.imageTools, now: deps.attachmentsStorage?.now })
    : undefined;
  const attachmentsReady = attachments ? attachments.reconcileOnStartup().then(async (report) => {
    await recoverWorkspaceCopies(db, attachments);
    return report;
  }) : undefined;
  attachmentsReady?.catch(() => undefined);
  const requireAttachmentsEnabled = () => {
    if (!deps.attachmentsEnabled) {
      throw new HttpError(404, "Attachments feature is disabled");
    }
  };

  const requireAttachmentsStore = async () => {
    requireAttachmentsEnabled();
    if (!attachments) {
      throw new HttpError(404, "Attachments feature is disabled");
    }
    await attachmentsReady;
    return attachments;
  };
  const agyImageStagingDir = attachments ? agyImageStagingRoot(hubDir) : undefined;
  if (agyImageStagingDir) {
    void sweepStaleAgyImageStagingDirs(agyImageStagingDir).catch(() => undefined);
  }
  const attachmentsCleanupTimer = attachments
    ? setInterval(() => {
        void (async () => {
          await attachmentsReady?.catch(() => undefined);
          db.releaseSettledResetFiles();
          await attachments.cleanupExpired();
          if (agyImageStagingDir) {
            await sweepStaleAgyImageStagingDirs(agyImageStagingDir);
          }
        })().catch(() => undefined);
      }, deps.attachmentsStorage?.cleanupIntervalMs ?? 60 * 60_000)
    : undefined;
  attachmentsCleanupTimer?.unref?.();
  const attachmentDrafts = attachments
    ? db.openAttachmentDraftStore(attachments, {
        maxFileBytes: deps.attachmentsStorage?.maxFileBytes,
        now: deps.attachmentsStorage?.now
      })
    : undefined;
  db.markOrphanedRunsInterrupted();
  const followUps = attachmentDrafts ? db.openAttachmentQueue(attachmentDrafts, { now: deps.attachmentsStorage?.now }) : undefined;
  if (attachments) {
    db.releaseAllActiveTurnAttachmentRefs();
    db.releaseSettledResetFiles(true);
  }
  const stopAttachments = () => {
    if (attachmentsCleanupTimer) clearInterval(attachmentsCleanupTimer);
    pictures?.close();
  };
  return {
    attachments, documents, pictures, attachmentsReady, requireAttachmentsEnabled, requireAttachmentsStore,
    attachmentDrafts, followUps, stopAttachments
  };
}
