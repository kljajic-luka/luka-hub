import fs from "node:fs/promises";
import path from "node:path";
import { parseFrontmatter } from "../store/frontmatter.js";
import { sanitizeMemoryText, type SanitizeFinding } from "./sanitize.js";

/**
 * Reading the second brain in `~/luka-brain` (ADR 0042 decisions 5 and 12, ledger P02).
 *
 * `core.md` is Tier 1: always sent, never truncated, and held under a hard cap. A file over
 * the cap is refused whole (with an alarm) rather than clipped, because a clipped core would
 * silently drop the last Taste Triplets or No-Gos. `topics/*.md` are Tier 2, read on demand.
 * `private/` and anything marked `sensitivity: local_only` never leave the Mac.
 */

/** ADR 0042 decision 5: 1,400 tokens at the repo's 4 chars/token estimate, 5,600 chars, 90 lines. */
export const CORE_MAX_TOKENS = 1400;
export const CORE_MAX_CHARS = 5600;
export const CORE_MAX_LINES = 90;

export const BRAIN_PRIVATE_DIR = "private";
export const BRAIN_TOPICS_DIR = "topics";
export const BRAIN_GENERATED_DIR = "generated";

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface BrainIssue {
  id: string;
  level: "warn" | "error";
  title: string;
  line: string;
}

export interface CoreCapCheck {
  chars: number;
  lines: number;
  tokens: number;
  overCap: boolean;
}

export function checkCoreCap(text: string): CoreCapCheck {
  const trimmed = text.trim();
  const chars = trimmed.length;
  const lines = trimmed ? trimmed.split(/\r?\n/).length : 0;
  const tokens = estimateTokens(trimmed);
  return {
    chars,
    lines,
    tokens,
    overCap: chars > CORE_MAX_CHARS || lines > CORE_MAX_LINES || tokens > CORE_MAX_TOKENS
  };
}

export interface LoadedCore {
  /** Sanitised `core.md`, or "" when it is missing or refused. */
  text: string;
  cap: CoreCapCheck;
  issues: BrainIssue[];
}

function findingLine(findings: SanitizeFinding[]): string {
  return findings.join(", ");
}

/**
 * Checks one brain text: sanitises it and reports a hard reject. Shared by the loader and the
 * compiler so both refuse exactly the same files.
 */
export function vetBrainText(relPath: string, raw: string): { text: string; issue?: BrainIssue } {
  const result = sanitizeMemoryText(raw);
  if (result.hardReject) {
    return {
      text: "",
      issue: {
        id: `brain-reject:${relPath}`,
        level: "error",
        title: `${relPath} was refused`,
        line: `It holds hidden characters (${findingLine(result.findings)}) that can carry instructions no one can see. Open it, remove them and save again.`
      }
    };
  }
  return { text: result.text };
}

/** Reads and checks `core.md`. Missing is not an error: the brain may not be seeded yet. */
export async function loadBrainCore(brainDir: string): Promise<LoadedCore> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(brainDir, "core.md"), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { text: "", cap: checkCoreCap(""), issues: [] };
    }
    throw err;
  }
  const vetted = vetBrainText("core.md", raw);
  if (vetted.issue) return { text: "", cap: checkCoreCap(raw), issues: [vetted.issue] };
  const cap = checkCoreCap(vetted.text);
  if (cap.overCap) {
    return {
      text: "",
      cap,
      issues: [
        {
          id: "brain-core-over-cap",
          level: "error",
          title: "core.md is over its cap and was not sent",
          line: `It has ${cap.chars} chars, ${cap.lines} lines (~${cap.tokens} tokens); the cap is ${CORE_MAX_CHARS} chars, ${CORE_MAX_LINES} lines, ${CORE_MAX_TOKENS} tokens. Move detail into topics/ and keep core.md short.`
        }
      ]
    };
  }
  return { text: vetted.text.trim(), cap, issues: [] };
}

/** True for any path inside the brain that must never reach a cloud engine. */
export function isPrivateBrainPath(relPath: string): boolean {
  const norm = relPath.split(path.sep).join("/").replace(/^\.\//, "");
  return norm === BRAIN_PRIVATE_DIR || norm.startsWith(`${BRAIN_PRIVATE_DIR}/`) || norm.includes(`/${BRAIN_PRIVATE_DIR}/`);
}

export interface BrainTopic {
  /** File name without `.md`, e.g. `product-taste`. */
  slug: string;
  relPath: string;
  title: string;
  /** One line for the index and the skill description. */
  description: string;
  tags: string[];
  /** Sanitised body without frontmatter. */
  body: string;
  meta: Record<string, string | null>;
}

function firstHeading(body: string): string | undefined {
  return body.match(/^#\s+(.+)$/m)?.[1]?.trim();
}

function firstSentence(body: string): string {
  const line = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#") && !l.startsWith("---") && !l.startsWith("<!--"));
  return (line ?? "").replace(/^[-*]\s+/, "").slice(0, 200);
}

/**
 * Lists the cloud-safe topics. `private/` is never read here, and a topic marked
 * `sensitivity: local_only` is skipped too, so nothing private can reach an engine by way
 * of a topic file.
 */
export async function listCloudSafeTopics(brainDir: string): Promise<{ topics: BrainTopic[]; issues: BrainIssue[] }> {
  const dir = path.join(brainDir, BRAIN_TOPICS_DIR);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { topics: [], issues: [] };
    throw err;
  }
  const topics: BrainTopic[] = [];
  const issues: BrainIssue[] = [];
  for (const filename of entries.filter((f) => f.endsWith(".md")).sort()) {
    const relPath = `${BRAIN_TOPICS_DIR}/${filename}`;
    const raw = await fs.readFile(path.join(dir, filename), "utf8");
    const vetted = vetBrainText(relPath, raw);
    if (vetted.issue) {
      issues.push(vetted.issue);
      continue;
    }
    const { meta, body } = parseFrontmatter(vetted.text);
    if ((meta.sensitivity ?? "").toLowerCase() === "local_only") continue;
    const slug = filename.replace(/\.md$/, "");
    topics.push({
      slug,
      relPath,
      title: meta.title ?? firstHeading(body) ?? slug,
      description: meta.description ?? firstSentence(body),
      tags: (meta.tags ?? "")
        .replace(/^\[|\]$/g, "")
        .split(",")
        .map((t) => t.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean),
      body: body.trim(),
      meta
    });
  }
  return { topics, issues };
}
