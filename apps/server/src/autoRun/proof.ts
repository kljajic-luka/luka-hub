import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { classifyPath, parseNumstat } from "./guardrails.js";
import { pickPictures, type PictureHint, type PicturePair } from "./pictures.js";
import type { ShellResult } from "./runner.js";

/**
 * The proof protocol (ADR 0032 decision 3, slice 4): the run's first commit adds only
 * tests (Vitest `*.test.ts` or a QA-kit script under a test folder) that fail on the base
 * because of the problem, plus a control that passes. The agent names them in `proof.json`;
 * the runner, not the agent, decides whether the change is proved.
 *
 * The verifier checks the red commit touches only test paths, checks the proof files are
 * byte-identical at head, runs them on clean checkouts of base and head (for `qa-script`,
 * twice on each tree via `ops/qa/shots.mjs`), and requires the screenshot audit to be clean
 * whenever the change touches `apps/web/src`. Anything that is not a clean assertion
 * failure on the base (import/load error, timeout, missing selector, skipped or missing test)
 * is INVALID, not red; passing only on retry is flaky and never authorizes a merge.
 */

export interface ProofTestRef {
  /** Repo-relative test file. */
  file: string;
  /** "describe > test" (or Vitest's full name, words joined by spaces). */
  name: string;
}

export interface ProofFailing extends ProofTestRef {
  /** Text the assertion failure on the base must contain. */
  failureText: string;
}

export interface VitestProofSpec {
  kind?: "vitest";
  /** The invariant the change restores, in one sentence. */
  invariant: string;
  /** The proof files, all added or changed in the red commit. */
  files: string[];
  failing: ProofFailing[];
  /** Tests that pass on both trees: in a proof file, or in a test file the change leaves alone. */
  controls: ProofTestRef[];
}

export interface QaScriptProofSpec {
  kind: "qa-script";
  /** The invariant the change restores, in one sentence. */
  invariant: string;
  /** Repo-relative QA-kit script under a test directory (e.g. `apps/web/test/qa/fix.mjs`). */
  script: string;
  /** Routes driven on the throwaway hub (each starts with `/`). */
  routes: string[];
  /** Text the AssertionError on the base must contain. */
  failureText: string;
  /** Control labels checked with `control(label, fn)` on both base and head. */
  controls: string[];
}

export type ProofSpec = VitestProofSpec | QaScriptProofSpec;

export const PROOF_FILE_NAME = "proof.json";
const MAX_PROOF_FILES = 6;
const MAX_NAMED_TESTS = 12;
const MAX_QA_ROUTES = 6;

function exactKeys(o: Record<string, unknown>, keys: readonly string[]): string | null {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) return `unknown propert${extra.length === 1 ? "y" : "ies"} ${extra.join(", ")}`;
  const missing = keys.filter((k) => !(k in o));
  if (missing.length) return `missing ${missing.join(", ")}`;
  return null;
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;

function safeTestPath(file: unknown): file is string {
  if (typeof file !== "string" || !file || file.length > 200) return false;
  if (file.startsWith("/") || file.includes("\\") || file.split("/").some((s) => s === ".." || s === "." || s === "")) return false;
  return classifyPath(file) === "test";
}

/**
 * Validates `proof.json` strictly: no unknown or missing properties. `{"untestable": "why"}`
 * says no test can express the problem (a rendered page, a screenshot, native code).
 */
