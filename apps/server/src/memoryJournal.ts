import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Memory journal (ADR 0048 D5): every write the hub makes to a memory or instruction file
 * (STATE.md, AGENTS.md, ideas, ADRs, decisions, lessons, a panel edit) is recorded with the
 * file's previous content, so the inspector's "Learned this session" can list it and undo it.
 */

export type MemoryLayer = "global" | "project";

export type MemoryWriteSource = "edit" | "state" | "idea" | "adr" | "lesson" | "decision" | "capture" | "review";

export interface MemoryJournalEntry {
  id: string;
  at: string;
  workspaceId: string;
  threadId: string | null;
  source: MemoryWriteSource;
  layer: MemoryLayer;
  /** Path relative to the layer's root (the Global Brain or the repo). */
  relPath: string;
  /** null when the write created the file. */
  previous: string | null;
  /** null when the write deleted the file. */
  next: string | null;
  undoneAt: string | null;
}

/** What the client sees: no file contents, just enough to list and undo. */
export interface MemoryJournalView {
  id: string;
  at: string;
  threadId: string | null;
  source: MemoryWriteSource;
  layer: MemoryLayer;
  relPath: string;
  created: boolean;
  charsDelta: number;
  undone: boolean;
}

export interface MemoryRoot {
  layer: MemoryLayer;
  dir: string;
  /** Files and folders (relative to dir) whose Markdown counts as memory. */
  entries: string[];
}

const MAX_ENTRIES = 500;

export class MemoryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryConflictError";
  }
}

export function memoryJournalView(entry: MemoryJournalEntry): MemoryJournalView {
  return {
    id: entry.id,
    at: entry.at,
    threadId: entry.threadId,
    source: entry.source,
    layer: entry.layer,
    relPath: entry.relPath,
    created: entry.previous === null,
    charsDelta: (entry.next?.length ?? 0) - (entry.previous?.length ?? 0),
    undone: Boolean(entry.undoneAt)
  };
}

/** Rejects absolute paths and anything that climbs out of the root. */
export function safeMemoryPath(root: string, relPath: string): string {
  const clean = relPath.replace(/\\/g, "/").trim();
  if (!clean || path.isAbsolute(clean) || clean.split("/").includes("..")) {
    throw new MemoryConflictError(`Not a memory file path: ${relPath}`);
  }
  const abs = path.resolve(root, clean);
  if (abs !== path.resolve(root) && !abs.startsWith(path.resolve(root) + path.sep)) {
    throw new MemoryConflictError(`Not a memory file path: ${relPath}`);
  }
  return abs;
}

async function readText(abs: string): Promise<string | null> {
  try {
    const stat = await fs.lstat(abs);
    if (!stat.isFile()) return null;
    return await fs.readFile(abs, "utf8");
  } catch {
    return null;
  }
}

/** Markdown under each root entry: a file itself, or a folder's .md files (two levels deep). */
export async function snapshotMemory(roots: MemoryRoot[]): Promise<Map<string, { layer: MemoryLayer; relPath: string; content: string }>> {
  const out = new Map<string, { layer: MemoryLayer; relPath: string; content: string }>();
  const walk = async (root: MemoryRoot, rel: string, depth: number) => {
    let abs: string;
    try {
      abs = safeMemoryPath(root.dir, rel);
    } catch {
      return;
    }
    let stat;
    try {
      stat = await fs.lstat(abs);
    } catch {
      return;
    }
    if (stat.isFile()) {
      if (!/\.(md|markdown|txt)$/i.test(rel)) return;
      const content = await readText(abs);
      if (content !== null) out.set(abs, { layer: root.layer, relPath: rel, content });
      return;
    }
    if (!stat.isDirectory() || depth > 1) return;
    let names: string[] = [];
    try {
      names = await fs.readdir(abs);
    } catch {
      return;
    }
    for (const name of names) {
      if (name.startsWith(".")) continue;
      await walk(root, `${rel}/${name}`, depth + 1);
    }
  };
  for (const root of roots) {
    for (const entry of root.entries) await walk(root, entry, 0);
  }
  return out;
}

