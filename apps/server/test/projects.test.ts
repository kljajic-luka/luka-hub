import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  GrokBotAdapter,
  parseStateMarkdown,
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildKickoffPrompt,
  createProjectRepo,
  deriveProjectName,
  isUntouchedKickoffSeed,
  parseKickoffReply,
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

async function setup(opts: { adapters?: AgentAdapter[]; alwaysEdit?: boolean } = {}) {
  const root = await tmpRoot();
  const hubDir = path.join(root, "hub");
  const brainDir = path.join(root, "luka-brain");
  const projectsRoot = path.join(root, "projects");
  await Promise.all([hubDir, brainDir].map((d) => fs.mkdir(d, { recursive: true })));
  const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
  const { app, db } = createAppServer({
    adapters: [...(opts.adapters ?? []), grok],
    grokBotAdapter: grok,
    hubDir,
    brainDir,
    projectsRoot,
    extraAllowedRoots: [hubDir],
    alwaysEdit: opts.alwaysEdit,
    getRemoteAddress: () => "127.0.0.1",
    ...IDENTITY
  });
  cleanups.push(async () => db.close());
  const req = (urlPath: string, method = "GET", body?: unknown) =>
    app.fetch(
      new Request(`http://127.0.0.1:3001${urlPath}`, {
        method,
        headers: { host: "127.0.0.1:3001", ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      })
    );
  const post = (body: unknown) => req("/api/projects", "POST", body);
  return { post, req, app, db, projectsRoot };
}

describe("POST /api/projects", () => {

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

class ScriptedKickoffAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";

  constructor(
    readonly id: string,
    readonly displayName: string,
    private readonly replyFor: (req: AgentRequest) => string
  ) {}

  readonly stub = false;
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    return { agent: this.id, text: this.replyFor(req) };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    yield { type: "delta", agent: this.id, text: this.replyFor(req) };
    yield { type: "done", agent: this.id };
  }
  async handoff(_from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: payload.output };
  }
}

