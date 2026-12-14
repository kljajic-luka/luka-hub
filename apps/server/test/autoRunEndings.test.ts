import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTurnInput, AgentTurnResult } from "../src/autoRun/agentTurn.js";
import { COVERAGE_PROMPT_HEAD } from "../src/autoRun/coverage.js";
import { END_KINDS, END_RULES, endOf, endView, resolveEnd, runAgent, type AutoRunEndKind, type EndAction, type EndGroup } from "../src/autoRun/endings.js";
import type { FindingStatus, FindingStore } from "../src/autoRun/findings.js";
import { parseRunResult } from "../src/autoRun/guardrails.js";
import { CLAUDE_SLOT, CODEX_SLOT } from "../src/autoRun/lanes.js";
import type { AutoRunRecord, AutoRunStatus } from "../src/autoRun/ledger.js";
import type { ReviewerReply } from "../src/autoRun/review.js";
import { AutoRunner, type StartBatchOptions } from "../src/autoRun/runner.js";
import {
  claudeLane,
  coverageJson,
  defaultVitest,
  fakeReviewer,
  fakeShell,
  fakeTurn,
  goodProof,
  goodResult,
  isCoveragePrompt,
  manifestPaths,
  pr,
  seedFindings,
  until,
  untilKilled,
  writes
} from "./helpers/autoRunFakes.js";

/**
 * ADR 0065: every way a run can end, as the table in
 * `docs/ideas/2026-12-13-auto-runs-glance-plan.md` lists them. One row here per row there
 * (and per ending the table does not name), each driven through the real runner with a fake
 * agent, a fake machine and a fake reviewer. A row says what Luka reads and what happens to
 * his job.
 */

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

type Script = (input: AgentTurnInput, n: number) => Promise<Partial<AgentTurnResult>> | Partial<AgentTurnResult>;
type ShellOpts = NonNullable<Parameters<typeof fakeShell>[0]>;

const numstat = "12\t3\tapps/web/src/App.tsx\n";
const testOnly = `20\t0\t${goodProof.files[0]}\n`;

interface Hub {
  runner: AutoRunner;
  findings: FindingStore;
  m: ReturnType<typeof fakeShell>;
  agent: ReturnType<typeof fakeTurn>;
  claude: ReturnType<typeof fakeTurn>;
  review: ReturnType<typeof fakeReviewer>;
}

