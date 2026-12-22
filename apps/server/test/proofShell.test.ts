import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boot, CHECK, confirm, edit, folder, git, proven, script, settled, thread, turn, type Setup } from "./proofHub.js";

/** Planted faults of Jumpstart 01, second half: whose packages a check tests, and what it may reach. */
describe("planted faults in the folder and the shell", { timeout: 30_000 }, () => {
  describe("a worktree without its own packages", () => {
    // The project's own package is broken only in the thread's copy. Node would climb out of the
    // worktree, find the main folder's good copy and pass.
    const setup = (): Setup => ({
      verify: script("node check.mjs"),
      files: {
        "package.json": JSON.stringify({ name: "app", private: true, workspaces: ["packages/*"], dependencies: { "@x/core": "*" } }),
        "packages/core/package.json": JSON.stringify({ name: "@x/core", type: "module", main: "index.js" }),
        "packages/core/index.js": "export const ok = true;\n",
        "check.mjs": 'import { ok } from "@x/core";\nif (!ok) { console.error("core is broken"); process.exit(1); }\n'
      },
      after: async (repo) => {
        await fs.mkdir(path.join(repo, "node_modules", "@x"), { recursive: true });
        await fs.symlink("../../packages/core", path.join(repo, "node_modules", "@x", "core"));
      }
    });
    const broken = edit("packages/core/index.js", "export const ok = false;\n");

    it.each([
      ["none at all", async () => undefined],
      ["only a cache folder", async (cwd: string) => { await fs.mkdir(path.join(cwd, "node_modules", ".vite"), { recursive: true }); }],
      ["a link to the main folder's", async (cwd: string, repo: string) => { await fs.symlink(path.join(repo, "node_modules"), path.join(cwd, "node_modules")); }]
    ])("%s: Unchecked, with the reason", async (_name, prepare) => {
      const hub = await boot(setup());
      const id = await thread(hub);
      await turn(hub, id, broken);
      await prepare(folder(hub, id), hub.repo);
      await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
      const view = await settled(hub, id);
      expect(view).toMatchObject({ state: "unchecked", run: { outcome: "refused" } });
      expect(view.reason).toMatch(/packages/i);
      await expect(hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id })).rejects.toMatchObject({ status: 409 });
    });

    it("with its own packages the broken copy is what gets checked", async () => {
      const hub = await boot(setup());
      const id = await thread(hub);
      await turn(hub, id, broken);
      const own = path.join(folder(hub, id), "node_modules", "@x");
      await fs.mkdir(own, { recursive: true });
      await fs.symlink("../../packages/core", path.join(own, "core"));
      const view = await confirm(hub, id);
      expect(view.state).toBe("failed");
      expect(view.run.log).toContain("core is broken");
    });
  });

  it.each([
    ["a plain folder", (url: string) => [["remote", "add", "origin", url]]],
    ["a file address", (url: string) => [["remote", "add", "origin", `file://${url}`]]],
    ["a separate push address", (url: string) => [["remote", "add", "origin", "https://example.invalid/app.git"], ["remote", "set-url", "--push", "origin", url]]]
  ])("a check script that tries to push to %s gets nowhere", async (_name, remotes) => {
    // His login profile signs in again after the guards took the sign-ins out.
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "proof-home-"));
    for (const name of [".profile", ".bash_profile", ".zprofile"]) {
      await fs.writeFile(path.join(home, name), "export GH_TOKEN=leaked GH_CONFIG_DIR=/his/gh\necho profile-read\n");
    }
    const hub = await boot({
      deps: { commands: { killGraceMs: 300, baseEnv: { ...process.env, HOME: home } } },
      // Nothing in the command says git, and the script hides that the push failed.
      verify: script("git push origin HEAD:refs/heads/main || true", "git push origin HEAD:refs/heads/feat/x || true", 'echo "gh:$GH_CONFIG_DIR token:${GH_TOKEN:-none}"'),
      after: (repo, base) => {
        const bare = path.join(base, "remote.git");
        git(base, "init", "-q", "--bare", bare);
        for (const args of remotes(bare)) git(repo, ...args);
      }
    });
    const id = await proven(hub);
    const view = await settled(hub, id);
    expect(view.run.log).toContain("profile-read");
    expect(view.run.log).toMatch(/gh:\S*gh-disabled token:none/);
    expect(git(path.join(hub.base, "remote.git"), "for-each-ref").trim()).toBe("");
    await fs.rm(home, { recursive: true });
  });
});

