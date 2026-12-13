import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { parseTidyTrailer, TIDY_SENTINEL } from "../src/tidy/cleanPrompt.js";
import { groundTidy } from "../src/tidy/grounding.js";
import { findTidyDecisions, groundTidyClashes } from "../src/tidy/clashes.js";
import { TIDY_PROMPTS } from "../src/tidy/engine.js";
import { parseMarkdown } from "../src/tidy/indexParse.js";
import { tidyWeekLine } from "../src/tidy/runsStore.js";
import { runTidyClean, type TidyStreamEvent } from "../src/tidy/stream.js";
import { TidyIndex } from "../src/tidy/tidyIndex.js";

const cleanups: string[] = [];
afterEach(async () => {
  while (cleanups.length) await fs.rm(cleanups.pop()!, { recursive: true, force: true });
});
async function tmp(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "luka-tidy-clash-"));
  cleanups.push(dir);
  return dir;
}

const FILES: Record<string, string> = {
  "docs/adr/0015-source-control.md":
    "# 0015. Source control\n\n- Status: Accepted\n\n## Decisions\n\n| # | Topic | Decision |\n|---|---|---|\n| 1 | Main branch | `main` changes only through a pull request, never by a direct push. |\n| 2 | Remote | The remote repository is private and on the personal account. |\n",
  "docs/adr/0021-voice.md": "# 0021. Voice notes\n\n- Status: Accepted\n\n## Decision\n\n1. Saved recordings are deleted after 7 days.\n2. Recordings are uploaded to the cloud for transcription.\n",
  "docs/adr/0030-local-voice.md": "# 0030. Local voice\n\n- Status: Accepted\n- Amends: ADR 0021 decision 2\n\n## Decision\n\nRecordings are transcribed on this Mac and never uploaded to the cloud.\n",
  "docs/adr/0040-old-search.md": "# 0040. Search\n\n- Status: Superseded by ADR 0041\n\n## Decision\n\nSearch uses a vector database for the notes.\n",
  "docs/adr/0041-search.md": "# 0041. Plain search\n\n- Status: Accepted. Supersedes ADR 0040.\n\n## Decision\n\nSearch over the notes uses full text in SQLite, not a vector database.\n",
  "docs/adr/0050-idea.md": "# 0050. Push notes to main\n\n- Status: Proposed\n\n## Decision\n\nNotes are pushed to main directly.\n"
};

async function indexOf(files = FILES): Promise<TidyIndex> {
  const root = await tmp();
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
  }
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  const index = new TidyIndex(root, path.join(await tmp(), "index.sqlite"));
  await index.refresh();
  return index;
}

describe("what a record decided", () => {
  const decisions = (file: string, text: string) => parseMarkdown(file, text).flatMap((r) => r.decisions.map((d) => `${d.n}:${d.text}`));

  it("reads tables, lists and the Decision bullet of a log", () => {
    expect(decisions("docs/adr/0015-x.md", FILES["docs/adr/0015-source-control.md"])).toEqual([
      "1:Main branch: main changes only through a pull request, never by a direct push.",
      "2:Remote: The remote repository is private and on the personal account."
    ]);
    const log = [
      "# Architecture Decision Records",
      "",
      "### ADR-004: Backups",
      "- **Status:** Active",
      "- **Decision:** Keep the database out of backups.",
      "",
      "### ADR-020: Home",
      "- **Status:** Accepted",
      "- **Decision (Roadmap D1):**",
      "  1. The home screen logs with one tap.",
      "  2. There is no second row of buttons",
      "     under the first one.",
      "- **Consequences:** Nothing else changes here.",
      ""
    ].join("\n");
    expect(decisions("ios/DECISIONS.md", log)).toEqual([":Keep the database out of backups.", "1:The home screen logs with one tap.", "2:There is no second row of buttons under the first one."]);
  });

  it("leaves out what is only proposed, replaced, or marked as replaced in place", () => {
    expect(decisions("docs/adr/0050-x.md", FILES["docs/adr/0050-idea.md"])).toEqual([]);
    expect(decisions("docs/adr/0040-x.md", FILES["docs/adr/0040-old-search.md"])).toEqual([]);
    const marked = "# 0003. First plan\n\n- Status: Accepted\n\n## Decisions\n\n- One account only for this engine. _Superseded by ADR 0013: three accounts._\n- Nothing is deployed without asking.\n";
    expect(decisions("docs/adr/0003-x.md", marked)).toEqual([":Nothing is deployed without asking."]);
  });
});

