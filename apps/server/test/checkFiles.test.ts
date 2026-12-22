import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isCheckConfig } from "../src/checkSurfaces.js";
import { changedFiles, checkFiles as read } from "../src/modules/proof/checkFiles.js";
import { doing, kindsIn, spoken } from "../src/modules/proof/kinds.js";
import { parseListeners, portsIn } from "../src/modules/proof/servers.js";

/** What a check is made of (ADR 0081): what is missed here can be weakened without a word. */
let root: string;
const checkFiles = async (at: string, command: string) => (await read(at, command)).files;
const put = async (files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
};
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "check-files-"))); execFileSync("git", ["init", "-q"], { cwd: root }); });
afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe("the files a check is made of", () => {
  it.each([
    "scripts/in.sh", "bash scripts/in.sh", "if ! scripts/in.sh; then exit 1; fi", "if scripts/in.sh; then :; fi", "CI=1 scripts/in.sh",
    "A=1 B='x y' scripts/in.sh", "! scripts/in.sh", "time scripts/in.sh", "timeout 5 scripts/in.sh", "nice -n 5 scripts/in.sh", "env X=1 scripts/in.sh",
    '"$DIR"/scripts/in.sh', '"$DIR/scripts/in.sh"', '${DIR}/scripts/in.sh', '"$(git rev-parse --show-toplevel)/scripts/in.sh"',
    "true && scripts/in.sh", "(scripts/in.sh)", ". scripts/in.sh", "source scripts/in.sh", "bash \\\n  scripts/in.sh",
    'step "Types" ./scripts/in.sh --all', "run scripts/in.sh", 'step "Types" "./scripts/in.sh"', 'step "Types" "./scripts/in.sh --all"', '. "${BASH_SOURCE%/*}/scripts/in.sh"', "for f in scripts/*.sh; do\n  bash \"$f\"\ndone",
    "for s in scripts/no.sh scripts/in.sh; do bash $s; done", "case $1 in\n  a|types) ./scripts/in.sh ;;\nesac", "case $1 in types) scripts/in.sh ;; esac"
  ])("finds the script in: %s", async (line) => {
    await put({ "verify.sh": `${line}\n`, "scripts/in.sh": "exit 0\n" });
    expect(Object.keys(await checkFiles(root, "bash verify.sh"))).toEqual(expect.arrayContaining(["verify.sh", "scripts/in.sh"]));
  });

  it.each<[string, Record<string, string>, string]>([
    ["cd web && npm test", { "web/package.json": '{"scripts":{"test":"node t.js"}}' }, "web/package.json#test"],
    ["npm --prefix web test", { "web/package.json": '{"scripts":{"test":"node t.js"}}' }, "web/package.json#test"],
    ["npm -w apps/web run test", { "apps/web/package.json": '{"scripts":{"test":"node t.js"}}' }, "apps/web/package.json#test"],
    ["npx run-s lint unit", { "package.json": '{"scripts":{"lint":"eslint .","unit":"node t.js"}}' }, "package.json#unit"],
    ["npx npm-run-all check:*", { "package.json": '{"scripts":{"check:types":"tsc"}}' }, "package.json#check:types"],
    ["npx concurrently npm:lint npm:unit", { "package.json": '{"scripts":{"lint":"eslint .","unit":"node t.js"}}' }, "package.json#unit"],
    ["cd backend && ./run_tests.sh", { "backend/run_tests.sh": "exit 0\n" }, "backend/run_tests.sh"],
    ['cd "$ROOT/backend"\n./run_tests.sh', { "backend/run_tests.sh": "exit 0\n" }, "backend/run_tests.sh"],
    ["make -C backend test", { "backend/Makefile": "include mk/t.mk\n", "backend/mk/t.mk": "test:\n" }, "backend/mk/t.mk"],
    ["node --import tsx scripts/check.ts", { "scripts/check.ts": "" }, "scripts/check.ts"],
    ["bash -o pipefail scripts/x.sh", { "scripts/x.sh": "" }, "scripts/x.sh"],
    ["(cd ios && swiftlint lint --config .swiftlint-safety.yml)", { "ios/.swiftlint-safety.yml": "" }, "ios/.swiftlint-safety.yml"],
    ["swift format lint --configuration tools/style.json", { "tools/style.json": "{}" }, "tools/style.json"],
    ["true", { "web/eslint.config.js": "export default [];\n" }, "web/eslint.config.js"],
    ["make check", { Makefile: "check:\n\t@node scripts/x.cjs\n", "scripts/x.cjs": "" }, "scripts/x.cjs"],
    ["make check", { Makefile: "check:\n\t@-./scripts/x.sh\n", "scripts/x.sh": "" }, "scripts/x.sh"],
    ["make check", { Makefile: "check:\n\t@$(MAKE) -C web test\n", "web/Makefile": "" }, "web/Makefile"],
    ["make -s -f ci/ci.mk test", { "ci/ci.mk": "test:\n\t+bash ci/x.sh\n", "ci/x.sh": "" }, "ci/x.sh"],
    ["task check", { "Taskfile.yml": "tasks:\n  check:\n    cmds:\n      - ./scripts/x.sh\n", "scripts/x.sh": "" }, "scripts/x.sh"],
    ["task check", { "Taskfile.yml": "tasks:\n  check:\n    cmds:\n      - cmd: scripts/x\n", "scripts/x": "" }, "scripts/x"],
    ["zx scripts/x.mjs", { "scripts/x.mjs": "" }, "scripts/x.mjs"],
    ["npx vite-node scripts/x.ts", { "scripts/x.ts": "" }, "scripts/x.ts"],
    ["for f in ./steps/*.ts; do tsx --no-cache \"$f\" || exit 1; done", { "steps/x.ts": "" }, "steps/x.ts"],
    ["for f in steps/x steps/y; do\n  \"$f\"\ndone", { "steps/x": "", "steps/y": "" }, "steps/y"],
    ["for f in ./*.sh scripts/*.sh; do bash $f; done", { "scripts/test.sh": "" }, "scripts/test.sh"],
    ["node --run unit", { "package.json": '{"scripts":{"unit":"node t.js"}}' }, "package.json#unit"],
    ["npx start-server-and-test dev 3000 e2e", { "package.json": '{"scripts":{"dev":"vite","e2e":"node t.js"}}' }, "package.json#e2e"]
  ])("follows: %s", async (line, files, part) => {
    await put({ "verify.sh": `${line}\n`, ...files });
    expect(Object.keys(await checkFiles(root, "bash verify.sh"))).toContain(part);
  });

  it.each([
    'execSync("node scripts/x.js --fix", { stdio: "inherit" })', "execSync(`CI=1 bash scripts/x.js`)", 'spawnSync("node", ["scripts/x.js"])', 'spawnSync("node", [\n  "--no-warnings",\n  "scripts/x.js"\n])',
    "spawnSync(process.execPath, ['scripts/x.js', '--all'])", 'run("tsx", "scripts/x.js")', 'const all = ["node scripts/no.js", "npx tsx scripts/x.js"]', 'const all = ["node scripts/check.mjs", "node --import tsx scripts/x.js"]', 'execSync("cd scripts && node x.js")', "execSync(`node ${root}/scripts/x.js`)",
    'execSync("./scripts/in.sh --all")', "execSync(`${root}/scripts/in.sh`)", 'execSync("make -C ci x")', 'execSync("npm test")', 'execSync("cd web && npm test")', 'spawnSync("npm",\n  ["test"])', "await $`node scripts/x.js`"
  ])("finds what this code runs: %s", async (line) => {
    await put({ "scripts/check.mjs": `${line};\n`, "scripts/x.js": "", "scripts/in.sh": "bash scripts/x.js\n", "ci/Makefile": "x:\n\tnode ../scripts/x.js\n", "package.json": '{"scripts":{"test":"node scripts/x.js"}}' });
    expect(Object.keys(await checkFiles(root, "node scripts/check.mjs"))).toContain("scripts/x.js");
  });

  it.each([
    "eslint src/app.js", "npx prettier --check ./src/app.js src/*.js", "node --check src/app.js", "for f in src/*.js; do node --check $f; done", "for f in src/*.js; do eslint $f; done", "npm run lint -- src/app.js",
    "shellcheck scripts/*.sh", "chmod +x scripts/deploy.sh", "bash -n scripts/deploy.sh", 'die "Run scripts/deploy.sh first"', 'fail "Setup" "Run scripts/deploy.sh first; then again"', "for t in test/*.test.js test/*.sh; do node $t; done", "git diff --quiet -- scripts/deploy.sh", "grep -q 'a = 2' src/app.js", "cat <<X\n- README.md\nX"
  ])("does not take what is only read: %s", async (line) => {
    const code = { "src/app.js": 'spawn("python3", ["x.py"]);\n', "scripts/deploy.sh": "docker push x\n", "README.md": "", "test/a.test.js": "", "test/a.sh": "", Makefile: "x:\n\tdocker push x\n", "package.json": '{"scripts":{"lint":"eslint"}}' };
    await put({ ...code, "verify.sh": `${line}\n`, "verify.mjs": line.split("\n").map((one) => `execSync(${JSON.stringify(one)});\n`).join("") + 'execFileSync("eslint", ["src/app.js"]);\nexecFileSync("node", ["--check", "src/app.js"]);\nproblems.push("Run \'bash scripts/deploy.sh\' first", `Run \\`node src/app.js\\` first`, "make sure it runs");\n' });
    for (const name of ["verify.sh", "verify.mjs"]) {
      const found = await read(root, `${name.endsWith("sh") ? "bash" : "node"} ${name}`);
      expect(Object.keys(found.files).filter((file) => file !== "package.json#lint"), name).toEqual([name]);
      expect(found.kinds, name).toEqual([]);
    }
  });

  it.each(["node --test test/app.test.js", "node test/run.mjs", "npx tsx src/__tests__/app.ts", "node test.js", "node src/app.spec.js", "node scripts/check.mjs"])("a test is part of the check, and the code it tests is not: %s", async (command) => {
    const app = 'import "./deep.js";\nconst port = 3000;\nspawn("python3", ["x.py"]);\n';
    const test = (up: string) => `import "./help.js";\nimport "${up}/src/app.js";\nexecFileSync("node", ["src/app.js"]);\nspawnSync("npm", ["run", "types"]);\n`;
    await put({
      "src/app.js": app, "src/deep.js": "", "test/app.test.js": test(".."), "test/run.mjs": test(".."), "src/__tests__/app.ts": test("../.."), "test.js": test("."), "src/app.spec.js": test(".."), "test/help.js": app.replace("./deep", "../src/deep"),
      "src/__tests__/help.js": app.replace("./deep", "../deep"), "scripts/check.mjs": 'import "../lib/part.js";\nexecSync("node test/run.mjs");\nexecSync("npm run types");\n', "lib/part.js": "", "package.json": '{"scripts":{"types":"tsc"}}'
    });
    const found = await read(root, command);
    const file = command.split(" ").at(-1)!;
    const own = { "node test.js": [], "node src/app.spec.js": [], "node scripts/check.mjs": ["lib/part.js", "test/help.js", "test/run.mjs"] }[command] ?? [`${path.dirname(file)}/help.js`];
    expect(Object.keys(found.files).sort()).toEqual([file, ...own, "package.json#types"].sort());
    expect(found).toMatchObject({ kinds: [], ports: [] });
  });

  it("a test still says which ports and tools it uses itself", async () => {
    await put({ "test/run.mjs": 'const url = "http://localhost:3000";\nspawnSync("pytest", ["-q"]);\n' });
    expect(await read(root, "node test/run.mjs")).toMatchObject({ kinds: ["Python"], ports: [3000] });
  });

  describe("browser settings", () => {
    const scripts = { unit: "node --test", e2e: "playwright test", "e2e:cy": "start-server-and-test dev 4000 cy", cy: "cypress run", dev: "node --watch src/server.js", check: "npm run unit" };
    const config = 'import { port } from "./ports";\nexport default { webServer: [{ command: "npm run dev" }, { command: "node src/server.js" }, { command: "docker compose up db" }], url: "http://localhost:4173" };\n';
    const project = (name: string, more: Record<string, string> = {}) => put({ [name]: config, [`${path.dirname(name)}/ports.ts`]: "export const port = 4174;\n", "src/server.js": 'import "./app.js";\nserver.listen({ port: 4175 });\n', "src/app.js": "", "package.json": JSON.stringify({ scripts }), ...more });

    it.each(["playwright.config.ts", "playwright.config.mjs", "e2e/playwright.config.cts", "playwright-ct.config.ts", "cypress.config.js", "web/cypress.config.ts"])("always watches %s, and uses its ports and tools only for a check that starts it", async (name) => {
      await project(name);
      const parts = [name, path.posix.join(path.posix.dirname(name), "ports.ts")];
      const unit = await read(root, "npm run check");
      expect(Object.keys(unit.files).sort()).toEqual([...parts, "package.json#check", "package.json#unit"].sort());
      expect(unit).toMatchObject({ kinds: [], ports: [] });
      const e2e = await read(root, "npm run e2e");
      // The server it starts is the code under test, so an edit there is no change of the check.
      expect(Object.keys(e2e.files).sort()).toEqual([...parts, "package.json#e2e"].sort());
      expect(e2e.kinds).toEqual(["Docker"]);
      expect(e2e.ports.sort()).toEqual([4173, 4174, 4175]);
    });

    it.each(["npx cypress run", "npm run e2e:cy", "bash run.sh", "node run.mjs", "bash loop.sh", "node some.mjs", 'npm run "$STEP"'])("finds that this check starts it: %s", async (command) => {
      await project("cypress.config.ts", { "run.sh": "npx playwright test\n", "run.mjs": 'import { chromium } from "playwright";\n', "loop.sh": 'for s in unit e2e; do\n  npm run -s "$s"\ndone\n', "some.mjs": 'spawnSync("npm", ["run", name]);\n' });
      expect(await read(root, command)).toMatchObject({ kinds: ["Docker"], ports: expect.arrayContaining([4173]) });
    });

    it("counts the server that a check is run against as the code under test", async () => {
      await project("cypress.config.ts", { "serve.sh": 'npm run "$MODE"\n' });
      const parts = ["cypress.config.ts", "package.json#cy", "ports.ts"];
      const served = await read(root, "npx start-server-and-test 'bash serve.sh && npm run dev' 4000 cy");
      expect(Object.keys(served.files).sort()).toEqual(parts);
      expect(served.ports.sort()).toEqual([4000, 4173, 4174, 4175]);
      const named = await read(root, "npm run e2e:cy");
      expect(Object.keys(named.files).sort()).toEqual([...parts, "package.json#e2e:cy"].sort());
      expect(named.ports).toContain(4175);
      await put({ "cypress.config.ts": "", "smoke.sh": "curl $URL\n" });
      expect((await read(root, 'start-server-and-test dev 4000 "bash smoke.sh"')).ports.sort()).toEqual([4000, 4175]);
    });

    it("follows what the settings import out of a test folder, and reads a shared file as a part of the check", async () => {
      await put({ "e2e/playwright.config.ts": 'import { port } from "../ports";\n', "ports.ts": "export const port = 4173;\n", "smoke.mjs": 'import { port } from "./ports";\n' });
      expect(await read(root, "node --test")).toMatchObject({ ports: [], files: { "ports.ts": expect.any(String) } });
      expect((await read(root, "node smoke.mjs")).ports).toEqual([4173]);
    });

    it("knows the settings of the other runners under every ending", () => {
      for (const name of ["vitest.config.cjs", "vitest.workspace.js", "jest.config.cjs", "jest.config.json", "eslint.config.mts", ".eslintrc.yaml", "cypress.json", "playwright.ci.config.ts"]) expect(isCheckConfig(name), name).toBe(true);
      for (const name of ["config.ts", "playwright.ts", "my-jest.config.js.bak", "cypress.md"]) expect(isCheckConfig(name), name).toBe(false);
    });
  });

  describe("package scripts that a runner gets from a variable", () => {
    const scripts = { types: "node t.mjs", lint: "eslint .", "test:py": "pytest -q", dev: "vite --port 5173", ios: "xcodebuild test" };
    const all = Object.keys(scripts).map((name) => `package.json#${name}`);

    it.each<[string, string]>([
      ["sh", 'mkdir -p dev\nfor s in types test:py; do\n  npm run -s "$s"\ndone'], ["sh", 'steps=(\n  types\n  test:py\n)\nfor s in "${steps[@]}"; do npm run ${s}; done'], ["sh", 'STEPS="types test:py"\nfor s in $STEPS; do\n  npm run --silent "$s"\ndone'],
      ["sh", 'run() {\n  npm run "$1"\n}\nrun types && run test:py'], ["sh", "npx run-s $STEPS\nfor s in types test:py; do :; done"],
      ["mjs", 'const steps = ["types", "test:py"];\nconst slow = ["dev"];\nfor (const step of steps) {\n  spawnSync("npm", ["run", "-s", step]);\n}'], ["mjs", 'for (const s of [\n  "types",\n  "test:py"\n]) execSync(`npm run ${s}`);'],
      ["mjs", 'const steps = [{ name: "Types", script: "types" }, { name: "API", script: "test:py" }];\nsteps.forEach(({ script }) => execSync("npm run " + script));'], ["mjs", 'const steps = [["Types", "types"], ["API", "test:py"]];\nfor (const [, s] of steps) spawnSync(npm, ["run", s]);'],
      ["mjs", '["types", "test:py"].map((s) =>\n  spawnSync("npm", args(s)));'], ["mjs", 'const run = (s) => spawnSync("npm", ["run", s]);\nrun("types");\nrun("test:py");']
    ])("watches every one, and looks into those that are listed (%s): %s", async (kind, text) => {
      await put({ [`check.${kind}`]: `${text}\n`, "t.mjs": "", "package.json": JSON.stringify({ scripts }), "web/package.json": '{"scripts":{"other":"cargo test"}}' });
      const found = await read(root, `${kind === "sh" ? "bash" : "node"} check.${kind}`);
      expect(Object.keys(found.files).sort()).toEqual([`check.${kind}`, "t.mjs", ...all].sort());
      expect(found).toMatchObject({ kinds: ["Python"], ports: [] });
    });

    it("takes the names that the command gives to the script", async () => {
      await put({ "check.mjs": 'const ALL = ["types", "lint", "test:py", "dev"];\nconst run = (name) => spawnSync("npm", ["run", name]);\nfor (const name of ALL.filter(wanted)) run(name);\n', "t.mjs": "", "package.json": JSON.stringify({ scripts: { ...scripts, check: "node check.mjs --only types,lint" } }) });
      expect(await read(root, "node check.mjs --only types,test:py")).toMatchObject({ kinds: ["Python"], ports: [], files: { "t.mjs": expect.any(String) } });
      expect(await read(root, "npm run check")).toMatchObject({ kinds: [], ports: [], files: { "t.mjs": expect.any(String), "package.json#ios": expect.any(String) } });
      await put({ "verify.sh": "rm -rf dev; node check.mjs --only types\n", "each.sh": 'for s in "$@"; do\n  npm run "$s"\ndone\n', "apps/api/package.json": '{"scripts":{"other":"cargo test"}}', "apps/api/scripts/check.mjs": 'spawn("npm", ["run", step]);\n', "usage.mjs": 'const ALL = ["types", "test:py"];\nif (help) log("node usage.mjs types");\nALL.map((s) => spawn("npm", ["run", s]));\n' });
      expect(await read(root, "bash verify.sh")).toMatchObject({ kinds: [], ports: [] });
      expect((await read(root, "node check.mjs")).ports).toEqual([5173]);
      expect((await read(root, "node check.mjs ios")).kinds).toEqual(["Python", "Swift or Xcode"]);
      expect((await read(root, "bash each.sh lint test:py")).kinds).toEqual(["Python"]);
      expect(await read(root, "node apps/api/scripts/check.mjs")).toMatchObject({ kinds: [], files: { "apps/api/package.json#other": expect.any(String), "package.json#ios": expect.any(String) } });
      // What it says about itself asks for nothing.
      expect((await read(root, "node usage.mjs")).kinds).toEqual(["Python"]);
    });

    it.each(['npm --prefix "$ROOT" run lint', 'npm run lint -- "$@"', "npm run lint $FLAGS", "npm ci --cache $CACHE", "npm -w $PKG run lint"])("does not watch all of them for: %s", async (line) => {
      await put({ "check.sh": `${line}\n`, "package.json": JSON.stringify({ scripts }) });
      expect(Object.keys(await checkFiles(root, "bash check.sh")).filter((name) => !name.endsWith("#lint"))).toEqual(["check.sh"]);
    });
  });

  it("leaves out what a build made, as long as Git ignores it", async () => {
    await put({ ".gitignore": "dist/\n", "verify.sh": "node dist/t.js\nnode out/t.js\n", "dist/t.js": "", "out/t.js": "" });
    expect(Object.keys(await checkFiles(root, "bash verify.sh"))).toEqual(["verify.sh", "out/t.js"]);
  });

  it("does not take a script or a file that is only mentioned", async () => {
    await put({ "package.json": '{"scripts":{"deploy":"node d.js","test":"node t.js"}}', "verify.sh": "# npm run deploy\necho then run npm run deploy\nnode t.js\n",
      "t.js": '// "npm run deploy"\nconsole.log("Then run npm run deploy");\n' });
    expect(Object.keys(await checkFiles(root, "bash verify.sh"))).toEqual(["verify.sh", "t.js"]);
  });

  it.each([
    ["verify.sh", 'case "${1:-all}" in\n  lint) npm run -s lint ;;\n  *) npm run -s lint && npm run -s unit ;;\nesac\n'], ["verify.sh", "npx prettier --check * && npm run lint && npm run unit\n"],
    ["verify.mjs", 'const n = b * 2; spawn("npm", ["run", "unit"]); spawn("npm", ["run", "lint"]);\n']
  ])("a lone star does not stand for every script (%s: %s)", async (name, text) => {
    await put({ [name]: text, "package.json": '{"scripts":{"lint":"eslint .","unit":"node --test","db":"docker compose up -d","dev":"vite --port 5173"}}' });
    const found = await read(root, `${name.endsWith("sh") ? "bash" : "node"} ${name}`);
    expect(Object.keys(found.files).sort()).toEqual(["package.json#lint", "package.json#unit", name]);
    expect(found).toMatchObject({ kinds: [], ports: [] });
  });

  it.each([["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "Yarn"], ["bun.lock", "Bun"], ["bun.lockb", "Bun"]])("a project with %s is no npm project, also when the check does not name the tool", async (lock, kind) => {
    const scripts = '{"scripts":{"check":"tsc && vitest run"}}';
    await put({ "package.json": scripts, [`examples/x/${lock}`]: "", "web/package.json": scripts, "verify.sh": "cd web\nnpm run check\n" });
    expect((await read(root, "npm run check")).kinds).toEqual([]);
    await put({ [`web/${lock}`]: "" });
    expect((await read(root, "npm run check")).kinds).toEqual([]);
    expect((await read(root, "bash verify.sh")).kinds).toEqual([kind]);
    await put({ [lock]: "" });
    expect((await read(root, "npm run check")).kinds).toEqual([kind]);
    // Both lie there while somebody moves from one to the other, and npm reads its own.
    for (const own of ["package-lock.json", "npm-shrinkwrap.json"]) {
      await put({ [own]: "{}" });
      expect((await read(root, "npm run check")).kinds).toEqual([]);
      await fs.rm(path.join(root, own));
    }
  });

  it("does not take a file that is only mentioned", async () => {
    await put({ "verify.sh": "echo see scripts/in.sh\n", "scripts/in.sh": "exit 0\n" });
    expect(Object.keys(await checkFiles(root, "bash verify.sh"))).toEqual(["verify.sh"]);
  });

  it("lists the settings however many scripts there are, and refuses more than it can watch", async () => {
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`s/${i}.sh`, "exit 0\n"]));
    const run = (n: number) => Array.from({ length: n }, (_, i) => `bash s/${i}.sh`).join("\n");
    await put({ ...many(1_001), "verify.sh": run(300), "eslint.config.mjs": 'import "./rules.mjs";\n', "rules.mjs": "export {};\n" });
    const before = await checkFiles(root, "bash verify.sh");
    expect(Object.keys(before)).toHaveLength(303);
    await put({ "eslint.config.mjs": "export default [];\n" });
    expect(changedFiles(before, await checkFiles(root, "bash verify.sh"))).toContain("eslint.config.mjs");
    await put({ "verify.sh": run(1_001) });
    await expect(checkFiles(root, "bash verify.sh")).rejects.toThrow(/more than 1000 files/);
  });

  it("never opens a protected file, also behind a link, and still sees that it changed", async () => {
    await put({
      "verify.sh": "bash scripts/secret-scan.sh\nsource scripts/load.sh\nnpm test\n", "scripts/secret-scan.sh": "bash scripts/named-inside.sh\n",
      ".env": "source scripts/named-inside.sh\n", "scripts/named-inside.sh": "exit 0\n", "package.json": "{}", "apps/private/package.json": '{"scripts":{"test":"exit 0"}}'
    });
    await fs.symlink("../.env", path.join(root, "scripts/load.sh"));
    const before = await checkFiles(root, "bash verify.sh");
    expect(Object.keys(before).sort()).toEqual(["scripts/load.sh", "scripts/secret-scan.sh", "verify.sh"]);
    await put({ "scripts/secret-scan.sh": "exit 0\n" });
    expect(changedFiles(before, await checkFiles(root, "bash verify.sh"))).toEqual(["scripts/secret-scan.sh"]);
  });

  it("reads hostile text without holding up the hub", async () => {
    const hostile = ["\n".repeat(60_000) + "# end", " ".repeat(100_000) + "#", "($".repeat(40_000), "a=;".repeat(40_000), "npm" + " --a".repeat(20_000) + " (",
      "sh" + " -a".repeat(20_000) + " (", "import" + " ".repeat(100_000) + "x", "A='".repeat(30_000),
      '"cd a && '.repeat(12_000), '"npm -w a -w '.repeat(10_000), "node -a ".repeat(15_000), "of [[a]".repeat(15_000), "[[a][a".repeat(20_000), 'a = ["b", '.repeat(12_000), "for a in b*c*d*e.sh ".repeat(6_000), "esac " + "a|".repeat(50_000), "esac\n" + "in a | ".repeat(20_000),
      "make -f ".repeat(15_000), "$(".repeat(50_000) + "a/", "a/".repeat(50_000) + ".sh", "x=(a ".repeat(20_000), 'run "a '.repeat(20_000), '["run","-a",'.repeat(10_000), "=$(command -v ".repeat(8_000), "$(A)/".repeat(20_000), "a(\"b\",".repeat(20_000)];
    hostile.push(`for a in ${"*a".repeat(12)}*b.sh; do sh $a; done`, Array.from({ length: 40_000 }, (_, i) => `${i}*.sh`).join(" "));
    await put(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`${"a".repeat(200)}${i}`, ""])));
    for (const [i, text] of hostile.entries()) await put({ [`h${i}.sh`]: text, [`h${i}.mjs`]: text });
    const began = performance.now();
    await checkFiles(root, hostile.map((_, i) => `bash h${i}.sh; node h${i}.mjs`).join("\n"));
    expect(performance.now() - began).toBeLessThan(2_000);
  });
});

