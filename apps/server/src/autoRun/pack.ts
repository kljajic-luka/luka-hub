import fs from "node:fs";
import path from "node:path";
import { protectedReason } from "./guardrails.js";
import type { AutoRunPackInfo } from "./ledger.js";
import { clipWords, type PromptFinding } from "./prompt.js";

/**
 * The fixer pack (ADR 0032 slice 3, report R3): what a run is handed besides its finding, so
 * it does not have to explore the repo to start. Built before the agent starts, from the
 * worktree the agent will work in (a fresh checkout of `origin/main`), with no model call:
 *
 * - the files and exported symbols the finding's route and words point at, with line ranges;
 * - one neighbouring test, so the red test goes where the repo already tests that code;
 * - one or two decisions (ADRs) that apply.
 *
 * It is a deterministic guess, not a limit: the agent may read anything. The report asks for
 * the TypeScript compiler's route/export map; this one reads exports and registered API
 * routes with line patterns, because the hub runs from `dist` and should not load the
 * compiler for it. The output is the same kind of map (path, symbol, line range).
 *
 * Sizes are estimated at 4 characters per token (`CHARS_PER_TOKEN`), the usual rule of thumb
 * for English and code; agy reports real counts after the turn, so the estimate can be checked
 * against the first call's measured input.
 */

export const CHARS_PER_TOKEN = 4;
/** The report's start: at most 4k task-specific tokens (the finding block, this pack, the PR context). */
export const TASK_TOKEN_BUDGET = 4_000;
export const TASK_CHAR_BUDGET = TASK_TOKEN_BUDGET * CHARS_PER_TOKEN;

export const estimateTokens = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN);

const SOURCE_ROOTS = ["apps/web/src", "apps/server/src", "packages/core/src"] as const;
const TEST_ROOTS = ["apps/web/test", "apps/server/test", "packages/core/test"] as const;
const QA_ROOT = "apps/web/test/qa";
const MAX_FILE_BYTES = 1_000_000;
const MAX_FILES = 5;
const MAX_SYMBOLS = 3;
const RANGE = 110;

/** Maps known hub UI journeys to the main components that render them. */
const ROUTE_COMPONENTS: readonly { match: (route: string, keys: readonly string[]) => boolean; paths: readonly string[] }[] = [
  { match: (r, keys) => keys.includes("autoRuns") || r.includes("autoRuns="), paths: ["apps/web/src/components/AutoRunCard.tsx", "apps/web/src/utils/autoRun.ts", "apps/server/src/autoRun/glance.ts", "apps/server/src/autoRun/runner.ts"] },
  { match: (r, keys) => keys.includes("brief") || r.startsWith("/brief"), paths: ["apps/web/src/components/MorningBriefCard.tsx"] },
  { match: (r) => r === "/thread" || r.startsWith("/thread/"), paths: ["apps/web/src/components/MessageList.tsx", "apps/web/src/App.tsx", "apps/server/src/modules/runs/turnPrep.ts", "apps/server/src/modules/runs/chatStream.ts"] },
  { match: (r) => r === "/", paths: ["apps/web/src/components/CompanyHub.tsx", "apps/web/src/App.tsx"] }
];

interface SourceFile {
  path: string;
  lines: number;
  exports: { name: string; line: number }[];
  pathTokens: Set<string>;
  text: string;
}

interface TestFile {
  path: string;
  imports: Set<string>;
  tokens: Set<string>;
}

interface Adr {
  path: string;
  title: string;
  tokens: Set<string>;
  text: string;
}

interface ApiRoute {
  method: string;
  path: string;
  file: string;
  line: number;
}

interface Index {
  files: SourceFile[];
  tests: TestFile[];
  qaScripts: { path: string; tokens: Set<string>; text: string }[];
  adrs: Adr[];
  routes: ApiRoute[];
}

const STOP = new Set(
  "the and for with when what that this from have has had not but are was were you your can could would should does did into onto out over under about than then there their they them its got get way gets had been being only just also any all some more most very too one two off its isn dont doesnt cant wont luka hub note screen route width view theme dark light desktop phone friction console error click tap button thing things".split(" ")
);

