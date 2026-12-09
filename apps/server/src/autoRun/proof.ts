import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { classifyPath } from "./guardrails.js";
import type { ShellResult } from "./runner.js";

/**
 * The proof protocol (ADR 0032 decision 3): the run's first commit adds only tests that
 * fail on the base because of the problem, plus a control that passes. The agent names
 * them in `proof.json`; the runner, not the agent, decides whether the change is proved.
 *
 * The verifier checks the red commit touches only test paths, runs the proof files from
 * the red commit on a clean checkout of the base (red for the stated reason, control
 * green), checks the proof files are byte-identical at head, and runs them on head
 * (now green, control green). Anything that is not a clean assertion failure on the base
 * (an import error, a syntax error, a timeout, a skipped or missing test) is INVALID, not
 * red. The receipt binds the result to the base, head and red commits.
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

export interface ProofSpec {
  /** The invariant the change restores, in one sentence. */
  invariant: string;
  /** The proof files, all added or changed in the red commit. */
  files: string[];
  failing: ProofFailing[];
  /** Tests that pass on both trees: in a proof file, or in a test file the change leaves alone. */
  controls: ProofTestRef[];
}

export const PROOF_FILE_NAME = "proof.json";
const MAX_PROOF_FILES = 6;
const MAX_NAMED_TESTS = 12;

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
  const bad = exactKeys(raw, ["invariant", "files", "failing", "controls"]);
  if (bad) return { error: `proof.json: ${bad}.` };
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

export interface ProofReceipt {
  kind: "vitest";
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
  /** The failing tests on the base: failed with the expected assertion. */
  baseResult: TestOutcome[];
  /** The same tests on head: passed. */
  headResult: TestOutcome[];
  controls: { base: TestOutcome[]; head: TestOutcome[] };
  durationMs: number;
  at: string;
}

export type ProofStatus =
  /** A valid receipt: red on the base, green on head. */
  | "proved"
  /** No proof.json. */
  | "none"
  /** The agent says no test can express the problem. */
  | "untestable"
  /** proof.json or the red commit is not acceptable. */
  | "bad-proof"
  /** The base run was not a clean red (load error, timeout, skipped, wrong reason, red control). */
  | "invalid"
  /** The named tests already pass on the base: nothing to prove. */
  | "passes-on-base"
  /** A proof file changed after the red commit. */
  | "frozen-edited"
  /** The proof does not pass on head. */
  | "head-failed"
  /** Main passes the proof after a rebase: the problem is already fixed there. */
  | "already-satisfied"
  /** Stopped while it ran. */
  | "aborted";

export type ProofVerdict = { status: "proved"; receipt: ProofReceipt } | { status: Exclude<ProofStatus, "proved">; reason: string; details?: string };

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

/**
 * Runs the proof pair. `base` is the main the change will merge into, `redCommit` the
 * run's first commit (tests only), `head` the change. Never touches the run's worktree.
 */
export async function verifyProof(env: ProofEnv, o: { spec: ProofSpec; base: string; head: string; redCommit: string }): Promise<ProofVerdict> {
  const started = Date.now();
  const { spec, base, head, redCommit } = o;
  const short = (s: string) => s.slice(0, 7);

  // The red commit adds or changes tests only, and holds every proof file.
  const changes = await redCommitChanges(env, redCommit);
  if (!changes) return { status: "bad-proof", reason: `Could not read the red commit ${short(redCommit)}.` };
  const notTests = changes.flatMap((c) => c.paths).filter((p) => classifyPath(p) !== "test");
  if (notTests.length) return { status: "bad-proof", reason: `The red commit ${short(redCommit)} changes more than tests: ${notTests.slice(0, 5).join(", ")}.` };
  const removed = changes.filter((c) => c.status === "D" || c.status.startsWith("R")).flatMap((c) => c.paths.slice(0, 1));
  if (removed.length) return { status: "bad-proof", reason: `The red commit deletes or renames tests: ${removed.slice(0, 5).join(", ")}.` };
  const added = new Set(changes.flatMap((c) => c.paths));
  const notInRed = spec.files.filter((f) => !added.has(f));
  if (notInRed.length) return { status: "bad-proof", reason: `Proof files not in the red commit ${short(redCommit)}: ${notInRed.join(", ")}.` };

  // Frozen: every proof file is byte-identical at head.
  const blobs: Record<string, string> = {};
  const edited: string[] = [];
  for (const f of spec.files) {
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
  // A control outside the proof files must be a test the change leaves alone.
  const outside = [...new Set(spec.controls.map((c) => c.file).filter((f) => !spec.files.includes(f)))];
  for (const f of outside) {
    const atBase = await blobId(env, base, f);
    if (!atBase) return { status: "bad-proof", reason: `Control file ${f} is not on main; put the control in a proof file.` };
    if ((await blobId(env, head, f)) !== atBase) return { status: "bad-proof", reason: `Control file ${f} changed in this run; put the control in a proof file.` };
  }
  const runFiles = [...spec.files, ...outside];
  const proofHash = sha256(JSON.stringify({ spec, blobs }));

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
    for (const f of spec.files) {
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
    const receipt: ProofReceipt = {
      kind: "vitest",
      base,
      head,
      redCommit,
      proofHash,
      envHash,
      node: process.version,
      invariant: spec.invariant,
      files: spec.files,
      baseResult,
      headResult,
      controls: { base: baseControls, head: headControls },
      durationMs: Date.now() - started,
      at: (env.now?.() ?? new Date()).toISOString()
    };
    fs.writeFileSync(path.join(env.outDir, "proof-receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
    return { status: "proved", receipt };
  } finally {
    await env.sweep?.([baseDir, headDir]);
    await removeTree(env, baseDir);
    await removeTree(env, headDir);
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
  return [
    "## Proof",
    "",
    `${r.invariant}`,
    "",
    `- Failed before: ${failed}, on main \`${short(r.base)}\` with the proof files from \`${short(r.redCommit)}\`.`,
    `- Passes now: on \`${short(r.head)}\`, proof files unchanged since the red commit.`,
    `- Control${r.controls.head.length === 1 ? "" : "s"} passed on both: ${controls}.`,
    `- Receipt: ${r.kind}, proof \`${r.proofHash.slice(0, 12)}\`, environment \`${r.envHash.slice(0, 12)}\` (Node ${r.node}), ${(r.durationMs / 1000).toFixed(1)} s.`
  ].join("\n");
}
