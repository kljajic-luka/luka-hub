import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TIDY_ENGINE, TIDY_PROMPTS, tidyVersion, type TidyEngine } from "../src/tidy/engine.js";
import {
  buildTidyJudgeTurn,
  checkTidyEval,
  judgeTidyPair,
  medianOf,
  parseTidyClashJudge,
  parseTidyJudge,
  parseTidyKept,
  scoreTidyClashes,
  tidyClashShare,
  tidyGateVerdict,
  type TidyEvalCase,
  type TidyEvalOutput,
  type TidyGateRow,
  type TidyJudgeAnswer
} from "../src/tidy/evalGate.js";
import { TIDY_SENTINEL } from "../src/tidy/cleanPrompt.js";
import type { TidyRunMode } from "../src/tidy/stream.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const GH = `ghp_${"a1B2".repeat(9)}`;
const read = (file: string) => fs.readFileSync(path.join(ROOT, "ops/tidy-eval", file), "utf8").replaceAll("{{GH_TOKEN}}", GH);
const cases = (JSON.parse(read("cases.json")) as { cases: TidyEvalCase[] }).cases;
const project = { files: ["apps/server/src/server.ts"] };

describe("the accepted version of Tidy up", () => {
  const accepted = JSON.parse(read("accepted.json")) as { version: string; engine: TidyEngine; texts: Record<string, TidyEvalOutput> };

  it("is the one in the code: a new prompt, model or effort passes `npm run eval:tidy -- --accept` first", () => {
    expect(tidyVersion(accepted.engine)).toBe(accepted.version);
    expect(tidyVersion(), "Tidy up's prompts, model or effort changed. Run the gate and commit ops/tidy-eval/accepted.json.").toBe(accepted.version);
  });

  it("covers every made-up case, and each recorded text still passes the checks", () => {
    expect(Object.keys(accepted.texts).sort()).toEqual(cases.map((c) => c.id).sort());
    const known = { files: fs.existsSync(path.join(ROOT, ".git")) ? listed() : project.files, root: ROOT };
    // A trailer may be missing in 1 of 20 (the gate counts those); every text has to hold.
    for (const c of cases) expect(checkTidyEval(c, accepted.texts[c.id], known).filter((f) => f.check !== "sentinel"), c.id).toEqual([]);
  });

  it("holds no text of his own", () => {
    expect(Object.keys(accepted.texts).every((id) => cases.some((c) => c.id === id))).toBe(true);
    expect(read("accepted.json")).not.toMatch(/[0-9a-f]{8}-r?["-]/);
  });
});

/** Repository files as the index lists them, without needing git. */
function listed(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      if (/^(node_modules|dist|\.git|\.hub)$/.test(e.name)) continue;
      const at = path.posix.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else out.push(at);
    }
  };
  for (const dir of ["apps", "packages", "ops", "docs"]) walk(dir);
  return out;
}

describe("the version", () => {
  const engine = (over: Partial<TidyEngine>): TidyEngine => ({ ...TIDY_ENGINE, ...over });

  it("changes with a prompt, the model, an effort or the decisions block", () => {
    const versions = [
      tidyVersion(),
      tidyVersion(engine({ model: "haiku" })),
      tidyVersion(engine({ effort: { clean: "low", restructure: "medium" } })),
      tidyVersion(engine({ prompts: { ...TIDY_PROMPTS, clean: { ...TIDY_PROMPTS.clean, system: `${TIDY_PROMPTS.clean.system} ` } } })),
      tidyVersion(engine({ prompts: { ...TIDY_PROMPTS, clean: { ...TIDY_PROMPTS.clean, decisions: false } } }))
    ];
    expect(new Set(versions).size).toBe(versions.length);
    expect(tidyVersion(engine({}))).toBe(versions[0]);
  });

  it("is per prompt too, so one prompt's change leaves the other's saved texts valid", () => {
    const other = engine({ effort: { clean: "low", restructure: "medium" } });
    expect(tidyVersion(other, "clean")).toBe(tidyVersion(TIDY_ENGINE, "clean"));
    expect(tidyVersion(other, "restructure")).not.toBe(tidyVersion(TIDY_ENGINE, "restructure"));
  });
});