export class MemoryJournal {
  private entries: MemoryJournalEntry[] | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  private async load(): Promise<MemoryJournalEntry[]> {
    if (this.entries) return this.entries;
    try {
      const raw = await fs.readFile(this.file, "utf8");
      this.entries = raw
        .split("\n")
        .filter(Boolean)
        .flatMap((line) => {
          try {
            return [JSON.parse(line) as MemoryJournalEntry];
          } catch {
            return [];
          }
        });
    } catch {
      this.entries = [];
    }
    return this.entries;
  }

  private async persist(): Promise<void> {
    const entries = (await this.load()).slice(-MAX_ENTRIES);
    this.entries = entries;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, entries.map((e) => JSON.stringify(e)).join("\n") + (entries.length ? "\n" : ""));
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async list(opts: { workspaceId: string; since?: string | null }): Promise<MemoryJournalView[]> {
    const entries = await this.load();
    const since = opts.since ? Date.parse(opts.since) : Number.NaN;
    return entries
      .filter((e) => e.workspaceId === opts.workspaceId && (Number.isNaN(since) || Date.parse(e.at) >= since))
      .reverse()
      .map(memoryJournalView);
  }

  async get(id: string): Promise<MemoryJournalEntry | null> {
    return (await this.load()).find((e) => e.id === id) ?? null;
  }

  async record(
    input: Omit<MemoryJournalEntry, "id" | "at" | "undoneAt">
  ): Promise<MemoryJournalEntry> {
    return this.serial(async () => {
      const entry: MemoryJournalEntry = { ...input, id: randomUUID(), at: new Date().toISOString(), undoneAt: null };
      (await this.load()).push(entry);
      await this.persist();
      return entry;
    });
  }

  /**
   * Runs a write and journals every memory file it changed. The roots are snapshotted before and
   * after, so writes that create files (a new lesson, a new idea) are caught too.
   */
  async around<T>(
    ctx: { workspaceId: string; threadId?: string | null; source: MemoryWriteSource; roots: MemoryRoot[] },
    fn: () => Promise<T>
  ): Promise<{ result: T; entries: MemoryJournalEntry[] }> {
    const before = await snapshotMemory(ctx.roots);
    const result = await fn();
    const after = await snapshotMemory(ctx.roots);
    const entries: MemoryJournalEntry[] = [];
    for (const [abs, now] of after) {
      const prev = before.get(abs);
      if (prev && prev.content === now.content) continue;
      entries.push(
        await this.record({
          workspaceId: ctx.workspaceId,
          threadId: ctx.threadId ?? null,
          source: ctx.source,
          layer: now.layer,
          relPath: now.relPath,
          previous: prev?.content ?? null,
          next: now.content
        })
      );
    }
    for (const [abs, prev] of before) {
      if (after.has(abs)) continue;
      entries.push(
        await this.record({
          workspaceId: ctx.workspaceId,
          threadId: ctx.threadId ?? null,
          source: ctx.source,
          layer: prev.layer,
          relPath: prev.relPath,
          previous: prev.content,
          next: null
        })
      );
    }
    return { result, entries };
  }

  /**
   * Puts the file back as it was before the entry's write. Refuses when the file changed since
   * (someone or something wrote after it), so an undo never throws away later work.
   */
  async undo(id: string, rootFor: (layer: MemoryLayer) => string | null): Promise<MemoryJournalEntry> {
    return this.serial(async () => {
      const entry = (await this.load()).find((e) => e.id === id);
      if (!entry) throw new MemoryConflictError("That change is no longer in the journal.");
      if (entry.undoneAt) throw new MemoryConflictError("That change was already undone.");
      const root = rootFor(entry.layer);
      if (!root) throw new MemoryConflictError("That file's folder is not available.");
      const abs = safeMemoryPath(root, entry.relPath);
      const current = await readText(abs);
      if (current !== entry.next) {
        throw new MemoryConflictError(`${entry.relPath} changed after this edit, so it can't be undone safely.`);
      }
      if (entry.previous === null) {
        await fs.rm(abs, { force: true });
      } else {
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, entry.previous);
      }
      entry.undoneAt = new Date().toISOString();
      await this.persist();
      return entry;
    });
  }
}
