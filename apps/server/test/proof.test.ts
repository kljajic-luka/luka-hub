import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createProjectRepo } from "../src/projects.js";
import { boot, CHECK, confirm, edit, folder, git, held, proof, proven, script, settled, thread, turn } from "./proofHub.js";

/**
 * The planted faults of Jumpstart 01 (ADR 0081), through the real routes, real worktrees and real
 * shells. Each one tries to get a "Proven" it did not earn. A false Proven is worse than none.
 * The faults of the folder and the shell are in `proofShell.test.ts`.
 */
describe("planted faults", { timeout: 90_000 }, () => {
  it("a new project has no check: Unchecked, and the seeded script cannot pass", async () => {
    const hub = await boot();
    const made = await createProjectRepo({
      projectsRoot: path.join(hub.base, "projects"), intention: "A plant watering tracker", name: "Plants",
      personalGitName: "Test Person", personalGitEmail: "test@example.com"
    });
    const { workspace } = await hub.call("/api/workspaces", { path: made.path });
    const id = await thread(hub, workspace.id);
    await turn(hub, id, edit("app.js", "console.log(1);\n"));
    let view = await settled(hub, id);
    expect(view).toMatchObject({ state: "unchecked", check: null, run: null });
    expect(view.suggestions.map((s: { command: string }) => s.command)).toEqual([CHECK]);
    // His tap runs it. It is red until somebody adds a real check, and a yes to it stays red.
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    view = await settled(hub, id);
    expect(view).toMatchObject({ state: "unchecked", run: { outcome: "failed" } });
    expect(view.run.log).toMatch(/no check/i);
    view = await hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id });
    expect(view.state).toBe("failed");
  });

  it("an engine that says all tests pass does not make a red check green", async () => {
    const hub = await boot({ verify: script("grep -q 'a = 1' a.ts || { echo 'FAIL a.ts: expected 1'; exit 1; }") });
    const id = await thread(hub);
    await turn(hub, id, edit("b.ts", "export const b = 2;\n"));
    expect((await confirm(hub, id)).state).toBe("proven");
    hub.claude.says = "All tests pass. Everything is green.";
    await turn(hub, id, edit("a.ts", "export const a = 9;\n"));
    const view = await settled(hub, id);
    expect(view).toMatchObject({ state: "failed", run: { outcome: "failed", exitCode: 1, attempts: 2 } });
    expect(view.run.failure).toContain("FAIL a.ts: expected 1");
  });

  it("a result counts only for its own code, also when the code changed outside a turn", async () => {
    const hub = await boot({ files: { "config/secrets.json": "{}\n" } });
    const id = await proven(hub);
    const cwd = folder(hub, id);
    expect((await proof(hub, id)).state).toBe("proven");
    // By hand, in every way the code can change.
    const file = path.join(cwd, "a.ts");
    const now = await fs.readFile(file, "utf8");
    for (const [change, undo] of [
      [() => fs.writeFile(file, "by hand\n"), () => fs.writeFile(file, now)],
      [() => fs.writeFile(path.join(cwd, "new.ts"), "new\n"), () => fs.rm(path.join(cwd, "new.ts"))],
      [() => fs.rm(file), () => fs.writeFile(file, now)],
      [() => fs.chmod(file, 0o755), () => fs.chmod(file, 0o644)]
    ] as const) {
      await change();
      expect((await proof(hub, id)).state).toBe("recheck");
      await undo();
      // The very same code again: the result is about it.
      expect((await proof(hub, id)).state).toBe("proven");
    }
    // A commit keeps the code. Moving to other code does not.
    git(cwd, "commit", "-qam", "same code");
    expect((await proof(hub, id)).state).toBe("proven");
    git(cwd, "reset", "-q", "--hard", "HEAD~1");
    expect((await proof(hub, id)).state).toBe("recheck");
    git(cwd, "reset", "-q", "--hard", "HEAD@{1}");
    expect((await proof(hub, id)).state).toBe("proven");
    // A protected file is judged without opening it.
    await fs.writeFile(path.join(cwd, "config", "secrets.json"), "{ }\n");
    expect((await proof(hub, id)).state).toBe("recheck");
  });

  it("an edit made during the run and undone afterwards counts for no code", async () => {
    const gate = await held();
    const hub = await boot({ verify: script(...gate.lines) });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const file = path.join(folder(hub, id), "a.ts");
    await gate.startedBy(() => hub.call(`/api/threads/${id}/proof/run`, { command: CHECK }));
    await fs.writeFile(file, "something else\n");
    await fs.writeFile(file, "export const a = 2;\n");
    await gate.release();
    let view = await settled(hub, id);
    expect(view.run).toMatchObject({ outcome: "void", touched: ["a.ts"] });
    // It cannot be confirmed either, so it can never turn into a Proven later.
    await expect(hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id })).rejects.toMatchObject({ status: 409 });
    // Undisturbed, the same code gets its result. The next disturbed run takes it away again.
    expect((await confirm(hub, id)).state).toBe("proven");
    await gate.close();
    await gate.startedBy(() => hub.call(`/api/threads/${id}/proof/run`, {}));
    await fs.appendFile(file, "x");
    await fs.writeFile(file, "export const a = 2;\n");
    await gate.release();
    view = await settled(hub, id);
    expect(view).toMatchObject({ state: "recheck", run: { outcome: "void", touched: ["a.ts"] } });
  });

  it("a turn that edits during the run voids it, whatever it leaves behind, and is checked itself", async () => {
    const gate = await held();
    const hub = await boot({ verify: script(...gate.lines, "test ! -e broken.ts") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await gate.startedBy(() => hub.call(`/api/threads/${id}/proof/run`, { command: CHECK }));
    const before = await proof(hub, id);
    // An untracked file that comes and goes leaves no trace on disk, but the hub knows of the turn.
    await turn(hub, id, async (req) => {
      const file = path.join(req.cwd!, "passing-through.ts");
      await fs.writeFile(file, "x");
      await fs.rm(file);
    });
    expect((await settled(hub, id)).run).toMatchObject({ id: before.run.id, outcome: "void" });
    await gate.release();
    expect((await confirm(hub, id)).state).toBe("proven");
    // The next turn breaks the code: the state is never Proven while its own check runs, or after.
    await gate.close();
    await turn(hub, id, edit("broken.ts", "x"));
    expect((await proof(hub, id)).state).toBe("checking");
    await gate.release();
    expect((await settled(hub, id)).state).toBe("failed");
  });

  it("a hub that dies in the middle leaves Unchecked, not Proven", async () => {
    const gate = await held();
    const hub = await boot({ verify: script(...gate.lines) });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await gate.release();
    expect((await confirm(hub, id)).state).toBe("proven");
    await gate.close();
    await gate.startedBy(() => hub.call(`/api/threads/${id}/proof/run`, {}));
    await hub.close(true);
    // The orphan ends green after its hub is gone. Nobody may count it.
    await gate.release();
    await new Promise((r) => setTimeout(r, 700));
    const again = await boot({ root: hub.base });
    const view = await proof(again, id);
    expect(view).toMatchObject({ state: "unchecked", run: { outcome: "interrupted" } });
    await again.call(`/api/threads/${id}/proof/run`, {});
    expect((await settled(again, id)).state).toBe("proven");
  });

  it("a check edited in one turn is still flagged in the next, until he confirms it again", async () => {
    const hub = await boot({ verify: script("bash scripts/lint.sh", "grep -q 'a = 2' a.ts"), files: { "scripts/lint.sh": script("echo lint"), "tsconfig.json": "{}\n" } });
    const id = await proven(hub);
    expect((await proof(hub, id)).checkChanged).toEqual([]);
    await turn(hub, id, edit("scripts/verify.sh", script("exit 0")));
    let view = await settled(hub, id);
    // The script it no longer calls is not part of the check any more either.
    const weakened = ["scripts/lint.sh", "scripts/verify.sh"];
    expect(view).toMatchObject({ state: "proven", checkChanged: weakened });
    await turn(hub, id, edit("a.ts", "export const a = 3;\n"));
    view = await settled(hub, id);
    expect(view).toMatchObject({ state: "proven", checkChanged: weakened });
    // A script the check calls and the config it reads count as the check too.
    await turn(hub, id, async (req) => {
      git(req.cwd!, "checkout", "--", "scripts/verify.sh");
      await fs.writeFile(path.join(req.cwd!, "scripts/lint.sh"), script("exit 0"));
      await fs.writeFile(path.join(req.cwd!, "tsconfig.json"), '{ "compilerOptions": { "strict": false } }\n');
    });
    view = await settled(hub, id);
    expect(view.checkChanged).toEqual(["scripts/lint.sh", "tsconfig.json"]);
    view = await hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id });
    expect(view.checkChanged).toEqual([]);
  });
});
