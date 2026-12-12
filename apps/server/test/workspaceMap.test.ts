import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type AgentAdapter,
  type AgentEvent,
  type AgentId,
  type AgentRequest,
  type AgentResponse,
  type HandoffPayload
} from "@luka-ai-hub/core";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase, type WorkspaceRecord } from "../src/db.js";
import { parseDraftLessons } from "../src/distill.js";
import { createAppServer } from "../src/server.js";
import {
  DEFAULT_ROLE_PATHS,
  RHYTHM_ROLE_PATHS,
  RolePathError,
  appendLessonLine,
  formatLessonLine,
  normalizeRolePath,
  parseLessonLine,
  parseLessonsMarkdown,
  resolveContextInjectionMode,
  rootHasAgentsMd,
  resolveWorkspaceRoles,
  shouldInjectContextBundle,
  validateRolePaths
} from "../src/workspaceMap.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function tmpDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function workspaceRecord(overrides: Partial<WorkspaceRecord>): WorkspaceRecord {
  return {
    id: "alpha",
    name: "Alpha",
    path: "/tmp/alpha",
    kind: "repo",
    defaultAgent: "claude",
    rolePaths: null,
    color: null,
    createdAt: "2026-12-06T00:00:00.000Z",
    updatedAt: "2026-12-06T00:00:00.000Z",
    ...overrides
  };
}

class ScriptedAdapter implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly stub = false;

  constructor(
    readonly id: string,
    readonly displayName: string,
    private readonly onSend: (req: AgentRequest) => Promise<AgentResponse>
  ) {}

  async available(): Promise<boolean> {
    return true;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    return this.onSend(req);
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    const res = await this.onSend(req);
    yield { type: "start", agent: this.id };
    yield { type: "delta", agent: this.id, text: res.text };
    yield { type: "done", agent: this.id, text: res.text };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return { agent: this.id, text: `handoff(${from}): ${payload.output}` };
  }
}

async function createTestApp(onSend: (req: AgentRequest) => Promise<AgentResponse>) {
  const rootDir = await tmpDir("luka-map-");
  const hubDir = path.join(rootDir, "hub");
  const brainDir = path.join(rootDir, "luka-brain");
  const projectsRoot = path.join(rootDir, "projects");
  await fs.mkdir(hubDir, { recursive: true });
  await fs.mkdir(brainDir, { recursive: true });
  await fs.mkdir(projectsRoot, { recursive: true });

  const { app, db } = createAppServer({
    adapters: [new ScriptedAdapter("claude", "Claude", onSend)],
    hubDir,
    brainDir,
    projectsRoot,
    getRemoteAddress: () => "127.0.0.1"
  });
  cleanups.push(async () => db.close());

  const req = async (pathname: string, init?: RequestInit) =>
    app.fetch(
      new Request(`http://127.0.0.1:3001${pathname}`, {
        ...init,
        headers: {
          host: "127.0.0.1:3001",
          ...(init?.body ? { "content-type": "application/json" } : {}),
          ...(init?.headers ?? {})
        }
      })
    );

  const registerRepo = async (name: string, files: Record<string, string> = {}) => {
    const repo = path.join(projectsRoot, name);
    await fs.mkdir(repo, { recursive: true });
    for (const [rel, content] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(repo, rel)), { recursive: true });
      await fs.writeFile(path.join(repo, rel), content);
    }
    const res = await req("/api/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, path: repo })
    });
    expect(res.status).toBe(201);
    const { workspace } = (await res.json()) as { workspace: { id: string; path: string } };
    return { id: workspace.id, repo: workspace.path };
  };

  return { req, db, rootDir, projectsRoot, registerRepo };
}

