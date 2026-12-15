import path from "node:path";
import { STATE_ITEMS_DIR, type LayeredContextStore } from "@luka-ai-hub/core";
import { HttpError } from "../../infra/http.js";
import { MemoryJournal, safeMemoryPath, type MemoryRoot, type MemoryWriteSource } from "../../memoryJournal.js";

export function memoryRootsFor(store: LayeredContextStore): MemoryRoot[] {
  const roots: MemoryRoot[] = [
    { layer: "global", dir: store.brainDir, entries: ["PROFILE.md", "AGENTS.md", "STATE.md", "ideas", "adr", "decisions", "lessons"] }
  ];
  const ps = store.projectStore;
  if (store.projectDir && ps) {
    const entries = [
      "AGENTS.md",
      "CLAUDE.md",
      ps.statePath,
      STATE_ITEMS_DIR,
      ps.handoffPath,
      ps.ideasDir,
      ps.adrDir,
      ps.decisionsFilePath ?? ps.decisionsDir,
      ps.lessonsFilePath ?? ps.lessonsDir
    ].filter((e): e is string => Boolean(e));
    roots.push({ layer: "project", dir: store.projectDir, entries: [...new Set(entries)] });
  }
  return roots;
}

// Memory journal (ADR 0048 D5): every hub write to a memory or instruction file, with the
// file's previous content, for the inspector's "Learned this session" and its Undo.
export function createBrainJournal(hubDir: string) {
  const memoryJournal = new MemoryJournal(path.join(hubDir, ".hub", "memory-journal.jsonl"));
  const journaled = async <T>(
    store: LayeredContextStore,
    workspaceId: string,
    source: MemoryWriteSource,
    threadId: string | null,
    fn: () => Promise<T>
  ): Promise<T> => {
    const { result } = await memoryJournal.around({ workspaceId, threadId, source, roots: memoryRootsFor(store) }, fn);
    return result;
  };
  return { memoryJournal, journaled };
}

/** The absolute path of an editable memory file, or a 403 when the path is not one. */
export function memoryFilePath(store: LayeredContextStore, layer: string, relPath: string): string {
  const root = memoryRootsFor(store).find((r) => r.layer === layer);
  if (!root) throw new HttpError(404, `No ${layer} memory for this workspace`);
  const clean = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  const allowed =
    /\.(md|markdown)$/i.test(clean) &&
    root.entries.some((e) => clean === e || clean.startsWith(`${e}/`));
  if (!allowed) throw new HttpError(403, `${relPath} is not a memory file`);
  try {
    return safeMemoryPath(root.dir, clean);
  } catch {
    throw new HttpError(403, `${relPath} is not a memory file`);
  }
}
