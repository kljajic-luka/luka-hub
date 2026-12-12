import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentEvent } from "@luka-ai-hub/core";
import type { MessageRecord } from "../db.js";
import type { AgentSessionCursor, GitHandoffFile, HandoffAgent, GitHandoffTruth, HandoffPointer, LivingHandoffLedger, VerificationReceipt } from "./types.js";

const FAILED_TURN = "[Turn failed. See verification and failure evidence.]";

const OFFLOAD_BYTES = 4096;
const EMPTY_GIT: GitHandoffTruth = { branch: null, base: null, head: null, treeHash: null, commits: [], files: [] };

export function isHandoffAgent(agent: unknown): agent is HandoffAgent {
  return agent === "claude" || agent === "antigravity" || agent === "codex";
}

export function getThreadHandoffDir(hubDir: string, threadId: string): string {
  // Historical IDs may come from imported SQLite files.
  if (!/^[A-Za-z0-9_-]+$/.test(threadId)) throw new Error("Invalid handoff thread ID");
  return path.resolve(hubDir, ".hub", "threads", threadId);
}

export async function writeHandoffFile(file: string, contents: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, contents, { mode: 0o600 });
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function lineCount(value: string): number {
  return value ? value.split("\n").length - Number(value.endsWith("\n")) : 0;
}

export async function writeHandoffPointer(
  dir: string, relative: string, contents: string, summary: string
): Promise<HandoffPointer> {
  const file = path.join(dir, relative);
  await writeHandoffFile(file, contents);
  return { path: file, lines: lineCount(contents), summary };
}

function git(cwd: string, args: string[], diffExit = false): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("git", args, {
      cwd, timeout: 5_000, maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" }
    }, (error, stdout) => resolve(!error || (diffExit && error.code === 1) ? stdout : null));
  });
}

export async function readHandoffHead(cwd: string | undefined): Promise<string | null> {
  return cwd ? (await git(cwd, ["rev-parse", "--verify", "HEAD"]))?.trim() || null : null;
}

/** Include prior commits in legacy worktrees on their first review. */
export async function readWorktreeMergeBase(cwd?: string, repoRoot?: string): Promise<string | null> {
  if (!cwd || !repoRoot || path.resolve(cwd) === path.resolve(repoRoot)) return null;
  const rootHead = await readHandoffHead(repoRoot);
  return rootHead ? (await git(cwd, ["merge-base", "HEAD", rootHead]))?.trim() || null : null;
}

export async function gitCursorIsAncestor(cwd: string | undefined, snapshot: GitHandoffTruth, cursor: AgentSessionCursor): Promise<boolean> {
  return Boolean(cwd && snapshot.head && cursor.lastSeenHeadSha &&
    /^([a-f0-9]{40}|[a-f0-9]{64})$/.test(cursor.lastSeenHeadSha) &&
    snapshot.branch === cursor.lastSeenBranch &&
    await git(cwd, ["merge-base", "--is-ancestor", cursor.lastSeenHeadSha, snapshot.head]) !== null);
}

