import { describe, expect, it } from "vitest";
import type { ProjectCompany, ProjectRun } from "../src/types.ts";
import { ago, checksLine, companyPollDelay, projectFromSearch, requestProjectFocus, runLabel, sweepLine, takeProjectFocus } from "../src/utils/company.ts";

const now = Date.parse("2026-12-11T07:30:00Z");
const run: ProjectRun = { id: "r", findingId: 1, title: "t", status: "ready", startedAt: "2026-12-11T07:00:00Z" };
const project: ProjectCompany = { id: "maliritam", name: "Mali Ritam", repo: "o/r", sweep: null, proposals: [], more: 0, queued: [], waiting: null, runs: [], canRun: true };

describe("the project card's words", () => {
  it("says when main was last swept, and why a sweep failed", () => {
    expect(sweepLine(null)).toBe("No sweep has run yet.");
    expect(sweepLine({ status: "done", at: "2026-12-11T02:30:00Z", sha: "3a83943a6bf4" }, now)).toBe("Swept main of 3a83943 5 h ago");
    expect(sweepLine({ status: "failed", at: "2026-12-11T07:29:00Z", reason: "No simulator." }, now)).toBe("The last sweep failed 1 min ago: No simulator.");
    expect(ago("2026-12-08T07:30:00Z", now)).toBe("3 days ago");
  });

  it("sums up a run's checks", () => {
    const screens = { compared: 53, added: 0, missing: 0, changed: [{ name: "home.png", changed: 0.02 }] };
    expect(checksLine({ gate: "passed", tests: "passed", stillFailing: 1, screens })).toBe("Checks passed · 1 of 53 screens changed · 1 already failing on main");
    expect(checksLine({ gate: "failed", tests: "failed", stillFailing: 0, screens: { compared: 0, added: 0, missing: 0, changed: [] } })).toBe("The project's gate failed");
    expect(runLabel(run)).toBe("Ready for your merge");
    expect(runLabel({ ...run, status: "working", step: "Testing main" })).toBe("Testing main");
  });

  it("polls quickly only while something moves", () => {
    expect(companyPollDelay([project])).toBe(300_000);
    expect(companyPollDelay([{ ...project, runs: [{ ...run, status: "working" }] }])).toBe(10_000);
    expect(companyPollDelay([{ ...project, queued: [{ id: 1, title: "t" }] }])).toBe(10_000);
  });

  it("focuses the linked project once", () => {
    expect(projectFromSearch("?project=maliritam")).toBe("maliritam");
    expect(projectFromSearch("?project=../x")).toBeNull();
    const target = new EventTarget();
    Object.assign(globalThis, { window: target });
    try {
      requestProjectFocus("maliritam");
      expect(takeProjectFocus("hub")).toBe(false);
      expect(takeProjectFocus("maliritam")).toBe(true);
      expect(takeProjectFocus("maliritam")).toBe(false);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
});