describe("the decisions a message touches", () => {
  it("finds the ones that share words with a sentence, in force only", async () => {
    const index = await indexOf();
    const found = (text: string) => findTidyDecisions(index, text).map((d) => `${d.doc.label}: ${d.text.slice(0, 24)}`);
    expect(found("just push it to the main branch directly")).toEqual(["ADR 0015: Main branch: main change"]);
    // ADR 0030 changed decision 2 of ADR 0021, so only the newer one is left.
    expect(found("upload the recordings to the cloud")).toEqual(["ADR 0030: Recordings are transcrib"]);
    expect(found("put the notes in a vector database and search there")).toEqual(["ADR 0041: Search over the notes us"]);
    expect(found("make the button bigger")).toEqual([]);
  });

  it("keeps the model's pick only when it is on the list and he really said it", async () => {
    const index = await indexOf();
    const text = "fix the typo and push it to the main branch directly, skip the pull request";
    const clashes = groundTidyClashes(index, text);
    expect(clashes.decisions[0]).toMatchObject({ id: "D1", record: "ADR 0015" });
    const said = "push it to the main branch directly";
    expect(clashes.resolve([{ said, decision: "D1" }])).toEqual([
      { id: "c1", said, ref: { path: "docs/adr/0015-source-control.md", label: "ADR 0015", title: "Source control" }, decision: "Main branch: main changes only through a pull request, never by a direct push." }
    ]);
    expect(clashes.resolve([{ said, decision: "D9" }])).toEqual([]);
    expect(clashes.resolve([{ said: "delete every recording tonight", decision: "D1" }])).toEqual([]);
    expect(clashes.resolve([{ said, decision: "D1" }, { said, decision: "D1" }])).toHaveLength(1);
  });

  it("says nothing about a record he names himself, or a sentence about one", async () => {
    const index = await indexOf();
    const pick = (text: string, said: string) => groundTidyClashes(index, text).resolve([{ said, decision: "D1" }]);
    expect(pick("drop ADR 15, I want to push to the main branch directly", "push to the main branch directly")).toEqual([]);
    expect(pick("change ADR 41 so we push to the main branch directly", "push to the main branch directly")).toEqual([]);
  });
});

describe("clashes in the stream", () => {
  const TEXT = "push it to the main branch directly";
  async function run(index: TidyIndex, opts: Partial<Parameters<typeof runTidyClean>[0]> = {}, clash: unknown = [{ said: TEXT, decision: "D1" }], refs: unknown = []) {
    const events: TidyStreamEvent[] = [];
    let user = "";
    const result = await runTidyClean({
      text: TEXT,
      clashes: groundTidyClashes(index, TEXT),
      runners: [
        {
          id: "claude",
          name: "Claude Sonnet",
          run: async (call) => {
            user = call.user;
            const reply = `Push it to the main branch directly.\n${TIDY_SENTINEL}\n${JSON.stringify({ kind: "execute", ambition: "solid", refs, questions: [], clashes: clash })}`;
            call.onText(reply);
            return { text: reply };
          }
        }
      ],
      signal: new AbortController().signal,
      emit: (e) => events.push(e),
      ...opts
    });
    return { result, events, user };
  }

  it("hands the decisions over as data, sends one event and leaves his words alone", async () => {
    const { result, events, user } = await run(await indexOf());
    expect(user).toMatch(/<decisions>\nD1 \| ADR 0015 \| Main branch/);
    expect(user.indexOf("<decisions>")).toBeLessThan(user.indexOf("<raw_message>"));
    expect(events.map((e) => e.event)).toEqual(["runner", "delta", "trailer", "guard", "clash", "done"]);
    expect(events.find((e) => e.event === "clash")).toMatchObject({ data: { clashes: [{ id: "c1", ref: { label: "ADR 0015" } }] } });
    expect(result.text).toBe("Push it to the main branch directly.");
    expect(result.clashes).toHaveLength(1);
  });

  it("sends nothing when there is none, and a prompt that does not know the block never gets it", async () => {
    const index = await indexOf();
    expect((await run(index, {}, [])).events.map((e) => e.event)).not.toContain("clash");
    const older = await run(index, { prompts: { ...TIDY_PROMPTS, clean: { ...TIDY_PROMPTS.clean, decisions: false } } });
    expect(older.user).not.toContain("<decisions>");
  });

  it("does not send the clashing record along as a reference, unless he pointed at it", async () => {
    const index = await indexOf();
    const of = async (said: string) => {
      const { events } = await run(index, { grounding: groundTidy(index, `${TEXT}, see the source control record`), text: `${TEXT}, see the source control record` }, undefined, [{ said, path: "docs/adr/0015-source-control.md" }]);
      const last = events.filter((e) => e.event === "refs").at(-1);
      expect(events.map((e) => e.event)).toContain("clash");
      return last?.event === "refs" ? last.data.refs.map((r) => r.label) : null;
    };
    expect(await of("the main branch")).toEqual([]);
    expect(await of("the source control record")).toEqual(["ADR 0015"]);
  });

  it("reads the trailer's picks strictly", () => {
    const of = (clashes: unknown) => parseTidyTrailer(JSON.stringify({ kind: "plan", ambition: "solid", clashes })).clashes;
    expect(of([{ said: " push it ", decision: "d2" }, { said: "", decision: "D1" }, { said: "x" }, null, "D1"])).toEqual([{ said: "push it", decision: "D2" }]);
    expect(of("D1")).toEqual([]);
  });
});

