import { describe, expect, it } from "vitest";
import {
  deriveBranchName,
  deriveBranchSlug,
  deriveBranchType,
  extractIssuePrefix,
  isPlaceholderBranch,
  isPlaceholderText,
  validateBranchName
} from "../src/branchName.js";

describe("Conventional GitHub branch naming", () => {
  it("classifies all 9 Conventional types cleanly", () => {
    expect(deriveBranchType("Add mascot companion animations")).toBe("feat");
    expect(deriveBranchType("Fix Safari refresh bug on iOS")).toBe("fix");
    expect(deriveBranchType("Refactor git worktree naming")).toBe("refactor");
    expect(deriveBranchType("Update README and ADR 0011")).toBe("docs");
    expect(deriveBranchType("Add unit tests for btw endpoints")).toBe("test");
    expect(deriveBranchType("Optimize SQLite query caching")).toBe("perf");
    expect(deriveBranchType("Polish CSS hover styling in DiffDrawer")).toBe("style");
    expect(deriveBranchType("Update GitHub Actions workflow for CI")).toBe("ci");
    expect(deriveBranchType("Bump eslint and vite dependencies")).toBe("chore");
  });

  it("honors explicit Conventional prefixes like fix(auth): or feat:", () => {
    expect(deriveBranchName({ prompt: "fix(auth): stop token expiry loop" })).toBe(
      "fix/stop-token-expiry-loop"
    );
    expect(deriveBranchName({ prompt: "docs: document Mascot Lab drop-in flow" })).toBe(
      "docs/mascot-lab-drop-flow"
    );
  });

  it("strips conversational filler and avoids redundant leading type verbs", () => {
    expect(
      deriveBranchName({
        prompt: "Hey, can you please help me refactor the git worktree naming logic?"
      })
    ).toBe("refactor/git-worktree-naming-logic");

    expect(
      deriveBranchName({
        prompt: "Please fix the Safari refresh loop when locking the screen"
      })
    ).toBe("fix/safari-refresh-loop-when-locking");
  });

  it("preserves issue IDs (#42, GH-42, RIT-18) while ignoring CSS hex colors (#8b8cff)", () => {
    expect(extractIssuePrefix("Fix #42 login loop")).toBe("42");
    expect(extractIssuePrefix("Implement RIT-18 dark mode")).toBe("rit-18");
    expect(extractIssuePrefix("Add #8b8cff iris eyes to sprite")).toBeNull();
    expect(extractIssuePrefix("Use #112233 background")).toBeNull();

    expect(deriveBranchName({ prompt: "Fix #42 Safari login loop" })).toBe("fix/42-safari-login-loop");
    expect(deriveBranchName({ prompt: "Add RIT-18 dark mode toggle" })).toBe(
      "feat/rit-18-add-dark-mode-toggle"
    );
    expect(deriveBranchName({ prompt: "Add glowing #8b8cff iris eyes" })).toBe(
      "feat/add-glowing-8b8cff-iris-eyes"
    );
  });

  it("handles placeholders and clean word-boundary truncation", () => {
    expect(isPlaceholderText("New thread")).toBe(true);
    expect(isPlaceholderText("Quick task")).toBe(true);
    expect(deriveBranchName({ title: "New thread" })).toBe("chore/new-session");
    expect(deriveBranchName({ title: "New thread", prompt: "Add voice dictation shortcut" })).toBe(
      "feat/add-voice-dictation-shortcut"
    );

    const slug = deriveBranchSlug("implement supercalifragilisticexpialidocious architecture improvements", {
      type: "feat",
      maxLength: 24
    });
    expect(slug.length).toBeLessThanOrEqual(24);
    expect(slug.endsWith("-")).toBe(false);

    expect(isPlaceholderBranch("chore/new-session")).toBe(true);
    expect(isPlaceholderBranch("chore/new-session-2")).toBe(true);
    expect(isPlaceholderBranch("hub/quick-task-ab12")).toBe(true);
    expect(isPlaceholderBranch("feat/mascot-companion")).toBe(false);
  });

  it("validates Git/GitHub branch names strictly", () => {
    expect(validateBranchName("feat/mascot-companion")).toEqual({
      ok: true,
      branch: "feat/mascot-companion"
    });
    expect(validateBranchName("fix/rit-18-login_check")).toEqual({
      ok: true,
      branch: "fix/rit-18-login_check"
    });
    expect(validateBranchName("main").ok).toBe(false);
    expect(validateBranchName("master").ok).toBe(false);
    expect(validateBranchName("feat/bad space").ok).toBe(false);
    expect(validateBranchName("feat/../evil").ok).toBe(false);
    expect(validateBranchName("feat/-bad").ok).toBe(false);
    expect(validateBranchName("feat/bad.lock").ok).toBe(false);
  });
});
