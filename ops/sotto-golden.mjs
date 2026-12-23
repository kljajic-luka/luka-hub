#!/usr/bin/env node
/* global console */
/**
 * Sotto's golden set (the plan, "Prompt changes are gated"): made-up takes with a direction, run
 * through the real path of the built app (the split, the mask, the local `claude` CLI, the
 * guard) and scored in code. Run it before Sotto's prompt, model or effort changes.
 *
 *   npm run sotto:golden              run the cases and print the scores
 *   npm run sotto:golden -- --show    also print what came back (the cases are synthetic)
 *   npm run sotto:golden -- --accept  record this version as the accepted one
 *   npm run sotto:golden -- --model <id> [--accept]
 *                                     score another model, so the menu may offer it
 *   npm run sotto:golden -- --takebacks
 *                                     score the words he takes back on the built-in model (ADR
 *                                     0087): the spoken half that was held back, which is the
 *                                     gate, then the half to tune on and the typed sets, which
 *                                     are only reported. No CLI, no login
 *   npm run sotto:golden -- --takebacks --tuning [--show]
 *                                     the typed tuning lines instead, which no gate counts
 *
 * It uses the Claude profile chosen in Sotto's menu, so it runs on a Mac where Sotto is set up,
 * not in CI. CI checks only that the accepted version is the one in the code
 * (`apps/server/test/sottoGolden.test.ts`).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { HELD, TUNING, reaches, score } from "./sotto/spoken.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const core = path.join(here, "..", "apps", "sotto", "Sources", "SottoCore");
export const CASES = path.join(here, "sotto", "golden.json");
export const ACCEPTED = path.join(here, "sotto", "golden-accepted.json");
/** Typed lines with words he takes back, from slices 08 and 12. Reported, never tuned on. */
export const TAKEBACKS = ["golden-takebacks.json", "golden-soft-cues.json", "golden-soft-cues-2.json"].map((file) => path.join(here, "sotto", file));
/** Lines to tune the soft cues on. Never the ones that score them. */
export const TUNING_LINES = path.join(here, "sotto", "tuning-soft-cues.json");
/** The other models that passed, for the menu's list (`EngineModels.swift`). */
export const MODELS = path.join(here, "sotto", "golden-models.json");
/** A model's answer varies a little from run to run: one case in ten may miss. */
export const MAY_MISS = 0.1;

/** The model and effort the code starts a run with. A line this cannot read is an error, not "". */
export function defaults(launchSource) {
  const setting = (name) => {
    const found = launchSource.match(new RegExp(`static let ${name}(?:\\s*:\\s*String)?\\s*=\\s*"([^"]+)"`))?.[1];
    if (!found) throw new Error(`EngineLaunch.swift no longer says what ${name} is in a form this script reads.`);
    return found;
  };
  return { model: setting("defaultModel"), effort: setting("defaultEffort") };
}

/**
 * What the accepted scores belong to: the file that holds the prompt and the reply form, the
 * file that holds the model, the effort and every argument the CLI is started with, and the
 * cases themselves. Any change to one of them is a new version.
 */
export function goldenVersion(promptSource, launchSource, casesSource) {
  const { model, effort } = defaults(launchSource);
  const hash = createHash("sha256");
  for (const part of [promptSource, launchSource, casesSource, model, effort]) hash.update(part).update("\0");
  return hash.digest("hex").slice(0, 12);
}

const launchSource = () => fs.readFileSync(path.join(core, "EngineLaunch.swift"), "utf8");

export function currentVersion() {
  return goldenVersion(fs.readFileSync(path.join(core, "SottoPrompt.swift"), "utf8"), launchSource(), fs.readFileSync(CASES, "utf8"));
}

/** Why this run may not be recorded as the accepted one, or nothing. */
export function refusal(last, wanted) {
  if (last.model !== wanted.model || last.effort !== wanted.effort) {
    return `This run used ${last.model} at effort ${last.effort}, and the code's defaults are ${wanted.model} at ${wanted.effort}. Set the profile in Sotto's menu back to the defaults, then run this again.`;
  }
  return undefined;
}

/** The models file with one more passed run in it. Runs of another version go: they scored other code. */
export function withModel(before, version, run) {
  const kept = before?.version === version ? before.models.filter((m) => m.model !== run.model) : [];
  return {
    about: "The models besides the default that passed the golden set on this version (npm run sotto:golden -- --model <id> --accept). Sotto's menu may offer only these. Counts and times only.",
    version,
    models: [...kept, run].sort((a, b) => a.model.localeCompare(b.model))
  };
}

/** The run's numbers. Nothing a model wrote is in them. */
export function summary(lines) {
  const scored = lines.filter((line) => line.id);
  const times = scored.map((line) => line.runMs).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    cases: scored.length,
    passed: scored.filter((line) => line.pass).length,
    medianRunMs: times.length ? times[Math.floor(times.length / 2)] : null,
    slowestRunMs: times.length ? times[times.length - 1] : null,
    inputTokens: scored.reduce((sum, line) => sum + (line.inputTokens ?? 0), 0),
    outputTokens: scored.reduce((sum, line) => sum + (line.outputTokens ?? 0), 0),
    sources: scored.reduce((sum, line) => sum + (line.sources ?? 0), 0),
    linksRemoved: scored.reduce((sum, line) => sum + (line.linksRemoved ?? 0), 0)
  };
}