describe("kickoff plan and STATE.md sync", () => {
  it("recognizes untouched project-start seeds and rejects modified states", () => {
    const seed = seedStateMarkdown({ name: "Bakery", intention: "Tiny bakery", now: new Date(0) });
    expect(isUntouchedKickoffSeed(seed)).toBe(true);
    expect(isUntouchedKickoffSeed(seed.replace("Kickoff: turning the intention into a first plan", "Custom work"))).toBe(false);
    expect(isUntouchedKickoffSeed(`${seed}- Question?\n`)).toBe(false);
  });

  it("parses numbered sections, starting-step markers and prefers hub-questions", () => {
    const reply = [
      "1. **Done for v1:** A clean one-page bakery site with today's menu and pickup orders.",
      "2. **First three steps:**",
      "   - **Start here:** Set up the project shell and menu data",
      "   - Build the pickup order form",
      "   - Add mobile layout and confirmation screen",
      "3. **Blocking questions:**",
      "   - Prose question that hub-questions replaces"
    ].join("\n");
    const plan = parseKickoffReply(reply, [
      {
        id: "q1",
        question: "Which pickup time slots should customers pick?",
        options: [{ label: "15-minute slots", recommended: true }, { label: "Hourly" }]
      },
      {
        id: "q2",
        question: "How should new pickup orders notify you?",
        options: [{ label: "Email summary", recommended: true }, { label: "SMS" }]
      }
    ]);
    expect(plan).toEqual({
      v1: "A clean one-page bakery site with today's menu and pickup orders.",
      startingStep: "Set up the project shell and menu data",
      nextSteps: ["Build the pickup order form", "Add mobile layout and confirmation screen"],
      openQuestions: [
        "Which pickup time slots should customers pick?",
        "How should new pickup orders notify you?"
      ]
    });
  });

  it("parses markdown headings with nested numbered steps and promotes a marked step", () => {
    const reply = [
      "## 1. Done for a first version",
      "A local garden reminder app with watering schedules.",
      "",
      "## 2. First three steps",
      "1. Sketch the data model",
      "2. Initialize the web shell (Start with this)",
      "3. Add a questions and FAQ view",
      "",
      "## 3. Blocking questions",
      "- Should reminders use browser notifications? (Recommended: Yes)"
    ].join("\n");
    const plan = parseKickoffReply(reply, []);
    expect(plan).toEqual({
      v1: "A local garden reminder app with watering schedules.",
      startingStep: "Initialize the web shell",
      nextSteps: ["Sketch the data model", "Add a questions and FAQ view"],
      openQuestions: ["Should reminders use browser notifications?"]
    });
  });

  it("syncs kickoff plan into STATE.md, clears answered questions, and keeps worktrees mergeable", async () => {
    let turn = 0;
    const adapter = new ScriptedKickoffAdapter("antigravity", "Antigravity", () => {
      turn += 1;
      if (turn > 1) return "Got it — ready to build step 1.";
      return [
        "1. **Done for v1:** A simple bakery site showing today's menu and a pickup form.",
        "2. **First three steps:**",
        "   - **Start here:** Set up the menu data and page layout",
        "   - Build the pickup order form",
        "   - Polish mobile view and order confirmation",
        "",
        "```hub-questions",
        JSON.stringify([
          { id: "q1", question: "Which pickup time slots?", options: [{ label: "15m", recommended: true }, { label: "1h" }] },
          { id: "q2", question: "How should orders notify you?", options: [{ label: "Email", recommended: true }, { label: "Local" }] }
        ]),
        "```"
      ].join("\n");
    });

    const { post, req, db } = await setup({ adapters: [adapter], alwaysEdit: true });
    const created = (await (await post({ intention: "Sell sourdough from a tiny bakery site" })).json()) as {
      workspace: { id: string; path: string };
      thread: { id: string; activeAgent: string; mode: string };
      kickoffPrompt: string;
    };

    const kickoffStream = await req("/api/chat/stream", "POST", {
      threadId: created.thread.id,
      workspaceId: created.workspace.id,
      agent: created.thread.activeAgent,
      mode: created.thread.mode,
      prompt: created.kickoffPrompt
    });
    expect(kickoffStream.status).toBe(200);
    await kickoffStream.text();

    const stateAfterKickoff = await fs.readFile(path.join(created.workspace.path, "STATE.md"), "utf8");
    expect(stateAfterKickoff).toContain("> Intention: Sell sourdough from a tiny bakery site");
    expect(stateAfterKickoff).toContain("> v1: A simple bakery site showing today's menu and a pickup form.");
    const parsedKickoff = parseStateMarkdown(stateAfterKickoff);
    expect(parsedKickoff.inFlight).toEqual(["Start: Set up the menu data and page layout"]);
    expect(parsedKickoff.next).toEqual(["Build the pickup order form", "Polish mobile view and order confirmation"]);
    expect(parsedKickoff.openQuestions).toEqual(["Which pickup time slots?", "How should orders notify you?"]);
    expect((await runGit(["status", "--porcelain"], { cwd: created.workspace.path })).stdout.trim()).toBe("");

    const wsList = (await (await req("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string; gitChangedCount: number; summary: { stateHeadline: string; openQuestionsCount: number } }>;
    };
    const projectWs = wsList.workspaces.find((w) => w.id === created.workspace.id)!;
    expect(projectWs.summary.stateHeadline).toBe("Start: Set up the menu data and page layout");
    expect(projectWs.summary.openQuestionsCount).toBe(2);
    expect(projectWs.gitChangedCount).toBe(0);

    const questionMsg = db.listMessages(created.thread.id).find((m) => Array.isArray(m.metadata?.questions))!;
    const answerStream = await req("/api/chat/stream", "POST", {
      threadId: created.thread.id,
      workspaceId: created.workspace.id,
      agent: created.thread.activeAgent,
      mode: created.thread.mode,
      prompt: "1. Which pickup time slots? -> 15m\n2. How should orders notify you? -> Email",
      questionReply: { messageId: questionMsg.id, answers: { q1: "15m", q2: "Email" } }
    });
    expect(answerStream.status).toBe(200);
    await answerStream.text();

    const parsedAfterAnswers = parseStateMarkdown(await fs.readFile(path.join(created.workspace.path, "STATE.md"), "utf8"));
    expect(parsedAfterAnswers.openQuestions).toEqual([]);
    expect(parsedAfterAnswers.done).toContain("Decided: Which pickup time slots? → 15m");
    expect(parsedAfterAnswers.done).toContain("Decided: How should orders notify you? → Email");

    const updatedThread = db.getThread(created.thread.id)!;
    await fs.writeFile(path.join(updatedThread.worktreePath!, "menu.json"), "{}\n", "utf8");
    await runGit(["add", "menu.json"], { cwd: updatedThread.worktreePath! });
    await runGit(
      ["-c", `user.name=${IDENTITY.personalGitName}`, "-c", `user.email=${IDENTITY.personalGitEmail}`, "commit", "-m", "feat: add menu data"],
      { cwd: updatedThread.worktreePath! }
    );
    expect((await req("/api/git/merge", "POST", { threadId: created.thread.id })).status).toBe(200);
  });

  it("never overwrites STATE.md if the owner already edited it before kickoff completes", async () => {
    const adapter = new ScriptedKickoffAdapter("antigravity", "Antigravity", () =>
      "1. **Done for v1:** Auto v1\n2. **First three steps:**\n   - Auto step 1\n3. **Blocking questions:**\n   - Auto question?"
    );
    const { post, req } = await setup({ adapters: [adapter] });
    const created = (await (await post({ intention: "Custom plan repo" })).json()) as {
      workspace: { id: string; path: string };
      thread: { id: string; activeAgent: string };
      kickoffPrompt: string;
    };

    const customState = "# State\n\n## Done\n- My custom note\n\n## In flight\n- My own task\n\n## Next\n- My next\n\n## Open questions\n";
    await fs.writeFile(path.join(created.workspace.path, "STATE.md"), customState, "utf8");

    const streamRes = await req("/api/chat/stream", "POST", {
      threadId: created.thread.id,
      workspaceId: created.workspace.id,
      agent: created.thread.activeAgent,
      mode: "ask",
      prompt: created.kickoffPrompt
    });
    expect(streamRes.status).toBe(200);
    await streamRes.text();
    expect(await fs.readFile(path.join(created.workspace.path, "STATE.md"), "utf8")).toBe(customState);
  });
});
