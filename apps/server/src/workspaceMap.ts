import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { LESSONS_MAX, capLessons, prependLessonsLog, type LessonRecord } from "@luka-ai-hub/core";
import type { WorkspaceRecord, WorkspaceRolePaths } from "./db.js";
import { isPathWithinRoot } from "./workspaces.js";

/**
 * Workspace map (ADR 0014, decision 9): each repo keeps its own loop in plain files, and
 * the hub records where each role lives so its views read those files in place.
 */

export type WorkspaceRole = keyof WorkspaceRolePaths;
export type WorkspaceRoleSource = "saved" | "preset" | "default";

export const WORKSPACE_ROLES: readonly WorkspaceRole[] = ["state", "handoff", "decisions", "lessons"];

/** Hub conventions, used when a repo workspace has no saved map and no preset. */
export const DEFAULT_ROLE_PATHS: Readonly<WorkspaceRolePaths> = Object.freeze({
  state: "STATE.md",
  handoff: null,
  decisions: "docs/decisions",
  lessons: "docs/lessons"
});

/** Global Brain layout (`~/luka-brain`). Fixed, not editable. */
export const BRAIN_ROLE_PATHS: Readonly<WorkspaceRolePaths> = Object.freeze({
  state: "STATE.md",
  handoff: null,
  decisions: "decisions",
  lessons: "lessons"
});

/** Rhythm (`~/projects/MaliRitam`) keeps its loop in its own files. */
export const RHYTHM_ROLE_PATHS: Readonly<WorkspaceRolePaths> = Object.freeze({
  state: "docs/PROJECT_STATE.md",
  handoff: "docs/HANDOFF.md",
  decisions: "ios/DECISIONS.md",
  lessons: "docs/LESSONS.md"
});

/** Luka Hub (`luka-ai-hub` or repos using `docs/adr` + `docs/LESSONS.md`). */
export const LUKA_HUB_ROLE_PATHS: Readonly<WorkspaceRolePaths> = Object.freeze({
  state: "STATE.md",
  handoff: null,
  decisions: "docs/adr",
  lessons: "docs/LESSONS.md"
});

const RHYTHM_WORKSPACE_ID = "rhythm";
/** Where Mali Ritam lives since the Mac mini move, and where it lived on the MacBook. */
const RHYTHM_REPO_PATHS = [path.join(os.homedir(), "projects", "MaliRitam"), path.join(os.homedir(), "Desktop", "MaliRitam")];

function hasHubLessonsLayout(workspacePath: string): boolean {
  try {
    return (
      fsSync.statSync(path.join(workspacePath, "docs", "LESSONS.md")).isFile() &&
      fsSync.statSync(path.join(workspacePath, "docs", "adr")).isDirectory()
    );
  } catch {
    return false;
  }
}

export class RolePathError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "RolePathError";
  }
}

export function isRhythmWorkspace(workspace: Pick<WorkspaceRecord, "id" | "path">): boolean {
  return (
    workspace.id === RHYTHM_WORKSPACE_ID || RHYTHM_REPO_PATHS.includes(path.resolve(workspace.path))
  );
}

/**
 * Normalizes one repo-relative role path. Returns null for an empty value.
 * Rejects absolute paths, `~`, `..` segments, backslashes and paths into `.git`.
 */
export function normalizeRolePath(raw: unknown, role: WorkspaceRole): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") {
    throw new RolePathError(`${role} path must be a string`);
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes("\0")) {
    throw new RolePathError(`${role} path contains an invalid character`);
  }
  if (trimmed.includes("\\")) {
    throw new RolePathError(`${role} path must use forward slashes`);
  }
  if (
    trimmed.startsWith("~") ||
    path.posix.isAbsolute(trimmed) ||
    path.win32.isAbsolute(trimmed)
  ) {
    throw new RolePathError(`${role} path must be relative to the repo root: "${trimmed}"`);
  }
  const segments = trimmed.split("/").filter((seg) => seg !== "" && seg !== ".");
  if (segments.some((seg) => seg === "..")) {
    throw new RolePathError(`${role} path must stay inside the repo: "${trimmed}"`);
  }
  if (segments.length === 0) {
    throw new RolePathError(`${role} path must name a file or folder inside the repo`);
  }
  if (segments[0] === ".git") {
    throw new RolePathError(`${role} path must not point into .git`);
  }
  return segments.join("/");
}

