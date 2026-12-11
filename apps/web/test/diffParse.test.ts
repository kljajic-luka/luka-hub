import { describe, expect, it } from "vitest";
import { parseUnifiedDiff, splitRows } from "../src/utils/diffParse.ts";

const DIFF = [
  "diff --git a/src/cache.ts b/src/cache.ts",
  "index 1111111..2222222 100644",
  "--- a/src/cache.ts",
  "+++ b/src/cache.ts",
  "@@ -1,4 +1,5 @@",
  " import { hash } from './hash';",
  "-const key = hash(repo);",
  "+const lock = await read(lockfile);",
  "+const key = hash(lock);",
  " export { key };",
  " // end",
  "@@ -20,2 +21,2 @@ function later() {",
  "-  return 1;",
  "+  return 2;",
  "   }",
  "\\ No newline at end of file",
  "diff --git a/old.md b/new.md",
  "similarity index 90%",
  "rename from old.md",
  "rename to new.md",
  "diff --git a/notes.txt b/notes.txt",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/notes.txt",
  "@@ -0,0 +1,2 @@",
  "+one",
  "+two",
  "diff --git a/logo.png b/logo.png",
  "Binary files a/logo.png and b/logo.png differ",
  ""
].join("\n");

describe("unified diff parser (ADR 0048 D3)", () => {
  const files = parseUnifiedDiff(DIFF);

  it("splits files and counts lines like numstat", () => {
    expect(files.map((f) => f.path)).toEqual(["src/cache.ts", "new.md", "notes.txt", "logo.png"]);
    expect(files[0]).toMatchObject({ additions: 3, deletions: 2 });
    expect(files[1]).toMatchObject({ oldPath: "old.md", hunks: [] });
    expect(files[2]).toMatchObject({ isNew: true, additions: 2, deletions: 0 });
    expect(files[3]!.isBinary).toBe(true);
  });

  it("numbers lines on both sides and keeps hunk headers for the server", () => {
    const [h1, h2] = files[0]!.hunks;
    expect(h1!.index).toBe(0);
    expect(h2!.header).toBe("@@ -20,2 +21,2 @@ function later() {");
    expect(h1!.lines.map((l) => [l.kind, l.oldNo, l.newNo])).toEqual([
      ["ctx", 1, 1],
      ["del", 2, null],
      ["add", null, 2],
      ["add", null, 3],
      ["ctx", 3, 4],
      ["ctx", 4, 5]
    ]);
    expect(h2!.lines.at(-1)!.kind).toBe("note");
  });

  it("changes the fingerprint when a file's diff changes", () => {
    const again = parseUnifiedDiff(DIFF.replace("return 2", "return 3"));
    expect(again[0]!.fingerprint).not.toBe(files[0]!.fingerprint);
    expect(again[2]!.fingerprint).toBe(files[2]!.fingerprint);
  });

  it("pairs deletions with the additions after them for split view", () => {
    const rows = splitRows(files[0]!.hunks[0]!);
    expect(rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([
      ["import { hash } from './hash';", "import { hash } from './hash';"],
      ["const key = hash(repo);", "const lock = await read(lockfile);"],
      [null, "const key = hash(lock);"],
      ["export { key };", "export { key };"],
      ["// end", "// end"]
    ]);
  });
});