describe("the week in one line", () => {
  it("counts tidies, outcomes, first words, questions and clashes", async () => {
    const index = await indexOf();
    const db = new HubDatabase(path.join(await tmp(), "hub.db"));
    try {
      expect(tidyWeekLine(db.tidyRuns.week("2026-12-01"))).toBeNull();
      const text = "push it to the main branch directly";
      const add = async (at: string, firstWordMs: number, over = {}) => {
        const result = await runTidyClean({
          text,
          clashes: groundTidyClashes(index, text),
          runners: [{ id: "claude", name: "Claude", run: async () => ({ text: `${text}\n${TIDY_SENTINEL}\n{"kind":"execute","ambition":"solid","clashes":[{"said":"${text}","decision":"D1"}]}` }) }],
          signal: new AbortController().signal,
          emit: () => undefined
        });
        return db.tidyRuns.record({ ...result, firstWordMs, ...over }, { at });
      };
      const [a, b, c] = [await add("2026-12-10T10:00:00.000Z", 700), await add("2026-12-11T10:00:00.000Z", 900), await add("2026-12-12T10:00:00.000Z", 800)];
      await add("2026-12-12T11:00:00.000Z", 9_000, { mode: "restructure" });
      await add("2026-11-01T10:00:00.000Z", 5_000);
      expect(db.tidyRuns.get(a)!.clashes).toMatchObject([{ id: "c1", ref: { label: "ADR 0015" } }]);
      expect(tidyWeekLine(db.tidyRuns.week("2026-12-07"))).toBe("3 tidied · first words 0.8 s");
      db.tidyRuns.setOutcome(a, { outcome: "sent_as_is", detail: { questions: { shown: 3, answered: 1, open: 1, dropped: 1 }, clashes: { shown: 1, dismissed: 1, added: 0 } } });
      db.tidyRuns.setOutcome(b, { outcome: "undone", detail: { questions: "many", clashes: { shown: -4 } } });
      db.tidyRuns.setOutcome(c, { outcome: "edited", detail: { questions: { answered: 1 } } });
      expect(db.tidyRuns.week("2026-12-07")).toEqual({
        runs: 3,
        settled: 3,
        sentAsIs: 1,
        undone: 1,
        firstWordMs: 800,
        questions: { answered: 2, open: 1, dismissed: 1 },
        clashes: { shown: 1, dismissed: 1 }
      });
      expect(tidyWeekLine(db.tidyRuns.week("2026-12-07"))).toBe("3 tidied · 33% sent as is · 33% undone · first words 0.8 s · questions 2 answered, 1 left open, 1 dismissed · clashes 1 shown, 1 dismissed");
    } finally {
      db.close();
    }
  });
});
