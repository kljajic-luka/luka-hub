import {
  base64EncodedBytes, composeFileMarks, type FileMark, type FileMarkFacts, type FilePin, type PreparedAttachmentImage
} from "@luka-ai-hub/core";
import fs from "node:fs/promises";
import { createSlots } from "../attachments/isolated.js";
import type { HubDatabase, RunOutputRecord } from "../db.js";
import { resolveOutputFilePath } from "../outputs.js";
import { findSentCopy, namedCopy, sentCopy, versionFolder } from "./copies.js";
import type { StillTools } from "./stillTools.js";

/** The marks of one message, looked up and ready for the engine that gets it. */
export interface PreparedMarks {
  /** What the message keeps: the marks, and the lines as they read without pictures. */
  kept: { marks: FileMark[]; text: string };
  /** What follows his words now. */
  text: string;
  /** Crops the engine gets as pictures. */
  images: PreparedAttachmentImage[];
  /** The folders that hold the files the lines name. */
  dirs: string[];
}

export interface MarksTurn {
  marks: readonly FileMark[];
  threadId: string;
  /** The engine runs on this Mac, so it can open a file. */
  local: boolean;
  /** How many more pictures the engine takes in this turn, and how many bytes of base64. */
  room: { pictures: number; bytes: number };
  /** Pictures that are in the turn already. */
  before: number;
}

/**
 * What Luka marked in files, for the agent (ADR 0082 slice 08). Everything comes from the hub's copy
 * of the version he saw, so a file that was written again since is never what the agent is shown.
 */
export function createMarks({ hubDir, db, crop }: { hubDir: string; db: HubDatabase; crop: StillTools["crop"] | undefined }) {
  const slot = createSlots(2);
  const stop = new AbortController();

  /** The crop around a pin. It is made once and lies beside its version. Null: there cannot be one. */
  async function cut(record: RunOutputRecord, pin: FilePin): Promise<string | null> {
    if (!crop || record.kind !== "image") return null;
    const name = `point-${pin.x}-${pin.y}.png`;
    return (await findSentCopy(hubDir, record, pin.version, name)) ?? sentCopy(hubDir, record, pin.version, name, async (from, to) => {
      const ask = () => slot(() => crop(from, pin, stop.signal));
      let answer = await ask();
      // A busy Mac runs into the limits too, so one more try.
      if (!answer.ok && answer.reason === "too_heavy") answer = await ask();
      if (!answer.ok) return false;
      await fs.writeFile(to, Buffer.from(answer.data, "base64"), { flag: "wx", mode: 0o600 });
      return true;
    });
  }

  async function look(mark: FileMark, turn: MarksTurn) {
    const record = db.getRunOutput(mark.id);
    if (!record) return { mark, record, facts: { gone: true } satisfies FileMarkFacts, cut: null };
    const known = Boolean(db.runOutputs.version(record.id, mark.version));
    const facts: FileMarkFacts = {
      filename: record.filename,
      ...(record.version && record.version !== mark.version ? { now: record.version } : {}),
      ...(known ? {} : { gone: true })
    };
    if (!known || !turn.local) return { mark, record, facts, cut: null };
    const quietly = (what: string) => (err: unknown) => {
      console.warn(`[outputs] no ${what} for a marked file:`, err instanceof Error ? err.message : err);
      return null;
    };
    const [copy, piece] = await Promise.all([
      namedCopy(hubDir, record, mark.version, record.filename).catch(quietly("copy")),
      mark.kind === "pin" ? cut(record, mark).catch(quietly("crop")) : null
    ]);
    const saved = resolveOutputFilePath(hubDir, record);
    const savedAs = await fs.access(saved).then(() => saved, () => null);
    return { mark, record, facts: { ...facts, ...(copy ? { copy } : {}), ...(savedAs ? { savedAs } : {}) }, cut: piece };
  }

  /** Null: a mark names a file of another thread, which no page of the hub asks for. */
  async function prepare(turn: MarksTurn): Promise<PreparedMarks | null> {
    const found = await Promise.all(turn.marks.map((mark) => look(mark, turn)));
    if (found.some(({ record }) => record && record.threadId !== turn.threadId)) return null;
    const images: PreparedAttachmentImage[] = [];
    let room = turn.room.bytes;
    const [now, later] = [new Map<FileMark, FileMarkFacts>(), new Map<FileMark, FileMarkFacts>()];
    for (const { mark, record, facts, cut: piece } of found) {
      const asFile = piece ? { ...facts, crop: { path: piece } } : facts;
      later.set(mark, asFile);
      now.set(mark, asFile);
      if (!piece || !record || images.length >= turn.room.pictures) continue;
      const bytes = await fs.readFile(piece);
      room -= base64EncodedBytes(bytes.byteLength);
      if (room < 0) continue;
      const picture = turn.before + images.length + 1;
      images.push({
        attachmentPosition: picture, imageIndex: picture, attachmentId: record.id, filename: record.filename,
        // The hub wrote this PNG itself, and its size is always at the same place.
        mimeType: "image/png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes
      });
      now.set(mark, { ...facts, crop: { picture } });
    }
    const marks = [...turn.marks];
    return {
      kept: { marks, text: composeFileMarks(marks, (mark) => later.get(mark)) },
      text: composeFileMarks(marks, (mark) => now.get(mark)),
      images,
      dirs: [...new Set(found.flatMap(({ record, facts, cut: piece }) => (record && ("copy" in facts || piece) ? [versionFolder(hubDir, record)] : [])))]
    };
  }

  return { prepare, close: () => stop.abort() };
}
