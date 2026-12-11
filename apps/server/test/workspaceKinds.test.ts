import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { SCRATCH_WORKSPACE_ID, WorkspaceRegistry } from "../src/workspaces.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "luka-kinds-"));
  dirs.push(d);
  return d;
};

/** Turns a current database back into one from before ADR 0048 B4 (only brain and repo allowed). */
function downgradeToTwoKinds(file: string) {
  const raw = new DatabaseSync(file);
  const { sql } = raw.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='workspaces'`).get() as { sql: string };
  raw.exec("PRAGMA foreign_keys = OFF;");
  raw.exec(sql.replace("'brain', 'repo', 'scratch'", "'brain', 'repo'").replace(/CREATE TABLE\s+(IF NOT EXISTS\s+)?workspaces/, "CREATE TABLE ws_old"));
  raw.exec("INSERT INTO ws_old SELECT * FROM workspaces; DROP TABLE workspaces; ALTER TABLE ws_old RENAME TO workspaces;");
  raw.close();
}

describe("Scratch project and workspace kinds (ADR 0048 B4)", () => {
  it("widens an older database's kind rule without losing rows, columns or foreign keys", () => {
    const dir = tmp();
    const file = path.join(dir, "hub.sqlite");
    const first = new HubDatabase(file);
    first.upsertWorkspace({ id: "rhythm", name: "Rhythm", path: path.join(dir, "rhythm"), kind: "repo" });
    first.updateWorkspaceColor("rhythm", "teal");
    const thread = first.createThread({ workspaceId: "rhythm", title: "Click sound" });
    first.close();
    downgradeToTwoKinds(file);
    const old = new DatabaseSync(file);
    expect(() => old.prepare(`INSERT INTO workspaces (id,name,path,kind,created_at,updated_at) VALUES ('x','x','/x','scratch','','')`).run()).toThrow(/CHECK/);
    old.close();

    const db = new HubDatabase(file);
    expect(db.getWorkspace("rhythm")).toMatchObject({ kind: "repo", color: "teal" });
    expect(db.getThread(thread.id)?.workspaceId).toBe("rhythm");
    db.upsertWorkspace({ id: "scratch", name: "Scratch", path: path.join(dir, "scratch"), kind: "scratch" });
    expect(db.getWorkspace("scratch")?.kind).toBe("scratch");
    // Foreign keys still hold after the swap: deleting the project removes its threads.
    db.deleteWorkspace("rhythm");
    expect(db.getThread(thread.id)).toBeNull();
    db.close();
    // Opening again is a no-op.
    new HubDatabase(file).close();
  });

  it("creates the Scratch project in its own folder and never lets it point elsewhere", () => {
    const dir = tmp();
    const db = new HubDatabase(":memory:");
    const registry = new WorkspaceRegistry({ db, brainDir: path.join(dir, "brain"), projectsRoot: path.join(dir, "projects"), scratchDir: path.join(dir, "hub", ".hub", "scratch") });
    const scratch = registry.ensureScratchWorkspace()!;
    expect(scratch).toMatchObject({ id: SCRATCH_WORKSPACE_ID, name: "Scratch", kind: "scratch" });
    expect(fs.existsSync(path.join(dir, "hub", ".hub", "scratch"))).toBe(true);
    expect(registry.assertWorkspaceAllowed(scratch)).toBe(registry.scratchDir);
    expect(() => registry.assertWorkspaceAllowed({ ...scratch, path: path.join(dir, "elsewhere") })).toThrow(/scratch folder/);
    expect(() => registry.removeWorkspace("scratch")).toThrow(/Scratch/);
    db.close();
  });

  it("pins, archives and moves threads without reordering the list", () => {
    const db = new HubDatabase(":memory:");
    db.upsertWorkspace({ id: "a", name: "A", path: "/tmp/a", kind: "repo" });
    db.upsertWorkspace({ id: "b", name: "B", path: "/tmp/b", kind: "repo" });
    const t = db.createThread({ workspaceId: "a", title: "T" });
    db.updateThread(t.id, { agentSessions: { claude: "s1" } });
    const before = db.getThread(t.id)!.updatedAt;
    expect(db.setThreadPinned(t.id, true)?.pinnedAt).toBeTruthy();
    const archived = db.setThreadArchived(t.id, true)!;
    expect(archived.archivedAt).toBeTruthy();
    expect(archived.pinnedAt).toBeNull();
    expect(db.setThreadArchived(t.id, false)?.archivedAt).toBeNull();
    const moved = db.moveThread(t.id, "b")!;
    expect(moved.workspaceId).toBe("b");
    expect(moved.agentSessions).toEqual({});
    expect(moved.updatedAt).toBe(before);
    db.close();
  });
});
