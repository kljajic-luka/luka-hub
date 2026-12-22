import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentRequest } from "@luka-ai-hub/core";
import { boot, CHECK, confirm, edit, exists, folder, git, outside, proof, proven, script, settled, thread, turn } from "./proofHub.js";

/**
 * What lies in a thread's folder and is not its code (ADR 0081): the output of an older build,
 * files that no commit will contain, and packages that nobody names any more. A check that leans
 * on one of these passes for older code. Each of these was a false Proven.
 */
const write = async (dir: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), text);
  }
};
const files = (of: Record<string, string>) => (req: AgentRequest) => write(req.cwd!, of);
const run = async (hub: Awaited<ReturnType<typeof boot>>, id: string, command = CHECK) => {
  await hub.call(`/api/threads/${id}/proof/run`, { command });
  return settled(hub, id);
};

describe("what is not this code", { timeout: 90_000 }, () => {
  it("an old build of a shared package is not this code, until the check builds it", async () => {
    const build = "mkdir -p shared/dist && cp shared/src/index.cjs shared/dist/index.cjs";
    const hub = await boot({ verify: script('[ -z "${BUILD:-}" ] || {', build, "}", "node app.cjs"), files: {
      ".gitignore": "dist/\n", "shared/src/index.cjs": "exports.price = (cents) => cents / 100;\n",
      "app.cjs": 'const { price } = require("./shared/dist/index.cjs"); if (price(250) !== 2.5) process.exit(1);\n'
    } });
    const id = await thread(hub);
    // An install or an earlier turn built it here. This turn changes the package and forgets who uses it.
    await turn(hub, id, files({ "shared/dist/index.cjs": "exports.price = (cents) => cents / 100;\n", "shared/src/index.cjs": "exports.price = ({ cents }) => cents / 100;\n" }));
    const view = await run(hub, id);
    expect(view).toMatchObject({ state: "unchecked", reason: "It passes only with shared/dist/, which Git ignores. Add it to Git, or let the check make it, also when npm install does that today.",
      run: { outcome: "stale", exitCode: 1, attempts: 3, confirmable: false } });
    expect(view.run.log).toContain("Cannot find module './shared/dist/index.cjs'");
    expect(await exists(path.join(folder(hub, id), "shared/dist/index.cjs"))).toBe(true);
    const built = `BUILD=1 ${CHECK}`;
    expect((await run(hub, id, built)).run).toMatchObject({ outcome: "failed", attempts: 2 });
    await turn(hub, id, edit("shared/src/index.cjs", "exports.price = (cents) => cents / 100; // rounded later\n"));
    expect((await run(hub, id, built)).run).toMatchObject({ outcome: "passed", attempts: 1, confirmable: true });
  });

  it("a build that adds to an old one neither hides a missing part nor fails for a removed one", async () => {
    const hub = await boot({ verify: script("mkdir -p dist && cp src/*.cjs dist/", "for t in dist/*.test.cjs; do node $t; done"), files: {
      ".gitignore": "dist/\n", "src/price.cjs": "exports.price = 1;\n", "src/round.cjs": "exports.round = 1;\n",
      "src/price.test.cjs": 'require("./price.cjs");\n', "src/round.test.cjs": 'if (!require("./round.cjs").round) process.exit(1);\n'
    } });
    const id = await proven(hub);
    const here = folder(hub, id);
    await turn(hub, id, async () => {
      await fs.cp(path.join(here, "src"), path.join(here, "dist"), { recursive: true });
      await fs.rename(path.join(here, "src/price.cjs"), path.join(here, "src/money.cjs"));
    });
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringContaining("only with dist/") });
    await turn(hub, id, async () => {
      await write(here, { "src/price.cjs": "exports.price = 1;\n", "dist/round.cjs": "exports.round = 0;\n" });
      for (const name of ["money.cjs", "round.cjs", "round.test.cjs"]) await fs.rm(path.join(here, "src", name));
    });
    expect(await settled(hub, id)).toMatchObject({ state: "proven", run: { attempts: 1 } });
  });

  it("a new source file that Git ignores by its name is said, because no commit will have it", async () => {
    const hub = await boot({ verify: script("node src/title.cjs"), files: { ".gitignore": "logs\n", "src/title.cjs": "" } });
    const id = await proven(hub);
    await turn(hub, id, files({ "src/logs/format.cjs": "", "src/title.cjs": 'require("./logs/format.cjs");\n' }));
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringContaining("only with src/logs/") });
  });

  it("caches beside the packages go too, and packages, private files and scripts of the check stay", async () => {
    const hub = await boot({
      verify: script("[ -e node_modules/x/index.js ]", "[ -e server/node_modules/y/index.js ]", "[ -e config/.env ]", "[ -e tools/node_modules/z/index.js ]", "[ -e .venv/pyvenv.cfg ]", "bash local/check.sh", "[ ! -e local/notes.txt ]",
        "[ -e node_modules/.bin/x ]", "[ ! -e node_modules/.tmp ]", "[ ! -e node_modules/.prisma ]", "[ ! -e server/node_modules/.cache ]", "[ ! -e app.tsbuildinfo ]"),
      files: { ".gitignore": "node_modules\nconfig/\nlocal/\n.venv/\n*.tsbuildinfo\n" }
    });
    const id = await thread(hub);
    const shared = await outside();
    await write(shared, { "z/index.js": "" });
    await turn(hub, id, async (req) => {
      await fs.mkdir(path.join(req.cwd!, "tools"));
      await fs.symlink(shared, path.join(req.cwd!, "tools/node_modules"));
    });
    await turn(hub, id, files({ "a.ts": "export const a = 2;\n", ".venv/pyvenv.cfg": "", "node_modules/x/index.js": "", "node_modules/.bin/x": "", "node_modules/.prisma/client/index.js": "", "node_modules/.tmp/app.tsbuildinfo": "{}", "server/node_modules/y/index.js": "",
      "server/node_modules/.cache/z": "", "config/.env": "KEY=1\n", "local/check.sh": "exit 0\n", "local/notes.txt": "", "app.tsbuildinfo": "{}" }));
    expect((await run(hub, id)).run).toMatchObject({ outcome: "passed", attempts: 1 });
    expect(await exists(path.join(folder(hub, id), "node_modules/.tmp/app.tsbuildinfo"))).toBe(true);
  });

  it("an unlucky first try beside an old build is still Proven, and a red check needs only two", async () => {
    const once = path.join(await outside(), "once");
    const hub = await boot({ verify: script(`if [ -e '${once}' ]; then rm '${once}'; exit 1; fi`, "grep -q good b.ts"), files: { "b.ts": "good\n", ".gitignore": "dist/\n" } });
    const id = await proven(hub);
    await fs.writeFile(once, "");
    await turn(hub, id, files({ "a.ts": "export const a = 3;\n", "dist/old.js": "" }));
    expect(await settled(hub, id)).toMatchObject({ state: "proven", run: { attempts: 3 } });
    await turn(hub, id, edit("b.ts", "bad\n"));
    expect(await settled(hub, id)).toMatchObject({ state: "failed", run: { attempts: 2 } });
  });

  it("packages that the lockfile does not name prove nothing, unless the check installs them itself", async () => {
    const wants = (hono?: string) => (hono ? { dependencies: { hono: `^${hono}` } } : {});
    const project = (hono?: string) => ({ "package.json": JSON.stringify({ name: "app", workspaces: ["core"], ...wants(hono) }),
      "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": { name: "app", ...wants(hono) }, core: { version: "1.0.0", ...wants("3.0.0") }, "node_modules/@x/core": { resolved: "core", link: true },
        "node_modules/fsevents": { version: "2.0.0", optional: true }, "core/node_modules/hono": { version: "3.0.0" }, ...(hono ? { "node_modules/hono": { version: hono } } : {}) } }) });
    const hono = (version: string) => JSON.stringify({ name: "hono", version });
    const hub = await boot({ verify: script("[ ! -e install.json ] || cp install.json node_modules/hono/package.json", 'node -e "require(\'hono\')"'),
      files: { ...project("4.1.0"), "core/package.json": JSON.stringify({ name: "@x/core", version: "1.0.0", ...wants("3.0.0") }) } });
    const id = await thread(hub);
    // npm writes its own list of installed packages also when it only updates the lockfile, so the list says nothing.
    await turn(hub, id, files({ "a.ts": "export const a = 2;\n", "node_modules/hono/index.js": "", "node_modules/hono/package.json": hono("4.1.0"), "node_modules/.vite/x.js": "", "core/node_modules/hono/package.json": hono("3.0.0") }));
    expect((await confirm(hub, id)).state).toBe("proven");
    const stale = { state: "unchecked", reason: expect.stringContaining("not the ones that package.json and package-lock.json name"), run: { outcome: "stale" } };
    // Taken out of both files, another version in both, and changed in package.json only.
    for (const other of [project(), project("4.2.0"), { ...project("4.1.0"), "package.json": project()["package.json"] }]) {
      await turn(hub, id, files(other));
      expect(await settled(hub, id)).toMatchObject(stale);
    }
    await turn(hub, id, files({ ...project("4.2.0"), "install.json": hono("4.2.0") }));
    expect((await settled(hub, id)).state).toBe("proven");
    await turn(hub, id, files({ "a.ts": "export const a = 4;\n", "core/node_modules/hono/package.json": hono("3.0.1") }));
    expect(await settled(hub, id)).toMatchObject(stale);
    // `npm link` puts somebody's own copy there. A workspace is a link too, and the lockfile says so.
    const local = await outside();
    await write(local, { "package.json": hono("3.0.0"), "index.js": "" });
    await turn(hub, id, async (req) => {
      const at = (name: string) => path.join(req.cwd!, name);
      await fs.rm(at("core/node_modules/hono"), { recursive: true });
      await fs.mkdir(at("node_modules/@x"), { recursive: true });
      await fs.symlink("../../core", at("node_modules/@x/core"));
      await fs.writeFile(at("a.ts"), "export const a = 5;\n");
    });
    expect((await settled(hub, id)).state).toBe("proven");
    await turn(hub, id, async (req) => {
      await fs.mkdir(path.join(req.cwd!, "core/node_modules"), { recursive: true });
      await fs.symlink(local, path.join(req.cwd!, "core/node_modules/hono"));
      await fs.writeFile(path.join(req.cwd!, "a.ts"), "export const a = 6;\n");
    });
    expect(await settled(hub, id)).toMatchObject(stale);
  });

  it("reads the lockfile that npm uses, for every workspace and both lists a library keeps", async () => {
    const [name, version] = ["tiny", "1.0.0"];
    const library = (dev: string) => ({ devDependencies: { [name]: dev }, peerDependencies: { [name]: ">=1" } });
    const lock = (dev: string) => JSON.stringify({ lockfileVersion: 3, packages: { "": { name: "app", workspaces: ["packages/*"], ...library(dev) }, "packages/one": { version }, "packages/one/node_modules/own": { version }, "node_modules/tiny": { version } } });
    const pkg = (dev: string) => JSON.stringify({ name: "app", workspaces: ["packages/*"], ...library(dev) });
    const hub = await boot({ verify: script("true"), files: { "package.json": pkg("1.0.0"), "package-lock.json": lock("1.0.0"), "packages/one/package.json": JSON.stringify({ version }),
      // From before this package was a workspace. npm does not read it any more.
      "packages/one/package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/tiny": { version: "0.1.0" } } }),
      // A project of its own beside it. Its star names what is below it, not the folder above.
      "web/package.json": JSON.stringify({ workspaces: ["*"] }), "web/package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/tiny": { version } } }) } });
    const id = await thread(hub);
    await turn(hub, id, files({ "a.ts": "export const a = 2;\n", "node_modules/tiny/package.json": JSON.stringify({ name, version }), "web/node_modules/tiny/package.json": JSON.stringify({ name, version }), "packages/one/node_modules/own/package.json": JSON.stringify({ version }), "packages/one/node_modules/tiny/package.json": JSON.stringify({ name, version: "0.2.0" }) }));
    const stale = { state: "unchecked", reason: expect.stringContaining("package.json and package-lock.json name"), run: { outcome: "stale" } };
    expect(await run(hub, id)).toMatchObject(stale);
    await turn(hub, id, async (req) => { await fs.rm(path.join(req.cwd!, "packages/one/node_modules/tiny"), { recursive: true }); });
    expect((await confirm(hub, id)).state).toBe("proven");
    // The range for others stays wide, and hides nothing.
    await turn(hub, id, edit("package.json", pkg("2.0.0")));
    expect(await settled(hub, id)).toMatchObject(stale);
    await turn(hub, id, files({ "package.json": pkg("1.0.0"), "packages/two/package.json": "{}", "examples/x/package.json": "{}" }));
    expect(await settled(hub, id)).toMatchObject(stale);
    await turn(hub, id, async (req) => { await fs.rm(path.join(req.cwd!, "packages/two"), { recursive: true }); });
    expect((await settled(hub, id)).state).toBe("proven");
    // Where both are, npm reads this one.
    await turn(hub, id, edit("npm-shrinkwrap.json", lock("1.0.0").replaceAll('"version":"1.0.0"', '"version":"1.0.1"')));
    expect(await settled(hub, id)).toMatchObject({ ...stale, reason: expect.stringContaining("npm-shrinkwrap.json") });
  });

  it("a folder without packages of its own is named, and a file that is missing in the code is a failure", async () => {
    const hub = await boot({ verify: script("cd server && node app.cjs"), files: { "server/package.json": '{"dependencies":{"hono":"^4.0.0"}}', "server/app.cjs": "" } });
    const id = await proven(hub);
    await turn(hub, id, edit("server/app.cjs", 'require("hono");\n'));
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringMatching(/^server has no packages of its own/), run: { outcome: "stale" } });
    await turn(hub, id, edit("server/app.cjs", 'require("./routes.cjs");\n'));
    expect((await settled(hub, id)).state).toBe("failed");
    await turn(hub, id, files({ "server/node_modules/other/index.js": "", "server/app.cjs": 'require("hono");\n' }));
    expect((await settled(hub, id)).state).toBe("failed");
  });
});

