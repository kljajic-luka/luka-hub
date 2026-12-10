import { describe, expect, it } from "vitest";
import { SIDEBAR_FOLDED_KEY, readFoldedGroups, toggleFolded, writeFoldedGroups } from "../src/utils/sidebarFold.ts";

function memory(initial?: string) {
  const data = new Map<string, string>(initial === undefined ? [] : [[SIDEBAR_FOLDED_KEY, initial]]);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

describe("sidebar fold state", () => {
  it("starts with every group open", () => {
    expect([...readFoldedGroups(memory())]).toEqual([]);
    expect([...readFoldedGroups(null)]).toEqual([]);
  });

  it("toggles a group and survives a reload", () => {
    const store = memory();
    let folded = toggleFolded(readFoldedGroups(store), "done");
    folded = toggleFolded(folded, "earlier");
    writeFoldedGroups(folded, store);
    expect(store.data.get(SIDEBAR_FOLDED_KEY)).toBe('["done","earlier"]');
    const reloaded = readFoldedGroups(store);
    expect([...reloaded].sort()).toEqual(["done", "earlier"]);
    expect([...toggleFolded(reloaded, "done")]).toEqual(["earlier"]);
  });

  it("ignores broken or unknown saved values", () => {
    expect([...readFoldedGroups(memory("not json"))]).toEqual([]);
    expect([...readFoldedGroups(memory('{"a":1}'))]).toEqual([]);
    expect([...readFoldedGroups(memory('["working","bogus"]'))]).toEqual(["working"]);
  });

  it("keeps working when storage throws", () => {
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect([...readFoldedGroups(broken)]).toEqual([]);
    expect(() => writeFoldedGroups(new Set(["done"]), broken)).not.toThrow();
  });
});
