import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentEvent } from "@luka-ai-hub/core";
import type { MessageRecord } from "../db.js";
import { isProtectedPath, PROTECTED_LABEL } from "../protectedPaths.js";
import { collectSentFiles, type SentFileStates } from "./sentFiles.js";
import type { AgentSessionCursor, GitHandoffFile, HandoffAgent, GitHandoffTruth, HandoffPointer, LivingHandoffLedger, VerificationReceipt } from "./types.js";

const FAILED_TURN = "[Turn failed. See verification and failure evidence.]";

const OFFLOAD_BYTES = 4096;
const PATHSPEC_CHUNK = 400;
const WITHHELD_LABEL = "Withheld: may be a protected file under a new name";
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

/** `--name-status -z --no-renames` output: a status letter, then its path. */
function nameStatus(output: string | null): [code: string, file: string][] {
  const fields = output?.split("\0") ?? [];
  const rows: [string, string][] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) rows.push([fields[i]!, fields[i + 1]!]);
  return rows;
}

/** One Git question about these tracked names only. Git is never asked about a name left out. */
async function gitOnly(cwd: string, args: string[], shown: string[], unread: string[]): Promise<string | null> {
  let output = "";
  for (let i = 0; i < shown.length; i += PATHSPEC_CHUNK) {
    const chunk = shown.slice(i, i + PATHSPEC_CHUNK);
    // A file that became a folder would otherwise bring the unread files inside it.
    const inside = unread.filter((name) => chunk.some((parent) => name.startsWith(`${parent}/`)));
    const part = await git(cwd, [...args, "--",
      ...chunk.map((name) => `:(top,literal)${name}`), ...inside.map((name) => `:(top,exclude,literal)${name}`)]);
    if (part === null) return null;
    output += part;
  }
  return output;
}

/** The shortest protected start of a path, so a protected folder needs one exclusion and not one per file. */
function protectedRoot(file: string): string {
  const parts = file.split("/");
  const length = parts.findIndex((_part, i) => isProtectedPath(parts.slice(0, i + 1).join("/")));
  return parts.slice(0, length + 1).join("/");
}

/**
 * Which protected tracked files moved in the folder, judged by size and time alone. Git is not
 * asked: right after a checkout or a write it reads a file to tell whether it changed.
 */
