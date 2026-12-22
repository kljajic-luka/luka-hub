import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CodeCopies } from "../src/modules/proof/copy.js";
import { boot, CHECK, confirm, edit, exists, folder, git, held, proof, proven, script, settled, thread, turn, until } from "./proofHub.js";

/**
 * The check runs in a private copy of the thread's folder (ADR 0081). Run in the worktree itself,
 * each of the first five was once a false Proven: files moved under it, or it climbed out into the
 * project's main folder and tested that.
 */
const failing = { "src/t.sh": "echo a test failed; exit 1\n" };
const everyTest = ["shopt -s nullglob", "red=0", 'for t in src/*.sh; do bash "$t" || red=1; done', "echo tests done"];
const pkg = (name: string, deps: string[], more: object = {}) =>
  JSON.stringify({ name, private: true, dependencies: Object.fromEntries(deps.map((dep) => [dep, "*"])), ...more });
async function install(dir: string, names: string[]) {
  for (const name of names) {
    await fs.mkdir(path.join(dir, "node_modules", name), { recursive: true });
    await fs.writeFile(path.join(dir, "node_modules", name, "package.json"), JSON.stringify({ name, version: "1.0.0", main: "index.js" }));
    await fs.writeFile(path.join(dir, "node_modules", name, "index.js"), "module.exports = 1;\n");
  }
}
async function linkCore(dir: string) {
  await fs.mkdir(path.join(dir, "node_modules", "@x"), { recursive: true });
  await fs.symlink("../../packages/core", path.join(dir, "node_modules", "@x", "core"));
}
/** A project whose check uses its own package, linked in the main folder and in the thread's. */
async function shared(check: string) {
  const hub = await boot({
    verify: script("node check.cjs"),
    files: {
      "package.json": pkg("app", ["@x/core"], { workspaces: ["packages/*"] }), "check.cjs": check,
      "packages/core/package.json": JSON.stringify({ name: "@x/core", main: "index.js" }),
      "packages/core/index.js": "module.exports = { ok: true };\n", "packages/core/util.js": "module.exports = { ok: true };\n"
    },
    after: linkCore
  });
  const id = await thread(hub);
  await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
  await linkCore(folder(hub, id));
  expect((await confirm(hub, id)).state).toBe("proven");
  return { hub, id };
}

describe("whose code a check tests", { timeout: 90_000 }, () => {
  it("a folder moved away and back during the run does not hide its failing test", async () => {
    const [before, after] = [await held(), await held()];
    const hub = await boot({ verify: script(...before.lines, ...everyTest, ...after.lines, "exit $red"), files: failing });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const [src, away] = ["src", "ignored"].map((name) => path.join(folder(hub, id), name));
    await before.startedBy(() => hub.call(`/api/threads/${id}/proof/run`, { command: CHECK }));
    await fs.rename(src, away);
    await after.startedBy(() => before.release());
    await fs.rename(away, src);
    await after.release();
    const view = await settled(hub, id);
    expect(view.run).toMatchObject({ outcome: "failed" });
    expect((await hub.call(`/api/threads/${id}/proof/confirm`, { runId: view.run.id })).state).toBe("failed");
  });

  it("a check that moves its own tests away and back counts for no code", async () => {
    const hub = await boot({ verify: script("mv src ignored", ...everyTest, "mv ignored src", "exit $red"), files: failing });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run).toMatchObject({ outcome: "void", touched: ["src/"], confirmable: false });
  });

  it("a package that only the main folder still has is missing", async () => {
    const hub = await boot({
      verify: script("node check.cjs"),
      files: { "package.json": pkg("app", ["keep", "gone"]), "check.cjs": 'require("keep"); require("gone");\n' },
      after: (repo) => install(repo, ["keep", "gone"])
    });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await install(folder(hub, id), ["keep", "gone"]);
    expect((await confirm(hub, id)).state).toBe("proven");
    // What `npm uninstall gone` does, with the import left behind.
    await turn(hub, id, async (req) => {
      await fs.writeFile(path.join(req.cwd!, "package.json"), pkg("app", ["keep"]));
      await fs.rm(path.join(req.cwd!, "node_modules", "gone"), { recursive: true });
    });
    const view = await settled(hub, id);
    expect(view.state).toBe("failed");
    expect(view.run.log).toContain("Cannot find module 'gone'");
  });

  it("a renamed package of its own, and a file deleted from one, are missing", async () => {
    const { hub, id } = await shared('if (!require("@x/core").ok || !require("@x/core/util").ok) process.exit(1);\n');
    await turn(hub, id, (req) => fs.rm(path.join(req.cwd!, "packages/core/util.js")));
    expect(await settled(hub, id)).toMatchObject({ state: "failed", run: { log: expect.stringContaining("Cannot find module '@x/core/util'") } });
    await turn(hub, id, async (req) => {
      await fs.rename(path.join(req.cwd!, "packages/core"), path.join(req.cwd!, "packages/kernel"));
      await fs.writeFile(path.join(req.cwd!, "packages/kernel/index.js"), "module.exports = { ok: false };\n");
    });
    expect(await settled(hub, id)).toMatchObject({ state: "failed", run: { log: expect.stringContaining("Cannot find module '@x/core'") } });
  });

  it("npm does not climb to the main folder's check", async () => {
    const hub = await boot({ files: {
      "package.json": JSON.stringify({ name: "app", private: true, scripts: { verify: "node check.cjs" } }),
      "check.cjs": 'console.log("ran in", process.cwd());\n'
    } });
    const id = await thread(hub);
    await turn(hub, id, edit("b.ts", "export const b = 2;\n"));
    const first = await confirm(hub, id, "npm run verify");
    expect(first.state).toBe("proven");
    // The output names his folder, not the copy that is gone by the time he reads it.
    expect(first.run.log).toContain(`ran in ${folder(hub, id)}`);
    await turn(hub, id, (req) => fs.rm(path.join(req.cwd!, "package.json")));
    const view = await settled(hub, id);
    expect(view.state).toBe("failed");
    expect(view.run.log).not.toContain("ran in");
  });
});

