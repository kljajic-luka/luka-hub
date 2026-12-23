import fs from "node:fs/promises";
import path from "node:path";
import { compareOutputPaths, countFamilies, MAX_REPLY_OUTPUTS, rowFiles, type OutputTotals } from "@luka-ai-hub/core/runOutputs";
import type { RunOutputRecord } from "../db.js";
import { classifyOutputFile, listOutputPaths, MAX_SAVED_OUTPUTS, namedOutput, pendingOutput } from "../outputs.js";
import { fileSignature } from "./copies.js";

export type Emit = (event: string, data: unknown) => void;
export interface RunOfFiles {
  runId: string;
  workspaceId: string;
  threadId: string | null;
  agent: string;
}

/**
 * `unfinished`: the file does not open, and only a change can help. `changed`: somebody wrote to
 * it meanwhile. `later`: nobody could look at it now.
 */
export type SaveOutcome = RunOutputRecord | "unfinished" | "changed" | "later";

/** Two looks this far apart must find the same size and time (ADR 0082). */
const QUIET_MS = 500;
const LOOK_MS = 500;
/** Snapshots go out at most this often, however many files get ready at once. */
const EMIT_MS = 200;
/** A picture opens in about 0.1 s, in a process of its own. */
const CHECKS_AT_ONCE = 4;
/** A report that grows all the time, like a log, waits longer for each version after these. */
const QUICK_VERSIONS = 3;
const MAX_QUIET_MS = 30_000;

interface Seen {
  signature: string;
  empty: boolean;
  /** When a look first found it like this. */
  since: number;
  /** This content was looked at. A new one is looked at again. */
  checked: boolean;
  checking: boolean;
  retryAt: number;
  record?: RunOutputRecord;
  /** The last thing that happened to it, for which files a large run names. */
  at: number;
}

/**
 * Follows a run's outputs folder while the run works and says which files are there: `making`,
 * with nothing but a name, or `ready`, with the saved record. Each snapshot is complete, so a
 * page that reconnects needs only the last one.
 */
