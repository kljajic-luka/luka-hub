import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  AdrEntry,
  AdrInput,
  AdrResult,
  ContextBundleResult,
  ContextBundleSource,
  IdeaEntry,
  IdeaInput,
  ParsedStateSections,
  RepoStoreLayout,
  SessionSummary,
  TurnRecord,
  WorkspaceContextSummary
} from "../types.js";
import type { ContextStore } from "./contextStore.js";

export class PathTraversalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathTraversalError";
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

function formatBullets(items: string[]): string {
  if (items.length === 0) return "- None";
  return items.map((item) => `- ${item}`).join("\n");
}

function normalizeRelativeDir(dir: string): string {
  return dir.trim().replace(/^\/+|\/+$/g, "");
}

function isPlaceholderBullet(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  return (
    normalized.length === 0 ||
    normalized === "none" ||
    normalized === "(none)" ||
    normalized === "n/a" ||
    normalized === "-"
  );
}

/**
 * Parses `STATE.md` sections (`Done`, `In flight`, `Next`, `Open questions`) and `Updated:` metadata.
 */
export function parseStateMarkdown(markdown: string): ParsedStateSections {
  const updatedMatch = markdown.match(/^Updated:\s*(.+)$/m);
  const updated = updatedMatch?.[1]?.trim() || null;

  const done: string[] = [];
  const inFlight: string[] = [];
  const next: string[] = [];
  const openQuestions: string[] = [];

  let activeSection: "done" | "inFlight" | "next" | "openQuestions" | null = null;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch) {
      const heading = headingMatch[1].trim().toLowerCase();
      if (heading === "done") activeSection = "done";
      else if (heading === "in flight" || heading === "in-flight") activeSection = "inFlight";
      else if (heading === "next") activeSection = "next";
      else if (heading === "open questions" || heading === "open-questions") {
        activeSection = "openQuestions";
      } else {
        activeSection = null;
      }
      continue;
    }

    if (!activeSection) continue;
    const bulletMatch = line.match(/^[-*]\s+(.+)$/);
    if (!bulletMatch) continue;
    const item = bulletMatch[1].trim();
    if (isPlaceholderBullet(item)) continue;

    if (activeSection === "done") done.push(item);
    else if (activeSection === "inFlight") inFlight.push(item);
    else if (activeSection === "next") next.push(item);
    else if (activeSection === "openQuestions") openQuestions.push(item);
  }

  return { updated, done, inFlight, next, openQuestions };
}

export function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  const suffix = "\n...[truncated]";
  if (maxChars <= suffix.length) {
    return { text: text.slice(0, Math.max(0, maxChars)), truncated: true };
  }
  return {
    text: text.slice(0, Math.max(0, maxChars - suffix.length)) + suffix,
    truncated: true
  };
}

export class RepoHubStore implements ContextStore {
  readonly hubDir: string;
  readonly ideasDir: string;
  readonly adrDir: string;

  constructor(
    hubDir: string = process.env.HUB_DIR || process.cwd(),
    layout?: RepoStoreLayout
  ) {
    this.hubDir = path.resolve(hubDir);
    const ideasDir = normalizeRelativeDir(layout?.ideasDir ?? "docs/ideas");
    const adrDir = normalizeRelativeDir(layout?.adrDir ?? "docs/adr");
    // Validate layout directories against hubDir immediately so traversal is blocked.
    this.resolve(ideasDir);
    this.resolve(adrDir);
    this.ideasDir = ideasDir;
    this.adrDir = adrDir;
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
    return readOptionalFile(this.resolve("STATE.md"));
  }

  async writeState(summary: SessionSummary): Promise<string> {
    const content = [
      "# State",
      "",
      `Updated: ${new Date().toISOString()}`,
      "",
      "## Done",
      formatBullets(summary.done),
      "",
      "## In flight",
      formatBullets(summary.inFlight),
      "",
      "## Next",
      formatBullets(summary.next),
      "",
      "## Open questions",
      formatBullets(summary.openQuestions),
      ""
    ].join("\n");
    await atomicWriteFile(this.resolve("STATE.md"), content);
    return content;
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

  async getSummary(): Promise<WorkspaceContextSummary> {
    const [stateContent, ideaFiles, adrFiles] = await Promise.all([
      this.readState(),
      listMarkdownFilenames(this.resolve(this.ideasDir)),
      listMarkdownFilenames(this.resolve(this.adrDir))
    ]);

    const parsed = parseStateMarkdown(stateContent);
    let lastUpdated = parsed.updated;
    if (!lastUpdated && stateContent.trim()) {
      try {
        const stat = await fs.stat(this.resolve("STATE.md"));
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
      lastUpdated
    };
  }

  async recordTurn(turn: TurnRecord): Promise<void> {
    const turnsPath = this.resolve(".hub/turns.jsonl");
    await fs.mkdir(path.dirname(turnsPath), { recursive: true });
    await fs.appendFile(turnsPath, `${JSON.stringify(turn)}\n`, "utf8");
  }

  async readRecentTurns(limit = 3): Promise<TurnRecord[]> {
    const turnsRaw = await readOptionalFile(this.resolve(".hub/turns.jsonl"));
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
    const [rules, state, ideas, turns] = await Promise.all([
      this.readRules(),
      this.readState(),
      this.listIdeas(),
      this.readRecentTurns(3)
    ]);

    const sectionSpecs: Array<{
      kind: ContextBundleSource["kind"];
      label: string;
      path: string;
      text: string;
    }> = [];

    if (rules.trim()) {
      sectionSpecs.push({
        kind: "rules",
        label: "Shared Rules (AGENTS.md)",
        path: "AGENTS.md",
        text: `=== SHARED RULES (AGENTS.md) ===\n${rules.trim()}`
      });
    }
    if (state.trim()) {
      sectionSpecs.push({
        kind: "state",
        label: "Current State (STATE.md)",
        path: "STATE.md",
        text: `=== CURRENT STATE (STATE.md) ===\n${state.trim()}`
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
