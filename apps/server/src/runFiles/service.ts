import { raster } from "@luka-ai-hub/core/runOutputs";
import { type ImageTools, isPassingImageFailure, macImageTools } from "../attachments/images.js";
import type { HubDatabase, RunOutputRecord } from "../db.js";
import {
  describeOutput, getRunOutputsDir, type IndexOutputsInput, indexRunOutputs, listOutputPaths, MAX_SAVED_OUTPUTS,
  outputFileState, readPreview, readStart, removeEmptyOutputs, trackRunOutputs
} from "../outputs.js";
import { dropCopies, dropEmptyCopies, findCopy, placeCopy, takeCopy, type TakenCopy } from "./copies.js";
import { createMarks } from "./marks.js";
import { createStills } from "./stills.js";
import { macStillTools, type StillTools } from "./stillTools.js";
import { watchRunFiles, type Emit, type RunOfFiles, type SaveOutcome } from "./watch.js";
import { wholeFile, wholePicture } from "./whole.js";

export interface RunFilesOptions {
  hubDir: string;
  db: HubDatabase;
  /** The switch `filesInReply` (ADR 0082). Off: a file has a record only when the run is over. */
  filesInReply: boolean;
  /** Null: this system cannot open pictures. Not set: what the system has. */
  imageTools?: ImageTools | null;
  /** The same for small pictures and posters. */
  stillTools?: StillTools | null;
}

const isPicture = (about: ReturnType<typeof describeOutput>) => raster(about) || about.mimeType === "image/gif";