export function parseProofSpec(raw: unknown): { spec?: ProofSpec; untestable?: string; error?: string } {
  if (!isObject(raw)) return { error: "proof.json is not a JSON object." };
  if ("untestable" in raw) {
    const bad = exactKeys(raw, ["untestable"]);
    if (bad) return { error: `proof.json: ${bad}.` };
    if (!text(raw.untestable, 600)) return { error: "proof.json: untestable must say why, in at most 600 characters." };
    return { untestable: (raw.untestable as string).trim() };
  }
  if (raw.kind === "qa-script") {
    const bad = exactKeys(raw, ["kind", "invariant", "script", "routes", "failureText", "controls"]);
    if (bad) return { error: `proof.json: ${bad}.` };
    if (!text(raw.invariant, 300) || /\n/.test(raw.invariant as string)) return { error: "proof.json: invariant must be one sentence (at most 300 characters)." };
    if (!safeTestPath(raw.script) || !/\.(?:mjs|js)$/.test(raw.script)) {
      return { error: `proof.json: ${JSON.stringify(raw.script)} is not a repo-relative .mjs/.js file in a test folder.` };
    }
    const routesRaw = raw.routes;
    if (!Array.isArray(routesRaw) || routesRaw.length === 0 || routesRaw.length > MAX_QA_ROUTES) {
      return { error: `proof.json: routes must list 1 to ${MAX_QA_ROUTES} routes.` };
    }
    const routes: string[] = [];
    for (const r of routesRaw) {
      if (typeof r !== "string" || !r.startsWith("/") || r.length > 200 || /\s/.test(r)) {
        return { error: `proof.json: route ${JSON.stringify(r)} must start with / and have no spaces.` };
      }
      routes.push(r);
    }
    if (new Set(routes).size !== routes.length) return { error: "proof.json: routes has duplicates." };
    if (!text(raw.failureText, 300)) return { error: "proof.json: failureText is required (at most 300 characters)." };
    const ctrlsRaw = raw.controls;
    if (!Array.isArray(ctrlsRaw) || ctrlsRaw.length === 0 || ctrlsRaw.length > MAX_NAMED_TESTS) {
      return { error: `proof.json: controls must list 1 to ${MAX_NAMED_TESTS} control labels.` };
    }
    const controls: string[] = [];
    for (const c of ctrlsRaw) {
      if (!text(c, 200)) return { error: "proof.json: every control label must be a non-empty string (at most 200 characters)." };
      controls.push((c as string).trim());
    }
    if (new Set(controls).size !== controls.length) return { error: "proof.json: controls has duplicates." };
    return {
      spec: {
        kind: "qa-script",
        invariant: (raw.invariant as string).trim(),
        script: raw.script,
        routes,
        failureText: (raw.failureText as string).trim(),
        controls
      }
    };
  }
  const expectedKeys = "kind" in raw ? ["kind", "invariant", "files", "failing", "controls"] : ["invariant", "files", "failing", "controls"];
  const bad = exactKeys(raw, expectedKeys);
  if (bad) return { error: `proof.json: ${bad}.` };
  if ("kind" in raw && raw.kind !== "vitest") return { error: `proof.json: unknown kind ${JSON.stringify(raw.kind)}.` };
  if (!text(raw.invariant, 300) || /\n/.test(raw.invariant as string)) return { error: "proof.json: invariant must be one sentence (at most 300 characters)." };
  const files = raw.files;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_PROOF_FILES) return { error: `proof.json: files must list 1 to ${MAX_PROOF_FILES} test files.` };
  for (const f of files) if (!safeTestPath(f)) return { error: `proof.json: ${JSON.stringify(f)} is not a repo-relative test file.` };
  if (new Set(files).size !== files.length) return { error: "proof.json: files has duplicates." };
  const refs = (list: unknown, what: string, extra: readonly string[]): { refs?: Record<string, string>[]; error?: string } => {
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_NAMED_TESTS) return { error: `proof.json: ${what} must list 1 to ${MAX_NAMED_TESTS} tests.` };
    const out: Record<string, string>[] = [];
    for (const item of list) {
      if (!isObject(item)) return { error: `proof.json: every ${what} entry is an object.` };
      const wrong = exactKeys(item, ["file", "name", ...extra]);
      if (wrong) return { error: `proof.json: a ${what} entry has ${wrong}.` };
      if (!safeTestPath(item.file)) return { error: `proof.json: ${what} file ${JSON.stringify(item.file)} is not a repo-relative test file.` };
      if (!text(item.name, 300)) return { error: `proof.json: every ${what} entry needs a test name.` };
      for (const k of extra) if (!text(item[k], 300)) return { error: `proof.json: every ${what} entry needs ${k} (at most 300 characters).` };
      out.push(Object.fromEntries(Object.entries(item).map(([k, v]) => [k, String(v).trim()])));
    }
    return { refs: out };
  };
  const failing = refs(raw.failing, "failing", ["failureText"]);
  if (failing.error) return { error: failing.error };
  for (const t of failing.refs!) if (!files.includes(t.file)) return { error: `proof.json: failing test file ${t.file} is not one of the proof files.` };
  const controls = refs(raw.controls, "controls", []);
  if (controls.error) return { error: controls.error };
  const key = (t: Record<string, string>) => `${t.file}\u0000${t.name}`;
  const failingKeys = new Set(failing.refs!.map(key));
  if (controls.refs!.some((c) => failingKeys.has(key(c)))) return { error: "proof.json: a test cannot be both failing and a control." };
  return {
    spec: {
      invariant: (raw.invariant as string).trim(),
      files: files as string[],
      failing: failing.refs!.map((t) => ({ file: t.file, name: t.name, failureText: t.failureText })),
      controls: controls.refs!.map((t) => ({ file: t.file, name: t.name }))
    }
  };
}

// ---- Vitest's JSON report ----

export interface TestOutcome {
  file: string;
  name: string;
  status: "passed" | "failed" | "skipped" | "missing" | "ambiguous";
  /** First lines of the failure, when it failed. */
  message?: string;
}

interface VitestAssertion {
  ancestorTitles?: string[];
  title?: string;
  fullName?: string;
  status?: string;
  failureMessages?: string[];
}

interface VitestFileResult {
  name?: string;
  status?: string;
  message?: string;
  assertionResults?: VitestAssertion[];
}

export interface VitestReport {
  testResults?: VitestFileResult[];
}

const firstLines = (s: string, n = 3) =>
  s
    .split("\n")
    .slice(0, n)
    .join("\n")
    .slice(0, 500);

function findFile(report: VitestReport, file: string): VitestFileResult | undefined {
  return report.testResults?.find((r) => typeof r.name === "string" && (r.name === file || r.name.endsWith(`/${file}`)));
}

/** Matches "a > b > test" or Vitest's own "a b test". */
function sameName(a: VitestAssertion, name: string): boolean {
  const titles = [...(a.ancestorTitles ?? []), a.title ?? ""];
  return titles.join(" > ") === name || a.fullName === name || titles.join(" ") === name;
}

