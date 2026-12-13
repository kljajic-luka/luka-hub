import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentAdapter, AgentEvent, AgentRequest, AgentResponse, TidyRefs } from "@luka-ai-hub/core";
import { createAppServer } from "../src/server.js";
import { adrNumberOfPath, parseMarkdown, stripInvisible, supersededByStatus, supersedesWhole } from "../src/tidy/indexParse.js";
import { groundTidy, mentionPhrases, resolveTidyRefPaths, typedAdrNumbers } from "../src/tidy/grounding.js";
import { TIDY_SENTINEL } from "../src/tidy/cleanPrompt.js";
import { guardTidy } from "../src/tidy/guard.js";
import { runTidyClean, type TidyCleanRunner, type TidyStreamEvent } from "../src/tidy/stream.js";
import { TidyIndex } from "../src/tidy/tidyIndex.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function tmp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-tidy-index-"));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function write(root: string, file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), text);
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, stdio: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });

const adr = (title: string, status: string, body: string) => `# ${title}\n\n- Date: 2026-12-01\n- Status: ${status}\n\n## Context\n\n${body}\n`;

/** A made-up repository in the hub's shape: one file per record. */
const HUB_FILES: Record<string, string> = {
  "STATE.md": "# State\n\nWhat is in flight.\n",
  "docs/adr/0023-composer-edge-buddy.md": adr("0023. Composer-edge buddy", "Accepted", "A small companion lives on the composer."),
  "docs/adr/0031-reading-edge.md": adr("0031. The reading edge", "Accepted (built)", "A new prompt is placed near the top and the answer grows below it."),
  "docs/adr/0055-window-kickoff.md": "# ADR 0055: Opt-in window kickoff\n\n- [ADR 0056](0056-spend-cap.md) supersedes prompt dispatch.\n",
  "docs/adr/0056-spend-cap.md": "# 0056. A hard cap on quota prompts\n\nAccepted 2026-12-12. Supersedes the dispatch and spending confirmation in [ADR 0055](0055-window-kickoff.md).\n",
  "docs/adr/0059-quota-kickoff.md": "# 0059. Start idle windows without reserves\n\nAccepted by Luka. Supersedes ADR 0056 and the reserve thresholds in ADRs 0024 and 0055.\n",
  "docs/adr/0060-hidden.md": adr("0060. Re​connect ‮evil‬", "Accepted", "Zero width and bi​di characters hide here."),
  "server/promptTidy.ts": "export {};\n",
  "web/utils/promptTidy.ts": "export {};\n",
  "web/composer/TidyRow.tsx": "export {};\n",
  "docs/research/tidy/ledger.md": "# Tidy ledger\n\nRows for the tidy research.\n",
  "docs/research/changes/ledger.md": "# Changes ledger\n\nRows for the changes view research.\n",
  "private/diary.md": "# Diary of the reading edge\n",
  "assets/reading-edge.png": "png"
};

/** A made-up repository in Rhythm's shape: one decision log with many records. */
const RHYTHM_FILES: Record<string, string> = {
  "docs/README.md": "# Docs\n\nIndex of the docs.\n",
  "ios/DECISIONS.md": [
    "# Architecture Decision Records",
    "",
    "### ADR-004: Backup exclusion",
    "- **Status:** Active — the primary half superseded by `ADR-032`",
    "- **Decision:** Keep the database out of backups.",
    "",
    "### ADR-007: One tap capture",
    "- **Status:** Superseded by ADR-031",
    "- **Decision:** A tap logs a feed.",
    "",
    "### ADR-031 — The reading edge of the night log",
    "- **Status:** Accepted (Active)",
    "- **Decision:** The newest entry sits where the eye lands at 3 a.m.",
    ""
  ].join("\n")
};

async function repo(files: Record<string, string>): Promise<{ root: string; index: TidyIndex }> {
  const root = await tmp();
  for (const [file, text] of Object.entries(files)) await write(root, file, text);
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  const index = new TidyIndex(root, path.join(await tmp(), "index.sqlite"));
  await index.refresh();
  return { root, index };
}

