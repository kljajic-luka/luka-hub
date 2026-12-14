import { describe, expect, it } from "vitest";
import type { ProofReceipt } from "../src/autoRun/proof.js";
import { manifestHash, parseReviewVerdict, runReview, splitDiff, REVIEW_MAX_CHARS, type ReviewInput } from "../src/autoRun/review.js";
import { approveJson, diffFromNumstat, fakeReviewer, manifestPaths } from "./helpers/autoRunFakes.js";

/** The fail-closed pre-merge review (ADR 0032): whole diff, runner-built manifest, strict JSON. */

const receipt: ProofReceipt = {
  kind: "vitest",
  base: "base000",
  head: "head000",
  redCommit: "red0000",
  proofHash: "p".repeat(64),
  envHash: "e".repeat(64),
  node: "v22.0.0",
  invariant: "Opening the brief resumes the last thread in one tap.",
  files: ["apps/web/test/briefResume.test.ts"],
  baseResult: [{ file: "apps/web/test/briefResume.test.ts", name: "brief > resumes in one tap", status: "failed", message: "AssertionError: expected 2 to be 1" }],
  headResult: [{ file: "apps/web/test/briefResume.test.ts", name: "brief > resumes in one tap", status: "passed" }],
  controls: { base: [], head: [{ file: "apps/web/test/briefResume.test.ts", name: "brief > still lists the threads", status: "passed" }] },
  durationMs: 1200,
  at: "2026-12-09T10:00:00Z"
};

const diff = diffFromNumstat("3\t1\tapps/web/src/App.tsx\n10\t0\tapps/web/src/briefResume.ts\n12\t0\tapps/web/test/briefResume.test.ts\n");
const input = (over: Partial<ReviewInput> = {}): ReviewInput => ({
  id: "a1-x",
  worktree: "/wt",
  title: "Resume from the brief",
  body: "## What and why\nToday, when I open the brief, I have to scroll.",
  base: "base000",
  head: "head000",
  diff,
  receipt,
  redTests: [{ path: "apps/web/test/briefResume.test.ts", content: "it('resumes in one tap', () => expect(taps()).toBe(1));\n" }],
  ...over
});
const all = ["apps/web/src/App.tsx", "apps/web/src/briefResume.ts", "apps/web/test/briefResume.test.ts"];
const verdict = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ verdict: "approve", coveredFiles: all, findings: [], missing: [], counterexampleChecked: "Double tap: guarded.", ...over });

describe("diff chunks and manifest", () => {
  it("splits the whole diff into one chunk per file with its hash", () => {
    const chunks = splitDiff(`warning: noise\n${diff}`);
    expect(chunks.map((c) => c.path)).toEqual(all);
    expect(chunks[0].text.startsWith("diff --git a/apps/web/src/App.tsx")).toBe(true);
    expect(chunks.every((c) => /^[0-9a-f]{64}$/.test(c.hash))).toBe(true);
    expect(manifestHash(chunks)).not.toBe(manifestHash(chunks.slice(1)));
  });
});

describe("strict verdict", () => {
  it("accepts exactly the documented JSON", () => {
    expect(parseReviewVerdict(verdict()).verdict?.verdict).toBe("approve");
    expect(parseReviewVerdict(`  ${verdict()}\n`).verdict).toBeDefined();
  });

  it("rejects stray text, fences, unknown or missing properties and bad findings", () => {
    const err = (t: string) => parseReviewVerdict(t).error;
    expect(err(`Looks good!\n${verdict()}`)).toMatch(/not a bare JSON object/);
    expect(err("```json\n" + verdict() + "\n```")).toMatch(/not a bare JSON object/);
    expect(err(verdict({ approve: true }))).toMatch(/unknown property approve/);
    expect(err(JSON.stringify({ verdict: "approve", coveredFiles: [], findings: [], missing: [] }))).toMatch(/missing counterexampleChecked/);
    expect(err(verdict({ verdict: "lgtm" }))).toMatch(/approve, block or inconclusive/);
    expect(err(verdict({ findings: [{ path: "a", hunk: "b", consequence: "c" }] }))).toMatch(/missing evidence/);
    expect(err("{not json}")).toMatch(/not valid JSON/);
  });
});

