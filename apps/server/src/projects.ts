import fs from "node:fs/promises";
import path from "node:path";
import { assertPersonalGitIdentity, runGit } from "./git.js";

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
    "- The kickoff thread asks what blocks progress",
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
