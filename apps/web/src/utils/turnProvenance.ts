/**
 * Who wrote a turn (ADR 0042, ledger P03), worked out from how the draft was made: any paste
 * of a long block marks the turn as `third_party` (it may be someone else's words), any
 * dictation as `owner_voice`, everything else as `owner_text`. Walk capture reads only owner
 * turns, and auto-files only spoken ones.
 */
export type TurnProvenance = "owner_voice" | "owner_text" | "third_party";

export interface DraftOrigin {
  dictated: boolean;
  pasted: boolean;
}

/** A paste this long is treated as someone else's text; short pastes are usually a word or a path. */
export const THIRD_PARTY_PASTE_CHARS = 280;

export function emptyDraftOrigin(): DraftOrigin {
  return { dictated: false, pasted: false };
}

export function notePaste(origin: DraftOrigin, pastedText: string): DraftOrigin {
  return pastedText.trim().length >= THIRD_PARTY_PASTE_CHARS ? { ...origin, pasted: true } : origin;
}

export function turnProvenance(origin: DraftOrigin): TurnProvenance {
  if (origin.pasted) return "third_party";
  return origin.dictated ? "owner_voice" : "owner_text";
}