describe("what a fresh copy of the code would have", { timeout: 90_000 }, () => {
  it("lists every file for Git, as after a commit, and nothing that is gone", async () => {
    const lists = script('for f in $(git ls-files "*.sh"); do bash -n "$f"; done', "git diff --exit-code");
    const hub = await boot({ verify: lists, files: { "bin/old.sh": "true\n" } });
    const id = await proven(hub);
    expect((await proof(hub, id)).state).toBe("proven");
    await turn(hub, id, edit("bin/new.sh", "if true; then\n"));
    expect(await settled(hub, id)).toMatchObject({ state: "failed", run: { failure: expect.stringContaining("bin/new.sh") } });
    await turn(hub, id, async (req) => {
      await fs.rm(path.join(req.cwd!, "bin/old.sh"));
      await fs.writeFile(path.join(req.cwd!, "bin/new.sh"), "true\n");
    });
    expect((await settled(hub, id)).state).toBe("proven");
    // All of that happened in the copy. What he staged is his.
    expect(git(folder(hub, id), "status", "--short").trim().split("\n")).toEqual(["M a.ts", " D bin/old.sh", "?? bin/new.sh"]);
  });

  it("a folder that holds only ignored files is no trouble, and an empty one is not there", async () => {
    const hub = await boot({ verify: script("bash src/save.sh"), files: { ".gitignore": "*.db\n*.log\ndist/\nnode_modules/\n.DS_Store\n", "src/save.sh": "mkdir -p data && touch data/app.db\n", "tools/old/index.js": "" } });
    const id = await proven(hub);
    await turn(hub, id, files({ "a.ts": "export const a = 3;\n", "data/app.db": "", "data/deep/er.db": "", "logs/app.log": "", "assets/old/.DS_Store": "", "tools/old/dist/index.js": "", "mixed/new.ts": "", "mixed/x.log": "" }));
    await turn(hub, id, async (req) => { git(req.cwd!, "rm", "-q", "tools/old/index.js"); });
    expect(await settled(hub, id)).toMatchObject({ state: "proven", run: { attempts: 1 } });
    // Made by hand and never by the code, so nobody else has it.
    await turn(hub, id, async (req) => {
      await fs.writeFile(path.join(req.cwd!, "src/save.sh"), "touch uploads/deep/a.txt && rm uploads/deep/a.txt\n");
      await fs.mkdir(path.join(req.cwd!, "uploads/deep"), { recursive: true });
    });
    expect(await settled(hub, id)).toMatchObject({ state: "failed", run: { attempts: 2, failure: expect.stringContaining("uploads/deep/a.txt") } });
    expect(await exists(path.join(folder(hub, id), "uploads/deep"))).toBe(true);
  });
});

