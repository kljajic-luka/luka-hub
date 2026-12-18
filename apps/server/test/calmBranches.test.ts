import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Calm slice 20b (ADR 0071): the number of Calm UI branches in apps/ may only fall. A planted
 * branch proves the check fires and that its message names the fix.
 */

const ROOT = path.resolve(import.meta.dirname, "../../..");
type Result = { pass: boolean; summary: string; details?: string[] };
type Mod = { checkCalmBranches: (root: string) => Result; countCalmBranches: (root: string) => { total: number; files: Record<string, number> } };
const load = () => import(pathToFileURL(path.join(ROOT, "ops/qa/preflight.mjs")).href) as Promise<Mod>;

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function repo(files: Record<string, string>, max: number): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "calm-branches-"));
  temps.push(root);
  for (const [rel, text] of Object.entries({ ...files, "ops/qa/calm-branches.json": JSON.stringify({ max }) })) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const APP = [
  'import { useCalmUi } from "./utils/calmUi.ts";',
  "// calmUi in a comment is not a branch",
  "const calmUi = useCalmUi();",
  "export const x = calmUi ? 1 : 2;"
].join("\n");

describe("calmUi branches only fall (slice 20b)", () => {
  it("counts code that reads the switch, not imports, comments or tests", async () => {
    const { countCalmBranches } = await load();
    const root = repo({ "apps/web/src/App.tsx": APP, "apps/web/test/app.test.ts": "calmUi calmUi", "apps/ios/LukaHubUITests/A.swift": "calmUi" }, 3);
    expect(countCalmBranches(root)).toEqual({ total: 3, files: { "apps/web/src/App.tsx": 3 } });
  });

  it("fails a planted branch and names the fix", async () => {
    const { checkCalmBranches } = await load();
    const root = repo({ "apps/web/src/App.tsx": APP }, 3);
    expect(checkCalmBranches(root)).toMatchObject({ pass: true, summary: "3 calmUi branches in apps/ (stored 3, may only fall)" });
    fs.writeFileSync(path.join(root, "apps/web/src/New.tsx"), 'import { readCalmUi } from "./utils/calmUi.ts";\nexport const legacy = !readCalmUi();\n');
    const out = checkCalmBranches(root);
    expect(out.pass).toBe(false);
    expect(out.summary).toBe("4 calmUi branches in apps/, 1 over the stored 3");
    expect(out.details?.[0]).toMatch(/^Build on the Calm path only: remove the new calmUi .*Don't raise "max" in ops\/qa\/calm-branches\.json/);
    expect(out.details).toContain("apps/web/src/New.tsx: 1");
  });

  it("passes when the count falls and asks to lower the stored number", async () => {
    const { checkCalmBranches } = await load();
    const root = repo({ "apps/web/src/App.tsx": APP }, 5);
    expect(checkCalmBranches(root)).toMatchObject({ pass: true, summary: '3 calmUi branches, below the stored 5: lower "max" in ops/qa/calm-branches.json to 3' });
  });

  it("passes on the repository", async () => {
    const { checkCalmBranches, countCalmBranches } = await load();
    const stored = JSON.parse(fs.readFileSync(path.join(ROOT, "ops/qa/calm-branches.json"), "utf8")).max;
    expect(countCalmBranches(ROOT).total).toBeLessThanOrEqual(stored);
    expect(checkCalmBranches(ROOT).pass).toBe(true);
  });
});