export function passes(result) {
  return result.cases > 0 && result.passed >= Math.ceil(result.cases * (1 - MAY_MISS));
}

async function main(args) {
  const model = args.includes("--model") ? args[args.indexOf("--model") + 1] : undefined;
  if (args.includes("--model") && !/^claude-[a-z0-9-]+$/.test(model ?? "")) throw new Error("--model takes a model id.");
  // Built here, every time: the scores have to belong to the prompt in the source, not to
  // whatever was built or installed last.
  const pkg = path.join(here, "..", "apps", "sotto");
  const built = spawnSync("/usr/bin/swift", ["build", "-c", "release", "--package-path", pkg, "--product", "Sotto"], { encoding: "utf8", timeout: 900_000 });
  if (built.status !== 0) throw new Error(`Sotto did not build:\n${(built.stdout + built.stderr).split("\n").filter((line) => line.includes("error")).slice(0, 5).join("\n")}`);
  const bin = path.join(pkg, ".build", "release", "Sotto");
  if (args.includes("--takebacks")) {
    const show = args.includes("--show");
    // Every set runs even when the gate fails: a run says everything it measured.
    for (const file of args.includes("--tuning") ? [TUNING_LINES] : [HELD, TUNING, ...TAKEBACKS]) {
      // The held-back half is never shown line by line, whatever was asked for.
      const { misses, ...result } = score(file, { bin, show: show && file !== HELD });
      for (const miss of misses) console.log(miss);
      const gate = file === HELD ? (reaches(result) ? "  reaches the bar" : "  BELOW THE BAR: 9 in 10 corrections and every plain line as said") : "";
      console.log(`${path.basename(file)}  ${JSON.stringify(result)}${gate}`);
      if (file === HELD && !reaches(result)) process.exitCode = 1;
    }
    return;
  }
  const out = spawnSync(bin, ["--golden", CASES, ...(args.includes("--show") ? ["--show"] : []), ...(model ? ["--model", model] : [])], { encoding: "utf8", timeout: 1_800_000 });
  const lines = out.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const last = lines.find((line) => line.done);
  if (!last) throw new Error(lines.find((line) => line.error)?.error ?? "This Sotto build has no golden mode, or it stopped early.");
  for (const line of lines.filter((l) => l.id)) {
    const web = line.tools === "web" || line.runs > 1 ? `, ${line.searches} searches, ${line.pages} pages, ${line.sources} sources, ${line.linksRemoved} links removed` : "";
    console.log(`${line.pass ? "pass" : "FAIL"}  ${line.id}  ${line.runMs} ms, ${line.outputTokens} tokens out${web}${line.why?.length ? `  (${line.why.join(", ")})` : ""}`);
    if (line.result) console.log(`      ${String(line.result).replaceAll("\n", "\n      ")}`);
  }
  const result = summary(lines);
  console.log(`\n${result.passed}/${result.cases} passed, median run ${result.medianRunMs} ms, slowest ${result.slowestRunMs} ms, ${result.inputTokens} tokens in, ${result.outputTokens} out (${last.model}, effort ${last.effort})`);
  const screen = JSON.parse(fs.readFileSync(CASES, "utf8")).filter((item) => item.selection || item.visible);
  if (!passes(result) || screen.some((item) => !lines.some((line) => line.id === item.id && line.pass))) {
    process.exitCode = 1;
    return;
  }
  const wanted = defaults(launchSource());
  if (args.includes("--accept") && model && model !== wanted.model) {
    const refused = refusal(last, { model, effort: wanted.effort });
    if (refused) throw new Error(refused);
    const before = fs.existsSync(MODELS) ? JSON.parse(fs.readFileSync(MODELS, "utf8")) : undefined;
    fs.writeFileSync(MODELS, `${JSON.stringify(withModel(before, currentVersion(), { model, effort: last.effort, at: new Date().toISOString().slice(0, 10), ...result }), null, 2)}\n`);
    console.log(`${model} may be offered: ${path.relative(process.cwd(), MODELS)}`);
    return;
  }
  if (args.includes("--accept")) {
    const refused = refusal(last, wanted);
    if (refused) throw new Error(refused);
    const accepted = {
      about: "The version of Sotto's prompt, model and effort that passed the golden set (npm run sotto:golden -- --accept). apps/server/test/sottoGolden.test.ts fails when the code is another version. Counts and times only.",
      version: currentVersion(),
      at: new Date().toISOString().slice(0, 10),
      model: last.model,
      effort: last.effort,
      ...result
    };
    fs.writeFileSync(ACCEPTED, `${JSON.stringify(accepted, null, 2)}\n`);
    console.log(`Accepted as version ${accepted.version}: ${path.relative(process.cwd(), ACCEPTED)}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
