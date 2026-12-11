import fs from "node:fs";
import path from "node:path";
import { normalizeText } from "../autoRun/findings.js";
import { clipWords } from "../autoRun/prompt.js";
import { outputTail, type Shell } from "../autoRun/runner.js";
import { killStrays } from "../autoRun/strays.js";
import type { CompanyFindingInput, CompanyFindingStore } from "./findings.js";
import { projectCommandEnv, type CompanyTarget } from "./targets.js";

/**
 * The nightly QA sweep of an iOS project's main (ADR 0045, slice 1). On a fresh worktree of
 * `origin/main` it runs the project's UI tests on a simulator, turns failures (and a main
 * that does not build) into proposals, and keeps the screenshots the tests attach as that
 * commit's baseline, for the screenshot diff a run's change is checked against (decided
 * 2026-12-11: tests plus a screenshot diff with main).
 *
 * Failures are read from `xcresulttool get test-results summary` (`testFailures[]`), the
 * same fields Mali Ritam's own CI reads in `codemagic.yaml`.
 *
 * A `failed` sweep means the machine, not the app, got in the way (no simulator, a timeout,
 * a run that broke without a failing test): the nightly scheduler retries it (ADR 0046).
 */

export interface IosSweepState {
  status: "running" | "done" | "failed";
  at: string;
  finishedAt?: string;
  sha?: string;
  /** Proposals this sweep saw, how many were new, and how many came back after being resolved. */
  issues?: number;
  created?: number;
  reopened?: number;
  screenshots?: number;
  /** `failureKey` of everything that fails on this commit. */
  failing?: string[];
  baselineDir?: string;
  reason?: string;
}

export interface IosSweepOptions {
  shell: Shell;
  /** The hub's `.hub`: the sweep works in `.hub/company/<target>/`. */
  stateDir: string;
  store: CompanyFindingStore;
  now?: () => Date;
  log?: (line: string) => void;
  /** Sweep again even when main has not moved since the last good sweep. */
  force?: boolean;
  /** `xcodebuild test`'s limit (default 45 minutes). */
  testTimeoutMs?: number;
  /** Environment for the commands (default: `projectCommandEnv`, with Xcode.app and no hub secrets). */
  env?: NodeJS.ProcessEnv;
  /** Aborting kills the running command and ends the sweep (the hub is shutting down). */
  signal?: AbortSignal;
}

/** What `sweepIosTarget` resolves with; `skipped` and `locked` are not written to the state file. */
export type IosSweepResult = IosSweepState & {
  /** Nothing ran: main was already swept, or another sweep holds the project. */
  skipped?: boolean;
  /** Another sweep of this project is running. */
  locked?: boolean;
};

/** A sweep never runs this long, so an older lock was left by a process that died. */
const STALE_LOCK_MS = 3 * 60 * 60_000;

/** Baselines kept per target (one per swept commit). */
export const BASELINES_KEPT = 7;

export interface SweepPaths {
  dir: string;
  stateFile: string;
  lockFile: string;
  work: string;
  tree: string;
  result: string;
  attachments: string;
  log: string;
  baselines: string;
}

export function sweepPaths(stateDir: string, targetId: string): SweepPaths {
  const dir = path.join(stateDir, "company", targetId);
  const work = path.join(dir, "sweep");
  return {
    dir,
    stateFile: path.join(dir, "sweep.json"),
    lockFile: path.join(dir, "sweep.lock"),
    work,
    tree: path.join(work, "tree"),
    result: path.join(work, "result.xcresult"),
    attachments: path.join(work, "attachments"),
    log: path.join(work, "sweep.log"),
    baselines: path.join(dir, "baselines")
  };
}

export function readSweepState(stateDir: string, targetId: string): IosSweepState | null {
  try {
    return JSON.parse(fs.readFileSync(sweepPaths(stateDir, targetId).stateFile, "utf8")) as IosSweepState;
  } catch {
    return null;
  }
}