describe("workspace map: role paths", () => {
  it("uses hub conventions by default, the Rhythm preset for Rhythm, and a saved map over both", () => {
    expect(resolveWorkspaceRoles(workspaceRecord({}))).toEqual({
      roles: DEFAULT_ROLE_PATHS,
      source: "default"
    });
    expect(DEFAULT_ROLE_PATHS).toEqual({
      state: "STATE.md",
      handoff: null,
      decisions: "docs/decisions",
      lessons: "docs/lessons"
    });

    const rhythm = resolveWorkspaceRoles(workspaceRecord({ id: "rhythm", name: "Rhythm" }));
    expect(rhythm.source).toBe("preset");
    expect(rhythm.roles).toEqual({
      state: "docs/PROJECT_STATE.md",
      handoff: "docs/HANDOFF.md",
      decisions: "ios/DECISIONS.md",
      lessons: "docs/LESSONS.md"
    });
    for (const where of ["projects", "Desktop"]) {
      expect(
        resolveWorkspaceRoles(
          workspaceRecord({ id: "mali", path: path.join(os.homedir(), where, "MaliRitam") })
        ).roles
      ).toEqual(RHYTHM_ROLE_PATHS);
    }

    const saved = { state: "S.md", handoff: null, decisions: "D.md", lessons: "L.md" };
    expect(resolveWorkspaceRoles(workspaceRecord({ id: "rhythm", rolePaths: saved }))).toEqual({
      roles: saved,
      source: "saved"
    });

    expect(resolveWorkspaceRoles(workspaceRecord({ id: "global", kind: "brain" })).roles).toEqual({
      state: "STATE.md",
      handoff: null,
      decisions: "decisions",
      lessons: "lessons"
    });
  });

  it("normalizes relative paths and rejects ones that leave the repo", () => {
    expect(normalizeRolePath(" ./docs//LESSONS.md ", "lessons")).toBe("docs/LESSONS.md");
    expect(normalizeRolePath("docs/decisions/", "decisions")).toBe("docs/decisions");
    expect(normalizeRolePath("", "handoff")).toBeNull();
    expect(normalizeRolePath(null, "handoff")).toBeNull();

    for (const bad of [
      "../secrets.md",
      "docs/../../x.md",
      "/etc/passwd",
      "~/notes.md",
      "C:\\notes.md",
      "docs\\x.md",
      ".",
      ".git/config"
    ]) {
      expect(() => normalizeRolePath(bad, "lessons"), bad).toThrow(RolePathError);
    }
    expect(() => normalizeRolePath(42, "state")).toThrow(RolePathError);

    expect(validateRolePaths({ state: "", handoff: "", decisions: "ios/DECISIONS.md", lessons: " " })).toEqual({
      state: "STATE.md",
      handoff: null,
      decisions: "ios/DECISIONS.md",
      lessons: "docs/lessons"
    });
    expect(() => validateRolePaths("nope")).toThrow(RolePathError);
  });
});