const refsOf = (refs: TidyRefs) => ({
  refs: refs.refs.map((r) => r.path),
  superseded: refs.superseded.map((r) => [r.path, r.by?.path ?? null]),
  choices: refs.choices.map((c) => c.options.map((o) => o.path))
});

describe("what the index reads out of a file", () => {
  it("takes the title, the status line and the first paragraph, without the record number", () => {
    const [doc] = parseMarkdown("docs/adr/0031-x.md", adr("ADR 0031 — The reading edge", "Accepted (built)", "It **lands** [here](x.md)."));
    expect(doc).toMatchObject({ title: "The reading edge", status: "Accepted (built)", superseded: false, paragraph: "It lands here." });
    expect(parseMarkdown("a.md", "no heading\n")[0]).toMatchObject({ title: "a", paragraph: "no heading", adr: null });
    expect(adrNumberOfPath("docs/adr/0031-x.md")).toBe(31);
    expect(adrNumberOfPath("decisions/7_x.md")).toBe(7);
    expect(adrNumberOfPath("docs/ideas/2026-12-12-plan.md")).toBeNull();
  });

  it("calls a record superseded only when all of it was replaced", () => {
    expect(supersededByStatus("Superseded by ADR 0059")).toEqual({ superseded: true, by: 59 });
    expect(supersededByStatus("Accepted. Superseded by ADR-031.")).toEqual({ superseded: true, by: 31 });
    expect(supersededByStatus("superseded")).toEqual({ superseded: true, by: null });
    for (const partial of [
      "Accepted (partially superseded by [ADR 0018](0018.md): the drop-in)",
      "Accepted. Decision 1 and Path C superseded by ADR 0013 (three accounts)",
      "Active — the primary half superseded by `ADR-032`",
      "Accepted (Visual, motion, and Home summary clauses superseded by `ADR-024`)",
      "Accepted (builds on and supersedes the visual clauses of ADR-010)"
    ]) {
      expect(supersededByStatus(partial).superseded, partial).toBe(false);
    }
  });

  it("reads which records a newer one replaced as a whole", () => {
    expect(supersedesWhole("Supersedes ADR 0056 and the reserve thresholds in ADRs 0024, 0032.")).toEqual([56]);
    expect(supersedesWhole("Accepted. Supersedes [ADR 0056](0056.md).")).toEqual([56]);
    for (const partial of [
      "Supersedes the dispatch and spending confirmation in [ADR 0055](0055.md).",
      "Accepted — supersedes draft defaults in ADR-0001",
      "Supersedes ADR 0047 decision 6.",
      "Amends ADR 0047, and replaces its slices 2 and 3."
    ]) {
      expect(supersedesWhole(partial), partial).toEqual([]);
    }
  });

  it("gives each record of a decision log its own row", () => {
    const records = parseMarkdown("ios/DECISIONS.md", RHYTHM_FILES["ios/DECISIONS.md"]);
    expect(records.map((r) => [r.anchor ?? "", r.adr, r.superseded])).toEqual([
      ["", null, false],
      ["ADR-004", 4, false],
      ["ADR-007", 7, true],
      ["ADR-031", 31, false]
    ]);
    // One heading about a record is a note, not a log.
    expect(parseMarkdown("a.md", "# Notes\n\n## ADR 7: why\n\nText.\n")).toHaveLength(1);
  });

  it("strips zero-width and bidi characters", () => {
    expect(stripInvisible("Re​con‮nect﻿")).toBe("Reconnect");
  });
});

