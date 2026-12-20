import { describe, expect, it } from "vitest";
import { detectLanguage, tokenizeDiffLine } from "../src/utils/diffSyntax.ts";
import { LONG_LINE } from "../src/utils/reviewRows.ts";

describe("diff syntax highlighting (iPhone audit 21, S13)", () => {
  it("detects common languages by file extension and falls back for unknown files", () => {
    expect(detectLanguage("apps/web/src/App.tsx")).toBe("js");
    expect(detectLanguage("apps/ios/LukaHub/HubWebView.swift")).toBe("swift");
    expect(detectLanguage("apps/server/changes/freeze.py")).toBe("py");
    expect(detectLanguage("apps/web/src/styles/tokens.css")).toBe("css");
    expect(detectLanguage("package.json")).toBe("json");
    expect(detectLanguage("README.md")).toBeNull();
    expect(detectLanguage("notes.txt")).toBeNull();
  });

  it("tokenizes keywords, strings, numbers, types, and comments losslessly", () => {
    const samples: Array<[string, string]> = [
      ["src/a.ts", 'export const streak: number = 42; // "keep"'],
      ["src/b.swift", 'private func load(url: URL) -> String { return "ok" }'],
      ["src/c.py", 'def count(items): # note\n    return len(items) + 1'],
      ["src/d.css", '@media (max-width: 767px) { color: red; /* edge */ }'],
      ["src/e.json", '  "name": "luka-hub", "port": 3100, "ok": true'],
      ["src/f.sh", 'export FOO="bar" # comment'],
      ["src/g.sql", "SELECT id FROM threads WHERE active = 1 -- filter"]
    ];
    for (const [file, line] of samples) {
      const lang = detectLanguage(file);
      const tokens = tokenizeDiffLine(line, lang);
      expect(tokens.map((t) => t.text).join("")).toBe(line);
      expect(tokens.some((t) => t.kind !== "plain")).toBe(true);
    }

    const ts = tokenizeDiffLine('const label: String = "hi"; // note', "js");
    expect(ts).toContainEqual({ kind: "keyword", text: "const" });
    expect(ts).toContainEqual({ kind: "type", text: "String" });
    expect(ts).toContainEqual({ kind: "string", text: '"hi"' });
    expect(ts).toContainEqual({ kind: "comment", text: "// note" });
  });

  it("returns plain text for unknown languages or lines exceeding LONG_LINE", () => {
    expect(tokenizeDiffLine("hello world", null)).toEqual([{ kind: "plain", text: "hello world" }]);
    const huge = "const x = 1; ".repeat(Math.ceil(LONG_LINE / 10));
    expect(tokenizeDiffLine(huge, "js")).toEqual([{ kind: "plain", text: huge }]);
  });
});
