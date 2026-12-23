import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

/** What CI may skip (ADR 0069): lint, build and craft for documents, build and craft for Sotto, and on main what a PR already tested. */
const ROOT = path.resolve(import.meta.dirname, "../../..");
const SCRIPT = path.join(ROOT, "ops/qa/ciScope.mjs");
interface Scope { scope: "docs" | "sotto" | "full"; why: string }
let ci: { ciScope: (files: string[]) => Scope; isSotto: (file: string) => boolean; scopeOfCheckout: (base?: string, cwd?: string) => Scope };
beforeAll(async () => { ci = await import(pathToFileURL(SCRIPT).href); });

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-scope-"));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: dir, encoding: "utf8" });
  const commit = (files: Record<string, string | null>) => {
    for (const [file, text] of Object.entries(files)) {
      const abs = path.join(dir, file);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (text === null) fs.rmSync(abs); else fs.writeFileSync(abs, text);
    }
    git("add", "-A");
    git("commit", "-qm", "x");
  };
  git("init", "-q", "-b", "main");
  commit({ "docs/a.md": "a", "apps/web/src/App.tsx": "app", "ops/tool.mjs": "one\ntwo\nthree\nfour\n" });
  return { dir, git, commit };
}

describe("which CI path a change takes", () => {
  it("takes the docs path only when every file is a document", () => {
    for (const files of [["docs/adr/0001-x.md"], ["docs/state/next/calm.md", "README.md", "STATE.md"], ["docs/ideas/x/shot.png", "docs/research/x/report.pdf", "docs/research/x/report.md.gz"]]) {
      expect(ci.ciScope(files).scope, files.join()).toBe("docs");
    }
    expect(ci.ciScope(["docs/a.md", "apps/web/src/App.tsx"])).toEqual({ scope: "full", why: "apps/web/src/App.tsx is not a document or one of Sotto's files" });
  });

  it("takes the Sotto path only when every file is Sotto's or a document", () => {
    const swift = "apps/sotto/Sources/Sotto/App.swift";
    for (const files of [
      [swift], ["apps/sotto/Package.swift", "apps/sotto/Package.resolved", "apps/sotto/Tests/SottoCoreTests/CardsTests.swift"], [swift, "apps/server/test/sottoApp.test.ts", "docs/adr/0085-x.md"],
      [swift, "ops/sotto/golden.json", "ops/sotto/record.swift", "ops/sotto-golden.mjs", "ops/build-sotto-app.mjs"]
    ]) expect(ci.ciScope(files).scope, files.join()).toBe("sotto");
    for (const other of [
      "apps/web/src/App.tsx", "apps/server/src/auth.ts", "apps/server/src/server.ts", "packages/core/src/types.ts", "ops/qa/checks.mjs", "ops/qa/ciScope.mjs", ".github/workflows/ci.yml", "package.json",
      "apps/sotto/AGENTS.md", "apps/sotto/package.json", "apps/sotto/tsconfig.json", "apps/server/test/server.test.ts", "apps/server/test/sotto/helpers.ts", "ops/sottofix.mjs", "ops/prompts/sotto.md", "apps/sottox/a.swift"
    ]) expect(ci.ciScope([swift, other]).scope, other).toBe("full");
  });

  it("has nothing on Sotto's list that the app, the build or the craft gate uses", async () => {
    const affected = await import(pathToFileURL(path.join(ROOT, "ops/qa/affected.mjs")).href) as {
      repoFiles: (root: string) => string[];
      buildUsers: (files: string[], read: (f: string) => string) => { users: Map<string, Set<string>> };
      reach: (users: Map<string, Set<string>>, from: string[]) => Set<string>;
    };
    const files = affected.repoFiles(ROOT);
    const sotto = files.filter(ci.isSotto);
    expect(sotto.length).toBeGreaterThan(20);
    const { users } = affected.buildUsers(files, (f) => fs.readFileSync(path.join(ROOT, f), "utf8"));
    const outside = [...affected.reach(users, sotto)].filter((f) => !ci.isSotto(f) && !/^(?:apps|packages)\/[^/]+\/test\//.test(f));
    expect(outside).toEqual([]);
  }, 30_000);

  it("lets a plain local run leave out build and craft for Sotto only", async () => {
    const { leftOut } = await import(pathToFileURL(path.join(ROOT, "ops/qa/checks.mjs")).href) as { leftOut: (changed: string[]) => string[] };
    expect(leftOut(["apps/sotto/Sources/Sotto/App.swift", "apps/server/test/sottoApp.test.ts"])).toEqual(["build", "craft"]);
    for (const changed of [[], ["docs/a.md"], ["apps/web/src/App.tsx"], ["apps/sotto/Package.swift", "apps/web/src/App.tsx"]]) expect(leftOut(changed), changed.join()).toEqual([]);
  });

  it("runs everything for instructions, scripts, data, design, checks, unknown files and an empty change", () => {
    for (const file of [
      "AGENTS.md", "CLAUDE.md", "docs/x/AGENTS.md", "docs/x/SKILL.md", "ops/prompts/autonomous-improvement.md", ".github/pull_request_template.md", ".github/workflows/ci.yml",
      "docs/ideas/x/verify.mjs", "docs/ideas/x/mock.html", "docs/research/x/claims.json", "docs/ideas/x/SHA256SUMS", "docs/x.patch", "docs/md",
      "design/mascot/README.md", "apps/server/README.md", "packages/core/test/fixtures/a.md", "ops/qa/ciScope.mjs", "package.json", "task.md", "other/docs/a.md"
    ]) expect(ci.ciScope([file]).scope, file).toBe("full");
    expect(ci.ciScope([]).scope).toBe("full");
  });

  it("reads a pull request's merge commit against main, not what main did meanwhile", () => {
    const { dir, git, commit } = repo();
    git("switch", "-qc", "docs/x");
    commit({ "docs/a.md": "changed", "docs/b c.md": "new" });
    git("switch", "-q", "main");
    commit({ "apps/web/src/App.tsx": "main moved" });
    git("merge", "-q", "--no-ff", "-m", "merge", "docs/x");
    expect(ci.scopeOfCheckout(undefined, dir)).toEqual({ scope: "docs", why: "2 document(s), nothing else" });
    // CI has two commits deep, and a branch at a desk compares with a main that moved on.
    const shallow = path.join(dir, "shallow");
    git("clone", "-q", "--depth", "2", pathToFileURL(dir).href, shallow);
    expect(ci.scopeOfCheckout(undefined, shallow).scope).toBe("docs");
    git("switch", "-q", "docs/x");
    expect(ci.scopeOfCheckout("main~1", dir).scope).toBe("docs");
  });

  it("sees a deleted or renamed product file, and runs everything when it cannot compare", () => {
    const { dir, commit } = repo();
    expect(ci.scopeOfCheckout(undefined, dir)).toEqual({ scope: "full", why: "cannot compare with HEAD^1" });
    commit({ "ops/tool.mjs": null, "docs/tool.md": "one\ntwo\nthree\nfour\n" });
    expect(ci.scopeOfCheckout(undefined, dir).scope).toBe("full");
    commit({ "docs/tool.md": null });
    expect(ci.scopeOfCheckout(undefined, dir).scope).toBe("docs");
    const output = path.join(dir, "out");
    const run = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: output } });
    expect(run.stdout).toBe("ci scope: docs (1 document(s), nothing else)\n");
    expect(fs.readFileSync(output, "utf8")).toBe("scope=docs\n");
  });
});