describe("tidy_index", () => {
  it("indexes tracked files only, without private notes, and cleans what it stores", async () => {
    const { root, index } = await repo(HUB_FILES);
    await write(root, "docs/untracked.md", "# Untracked\n");
    await index.refresh();
    expect(index.files()).toContain("docs/adr/0031-reading-edge.md");
    expect(index.files()).not.toContain("private/diary.md");
    expect(index.files()).not.toContain("docs/untracked.md");
    expect(index.get("docs/adr/0031-reading-edge.md")).toMatchObject({ label: "ADR 0031", title: "The reading edge", superseded: false });
    expect(index.get("docs/adr/0060-hidden.md")?.title).toBe("Reconnect evil");
    expect(index.get("web/composer/TidyRow.tsx")?.label).toBe("TidyRow.tsx");
    // Two files with one name are told apart by their folder.
    expect(index.get("docs/research/tidy/ledger.md")?.label).toBe("tidy/ledger.md");
    // Assets are never a candidate for a vague mention.
    expect(index.search(["reading", "edge"], { limit: 10 }).map((h) => h.doc.path)).not.toContain("assets/reading-edge.png");
  });

  it("marks what a newer record replaced, even when the old one does not say so", async () => {
    const { index } = await repo(HUB_FILES);
    expect(index.get("docs/adr/0056-spend-cap.md")).toMatchObject({ superseded: true, replacedBy: "docs/adr/0059-quota-kickoff.md" });
    expect(index.get("docs/adr/0055-window-kickoff.md")?.superseded).toBe(false);
    const rhythm = await repo(RHYTHM_FILES);
    expect(rhythm.index.get("ios/DECISIONS.md#ADR-007")).toMatchObject({ superseded: true, replacedBy: "ios/DECISIONS.md#ADR-031", label: "ADR-007" });
    expect(rhythm.index.get("ios/DECISIONS.md#ADR-004")?.superseded).toBe(false);
  });

  it("follows the files: a change, a touch and a delete", async () => {
    const { root, index } = await repo(HUB_FILES);
    const file = "docs/adr/0031-reading-edge.md";
    await write(root, file, adr("0031. The landing line", "Superseded by ADR 0059", "Moved."));
    await index.refresh();
    expect(index.get(file)).toMatchObject({ title: "The landing line", superseded: true });
    expect(index.search(["landing"], { limit: 3 })[0]?.doc.path).toBe(file);
    const later = new Date(Date.now() + 60_000);
    await fs.utimes(path.join(root, file), later, later);
    await index.refresh();
    expect(index.get(file)?.title).toBe("The landing line");
    git(root, "rm", "-q", "-f", file);
    await index.refresh();
    expect(index.get(file)).toBeNull();
    expect(index.search(["landing"], { limit: 3 })).toEqual([]);
  });

  it("is rebuilt the same after its file is deleted", async () => {
    const root = await tmp();
    for (const [file, text] of Object.entries(RHYTHM_FILES)) await write(root, file, text);
    git(root, "init", "-q");
    git(root, "add", "-A");
    const dbPath = path.join(await tmp(), "index.sqlite");
    for (let i = 0; i < 2; i++) {
      const index = new TidyIndex(root, dbPath);
      await index.refresh();
      expect(index.byAdr(31).map((d) => d.path)).toEqual(["ios/DECISIONS.md#ADR-031"]);
      await fs.rm(dbPath);
    }
  });
});

