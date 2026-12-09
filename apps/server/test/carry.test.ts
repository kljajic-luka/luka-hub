import { describe, expect, it } from "vitest";
// The carry script is a plain Node ops script (no types); only its pure helpers are tested here.
// @ts-expect-error untyped .mjs
import { buildPathPairs, claudeProjectKey, mapPath, rewriteText } from "../../../ops/carry.mjs";
// @ts-expect-error untyped .mjs
import { humanSize } from "../../../ops/work-mac-cleanup.mjs";

const pairs = buildPathPairs({
  oldHome: "/Users/luka",
  newHome: "/Users/mini",
  projects: "/Users/mini/projects",
  repos: [
    { path: "/Users/luka/Desktop/luka-ai-hub" },
    { path: "/Users/luka/Desktop/MaliRitam" },
    { path: "/Users/luka/luka-brain" }
  ]
});

describe("carry: path mapping between Macs", () => {
  it("moves the repos under projects and keeps the brain at ~/luka-brain", () => {
    expect(mapPath("/Users/luka/Desktop/luka-ai-hub", pairs)).toBe("/Users/mini/projects/luka-ai-hub");
    expect(mapPath("/Users/luka/Desktop/MaliRitam/ios/App.swift", pairs)).toBe("/Users/mini/projects/MaliRitam/ios/App.swift");
    expect(mapPath("/Users/luka/luka-brain", pairs)).toBe("/Users/mini/luka-brain");
  });

  it("only swaps the home directory for anything else", () => {
    expect(mapPath("/Users/luka/.claude-personal/settings.json", pairs)).toBe("/Users/mini/.claude-personal/settings.json");
    expect(mapPath("/opt/elsewhere", pairs)).toBe("/opt/elsewhere");
  });

  it("matches on a path boundary, not a string prefix", () => {
    // A sibling folder that merely starts with the repo name must not be treated as the repo.
    expect(mapPath("/Users/luka/Desktop/luka-ai-hub-slice4", pairs)).toBe("/Users/mini/Desktop/luka-ai-hub-slice4");
  });

  it("rewrites free text on a boundary and leaves unrelated text alone", () => {
    const text = 'node /Users/luka/Desktop/luka-ai-hub/ops/x.mjs and /Users/luka/Desktop/luka-ai-hub-slice4 and "/Users/luka/luka-brain"';
    expect(rewriteText(text, pairs)).toBe(
      'node /Users/mini/projects/luka-ai-hub/ops/x.mjs and /Users/mini/Desktop/luka-ai-hub-slice4 and "/Users/mini/luka-brain"'
    );
  });

  it("is a no-op when the user name stays the same and only the folder moves", () => {
    const same = buildPathPairs({ oldHome: "/Users/luka", newHome: "/Users/luka", projects: "/Users/luka/projects", repos: [{ path: "/Users/luka/Desktop/MaliRitam" }] });
    expect(rewriteText("/Users/luka/.ssh /Users/luka/Desktop/MaliRitam", same)).toBe("/Users/luka/.ssh /Users/luka/projects/MaliRitam");
  });

  it("derives Claude's memory folder name from the project path", () => {
    expect(claudeProjectKey("/Users/luka/Desktop/luka-ai-hub")).toBe("-Users-luka-Desktop-luka-ai-hub");
    expect(claudeProjectKey("/Users/luka/luka-brain")).toBe("-Users-luka-luka-brain");
    expect(claudeProjectKey("/private/tmp/luka-hub-qa-pr2-repo")).toBe("-private-tmp-luka-hub-qa-pr2-repo");
  });
});

describe("work-mac cleanup: sizes", () => {
  it("prints readable sizes", () => {
    expect(humanSize(null)).toBe("-");
    expect(humanSize(400)).toBe("1 KB");
    expect(humanSize(12_000_000)).toBe("12 MB");
    expect(humanSize(2_600_000_000)).toBe("2.6 GB");
  });
});
