import { raster } from "@luka-ai-hub/core/runOutputs";
import { createSlots } from "../attachments/isolated.js";
import type { HubDatabase, RunOutputRecord } from "../db.js";
import { findCopy, findStill, takeStill } from "./copies.js";
import type { StillTools } from "./stillTools.js";

type StillKind = "picture" | "poster";

/** What a file's still copy is made with. Null: it has none. */
function stillKind(record: Pick<RunOutputRecord, "kind" | "mimeType">): StillKind | null {
  if (raster(record) || (record.kind === "image" && record.mimeType === "image/gif")) return "picture";
  return record.kind === "mockup" ? "poster" : null;
}

/**
 * The small copies that tiles draw (ADR 0082): made beside everything else from the hub's copy of
 * a version, so no file waits for one. Whether a version has one is known by its file; the
 * record's `still` says it for the current version, and is false when there cannot be one.
 */
export function createStills({ hubDir, db, tools }: { hubDir: string; db: HubDatabase; tools: StillTools | null }) {
  const slots = { picture: createSlots(2), poster: createSlots(1) };
  const working = new Set<string>();
  const stop = new AbortController();
  const followers = new Map<string, (record: RunOutputRecord) => void>();

  async function make(tool: StillKind, { id, runId }: RunOutputRecord, version: number): Promise<void> {
    // Replaced while it waited its turn: nobody draws it any more.
    if (stop.signal.aborted || db.getRunOutput(id)?.version !== version) return;
    const source = await findCopy(hubDir, { id, runId }, version);
    if (!source) return;
    let answer = await tools![tool](source, stop.signal);
    // A busy Mac runs into the limits too, so one more try.
    if (!answer.ok && answer.reason === "too_heavy") answer = await tools![tool](source, stop.signal);
    if (stop.signal.aborted || (!answer.ok && (answer.reason === "unavailable" || answer.reason === "not_here"))) return;
    const copy = answer.ok ? await takeStill(hubDir, runId, Buffer.from(answer.data, "base64")) : null;
    try {
      const size = answer.ok && tool === "picture" ? { width: answer.width, height: answer.height } : {};
      const record = db.runOutputs.setStill(id, version, answer.ok ? { tint: answer.tint, ...size } : null, () => copy?.place(id, version));
      if (record?.version === version) followers.get(runId)?.(record);
    } finally {
      await copy?.discard();
    }
  }

  return {
    /** Makes the still copy of a record's version, unless it is there, on its way or impossible. */
    want(record: RunOutputRecord): void {
      const { version } = record;
      const tool = stillKind(record);
      const key = `${record.id}/${version}`;
      if (!tools || !tool || !version || record.still !== undefined || stop.signal.aborted || working.has(key)) return;
      working.add(key);
      void slots[tool](async () => {
        // Whoever saved the file tells of it first.
        await new Promise((resolve) => setImmediate(resolve));
        await make(tool, record, version);
      })
        .catch((err: unknown) => {
          if (!stop.signal.aborted) console.warn("[outputs] no still copy of a file:", err instanceof Error ? err.message : err);
        })
        .finally(() => working.delete(key));
    },
    find: (record: RunOutputRecord, version: number) => findStill(hubDir, record, version),
    /** Tells a run's watcher of each still copy, until the returned function is called. */
    follow(runId: string, tell: (record: RunOutputRecord) => void): () => void {
      followers.set(runId, tell);
      return () => void followers.delete(runId);
    },
    close: () => stop.abort()
  };
}
