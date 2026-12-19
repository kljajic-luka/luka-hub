import { describe, expect, it } from "vitest";
import { calmFailedText, calmStatus, type CalmStatusInput } from "../src/utils/calmStatus.ts";
import type { AgentActivityItem } from "../src/types.ts";

const base: CalmStatusInput = {
  streaming: false, activity: [], hasError: false, errorRecoverable: false, pendingQuestions: 0,
  isPendingGrok: false, recentlyFinished: false, changedFiles: 0
};

describe("calmStatus", () => {
  it("is idle when nothing is happening", () => {
    expect(calmStatus(base)).toEqual({ kind: "idle", text: "", announce: "" });
  });

  it("a hub that does not answer leads, even over a running run and a failure (F64)", () => {
    const hub = { text: "Mac unreachable · Last seen · Editing key.ts", announce: "Mac unreachable. Last seen · Editing key.ts" };
    expect(calmStatus({ ...base, hub, streaming: true, hasError: true, pendingQuestions: 1 })).toEqual({ kind: "unreachable", ...hub });
    expect(calmStatus({ ...base, hub: null, streaming: true }).kind).toBe("working");
  });

  it("shows a running run above everything else", () => {
    expect(calmStatus({ ...base, streaming: true, hasError: true, pendingQuestions: 2 }).kind).toBe("working");
  });

  it("keeps a failure until it is resolved, ahead of a question and done", () => {
    const status = calmStatus({ ...base, hasError: true, pendingQuestions: 1, recentlyFinished: true });
    expect(status).toEqual({ kind: "failed", text: "Failed · Run stopped", announce: "Failed. Run stopped" });
  });

  it("says a limit waits for Luka instead of calling it a failure", () => {
    expect(calmStatus({ ...base, hasError: true, errorRecoverable: true })).toMatchObject({ kind: "needs-you", text: "Needs you · Run paused" });
  });

  it("names the one waiting question and counts several", () => {
    expect(calmStatus({ ...base, pendingQuestions: 1, question: "Allow a rest day?" }).text).toBe("Needs you · Allow a rest day?");
    expect(calmStatus({ ...base, pendingQuestions: 3, question: "Allow a rest day?" }).text).toBe("Needs you · 3 questions");
    expect(calmStatus({ ...base, pendingQuestions: 1 }).text).toBe("Needs you · Answer to continue");
  });

  it("cuts a long question to one line", () => {
    const text = calmStatus({ ...base, pendingQuestions: 1, question: `${"word ".repeat(30)}` }).text;
    expect(text.length).toBeLessThanOrEqual("Needs you · ".length + 48);
    expect(text.endsWith("…")).toBe(true);
  });

  it("a question outlasts the done moment", () => {
    expect(calmStatus({ ...base, pendingQuestions: 1, recentlyFinished: true }).kind).toBe("needs-you");
  });

  it("done counts the changed files and carries an offer without announcing it", () => {
    expect(calmStatus({ ...base, recentlyFinished: true, changedFiles: 2 })).toEqual({ kind: "done", text: "Done · 2 files changed", announce: "Done. 2 files changed" });
    expect(calmStatus({ ...base, recentlyFinished: true, offer: "Done! Save what we learned?" })).toEqual({ kind: "done", text: "Done · Save what we learned?", announce: "Done" });
  });

  it("waits on Grok as work", () => {
    expect(calmStatus({ ...base, isPendingGrok: true })).toMatchObject({ kind: "working", text: "Waiting on Grok" });
  });

  it("words a failed step without saying failed twice", () => {
    const failed = { id: "1", kind: "tool", title: "Bash", detail: "npm test", status: "error" } as unknown as AgentActivityItem;
    expect(calmFailedText([failed])).toMatch(/^Failed · /);
    expect(calmFailedText([failed])).not.toMatch(/failed$/);
    expect(calmFailedText([])).toBe("Failed · Run stopped");
  });
});
