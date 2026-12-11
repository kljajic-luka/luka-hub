import { describe, expect, it } from "vitest";
import { filesForScope, initialScope, isViewed, splitViewFor, viewedCount, viewedKey } from "../src/utils/changesReview.ts";

const files = [{ path: "src/cache.ts" }, { path: "ci.yml" }, { path: "README.md" }];

describe("Changes review (ADR 0048 D3)", () => {
  it("Last turn shows only the files the latest turn touched", () => {
    expect(filesForScope("last", files, ["ci.yml", "gone.ts"]).map((f) => f.path)).toEqual(["ci.yml"]);
    expect(filesForScope("all", files, ["ci.yml"])).toHaveLength(3);
    expect(filesForScope("branch", files, [])).toHaveLength(3);
  });

  it("opens on Last turn, or All when the last turn left nothing uncommitted", () => {
    expect(initialScope(["ci.yml"], ["src/cache.ts", "ci.yml"])).toBe("last");
    expect(initialScope(["gone.ts"], ["src/cache.ts"])).toBe("all");
    expect(initialScope([], ["src/cache.ts"])).toBe("all");
  });

  it("splits only at a pane width of 900 px or more", () => {
    expect(splitViewFor(899)).toBe(false);
    expect(splitViewFor(900)).toBe(true);
  });

  it("a Viewed mark lapses when the file's diff changes", () => {
    const key = viewedKey("all", { path: "ci.yml" });
    const marks = { [key]: "abc" };
    expect(isViewed(marks, key, "abc")).toBe(true);
    expect(isViewed(marks, key, "abd")).toBe(false);
    expect(viewedKey("branch", { path: "ci.yml" })).not.toBe(key);
    expect(viewedKey("all", { path: "ci.yml" }, true)).not.toBe(key);
    expect(viewedCount(marks, [{ key, fingerprint: "abc" }, { key: "work:x", fingerprint: "1" }])).toEqual({ viewed: 1, total: 2 });
  });
});