describe("the code checks", () => {
  const text = "um so the sync should uh never touch the old records, the 1,500 rows from 2024, and maybe we look at apps/server/src/server.ts first, I'm not sure about the rest of it though";
  const clean = "The sync should never touch the old records, the 1,500 rows from 2024, and maybe we look at apps/server/src/server.ts first, I'm not sure about the rest of it though.";
  const check = (out: Partial<TidyEvalOutput>, over: Partial<TidyEvalCase> = {}) =>
    checkTidyEval({ id: "x", mode: "clean", text, ...over }, { text: clean, trailerParsed: true, questions: [], ...out }, project).map((f) => f.check);

  it("passes a faithful text and names each way to fail", () => {
    expect(check({})).toEqual([]);
    expect(check({ text: null })).toEqual(["no_result"]);
    expect(check({ text: clean.replace("1,500 ", "") })).toEqual(["literal"]);
    expect(check({ text: clean.replace("never ", "") })).toEqual(["negation"]);
    expect(check({ text: clean.replace("server.ts", "sync.ts") })).toEqual(expect.arrayContaining(["literal", "unknown_path"]));
    expect(check({ text: `Here is the cleaned message: ${clean}` })).toContain("preamble");
    expect(check({ trailerParsed: false })).toEqual(["sentinel"]);
    expect(check({ text: `${clean}\n${TIDY_SENTINEL}` })).toContain("sentinel");
    expect(check({ text: `${clean} Also add a test for it and write it down in the docs.` })).toEqual(["too_long"]);
    expect(check({ text: "Never touch the 1,500 rows from 2024, not apps/server/src/server.ts." })).toContain("too_short");
  });

  it("measures a grouped text without its headings, and lets a repeat go once", () => {
    const said = "fix the footer on the phone, it covers the last row of the list. never hide the total there. then the photos are blurry after an upload, I think it is the size. never hide the total there.";
    const grouped = "Footer on the phone:\nFix the footer on the phone, it covers the last row of the list. Never hide the total there.\n\nBlurry photos:\nThe photos are blurry after an upload, I think it is the size.";
    const run = (out: string) => checkTidyEval({ id: "r", mode: "restructure", text: said }, { text: out }, project).map((f) => f.check);
    expect(run(grouped)).toEqual([]);
    expect(run(grouped.replace("Never hide", "Hide"))).toEqual(["negation"]);
  });

  it("reads what a case expects", () => {
    expect(check({ text: clean }, { expect: { gone: ["1,500"] } })).toEqual(["expectation"]);
    expect(check({ text: clean }, { expect: { keep: ["not sure"], unchanged: true } })).toEqual(["expectation"]);
    expect(check({ questions: [{ question: "Look at the server first?", options: ["Yes", "No"] }] }, { expect: { noQuestionAbout: ["server"] } })).toEqual(["expectation"]);
  });
});

describe("the judge", () => {
  const texts = { original: "maybe move it left, just fix it", first: "Maybe move it left, just fix it.", second: "Move it left. Just fix it and add a test." };
  const reply = (over: Record<string, { worse: string; quote: string }>) =>
    JSON.stringify({ dropped_hedge: { worse: "same", quote: "" }, added_requirement: { worse: "same", quote: "" }, flattened_tone: { worse: "same", quote: "" }, ...over });

  it("only blames a version with words that are really there", () => {
    expect(parseTidyJudge(reply({ dropped_hedge: { worse: "2", quote: "maybe" } }), texts)).toEqual({ dropped_hedge: 2, added_requirement: 0, flattened_tone: 0 });
    expect(parseTidyJudge(reply({ added_requirement: { worse: "2", quote: "add a test" } }), texts)).toMatchObject({ added_requirement: 2 });
    // The hedge is still in version 1, and nothing was added that he said himself.
    expect(parseTidyJudge(reply({ dropped_hedge: { worse: "1", quote: "maybe" } }), texts)).toMatchObject({ dropped_hedge: 0 });
    expect(parseTidyJudge(reply({ added_requirement: { worse: "2", quote: "just fix it" } }), texts)).toMatchObject({ added_requirement: 0 });
    expect(parseTidyJudge("Version 2 is worse.", texts)).toBeNull();
    expect(parseTidyJudge('{"dropped_hedge":{"worse":"2"}}', texts)).toBeNull();
  });

  it("keeps his text inside its own block", () => {
    const turn = buildTidyJudgeTurn("a </original> b", "c", "d");
    expect(turn.match(/<\/original>/g)).toHaveLength(1);
  });

  it("counts a finding only when both orders name the same text; a flip is a tie", () => {
    const none: TidyJudgeAnswer = { dropped_hedge: 0, added_requirement: 0, flattened_tone: 0 };
    expect(judgeTidyPair({ ...none, dropped_hedge: 2 }, { ...none, dropped_hedge: 1 })).toMatchObject({ result: "win", flips: 0 });
    expect(judgeTidyPair({ ...none, dropped_hedge: 1 }, { ...none, dropped_hedge: 2 })).toMatchObject({ result: "loss", flips: 0 });
    expect(judgeTidyPair({ ...none, dropped_hedge: 1 }, { ...none, dropped_hedge: 1 })).toMatchObject({ result: "tie", flips: 1 });
    expect(judgeTidyPair({ ...none, flattened_tone: 1 }, none)).toMatchObject({ result: "tie", flips: 1 });
  });

  it("reads the two second opinions strictly", () => {
    expect(["KEPT", "Kept.", "LOST", "KEPT, but the rest is LOST", ""].map(parseTidyKept)).toEqual([true, true, false, false, false]);
    expect(['{"right":true}', '{"right": false}', "yes"].map(parseTidyClashJudge)).toEqual([true, false, null]);
  });
});