describe("reusing a pull request's result on main (ops/qa/ciEvidence.mjs)", () => {
  const TREE = "a".repeat(40);
  const REPO = "o/r";
  type Get = (route: string) => Promise<unknown>;
  let ev: { evidenceName: (scope: string | undefined, tree: string) => string; findEvidence: (name: string, repo: string, get: Get) => Promise<number | null> };
  beforeAll(async () => { ev = await import(pathToFileURL(path.join(ROOT, "ops/qa/ciEvidence.mjs")).href); });

  const github = (over: { artifact?: object; run?: object; job?: object } = {}): Get => async (route) => {
    if (route.startsWith("/actions/artifacts?")) return { artifacts: [{ name: `verified-full-${TREE}`, expired: false, workflow_run: { id: 7 }, ...over.artifact }] };
    if (route === "/actions/runs/7") return { id: 7, path: ".github/workflows/ci.yml", event: "pull_request", head_repository: { full_name: REPO }, ...over.run };
    if (route === "/actions/runs/7/jobs") return { jobs: [{ name: "verify", status: "completed", conclusion: "success", ...over.job }] };
    throw new Error(`unexpected ${route}`);
  };
  const find = (get: Get) => ev.findEvidence(`verified-full-${TREE}`, REPO, get);

  it("accepts only a green verify of this workflow, from a pull request of this repository, for the same tree", async () => {
    expect(await find(github())).toBe(7);
    for (const over of [
      { artifact: { name: `verified-full-${"b".repeat(40)}` } }, { artifact: { expired: true } }, { artifact: { workflow_run: null } },
      { run: { path: ".github/workflows/other.yml" } }, { run: { event: "push" } }, { run: { event: "workflow_dispatch" } }, { run: { head_repository: { full_name: "fork/r" } } }, { run: { head_repository: null } },
      { job: { conclusion: "failure" } }, { job: { status: "in_progress", conclusion: null } }, { job: { name: "other" } }
    ]) expect(await find(github(over)), JSON.stringify(over)).toBeNull();
    expect(await find(async () => ({}))).toBeNull();
  });

  it("never lets a docs-only or Sotto-only result stand in for a full one, and no scope means full", () => {
    expect(ev.evidenceName("docs", TREE)).toBe(`verified-docs-${TREE}`);
    expect(ev.evidenceName("sotto", TREE)).toBe(`verified-sotto-${TREE}`);
    for (const scope of ["full", "", undefined]) expect(ev.evidenceName(scope, TREE)).toBe(`verified-full-${TREE}`);
    expect(() => ev.evidenceName("full", "HEAD")).toThrow("not a tree hash");
  });

  it("names the tested files by content, and never fails the job when GitHub can't be asked", () => {
    const { dir, git, commit } = repo();
    const tree = () => git("rev-parse", "HEAD^{tree}").trim();
    const run = (args: string[], env = {}) => spawnSync(process.execPath, [path.join(ROOT, "ops/qa/ciEvidence.mjs"), ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: path.join(dir, ".git/out"), ...env } });
    const before = run(["name", "full"]).stdout.trim();
    expect(before).toBe(`verified-full-${tree()}`);
    git("commit", "-q", "--allow-empty", "-m", "another commit, the same files");
    expect(run(["name", "full"]).stdout.trim()).toBe(before);
    commit({ "docs/a.md": "b" });
    expect(run(["name", "full"]).stdout.trim()).not.toBe(before);
    const out = path.join(dir, ".git/out");
    fs.rmSync(out);
    const asked = run(["find", "full"], { GITHUB_API_URL: "http://127.0.0.1:1", GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: "x" });
    expect(asked.status).toBe(0);
    expect(asked.stdout).toContain("running the checks");
    expect(fs.existsSync(out)).toBe(false);
  });
});

