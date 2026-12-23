import { base64EncodedBytes, coerceFileMarks, type FileMark, getEngineImageProfile } from "@luka-ai-hub/core";
import { isAccountAgent } from "../../accounts.js";
import type { PictureDeliveryPolicy, PreparedSentAttachments } from "../../attachments/send.js";
import type { ThreadRecord } from "../../db.js";
import { HttpError } from "../../infra/http.js";
import type { PreparedMarks } from "../../runFiles/marks.js";
import type { RunFiles } from "../../runFiles/service.js";

/** What a send says he marked in files (ADR 0082 slice 08). */
export function readFileMarks(raw: unknown): FileMark[] {
  const marks = coerceFileMarks(raw);
  if (!marks) throw new HttpError(400, "The marks on the files could not be read, so nothing was sent");
  return marks;
}

/** The marks of a send for the engine that answers it. Crops share the turn's pictures with its files. */
export async function prepareTurnMarks(
  runFiles: Pick<RunFiles, "prepareMarks">,
  { marks, thread, engine, policy, files }: {
    marks: readonly FileMark[]; thread: ThreadRecord | null; engine: string;
    policy: PictureDeliveryPolicy | undefined; files: PreparedSentAttachments | undefined;
  }
): Promise<PreparedMarks | undefined> {
  if (marks.length === 0) return undefined;
  if (!thread) throw new HttpError(400, "Marks on files can only be sent in their thread");
  const images = files?.images ?? [];
  const profile = policy?.canSendNativeImage ? getEngineImageProfile(engine) : undefined;
  const prepared = await runFiles.prepareMarks({
    marks, threadId: thread.id, local: isAccountAgent(engine), before: images.length,
    room: profile
      ? {
          pictures: profile.maxPerRequest - images.length,
          bytes: profile.totalMaxBase64Bytes - images.reduce((sum, image) => sum + base64EncodedBytes(image.bytes.byteLength), 0)
        }
      : { pictures: 0, bytes: 0 }
  });
  if (!prepared) throw new HttpError(400, "A marked file belongs to another thread");
  return prepared;
}

/** The marks on his saved message, beside what else it keeps. */
export function withMarksKept(kept: { metadata?: Record<string, unknown> }, marks: PreparedMarks | undefined): { metadata?: Record<string, unknown> } {
  return marks ? { metadata: { ...kept.metadata, fileMarks: marks.kept } } : kept;
}
