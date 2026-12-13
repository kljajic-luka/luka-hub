/**
 * What Tidy up v3 (ADR 0061) kept from the first Tidy up (ADR 0038, ADR 0047): the checks the
 * guard runs on the cleaned text (a lost number, code span or link; a file nobody named) and
 * the repo's file list they need. The intent card, the rewrite prompt, the repair call and the
 * blocking questions are gone: the model now only cleans Luka's words (`tidy/`), and the frame
 * lines live in `@luka-ai-hub/core` (`tidyFrame.ts`), where the web app reads them too.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { AgentResponse } from "@luka-ai-hub/core";

export { AMBITION_LINES, STANCE_LINES, TIDY_AMBITIONS, TIDY_MODES, type TidyAmbition, type TidyMode } from "@luka-ai-hub/core";

const execFileAsync = promisify(execFile);

/** Longest prompt we tidy (a 30-minute voice note is about 25k characters). */
export const MAX_PROMPT_TIDY_CHARS = 60_000;

export async function listRepoFiles(cwd: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync("git", ["ls-files"], { cwd, maxBuffer: 16 * 1024 * 1024, timeout: 5_000 });
    return stdout.split("\n").filter(Boolean).slice(0, 20_000);
  } catch {
    return [];
  }
}

const FILE_EXT = "ts|tsx|js|jsx|mjs|cjs|json|md|mdx|css|scss|html|sql|sqlite|swift|py|sh|ya?ml|toml|txt|env|lock|plist";
const PATH_RE = new RegExp(
  String.raw`(?<![\w@/.:-])(?:\.{0,2}/)?(?:[\w-]+(?:\.[\w-]+)*/)+[\w.-]*[\w-]|(?<![\w@/.:-])[\w-]+(?:\.[\w-]+)*\.(?:${FILE_EXT})\b`,
  "gi"
);

/** Path-like and file-name-like tokens in a text, without URLs. */
export function extractPaths(text: string): string[] {
  const withoutUrls = text.replace(/\b[a-z]+:\/\/\S+/gi, " ");
  const found = new Set<string>();
  for (const m of withoutUrls.match(PATH_RE) ?? []) {
    const token = m.replace(/[.,;:)]+$/, "");
    // `and/or`, `1/2`, `type/slug` are not files: a path needs a dot or two slashes.
    if (!token.includes(".") && (token.match(/\//g) ?? []).length < 2) continue;
    if (/^\d+([./]\d+)*$/.test(token)) continue;
    found.add(token);
  }
  return [...found];
}

/** Numbers, code spans and links from the request that must survive the rewrite. */
export function mustKeepTokens(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.match(/`[^`\n]{1,80}`/g) ?? []) out.add(m.slice(1, -1).trim());
  for (const m of text.match(/\bhttps?:\/\/[^\s)>\]]+/gi) ?? []) out.add(m.replace(/[.,;:]+$/, ""));
  for (const m of text.replace(/\bhttps?:\/\/\S+/gi, " ").match(/(?<![\w.])\d+(?:[.,:]\d+)*%?(?![\w])/g) ?? []) {
    // List markers ("1." at a line start) and lone single digits carry little.
    if (/^\d$/.test(m)) continue;
    out.add(m);
  }
  return [...out].filter(Boolean);
}

export interface TidyCheck {
  invented: string[];
  dropped: string[];
  /** Files Luka's own text names that the project doesn't have (kept as written, but flagged). */
  unknownInRequest: string[];
}

/**
 * The checks a person would make first: does the cleaned text name a file that is neither in
 * the request nor in the project, and did a number, code span or link go missing?
 */
export function checkTidyResult(opts: {
  original: string;
  output: string;
  repoFiles: string[];
  contextBlock?: string;
  /** The repo on disk, so ignored files that exist (`.hub/hub.sqlite`) count as real. */
  repoRoot?: string;
}): TidyCheck {
  const source = [opts.original, opts.contextBlock ?? ""].join("\n").toLowerCase();
  const fileSet = new Set(opts.repoFiles.map((f) => f.toLowerCase()));
  const baseSet = new Set(opts.repoFiles.map((f) => (f.split("/").pop() ?? f).toLowerCase()));
  const dirSet = new Set<string>();
  for (const f of fileSet) {
    const parts = f.split("/");
    for (let i = 1; i < parts.length; i++) dirSet.add(parts.slice(0, i).join("/"));
  }
  const inProject = (p: string) => {
    const trimmed = p.toLowerCase().replace(/^\.\//, "").replace(/\/$/, "");
    if (fileSet.has(trimmed) || dirSet.has(trimmed) || baseSet.has(trimmed)) return true;
    for (const f of fileSet) if (f.endsWith(`/${trimmed}`)) return true;
    return Boolean(opts.repoRoot && existsSync(path.join(opts.repoRoot, p.replace(/^\.\//, ""))));
  };
  // A template ("YYYY-MM-DD-slug.md", "<id>.md") names no real file.
  const isTemplate = (p: string) => /YYYY|<|>|\*|\{/.test(p);
  const invented = extractPaths(opts.output).filter((p) => {
    const lower = p.toLowerCase().replace(/^\.\//, "");
    if (source.includes(lower)) return false;
    return !inProject(p);
  });
  // Absolute and home paths point outside the repo, so the file list can't judge them.
  const unknownInRequest =
    fileSet.size === 0 ? [] : extractPaths(opts.original).filter(
          // Only real paths: a bare name ("PROFILE.md") may live in another repo, or be the end
          // of a path with spaces in it.
          (p) => p.includes("/") && !/^(\/|~)/.test(p) && !isTemplate(p) && !inProject(p)
        );
  const out = opts.output.toLowerCase();
  const normalize = (s: string) => s.toLowerCase().replace(/,/g, "");
  const outNumbers = normalize(opts.output);
  const dropped = mustKeepTokens(opts.original).filter((t) => {
    const lower = t.toLowerCase();
    if (out.includes(lower)) return false;
    // "1,500" may come back as "1500" (or the reverse).
    if (/^[\d.,:%]+$/.test(t) && outNumbers.includes(normalize(t))) return false;
    return true;
  });
  return { invented, dropped, unknownInRequest };
}
export interface TidyRunnerReply {
  text: string;
  error?: string;
  /** The engine's whole reply, kept so the call's tokens are recorded. */
  response?: AgentResponse;
}