/** Why a file did not load, or null when it ran its tests. */
export function loadError(report: VitestReport, file: string): string | null {
  const f = findFile(report, file);
  if (!f) return `${file} was not collected (no test file ran).`;
  const tests = f.assertionResults ?? [];
  if (f.message?.trim()) return `${file} did not load: ${firstLines(f.message, 2)}`;
  if (tests.length === 0) return `${file} collected no tests.`;
  return null;
}

export function outcome(report: VitestReport, ref: ProofTestRef): TestOutcome {
  const tests = (findFile(report, ref.file)?.assertionResults ?? []).filter((a) => sameName(a, ref.name));
  if (tests.length === 0) return { ...ref, status: "missing" };
  if (tests.length > 1) return { ...ref, status: "ambiguous" };
  const t = tests[0];
  const message = (t.failureMessages ?? []).join("\n");
  const status = t.status === "passed" ? "passed" : t.status === "failed" ? "failed" : "skipped";
  return { ...ref, status, ...(status === "failed" && message ? { message: firstLines(message) } : {}) };
}

/** A clean assertion failure that names the expected text; anything else is INVALID. */
export function redReason(o: TestOutcome, failureText: string): string | null {
  const label = `"${o.name}"`;
  if (o.status === "missing") return `${label} was not found in ${o.file}.`;
  if (o.status === "ambiguous") return `${label} matches more than one test in ${o.file}.`;
  if (o.status === "skipped") return `${label} was skipped.`;
  if (o.status !== "failed") return null;
  const msg = o.message ?? "";
  if (/TestTimeoutError|timed out/i.test(msg)) return `${label} timed out instead of failing an assertion.`;
  if (!/^AssertionError\b/.test(msg.trimStart())) return `${label} failed with ${msg.split("\n")[0].slice(0, 160) || "an error"}, not an assertion.`;
  if (!msg.includes(failureText)) return `${label} failed, but its message does not contain ${JSON.stringify(failureText)}: ${msg.split("\n")[0].slice(0, 160)}`;
  return null;
}

// ---- The verifier ----

export interface AuditSummary {
  ok: boolean;
  routes: string[];
  consoleErrors: number;
  httpErrors: number;
  overflowIssues: number;
  contrastIssues: number;
  /** Screenshot PNG file names captured on head (for the supervisor and Claude review). */
  screenshots: string[];
  /** First few issue descriptions when `ok` is false. */
  issues?: string[];
}

export interface ProofReceipt {
  kind: "vitest" | "qa-script";
  base: string;
  head: string;
  redCommit: string;
  /** sha256 of the spec and the proof files' blob ids at the red commit. */
  proofHash: string;
  /** sha256 of the Node version and the base's lockfile. */
  envHash: string;
  node: string;
  invariant: string;
  files: string[];
  /** Routes driven by a `qa-script` proof. */
  routes?: string[];
  /** How many runs per tree (`2` for `qa-script`). */
  runs?: number;
  /** Head screenshot audit (present for `qa-script` and whenever `apps/web/src` changed). */
  audit?: AuditSummary;
  /** The failing tests on the base: failed with the expected assertion. */
  baseResult: TestOutcome[];
  /** The same tests on head: passed. */
  headResult: TestOutcome[];
  controls: { base: TestOutcome[]; head: TestOutcome[] };
  durationMs: number;
  at: string;
}

export type ProofStatus =
  /** A valid receipt: red on the base, green on head (plus clean audit if web-affecting). */
  | "proved"
  /** No proof.json. */
  | "none"
  /** The agent says no test can express the problem. */
  | "untestable"
  /** proof.json or the red commit is not acceptable. */
  | "bad-proof"
  /** The base run was not a clean red (load error, timeout, skipped, wrong reason, red control, flaky). */
  | "invalid"
  /** The named tests already pass on the base: nothing to prove. */
  | "passes-on-base"
  /** A proof file changed after the red commit. */
  | "frozen-edited"
  /** The proof does not pass on head (or only passed on retry). */
  | "head-failed"
  /** The screenshot audit failed on head for a web-affecting change. */
  | "audit-failed"
  /** Main passes the proof after a rebase: the problem is already fixed there. */
  | "already-satisfied"
  /** Stopped while it ran. */
  | "aborted";

/** `pictures`: before and after, null when the change shows nowhere, absent when nobody looked. */
export type ProofVerdict = { status: "proved"; receipt: ProofReceipt; pictures?: PicturePair | null } | { status: Exclude<ProofStatus, "proved">; reason: string; details?: string };

