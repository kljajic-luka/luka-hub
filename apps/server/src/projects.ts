import fs from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile, parseStateMarkdown } from "@luka-ai-hub/core";
import type { WorkspaceRecord } from "./db.js";
import type { InteractiveQuestion } from "./distill.js";
import {
  assertPersonalGitIdentity,
  getGitStatus,
  isGitRepoWithHead,
  runGit,
  withRepoGitLock
} from "./git.js";
import { resolveRolePath, resolveWorkspaceRoles } from "./workspaceMap.js";

/**
 * "Start a project" (day one): turns one sentence of intention into a registered repo with a seeded
 * `STATE.md`, so the first thread already has a project to live in. Pure local files + git; no agent
 * quota is spent until the kickoff turn runs.
 */

export const MAX_INTENTION_CHARS = 2000;

/** Words that describe the act of starting, not the thing being started. */
const FILLER_WORDS = new Set([
  "a", "an", "the", "my", "our", "i", "we", "want", "wanna", "need", "to", "would", "like", "love",
  "build", "building", "make", "making", "create", "creating", "start", "starting", "launch",
  "launching", "set", "up", "write", "writing", "for", "that", "which", "and", "of", "new", "app",
  "please", "let's", "lets", "help", "me", "us", "plan", "planning", "called", "named"
]);

export interface DerivedProjectName {
  name: string;
  slug: string;
}

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function givenName(line: string): string | null {
  const quoted = line.match(/\b(?:called|named)\s+["“‘']([^"”’']{1,40})["”’']/iu)?.[1];
  // Unquoted: only a run of Capitalised words counts, so "called tiny" never becomes a name.
  const bare = line.match(/\b(?:called|named)\s+(\p{Lu}[\p{L}\p{N}&'-]*(?:\s+\p{Lu}[\p{L}\p{N}&'-]*){0,3})/u)?.[1];
  const raw = (quoted ?? bare)?.trim();
  return raw ? raw.split(/\s+/).map(titleCase).join(" ") : null;
}

/** First sentence of the intention, reduced to up to four meaningful words ("Tiny Bakery Website"). */
export function deriveProjectName(intention: string): DerivedProjectName {
  const firstLine = intention.trim().split(/\r?\n/)[0] ?? "";
  // "...called Tiny Bakery" / 'named "Crumb & Co"': the person already chose a name.
  const given = givenName(firstLine);
  if (given) return { name: given, slug: slugify(given) };
  const words = (firstLine.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? []).map((w) =>
    w.replace(/'/g, "")
  );
  const meaningful = words.filter((w) => w && !FILLER_WORDS.has(w));
  const picked = (meaningful.length > 0 ? meaningful : words).slice(0, 4);
  const name = picked.length > 0 ? picked.map(titleCase).join(" ") : "New Project";
  return { name, slug: slugify(name) };
}

export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || "new-project";
}

export function oneLine(text: string, max = 240): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export function seedStateMarkdown(opts: { name: string; intention: string; now: Date }): string {
  return [
    "# State",
    "",
    `Updated: ${opts.now.toISOString()}`,
    "",
    `> Intention: ${oneLine(opts.intention, 400)}`,
    "",
    "## Done",
    "- Project created in Luka Hub",
    "",
    "## In flight",
    "- Kickoff: turning the intention into a first plan",
    "",
    "## Next",
    "- The kickoff thread proposes the first steps",
    "",
    "## Open questions",
    ""
  ].join("\n");
}

export function seedAgentsMarkdown(opts: { name: string; intention: string }): string {
  return [
    `# ${opts.name}`,
    "",
    `Intention: ${oneLine(opts.intention, 400)}`,
    "",
    "## Working agreements",
    "",
    "- `STATE.md` is the live handoff: `Done`, `In flight`, `Next`, `Open questions`. Read it at the start of a session and update it before ending one.",
    "- Work on a branch, commit in small steps, and leave merging to the owner.",
    ""
  ].join("\n");
}