/**
 * Validates a full role map from user input. Empty `state`, `decisions` or `lessons`
 * fall back to the hub conventions; an empty `handoff` stays unset.
 */
export function validateRolePaths(input: unknown): WorkspaceRolePaths {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new RolePathError("roles must be an object with state, handoff, decisions and lessons");
  }
  const obj = input as Record<string, unknown>;
  return {
    state: normalizeRolePath(obj.state, "state") ?? DEFAULT_ROLE_PATHS.state,
    handoff: normalizeRolePath(obj.handoff, "handoff"),
    decisions: normalizeRolePath(obj.decisions, "decisions") ?? DEFAULT_ROLE_PATHS.decisions,
    lessons: normalizeRolePath(obj.lessons, "lessons") ?? DEFAULT_ROLE_PATHS.lessons
  };
}

/**
 * Checks every mapped path against the real repo root so a symlink inside the repo can't
 * point a role outside it.
 */
export function assertRolePathsInsideRoot(root: string, roles: WorkspaceRolePaths): void {
  for (const role of WORKSPACE_ROLES) {
    const rel = roles[role];
    if (!rel) continue;
    resolveRolePath(root, rel, role);
  }
}

/** Resolves a role path inside `root`, refusing traversal and symlink escapes. */
export function resolveRolePath(root: string, rel: string, role: WorkspaceRole): string {
  const normalized = normalizeRolePath(rel, role);
  if (!normalized) {
    throw new RolePathError(`${role} path is not set`);
  }
  const abs = path.join(root, ...normalized.split("/"));
  if (!isPathWithinRoot(abs, root)) {
    throw new RolePathError(`${role} path resolves outside the repo: "${normalized}"`);
  }
  return abs;
}

/** The effective role map for a workspace: saved map, then preset, then hub conventions. */
export function resolveWorkspaceRoles(workspace: WorkspaceRecord): {
  roles: WorkspaceRolePaths;
  source: WorkspaceRoleSource;
} {
  if (workspace.kind === "brain") {
    return { roles: { ...BRAIN_ROLE_PATHS }, source: "default" };
  }
  if (workspace.rolePaths) {
    return { roles: { ...workspace.rolePaths }, source: "saved" };
  }
  if (isRhythmWorkspace(workspace)) {
    return { roles: { ...RHYTHM_ROLE_PATHS }, source: "preset" };
  }
  if (workspace.id === "hub" || hasHubLessonsLayout(workspace.path)) {
    return { roles: { ...LUKA_HUB_ROLE_PATHS }, source: "preset" };
  }
  return { roles: { ...DEFAULT_ROLE_PATHS }, source: "default" };
}

/** A mapped path that names a Markdown/text file (otherwise it's a directory of records). */
export function isFileRolePath(rel: string): boolean {
  return /\.(md|markdown|txt)$/i.test(rel);
}

// ---- Context injection rule ----

/**
 * Whether a turn gets the repo/brain context bundle as a prompt prefix. Repo workspaces with
 * an `AGENTS.md` at their root run their loop in plain files that agents read natively, so
 * the hub stops prefixing them (ADR 0014). The Global Brain keeps its prefix: the hub seeds
 * its `AGENTS.md` itself. Session-continuity briefs are separate and unaffected.
 */
export type ContextInjectionMode = "none" | "global-only" | "full";

/**
 * Resolves additive three-tier context injection:
 * - `"none"` on resumed sessions or explicit `includeContext === false`.
 * - `"global-only"` for repo workspaces whose active cwd already has `AGENTS.md`/`CLAUDE.md`
 *   (CLI reads Layer 2 natively; hub injects immutable Layer 1 Global Brain so One Brain is preserved).
 * - `"full"` otherwise (Global Brain or repo without root `AGENTS.md`/`CLAUDE.md`).
 */
