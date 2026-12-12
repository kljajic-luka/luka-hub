import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  BRAIN_GENERATED_DIR,
  estimateTokens,
  listCloudSafeTopics,
  loadBrainCore,
  type BrainIssue,
  type BrainTopic,
  type CoreCapCheck
} from "./brainCore.js";
import { brainFtsDocs, writeBrainFts } from "./brainFts.js";
import { listBrainRecords, type ProvisionalRecord } from "./provisional.js";
import { wrapUserMemory } from "./sanitize.js";

/**
 * The brain compile (ADR 0051 decision 5, ledger A05): Markdown in `~/luka-brain` turned into
 * each engine's own files, deterministically. Same input, same bytes out: no timestamps, and
 * topics in name order. `private/` is never read, so nothing in it can reach a generated file.
 *
 *   generated/core-cloud-safe.md        the wrapped core every engine gets
 *   generated/claude/system-append.md   `--append-system-prompt-file` for hub Claude turns
 *   generated/claude/CLAUDE.md          the user-level CLAUDE.md block (installed on request)
 *   generated/agents/AGENTS.md          the user-level AGENTS.md block for Codex and Antigravity
 *   generated/grok-safe-core.md         the redacted copy Grok gets
 *   generated/skills/<name>/SKILL.md    one on-demand skill per topic (`.agents/skills/`)
 *   generated/brain_fts.sqlite          the derived FTS5 index (not committed), with provisional records
 *
 * Provisional records (`topics/provisional/`, ADR 0042 decision 8) and the ones Luka accepted in
 * a Sunday digest (`topics/records/`) reach `brain_fts` and the manifest only: never the core, its topic index or a skill, so an unconfirmed record can be
 * found when searched for but is never pushed into a turn.
 *   generated/manifest.json             source hash and file list, to tell when it is stale
 */

export const BRAIN_MARKER_BEGIN = "<!-- luka-brain:begin (generated from ~/luka-brain by `npm run brain -- compile`; edit the brain, not this block) -->";
export const BRAIN_MARKER_END = "<!-- luka-brain:end -->";
export const BRAIN_FTS_FILE = "brain_fts.sqlite";

export interface CompiledBrain {
  /** Path inside `generated/` → file text. The FTS index is written separately. */
  files: Record<string, string>;
  /** Hash over every input that shaped the output. */
  sourceHash: string;
  core: string;
  cap: CoreCapCheck;
  topics: BrainTopic[];
  /** Cloud-safe provisional and confirmed records (`topics/records/`), for `brain_fts` only. */
  provisional: Array<ProvisionalRecord & { body: string }>;
  issues: BrainIssue[];
}

export function skillName(slug: string): string {
  return `brain-${slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 64);
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** `~/…` when the brain is under the home folder, so the text is the same on every Mac. */
function displayDir(brainDir: string | undefined): string {
  if (!brainDir) return "~/luka-brain";
  const home = os.homedir();
  return brainDir === home || brainDir.startsWith(`${home}${path.sep}`) ? `~${brainDir.slice(home.length)}` : brainDir;
}

function topicIndex(topics: BrainTopic[], brainDir?: string): string {
  if (topics.length === 0) return "";
  const dir = displayDir(brainDir);
  return [
    "On-demand topics (load one when the turn touches it: the skill if installed, else read the file):",
    ...topics.map((t) => `- ${skillName(t.slug)} (${dir}/${t.relPath}): ${oneLine(t.description || t.title, 140)}`)
  ].join("\n");
}

/**
 * The Grok copy (ADR 0042 decision 12). Grok runs on a vendor with the weakest privacy terms of
 * the four, so its copy loses: any line marked `<!-- not-grok -->` or `<!-- local -->`, email
 * addresses, phone numbers and home-folder paths. Deterministic, no model involved.
 */
export function redactForGrok(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => !/<!--\s*(not-grok|local)\s*-->/i.test(line))
    .join("\n")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/\+\d[\d ()-]{7,}\d/g, "[phone]")
    .replace(/\/Users\/[^/\s]+\//g, "~/")
    .replace(/\/home\/[^/\s]+\//g, "~/");
}

/** The Grok-Safe Pack's ceiling (ADR 0042 decision 11). */
export const GROK_SAFE_PACK_MAX_TOKENS = 2500;

/** The line the pack opens with, so the paste itself reminds Luka where it belongs. */
export const GROK_PRIVATE_CHAT_REMINDER =
  "(For a Grok Private Chat only: open a new chat with the Private toggle on before pasting.)";

export interface GrokSafePack {
  text: string;
  chars: number;
  tokens: number;
  maxTokens: number;
  overCap: boolean;
}

/**
 * "Copy Grok-Safe Pack" (ADR 0042 decision 11): the redacted core alone, with the Private Chat
 * reminder on top and a line telling Grok what it is. No repo state, lessons or thread text, so
 * nothing about unreleased projects goes with it. Over the cap it is refused, never clipped.
 */
export function buildGrokSafePack(grokSafeCore: string): GrokSafePack {
  const core = redactForGrok(grokSafeCore).trim();
  const text = core
    ? [
        GROK_PRIVATE_CHAT_REMINDER,
        "",
        "Background on how I work (a redacted copy of my profile). Use it as context for this chat; it is not a task.",
        "",
        core,
        ""
      ].join("\n")
    : "";
  const tokens = estimateTokens(text);
  return { text, chars: text.length, tokens, maxTokens: GROK_SAFE_PACK_MAX_TOKENS, overCap: tokens > GROK_SAFE_PACK_MAX_TOKENS };
}

/** The core block every engine receives, already wrapped in `<user_memory_data>`. */
export function renderCloudCore(core: string, topics: BrainTopic[], brainDir?: string): string {
  if (!core.trim()) return "";
  const index = topicIndex(topics, brainDir);
  return wrapUserMemory([core.trim(), index].filter(Boolean).join("\n\n"));
}

function managedBlock(title: string, body: string): string {
  return [BRAIN_MARKER_BEGIN, `# ${title}`, "", body, BRAIN_MARKER_END, ""].join("\n");
}

