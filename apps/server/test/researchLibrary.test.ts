import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The research library (ADR 0030). The first test is the point of it: a ledger that says
 * "built" has to keep pointing at real code.
 */

type Research = {
  checkLibrary(root?: string): string[];
  buildBrief(root?: string, opts?: { question?: string; today?: string }): string;
  scrub(text: string): string;
  addReport(root: string, opts: { file: string; slug: string; title: string; date?: string }): string;
};

const ROOT = path.resolve(import.meta.dirname, "../../..");
const SCRIPT = pathToFileURL(path.join(ROOT, "ops/research/research.mjs")).href;
const load = async () => (await import(SCRIPT)) as Research;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function library(rows: string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "research-"));
  dirs.push(root);
  const report = path.join(root, "docs/research/2027-01-01-sample");
  fs.mkdirSync(report, { recursive: true });
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/a.ts"), "export const alive = true;\n");
  fs.writeFileSync(path.join(root, "docs/research/README.md"), "| Report |\n|---|\n| [S](2027-01-01-sample/ledger.md) |\n");
  fs.writeFileSync(path.join(report, "report.pdf"), "pdf");
  fs.writeFileSync(path.join(report, "text.md"), "text\n");
  fs.writeFileSync(
    path.join(report, "ledger.md"),
    `# Sample\n\n## Claims\n\n| ID | Recommendation | Status | Evidence / why |\n|---|---|---|---|\n${rows.join("\n")}\n`
  );
  return root;
}

describe("research library", () => {
  it("every ledger in the repo still matches the code", async () => {
    const problems = (await load()).checkLibrary();
    expect(
      problems,
      "If the code moved, update the reference in the ledger. If the feature is gone, change the row's status."
    ).toEqual([]);
  });

  it("reports a reference that went stale and a status without its explanation", async () => {
    const root = library([
      "| X01 | Kept | built | `src/a.ts#export const alive` |",
      "| X02 | Renamed | built | `src/a.ts#export const dead` |",
      "| X03 | No proof | built | trust me |",
      "| X04 | Half | partial | `src/a.ts#alive` |",
      "| X05 | Later | parked | some day |",
      "| X06 | Odd | done | |"
    ]);
    const problems = (await load()).checkLibrary(root).join("\n");
    expect(problems).not.toContain("X01");
    expect(problems).toContain('X02: src/a.ts no longer contains "export const dead"');
    expect(problems).toContain("X03: built needs");
    expect(problems).toContain('X04: partial needs "Missing:');
    expect(problems).toContain('X05: parked needs "Reopen when:');
    expect(problems).toContain('X06: status "done"');
  });

  it("writes a brief that carries decisions but no names, paths or addresses", async () => {
    const { buildBrief } = await load();
    const brief = buildBrief(ROOT, { question: "Ask for luka@example.com in /Users/luka/Desktop/luka-ai-hub", today: "2030-01-01" });
    expect(brief).not.toMatch(/luka|kljajic|ritam|rhythm|\/Users\/|@[\w-]+\.\w|\.ts\.net|\bADR\b|\b(apps|packages|ops)\//i);
    expect(brief).toContain("## Already built");
    expect(brief).toContain("## Rejected");
    expect(brief).toContain("**Overdue.**");
  });

  it("removes decision numbers without breaking the sentence", async () => {
    const { scrub } = await load();
    expect(scrub("Both were built (ADR 0019, ADR 0022).")).toBe("Both were built.");
    expect(scrub("ADR 0014: no data to justify it.")).toBe("no data to justify it.");
    expect(scrub("Sync is out (ADR 0014): pair with editors.")).toBe("Sync is out: pair with editors.");
  });

  it("adds a text report with images stripped and refuses one holding a key", async () => {
    const { addReport, checkLibrary } = await load();
    const root = library(["| X01 | Kept | built | `src/a.ts#alive` |"]);
    const file = path.join(root, "new.md");
    fs.writeFileSync(file, "# New\n![x](data:image/png;base64,AAAABBBB)\n");
    const folder = addReport(root, { file, slug: "new-one", title: "New one", date: "2027-02-01" });
    const dir = path.join(root, "docs/research", folder);
    expect(fs.readFileSync(path.join(dir, "text.md"), "utf8")).toContain("data:image-removed");
    expect(gunzipSync(fs.readFileSync(path.join(dir, "report.md.gz"))).toString()).toContain("AAAABBBB");
    // Listed and complete, but not accepted until its claims are filled in.
    expect(checkLibrary(root)).toEqual([`docs/research/${folder}/ledger.md: no claims yet`]);

    fs.writeFileSync(file, `token ghp_${"a".repeat(36)}\n`);
    expect(() => addReport(root, { file, slug: "leaky", title: "Leaky" })).toThrow(/secret key/);
  });
});
