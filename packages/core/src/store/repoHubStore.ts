import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  AdrInput,
  AdrResult,
  IdeaEntry,
  IdeaInput,
  SessionSummary,
  TurnRecord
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

export class RepoHubStore implements ContextStore {
  readonly hubDir: string;

  constructor(hubDir: string = process.env.HUB_DIR || process.cwd()) {
    this.hubDir = path.resolve(hubDir);
  }

  resolve(relativePath: string): string {
    return resolveSafePath(this.hubDir, relativePath);
  }

  async readRules(): Promise<string> {
    return readOptionalFile(this.resolve("AGENTS.md"));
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
    const ideasDir = this.resolve("docs/ideas");
    await fs.mkdir(ideasDir, { recursive: true });

    let filename = `${dateStr}-${baseSlug}.md`;
    let suffix = 2;
    while (await exists(this.resolve(`docs/ideas/${filename}`))) {
      filename = `${dateStr}-${baseSlug}-${suffix}.md`;
      suffix += 1;
    }

    const relPath = `docs/ideas/${filename}`;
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
    const ideasDir = this.resolve("docs/ideas");
    let entries: string[] = [];
    try {
      entries = await fs.readdir(ideasDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw err;
    }

    const mdFiles = entries.filter((f) => f.endsWith(".md")).sort().reverse();
    const results: IdeaEntry[] = [];
    for (const filename of mdFiles) {
      const relPath = `docs/ideas/${filename}`;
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
    const adrDir = this.resolve("docs/adr");
    await fs.mkdir(adrDir, { recursive: true });
    const entries = await fs.readdir(adrDir);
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
    const relPath = `docs/adr/${filename}`;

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

  async recordTurn(turn: TurnRecord): Promise<void> {
    const turnsPath = this.resolve(".hub/turns.jsonl");
    await fs.mkdir(path.dirname(turnsPath), { recursive: true });
    await fs.appendFile(turnsPath, `${JSON.stringify(turn)}\n`, "utf8");
  }

  async buildContextBundle(maxChars = 8000): Promise<string> {
    const [rules, state, ideas, turnsRaw] = await Promise.all([
      this.readRules(),
      this.readState(),
      this.listIdeas(),
      readOptionalFile(this.resolve(".hub/turns.jsonl"))
    ]);

    const parts: string[] = [];
    if (rules.trim()) {
      parts.push(`=== SHARED RULES (AGENTS.md) ===\n${rules.trim()}`);
    }
    if (state.trim()) {
      parts.push(`=== CURRENT STATE (STATE.md) ===\n${state.trim()}`);
    }
    if (ideas.length > 0) {
      const recentIdeas = ideas
        .slice(0, 3)
        .map((i) => `- [${i.date}] (${i.agent}) ${i.title}`)
        .join("\n");
      parts.push(`=== RECENT IDEAS ===\n${recentIdeas}`);
    }
    if (turnsRaw.trim()) {
      const lines = turnsRaw.trim().split("\n").slice(-3);
      const recentTurns = lines
        .map((line) => {
          try {
            const parsed = JSON.parse(line) as TurnRecord;
            return `- [${parsed.agent}] ${parsed.output.slice(0, 300)}`;
          } catch {
            return "";
          }
        })
        .filter(Boolean)
        .join("\n");
      if (recentTurns) {
        parts.push(`=== RECENT TURNS ===\n${recentTurns}`);
      }
    }

    const bundle = parts.join("\n\n");
    if (bundle.length <= maxChars) return bundle;
    const suffix = "\n...[truncated]";
    return bundle.slice(0, Math.max(0, maxChars - suffix.length)) + suffix;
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
