import fs from "node:fs/promises";
import path from "node:path";
import { parseStateMarkdown } from "@luka-ai-hub/core";
import { assertPersonalGitIdentity, runGit } from "./git.js";

/**
 * "Start a project" (day one): turns one sentence of intention into a registered repo with a seeded
 * `STATE.md`, so the first thread already has a project to live in. Pure local files + git; no agent
 * quota is spent until the kickoff turn runs.
 */

export const MAX_INTENTION_CHARS = 2000;
export const INITIAL_KICKOFF_IN_FLIGHT = "Kickoff: turning the intention into a first plan";
export const INITIAL_KICKOFF_NEXT = "The kickoff thread proposes the first steps";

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
    `- ${INITIAL_KICKOFF_IN_FLIGHT}`,
    "",
    "## Next",
    `- ${INITIAL_KICKOFF_NEXT}`,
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
    "- `CHARTER.md` holds the v1 goal and boundaries.",
    "- `STATE.md` is the live handoff: `Done`, `In flight`, `Next`, `Open questions`. Read it at the start of a session and update it before ending one.",
    "- `docs/LESSONS.md` holds dated one-line rules (`- YYYY-MM-DD: <mistake> -> <rule>`). Read before changing code.",
    "- Run `./scripts/verify.sh` before finishing changes.",
    "- Work on a branch, commit in small steps, and leave merging to the owner.",
    ""
  ].join("\n");
}

export function seedCharterMarkdown(opts: { name: string; intention: string }): string {
  return [
    `# ${opts.name} — Charter`,
    "",
    "## Intention",
    oneLine(opts.intention, 400),
    "",
    "## Definition of Done (v1)",
    "- Core user journey works end to end.",
    "- `./scripts/verify.sh` passes cleanly.",
    "",
    "## Non-goals (keep out of v1)",
    "- Premature abstractions, extra external services, or multi-user complexity.",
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

/** Fails until somebody adds a real check: a script that checks nothing must never look green (ADR 0081). */
const SEED_VERIFY = `#!/usr/bin/env bash
# The one command that says whether this project works. The hub runs it after each turn.
# Replace the last two lines with real checks, for example:
#   npm run typecheck
#   npm test
set -euo pipefail
echo "verify: no checks yet. Add the first one to scripts/verify.sh: a test of the main thing this project does." >&2
exit 1
`;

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
    await fs.writeFile(path.join(dir, "CLAUDE.md"), "@AGENTS.md\n");
    await fs.writeFile(path.join(dir, "CHARTER.md"), seedCharterMarkdown({ name, intention }));
    await fs.mkdir(path.join(dir, "scripts"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "scripts", "verify.sh"),
      SEED_VERIFY,
      { mode: 0o755 }
    );
    await fs.mkdir(path.join(dir, "docs", "decisions"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "docs", "decisions", "000-template.md"),
      "# NNN: Title\n\n- Date: YYYY-MM-DD\n- Status: Proposed | Accepted\n\n## Decision\n\n## Why\n"
    );
    await fs.writeFile(
      path.join(dir, "docs", "LESSONS.md"),
      "# Lessons\n\nDated one-line rules (`- YYYY-MM-DD: <situation> -> <rule>`), newest at the bottom.\n"
    );
    // The hub keeps run outputs in .hub/; without this every new project starts with a dirty tree.
    await fs.writeFile(path.join(dir, ".gitignore"), ".hub/\n.DS_Store\nnode_modules/\n.env\n.env.*\n");
    await runGit(["config", "core.untrackedCache", "true"], { cwd: dir, allowFailure: true });
    await runGit(["config", "fetch.writeCommitGraph", "true"], { cwd: dir, allowFailure: true });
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
  v1Summary: string | null;
  startingStep: string | null;
  nextSteps: string[];
  openQuestions: string[];
}

export interface KickoffPlanMeta {
  v1Summary: string | null;
  startingStep: string | null;
  nextSteps: string[];
  /** Where the plan was written in the project, set only after the write landed (ADR 0075 F34). */
  savedTo?: string;
}

export function toKickoffPlanMeta(plan: KickoffPlan): KickoffPlanMeta | null {
  if (!plan.v1Summary && !plan.startingStep && plan.nextSteps.length === 0) return null;
  return {
    v1Summary: plan.v1Summary,
    startingStep: plan.startingStep,
    nextSteps: plan.nextSteps
  };
}

export function isInitialKickoffState(markdown: string): boolean {
  const parsed = parseStateMarkdown(markdown);
  return (
    parsed.inFlight.length === 1 &&
    parsed.inFlight[0] === INITIAL_KICKOFF_IN_FLIGHT &&
    parsed.next.length === 1 &&
    parsed.next[0] === INITIAL_KICKOFF_NEXT &&
    parsed.openQuestions.length === 0
  );
}

const SECTION_PREFIX = String.raw`^(?:#{1,4}\s*)?(?:\*\*\s*)?`;
const SECTION_SUFFIX = String.raw`(?:(?::\s*\*\*|\*\*\s*[:—–-]?|[:—–-]+)\s*|\s*$)(.*)$`;

const V1_HEADER_RE = new RegExp(
  `${SECTION_PREFIX}(?:1[.)]\\s*)?(?:\\*\\*\\s*)?(?:what\\s+["“]?done for (?:a )?first version["”]?\\s+looks like|done for (?:a )?first version|done for v1|first version(?:\\s+scope|\\s+goal)?|v1(?:\\s+scope|\\s+goal)?)${SECTION_SUFFIX}`,
  "i"
);
const STEPS_HEADER_RE = new RegExp(
  `${SECTION_PREFIX}(?:2[.)]\\s*)?(?:\\*\\*\\s*)?(?:proposed\\s+)?(?:the\\s+)?(?:first\\s+(?:three|\\d+)\\s+steps|first steps|next steps|steps(?:\\s+to\\s+start)?|plan)${SECTION_SUFFIX}`,
  "i"
);
const QUESTIONS_HEADER_RE = new RegExp(
  `${SECTION_PREFIX}(?:3[.)]\\s*)?(?:\\*\\*\\s*)?(?:blocking\\s+|open\\s+)?questions(?:\\s+that\\s+block\\s+those\\s+steps)?${SECTION_SUFFIX}`,
  "i"
);
const STARTING_STEP_MARKER_RE =
  /\b(start here|start with this|start with|starting point|starting step|begin here|first up|recommended first)\b/i;

function stripWrappingBold(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("**") && trimmed.endsWith("**") && trimmed.length > 4) {
    return trimmed.slice(2, -2).trim();
  }
  return trimmed;
}

