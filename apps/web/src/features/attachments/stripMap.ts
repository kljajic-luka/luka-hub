import type { Dispatch, SetStateAction } from "react";
import type { AttachmentDraftRecord } from "@luka-ai-hub/core/attachments";
import type { AttachmentDraftTargetInput } from "../../shared/api/attachmentDrafts.ts";
import { createEmptyStripState, revokePreviewUrls, type AttachmentStripState, type StripTransitionResult } from "../../utils/attachmentTileStrip.ts";

export function updateStripMapForKey(
  key: string,
  apply: (cur: AttachmentStripState) => StripTransitionResult,
  stripsRef: { current: Record<string, AttachmentStripState> },
  setStrips: Dispatch<SetStateAction<Record<string, AttachmentStripState>>>
): void {
  const current = stripsRef.current[key] ?? createEmptyStripState();
  const { state: next, revokedUrls } = apply(current);
  if (revokedUrls.length > 0) revokePreviewUrls(revokedUrls);
  if (next === current) return;
  const nextMap = { ...stripsRef.current };
  if (next.tiles.length === 0 && !next.undo && !next.viewerItemId) {
    delete nextMap[key];
  } else {
    nextMap[key] = next;
  }
  stripsRef.current = nextMap;
  setStrips(nextMap);
}

export interface SendDraft {
  target: AttachmentDraftTargetInput;
  /** The revision that holds exactly this text and these files. The hub gives it to one message only. */
  revision?: number;
  /** Set only when the draft could not move into the new thread. */
  preThreadKey?: string;
}

/** The draft as Send found it. Anything but `ok` sends nothing and says why. */
export type FlushedDraft =
  | ({ status: "ok" } & SendDraft)
  | { status: "taken"; draft: AttachmentDraftRecord | null }
  | { status: "changed"; draft: AttachmentDraftRecord }
  | { status: "failed"; message: string };

export const newTileId = () => `itm_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

/** `?attachmentFixtures=1` shows sample files on the strip, for screenshots. */
export const showsAttachmentFixtures = () =>
  typeof window !== "undefined" && new URLSearchParams(window.location.search).get("attachmentFixtures") === "1";
