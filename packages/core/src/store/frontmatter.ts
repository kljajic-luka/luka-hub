import type { DecisionRecord, DecisionStatus, LessonRecord } from "../types.js";

/**
 * Formats a scalar string or null for YAML frontmatter.
 * Quotes strings containing special YAML characters, leading/trailing spaces, or newlines.
 */
function formatScalar(value: string | null | undefined): string {
  if (value === null || value === undefined) return "null";
  const str = String(value);
  if (str === "") return '""';
  if (
    /[\n\r:#"'{}[\],&*!?|>%@`]/.test(str) ||
    str !== str.trim() ||
    str === "null" ||
    str === "true" ||
    str === "false"
  ) {
    return JSON.stringify(str);
  }
  return str;
}

function parseScalar(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "null" || trimmed === "~") return null;
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return typeof parsed === "string" ? parsed : trimmed.slice(1, -1);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

export interface ParsedFrontmatter {
  meta: Record<string, string | null>;
  body: string;
}

/**
 * Parses leading `--- ... ---` YAML frontmatter with flat `key: value` pairs.
 */
export function parseFrontmatter(markdown: string): ParsedFrontmatter {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: markdown };
  }
  const [, rawMeta, body] = match;
  const meta: Record<string, string | null> = {};
  for (const line of rawMeta.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1);
    meta[key] = parseScalar(val);
  }
  return { meta, body };
}

function parseMarkdownSections(body: string): {
  heading: string | null;
  sections: Record<string, string>;
} {
  let heading: string | null = null;
  const sectionsRaw: Record<string, string[]> = {};
  let current: string | null = null;

  for (const line of body.split(/\r?\n/)) {
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && heading === null && current === null) {
      heading = h1[1].trim();
      continue;
    }
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      current = h2[1].trim().toLowerCase();
      sectionsRaw[current] ??= [];
      continue;
    }
    if (current) {
      sectionsRaw[current].push(line);
    }
  }

  const sections: Record<string, string> = {};
  for (const [k, lines] of Object.entries(sectionsRaw)) {
    sections[k] = lines.join("\n").trim();
  }
  return { heading, sections };
}

export function serializeDecisionRecord(record: Omit<DecisionRecord, "filename" | "path">): string {
  const lines = [
    "---",
    `id: ${formatScalar(record.id)}`,
    `topic: ${formatScalar(record.topic)}`,
    `topic_slug: ${formatScalar(record.topicSlug)}`,
    `date: ${formatScalar(record.date)}`,
    `status: ${formatScalar(record.status)}`,
    `supersedes: ${formatScalar(record.supersedes)}`,
    `superseded_by: ${formatScalar(record.supersededBy)}`,
    `change_summary: ${formatScalar(record.changeSummary)}`,
    `source: ${formatScalar(record.source)}`,
    "---",
    "",
    `# Decision: ${record.topic}`,
    "",
    "## Decision",
    record.decision.trim(),
    "",
    "## Why",
    record.why.trim()
  ];

  if (record.changeSummary?.trim()) {
    lines.push("", "## What Changed", record.changeSummary.trim());
  }

  lines.push("");
  return lines.join("\n");
}

export function parseDecisionMarkdown(
  markdown: string,
  metaInput: { filename: string; path: string; slugify: (s: string) => string }
): DecisionRecord {
  const { meta, body } = parseFrontmatter(markdown);
  const { heading, sections } = parseMarkdownSections(body);

  const id = meta.id || metaInput.filename.replace(/\.md$/, "");
  const topic =
    meta.topic ||
    (heading ? heading.replace(/^Decision:\s*/i, "").trim() : "") ||
    id;
  const topicSlug = meta.topic_slug || metaInput.slugify(topic);
  const status: DecisionStatus =
    meta.status === "superseded" ? "superseded" : "current";
  const date = meta.date || id.slice(0, 10);

  return {
    id,
    topic,
    topicSlug,
    decision: sections.decision || body.trim(),
    why: sections.why || "",
    date,
    status,
    supersedes: meta.supersedes ?? null,
    supersededBy: meta.superseded_by ?? null,
    changeSummary: meta.change_summary ?? (sections["what changed"] || null),
    source: meta.source ?? null,
    filename: metaInput.filename,
    path: metaInput.path
  };
}

export function serializeLessonRecord(record: Omit<LessonRecord, "filename" | "path">): string {
  const lines = [
    "---",
    `id: ${formatScalar(record.id)}`,
    `title: ${formatScalar(record.title)}`,
    `date: ${formatScalar(record.date)}`,
    `source: ${formatScalar(record.source)}`,
    "---",
    "",
    `# Lesson: ${record.title}`,
    "",
    "## Lesson",
    record.lesson.trim()
  ];

  if (record.context?.trim()) {
    lines.push("", "## Context", record.context.trim());
  }

  lines.push("");
  return lines.join("\n");
}

export function parseLessonMarkdown(
  markdown: string,
  metaInput: { filename: string; path: string }
): LessonRecord {
  const { meta, body } = parseFrontmatter(markdown);
  const { heading, sections } = parseMarkdownSections(body);

  const id = meta.id || metaInput.filename.replace(/\.md$/, "");
  const title =
    meta.title ||
    (heading ? heading.replace(/^Lesson:\s*/i, "").trim() : "") ||
    id;
  const date = meta.date || id.slice(0, 10);

  return {
    id,
    title,
    lesson: sections.lesson || body.trim(),
    context: sections.context || null,
    date,
    source: meta.source ?? null,
    filename: metaInput.filename,
    path: metaInput.path
  };
}
