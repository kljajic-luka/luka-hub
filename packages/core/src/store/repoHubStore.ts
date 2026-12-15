import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  AddDecisionResult,
  AdrEntry,
  AdrInput,
  AdrResult,
  ContextBundleResult,
  ContextBundleSource,
  CreateDecisionInput,
  CreateLessonInput,
  DecisionRecord,
  DecisionStatus,
  IdeaEntry,
  IdeaInput,
  LessonRecord,
  RepoStoreLayout,
  SessionSummary,
  TurnRecord,
  WorkspaceContextSummary
} from "../types.js";
import type { ContextStore } from "./contextStore.js";
import {
  parseDecisionMarkdown,
  parseLessonMarkdown,
  serializeDecisionRecord,
  serializeLessonRecord
} from "./frontmatter.js";
import {
  boundStateSummary,
  compactStateForBundle,
  DEFAULT_STATE_ARCHIVE_PATH,
  generateState,
  isGeneratedState,
  isSameStateItem,
  mergeStateArchive,
  parseStateMarkdown,
  readStateItems,
  STATE_ITEMS_DIR,
  STATE_SECTION_DIRS,
  truncateText,
  type StateItemSection
} from "./stateMarkdown.js";

export * from "./stateMarkdown.js";

export class PathTraversalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathTraversalError";
  }
}

/**
 * Thrown when a decision update names a predecessor that is no longer the
 * current decision (someone replaced it first), or one that does not exist.
 * Nothing is written, so a topic never ends up with two current decisions.
 */
export class StaleDecisionPredecessorError extends Error {
  constructor(
    message: string,
    readonly predecessorId: string,
    readonly currentId: string | null
  ) {
    super(message);
    this.name = "StaleDecisionPredecessorError";
  }
}

// One writer per decisions folder at a time, across store instances in this process.
const decisionWriteTails = new Map<string, Promise<unknown>>();

async function withDecisionLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = decisionWriteTails.get(key) ?? Promise.resolve();
  const run = previous.then(work, work);
  const tail = run.catch(() => undefined);
  decisionWriteTails.set(key, tail);
  try {
    return await run;
  } finally {
    if (decisionWriteTails.get(key) === tail) decisionWriteTails.delete(key);
  }
}

export function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "untitled";
}

/**
 * Resolves a relative path inside hubDir, rejecting traversal or absolute paths.
 */
export function resolveSafePath(hubDir: string, relativePath: string): string {
  if (!relativePath || relativePath.includes("\0")) {
    throw new PathTraversalError(`Invalid relative path: "${relativePath}"`);
  }
  if (path.isAbsolute(relativePath)) {
    throw new PathTraversalError(`Absolute paths are not allowed: "${relativePath}"`);
  }
  const root = path.resolve(hubDir);
  const target = path.resolve(root, relativePath);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new PathTraversalError(`Path escapes hub directory: "${relativePath}"`);
  }
  return target;
}

