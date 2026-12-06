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
  for (const item of scanned) {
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
