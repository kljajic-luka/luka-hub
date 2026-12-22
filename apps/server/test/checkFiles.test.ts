import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
    "true && scripts/in.sh", "(scripts/in.sh)", ". scripts/in.sh", "source scripts/in.sh", "bash \\\n  scripts/in.sh"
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
    ["true", { "web/eslint.config.js": "export default [];\n" }, "web/eslint.config.js"]
  ])("follows: %s", async (line, files, part) => {
    await put({ "verify.sh": `${line}\n`, ...files });
    expect(Object.keys(await checkFiles(root, "bash verify.sh"))).toContain(part);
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
      "sh" + " -a".repeat(20_000) + " (", "import" + " ".repeat(100_000) + "x", "A='".repeat(30_000)];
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
      "time -p pytest", "npx cross-env X=1 pytest", "#!/usr/bin/env python3", "echo hi; pytest", "xargs -0 python3 x.py", "for f in *; do python3 $f; done", "test -x a || pytest", '"$ROOT/.venv/bin/pytest" -q'].map((line) => [line, "Python"]),
    ["go test ./...", "Go"], ["(cd api; go vet ./...)", "Go"], ["exec go test", "Go"], ["swift test", "Swift or Xcode"], ["(cd ios && swiftlint lint --strict)", "Swift or Xcode"],
    ["xcodebuild test | xcbeautify", "Swift or Xcode"], ["cmake --build build", "a C or C++ build"], ["docker compose run x", "Docker"], ["cargo test", "Rust"], ["./gradlew test", "Java"],
    ["bundle exec rspec", "Ruby"], ["pnpm test", "pnpm"], ["yarn test", "Yarn"], ["bunx vitest", "Bun"], ["npx turbo run test", "Turborepo"]
  ])("sees: %s", (line, kind) => expect(kinds(line)).toContain(kind));

  it.each(["npm test", "node --test", 'echo "swift tests"', "# python3 x", "command -v python3 >/dev/null", "npm run go", "npx playwright test", "npm run docker:lint", "cd python", "grep -r java src",
    "git add swift", "cat go.mod", "printf '%s' \"go test failed\"", "make test", "ruby=1", "python: other", "case $x in\n  python) echo a;;\nesac"])("sees nothing in: %s", (line) => expect(kinds(line)).toEqual([]));

  it("reads the same from code", () => {
    for (const line of ["execFileSync('python3', ['x.py'])", 'spawn("go", ["test"])', "run('pytest -q')", "$`pytest`", "{ command: 'pytest -q' }", "[['tests', 'pytest', []]]", "step('Tests', 'swift test')",
      "for (const c of ['tsc', 'pytest -q']) sh(c)", "x('docker', ['compose'])", "testCommand: 'swift test'"]) expect(kinds(line, true), line).toHaveLength(1);
    for (const line of ["import x from 'swift'", "case 'python':", "const lang = 'java';", "problems.push(`composer holds`)", "CHECKS['composer']", "push('swift is missing')", "// run('pytest')"]) expect(kinds(line, true), line).toEqual([]);
    expect(spoken(["Go", "Python", "Ruby"])).toBe("Go, Python and Ruby");
  });

  it("knows the ports a check names, and who listens", () => {
    const ports = ["curl http://localhost:5173/", "wait-on tcp:8080", "start-server-and-test dev 3000 test", "vite --port 5199", "API_PORT=4000 npm start", "sleep 10; head -n 100; mkdir 2024"].map(portsIn);
    expect(ports).toEqual([[5173], [8080], [3000], [5199], [4000], []]);
    expect(parseListeners("p12\nf3\nn127.0.0.1:3000\nn[::1]:3001\np13\nn*:80\n")).toEqual([{ pid: 12, port: 3000 }, { pid: 12, port: 3001 }, { pid: 13, port: 80 }]);
  });
});