export async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${randomUUID()}`);
  await fs.writeFile(tmpPath, content, "utf8");
  await fs.rename(tmpPath, filePath);
}

async function readOptionalFile(filePath: string): Promise<string> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return "";
    }
    throw err;
  }
}

function normalizeRelativeDir(dir: string): string {
  return dir.trim().replace(/^\/+|\/+$/g, "");
}

function normalizeRelativePath(rel: string): string {
  return rel.trim().replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
}

function parseLessonLinesFromMarkdown(markdown: string, relPath: string): LessonRecord[] {
  const cleaned = markdown.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ""));
  const records: LessonRecord[] = [];
  const lines = cleaned.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2}):\s*(.+?)\s*(?:→|->)\s*(.+?)\s*$/.exec(lines[i] ?? "");
    if (!match) continue;
    const title = match[2].replace(/\s+/g, " ").trim();
    const lesson = match[3].replace(/\s+/g, " ").trim();
    if (!title || !lesson) continue;
    records.push({
      id: `${relPath}:${i + 1}`,
      title,
      lesson,
      context: null,
      date: match[1],
      source: null,
      filename: path.posix.basename(relPath),
      path: relPath
    });
  }
  return records.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

export class RepoHubStore implements ContextStore {
  readonly hubDir: string;
  readonly ideasDir: string;
  readonly adrDir: string;
  readonly decisionsDir: string;
  readonly lessonsDir: string;
  readonly statePath: string;
  readonly stateArchivePath: string;
  readonly handoffPath: string | null;
  readonly decisionsFilePath?: string;
  readonly lessonsFilePath?: string;

  constructor(
    hubDir: string = process.env.HUB_DIR || process.cwd(),
    layout?: RepoStoreLayout
  ) {
    this.hubDir = path.resolve(hubDir);
    const ideasDir = normalizeRelativeDir(layout?.ideasDir ?? "docs/ideas");
    const adrDir = normalizeRelativeDir(layout?.adrDir ?? "docs/adr");
    const decisionsDir = normalizeRelativeDir(layout?.decisionsDir ?? "docs/decisions");
    const lessonsDir = normalizeRelativeDir(layout?.lessonsDir ?? "docs/lessons");
    const statePath = normalizeRelativePath(layout?.statePath ?? "STATE.md") || "STATE.md";
    const stateArchivePath =
      normalizeRelativePath(layout?.stateArchivePath ?? DEFAULT_STATE_ARCHIVE_PATH) || DEFAULT_STATE_ARCHIVE_PATH;
    const handoffPath = layout?.handoffPath ? normalizeRelativePath(layout.handoffPath) || null : null;
    const decisionsFilePath = layout?.decisionsFilePath
      ? normalizeRelativePath(layout.decisionsFilePath) || undefined
      : undefined;
    const lessonsFilePath = layout?.lessonsFilePath
      ? normalizeRelativePath(layout.lessonsFilePath) || undefined
      : undefined;
    // Validate layout paths against hubDir immediately so traversal is blocked.
    this.resolve(ideasDir);
    this.resolve(adrDir);
    this.resolve(decisionsDir);
    this.resolve(lessonsDir);
    this.resolve(statePath);
    this.resolve(stateArchivePath);
    if (handoffPath) this.resolve(handoffPath);
    if (decisionsFilePath) this.resolve(decisionsFilePath);
    if (lessonsFilePath) this.resolve(lessonsFilePath);
    this.ideasDir = ideasDir;
    this.adrDir = adrDir;
    this.decisionsDir = decisionsDir;
    this.lessonsDir = lessonsDir;
    this.statePath = statePath;
    this.stateArchivePath = stateArchivePath;
    this.handoffPath = handoffPath;
    this.decisionsFilePath = decisionsFilePath;
    this.lessonsFilePath = lessonsFilePath;
  }

  resolve(relativePath: string): string {
    return resolveSafePath(this.hubDir, relativePath);
  }

  async readRules(): Promise<string> {
    return readOptionalFile(this.resolve("AGENTS.md"));
  }

  async readProfile(): Promise<string> {
    return readOptionalFile(this.resolve("PROFILE.md"));
  }

  async readState(): Promise<string> {
    const written = await readOptionalFile(this.resolve(this.statePath));
    return isGeneratedState(written) ? generateState(this.hubDir) : written;
  }

  /** True when this repo builds its state from item files, so nothing may write `STATE.md` (ADR 0068). */
  async hasGeneratedState(): Promise<boolean> {
    return isGeneratedState(await readOptionalFile(this.resolve(this.statePath)));
  }

  async readHandoff(): Promise<string> {
    if (!this.handoffPath) return "";
    return readOptionalFile(this.resolve(this.handoffPath));
  }

  async readDecisionsMarkdown(): Promise<string> {
    if (!this.decisionsFilePath) return "";
    return readOptionalFile(this.resolve(this.decisionsFilePath));
  }

  /**
   * Writes the active state, bounded to `STATE_MAX_CHARS`, and moves every Done entry in full
   * to the archive log so the active file never grows back (ADR 0042 decision 7). A repo with a
   * generated state gets its item files updated instead.
   */
  async writeState(summary: SessionSummary): Promise<string> {
    const now = new Date();
    if (await this.hasGeneratedState()) return this.writeStateItems(summary, now);
    const { content, archived } = boundStateSummary(summary, now, this.stateArchivePath);
    await this.archiveDone(archived, now);
    await atomicWriteFile(this.resolve(this.statePath), content);
    return content;
  }

  private async archiveDone(entries: string[], now: Date): Promise<void> {
    if (entries.length === 0) return;
    const archiveAbs = this.resolve(this.stateArchivePath);
    const existing = await readOptionalFile(archiveAbs);
    const merged = mergeStateArchive(existing, entries, now);
    if (merged !== existing) await atomicWriteFile(archiveAbs, merged);
  }

  /**
   * Turns "this is the state now" into item files: a new item becomes a new file and a missing one
   * is removed, but only if the caller could have seen it. Done is git history; a Done entry that
   * is not there (nothing was merged for it) goes to the archive log.
   */
  private async writeStateItems(summary: SessionSummary, now: Date): Promise<string> {
    const shown = parseStateMarkdown(await this.readState());
    const items = await readStateItems(this.hubDir);
    for (const section of Object.keys(STATE_SECTION_DIRS) as StateItemSection[]) {
      const wanted = summary[section].map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
      const existing = items.filter((i) => i.section === section);
      for (const item of existing) {
        const seen = shown[section].some((t) => isSameStateItem(t, item.text));
        if (seen && !wanted.some((t) => isSameStateItem(t, item.text))) await fs.rm(this.resolve(item.file));
      }
      for (const text of wanted) {
        if (existing.some((item) => isSameStateItem(text, item.text))) continue;
        const base = `${STATE_ITEMS_DIR}/${STATE_SECTION_DIRS[section]}/${slugify(text).split("-").slice(0, 6).join("-").slice(0, 60)}`;
        let rel = `${base}.md`;
        for (let n = 2; await exists(this.resolve(rel)); n += 1) rel = `${base}-${n}.md`;
        await atomicWriteFile(this.resolve(rel), `${text}\n`);
      }
    }
    await this.archiveDone(
      summary.done.filter((d) => d.trim() && !shown.done.some((s) => isSameStateItem(s, d.trim()) || isSameStateItem(d, s))),
      now
    );
    return this.readState();
  }

  async appendIdea(idea: IdeaInput): Promise<{ path: string; filename: string }> {
    const dateStr = (idea.date ?? new Date()).toISOString().slice(0, 10);
    const baseSlug = slugify(idea.title);
    const ideasDirAbs = this.resolve(this.ideasDir);
    await fs.mkdir(ideasDirAbs, { recursive: true });

    let filename = `${dateStr}-${baseSlug}.md`;
    let suffix = 2;
    while (await exists(this.resolve(`${this.ideasDir}/${filename}`))) {
      filename = `${dateStr}-${baseSlug}-${suffix}.md`;
      suffix += 1;
    }

    const relPath = `${this.ideasDir}/${filename}`;
    const content = [
      `# ${idea.title.trim() || "Untitled Idea"}`,
      "",
      `- Date: ${dateStr}`,
      `- Agent: ${idea.agent}`,
      "",
      idea.body.trim(),
      ""
    ].join("\n");

    const absPath = this.resolve(relPath);
    await atomicWriteFile(absPath, content);
    return { path: relPath, filename };
  }

  async listIdeas(): Promise<IdeaEntry[]> {
    const entries = await listMarkdownFilenames(this.resolve(this.ideasDir));
    const sorted = entries.sort().reverse();
    const results: IdeaEntry[] = [];
    for (const filename of sorted) {
      const relPath = `${this.ideasDir}/${filename}`;
      const content = await fs.readFile(this.resolve(relPath), "utf8");
      const titleMatch = content.match(/^#\s+(.+)$/m);
      const dateMatch = content.match(/^- Date:\s+(.+)$/m);
      const agentMatch = content.match(/^- Agent:\s+(.+)$/m);
      results.push({
        filename,
        path: relPath,
        title: titleMatch?.[1]?.trim() ?? filename,
        date: dateMatch?.[1]?.trim() ?? filename.slice(0, 10),
        agent: agentMatch?.[1]?.trim() ?? "unknown",
        content
      });
    }
    return results;
  }

  async addAdr(adr: AdrInput): Promise<AdrResult> {
    const adrDirAbs = this.resolve(this.adrDir);
    await fs.mkdir(adrDirAbs, { recursive: true });
    const entries = await fs.readdir(adrDirAbs);
    let maxNum = 0;
    for (const file of entries) {
      const match = file.match(/^(\d{4})-.*\.md$/);
      if (match) {
        const n = Number.parseInt(match[1], 10);
        if (n > maxNum) maxNum = n;
      }
    }
    const nextNum = maxNum + 1;
    const padded = String(nextNum).padStart(4, "0");
    const filename = `${padded}-${slugify(adr.title)}.md`;
    const relPath = `${this.adrDir}/${filename}`;

    const content = [
      `# ${padded}. ${adr.title.trim()}`,
      "",
      `Date: ${new Date().toISOString().slice(0, 10)}`,
      "",
      "## Context",
      adr.context.trim(),
      "",
      "## Decision",
      adr.decision.trim(),
      "",
      "## Consequences",
      adr.consequences.trim(),
      ""
    ].join("\n");

    await atomicWriteFile(this.resolve(relPath), content);
    return { number: nextNum, filename, path: relPath };
  }

  async listAdrs(): Promise<AdrEntry[]> {
    const entries = await listMarkdownFilenames(this.resolve(this.adrDir));
    const results: AdrEntry[] = [];
    for (const filename of entries) {
      const relPath = `${this.adrDir}/${filename}`;
      const content = await fs.readFile(this.resolve(relPath), "utf8");
      const numMatch = filename.match(/^(\d{4})-/);
      const num = numMatch ? Number.parseInt(numMatch[1], 10) : 0;
      const headingMatch = content.match(/^#\s+(.+)$/m);
      const rawTitle = headingMatch?.[1]?.trim() ?? filename.replace(/\.md$/, "");
      const title = rawTitle.replace(/^\d{4}\.\s*/, "").trim();
      const dateMatch = content.match(/^Date:\s*(.+)$/m);
      results.push({
        number: num,
        filename,
        path: relPath,
        title,
        date: dateMatch?.[1]?.trim() ?? "",
        content
      });
    }
    return results.sort((a, b) => b.number - a.number || b.filename.localeCompare(a.filename));
  }

  async listDecisions(opts?: {
    status?: DecisionStatus | "all";
    topic?: string;
  }): Promise<DecisionRecord[]> {
    const entries = await listMarkdownFilenames(this.resolve(this.decisionsDir));
    const records: DecisionRecord[] = [];
    for (const filename of entries) {
      const relPath = `${this.decisionsDir}/${filename}`;
      const content = await fs.readFile(this.resolve(relPath), "utf8");
      records.push(parseDecisionMarkdown(content, { filename, path: relPath, slugify }));
    }
    records.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

    const topicSlugFilter = opts?.topic ? slugify(opts.topic) : null;
    return records.filter((r) => {
      if (opts?.status && opts.status !== "all" && r.status !== opts.status) return false;
      if (topicSlugFilter && r.topicSlug !== topicSlugFilter) return false;
      return true;
    });
  }

  async getDecision(id: string): Promise<DecisionRecord | null> {
    const cleanId = id.replace(/\.md$/, "");
    const all = await this.listDecisions({ status: "all" });
    return all.find((r) => r.id === cleanId) ?? null;
  }

  async getDecisionHistory(topicOrSlug: string): Promise<DecisionRecord[]> {
    const targetSlug = slugify(topicOrSlug);
    const all = await this.listDecisions({ status: "all" });
    const byId = new Map(all.map((r) => [r.id, r]));
    const matched = new Map<string, DecisionRecord>();

    for (const rec of all) {
      if (rec.topicSlug === targetSlug || rec.id === topicOrSlug) {
        matched.set(rec.id, rec);
      }
    }

    // Walk supersede links in both directions so renamed topics stay connected.
    let changed = true;
    while (changed) {
      changed = false;
      for (const rec of [...matched.values()]) {
        if (rec.supersedes && !matched.has(rec.supersedes)) {
          const prev = byId.get(rec.supersedes);
          if (prev) {
            matched.set(prev.id, prev);
            changed = true;
          }
        }
        if (rec.supersededBy && !matched.has(rec.supersededBy)) {
          const next = byId.get(rec.supersededBy);
          if (next) {
            matched.set(next.id, next);
            changed = true;
          }
        }
      }
      for (const rec of all) {
        if (rec.supersedes && matched.has(rec.supersedes) && !matched.has(rec.id)) {
          matched.set(rec.id, rec);
          changed = true;
        }
      }
    }

    return [...matched.values()].sort((a, b) => {
      if (a.status !== b.status) return a.status === "current" ? -1 : 1;
      return b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
    });
  }

  async addDecision(input: CreateDecisionInput): Promise<AddDecisionResult> {
    return withDecisionLock(this.resolve(this.decisionsDir), () => this.addDecisionLocked(input));
  }

  private async addDecisionLocked(input: CreateDecisionInput): Promise<AddDecisionResult> {
    const topic = input.topic.trim() || "Untitled Decision";
    const topicSlug = slugify(topic);
    const date = (input.date?.trim() || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const dirAbs = this.resolve(this.decisionsDir);
    await fs.mkdir(dirAbs, { recursive: true });

    let id: string;
    if (input.id?.trim()) {
      const requestedId = slugify(input.id.trim());
      if (await exists(this.resolve(`${this.decisionsDir}/${requestedId}.md`))) {
        let suffix = 2;
        while (await exists(this.resolve(`${this.decisionsDir}/${requestedId}-${suffix}.md`))) {
          suffix += 1;
        }
        id = `${requestedId}-${suffix}`;
      } else {
        id = requestedId;
      }
    } else {
      const baseId = `${date}-${topicSlug}`;
      id = baseId;
      let suffix = 2;
      while (await exists(this.resolve(`${this.decisionsDir}/${id}.md`))) {
        id = `${baseId}-${suffix}`;
        suffix += 1;
      }
    }

    const existingAll = await this.listDecisions({ status: "all" });
    let prior: DecisionRecord | undefined;
    if (input.supersedes?.trim()) {
      const targetId = input.supersedes.trim().replace(/\.md$/, "");
      prior = existingAll.find((r) => r.id === targetId);
      if (!prior || prior.status !== "current") {
        const currentForTopic =
          existingAll.find(
            (r) =>
              r.status === "current" &&
              (r.topicSlug === (prior?.topicSlug ?? topicSlug) || r.supersedes === targetId)
          ) ?? null;
        throw new StaleDecisionPredecessorError(
          prior
            ? `Decision ${targetId} was already replaced${currentForTopic ? ` by ${currentForTopic.id}` : ""}. Re-read the current decision and update that one.`
            : `Decision ${targetId} does not exist.`,
          targetId,
          currentForTopic?.id ?? null
        );
      }
    } else {
      prior = existingAll.find((r) => r.topicSlug === topicSlug && r.status === "current");
    }

    let supersededRecord: DecisionRecord | undefined;
    if (prior) {
      const updatedPrior: DecisionRecord = {
        ...prior,
        status: "superseded",
        supersededBy: id
      };
      await atomicWriteFile(this.resolve(prior.path), serializeDecisionRecord(updatedPrior));
      supersededRecord = updatedPrior;
    }

    const filename = `${id}.md`;
    const relPath = `${this.decisionsDir}/${filename}`;
    const newRecord: DecisionRecord = {
      id,
      topic,
      topicSlug,
      decision: input.decision.trim(),
      why: input.why.trim(),
      date,
      status: "current",
      supersedes: prior?.id ?? null,
      supersededBy: null,
      changeSummary: input.changeSummary?.trim() || null,
      source: input.source?.trim() || null,
      filename,
      path: relPath
    };

    await atomicWriteFile(this.resolve(relPath), serializeDecisionRecord(newRecord));
    return { record: newRecord, ...(supersededRecord ? { superseded: supersededRecord } : {}) };
  }

  async listLessons(): Promise<LessonRecord[]> {
    if (this.lessonsFilePath) {
      const content = await readOptionalFile(this.resolve(this.lessonsFilePath));
      return content ? parseLessonLinesFromMarkdown(content, this.lessonsFilePath) : [];
    }
    const entries = await listMarkdownFilenames(this.resolve(this.lessonsDir));
    const records: LessonRecord[] = [];
    for (const filename of entries) {
      const relPath = `${this.lessonsDir}/${filename}`;
      const content = await fs.readFile(this.resolve(relPath), "utf8");
      records.push(parseLessonMarkdown(content, { filename, path: relPath }));
    }
    return records.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }

  async addLesson(input: CreateLessonInput): Promise<LessonRecord> {
    const title = input.title.trim() || "Untitled Lesson";
    const date = (input.date?.trim() || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const dirAbs = this.resolve(this.lessonsDir);
    await fs.mkdir(dirAbs, { recursive: true });

    const baseId = input.id?.trim() ? slugify(input.id.trim()) : `${date}-${slugify(title)}`;
    let id = baseId;
    let suffix = 2;
    while (await exists(this.resolve(`${this.lessonsDir}/${id}.md`))) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }

    const filename = `${id}.md`;
    const relPath = `${this.lessonsDir}/${filename}`;
    const record: LessonRecord = {
      id,
      title,
      lesson: input.lesson.trim(),
      context: input.context?.trim() || null,
      date,
      source: input.source?.trim() || null,
      filename,
      path: relPath
    };
    await atomicWriteFile(this.resolve(relPath), serializeLessonRecord(record));
    return record;
  }

  async getSummary(): Promise<WorkspaceContextSummary> {
    const [stateContent, ideaFiles, adrFiles, currentDecisions, lessons] = await Promise.all([
      this.readState(),
      listMarkdownFilenames(this.resolve(this.ideasDir)),
      listMarkdownFilenames(this.resolve(this.adrDir)),
      this.listDecisions({ status: "current" }),
      this.listLessons()
    ]);

    const parsed = parseStateMarkdown(stateContent);
    let lastUpdated = parsed.updated;
    if (!lastUpdated && stateContent.trim()) {
      try {
        const stat = await fs.stat(this.resolve(this.statePath));
        lastUpdated = stat.mtime.toISOString();
      } catch {
        lastUpdated = null;
      }
    }

    const rawHeadline =
      parsed.inFlight[0] ?? parsed.next[0] ?? parsed.done[0] ?? "No active state yet";
    const stateHeadline =
      rawHeadline.length > 140 ? `${rawHeadline.slice(0, 137)}...` : rawHeadline;

    return {
      stateHeadline,
      openQuestionsCount: parsed.openQuestions.length,
      ideasCount: ideaFiles.length,
      adrsCount: adrFiles.length,
      decisionsCount: currentDecisions.length,
      lessonsCount: lessons.length,
      lastUpdated
    };
  }

  async recordTurn(turn: TurnRecord): Promise<void> {
    const turnsPath = this.resolve(".hub/turns.jsonl");
    await fs.mkdir(path.dirname(turnsPath), { recursive: true });
    await fs.appendFile(turnsPath, `${JSON.stringify(turn)}\n`, "utf8");
  }

  async readRecentTurns(limit = 3): Promise<TurnRecord[]> {
    const turnsPath = this.resolve(".hub/turns.jsonl");
    let handle: fs.FileHandle | null = null;
    let turnsRaw = "";
    try {
      handle = await fs.open(turnsPath, "r");
      const stat = await handle.stat();
      if (stat.size <= 0) return [];
      const readBytes = Math.min(stat.size, 65_536);
      const offset = stat.size - readBytes;
      const buf = Buffer.allocUnsafe(readBytes);
      await handle.read(buf, 0, readBytes, offset);
      turnsRaw = buf.toString("utf8");
      if (offset > 0) {
        const firstNewline = turnsRaw.indexOf("\n");
        turnsRaw = firstNewline >= 0 ? turnsRaw.slice(firstNewline + 1) : "";
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    } finally {
      await handle?.close().catch(() => undefined);
    }
    if (!turnsRaw.trim()) return [];
    const lines = turnsRaw.trim().split("\n").slice(-limit);
    const parsed: TurnRecord[] = [];
    for (const line of lines) {
      try {
        parsed.push(JSON.parse(line) as TurnRecord);
      } catch {
        // Ignore malformed lines
      }
    }
    return parsed;
  }

  async buildContextBundleWithMeta(
    maxChars = 8000,
    layer: "global" | "project" = "project"
  ): Promise<ContextBundleResult> {
    const [rules, state, handoff, ideas, currentDecisions, adrs, lessons, turns] = await Promise.all([
      this.readRules(),
      this.readState(),
      this.readHandoff(),
      this.listIdeas(),
      this.listDecisions({ status: "current" }),
      this.listAdrs(),
      this.listLessons(),
      this.readRecentTurns(3)
    ]);

    const sectionSpecs: Array<{
      kind: ContextBundleSource["kind"];
      label: string;
      path: string;
      text: string;
    }> = [];

    // Static instructions and durable decisions first for prompt-cache stability.
    if (rules.trim()) {
      sectionSpecs.push({
        kind: "rules",
        label: "Shared Rules (AGENTS.md)",
        path: "AGENTS.md",
        text: `=== SHARED RULES (AGENTS.md) ===\n${rules.trim()}`
      });
    }
    if (currentDecisions.length > 0) {
      const lines = currentDecisions
        .map((d) => `- [${d.topic}] ${d.decision}${d.why ? ` (Why: ${d.why})` : ""}`)
        .join("\n");
      sectionSpecs.push({
        kind: "decisions",
        label: "Current Decisions",
        path: this.decisionsDir,
        text: `=== CURRENT DECISIONS ===\n${lines}`
      });
    }
    if (adrs.length > 0) {
      const recentAdrs = adrs
        .slice(0, 5)
        .map((a) => `- ${String(a.number).padStart(4, "0")}. ${a.title}`)
        .join("\n");
      sectionSpecs.push({
        kind: "adrs",
        label: "Recent ADRs",
        path: this.adrDir,
        text: `=== RECENT ADRS ===\n${recentAdrs}`
      });
    }
    if (lessons.length > 0) {
      const lines = lessons.slice(0, 10).map((l) => `- [${l.title}] ${l.lesson}`).join("\n");
      sectionSpecs.push({
        kind: "lessons",
        label: "Lessons",
        path: this.lessonsFilePath ?? this.lessonsDir,
        text: `=== LESSONS ===\n${lines}`
      });
    }
    if (ideas.length > 0) {
      const recentIdeas = ideas
        .slice(0, 3)
        .map((i) => `- [${i.date}] (${i.agent}) ${i.title}`)
        .join("\n");
      sectionSpecs.push({
        kind: "ideas",
        label: "Recent Ideas",
        path: this.ideasDir,
        text: `=== RECENT IDEAS ===\n${recentIdeas}`
      });
    }
    // Volatile working state and handoff tail last.
    if (state.trim()) {
      const compactState = compactStateForBundle(state);
      sectionSpecs.push({
        kind: "state",
        label: `Current State (${this.statePath})`,
        path: this.statePath,
        text: `=== CURRENT STATE (${this.statePath}) ===\n${compactState}`
      });
    }
    if (handoff.trim() && this.handoffPath) {
      const compactHandoff = truncateText(handoff.trim(), 1500).text;
      sectionSpecs.push({
        kind: "handoff",
        label: `Handoff (${this.handoffPath})`,
        path: this.handoffPath,
        text: `=== HANDOFF (${this.handoffPath}) ===\n${compactHandoff}`
      });
    }
    if (turns.length > 0) {
      const recentTurns = turns
        .map((t) => `- [${t.agent}] ${t.output.slice(0, 300)}`)
        .join("\n");
      if (recentTurns) {
        sectionSpecs.push({
          kind: "turns",
          label: "Recent Turns",
          path: ".hub/turns.jsonl",
          text: `=== RECENT TURNS ===\n${recentTurns}`
        });
      }
    }

    const joined = sectionSpecs.map((s) => s.text).join("\n\n");
    if (joined.length <= maxChars) {
      return {
        bundle: joined,
        usedChars: joined.length,
        maxChars,
        truncated: false,
        sources: sectionSpecs.map((s) => ({
          layer,
          kind: s.kind,
          label: s.label,
          path: s.path,
          chars: s.text.length,
          truncated: false
        }))
      };
    }

    const capped = truncateText(joined, maxChars);
    const sources: ContextBundleSource[] = [];
    let offset = 0;
    for (const s of sectionSpecs) {
      if (offset >= capped.text.length) break;
      const remaining = capped.text.length - offset;
      const used = Math.min(s.text.length, remaining);
      sources.push({
        layer,
        kind: s.kind,
        label: s.label,
        path: s.path,
        chars: used,
        truncated: used < s.text.length || offset + used >= capped.text.length
      });
      offset += s.text.length + 2;
    }

    return {
      bundle: capped.text,
      usedChars: capped.text.length,
      maxChars,
      truncated: true,
      sources
    };
  }

  async buildContextBundle(maxChars = 8000): Promise<string> {
    const result = await this.buildContextBundleWithMeta(maxChars);
    return result.bundle;
  }
}

async function listMarkdownFilenames(dirPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath);
    return entries.filter((f) => f.endsWith(".md"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw err;
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
