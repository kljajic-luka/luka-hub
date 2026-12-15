import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import type { AttachmentSendItemInput, MessageAttachmentReceipt } from "@luka-ai-hub/core";
import type { HubDatabase, ThreadRecord, WorkspaceRecord } from "../db.js";
import { isProtectedPath } from "../protectedPaths.js";
import { repoRootOf } from "../repoGuard.js";
import { AttachmentStorageError, type AttachmentStorage } from "./storage.js";

const worker = fileURLToPath(new URL("../../attachments/workspace_copy.py", import.meta.url));
const tempPrefix = ".hub-attachment-copy-";
const interrupted = "The workspace copy was interrupted. Check the destination before trying again.";
type Result = NonNullable<MessageAttachmentReceipt["workspaceCopy"]>;
type CopyInput = NonNullable<AttachmentSendItemInput["workspaceCopy"]>;
type Place = { parent: string; name: string; parentId: string[]; existing: string[] | null };
type Plan = Place & { relPath: string; attachmentId: string; sha256: string; skip: boolean };
type Journal = Plan & { messageId: string; temp: string };

const refusal = (reason: string, code = "workspace_copy_path", details?: Record<string, unknown>) =>
  new AttachmentStorageError(409, code, reason, details);

async function operate<T>(request: Record<string, unknown>, source?: string): Promise<T> {
  let input: Promise<void> | undefined;
  const output = new Promise<string>((resolve, reject) => {
    const child = execFile("python3", ["-I", worker, JSON.stringify(request)], { timeout: 60_000 }, (error, stdout) => {
      if (error) reject(refusal("The hub could not finish the workspace file operation."));
      else resolve(stdout);
    });
    if (source && child.stdin) {
      input = pipeline(createReadStream(source, { flags: "r" }), child.stdin);
    }
  });
  const [stdout, transfer] = await Promise.allSettled([output, input]);
  if (stdout.status === "rejected") throw stdout.reason;
  const result = JSON.parse(stdout.value) as T & { error?: string; saved?: boolean };
  if (result.error) throw refusal(result.error);
  if (transfer.status === "rejected") throw refusal("The hub could not read the stored attachment.");
  return result;
}

export function readWorkspaceCopy(raw: unknown): CopyInput | undefined {
  if (raw == null) return undefined;
  const { relPath, approvalKey, collision } = raw as Partial<CopyInput>;
  if (typeof relPath !== "string" || typeof approvalKey !== "string" || !/^[a-f\d]{64}$/.test(approvalKey) ||
      (collision !== undefined && collision !== "replace" && collision !== "skip")) {
    throw refusal("Check the workspace destination before sending.");
  }
  validateRelativePath(relPath);
  return { relPath, approvalKey, ...(collision ? { collision } : {}) };
}

function validateRelativePath(relPath: string): void {
  // eslint-disable-next-line no-control-regex -- File paths and receipt labels may not contain controls.
  if (!relPath || relPath !== relPath.trim() || relPath.length > 512 || /[\\:\u0000-\u001f\u007f]/.test(relPath) ||
      relPath.split("/").some((part) => !part || part === "." || part === ".." || part.startsWith(tempPrefix)) ||
      isProtectedPath(relPath)) {
    throw refusal("Choose a relative path inside the workspace, outside protected files and folders.");
  }
}

async function workspaceRoot(workspace: WorkspaceRecord, thread: ThreadRecord | null): Promise<string | null> {
  if (thread && thread.workspaceId !== workspace.id) throw refusal("This thread belongs to another workspace.");
  const root = workspace.kind === "repo" ? thread?.worktreePath : workspace.path;
  if (!root) return null;
  const real = await fs.realpath(root).catch(() => null);
  if (!real || real !== path.resolve(root)) throw refusal("The workspace folder is missing or is a symlink.");
  if (workspace.kind === "repo") {
    const repo = repoRootOf(workspace.path);
    if (real === repo || repoRootOf(real) !== repo || !(await fs.lstat(path.join(real, ".git")).catch(() => null))?.isFile()) {
      throw refusal("This folder is not the thread's linked worktree.");
    }
  }
  return real;
}

export async function inspectWorkspaceCopy(workspace: WorkspaceRecord, thread: ThreadRecord | null, relPath: string | null, keepBoth = false) {
  const root = await workspaceRoot(workspace, thread);
  const worktree = workspace.kind === "repo";
  const targetName = root ? (worktree && thread?.worktreeBranch ? thread.worktreeBranch : path.basename(root)) : null;
  const target = { targetName, worktree, ...(root ? { folderName: path.basename(root) } : {}) };
  if (!root || !relPath) return { view: target };
  validateRelativePath(relPath);
  const parent = path.join(root, path.dirname(relPath));
  let name = path.basename(relPath);
  const realParent = await fs.realpath(parent).catch(() => null);
  if (realParent !== parent) throw refusal("The destination folder is missing or contains a symlink.");
  const inspect = (entry: string) => operate<Pick<Place, "parentId" | "existing">>({ action: "inspect", parent, name: entry });
  let facts = await inspect(name);
  if (keepBoth && facts.existing) {
    const extension = path.extname(name);
    const stem = path.basename(name, extension);
    for (let number = 2; facts.existing && number <= 100; number += 1) {
      name = `${stem} (${number})${extension}`;
      facts = await inspect(name);
    }
    if (facts.existing) throw refusal("Choose another path for the second file.");
    relPath = path.posix.join(path.posix.dirname(relPath), name);
    validateRelativePath(relPath);
  }
  const approvalKey = createHash("sha256").update(JSON.stringify([workspace.id, thread?.id, root, relPath, facts])).digest("hex");
  return {
    place: { parent, name, ...facts },
    view: { ...target, approvalKey, relPath, collision: facts.existing !== null }
  };
}

