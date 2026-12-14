import { describe, expect, it } from "vitest";
import { END_KINDS, END_RULES, runAgent, type AutoRunEndKind } from "../src/autoRun/endings.js";
import type { Finding } from "../src/autoRun/findings.js";
import { ACTION_LABEL } from "../src/autoRun/glance.js";
import { buildPage, fixDraft, type AutoRunPage, type PageInput, type PageRun } from "../src/autoRun/page.js";

/** ADR 0065, slice 4: the result block of the job page, decided on the server. */

const T0 = "2026-12-14T18:00:00.000Z";
const T1 = "2026-12-14T18:11:00.000Z";

const job = (p: Partial<Finding> = {}) => ({ id: 41, title: "The input box stays tall after I clear it", shortTitle: "Input box stays tall after clearing", status: "needs-luka", lastRunId: "a1-20261214-abc123", ...p }) as Finding;

/** A run with everything technical on it, so a leak into the block would show. */
function run(end: AutoRunEndKind | null, p: Partial<PageRun> = {}): PageRun {
  const rule = end ? END_RULES[end] : null;
  return {
    id: "a1-20261214-abc123",
    slot: 1,
    status: end ? "held" : "running",
    startedAt: T0,
    ...(end ? { finishedAt: T1 } : {}),
    finding: { id: 41, title: "F41 The input box stays tall" },
    jobTitle: "Input box stays tall after clearing",
    threadId: "thread-1",
    branch: "auto/a1-20261214-abc123",
    prUrl: "https://github.com/kljajic-luka/luka-hub/pull/248",
    mergeCommit: "feedc0de12345",
    diff: { files: 3, lines: 48 },
    reasons: ["the worktree was held at 1234abcdef"],
    notice: "The fix for F41 is in the runner (#248), see 1234abcdef.",
    proof: { status: "proved", receipt: { invariant: "The input box shrinks back when it is cleared.", base: "aaaaaaa1", head: "bbbbbbb2", files: ["apps/web/test/input.test.ts"] } } as never,
    agent: runAgent({ slot: 1 }),
    live: !end,
    canStop: !end,
    canSteer: false,
    canRevert: end === "merged",
    end: rule && end ? { kind: end, sentence: "It ended here.", group: rule.group, ...(rule.action ? { action: rule.action } : {}) } : null,
    ...p
  } as PageRun;
}

const page = (r: PageRun, p: Partial<PageInput> = {}) => buildPage({ run: r, job: job(), note: "the input box stays tall after I clear it", newer: null, waiting: null, ...p });

const BANNED = [/\bF\d+\b/, /\bA[123]\b/, /@/, /\b[0-9a-f]{7,40}\b/, /\btokens?\b/i, /\bbudget/i, /\bseats?\b/i, /\b\d+ (?:files?|lines?)\b/, /\bPR\b/, /—|–/];
const blockText = (p: AutoRunPage) => [p.title, p.by.word, p.now?.text, p.text, p.tested, p.pictures?.where, p.input.placeholder, ...p.actions.flatMap((a) => [a.label, a.confirm, a.blocked])].filter(Boolean).join("\n");