describe("the workflow (.github/workflows/ci.yml)", () => {
  const text = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const bodies = new Map(text.split(/\n {6}- /).slice(1).map((s) => [/^name: (.+)/.exec(s)?.[1] ?? s.split("\n")[0]!, s]));
  const when = (name: string) => /^ {8}if: "?(.+?)"?$/m.exec(bodies.get(name) ?? "")?.[1] ?? "always";
  const CHECKS = ["Install", "Preflight", "Typecheck", "Lint", "Architecture", "Test", "Build", "Craft gate"];

  it("starts `verify` for every pull request and skips a check for its scope or a reused result only", () => {
    // A path filter or a job condition would leave the required check without an answer.
    expect(text).not.toMatch(/paths(?:-ignore)?:|^ {4}if:/m);
    const reused = "!steps.evidence.outputs.verified";
    for (const name of ["Install", "Typecheck", "Test"]) expect(when(name), name).toBe(reused);
    for (const name of ["Lint", "Architecture"]) expect(when(name), name).toBe(`steps.scope.outputs.scope != 'docs' && ${reused}`);
    for (const name of ["Build", "Craft gate"]) expect(when(name), name).toBe(`steps.scope.outputs.scope != 'docs' && steps.scope.outputs.scope != 'sotto' && ${reused}`);
    expect(when("Preflight")).toBe(`(steps.scope.outputs.scope == 'docs' || steps.scope.outputs.scope == 'sotto') && ${reused}`);
    // Only the run on main may reuse a result; a pull request always runs its checks.
    expect(when("Evidence")).toBe("github.event_name == 'push'");
    for (const name of CHECKS) expect(bodies.get(name), name).not.toContain("continue-on-error");
  });

  it("saves the result last, after every check", () => {
    const names = [...bodies.keys()];
    expect(names.slice(-2)).toEqual(["Name the tested files", "Save the result for main"]);
    for (const name of names.slice(-2)) expect(when(name)).not.toMatch(/always\(\)|failure\(\)|!cancelled/);
    expect(names.indexOf("Craft gate")).toBe(names.length - 3);
  });

  it("gives each commit on main a run of its own", () => {
    expect(text).toContain("group: ci-${{ github.ref == 'refs/heads/main' && github.sha || github.ref }}");
  });
});
