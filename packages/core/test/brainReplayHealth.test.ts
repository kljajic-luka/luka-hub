import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LESSONS_MAX,
  buildHealth,
  buildReplayPrompt,
  capLessons,
  countLessons,
  digestGate,
  exactMcNemar,
  extractBrainCitations,
  extractHubQuestions,
  gradeFromCard,
  gradingCards,
  healthLine,
  hygieneRatio,
  matchOption,
  newestGrades,
  pairedTTest,
  parseGradesJsonl,
  parseHubAnswers,
  parseQuestionToolAnswer,
  parseReplayReply,
  preferenceCusum,
  prependLessonsLog,
  renderHealthReport,
  scoreReplay,
  seededPermutation,
  stripRecommended,
  type EvalCase,
  type Grade
} from "../src/index.js";

const CASE: EvalCase = {
  id: "e01",
  kind: "ux",
  src: "hub:abc",
  question: "What should the Return key do?",
  options: [{ label: "New line" }, { label: "Send" }, { label: "Ask each time", detail: "A small menu." }],
  pick: 1
};

describe("Decision Replay: sources", () => {
  it("strips the recommended marker and matches an answer to its option", () => {
    expect(stripRecommended("Sonnet + context (Recommended)")).toBe("Sonnet + context");
    expect(stripRecommended("Keep it — recommended")).toBe("Keep it");
    expect(matchOption([{ label: "Drop it" }, { label: "Keep it" }], "Keep it (Recommended)")).toBe(1);
    // A free-text "Other" answer is not a fork.
    expect(matchOption([{ label: "Drop it" }], "Then we will do a cleanup later")).toBeNull();
  });

  it("reads question-tool answers even when the question holds quotes", () => {
    const q = 'Today "Tidy up" only appears on voice notes. What should write prompts?';
    const result = `Your questions have been answered: "${q}"="Sonnet + context (Recommended)", "Next?"="B". You can now continue.`;
    expect(parseQuestionToolAnswer(result, q)).toBe("Sonnet + context (Recommended)");
    expect(parseQuestionToolAnswer(result, "Next?")).toBe("B");
    expect(parseQuestionToolAnswer(result, "Missing?")).toBeNull();
  });

  it("reads hub cards and the numbered answers the hub sends back", () => {
    const md = 'Text\n```hub-questions\n[{"id":"q1","question":"Who grades?","options":[{"label":"Me"},{"label":"Exact match"}]}]\n```';
    expect(extractHubQuestions(md)[0]?.question).toBe("Who grades?");
    expect(parseHubAnswers("1. Who grades? -> Me\n2. [2] A -> B -> Only A")).toEqual([
      { question: "Who grades?", answer: "Me" },
      { question: "[2] A -> B", answer: "Only A" }
    ]);
  });
});

describe("Decision Replay: shuffled prompts and blind cards", () => {
  it("shuffles deterministically per seed and maps letters back to option indexes", () => {
    expect(seededPermutation(5, "x")).toEqual(seededPermutation(5, "x"));
    expect([...seededPermutation(5, "x")].sort()).toEqual([0, 1, 2, 3, 4]);
    const prompt = buildReplayPrompt([CASE], "run-1");
    const sendLetter = /([A-C])\) Send/.exec(prompt)?.[1];
    expect(prompt).toContain("Ask each time: A small menu.");
    const parsed = parseReplayReply(`Sure: {"e01": {"pick": "${sendLetter}", "why": "Fast."}}`, [CASE], "run-1");
    expect(parsed.e01).toEqual({ pick: 1, why: "Fast." });
    expect(parseReplayReply("no json", [CASE], "run-1").e01?.pick).toBeNull();
  });

  it("turns a blind card answer back into per-arm grades", () => {
    const [card] = gradingCards(["e01"], "seed");
    const aIsBrain = card!.a === "brain";
    const g = gradeFromCard(card!, "a", "2026-12-12T00:00:00Z");
    expect(g.brain).toBe(aIsBrain);
    expect(g.none).toBe(!aIsBrain);
    expect(gradeFromCard(card!, "both", "t")).toMatchObject({ brain: true, none: true });
    expect(gradeFromCard(card!, "neither", "t")).toMatchObject({ brain: false, none: false });
  });
});

