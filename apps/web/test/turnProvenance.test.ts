import { describe, expect, it } from "vitest";
import { emptyDraftOrigin, notePaste, turnProvenance } from "../src/utils/turnProvenance.ts";

describe("turn provenance", () => {
  it("typed by default, voice once dictated", () => {
    expect(turnProvenance(emptyDraftOrigin())).toBe("owner_text");
    expect(turnProvenance({ dictated: true, pasted: false })).toBe("owner_voice");
  });

  it("a long paste makes the turn third_party, even when part of it was dictated", () => {
    const short = notePaste(emptyDraftOrigin(), "~/projects/luka-ai-hub");
    expect(turnProvenance(short)).toBe("owner_text");
    const long = notePaste({ dictated: true, pasted: false }, "x".repeat(400));
    expect(turnProvenance(long)).toBe("third_party");
  });
});