function cleanStepText(raw: string): { text: string; isStart: boolean } {
  const isStart = STARTING_STEP_MARKER_RE.test(raw);
  let text = raw
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "")
    .replace(/^\s*(?:\*\*|__)?\[?\s*(?:start here|start with this|start with|starting point|starting step|begin here|recommended first)\s*\]?(?:\*\*|__)?\s*[:—–-]?\s*/i, "")
    .replace(/\s*(?:\*|_)?[([\s]*(?:start here|start with this|start with|starting point|starting step|begin here|recommended first)[)\]\s]*(?:\*|_)?\.?$/i, "")
    .trim();
  // Remove leftover leading "**Label:**" wrapper only if unbalanced, otherwise keep clean markdown
  if (text.startsWith("**") && !text.slice(2).includes("**")) {
    text = text.slice(2).trim();
  }
  return { text: oneLine(stripWrappingBold(text), 200), isStart };
}

function extractListItems(lines: string[], opts: { includeQuestions?: boolean } = {}): string[] {
  const items: string[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const match = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
    if (!match) continue;
    const item = match[1].trim();
    if (!item) continue;
    if (!opts.includeQuestions && item.endsWith("?")) continue;
    items.push(item);
  }
  return items;
}

/**
 * Deterministically extracts the v1 summary, proposed steps, and open questions from a kickoff
 * reply (zero extra LLM calls).
 */