export async function planWorkspaceCopies(
  workspace: WorkspaceRecord,
  thread: ThreadRecord | null,
  inputs: readonly AttachmentSendItemInput[],
  receipts: MessageAttachmentReceipt[]
): Promise<Plan[]> {
  const plans: Plan[] = [];
  const destinations = new Set<string>();
  for (const [index, item] of inputs.entries()) {
    if (!item.workspaceCopy) continue;
    const { relPath, approvalKey, collision } = item.workspaceCopy;
    const receipt = receipts[index]!;
    const { place, view } = await inspectWorkspaceCopy(workspace, thread, relPath);
    if (!place || !view.approvalKey || approvalKey !== view.approvalKey) {
      throw refusal("The workspace destination changed. Review it before sending.", "workspace_copy_reconfirm", { relPath });
    }
    if (place.existing && !collision) {
      throw refusal("A file already exists at this path. Choose how to proceed.", "workspace_copy_collision", { relPath });
    }
    const destination = path.join(place.parent, place.name).normalize("NFC").toLocaleLowerCase("en-US");
    if (collision !== "skip" && destinations.has(destination)) throw refusal("Choose a different workspace path for each file.");
    if (collision !== "skip") destinations.add(destination);
    // The message transaction persists an honest crash fallback before there can be any file write.
    receipt.workspaceCopy = collision === "skip"
      ? { relPath, status: "skipped", reason: "You chose to skip the workspace copy." }
      : { relPath, status: "failed", reason: interrupted };
    plans.push({ ...place, relPath, attachmentId: receipt.attachmentId, sha256: receipt.sha256, skip: collision === "skip" });
  }
  return plans;
}

function journalFolder(storage: AttachmentStorage): string {
  return path.join(storage.rootDir, "workspace-copies");
}

function updateReceipt(db: HubDatabase, messageId: string, attachmentId: string, workspaceCopy: Result): void {
  const receipts = db.getMessage(messageId)?.metadata?.attachments as MessageAttachmentReceipt[] | undefined;
  if (!receipts) return;
  db.updateMessageMetadata(messageId, {
    attachments: receipts.map((receipt) => receipt.attachmentId === attachmentId ? { ...receipt, workspaceCopy } : receipt)
  });
}

async function discardJournal(journal: string): Promise<void> {
  await fs.rm(journal, { force: true });
  await fs.rm(journal + ".inode", { force: true });
  await fs.rm(journal + ".closed", { force: true });
}

export async function saveWorkspaceCopies(
  db: HubDatabase, storage: AttachmentStorage, messageId: string, thread: ThreadRecord, plans: readonly Plan[]
): Promise<boolean> {
  let success = true;
  for (const plan of plans) {
    if (plan.skip) continue;
    const token = randomUUID();
    const journal = path.join(journalFolder(storage), token + ".json");
    const entry: Journal = { ...plan, messageId, temp: tempPrefix + token + ".tmp" };
    let outcome: Result = { relPath: plan.relPath, status: "failed", reason: interrupted };
    let journalWritten = false;
    try {
      const current = db.getThread(thread.id);
      if (!current || current.worktreePath !== thread.worktreePath || current.workspaceId !== thread.workspaceId) {
        throw refusal("The thread's worktree changed. Check the destination.");
      }
      const source = await storage.deliverableBlobPath(plan.attachmentId, { workspaceId: thread.workspaceId, threadId: thread.id });
      await fs.mkdir(journalFolder(storage), { recursive: true, mode: 0o700 });
      const file = await fs.open(journal, "wx", 0o600);
      try {
        await file.writeFile(JSON.stringify(entry));
        await file.sync();
        journalWritten = true;
      } finally {
        await file.close();
      }
      const result = await operate<{ saved: boolean }>({ ...entry, action: "write", journal }, source);
      if (result.saved) outcome = { relPath: plan.relPath, status: "saved" };
    } catch (error) {
      const recovered = journalWritten
        ? await operate<{ saved: boolean }>({ ...entry, action: "recover", journal }).catch(() => null)
        : null;
      outcome = recovered?.saved
        ? { relPath: plan.relPath, status: "saved" }
        : { ...outcome, reason: error instanceof AttachmentStorageError ? error.message : "The hub could not save the workspace copy." };
      if (journalWritten && !recovered) journalWritten = false; // Startup can retry this cleanup.
    }
    updateReceipt(db, messageId, plan.attachmentId, outcome);
    if (journalWritten) await discardJournal(journal).catch(() => undefined);
    if (outcome.status === "failed") success = false;
  }
  return success;
}

export async function recoverWorkspaceCopies(db: HubDatabase, storage: AttachmentStorage): Promise<void> {
  const folder = journalFolder(storage);
  const names = await fs.readdir(folder).catch(() => []);
  for (const name of names) {
    if (!/^[a-f\d-]{36}\.json$/.test(name)) continue;
    const journal = path.join(folder, name);
    try {
      const entry = JSON.parse(await fs.readFile(journal, "utf8")) as Journal;
      if (entry.temp !== tempPrefix + name.slice(0, -5) + ".tmp") continue;
      const result = await operate<{ saved: boolean }>({ ...entry, action: "recover", journal });
      if (result.saved) updateReceipt(db, entry.messageId, entry.attachmentId, { relPath: entry.relPath, status: "saved" });
      await discardJournal(journal);
    } catch {
      // Keep the record if the destination is offline or the worker cannot access it.
    }
  }
}
