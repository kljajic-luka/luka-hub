import { describe, expect, it } from "vitest";
import type { MorningBriefRecord } from "../src/types.ts";
import { briefDateFromSearch, isRetiredAutoRunLine, lineLevel, shouldShowBrief, verdictLabel } from "../src/utils/morningBrief.ts";

function brief(overrides: Partial<MorningBriefRecord> = {}): MorningBriefRecord {
  return {
    date: "2026-12-09",
    createdAt: "2026-12-09T06:15:00Z",
    headline: "Nothing waiting on you",
    level: "ok",
    markdown: "# b",
    data: null,
    status: "pending",
    editedMarkdown: null,
    reason: null,
    verdictAt: null,
    outboxPath: null,
    pushStatus: "sent",
    pushError: null,
    pushedAt: null,
    ...overrides
  };
}

describe("morning brief card logic", () => {
  it("reads the push link's ?brief= date and ignores anything else", () => {
    expect(briefDateFromSearch("?brief=2026-12-09")).toBe("2026-12-09");
    expect(briefDateFromSearch("?brief=../../etc")).toBeNull();
    expect(briefDateFromSearch("")).toBeNull();
  });

  it("shows a pending brief until a verdict or a dismiss, and always when opened from the push", () => {
    const none = { openedDate: null, dismissedDate: null };
    expect(shouldShowBrief(null, none)).toBe(false);
    expect(shouldShowBrief(brief(), none)).toBe(true);
    expect(shouldShowBrief(brief(), { openedDate: null, dismissedDate: "2026-12-09" })).toBe(false);
    expect(shouldShowBrief(brief({ status: "approved" }), none)).toBe(false);
    expect(shouldShowBrief(brief({ status: "approved" }), { openedDate: "2026-12-09", dismissedDate: "2026-12-09" })).toBe(true);
  });

  it("hides generated ratings from archived briefs and keeps the run summary", () => {
    const lines = ["✓ A1 merged: Fixed the title", "! Day-14 verdict for F1: Fixed the title", "· Cohort K14: 2 kept & noticed"];
    expect(lines.filter((line) => !isRetiredAutoRunLine(line))).toEqual(["✓ A1 merged: Fixed the title"]);
  });

  it("labels verdicts and colours lines by their mark", () => {
    expect(verdictLabel(brief())).toBeNull();
    expect(verdictLabel(brief({ status: "rejected", reason: "noise" }))).toBe("Rejected: noise");
    expect(verdictLabel(brief({ status: "edited" }))).toBe("Edited");
    expect(lineLevel("✗ Red CI")).toBe("fail");
    expect(lineLevel("! waiting")).toBe("warn");
    expect(lineLevel("✓ merged")).toBe("ok");
    expect(lineLevel("plain")).toBeNull();
  });
});