describe("runReview", () => {
  it("approves only a complete review and binds it to base, head and manifest", async () => {
    const r = fakeReviewer();
    const out = await runReview(input(), r.reviewer, () => new Date("2026-12-09T10:00:00Z"));
    expect(out.status).toBe("approved");
    if (out.status !== "approved") return;
    expect(out.approval).toMatchObject({ base: "base000", head: "head000", coveredFiles: all, manifestHash: manifestHash(splitDiff(diff)) });
    // The prompt carries the whole diff, the receipt and the red test, and asks for the counterexample first.
    const prompt = r.prompts[0];
    expect(manifestPaths(prompt)).toEqual(all);
    for (const path of all) expect(prompt).toContain(`diff --git a/${path} b/${path}`);
    expect(prompt).toContain("AssertionError: expected 2 to be 1");
    expect(prompt).toContain("it('resumes in one tap'");
    expect(prompt).toMatch(/1\. First name one plausible user-visible counterexample/);
    expect(prompt).toMatch(/judge whether the red test captures the claimed problem/);
    expect(prompt).toMatch(/ONLY the exact paths listed in the Manifest/i);

    const qaOut = await runReview(
      input({
        receipt: {
          ...receipt,
          kind: "qa-script",
          routes: ["/?autoRuns=1"],
          runs: 2,
          audit: { ok: true, routes: ["/?autoRuns=1"], consoleErrors: 0, httpErrors: 0, overflowIssues: 0, contrastIssues: 0, screenshots: ["autoruns-1-390-dark.png"] }
        }
      }),
      r.reviewer
    );
    expect(qaOut.status).toBe("approved");
    expect(r.prompts[1]).toContain("Kind: qa-script (routes: /?autoRuns=1) — ran 2 times on base and 2 times on head");
    expect(r.prompts[1]).toContain("Screenshot audit on head (/?autoRuns=1): clean");
    expect(r.prompts[1]).toContain("Screenshot files: autoruns-1-390-dark.png.");
  });

  it("a block with findings goes back to the run", async () => {
    const finding = { path: "apps/web/src/briefResume.ts", hunk: "@@ -1 +1 @@", consequence: "A second tap opens two threads.", evidence: "No guard on line 4." };
    const out = await runReview(input(), fakeReviewer(() => ({ text: verdict({ verdict: "block", findings: [finding] }) })).reviewer);
    expect(out).toEqual({ status: "blocked", findings: [finding], counterexampleChecked: "Double tap: guarded." });
  });

  it("every other answer leaves the PR for Luka: error, timeout, bad JSON, missing coverage, inconclusive, no reviewer", async () => {
    const reason = async (reply: Parameters<typeof fakeReviewer>[0] | null, over: Partial<ReviewInput> = {}) => {
      const out = await runReview(input(over), reply ? fakeReviewer(reply).reviewer : undefined);
      expect(out.status).toBe("not-run");
      return out.status === "not-run" ? out.reason : "";
    };
    expect(await reason(null)).toBe("no reviewer is configured here");
    expect(await reason(() => ({ unavailable: "Claude's 5-hour quota is at 12% (needs 30%)" }))).toMatch(/quota is at 12%/);
    expect(await reason(() => ({ timedOut: true }))).toBe("the reviewer timed out");
    expect(await reason(() => ({ error: "exit 1" }))).toMatch(/reviewer failed: exit 1/);
    expect(
      await reason(() => {
        throw new Error("spawn claude ENOENT");
      })
    ).toMatch(/ENOENT/);
    expect(await reason(() => ({ text: `Sure! ${verdict()}` }))).toMatch(/invalid verdict/);
    // Missing coverage: the model skipped a file, or says it could not read one.
    expect(await reason(() => ({ text: verdict({ coveredFiles: all.slice(0, 2) }) }))).toMatch(/missing coverage: apps\/web\/test\/briefResume.test.ts/);
    expect(await reason(() => ({ text: verdict({ missing: ["apps/web/src/App.tsx"] }) }))).toMatch(/missing coverage: apps\/web\/src\/App.tsx/);
    // Echoing a path that was never delivered does not make it covered.
    expect(await reason(() => ({ text: verdict({ coveredFiles: [...all, "apps/server/src/auth.ts"] }) }))).toMatch(/not in the diff: apps\/server\/src\/auth.ts/);
    expect(await reason(() => ({ text: verdict({ verdict: "inconclusive", missing: ["apps/web/src/App.tsx"] }) }))).toMatch(/^inconclusive/);
    expect(await reason(() => ({ text: verdict({ verdict: "block" }) }))).toMatch(/blocked without a finding/);
    expect(await reason(() => ({ text: verdict({ findings: [{ path: "a", hunk: "b", consequence: "c", evidence: "d" }] }) }))).toMatch(/approved but listed findings/);
    expect(await reason(() => ({ text: verdict({ counterexampleChecked: " " }) }))).toMatch(/no counterexample/);
    expect(await reason(() => ({ text: approveJson(all) }), { diff: "" })).toBe("the diff is empty");
  });

  it("a diff that does not fit one review is not approved, and the reviewer is never asked", async () => {
    const r = fakeReviewer();
    const huge = diffFromNumstat("1\t1\tapps/web/src/a.ts\n").replace("+new", `+${"x".repeat(REVIEW_MAX_CHARS)}`);
    const out = await runReview(input({ diff: huge }), r.reviewer);
    expect(out).toMatchObject({ status: "not-run", reason: expect.stringContaining("do not fit one review") });
    expect(r.prompts).toHaveLength(0);
  });

  it("accepts a single markdown code fence around a valid verdict JSON without retrying", async () => {
    const r = fakeReviewer(() => ({ text: "```json\n" + verdict() + "\n```", usage: { input: 100, output: 20, durationMs: 500 } }));
    const out = await runReview(input(), r.reviewer);
    expect(out.status).toBe("approved");
    expect(r.prompts).toHaveLength(1);
  });

  it("retries once when the reviewer wraps JSON in prose or names extra non-diff files, combines usage, and still fails closed if attempt 2 is bad", async () => {
    let n = 0;
    const proseThenValid = fakeReviewer(() => {
      n += 1;
      return n === 1
        ? { text: `Here is my verdict:\n${verdict()}`, usage: { input: 50, output: 10, durationMs: 200 } }
        : { text: verdict(), usage: { input: 30, output: 15, durationMs: 150 } };
    });
    const out1 = await runReview(input(), proseThenValid.reviewer);
    expect(out1.status).toBe("approved");
    expect(proseThenValid.prompts).toHaveLength(2);
    expect(proseThenValid.prompts[1]).toContain("not a bare JSON object");
    expect(out1.usage).toEqual({ input: 80, output: 25, durationMs: 350 });

    let m = 0;
    const extraPathThenValid = fakeReviewer(() => {
      m += 1;
      return m === 1
        ? { text: verdict({ coveredFiles: [...all, "apps/web/src/hooks/useAccounts.ts"] }), usage: { input: 40, output: 12, durationMs: 100 } }
        : { text: verdict(), usage: { input: 20, output: 8, durationMs: 90 } };
    });
    const out2 = await runReview(input(), extraPathThenValid.reviewer);
    expect(out2.status).toBe("approved");
    expect(extraPathThenValid.prompts).toHaveLength(2);
    expect(extraPathThenValid.prompts[1]).toContain("not in the diff");
    expect(out2.usage).toEqual({ input: 60, output: 20, durationMs: 190 });

    const alwaysBad = fakeReviewer(() => ({ text: "Still not JSON" }));
    const out3 = await runReview(input(), alwaysBad.reviewer);
    expect(out3.status).toBe("not-run");
    expect(alwaysBad.prompts).toHaveLength(2);
  });
});