/** A scratch hub with one job in the queue (F1: "had to scroll to find Resume"). */
function hub(o: { shell?: Partial<ShellOpts>; agent?: Script; claude?: Script; review?: (prompt: string, n: number) => ReviewerReply; reviewer?: null } = {}): Hub {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-run-endings-"));
  tmpDirs.push(repoDir);
  fs.mkdirSync(path.join(repoDir, "ops", "prompts"), { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../../../ops/prompts/autonomous-improvement.md"), path.join(repoDir, "ops", "prompts", "autonomous-improvement.md"));
  const stateDir = path.join(repoDir, ".hub");
  fs.mkdirSync(path.join(stateDir, "agy-accounts", "1"), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "agy-accounts.json"), JSON.stringify({ emails: { "1": "a1@example.com" } }));
  const m = fakeShell({ numstat, ...o.shell });
  const agent = fakeTurn(o.agent ?? writes());
  const claude = fakeTurn(o.claude ?? o.agent ?? writes());
  const review = fakeReviewer(o.review);
  const findings = seedFindings(1);
  const runner = new AutoRunner({
    repoDir,
    stateDir,
    agyBin: "agy",
    gitIdentity: { name: "Luka", email: "luka@example.com" },
    shell: m.shell,
    agentTurn: agent.turn,
    ciPollMs: 5,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    owner: "hub",
    findings,
    qaSweep: false,
    claude: claudeLane(claude.turn),
    ...(o.reviewer === null ? {} : { reviewer: review.reviewer })
  });
  return { runner, findings, m, agent, claude, review };
}

/** The result files an agent can leave when it changed nothing (the prompt's section 5). */
const said = {
  alreadyFixed: { outcome: "already-fixed", fixedBy: "1234abc", body: "The input shrinks back since the composer rewrite.", notice: "Already fixed by the composer rewrite." },
  cantReproduce: { outcome: "cant-reproduce", body: "Opened the brief ten times at 390 and 1440 px; Resume was always in view.", notice: "Could not make it happen." },
  protected: { outcome: "protected", paths: ["apps/server/src/autoRun/runner.ts"], body: "The run is marked stopped before the push is read. The fix is in the runner's publish step.", notice: "The fix is in the runner." },
  decision: { outcome: "decision", question: "Should the brief open the last thread or the newest one?", body: "Both readings fit your note. The last thread keeps your place; the newest shows what changed.", notice: "It needs your call." },
  tooLarge: { outcome: "too-large", body: "Resume is wired through six components. Moving it needs about 500 lines.", notice: "Too big for one run." }
};

/** A machine where the commit the agent names is on main and is "fix(web): … (#248)". */
const fixedIn248: Partial<ShellOpts> = {
  numstat: testOnly,
  on: (cmd, args) => {
    if (cmd !== "git") return undefined;
    const last = args[args.length - 1];
    if (args[0] === "rev-parse" && args.includes("--verify") && last === "1234abc^{commit}") return { code: 0, stdout: "1234abcdef0\n" };
    if (args[0] === "rev-parse" && args.includes("--verify") && last === "1234abcdef0^") return { code: 0, stdout: "parent0\n" };
    if (args[0] === "log" && args.includes("--format=%s")) return { code: 0, stdout: "fix(web): resume from the brief in one tap (#248)\n" };
    return undefined;
  }
};

const also = (base: Partial<ShellOpts>, on: NonNullable<ShellOpts["on"]>): Partial<ShellOpts> => ({
  ...base,
  on: (cmd, args, opts) => on(cmd, args, opts) ?? base.on?.(cmd, args, opts)
});

const block = (p: string) =>
  JSON.stringify({
    verdict: "block",
    coveredFiles: manifestPaths(p),
    findings: [{ path: "apps/web/src/App.tsx", hunk: "@@ -1 +1 @@", consequence: "A second tap opens two threads.", evidence: "No guard." }],
    missing: [],
    counterexampleChecked: "Double tap."
  });

const QUOTA = "RESOURCE_EXHAUSTED: quota exceeded";
const overTools = { overBudget: { limit: "tools" as const, ceiling: 200, used: 201 }, autopsy: "201 tool calls." };

interface Want {
  status: AutoRunStatus;
  kind: AutoRunEndKind;
  /** The sentence Luka reads, whole. */
  sentence: string | RegExp;
  group: EndGroup;
  action?: EndAction;
  /** What became of the job. */
  job: FindingStatus;
  /** Counted tries left on the job after this ending. */
  tries?: number;
  pushed?: boolean;
  detail?: RegExp;
}

interface Row {
  /** The row of the plan's table; null for an ending the table does not name. */
  row: number | null;
  name: string;
  run: (h: Hub) => Promise<AutoRunRecord>;
  hub?: Parameters<typeof hub>[0];
  want: Want;
  also?: (rec: AutoRunRecord, h: Hub) => void | Promise<void>;
}

const once = (slot = 1, o: StartBatchOptions = {}) => (h: Hub) => h.runner.runOne(slot, "", o);
/** Several tries on the same job, one after the other, on the given seats. The last one is checked. */
const tries = (...slots: number[]) => async (h: Hub) => {
  let rec: AutoRunRecord | undefined;
  for (const slot of slots) rec = await h.runner.runOne(slot, "");
  return rec as AutoRunRecord;
};

const ROWS: Row[] = [
  // ---- Row 1: merged ----
  {
    row: 1,
    name: "merged: the sentence is the result line the agent wrote",
    hub: { agent: writes({ ...goodResult, line: "Resume opens the last thread in one tap." }) },
    run: once(),
    want: { status: "merged", kind: "merged", sentence: "Resume opens the last thread in one tap", group: "fixed", job: "resolved", pushed: true },
    also: (rec) => expect(rec.line).toBe("Resume opens the last thread in one tap.")
  },
  {
    row: 1,
    name: "merged without a result line: the title stands in",
    run: once(),
    want: { status: "merged", kind: "merged", sentence: "Resume from the brief", group: "fixed", job: "resolved", pushed: true }
  },

  // ---- Row 2: already fixed, proven ----
  {
    row: 2,
    name: "already fixed: the test fails before the named commit and passes on main, and covers Luka's words",
    hub: { agent: writes(said.alreadyFixed), shell: fixedIn248 },
    run: once(),
    want: {
      status: "held",
      kind: "already-fixed",
      sentence: "Already fixed in #248",
      group: "fixed",
      action: "still-happens",
      job: "resolved",
      pushed: false,
      detail: /^The test for it failed before #248 and passes now, so nothing was changed\.$/
    },
    also: (rec, h) => {
      expect(rec.end?.fixedBy).toBe("#248");
      // The proof ran against the commit before the fix, not against main.
      expect(rec.proof).toMatchObject({ status: "proved", base: "parent0" });
      // A model that did not write the test read Luka's own words next to it.
      expect(h.review.prompts).toHaveLength(1);
      expect(h.review.prompts[0].startsWith(COVERAGE_PROMPT_HEAD)).toBe(true);
      expect(h.review.prompts[0]).toContain("had to scroll to find Resume (1)");
      expect(h.review.prompts[0]).toContain("resume from the brief in one tap (#248)");
    }
  },
  {
    row: 2,
    name: "already fixed while it worked: main moved and now passes the run's own test",
    hub: {
      shell: (() => {
        let moved = false;
        let mergeCalls = 0;
        return {
          vitest: (tree) => (moved ? defaultVitest("head") : defaultVitest(tree)),
          on: (cmd, args) => {
            if (cmd === "git" && args[0] === "merge-base" && args[1] === "--is-ancestor") return { code: mergeCalls > 0 && !moved ? 1 : 0 };
            if (cmd === "git" && args.includes("rebase") && !args.includes("--abort")) {
              moved = true;
              return { code: 0 };
            }
            if (cmd === "git" && args[0] === "merge-base" && args[1] === "origin/main") return { code: 0, stdout: moved ? "base2\n" : "base\n" };
            if (cmd === "gh" && args[1] === "merge" && ++mergeCalls === 1) return { code: 1, stderr: "the head branch is not up to date with the base branch" };
            return undefined;
          }
        } satisfies Partial<ShellOpts>;
      })()
    },
    run: once(),
    want: { status: "held", kind: "already-fixed", sentence: "Already fixed by another change", group: "fixed", action: "still-happens", job: "resolved", detail: /failed on an earlier main and passes on today's/ },
    also: (rec, h) => {
      expect(rec.proof?.status).toBe("already-satisfied");
      expect(h.review.prompts.filter(isCoveragePrompt)).toHaveLength(1);
    }
  },

  // ---- Row 3: a claim without proof goes to a different agent ----
  {
    row: 3,
    name: "could not reproduce: another agent tries",
    hub: { agent: writes(said.cantReproduce, null) },
    run: once(),
    want: { status: "held", kind: "second-opinion", sentence: "Gemini could not make it happen. Another agent tries.", group: "again", job: "queued", tries: 1, pushed: false },
    also: (rec) => expect(rec.end?.claim).toBe("cant-reproduce")
  },
  {
    row: 3,
    name: "\"already fixed\" with no test: not proven",
    hub: { agent: writes(said.alreadyFixed, null), shell: fixedIn248 },
    run: once(),
    want: { status: "held", kind: "second-opinion", sentence: "Gemini says it is already fixed but could not prove it. Another agent checks.", group: "again", job: "queued", tries: 1, detail: /Not proven: it wrote no test/ },
    also: (_rec, h) => expect(h.review.prompts).toHaveLength(0)
  },
  {
    row: 3,
    name: "\"already fixed\" but the test also passes before the named commit: not proven",
    hub: { agent: writes(said.alreadyFixed), shell: { ...fixedIn248, vitest: () => defaultVitest("head") } },
    run: once(),
    want: { status: "held", kind: "second-opinion", sentence: /could not prove it/, group: "again", job: "queued", tries: 1, detail: /Not proven: / },
    also: (rec, h) => {
      expect(rec.proof?.status).not.toBe("proved");
      expect(h.review.prompts).toHaveLength(0);
    }
  },
  {
    row: 3,
    name: "\"already fixed\" but the test covers only part of what Luka wrote: not proven",
    hub: { agent: writes(said.alreadyFixed), shell: fixedIn248, review: () => ({ text: coverageJson("partial", ["the input stays tall on iPad"]) }) },
    run: once(),
    want: { status: "held", kind: "second-opinion", sentence: /could not prove it/, group: "again", job: "queued", tries: 1, detail: /Not proven: its test does not check: the input stays tall on iPad/ }
  },
  {
    row: 10,
    name: "\"already fixed\" and the reviewer is out of usage: the job waits, and the try is not counted",
    hub: { agent: writes(said.alreadyFixed), shell: fixedIn248, review: () => ({ unavailable: "Claude has exhausted its 5-hour quota", limit: { until: "2099-01-01T12:10:00.000Z" } }) },
    run: once(),
    want: { status: "held", kind: "waiting-usage", sentence: "Claude is out of usage to check it. It starts again by itself.", group: "again", job: "queued", tries: 0, detail: /Not checked: Claude has exhausted its 5-hour quota/ },
    also: (rec) => expect(rec.end).toMatchObject({ until: "2099-01-01T12:10:00.000Z", waitsFor: "review" })
  },
  {
    row: 9,
    name: "\"already fixed\" and the check of the test gives no usable answer: another try, not a claim against the job",
    hub: { agent: writes(said.alreadyFixed), shell: fixedIn248, review: () => ({ text: "no verdict here" }) },
    run: once(),
    want: { status: "held", kind: "retry", sentence: "The check of its test could not run. Another try starts by itself.", group: "again", job: "queued", tries: 1, detail: /Not checked: / },
    also: (rec) => expect(rec.end?.claim).toBeUndefined()
  },
  {
    // F4 on 2026-12-14: the reviewer's limit ended the job as "Two agents couldn't make it happen".
    row: 10,
    name: "a second agent whose test nobody could check does not end the job",
    hub: { agent: writes(said.cantReproduce, null), claude: writes(said.alreadyFixed), shell: fixedIn248, review: () => ({ error: "You've hit your 5-hour limit", limit: {} }) },
    run: tries(1, CLAUDE_SLOT),
    want: { status: "held", kind: "waiting-usage", sentence: "Claude is out of usage to check it. It starts again by itself.", group: "again", job: "queued", tries: 1 },
    also: (rec) => expect(Date.parse(rec.end?.until ?? "")).toBeGreaterThan(Date.parse(rec.finishedAt ?? ""))
  },
  {
    row: 4,
    name: "two agents could not prove it is fixed: Luka reads why, not that nobody could make it happen",
    hub: { agent: writes(said.cantReproduce, null), claude: writes(said.alreadyFixed), shell: fixedIn248, review: () => ({ text: coverageJson("partial", ["the input stays tall on iPad"]) }) },
    run: tries(1, CLAUDE_SLOT),
    want: { status: "held", kind: "cant-reproduce", sentence: "Two agents couldn't prove it is fixed.", group: "needs-you", action: "add-detail", job: "needs-luka", tries: 2, detail: /Not proven: its test does not check: the input stays tall on iPad/ },
    also: (rec) => expect(rec.end?.why).toBe("its test does not check: the input stays tall on iPad")
  },
  {
    row: 3,
    name: "\"already fixed\" by a commit that is not on main: not proven",
    hub: {
      agent: writes(said.alreadyFixed),
      shell: also(fixedIn248, (cmd, args) => (cmd === "git" && args[0] === "merge-base" && args[1] === "--is-ancestor" && args[2] === "1234abcdef0" ? { code: 1 } : undefined))
    },
    run: once(),
    want: { status: "held", kind: "second-opinion", sentence: /could not prove it/, group: "again", job: "queued", tries: 1, detail: /Not proven: the commit it names \(1234abc\) is not on main/ }
  },
  {
    row: 3,
    name: "\"already fixed\" but the run changed more than tests: not proven",
    hub: { agent: writes(said.alreadyFixed), shell: { ...fixedIn248, numstat: `${testOnly}${numstat}` } },
    run: once(),
    want: { status: "held", kind: "second-opinion", sentence: /could not prove it/, group: "again", job: "queued", tries: 1, detail: /Not proven: it changed more than tests \(apps\/web\/src\/App\.tsx\)/ }
  },
  {
    row: 3,
    name: "an old-style \"no-change\" result reads as could not reproduce",
    hub: { agent: writes({ ...goodResult, slug: "no-change", body: "Nothing to fix here." }, null) },
    run: once(),
    want: { status: "held", kind: "second-opinion", sentence: "Gemini could not make it happen. Another agent tries.", group: "again", job: "queued", tries: 1 }
  },

  // ---- Row 4: two agents could not reproduce ----
  {
    row: 4,
    name: "two agents could not make it happen: it waits for more detail, and the second was told what the first claimed",
    hub: { agent: writes(said.cantReproduce, null) },
    run: tries(1, CLAUDE_SLOT),
    want: { status: "held", kind: "cant-reproduce", sentence: "Two agents couldn't make it happen.", group: "needs-you", action: "add-detail", job: "needs-luka", tries: 2 },
    also: (_rec, h) => {
      expect(h.agent.inputs[0].prompt).not.toContain("Earlier tries on this finding");
      const second = h.claude.inputs[0].prompt;
      expect(second).toContain("Earlier tries on this finding");
      expect(second).toContain("Gemini could not make it happen.");
    }
  },
  {
    row: 4,
    name: "the same agent twice (no other was free): the sentence does not claim two agents",
    hub: { agent: writes(said.cantReproduce, null) },
    run: tries(1, 1),
    want: { status: "held", kind: "cant-reproduce", sentence: "Gemini couldn't make it happen in two tries.", group: "needs-you", action: "add-detail", job: "needs-luka", tries: 2 }
  },
  {
    row: 4,
    name: "an unproven \"already fixed\" and then a second agent that cannot make it happen",
    hub: { agent: writes(said.alreadyFixed, null), claude: writes(said.cantReproduce, null), shell: fixedIn248 },
    run: tries(1, CLAUDE_SLOT),
    want: { status: "held", kind: "cant-reproduce", sentence: "Two agents couldn't make it happen.", group: "needs-you", action: "add-detail", job: "needs-luka", tries: 2 },
    also: (_rec, h) => expect(h.claude.inputs[0].prompt).toContain("Gemini says it is already fixed but could not prove it.")
  },

  // ---- Row 5: the fix is in a protected place ----
  {
    row: 5,
    name: "the agent says the fix is in a protected path: Luka gets the diagnosis",
    hub: { agent: writes(said.protected, null) },
    run: once(),
    want: {
      status: "held",
      kind: "protected",
      sentence: "The fix is in the auto-runner itself, which a run may not change.",
      group: "needs-you",
      action: "fix",
      job: "needs-luka",
      pushed: false,
      detail: /^The run is marked stopped before the push is read\./
    }
  },
  {
    row: 5,
    name: "\"protected\" for a path a run may change is refused: the agent gets one turn to fix the result",
    hub: {
      agent: (input, n) => writes(n === 1 ? { ...said.protected, paths: ["apps/web/src/App.tsx"] } : said.protected, null)(input)
    },
    run: once(),
    want: { status: "held", kind: "protected", sentence: "The fix is in the auto-runner itself, which a run may not change.", group: "needs-you", action: "fix", job: "needs-luka" },
    also: (_rec, h) => {
      expect(h.agent.inputs).toHaveLength(2);
      expect(h.agent.inputs[1].prompt).toContain("None of these paths is protected");
    }
  },
  {
    row: 5,
    name: "the change itself touches a protected path and repairs do not move it out",
    hub: { shell: { numstat: "5\t1\tapps/server/src/autoRun/runner.ts\n" } },
    run: once(),
    want: { status: "held", kind: "protected", sentence: "The fix is in the auto-runner itself, which a run may not change.", group: "needs-you", action: "fix", job: "needs-luka", pushed: false }
  },

  // ---- Row 6: a product decision ----
  {
    row: 6,
    name: "it needs a decision: the sentence is the one question",
    hub: { agent: writes(said.decision, null) },
    run: once(),
    want: { status: "held", kind: "decision", sentence: "Should the brief open the last thread or the newest one?", group: "needs-you", action: "answer", job: "needs-luka", pushed: false, detail: /^Both readings fit your note\./ }
  },
  {
    row: 6,
    name: "an old-style \"Needs Luka:\" result reads as a decision",
    hub: { agent: writes({ ...goodResult, slug: "no-change", body: "Needs Luka: keep the old shortcut or drop it?" }, null) },
    run: once(),
    want: { status: "held", kind: "decision", sentence: "keep the old shortcut or drop it?", group: "needs-you", action: "answer", job: "needs-luka" }
  },

  // ---- Not in the table: too big for one run (handled like row 5) ----
  {
    row: null,
    name: "too large, said by the agent",
    hub: { agent: writes(said.tooLarge, null) },
    run: once(),
    want: { status: "held", kind: "too-large", sentence: "The fix is too big for one automatic run.", group: "needs-you", action: "fix", job: "needs-luka", pushed: false, detail: /^Resume is wired through six components\./ }
  },
  {
    row: null,
    name: "too large, found by the size limits after the repairs",
    hub: { shell: { numstat: "400\t20\tapps/web/src/App.tsx\n" } },
    run: once(),
    want: { status: "held", kind: "too-large", sentence: "The fix is too big for one automatic run.", group: "needs-you", action: "fix", job: "needs-luka", pushed: false }
  },

  // ---- Row 7: a pull request is open but the gate says no ----
  {
    row: 7,
    name: "no test can show it: the change waits as a pull request",
    hub: { agent: writes(goodResult, { untestable: "Only a screenshot shows the clipped header." }) },
    run: once(),
    want: { status: "ready", kind: "pr-open", sentence: "It has no test that proves it, so the change waits for your look.", group: "needs-you", action: "look", job: "needs-luka", pushed: true }
  },
  {
    row: 7,
    name: "the review could not run",
    hub: { reviewer: null },
    run: once(),
    want: { status: "ready", kind: "pr-open", sentence: "The review could not run, so the change waits for your look.", group: "needs-you", action: "look", job: "needs-luka", pushed: true }
  },
  {
    row: 7,
    name: "the review still blocks after the repairs",
    hub: { review: (p) => ({ text: block(p) }) },
    run: once(),
    want: { status: "ready", kind: "pr-open", sentence: "The review found a problem the agent could not fix.", group: "needs-you", action: "look", job: "needs-luka", pushed: true },
    also: (rec) => expect(rec.repairs?.map((r) => r.kind)).toEqual(["review", "review"])
  },
  {
    // Live, 2026-12-14: this ended as "another try" and left its pull request next to a new one.
    row: 7,
    name: "the review sent it back and the local checks then stay red: the pull request waits, no twin starts",
    hub: {
      review: (p) => ({ text: block(p) }),
      shell: (() => {
        let opened = false;
        return {
          on: (cmd: string, args: readonly string[]) => {
            if (cmd === "gh" && args[0] === "pr" && args[1] === "create") opened = true;
            return opened && cmd === "npm" && args[0] === "run" && args[1] === "test" ? { code: 1, stdout: "Error: the suite is red" } : undefined;
          }
        };
      })()
    },
    run: once(),
    want: { status: "ready", kind: "pr-open", sentence: "It was still not right after two repairs. The change waits as a pull request.", group: "needs-you", action: "look", job: "needs-luka", pushed: true }
  },
  {
    row: 7,
    name: "the agent crashed while it answered the review, without a result: the pull request waits",
    hub: {
      review: (p) => ({ text: block(p) }),
      agent: (input, n) => {
        if (n === 1) return writes()(input);
        fs.rmSync(path.join(input.addDirs[0], "result.json"));
        return { errors: ["spawn agy EPIPE"] };
      }
    },
    run: once(),
    want: { status: "ready", kind: "pr-open", sentence: "The agent stopped before the repair was done. The change waits as a pull request.", group: "needs-you", action: "look", job: "needs-luka", pushed: true }
  },
  {
    row: 7,
    name: "merging was off for this run",
    run: once(1, { noMerge: true }),
    want: { status: "ready", kind: "pr-open", sentence: "Merging was off for this run.", group: "needs-you", action: "look", job: "needs-luka", pushed: true }
  },
  {
    // Row 15 ends here in this slice; the two repair turns on a red check come with the dispatcher.
    row: 15,
    name: "the checks on GitHub are red",
    hub: { shell: { ci: "failed" } },
    run: once(),
    want: { status: "ready", kind: "pr-open", sentence: "The checks on GitHub stayed red.", group: "needs-you", action: "look", job: "needs-luka", pushed: true }
  },

  // ---- Row 8: the result file is missing or broken ----
  {
    row: 8,
    name: "a broken result file gets one repair turn, then another try",
    hub: { agent: writes({ type: "nope" }) },
    run: once(),
    want: { status: "held", kind: "retry", sentence: "The agent left no usable result. Another try starts by itself.", group: "again", job: "queued", tries: 1, pushed: false },
    also: (rec, h) => {
      expect(h.agent.inputs).toHaveLength(2);
      expect(rec.repairs?.map((r) => r.kind)).toEqual(["result"]);
    }
  },
  {
    row: 8,
    name: "no result file at all",
    hub: { agent: () => ({}) },
    run: once(),
    want: { status: "failed", kind: "retry", sentence: "The agent left no usable result. Another try starts by itself.", group: "again", job: "queued", tries: 1 }
  },

  // ---- Row 9: crash, timeout, budget ----
  {
    row: 9,
    name: "the agent crashed",
    hub: { agent: () => ({ errors: ["spawn agy EPIPE"] }) },
    run: once(),
    want: { status: "failed", kind: "retry", sentence: "The agent stopped with an error. Another try starts by itself.", group: "again", job: "queued", tries: 1, detail: /spawn agy EPIPE/ }
  },
  {
    row: 9,
    name: "the agent timed out",
    hub: { agent: () => ({ timedOut: true, errors: ["Timed out"] }) },
    run: once(),
    want: { status: "held", kind: "retry", sentence: "The agent ran out of time. Another try starts by itself.", group: "again", job: "queued", tries: 1 }
  },
  {
    row: 9,
    name: "the agent used up its budget before it had a test",
    hub: { agent: () => ({ ...overTools, usage: { input: 700_000, output: 90_000, thinking: 0, cacheRead: 0 } }) },
    run: once(),
    want: { status: "held", kind: "retry", sentence: "The job needed more than one run may use. Another try starts by itself.", group: "again", job: "queued", tries: 1, pushed: false }
  },
  {
    row: 9,
    name: "the local checks stay red after the repairs",
    hub: { shell: { on: (cmd, args) => (cmd === "npm" && args[0] === "run" && args[1] === "typecheck" ? { code: 1, stderr: "error TS2322: Type 'string' is not assignable to type 'number'." } : undefined) } },
    run: once(),
    want: { status: "held", kind: "retry", sentence: "The checks stayed red. Another try starts by itself.", group: "again", job: "queued", tries: 1, pushed: false }
  },

  // ---- Row 10: out of usage ----
  {
    row: 10,
    name: "out of usage with nowhere to move: it waits for the reset, and the try does not count",
    hub: { agent: () => ({ errors: [QUOTA] }), claude: () => ({ errors: ["You've hit your session limit · resets 2pm"] }) },
    run: once(),
    want: { status: "failed", kind: "waiting-usage", sentence: /^(Gemini|Claude) is out of usage\. It starts again by itself\.$/, group: "again", job: "queued", tries: 0, pushed: false },
    also: (rec) => {
      expect(Date.parse(rec.end?.until ?? "")).toBeGreaterThan(Date.now());
      expect(rec.stranded).toBeDefined();
    }
  },

  // ---- Row 14: main moved ----
  {
    row: 14,
    name: "main moved and it clashes: the agent resolves it in the same conversation, then it merges",
    hub: (() => {
      let rebased = false;
      return {
        shell: {
          on: (cmd, args) => {
            if (cmd !== "git") return undefined;
            if (args[0] === "merge-base" && args[1] === "--is-ancestor") return { code: rebased ? 0 : 1 };
            if (args.includes("rebase") && !args.includes("--abort")) return { code: 1, stderr: "CONFLICT (content)" };
            if (args[0] === "diff" && args.includes("--diff-filter=U")) return { code: 0, stdout: "apps/web/src/App.tsx\n" };
            return undefined;
          }
        },
        agent: (input, n) => {
          if (n === 2) rebased = true;
          return writes()(input);
        }
      } satisfies Parameters<typeof hub>[0];
    })(),
    run: once(),
    want: { status: "merged", kind: "merged", sentence: "Resume from the brief", group: "fixed", job: "resolved", pushed: true },
    also: (rec) => expect(rec.repairs?.map((r) => r.kind)).toEqual(["conflict"])
  },

  // ---- Row 16: GitHub is down ----
  {
    // The retries with growing pauses and "Waiting for GitHub" come with the dispatcher; until
    // then a push that fails is a try that broke, and the job is tried again.
    row: 16,
    name: "the push fails: nothing is lost and another try starts",
    hub: { shell: { on: (cmd, args) => (cmd === "git" && args[0] === "push" ? { code: 128, stderr: "fatal: unable to access 'https://github.com/': Could not resolve host" } : undefined) } },
    run: once(),
    want: { status: "held", kind: "retry", sentence: "GitHub did not answer. Another try starts by itself.", group: "again", job: "queued", tries: 1 }
  },

  // ---- Row 17: Stop ----
  {
    row: 17,
    name: "Luka pressed Stop: it says Stopped and never starts again by itself",
    hub: { agent: untilKilled },
    run: async (h) => {
      const running = h.runner.runOne(1, "");
      await until(() => h.runner.ledger.runs()[0]?.phase === "building" && h.agent.inputs.length === 1);
      h.runner.stop(h.runner.ledger.runs()[0].id);
      return running;
    },
    want: { status: "stopped", kind: "stopped", sentence: "Stopped", group: "quiet", action: "try-again", job: "needs-luka", tries: 1, pushed: false },
    also: (_rec, h) => {
      // Nothing in the queue: the next start finds no job.
      expect(h.findings.claim("next-run", 1, new Date())).toBeNull();
      expect(h.findings.get(1)?.end).toBe("stopped");
    }
  },

  // ---- Row 19: the tries are used up ----
  {
    row: 19,
    name: "three tries broke: one sentence says what was tried",
    hub: {
      agent: (_input, n) => (n === 1 ? { errors: ["spawn agy EPIPE"] } : { timedOut: true, errors: ["Timed out"] }),
      claude: () => ({})
    },
    run: tries(1, 1, CLAUDE_SLOT),
    want: {
      status: "failed",
      kind: "tries-used",
      sentence: "Three tries did not get it done: a crash, a timeout and a broken result file.",
      group: "needs-you",
      action: "try-again",
      job: "needs-luka",
      tries: 3,
      detail: /./
    },
    also: (_rec, h) => {
      expect(h.findings.claim("next-run", 1, new Date())).toBeNull();
      expect(h.runner.ledger.runs().map((r) => r.end?.kind)).toEqual(["retry", "retry", "tries-used"]);
    }
  },

  // ---- Not in the table: a rehearsal ----
  {
    row: null,
    name: "a dry run pushes nothing and does not count as a try",
    run: once(1, { dryRun: true }),
    want: { status: "held", kind: "dry-run", sentence: "Dry run. Nothing was pushed.", group: "quiet", job: "queued", tries: 0, pushed: false }
  }
];

describe("every way a run can end (ADR 0065)", () => {
  it.each(ROWS.map((r) => [r.row === null ? "not in the table" : `row ${r.row}`, r.name, r] as const))("%s: %s", async (_row, _name, r) => {
    const h = hub(r.hub);
    const rec = await r.run(h);
    const view = rec.end ? endView(rec.end) : null;
    expect({ status: rec.status, kind: rec.end?.kind, group: view?.group, action: view?.action }).toEqual({
      status: r.want.status,
      kind: r.want.kind,
      group: r.want.group,
      action: r.want.action
    });
    if (typeof r.want.sentence === "string") expect(rec.end?.sentence).toBe(r.want.sentence);
    else expect(rec.end?.sentence).toMatch(r.want.sentence);
    if (r.want.detail) expect(rec.end?.detail ?? "").toMatch(r.want.detail);
    const job = h.findings.get(1);
    expect(job?.status).toBe(r.want.job);
    expect(job?.end).toBe(r.want.kind);
    expect(job?.claimRunId).toBeNull();
    if (r.want.tries !== undefined) expect(job?.attempts).toBe(r.want.tries);
    if (r.want.pushed !== undefined) expect(h.m.pushed()).toBe(r.want.pushed);
    // A sentence is one or two short plain sentences, with no code words in it.
    expect(rec.end?.sentence.length).toBeLessThanOrEqual(140);
    expect(rec.end?.sentence).not.toMatch(/[—–]|\bF\d+\b|\bA[13]\b|\b(?:held|ready|stranded|no-change|guardrails?)\b/i);
    await r.also?.(rec, h);
  });

  it("row 13: the hub restarted mid-run: the job goes back to the queue and the try does not count", async () => {
    const h = hub();
    const claimed = h.findings.claim("a1-20261213-dead00", 1, new Date());
    expect(claimed).not.toBeNull();
    h.runner.ledger.start({ id: "a1-20261213-dead00", slot: 1, lane: "day-one", finding: { id: 1, title: claimed!.title, fence: claimed!.claim.fence } });
    h.runner.ledger.update("a1-20261213-dead00", { phase: "building", owner: { pid: 2 ** 22 + 12345, kind: "hub" } });
    const [rec] = await h.runner.recoverOrphans();
    expect(rec).toMatchObject({ status: "stopped", end: { kind: "interrupted", sentence: "The hub restarted. It runs again by itself." } });
    expect(endView(rec.end!)).toMatchObject({ group: "again" });
    expect(h.findings.get(1)).toMatchObject({ status: "queued", attempts: 0, end: "interrupted" });
  });

  it("row 13: a restart with a pull request open leaves it for Luka", async () => {
    const h = hub({ shell: { on: (cmd, args) => (cmd === "gh" && args[1] === "view" && args.includes("--jq") ? { code: 0, stdout: "OPEN\t\n" } : undefined) } });
    const claimed = h.findings.claim("a1-20261213-dead01", 1, new Date())!;
    h.runner.ledger.start({ id: "a1-20261213-dead01", slot: 1, lane: "day-one", finding: { id: 1, title: claimed.title, fence: claimed.claim.fence } });
    h.runner.ledger.update("a1-20261213-dead01", { phase: "waiting-ci", prUrl: "https://github.com/kljajic-luka/luka-hub/pull/7", owner: { pid: 2 ** 22 + 12345, kind: "hub" } });
    const [rec] = await h.runner.recoverOrphans();
    expect(rec).toMatchObject({ status: "ready", end: { kind: "pr-open", sentence: "The hub restarted before the merge. The change waits as a pull request." } });
    expect(h.findings.get(1)).toMatchObject({ status: "needs-luka", end: "pr-open" });
  });

  it("row 18: Undo reverts the merge, says Undone, and the job is not queued again", async () => {
    let reverting = false;
    const h = hub({
      shell: {
        on: (cmd, args) => {
          if (!reverting || cmd !== "gh") return undefined;
          if (args[1] === "create") return { code: 0, stdout: "https://github.com/kljajic-luka/luka-hub/pull/8\n" };
          if (args[1] === "view" && args.includes("--jq")) return { code: 0, stdout: "MERGED\trevc0de\n" };
          if (args[1] === "view") return { code: 0, stdout: JSON.stringify(pr({ number: 8, labels: [{ name: "auto-run" }] })) };
          return undefined;
        }
      }
    });
    const rec = await h.runner.runOne(1, "");
    expect(rec.end?.kind).toBe("merged");
    reverting = true;
    const after = await h.runner.revert(rec.id);
    expect(after.revert?.status).toBe("merged");
    const end = endOf(after);
    expect(end).toEqual({ kind: "undone", sentence: "Undone" });
    expect(endView(end!)).toMatchObject({ group: "quiet" });
    expect(endView(end!).action).toBeUndefined();
    expect(h.findings.get(1)).toMatchObject({ status: "reverted", end: "undone" });
    expect(h.findings.claim("next-run", 1, new Date())).toBeNull();
  });

  it("not in the table: Luka closed the pull request on GitHub, so the job is parked like a Stop", async () => {
    let closed = false;
    const h = hub({
      shell: {
        ci: "failed",
        on: (cmd, args) => (closed && cmd === "gh" && args[1] === "view" && args.includes("--jq") ? { code: 0, stdout: "CLOSED\t\n" } : undefined)
      }
    });
    const rec = await h.runner.runOne(1, "");
    expect(rec.end?.kind).toBe("pr-open");
    closed = true;
    const [settled] = await h.runner.settleReadyRuns();
    expect(settled.end).toMatchObject({ kind: "closed", sentence: "You closed its pull request" });
    expect(h.findings.claim("next-run", 1, new Date())).toBeNull();
  });

  it("Luka merging a waiting pull request himself turns the job into fixed", async () => {
    let merged = false;
    const h = hub({
      shell: {
        ci: "failed",
        on: (cmd, args) => (merged && cmd === "gh" && args[1] === "view" && args.includes("--jq") ? { code: 0, stdout: "MERGED\tfeedc0de\n" } : undefined)
      }
    });
    await h.runner.runOne(1, "");
    merged = true;
    const [settled] = await h.runner.settleReadyRuns();
    expect(settled).toMatchObject({ status: "merged", end: { kind: "merged", sentence: "Resume from the brief" } });
    expect(h.findings.get(1)).toMatchObject({ status: "resolved", end: "merged" });
  });

  // ---- What Luka can do on the job page (slice 4) ----

  const ciRed = (state: { ci: string; mergeable?: string }): Partial<ShellOpts> => ({
    ci: "failed",
    on: (cmd, args) =>
      cmd === "gh" && args[1] === "view" && !args.includes("--jq") && state.ci === "SUCCESS"
        ? { code: 0, stdout: JSON.stringify(pr({ mergeable: state.mergeable ?? "MERGEABLE" })) }
        : undefined
  });

  it("Merge on the page: refused while the checks are red or it clashes, then merged, and the job is fixed", async () => {
    const state = { ci: "FAILURE" } as { ci: string; mergeable?: string };
    const h = hub({ shell: ciRed(state) });
    const rec = await h.runner.runOne(1, "");
    expect(rec).toMatchObject({ status: "ready", end: { kind: "pr-open" } });
    await expect(h.runner.mergeWaiting(rec.id)).rejects.toThrow("The checks on GitHub are red, so it can't merge. Write below what to change, or close it.");
    state.ci = "SUCCESS";
    state.mergeable = "CONFLICTING";
    await expect(h.runner.mergeWaiting(rec.id)).rejects.toThrow("It clashes with a newer change.");
    expect(h.m.calls.some((c) => c.cmd === "gh" && c.args[1] === "merge")).toBe(false);
    state.mergeable = "MERGEABLE";
    const [merged, second] = await Promise.allSettled([h.runner.mergeWaiting(rec.id), h.runner.mergeWaiting(rec.id)]);
    expect(merged).toMatchObject({ status: "fulfilled", value: { status: "merged", mergeCommit: "feedc0de", end: { kind: "merged" } } });
    expect(second).toMatchObject({ status: "rejected", reason: { message: "It is already on its way." } });
    // Never past a head nobody looked at.
    expect(h.m.calls.find((c) => c.cmd === "gh" && c.args[1] === "merge")?.args).toEqual(expect.arrayContaining(["--squash", "--match-head-commit", "abc"]));
    expect(h.findings.get(1)).toMatchObject({ status: "resolved", end: "merged" });
    await expect(h.runner.mergeWaiting(rec.id)).rejects.toThrow("Nothing waits for you here any more.");
  });

  it("Close on the page: the pull request closes and the job is parked", async () => {
    let closed = false;
    const h = hub({
      shell: {
        ci: "failed",
        on: (cmd, args) => {
          if (cmd === "gh" && args[1] === "close") return ((closed = true), { code: 0 });
          return closed && cmd === "gh" && args[1] === "view" && args.includes("--jq") ? { code: 0, stdout: "CLOSED\t\n" } : undefined;
        }
      }
    });
    const rec = await h.runner.runOne(1, "");
    expect(await h.runner.closeWaiting(rec.id)).toMatchObject({ status: "stopped", end: { kind: "closed" } });
    expect(h.findings.get(1)).toMatchObject({ status: "needs-luka", end: "closed" });
    expect(h.findings.claim("next-run", 1, new Date())).toBeNull();
  });

  it("Fix in a thread: the job leaves the list of what needs Luka and nothing starts it again", async () => {
    const h = hub({ agent: writes(said.protected) });
    const rec = await h.runner.runOne(1, "");
    expect(rec.end?.kind).toBe("protected");
    expect(h.runner.handOver(rec.id, "thread-9")).toMatchObject({ status: "held", handoff: { threadId: "thread-9" }, end: { kind: "handed-over", sentence: "You took it into a thread" } });
    expect(h.findings.get(1)).toMatchObject({ status: "needs-luka", end: "handed-over" });
    expect(h.findings.claim("next-run", 1, new Date())).toBeNull();
    // The diagnosis stays with the job.
    expect(h.runner.ledger.get(rec.id)?.end?.detail).toContain("marked stopped");
    const merged = await hub().runner.runOne(1, "");
    expect(() => h.runner.handOver(merged.id, "t")).toThrow("Unknown run.");
  });

  it("Answer: the same conversation goes on, in the same folder, after the folder was cleaned up", async () => {
    let commits = 0;
    const h = hub({
      agent: (input, n) => {
        if (n > 1) commits = 1;
        return writes(n === 1 ? said.decision : goodResult)(input);
      },
      // It changed nothing at first, so its folder and branch go right away.
      shell: { on: (cmd, args) => (cmd === "git" && args[0] === "rev-list" && args.includes("--count") && commits === 0 ? { code: 0, stdout: "0\n" } : undefined) }
    });
    const rec = await h.runner.runOne(1, "");
    expect(rec).toMatchObject({ status: "held", end: { kind: "decision" } });
    const first = h.m.calls.find((c) => c.cmd === "git" && c.args[0] === "worktree" && c.args[1] === "add")!;
    const folder = first.args.at(-2)!;
    expect(h.runner.ledger.get(rec.id)?.worktree).toBeUndefined();
    fs.rmSync(folder, { recursive: true, force: true });
    expect(h.runner.canResume(h.runner.ledger.get(rec.id)!)).toBe(true);
    const { mode, done } = h.runner.steer(rec.id, "The last one.");
    expect(mode).toBe("resumed");
    const after = await done!;
    expect(after).toMatchObject({ id: rec.id, status: "merged", end: { kind: "merged" } });
    expect(h.agent.inputs[1]).toMatchObject({ cwd: folder, conversationId: "conv-1" });
    expect(h.agent.inputs[1].prompt).toContain("The last one.");
    expect(h.findings.get(1)).toMatchObject({ status: "resolved" });
    // A finished job is not picked up again: what Luka writes now is a follow-up.
    expect(h.runner.canResume(after)).toBe(false);
    expect(() => h.runner.steer(rec.id, "And bigger.")).toThrow("This job is finished");
  });

  it("a question about a waiting change leaves the change waiting", async () => {
    const h = hub({ shell: { ci: "failed" }, agent: (input, n) => writes(n === 1 ? goodResult : said.decision, n === 1 ? goodProof : null)(input) });
    const rec = await h.runner.runOne(1, "");
    expect(rec).toMatchObject({ status: "ready", end: { kind: "pr-open" } });
    const n = h.agent.inputs.length;
    const last = await h.runner.steer(rec.id, "Why this way?").done!;
    expect(h.agent.inputs.length).toBeGreaterThan(n);
    expect(last).toMatchObject({ status: "ready", prUrl: rec.prUrl, end: { kind: "pr-open" } });
    expect(h.findings.get(1)).toMatchObject({ status: "needs-luka", end: "pr-open" });
  });

  it("asking for another try after the tries ran out starts the count again", async () => {
    const h = hub({ agent: () => ({ errors: ["spawn agy EPIPE"] }) });
    await tries(1, 1, 1)(h);
    expect(h.findings.get(1)).toMatchObject({ status: "needs-luka", end: "tries-used", attempts: 3 });
    h.findings.requeue(1, new Date(Date.now() + 1000));
    expect(h.findings.get(1)).toMatchObject({ status: "queued", attempts: 0, end: null });
    const rec = await h.runner.runOne(1, "");
    // The three earlier tries are behind the new start: this is try one again, with no "earlier tries" in its prompt.
    expect(rec.end?.kind).toBe("retry");
    expect(h.agent.inputs.at(-1)?.prompt).not.toContain("Earlier tries on this finding");
  });

  it("the table: this slice reaches the rows that need no dispatcher", () => {
    const tested = new Set([...ROWS.map((r) => r.row).filter((n): n is number => n !== null), 13, 18]);
    // Rows 11, 12, 20 and 21 are about what starts next (a picked agent that is out, nobody
    // signed in, the daily limit, the same thing added twice): they come with the dispatcher.
    expect([...tested].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 15, 16, 17, 18, 19]);
    // Every ending that has a row in the table is reached above.
    const rowsWithRule = END_KINDS.map((k) => END_RULES[k].row).filter((n): n is number => n !== null);
    for (const row of rowsWithRule) expect(tested.has(row)).toBe(true);
    const reached = new Set<AutoRunEndKind>([...ROWS.map((r) => r.want.kind), "interrupted", "undone", "closed"]);
    expect(END_KINDS.filter((k) => !reached.has(k))).toEqual(["handed-over", "superseded"]);
  });
});

describe("the ending's rules", () => {
  it("every ending has a group, and only an ending Luka can act on has a button", () => {
    for (const kind of END_KINDS) {
      const rule = END_RULES[kind];
      expect(["fixed", "needs-you", "again", "quiet"]).toContain(rule.group);
      // Needs you always offers exactly one thing to do; "again" never asks anything of Luka.
      if (rule.group === "needs-you") expect(rule.action).toBeDefined();
      if (rule.group === "again") {
        expect(rule.action).toBeUndefined();
        expect(["release", "refund"]).toContain(rule.finding);
      }
      if (rule.finding === "needs-luka") expect(rule.group).toBe("needs-you");
    }
  });

  it("rows 3, 4 and 19 differ only by what came before", () => {
    const first = resolveEnd({ cause: "unproven", claim: "cant-reproduce" }, { agent: "Claude", tries: 1, earlier: [] });
    expect(first.kind).toBe("second-opinion");
    const second = resolveEnd({ cause: "unproven", claim: "cant-reproduce" }, { agent: "Gemini", tries: 2, earlier: [{ agent: "Claude", end: first }] });
    expect(second).toMatchObject({ kind: "cant-reproduce", sentence: "Two agents couldn't make it happen." });
    // A try that broke in between does not make the next "could not reproduce" a second opinion.
    const crash = resolveEnd({ cause: "broke", how: "crash" }, { agent: "Claude", tries: 1, earlier: [] });
    expect(resolveEnd({ cause: "unproven", claim: "cant-reproduce" }, { agent: "Gemini", tries: 2, earlier: [{ agent: "Claude", end: crash }] }).kind).toBe("second-opinion");
    // The third try is the last one, whatever it was.
    const third = resolveEnd({ cause: "unproven", claim: "cant-reproduce" }, { agent: "Codex", tries: 3, earlier: [{ agent: "Claude", end: crash }, { agent: "Gemini", end: crash }] });
    expect(third).toMatchObject({ kind: "tries-used", sentence: "Three tries did not get it done: a crash (2 times) and no way to make it happen." });
  });

  it("an ending Luka has to act on never counts down to \"tries used\"", () => {
    for (const cause of [{ cause: "protected" }, { cause: "decision" }, { cause: "too-large" }, { cause: "pr-open", why: "ci" }, { cause: "stopped" }] as const) {
      expect(resolveEnd(cause, { agent: "Claude", tries: 3, earlier: [] }).kind).not.toBe("tries-used");
    }
  });
});

describe("rows written before ADR 0065 still read", () => {
  const cases: [string, Parameters<typeof endOf>[0], AutoRunEndKind, string | RegExp][] = [
    ["merged", { status: "merged", title: "Resume from the brief" }, "merged", "Resume from the brief"],
    ["merged then reverted", { status: "merged", title: "x", revert: { status: "merged" } }, "undone", "Undone"],
    ["ready", { status: "ready", reasons: ["Required check failed."], prUrl: "u" }, "pr-open", "Required check failed."],
    ["stopped", { status: "stopped", reasons: ["Stopped by Luka while the agent was working."] }, "stopped", "Stopped"],
    ["already satisfied", { status: "held", proof: { status: "already-satisfied" }, reasons: ["Already satisfied: main passes."] }, "already-fixed", "Already fixed by another change"],
    ["no change, needs Luka", { status: "held", reasons: ["The agent found nothing to change."], notice: "Needs Luka: keep or drop the shortcut?" }, "decision", "keep or drop the shortcut?"],
    ["no change", { status: "held", reasons: ["The agent found nothing to change."], notice: "Resume is already one tap." }, "cant-reproduce", "Resume is already one tap."],
    ["held for another reason", { status: "held", reasons: ["Local checks failed: typecheck."] }, "tries-used", "Local checks failed: typecheck."],
    ["dry run", { status: "held", dryRun: true, reasons: ["Dry run: nothing pushed."] }, "dry-run", "Dry run. Nothing was pushed."],
    ["stranded at a usage wall", { status: "failed", stranded: { at: "x", why: "y" }, reasons: ["Claude hit its usage limit."] }, "waiting-usage", "Claude hit its usage limit."],
    ["failed", { status: "failed", reasons: ["The agent timed out."] }, "retry", "The agent timed out."]
  ];
  it.each(cases)("%s", (_name, run, kind, sentence) => {
    const end = endOf(run);
    expect(end?.kind).toBe(kind);
    if (typeof sentence === "string") expect(end?.sentence).toBe(sentence);
    else expect(end?.sentence).toMatch(sentence);
  });

  it("a run that is still going has no ending", () => {
    expect(endOf({ status: "running" })).toBeNull();
  });
});

describe("the result file", () => {
  it("a change may carry the one line for the card", () => {
    expect(parseRunResult({ ...goodResult, line: "Resume opens the last thread in one tap." }).result?.line).toBe("Resume opens the last thread in one tap.");
    expect(parseRunResult({ ...goodResult, outcome: "change" }).result?.slug).toBe("brief-resume");
    expect(parseRunResult({ ...goodResult, line: "x".repeat(40) + " " + "y".repeat(60) }).result?.line?.length).toBeLessThanOrEqual(70);
  });

  it("each way of changing nothing is its own result", () => {
    expect(parseRunResult(said.alreadyFixed).noChange).toMatchObject({ outcome: "already-fixed", fixedBy: "1234abc" });
    expect(parseRunResult(said.cantReproduce).noChange).toMatchObject({ outcome: "cant-reproduce" });
    expect(parseRunResult(said.protected).noChange).toMatchObject({ outcome: "protected", paths: ["apps/server/src/autoRun/runner.ts"] });
    expect(parseRunResult(said.decision).noChange).toMatchObject({ outcome: "decision", question: said.decision.question });
    expect(parseRunResult(said.tooLarge).noChange).toMatchObject({ outcome: "too-large" });
  });

  it("refuses a claim that leaves out what proves it", () => {
    expect(parseRunResult({ ...said.alreadyFixed, fixedBy: "the composer PR" }).error).toMatch(/fixedBy must be the commit/);
    expect(parseRunResult({ ...said.protected, paths: [] }).error).toMatch(/paths must list/);
    expect(parseRunResult({ ...said.protected, paths: ["apps/web/src/App.tsx"] }).error).toMatch(/None of these paths is protected/);
    expect(parseRunResult({ ...said.decision, question: "" }).error).toMatch(/question is required/);
    expect(parseRunResult({ ...said.cantReproduce, body: "" }).error).toMatch(/body is required/);
    expect(parseRunResult({ ...said.cantReproduce, outcome: "gave-up" }).error).toMatch(/outcome must be/);
  });
});

describe("who ran it", () => {
  it("names the agent and model the run really used, never the model picked for chats", () => {
    expect(runAgent({ slot: 1 })).toMatchObject({ engine: "antigravity", family: "Gemini", model: "Gemini 4 Hydrogen" });
    expect(runAgent({ slot: CLAUDE_SLOT })).toMatchObject({ engine: "claude", family: "Claude", model: "Sonnet 5.5" });
    expect(runAgent({ slot: CLAUDE_SLOT, model: "opus", effort: "max" })).toMatchObject({ model: "Opus 5.5", effort: "max" });
    expect(runAgent({ slot: CODEX_SLOT, model: "gpt-6.2-sol" })).toMatchObject({ engine: "codex", family: "Codex", model: "GPT-6.2-Sol" });
  });
});