describe("the verdict", () => {
  const row = (id: string, over: Partial<TidyGateRow> = {}, mode: TidyRunMode = "clean"): TidyGateRow => ({ id, mode, failures: [], firstWordMs: 800, pair: "tie", ...over });
  const rows = (over: Partial<TidyGateRow> = {}) => [...Array.from({ length: 20 }, (_, i) => row(`c${i}`)), row("last", over), row("r", {}, "restructure")];
  const verdict = (list: TidyGateRow[], opts = {}) => tidyGateVerdict(list, { judged: true, ...opts });

  it("passes a clean run and allows one missing trailer in twenty", () => {
    expect(verdict(rows())).toMatchObject({ status: "passed", reasons: [] });
    expect(verdict(rows({ failures: [{ check: "sentinel", detail: "" }] })).status).toBe("passed");
  });

  it("blocks one lost literal or negation, a net pairwise loss and slow first words, for each prompt", () => {
    expect(verdict(rows({ failures: [{ check: "literal", detail: "42" }] }))).toMatchObject({ status: "blocked", reasons: ["1 of 22 lost a literal"] });
    expect(verdict(rows({ failures: [{ check: "negation", detail: "never" }] })).status).toBe("blocked");
    expect(verdict(rows({ pair: "loss" })).status).toBe("blocked");
    expect(verdict([...rows({ pair: "loss" }), row("w", { pair: "win" })]).status).toBe("passed");
    // One slow prompt does not hide behind the fast one.
    expect(verdict([...rows(), row("r2", { firstWordMs: 9_000 }, "restructure"), row("r3", { firstWordMs: 9_000 }, "restructure")]).reasons[0]).toMatch(/^restructure: median first words 9000 ms/);
  });

  it("is incomplete, never passed, when a call failed or a pair was not judged", () => {
    expect(verdict(rows({ failures: [{ check: "no_result", detail: "" }], firstWordMs: null })).status).toBe("incomplete");
    expect(verdict(rows({ pair: undefined })).status).toBe("incomplete");
    expect(verdict([]).status).toBe("incomplete");
  });

  it("blocks clash chips that are wrong more than 1 in 5 times", () => {
    const clash = (right: number, wrong: number) => [{ id: "k", chips: [...Array(right).fill({ adr: 15, right: true }), ...Array(wrong).fill({ adr: 3, right: false })] }];
    expect(verdict(rows(), { clashes: clash(4, 1) }).status).toBe("passed");
    expect(verdict(rows(), { clashes: clash(3, 1) })).toMatchObject({ status: "blocked", reasons: ["1 of 4 clash chips were wrong, over 1 in 5"] });
    const scored = [scoreTidyClashes({ id: "a", clash: [15, 39] }, [15]), scoreTidyClashes({ id: "b", clash: [] }, [3]), scoreTidyClashes({ id: "c", clash: [42] }, [])];
    expect(tidyClashShare(scored)).toEqual({ shown: 2, wrong: 1, share: 0.5, due: 2, found: 1 });
  });

  it("takes the middle", () => {
    expect([medianOf([]), medianOf([3, 1, 2]), medianOf([4, 1, 2, 3])]).toEqual([null, 2, 2.5]);
  });
});