/** The files of a run: watched while it works, saved when they are ready or when it ends. */
export function createRunFiles({ hubDir, db, filesInReply, imageTools, stillTools }: RunFilesOptions) {
  const tools = filesInReply && imageTools === undefined ? macImageTools() : (imageTools ?? null);
  const drawing = filesInReply ? (stillTools === undefined ? macStillTools() : stillTools) : null;
  const stills = createStills({ hubDir, db, tools: drawing });
  const marks = createMarks({ hubDir, db, crop: drawing?.crop });

  /**
   * Opens a picture with the system's isolated reader. It gives the upright size, and refuses
   * what is damaged in a way the file's own marks do not show.
   */
  async function opens(file: string, signal: AbortSignal): Promise<{ width: number; height: number } | "broken" | "later"> {
    if (!tools) return "later";
    const answer = await tools.prepare(file, { copyEdge: 64, lossless: false, mayBeClear: false }, signal);
    if (answer.ok) return { width: answer.width, height: answer.height };
    return isPassingImageFailure(answer.reason) ? "later" : "broken";
  }

  async function save(run: IndexOutputsInput, about: ReturnType<typeof describeOutput>, copy: TakenCopy, size?: { width: number; height: number }) {
    const [contentHash, previewText] = await Promise.all([copy.contentHash(), about.kind === "report" ? readPreview(copy.path) : null]);
    return (wanted: () => boolean = () => true) => {
      if (!wanted()) return null;
      const { record, dropped } = db.runOutputs.saveVersion(
        { ...run, ...about, sizeBytes: copy.size, previewText, contentHash, ...size },
        (id, version) => placeCopy(hubDir, { id, runId: run.runId }, version, copy)
      );
      if (dropped.length) void dropCopies(hubDir, record, dropped).catch(() => undefined);
      stills.want(record);
      return record;
    };
  }

  /** Saves a file of a running run if it is ready. Everything is decided on the copy. */
  async function saveIfReady(run: RunOfFiles, relPath: string, signature: string, signal: AbortSignal): Promise<SaveOutcome> {
    const about = describeOutput(relPath);
    const copy = await takeCopy(hubDir, run.runId, relPath);
    if (!copy) return "changed";
    try {
      if (copy.signature !== signature) return "changed";
      let size: { width: number; height: number } | undefined;
      if (isPicture(about)) {
        if (!(await wholePicture(copy.path, copy.size, true))) return "unfinished";
        const opened = await opens(copy.path, signal);
        if (opened === "later") return "later";
        if (opened === "broken") return "unfinished";
        size = opened;
      } else if (!(await wholeFile(copy.path, copy.size, about.mimeType))) {
        return "unfinished";
      }
      return (await save(run, about, copy, size))(() => !signal.aborted) ?? "changed";
    } finally {
      await copy.discard();
    }
  }

  /**
   * Saves a file of a run that has ended. Nothing writes to it any more, so there is no waiting
   * and no reader to hold up the reply: the file's own marks say whether it is whole. One that was
   * cut off keeps its last whole version. Without one it is saved too, since every file counts,
   * but a broken picture only as a file to download.
   */
  async function saveAtEnd(run: IndexOutputsInput, relPath: string, known: RunOutputRecord | undefined): Promise<RunOutputRecord | null> {
    const about = describeOutput(relPath);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const copy = await takeCopy(hubDir, run.runId, relPath);
      if (!copy) continue;
      try {
        const picture = isPicture(about);
        const header = picture ? await wholePicture(copy.path, copy.size, false) : null;
        const whole = picture ? header !== null : await wholeFile(copy.path, copy.size, about.mimeType);
        if (!whole && known?.version) return known;
        const broken = !whole && about.kind === "image";
        // A photo can be stored on its side, so its size waits until somebody opens it.
        const size = header && header.format !== "jpeg" ? { width: header.width, height: header.height } : undefined;
        return (await save(run, broken ? { ...about, kind: "file" } : about, copy, size))();
      } finally {
        await copy.discard();
      }
    }
    // Something outside the run still writes to it, or it is gone.
    return known && (await outputFileState(hubDir, known)) === "file" ? known : null;
  }

  /** Saves a record for each file the run left, and counts them all, as `indexRunOutputs` does. */
  async function index(run: IndexOutputsInput): Promise<{ records: RunOutputRecord[]; found: number }> {
    if (!filesInReply) return indexRunOutputs({ ...run, hubDir, db });
    const dir = getRunOutputsDir(hubDir, run.runId);
    const paths = await listOutputPaths(dir);
    const known = new Map(db.listRunOutputs({ runId: run.runId }).map((record) => [record.relPath, record]));
    // A file that was ready keeps its record, also above the limit: the page already knows it.
    const wanted = paths.filter((relPath, i) => i < MAX_SAVED_OUTPUTS || known.has(relPath));
    const saved = new Map<string, RunOutputRecord>();
    let next = 0;
    let found = paths.length;
    const worker = async () => {
      for (let relPath = wanted[next++]; relPath !== undefined; relPath = wanted[next++]) {
        const record = await saveAtEnd(run, relPath, known.get(relPath)).catch((err: unknown) => {
          // No room for a copy, say. The file itself is still there and still counts.
          console.warn("[outputs] no copy of a file:", err instanceof Error ? err.message : err);
          return known.get(relPath) ?? null;
        });
        if (record) saved.set(relPath, record);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    if (saved.size < wanted.length) {
      // What has no copy is saved the plain way, straight from the run's folder.
      const plain = await indexRunOutputs({ ...run, hubDir, db }, wanted.filter((relPath) => !saved.has(relPath)));
      for (const record of plain.records) saved.set(record.relPath, record);
      found -= wanted.length - saved.size;
    }
    for (const record of known.values()) {
      if (saved.has(record.relPath)) continue;
      db.deleteRunOutput(record.id);
      await dropCopies(hubDir, record);
    }
    if (saved.size === 0) {
      await dropEmptyCopies(hubDir, run.runId);
      await removeEmptyOutputs(dir);
      return { records: [], found: 0 };
    }
    db.runOutputs.setMessage(run.runId, run.messageId ?? null);
    const records = wanted.flatMap((relPath) => {
      const record = saved.get(relPath);
      return record ? [{ ...record, messageId: run.messageId ?? null }] : [];
    });
    return { records, found };
  }

  function track(run: RunOfFiles, emit: Emit) {
    if (!filesInReply) return trackRunOutputs(hubDir, run.runId, run.workspaceId, run.threadId, run.agent, emit);
    const watch = watchRunFiles({ root: getRunOutputsDir(hubDir, run.runId), run, emit, save: (...file) => saveIfReady(run, ...file) });
    const unfollow = stills.follow(run.runId, watch.update);
    return {
      tool: watch.tool,
      stop() {
        unfollow();
        watch.stop();
      }
    };
  }

  /** The small picture of a version. Null: there is none, or not yet, and then it is made now. */
  async function stillOf(record: RunOutputRecord, version: number): Promise<{ path: string; mime: string } | null> {
    const file = await stills.find(record, version);
    if (!file) {
      if (record.version === version) stills.want(record);
      return null;
    }
    const [first] = await readStart(file, 1);
    return { path: file, mime: first === 0x89 ? "image/png" : "image/jpeg" };
  }

  /** A message keeps its files as they were when the reply was saved. Small pictures come later. */
  function refresh(outputs: RunOutputRecord[]): void {
    for (const output of outputs) {
      if (!output.version || output.still !== undefined) continue;
      const now = db.getRunOutput(output.id);
      if (now?.version !== output.version || now.still === undefined) continue;
      const { still, tint, width, height } = now;
      Object.assign(output, { still, ...(tint ? { tint } : {}), ...(width && height ? { width, height } : {}) });
    }
  }

  return {
    filesInReply,
    index,
    track,
    stillOf,
    refresh,
    /** What a message says about the files he marked. */
    prepareMarks: marks.prepare,
    /** Ends what is still being made. */
    close() {
      stills.close();
      marks.close();
    },
    /** The hub's own copy of a version. It never changes. */
    copyOf: (record: RunOutputRecord, version: number) => findCopy(hubDir, record, version),
    dropCopies: (record: RunOutputRecord) => dropCopies(hubDir, record)
  };
}

export type RunFiles = ReturnType<typeof createRunFiles>;