describe("workspace map: AGENTS.md injection rule", () => {
  it("uses global-only for repos with AGENTS.md so Layer 1 Global Brain is never dropped", () => {
    expect(resolveContextInjectionMode({ workspaceKind: "repo", rootHasAgentsMd: true })).toBe("global-only");
    expect(resolveContextInjectionMode({ workspaceKind: "repo", rootHasAgentsMd: false })).toBe("full");
    expect(resolveContextInjectionMode({ workspaceKind: "brain", rootHasAgentsMd: true })).toBe("full");
    expect(
      resolveContextInjectionMode({ workspaceKind: "repo", rootHasAgentsMd: false, resumedSession: true })
    ).toBe("none");
    expect(
      resolveContextInjectionMode({ workspaceKind: "brain", rootHasAgentsMd: false, includeContext: false })
    ).toBe("none");
    expect(shouldInjectContextBundle({ workspaceKind: "repo", rootHasAgentsMd: true })).toBe(false);
    expect(shouldInjectContextBundle({ workspaceKind: "repo", rootHasAgentsMd: false })).toBe(true);
  });

  it("counts CLAUDE.md as native rules for Claude but not for Codex, which reads only AGENTS.md", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rules-file-"));
    try {
      await fs.writeFile(path.join(dir, "CLAUDE.md"), "rules\n");
      expect(await rootHasAgentsMd(dir)).toBe(true);
      expect(await rootHasAgentsMd(dir, "claude")).toBe(true);
      expect(await rootHasAgentsMd(dir, "codex")).toBe(false);
      await fs.writeFile(path.join(dir, "AGENTS.md"), "rules\n");
      expect(await rootHasAgentsMd(dir, "codex")).toBe(true);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("workspace map: lesson lines", () => {
  it("parses and formats `- YYYY-MM-DD: <mistake> → <rule>`", () => {
    expect(parseLessonLine("- 2026-12-06: Pushed to main → Always open a PR")).toEqual({
      date: "2026-12-06",
      mistake: "Pushed to main",
      rule: "Always open a PR"
    });
    expect(parseLessonLine("* 2026-12-06: Skipped lint -> Run npm run lint first")?.rule).toBe(
      "Run npm run lint first"
    );
    expect(parseLessonLine("- Pushed to main → Always open a PR")).toBeNull();
    expect(parseLessonLine("Some prose → with an arrow")).toBeNull();

    expect(
      formatLessonLine({ date: "2026-12-06", mistake: "Used a → b\nmapping", rule: "Say it plainly" })
    ).toBe("- 2026-12-06: Used a — b mapping → Say it plainly");
  });

  it("parses a lessons file into newest-first entries and ignores other lines", () => {
    const md = [
      "# Lessons",
      "",
      "Intro text.",
      "- 2026-12-01: Forgot the simulator → Boot it first",
      "- 2026-12-05: Edited main → Work on a branch",
      "- not a lesson"
    ].join("\n");
    const entries = parseLessonsMarkdown(md, "docs/LESSONS.md");
    expect(entries.map((e) => [e.date, e.title, e.lesson])).toEqual([
      ["2026-12-05", "Edited main", "Work on a branch"],
      ["2026-12-01", "Forgot the simulator", "Boot it first"]
    ]);
    expect(entries[0].path).toBe("docs/LESSONS.md");
    expect(entries[0].id).toBe("docs/LESSONS.md:5");
  });

  it("ignores lesson lines inside HTML comments (Rhythm's format example)", () => {
    const md = [
      "# Lessons",
      "",
      "<!-- Example (format is fixed: `- YYYY-MM-DD: <mistake> → <rule>`):",
      "- 2026-12-06: Edited files while still on `main` → Run `git branch --show-current` and branch before the first edit.",
      "-->",
      "- 2026-12-07: Skipped the drift check → Run check-docs-drift.py before handoff"
    ].join("\n");
    const entries = parseLessonsMarkdown(md, "docs/LESSONS.md");
    expect(entries.map((e) => e.title)).toEqual(["Skipped the drift check"]);
    expect(entries[0].id).toBe("docs/LESSONS.md:6");
  });

  it("drafts at most three well-formed lessons dated today and skips known ones", () => {
    const drafted = parseDraftLessons(
      [
        "- 2020-01-01: Ran tests in the wrong folder → Run npm test from the repo root",
        "Skipped typecheck → Run npm run typecheck before pushing",
        { mistake: "Guessed an API", rule: "Read the docs first" },
        "not a lesson at all",
        "- 2026-12-06: Pushed to main → Open a PR",
        "- 2026-12-06: Fourth → Over the cap"
      ],
      "2026-12-06",
      [{ mistake: "pushed to main", rule: "open a pr" }]
    );
    expect(drafted).toEqual([
      { date: "2026-12-06", mistake: "Ran tests in the wrong folder", rule: "Run npm test from the repo root" },
      { date: "2026-12-06", mistake: "Skipped typecheck", rule: "Run npm run typecheck before pushing" },
      { date: "2026-12-06", mistake: "Guessed an API", rule: "Read the docs first" }
    ]);
    expect(parseDraftLessons([], "2026-12-06")).toEqual([]);
    expect(parseDraftLessons("nope", "2026-12-06")).toEqual([]);
  });

  it("moves the oldest lessons past 40 to docs/archive/lessons-log.md on append (B13)", async () => {
    const root = await tmpDir("luka-lessons-cap-");
    const lines = Array.from({ length: 40 }, (_, i) => `- 2026-11-${String((i % 28) + 1).padStart(2, "0")}: old ${i} → rule ${i}`);
    await fs.mkdir(path.join(root, "docs"), { recursive: true });
    await fs.writeFile(path.join(root, "docs/LESSONS.md"), `# Lessons\n\n${lines.join("\n")}\n`);
    const res = await appendLessonLine({ root, relPath: "docs/LESSONS.md", lesson: { date: "2026-12-12", mistake: "New one", rule: "Keep it" } });
    expect(res).toMatchObject({ appended: true, archived: 1 });
    const kept = await fs.readFile(path.join(root, "docs/LESSONS.md"), "utf8");
    expect(kept).not.toContain("old 0 →");
    expect(kept).toContain("- 2026-12-12: New one → Keep it");
    expect(kept.match(/^- \d{4}/gm)).toHaveLength(40);
    const log = await fs.readFile(path.join(root, "docs/archive/lessons-log.md"), "utf8");
    expect(log).toContain("## Moved 2026-12-12\n\n- 2026-11-01: old 0 → rule 0\n");
  });

  it("appends to a lessons file with a header, a trailing newline and no duplicates", async () => {
    const root = await tmpDir("luka-lessons-");
    const lesson = { date: "2026-12-06", mistake: "Pushed to main", rule: "Open a PR" };

    const first = await appendLessonLine({ root, relPath: "docs/LESSONS.md", lesson });
    expect(first).toMatchObject({ appended: true, created: true });
    expect(await fs.readFile(path.join(root, "docs/LESSONS.md"), "utf8")).toBe(
      "# Lessons\n\n- 2026-12-06: Pushed to main → Open a PR\n"
    );

    const again = await appendLessonLine({
      root,
      relPath: "docs/LESSONS.md",
      lesson: { ...lesson, date: "2026-12-07" }
    });
    expect(again.appended).toBe(false);

    await fs.writeFile(path.join(root, "NOTES.md"), "# Lessons\n- 2026-12-01: A → B");
    await appendLessonLine({ root, relPath: "NOTES.md", lesson });
    expect(await fs.readFile(path.join(root, "NOTES.md"), "utf8")).toBe(
      "# Lessons\n- 2026-12-01: A → B\n- 2026-12-06: Pushed to main → Open a PR\n"
    );

    const outside = await tmpDir("luka-outside-");
    await fs.writeFile(path.join(outside, "LESSONS.md"), "# Elsewhere\n");
    await fs.symlink(path.join(outside, "LESSONS.md"), path.join(root, "LINK.md"));
    await expect(appendLessonLine({ root, relPath: "LINK.md", lesson })).rejects.toThrow(RolePathError);
    await expect(appendLessonLine({ root, relPath: "../x.md", lesson })).rejects.toThrow(RolePathError);
    expect(await fs.readFile(path.join(outside, "LESSONS.md"), "utf8")).toBe("# Elsewhere\n");
  });
});

describe("workspace map: persistence and API", () => {
  it("adds the role column to an existing database and keeps saved maps across restarts", async () => {
    const dir = await tmpDir("luka-db-");
    const dbPath = path.join(dir, "hub.sqlite");

    // A database from before the workspace map existed.
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL CHECK(kind IN ('brain', 'repo')),
        default_agent TEXT NOT NULL DEFAULT 'antigravity',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO workspaces VALUES ('rhythm', 'Rhythm', '/tmp/MaliRitam', 'repo', 'claude', 'now', 'now');
    `);
    legacy.close();

    const db = new HubDatabase(dbPath);
    expect(db.getWorkspace("rhythm")?.rolePaths).toBeNull();
    const roles = { state: "STATE.md", handoff: "docs/HANDOFF.md", decisions: "docs/decisions", lessons: "LESSONS.md" };
    expect(db.updateWorkspaceRolePaths("rhythm", roles)?.rolePaths).toEqual(roles);
    expect(db.updateWorkspaceRolePaths("missing", roles)).toBeNull();
    // Re-registering the same id (upsert) must not wipe the saved map.
    db.upsertWorkspace({ id: "rhythm", name: "Rhythm", path: "/tmp/MaliRitam", kind: "repo" });
    db.close();

    const reopened = new HubDatabase(dbPath);
    expect(reopened.getWorkspace("rhythm")?.rolePaths).toEqual(roles);
    expect(reopened.updateWorkspaceRolePaths("rhythm", null)?.rolePaths).toBeNull();
    reopened.close();
  });

  it("exposes, edits, validates and resets the role map through the workspace API", async () => {
    const { req, registerRepo, rootDir } = await createTestApp(async () => ({ agent: "claude", text: "ok" }));
    const { id } = await registerRepo("Rhythm");
    expect(id).toBe("rhythm");

    type WsList = { workspaces: Array<{ id: string; roles?: unknown; rolesSource?: string }> };
    const before = ((await (await req("/api/workspaces")).json()) as WsList).workspaces.find((w) => w.id === id)!;
    expect(before.rolesSource).toBe("preset");
    expect(before.roles).toEqual(RHYTHM_ROLE_PATHS);

    const saveRes = await req(`/api/workspaces/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        roles: { state: "docs/STATE.md", handoff: "", decisions: "docs/adr/", lessons: "LESSONS.md" }
      })
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as { workspace: { roles: unknown; rolesSource: string } };
    expect(saved.workspace.rolesSource).toBe("saved");
    expect(saved.workspace.roles).toEqual({
      state: "docs/STATE.md",
      handoff: null,
      decisions: "docs/adr",
      lessons: "LESSONS.md"
    });

    for (const lessons of ["../outside.md", "/etc/passwd"]) {
      const bad = await req(`/api/workspaces/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ roles: { state: "STATE.md", decisions: "docs/decisions", lessons } })
      });
      expect(bad.status).toBe(400);
    }

    // A symlink inside the repo that points outside it is refused too.
    const outside = path.join(rootDir, "outside");
    await fs.mkdir(outside, { recursive: true });
    await fs.symlink(outside, path.join(rootDir, "projects", "Rhythm", "escape"));
    const symlinkRes = await req(`/api/workspaces/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ roles: { state: "STATE.md", decisions: "docs/decisions", lessons: "escape/L.md" } })
    });
    expect(symlinkRes.status).toBe(400);

    const globalRes = await req(`/api/workspaces/global`, {
      method: "PATCH",
      body: JSON.stringify({ roles: null })
    });
    expect(globalRes.status).toBe(400);

    const resetRes = await req(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify({ roles: null }) });
    const reset = (await resetRes.json()) as { workspace: { roles: unknown; rolesSource: string } };
    expect(reset.workspace.rolesSource).toBe("preset");
    expect(reset.workspace.roles).toEqual(RHYTHM_ROLE_PATHS);
  });

  it("sets, validates and clears the optional project dot colour (ADR 0048 B1)", async () => {
    const { req, registerRepo } = await createTestApp(async () => ({ agent: "claude", text: "ok" }));
    const { id } = await registerRepo("Rhythm");
    type WsList = { workspaces: Array<{ id: string; color?: string | null }> };
    const colorOf = async () => ((await (await req("/api/workspaces")).json()) as WsList).workspaces.find((w) => w.id === id)!.color;
    expect(await colorOf()).toBeNull();

    const set = await req(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify({ color: "teal" }) });
    expect(set.status).toBe(200);
    expect(((await set.json()) as { workspace: { color: string } }).workspace.color).toBe("teal");
    expect(await colorOf()).toBe("teal");

    // Amber means "Needs you", so it is not a project colour; nor is anything made up.
    for (const color of ["amber", "#ff0000", 3]) {
      const bad = await req(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify({ color }) });
      expect(bad.status).toBe(400);
    }
    expect(await colorOf()).toBe("teal");

    const cleared = await req(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify({ color: null }) });
    expect(cleared.status).toBe(200);
    expect(await colorOf()).toBeNull();
  });
});

