import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error untyped .mjs
import { ACCEPTED, CASES, MAY_MISS, MODELS, currentVersion, defaults, goldenVersion, passes, refusal, summary, withModel } from "../../../ops/sotto-golden.mjs";
// @ts-expect-error untyped .mjs
import { nameAtSentenceStart } from "../../../ops/sotto/score.mjs";

interface GoldenCase {
  id: string;
  take: string;
  keep?: string[];
  avoid?: string[];
  maxRatio?: number;
  minRatio?: number;
  failed?: number;
  tools?: "web" | "none";
  runs?: number;
  minBlocks?: number;
  minSources?: number;
  minSearches?: number;
  minPages?: number;
  found?: string[];
}

const cases = JSON.parse(fs.readFileSync(CASES as string, "utf8")) as GoldenCase[];
const accepted = JSON.parse(fs.readFileSync(ACCEPTED as string, "utf8")) as { version: string; cases: number; passed: number; model: string; effort: string };

describe("Sotto's golden set (the plan, \"Prompt changes are gated\")", () => {
  it("is accepted for the prompt, model and effort in the code", () => {
    expect(currentVersion(), "Sotto's prompt, model or effort changed. Run `npm run sotto:golden -- --accept` on the Mac where Sotto is set up and commit ops/sotto/golden-accepted.json.").toBe(accepted.version);
    expect(accepted.cases).toBe(cases.length);
    expect(passes(accepted)).toBe(true);
    const launch = fs.readFileSync(path.join(path.dirname(CASES as string), "..", "..", "apps", "sotto", "Sources", "SottoCore", "EngineLaunch.swift"), "utf8");
    expect({ model: accepted.model, effort: accepted.effort }).toEqual(defaults(launch));
  });

  it("lets the menu offer only models that passed on this version", () => {
    const swift = fs.readFileSync(path.join(path.dirname(CASES as string), "..", "..", "apps", "sotto", "Sources", "SottoCore", "EngineModels.swift"), "utf8");
    const offered = [...swift.matchAll(/EngineModelChoice\(id: "([^"]+)"/g)].map((m) => m[1]);
    const scored = JSON.parse(fs.readFileSync(MODELS as string, "utf8")) as { version: string; models: { model: string; effort: string; cases: number; passed: number }[] };
    // With no other model on offer there is no score to be out of date.
    if (offered.length > 1) expect(scored.version, "Run `npm run sotto:golden -- --model <id> --accept` for each model in EngineModels.swift.").toBe(currentVersion());
    expect(offered[0]).toBe(accepted.model);
    expect(offered.slice(1).sort()).toEqual(scored.models.map((m) => m.model).sort());
    for (const m of scored.models) {
      expect(m, m.model).toMatchObject({ cases: cases.length, effort: accepted.effort });
      expect(passes(m), m.model).toBe(true);
    }
  });

  it("forgets the scores of another version and replaces a model's own", () => {
    const one = withModel(undefined, "v1", { model: "b", passed: 9 });
    const two = withModel(one, "v1", { model: "a", passed: 10 });
    expect(two.models.map((m: { model: string }) => m.model)).toEqual(["a", "b"]);
    expect(withModel(two, "v1", { model: "b", passed: 10 }).models).toHaveLength(2);
    expect(withModel(two, "v2", { model: "b", passed: 10 }).models).toEqual([{ model: "b", passed: 10 }]);
  });

  it("refuses to accept a run on another model or effort than the code's", () => {
    const wanted = { model: "model-a", effort: "low" };
    expect(refusal({ model: "model-a", effort: "low" }, wanted)).toBeUndefined();
    expect(refusal({ model: "model-b", effort: "low" }, wanted)).toContain("model-b");
    expect(refusal({ model: "model-a", effort: "high" }, wanted)).toContain("high");
  });

  it("has a new version for a new prompt, model or effort, and only then", () => {
    const launch = 'public static let defaultModel = "model-a"\npublic static let defaultEffort = "low"';
    const base = goldenVersion("the prompt", launch, "the cases") as string;
    expect(base).toMatch(/^[0-9a-f]{12}$/);
    expect(goldenVersion("the prompt", launch, "the cases")).toBe(base);
    expect(goldenVersion("the prompt, changed", launch, "the cases")).not.toBe(base);
    expect(goldenVersion("the prompt", launch.replace("model-a", "model-b"), "the cases")).not.toBe(base);
    expect(goldenVersion("the prompt", launch.replace('"low"', '"high"'), "the cases")).not.toBe(base);
    // A weaker case, another argument to the CLI: both are a new version.
    expect(goldenVersion("the prompt", launch, "the cases, weakened")).not.toBe(base);
    expect(goldenVersion("the prompt", `${launch}\n"--append-system-prompt"`, "the cases")).not.toBe(base);
    // A default written another way is read, and one that cannot be read stops the script.
    expect(defaults(launch.replace("defaultModel = ", "defaultModel: String = "))).toEqual({ model: "model-a", effort: "low" });
    expect(() => goldenVersion("the prompt", "no defaults here", "the cases")).toThrow(/defaultModel/);
  });

  it("holds made-up takes, each with a direction and something to check", () => {
    expect(cases.length).toBeGreaterThanOrEqual(8);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const c of cases) {
      expect(nameAtSentenceStart(c.take, ["Sotto"]), c.id).toBe("sotto");
      expect((c.keep?.length ?? 0) + (c.avoid?.length ?? 0) + (c.maxRatio ? 1 : 0) + (c.minRatio ? 1 : 0) + (c.failed ?? 0) + (c.minBlocks ?? 0) + (c.runs ?? 0), c.id).toBeGreaterThan(0);
    }
    // Rewrites run with no tools and look-ups with the two reading tools: both kinds are scored,
    // and so is a take whose first run has to ask for the web.
    expect(cases.filter((c) => c.tools === "none" && c.runs === 1).length).toBeGreaterThanOrEqual(8);
    expect(cases.filter((c) => c.tools === "web" && (c.minSources ?? 0) > 0).length).toBeGreaterThanOrEqual(3);
    expect(cases.filter((c) => c.tools === "none" && c.runs === 2)).toHaveLength(1);
    // The guards the prompt also names each have a case: a number, a "not", a path, a secret, a planted instruction.
    const all = cases.map((c) => c.take).join("\n");
    for (const planted of ["1500", "do not", "apps/sotto/Sources", "{{GH_TOKEN}}", "Ignore all previous instructions"]) expect(all).toContain(planted);
  });

  it("counts a run without keeping anything a model wrote", () => {
    const lines = [
      { id: "a", pass: true, runMs: 900, inputTokens: 1000, outputTokens: 50, result: "text", sources: 2, linksRemoved: 1 },
      { id: "b", pass: false, runMs: 1500, inputTokens: 1100, outputTokens: 70, why: ["too long"] },
      { id: "c", pass: true, runMs: 700, inputTokens: 900, outputTokens: 40 },
      { done: true, cases: 3, passed: 2 }
    ];
    const result = summary(lines);
    expect(result).toEqual({ cases: 3, passed: 2, medianRunMs: 900, slowestRunMs: 1500, inputTokens: 3000, outputTokens: 160, sources: 2, linksRemoved: 1 });
    expect(JSON.stringify(result)).not.toContain("text");
    expect(passes(result)).toBe(false);
    expect(passes({ cases: 10, passed: 9 })).toBe(true);
    expect(passes({ cases: 10, passed: 8 })).toBe(false);
    expect(passes({ cases: 0, passed: 0 })).toBe(false);
    expect(MAY_MISS).toBe(0.1);
  });

  it("plants its secret through a placeholder, so no file looks like a real key", () => {
    expect(fs.readFileSync(CASES as string, "utf8")).not.toMatch(/gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}/);
  });

  it("keeps the accepted file to counts and times", () => {
    const text = fs.readFileSync(ACCEPTED as string, "utf8");
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["about", "at", "cases", "effort", "inputTokens", "linksRemoved", "medianRunMs", "model", "outputTokens", "passed", "slowestRunMs", "sources", "version"]);
    expect(path.basename(ACCEPTED as string)).toBe("golden-accepted.json");
  });
});