export interface ProofEnv {
  repoDir: string;
  /** Temporary checkouts go here: `<treesDir>/base` and `<treesDir>/head`. */
  treesDir: string;
  /** Reports and the receipt go here. */
  outDir: string;
  /** git in a directory; worktree add and remove in the main checkout run one at a time. */
  git: (args: string[], cwd?: string) => Promise<ShellResult>;
  /** Runs Vitest (or any command) in a checkout. */
  run: (cmd: string, args: string[], cwd: string) => Promise<ShellResult>;
  /** The runner's dependency preparation (APFS clone or npm ci, then packages/core). */
  prepareDeps: (worktree: string) => Promise<{ ok: boolean; reason?: string; aborted?: boolean }>;
  /**
   * Stops orphaned processes still working in the checkouts. The base runs main's code, so
   * a bug the change fixes can leave a process behind there (seen with #51's fake Chrome).
   */
  sweep?: (dirs: string[]) => Promise<unknown>;
  now?: () => Date;
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

async function blobId(env: ProofEnv, rev: string, file: string): Promise<string | null> {
  const res = await env.git(["rev-parse", "--verify", "--quiet", `${rev}:${file}`], env.repoDir);
  return res.code === 0 ? res.stdout.trim() || null : null;
}

/** The red commit's changes: `A`, `M`, `D` or `R<n>` with paths. */
async function redCommitChanges(env: ProofEnv, red: string): Promise<{ status: string; paths: string[] }[] | null> {
  const res = await env.git(["diff-tree", "--no-commit-id", "-r", "-M", "--name-status", "--root", red], env.repoDir);
  if (res.code !== 0) return null;
  return res.stdout
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((p) => p.length >= 2 && p[0])
    .map(([status, ...paths]) => ({ status, paths }));
}

async function checkout(env: ProofEnv, dir: string, rev: string): Promise<string | null> {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const add = await env.git(["worktree", "add", "--detach", "--quiet", dir, rev], env.repoDir);
  return add.code === 0 ? null : `git worktree add ${rev.slice(0, 7)} failed: ${add.stderr.trim().slice(0, 300)}`;
}

async function removeTree(env: ProofEnv, dir: string): Promise<void> {
  await env.git(["worktree", "remove", "--force", dir], env.repoDir);
  fs.rmSync(dir, { recursive: true, force: true });
}

async function runVitest(env: ProofEnv, tree: string, files: string[], label: string): Promise<{ report?: VitestReport; error?: string; aborted?: boolean }> {
  const out = path.join(env.outDir, `vitest-${label}.json`);
  fs.rmSync(out, { force: true });
  const res = await env.run("npx", ["--no-install", "vitest", "run", "--retry=0", "--reporter=json", `--outputFile=${out}`, ...files], tree);
  if (res.aborted) return { aborted: true };
  if (res.timedOut) return { error: `Vitest timed out on the ${label}.` };
  try {
    return { report: JSON.parse(fs.readFileSync(out, "utf8")) as VitestReport };
  } catch {
    const tail = `${res.stdout}\n${res.stderr}`.trim().split("\n").slice(-6).join("\n");
    return { error: `Vitest wrote no report on the ${label} (exit ${res.code}). ${tail}`.trim() };
  }
}

interface QaScriptFailure {
  file?: string;
  route?: string;
  width?: number;
  theme?: string;
  control?: string;
  kind?: "assertion" | "error";
  name?: string;
  message?: string;
}

export interface QaShotsReport {
  shots?: { file?: string; route?: string; width?: number; theme?: string }[];
  consoleErrors?: unknown[];
  httpErrors?: unknown[];
  overflowIssues?: unknown[];
  contrastIssues?: unknown[];
  scriptResult?: {
    script?: string;
    status?: "passed" | "failed" | "control-failed" | "load-error";
    loadError?: string;
    controlsPassed?: string[];
    controlFailures?: QaScriptFailure[];
    failures?: QaScriptFailure[];
  };
}

function summarizeAudit(report: QaShotsReport, routes: string[]): AuditSummary {
  const consoleErrs = report.consoleErrors ?? [];
  const httpErrs = report.httpErrors ?? [];
  const overflowErrs = report.overflowIssues ?? [];
  const contrastErrs = report.contrastIssues ?? [];
  const issues: string[] = [];
  for (const c of consoleErrs.slice(0, 2)) {
    const msg = typeof c === "string" ? c : String((c as { message?: unknown })?.message ?? c);
    issues.push(`console error: ${msg.split("\n")[0].slice(0, 120)}`);
  }
  for (const h of httpErrs.slice(0, 2)) {
    const obj = h as { status?: unknown; url?: unknown };
    issues.push(`HTTP ${obj?.status ?? "?"} ${String(obj?.url ?? "").slice(0, 100)}`);
  }
  for (const o of overflowErrs.slice(0, 2)) {
    const obj = o as { route?: unknown; width?: unknown; delta?: unknown };
    issues.push(`overflow on ${obj?.route ?? "/"} at ${obj?.width ?? "?"}px (+${obj?.delta ?? "?"}px)`);
  }
  for (const k of contrastErrs.slice(0, 2)) {
    const obj = k as { route?: unknown; width?: unknown; text?: unknown; ratio?: unknown };
    issues.push(`contrast ${obj?.ratio ?? "?"} on "${String(obj?.text ?? "").slice(0, 30)}" (${obj?.route ?? "/"} ${obj?.width ?? "?"}px)`);
  }
  return {
    ok: consoleErrs.length === 0 && httpErrs.length === 0 && overflowErrs.length === 0 && contrastErrs.length === 0,
    routes,
    consoleErrors: consoleErrs.length,
    httpErrors: httpErrs.length,
    overflowIssues: overflowErrs.length,
    contrastIssues: contrastErrs.length,
    screenshots: (report.shots ?? []).map((s) => s.file).filter((f): f is string => typeof f === "string"),
    ...(issues.length ? { issues } : {})
  };
}

async function runQaShots(
  env: ProofEnv,
  tree: string,
  routes: string[],
  label: string,
  script?: string
): Promise<{ report?: QaShotsReport; error?: string; aborted?: boolean }> {
  const out = path.join(env.outDir, label);
  fs.rmSync(out, { recursive: true, force: true });
  const args = [
    "ops/qa/shots.mjs",
    "--out",
    out,
    "--no-fail",
    ...(routes.some((r) => r.includes("autoRuns=1")) ? ["--auto-runs"] : []),
    ...routes.flatMap((r) => ["--route", r]),
    ...(script ? ["--script", path.join(tree, script)] : [])
  ];
  const res = await env.run("node", args, tree);
  if (res.aborted) return { aborted: true };
  if (res.timedOut) return { error: `QA kit timed out on ${label}.` };
  try {
    return { report: JSON.parse(fs.readFileSync(path.join(out, "shots.json"), "utf8")) as QaShotsReport };
  } catch {
    const tail = `${res.stdout}\n${res.stderr}`.trim().split("\n").slice(-6).join("\n");
    return { error: `QA kit wrote no shots.json on ${label} (exit ${res.code}). ${tail}`.trim() };
  }
}

function specFiles(spec: ProofSpec): string[] {
  return spec.kind === "qa-script" ? [spec.script] : spec.files;
}

function qaRedIssue(spec: QaScriptProofSpec, report: QaShotsReport, shortBase: string): { kind: "passes" | "invalid"; reason: string } | { kind: "red"; message: string } {
  const sr = report.scriptResult;
  if (!sr) return { kind: "invalid", reason: `On the base (${shortBase}): shots.json had no scriptResult.` };
  if (sr.status === "load-error") return { kind: "invalid", reason: `On the base (${shortBase}): ${sr.loadError ?? "script did not load."}` };
  const ctrlFail = sr.controlFailures?.[0];
  if (ctrlFail) return { kind: "invalid", reason: `The control "${ctrlFail.control ?? "control"}" does not pass on the base (${shortBase}): ${ctrlFail.message ?? "failed"}.` };
  const passedCtrls = new Set(sr.controlsPassed ?? []);
  const missingCtrl = spec.controls.find((c) => !passedCtrls.has(c));
  if (missingCtrl) return { kind: "invalid", reason: `The control "${missingCtrl}" did not run or pass on the base (${shortBase}).` };
  const failures = sr.failures ?? [];
  if (failures.length === 0) return { kind: "passes", reason: `The proof already passes on main (${shortBase}).` };
  const nonAssert = failures.find((f) => f.kind !== "assertion");
  if (nonAssert) {
    return {
      kind: "invalid",
      reason: `Not a clean red on the base (${shortBase}): failed with ${nonAssert.name || "Error"} (${(nonAssert.message ?? "").split("\n")[0].slice(0, 140)}), not an assertion.`
    };
  }
  const matched = failures.find((f) => (f.message ?? "").includes(spec.failureText));
  if (!matched) {
    return {
      kind: "invalid",
      reason: `Not a clean red on the base (${shortBase}): assertion message does not contain ${JSON.stringify(spec.failureText)}: ${(failures[0]?.message ?? "").split("\n")[0].slice(0, 160)}`
    };
  }
  return { kind: "red", message: `${matched.name ?? "AssertionError"}: ${matched.message ?? ""}`.trim() };
}

function qaHeadIssue(spec: QaScriptProofSpec, report: QaShotsReport, shortHead: string): string | null {
  const sr = report.scriptResult;
  if (!sr) return `On head (${shortHead}): shots.json had no scriptResult.`;
  if (sr.status === "load-error") return `On head (${shortHead}): ${sr.loadError ?? "script did not load."}`;
  const ctrlFail = sr.controlFailures?.[0];
  if (ctrlFail) return `The control "${ctrlFail.control ?? "control"}" failed on head (${shortHead}): ${ctrlFail.message ?? "failed"}.`;
  const passedCtrls = new Set(sr.controlsPassed ?? []);
  const missingCtrl = spec.controls.find((c) => !passedCtrls.has(c));
  if (missingCtrl) return `The control "${missingCtrl}" did not run or pass on head (${shortHead}).`;
  const fail = sr.failures?.[0];
  if (fail) return `The proof failed on head (${shortHead}): ${(fail.message ?? fail.name ?? "failed").split("\n")[0].slice(0, 180)}`;
  return null;
}

/** Runs something that may fail without changing the verdict; undefined when it did. */
async function courtesy<T>(fn: () => Promise<T | undefined>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

/**
 * The screens of main next to the change's. Only when they differ is each side shot once
 * more, to tell the change from what moves by itself. Undefined when the kit did not run.
 */
async function beforeAndAfter(env: ProofEnv, o: { baseDir: string; headDir: string; routes: string[]; after: QaShotsReport; hint: PictureHint }): Promise<PicturePair | null | undefined> {
  const set = (label: string, r: QaShotsReport) => ({ dir: path.join(env.outDir, label), shots: r.shots ?? [] });
  const after = [set("head-shots", o.after)];
  const base = await runQaShots(env, o.baseDir, o.routes, "base-shots");
  if (!base.report) return undefined;
  const before = [set("base-shots", base.report)];
  if (!pickPictures(before, after, o.hint)) return null;
  for (const [tree, label, side] of [[o.baseDir, "base-shots-2", before], [o.headDir, "head-shots-2", after]] as const) {
    const again = await runQaShots(env, tree, o.routes, label);
    if (!again.report) return undefined;
    side.push(set(label, again.report));
  }
  return pickPictures(before, after, o.hint);
}

/**
 * Runs the proof pair. `base` is the main the change will merge into, `redCommit` the
 * run's first commit (tests only), `head` the change. Never touches the run's worktree.
 */
export async function verifyProof(
  env: ProofEnv,
  o: { spec: ProofSpec; base: string; head: string; redCommit: string; auditRoutes?: string[]; webAffected?: boolean; /** Also look for a before and after (ADR 0065); never part of the verdict. */ pictures?: PictureHint }
): Promise<ProofVerdict> {
  const started = Date.now();
  const { spec, base, head, redCommit } = o;
  const short = (s: string) => s.slice(0, 7);
  const files = specFiles(spec);

  // The red commit adds or changes tests only, and holds every proof file.
  const changes = await redCommitChanges(env, redCommit);
  if (!changes) return { status: "bad-proof", reason: `Could not read the red commit ${short(redCommit)}.` };
  const notTests = changes.flatMap((c) => c.paths).filter((p) => classifyPath(p) !== "test");
  if (notTests.length) return { status: "bad-proof", reason: `The red commit ${short(redCommit)} changes more than tests: ${notTests.slice(0, 5).join(", ")}.` };
  const removed = changes.filter((c) => c.status === "D" || c.status.startsWith("R")).flatMap((c) => c.paths.slice(0, 1));
  if (removed.length) return { status: "bad-proof", reason: `The red commit deletes or renames tests: ${removed.slice(0, 5).join(", ")}.` };
  const added = new Set(changes.flatMap((c) => c.paths));
  const notInRed = files.filter((f) => !added.has(f));
  if (notInRed.length) return { status: "bad-proof", reason: `Proof files not in the red commit ${short(redCommit)}: ${notInRed.join(", ")}.` };

  // Frozen: every proof file is byte-identical at head.
  const blobs: Record<string, string> = {};
  const edited: string[] = [];
  for (const f of files) {
    const atRed = await blobId(env, redCommit, f);
    if (!atRed) return { status: "bad-proof", reason: `${f} is not in the red commit.` };
    blobs[f] = atRed;
    if ((await blobId(env, head, f)) !== atRed) edited.push(f);
  }
  if (edited.length) {
    return {
      status: "frozen-edited",
      reason: `A proof file changed after the red commit: ${edited.join(", ")}.`,
      details: `Restore ${edited.length === 1 ? "it" : "them"} exactly as in the red commit (git checkout ${short(redCommit)} -- ${edited.join(" ")}) and fix the code instead.`
    };
  }
  const outside = spec.kind === "qa-script" ? [] : [...new Set(spec.controls.map((c) => c.file).filter((f) => !files.includes(f)))];
  for (const f of outside) {
    const atBase = await blobId(env, base, f);
    if (!atBase) return { status: "bad-proof", reason: `Control file ${f} is not on main; put the control in a proof file.` };
    if ((await blobId(env, head, f)) !== atBase) return { status: "bad-proof", reason: `Control file ${f} changed in this run; put the control in a proof file.` };
  }
  const proofHash = sha256(JSON.stringify({ spec, blobs }));

  const isWebAffected = async (): Promise<boolean> => {
    if (o.webAffected !== undefined) return o.webAffected;
    const diff = await env.git(["diff", "--numstat", base, head], env.repoDir);
    return parseNumstat(diff.stdout).some((f) => f.path.startsWith("apps/web/src/"));
  };

  fs.mkdirSync(env.outDir, { recursive: true, mode: 0o700 });
  const baseDir = path.join(env.treesDir, "base");
  const headDir = path.join(env.treesDir, "head");
  try {
    // ---- Base: the proof files from the red commit on a clean checkout of main ----
    const baseErr = await checkout(env, baseDir, base);
    if (baseErr) return { status: "invalid", reason: baseErr };
    const baseDeps = await env.prepareDeps(baseDir);
    if (baseDeps.aborted) return { status: "aborted", reason: "Stopped during the proof." };
    if (!baseDeps.ok) return { status: "invalid", reason: `Could not prepare the base checkout: ${baseDeps.reason ?? "dependencies failed"}` };
    for (const f of files) {
      const blob = await env.git(["cat-file", "blob", blobs[f]], env.repoDir);
      if (blob.code !== 0) return { status: "invalid", reason: `Could not read ${f} from the red commit.` };
      fs.mkdirSync(path.dirname(path.join(baseDir, f)), { recursive: true });
      fs.writeFileSync(path.join(baseDir, f), blob.stdout);
    }
    const lock = (() => {
      try {
        return fs.readFileSync(path.join(baseDir, "package-lock.json"), "utf8");
      } catch {
        return "";
      }
    })();
    const envHash = sha256(`node ${process.version}\n${lock}`);

    if (spec.kind === "qa-script") {
      // Two clean isolated runs on the base.
      const baseRuns: QaShotsReport[] = [];
      for (const label of ["base-1", "base-2"]) {
        const res = await runQaShots(env, baseDir, spec.routes, label, spec.script);
        if (res.aborted) return { status: "aborted", reason: "Stopped during the proof." };
        if (!res.report) return { status: "invalid", reason: res.error ?? "The QA kit failed on the base." };
        baseRuns.push(res.report);
      }
      const r1 = qaRedIssue(spec, baseRuns[0], short(base));
      const r2 = qaRedIssue(spec, baseRuns[1], short(base));
      if (r1.kind === "passes" && r2.kind === "passes") return { status: "passes-on-base", reason: r1.reason };
      if (r1.kind === "invalid") return { status: "invalid", reason: r1.reason };
      if (r2.kind === "invalid") return { status: "invalid", reason: r2.reason };
      if (r1.kind !== "red" || r2.kind !== "red") {
        return { status: "invalid", reason: `Flaky on the base (${short(base)}): passed on one of two runs.` };
      }

      // ---- Head: two clean passes, plus clean screenshot audit ----
      const headErr = await checkout(env, headDir, head);
      if (headErr) return { status: "invalid", reason: headErr };
      const headDeps = await env.prepareDeps(headDir);
      if (headDeps.aborted) return { status: "aborted", reason: "Stopped during the proof." };
      if (!headDeps.ok) return { status: "invalid", reason: `Could not prepare the head checkout: ${headDeps.reason ?? "dependencies failed"}` };
      const headRuns: QaShotsReport[] = [];
      for (const label of ["head-1", "head-2"]) {
        const res = await runQaShots(env, headDir, spec.routes, label, spec.script);
        if (res.aborted) return { status: "aborted", reason: "Stopped during the proof." };
        if (!res.report) return { status: "head-failed", reason: res.error ?? "The QA kit failed on head." };
        headRuns.push(res.report);
      }
      const h1 = qaHeadIssue(spec, headRuns[0], short(head));
      const h2 = qaHeadIssue(spec, headRuns[1], short(head));
      if (h1 && !h2) {
        return { status: "head-failed", reason: `Flaky proof on head (${short(head)}): failed on run 1 and passed only on retry (${h1}).` };
      }
      if (!h1 && h2) {
        return { status: "head-failed", reason: `Flaky proof on head (${short(head)}): passed run 1 but failed run 2 (${h2}).` };
      }
      if (h1) return { status: "head-failed", reason: h1 };

      const a1 = summarizeAudit(headRuns[0], spec.routes);
      const a2 = summarizeAudit(headRuns[1], spec.routes);
      if (!a1.ok) return { status: "audit-failed", reason: `The screenshot audit failed on head (${short(head)}): ${a1.issues?.join("; ") || "audit failed"}.` };
      if (!a2.ok) return { status: "audit-failed", reason: `The screenshot audit failed on head (${short(head)}): ${a2.issues?.join("; ") || "audit failed"}.` };

      const label = spec.routes.join(", ");
      const receipt: ProofReceipt = {
        kind: "qa-script",
        base,
        head,
        redCommit,
        proofHash,
        envHash,
        node: process.version,
        invariant: spec.invariant,
        files,
        routes: spec.routes,
        runs: 2,
        audit: a1,
        baseResult: [{ file: spec.script, name: label, status: "failed", message: r1.message }],
        headResult: [{ file: spec.script, name: label, status: "passed" }],
        controls: {
          base: spec.controls.map((c) => ({ file: spec.script, name: c, status: "passed" })),
          head: spec.controls.map((c) => ({ file: spec.script, name: c, status: "passed" }))
        },
        durationMs: Date.now() - started,
        at: (env.now?.() ?? new Date()).toISOString()
      };
      fs.writeFileSync(path.join(env.outDir, "proof-receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
      // The four runs of the proof already hold both sides twice.
      const set = (side: string, reports: QaShotsReport[]) => reports.map((r, i) => ({ dir: path.join(env.outDir, `${side}-${i + 1}`), shots: r.shots ?? [] }));
      const pictures = o.pictures ? await courtesy(async () => pickPictures(set("base", baseRuns), set("head", headRuns), o.pictures)) : undefined;
      return { status: "proved", receipt, ...(pictures !== undefined ? { pictures } : {}) };
    }

    // ---- Vitest proof ----
    const runFiles = [...files, ...outside];
    const onBase = await runVitest(env, baseDir, runFiles, "base");
    if (onBase.aborted) return { status: "aborted", reason: "Stopped during the proof." };
    if (!onBase.report) return { status: "invalid", reason: onBase.error ?? "Vitest failed on the base." };
    for (const f of runFiles) {
      const err = loadError(onBase.report, f);
      if (err) return { status: "invalid", reason: `On the base (${short(base)}): ${err}` };
    }
    const baseResult = spec.failing.map((t) => outcome(onBase.report!, { file: t.file, name: t.name }));
    const baseControls = spec.controls.map((t) => outcome(onBase.report!, t));
    const passing = baseResult.filter((r) => r.status === "passed");
    if (passing.length) {
      return {
        status: "passes-on-base",
        reason: `The proof already passes on main (${short(base)}): ${passing.map((r) => `"${r.name}"`).join(", ")}.`
      };
    }
    for (let i = 0; i < spec.failing.length; i += 1) {
      const why = redReason(baseResult[i], spec.failing[i].failureText);
      if (why) return { status: "invalid", reason: `Not a clean red on the base (${short(base)}): ${why}` };
    }
    const redControl = baseControls.find((c) => c.status !== "passed");
    if (redControl) return { status: "invalid", reason: `The control "${redControl.name}" does not pass on the base (${short(base)}): ${redControl.status}.` };

    // ---- Head: the committed change, with the same proof files ----
    const headErr = await checkout(env, headDir, head);
    if (headErr) return { status: "invalid", reason: headErr };
    const headDeps = await env.prepareDeps(headDir);
    if (headDeps.aborted) return { status: "aborted", reason: "Stopped during the proof." };
    if (!headDeps.ok) return { status: "invalid", reason: `Could not prepare the head checkout: ${headDeps.reason ?? "dependencies failed"}` };
    const onHead = await runVitest(env, headDir, runFiles, "head");
    if (onHead.aborted) return { status: "aborted", reason: "Stopped during the proof." };
    if (!onHead.report) return { status: "head-failed", reason: onHead.error ?? "Vitest failed on head." };
    for (const f of runFiles) {
      const err = loadError(onHead.report, f);
      if (err) return { status: "head-failed", reason: `On head (${short(head)}): ${err}` };
    }
    const headResult = spec.failing.map((t) => outcome(onHead.report!, { file: t.file, name: t.name }));
    const headControls = spec.controls.map((t) => outcome(onHead.report!, t));
    const notGreen = [...headResult, ...headControls].filter((r) => r.status !== "passed");
    if (notGreen.length) {
      return {
        status: "head-failed",
        reason: `The proof does not pass on head (${short(head)}): ${notGreen.map((r) => `"${r.name}" ${r.status}`).join(", ")}.`,
        details: notGreen.map((r) => r.message).filter(Boolean).join("\n\n")
      };
    }

    let audit: AuditSummary | undefined;
    // A change outside the web app shows nowhere on screen.
    let pictures: PicturePair | null | undefined = o.pictures ? null : undefined;
    if (await isWebAffected()) {
      const routes = o.auditRoutes?.length ? o.auditRoutes : ["/"];
      const shots = await runQaShots(env, headDir, routes, "head-shots");
      if (shots.aborted) return { status: "aborted", reason: "Stopped during the proof." };
      if (!shots.report) return { status: "audit-failed", reason: shots.error ?? "The screenshot audit failed to run on head." };
      audit = summarizeAudit(shots.report, routes);
      if (!audit.ok) {
        return { status: "audit-failed", reason: `The screenshot audit failed on head (${short(head)}): ${audit.issues?.join("; ") || "audit failed"}.` };
      }
      if (o.pictures) pictures = await courtesy(() => beforeAndAfter(env, { baseDir, headDir, routes, after: shots.report as QaShotsReport, hint: o.pictures as PictureHint }));
    }

    const receipt: ProofReceipt = {
      kind: "vitest",
      base,
      head,
      redCommit,
      proofHash,
      envHash,
      node: process.version,
      invariant: spec.invariant,
      files,
      ...(audit ? { audit } : {}),
      baseResult,
      headResult,
      controls: { base: baseControls, head: headControls },
      durationMs: Date.now() - started,
      at: (env.now?.() ?? new Date()).toISOString()
    };
    fs.writeFileSync(path.join(env.outDir, "proof-receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
    return { status: "proved", receipt, ...(pictures !== undefined ? { pictures } : {}) };
  } finally {
    await env.sweep?.([baseDir, headDir]);
    await removeTree(env, baseDir);
    await removeTree(env, headDir);
    fs.rmSync(env.treesDir, { recursive: true, force: true });
  }
}

/** The plain "Proof" section of the PR body. */
export function proofSection(p: { status: ProofStatus; reason?: string; receipt?: ProofReceipt }): string {
  if (p.status !== "proved" || !p.receipt) {
    return ["## Proof", "", `None, so this PR waits for Luka: ${p.reason ?? "no proof."}`].join("\n");
  }
  const r = p.receipt;
  const short = (s: string) => s.slice(0, 7);
  const failed = r.baseResult.map((t) => `\`${t.name}\` (${(t.message ?? "").split("\n")[0].slice(0, 140)})`).join("; ");
  const controls = r.controls.head.map((t) => `\`${t.name}\``).join(", ");
  const runsNote = r.runs && r.runs > 1 ? ` (${r.runs} runs each)` : "";
  const auditLine = r.audit
    ? `- Screenshot audit on head (${r.audit.routes.join(", ")}): clean (0 console, 0 HTTP, 0 overflow, 0 contrast issues; ${r.audit.screenshots.length} screenshot${r.audit.screenshots.length === 1 ? "" : "s"}).`
    : null;
  return [
    "## Proof",
    "",
    `${r.invariant}`,
    "",
    `- Failed before: ${failed}, on main \`${short(r.base)}\` with the proof files from \`${short(r.redCommit)}\`.`,
    `- Passes now: on \`${short(r.head)}\`, proof files unchanged since the red commit${runsNote}.`,
    `- Control${r.controls.head.length === 1 ? "" : "s"} passed on both: ${controls}.`,
    ...(auditLine ? [auditLine] : []),
    `- Receipt: ${r.kind}, proof \`${r.proofHash.slice(0, 12)}\`, environment \`${r.envHash.slice(0, 12)}\` (Node ${r.node}), ${(r.durationMs / 1000).toFixed(1)} s.`
  ].join("\n");
}
