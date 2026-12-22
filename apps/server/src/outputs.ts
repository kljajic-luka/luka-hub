import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveSafePath } from "@luka-ai-hub/core";
import { compareOutputPaths, MAX_REPLY_OUTPUTS, type OutputTotals } from "@luka-ai-hub/core/runOutputs";
import type { HubDatabase, RunOutputKind, RunOutputRecord } from "./db.js";

const SAFE_RUN_ID_RE = /^[a-zA-Z0-9_-]{4,100}$/;
/** A safety limit, never a silent one: the reply says how many files there were (ADR 0082). */
export const MAX_SAVED_OUTPUTS = 500;
const MAX_REPORT_PREVIEW_CHARS = 400;
const PREVIEW_READ_BYTES = 4096;

export function assertSafeRunId(runId: string): string {
  if (!SAFE_RUN_ID_RE.test(runId)) {
    throw new Error(`Invalid runId for outputs directory: "${runId}"`);
  }
  return runId;
}

export function getRunOutputsDir(hubDir: string, runId: string): string {
  const safeId = assertSafeRunId(runId);
  return path.resolve(hubDir, ".hub", "runs", safeId, "outputs");
}

export async function ensureRunOutputsDir(hubDir: string, runId: string): Promise<string> {
  const dir = getRunOutputsDir(hubDir, runId);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Heuristic check for Apple/iOS repositories (Xcode projects or SwiftPM packages)
 * so agents receive `xcrun simctl` screenshot instructions automatically.
 */
export async function detectIosProject(workspacePath: string): Promise<boolean> {
  try {
    const entries = await fs.readdir(workspacePath);
    return entries.some(
      (name) =>
        name.endsWith(".xcodeproj") ||
        name.endsWith(".xcworkspace") ||
        name === "project.yml" ||
        name === "Package.swift"
    );
  } catch {
    return false;
  }
}

export function classifyOutputFile(filename: string): {
  kind: RunOutputKind;
  mimeType: string;
} {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case ".png":
      return { kind: "image", mimeType: "image/png" };
    case ".jpg":
    case ".jpeg":
      return { kind: "image", mimeType: "image/jpeg" };
    case ".webp":
      return { kind: "image", mimeType: "image/webp" };
    case ".gif":
      return { kind: "image", mimeType: "image/gif" };
    case ".svg":
      return { kind: "image", mimeType: "image/svg+xml" };
    case ".html":
    case ".htm":
      return { kind: "mockup", mimeType: "text/html; charset=utf-8" };
    case ".md":
      return { kind: "report", mimeType: "text/markdown; charset=utf-8" };
    case ".txt":
    case ".log":
      return { kind: "report", mimeType: "text/plain; charset=utf-8" };
    case ".json":
      return { kind: "report", mimeType: "application/json; charset=utf-8" };
    case ".csv":
      return { kind: "report", mimeType: "text/csv; charset=utf-8" };
    // The table knows four kinds (a CHECK), so clips and packages stay "file" and go by type.
    case ".mp4":
      return { kind: "file", mimeType: "video/mp4" };
    case ".mov":
      return { kind: "file", mimeType: "video/quicktime" };
    case ".webm":
      return { kind: "file", mimeType: "video/webm" };
    case ".pdf":
      return { kind: "file", mimeType: "application/pdf" };
    case ".zip":
      return { kind: "file", mimeType: "application/zip" };
    default:
      return { kind: "file", mimeType: "application/octet-stream" };
  }
}

function formatOutputTitle(filename: string): string {
  const stem = filename.replace(/\.[^.]+$/, "");
  const spaced = stem.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!spaced) return filename;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** A path part the hub never lists: hidden files, and a package folder's thousands. */
const skipped = (name: string) => !name || name.startsWith(".") || name === "node_modules";

/**
 * Every regular file under the outputs folder, in the order the hub shows them. Links are never
 * followed or listed, which also means the walk cannot loop.
 */