/**
 * What the first teammate is asked to do. Deliberately short and plain: it is visible as the first
 * message of the thread, so the person can see exactly what was asked and change course.
 */
export function buildKickoffPrompt(opts: { name: string; intention: string }): string {
  return [
    `I'm starting a new project, "${opts.name}". My intention:`,
    "",
    opts.intention.trim(),
    "",
    "Be my first teammate on this. Don't write code yet. In your reply:",
    "1. Say back what \"done for a first version\" looks like, in one or two sentences.",
    "2. Propose the first three steps, smallest first, and mark which one you would start with.",
    "3. Ask only the questions that block those steps (at most three), with your recommended answer for each."
  ].join("\n");
}

export interface CreatedProject {
  name: string;
  slug: string;
  path: string;
  kickoffPrompt: string;
}

/** Picks `slug`, `slug-2`, `slug-3`... so an existing folder is never touched. */
async function reserveProjectDir(projectsRoot: string, slug: string): Promise<{ dir: string; slug: string }> {
  await fs.mkdir(projectsRoot, { recursive: true });
  for (let n = 1; n < 100; n += 1) {
    const candidate = n === 1 ? slug : `${slug}-${n}`;
    const dir = path.join(projectsRoot, candidate);
    try {
      await fs.mkdir(dir);
      return { dir, slug: candidate };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  throw new Error("Too many projects with that name. Pick a different name.");
}

export async function createProjectRepo(opts: {
  projectsRoot: string;
  intention: string;
  name?: string;
  personalGitName?: string;
  personalGitEmail?: string;
  now?: Date;
}): Promise<CreatedProject> {
  const intention = opts.intention.trim();
  const derived = deriveProjectName(opts.name?.trim() || intention);
  const name = opts.name?.trim() ? oneLine(opts.name, 60) : derived.name;
  const { dir, slug } = await reserveProjectDir(opts.projectsRoot, derived.slug);
  try {
    await runGit(["init", "-q", "-b", "main"], { cwd: dir });
    const identity = await assertPersonalGitIdentity(dir, {
      name: opts.personalGitName,
      email: opts.personalGitEmail
    });
    await fs.writeFile(
      path.join(dir, "STATE.md"),
      seedStateMarkdown({ name, intention, now: opts.now ?? new Date() })
    );
    await fs.writeFile(path.join(dir, "AGENTS.md"), seedAgentsMarkdown({ name, intention }));
    // The hub keeps run outputs in .hub/; without this every new project starts with a dirty tree.
    await fs.writeFile(path.join(dir, ".gitignore"), ".hub/\n.DS_Store\nnode_modules/\n");
    await runGit(["add", "-A"], { cwd: dir });
    await runGit(
      [
        "-c",
        `user.name=${identity.name}`,
        "-c",
        `user.email=${identity.email}`,
        "commit",
        "-q",
        "-m",
        "chore: start project in Luka Hub"
      ],
      { cwd: dir }
    );
  } catch (err) {
    // Only ever remove the folder this call just created.
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
  return { name, slug, path: dir, kickoffPrompt: buildKickoffPrompt({ name, intention }) };
}

export interface KickoffPlan {
  v1: string | null;
  startingStep: string | null;
  nextSteps: string[];
  openQuestions: string[];
}

const SEED_IN_FLIGHT_RE = /^Kickoff:\s*turning the intention into a first plan$/i;
const SEED_NEXT_RE = /^The kickoff thread proposes the first steps$/i;
const START_MARKER_PHRASE =
  "(?:start(?:\\s+here|\\s+with\\s+this(?:\\s+one)?|\\s+first)|recommended\\s+first(?:\\s+step)?|begin\\s+here)";
const START_MARKER_ANY_RE = new RegExp(`\\b${START_MARKER_PHRASE}\\b`, "i");
const START_MARKER_PREFIX_RE = new RegExp(`^(?:\\[?\\s*${START_MARKER_PHRASE}\\s*\\]?\\s*[:—-]\\s*)`, "i");
const START_MARKER_TAG_RE = new RegExp(`\\s*(?:\\(|\\[)\\s*${START_MARKER_PHRASE}\\s*(?:\\)|\\])\\s*`, "gi");
const START_MARKER_SUFFIX_RE = new RegExp(`\\s*(?:←|->|—|-)?\\s*${START_MARKER_PHRASE}\\s*[.!]?$`, "i");

function cleanMarkdownInline(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .trim();
}

function normalizeQuestionKey(text: string): string {
  return cleanMarkdownInline(text)
    .toLowerCase()
    .replace(/^(?:q\d+|\d+[.)])\s*[:-]?\s*/i, "")
    .replace(/[?.!]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isPlaceholderItem(text: string): boolean {
  const norm = cleanMarkdownInline(text).toLowerCase().replace(/[.!]+$/g, "").trim();
  return !norm || ["none", "(none)", "n/a", "no questions", "no blocking questions", "none yet"].includes(norm);
}

/** True only when `STATE.md` still holds the untouched project-start seed. */
export function isUntouchedKickoffSeed(markdown: string): boolean {
  const parsed = parseStateMarkdown(markdown);
  if (parsed.openQuestions.length > 0 || parsed.done.length > 1) return false;
  if (parsed.inFlight.length !== 1 || !SEED_IN_FLIGHT_RE.test(parsed.inFlight[0]!)) return false;
  return parsed.next.length === 0 || (parsed.next.length === 1 && SEED_NEXT_RE.test(parsed.next[0]!));
}

type KickoffSection = "v1" | "steps" | "questions";
const HEADER_TESTS: Array<[KickoffSection, RegExp]> = [
  ["v1", /^(?:what\s+["“]?done(?:\s+for\s+(?:a\s+)?(?:first\s+version|v1))?["”]?\s+looks\s+like|done\s+for\s+(?:a\s+)?(?:first\s+version|v1)|first\s+version|v1(?:\s+(?:goal|scope|summary|definition))?)$/],
  ["steps", /^(?:(?:the\s+)?first\s+(?:three|3)\s+steps|proposed\s+steps|next\s+steps|steps(?:\s*,\s*smallest\s+first)?)$/],
  ["questions", /^(?:(?:the\s+)?(?:blocking|open|clarifying)\s+questions|questions(?:\s+that\s+block(?:\s+those\s+steps)?)?)$/]
];

function matchSemanticHeader(rawLine: string): { section: KickoffSection; rest: string } | null {
  const trimmed = rawLine.trim();
  if (!trimmed || /^\s*[-*•]\s+/.test(rawLine) || /^\s{2,}\d+[.)]\s+/.test(rawLine)) return null;
  if (!/^#{1,4}\s+|^\*\*.+?\*\*|^[123][.)]\s+/.test(trimmed)) return null;

  const withoutNum = trimmed.replace(/^#{1,4}\s*/, "").replace(/^[123][.)]\s+/, "").trim();
  const boldLead = withoutNum.match(/^\*\*([^*]+?)\*\*\s*(?:[:—-]\s*)?(.*)$/);
  let headerPart: string;
  let restPart: string;
  if (boldLead) {
    headerPart = boldLead[1]!;
    restPart = boldLead[2] ?? "";
  } else {
    const idx = withoutNum.search(/\s*[:—]\s+|\s+-\s+/);
    headerPart = idx >= 0 ? withoutNum.slice(0, idx) : withoutNum;
    restPart = idx >= 0 ? withoutNum.slice(idx).replace(/^\s*[:—-]\s*/, "").trim() : "";
  }
  const cleanHeader = cleanMarkdownInline(headerPart).replace(/\s*[:—-]\s*$/, "").toLowerCase();
  const match = HEADER_TESTS.find(([, re]) => re.test(cleanHeader));
  return match ? { section: match[0], rest: cleanMarkdownInline(restPart) } : null;
}

function cleanStepText(raw: string): { text: string; isStart: boolean } {
  const plain = cleanMarkdownInline(raw);
  const isStart = START_MARKER_ANY_RE.test(plain);
  const stripped = plain
    .replace(START_MARKER_PREFIX_RE, "")
    .replace(START_MARKER_TAG_RE, " ")
    .replace(START_MARKER_SUFFIX_RE, "")
    .replace(/\s*\(\s*\)\s*/g, " ")
    .trim();
  return { text: oneLine(stripped || plain, 180), isStart };
}

function extractListOrLines(lines: string[]): string[] {
  const listItems = lines
    .map((line) => line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+)$/)?.[1])
    .filter((m): m is string => Boolean(m))
    .map((m) => cleanMarkdownInline(m))
    .filter((m) => Boolean(m) && !m.endsWith(":"));
  if (listItems.length > 0) return listItems;
  return lines.map((l) => cleanMarkdownInline(l)).filter((l) => Boolean(l) && !l.endsWith(":"));
}

/**
 * Extracts the kickoff reply's v1 definition, starting step, remaining steps and open questions.
 * Prefers structured `hub-questions` items over prose questions so card IDs and STATE.md stay aligned.
 */
export function parseKickoffReply(cleanedText: string, questions: InteractiveQuestion[] = []): KickoffPlan | null {
  const buckets: Record<KickoffSection, string[]> = { v1: [], steps: [], questions: [] };
  let active: KickoffSection | null = null;
  let usedSemantic = false;

  for (const rawLine of cleanedText.replace(/```[\s\S]*?```/g, "\n").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const semantic = matchSemanticHeader(rawLine);
    if (semantic && !(active === "steps" && semantic.section !== "questions" && /^[123][.)]\s+/.test(trimmed))) {
      active = semantic.section;
      usedSemantic = true;
      if (semantic.rest) buckets[active].push(semantic.rest);
      continue;
    }

    if (!usedSemantic && !/^\s+/.test(rawLine)) {
      const bare = trimmed.match(/^([123])[.)]\s+(.+)$/);
      if (bare) {
        const nextSection: KickoffSection | null =
          bare[1] === "1" && active === null ? "v1"
          : bare[1] === "2" && active === "v1" ? "steps"
          : bare[1] === "3" && active === "steps" ? "questions"
          : null;
        if (nextSection) {
          active = nextSection;
          const rest = bare[2]!.trim();
          if (rest && (nextSection === "v1" || !rest.endsWith(":"))) buckets[active].push(rest);
          continue;
        }
      }
    }
    if (active) buckets[active].push(trimmed);
  }

  const v1Raw = buckets.v1.map((l) => cleanMarkdownInline(l.replace(/^[-*•]\s+/, ""))).join(" ");
  const v1 = v1Raw && !isPlaceholderItem(v1Raw) ? oneLine(v1Raw, 220) : null;

  const steps = extractListOrLines(buckets.steps)
    .filter((s) => !isPlaceholderItem(s))
    .slice(0, 5)
    .map(cleanStepText)
    .filter((s) => s.text.length > 0);
  const startIdx = steps.length > 0 ? Math.max(0, steps.findIndex((s) => s.isStart)) : -1;
  const startingStep = startIdx >= 0 ? steps[startIdx]!.text : null;
  const nextSteps = startIdx >= 0 ? steps.filter((_, i) => i !== startIdx).map((s) => s.text) : [];

  const openQuestions = questions.length > 0
    ? questions.slice(0, 5).map((q) => oneLine(q.question, 200)).filter(Boolean)
    : extractListOrLines(buckets.questions)
        .map((q) => oneLine(q.replace(/\s*\(recommended\s*:[^)]+\)\s*$/i, ""), 200))
        .filter((q) => !isPlaceholderItem(q))
        .slice(0, 5);

  return v1 || startingStep || nextSteps.length > 0 || openQuestions.length > 0
    ? { v1, startingStep, nextSteps, openQuestions }
    : null;
}

