import { describe, expect, it } from "vitest";
import type { AutoRunEndKind } from "../src/autoRun/endings.js";
import { END_RULES, runAgent } from "../src/autoRun/endings.js";
import type { Finding } from "../src/autoRun/findings.js";
import { buildGlance, cardText, GLANCE_MAX_PRESS, GLANCE_MAX_WORDS, glancePressables, glanceWords, type GlanceInput, type GlanceRun } from "../src/autoRun/glance.js";
import { CLAUDE_SLOT } from "../src/autoRun/lanes.js";

/** ADR 0065, look B: the card under the pill, decided on the server. */

const NOW = "2026-12-14T19:00:00.000Z";
const at = (minutesAgo: number) => new Date(Date.parse(NOW) - minutesAgo * 60_000).toISOString();

let seq = 0;
function job(p: Partial<Finding> & { title: string }): Finding {
  seq += 1;
  return {
    id: seq,
    journey: "/",
    action: p.title,
    stateClass: "any",
    invariant: "friction",
    route: "/",
    source: "luka",
    status: "queued",
    proofKind: "vitest",
    impact: 4,
    frequency: 1,
    confidence: 5,
    effort: 3,
    score: 6,
    invariantHint: null,
    outcome: null,
    end: null,
    shortTitle: null,
    triesFrom: at(600),
    pick: null,
    autoStart: true,
    claimRunId: null,
    claimSlot: null,
    fence: 0,
    leaseUntil: null,
    attempts: 0,
    lastRunId: null,
    createdAt: at(600),
    updatedAt: at(600),
    closedAt: null,
    ...p
  } as Finding;
}

function run(p: { id: string; slot?: number; phase?: GlanceRun["phase"]; end?: AutoRunEndKind; started: number; finished?: number; job?: Finding; line?: string; title?: string; now?: GlanceRun["now"]; dryRun?: boolean }): GlanceRun {
  const rule = p.end ? END_RULES[p.end] : null;
  return {
    id: p.id,
    status: p.end ? "merged" : "running",
    ...(p.phase ? { phase: p.phase } : {}),
    startedAt: at(p.started),
    ...(p.finished !== undefined ? { finishedAt: at(p.finished) } : {}),
    ...(p.dryRun ? { dryRun: true } : {}),
    ...(p.title ? { title: p.title } : {}),
    ...(p.line ? { line: p.line } : {}),
    ...(p.job ? { finding: { id: p.job.id, title: p.job.title }, jobTitle: p.job.shortTitle ?? p.job.title } : {}),
    threadId: `thread-${p.id}`,
    agent: runAgent({ slot: p.slot ?? 1 }),
    end: rule && p.end ? { kind: p.end, sentence: "It ended.", group: rule.group, ...(rule.action ? { action: rule.action } : {}) } : null,
    ...(p.now ? { now: p.now } : {})
  };
}

function input(p: Partial<GlanceInput>): GlanceInput {
  return {
    runs: [],
    needsLuka: [],
    queued: [],
    queuedTotal: p.queued?.length ?? 0,
    found: 0,
    paused: false,
    waiting: null,
    threadOf: (f) => (f.lastRunId ? `thread-${f.lastRunId}` : undefined),
    dayOf: (iso) => {
      const age = Date.parse(NOW) - Date.parse(iso);
      return age < 12 * 3_600_000 ? "today" : age < 36 * 3_600_000 ? "yesterday" : "earlier";
    },
    ...p
  };
}

