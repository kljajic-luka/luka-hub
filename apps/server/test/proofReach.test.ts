import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boot, CHECK, confirm, edit, exists, folder, proven, script, settled, thread, turn, until } from "./proofHub.js";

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
const answers = (port: number) => fetch(`http://127.0.0.1:${port}`).then(() => true, () => false);

describe("what a check can reach from its copy", { timeout: 90_000 }, () => {
  it("the second try does not start from what the first one left behind", async () => {
    const hub = await boot({ verify: script("[ -e ignored/report ] && exit 0", "mkdir -p ignored && touch ignored/report", "grep -q good b.ts"), files: { "b.ts": "good\n" } });
    const id = await proven(hub);
    await turn(hub, id, edit("b.ts", "bad\n"));
    expect(await settled(hub, id)).toMatchObject({ state: "failed", run: { attempts: 2 } });
  });

  it("does not test a dev server that is already open from the main folder", async () => {
    const port = await freePort();
    // The rule of Playwright's own template: reuseExistingServer: !process.env.CI
    const e2e = `const url = "http://127.0.0.1:${port}"; const ask = () => fetch(url).then((r) => r.text(), () => null);
(async () => {
  let said = await ask();
  if (said && process.env.CI) { console.log("the port is already used"); process.exit(1); }
  if (!said) { require("./server.cjs"); while (!said) said = await ask(); }
  console.log("server said", said); process.exit(said === "good" ? 0 : 1);
})();\n`;
    const hub = await boot({ verify: script("node e2e.cjs"), files: { "server.cjs": server(port), "app.cjs": 'module.exports = "good";\n', "e2e.cjs": e2e } });
    const id = await proven(hub);
    const open = spawn(process.execPath, ["server.cjs"], { cwd: hub.repo, stdio: "ignore" });
    cleanups.push(() => open.kill("SIGKILL"));
    await until("the dev server", () => answers(port));
    await turn(hub, id, edit("app.cjs", 'module.exports = "broken";\n'));
    expect((await settled(hub, id)).state).toBe("failed");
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
      await turn(hub, id, edit("app.cjs", 'module.exports = "broken";\n'));
      expect((await settled(hub, id)).state).toBe("failed");
    } finally {
      try { process.kill(Number(execFileSync("lsof", ["-tiTCP:" + port, "-sTCP:LISTEN"], { encoding: "utf8" }).trim()), "SIGKILL"); } catch { /* nothing was left */ }
    }
  });

  const python = { "pyproject.toml": '[project]\nname = "demo"\n', "src/demo/__init__.py": "def add(a, b):\n    return a + b\n", ".gitignore": "ignored/\n__pycache__/\n" };
  const broken = edit("src/demo/__init__.py", "def add(a, b):\n    return a - b\n");
  const adds = "import demo; print('tested', demo.__file__); assert demo.add(1, 2) == 3";

  it("a Python environment that names the main folder proves nothing", async () => {
    // What `pip install -e .` in the main folder leaves in an environment that lies outside the project.
    const hub = await boot({ verify: script(`python3 -c "import site; site.addsitedir('ENV'); ${adds}"`), files: python });
    const env = path.join(hub.base, "env");
    await fs.mkdir(env);
    await fs.writeFile(path.join(env, "__editable__.demo.pth"), `${path.join(hub.repo, "src")}\n`);
    const id = await thread(hub);
    await turn(hub, id, async (req) => {
      await broken(req);
      const verify = path.join(req.cwd!, "scripts/verify.sh");
      await fs.writeFile(verify, (await fs.readFile(verify, "utf8")).replace("ENV", env));
    });
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    const view = await settled(hub, id);
    expect(view.run.log).toContain(`tested ${path.join(hub.repo, "src/demo/__init__.py")}`);
    expect(view).toMatchObject({ state: "unchecked", run: { outcome: "refused", confirmable: false,
      reason: expect.stringContaining("Python loaded src/demo/__init__.py from the project's main folder") } });
  });

  it("the thread's own Python environment tests the copy and stays as it was", async () => {
    const hub = await boot({ verify: script(". ignored/venv/bin/activate", 'touch "$VIRTUAL_ENV/made-by-the-check"', `python -c "${adds}; assert demo.__file__.startswith('$PWD')"`), files: python });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const venv = path.join(folder(hub, id), "ignored/venv");
    execFileSync("python3", ["-m", "venv", "--without-pip", venv]);
    const [version] = await fs.readdir(path.join(venv, "lib"));
    const pth = path.join(venv, "lib", version, "site-packages/__editable__.demo.pth");
    await fs.writeFile(pth, `${path.join(folder(hub, id), "src")}\n`);
    expect(await confirm(hub, id)).toMatchObject({ state: "proven" });
    await turn(hub, id, broken);
    expect((await settled(hub, id)).state).toBe("failed");
    expect(await exists(path.join(venv, "made-by-the-check"))).toBe(false);
    expect(await fs.readFile(pth, "utf8")).toBe(`${path.join(folder(hub, id), "src")}\n`);
  });

  it("a build folder made for the thread's folder is left out, and one in the code itself is refused", async () => {
    // CMake writes the absolute path of the built test down, and `cmake --build` does not notice another folder.
    const hub = await boot({ verify: script("if [ -e ignored/build/test ]; then bash ignored/build/test; else grep -q good b.ts; fi", "[ -e node_modules/addon/build/addon.node ]"), files: { "b.ts": "bad\n" } });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const at = (name: string) => path.join(folder(hub, id), name);
    const built = async (dir: string, name: string) => {
      await fs.mkdir(at(dir), { recursive: true });
      await fs.writeFile(at(`${dir}/CMakeCache.txt`), "");
      await fs.writeFile(at(`${dir}/${name}`), "exit 0\n");
    };
    await built("ignored/build", "test");
    await built("node_modules/addon/build", "addon.node");
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run).toMatchObject({ outcome: "failed" });
    await turn(hub, id, edit("b.ts", "good\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run).toMatchObject({ outcome: "passed" });
    await fs.writeFile(at("CMakeCache.txt"), "");
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run).toMatchObject({ outcome: "refused", reason: expect.stringContaining("only works in this thread's folder") });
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
    const hub = await boot({
      verify: script("node check.cjs"),
      files: {
        "package.json": JSON.stringify({ name: "app", private: true, workspaces: ["packages/*"], dependencies: { "@x/secrets": "*" } }),
        "check.cjs": 'if (!require("@x/secrets").ok) process.exit(1);\n',
        "packages/secrets/package.json": JSON.stringify({ name: "@x/secrets", main: "index.js" }), "packages/secrets/index.js": "module.exports = { ok: true };\n"
      }
    });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    const at = (name: string) => path.join(folder(hub, id), name);
    await fs.mkdir(at("node_modules/@x"), { recursive: true });
    await fs.mkdir(at("ignored"));
    await fs.symlink(path.join(hub.repo, "packages/secrets"), at("node_modules/@x/secrets"));
    await turn(hub, id, edit("packages/secrets/index.js", "module.exports = { ok: false };\n"));
    const refused = async (link: string) => {
      await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
      expect((await settled(hub, id)).run).toMatchObject({ outcome: "refused", reason: expect.stringContaining(`${link} leads out`) });
      await fs.rm(at(link));
    };
    await refused("node_modules/@x/secrets");
    // Its code is in Git, so the name alone does not make it a private file.
    await fs.symlink(path.join(hub.repo, "packages/secrets"), at("ignored/secrets"));
    await refused("ignored/secrets");
    // An installed package is not in Git, and is no private file either.
    await fs.mkdir(path.join(hub.repo, "node_modules/secrets"), { recursive: true });
    await fs.symlink(path.join(hub.repo, "node_modules/secrets"), at("node_modules/secrets"));
    await refused("node_modules/secrets");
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

  it("asks tools to be strict and gives Docker Compose a name of its own", async () => {
    const hub = await boot({ verify: script('echo "CI=$CI NO_COLOR=$NO_COLOR compose=$COMPOSE_PROJECT_NAME"') });
    const id = await thread(hub);
    await turn(hub, id, edit("a.ts", "export const a = 2;\n"));
    await hub.call(`/api/threads/${id}/proof/run`, { command: CHECK });
    expect((await settled(hub, id)).run.log).toMatch(/CI=true NO_COLOR=1 compose=hub-check-[0-9a-f]{8}\n/);
  });
});