describe("the pre-pass", () => {
  it("reads typed record numbers and the words around a naming word", () => {
    expect(typedAdrNumbers("see ADR-0061, adr 7 and ADRs 24 and 25, then ADR 9 and 2 chips").map((a) => a.number)).toEqual([61, 7, 24, 25, 9]);
    expect(mentionPhrases("um make the reading edge ADR thing faster").map((p) => p.terms)).toEqual([["reading", "edge"]]);
    // Each naming word takes the telling words beside it, never another naming word.
    expect(mentionPhrases("check the ledger for tidy research").map((p) => p.terms)).toEqual([["tidy", "ledger"], ["tidy"]]);
  });

  it("puts the reading edge record first on the shortlist, in both layouts", async () => {
    for (const [files, expected] of [
      [HUB_FILES, "docs/adr/0031-reading-edge.md"],
      [RHYTHM_FILES, "ios/DECISIONS.md#ADR-031"]
    ] as const) {
      const { index } = await repo(files);
      const g = groundTidy(index, "um so make the the reading edge ADR thing faster, you know");
      expect(g.shortlist[0]?.path).toBe(expected);
      expect(g.shortlist.length).toBeLessThanOrEqual(8);
      expect(refsOf(g.resolve([{ said: "the reading edge ADR", path: expected }])).refs).toEqual([expected]);
    }
  });

  it("makes a typed number or file name a chip at once, and asks when two files answer", async () => {
    const { index } = await repo(HUB_FILES);
    expect(refsOf(groundTidy(index, "do what ADR 31 says and update STATE.md and TidyRow").exact)).toEqual({
      refs: ["docs/adr/0031-reading-edge.md", "STATE.md", "web/composer/TidyRow.tsx"],
      superseded: [],
      choices: []
    });
    const two = groundTidy(index, "fix promptTidy.ts");
    expect(two.exact.refs).toEqual([]);
    expect(two.exact.choices[0]).toMatchObject({ id: "r1", said: "promptTidy.ts" });
    expect(refsOf(two.exact).choices[0].sort()).toEqual(["server/promptTidy.ts", "web/utils/promptTidy.ts"]);
    expect(refsOf(groundTidy(index, "open web/utils/promptTidy.ts").exact).refs).toEqual(["web/utils/promptTidy.ts"]);
    expect(refsOf(groundTidy(index, "see ADR 999 and missing.ts").exact)).toEqual({ refs: [], superseded: [], choices: [] });
  });

  it("shows a replaced record as superseded and never references it", async () => {
    const { index } = await repo(HUB_FILES);
    const typed = groundTidy(index, "what did ADR 56 cap?");
    expect(refsOf(typed.exact)).toEqual({ refs: [], superseded: [["docs/adr/0056-spend-cap.md", "docs/adr/0059-quota-kickoff.md"]], choices: [] });
    const vague = groundTidy(index, "what did the spend cap decision say");
    expect(vague.shortlist.find((e) => e.path === "docs/adr/0056-spend-cap.md")?.status).toBe("superseded by ADR 0059");
    expect(refsOf(vague.resolve([{ said: "the spend cap decision", path: "docs/adr/0056-spend-cap.md" }]))).toEqual({
      refs: [],
      superseded: [["docs/adr/0056-spend-cap.md", "docs/adr/0059-quota-kickoff.md"]],
      choices: []
    });
    // Sending it anyway is dropped too.
    expect(resolveTidyRefPaths(index, ["docs/adr/0056-spend-cap.md", "docs/adr/0031-reading-edge.md", "../etc/passwd"]).map((r) => r.path)).toEqual([
      "docs/adr/0031-reading-edge.md"
    ]);
  });

  it("drops a pick that is made up, gone, or answers words he never said", async () => {
    const { root, index } = await repo(HUB_FILES);
    const g = groundTidy(index, "tidy the composer edge buddy, and ADR 31");
    const picks = [
      { said: "the composer edge buddy", path: "docs/adr/0999-nothing.md" },
      { said: "the quota kickoff record", path: "docs/adr/0059-quota-kickoff.md" },
      { said: "ADR 31", path: "docs/adr/0023-composer-edge-buddy.md" },
      { said: "composer edge buddy", path: "docs/adr/0023-composer-edge-buddy.md" }
    ];
    expect(refsOf(g.resolve(picks)).refs).toEqual(["docs/adr/0031-reading-edge.md", "docs/adr/0023-composer-edge-buddy.md"]);
    await fs.rm(path.join(root, "docs/adr/0023-composer-edge-buddy.md"));
    expect(refsOf(g.resolve(picks)).refs).toEqual(["docs/adr/0031-reading-edge.md"]);
  });

  it("asks which one when the model gives two files for the same words", async () => {
    const { index } = await repo(HUB_FILES);
    const g = groundTidy(index, "add a row to the research ledger");
    const resolved = g.resolve([
      { said: "the research ledger", path: "docs/research/tidy/ledger.md" },
      { said: "the research ledger", path: "docs/research/changes/ledger.md" }
    ]);
    expect(resolved.refs).toEqual([]);
    expect(resolved.choices).toMatchObject([{ said: "the research ledger", options: [{ label: "tidy/ledger.md" }, { label: "changes/ledger.md" }] }]);
  });

  it("is what the guard's unknown-path check reads", async () => {
    const { index } = await repo(HUB_FILES);
    const hits = guardTidy({ original: "fix the tidy row", cleaned: "Fix web/composer/TidyRow.tsx and web/composer/Nope.tsx.", repoFiles: index.files() });
    expect(hits).toEqual([{ kind: "unknown_path", token: "web/composer/Nope.tsx" }]);
  });
});

