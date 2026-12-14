import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

/** The docs-only CI path (ADR 0069): what may skip lint, build and craft, and that nothing else can. */
const ROOT = path.resolve(import.meta.dirname, "../../..");
const SCRIPT = path.join(ROOT, "ops/qa/ciScope.mjs");
interface Scope { scope: "docs" | "full"; why: string }
let ci: { ciScope: (files: string[]) => Scope; scopeOfCheckout: (base?: string, cwd?: string) => Scope };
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
    expect(ci.ciScope(["docs/a.md", "apps/web/src/App.tsx"])).toEqual({ scope: "full", why: "apps/web/src/App.tsx is not a document" });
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

describe("the workflow (.github/workflows/ci.yml)", () => {
  const text = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const steps = new Map(text.split(/\n {6}- /).slice(1).map((s) => [/^name: (.+)/.exec(s)?.[1] ?? s.split("\n")[0]!, /^ {8}if: (.+)$/m.exec(s)?.[1] ?? "always"]));

  it("starts `verify` for every pull request and skips lint, build and craft for documents only", () => {
    // A path filter or a job condition would leave the required check without an answer.
    expect(text).not.toMatch(/paths(?:-ignore)?:|^ {4}if:/m);
    expect(text).not.toContain("continue-on-error");
    for (const name of ["Install", "Typecheck", "Test"]) expect(steps.get(name), name).toBe("always");
    for (const name of ["Lint", "Build", "Craft gate"]) expect(steps.get(name), name).toBe("steps.scope.outputs.scope != 'docs'");
    expect(steps.get("Preflight")).toBe("steps.scope.outputs.scope == 'docs'");
  });

  it("gives each commit on main a run of its own", () => {
    expect(text).toContain("group: ci-${{ github.ref == 'refs/heads/main' && github.sha || github.ref }}");
  });
});
