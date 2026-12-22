import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageList } from "../src/components/MessageList.tsx";
import { ProofPart } from "../src/features/proof/ProofPart.tsx";
import { fixPrompt, lineView, noteFor, proofLabel, proofSummary } from "../src/features/proof/proofText.ts";
import type { ProofState, ProofView } from "../src/shared/types/proof.ts";
import type { ThreadMessage } from "../src/types.ts";

const run: NonNullable<ProofView["run"]> = {
  id: "r1", command: "bash scripts/verify.sh", outcome: "passed", exitCode: 0, attempts: 1, failure: "", log: "", durationMs: 4200, confirmable: false
};
const view = (state: ProofState, over: Partial<ProofView> = {}): ProofView =>
  ({ state, reason: null, check: null, checkChanged: [], suggestions: [], waits: false, mark: "e:1", writer: null, run, ...over });
const part = (v: ProofView) => renderToStaticMarkup(createElement(ProofPart, { view: v, onOpen: () => undefined }));
const text = (html: string) => html.replace(/<[^>]+>/g, "");

describe("the hub's check on the finished line (ADR 0081)", () => {
  it("shows one state, and nothing where there is nothing to prove", () => {
    expect(part(view("none"))).toBe("");
    expect(text(part(view("proven")))).toBe("Proven");
    expect(text(part(view("proven", { run: { ...run, attempts: 2 } })))).toBe("Proven on the 2nd try");
    expect(text(part(view("proven", { run: { ...run, attempts: 3 } })))).toBe("Proven on the 3rd try");
    expect(text(part(view("failed")))).toBe("Failed");
    expect(text(part(view("unchecked", { run: null })))).toBe("Unchecked");
    expect(text(part(view("recheck")))).toBe("Needs recheck");
    expect(text(part(view("checking")))).toBe("Checking…");
    // Only a result that counts is green.
    for (const state of ["unchecked", "recheck", "checking", "failed"] as const) expect(part(view(state))).not.toContain("text-success-fg");
  });

  it("has a part only while it can say something, and Proven only while it is sure", () => {
    const [proven, failed] = [view("proven"), view("failed")];
    expect(lineView(proven, "sure", true)).toBe(proven);
    expect(lineView(proven, "sure", false)).toBeNull();
    expect(lineView(failed, "unsure", false)).toBe(failed);
    expect(lineView(failed, "old", false)).toBeNull();
    // Under a failed turn a part keeps the whole line, so an empty one must not be there.
    expect(lineView(view("none"), "sure", true)).toBeNull();
    expect(lineView(null, "sure", true)).toBeNull();
  });

  it("says beside any state that the check itself changed", () => {
    expect(text(part(view("proven", { checkChanged: ["scripts/verify.sh"] })))).toBe("Proven·Check changed");
    expect(part(view("proven", { checkChanged: ["scripts/verify.sh"] }))).toContain("The check itself changed.");
  });

  it("is on the last reply only, outside the button that opens the activity", () => {
    const reply = (id: string, at: string) => ({ id, threadId: "t1", role: "assistant", agent: "claude", content: "Done.", createdAt: at,
      metadata: { model: "claude-sonnet-5-5", durationMs: 4000, runSummary: { checks: [{ label: "tests", status: "passed" }], files: [], summary: "" } } }) as unknown as ThreadMessage;
    for (const calm of [true, false]) {
      const html = renderToStaticMarkup(createElement(MessageList, {
        messages: [reply("a1", "2026-12-11T10:00:18.000Z"), reply("a2", "2026-12-11T10:02:18.000Z")],
        calm, proof: createElement(ProofPart, { view: view("failed"), onOpen: () => undefined }),
        pendingGrokRequests: [], personas: [], busy: false, streamingMessageId: null, worktreePath: "/w",
        preserveAnchorDuringToggle: (_p: HTMLElement | null, toggle: () => void) => toggle(),
        onHandoff: async () => undefined, onCaptureFromMessage: async () => undefined, onSubmitGrokReply: async () => undefined,
        onOpenFileDiff: () => undefined, onOpenOutput: () => undefined, onAnswerQuestions: async () => undefined
      }));
      expect(html.split("data-proof=").length - 1).toBe(1);
      const footers = html.split('data-run-footer=""');
      expect(footers).toHaveLength(3);
      expect(footers[1]).not.toContain("data-proof=");
      expect(footers[2]).toContain("data-proof=");
      // The engine's own word about its tests is not on the line any more.
      expect(html).not.toContain("tests ✓");
      expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*<button/s);
    }
  });
});

describe("the sheet's words", () => {
  it("names the command and how long it took", () => {
    expect(proofSummary(view("proven"))).toBe("bash scripts/verify.sh · 4.2 s");
    expect(proofSummary(view("checking"))).toBe("bash scripts/verify.sh");
    expect(proofSummary(view("unchecked", { run: null, check: { command: "npm test", confirmedAt: "", durationMs: 1 } }))).toBe("npm test");
    expect(proofSummary(view("unchecked", { run: null }))).toMatch(/one command/);
    expect(proofLabel(view("recheck"))?.spoken).toMatch(/not about this code/);
  });

  it("asks about one exact command: a corrected one is not run as the risky one he left", () => {
    const risky = { text: "Deletes files for good.", about: "rm -rf dist && npm test", risky: true };
    expect(noteFor(risky, " rm -rf dist && npm test ")).toBe(risky);
    expect(noteFor(risky, "npm test")).toBeNull();
    const failed = { text: "The hub is restarting." };
    expect(noteFor(failed, "npm test")).toBe(failed);
  });

  it("gives the engine the first failing lines, fenced whatever they contain", () => {
    const prompt = fixPrompt({ ...run, outcome: "failed", exitCode: 1, failure: "FAIL a.test.ts\n```\nexpected 1" });
    expect(prompt).toContain("`bash scripts/verify.sh` ended with exit code 1");
    expect(prompt).toContain("````text\nFAIL a.test.ts\n```\nexpected 1\n````");
    expect(prompt).toContain("Leave the check itself as it is.");
  });
});