export function resolveContextInjectionMode(opts: {
  workspaceKind: WorkspaceRecord["kind"];
  rootHasAgentsMd: boolean;
  includeContext?: boolean;
  resumedSession?: boolean;
}): ContextInjectionMode {
  if (opts.includeContext === false) return "none";
  if (opts.resumedSession) return "none";
  if (opts.workspaceKind === "repo" && opts.rootHasAgentsMd) return "global-only";
  return "full";
}

export function shouldInjectContextBundle(opts: {
  workspaceKind: WorkspaceRecord["kind"];
  rootHasAgentsMd: boolean;
  includeContext?: boolean;
  resumedSession?: boolean;
}): boolean {
  return resolveContextInjectionMode(opts) === "full";
}

/**
 * Whether the engine will read the repo's rules file itself. Claude Code reads either file;
 * Codex reads only `AGENTS.md` (kickoff slice 2), so a `CLAUDE.md`-only repo still gets its
 * rules from the hub when Codex runs the turn.
 */
export async function rootHasAgentsMd(root: string, agentId?: string): Promise<boolean> {
  const files = agentId === "codex" ? ["AGENTS.md"] : ["AGENTS.md", "CLAUDE.md"];
  for (const filename of files) {
    try {
      const stat = await fs.stat(path.join(root, filename));
      if (stat.isFile()) return true;
    } catch {
      // continue checking
    }
  }
  return false;
}

// ---- Mapped file views ----

const MAX_VIEW_CHARS = 200_000;

export interface RoleFileView {
  kind: "file";
  role: WorkspaceRole;
  path: string;
  exists: boolean;
  markdown: string;
  truncated: boolean;
}

export interface RoleDirView {
  kind: "dir";
  role: WorkspaceRole;
  path: string;
}

export type RoleSourceView = RoleFileView | RoleDirView;

/** Reads a file-mapped role from the workspace root (symlink-safe). Missing file = empty. */
export async function readRoleFile(
  root: string,
  rel: string,
  role: WorkspaceRole
): Promise<RoleFileView> {
  const abs = resolveRolePath(root, rel, role);
  let markdown = "";
  let exists = false;
  try {
    const stat = await fs.stat(abs);
    if (stat.isFile()) {
      markdown = await fs.readFile(abs, "utf8");
      exists = true;
    }
  } catch {
    exists = false;
  }
  const truncated = markdown.length > MAX_VIEW_CHARS;
  return {
    kind: "file",
    role,
    path: rel,
    exists,
    markdown: truncated ? markdown.slice(0, MAX_VIEW_CHARS) : markdown,
    truncated
  };
}

// ---- Lesson lines: `- YYYY-MM-DD: <mistake> → <rule>` ----

export interface LessonLine {
  date: string;
  mistake: string;
  rule: string;
}

const LESSON_LINE_RE = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2}):\s*(.+?)\s*(?:→|->)\s*(.+?)\s*$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function todayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && ISO_DATE_RE.test(value.trim());
}

export function parseLessonLine(line: string): LessonLine | null {
  const match = LESSON_LINE_RE.exec(line);
  if (!match) return null;
  const mistake = oneLine(match[2]);
  const rule = oneLine(match[3]);
  if (!mistake || !rule) return null;
  return { date: match[1], mistake, rule };
}

export function formatLessonLine(lesson: LessonLine): string {
  // An arrow inside the mistake would split the line in the wrong place when read back.
  const mistake = oneLine(lesson.mistake).replace(/→|->/g, "—");
  const rule = oneLine(lesson.rule);
  return `- ${lesson.date}: ${mistake} → ${rule}`;
}

/**
 * Blanks out HTML comments (e.g. the format example in a fresh LESSONS.md) so commented
 * lines are never read as lessons. Newlines are kept, so line numbers stay stable.
 */