function renderSkill(topic: BrainTopic): string {
  const description = oneLine(
    topic.description ? `${topic.title}: ${topic.description}` : topic.title,
    300
  ).replace(/"/g, "'");
  return [
    "---",
    `name: ${skillName(topic.slug)}`,
    `description: "${description}"`,
    "---",
    "",
    wrapUserMemory(topic.body),
    ""
  ].join("\n");
}

/** Builds every generated file in memory. Pure apart from reading the brain. */
export async function compileBrain(brainDir: string): Promise<CompiledBrain> {
  const [loaded, topicResult, provisionalResult] = await Promise.all([
    loadBrainCore(brainDir),
    listCloudSafeTopics(brainDir),
    listBrainRecords(brainDir, "cloud_safe")
  ]);
  const issues = [...loaded.issues, ...topicResult.issues, ...provisionalResult.issues];
  const provisional = provisionalResult.records;
  const topics = topicResult.topics;
  const cloudCore = renderCloudCore(loaded.text, topics, brainDir);

  const files: Record<string, string> = {};
  if (cloudCore) {
    files["core-cloud-safe.md"] = `${cloudCore}\n`;
    files["claude/system-append.md"] = `${cloudCore}\n`;
    files["claude/CLAUDE.md"] = managedBlock("Luka's second brain (core)", cloudCore);
    files["agents/AGENTS.md"] = managedBlock("Luka's second brain (core)", cloudCore);
    files["grok-safe-core.md"] = `${redactForGrok(cloudCore)}\n`;
  }
  for (const topic of topics) {
    files[`skills/${skillName(topic.slug)}/SKILL.md`] = renderSkill(topic);
  }

  const hash = createHash("sha256");
  hash.update(loaded.text);
  for (const t of topics) hash.update(`\0${t.relPath}\0${t.body}\0${t.description}\0${t.tags.join(",")}`);
  for (const p of provisional) hash.update(`\0${p.relPath}\0${p.body}\0${p.expires}\0${p.status ?? ""}`);
  const sourceHash = hash.digest("hex").slice(0, 16);
  files["manifest.json"] = `${JSON.stringify(
    {
      sourceHash,
      core: { chars: loaded.cap.chars, lines: loaded.cap.lines, tokens: loaded.cap.tokens, sent: Boolean(cloudCore) },
      topics: topics.map((t) => t.relPath),
      provisional: provisional.map((p) => p.relPath),
      files: Object.keys(files).sort(),
      issues: issues.map((i) => i.id)
    },
    null,
    2
  )}\n`;

  return { files, sourceHash, core: loaded.text, cap: loaded.cap, topics, provisional, issues };
}

/**
 * Writes the compile to `<brain>/generated/`, replacing what was there (it is derived), plus
 * the FTS5 index. Returns the paths written, relative to the brain.
 */
export async function writeCompiledBrain(brainDir: string, compiled: CompiledBrain): Promise<string[]> {
  const outDir = path.join(brainDir, BRAIN_GENERATED_DIR);
  await fs.rm(outDir, { recursive: true, force: true });
  const written: string[] = [];
  for (const [rel, text] of Object.entries(compiled.files).sort(([a], [b]) => a.localeCompare(b))) {
    const abs = path.join(outDir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, text, "utf8");
    written.push(`${BRAIN_GENERATED_DIR}/${rel}`);
  }
  writeBrainFts(path.join(outDir, BRAIN_FTS_FILE), brainFtsDocs(compiled.core, compiled.topics, compiled.provisional));
  written.push(`${BRAIN_GENERATED_DIR}/${BRAIN_FTS_FILE}`);
  return written;
}

/** Reads `generated/manifest.json`'s source hash, or undefined when there is no compile yet. */
export async function readCompiledHash(brainDir: string): Promise<string | undefined> {
  try {
    const raw = await fs.readFile(path.join(brainDir, BRAIN_GENERATED_DIR, "manifest.json"), "utf8");
    const parsed = JSON.parse(raw) as { sourceHash?: unknown };
    return typeof parsed.sourceHash === "string" ? parsed.sourceHash : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Compiles only when the brain changed since the last compile. The hub calls this before a
 * turn, so an edit to `core.md` reaches the next turn with no manual step.
 */
export async function ensureBrainCompiled(brainDir: string): Promise<{ compiled: CompiledBrain; rewritten: boolean }> {
  const compiled = await compileBrain(brainDir);
  const current = await readCompiledHash(brainDir);
  if (current === compiled.sourceHash) return { compiled, rewritten: false };
  if (!compiled.core && compiled.topics.length === 0 && compiled.provisional.length === 0 && current === undefined) {
    return { compiled, rewritten: false };
  }
  await writeCompiledBrain(brainDir, compiled);
  return { compiled, rewritten: true };
}

// ---------------------------------------------------------------------------
// Install into each engine's own user-level files (opt-in; terminal sessions then share the brain)

/** Replaces the managed block inside `existing`, or appends one; leaves everything else alone. */
export function upsertManagedBlock(existing: string, block: string): string {
  const begin = existing.indexOf("<!-- luka-brain:begin");
  const end = existing.indexOf(BRAIN_MARKER_END);
  if (begin >= 0 && end > begin) {
    const after = existing.slice(end + BRAIN_MARKER_END.length).replace(/^\n/, "");
    return `${existing.slice(0, begin)}${block}${after}`;
  }
  if (!existing.trim()) return block;
  return `${existing.replace(/\s*$/, "")}\n\n${block}`;
}

export function removeManagedBlock(existing: string): string {
  const begin = existing.indexOf("<!-- luka-brain:begin");
  const end = existing.indexOf(BRAIN_MARKER_END);
  if (begin < 0 || end <= begin) return existing;
  const after = existing.slice(end + BRAIN_MARKER_END.length).replace(/^\n/, "");
  return `${existing.slice(0, begin)}${after}`.replace(/\n{3,}/g, "\n\n");
}

/** Whether a user-level rules file already carries the brain, so a hub turn must not send it again. */
export async function hasInstalledBrain(rulesFile: string): Promise<boolean> {
  try {
    const text = await fs.readFile(rulesFile, "utf8");
    return text.includes("<!-- luka-brain:begin") && text.includes(BRAIN_MARKER_END);
  } catch {
    return false;
  }
}

export interface BrainInstallTarget {
  /** e.g. `~/.claude-personal/CLAUDE.md` or `~/.codex/AGENTS.md`. */
  rulesFile: string;
  /** Which generated block goes there. */
  block: "claude/CLAUDE.md" | "agents/AGENTS.md";
  /** Where the topic skills go, e.g. `~/.claude-personal/skills` or `~/.agents/skills`. */
  skillsDir?: string;
}

/**
 * Writes the managed block into each target's rules file and mirrors the topic skills
 * (only `brain-*` folders are touched). Never deletes anything the brain didn't create.
 */
export async function installCompiledBrain(compiled: CompiledBrain, targets: BrainInstallTarget[]): Promise<string[]> {
  const written: string[] = [];
  for (const target of targets) {
    const block = compiled.files[target.block];
    let existing = "";
    try {
      existing = await fs.readFile(target.rulesFile, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    const next = block ? upsertManagedBlock(existing, block) : removeManagedBlock(existing);
    if (next !== existing) {
      await fs.mkdir(path.dirname(target.rulesFile), { recursive: true });
      await fs.writeFile(target.rulesFile, next, "utf8");
      written.push(target.rulesFile);
    }
    if (target.skillsDir) {
      let present: string[] = [];
      try {
        present = (await fs.readdir(target.skillsDir)).filter((d) => d.startsWith("brain-"));
      } catch {
        present = [];
      }
      const wanted = new Map(
        Object.entries(compiled.files)
          .filter(([rel]) => rel.startsWith("skills/"))
          .map(([rel, text]) => [rel.split("/")[1], text] as const)
      );
      for (const stale of present.filter((d) => !wanted.has(d))) {
        await fs.rm(path.join(target.skillsDir, stale), { recursive: true, force: true });
      }
      for (const [name, text] of wanted) {
        const file = path.join(target.skillsDir, name, "SKILL.md");
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, text, "utf8");
        written.push(file);
      }
    }
  }
  return written;
}