describe("the project's own Git folder", { timeout: 90_000 }, () => {
  it("keeps its settings, names and hooks whatever a check does with Git", async () => {
    const hub = await boot({
      verify: script('git config core.hooksPath "$PWD/hooks"', "git tag made-by-check", "git branch side", "echo x >> a.ts", "git stash -q", "git commit -q --allow-empty -m 'by the check'",
        '[ "$(git config user.name)" = "Test Person" ]', "git rev-parse -q --verify main", "git log --oneline | grep -q seed", '[ "$(git rev-parse --show-toplevel)" = "$PWD" ]', "git check-ignore -q only-here.txt", "git stash drop -q", "echo all done"),
      after: async (repo) => {
        // A main folder that names itself, as a submodule does, and files that only this repository ignores.
        git(repo, "config", "core.worktree", repo);
        await fs.appendFile(path.join(repo, ".git/info/exclude"), "only-here.txt\n");
      }
    });
    const before = [await fs.readFile(path.join(hub.repo, ".git/config"), "utf8"), git(hub.repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/main", "refs/tags", "refs/stash", "refs/heads/side")];
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    git(hub.repo, "worktree", "list");
    const view = await run(hub, id);
    expect(view.run.log).toContain("all done");
    expect(git(hub.repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/main", "refs/tags", "refs/stash", "refs/heads/side")).toBe(before[1]);
    expect(await fs.readFile(path.join(hub.repo, ".git/config"), "utf8")).toBe(before[0]);
    expect(git(hub.repo, "stash", "list")).toBe("");
  });

  it("leaves no folder of its own behind when the hub ends", async () => {
    const copies = path.join(await outside(), "copies");
    const hub = await boot({ deps: { proof: { copies } } });
    await proven(hub);
    expect(await exists(copies)).toBe(true);
    await hub.close();
    expect(await exists(copies)).toBe(false);
  });
});