describe("the tools a check starts", () => {
  const kinds = (text: string, code = false) => kindsIn(doing(text, code), code);
  it.each([
    ...["python3 -m pytest", ".venv/bin/python -m pytest", "  pytest -q", "cd api && pytest", "if ! pytest; then exit 1; fi", "CI=1 A='b' python3.12 x.py", "uv run pytest", "\t@python3 x.py",
      "PYTHON ?= python3", "PY=${PYTHON:-python3}", '$(python3 x.py)', 'echo "$(pytest)"', 'bash -c "pytest -q"', "bash -lc 'pytest -q'", 'run_step Tests "pytest -q"', "timeout 60 pytest", "nice -n 5 pytest",
      "time -p pytest", "npx cross-env X=1 pytest", "#!/usr/bin/env python3", "echo hi; pytest", "xargs -0 python3 x.py", "for f in *; do python3 $f; done", "test -x a || pytest", '"$ROOT/.venv/bin/pytest" -q',
      "(cd api && pytest)", "(cd api &&\n  pytest)", "x=$(cd api && pytest)", "case $1 in\n  py) pytest -q ;;\nesac", "case $1 in a|b) :;; py) pytest;; esac", "\t$(VENV)/bin/pytest -q", "PYTEST := $(VENV)/bin/pytest", 'PYTHON="$(command -v python3)"', "PY = $(shell which python3)", "\t-pytest", "\t+pytest",
      "run pytest -q", 'step "API" pytest', "if x; then run_step pytest; fi", "caffeinate -i pytest", "ruff check ."].map((line) => [line, "Python"]),
    ["go test ./...", "Go"], ["(cd api; go vet ./...)", "Go"], ["exec go test", "Go"], ["swift test", "Swift or Xcode"], ["(cd ios && swiftlint lint --strict)", "Swift or Xcode"],
    ["xcodebuild test | xcbeautify", "Swift or Xcode"], ["cmake --build build", "a C or C++ build"], ["docker compose run x", "Docker"], ["cargo test", "Rust"], ["./gradlew test", "Java"],
    ["bundle exec rspec", "Ruby"], ["pnpm test", "pnpm"], ["yarn test", "Yarn"], ["bunx vitest", "Bun"], ["npx turbo run test", "Turborepo"],
    ["case $1 in\n  go) go test ./... ;;\nesac", "Go"], ["GO ?= go", "Go"], ["GOCMD := $(shell which go)", "Go"], ["corepack pnpm test", "pnpm"], ["act -j test", "Docker"], ["pre-commit run -a", "pre-commit"], ["mise run test", "mise"], ["mix test", "Elixir"], ["zig build test", "Zig"], ["perl t/all.t", "Perl"]
  ])("sees: %s", (line, kind) => expect(kinds(line)).toContain(kind));

  it.each(["npm test", "node --test", 'echo "swift tests"', "# python3 x", "command -v python3 >/dev/null", "npm run go", "npx playwright test", "npm run docker:lint", "cd python", "grep -r java src",
    "git add swift", "cat go.mod", "printf '%s' \"go test failed\"", "make test", "ruby=1", "python: other", "case $x in\n  python) echo a;;\nesac",
    "case $x in python|go) echo a;; esac", 'npm run act', "git diff --name-only | grep -E '\\.(ts|swift)$' | xargs eslint", 'grep -qE "^(java|python)$" x', "perl -0777 -pe 's/a/b/' x", "LANGUAGE=go", "die 'run docker first'", 'if [ -z "$(command -v docker)" ]; then exit 1; fi'])("sees nothing in: %s", (line) => expect(kinds(line)).toEqual([]));

  it("reads the same from code", () => {
    for (const line of ["execFileSync('python3', ['x.py'])", 'spawn("go", ["test"])', "run('pytest -q')", "$`pytest`", "{ command: 'pytest -q' }", "[['tests', 'pytest', []]]", "step('Tests', 'swift test')",
      "for (const c of ['tsc', 'pytest -q']) sh(c)", "x('docker', ['compose'])", "testCommand: 'swift test'", "run('pre-commit run')"]) expect(kinds(line, true), line).toHaveLength(1);
    for (const line of ["import x from 'swift'", "case 'python':", "const lang = 'java';", "problems.push(`composer holds`)", "CHECKS['composer']", "push('swift is missing')", "// run('pytest')", "const hooks = ['pre-commit', 'mix']"]) expect(kinds(line, true), line).toEqual([]);
    expect(spoken(["Go", "Python", "Ruby"])).toBe("Go, Python and Ruby");
  });

  it("reads a tool behind a folder change in code, and in a Taskfile", async () => {
    await put({ "a.mjs": 'execSync("cd api && pytest");\n', "Taskfile.yml": "tasks:\n  check:\n    desc: docker is not used\n    cmds:\n      - go test ./...\n      - cmd: cargo test\n" });
    expect((await read(root, "node a.mjs")).kinds).toEqual(["Python"]);
    expect((await read(root, "task check")).kinds).toEqual(["Go", "Rust"]);
  });

  it("knows the ports a check names, and who listens", () => {
    const ports = ["curl http://localhost:5173/", "wait-on tcp:8080", "start-server-and-test dev 3000 test", "vite --port 5199", "API_PORT=4000 npm start", "sleep 10; head -n 100; mkdir 2024",
      "const PORT = process.env.PORT || 3001;", "port: Number(process.env.PORT ?? 3002)", "vite --port ${PORT:-3003}"].map(portsIn);
    expect(ports).toEqual([[5173], [8080], [3000], [5199], [4000], [], [3001], [3002], [3003]]);
    expect(parseListeners("p12\nf3\nn127.0.0.1:3000\nn[::1]:3001\np13\nn*:80\n")).toEqual([{ pid: 12, port: 3000 }, { pid: 12, port: 3001 }, { pid: 13, port: 80 }]);
  });
});
