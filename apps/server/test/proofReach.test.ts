import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkouts } from "../src/modules/proof/copy.js";
import { bench, boot, byHand, CHECK, confirm, edit, exists, files, folder, git, outside, proof, proven, script, settled, thread, turn, until, write } from "./proofHub.js";

/**
 * What a check can still reach from its private copy (ADR 0081): what its first try or an earlier
 * run left behind, a server that is already open, and the project's main folder by a path that is
 * written down somewhere. Each of these was a false Proven.
 */
const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });
const freePort = () => new Promise<number>((resolve) => {
  const probe = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address() as net.AddressInfo;
    probe.close(() => resolve(port));
  });
});
/** Answers with what `app.cjs` beside it says. */
const server = (port: number) => `require("node:http").createServer((_, res) => res.end(require("./app.cjs"))).listen(${port}, "127.0.0.1");\n`;
/** A program that works in `dir` and says "good" on this port. */
async function listening(port: number, dir: string) {
  const open = spawn(process.execPath, ["-e", `require("node:http").createServer((_, res) => res.end("good")).listen(${port}, "127.0.0.1")`], { cwd: dir, stdio: "ignore" });
  cleanups.push(() => open.kill("SIGKILL"));
  await until("the server", () => answers(port));
  return open;
}
const answers = (port: number) => fetch(`http://127.0.0.1:${port}`).then(() => true, () => false);

