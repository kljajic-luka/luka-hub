import { describe, expect, it } from "vitest";
import { describeUnseenUpdate } from "../src/unseenUpdates.js";

describe("describeUnseenUpdate", () => {
  it("prefers the run summary and keeps it to one line", () => {
    expect(describeUnseenUpdate({
      content: "Long raw transcript that should stay hidden.",
      metadata: { runSummary: { summary: "Added the login form\nand a test.", source: "rules" } }
    })).toEqual({ kind: "review", headline: "Added the login form and a test." });
  });

  it("uses the first plain line of the reply when there is no summary", () => {
    const headline = "A".repeat(150);
    expect(describeUnseenUpdate({
      content: `**${headline}**\n\nmore`,
      metadata: null
    })).toEqual({
      kind: "review",
      headline: `${"A".repeat(139)}…`
    });
  });

  it("skips a turn that is still waiting for an answer", () => {
    expect(describeUnseenUpdate({
      content: "Which approach?",
      metadata: { questions: [{ id: "q", question: "Which approach?" }] }
    })).toBeNull();
  });

  it("shows a stopped turn from the error, interrupt, or cancel", () => {
    expect(describeUnseenUpdate({
      content: "",
      metadata: { error: "Couldn't write apps/web/src/App.tsx: permission denied" }
    })).toEqual({
      kind: "stopped",
      headline: "Couldn't write apps/web/src/App.tsx: permission denied"
    });
    expect(describeUnseenUpdate({
      content: "Half of the migration is in.",
      metadata: { interrupted: true }
    })?.headline).toBe("Half of the migration is in.");
    expect(describeUnseenUpdate({
      content: "",
      metadata: { cancelled: true }
    })).toEqual({ kind: "stopped", headline: "Stopped before it finished" });
  });
});