const BANNED = [/#\d/, /\bF\d+\b/, /\bA[123]\b/, /@/, /\b[0-9a-f]{7,40}\b/, /\btokens?\b/i, /\bbudget/i, /\bseats?\b/i, /\bcap\b/i, /\+\d+/, /\bPR\b/];

/** The picture: one job running, one that needs Luka, three fixed today and two yesterday. */
function picture(): GlanceInput {
  const running = job({ title: "Input box stays tall after clearing", shortTitle: "Input box stays tall after clearing", status: "building" });
  const need = job({
    title: "Gemini runs lose their finished work",
    shortTitle: "Gemini runs lose their finished work",
    status: "needs-luka",
    end: "protected",
    outcome: "The fix is in the auto-runner itself.",
    lastRunId: "r-need"
  });
  const fixed = ["Claude usage retries by itself", "Threads keep their own model", "Picking Claude refreshes usage"].map((t) => job({ title: t, shortTitle: t, status: "resolved", end: "merged" }));
  const old = ["Search keeps the last filter", "Resume is one tap away"].map((t) => job({ title: t, shortTitle: t, status: "resolved", end: "merged" }));
  return input({
    runs: [
      run({ id: "r-live", phase: "checking", started: 6, job: running, now: { text: "Checking it at phone and Mac size.", source: "narrator" } }),
      run({ id: "r-need", end: "protected", started: 90, finished: 80, job: need }),
      ...fixed.map((f, i) => run({ id: `r-f${i}`, slot: CLAUDE_SLOT, end: "merged", started: 100 + i * 60, finished: 95 + i * 60, job: f })),
      ...old.map((f, i) => run({ id: `r-o${i}`, end: "merged", started: 1500 + i * 60, finished: 1490 + i * 60, job: f }))
    ],
    needsLuka: [need]
  });
}

describe("the Auto-runs card (ADR 0065, look B)", () => {
  it("draws the picture: the running job, what needs Luka, one line per day", () => {
    const g = buildGlance(picture());
    // The pill says the heaviest thing: a job that waits for Luka outranks the one building.
    expect(g.pill).toEqual({ state: "needs-you", label: "Needs you", short: "" });
    expect(buildGlance({ ...picture(), needsLuka: [] }).pill).toEqual({ state: "building", label: "1 building", short: "1" });
    expect(g.calm).toBeNull();
    expect(g.running).toHaveLength(1);
    expect(g.running[0]).toMatchObject({
      title: "Input box stays tall after clearing",
      now: "Checking it at phone and Mac size",
      step: 1,
      steps: ["Built", "Checking", "Merge"],
      threadId: "thread-r-live",
      agent: { model: "Gemini 4 Hydrogen" }
    });
    expect(g.needsYou).toEqual([
      expect.objectContaining({ title: "Gemini runs lose their finished work", why: "The fix is in the auto-runner itself", action: "fix", label: "Fix", threadId: "thread-r-need" })
    ]);
    expect(g.days.map((d) => d.label)).toEqual(["3 fixed today", "2 fixed yesterday"]);
    expect(g.days[0].jobs.map((j) => j.title)).toEqual(["Claude usage retries by itself", "Threads keep their own model", "Picking Claude refreshes usage"]);
    expect(g.days[0].jobs[0]).toMatchObject({ agent: { family: "Claude" }, threadId: "thread-r-f0" });
    // A job that needs Luka is said once, in its own place, never again in a day.
    expect(g.days.flatMap((d) => d.jobs).some((j) => /Gemini runs/.test(j.title))).toBe(false);
  });

  it("stays under 60 words and 8 things to press at rest, and never says what is banned from the card", () => {
    const g = buildGlance(picture());
    const words = glanceWords(g);
    expect(words.length).toBeLessThanOrEqual(60);
    // The picture is exactly at the limit: the job, Pause, the row and its Fix, two days, the input, the chip.
    expect(glancePressables(g)).toBe(8);
    const text = words.join(" ");
    for (const banned of BANNED) expect(text).not.toMatch(banned);
  });

  it("a reason that is too long keeps its first whole clause; a question is cut at a word", () => {
    const need = (outcome: string, end: "protected" | "decision") => buildGlance(input({ needsLuka: [job({ title: "A job", status: "needs-luka", end, outcome })] })).needsYou[0].why;
    // The ending's own sentence, as the picture shows it.
    expect(need("The fix is in the auto-runner itself, which a run may not change.", "protected")).toBe("The fix is in the auto-runner itself");
    expect(need("Should the input shrink at once, or after a short pause?", "decision")).toBe("Should the input shrink at once, or after a short pause?");
    expect(need("Should the input shrink back to one line at once, or only after a short pause of a second?", "decision")).toBe("Should the input shrink back to one line at once, or…");
    expect(need("Gemini couldn't make it happen in two tries.", "decision")).toBe("Gemini couldn't make it happen in two tries");
  });

  it("a busy moment sheds its least important lines first, so the limits hold in code", () => {
    const need = (t: string) => job({ title: t, status: "needs-luka", end: "decision", outcome: "Two ways to fix it, and both of them change how the picker reads on the phone." });
    const done = (id: string, ago: number, t: string) => run({ id, end: "merged", started: ago + 5, finished: ago, job: job({ title: t, status: "resolved" }) });
    const busy = buildGlance(
      input({
        runs: [
          run({ id: "live1", phase: "checking", started: 9, title: "Input box stays tall after clearing", now: { text: "Checking it at phone and Mac size, in light and in dark, twice over.", source: "narrator" } }),
          run({ id: "live2", slot: CLAUDE_SLOT, phase: "building", started: 4, title: "Search forgets my last filter" }),
          run({ id: "live3", slot: 3, phase: "building", started: 2, title: "Threads keep their own model" }),
          done("d1", 60, "Claude usage retries by itself"),
          done("d2", 1500, "Headers fit on small phones")
        ],
        needsLuka: [need("Gemini runs lose their finished work"), need("Sign in loops on the phone"), need("Third thing waits")],
        queued: [job({ title: "A job in line" })],
        found: 4
      })
    );
    expect(glanceWords(busy).length).toBeLessThanOrEqual(GLANCE_MAX_WORDS);
    expect(glancePressables(busy)).toBeLessThanOrEqual(GLANCE_MAX_PRESS);
    // What stays: the first job on top and the first thing that needs Luka. What folds: the rest.
    expect(busy.running[0].runId).toBe("live1");
    expect(busy.needsYou).toHaveLength(1);
    expect(busy.moreNeedYou).toBe(2);
    expect(busy.otherNeeds.map((n) => n.title)).toEqual(["Sign in loops on the phone", "Third thing waits"]);
    expect(busy.days.map((d) => d.day)).not.toContain("yesterday");
    expect(busy.found).toBe(0);
    expect(busy.running.length + busy.moreRunning).toBe(3);
    // The pill still counts everything.
    expect(busy.pill).toMatchObject({ state: "needs-you", short: "3" });

    // The worst case: every line as long as it may be, and every "N more" line present.
    const long = (n: number) => Array.from({ length: n }, () => "to").join(" ");
    const worst = buildGlance(
      input({
        runs: [0, 1, 2].map((k) => run({ id: `w${k}`, phase: "building", started: 9 - k, title: long(14), now: { text: long(30), source: "narrator" } })),
        needsLuka: [0, 1, 2].map(() => job({ title: long(14), status: "needs-luka", end: "decision", outcome: `${long(30)}?` })),
        queued: [job({ title: long(14) }), job({ title: long(14) })],
        found: 2
      })
    );
    expect(glanceWords(worst).length).toBeLessThanOrEqual(GLANCE_MAX_WORDS);
    expect(worst.running[0].now.endsWith("…") && worst.needsYou[0].why.endsWith("…")).toBe(true);

    // Any mix of jobs: the limits hold, also with the longest lines the card accepts.
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const words = (n: number) => Array.from({ length: n }, (_, i) => ["a", "it", "the", "input", "box", "stays"][(i + rnd(6)) % 6]).join(" ");
    for (let i = 0; i < 300; i += 1) {
      const live = Array.from({ length: rnd(4) }, (_, k) => run({ id: `l${i}-${k}`, phase: (["building", "checking", "merging"] as const)[rnd(3)], started: 20 - k, title: words(4 + rnd(12)), now: { text: words(3 + rnd(30)), source: "narrator" } }));
      const fixed = Array.from({ length: rnd(5) }, (_, k) => done(`f${i}-${k}`, 30 + k * 400, words(3 + rnd(8))));
      const g = buildGlance(
        input({
          runs: [...live, ...fixed],
          needsLuka: Array.from({ length: rnd(5) }, () => job({ title: words(4 + rnd(12)), status: "needs-luka", end: "decision", outcome: words(5 + rnd(40)) })),
          queued: Array.from({ length: rnd(4) }, () => job({ title: words(4 + rnd(10)) })),
          found: rnd(3),
          paused: rnd(4) === 0,
          waiting: rnd(3) === 0 ? { kind: "usage", sentence: "Starts at 8:59 PM", agent: "Gemini" } : null
        })
      );
      expect(glanceWords(g).length, JSON.stringify(g)).toBeLessThanOrEqual(GLANCE_MAX_WORDS);
      expect(glancePressables(g), JSON.stringify(g)).toBeLessThanOrEqual(GLANCE_MAX_PRESS);
    }
  });

  it("an agent's own words are scrubbed before they reach the card", () => {
    expect(cardText("Waiting for CI on PR #264.")).toBe("Waiting for CI on the pull request.");
    expect(cardText("F4: Fixed in #262 (PR #263), see 3226339c")).toBe("Fixed, see");
    expect(cardText("Already fixed by the pull request (#) and (#12, #13) on main")).toBe("Already fixed by the pull request and on main");
    expect(cardText("Mail luka@example.com about it")).toBe("Mail about it");
    expect(cardText("A1 is out of usage, moved to A3")).toBe("Gemini is out of usage, moved to Gemini");
    expect(cardText("It took 1234567 steps on the decade bus")).toBe("It took 1234567 steps on the decade bus");

    const loud = job({ title: "fix(web): F7 keep the draft (#12) when A1 runs out", status: "building" });
    const g = buildGlance(
      input({
        runs: [run({ id: "r1", phase: "waiting-ci", started: 3, job: loud, now: { text: "Waiting for CI on PR #300.", source: "phase" } })],
        needsLuka: [job({ title: "Sign-in loops", status: "needs-luka", end: "decision", outcome: "See PR #77 and commit 3226339c, mail luka@example.com." })]
      })
    );
    expect(g.running[0].now).toBe("Waiting for the checks on GitHub");
    expect(g.running[0].title).toBe("Keep the draft when Gemini runs out");
    const text = glanceWords(g).join(" ");
    for (const banned of BANNED) expect(text).not.toMatch(banned);
  });

  it("the pill says one thing, by weight", () => {
    const need = job({ title: "Needs an answer", status: "needs-luka", end: "decision" });
    const live = run({ id: "live", phase: "building", started: 2 });
    const done = run({ id: "done", end: "merged", started: 60, finished: 50, job: job({ title: "Done thing", status: "resolved" }) });
    expect(buildGlance(input({ needsLuka: [need], runs: [live, done], paused: true })).pill).toMatchObject({ state: "needs-you", label: "Needs you" });
    expect(buildGlance(input({ runs: [live, done], paused: true })).pill).toMatchObject({ state: "building", label: "1 building" });
    expect(buildGlance(input({ runs: [done], paused: true })).pill).toMatchObject({ state: "paused", label: "Paused" });
    expect(buildGlance(input({ runs: [done] })).pill).toMatchObject({ state: "fixed", label: "1 fixed today" });
    expect(buildGlance(input({})).pill).toMatchObject({ state: "idle" });
  });

  it("a shell command is said in plain words, and a cut title does not end on a loose word", () => {
    const now = (text: string) => buildGlance(input({ runs: [run({ id: "r1", phase: "building", started: 3, now: { text, source: "step" } })] })).running[0].now;
    expect(now("Running cd /Users/luka/projects/luka-ai-hub/.hub/auto-run/workt….")).toBe("Running a command");
    expect(now("Running cd apps/web && npx vitest run test/format.test.ts.")).toBe("Running the tests");
    expect(now(`Running /bin/zsh -lc "sed -n '94,193p' ops/qa/hub.mjs.`)).toBe("Reading the code");
    expect(now("Running npm run typecheck.")).toBe("Checking that it builds");
    expect(now("Running git commit -m x.")).toBe("Saving the change");
    expect(now("Reading src/App.tsx.")).toBe("Reading src/App.tsx");
    const title = (t: string) => buildGlance(input({ queued: [job({ title: t, shortTitle: t })] })).waiting[0].title;
    expect(title("Thread title shows Markdown marks and")).toBe("Thread title shows Markdown marks");
    expect(title("Turn the sounds on")).toBe("Turn the sounds on");
  });

  it("with nothing running the top says why, in one calm line", () => {
    const waiting = [job({ title: "Input box stays tall after clearing" })];
    expect(buildGlance(input({})).calm).toEqual({ title: "All quiet", sub: "Add something and it starts by itself" });
    expect(buildGlance(input({ queued: waiting, paused: true })).calm).toEqual({ title: "Paused", sub: "1 job is waiting", button: "resume" });
    expect(buildGlance(input({ queued: waiting, waiting: { kind: "usage", sentence: "Starts at 8:59 PM", until: at(-60), agent: "Gemini" } })).calm).toEqual({
      title: "Starts at 8:59 PM",
      sub: "Gemini is first to have usage again"
    });
    // Paused by hand in the old window: it says so, and Resume lifts it.
    expect(buildGlance(input({ queued: waiting, waiting: { kind: "usage", sentence: "Starts at 8:59 PM", until: at(-60), agent: "Claude", byLuka: true } })).calm).toEqual({
      title: "Starts at 8:59 PM",
      sub: "You paused Claude by hand",
      button: "resume"
    });
    expect(buildGlance(input({ queued: waiting, waiting: { kind: "cap", sentence: "Starts tomorrow" } })).calm).toEqual({ title: "Starts tomorrow", sub: "1 job is waiting" });
    expect(buildGlance(input({ queued: waiting, waiting: { kind: "picked-wait", agent: "Claude", sentence: "Waits for Claude until 9:10 PM" } })).calm?.title).toBe("Waits for Claude until 9:10 PM");
    expect(buildGlance(input({ queued: waiting })).calm).toEqual({ title: "Starting", sub: "1 job is waiting" });

    const signIn = buildGlance(input({ queued: waiting, waiting: { kind: "sign-in", sentence: "Sign in to start runs" } }));
    expect(signIn.calm).toEqual({ title: "Sign in to start runs", sub: "1 job is waiting", button: "sign-in" });
    expect(signIn.pill.state).toBe("needs-you");
    const pickedSignIn = buildGlance(input({ queued: waiting, waiting: { kind: "picked-wait", agent: "Codex", sentence: "Sign in to Codex to start." } }));
    expect(pickedSignIn.calm).toMatchObject({ title: "Sign in to Codex to start", button: "sign-in" });

    const g = buildGlance(input({ queued: [...waiting, job({ title: "Second" }), job({ title: "Third" })], paused: true }));
    expect(g.waiting.map((w) => w.title)).toEqual(["Input box stays tall after clearing", "Second"]);
    expect(g.moreWaiting).toBe(1);
    expect(g.calm?.sub).toBe("3 jobs are waiting");
  });

  it("two jobs at once: the first one stays on top until it ends", () => {
    const g = buildGlance(
      input({
        runs: [run({ id: "second", slot: CLAUDE_SLOT, phase: "building", started: 1, title: "fix(web): search forgets my last filter" }), run({ id: "first", phase: "merging", started: 6, title: "Input box stays tall" })]
      })
    );
    expect(g.running.map((r) => r.runId)).toEqual(["first", "second"]);
    expect(g.running[0]).toMatchObject({ step: 2, steps: ["Built", "Checked", "Merging"], now: "Merging" });
    expect(g.running[1]).toMatchObject({ title: "Search forgets my last filter", step: 0, steps: ["Building", "Check", "Merge"] });
    expect(g.pill.label).toBe("2 building");
  });

  it("a day is one line per job, by how its last try that day ended", () => {
    const flaky = job({ title: "Flaky thing", status: "resolved" });
    const stopped = job({ title: "Stopped thing", status: "needs-luka", end: "stopped" });
    const again = job({ title: "Comes back by itself", status: "queued" });
    const g = buildGlance(
      input({
        runs: [
          run({ id: "a1", end: "retry", started: 120, finished: 110, job: flaky }),
          run({ id: "a2", end: "merged", started: 100, finished: 90, job: flaky, line: "Flaky thing no longer flakes." }),
          run({ id: "s1", end: "stopped", started: 60, finished: 55, job: stopped }),
          run({ id: "w1", end: "interrupted", started: 30, finished: 25, job: again }),
          run({ id: "d1", end: "merged", started: 20, finished: 18, dryRun: true, title: "A rehearsal" })
        ],
        needsLuka: [stopped],
        queued: [again]
      })
    );
    expect(g.days).toHaveLength(1);
    expect(g.days[0].label).toBe("1 fixed today");
    expect(g.days[0].jobs.map((j) => [j.title, j.word])).toEqual([
      ["Stopped thing", "Stopped"],
      ["Flaky thing no longer flakes", undefined]
    ]);
    // His own Stop is a quiet line, never "Needs you"; a job the hub repeats by itself waits in line.
    expect(g.needsYou).toEqual([]);
    expect(g.pill.state).toBe("fixed");
    expect(g.waiting.map((w) => w.title)).toEqual(["Comes back by itself"]);

    const only = buildGlance(input({ runs: [run({ id: "s2", end: "undone", started: 60, finished: 55, job: job({ title: "Undone thing", status: "needs-luka", end: "undone" }) })] }));
    expect(only.days[0]).toMatchObject({ label: "Today", jobs: [{ word: "Undone" }] });
  });

  it("shows two that need Luka and counts the rest", () => {
    const needs = ["One", "Two", "Three", "Four"].map((t) => job({ title: `${t} needs a call`, status: "needs-luka", end: "decision", outcome: "Two ways to fix it." }));
    const tryAgain = job({ title: "Out of tries", status: "needs-luka", end: "tries-used", outcome: "It did not work three times." });
    const g = buildGlance(input({ needsLuka: [tryAgain, ...needs], found: 3 }));
    expect(g.needsYou.map((n) => n.label)).toEqual(["Try again", "Answer"]);
    expect(g.needsYou[0].jobId).toBe(tryAgain.id);
    expect(g.moreNeedYou).toBe(3);
    expect(g.pill).toMatchObject({ state: "needs-you", short: "5" });
    expect(glanceWords(g).join(" ")).toContain("3 more need you");
    // The hub's own finds are one grey line, and the first to go when the card is full.
    expect(g.found).toBe(0);
    expect(buildGlance(input({ needsLuka: [tryAgain], found: 3 })).found).toBe(3);
  });

  it("offers the three agents behind Auto, by name", () => {
    const g = buildGlance(input({}));
    expect(g.picks.map((p) => [p.agent, p.name, p.models[0].label, p.defaultEffort])).toEqual([
      ["claude", "Claude", "Sonnet 5.5", "high"],
      ["antigravity", "Gemini", "4 Hydrogen", "high"],
      ["codex", "Codex", "Default", "high"]
    ]);
  });
});