function stripHtmlComments(markdown: string): string {
  return markdown.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ""));
}

/** Parses the lesson lines of a lessons file into entries; other lines (and HTML comments) are ignored. */
export function parseLessonsMarkdown(markdown: string, relPath: string): LessonRecord[] {
  const records: LessonRecord[] = [];
  const lines = stripHtmlComments(markdown).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseLessonLine(lines[i]);
    if (!parsed) continue;
    records.push({
      id: `${relPath}:${i + 1}`,
      title: parsed.mistake,
      lesson: parsed.rule,
      context: null,
      date: parsed.date,
      source: null,
      filename: path.posix.basename(relPath),
      path: relPath
    });
  }
  // Newest first, matching the record store's order.
  return records.sort((a, b) => b.date.localeCompare(a.date));
}

function lessonKey(mistake: string, rule: string): string {
  return `${oneLine(mistake).toLowerCase()}\u0000${oneLine(rule).toLowerCase()}`;
}

/**
 * Appends one lesson line to a lessons file inside `root` (a thread worktree). Creates the
 * file with a `# Lessons` header when missing, keeps a trailing newline and skips a lesson
 * whose mistake and rule are already in the file. Never writes through a symlink.
 */
export const LEARNED_RULES_HEADING = "## Learned rules";

/** One `AGENTS.md` rule line from the lesson ladder (ADR 0025). */
export function formatAgentsRuleLine(lesson: LessonLine): string {
  const clean = (t: string) => t.replace(/\s+/g, " ").trim();
  return `- ${clean(lesson.rule)} _(learned ${lesson.date}: ${clean(lesson.mistake)})_`;
}

/**
 * Appends a learned rule to the `## Learned rules` section of `AGENTS.md` under `root`
 * (the thread's worktree), creating the section at the end of the file when it is missing.
 * A rule whose text is already in the file is not added twice.
 */
export async function appendAgentsRule(opts: {
  root: string;
  lesson: LessonLine;
}): Promise<{ path: string; line: string; appended: boolean }> {
  const relPath = "AGENTS.md";
  const abs = path.join(opts.root, relPath);
  const line = formatAgentsRuleLine(opts.lesson);
  let existing: string;
  try {
    const stat = await fs.lstat(abs);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new RolePathError(`${relPath} is not a regular file`);
    }
    existing = await fs.readFile(abs, "utf8");
  } catch (err) {
    if (err instanceof RolePathError) throw err;
    throw new RolePathError(`This repo has no ${relPath}, so there is nowhere to add the rule. Save it as a lesson instead.`);
  }

  const ruleKey = opts.lesson.rule.replace(/\s+/g, " ").trim().toLowerCase();
  if (existing.replace(/\s+/g, " ").toLowerCase().includes(ruleKey)) {
    return { path: relPath, line, appended: false };
  }

  const lines = existing.split(/\r?\n/);
  const headingIdx = lines.findIndex((l) => l.trim() === LEARNED_RULES_HEADING);
  let next: string;
  if (headingIdx === -1) {
    const base = existing.length === 0 || existing.endsWith("\n") ? existing : `${existing}\n`;
    next = `${base}\n${LEARNED_RULES_HEADING}\n\n${line}\n`;
  } else {
    // Insert after the last bullet of the section (before the next heading or EOF).
    let insertAt = headingIdx + 1;
    for (let i = headingIdx + 1; i < lines.length; i++) {
      if (/^#{1,6}\s/.test(lines[i]!)) break;
      if (lines[i]!.trim()) insertAt = i + 1;
    }
    if (insertAt === headingIdx + 1) {
      lines.splice(insertAt, 0, "", line);
    } else {
      lines.splice(insertAt, 0, line);
    }
    next = lines.join("\n");
    if (!next.endsWith("\n")) next += "\n";
  }
  await fs.writeFile(abs, next, "utf8");
  return { path: relPath, line, appended: true };
}