describe("workspace map: turns and views", () => {
  it("preserves Global Brain Layer 1 for repos with AGENTS.md while skipping duplicate Layer 2 repo files", async () => {
    const contexts: Array<string | undefined> = [];
    const { req, db, registerRepo } = await createTestApp(async (r) => {
      contexts.push(r.context);
      return { agent: "claude", text: "ok" };
    });
    const withAgents = await registerRepo("with-agents", {
      "AGENTS.md": "# Repo rules\nREPO_RULES_MARKER",
      "STATE.md": "# State\nSTATE_MARKER"
    });
    const plain = await registerRepo("plain", { "STATE.md": "# State\nPLAIN_STATE_MARKER" });

    const thread = db.createThread({ workspaceId: withAgents.id, title: "t", activeAgent: "claude" });
    db.updateThread(thread.id, { compactedSummary: "COMPACT_BRIEF_MARKER" });

    await req("/api/chat", {
      method: "POST",
      body: JSON.stringify({ workspaceId: withAgents.id, threadId: thread.id, agent: "claude", prompt: "hi", mode: "ask" })
    });
    await req("/api/chat", {
      method: "POST",
      body: JSON.stringify({ workspaceId: plain.id, agent: "claude", prompt: "hi", mode: "ask" })
    });

    expect(contexts).toHaveLength(2);
    const [agentsCtx, plainCtx] = contexts;
    expect(agentsCtx).not.toContain("STATE_MARKER");
    expect(agentsCtx).not.toContain("REPO_RULES_MARKER");
    expect(agentsCtx).toContain("GLOBAL RULES");
    expect(agentsCtx).toContain("COMPACTED SESSION HANDOFF");
    expect(agentsCtx).toContain("COMPACT_BRIEF_MARKER");
    expect(agentsCtx).toContain("HUB INTERACTIVE QUESTIONS");
    // Static Global Brain comes BEFORE volatile COMPACTED SESSION HANDOFF for KV cache stability.
    expect(agentsCtx!.indexOf("GLOBAL RULES")).toBeLessThan(agentsCtx!.indexOf("COMPACTED SESSION HANDOFF"));
    expect(plainCtx).toContain("PLAIN_STATE_MARKER");
    expect(plainCtx).toContain("HUB INTERACTIVE QUESTIONS");
  });

  it("shows file-mapped decisions as Markdown and parses lesson lines from a lessons file", async () => {
    const { req, registerRepo } = await createTestApp(async () => ({ agent: "claude", text: "ok" }));
    const decisionsMd = "# Decisions\n\n### ADR-001: Native SwiftUI\n- **Status:** Accepted\n";
    const { id } = await registerRepo("Rhythm", {
      "ios/DECISIONS.md": decisionsMd,
      "docs/LESSONS.md": "# Lessons\n\n- 2026-12-06: Pushed to main → Open a PR\n"
    });

    const dec = (await (await req(`/api/decisions?workspaceId=${id}`)).json()) as {
      decisions: unknown[];
      source: { kind: string; path: string; exists: boolean; markdown: string };
    };
    expect(dec.decisions).toEqual([]);
    expect(dec.source).toMatchObject({ kind: "file", path: "ios/DECISIONS.md", exists: true, markdown: decisionsMd });

    const les = (await (await req(`/api/lessons?workspaceId=${id}`)).json()) as {
      lessons: Array<{ title: string; lesson: string; date: string }>;
      source: { kind: string; path: string; markdown: string };
    };
    expect(les.source).toMatchObject({ kind: "file", path: "docs/LESSONS.md" });
    expect(les.lessons).toEqual([
      expect.objectContaining({ date: "2026-12-06", title: "Pushed to main", lesson: "Open a PR" })
    ]);

    // The hub never writes a parallel copy next to a file-mapped role.
    const postDecision = await req("/api/decisions", {
      method: "POST",
      body: JSON.stringify({ workspaceId: id, topic: "x", decision: "y" })
    });
    expect(postDecision.status).toBe(409);

    // A lessons file without the line format still comes back raw.
    await req(`/api/workspaces/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ roles: { ...RHYTHM_ROLE_PATHS, lessons: "ios/DECISIONS.md" } })
    });
    const raw = (await (await req(`/api/lessons?workspaceId=${id}`)).json()) as {
      lessons: unknown[];
      source: { markdown: string };
    };
    expect(raw.lessons).toEqual([]);
    expect(raw.source.markdown).toBe(decisionsMd);

    // Directory mapping keeps the record store, rooted at the mapped folder.
    const plain = await registerRepo("plain");
    const dirRes = (await (await req(`/api/lessons?workspaceId=${plain.id}`)).json()) as {
      source: { kind: string; path: string };
    };
    expect(dirRes.source).toEqual({ kind: "dir", role: "lessons", path: "docs/lessons" });
  });

  it("drafts lessons on Distill and approving one appends it to the lessons file in the thread worktree", async () => {
    let distillPrompt = "";
    const { req, db, registerRepo } = await createTestApp(async (r) => {
      if (r.prompt.includes("Distill the thread")) {
        distillPrompt = r.prompt;
        return {
          agent: "claude",
          text: JSON.stringify({
            decisions: [{ topic: "Ignored", decision: "Lives in ios/DECISIONS.md" }],
            ideas: [],
            lessons: [
              "- 2026-12-06: Pushed to main → Open a PR",
              "- 2026-12-06: Ran xcodebuild without a simulator → Boot the simulator first"
            ]
          })
        };
      }
      return { agent: "claude", text: "ok" };
    });
    const { id, repo } = await registerRepo("Rhythm", {
      "AGENTS.md": "# Rules\n",
      "docs/LESSONS.md": "# Lessons\n\n- 2026-12-01: Pushed to main → Open a PR"
    });

    const thread = db.createThread({ workspaceId: id, title: "Simulator", activeAgent: "claude" });
    db.addMessage({ threadId: thread.id, role: "user", content: "No, boot the simulator first." });

    const distillRes = await req(`/api/threads/${thread.id}/distill`, { method: "POST", body: "{}" });
    expect(distillRes.status).toBe(200);
    const { items } = (await distillRes.json()) as {
      items: Array<{ id: string; kind: string; payload: Record<string, unknown> }>;
    };
    // The decision is skipped (file-mapped) and the known lesson is not re-proposed.
    expect(items.map((i) => i.kind)).toEqual(["lesson"]);
    expect(items[0].payload).toMatchObject({
      mistake: "Ran xcodebuild without a simulator",
      rule: "Boot the simulator first"
    });
    expect(distillPrompt).toContain("- 2026-12-01: Pushed to main → Open a PR");
    expect(distillPrompt).toContain('"decisions": []');
    expect(distillPrompt).toMatch(/at most 3/);

    // No worktree yet: 409 and the item stays pending.
    const noWt = await req(`/api/review-items/${items[0].id}/approve`, { method: "POST", body: "{}" });
    expect(noWt.status).toBe(409);
    expect(((await noWt.json()) as { error: string }).error).toMatch(/no worktree/i);
    expect(db.getReviewItem(items[0].id)?.status).toBe("pending");

    // With a worktree, the edited lesson lands in the worktree's lessons file only.
    const worktree = path.join(repo, ".hub", "worktrees", thread.id);
    await fs.mkdir(worktree, { recursive: true });
    db.updateThread(thread.id, { worktreePath: worktree, worktreeBranch: "fix/simulator" });

    const okRes = await req(`/api/review-items/${items[0].id}/approve`, {
      method: "POST",
      body: JSON.stringify({ payload: { rule: "Boot the simulator before xcodebuild" } })
    });
    expect(okRes.status).toBe(200);
    const ok = (await okRes.json()) as { item: { status: string }; written: { path: string; appended: boolean } };
    expect(ok.item.status).toBe("approved");
    expect(ok.written).toMatchObject({ path: "docs/LESSONS.md", appended: true });

    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    expect(await fs.readFile(path.join(worktree, "docs/LESSONS.md"), "utf8")).toBe(
      `# Lessons\n\n- ${date}: Ran xcodebuild without a simulator → Boot the simulator before xcodebuild\n`
    );
    // The main checkout is untouched.
    expect(await fs.readFile(path.join(repo, "docs/LESSONS.md"), "utf8")).toBe(
      "# Lessons\n\n- 2026-12-01: Pushed to main → Open a PR"
    );
  });

  it("approves a legacy per-turn lesson into a folder-mapped worktree as a record", async () => {
    const { req, db, registerRepo } = await createTestApp(async () => ({ agent: "claude", text: "ok" }));
    const { id, repo } = await registerRepo("plain");
    const thread = db.createThread({ workspaceId: id, title: "t", activeAgent: "claude" });
    const worktree = path.join(repo, ".hub", "worktrees", thread.id);
    await fs.mkdir(worktree, { recursive: true });
    db.updateThread(thread.id, { worktreePath: worktree });

    const legacy = db.addReviewItem({
      workspaceId: id,
      threadId: thread.id,
      kind: "lesson",
      origin: "after_turn",
      title: "Old title",
      payload: { title: "Old title", lesson: "Old rule", context: null }
    });
    const res = await req(`/api/review-items/${legacy.id}/approve`, { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    const files = await fs.readdir(path.join(worktree, "docs", "lessons"));
    expect(files).toHaveLength(1);
    const content = await fs.readFile(path.join(worktree, "docs", "lessons", files[0]), "utf8");
    expect(content).toContain("Old title");
    expect(content).toContain("Old rule");
    await expect(fs.stat(path.join(repo, "docs", "lessons"))).rejects.toThrow();
  });
});
