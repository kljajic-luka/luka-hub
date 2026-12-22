import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { packagesIssue } from "../src/modules/proof/packages.js";
import { bench, boot, byHand, CHECK, confirm, edit, folder, git, proven, script, settled, thread, turn, type Setup } from "./proofHub.js";

/** Hooks from the environment need Git 2.54. Before that only the address rules close a push. */
const configHooks = (() => {
  const [major, minor] = /(\d+)\.(\d+)/.exec(git(".", "--version"))!.slice(1).map(Number);
  return major > 2 || (major === 2 && minor >= 54);
})();

/** Planted faults of Jumpstart 01, second half: whose packages a check tests, and what it may reach. */
describe("planted faults in the folder and the shell", { timeout: 90_000 }, () => {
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

    it("is Unchecked, with the reason", async () => {
      const hub = await boot(setup());
      const id = await thread(hub);
      await turn(hub, id, broken);
      const view = await byHand(hub, id, undefined, CHECK);
      expect(view).toMatchObject({ state: "unchecked", reason: expect.stringMatching(/no packages of its own/), run: { outcome: "refused" } });
      await expect(hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id })).rejects.toMatchObject({ status: 409 });
    });

    it("a cache folder or a link to the main folder's is none, and one package is", async () => {
      const at = await bench(setup());
      const modules = path.join(at.cwd, "node_modules");
      await fs.mkdir(path.join(modules, ".vite"), { recursive: true });
      expect(await packagesIssue(at.cwd)).toMatch(/no packages of its own/);
      await fs.mkdir(path.join(modules, "@x"));
      expect(await packagesIssue(at.cwd)).toBeNull();
      await fs.rm(modules, { recursive: true });
      await fs.symlink(path.join(at.repo, "node_modules"), modules);
      expect(await packagesIssue(at.cwd)).toMatch(/no packages of its own/);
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

  it("a check script that tries to push gets nowhere, wherever the project's remote leads", async () => {
    // His login profile signs in again after the guards took the sign-ins out.
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "proof-home-"));
    for (const name of [".profile", ".bash_profile", ".zprofile", ".zshenv"]) {
      await fs.writeFile(path.join(home, name), `export GH_TOKEN=leaked GH_CONFIG_DIR=/his/gh\n${name === ".zshenv" ? "" : "echo profile-read\n"}`);
    }
    // His own rule is longer than the hub's, so Git would prefer it.
    await fs.writeFile(path.join(home, ".gitconfig"), `[url "${home}/his.git"]\n\tpushInsteadOf = https://github.com/his.git\n`);
    git(home, "init", "-q", "--bare", "his.git");
    let bare = "";
    const hub = await boot({
      deps: { commands: { killGraceMs: 300, baseEnv: { ...process.env, HOME: home } } },
      // Nothing in the command says git, and the script hides that the push failed.
      verify: script("git push origin HEAD:refs/heads/main || true", "git push origin HEAD:refs/heads/feat/x || true", "git push || true",
        `git push '${home}/his.git' HEAD:refs/heads/direct || true`, "git push https://github.com/his.git HEAD:refs/heads/rule || true",
        'echo "gh:$GH_CONFIG_DIR token:${GH_TOKEN:-none}"', `command -v zsh >/dev/null && zsh -c 'echo "zsh gh:$GH_CONFIG_DIR token:\${GH_TOKEN:-none}"' || true`),
      after: (repo, base) => {
        bare = path.join(base, "remote.git");
        git(base, "init", "-q", "--bare", bare);
        git(repo, "remote", "add", "origin", bare);
      }
    });
    const id = await proven(hub);
    const nowhere = async (remote: string) => {
      const view = await settled(hub, id);
      expect(view.run.log, remote).toContain("profile-read");
      expect(view.run.log).toMatch(/gh:\S*gh-disabled token:none/);
      expect(view.run.log).not.toContain("leaked");
      expect(git(bare, "for-each-ref").trim(), remote).toBe("");
    };
    await nowhere("a plain folder");
    for (const [remote, ...settings] of [
      ["a file address", ["remote", "set-url", "origin", `file://${bare}`]],
      ["a separate push address", ["remote", "set-url", "origin", "https://example.invalid/app.git"], ["remote", "set-url", "--push", "origin", bare]],
      ["an address where a branch's remote belongs", ["remote", "remove", "origin"], ["config", "push.default", "current"], ["config", "remote.pushDefault", bare]]
    ] as [string, ...string[][]][]) {
      for (const args of settings) git(hub.repo, ...args);
      await byHand(hub, id);
      await nowhere(remote);
    }
    if (configHooks) expect(git(path.join(home, "his.git"), "for-each-ref").trim()).toBe("");
    await fs.rm(home, { recursive: true });
  });

  it("closing the pushes leaves fetching, and pushes between a test's own repositories, as they were", async () => {
    const hub = await boot({
      verify: script("git fetch -q origin", 't="$(mktemp -d)"', 'git init -q --bare "$t/b.git"', 'git init -q "$t/a"', 'cd "$t/a"',
        "git commit -q --allow-empty -m x", 'git push -q "$t/b.git" HEAD:refs/heads/x', 'git -C "$t/b.git" for-each-ref', 'rm -r "$t"'),
      after: (repo, base) => {
        const bare = path.join(base, "remote.git");
        git(base, "init", "-q", "--bare", bare);
        git(repo, "remote", "add", "origin", bare);
        git(repo, "remote", "set-url", "--push", "origin", bare);
      }
    });
    const id = await proven(hub);
    const view = await settled(hub, id);
    expect(view.state, view.run.log).toBe("proven");
    expect(view.run.log).toContain("refs/heads/x");
  });

  it("a test's own clone pushes to its own origin with its own author, and nothing pushes into this project", async () => {
    const hub = await boot({
      verify: script('t="$(mktemp -d)"', 'git init -q --bare "$t/b.git"', 'git clone -q "$t/b.git" "$t/w" 2>/dev/null', 'git -C "$t/w" config user.name Ada',
        'git -C "$t/w" commit -q --allow-empty -m x', 'git -C "$t/w" push -q origin HEAD:refs/heads/x', '[ "$(git -C "$t/w" log -1 --format=%an)" = Ada ]', 'echo "own push works"',
        "git remote get-url --push origin",
        // A worktree of the copy, a clone of the copy, and the repository itself by its folder.
        'git worktree add -q --detach "$t/tree"', 'git -C "$t/tree" remote get-url --push origin', 'git -C "$t/tree" push -q origin HEAD:refs/heads/tree || echo "tree closed"',
        'git clone -q . "$t/c"', 'git -C "$t/c" push -q origin HEAD:refs/heads/clone || echo "clone closed"',
        'git -C "$t/w" push -q "$(git rev-parse --path-format=absolute --git-common-dir)" HEAD:refs/heads/folder || echo "folder closed"',
        'git worktree remove --force "$t/tree"', 'rm -rf "$t"'),
      after: (repo, base) => {
        git(base, "init", "-q", "--bare", "remote.git");
        // Git follows no other rule for an address that was set for pushing only.
        git(repo, "remote", "add", "origin", path.join(base, "remote.git"));
        git(repo, "remote", "set-url", "--push", "origin", path.join(base, "remote.git"));
      }
    });
    const id = await proven(hub);
    const view = await settled(hub, id);
    expect(view.state, view.run.log).toBe("proven");
    expect(view.run.log.match(/^hub-push-blocked:\/\/origin$/gm)).toHaveLength(2);
    for (const line of ["own push works", "tree closed", "clone closed", "folder closed"]) expect(view.run.log).toContain(line);
    expect(git(path.join(hub.base, "remote.git"), "for-each-ref").trim()).toBe("");
    expect(git(hub.repo, "for-each-ref", "--format=%(refname:short)")).not.toMatch(/^(?:tree|clone|folder)$/m);
  });

  it("a sign-in inside a remote's address reaches neither the check nor its log", async () => {
    const hub = await boot({
      verify: script('if env | grep -q "not-a-real""-token"; then echo "it is in the environment"; fi', "git remote -v", "exit 1"),
      after: (repo) => { git(repo, "remote", "add", "origin", "https://me:not-a-real-token@example.invalid/app.git"); }
    });
    const id = await proven(hub);
    const view = await settled(hub, id);
    expect(view.run.log).toContain("https://***@example.invalid/app.git");
    expect(view.run.log).not.toContain("it is in the environment");
    expect(JSON.stringify(view)).not.toContain("not-a-real-token");
  });
});