/** Everything as it is, for tests of the copy itself. */
const plan = { remotes: [], others: [], bare: false, keep: [] };

describe("the copy", { timeout: 90_000 }, () => {
  it("leaves nothing in the thread's folder, moves no branch, and is gone afterwards", async () => {
    const copies = path.join(await fs.realpath(process.env.TMPDIR ?? "/tmp"), `proof-copies-${process.pid}`);
    const hub = await boot({
      verify: script("mkdir -p ignored/dist", "echo built > ignored/dist/out", "chmod -R a-w ignored", "git status --short", "git commit -qam 'made by the check'", "git log --oneline -1"),
      deps: { proof: { copies } }
    });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const head = git(folder(hub, id), "rev-parse", "HEAD");
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    const view = await settled(hub, id);
    expect(view.run.outcome, view.run.log).toBe("passed");
    expect(view.run.log).toContain("M  a.ts");
    expect(view.run.log).toContain("made by the check");
    expect(git(folder(hub, id), "rev-parse", "HEAD")).toBe(head);
    expect(git(folder(hub, id), "status", "--short").trim()).toBe("M a.ts");
    expect(await exists(path.join(folder(hub, id), "ignored"))).toBe(false);
    await until("the copy to go", async () => (await fs.readdir(copies)).length === 0);
    await fs.rm(copies, { recursive: true });
  });

  it("follows links into the thread's folder and refuses those into the project's other folders", async () => {
    const hub = await boot({ verify: script('[ "$(cd -P node_modules/own && pwd -P)" = "$(pwd -P)" ]'), files: { "package.json": pkg("app", ["own"]) } });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 'thread';\n"));
    const modules = path.join(folder(hub, id), "node_modules");
    await fs.mkdir(modules);
    await fs.symlink(folder(hub, id), path.join(modules, "own"));
    expect((await confirm(hub, id)).state).toBe("proven");
    await fs.symlink(hub.repo, path.join(modules, "main"));
    await hub.call(`/api/threads/${id}/proof/run`, {});
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", run: { outcome: "refused", reason: expect.stringContaining("node_modules/main leads out") } });
  });

  it("is refused when it does not hold exactly the code the hub read", async () => {
    const hub = await boot({ verify: script("grep -q good a.ts") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "bad\n"));
    const file = path.join(folder(hub, id), "a.ts");
    const { copies } = hub.proof["deps"];
    const make = copies.make.bind(copies);
    copies.make = async (...args) => {
      await fs.writeFile(file, "good\n");
      const copy = await make(...args);
      await fs.writeFile(file, "bad\n");
      return copy;
    };
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", run: { outcome: "refused", reason: expect.stringContaining("changed while the hub copied") } });
  });

  it("is refused where a check could climb into something else", async () => {
    const above = await fs.mkdtemp(path.join(await fs.realpath(process.env.TMPDIR ?? "/tmp"), "proof-above-"));
    await fs.writeFile(path.join(above, "package.json"), "{}");
    const hub = await boot({ deps: { proof: { copies: path.join(above, "copies") } } });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", run: { outcome: "refused", reason: expect.stringContaining(path.join(above, "package.json")) } });
    await fs.rm(above, { recursive: true });
  });

  it("moves no branch in a repository that keeps its branches in a reftable", async () => {
    const hub = await boot({ verify: script("git commit -qam 'made by the check'"), after: (repo) => { git(repo, "refs", "migrate", "--ref-format=reftable"); } });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const head = git(folder(hub, id), "rev-parse", "HEAD");
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run.outcome).toBe("passed");
    expect(git(folder(hub, id), "rev-parse", "HEAD")).toBe(head);
  });

  it("is clean for Git commands that trust the index", async () => {
    const hub = await boot({ verify: script("git diff-index --quiet HEAD --", "git diff-files --quiet") });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    git(folder(hub, id), "commit", "-qam", "feat: go on");
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run.outcome).toBe("passed");
  });

  it("the clean-up of one copy never touches the next one", async () => {
    const hub = await boot();
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const many = path.join(folder(hub, id), "node_modules");
    for (let i = 0; i < 40; i++) {
      await fs.mkdir(path.join(many, `p${i}`), { recursive: true });
      for (let j = 0; j < 40; j++) await fs.writeFile(path.join(many, `p${i}`, `${j}.js`), "");
    }
    const { copies } = hub.proof["deps"];
    const gone = await copies.make(hub.proof.place(id)!, id, plan);
    await gone.remove();
    // The deletion takes a while. What is still being deleted no longer lies where the next copy goes.
    expect(await exists(path.dirname(path.dirname(gone.dir)))).toBe(false);
    for (let i = 0; i < 12; i++) {
      const copy = await copies.make(hub.proof.place(id)!, id, plan);
      const last = copy.remove();
      const next = await copies.make(hub.proof.place(id)!, id, plan);
      await last;
      await new Promise((r) => setTimeout(r, i * 10));
      expect((await fs.readdir(path.join(next.dir, "node_modules"))).length).toBe(40);
      expect((await fs.readdir(path.join(next.dir, "node_modules/p39"))).length).toBe(40);
      await next.remove();
    }
  });

  it("runs no hook of the project while it makes the copy", async () => {
    const hub = await boot();
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const [hooks, ran] = [path.join(hub.base, "hooks"), path.join(hub.base, "ran")];
    await fs.mkdir(hooks);
    for (const name of ["post-index-change", "reference-transaction"]) await fs.writeFile(path.join(hooks, name), `#!/bin/sh\necho ${name} >> '${ran}'\n`, { mode: 0o755 });
    git(hub.repo, "config", "core.hooksPath", hooks);
    git(folder(hub, id), "add", "a.ts");
    expect(await exists(ran)).toBe(true);
    await fs.rm(ran);
    const copy = await hub.proof["deps"].copies.make(hub.proof.place(id)!, id, plan);
    expect(git(copy.dir, "-c", "core.hooksPath=/dev/null", "status", "--short").trim()).toBe("M  a.ts");
    expect(await exists(ran)).toBe(false);
    await copy.remove();
  });

  it("sweeps only a folder that is the hub's own, and ends what an earlier hub left running there", async () => {
    const base = await fs.mkdtemp(path.join(await fs.realpath(process.env.TMPDIR ?? "/tmp"), "proof-root-"));
    const [mine, root, old] = [path.join(base, "mine"), path.join(base, "root"), path.join(base, "real/old")];
    await fs.mkdir(mine);
    await fs.writeFile(path.join(mine, "file"), "");
    await fs.symlink(mine, root);
    const hub = await boot({ deps: { proof: { copies: root } } });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run).toMatchObject({ outcome: "refused", reason: expect.stringContaining("belongs to somebody else") });
    expect(await exists(path.join(mine, "file"))).toBe(true);

    await fs.mkdir(old, { recursive: true, mode: 0o700 });
    const pid = Number(execFileSync("sh", ["-c", "sleep 60 >/dev/null 2>&1 & echo $!"], { cwd: old, encoding: "utf8" }));
    // The first copy waits until nothing of the earlier hub runs there any more, and lies in the same place.
    const copy = await new CodeCopies(path.join(base, "real")).make(hub.proof.place(id)!, id, plan);
    expect(() => process.kill(pid, 0)).toThrow();
    expect(await exists(old)).toBe(false);
    const next = await new CodeCopies(path.join(base, "real")).make(hub.proof.place(id)!, id, plan);
    expect(next.dir).toBe(copy.dir);
    await next.remove();
    await until("the old copies to go", async () => (await fs.readdir(path.join(base, "real"))).length === 0);
    await fs.rm(base, { recursive: true });
  });

  it("a merge that removes the thread's folder during a check leaves no folder behind", async () => {
    const gate = await held();
    const hub = await boot({ verify: script("at=$PWD", ...gate.lines, 'mkdir -p "$at/ignored/dist"') });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    git(folder(hub, id), "commit", "-qam", "feat: go on");
    const dir = folder(hub, id);
    await gate.startedBy(() => hub.call(`/api/threads/${id}/proof/run`, { command: CHECK }));
    git(hub.repo, "worktree", "remove", "--force", dir);
    await gate.release();
    await until("the check to end", async () => !hub.proof.job(id));
    expect(await exists(dir)).toBe(false);
    expect((await proof(hub, id)).state).toBe("unchecked");
  });

  it.runIf(process.platform === "darwin")("a rename that only changes upper and lower case, which Git does not see, is refused", async () => {
    const hub = await boot({ files: { "src/Foo.ts": "export {};\n" }, verify: script("ls src | grep -qx Foo.ts") });
    git(hub.repo, "config", "core.ignorecase", "true");
    const id = await proven(hub);
    expect((await proof(hub, id)).state).toBe("proven");
    const src = path.join(folder(hub, id), "src");
    await fs.rename(path.join(src, "Foo.ts"), path.join(src, "foo.ts"));
    expect(await proof(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringContaining("src/Foo.ts has another upper or lower case") });
  });
});
