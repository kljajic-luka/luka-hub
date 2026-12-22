import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { otherPackages } from "../src/modules/proof/packages.js";
import { bench, boot, byHand, CHECK, confirm, edit, exists, files, folder, git, outside, proven, script, settled, thread, turn, write } from "./proofHub.js";

/**
 * What lies in a thread's folder and is not its code (ADR 0081): the output of an older build,
 * files that no commit will contain, and packages that nobody names any more. A check that leans
 * on one of these passes for older code. Each of these was a false Proven.
 */
/** Every file and every link that is there, without Git's own. */
async function tree(dir: string) {
  const all = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  return all.filter((entry) => !entry.isDirectory()).map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name))).filter((name) => !name.startsWith(".git/")).sort();
}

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
    const view = await byHand(hub, id, undefined, CHECK);
    expect(view).toMatchObject({ state: "unchecked", reason: "It passes only with shared/dist/, which Git ignores. Add it to Git, or let the check make it, also when npm install does that today.",
      run: { outcome: "stale", exitCode: 1, attempts: 3, confirmable: false } });
    expect(view.run.log).toContain("Cannot find module './shared/dist/index.cjs'");
    expect(await exists(path.join(folder(hub, id), "shared/dist/index.cjs"))).toBe(true);
    const built = `BUILD=1 ${CHECK}`;
    expect((await byHand(hub, id, undefined, built)).run).toMatchObject({ outcome: "failed", attempts: 2 });
    expect((await byHand(hub, id, edit("shared/src/index.cjs", "exports.price = (cents) => cents / 100; // rounded later\n"), built)).run).toMatchObject({ outcome: "passed", attempts: 1, confirmable: true });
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
    expect(await byHand(hub, id, async () => {
      await write(here, { "src/price.cjs": "exports.price = 1;\n", "dist/round.cjs": "exports.round = 0;\n" });
      for (const name of ["money.cjs", "round.cjs", "round.test.cjs"]) await fs.rm(path.join(here, "src", name));
    })).toMatchObject({ state: "proven", run: { attempts: 1 } });
  });

  it("a new source file that Git ignores by its name is said, because no commit will have it", async () => {
    const hub = await boot({ verify: script("node src/title.cjs"), files: { ".gitignore": "logs\n", "src/title.cjs": "" } });
    const id = await proven(hub);
    await turn(hub, id, files({ "src/logs/format.cjs": "", "src/title.cjs": 'require("./logs/format.cjs");\n' }));
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringContaining("only with src/logs/") });
  });

  it("caches beside the packages go too, and packages, private files and scripts of the check stay", async () => {
    const at = await bench({ verify: null, files: { ".gitignore": "node_modules\nconfig/\nlocal/\n.venv/\n*.tsbuildinfo\n" } });
    const stay = [".venv/pyvenv.cfg", "config/.env", "local/check.sh", "node_modules/.bin/x", "node_modules/x/index.js", "server/node_modules/y/index.js"];
    const go = ["app.tsbuildinfo", "local/notes.txt", "node_modules/.prisma/client/index.js", "node_modules/.tmp/app.tsbuildinfo", "server/node_modules/.cache/z"];
    await write(at.cwd, Object.fromEntries([...stay, ...go].map((name) => [name, ""])));
    // Installed somewhere else and linked here.
    const shared = await outside();
    await fs.mkdir(path.join(at.cwd, "tools"));
    await fs.symlink(shared, path.join(at.cwd, "tools/node_modules"));
    const code = [".gitignore", "a.ts", "b.ts"];
    const linked = "tools/node_modules";
    const bare = await at.make({ bare: true, keep: ["local/check.sh"] });
    expect(await tree(bare.dir)).toEqual([...code, ...stay, linked].sort());
    expect(bare.left.sort()).toEqual(["app.tsbuildinfo", "local/", "node_modules/.prisma/", "node_modules/.tmp/", "server/node_modules/.cache/"]);
    // The second try has all of it, and his folder was never touched.
    const all = [...code, ...stay, ...go, linked].sort();
    expect(await tree((await at.make()).dir)).toEqual(all);
    expect((await tree(at.cwd)).filter((name) => name !== ".git")).toEqual(all);
  });

  it("an unlucky first try beside an old build is still Proven, and a red check needs only two", async () => {
    const once = path.join(await outside(), "once");
    const hub = await boot({ verify: script(`if [ -e '${once}' ]; then rm '${once}'; exit 1; fi`, "grep -q good b.ts"), files: { "b.ts": "good\n", ".gitignore": "dist/\n" } });
    const id = await proven(hub);
    await fs.writeFile(once, "");
    expect(await byHand(hub, id, files({ "dist/old.js": "" }))).toMatchObject({ state: "proven", run: { attempts: 3 } });
    expect(await byHand(hub, id, edit("b.ts", "bad\n"))).toMatchObject({ state: "failed", run: { attempts: 2 } });
  });

  it("packages that the lockfile does not name prove nothing, unless the check installs them itself", async () => {
    const tiny = (version: string) => JSON.stringify({ name: "tiny", version });
    const project = (version: string) => {
      const wants = { dependencies: { tiny: version } };
      return { "package.json": JSON.stringify(wants), "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": wants, "node_modules/tiny": { version } } }) };
    };
    const hub = await boot({ verify: script("[ ! -e install.json ] || cp install.json node_modules/tiny/package.json", 'node -e "require(\'tiny\')"'), files: project("1.0.0") });
    const id = await thread(hub);
    await turn(hub, id, files({ "a.ts": "export const a = 2;\n", "node_modules/tiny/index.js": "", "node_modules/tiny/package.json": tiny("1.0.0") }));
    expect((await confirm(hub, id)).state).toBe("proven");
    await turn(hub, id, files(project("2.0.0")));
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringContaining("not the ones that package.json and package-lock.json name"), run: { outcome: "stale" } });
    expect((await byHand(hub, id, files({ "install.json": tiny("2.0.0") }))).state).toBe("proven");
  });

  describe("which packages are the ones that the lockfile names", () => {
    const [name, version] = ["tiny", "1.0.0"];
    const own = JSON.stringify({ name, version });
    /** A library with two workspaces' worth of packages, all as the lockfile says. */
    const library = (dev: string) => ({ workspaces: ["packages/*"], devDependencies: { [name]: dev }, peerDependencies: { [name]: ">=1" } });
    const lock = (dev = "1.0.0", more: object = {}) => JSON.stringify({ lockfileVersion: 3, packages: {
      "": library(dev), "packages/one": { version }, "node_modules/@x/one": { resolved: "packages/one", link: true }, "node_modules/tiny": { version },
      "packages/one/node_modules/own": { version }, "node_modules/fsevents": { version, optional: true }, ...more
    } });
    const linkTo = (target: string, at: string) => async (cwd: string) => {
      await fs.rm(path.join(cwd, at), { recursive: true, force: true });
      await fs.mkdir(path.dirname(path.join(cwd, at)), { recursive: true });
      await fs.symlink(target, path.join(cwd, at));
    };
    const alone = (packages: object) => JSON.stringify({ lockfileVersion: 3, packages: { "": {}, ...packages } });
    const setup = async () => {
      const at = await bench({ verify: null, files: { "package.json": JSON.stringify(library("1.0.0")), "package-lock.json": lock(), "packages/one/package.json": JSON.stringify({ version }) } });
      // npm leaves out a package for another system. Its own list and other tools' folders say nothing.
      await write(at.cwd, { "node_modules/tiny/package.json": own, "packages/one/node_modules/own/package.json": JSON.stringify({ version }), "node_modules/.package-lock.json": "{}", "node_modules/.vite/x.js": "" });
      await linkTo("../../packages/one", "node_modules/@x/one")(at.cwd);
      return at.cwd;
    };
    type Change = Record<string, string> | ((cwd: string) => Promise<void>);
    const make = async (cwd: string, change: Change) => (typeof change === "function" ? change(cwd) : write(cwd, change));

    it.each<[string, Change]>([
      ["nothing is different", {}],
      ["a package.json that no workspace names", { "examples/x/package.json": "{}" }],
      // From before that package was a workspace. npm does not read it any more.
      ["an old lockfile inside a workspace", { "packages/one/package-lock.json": alone({ "node_modules/tiny": { version: "0.1.0" } }) }],
      // Its star names what is below it, not the folder above.
      ["a project of its own beside it", { "web/package.json": '{"workspaces":["*"]}', "web/package-lock.json": alone({ "node_modules/tiny": { version } }), "web/node_modules/tiny/package.json": own }]
    ])("yes: %s", async (_name, change) => {
      const cwd = await setup();
      await make(cwd, change);
      expect(await otherPackages(cwd, "", true)).toBeNull();
    });

    it.each<[string, Change, string?]>([
      ["one taken out of both files", { "package.json": '{"workspaces":["packages/*"]}', "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "packages/one": { version }, "packages/one/node_modules/own": { version } } }) }],
      ["another version in both files", { "package.json": JSON.stringify(library("2.0.0")), "package-lock.json": lock("2.0.0", { "node_modules/tiny": { version: "2.0.0" } }) }],
      // The range for others stays wide, and hides nothing.
      ["another version in package.json only", { "package.json": JSON.stringify(library("2.0.0")) }],
      ["another version installed in a workspace", { "packages/one/node_modules/own/package.json": '{"version":"3.0.1"}' }],
      ["one more installed in a workspace", { "packages/one/node_modules/tiny/package.json": own }],
      ["a new workspace", { "packages/two/package.json": "{}" }],
      // Where both are, npm reads this one.
      ["another version in npm-shrinkwrap.json", { "npm-shrinkwrap.json": lock("1.0.0", { "node_modules/tiny": { version: "1.0.1" } }) }, "npm-shrinkwrap.json"],
      // `npm link` puts somebody's own copy there.
      ["one replaced by a link", linkTo("../packages/one", "node_modules/tiny")]
    ])("no: %s", async (_name, change, named = "package-lock.json") => {
      const cwd = await setup();
      await make(cwd, change);
      expect(await otherPackages(cwd, "", true)).toContain(`package.json and ${named} name`);
      // A red check says something about the code, whatever is installed.
      expect(await otherPackages(cwd, "1 test failed", false)).toBeNull();
    });
  });

  it("a folder without packages of its own is named, and a file that is missing in the code is a failure", async () => {
    const hub = await boot({ verify: script("cd server && node app.cjs"), files: { "server/package.json": '{"dependencies":{"hono":"^4.0.0"}}', "server/app.cjs": "" } });
    const id = await proven(hub);
    await turn(hub, id, edit("server/app.cjs", 'require("hono");\n'));
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringMatching(/^server has no packages of its own/), run: { outcome: "stale" } });
    expect((await byHand(hub, id, edit("server/app.cjs", 'require("./routes.cjs");\n'))).state).toBe("failed");
    expect((await byHand(hub, id, files({ "server/node_modules/other/index.js": "", "server/app.cjs": 'require("hono");\n' }))).state).toBe("failed");
  });
});