describe("Decision Replay: statistics", () => {
  it("exact two-sided McNemar matches the binomial tail", () => {
    expect(exactMcNemar(0, 0)).toBe(1);
    expect(exactMcNemar(2, 3)).toBe(1);
    expect(exactMcNemar(10, 0)).toBeCloseTo(2 / 1024, 10);
    // b = 12, c = 3: 2 * P(X <= 3 | n = 15) = 2 * 576 / 32768.
    expect(exactMcNemar(12, 3)).toBeCloseTo((2 * 576) / 32768, 10);
  });

  it("paired t-test agrees with a textbook value", () => {
    // d = [1, 2, 3, 4, 5] - 0: mean 3, sd 1.5811, t = 4.2426, df 4, two-sided p = 0.01324.
    const t = pairedTTest([1, 2, 3, 4, 5], [0, 0, 0, 0, 0]);
    expect(t.t).toBeCloseTo(4.2426, 3);
    expect(t.df).toBe(4);
    expect(t.p).toBeCloseTo(0.01324, 4);
    expect(pairedTTest([1, 1], [1, 1]).p).toBe(1);
  });

  it("scores the real 2026-12-12 run shape: 15 both, 2 only brain, 3 only no-brain, 20 neither", () => {
    const g = (brain: boolean, none: boolean, n: number): Grade[] =>
      Array.from({ length: n }, (_, i) => ({ caseId: `${brain}${none}${i}`, brain, none, at: "t" }));
    const s = scoreReplay([...g(true, true, 15), ...g(true, false, 2), ...g(false, true, 3), ...g(false, false, 20)]);
    expect(s).toMatchObject({ n: 40, brainHits: 17, noneHits: 18, onlyBrain: 2, onlyNone: 3, neither: 20 });
    expect(s.mcnemarP).toBe(1);
    expect(s.tTest.p).toBeGreaterThan(0.6);
  });
});

describe("brain hits", () => {
  it("finds go-, pr- and ki- ids and the id inside a tension callout, once each", () => {
    expect(extractBrainCitations("Per pr-2026-001 and ki-2026-003, again pr-2026-001. [Brain tension: core.md:L12, 2026-12-10]")).toEqual([
      "core.md:L12",
      "pr-2026-001",
      "ki-2026-003"
    ]);
    expect(extractBrainCitations("[Brain tension: go-2026-001]")).toEqual(["go-2026-001"]);
    expect(extractBrainCitations("pr-26-1 is not an id")).toEqual([]);
  });

  it("hygiene ratio counts ids cited in the last 30 days and lists the cold ones", () => {
    const now = new Date("2026-12-31T00:00:00Z");
    const h = hygieneRatio(["go-2026-001", "pr-2026-001", "pr-2026-002"], [
      { id: "pr-2026-001", citedCount: 3, lastCitedAt: "2026-12-30T00:00:00Z" },
      { id: "pr-2026-002", citedCount: 1, lastCitedAt: "2026-11-01T00:00:00Z" }
    ], now);
    expect(h).toMatchObject({ ids: 3, citedRecently: 1 });
    expect(h.ratio).toBeCloseTo(1 / 3);
    expect(h.cold).toEqual(["go-2026-001", "pr-2026-002"]);
  });
});

describe("re-explanation CUSUM", () => {
  it("stays quiet at the 15% target and alarms on three corrections close together", () => {
    const quiet = Array.from({ length: 15 }, (_, i) => i === 4 || i === 11);
    expect(preferenceCusum(quiet)).toMatchObject({ n: 15, corrections: 2, alarm: false });
    const burst = [...Array(12).fill(false), true, true, true];
    const r = preferenceCusum(burst);
    expect(r.alarm).toBe(true);
    expect(r.s).toBeCloseTo(3 * Math.log(0.35 / 0.15), 6);
  });

  it("only looks at the newest 15 sessions and never goes below zero", () => {
    const old = [true, true, true, true];
    const r = preferenceCusum([...old, ...Array(15).fill(false)]);
    expect(r).toMatchObject({ n: 15, corrections: 0, s: 0, alarm: false, rate: 0 });
    expect(preferenceCusum([]).rate).toBeNull();
  });
});