function writeSweepState(p: SweepPaths, state: IosSweepState): IosSweepState {
  fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(p.stateFile, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  return state;
}

// ---- Pure parsers (tested with fixtures) ----

/** Runtime version from a CoreSimulator key such as `com.apple.CoreSimulator.SimRuntime.iOS-27-2`. */
function runtimeVersion(key: string): number[] {
  const m = /\.iOS-([\d-]+)$/.exec(key);
  return m ? m[1].split("-").map((n) => Number(n) || 0) : [];
}

/** The first available simulator whose name starts with `prefix`, newest iOS runtime first. */
export function pickSimulator(simctlJson: string, prefix: string): { udid: string; name: string; runtime: string } | null {
  let parsed: { devices?: Record<string, { udid?: string; name?: string; isAvailable?: boolean }[]> };
  try {
    parsed = JSON.parse(simctlJson) as typeof parsed;
  } catch {
    return null;
  }
  const runtimes = Object.keys(parsed.devices ?? {})
    .filter((k) => k.includes(".iOS-"))
    .sort((a, b) => {
      const va = runtimeVersion(a);
      const vb = runtimeVersion(b);
      for (let i = 0; i < Math.max(va.length, vb.length); i++) {
        const d = (vb[i] ?? 0) - (va[i] ?? 0);
        if (d !== 0) return d;
      }
      return 0;
    });
  for (const runtime of runtimes) {
    for (const d of parsed.devices?.[runtime] ?? []) {
      if (d.udid && d.name?.startsWith(prefix) && d.isAvailable !== false) return { udid: d.udid, name: d.name, runtime };
    }
  }
  return null;
}

interface SummaryFailure {
  testIdentifierString?: string;
  testName?: string;
  targetName?: string;
  failureText?: string;
}

/** "testGenerateVisualQAScreenshotMatrix()" → "Generate visual QA screenshot matrix". */
export function testLabel(test: string): string {
  const words = test
    .replace(/\(.*\)\s*$/, "")
    .replace(/^test_?/, "")
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase()))
    .join(" ");
  return words ? words[0].toUpperCase() + words.slice(1) : test;
}

/**
 * One proposal per failing test (not per message: the text carries line numbers and values
 * that change from night to night, so the key is the test).
 */