export async function listOutputPaths(root: string): Promise<string[]> {
  const found: string[] = [];
  const folders = [""];
  for (let dir = folders.pop(); dir !== undefined; dir = folders.pop()) {
    const abs = path.join(root, dir);
    let entries;
    try {
      if (!(await fs.lstat(abs)).isDirectory()) continue;
      entries = await fs.readdir(abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (skipped(entry.name)) continue;
      const relPath = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) folders.push(relPath);
      else if (entry.isFile()) found.push(relPath);
    }
  }
  return found.sort(compareOutputPaths);
}

/** The first bytes of a file that is no link. */
export async function readStart(absPath: string, length: number): Promise<Buffer> {
  const file = await fs.open(absPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/** The first lines of a report. Reads only its start: a log can be hundreds of megabytes. */
export async function readPreview(absPath: string): Promise<string | null> {
  try {
    const text = (await readStart(absPath, PREVIEW_READ_BYTES)).toString("utf8").trim();
    return text.length > MAX_REPORT_PREVIEW_CHARS ? `${text.slice(0, MAX_REPORT_PREVIEW_CHARS - 3)}...` : text;
  } catch {
    return null;
  }
}

/** Removes the outputs folder of a run that left nothing. A folder that still holds something stays. */
export async function removeEmptyOutputs(outputsDir: string): Promise<void> {
  await fs.rmdir(outputsDir).catch(() => undefined);
  await fs.rmdir(path.dirname(outputsDir)).catch(() => undefined);
}

/** What a file's name alone says about it. */
export function describeOutput(relPath: string) {
  const filename = path.basename(relPath);
  return { filename, relPath, ...classifyOutputFile(filename), title: formatOutputTitle(filename) };
}

export interface IndexOutputsInput {
  runId: string;
  workspaceId: string;
  threadId?: string | null;
  messageId?: string | null;
  agent?: string | null;
}

/**
 * Saves a record for each file the run left, and counts them all. `found` is larger than the
 * number of records only when the safety limit applied. `only`: these files instead of all.
 */
export async function indexRunOutputs(
  opts: IndexOutputsInput & { hubDir: string; db: HubDatabase }, only?: string[]
): Promise<{ records: RunOutputRecord[]; found: number }> {
  const outputsDir = getRunOutputsDir(opts.hubDir, opts.runId);
  const paths = only ?? (await listOutputPaths(outputsDir));

  if (paths.length === 0) {
    await removeEmptyOutputs(outputsDir);
    return { records: [], found: 0 };
  }

  const records: RunOutputRecord[] = [];
  let found = paths.length;
  for (const relPath of paths.slice(0, MAX_SAVED_OUTPUTS)) {
    const absPath = path.join(outputsDir, relPath);
    const about = describeOutput(relPath);
    // Looked at again, folder by folder: it may have gone or become a link since the walk.
    const stat = (await safeDestination(outputsDir, relPath, false)) && (await fs.lstat(absPath).catch(() => null));
    if (!stat) {
      found--;
      continue;
    }
    records.push(
      opts.db.addRunOutput({
        runId: opts.runId,
        workspaceId: opts.workspaceId,
        threadId: opts.threadId ?? null,
        messageId: opts.messageId ?? null,
        agent: opts.agent ?? null,
        ...about,
        sizeBytes: stat.size,
        previewText: about.kind === "report" ? await readPreview(absPath) : null
      })
    );
  }

  return { records, found };
}

export function resolveOutputFilePath(hubDir: string, record: RunOutputRecord): string {
  const outputsDir = getRunOutputsDir(hubDir, record.runId);
  return resolveSafePath(outputsDir, record.relPath);
}

/** A file that has no saved record yet: its name, and nothing from it. */
export function pendingOutput(run: { runId: string; workspaceId: string; threadId: string | null; agent: string }, relPath: string, createdAt: string) {
  return {
    id: `pending:${run.runId}:${relPath}`, ...run, messageId: null, ...describeOutput(relPath),
    generating: true, createdAt, sizeBytes: 0, previewText: null
  };
}

/** The path in the outputs folder that a tool names, if it names one. */
export function namedOutput(root: string, toolDetail: string | undefined): string | null {
  const detail = toolDetail?.trim();
  if (!detail?.startsWith(root + path.sep)) return null;
  const rel = detail.slice(root.length + 1);
  return rel.includes("\0") || rel.split(path.sep).some(skipped) ? null : rel;
}

// Pending cards are snapshots only. Never create a database row or read file
// contents until the final scan. A tool can name a destination before writing it.
export function trackRunOutputs(
  hubDir: string, runId: string, workspaceId: string, threadId: string | null, agent: string,
  emit: (event: string, data: unknown) => void
) {
  const root = getRunOutputsDir(hubDir, runId);
  const createdAt = new Date().toISOString();
  const hints = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextScan = 0;
  let scanning = false;
  let dirty = false;
  let stopped = false;
  let previous = JSON.stringify([0, []]);

  async function refresh() {
    timer = undefined;
    scanning = true;
    dirty = false;
    const started = Date.now();
    try {
      const paths = new Set(await listOutputPaths(root));
      for (const hint of hints) {
        if (await safeDestination(root, hint)) paths.add(hint);
      }
      // A snapshot goes out with every new file, so a large run's names only its first ones.
      const shown = [...paths].sort(compareOutputPaths).slice(0, MAX_REPLY_OUTPUTS);
      const signature = JSON.stringify([paths.size, shown]);
      if (stopped || signature === previous) return;
      previous = signature;
      const outputs = shown.map(relPath => pendingOutput({ runId, workspaceId, threadId, agent }, relPath, createdAt));
      const outputTotals: OutputTotals = { runId, saved: 0, found: paths.size, direct: [], view: "files" };
      emit("outputs", { outputs, ...(paths.size > shown.length ? { outputTotals } : {}) });
    } finally {
      scanning = false;
      // A folder with thousands of files is looked at less often.
      nextScan = started + Math.max(250, (Date.now() - started) * 5);
      if (dirty) schedule();
    }
  }
  function schedule() {
    if (stopped || timer || scanning) return;
    timer = setTimeout(() => void refresh().catch(() => undefined), Math.max(0, nextScan - Date.now()));
  }
  return {
    tool(ev: { toolDetail?: string; toolStatus?: string }) {
      const named = hints.size < MAX_SAVED_OUTPUTS && namedOutput(root, ev.toolDetail);
      if (named) hints.add(named);
      else if (ev.toolStatus === "running") return;
      dirty = true;
      schedule();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    }
  };
}

// Check every component, including an output folder replaced with a link.
export async function safeDestination(root: string, relPath: string, allowAbsent = true) {
  let current = root;
  try {
    if (!(await fs.lstat(root)).isDirectory()) return false;
    const parts = relPath.split("/");
    for (const [i, part] of parts.entries()) {
      if (!part || part.startsWith(".")) return false;
      current = path.join(current, part);
      const stat = await fs.lstat(current);
      if (i === parts.length - 1) return stat.isFile();
      if (!stat.isDirectory()) return false;
    }
  } catch (err) {
    return allowAbsent && (err as NodeJS.ErrnoException).code === "ENOENT";
  }
  return false;
}

/**
 * What is on disk where an output's row points: its own regular file ("file"), nothing
 * ("absent"), or something the hub must not touch ("protected"): a link, a folder, a hidden
 * name, or a path that leads out of the run's own outputs folder, even through a folder that
 * was swapped for a link after the run.
 */
export async function outputFileState(hubDir: string, record: Pick<RunOutputRecord, "runId" | "relPath">): Promise<"file" | "absent" | "protected"> {
  if (!SAFE_RUN_ID_RE.test(record.runId)) return "protected";
  const root = getRunOutputsDir(hubDir, record.runId);
  try {
    resolveSafePath(root, record.relPath);
  } catch {
    return "protected";
  }
  if (await safeDestination(root, record.relPath, false)) return "file";
  return (await safeDestination(root, record.relPath, true)) ? "absent" : "protected";
}

export async function markMissingOutputs(hubDir: string, outputs: RunOutputRecord[]) {
  // Only response copies are annotated. A restored file is available on the next read.
  await Promise.all(outputs.map(async output => {
    if (!SAFE_RUN_ID_RE.test(output.runId) ||
        !(await safeDestination(getRunOutputsDir(hubDir, output.runId), output.relPath, false))) {
      output.missing = true;
    }
  }));
}
