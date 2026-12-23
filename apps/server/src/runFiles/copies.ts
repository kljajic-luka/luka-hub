import { createHash, randomUUID } from "node:crypto";
import { type BigIntStats, constants, renameSync, mkdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { getRunOutputsDir, safeDestination } from "../outputs.js";

/**
 * The hub's own copy of each version of a run's file (ADR 0082), in `.hub/runs/<run>/versions/`,
 * beside the outputs folder and so never listed as an output. What the browser gets is this copy:
 * the agent may write the file again at any moment, and nobody then sees the half of it. On the
 * Mac's own file system a copy shares its blocks with the original and takes no room or time.
 */
interface OutputRef {
  id: string;
  runId: string;
}

/** Above this a file is told apart by size and time. Reading it all for each look takes too long. */
const MAX_HASHED_BYTES = 64 * 1024 * 1024;

const versionsDir = (hubDir: string, runId: string) => path.join(path.dirname(getRunOutputsDir(hubDir, runId)), "versions");

/** Changes whenever the file does, also when another one takes its name. */
export const fileSignature = (stat: BigIntStats) => `${stat.size}-${stat.mtimeNs}-${stat.ino}`;

export interface TakenCopy {
  path: string;
  size: number;
  /** The file as it was. Still the same afterwards, or there is no copy. */
  signature: string;
  contentHash(): Promise<string>;
  discard(): Promise<void>;
}

/** Copies a run's file as it is now. Null: it is gone, is or lies behind a link, or changed meanwhile. */
export async function takeCopy(hubDir: string, runId: string, relPath: string): Promise<TakenCopy | null> {
  const root = getRunOutputsDir(hubDir, runId);
  const look = async () =>
    (await safeDestination(root, relPath, false)) ? fs.lstat(path.join(root, relPath), { bigint: true }).catch(() => null) : null;
  const before = await look();
  if (!before) return null;
  const dir = versionsDir(hubDir, runId);
  await fs.mkdir(dir, { recursive: true });
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error("The folder for file versions is not a folder");
  const copy = path.join(dir, `.${randomUUID()}`);
  const discard = () => fs.rm(copy, { force: true });
  try {
    await fs.copyFile(path.join(root, relPath), copy, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    await fs.chmod(copy, 0o600);
    const after = await look();
    if (!after || fileSignature(after) !== fileSignature(before)) {
      await discard();
      return null;
    }
  } catch (err) {
    await discard();
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  const size = Number(before.size);
  return {
    path: copy,
    size,
    signature: fileSignature(before),
    contentHash: async () => {
      if (size > MAX_HASHED_BYTES) return `${size.toString(16)}-${before.mtimeNs.toString(16)}`;
      return createHash("sha256").update(await fs.readFile(copy)).digest("hex");
    },
    discard
  };
}

/** Puts a taken copy where a version belongs. Sync, so it happens inside the row's transaction. */
export function placeCopy(hubDir: string, output: OutputRef, version: number | string, copy: { path: string }): void {
  const dir = path.join(versionsDir(hubDir, output.runId), output.id);
  mkdirSync(dir, { recursive: true });
  renameSync(copy.path, path.join(dir, String(version)));
}

/** The small picture of a version lies beside its copy. */
const stillName = (version: number) => `${version}.still`;

/** Writes a small picture down, to be put beside its version once that is known to be kept. */
export async function takeStill(hubDir: string, runId: string, bytes: Buffer) {
  const file = path.join(versionsDir(hubDir, runId), `.${randomUUID()}`);
  await fs.writeFile(file, bytes, { flag: "wx", mode: 0o600 });
  return {
    place: (id: string, version: number) => placeCopy(hubDir, { id, runId }, stillName(version), { path: file }),
    discard: () => fs.rm(file, { force: true })
  };
}

/** The copy of one version, or null when the hub has none. */
export async function findCopy(hubDir: string, output: OutputRef, version: number | string): Promise<string | null> {
  const dir = versionsDir(hubDir, output.runId);
  const name = `${output.id}/${version}`;
  return (await safeDestination(dir, name, false)) ? path.join(dir, name) : null;
}

export const findStill = (hubDir: string, output: OutputRef, version: number) => findCopy(hubDir, output, stillName(version));

/** What an agent opens (ADR 0082 slice 08) lies beside the versions, under a name it can read. */
const sentName = (version: number, name: string) => `${version}-${name}`;
export const versionFolder = (hubDir: string, output: OutputRef) => path.join(versionsDir(hubDir, output.runId), output.id);

/** Makes a file for an agent from a kept version. Null: there is no such version. */
export async function sentCopy(hubDir: string, output: OutputRef, version: number, name: string, make: (from: string, to: string) => Promise<boolean>): Promise<string | null> {
  const from = await findCopy(hubDir, output, version);
  if (!from) return null;
  const file = path.join(versionsDir(hubDir, output.runId), `.${randomUUID()}`);
  try {
    if (!(await make(from, file))) return null;
    placeCopy(hubDir, output, sentName(version, name), { path: file });
    return path.join(versionFolder(hubDir, output), sentName(version, name));
  } finally {
    await fs.rm(file, { force: true });
  }
}

export const findSentCopy = (hubDir: string, output: OutputRef, version: number, name: string) => findCopy(hubDir, output, sentName(version, name));

/** The version under the file's own name. Taken anew for each message, since an agent may have written to the last one. */
export const namedCopy = (hubDir: string, output: OutputRef, version: number, filename: string) =>
  sentCopy(hubDir, output, version, filename, async (from, to) => {
    await fs.copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    return true;
  });

/** Removes some versions of a file with their small pictures and what agents opened, or all of them. */
export async function dropCopies(hubDir: string, output: OutputRef, versions?: readonly number[]): Promise<void> {
  const dir = path.join(versionsDir(hubDir, output.runId), output.id);
  const sent = versions ? await fs.readdir(dir).catch(() => []) : [];
  const gone = versions
    ? versions.flatMap((version) => [String(version), stillName(version), ...sent.filter((name) => name.startsWith(sentName(version, "")))]).map((name) => path.join(dir, name))
    : [dir];
  await Promise.all(gone.map((file) => fs.rm(file, { recursive: true, force: true })));
}

/** Removes the versions folder of a run that has none left. */
export async function dropEmptyCopies(hubDir: string, runId: string): Promise<void> {
  await fs.rmdir(versionsDir(hubDir, runId)).catch(() => undefined);
}