async function movedByMetadata(cwd: string, top: string, names: string[]): Promise<[string, string][] | null> {
  const listed = await gitOnly(cwd, ["ls-files", "-z", "--full-name", "--debug"], names, []);
  if (listed === null) return null;
  const entry = /([^\0]+)\0 {2}ctime: [^\n]*\n {2}mtime: (\d+):(\d+)\n {2}dev: [^\n]*\n {2}uid: [^\n]*\n {2}size: (\d+)\tflags: ([0-9a-f]+)\n/g;
  const moved: [string, string][] = [];
  for (const [, file, seconds, nanos, size, flags] of listed.matchAll(entry)) {
    // A sparse checkout leaves this file out on purpose.
    if (Number.parseInt(flags!, 16) & 0x4000_0000) continue;
    const found = await lstat(path.join(top, file!), { bigint: true }).catch((error: NodeJS.ErrnoException) => error.code);
    if (found === "ENOENT" || found === "ENOTDIR") moved.push(["D", file!]);
    else if (typeof found !== "object" || BigInt.asUintN(32, found.size) !== BigInt(size!) ||
      found.mtimeNs / 1_000_000_000n !== BigInt(seconds!) ||
      (nanos !== "0" && found.mtimeNs % 1_000_000_000n !== BigInt(nanos!))) moved.push(["M", file!]);
  }
  return moved;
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
  // ADR 0058: a protected file's contents are never read. Names come first from the index and
  // the commits, which open no file in the folder. Git is then asked about the folder with every
  // protected name left out, and only with its plumbing: porcelain `git diff` refreshes the whole
  // index and so reads files its pathspec leaves out.
  const names = ["--name-status", "-z", "--no-renames", "--ignore-submodules=dirty"];
  const [layout, indexed, cachedOutput, stagedOutput, untracked, commits, committedOutput] = await Promise.all([
    git(cwd, ["rev-parse", "--show-toplevel", "--show-prefix"]),
    git(cwd, ["ls-files", "-z", "--full-name", "--", ":/"]),
    git(cwd, ["diff-index", "--cached", ...names, base, "--"]),
    git(cwd, ["diff-index", "--cached", ...names, head, "--"]),
    git(cwd, ["ls-files", "--others", "--exclude-standard", "-z", "--"]),
    base === head ? Promise.resolve("") : git(cwd, ["log", "--format=%h %s", `${base}..${head}`]),
    base === head ? Promise.resolve("") : git(cwd, ["log", "--format=", "--name-status", "-z", "--no-renames", `${base}..${head}`])
  ]);
  const [top = "", prefix = ""] = layout?.split("\n") ?? [];
  const cached = nameStatus(cachedOutput);
  const staged = nameStatus(stagedOutput);
  const committed = nameStatus(committedOutput);
  const indexedProtected = (indexed?.split("\0") ?? []).filter((file) => file && isProtectedPath(file));
  const known = [layout, indexed, cachedOutput, stagedOutput, committedOutput].every((output) => output !== null);
  const moved = known ? await movedByMetadata(cwd, top, indexedProtected) : null;
  const excluded = [...new Set([...indexedProtected, ...[...cached, ...staged, ...committed].map(([, file]) => file)]
    .filter((file) => isProtectedPath(file)).map(protectedRoot))].map((root) => `:(top,exclude,literal)${root}`);
  // Without the protected names, Git is not asked about the folder at all.
  const [changedOutput, unstagedOutput] = moved === null ? [null, null] : await Promise.all([
    git(cwd, ["diff-index", ...names, base, "--", ...excluded]),
    git(cwd, ["diff-files", ...names, "--", ...excluded])
  ]);
  const changed = nameStatus(changedOutput);
  const untrackedFiles = (untracked ?? "").split("\0").filter(Boolean);
  // `ls-files --others` answers relative to `cwd`; the rule needs the whole path.
  const protectedUntracked = (file: string) => isProtectedPath(`${prefix}${file}`);

  // Pairing a rename means reading both files. So when a protected name appears, nothing that
  // disappeared is read, and when one disappears, nothing that appeared is.
  const hidden = [...cached, ...staged, ...committed, ...(moved ?? [])].filter(([, file]) => isProtectedPath(file));
  // Names that could not be listed count as a protected file gone: nothing new is read.
  const protectedGone = moved === null || hidden.some(([code]) => code === "D");
  const protectedNew = hidden.some(([code]) => code === "A") || untrackedFiles.some(protectedUntracked);
  const unread = new Map<string, string>(hidden.map(([, file]) => [file, PROTECTED_LABEL]));
  for (const [code, file] of [...changed, ...staged, ...committed]) {
    if (!isProtectedPath(file) && ((code === "A" && protectedGone) || (code === "D" && protectedNew))) unread.set(file, WITHHELD_LABEL);
  }
  const unreadNames = [...unread.keys()];
  const shown = (rows: [string, string][]) => [...new Set(rows.map(([, file]) => file).filter((file) => !unread.has(file)))];
  const tracked = shown(changed);
  // `diff-index` also names files that were only touched. The counts leave those out.
  const diffArgs = ["diff-index", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color", "--ignore-submodules=dirty"];
  const [stat, trackedPatch, dirty] = await Promise.all([
    gitOnly(cwd, [...diffArgs, "--numstat", "-z", base], tracked, unreadNames),
    gitOnly(cwd, [...diffArgs, "-p", "--binary", base], tracked, unreadNames),
    gitOnly(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=no", "--no-renames", "--ignore-submodules=dirty"],
      shown([...staged, ...nameStatus(unstagedOutput)]), unreadNames)
  ]);

  const toStatus = (code: string): GitHandoffFile["status"] => code === "A" ? "added" : code === "D" ? "deleted" : "modified";
  // A later list wins: the folder over the index, and the index over an older answer.
  const fileStatuses = new Map([...staged, ...cached, ...changed, ...(moved ?? []).filter(([code]) => code === "D")]
    .map(([code, file]) => [file, toStatus(code)]));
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
  // Listed by name with unknown counts, and one line in the patch that says why.
  const unreadBlocks: string[] = [];
  const listUnread = (file: string, status: GitHandoffFile["status"], label: string) => {
    files.set(file, { path: file, status, additions: null, deletions: null, hunks: [] });
    unreadBlocks.push(`diff --git a/${file} b/${file}\n${label}\n`);
  };
  const differs = new Set([...changed, ...cached, ...staged, ...(moved ?? [])].map(([, file]) => file));
  for (const [file, label] of unread) {
    // A file that only appears in the commits in between was changed and then put back.
    if (differs.has(file)) listUnread(file, fileStatuses.get(file) ?? "modified", label);
    else files.set(file, { path: file, status: "modified", additions: null, deletions: null, hunks: [] });
  }
  // A staged change can be cancelled by an unstaged edit and disappear from the
  // net diff. It still invalidates the receiving session's view of the worktree.
  for (const entry of dirty?.split("\0") ?? []) {
    const file = entry.slice(3);
    if (file && !files.has(file)) {
      files.set(file, { path: file, status: "modified", additions: 0, deletions: 0, hunks: [] });
    }
  }
  // Preserve paths from intervening commits even if a later commit reverted their net diff.
  for (const [, file] of committed) {
    if (!files.has(file)) {
      files.set(file, { path: file, status: "modified", additions: 0, deletions: 0, hunks: [] });
    }
  }
  const extraPatches: string[] = [];
  let complete = moved !== null &&
    [changedOutput, unstagedOutput, untracked, commits, stat, trackedPatch, dirty].every((output) => output !== null);
  const readable: string[] = [];
  for (const file of untrackedFiles) {
    if (protectedUntracked(file)) listUnread(file, "added", PROTECTED_LABEL);
    else if (protectedGone) listUnread(file, "added", WITHHELD_LABEL);
    else readable.push(file);
  }
  // Keep concurrent git processes bounded even when a turn generates many files.
  for (let i = 0; i < readable.length; i += 12) {
    const batch = await Promise.all(readable.slice(i, i + 12).map(async (file) => {
      // `--no-index` shows a link as its target's name and never follows it.
      const args = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color"];
      const rest = ["--no-index", "--", "/dev/null", file];
      const [numstat, patch] = await Promise.all([
        git(cwd, [...args, "--numstat", ...rest], true),
        git(cwd, [...args, "--binary", ...rest], true)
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
  const patch = [...unreadBlocks, trackedPatch ?? "", ...extraPatches].join("");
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
    const notes = (message.metadata?.questionAnswerNotes ?? {}) as Record<string, string>;
    if (!Array.isArray(questions) || !answers) continue;
    const cards: string[] = [];
    for (const question of questions) {
      const answer = answers[question.id];
      if (typeof question.question !== "string" || answer === undefined) continue;
      // A note qualifies the pick (ADR 0079): it travels with it, word for word.
      const note = typeof notes[question.id] === "string" ? `\n  Note: ${notes[question.id]!.replace(/\n/g, "\n  ")}` : "";
      cards.push(`${question.question}\n  ${Array.isArray(answer) ? answer.join("\n  ") : answer}${note}`);
    }
    if (cards.length) groups.push(cards);
  }
  return groups;
}

export function makeLivingHandoffLedger(input: {
  title: string; messages: MessageRecord[]; git: GitHandoffTruth;
  verification?: VerificationReceipt[]; pointers?: HandoffPointer[];
  lastError?: LivingHandoffLedger["lastError"];
  /** Reads whether each sent file may still be sent; without it every file is listed as it was sent. */
  fileStates?: SentFileStates;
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
  const sentFiles = collectSentFiles(input.messages, input.fileStates);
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
    lastError, ...(sentFiles.length ? { sentFiles } : {}), synthesisStatus: "deterministic_only"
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
