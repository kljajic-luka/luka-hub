import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GrokBotAdapter, parseStateMarkdown } from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildKickoffPrompt,
  createProjectRepo,
  deriveProjectName,
  seedStateMarkdown
} from "../src/projects.js";
import { createAppServer } from "../src/server.js";
import { runGit } from "../src/git.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

const IDENTITY = { personalGitName: "Luka Test", personalGitEmail: "luka@example.com" };

async function tmpRoot() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-projects-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

describe("deriveProjectName", () => {
  it("keeps the thing being started, not the act of starting", () => {
    expect(deriveProjectName("I want to build a website for my tiny bakery")).toEqual({
      name: "Website Tiny Bakery",
      slug: "website-tiny-bakery"
    });
  });

  it("honours a name the person already gave", () => {
    expect(deriveProjectName('A site for my bakery called "Crumb & Co".')).toEqual({
      name: "Crumb & Co",
      slug: "crumb-co"
    });
    expect(deriveProjectName("Newsletter named Sunday Notes about baking").name).toBe("Sunday Notes");
    expect(deriveProjectName("A site called tiny for bakers").name).toBe("Site Tiny Bakers");
    expect(
      deriveProjectName('I want to build a website for my tiny bakery called "Crumb & Co" with a menu').name
    ).toBe("Crumb & Co");
  });

  it("uses at most four words of the first line", () => {
    expect(deriveProjectName("Garden watering reminders for every plant I own\nsecond line").name).toBe(
      "Garden Watering Reminders Every"
    );
  });

  it("falls back for empty or symbol-only intentions and never emits path characters", () => {
    expect(deriveProjectName("!!!").slug).toBe("new-project");
    expect(deriveProjectName("../../etc/passwd").slug).toBe("etc-passwd");
  });

  it("handles diacritics in slugs", () => {
    expect(deriveProjectName("Kolačići i torte").slug).toBe("kolacici-torte");
  });
});

describe("createProjectRepo", () => {
  it("creates a git repo with a seeded STATE.md and one commit", async () => {
    const root = await tmpRoot();
    const project = await createProjectRepo({
      projectsRoot: path.join(root, "projects"),
      intention: "Sell sourdough from a tiny bakery site",
      ...IDENTITY
    });
    expect(project.path).toBe(path.join(root, "projects", project.slug));
    const state = await fs.readFile(path.join(project.path, "STATE.md"), "utf8");
    expect(state).toContain("> Intention: Sell sourdough from a tiny bakery site");
    expect(state).toContain("## Open questions");
    const log = await runGit(["log", "--format=%an|%s"], { cwd: project.path });
    expect(log.stdout.trim()).toBe("Luka Test|chore: start project in Luka Hub");
    // Run outputs live in .hub/: creating one must not dirty the fresh project.
    await fs.mkdir(path.join(project.path, ".hub", "runs"), { recursive: true });
    await fs.writeFile(path.join(project.path, ".hub", "runs", "x.txt"), "x");
    const status = await runGit(["status", "--porcelain"], { cwd: project.path });
    expect(status.stdout.trim()).toBe("");
  });

  it("never touches an existing folder: picks -2 instead", async () => {
    const root = await tmpRoot();
    const projectsRoot = path.join(root, "projects");
    const first = await createProjectRepo({ projectsRoot, intention: "Tiny bakery", ...IDENTITY });
    await fs.writeFile(path.join(first.path, "keep.txt"), "mine");
    const second = await createProjectRepo({ projectsRoot, intention: "Tiny bakery", ...IDENTITY });
    expect(path.basename(second.path)).toBe(`${first.slug}-2`);
    expect(await fs.readFile(path.join(first.path, "keep.txt"), "utf8")).toBe("mine");
  });

  it("removes only its own folder when git refuses the identity", async () => {
    const root = await tmpRoot();
    const projectsRoot = path.join(root, "projects");
    await expect(
      createProjectRepo({
        projectsRoot,
        intention: "Tiny bakery",
        personalGitName: "Someone",
        personalGitEmail: "someone@hireai.com"
      })
    ).rejects.toThrow(/company git identity/i);
    expect(await fs.readdir(projectsRoot)).toEqual([]);
  });

  it("seeds a STATE.md the hub reads as in flight with nothing to decide yet", () => {
    const parsed = parseStateMarkdown(seedStateMarkdown({ name: "X", intention: "Tiny bakery", now: new Date(0) }));
    expect(parsed.inFlight[0]).toMatch(/^Kickoff/);
    expect(parsed.openQuestions).toEqual([]);
    expect(parsed.next).toHaveLength(1);
  });

  it("seed and kickoff text carry the intention verbatim", () => {
    const intention = "Plan a 3-day trip to Ohrid";
    expect(seedStateMarkdown({ name: "Ohrid Trip", intention, now: new Date(0) })).toContain(intention);
    const prompt = buildKickoffPrompt({ name: "Ohrid Trip", intention });
    expect(prompt).toContain(intention);
    expect(prompt).toMatch(/at most three/);
  });
});

describe("POST /api/projects", () => {
  async function setup() {
    const root = await tmpRoot();
    const hubDir = path.join(root, "hub");
    const brainDir = path.join(root, "luka-brain");
    const projectsRoot = path.join(root, "projects");
    await Promise.all([hubDir, brainDir].map((d) => fs.mkdir(d, { recursive: true })));
    const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
    const { app, db } = createAppServer({
      adapters: [grok],
      grokBotAdapter: grok,
      hubDir,
      brainDir,
      projectsRoot,
      extraAllowedRoots: [hubDir],
      getRemoteAddress: () => "127.0.0.1",
      ...IDENTITY
    });
    cleanups.push(async () => db.close());
    const post = (body: unknown) =>
      app.fetch(
        new Request("http://127.0.0.1:3001/api/projects", {
          method: "POST",
          headers: { host: "127.0.0.1:3001", "content-type": "application/json" },
          body: JSON.stringify(body)
        })
      );
    return { post, app, db, projectsRoot };
  }

  it("returns the registered workspace, a kickoff thread and the kickoff prompt", async () => {
    const { post, db, projectsRoot } = await setup();
    const res = await post({ intention: "Sell sourdough from a tiny bakery site" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      workspace: { id: string; name: string; path: string; kind: string };
      thread: { id: string; workspaceId: string; title: string };
      kickoffPrompt: string;
    };
    expect(body.workspace.kind).toBe("repo");
    expect(body.workspace.path.startsWith(await fs.realpath(projectsRoot))).toBe(true);
    expect(body.thread.workspaceId).toBe(body.workspace.id);
    expect(body.thread.title).toBe(`Kickoff: ${body.workspace.name}`);
    expect(body.kickoffPrompt).toContain("Sell sourdough from a tiny bakery site");
    expect(db.getWorkspace(body.workspace.id)?.path).toBe(body.workspace.path);
  });

  it("rejects an empty intention and creates nothing", async () => {
    const { post, projectsRoot } = await setup();
    const res = await post({ intention: "   " });
    expect(res.status).toBe(400);
    await expect(fs.readdir(projectsRoot)).rejects.toThrow();
  });

  it("rejects an over-long intention", async () => {
    const { post } = await setup();
    const res = await post({ intention: "x".repeat(2001) });
    expect(res.status).toBe(400);
  });

  it("starting the same idea twice gives two separate projects", async () => {
    const { post } = await setup();
    const a = (await (await post({ intention: "Tiny bakery" })).json()) as { workspace: { path: string } };
    const b = (await (await post({ intention: "Tiny bakery" })).json()) as { workspace: { path: string } };
    expect(a.workspace.path).not.toBe(b.workspace.path);
  });
});
