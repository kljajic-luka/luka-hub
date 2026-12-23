/**
 * Strict validation for protocol v2 phone answers written to `Sotto --remote` stdin.
 *
 * Only exact shapes with known keys pass through. Nothing here logs or retains answer text,
 * digests or folder paths.
 */

/** Matches `RemoteProtocol.answerBytes` in Swift (4 KiB). */
export const MAX_ANSWER_BYTES = 4 * 1024;

const ANSWER_PROTOCOL_VERSION = 2;
const MAX_FOLDER_CHARS = 2048;
const HEX_DIGEST_RE = /^[0-9a-f]{64}$/;

export type ValidatedAnswer =
  | { v: 2; type: "hold"; cardId: number; digest: string }
  | { v: 2; type: "cancel"; cardId: number }
  | { v: 2; type: "pickFolder"; cardId: number; folder: string };

type AnswerValidation =
  | { ok: true; answer: ValidatedAnswer }
  | { ok: false; code: "unreadable" | "wrongVersion"; message: string };

function hasExactKeys(obj: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(obj);
  return keys.length === expected.length && expected.every((key) => Object.prototype.hasOwnProperty.call(obj, key));
}

function isCardId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

export function validateAnswer(raw: Record<string, unknown>): AnswerValidation {
  if (raw.v !== ANSWER_PROTOCOL_VERSION) {
    if (typeof raw.v === "number") {
      return { ok: false, code: "wrongVersion", message: "Sotto on the Mac and on the iPhone do not match" };
    }
    return { ok: false, code: "unreadable", message: "The Mac could not read the answer" };
  }
  const cardId = raw.cardId;
  if (!isCardId(cardId)) {
    return { ok: false, code: "unreadable", message: "The Mac could not read the answer" };
  }
  switch (raw.type) {
    case "hold": {
      if (!hasExactKeys(raw, ["v", "type", "cardId", "digest"])) {
        return { ok: false, code: "unreadable", message: "The Mac could not read the answer" };
      }
      if (typeof raw.digest !== "string" || !HEX_DIGEST_RE.test(raw.digest)) {
        return { ok: false, code: "unreadable", message: "The Mac could not read the answer" };
      }
      return { ok: true, answer: { v: 2, type: "hold", cardId, digest: raw.digest } };
    }
    case "cancel": {
      if (!hasExactKeys(raw, ["v", "type", "cardId"])) {
        return { ok: false, code: "unreadable", message: "The Mac could not read the answer" };
      }
      return { ok: true, answer: { v: 2, type: "cancel", cardId } };
    }
    case "pickFolder": {
      if (!hasExactKeys(raw, ["v", "type", "cardId", "folder"])) {
        return { ok: false, code: "unreadable", message: "The Mac could not read the answer" };
      }
      if (
        typeof raw.folder !== "string" ||
        raw.folder.trim().length === 0 ||
        !raw.folder.startsWith("/") ||
        raw.folder.length > MAX_FOLDER_CHARS ||
        /[\0\r\n]/.test(raw.folder)
      ) {
        return { ok: false, code: "unreadable", message: "The Mac could not read the answer" };
      }
      return { ok: true, answer: { v: 2, type: "pickFolder", cardId, folder: raw.folder } };
    }
    default:
      return { ok: false, code: "unreadable", message: "The Mac could not read the answer" };
  }
}