export function parseKickoffReply(
  cleanedText: string,
  questions: ReadonlyArray<{ question: string }>
): KickoffPlan {
  const sections: Record<"intro" | "v1" | "steps" | "questions", string[]> = {
    intro: [],
    v1: [],
    steps: [],
    questions: []
  };
  let active: "intro" | "v1" | "steps" | "questions" = "intro";

  const sectionMatchers: ReadonlyArray<["v1" | "steps" | "questions", RegExp]> = [
    ["v1", V1_HEADER_RE],
    ["steps", STEPS_HEADER_RE],
    ["questions", QUESTIONS_HEADER_RE]
  ];

  for (const rawLine of cleanedText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      sections[active].push("");
      continue;
    }

    let matchedSection = false;
    for (const [sectionKey, re] of sectionMatchers) {
      const m = trimmed.match(re);
      if (!m) continue;
      active = sectionKey;
      const rest = m[1]?.replace(/^\*\*\s*/, "").trim();
      if (rest) sections[sectionKey].push(rest);
      matchedSection = true;
      break;
    }
    if (matchedSection) continue;

    // Numbered top-level heading like `## 1. Something` or `**1. Something**` when not inside steps.
    if (active !== "steps") {
      const numHeading = trimmed.match(/^(?:#{1,4}\s*|\*\*)([123])[.)]\s+(.+?)(?:\*\*)?$/);
      if (numHeading) {
        const idx = numHeading[1];
        active = idx === "1" ? "v1" : idx === "2" ? "steps" : "questions";
        const body = stripWrappingBold(numHeading[2]).trim();
        if (active === "v1" && body && !/^(done|first version)/i.test(body)) {
          sections.v1.push(body);
        }
        continue;
      }
    }

    sections[active].push(rawLine);
  }

  const pickParagraph = (lines: string[]): string | null => {
    const nonEmpty: string[] = [];
    for (const l of lines) {
      const t = l.trim();
      if (!t) {
        if (nonEmpty.length > 0) break;
        continue;
      }
      if (/^(?:#{1,4}\s|[-*•]\s|\d+[.)]\s)/.test(t)) {
        if (nonEmpty.length > 0) break;
        continue;
      }
      nonEmpty.push(t);
    }
    const joined = stripWrappingBold(nonEmpty.join(" "));
    return joined ? oneLine(joined, 240) : null;
  };

  let v1Summary = pickParagraph(sections.v1);
  if (!v1Summary) {
    const introCandidate = pickParagraph(sections.intro);
    if (introCandidate && !/^(here is|sure|below|i'?ve)/i.test(introCandidate)) {
      v1Summary = introCandidate;
    }
  }

  let rawSteps = extractListItems(sections.steps);
  if (rawSteps.length === 0) {
    rawSteps = extractListItems(sections.intro);
  }
  const cleanedSteps = rawSteps
    .slice(0, 5)
    .map(cleanStepText)
    .filter((s) => s.text.length > 0);

  let startingStep: string | null = null;
  let nextSteps: string[] = [];
  if (cleanedSteps.length > 0) {
    const startIdx = Math.max(0, cleanedSteps.findIndex((s) => s.isStart));
    startingStep = cleanedSteps[startIdx]!.text;
    nextSteps = cleanedSteps.filter((_, i) => i !== startIdx).map((s) => s.text);
  }

  const cardQuestions = questions.map((q) => oneLine(q.question, 200)).filter(Boolean);
  let openQuestions = cardQuestions;
  if (openQuestions.length === 0) {
    openQuestions = extractListItems(sections.questions, { includeQuestions: true })
      .filter((item) => item.includes("?"))
      .map((item) => oneLine(stripWrappingBold(item), 200))
      .slice(0, 3);
  }

  return { v1Summary, startingStep, nextSteps, openQuestions };
}

function serializeStateMarkdown(opts: {
  title: string;
  updated: string;
  quotes: string[];
  done: string[];
  inFlight: string[];
  next: string[];
  openQuestions: string[];
  extraSections: string[];
}): string {
  const section = (heading: string, items: string[]) => [`## ${heading}`, ...items.map((i) => `- ${i}`), ""];
  return [
    opts.title || "# State",
    "",
    `Updated: ${opts.updated}`,
    ...(opts.quotes.length > 0 ? ["", ...opts.quotes] : []),
    "",
    ...section("Done", opts.done),
    ...section("In flight", opts.inFlight),
    ...section("Next", opts.next),
    ...section("Open questions", opts.openQuestions),
    ...(opts.extraSections.length > 0 ? [...opts.extraSections, ""] : [])
  ].join("\n");
}

function splitStateShell(markdown: string): { title: string; quotes: string[]; extraSections: string[] } {
  const title = markdown.match(/^#\s+.+$/m)?.[0]?.trim() || "# State";
  const quotes: string[] = [];
  const extraSections: string[] = [];
  const std = new Set(["done", "in flight", "in-flight", "next", "open questions", "open-questions"]);
  let seenSection = false;
  let inExtra = false;
  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const heading = trimmed.match(/^##\s+(.+)$/);
    if (heading) {
      seenSection = true;
      inExtra = !std.has(heading[1].trim().toLowerCase());
      if (inExtra) extraSections.push(rawLine);
      continue;
    }
    if (!seenSection && trimmed.startsWith(">")) quotes.push(trimmed);
    else if (inExtra) extraSections.push(rawLine);
  }
  return { title, quotes, extraSections };
}

/**
 * Replaces the seeded kickoff placeholders in `STATE.md` with the parsed kickoff plan and open
 * questions. Returns `null` if `STATE.md` has already moved past the initial seed or the reply
 * yielded no plan items.
 */
export function applyKickoffPlanToState(existingMarkdown: string, plan: KickoffPlan, now = new Date()): string | null {
  if (!isInitialKickoffState(existingMarkdown)) return null;
  if (!plan.v1Summary && !plan.startingStep && plan.nextSteps.length === 0 && plan.openQuestions.length === 0) {
    return null;
  }
  const parsed = parseStateMarkdown(existingMarkdown);
  const shell = splitStateShell(existingMarkdown);
  const quotes = [...shell.quotes];
  if (plan.v1Summary && !quotes.some((q) => /^>\s*First version:/i.test(q))) {
    quotes.push(`> First version: ${oneLine(plan.v1Summary, 320)}`);
  }
  const done = parsed.done.includes("Kickoff plan drafted") ? [...parsed.done] : [...parsed.done, "Kickoff plan drafted"];
  const inFlight = plan.startingStep ? [plan.startingStep] : [plan.v1Summary || "Kickoff plan ready"];
  const next = plan.nextSteps.length > 0 ? plan.nextSteps : plan.startingStep ? [] : ["Start the first build step from the kickoff thread"];
  return serializeStateMarkdown({
    title: shell.title,
    updated: now.toISOString(),
    quotes,
    done,
    inFlight,
    next,
    openQuestions: plan.openQuestions,
    extraSections: shell.extraSections
  });
}

const normalizeQuestionKey = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Removes answered questions from `STATE.md`'s `## Open questions` and logs the chosen answers
 * under `## Done`. Returns `null` when none of the answered questions appear in `STATE.md`.
 */
export function resolveQuestionsInState(
  existingMarkdown: string,
  resolved: ReadonlyArray<{ question: string; answer: string }>,
  now = new Date()
): string | null {
  if (resolved.length === 0 || !existingMarkdown.trim()) return null;
  const parsed = parseStateMarkdown(existingMarkdown);
  if (parsed.openQuestions.length === 0) return null;

  const resolvedMap = new Map<string, { question: string; answer: string }>();
  for (const item of resolved) {
    const key = normalizeQuestionKey(item.question);
    if (key && item.answer.trim()) resolvedMap.set(key, item);
  }
  if (resolvedMap.size === 0) return null;

  const remainingQuestions: string[] = [];
  const matchedDecisions: string[] = [];
  for (const openQ of parsed.openQuestions) {
    const key = normalizeQuestionKey(openQ);
    const match =
      resolvedMap.get(key) ??
      [...resolvedMap.entries()].find(([rKey]) => key.startsWith(rKey) || rKey.startsWith(key))?.[1];
    if (match) matchedDecisions.push(`Decided: ${oneLine(match.question, 100)} -> ${oneLine(match.answer, 100)}`);
    else remainingQuestions.push(openQ);
  }
  if (matchedDecisions.length === 0) return null;

  const shell = splitStateShell(existingMarkdown);
  const done = [...parsed.done];
  for (const line of matchedDecisions) if (!done.includes(line)) done.push(line);

  return serializeStateMarkdown({
    title: shell.title,
    updated: now.toISOString(),
    quotes: shell.quotes,
    done,
    inFlight: parsed.inFlight,
    next: parsed.next,
    openQuestions: remainingQuestions,
    extraSections: shell.extraSections
  });
}
