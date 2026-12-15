import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { WorkspaceRegistry, WorkspaceSecurityError } from "../src/workspaces.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function setupRegistry() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "luka-ws-"));
  const brainDir = path.join(tmpRoot, "luka-brain");
  const projectsRoot = path.join(tmpRoot, "projects");
  const outsideDir = path.join(tmpRoot, "work-secret-repo");

  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(path.join(projectsRoot, "alpha", ".git"), { recursive: true });
  await fs.mkdir(path.join(projectsRoot, "not-a-repo"), { recursive: true });
  await fs.mkdir(path.join(outsideDir, ".git"), { recursive: true });

  const db = new HubDatabase(":memory:");
  const registry = new WorkspaceRegistry({ db, brainDir, projectsRoot });

  cleanups.push(async () => {
    db.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  return { tmpRoot, brainDir, projectsRoot, outsideDir, db, registry };
}

describe("WorkspaceRegistry & allowlist", () => {
  it("allows exact HUB_WORKSPACE_ROOTS repos outside projectsRoot, but not their siblings", async () => {
    const { tmpRoot, brainDir, projectsRoot, db } = await setupRegistry();
    const desktop = path.join(tmpRoot, "Desktop");
    const rhythm = path.join(desktop, "MaliRitam");
    const sibling = path.join(desktop, "company-repo");
    await fs.mkdir(path.join(rhythm, ".git"), { recursive: true });
    await fs.mkdir(path.join(sibling, ".git"), { recursive: true });

    const registry = new WorkspaceRegistry({
      db,
      brainDir,
      projectsRoot,
      workspaceRepos: [rhythm, path.join(tmpRoot, "missing")]
    });

    const discovered = registry.discoverRepos();
    expect(discovered.map((d) => d.name).sort()).toEqual(["MaliRitam", "alpha"]);

    const ws = registry.registerWorkspace({ name: "Rhythm", path: rhythm });
    expect(ws.id).toBe("rhythm");
    expect(registry.discoverRepos().find((d) => d.name === "MaliRitam")?.workspaceId).toBe("rhythm");

    expect(() => registry.registerWorkspace({ path: sibling })).toThrow(WorkspaceSecurityError);
    expect(() =>
      registry.registerWorkspace({ path: path.join(rhythm, "..", "company-repo") })
    ).toThrow(WorkspaceSecurityError);
  });

  it("seeds global workspace and discovers only git repos inside projectsRoot", async () => {
    const { registry } = await setupRegistry();

    const list = registry.listWorkspaces();
    expect(list.map((w) => w.id)).toEqual(["global"]);
    expect(list[0].kind).toBe("brain");

    const discovered = registry.discoverRepos();
    expect(discovered).toHaveLength(1);
    expect(discovered[0].name).toBe("alpha");
    expect(discovered[0].registered).toBe(false);
  });

  it("registers valid personal repos, blocks traversal and symlink escapes, and protects global", async () => {
    const { projectsRoot, outsideDir, registry } = await setupRegistry();

    const alphaPath = path.join(projectsRoot, "alpha");
    const registered = registry.registerWorkspace({ path: alphaPath });
    expect(registered.id).toBe("alpha");
    expect(registered.kind).toBe("repo");
    const alias = path.join(projectsRoot, "alias");
    await fs.symlink(alphaPath, alias);
    expect(registry.registerWorkspace({path: alias, name: "Other"})).toEqual(registered);
    expect(registry.listWorkspaces().filter(w=>w.kind==="repo")).toHaveLength(1);
    await fs.unlink(alias);

    expect(registry.discoverRepos()[0].registered).toBe(true);

    // Path traversal outside projectsRoot
    expect(() =>
      registry.registerWorkspace({ path: path.join(projectsRoot, "..", "work-secret-repo") })
    ).toThrow(WorkspaceSecurityError);

    // Symlink escape inside projectsRoot pointing outside
    const symlinkPath = path.join(projectsRoot, "escape-link");
    await fs.symlink(outsideDir, symlinkPath);
    expect(() => registry.registerWorkspace({ path: symlinkPath })).toThrow(
      WorkspaceSecurityError
    );

    // Global workspace cannot be removed
    expect(() => registry.removeWorkspace("global")).toThrow("Cannot remove the global workspace");

    expect(registry.removeWorkspace("alpha")).toBe(true);
    expect(registry.listWorkspaces().map((w) => w.id)).toEqual(["global"]);
  });
});
