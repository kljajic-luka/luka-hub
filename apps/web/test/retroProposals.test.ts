import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { proposalRung, RetroDeck } from "../src/components/RetroDeck.tsx";
import type { ReviewItemRecord } from "../src/types.ts";

function item(payload: Record<string, unknown>, title = "Reset onto a moved main"): ReviewItemRecord {
  return {
    id: "rev-1", workspaceId: "ws", threadId: "t", kind: "lesson", origin: "distill", status: "pending", title, proposedBy: "retro",
    sourceMessageId: null, createdAt: "2026-12-16T10:00:00.000Z", resolvedAt: null,
    payload: { source: "retro", mistake: "When squashing", rule: "Use merge-base", form: "lesson", receipts: [], ...payload }
  };
}

function render(it: ReviewItemRecord) {
  return renderToStaticMarkup(
    createElement(RetroDeck, {
      items: [it], busyId: null, isRepo: true, onAccept: () => undefined, onDrop: () => undefined,
      onBuildCheck: () => undefined, onSaveKickoff: () => undefined
    })
  );
}

describe("retro proposals (ADR 0072)", () => {
  it("shows a check card: kind and surface, the message as the agent sees it, the planted bug, three choices", () => {
    const html = render(item({
      rung: "check",
      whyNotDesign: "The hub does not run git.",
      check: {
        kind: "hook", surface: "ops/hooks/bashGuard.mjs", surfaceKind: "hook", surfacePath: "ops/hooks/bashGuard.mjs", rule: "deny",
        message: "Reset to git merge-base HEAD origin/main.", plantedBug: { input: "git reset --soft main", expect: "denied" }
      }
    }));
    expect(html).toContain("Check · hook");
    expect(html).toContain("ops/hooks/bashGuard.mjs");
    expect(html).toContain("Reset to git merge-base HEAD origin/main.");
    expect(html).toContain("git reset --soft main");
    expect(html).toContain("Not a design change: The hub does not run git.");
    const buttons = [...html.matchAll(/<button[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(buttons).toEqual(["Drop", "A lesson line instead", "Add this check"]);
    expect(html.match(/min-h-\[44px\]/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("shows a design card with Save the kickoff, and a lesson card that says why no check fits", () => {
    const design = render(item({ rung: "design", design: { change: "The hub never renames a running branch." } }));
    expect(design).toContain("Design change");
    expect(design).toContain("Save the kickoff");
    const prose = render(item({ rung: "prose", whyNotCheck: "Copy tone is judgement." }, "When writing copy"));
    expect(prose).toContain("No check fits: Copy tone is judgement.");
    expect(prose).toContain("Accept");
    const demoted = render(item({ rung: "prose", demotedFrom: "check", whyNotCheck: "Not a surface." }, "When x"));
    expect(demoted).toContain("Not a check yet: Not a surface.");
  });

  it("reads older retro items without a rung as lesson lines", () => {
    expect(proposalRung(item({}))).toBe("prose");
    expect(render(item({}, "When old"))).toContain("Accept");
  });
});