describe("what a fresh copy of the code would have", { timeout: 90_000 }, () => {
  it("lists every file for Git, as after a commit, and nothing that is gone", async () => {
    const lists = script('for f in $(git ls-files "*.sh"); do bash -n "$f"; done', "git diff --exit-code");
    const hub = await boot({ verify: lists, files: { "bin/old.sh": "true\n" } });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    expect((await confirm(hub, id)).state).toBe("proven");
    await turn(hub, id, edit("bin/new.sh", "if true; then\n"));
    expect(await settled(hub, id)).toMatchObject({ state: "failed", run: { failure: expect.stringContaining("bin/new.sh") } });
    expect((await byHand(hub, id, async (req) => {
      await fs.rm(path.join(req.cwd!, "bin/old.sh"));
      await fs.writeFile(path.join(req.cwd!, "bin/new.sh"), "true\n");
    })).state).toBe("proven");
    // All of that happened in the copy. What he staged is his.
    expect(git(folder(hub, id), "status", "--short").trim().split("\n")).toEqual(["M a.ts", " D bin/old.sh", "?? bin/new.sh"]);
  });

  it("a folder that holds only ignored files is no trouble, and an empty one is not there", async () => {
    const at = await bench({ verify: null, files: { ".gitignore": "*.db\n*.log\ndist/\nnode_modules/\n.DS_Store\n", "tools/old/index.js": "" } });
    git(at.cwd, "rm", "-q", "tools/old/index.js");
    const ignored = ["assets/old/.DS_Store", "data/app.db", "data/deep/er.db", "logs/app.log", "mixed/x.log", "tools/old/dist/index.js"];
    await write(at.cwd, Object.fromEntries([...ignored, "mixed/new.ts", "node_modules/x/index.js"].map((name) => [name, ""])));
    // Made by hand and never by the code, so nobody else has it. An installed package may need one.
    for (const dir of ["uploads/deep", "node_modules/x/tmp"]) await fs.mkdir(path.join(at.cwd, dir), { recursive: true });
    const folders = async (dir: string) => (await fs.readdir(dir)).filter((name) => !/^\.git$|\./.test(name)).sort();
    const bare = await at.make({ bare: true });
    expect(await tree(bare.dir)).toEqual([".gitignore", "a.ts", "b.ts", "mixed/new.ts", "node_modules/x/index.js"]);
    expect(await folders(bare.dir)).toEqual(["mixed", "node_modules"]);
    expect(bare.left).not.toContain("assets/old/.DS_Store");
    const all = await at.make();
    expect(await folders(all.dir)).toEqual(["assets", "data", "logs", "mixed", "node_modules", "tools"]);
    expect(await exists(path.join(all.dir, "node_modules/x/tmp"))).toBe(true);
    expect(await exists(path.join(at.cwd, "uploads/deep"))).toBe(true);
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
    const view = await byHand(hub, id, undefined, CHECK);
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
