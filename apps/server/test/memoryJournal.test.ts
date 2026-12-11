import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryConflictError, MemoryJournal, safeMemoryPath, type MemoryRoot } from "../src/memoryJournal.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function setup() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-memory-journal-"));
  tempDirs.push(dir);
  const brain = path.join(dir, "brain");
  await fs.mkdir(path.join(brain, "lessons"), { recursive: true });
  await fs.writeFile(path.join(brain, "AGENTS.md"), "# Rules\n- Be brief.\n");
  const roots: MemoryRoot[] = [{ layer: "global", dir: brain, entries: ["AGENTS.md", "lessons"] }];
  const journal = new MemoryJournal(path.join(dir, ".hub", "memory-journal.jsonl"));
  return { brain, roots, journal, file: path.join(dir, ".hub", "memory-journal.jsonl") };
}

describe("memory journal (ADR 0048 D5)", () => {
  it("records an edit with the previous content, and undo puts it back", async () => {
    const { brain, roots, journal } = await setup();
    const { entries } = await journal.around({ workspaceId: "global", source: "edit", roots }, () =>
      fs.writeFile(path.join(brain, "AGENTS.md"), "# Rules\n- Be brief.\n- Ask before pushing.\n")
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ relPath: "AGENTS.md", previous: "# Rules\n- Be brief.\n" });
    await journal.undo(entries[0]!.id, () => brain);
    expect(await fs.readFile(path.join(brain, "AGENTS.md"), "utf8")).toBe("# Rules\n- Be brief.\n");
    const [view] = await journal.list({ workspaceId: "global" });
    expect(view).toMatchObject({ relPath: "AGENTS.md", undone: true, created: false });
  });

  it("catches a created file, and undoing it removes the file", async () => {
    const { brain, roots, journal } = await setup();
    const lesson = path.join(brain, "lessons", "2026-12-11-keep-it-short.md");
    const { entries } = await journal.around({ workspaceId: "global", source: "lesson", roots }, () =>
      fs.writeFile(lesson, "Keep it short.\n")
    );
    expect(entries.map((e) => [e.relPath, e.previous])).toEqual([["lessons/2026-12-11-keep-it-short.md", null]]);
    await journal.undo(entries[0]!.id, () => brain);
    await expect(fs.stat(lesson)).rejects.toThrow();
  });

  it("refuses to undo when the file changed after the edit", async () => {
    const { brain, roots, journal } = await setup();
    const { entries } = await journal.around({ workspaceId: "global", source: "edit", roots }, () =>
      fs.writeFile(path.join(brain, "AGENTS.md"), "v2\n")
    );
    await fs.writeFile(path.join(brain, "AGENTS.md"), "v3, written later\n");
    await expect(journal.undo(entries[0]!.id, () => brain)).rejects.toBeInstanceOf(MemoryConflictError);
    expect(await fs.readFile(path.join(brain, "AGENTS.md"), "utf8")).toBe("v3, written later\n");
  });

  it("keeps entries across restarts and filters by workspace and time", async () => {
    const { brain, roots, journal, file } = await setup();
    await journal.around({ workspaceId: "global", source: "edit", roots }, () => fs.writeFile(path.join(brain, "AGENTS.md"), "v2\n"));
    const reopened = new MemoryJournal(file);
    expect(await reopened.list({ workspaceId: "global" })).toHaveLength(1);
    expect(await reopened.list({ workspaceId: "other" })).toHaveLength(0);
    expect(await reopened.list({ workspaceId: "global", since: new Date(Date.now() + 60_000).toISOString() })).toHaveLength(0);
  });

  it("rejects paths that leave the root", () => {
    expect(() => safeMemoryPath("/tmp/brain", "../etc/passwd")).toThrow(MemoryConflictError);
    expect(() => safeMemoryPath("/tmp/brain", "/etc/passwd")).toThrow(MemoryConflictError);
    expect(safeMemoryPath("/tmp/brain", "lessons/a.md")).toBe(path.resolve("/tmp/brain/lessons/a.md"));
  });
});
