import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/**
 * ADR 0072: every lesson that became a check has a planted bug here that proves the check fires,
 * and the message it gives names the fix.
 */

const ROOT = path.resolve(import.meta.dirname, "../../..");
const importMjs = <T,>(rel: string) => import(pathToFileURL(path.join(ROOT, rel)).href) as Promise<T>;

const temps: string[] = [];
function makeTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `lesson-checks-${prefix}`));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});


describe("Full checks need a fresh base (lesson of 2026-12-12)", () => {
  type Mod = {
    checkFreshBase: (root: string, opts?: { base?: string; fetch?: boolean; env?: Record<string, string> }) => { pass: boolean; skipped?: boolean; behind?: number; line: string };
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_COUNT: "0" } });

  function repoWhereMainMoved(): string {
    const dir = makeTmp("base-");
    git(dir, "init", "-q", "-b", "main");
    git(dir, "commit", "-q", "--allow-empty", "-m", "base");
    git(dir, "checkout", "-q", "-b", "feat/x");
    git(dir, "commit", "-q", "--allow-empty", "-m", "work");
    git(dir, "checkout", "-q", "main");
    git(dir, "commit", "-q", "--allow-empty", "-m", "another PR");
    git(dir, "commit", "-q", "--allow-empty", "-m", "and another");
    git(dir, "update-ref", "refs/remotes/origin/main", "main");
    git(dir, "checkout", "-q", "feat/x");
    return dir;
  }

  it("fails the planted branch that lacks two main commits, and names the merge", async () => {
    const { checkFreshBase } = await importMjs<Mod>("ops/qa/freshBase.mjs");
    const dir = repoWhereMainMoved();
    const out = checkFreshBase(dir, { fetch: false, env: {} });
    expect(out).toMatchObject({ pass: false, behind: 2 });
    expect(out.line).toContain("git fetch origin main && git merge origin/main");
    git(dir, "merge", "-q", "--no-edit", "origin/main");
    expect(checkFreshBase(dir, { fetch: false, env: {} })).toMatchObject({ pass: true });
  });

  it("skips in CI and where there is no base", async () => {
    const { checkFreshBase } = await importMjs<Mod>("ops/qa/freshBase.mjs");
    expect(checkFreshBase(repoWhereMainMoved(), { fetch: false, env: { CI: "true" } })).toMatchObject({ pass: true, skipped: true });
    expect(checkFreshBase(repoWhereMainMoved(), { base: "origin/nope", fetch: false, env: {} })).toMatchObject({ pass: true, skipped: true });
  });

  it("runs before the full checks, and not with --only", () => {
    const src = fs.readFileSync(path.join(ROOT, "ops/qa/checks.mjs"), "utf8");
    expect(src).toMatch(/if \(!o\.explicitOnly\) \{\s*const fresh = checkFreshBase\(ROOT, \{ base: o\.base \}\);[\s\S]*?if \(!fresh\.pass\) process\.exit\(1\);/);
    expect(src.indexOf("checkFreshBase(ROOT")).toBeLessThan(src.indexOf("for (let i = 0; i < o.only.length"));
  });
});