function renderProjectStateMarkdown(opts: {
  existingMarkdown: string;
  v1?: string | null;
  done: string[];
  inFlight: string[];
  next: string[];
  openQuestions: string[];
  now: Date;
}): string {
  const preamble: string[] = [];
  for (const rawLine of opts.existingMarkdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (/^##\s+/.test(trimmed)) break;
    if (!trimmed || /^#\s+State$/i.test(trimmed) || /^Updated:/i.test(trimmed)) continue;
    if (opts.v1 && /^>\s*v1:/i.test(trimmed)) continue;
    preamble.push(rawLine.trimEnd());
  }
  if (opts.v1) preamble.push(`> v1: ${opts.v1}`);
  const fmt = (items: string[]) => (items.length > 0 ? items.map((i) => `- ${i}`).join("\n") : "- None");
  return [
    "# State",
    "",
    `Updated: ${opts.now.toISOString()}`,
    "",
    ...(preamble.length > 0 ? [...preamble, ""] : []),
    "## Done", fmt(opts.done), "",
    "## In flight", fmt(opts.inFlight), "",
    "## Next", fmt(opts.next), "",
    "## Open questions", fmt(opts.openQuestions), ""
  ].join("\n");
}

async function readRegularStateFile(
  workspace: WorkspaceRecord
): Promise<{ absPath: string; relPath: string; markdown: string } | null> {
  if (workspace.kind !== "repo") return null;
  const relPath = resolveWorkspaceRoles(workspace).roles.state;
  try {
    const absPath = resolveRolePath(workspace.path, relPath, "state");
    const stat = await fs.lstat(absPath);
    if (stat.isSymbolicLink() || !stat.isFile()) return null;
    return { absPath, relPath, markdown: await fs.readFile(absPath, "utf8") };
  } catch {
    return null;
  }
}

async function writeProjectStateFile(opts: {
  repoPath: string;
  stateAbs: string;
  stateRel: string;
  content: string;
  commitMessage: string;
  personalGitName?: string;
  personalGitEmail?: string;
  worktreePath?: string | null;
}): Promise<void> {
  const realRepo = await fs.realpath(opts.repoPath);
  await withRepoGitLock(realRepo, async () => {
    if (!(await isGitRepoWithHead(realRepo))) {
      await atomicWriteFile(opts.stateAbs, opts.content);
      return;
    }
    const dirty = await runGit(["status", "--porcelain", "--", opts.stateRel], { cwd: realRepo, allowFailure: true });
    await atomicWriteFile(opts.stateAbs, opts.content);
    if (dirty.exitCode !== 0 || dirty.stdout.trim() !== "") return;

    try {
      const id = await assertPersonalGitIdentity(realRepo, { name: opts.personalGitName, email: opts.personalGitEmail });
      await runGit(["add", "--", opts.stateRel], { cwd: realRepo });
      await runGit(
        ["-c", `user.name=${id.name}`, "-c", `user.email=${id.email}`, "commit", "--only", "-q", "-m", opts.commitMessage, "--", opts.stateRel],
        { cwd: realRepo }
      );
    } catch {
      return;
    }

    if (!opts.worktreePath) return;
    try {
      const realWt = await fs.realpath(opts.worktreePath);
      if (!(await getGitStatus(realWt)).clean) return;
      const [mainHead, wtHead] = await Promise.all([
        runGit(["rev-parse", "HEAD"], { cwd: realRepo, allowFailure: true }),
        runGit(["rev-parse", "HEAD"], { cwd: realWt, allowFailure: true })
      ]);
      const mainSha = mainHead.stdout.trim();
      const wtSha = wtHead.stdout.trim();
      if (!mainSha || !wtSha || mainSha === wtSha) return;
      const anc = await runGit(["merge-base", "--is-ancestor", wtSha, mainSha], { cwd: realWt, allowFailure: true });
      if (anc.exitCode === 0) await runGit(["merge", "--ff-only", mainSha], { cwd: realWt, allowFailure: true });
    } catch {
      // Worktree missing or diverged; main stays clean.
    }
  });
}

/** Writes the kickoff reply's v1, starting step, next steps and open questions into an untouched seed `STATE.md`. */
export async function syncKickoffPlanToState(opts: {
  workspace: WorkspaceRecord;
  replyText: string;
  questions: InteractiveQuestion[];
  changedFilePaths?: string[];
  worktreePath?: string | null;
  personalGitName?: string;
  personalGitEmail?: string;
  now?: Date;
}): Promise<boolean> {
  const file = await readRegularStateFile(opts.workspace);
  if (!file || !isUntouchedKickoffSeed(file.markdown) || opts.changedFilePaths?.includes(file.relPath)) return false;
  const plan = parseKickoffReply(opts.replyText, opts.questions);
  if (!plan) return false;

  const parsed = parseStateMarkdown(file.markdown);
  const done = [...parsed.done];
  if (!done.some((d) => /kickoff plan drafted/i.test(d))) done.push("Kickoff plan drafted");
  const inFlight = plan.startingStep ? [`Start: ${plan.startingStep}`] : [];
  const next = plan.nextSteps.length > 0
    ? plan.nextSteps
    : !plan.startingStep && plan.openQuestions.length > 0
      ? ["Answer the open questions to pick the first step"]
      : [];

  await writeProjectStateFile({
    repoPath: opts.workspace.path,
    stateAbs: file.absPath,
    stateRel: file.relPath,
    content: renderProjectStateMarkdown({
      existingMarkdown: file.markdown,
      v1: plan.v1,
      done,
      inFlight,
      next,
      openQuestions: plan.openQuestions,
      now: opts.now ?? new Date()
    }),
    commitMessage: "docs: sync kickoff plan to STATE.md",
    personalGitName: opts.personalGitName,
    personalGitEmail: opts.personalGitEmail,
    worktreePath: opts.worktreePath
  });
  return true;
}

/** Removes answered question-card items from `STATE.md` and records chosen decisions under `Done`. */
export async function recordAnsweredQuestionsInState(opts: {
  workspace: WorkspaceRecord;
  questions: InteractiveQuestion[];
  answers: Record<string, string | string[]>;
  worktreePath?: string | null;
  personalGitName?: string;
  personalGitEmail?: string;
  now?: Date;
}): Promise<boolean> {
  if (opts.questions.length === 0) return false;
  const file = await readRegularStateFile(opts.workspace);
  if (!file) return false;

  const parsed = parseStateMarkdown(file.markdown);
  if (parsed.openQuestions.length === 0) return false;

  const answeredKeys = new Set<string>();
  const decisions: string[] = [];
  for (const q of opts.questions) {
    if (!Object.hasOwn(opts.answers, q.id)) continue;
    const rawAns = opts.answers[q.id];
    const ansText = Array.isArray(rawAns) ? rawAns.join(", ") : rawAns;
    if (!ansText?.trim()) continue;
    answeredKeys.add(normalizeQuestionKey(q.question));
    decisions.push(`Decided: ${oneLine(q.question, 120)} → ${oneLine(ansText, 120)}`);
  }
  if (answeredKeys.size === 0) return false;

  const remaining = parsed.openQuestions.filter((oq) => !answeredKeys.has(normalizeQuestionKey(oq)));
  if (remaining.length === parsed.openQuestions.length) return false;

  const seenDone = new Set(parsed.done.map((d) => d.toLowerCase()));
  const done = [...parsed.done];
  for (const d of decisions) {
    if (!seenDone.has(d.toLowerCase())) {
      done.push(d);
      seenDone.add(d.toLowerCase());
    }
  }

  await writeProjectStateFile({
    repoPath: opts.workspace.path,
    stateAbs: file.absPath,
    stateRel: file.relPath,
    content: renderProjectStateMarkdown({
      existingMarkdown: file.markdown,
      done,
      inFlight: parsed.inFlight,
      next: parsed.next,
      openQuestions: remaining,
      now: opts.now ?? new Date()
    }),
    commitMessage: "docs: record answered questions in STATE.md",
    personalGitName: opts.personalGitName,
    personalGitEmail: opts.personalGitEmail,
    worktreePath: opts.worktreePath
  });
  return true;
}