export async function appendLessonLine(opts: {
  root: string;
  relPath: string;
  lesson: LessonLine;
}): Promise<{ path: string; line: string; appended: boolean; created: boolean; archived?: number }> {
  const abs = resolveRolePath(opts.root, opts.relPath, "lessons");
  const line = formatLessonLine(opts.lesson);
  const reparsed = parseLessonLine(line);
  if (!reparsed) {
    throw new RolePathError("Lesson must have a date, a mistake and a rule");
  }

  let existing: string | null = null;
  try {
    const stat = await fs.lstat(abs);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new RolePathError(`Lessons path "${opts.relPath}" is not a regular file`);
    }
    existing = await fs.readFile(abs, "utf8");
  } catch (err) {
    if (err instanceof RolePathError) throw err;
    existing = null;
  }

  if (existing !== null) {
    const key = lessonKey(reparsed.mistake, reparsed.rule);
    const duplicate = stripHtmlComments(existing)
      .split(/\r?\n/)
      .map(parseLessonLine)
      .some((l) => l !== null && lessonKey(l.mistake, l.rule) === key);
    if (duplicate) {
      return { path: opts.relPath, line, appended: false, created: false };
    }
  }

  const base =
    existing === null
      ? "# Lessons\n\n"
      : existing.length === 0 || existing.endsWith("\n")
        ? existing
        : `${existing}\n`;
  await fs.mkdir(path.dirname(abs), { recursive: true });
  // The on-disk cap (ADR 0042 decision 14, ledger B13): past 40 lessons, the oldest move word
  // for word to `archive/lessons-log.md` next to the file, the same pattern as STATE.md.
  const { kept, moved } = capLessons(`${base}${line}\n`, LESSONS_MAX);
  if (moved.length > 0) {
    const logAbs = path.join(path.dirname(abs), "archive", "lessons-log.md");
    const log = await fs.readFile(logAbs, "utf8").catch(() => "");
    await fs.mkdir(path.dirname(logAbs), { recursive: true });
    await fs.writeFile(logAbs, prependLessonsLog(log, moved, reparsed.date), "utf8");
  }
  await fs.writeFile(abs, kept, "utf8");
  return { path: opts.relPath, line, appended: true, created: existing === null, ...(moved.length ? { archived: moved.length } : {}) };
}

/**
 * Removes a matching rule or lesson line from `AGENTS.md` or a lessons file inside `root`
 * during a versioned lesson rollback. Never follows symlinks.
 */
export async function removeRuleOrLessonLine(opts: {
  root: string;
  form: "lesson" | "agents-rule";
  lessonsRelPath: string;
  rule: string;
}): Promise<{ path: string; removed: boolean }> {
  const relPath = opts.form === "agents-rule" ? "AGENTS.md" : opts.lessonsRelPath;
  const abs = opts.form === "agents-rule" ? path.join(opts.root, "AGENTS.md") : resolveRolePath(opts.root, relPath, "lessons");
  let existing: string;
  try {
    const stat = await fs.lstat(abs);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new RolePathError(`${relPath} is not a regular file`);
    }
    existing = await fs.readFile(abs, "utf8");
  } catch (err) {
    if (err instanceof RolePathError) throw err;
    return { path: relPath, removed: false };
  }

  const normalizedRule = oneLine(opts.rule).toLowerCase();
  const lines = existing.split(/\r?\n/);
  const filtered = lines.filter((line) => {
    const t = line.trim();
    if (!t.startsWith("- ")) return true;
    if (opts.form === "agents-rule") {
      return !oneLine(t).toLowerCase().includes(`- ${normalizedRule} _(learned`);
    }
    const parsed = parseLessonLine(t);
    return !(parsed && oneLine(parsed.rule).toLowerCase() === normalizedRule);
  });
  if (filtered.length === lines.length) {
    return { path: relPath, removed: false };
  }
  const next = filtered.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  await fs.writeFile(abs, next ? `${next}\n` : "", "utf8");
  return { path: relPath, removed: true };
}