export function watchRunFiles({ root, run, emit, save }: {
  root: string;
  run: RunOfFiles;
  emit: Emit;
  save: (relPath: string, signature: string, signal: AbortSignal) => Promise<SaveOutcome>;
}) {
  const createdAt = new Date().toISOString();
  const files = new Map<string, Seen>();
  /** Files a tool named that are not there yet. */
  const named = new Map<string, number>();
  /** In which order they started. One that goes and comes back keeps its place. */
  const starts = new Map<string, number>();
  const begin = (relPath: string) => void (starts.has(relPath) || starts.set(relPath, starts.size + 1));
  const stop = new AbortController();
  let lookTimer: ReturnType<typeof setTimeout> | undefined;
  let emitTimer: ReturnType<typeof setTimeout> | undefined;
  let looking = false;
  let lookAgain = false;
  let nextLook = 0;
  /** A folder with thousands of files is looked at less often. */
  let restUntil = 0;
  let emitted = 0;
  let checks = 0;
  let previous = JSON.stringify([0, 0, []]);

  const quietFor = (relPath: string, seen: Seen) => {
    const extra = (seen.record?.version ?? 0) - QUICK_VERSIONS;
    const { kind } = classifyOutputFile(relPath);
    if (extra <= 0 || kind === "image" || kind === "mockup") return QUIET_MS;
    return Math.min(MAX_QUIET_MS, QUIET_MS * 2 ** extra);
  };

  /** When the files that wait for their second look have been quiet long enough. */
  function* quietEnds(lookedAt: number) {
    for (const [relPath, seen] of files) {
      const end = seen.since + quietFor(relPath, seen) + 1;
      if (!seen.checked && !seen.checking && !seen.empty && end > lookedAt) yield end;
    }
  }

  async function look() {
    lookTimer = undefined;
    looking = true;
    lookAgain = false;
    const started = performance.now();
    let lookedAt = started;
    try {
      const paths = await listOutputPaths(root);
      const stats = await Promise.all(paths.map((relPath) => fs.lstat(path.join(root, relPath), { bigint: true }).catch(() => null)));
      if (stop.signal.aborted) return;
      const now = (lookedAt = performance.now());
      const present = new Set<string>();
      const found = paths.flatMap((relPath, i) => (stats[i]?.isFile() ? [{ relPath, born: stats[i].birthtimeNs }] : []));
      for (const { relPath } of found.sort((a, b) => (a.born < b.born ? -1 : a.born > b.born ? 1 : 0))) begin(relPath);
      for (const [i, relPath] of paths.entries()) {
        const stat = stats[i];
        if (!stat?.isFile()) continue;
        present.add(relPath);
        named.delete(relPath);
        const signature = fileSignature(stat);
        const seen = files.get(relPath);
        if (seen?.signature === signature) continue;
        const fresh = { signature, empty: stat.size === 0n, since: now, checked: false, retryAt: 0 };
        if (seen) Object.assign(seen, fresh);
        else files.set(relPath, { ...fresh, checking: false, at: now });
      }
      for (const relPath of files.keys()) if (!present.has(relPath)) files.delete(relPath);
      check(now);
      publish();
    } finally {
      looking = false;
      restUntil = lookedAt + (lookedAt - started) * 10;
      nextLook = Math.max(restUntil, Math.min(lookedAt + LOOK_MS, ...quietEnds(lookedAt)));
      schedule(lookAgain ? restUntil : nextLook);
    }
  }

  function schedule(at: number) {
    if (stop.signal.aborted || looking) return;
    clearTimeout(lookTimer);
    lookTimer = setTimeout(() => void look().catch(() => undefined), Math.max(0, at - performance.now()));
  }

  const savedCount = () => [...files.values()].filter((seen) => seen.record).length;

  /** Starts on the files that were quiet long enough at the look that ended at `lookedAt`. */
  function check(lookedAt: number) {
    let room = MAX_SAVED_OUTPUTS - savedCount() - [...files.values()].filter((seen) => seen.checking && !seen.record).length;
    for (const [relPath, seen] of files) {
      if (checks >= CHECKS_AT_ONCE || stop.signal.aborted) return;
      if (seen.checked || seen.checking || seen.empty || lookedAt < seen.retryAt || lookedAt - seen.since < quietFor(relPath, seen)) continue;
      if (!seen.record && room-- <= 0) continue;
      checks += 1;
      seen.checking = true;
      const { signature } = seen;
      const settle = (outcome: SaveOutcome) => {
        checks -= 1;
        seen.checking = false;
        if (stop.signal.aborted) return;
        const now = performance.now();
        if (typeof outcome === "object") {
          seen.record = outcome;
          seen.at = now;
        }
        if (outcome === "later") seen.retryAt = now + 2_000;
        else if (outcome === "changed") seen.retryAt = now;
        else if (seen.signature === signature) seen.checked = true;
        publish();
        check(lookedAt);
      };
      save(relPath, signature, stop.signal).then(settle, () => settle("later"));
    }
  }

  function publish() {
    if (stop.signal.aborted || emitTimer) return;
    const wait = emitted + EMIT_MS - performance.now();
    if (wait > 0) {
      emitTimer = setTimeout(() => {
        emitTimer = undefined;
        publish();
      }, wait);
      return;
    }
    const all = [...[...files].map(([relPath, seen]) => ({ relPath, at: seen.at, record: seen.record })), ...[...named].map(([relPath, at]) => ({ relPath, at, record: undefined }))]
      .map((file) => ({ ...file, kind: classifyOutputFile(file.relPath).kind, started: starts.get(file.relPath) }));
    let shown = all;
    if (all.length > MAX_REPLY_OUTPUTS) {
      // A large run names the files of the row, and those that something happened to last. The rest is a count.
      const { pictures, counted } = rowFiles(all);
      const row = counted ? [...pictures, counted] : pictures;
      shown = [...new Set([...row, ...all.sort((a, b) => b.at - a.at)])].slice(0, MAX_REPLY_OUTPUTS);
    }
    shown.sort((a, b) => compareOutputPaths(a.relPath, b.relPath));
    const saved = savedCount();
    const signature = JSON.stringify([all.length, saved, shown.map(({ relPath, record }) => [relPath, record?.id, record?.version, record?.still])]);
    if (signature === previous) return;
    previous = signature;
    emitted = performance.now();
    const outputTotals: OutputTotals = { runId: run.runId, saved, found: all.length, direct: [], view: "files", live: true, kinds: countFamilies(all.flatMap(({ record }) => record ?? [])) };
    emit("outputs", {
      outputs: shown.map(({ relPath, record, started }) => ({ ...(record ? { ...record, state: "ready" } : { ...pendingOutput(run, relPath, createdAt), state: "making" }), started })),
      ...(all.length > shown.length ? { outputTotals } : {})
    });
  }

  schedule(0);
  return {
    tool(ev: { toolDetail?: string; toolStatus?: string }) {
      const relPath = namedOutput(root, ev.toolDetail);
      if (relPath && named.size < MAX_SAVED_OUTPUTS && !files.has(relPath)) {
        named.set(relPath, performance.now());
        begin(relPath);
      } else if (ev.toolStatus === "running") return;
      if (looking) lookAgain = true;
      else schedule(Math.max(restUntil, Math.min(nextLook, performance.now() + 50)));
    },
    /** Something new is known about a file that is ready. */
    update(record: RunOutputRecord) {
      const seen = files.get(record.relPath);
      if (seen?.record?.id !== record.id || seen.record.version !== record.version) return;
      seen.record = record;
      publish();
    },
    stop() {
      stop.abort();
      clearTimeout(lookTimer);
      clearTimeout(emitTimer);
    }
  };
}