/** A runner that answers with a fixed reply, in two pieces. */
const runner = (reply: string): TidyCleanRunner => ({
  id: "claude",
  name: "Claude Sonnet",
  run: async (call) => {
    call.onText(reply.slice(0, 10));
    call.onText(reply.slice(10));
    return { text: reply };
  }
});

describe("the stream with grounding", () => {
  it("sends code's own hits before the first word and the checked set after it", async () => {
    const { index } = await repo(HUB_FILES);
    const text = "do ADR 23 for the reading edge ADR too";
    const trailer = { kind: "execute", ambition: "solid", refs: [{ said: "the reading edge ADR", path: "docs/adr/0031-reading-edge.md" }], questions: [] };
    const events: TidyStreamEvent[] = [];
    let user = "";
    const reply = runner(`Do ADR 23 for the reading edge ADR too.\n${TIDY_SENTINEL}\n${JSON.stringify(trailer)}`);
    await runTidyClean({
      text,
      grounding: groundTidy(index, text),
      runners: [{ ...reply, run: (call) => ((user = call.user), reply.run(call)) }],
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
      repoFiles: index.files()
    });
    expect(events.map((e) => e.event)).toEqual(["refs", "runner", "delta", "delta", "trailer", "guard", "refs", "done"]);
    const [first, last] = events.filter((e) => e.event === "refs").map((e) => e.data as TidyRefs);
    expect(refsOf(first).refs).toEqual(["docs/adr/0023-composer-edge-buddy.md"]);
    expect(refsOf(last).refs).toEqual(["docs/adr/0023-composer-edge-buddy.md", "docs/adr/0031-reading-edge.md"]);
    expect(user).toContain("<shortlist>");
    expect(user).toContain("docs/adr/0031-reading-edge.md | The reading edge | Accepted");
    // What he typed is already a chip and not asked about again.
    expect(user).not.toContain("docs/adr/0023-composer-edge-buddy.md |");
  });
});

/** Answers Tidy up's call with the pick, and records every turn it is asked to run. */
class Engine implements AgentAdapter {
  readonly capabilities = ["code", "chat"] as const;
  readonly mode = "mock";
  readonly requests: AgentRequest[] = [];
  reply = "ok";
  constructor(readonly id: string, readonly displayName: string) {}
  get stub(): boolean {
    return false;
  }
  async available(): Promise<boolean> {
    return true;
  }
  async send(req: AgentRequest): Promise<AgentResponse> {
    this.requests.push(req);
    return { agent: this.id, text: this.reply };
  }
  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    this.requests.push(req);
    yield { type: "start", agent: this.id };
    yield { type: "done", agent: this.id, text: this.reply };
  }
}

