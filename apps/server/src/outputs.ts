import fs from "node:fs/promises";
import path from "node:path";
import { resolveSafePath } from "@luka-ai-hub/core";
import type { HubDatabase, RunOutputKind, RunOutputRecord } from "./db.js";

const SAFE_RUN_ID_RE = /^[a-zA-Z0-9_-]{4,100}$/;
const MAX_OUTPUT_FILES_PER_RUN = 50;
const MAX_SCAN_DEPTH = 2;
const MAX_REPORT_PREVIEW_CHARS = 400;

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

interface ScannedFile {
  relPath: string;
  absPath: string;
  filename: string;
  sizeBytes: number;
}

async function scanOutputsTree(
  baseDir: string,
  currentDir: string,
  depth: number,
  out: ScannedFile[]
): Promise<void> {
  if (out.length >= MAX_OUTPUT_FILES_PER_RUN || depth > MAX_SCAN_DEPTH) return;
  let entries;
  try {
    if (!(await fs.lstat(currentDir)).isDirectory()) return;
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (out.length >= MAX_OUTPUT_FILES_PER_RUN) break;
    if (entry.name.startsWith(".")) continue;
    const absPath = path.join(currentDir, entry.name);
    let stat;
    try {
      stat = await fs.lstat(absPath);
    } catch {
      continue;
    }
    // Never follow symlinks inside outputs to prevent host file disclosure.
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      await scanOutputsTree(baseDir, absPath, depth + 1, out);
      continue;
    }
    if (stat.isFile()) {
      const relPath = path.relative(baseDir, absPath).split(path.sep).join("/");
      out.push({
        relPath,
        absPath,
        filename: entry.name,
        sizeBytes: stat.size
      });
    }
  }
}

export async function indexRunOutputs(opts: {
  hubDir: string;
  db: HubDatabase;
  runId: string;
  workspaceId: string;
  threadId?: string | null;
  messageId?: string | null;
  agent?: string | null;
}): Promise<RunOutputRecord[]> {
  const outputsDir = getRunOutputsDir(opts.hubDir, opts.runId);
  const scanned: ScannedFile[] = [];
  await scanOutputsTree(outputsDir, outputsDir, 0, scanned);

  if (scanned.length === 0) {
    // Clean up empty run/outputs folders so .hub/runs doesn't accumulate empty dirs.
    await fs.rm(outputsDir, { recursive: true, force: true }).catch(() => undefined);
    await fs.rmdir(path.dirname(outputsDir)).catch(() => undefined);
    return [];
  }

  const records: RunOutputRecord[] = [];
  for (const item of scanned.sort((a, b) => a.relPath.localeCompare(b.relPath))) {
    const { kind, mimeType } = classifyOutputFile(item.filename);
    let previewText: string | null = null;
    if (kind === "report") {
      try {
        const raw = await fs.readFile(item.absPath, "utf8");
        const trimmed = raw.trim();
        previewText =
          trimmed.length > MAX_REPORT_PREVIEW_CHARS
            ? `${trimmed.slice(0, MAX_REPORT_PREVIEW_CHARS - 3)}...`
            : trimmed;
      } catch {
        previewText = null;
      }
    }

    records.push(
      opts.db.addRunOutput({
        runId: opts.runId,
        workspaceId: opts.workspaceId,
        threadId: opts.threadId ?? null,
        messageId: opts.messageId ?? null,
        agent: opts.agent ?? null,
        kind,
        title: formatOutputTitle(item.filename),
        filename: item.filename,
        relPath: item.relPath,
        mimeType,
        sizeBytes: item.sizeBytes,
        previewText
      })
    );
  }

  return records;
}

export function resolveOutputFilePath(hubDir: string, record: RunOutputRecord): string {
  const outputsDir = getRunOutputsDir(hubDir, record.runId);
  return resolveSafePath(outputsDir, record.relPath);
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
  let lastScan = 0;
  let scanning = false;
  let dirty = false;
  let stopped = false;
  let previous = "[]";

  async function refresh() {
    timer = undefined;
    scanning = true;
    dirty = false;
    lastScan = Date.now();
    try {
      const found: ScannedFile[] = [];
      await scanOutputsTree(root, root, 0, found);
      const paths = new Set(found.map(file => file.relPath));
      for (const hint of hints) {
        if (paths.size >= MAX_OUTPUT_FILES_PER_RUN) break;
        if (await safeDestination(root, hint)) paths.add(hint);
      }
      const sorted = [...paths].sort((a, b) => a.localeCompare(b));
      const signature = JSON.stringify(sorted);
      if (stopped || signature === previous) return;
      previous = signature;
      const outputs = sorted.map(relPath => {
        const filename = path.basename(relPath);
        return {
          id: `pending:${runId}:${relPath}`, runId, workspaceId, threadId, messageId: null, agent,
          filename, relPath, ...classifyOutputFile(filename), title: formatOutputTitle(filename),
          generating: true, createdAt, sizeBytes: 0, previewText: null
        };
      });
      emit("outputs", { outputs });
    } finally {
      scanning = false;
      if (dirty) schedule();
    }
  }
  function schedule() {
    if (stopped || timer || scanning) return;
    timer = setTimeout(() => void refresh().catch(() => undefined), Math.max(0, lastScan + 250 - Date.now()));
  }
  return {
    tool(ev: { toolDetail?: string; toolStatus?: string }) {
      const detail = ev.toolDetail?.trim();
      if (detail?.startsWith(root + path.sep) && hints.size < MAX_OUTPUT_FILES_PER_RUN) {
        const rel = detail.slice(root.length + 1);
        const parts = rel.split(path.sep);
        if (parts.length <= MAX_SCAN_DEPTH + 1 && parts.every(p => p && !p.startsWith(".") && !p.includes("\0"))) hints.add(rel);
      } else if (ev.toolStatus === "running") return;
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
async function safeDestination(root: string, relPath: string, allowAbsent = true) {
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