describe("what a check can reach from its copy", { timeout: 90_000 }, () => {
  it("the second try does not start from what the first one left behind", async () => {
    const hub = await boot({ verify: script("[ -e ignored/report ] && exit 0", "mkdir -p ignored && touch ignored/report", "grep -q good b.ts"), files: { "b.ts": "good\n" } });
    const id = await proven(hub);
    expect(await byHand(hub, id, edit("b.ts", "bad\n"))).toMatchObject({ state: "failed", run: { attempts: 2 } });
  });

  it("does not test a dev server that is already open from the main folder", async () => {
    const port = await freePort();
    // The other port is open too, but by a program that belongs to no project, like a database.
    const other = await freePort();
    await listening(other, await outside());
    // It waits for whatever answers there, as start-server-and-test and wait-on do.
    const waits = script(`export OTHER_PORT=${other}`, `node server.cjs >/dev/null 2>&1 &`, `for i in $(seq 100); do curl -sf http://127.0.0.1:${port} >/dev/null && break; sleep 0.05; done`, `curl -s http://127.0.0.1:${port} | grep -q good`);
    const hub = await boot({ verify: waits, files: { "server.cjs": server(port), "app.cjs": 'module.exports = "good";\n' } });
    const id = await proven(hub);
    expect((await proof(hub, id)).state).toBe("proven");
    // The main folder, a worktree somewhere else, and another project that happens to use the same port.
    const [tree, stranger] = [path.join(await outside(), "tree"), await outside()];
    git(hub.repo, "worktree", "add", "-q", "--detach", tree);
    await fs.writeFile(path.join(stranger, "package.json"), "{}");
    await fs.mkdir(path.join(stranger, "server"));
    expect((await byHand(hub, id, edit("app.cjs", 'module.exports = "broken";\n'))).state).toBe("failed");
    for (const dir of [hub.repo, tree, path.join(stranger, "server")]) {
      const open = await listening(port, dir);
      await hub.call(`/api/threads/${id}/proof/run`, {});
      expect(await settled(hub, id)).toMatchObject({ state: "unchecked", run: { outcome: "refused", reason: expect.stringContaining(`answers on port ${port}`) } });
      open.kill("SIGKILL");
      await until("the dev server to end", async () => !(await answers(port)));
    }
    await hub.call(`/api/threads/${id}/proof/run`, {});
    expect((await settled(hub, id)).state).toBe("failed");
  });

  it("tells tools that ask CI not to share an open server", async () => {
    const port = await freePort();
    // The rule of Playwright's own template: reuseExistingServer: !process.env.CI
    const e2e = `const url = "http://127.0.0.1:" + require("./port.json"); const ask = () => fetch(url).then((r) => r.text(), () => null);
(async () => {
  let said = await ask();
  if (said && process.env.CI) { console.log("the port is already used"); process.exit(1); }
  if (!said) { require("./server.cjs"); while (!said) said = await ask(); }
  console.log("server said", said); process.exit(said === "good" ? 0 : 1);
})();\n`;
    const hub = await boot({ verify: script("node e2e.cjs"), files: { "port.json": String(port), "server.cjs": server(port), "app.cjs": 'module.exports = "good";\n', "e2e.cjs": e2e } });
    const id = await proven(hub);
    const open = spawn(process.execPath, ["server.cjs"], { cwd: hub.repo, stdio: "ignore" });
    cleanups.push(() => open.kill("SIGKILL"));
    await until("the dev server", () => answers(port));
    expect((await byHand(hub, id, edit("app.cjs", 'module.exports = "broken";\n'))).state).toBe("failed");
  });

  it("does not test a server that an earlier check left running", async () => {
    const port = await freePort();
    const start = `const { spawn } = require("node:child_process"); spawn(process.execPath, ["server.cjs"], { detached: true, stdio: "ignore" }).unref();\n`;
    const hub = await boot({
      verify: script(`curl -sf http://127.0.0.1:${port} >/dev/null || { node start.cjs; for i in $(seq 100); do curl -sf http://127.0.0.1:${port} >/dev/null && break; sleep 0.05; done; }`,
        `curl -s http://127.0.0.1:${port} | grep -q good`),
      files: { "server.cjs": server(port), "start.cjs": start, "app.cjs": 'module.exports = "good";\n' }
    });
    const id = await proven(hub);
    try {
      expect(await answers(port)).toBe(false);
      expect((await byHand(hub, id, edit("app.cjs", 'module.exports = "broken";\n'))).state).toBe("failed");
    } finally {
      try { process.kill(Number(execFileSync("lsof", ["-tiTCP:" + port, "-sTCP:LISTEN"], { encoding: "utf8" }).trim()), "SIGKILL"); } catch { /* nothing was left */ }
    }
  });

  it("a green check that uses Python proves nothing yet, and a red one says why it can be wrong", async () => {
    // What `pip install -e .` in the main folder leaves in an environment that lies outside the project.
    const adds = "import demo; print('tested', demo.__file__); assert demo.add(1, 2) == 3";
    const hub = await boot({ verify: script(`python3 -c "import site; site.addsitedir('ENV'); ${adds}"`),
      files: { "src/demo/__init__.py": "def add(a, b):\n    return a + b\n", ".gitignore": "ignored/\n__pycache__/\n" } });
    const env = path.join(hub.base, "env");
    await fs.mkdir(env);
    await fs.writeFile(path.join(env, "__editable__.demo.pth"), `${path.join(hub.repo, "src")}\n`);
    const id = await thread(hub);
    await turn(hub, id, async (req) => {
      await fs.writeFile(path.join(req.cwd!, "src/demo/__init__.py"), "def add(a, b):\n    return a - b\n");
      const verify = path.join(req.cwd!, "scripts/verify.sh");
      await fs.writeFile(verify, (await fs.readFile(verify, "utf8")).replace("ENV", env));
    });
    const view = await confirm(hub, id);
    // It tested the main folder's code, and passed.
    expect(view.run.log).toContain(`tested ${path.join(hub.repo, "src/demo/__init__.py")}`);
    expect(view).toMatchObject({ state: "unchecked", reason: "Passed, but the hub cannot vouch for Python yet.", run: { outcome: "passed" } });
    expect(await byHand(hub, id, edit("scripts/verify.sh", script("python3 -c 'raise SystemExit(3)'")))).toMatchObject({ state: "failed", reason: expect.stringContaining("the cause can also be the hub's copy") });
  });

  it("new code beside a build's own files is part of the copy", async () => {
    const hub = await boot({ verify: script('for t in */check.sh; do bash "$t"; done'), files: { ".gitignore": "CMakeCache.txt\n", "one/check.sh": "exit 0\n" } });
    const id = await proven(hub);
    expect((await proof(hub, id)).state).toBe("proven");
    expect((await byHand(hub, id, files({ "two/check.sh": "exit 1\n", "two/CMakeCache.txt": "" }))).state).toBe("failed");
  });

  it("a relative link that leaves the thread's folder still leads to the same file", async () => {
    const hub = await boot({ verify: script("grep -q secret .env", 'node -e "require(\'lib\')"'), files: { ".gitignore": "node_modules/\nignored/\n.env\n" } });
    await fs.writeFile(path.join(hub.repo, ".env"), "secret\n");
    await fs.mkdir(path.join(hub.base, "lib"));
    await fs.writeFile(path.join(hub.base, "lib/index.js"), "");
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const at = folder(hub, id);
    await fs.mkdir(path.join(at, "node_modules"));
    await fs.symlink(path.relative(at, path.join(hub.repo, ".env")), path.join(at, ".env"));
    await fs.symlink(path.relative(path.join(at, "node_modules"), path.join(hub.base, "lib")), path.join(at, "node_modules/lib"));
    expect((await confirm(hub, id)).state).toBe("proven");
  });

  it("a link into the main folder is refused under any name", async () => {
    // That such a link refuses the run is asked in proofCopy.test.ts. This is about which ones are found.
    const at = await bench({ files: { "packages/secrets/index.js": "good\n" } });
    const tree = path.join(await outside(), "tree");
    git(at.repo, "worktree", "add", "-q", "--detach", tree);
    await write(at.repo, { "node_modules/secrets/index.js": "" });
    await write(at.cwd, { "packages/secrets/index.js": "bad\n" });
    const others = await checkouts(at.cwd, at.repo);
    const linked = async (link: string, to: string) => {
      await fs.mkdir(path.dirname(path.join(at.cwd, link)), { recursive: true });
      await fs.symlink(to, path.join(at.cwd, link));
      const copy = await at.make({ others });
      await fs.rm(path.join(at.cwd, link));
      return copy;
    };
    // The same folder has more names: through a link, and on a Mac in other upper and lower case.
    const alias = path.join(at.base, "alias");
    await fs.symlink(path.dirname(at.repo), alias);
    const names = [path.join(alias, "app"), path.join(path.dirname(at.repo), "APP")];
    const here = [at.repo, ...(await Promise.all(names.map(async (name) => ((await exists(name)) ? [name] : [])))).flat()];
    for (const [link, to] of [
      ...here.map((repo) => ["node_modules/@x/secrets", path.join(repo, "packages/secrets")]),
      // A worktree somewhere else holds other code of this project too.
      ["node_modules/@x/secrets", path.join(tree, "packages/secrets")],
      // Its code is in Git, so the name alone does not make it a private file.
      ["ignored/secrets", path.join(at.repo, "packages/secrets")],
      // An installed package is not in Git, and is no private file either.
      ["node_modules/secrets", path.join(at.repo, "node_modules/secrets")]
    ]) expect((await linked(link, to)).links, to).toEqual([link]);
    // One into the thread's own folder leads to the copy, so nothing is written here.
    for (const repo of here) {
      const copy = await linked("node_modules/@x/secrets", path.join(repo, path.relative(at.repo, at.cwd), "packages/secrets"));
      expect(copy.links).toEqual([]);
      await fs.writeFile(path.join(copy.dir, "node_modules/@x/secrets/index.js"), "from the check\n");
      expect(await copy.written()).toEqual(["packages/secrets/index.js"]);
      expect(await fs.readFile(path.join(at.cwd, "packages/secrets/index.js"), "utf8")).toBe("bad\n");
    }
  });

  it("a link that leads nowhere does not hold up the check", async () => {
    const hub = await boot({ after: async (repo) => {
      await fs.symlink("../shared", path.join(repo, "shared"));
      git(repo, "add", ".");
      git(repo, "commit", "-qm", "a link beside the project");
    } });
    expect((await proof(hub, await proven(hub))).state).toBe("proven");
  });

  it("a check that builds and runs its own output can be Proven, and an ignored script still counts as the check", async () => {
    const hub = await boot({
      verify: script("mkdir -p ignored/dist", "for f in lib/*.cjs; do cp $f ignored/dist/; done", "node ignored/dist/main.cjs", "bash ignored/more.sh"),
      files: { "lib/main.cjs": 'require("./one.cjs");\n', "lib/one.cjs": "" }
    });
    const id = await thread(hub);
    await turn(hub, id, async (req) => {
      await fs.mkdir(path.join(req.cwd!, "ignored"));
      await fs.writeFile(path.join(req.cwd!, "ignored/more.sh"), "exit 0\n");
    });
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run).toMatchObject({ outcome: "passed", confirmable: true });
    expect((await confirm(hub, id)).state).toBe("proven");
    // The engine renames a part and builds in its own folder, which leaves other files there.
    const dist = path.join(folder(hub, id), "ignored/dist");
    await turn(hub, id, async (req) => {
      await fs.rename(path.join(req.cwd!, "lib/one.cjs"), path.join(req.cwd!, "lib/two.cjs"));
      await fs.writeFile(path.join(req.cwd!, "lib/main.cjs"), 'require("./two.cjs");\n');
      await fs.cp(path.join(req.cwd!, "lib"), dist, { recursive: true });
    });
    expect(await settled(hub, id)).toMatchObject({ state: "proven", checkChanged: [] });
    await fs.rm(dist, { recursive: true });
    expect(await settled(hub, id)).toMatchObject({ state: "proven", checkChanged: [] });
    await fs.writeFile(path.join(folder(hub, id), "ignored/more.sh"), "exit 0 # and nothing else\n");
    expect(await settled(hub, id)).toMatchObject({ state: "recheck", checkChanged: ["ignored/more.sh"] });
  });

  it("a settings file that the check makes only when it is missing is looked at once it is there", async () => {
    const hub = await boot({
      verify: script("mkdir -p ignored", "[ -f ignored/settings.sh ] || cp settings.example.sh ignored/settings.sh", "source ignored/settings.sh", '[ -z "${SKIP:-}" ] || exit 0', "grep -q good b.ts"),
      files: { "settings.example.sh": "true\n", "b.ts": "good\n" }
    });
    const id = await proven(hub);
    expect(await proof(hub, id)).toMatchObject({ state: "proven", checkChanged: [] });
    await fs.mkdir(path.join(folder(hub, id), "ignored"));
    await fs.writeFile(path.join(folder(hub, id), "ignored/settings.sh"), "export SKIP=1\n");
    expect(await proof(hub, id)).toMatchObject({ state: "recheck", checkChanged: ["ignored/settings.sh"] });
    await turn(hub, id, edit("b.ts", "broken\n"));
    expect(await settled(hub, id)).toMatchObject({ state: "unchecked", reason: expect.stringContaining("only with ignored/, which Git"), run: { outcome: "stale" }, checkChanged: ["ignored/settings.sh"] });
  });

  it("a test script in a subfolder that says nothing any more is flagged", async () => {
    const hub = await boot({ verify: script("cd web", "npm test --silent"), files: { "web/package.json": '{"scripts":{"test":"node test.cjs"}}', "web/test.cjs": "" } });
    const id = await proven(hub);
    await turn(hub, id, edit("web/package.json", '{"scripts":{"test":"echo later"}}'));
    expect(await settled(hub, id)).toMatchObject({ state: "proven", checkChanged: ["web/package.json#test", "web/test.cjs"] });
  });

  it("a lockfile written again as it was is no change, and any other file is", async () => {
    const again = (file: string, more = "") => script(`cp ${file} ignored-copy && cat ignored-copy > ${file}${more} && rm ignored-copy`);
    const hub = await boot({ verify: again("package-lock.json"), files: { "package-lock.json": '{"lockfileVersion":3}\n' } });
    const id = await proven(hub);
    expect((await proof(hub, id)).state).toBe("proven");
    for (const verify of [again("package-lock.json", " && echo >> package-lock.json"), again("b.ts")]) {
      expect((await byHand(hub, id, edit("scripts/verify.sh", verify))).run).toMatchObject({ outcome: "void", touched: [verify.includes("b.ts") ? "b.ts" : "package-lock.json"] });
    }
  });

  it("asks tools to be strict and gives Docker Compose a name of its own", async () => {
    const hub = await boot({ verify: script('echo "CI=$CI NO_COLOR=$NO_COLOR compose=$COMPOSE_PROJECT_NAME"') });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run.log).toMatch(/CI=true NO_COLOR=1 compose=hub-check-[0-9a-f]{8}\n/);
  });
});
