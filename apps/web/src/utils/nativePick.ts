/**
 * Files the iPhone app picked or pasted (bridge version 3, iPhone audit F56 A, decision D1).
 *
 * The app keeps each file under an unguessable `luka-pick://file/<id>` address and serves it
 * once. The page reads it into a `File` and hands it to the same intake as a file input, so the
 * limits, the large-upload question and the secret checks all run before any upload. Only the
 * app's own addresses are read; a name is cleaned again here, and nothing logs a name or path.
 */

import { sanitizeAttachmentFilename } from "@luka-ai-hub/core/attachments";
import { decodeBase64ToFile, inferMimeTypeForFilename } from "./attachmentIntake.ts";
import { NATIVE_PICK_URL, type NativeAttachedFilePayload } from "./nativeComposer.ts";

type FetchLike = (url: string) => Promise<{ ok: boolean; blob(): Promise<Blob> }>;

export interface NativePickRead {
  /** In the order he picked them. */
  files: File[];
  /** Files the app named but whose bytes could not be read. */
  missing: number;
}

export async function readNativePickedFiles(
  payload: readonly NativeAttachedFilePayload[],
  fetchImpl: FetchLike = (url) => fetch(url)
): Promise<NativePickRead> {
  const read = await Promise.all(
    payload.map(async (item): Promise<File | null> => {
      if (item.dataBase64) {
        return decodeBase64ToFile({ filename: item.filename, mimeType: item.mimeType, dataBase64: item.dataBase64 });
      }
      if (!item.url || !NATIVE_PICK_URL.test(item.url)) return null;
      try {
        const res = await fetchImpl(item.url);
        if (!res.ok) return null;
        const blob = await res.blob();
        const name = sanitizeAttachmentFilename(item.filename || "attachment");
        return new File([blob], name, { type: inferMimeTypeForFilename(name, item.mimeType ?? blob.type) });
      } catch {
        return null;
      }
    })
  );
  const files = read.filter((f): f is File => f !== null);
  // Pre-uploaded ids are not counted here: they take their own path.
  const named = payload.filter((p) => !p.attachmentId).length;
  return { files, missing: named - files.length };
}

/** One pick, one answer: a second delivery of the same pick adds nothing. */
export function createPickDeduper(limit = 64) {
  const seen: string[] = [];
  return {
    claim(pickId: string | undefined): boolean {
      if (!pickId) return true;
      if (seen.includes(pickId)) return false;
      seen.push(pickId);
      if (seen.length > limit) seen.shift();
      return true;
    }
  };
}