describe("every ending has its page", () => {
  const ids = (p: AutoRunPage) => p.actions.map((a) => a.id);

  it.each(END_KINDS.map((k) => [k] as const))("%s: the block carries no number, seat, commit or size, and at most one thing to do", (kind) => {
    const r = run(kind, {
      ...(kind === "pr-open" ? { status: "ready" } : {}),
      ...(kind === "merged" ? { status: "merged" } : {}),
      ...(kind === "handed-over" ? { handoff: { threadId: "t-9", at: T1 } } : {})
    });
    const p = page(r, { job: job({ status: kind === "merged" || kind === "already-fixed" ? "resolved" : "needs-luka" }) });
    for (const bad of BANNED) expect(blockText(p)).not.toMatch(bad);
    expect(blockText(p)).not.toMatch(/#\d/);
    expect(p.title.length).toBeLessThanOrEqual(90);
    expect(p.actions.length).toBeLessThanOrEqual(kind === "pr-open" ? 2 : 1);
    // Details has the rest, one press away.
    expect(p.details.map((d) => d.label)).toEqual(expect.arrayContaining(["You wrote", "Pull request", "Changes", "Proof", "Ran on", "Job"]));
    expect(p.details.find((d) => d.label === "Job")?.value).toBe("F41");
    expect(p.details.find((d) => d.label === "Pull request")).toMatchObject({ value: "#248", url: r.prUrl });
  });

  it("a fixed job says what is better, who did it and how long it took, with a quiet Undo that asks once", () => {
    const p = page(run("merged", { status: "merged", line: "The input box shrinks back when you clear it." }), { job: job({ status: "resolved" }) });
    expect(p).toMatchObject({
      title: "The input box shrinks back when you clear it",
      by: { mark: "check", word: "Merged", from: T0, to: T1 },
      actions: [{ id: "undo", label: "Undo", confirm: "Undo it?" }],
      input: { mode: "follow-up", placeholder: "Ask or change something…" }
    });
    expect(p.actions[0].primary).toBeUndefined();
  });

  it("a job nobody named yet shows Luka's words, with more room than on the card", () => {
    const p = page(run("decision", { jobTitle: "The input box stays tall after I clear…" }), { job: job({ shortTitle: null }) });
    expect(p.title).toBe("The input box stays tall after I clear it");
  });

  it("before and after, or one line on what was tested", () => {
    const pictures = { route: "/", width: 390, theme: "dark" as const, w: 260, h: 150, at: T1 };
    const seen = page(run("merged", { status: "merged", pictures }));
    expect(seen.pictures).toMatchObject({ w: 260, h: 150, where: "on the phone, dark" });
    expect(seen.pictures?.before).toMatch(/^\/api\/auto-runs\/a1-20261214-abc123\/pictures\/before\.png\?v=\d+$/);
    expect(seen.tested).toBeUndefined();
    expect(page(run("merged", { status: "merged", pictures: null })).tested).toBe("Nothing changed on screen. Tested: The input box shrinks back when it is cleared.");
    // An old run nobody took pictures for does not claim that nothing changed.
    expect(page(run("merged", { status: "merged" })).tested).toBe("Tested: The input box shrinks back when it is cleared.");
  });

  it("an undo on its way, one that waits, and one that failed", () => {
    const merged = (revert: object) => page(run("merged", { status: "merged", canRevert: (revert as { status: string }).status === "failed", revert: revert as never }));
    expect(merged({ status: "running" })).toMatchObject({ by: { mark: "spin", word: "Undoing it" }, actions: [] });
    expect(merged({ status: "ready", prUrl: "https://github.com/x/y/pull/9" })).toMatchObject({ by: { mark: "needs-you" }, actions: [{ id: "link", url: "https://github.com/x/y/pull/9" }] });
    expect(merged({ status: "failed" })).toMatchObject({ text: "The last undo did not go through.", actions: [{ id: "undo" }] });
  });

  it("already fixed names the fix, the one number Luka wants here, and offers Still happens", () => {
    const r = run("already-fixed");
    const p = page({ ...r, end: { ...r.end!, fixedBy: "#248" } }, { job: job({ status: "resolved" }) });
    expect(p).toMatchObject({ by: { mark: "check", word: "Already fixed in #248" }, actions: [{ id: "still-happens", label: "Still happens" }], input: { mode: "detail", placeholder: "What still happens?" } });
    // A fix with no pull request never shows its commit.
    const bare = page({ ...r, end: { ...r.end!, fixedBy: "1234abcdef" } }, { job: job({ status: "resolved" }) });
    expect(bare.by.word).toBe("Already fixed");
    expect(blockText(bare)).not.toContain("1234abc");
  });

  it("every job that needs Luka has its one filled button, with the card's word where both show one", () => {
    const want: Partial<Record<AutoRunEndKind, [string, string]>> = {
      protected: ["fix", "Fix it in a thread"],
      "too-large": ["fix", "Fix it in a thread"],
      decision: ["answer", ACTION_LABEL.answer],
      "cant-reproduce": ["add-detail", ACTION_LABEL["add-detail"]],
      "tries-used": ["try-again", ACTION_LABEL["try-again"]],
      "pr-open": ["merge", "Merge"]
    };
    const needing = END_KINDS.filter((k) => END_RULES[k].group === "needs-you");
    expect(needing.sort()).toEqual(Object.keys(want).sort());
    for (const kind of needing) {
      const p = page(run(kind, kind === "pr-open" ? { status: "ready" } : {}));
      expect(p.by).toEqual({ mark: "needs-you", word: "Needs you" });
      expect([p.actions[0].id, p.actions[0].label]).toEqual(want[kind]);
      expect(p.actions[0].primary).toBe(true);
    }
    expect(ids(page(run("pr-open", { status: "ready" })))).toEqual(["merge", "close"]);
  });

  it("an unproven \"already fixed\" says why, and asks what still goes wrong instead of where it happened", () => {
    const r = run("cant-reproduce");
    const why = "its test does not check: the input stays tall on iPad";
    const p = page({ ...r, end: { ...r.end!, sentence: "Two agents couldn't prove it is fixed.", claim: "already-fixed", why } });
    expect(p.text).toBe("Two agents couldn't prove it is fixed. Say what still goes wrong and where you saw it.");
    expect(p.input).toEqual({ mode: "detail", placeholder: "What still goes wrong?" });
    expect(p.details).toContainEqual({ label: "Not proven", value: "Its test does not check: the input stays tall on iPad." });
  });

  it("a decision shows the whole question and takes the answer in the same conversation", () => {
    const r = run("decision", { canSteer: true });
    const question = `${"Should the list keep your place when you come back from a thread, or start at the top? ".repeat(2)}Both fit what you wrote.`;
    const p = page({ ...r, end: { ...r.end!, question } });
    expect(p.text).toContain("Both fit what you wrote.");
    expect(p.input).toEqual({ mode: "steer", placeholder: "Your answer…" });
    // A run that never reached its agent has no conversation: the answer goes into the job.
    expect(page(run("decision")).input.mode).toBe("detail");
  });

  it("stopped, taken into a thread, and queued again", () => {
    expect(page(run("stopped"))).toMatchObject({ by: { mark: "none", word: "Stopped" }, actions: [{ id: "try-again" }], input: { mode: "detail" } });
    expect(page(run("stopped", { canSteer: true })).input.mode).toBe("steer");
    expect(page(run("handed-over", { handoff: { threadId: "t-9", at: T1 } }))).toMatchObject({ by: { word: "In a thread" }, actions: [{ id: "open-thread", threadId: "t-9" }] });
    const queued = page(run("stopped"), { job: job({ status: "queued" }) });
    expect(queued).toMatchObject({ by: { mark: "spin", word: "In line" }, text: "It starts by itself.", actions: [], input: { mode: "detail" } });
    expect(page(run("retry"), { job: job({ status: "queued" }) }).text).toBe("It ended here.");
    // "Still happens" on a job that was called fixed: it is in line like any other.
    expect(page(run("already-fixed"), { job: job({ status: "queued" }) })).toMatchObject({ title: "Input box stays tall after clearing", by: { word: "In line" }, actions: [] });
  });

  it("an older try points to the new one and offers nothing else", () => {
    const p = page(run("protected"), { job: job({ status: "building" }), newer: { threadId: "thread-2" } });
    expect(p).toMatchObject({ by: { mark: "none", word: "Tried again since" }, actions: [{ id: "latest", threadId: "thread-2" }], input: { mode: "follow-up" } });
  });

  it("while it runs: the steps, what it does now, and Stop unless it is merging", () => {
    const p = page(run(null, { phase: "checking", canSteer: true, now: { text: "Checking it at phone and Mac size.", source: "narrator" } }), { job: job({ status: "building" }) });
    expect(p).toMatchObject({ now: { text: "Checking it at phone and Mac size", steps: [expect.any(String), expect.any(String), expect.any(String)] }, actions: [{ id: "stop" }], input: { mode: "steer" } });
    expect(p.by.to).toBeUndefined();
    const merging = page(run(null, { phase: "merging", canStop: false }), { job: job({ status: "building" }) });
    expect(merging.actions[0].blocked).toBe("Merging: it can't stop in the middle of that");
    expect(merging.input.mode).toBe("follow-up");
  });
});

describe("the text a thread starts from", () => {
  it("has Luka's words and what the run found, marked as something to check", () => {
    const text = fixDraft({ title: "Gemini runs lose their work", note: "my gemini run was gone", end: { kind: "protected", sentence: "The fix is in the auto-runner itself.", detail: "The run is marked stopped before the push." }, agent: runAgent({ slot: 1 }) });
    expect(text).toContain("What I wrote:\nmy gemini run was gone");
    expect(text).toContain("What it found (check it before you build on it):\nThe run is marked stopped before the push.");
    expect(text).not.toMatch(/\bA[13]\b/);
  });
});