describe("digest gate and the health report", () => {
  it("trips after two weeks running over 4 minutes or under 40% accepted", () => {
    const w = (week: string, minutes: number, shown: number, accepted: number) => ({
      week,
      openedAt: "2026-12-13T07:00:00Z",
      finishedAt: new Date(Date.parse("2026-12-13T07:00:00Z") + minutes * 60_000).toISOString(),
      shown,
      accepted,
      dropped: shown - accepted
    });
    expect(digestGate([w("2026-12-13", 3, 5, 3), w("2026-12-20", 6, 5, 3)]).tripped).toBe(false);
    expect(digestGate([w("2026-12-13", 3, 5, 1), w("2026-12-20", 6, 5, 3)]).tripped).toBe(true);
  });

  it("never splits a run graded in one sitting", () => {
    const run = (at: string, n: number) => Array.from({ length: n }, (_, i) => ({ caseId: `${at}${i}`, brain: i % 2 === 0, at }));
    expect(newestGrades([...run("2026-12-12", 40)], 20)).toHaveLength(40);
    expect(newestGrades([...run("2026-12-12", 40), ...run("2026-12-19", 20)], 20)).toHaveLength(20);
    expect(parseGradesJsonl('{"caseId":"e1","brain":true,"none":false,"at":"t"}\n{torn\n')).toHaveLength(1);
  });

  it("renders the three numbers and the one Home line", () => {
    const h = buildHealth({
      now: new Date("2026-12-13T07:00:00Z"),
      sessions: [{ corrected: true }, { corrected: false }],
      grades: [{ brain: true, at: "t" }, { brain: false, at: "t" }],
      brainTexts: ["- [pr-2026-001 | 2026-12] x", "## ki-2026-001 y"],
      hits: [{ id: "pr-2026-001", citedCount: 1, lastCitedAt: "2026-12-12T00:00:00Z" }],
      weeks: [],
      lessons: [{ repo: "luka-ai-hub", count: 41 }]
    });
    expect(healthLine(h)).toBe("Re-explained 1/2 · replay 50% of 2 · hygiene 50%");
    const md = renderHealthReport(h);
    expect(md).toContain("# Brain health (2026-12-13)");
    expect(md).toContain("Not cited in 30 days: ki-2026-001.");
    expect(md).toContain("luka-ai-hub: 41/40 (over the cap)");
  });
});

describe("the docs/LESSONS.md cap (B13)", () => {
  const lessons = (n: number) => ["# Lessons", "", ...Array.from({ length: n }, (_, i) => `- 2026-12-${String((i % 28) + 1).padStart(2, "0")}: case ${i} → rule ${i}`), ""].join("\n");

  it("keeps the newest 40 and moves the oldest, word for word, to the top of the log", () => {
    const { kept, moved } = capLessons(lessons(43));
    expect(countLessons(kept)).toBe(40);
    expect(moved).toEqual(["- 2026-12-01: case 0 → rule 0", "- 2026-12-02: case 1 → rule 1", "- 2026-12-03: case 2 → rule 2"]);
    expect(kept.startsWith("# Lessons\n")).toBe(true);
    expect(capLessons(lessons(40)).moved).toEqual([]);
    const log = prependLessonsLog("", moved, "2026-12-12");
    const again = prependLessonsLog(log, ["- 2026-12-04: later → rule"], "2026-12-19");
    expect(again.indexOf("## Moved 2026-12-19")).toBeLessThan(again.indexOf("## Moved 2026-12-12"));
    expect(again.match(/^# Lessons log/gm)).toHaveLength(1);
  });

  it("holds on this repo's own docs/LESSONS.md", () => {
    const text = fs.readFileSync(path.resolve(__dirname, "../../../docs/LESSONS.md"), "utf8");
    expect(countLessons(text)).toBeLessThanOrEqual(LESSONS_MAX);
  });
});
