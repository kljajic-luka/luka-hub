import { spawnSync } from "node:child_process";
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
  type HandoffPayload
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyKickoffPlanToState,
  buildKickoffPrompt,
  createProjectRepo,
  deriveProjectName,
  isInitialKickoffState,
  parseKickoffReply,
  resolveQuestionsInState,
  seedStateMarkdown
} from "../src/projects.js";
import { createAppServer } from "../src/server.js";
import { projectStartMetadata } from "../src/modules/runs/projectStart.js";
import { buildKickoffBuildPrompt } from "@luka-ai-hub/core/tidyFrame";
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
    // Day-1 kit artifacts are all committed cleanly.
    expect(await fs.readFile(path.join(project.path, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
    expect(await fs.readFile(path.join(project.path, "CHARTER.md"), "utf8")).toContain("Sell sourdough from a tiny bakery site");
    expect(await fs.readFile(path.join(project.path, "docs", "LESSONS.md"), "utf8")).toContain("# Lessons");
    expect(await fs.readFile(path.join(project.path, "docs", "decisions", "000-template.md"), "utf8")).toContain("## Decision");
    expect((await fs.stat(path.join(project.path, "scripts", "verify.sh"))).mode & 0o111).toBeGreaterThan(0);
    // A project without a real check must not look checked (ADR 0081): the seed fails and says what to add.
    const seeded = spawnSync("bash", ["scripts/verify.sh"], { cwd: project.path, encoding: "utf8" });
    expect(seeded.status).toBe(1);
    expect(seeded.stderr).toMatch(/no checks yet\. Add the first one to scripts\/verify\.sh/);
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
        personalGitEmail: "other@hireai.example.com"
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

describe("project start provenance", () => {
  it("never folds a pasted, edited or unrelated request into a Hub action", () => {
    const origin = { kind: "kickoff", intention: "Tiny bakery" };
    const prompt = buildKickoffPrompt({ name: "Bakery", intention: origin.intention });
    expect(projectStartMetadata(null, prompt, "Bakery", [])).toEqual({});
    expect(projectStartMetadata(origin, prompt + " extra", "Bakery", [])).toEqual({});
    expect(projectStartMetadata(origin, prompt, "Other project", [])).toEqual({});
    expect(projectStartMetadata({ ...origin, unrelated: "not public" }, prompt, "Bakery", []))
      .toEqual({ metadata: { projectStart: origin } });
  });

  it("only recognises a build request derived from an existing plan and its answers", () => {
    const origin = { kind: "build", planId: "plan" };
    const plan = { startingStep: "Publish menu", v1Summary: "Bakery", nextSteps: [] };
    const prompt = buildKickoffBuildPrompt(plan, [{ question: "Hours?", answer: "8, 9" }]);
    const card = {
      id: "plan", role: "assistant" as const, threadId: "here", content: "Ready.", agent: "claude",
      createdAt: "2026-12-16T00:00:00Z", provenance: null,
      metadata: { kickoffPlan: plan, questions: [{ id: "q", question: "Hours?" }], questionAnswers: { q: ["8", "9"] } }
    };
    expect(projectStartMetadata(origin, prompt, "Bakery", [card])).toEqual({ metadata: { projectStart: origin } });
    expect(projectStartMetadata(origin, prompt, "Bakery", [])).toEqual({});
    expect(projectStartMetadata(origin, prompt + " extra", "Bakery", [card])).toEqual({});
  });
});

describe("POST /api/projects", () => {
  async function setup(offline = false) {
    const root = await tmpRoot();
    const hubDir = path.join(root, "hub");
    const brainDir = path.join(root, "luka-brain");
    const projectsRoot = path.join(root, "projects");
    await Promise.all([hubDir, brainDir].map((d) => fs.mkdir(d, { recursive: true })));
    const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
    if (offline) grok.available = async () => false;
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

  it("refuses an unavailable manual teammate before making a repo or a thread", async () => {
    const { post, projectsRoot } = await setup(true);
    const response = await post({ intention: "Tiny bakery", defaultAgent: "grok" });
    expect(response.status).toBe(409);
    expect(await fs.readdir(projectsRoot).catch(() => [])).toEqual([]);
  });

  it("honours an explicit defaultAgent and rejects unknown agents", async () => {
    const { post, projectsRoot } = await setup();
    const bad = await post({ intention: "Tiny bakery", defaultAgent: "bogus" });
    expect(bad.status).toBe(400);
    await expect(fs.readdir(projectsRoot)).rejects.toThrow();

    const ok = await post({ intention: "Tiny bakery", defaultAgent: "grok" });
    expect(ok.status).toBe(201);
    const body = (await ok.json()) as {
      workspace: { defaultAgent: string };
      thread: { activeAgent: string };
    };
    expect(body.workspace.defaultAgent).toBe("grok");
    expect(body.thread.activeAgent).toBe("grok");
  });
});

describe("kickoff STATE.md sync", () => {
  it("parses numbered markdown headings, marked starting step, and card questions", () => {
    const reply = `### 1. Done for a first version
A single-page site for Tiny Bakery with today's sourdough menu and pickup requests.

### 2. First three steps
1. **Start here:** Scaffold \`index.html\`, styles, and \`menu.json\`.
2. Build the pickup order form with time-slot selection.
3. Polish mobile layout and test an order submission.

### 3. Blocking questions
See the question cards below.`;

    const plan = parseKickoffReply(reply, [
      { question: "How should pickup orders reach you?" },
      { question: "What pickup hours should be selectable?" }
    ]);
    expect(plan).toEqual({
      v1Summary: "A single-page site for Tiny Bakery with today's sourdough menu and pickup requests.",
      startingStep: "Scaffold `index.html`, styles, and `menu.json`.",
      nextSteps: [
        "Build the pickup order form with time-slot selection.",
        "Polish mobile layout and test an order submission."
      ],
      openQuestions: [
        "How should pickup orders reach you?",
        "What pickup hours should be selectable?"
      ]
    });
  });

  it("handles a middle step marked as start and falls back to inline questions", () => {
    const reply = `1. **Done for v1:** A habit tracker in localStorage with a 7-day streak bar.

2. **First three steps:**
   - Sketch the habit data model
   - Build the daily check-in list *(start with this)*
   - Add the 7-day streak summary

3. **Questions:**
- Should habits reset at midnight local time?
- Do you want preset starter habits?`;

    expect(parseKickoffReply(reply, [])).toEqual({
      v1Summary: "A habit tracker in localStorage with a 7-day streak bar.",
      startingStep: "Build the daily check-in list",
      nextSteps: ["Sketch the habit data model", "Add the 7-day streak summary"],
      openQuestions: ["Should habits reset at midnight local time?", "Do you want preset starter habits?"]
    });
  });

  it("applies kickoff plan only to seeded STATE.md and resolves answered questions", () => {
    const seeded = seedStateMarkdown({ name: "Bakery", intention: "Tiny bakery site", now: new Date(0) });
    expect(isInitialKickoffState(seeded)).toBe(true);

    const updated = applyKickoffPlanToState(
      seeded,
      {
        v1Summary: "One-page bakery menu and pickup form.",
        startingStep: "Create menu.json and index.html",
        nextSteps: ["Add pickup form", "Test on mobile"],
        openQuestions: ["How should pickup orders reach you?", "Which pickup days are open?"]
      },
      new Date("2026-12-08T12:00:00.000Z")
    );
    expect(updated).toContain("> Intention: Tiny bakery site");
    expect(updated).toContain("> First version: One-page bakery menu and pickup form.");
    expect(isInitialKickoffState(updated!)).toBe(false);
    expect(parseStateMarkdown(updated!)).toMatchObject({
      done: ["Project created in Luka Hub", "Kickoff plan drafted"],
      inFlight: ["Create menu.json and index.html"],
      next: ["Add pickup form", "Test on mobile"],
      openQuestions: ["How should pickup orders reach you?", "Which pickup days are open?"]
    });

    // Never overwrites a STATE.md that already moved past the initial seed.
    expect(
      applyKickoffPlanToState(updated!, { v1Summary: "X", startingStep: "Y", nextSteps: [], openQuestions: [] })
    ).toBeNull();

    // Resolving one question keeps the other open and records the decision.
    const afterOne = resolveQuestionsInState(
      updated!,
      [{ question: "How should pickup orders reach you?", answer: "Email me each order" }],
      new Date("2026-12-08T12:05:00.000Z")
    );
    expect(parseStateMarkdown(afterOne!)).toMatchObject({
      openQuestions: ["Which pickup days are open?"],
      done: [
        "Project created in Luka Hub",
        "Kickoff plan drafted",
        "Decided: How should pickup orders reach you? -> Email me each order"
      ]
    });
    expect(resolveQuestionsInState(afterOne!, [{ question: "Unrelated question?", answer: "Yes" }])).toBeNull();
  });

  it("syncs kickoff plan to STATE.md after /api/chat/stream and clears open questions when answered", async () => {
    const root = await tmpRoot();
    const hubDir = path.join(root, "hub");
    const brainDir = path.join(root, "luka-brain");
    const projectsRoot = path.join(root, "projects");
    await Promise.all([hubDir, brainDir].map((d) => fs.mkdir(d, { recursive: true })));

    let failNext = false;
    const questionsJson = JSON.stringify([
      {
        id: "q1",
        question: "How should pickup orders reach you?",
        options: [{ label: "Email me", recommended: true }, { label: "Save to Google Sheet" }]
      }
    ]);
    const scriptedReply = `### 1. Done for a first version
A clean sourdough menu page with a pickup order request form.

### 2. First three steps
1. **Start here:** Build \`index.html\` and \`menu.json\`.
2. Add the pickup order form.
3. Check mobile responsiveness.

\`\`\`hub-questions
${questionsJson}
\`\`\``;

    const adapter: AgentAdapter = {
      id: "antigravity",
      displayName: "Antigravity",
      stub: false,
      capabilities: ["code", "chat"],
      mode: "mock",
      available: async () => true,
      send: async () => ({ agent: "antigravity", text: scriptedReply }),
      async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
        yield { type: "start", agent: "antigravity" };
        if (failNext) {
          yield { type: "error", agent: "antigravity", error: "Temporary outage" };
          return;
        }
        const text = req.prompt.includes("How should pickup orders reach you?")
          ? "Great, I'll send pickup orders to your email and start building step 1."
          : scriptedReply;
        yield { type: "delta", agent: "antigravity", text };
        yield { type: "done", agent: "antigravity", text };
      },
      handoff: async (_from: AgentId, payload: HandoffPayload) => ({ agent: "antigravity", text: payload.output })
    };

    const grok = new GrokBotAdapter({ hubDir, webhookUrl: "" });
    const { app, db } = createAppServer({
      adapters: [adapter, grok],
      grokBotAdapter: grok,
      hubDir,
      brainDir,
      projectsRoot,
      extraAllowedRoots: [hubDir],
      alwaysEdit: true,
      getRemoteAddress: () => "127.0.0.1",
      ...IDENTITY
    });
    cleanups.push(async () => db.close());

    const reqJson = (urlPath: string, body?: unknown) =>
      app.fetch(
        new Request(`http://127.0.0.1:3001${urlPath}`, {
          method: body ? "POST" : "GET",
          headers: body
            ? { host: "127.0.0.1:3001", "content-type": "application/json" }
            : { host: "127.0.0.1:3001" },
          ...(body ? { body: JSON.stringify(body) } : {})
        })
      );

    const createRes = await reqJson("/api/projects", { intention: "Tiny sourdough bakery website" });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      workspace: { id: string; path: string };
      thread: { id: string; workspaceId: string };
      kickoffPrompt: string;
    };

    // Failed kickoff turn must leave the initial seed intact.
    failNext = true;
    await (await reqJson("/api/chat/stream", {
      agent: "antigravity",
      threadId: created.thread.id,
      workspaceId: created.workspace.id,
      prompt: created.kickoffPrompt
    })).text();
    expect(isInitialKickoffState(await fs.readFile(path.join(created.workspace.path, "STATE.md"), "utf8"))).toBe(true);

    // Retry succeeds and syncs the kickoff plan + open question into STATE.md.
    failNext = false;
    const kickoffSseText = await (await reqJson("/api/chat/stream", {
      agent: "antigravity",
      threadId: created.thread.id,
      workspaceId: created.workspace.id,
      prompt: created.kickoffPrompt,
      projectStart: { kind: "kickoff", intention: "Tiny sourdough bakery website" }
    })).text();
    const turns = db.listMessages(created.thread.id).filter((m) => m.role === "user");
    expect(turns[0]?.metadata?.projectStart).toBeUndefined();
    expect(turns[1]?.content).toBe(created.kickoffPrompt);
    expect(turns[1]?.metadata?.projectStart).toEqual({ kind: "kickoff", intention: "Tiny sourdough bakery website" });
    expect(kickoffSseText).toContain('"kickoffPlan":{"v1Summary":"A clean sourdough menu page with a pickup order request form."');

    const stateAfterKickoff = await fs.readFile(path.join(created.workspace.path, "STATE.md"), "utf8");
    const parsedAfterKickoff = parseStateMarkdown(stateAfterKickoff);
    expect(parsedAfterKickoff.inFlight).toEqual(["Build `index.html` and `menu.json`."]);
    expect(parsedAfterKickoff.next).toEqual(["Add the pickup order form.", "Check mobile responsiveness."]);
    expect(parsedAfterKickoff.openQuestions).toEqual(["How should pickup orders reach you?"]);

    // Main repo and idle kickoff worktree stay clean and synced.
    expect((await runGit(["status", "--porcelain"], { cwd: created.workspace.path })).stdout.trim()).toBe("");
    const updatedThread = db.getThread(created.thread.id);
    expect(updatedThread?.worktreePath).toBeTruthy();
    expect(await fs.readFile(path.join(updatedThread!.worktreePath!, "STATE.md"), "utf8")).toBe(stateAfterKickoff);

    const readWsSummary = async () => {
      const data = (await (await reqJson("/api/workspaces")).json()) as {
        workspaces: Array<{ id: string; summary: { stateHeadline: string; openQuestionsCount: number } }>;
      };
      return data.workspaces.find((w) => w.id === created.workspace.id)!.summary;
    };
    expect(await readWsSummary()).toMatchObject({
      stateHeadline: "Build `index.html` and `menu.json`.",
      openQuestionsCount: 1
    });

    // Answer the kickoff question card via /api/chat/stream.
    const questionMsg = db.listMessages(created.thread.id).find((m) => Array.isArray(m.metadata?.questions));
    expect(questionMsg).toBeTruthy();
    expect(questionMsg?.metadata?.kickoffPlan).toEqual({
      v1Summary: "A clean sourdough menu page with a pickup order request form.",
      startingStep: "Build `index.html` and `menu.json`.",
      nextSteps: ["Add the pickup order form.", "Check mobile responsiveness."],
      // Where the hub wrote it, so the card says so (Session 13, F34).
      savedTo: "STATE.md"
    });
    await (await reqJson("/api/chat/stream", {
      agent: "antigravity",
      threadId: created.thread.id,
      workspaceId: created.workspace.id,
      prompt: "1. How should pickup orders reach you? -> Email me",
      questionReply: { messageId: questionMsg!.id, answers: { q1: "Email me" } }
    })).text();

    const parsedAfterAnswer = parseStateMarkdown(await fs.readFile(path.join(created.workspace.path, "STATE.md"), "utf8"));
    expect(parsedAfterAnswer.openQuestions).toEqual([]);
    expect(parsedAfterAnswer.done).toContain("Decided: How should pickup orders reach you? -> Email me");
    expect((await readWsSummary()).openQuestionsCount).toBe(0);

    // The same answer in a repo whose state is generated (ADR 0068) closes the item file instead.
    const pointer = "# State\n\n<!-- state: generated from docs/state -->\n";
    const question = path.join(created.workspace.path, "docs/state/questions/orders.md");
    await fs.mkdir(path.dirname(question), { recursive: true });
    await fs.writeFile(question, "How should pickup orders reach you?\n");
    await fs.writeFile(path.join(created.workspace.path, "STATE.md"), pointer);
    expect((await readWsSummary()).openQuestionsCount).toBe(1);
    const card = db.addMessage({ threadId: created.thread.id, role: "assistant", agent: "antigravity", content: "One question.", metadata: { questions: questionMsg!.metadata!.questions } });
    expect((await reqJson(`/api/messages/${card.id}/answers`, { answers: { q1: "Email me" } })).status).toBe(200);
    expect(await fs.readFile(path.join(created.workspace.path, "STATE.md"), "utf8")).toBe(pointer);
    await expect(fs.access(question)).rejects.toThrow();
    expect(await fs.readFile(path.join(created.workspace.path, "docs/archive/state-log.md"), "utf8")).toContain("Decided: How should pickup orders reach you? -> Email me");
  });
});
