import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  generateState,
  isSameStateItem,
  parseStateMarkdown,
  readStateItems,
  RepoHubStore,
  STATE_GENERATED_MARKER,
  STATE_MAX_CHARS,
  stateItemText
} from "../src/index.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const put = async (root: string, rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await fs.writeFile(path.join(root, rel), text);
};

async function repo(files: Record<string, string> = {}): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "generated-state-"));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  await put(root, "STATE.md", `# State\n\n${STATE_GENERATED_MARKER}\n`);
  for (const [rel, text] of Object.entries(files)) await put(root, rel, text);
  git(root, "add", "-A");
  git(root, "commit", "-qm", "feat: first (#1)");
  return root;
}

describe("generated state (ADR 0068)", () => {
  it("takes Done from merged work and the rest from one file per item", async () => {
    const root = await repo({
      "docs/state/next/calm.md": "Calm: slice 03\nnext.\n\nDetail nobody needs in the summary.\n",
      "docs/state/next/audit.md": "Audit: slice 4.\n",
      "docs/state/questions/sandbox.md": "Sandbox later?\n"
    });
    for (const n of [2, 3, 4]) git(root, "commit", "-q", "--allow-empty", "-m", `fix: change ${n} (#${n})`);
    const state = parseStateMarkdown(await new RepoHubStore(root).readState());
    expect(state.done.map((d) => d.slice(12))).toEqual(["fix: change 4 (#4)", "fix: change 3 (#3)", "fix: change 2 (#2)"]);
    expect(state.next).toEqual(["Audit: slice 4.", "Calm: slice 03 next."]);
    expect(state.openQuestions).toEqual(["Sandbox later?"]);
    expect(state.inFlight).toEqual([]);
  });

  it("merges two sessions that finished at the same time, and shows both", async () => {
    const root = await repo({ "docs/state/next/audit.md": "Audit: slice 3.\n", "docs/state/next/calm.md": "Calm: slice 02.\n" });
    git(root, "checkout", "-qb", "audit");
    await put(root, "docs/state/next/audit.md", "Audit: slice 4.\n");
    git(root, "commit", "-qam", "feat: audit 3 (#2)");
    git(root, "checkout", "-q", "main");
    git(root, "checkout", "-qb", "calm");
    await fs.rm(path.join(root, "docs/state/next/calm.md"));
    await put(root, "docs/state/next/luka-voiceover.md", "Luka: Calm UI with VoiceOver.\n");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "feat: calm 02 (#3)");
    git(root, "checkout", "-q", "main");
    for (const branch of ["audit", "calm"]) {
      git(root, "merge", "-q", "--squash", branch);
      git(root, "commit", "-qm", `feat: ${branch}`);
    }
    const state = parseStateMarkdown(await generateState(root));
    expect(state.next).toEqual(["Audit: slice 4.", "Luka: Calm UI with VoiceOver."]);
    expect(state.done.map((d) => d.slice(12))).toEqual(["feat: calm", "feat: audit", "feat: first (#1)"]);
  });

  it("is the same text every time, and stays under the cap however many items there are", async () => {
    const root = await repo(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`docs/state/next/item-${i}.md`, `Item ${i}: ${"word ".repeat(50)}\n`])));
    const first = await generateState(root);
    expect(first.length).toBeLessThanOrEqual(STATE_MAX_CHARS);
    expect(await generateState(root)).toBe(first);
  });

  it("drops Done lines before it shortens an open item", async () => {
    const text = (i: number) => `Item ${i}: ${"word ".repeat(48)}see docs/plan-${i}.md`;
    const root = await repo(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`docs/state/next/item-${i}.md`, `${text(i)}\n`])));
    git(root, "commit", "-q", "--allow-empty", "-m", `feat: ${"long subject ".repeat(12)}(#2)`);
    const state = parseStateMarkdown(await generateState(root));
    expect(state.next).toEqual(Array.from({ length: 8 }, (_, i) => text(i)));
    expect(state.done.length).toBeLessThan(2);
  });

  it("works without git history", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "generated-state-"));
    dirs.push(root);
    await put(root, "docs/state/next/a.md", "- A\n");
    const state = parseStateMarkdown(await generateState(root));
    expect(state).toMatchObject({ done: [], next: ["A"] });
  });

  it("reads the first paragraph as one line", () => {
    expect(stateItemText("# Title line\nand more\n\nrest")).toBe("Title line and more");
    expect(isSameStateItem("Calm: slice…", "Calm: slice 02 next")).toBe(true);
    expect(isSameStateItem("Calm: slice", "Calm: slice 02 next")).toBe(false);
  });
});

describe("the hub writing to a generated state", () => {
  it("adds and removes item files and leaves STATE.md alone", async () => {
    const root = await repo({ "docs/state/next/calm.md": "Calm: slice 02.\n\nDetail.\n", "docs/state/questions/sandbox.md": "Sandbox later?\n" });
    const store = new RepoHubStore(root);
    const pointer = await fs.readFile(path.join(root, "STATE.md"), "utf8");
    const before = parseStateMarkdown(await store.readState());
    await store.writeState({
      done: [...before.done, "Chose the calm mock with Luka"],
      inFlight: [],
      next: ["Calm: slice 02.", "Luka: try the phone"],
      openQuestions: []
    });
    expect(await fs.readFile(path.join(root, "STATE.md"), "utf8")).toBe(pointer);
    expect((await readStateItems(root)).map((i) => i.file)).toEqual(["docs/state/next/calm.md", "docs/state/next/luka-try-the-phone.md"]);
    expect(await fs.readFile(path.join(root, "docs/state/next/calm.md"), "utf8")).toContain("Detail.");
    const log = await fs.readFile(path.join(root, "docs/archive/state-log.md"), "utf8");
    expect(log).toContain("- Chose the calm mock with Luka");
    expect(log).not.toContain("feat: first");
  });

  it("never removes an item the summary had no room to show, or could only show shortened", async () => {
    const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`docs/state/next/item-${String(i).padStart(2, "0")}.md`, `Item ${i}: ${"word ".repeat(50)}\n`]));
    const root = await repo(files);
    const store = new RepoHubStore(root);
    const seen = parseStateMarkdown(await store.readState());
    expect(seen.next.length).toBeLessThan(40);
    await store.writeState(seen);
    const after = await readStateItems(root);
    for (const rel of Object.keys(files)) expect(after.map((i) => i.file)).toContain(rel);
  });

  it("still writes STATE.md where the repo has not opted in", async () => {
    const root = await repo({ "STATE.md": "# State\n\n## Next\n- old\n", "docs/state/notes.md": "someone else's folder\n" });
    const store = new RepoHubStore(root);
    await store.writeState({ done: ["x"], inFlight: [], next: ["new"], openQuestions: [] });
    expect(parseStateMarkdown(await fs.readFile(path.join(root, "STATE.md"), "utf8")).next).toEqual(["new"]);
  });
});
