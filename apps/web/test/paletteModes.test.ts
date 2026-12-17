import { describe, expect, it } from "vitest";
import { parsePaletteMode, fuzzyMatch, historyScore, recordChoice } from "../src/utils/paletteModes.ts";

describe("discovery scopes", () => {
  it("only interprets a leading prefix", () => {
    expect(parsePaletteMode(" >  tidy ")).toEqual({ mode: "commands", text: "tidy" });
    expect(parsePaletteMode("@work")).toEqual({ mode: "work", text: "work" });
    expect(parsePaletteMode("/")).toEqual({ mode: "slash", text: "" });
    expect(parsePaletteMode("my /draft")).toEqual({ mode: "all", text: "my /draft" });
  });
  it("returns ranges in the original label for compact and accented queries", () => {
    expect(fuzzyMatch("Tidy up", "td")?.ranges).toEqual([[0, 1], [2, 3]]);
    expect(fuzzyMatch("Hand off", "ho")?.ranges).toEqual([[0, 1], [5, 6]]);
    expect(fuzzyMatch("Dénsity", "den")?.ranges).toEqual([[0, 3]]);
    expect(fuzzyMatch("Usage", "gg")).toBeNull();
  });
  it("decays and bounds usage, and stores no project, thread, or search text", () => {
    let h = recordChoice([], "hand-off", 1000);
    h = recordChoice(h, "hand-off", 2000);
    expect(historyScore(h, "hand-off", 2000)).toBeGreaterThan(historyScore(h, "hand-off", 2000 + 7 * 86_400_000));
    expect(recordChoice(h, "ws-private", 3000)).toEqual(h);
    expect(recordChoice(h, "passage-private", 3000)).toEqual(h);
  });
});