/** High-frequency complaint filler words excluded from pack scoring (kept separate from `wordsOf`). */
const PACK_NOISE = new Set(
  "issue issues problem problems work works working great broken another still again instead always never please diagnose fix fixed change changes using trying clicking switching shows showing keeps keeping stays staying after longer blocked".split(" ")
);

const PACK_SYNONYMS: Record<string, readonly string[]> = {
  usage: ["quota"],
  quota: ["usage"]
};

function stemWord(w: string): string[] {
  const forms = [w];
  if (w.length > 5 && w.endsWith("ied")) forms.push(`${w.slice(0, -3)}y`);
  if (w.length > 5 && w.endsWith("ing")) {
    const stem = w.slice(0, -3);
    forms.push(stem, `${stem}e`);
  } else if (w.length > 4 && w.endsWith("ed")) {
    const stem = w.slice(0, -2);
    forms.push(stem, `${stem}e`);
  } else if (w.length > 5 && w.endsWith("es")) {
    forms.push(w.slice(0, -2));
  } else if (w.length > 4 && w.endsWith("s") && !w.endsWith("ss")) {
    forms.push(w.slice(0, -1));
  }
  return forms;
}

function expandSearchWords(rawWords: readonly string[]): string[] {
  const out: string[] = [];
  const kept: string[] = [];
  for (const w of rawWords) {
    if (PACK_NOISE.has(w)) continue;
    kept.push(w);
    for (const form of stemWord(w)) {
      out.push(form);
      for (const syn of PACK_SYNONYMS[form] ?? []) out.push(syn);
    }
  }
  for (let i = 0; i + 1 < kept.length; i += 1) {
    const joined = `${kept[i]}${kept[i + 1]}`;
    out.push(joined);
    if (joined.length > 5 && joined.endsWith("s")) out.push(joined.slice(0, -1));
  }
  return [...new Set(out)];
}

/** Lower-case words of an identifier or sentence: camelCase and punctuation split, short and common words dropped. */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/)) {
    const w = raw.toLowerCase();
    if (w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)) out.push(w);
  }
  return out;
}

function walk(root: string, rel: string, out: string[], extRe = /\.(?:ts|tsx)$/): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "dist") continue;
    const next = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(root, next, out, extRe);
    else if (extRe.test(e.name) && !e.name.endsWith(".d.ts")) out.push(next);
  }
}