describe("references through the hub", () => {
  async function hub() {
    const rootDir = await tmp();
    for (const d of ["hub", "luka-brain", "projects/rhythm"]) await fs.mkdir(path.join(rootDir, d), { recursive: true });
    const project = path.join(rootDir, "projects/rhythm");
    for (const [file, text] of Object.entries(HUB_FILES)) await write(project, file, text);
    git(project, "init", "-q", "-b", "main");
    git(project, "add", "-A");
    const claude = new Engine("claude", "Claude Code");
    const agy = new Engine("antigravity", "Antigravity");
    const { app, db } = createAppServer({
      adapters: [claude, agy],
      hubDir: path.join(rootDir, "hub"),
      brainDir: path.join(rootDir, "luka-brain"),
      projectsRoot: path.join(rootDir, "projects"),
      getRemoteAddress: () => "127.0.0.1",
      tidy: { cwd: path.join(rootDir, "tidy") }
    });
    cleanups.push(async () => db.close());
    const post = (pathname: string, body: unknown) =>
      app.fetch(
        new Request(`http://127.0.0.1:3001${pathname}`, {
          method: "POST",
          headers: { "content-type": "application/json", host: "127.0.0.1:3001" },
          body: JSON.stringify(body)
        })
      );
    const workspaceId = ((await (await post("/api/workspaces", { path: project })).json()) as { workspace: { id: string } }).workspace.id;
    const newThread = async () =>
      ((await (await post("/api/threads", { workspaceId, title: "T", mode: "ask" })).json()) as { thread: { id: string } }).thread.id;
    return { db, claude, agy, post, workspaceId, newThread };
  }

  const frames = (body: string) =>
    body
      .split("\n\n")
      .filter(Boolean)
      .map((block) => ({ event: /^event: (.+)$/m.exec(block)![1], data: JSON.parse(/^data: (.+)$/m.exec(block)![1]) }));

  it("streams the checked references of the thread's workspace", async () => {
    const h = await hub();
    h.claude.reply = `Make the reading edge ADR thing faster.\n${TIDY_SENTINEL}\n{"kind":"execute","ambition":"solid","refs":[{"said":"the reading edge ADR","path":"docs/adr/0031-reading-edge.md"}],"questions":[]}`;
    const res = await h.post("/api/prompt/tidy/stream", { text: "make the reading edge ADR thing faster", workspaceId: h.workspaceId });
    const events = frames(await res.text());
    const refs = events.filter((e) => e.event === "refs").at(-1)!.data as TidyRefs;
    expect(refsOf(refs).refs).toEqual(["docs/adr/0031-reading-edge.md"]);
    expect(events.at(-1)).toMatchObject({ event: "done", data: { status: "done" } });
  });

  it("writes an untapped Which one? as open, checked against the index again", async () => {
    const h = await hub();
    const chip = (file: string) => ({ path: file, label: file, title: file });
    const run = h.db.tidyRuns.record(
      {
        status: "done",
        mode: "clean",
        choices: [{ id: "r1", said: "the cap record", options: [chip("docs/adr/0031-reading-edge.md"), chip("gone.md")] }],
        text: "Speed it up.",
        rawMasked: "speed it up",
        cleanedMasked: "Speed it up.",
        maskedCount: 0,
        trailer: { kind: "unknown", ambition: "solid", refs: [], questions: [], clashes: [], parsed: false },
        clashes: [],
        hitsMasked: [],
        totalMs: 1,
        attempts: []
      },
      { workspaceId: h.workspaceId }
    );
    const threadId = await h.newThread();
    await (await h.post("/api/chat/stream", { threadId, prompt: "Speed it up.", agent: "claude", explicitTarget: true, tidyFrame: { kind: "unknown", ambition: "solid", run, open: ["r1"] } })).text();
    expect(h.claude.requests.find((r) => r.prompt.startsWith("Speed it up."))?.prompt).toBe(
      "Speed it up.\n\n<open>\nAsk me before acting on these:\n- Which one did I mean by “the cap record”? (docs/adr/0031-reading-edge.md (ADR 0031: The reading edge))\n</open>"
    );
  });

  it("writes the references under his words, shaped for the agent, and saves them with the message", async () => {
    const h = await hub();
    const choice = { kind: "unknown", ambition: "solid", refs: ["docs/adr/0031-reading-edge.md", "docs/adr/0056-spend-cap.md", "nope.md"] };
    for (const [agent, engine, expected] of [
      ["claude", h.claude, "<references>\n- docs/adr/0031-reading-edge.md (ADR 0031: The reading edge)\n</references>"],
      ["antigravity", h.agy, "References: docs/adr/0031-reading-edge.md (ADR 0031: The reading edge)"]
    ] as const) {
      const threadId = await h.newThread();
      const res = await h.post("/api/chat/stream", { threadId, prompt: "Speed it up.", agent, explicitTarget: true, tidyFrame: choice });
      expect(res.status).toBe(200);
      await res.text();
      expect(engine.requests.find((r) => r.prompt.startsWith("Speed it up."))?.prompt).toBe(`Speed it up.\n\n${expected}`);
      const saved = h.db.listMessages(threadId).find((m) => m.role === "user");
      expect(saved?.content).toBe("Speed it up.");
      expect(saved?.metadata?.tidyFrame).toEqual({ kind: "unknown", ambition: "solid", refs: ["docs/adr/0031-reading-edge.md"], text: expected });
    }
  });
});
