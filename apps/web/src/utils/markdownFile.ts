/**
 * Pure helpers behind the in-thread Markdown file reader: which paths are Markdown,
 * the heading outline, one section's text, and reading stats.
 */

export interface MarkdownHeading {
  level: number;
  text: string;
  /** 1-based line of the heading in the file (matches remark's `position.start.line`). */
  line: number;
  /** GitHub-style anchor id, unique within the file. */
  slug: string;
}

const MD_EXT = /\.(md|markdown|mdx)$/i;

/** True for a path (optionally with a `#L12` or `:12` suffix) that names a Markdown file. */
export function isMarkdownPath(p: string | null | undefined): boolean {
  if (!p) return false;
  return MD_EXT.test(stripLineSuffix(p));
}

/** Client-side pre-check matching server protected paths (server 403 remains authoritative). */
export function isProtectedPathClient(relPath: string): boolean {
  const normalized = relPath.replace(/[İı]/g, "i");
  return /(^|\/)(\.env[^/]*|\.git|\.hub|private|\.ssh|\.aws|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials[^/]*|secrets?[^/]*|[^/]*\.(pem|key|p12|pfx))(\/|$)/iu.test(normalized);
}

export function stripLineSuffix(p: string): string {
  return p.replace(/#.*$/, "").replace(/:\d+(?:-\d+)?$/, "");
}

/**
 * Text in inline code that reads as a Markdown file path, such as `docs/ideas/x.md`,
 * `./README.md` or `/Users/me/repo/STATE.md:12`. No spaces, no URL schemes.
 */
export function looksLikeMarkdownFilePath(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 400 || /\s/.test(t) || /^[a-z][\w+.-]*:\/\//i.test(t)) return false;
  return /^[\w./~@-][\w./~@+-]*\.(md|markdown|mdx)(?:#L\d+(?:-L\d+)?|:\d+(?:-\d+)?)?$/i.test(t);
}

/** A relative link target inside Markdown (`../adr/0001.md`) that points at a Markdown file. */
export function isRelativeMarkdownHref(href: string | undefined): boolean {
  if (!href || href.startsWith("#") || href.startsWith("/")) return false;
  if (/^[a-z][\w+.-]*:/i.test(href)) return false;
  return isMarkdownPath(href);
}

/** Joins `target` onto the directory of `fromFile` and normalises `.` and `..`. */
export function resolveRelativePath(fromFile: string, target: string): string {
  const clean = stripLineSuffix(target);
  const baseParts = fromFile.split("/").slice(0, -1);
  const parts = clean.startsWith("/") ? [] : baseParts;
  for (const seg of clean.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

export function slugifyHeading(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[`*_~[\]()<>!]/g, "")
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .trim()
      .replace(/\s+/g, "-") || "section"
  );
}

/** Strips inline Markdown so an outline shows `Done when`, not `**Done** when`. */
function plainHeadingText(raw: string): string {
  return raw
    .replace(/\s+#+\s*$/, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .trim();
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** ATX headings outside fenced code, in file order, with unique slugs. */
export function extractOutline(source: string): MarkdownHeading[] {
  const lines = source.split(/\r?\n/);
  const out: MarkdownHeading[] = [];
  const seen = new Map<string, number>();
  let fence: string | null = null;
  lines.forEach((line, idx) => {
    const f = FENCE.exec(line);
    if (f) {
      const marker = f[1]!;
      if (fence === null) fence = marker[0]!.repeat(marker.length);
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      return;
    }
    if (fence !== null) return;
    const m = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!m) return;
    const text = plainHeadingText(m[2]!);
    if (!text) return;
    const base = slugifyHeading(text);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ level: m[1]!.length, text, line: idx + 1, slug: n === 0 ? base : `${base}-${n}` });
  });
  return out;
}

/**
 * The Markdown of one section: its heading line through the line before the next
 * heading of the same or a higher level (so a `##` section keeps its `###` children).
 */
export function sliceSection(source: string, headingLine: number, outline = extractOutline(source)): string {
  const idx = outline.findIndex((h) => h.line === headingLine);
  if (idx < 0) return "";
  const level = outline[idx]!.level;
  const next = outline.slice(idx + 1).find((h) => h.level <= level);
  const lines = source.split(/\r?\n/);
  return lines
    .slice(headingLine - 1, next ? next.line - 1 : lines.length)
    .join("\n")
    .trimEnd();
}

export function readingStats(source: string): { words: number; minutes: number } {
  const words = source
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { words, minutes: Math.max(1, Math.round(words / 230)) };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Text handed to an agent from the reader: a one-line source note (so the agent can open
 * the file itself) followed by the Markdown, unchanged.
 */
export function composeFromFile(relPath: string, text: string, heading?: string): string {
  const source = heading ? `From \`${relPath}\`, section "${heading}":` : `From \`${relPath}\`:`;
  return `${source}\n\n${text.trim()}`;
}

/** A short thread title for a section or a whole file. */
export function threadTitleFor(relPath: string, heading?: string): string {
  const base = heading?.trim() || (relPath.split("/").pop() ?? relPath).replace(/\.(md|markdown|mdx)$/i, "");
  return base.length > 60 ? `${base.slice(0, 57).trimEnd()}…` : base;
}