const EXPORT_LINE = /^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|interface|type|enum)\s+([A-Za-z_$][\w$]*)/;
const ROUTE_LINE = /\b(?:app|api|router|routes)\s*\.\s*(get|post|put|patch|delete|all)\s*\(\s*(["'`])(\/[^"'`]*)\2/;

function readSafe(file: string): string | null {
  try {
    if (fs.statSync(file).size > MAX_FILE_BYTES) return null;
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function buildIndex(root: string): Index {
  const files: SourceFile[] = [];
  const routes: ApiRoute[] = [];
  for (const dir of SOURCE_ROOTS) {
    const found: string[] = [];
    walk(root, dir, found);
    for (const rel of found) {
      const text = readSafe(path.join(root, rel));
      if (text === null) continue;
      const lines = text.split("\n");
      const exports: SourceFile["exports"] = [];
      lines.forEach((l, i) => {
        const m = EXPORT_LINE.exec(l);
        if (m) exports.push({ name: m[1], line: i + 1 });
        const r = ROUTE_LINE.exec(l);
        if (r && rel.startsWith("apps/server/")) routes.push({ method: r[1].toUpperCase(), path: r[3], file: rel, line: i + 1 });
      });
      files.push({ path: rel, lines: lines.length, exports, pathTokens: new Set(wordsOf(rel.replace(/^(?:apps|packages)\/[^/]+\/src\//, ""))), text });
    }
  }
  const tests: TestFile[] = [];
  for (const dir of TEST_ROOTS) {
    const found: string[] = [];
    walk(root, dir, found);
    for (const rel of found) {
      const text = readSafe(path.join(root, rel));
      if (text === null) continue;
      const imports = new Set<string>();
      for (const m of text.matchAll(/from\s+["']([^"']+)["']/g)) imports.add(path.basename(m[1]).replace(/\.(?:js|ts|tsx)$/, ""));
      tests.push({ path: rel, imports, tokens: new Set(wordsOf(path.basename(rel))) });
    }
  }
  const qaScripts: Index["qaScripts"] = [];
  const foundQa: string[] = [];
  walk(root, QA_ROOT, foundQa, /\.(?:mjs|js)$/);
  for (const rel of foundQa.sort()) {
    const text = readSafe(path.join(root, rel));
    if (text === null) continue;
    qaScripts.push({ path: rel, tokens: new Set(wordsOf(`${path.basename(rel)} ${text.slice(0, 1_000)}`)), text });
  }
  const adrs: Adr[] = [];
  try {
    for (const name of fs.readdirSync(path.join(root, "docs", "adr")).sort()) {
      if (!name.endsWith(".md")) continue;
      const text = readSafe(path.join(root, "docs", "adr", name));
      if (text === null || /^- Status:.*superseded/im.test(text)) continue;
      const title = (/^#\s+(.+)$/m.exec(text)?.[1] ?? name).trim();
      adrs.push({ path: `docs/adr/${name}`, title, tokens: new Set(wordsOf(`${title} ${text.slice(0, 2_500)}`)), text: text.slice(0, 6_000) });
    }
  } catch {
    // No ADR folder in this checkout.
  }
  return { files, tests, qaScripts, adrs, routes };
}

const cache = new Map<string, Index>();

/** The index of one checkout, cached by commit (the same `origin/main` serves every run of a batch). */
function indexOf(root: string, sha?: string): Index {
  const key = sha ? `${root}@${sha}` : null;
  const hit = key ? cache.get(key) : undefined;
  if (hit) return hit;
  const built = buildIndex(root);
  if (key) {
    if (cache.size >= 4) cache.delete(cache.keys().next().value as string);
    cache.set(key, built);
  }
  return built;
}

interface RouteParts {
  path: string;
  segments: string[];
  keys: string[];
}

/** `/thread/3f9a1c2e?brief=2026-12-09` as its path (ids dropped), literal segments and query keys. */
export function routeParts(route: string | null): RouteParts {
  const raw = (route ?? "/").replace(/^https?:\/\/[^/]+/, "");
  const [pathname, query = ""] = raw.split("?", 2);
  const segments = pathname
    .split("/")
    .filter(Boolean)
    .filter((s) => !/^(?:\d+|[0-9a-f]{7,}|[0-9a-f-]{20,}|:[A-Za-z_]+)$/i.test(s));
  const keys = query
    .split("&")
    .map((kv) => kv.split("=")[0])
    .filter((k) => /^[A-Za-z][\w-]*$/.test(k));
  return { path: pathname || "/", segments, keys };
}

function routeMatches(registered: string, actual: string): boolean {
  const a = registered.split("/").filter(Boolean);
  const b = actual.split("/").filter(Boolean);
  if (a.length !== b.length) return false;
  return a.every((seg, i) => seg.startsWith(":") || seg === b[i]);
}

/** What the finding says, without the boilerplate lines the sources add. */
function findingText(f: PromptFinding): string {
  const own = f.observations.map((o) => o.replace(/^[^:]*\([^)]*\):\s*/, "")).map((o) => o.split("\n").filter((l) => !/^(?:Route|Width|Luka):/.test(l)).join(" ").replace(/^On screen:\s*/m, ""));
  return [f.title, f.invariantHint ?? "", ...own].join(" ");
}

interface Scored {
  file: SourceFile;
  score: number;
  why: string[];
  symbols: { name: string; line: number }[];
}

function score(index: Index, f: PromptFinding): { files: Scored[]; protectedFiles: Scored[]; routes: ApiRoute[] } {
  const parts = routeParts(f.route);
  const words = expandSearchWords(wordsOf(findingText(f)));
  const apiRoutes = parts.path.startsWith("/api/") ? index.routes.filter((r) => routeMatches(r.path, parts.path)) : [];
  const routeFiles = new Set<string>();
  const rawRoute = f.route ?? "/";
  for (const hint of ROUTE_COMPONENTS) {
    if (hint.match(rawRoute, parts.keys)) for (const p of hint.paths) routeFiles.add(p);
  }
  // Document frequency: words appearing in >25% of files have no signal for body matching.
  const totalFiles = Math.max(1, index.files.length);
  const bodyDf = new Map<string, number>();
  const lowerTexts = new Map<string, string>();
  for (const file of index.files) lowerTexts.set(file.path, file.text.toLowerCase());
  for (const w of words) {
    if (w.length < 5) continue;
    let df = 0;
    for (const file of index.files) {
      if ((lowerTexts.get(file.path) ?? "").includes(w)) df += 1;
    }
    bodyDf.set(w, df);
  }

  const out: Scored[] = [];
  const protectedOut: Scored[] = [];
  for (const file of index.files) {
    const isProtected = Boolean(protectedReason(file.path));
    let s = 0;
    let strongMatch = false;
    let rareBodyHits = 0;
    const why: string[] = [];
    const symbols = new Map<string, number>();
    const pathJoined = file.path.replace(/^(?:apps|packages)\/[^/]+\/src\//, "").replace(/[^a-z0-9]/gi, "").toLowerCase();
    const lowerText = lowerTexts.get(file.path) ?? "";

    if (apiRoutes.some((r) => r.file === file.path)) {
      s += 18;
      strongMatch = true;
      why.push("registers the route");
    }
    if (routeFiles.has(file.path)) {
      s += f.proofKind === "browser" ? 10 : 8;
      why.push(`renders ${rawRoute}`);
    }
    for (const key of parts.keys) {
      if (new RegExp(`["'\`]${key}["'\`]`).test(file.text)) {
        s += 4;
        strongMatch = true;
        why.push(`reads ?${key}`);
      }
    }
    for (const seg of parts.segments) {
      if (seg !== "api" && file.pathTokens.has(seg.toLowerCase())) {
        s += 3;
        strongMatch = true;
      }
    }
    for (const w of words) {
      if (file.pathTokens.has(w) || (w.length >= 6 && pathJoined.includes(w))) {
        s += 4;
        strongMatch = true;
      }
      let exportHit = false;
      for (const ex of file.exports) {
        if (wordsOf(ex.name).includes(w)) {
          if (!exportHit) {
            s += 3;
            exportHit = true;
          }
          strongMatch = true;
          symbols.set(ex.name, ex.line);
        }
      }
      if (w.length >= 5) {
        const df = bodyDf.get(w) ?? totalFiles;
        if (df / totalFiles <= 0.25 && lowerText.includes(w)) {
          s += df / totalFiles <= 0.08 ? 2 : 1;
          if (df / totalFiles <= 0.12) rareBodyHits += 1;
        }
      }
    }
    if (s >= 3 && (strongMatch || routeFiles.has(file.path) || rareBodyHits >= 2)) {
      const item: Scored = { file, score: s, why, symbols: [...symbols].map(([name, line]) => ({ name, line })) };
      if (isProtected) protectedOut.push(item);
      else out.push(item);
    }
  }
  const byScore = (a: Scored, b: Scored) => b.score - a.score || a.file.path.localeCompare(b.file.path);
  out.sort(byScore);
  protectedOut.sort(byScore);
  return { files: out.slice(0, MAX_FILES), protectedFiles: protectedOut.slice(0, 3), routes: apiRoutes };
}

function rangeOf(file: SourceFile, line: number): string {
  const next = file.exports.find((e) => e.line > line)?.line ?? file.lines + 1;
  return `${line}-${Math.min(next - 1, line + RANGE - 1, file.lines)}`;
}

const GENERIC_IMPORTS = new Set(["api", "types", "db", "server", "app"]);

function pickTest(index: Index, scored: Scored[], words: readonly string[]): TestFile | null {
  const wordSet = new Set(words);
  let best: { test: TestFile; score: number } | null = null;
  for (let i = 0; i < scored.length; i += 1) {
    const s = scored[i];
    const rankBonus = Math.max(0, MAX_FILES - i);
    const base = path.basename(s.file.path).replace(/\.(?:ts|tsx)$/, "");
    const baseWords = wordsOf(base);
    const generic = GENERIC_IMPORTS.has(base.toLowerCase());
    for (const t of index.tests) {
      let score = 0;
      if (t.imports.has(base)) score += generic ? 2 : 10 + rankBonus;
      for (const w of baseWords) if (t.tokens.has(w)) score += 3;
      for (const w of wordSet) if (t.tokens.has(w)) score += 4;
      if (score > 0 && (!best || score > best.score || (score === best.score && t.path < best.test.path))) {
        best = { test: t, score };
      }
    }
  }
  return best?.test ?? null;
}

function pickAdrs(index: Index, f: PromptFinding, scored: Scored[]): Adr[] {
  const words = [...new Set(wordsOf(findingText(f)).filter((w) => w.length >= 4))];
  const names = scored.map((s) => path.basename(s.file.path).replace(/\.(?:ts|tsx)$/, ""));
  const ranked = index.adrs
    .map((adr) => {
      let s = words.filter((w) => adr.tokens.has(w)).length;
      for (const n of names) if (adr.text.includes(n)) s += 3;
      return { adr, s };
    })
    .filter((x) => x.s >= 3)
    .sort((a, b) => b.s - a.s || b.adr.path.localeCompare(a.adr.path));
  return ranked.slice(0, 2).map((x) => x.adr);
}

export interface FixerPack {
  /** Markdown for the prompt's "Where to look" section. */
  text: string;
  info: Pick<AutoRunPackInfo, "files" | "test" | "decisions">;
}

/** Where a test for this area would go when no neighbouring test imports the file. */
function testFolderFor(file: string): string {
  if (file.startsWith("apps/web/")) return "apps/web/test/ (pure logic only: it has no DOM)";
  if (file.startsWith("packages/core/")) return "packages/core/test/";
  return "apps/server/test/";
}

function pickQaScript(index: Index, f: PromptFinding): string | null {
  if (index.qaScripts.length === 0) return null;
  const words = new Set([...wordsOf(findingText(f)), ...routeParts(f.route).segments, ...routeParts(f.route).keys.map((k) => k.toLowerCase())]);
  const rawRoute = f.route ?? "/";
  let best: { path: string; score: number } | null = null;
  for (const q of index.qaScripts) {
    let s = q.text.includes(rawRoute) ? 4 : 0;
    for (const w of words) if (q.tokens.has(w)) s += 2;
    if (!best || s > best.score || (s === best.score && q.path < best.path)) best = { path: q.path, score: s };
  }
  return best?.path ?? null;
}

export interface PackActiveLesson {
  versionLabel: string;
  trigger: string;
  rule: string;
  scope: string;
}

/**
 * The pack for one finding, from the checkout at `root`. Never throws: a checkout with no
 * sources (a test double, a bare clone) gets a pack that says nothing matched.
 */
export function buildFixerPack(o: {
  root: string;
  finding: PromptFinding;
  sha?: string;
  maxChars: number;
  activeLessons?: readonly PackActiveLesson[];
}): FixerPack {
  let index: Index;
  try {
    index = indexOf(o.root, o.sha);
  } catch {
    index = { files: [], tests: [], qaScripts: [], adrs: [], routes: [] };
  }
  const { files, protectedFiles, routes } = score(index, o.finding);
  const test = pickTest(index, files, expandSearchWords(wordsOf(findingText(o.finding))));
  const qaScript = o.finding.proofKind === "browser" ? pickQaScript(index, o.finding) : null;
  const adrs = pickAdrs(index, o.finding, files);
  const findingJourney = routeParts(o.finding.route).path;
  const lessons = (o.activeLessons ?? [])
    .filter((l) => l.scope === "global" || l.scope === findingJourney)
    .slice(0, 3);
  const head = `Built by the runner from \`origin/main\`${o.sha ? ` (${o.sha.slice(0, 7)})` : ""}. It is a starting guess, not a limit: read what you need, but range-read (\`sed -n 40,150p\`, \`grep -n\`), never a whole file.`;

  const build = (nFiles: number, nSymbols: number, withAdrs: boolean): string => {
    const lines = [head, ""];
    if (routes.length) {
      lines.push(`Handler for \`${routeParts(o.finding.route).path}\`: ${routes.slice(0, 2).map((r) => `\`${r.file}:${r.line}\` (${r.method} ${r.path})`).join(", ")}.`, "");
    }
    if (files.length === 0) {
      lines.push(`No file matched this finding's route or words. Start from \`${o.finding.route && o.finding.route.startsWith("/api/") ? "apps/server/src/app.ts" : "apps/web/src/App.tsx"}\` with \`grep -n\` on a word from the finding.`, "");
    } else {
      lines.push("Files, best first:");
      for (const s of files.slice(0, nFiles)) {
        const syms = (s.symbols.length ? s.symbols : s.file.exports.slice(0, 1)).slice(0, nSymbols);
        const where = syms.map((x) => `\`${x.name}\` (read ${rangeOf(s.file, x.line)})`).join(", ");
        lines.push(`- \`${s.file.path}\` (${s.file.lines} lines)${where ? `: ${where}` : ""}${s.why.length ? `; ${s.why.join(", ")}` : ""}`);
      }
      lines.push("");
    }
    if (protectedFiles.length > 0 && protectedFiles[0].score >= 6) {
      lines.push(
        `Protected areas matching this finding (read-only; auto-runs cannot edit these): ${protectedFiles.map((s) => `\`${s.file.path}\``).join(", ")}.`,
        ""
      );
    }
    if (o.finding.proofKind === "browser") {
      lines.push(
        qaScript
          ? `Browser proof: write a \`qa-script\` proof under \`apps/web/test/qa/\` (nearest script: \`${qaScript}\`). Range-read \`ops/qa/shots.mjs\` (\`sed -n 26,50p ops/qa/shots.mjs\`) or run \`node ops/qa/shots.mjs --help\`; never edit \`ops/qa/\`.`
          : `Browser proof: write a \`qa-script\` proof at \`apps/web/test/qa/<slug>.mjs\` (no QA script exists there yet; never edit \`ops/qa/\`). Range-read \`ops/qa/shots.mjs\` (\`sed -n 26,50p ops/qa/shots.mjs\`) or run \`node ops/qa/shots.mjs --help\`.`
      );
    } else {
      lines.push(
        test
          ? `Neighbouring test: \`${test.path}\`. Put your red test in it or next to it.`
          : `No test imports these files. Put your red test in ${testFolderFor(files[0]?.file.path ?? "apps/web/src")}.`
      );
    }
    if (withAdrs && adrs.length) {
      lines.push("", "Decisions that apply (read the table of decisions, not the whole ADR):");
      for (const a of adrs) lines.push(`- \`${a.path}\`: ${clipWords(a.title.replace(/^\d+\.\s*/, ""), 110)}`);
    }
    if (withAdrs && lessons.length) {
      lines.push("", "Owner-approved active lessons (capped at 3):");
      for (const l of lessons) lines.push(`- [${l.versionLabel}] ${clipWords(l.trigger, 80)}: ${clipWords(l.rule, 180)}`);
    }
    return lines.join("\n");
  };

  // Shrink until it fits what the finding block and the PR context left of the task budget.
  const attempts: [number, number, boolean][] = [
    [MAX_FILES, MAX_SYMBOLS, true],
    [MAX_FILES, 1, true],
    [3, 1, true],
    [3, 1, false],
    [1, 1, false]
  ];
  let text = build(...attempts[0]);
  for (const a of attempts) {
    text = build(...a);
    if (text.length <= o.maxChars) break;
  }
  if (text.length > o.maxChars) text = text.slice(0, Math.max(0, text.lastIndexOf("\n", o.maxChars)));
  return {
    text,
    info: { files: files.map((s) => s.file.path), ...(test ? { test: test.path } : {}), decisions: adrs.map((a) => a.path) }
  };
}