export function failureFindings(summary: unknown): CompanyFindingInput[] {
  const failures = (summary as { testFailures?: SummaryFailure[] } | null)?.testFailures;
  if (!Array.isArray(failures)) return [];
  const seen = new Set<string>();
  const out: CompanyFindingInput[] = [];
  for (const f of failures) {
    const id = (f.testIdentifierString ?? f.testName ?? "").trim();
    if (!id) continue;
    const [suite, ...rest] = id.split("/");
    const test = rest.join("/") || suite;
    const key = `${suite}/${test}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const accessibility = /accessib/i.test(suite);
    const text = (f.failureText ?? "").replace(/\s+/g, " ").trim();
    out.push({
      source: "ios-sweep",
      journey: suite,
      action: normalizeText(test, 80) || "test",
      stateClass: "simulator",
      invariant: accessibility ? "accessibility" : "test-failure",
      // The title is read on a phone: the test in words and what it expected. The full id stays in the evidence.
      title: clipWords(
        `${accessibility ? "Accessibility audit fails" : "UI test fails"}: ${testLabel(test)}${text ? `. ${text.replace(/^XCT\w+ failed(\s*[-:]\s*)?/, "")}` : ""}`,
        160
      ),
      evidence: `${f.targetName ? `${f.targetName}: ` : ""}${id}${text ? `\n${text}` : ""}`,
      impact: accessibility ? 3 : 4,
      confidence: 4,
      effort: 3
    });
  }
  return out;
}

/** Main does not build or the tests could not start: the most urgent proposal there is. */
export function buildFailureFinding(tail: string): CompanyFindingInput {
  const firstError = tail.split("\n").find((l) => /\berror:/.test(l))?.trim();
  return {
    source: "ios-sweep",
    journey: "build",
    action: "xcodebuild test",
    stateClass: "simulator",
    invariant: "build",
    title: clipWords(`Main does not build for the simulator${firstError ? `: ${firstError}` : ""}`, 160),
    evidence: tail,
    impact: 5,
    confidence: 4,
    effort: 3
  };
}

interface ManifestAttachment {
  exportedFileName?: string;
  suggestedHumanReadableName?: string;
  isAssociatedWithFailure?: boolean;
}

export interface BaselineShot {
  /** The file name in the baseline folder: the name the test gave the attachment. */
  name: string;
  /** The exported file in the attachments folder. */
  file: string;
  test: string;
  failure: boolean;
}

/** `01-onboarding-light_0_6F1C…-….png` → `01-onboarding-light.png` (Xcode adds an index and a UUID). */
export function attachmentName(suggested: string): string {
  const ext = path.extname(suggested) || ".png";
  let base = suggested.slice(0, suggested.length - path.extname(suggested).length);
  base = base.replace(/_\d+_[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/, "");
  base = base.replace(/\.png$/i, "");
  const safe = base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "shot";
  return `${safe}${ext.toLowerCase()}`;
}

/** PNG attachments from `xcresulttool export attachments`' `manifest.json`, with unique names. */
export function baselineShots(manifest: unknown): BaselineShot[] {
  if (!Array.isArray(manifest)) return [];
  const used = new Set<string>();
  const out: BaselineShot[] = [];
  for (const entry of manifest as { testIdentifier?: string; attachments?: ManifestAttachment[] }[]) {
    for (const a of entry?.attachments ?? []) {
      const file = a.exportedFileName;
      if (!file || !/\.png$/i.test(file)) continue;
      let name = attachmentName(a.suggestedHumanReadableName || file);
      if (used.has(name)) {
        const ext = path.extname(name);
        const stem = name.slice(0, -ext.length);
        let n = 2;
        while (used.has(`${stem}-${n}${ext}`)) n += 1;
        name = `${stem}-${n}${ext}`;
      }
      used.add(name);
      out.push({ name, file, test: entry.testIdentifier ?? "", failure: Boolean(a.isAssociatedWithFailure) });
    }
  }
  return out;
}

// ---- The sweep ----

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function lockHolder(lockFile: string): number | null {
  try {
    if (Date.now() - fs.statSync(lockFile).mtimeMs > STALE_LOCK_MS) return null;
    const pid = Number.parseInt(fs.readFileSync(lockFile, "utf8"), 10);
    return Number.isInteger(pid) && pid > 0 && pidAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

/** True while a sweep of the project runs, in this process or another (the CLI). */
export function sweepLockHeld(stateDir: string, targetId: string): boolean {
  return lockHolder(sweepPaths(stateDir, targetId).lockFile) !== null;
}

/** One sweep per target at a time, across the hub and the CLI. Returns a release, or null when another sweep holds it. */
function takeLock(lockFile: string): (() => void) | null {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lockFile, String(process.pid), { flag: "wx", mode: 0o600 });
      return () => fs.rmSync(lockFile, { force: true });
    } catch {
      const holder = lockHolder(lockFile);
      if (holder !== null && holder !== process.pid) return null;
      fs.rmSync(lockFile, { force: true });
    }
  }
  return null;
}

function pruneBaselines(dir: string, keep: number): void {
  if (!fs.existsSync(dir)) return;
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, mtime: fs.statSync(path.join(dir, e.name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const old of entries.slice(keep)) fs.rmSync(path.join(dir, old.name), { recursive: true, force: true });
}

/** One failing thing, comparable between two commits. */
export function failureKey(f: Pick<CompanyFindingInput, "invariant" | "journey" | "action">): string {
  return `${f.invariant}:${f.journey}/${f.action}`;
}

export interface TreeTest {
  /** The machine, not the app, broke the run: nothing here says anything about the code. */
  broken?: string;
  device?: string;
  /** What fails in the app: one per failing test, or the build. */
  failures: CompanyFindingInput[];
  /** The screenshots exported into the `attachments` folder. */
  shots: ReturnType<typeof baselineShots>;
  note?: string;
}

export interface TreeTestOptions {
  tree: string;
  /** Where to write the `.xcresult` and its attachments. Both are overwritten. */
  result: string;
  attachments: string;
  logFile: string;
  shell: Shell;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  testTimeoutMs?: number;
  log?: (line: string) => void;
  label: string;
}

/** The project's QA tests on one checked-out tree: the nightly sweep of main and the check of a run. */
export async function testIosTree(target: CompanyTarget, o: TreeTestOptions): Promise<TreeTest> {
  const sh = (cmd: string, args: string[], timeoutMs = 10 * 60_000) =>
    o.shell(cmd, args, { cwd: o.tree, env: o.env, logFile: o.logFile, timeoutMs, ...(o.signal ? { signal: o.signal } : {}) });
  const broken = (reason: string): TreeTest => ({ broken: reason, failures: [], shots: [] });

  for (const [cmd, ...args] of target.ios.prepare) {
    const res = await sh(cmd, args);
    if (res.code !== 0) return broken(`${[cmd, ...args].join(" ")} failed (exit ${res.code}): ${outputTail(res.stderr || res.stdout, 3, 300)}`);
  }
  const list = await sh("xcrun", ["simctl", "list", "devices", "available", "-j"], 60_000);
  const device = pickSimulator(list.stdout, target.ios.devicePrefix);
  if (!device) return broken(`No available ${target.ios.devicePrefix} simulator (xcrun simctl list devices available).`);
  await sh("xcrun", ["simctl", "bootstatus", device.udid, "-b"], 5 * 60_000);
  o.log?.(`${o.label} on ${device.name} (${device.runtime.split(".").pop()}).`);

  fs.rmSync(o.result, { recursive: true, force: true });
  fs.rmSync(o.attachments, { recursive: true, force: true });
  const test = await sh(
    "xcodebuild",
    [
      "test",
      "-project",
      target.ios.project,
      "-scheme",
      target.ios.scheme,
      "-destination",
      `platform=iOS Simulator,id=${device.udid}`,
      ...target.ios.tests.map((t) => `-only-testing:${t}`),
      "-parallel-testing-enabled",
      "NO",
      "-resultBundlePath",
      o.result,
      "CODE_SIGNING_ALLOWED=NO",
      "CODE_SIGNING_REQUIRED=NO"
    ],
    o.testTimeoutMs ?? 45 * 60_000
  );
  if (o.signal?.aborted) return broken("Stopped: the hub shut down while the tests ran.");
  if (test.timedOut) return broken("xcodebuild test timed out.");

  if (!fs.existsSync(o.result)) {
    const tail = outputTail(`${test.stdout}\n${test.stderr}`, 30, 3000);
    if (!/BUILD FAILED|\berror:/.test(tail)) return broken(`xcodebuild test wrote no result bundle (exit ${test.code}): ${outputTail(tail, 3, 300)}`);
    return { device: device.name, failures: [buildFailureFinding(tail)], shots: [] };
  }
  const summary = await sh("xcrun", ["xcresulttool", "get", "test-results", "summary", "--path", o.result], 2 * 60_000);
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(summary.stdout);
  } catch {
    parsed = null;
  }
  if (!parsed) return broken(`xcresulttool gave no summary (exit ${summary.code}): ${outputTail(summary.stderr, 3, 300)}`);
  const failures = failureFindings(parsed);
  // Nothing to blame in the app, yet the run broke: the machine, and no baseline from it.
  if (test.code !== 0 && failures.length === 0) return broken(`xcodebuild exited ${test.code} with no failing test in the summary.`);

  const exported = await sh("xcrun", ["xcresulttool", "export", "attachments", "--path", o.result, "--output-path", o.attachments], 5 * 60_000);
  let manifest: unknown = null;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(o.attachments, "manifest.json"), "utf8"));
  } catch {
    manifest = null;
  }
  if (exported.code !== 0 || !manifest) return { device: device.name, failures, shots: [], note: `No screenshots exported (exit ${exported.code}).` };
  const shots = baselineShots(manifest).filter((s) => fs.existsSync(path.join(o.attachments, s.file)));
  return { device: device.name, failures, shots };
}

export async function sweepIosTarget(target: CompanyTarget, o: IosSweepOptions): Promise<IosSweepResult> {
  const now = o.now ?? (() => new Date());
  const log = o.log ?? (() => undefined);
  const p = sweepPaths(o.stateDir, target.id);
  const env = o.env ?? projectCommandEnv();
  const run = (cmd: string, args: string[], cwd: string, timeoutMs: number, signal?: AbortSignal) =>
    o.shell(cmd, args, { cwd, env, logFile: p.log, timeoutMs, ...(signal ? { signal } : {}) });
  const sh = (cmd: string, args: string[], cwd: string, timeoutMs = 10 * 60_000) => run(cmd, args, cwd, timeoutMs, o.signal);
  // Cleanup runs even after an abort, so it never takes the signal.
  const tidy = (args: string[]) => run("git", args, target.repoDir, 5 * 60_000);

  if (!fs.existsSync(path.join(target.repoDir, ".git"))) {
    const reason = `No clone of ${target.repo} at ${target.repoDir}. Clone it there, or set HUB_MALIRITAM_DIR.`;
    return writeSweepState(p, { status: "failed", at: now().toISOString(), reason });
  }
  const release = takeLock(p.lockFile);
  if (!release) {
    const last = readSweepState(o.stateDir, target.id);
    return { ...(last ?? { status: "running", at: now().toISOString() }), skipped: true, locked: true, reason: "Another sweep of this project is running." };
  }
  try {
    // Every command appends to the sweep log, so its folder must exist before the first one.
    fs.mkdirSync(p.work, { recursive: true, mode: 0o700 });
    const fetch = await sh("git", ["fetch", "--quiet", "origin", "main"], target.repoDir, 5 * 60_000);
    if (fetch.code !== 0) log(`git fetch failed, sweeping the last fetched main: ${outputTail(fetch.stderr, 3, 300)}`);
    const sha = (await sh("git", ["rev-parse", "origin/main"], target.repoDir)).stdout.trim();
    if (!sha) return writeSweepState(p, { status: "failed", at: now().toISOString(), reason: "origin/main is unknown in the clone." });
    const last = readSweepState(o.stateDir, target.id);
    if (!o.force && last?.status === "done" && last.sha === sha) return { ...last, skipped: true };

    const started = now().toISOString();
    writeSweepState(p, { status: "running", at: started, sha });
    const failed = (reason: string) => {
      log(`${target.name} sweep failed: ${reason}`);
      return writeSweepState(p, { status: "failed", at: started, finishedAt: now().toISOString(), sha, reason });
    };
    fs.mkdirSync(p.work, { recursive: true, mode: 0o700 });
    fs.rmSync(p.log, { force: true });
    fs.rmSync(p.result, { recursive: true, force: true });
    fs.rmSync(p.attachments, { recursive: true, force: true });
    await tidy(["worktree", "remove", "--force", p.tree]);
    fs.rmSync(p.tree, { recursive: true, force: true });
    await tidy(["worktree", "prune"]);
    const add = await sh("git", ["worktree", "add", "--quiet", "--detach", p.tree, sha], target.repoDir);
    if (add.code !== 0) return failed(`git worktree add failed: ${outputTail(add.stderr, 3, 300)}`);
    try {
      const tested = await testIosTree(target, {
        tree: p.tree,
        result: p.result,
        attachments: p.attachments,
        logFile: p.log,
        shell: o.shell,
        env,
        signal: o.signal,
        testTimeoutMs: o.testTimeoutMs,
        log,
        label: `${target.name} sweep of ${sha.slice(0, 7)}`
      });
      if (tested.broken) return failed(tested.broken);
      const inputs = tested.failures;
      let screenshots = 0;
      let baselineDir: string | undefined;
      if (tested.shots.length) {
        baselineDir = path.join(p.baselines, sha);
        fs.rmSync(baselineDir, { recursive: true, force: true });
        fs.mkdirSync(baselineDir, { recursive: true, mode: 0o700 });
        for (const s of tested.shots) fs.copyFileSync(path.join(p.attachments, s.file), path.join(baselineDir, s.name));
        fs.writeFileSync(
          path.join(baselineDir, "shots.json"),
          `${JSON.stringify({ sha, at: started, device: tested.device, shots: tested.shots.map(({ name, test, failure }) => ({ name, test, failure })) }, null, 2)}\n`,
          { mode: 0o600 }
        );
        screenshots = tested.shots.length;
        pruneBaselines(p.baselines, BASELINES_KEPT);
      }

      let created = 0;
      let reopened = 0;
      for (const input of inputs) {
        const res = o.store.observe(target.id, input, now(), sha);
        if (res.created) created += 1;
        if (res.reopened) reopened += 1;
      }
      log(`${target.name} sweep of ${sha.slice(0, 7)}: ${inputs.length} issue${inputs.length === 1 ? "" : "s"}, ${created} new, ${reopened} back, ${screenshots} screenshots.`);
      return writeSweepState(p, {
        status: "done",
        at: started,
        finishedAt: now().toISOString(),
        sha,
        issues: inputs.length,
        created,
        reopened,
        screenshots,
        failing: inputs.map(failureKey),
        ...(baselineDir ? { baselineDir } : {}),
        ...(tested.note ? { reason: tested.note } : {})
      });
    } finally {
      await killStrays([p.tree]);
      await tidy(["worktree", "remove", "--force", p.tree]);
      fs.rmSync(p.tree, { recursive: true, force: true });
    }
  } finally {
    release();
  }
}