export async function captureGitHandoff(cwd: string | undefined, requestedBase?: string | null): Promise<{
  truth: GitHandoffTruth; patch: string; complete: boolean;
}> {
  const empty = { truth: EMPTY_GIT, patch: "", complete: false };
  if (!cwd) return empty;
  const [headOutput, branchOutput] = await Promise.all([
    readHandoffHead(cwd),
    git(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"])
  ]);
  if (!headOutput) return empty;
  const head = headOutput;
  const base = requestedBase && /^([a-f0-9]{40}|[a-f0-9]{64})$/.test(requestedBase) &&
    await git(cwd, ["cat-file", "-e", `${requestedBase}^{commit}`]) !== null ? requestedBase : head;
  const diffArgs = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color"];
  const [stat, status, trackedPatch, untracked, commits, committedPaths, dirty] = await Promise.all([
    git(cwd, [...diffArgs, "--numstat", "-z", base, "--"]),
    git(cwd, [...diffArgs, "--name-status", "-z", base, "--"]),
    git(cwd, [...diffArgs, "--binary", base, "--"]),
    git(cwd, ["ls-files", "--others", "--exclude-standard", "-z", "--"]),
    base === head ? Promise.resolve("") : git(cwd, ["log", "--format=%h %s", `${base}..${head}`]),
    base === head ? Promise.resolve("") : git(cwd, ["log", "--format=", "--name-only", "-z", "--no-renames", `${base}..${head}`]),
    git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=no", "--no-renames"])
  ]);
  const statuses = status?.split("\0") ?? [];
  const fileStatuses = new Map<string, GitHandoffFile["status"]>();
  for (let i = 0; i + 1 < statuses.length; i += 2) {
    fileStatuses.set(statuses[i + 1]!, statuses[i] === "A" ? "added" : statuses[i] === "D" ? "deleted" : "modified");
  }
  const files = new Map<string, GitHandoffFile>();
  for (const row of stat?.split("\0") ?? []) {
    const match = /^([^\t]+)\t([^\t]+)\t([\s\S]+)$/.exec(row);
    if (!match) continue;
    const added = match[1]!;
    const removed = match[2]!;
    const file = match[3]!;
    files.set(file, {
      path: file, status: fileStatuses.get(file) ?? "modified",
      additions: added === "-" ? null : Number(added),
      deletions: removed === "-" ? null : Number(removed),
      hunks: []
    });
  }
  // Git's patch file order matches its numstat order, including binary entries.
  const blocks = (trackedPatch ?? "").split(/^diff --git /m).slice(1);
  const extractHunks = (block: string) => [...block.matchAll(/^@@[^\n]*?@@[ \t]+([^\n]+)$/gm)].map((match) => match[1]!.trim());
  [...files.values()].forEach((file, index) => {
    file.hunks = extractHunks(blocks[index] ?? "");
  });
  // A staged change can be cancelled by an unstaged edit and disappear from the
  // net diff. It still invalidates the receiving session's view of the worktree.
  for (const entry of dirty?.split("\0") ?? []) {
    const file = entry.slice(3);
    if (file && !files.has(file)) {
      files.set(file, { path: file, status: "modified", additions: 0, deletions: 0, hunks: [] });
    }
  }
  // Preserve paths from intervening commits even if a later commit reverted their net diff.
  for (const file of committedPaths?.split("\0") ?? []) {
    if (file && !files.has(file)) {
      files.set(file, { path: file, status: "modified", additions: 0, deletions: 0, hunks: [] });
    }
  }
  const untrackedFiles = (untracked ?? "").split("\0").filter(Boolean);
  const extraPatches: string[] = [];
  let complete = stat !== null && status !== null && untracked !== null && trackedPatch !== null && commits !== null && committedPaths !== null && dirty !== null;
  // Keep concurrent git processes bounded even when a turn generates many files.
  for (let i = 0; i < untrackedFiles.length; i += 12) {
    const batch = await Promise.all(untrackedFiles.slice(i, i + 12).map(async (file) => {
      const args = ["--no-index", "--", "/dev/null", file];
      const [numstat, patch] = await Promise.all([
        git(cwd, [...diffArgs, "--numstat", ...args], true),
        git(cwd, [...diffArgs, "--binary", ...args], true)
      ]);
      return { file, count: numstat?.split("\t")[0], patch };
    }));
    for (const { file, count, patch } of batch) {
      complete &&= patch !== null && count !== undefined;
      files.set(file, {
        path: file, status: "added", additions: count && count !== "-" ? Number(count) : null,
        deletions: 0, hunks: extractHunks(patch ?? "")
      });
      if (patch) extraPatches.push(patch);
    }
  }
  const patch = [trackedPatch ?? "", ...extraPatches].join("");
  return {
    truth: {
      branch: branchOutput?.trim() || null, base, head, treeHash: complete ? hash(`${head}\0${dirty}\0${patch}`) : null,
      commits: commits?.trimEnd().split("\n").filter(Boolean) ?? [],
      files: [...files.values()]
    },
    patch, complete
  };
}

export function createToolEvidenceCollector() {
  const events: AgentEvent[] = [];
  const starts = new Map<string, AgentEvent>();
  return {
    events,
    record(event: AgentEvent) {
      if (event.type !== "tool") return;
      if (event.toolId && event.toolStatus === "running") {
        starts.set(event.toolId, {
          type: "tool", agent: event.agent, text: event.text,
          toolCommand: event.toolCommand, toolPath: event.toolPath
        });
        return;
      }
      if (event.toolStatus !== "done" && event.toolStatus !== "error") return;
      const input = event.toolId ? starts.get(event.toolId) : undefined;
      events.push({
        type: "tool", agent: event.agent, text: input?.text ?? event.text,
        toolCommand: event.toolCommand ?? input?.toolCommand,
        toolPath: event.toolPath ?? input?.toolPath,
        toolStatus: event.toolStatus,
        toolExitCode: event.toolExitCode,
        rawToolOutput: event.rawToolOutput
      });
    }
  };
}

function isVerification(command: string): boolean {
  return /(?:^|[\s;&|])(?:test|lint|typecheck|build|check|checks|pytest|vitest|jest|eslint|tsc|xcodebuild|cargo test|go test|swift test)\b/i.test(command);
}

async function offloadOutput(dir: string, seq: number, label: string, output: string): Promise<HandoffPointer> {
  const name = label.replace(/[^\w-]/g, "_").slice(0, 28);
  return writeHandoffPointer(dir, `artifacts/t${String(seq).padStart(4, "0")}_${name}_${hash(output).slice(0, 12)}.log`, output, "full tool output");
}

/** The answered question cards of each card-carrying reply, oldest reply first, word for word. */
export function answeredCardGroups(messages: MessageRecord[]): string[][] {
  const groups: string[][] = [];
  for (const message of messages) {
    if (message.role !== "assistant" || message.metadata?.pending) continue;
    const questions = message.metadata?.questions;
    const answers = message.metadata?.questionAnswers as Record<string, string | string[]> | undefined;
    if (!Array.isArray(questions) || !answers) continue;
    const cards: string[] = [];
    for (const question of questions) {
      const answer = answers[question.id];
      if (typeof question.question !== "string" || answer === undefined) continue;
      cards.push(`${question.question}\n  ${Array.isArray(answer) ? answer.join("\n  ") : answer}`);
    }
    if (cards.length) groups.push(cards);
  }
  return groups;
}

export function makeLivingHandoffLedger(input: {
  title: string; messages: MessageRecord[]; git: GitHandoffTruth;
  verification?: VerificationReceipt[]; pointers?: HandoffPointer[];
  lastError?: LivingHandoffLedger["lastError"];
}): LivingHandoffLedger {
  const firstUser = input.messages.find((message) => message.role === "user" && message.content.trim());
  const recentTurns: LivingHandoffLedger["recentTurns"] = [];
  let lastPrompt = "";
  let lastAssistant: MessageRecord | undefined;
  let lastRequest = "";
  for (const message of input.messages) {
    if (message.role === "user") lastPrompt = message.content;
    if (message.role !== "assistant") continue;
    if (message.metadata?.pending) continue;
    lastAssistant = message;
    lastRequest = lastPrompt;
    recentTurns.push({
      user: lastPrompt.trim().slice(0, 220),
      assistant: message.metadata?.error ? FAILED_TURN : message.content.trim().slice(-260)
    });
  }
  const groups = answeredCardGroups(input.messages);
  const lastError = input.lastError ?? (lastAssistant?.metadata?.error || lastAssistant?.metadata?.cancelled
    ? { text: String(lastAssistant.metadata.error || "Turn aborted") } : undefined);
  const failed = Boolean(lastAssistant?.metadata?.error);
  return {
    goal: firstUser?.content.trim() || input.title,
    git: input.git, pinnedDecisions: groups.flat(), decisionGroups: groups.map((cards) => cards.length),
    verification: input.verification ?? [],
    pointers: input.pointers ?? [], recentTurns: recentTurns.slice(-4).reverse(),
    ...(lastAssistant && (failed || lastAssistant.content.trim()) ? {
      lastExchange: {
        agent: lastAssistant.agent ?? null, user: lastRequest.trim(),
        assistant: failed ? FAILED_TURN : lastAssistant.content.trim(), ...(failed ? { failed } : {})
      }
    } : {}),
    lastError, synthesisStatus: "deterministic_only"
  };
}

export async function captureTurnEvidence(input: {
  dir: string; seq: number; events: AgentEvent[]; prior?: LivingHandoffLedger;
  error?: string; cancelled?: boolean;
}): Promise<Pick<LivingHandoffLedger, "verification" | "pointers" | "lastError">> {
  const { dir, seq, events } = input;
  const verification = new Map(input.prior?.verification.map((receipt) => [receipt.command, receipt]));
  const pointers: HandoffPointer[] = [];
  const failingOutputs: string[] = [];
  for (const event of events) {
    const output = event.rawToolOutput ?? "";
    const command = event.toolCommand;
    const failed = event.toolStatus === "error" || (event.toolExitCode !== undefined && event.toolExitCode !== 0);
    const check = command && isVerification(command);
    const pointer = output && (Buffer.byteLength(output) > OFFLOAD_BYTES || (check && failed))
      ? await offloadOutput(dir, seq, event.text ?? "tool", output) : undefined;
    if (pointer) pointers.push(pointer);
    if (failed && output) failingOutputs.push(output);
    if (!command || !check) continue;
    const previous = verification.get(command);
    if (previous?.failed && event.toolExitCode === undefined && !failed) continue;
    verification.set(command, {
      command, exitCode: event.toolExitCode ?? null, failed,
      summary: output.trim().replace(/\s+/g, " ").slice(-160) || "No tool output reported",
      ...(pointer ? { pointer } : {}),
      ...(failed && !pointer && output ? { output } : {}),
      turnSeq: seq
    });
  }
  let lastError: LivingHandoffLedger["lastError"];
  if (input.error || input.cancelled) {
    const text = [input.error || "Turn aborted", ...failingOutputs].join("\n\n");
    const pointer = await offloadOutput(dir, seq, "turn_error", text);
    pointers.push(pointer);
    lastError = { text: Buffer.byteLength(text) <= 2048 ? text : text.slice(0, 180), pointer };
  }
  const receipts = [...verification.values()].sort((a, b) => Number(b.failed) - Number(a.failed) || b.turnSeq - a.turnSeq);
  // Newest first: this turn's files, then the ones before it (the service puts the turn file in front).
  const recentPointers = input.prior?.pointers.filter((pointer) => /[/](artifacts|turns)[/]/.test(pointer.path)) ?? [];
  return { verification: receipts, pointers: [...pointers, ...recentPointers].slice(0, 12), lastError };
}
