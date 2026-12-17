/**
 * Local message search (ADR 0075 F29, audit 05 session 07). Before this, search knew titles only:
 * "headphones" in the Metronome thread found nothing (audit evidence 14).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HubDatabase } from "../src/db.js";
import { bestPassage, searchTerms } from "../src/infra/db/messageSearch.js";
import { createAppServer } from "../src/server.js";

const open: HubDatabase[] = [];
const dirs: string[] = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

function seed(db: HubDatabase) {
  db.upsertWorkspace({ id: "rhythm", name: "Rhythm", path: "/tmp/qa/rhythm", kind: "repo" });
  db.upsertWorkspace({ id: "studio", name: "Studio", path: "/tmp/qa/studio", kind: "repo" });
  const metronome = db.createThread({ workspaceId: "rhythm", title: "Metronome click sound" });
  const ask = db.addMessage({ threadId: metronome.id, role: "user", content: "Give the metronome a softer click, it sounds harsh in headphones." });
  const reply = db.addMessage({
    threadId: metronome.id,
    role: "assistant",
    content: "## Two sounds\n\nThe **woodblock** is round.\n\nThe rimshot cuts through when you wear [headphones](https://example.test/h)."
  });
  const walk = db.createThread({ workspaceId: "studio", title: "Šetnja i uspavljivanje" });
  db.addMessage({ threadId: walk.id, role: "user", content: "Šetnja posle ručka, pa spavanje." });
  return { metronome, ask, reply, walk };
}

function memoryDb() {
  const db = new HubDatabase(":memory:");
  open.push(db);
  return db;
}

describe("message search", () => {
  it("finds a word that only a message says, and opens the passage that says it", () => {
    const db = memoryDb();
    const { metronome, ask } = seed(db);
    const { hits, terms } = db.messageSearch.search({ query: "headphones" });
    expect(terms).toEqual(["headphones"]);
    expect(hits.map((h) => h.threadId)).toEqual([metronome.id]);
    const [hit] = hits;
    expect(hit!.matches).toBe(2);
    // Both messages say it as a whole word; the newer one leads.
    expect(hit!.messageId).not.toBe(ask.id);
    expect(hit!.passage).toBe(2);
    expect(hit!.passageId).toBe(`${hit!.messageId}:2`);
    expect(hit!.snippet).toBe("…when you wear headphones.");
    expect(hit!.ranges.map(([s, e]) => hit!.snippet.slice(s, e))).toEqual(["headphones"]);
  });

  it("matches word starts and ignores accents", () => {
    const db = memoryDb();
    const { metronome, walk } = seed(db);
    expect(db.messageSearch.search({ query: "headph" }).hits.map((h) => h.threadId)).toEqual([metronome.id]);
    expect(db.messageSearch.search({ query: "setnja rucka" }).hits.map((h) => h.threadId)).toEqual([walk.id]);
    expect(db.messageSearch.search({ query: "eadphones" }).hits).toEqual([]);
    const dj = db.createThread({ workspaceId: "studio", title: "Imena" });
    db.addMessage({ threadId: dj.id, role: "user", content: "Đorđe je đak." });
    const { hits } = db.messageSearch.search({ query: "đak" });
    expect(hits.map((h) => h.threadId)).toEqual([dj.id]);
    expect(hits[0]!.snippet.slice(...hits[0]!.ranges[0]!)).toBe("đak");
  });

  it("puts an exact word above a word that only starts the same way", () => {
    const db = memoryDb();
    seed(db);
    const older = db.createThread({ workspaceId: "rhythm", title: "Tempo" });
    db.addMessage({ threadId: older.id, role: "user", content: "Keep the click track steady." });
    const newer = db.createThread({ workspaceId: "rhythm", title: "Clicker" });
    db.addMessage({ threadId: newer.id, role: "user", content: "Clicking twice should undo." });
    const ids = db.messageSearch.search({ query: "click" }).hits.map((h) => h.threadId);
    expect(ids.indexOf(older.id)).toBeLessThan(ids.indexOf(newer.id));
  });

  it("forgets a deleted thread, a removed project and an edited message at once", () => {
    const db = memoryDb();
    const { metronome, walk, reply } = seed(db);
    db.deleteThread(metronome.id);
    expect(db.messageSearch.search({ query: "headphones" }).hits).toEqual([]);
    db.deleteWorkspace("studio");
    expect(db.getThread(walk.id)).toBeNull();
    expect(db.messageSearch.search({ query: "setnja" }).hits).toEqual([]);
    expect(reply.id).toBeTruthy();
  });

  it("keeps hidden auto-run threads and system notices out, and can stay in one project", () => {
    const db = memoryDb();
    const { metronome } = seed(db);
    const job = db.createThread({ workspaceId: "rhythm", title: "Auto-run", autoRunId: "run-1" });
    db.addMessage({ threadId: job.id, role: "user", content: "headphones in a background run" });
    db.addMessage({ threadId: metronome.id, role: "system", content: "Context note: zebra" });
    expect(db.messageSearch.search({ query: "headphones" }).hits.map((h) => h.threadId)).toEqual([metronome.id]);
    expect(db.messageSearch.search({ query: "zebra" }).hits).toEqual([]);
    expect(db.messageSearch.search({ query: "headphones", workspaceId: "studio" }).hits).toEqual([]);
    expect(db.messageSearch.search({ query: "headphones", workspaceId: "rhythm" }).hits).toHaveLength(1);
  });

  it("treats search syntax as words", () => {
    const db = memoryDb();
    seed(db);
    for (const q of ['"', "NEAR(", "headphones OR *", "body:x", "-", "a'b\"c", "^"]) {
      expect(() => db.messageSearch.search({ query: q })).not.toThrow();
    }
    expect(searchTerms("  ")).toEqual([]);
    expect(searchTerms("Šetnja, šetnja! RUČAK")).toEqual(["setnja", "rucak"]);
    expect(db.messageSearch.search({ query: "  " }).hits).toEqual([]);
  });

  it("rebuilds when the index no longer agrees with the messages", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-search-"));
    dirs.push(dir);
    const file = path.join(dir, "hub.db");
    const first = new HubDatabase(file);
    const { metronome } = seed(first);
    expect(first.messageSearch.search({ query: "headphones" }).hits).toHaveLength(1);
    first.close();

    // An older hub, or a table rebuild, wrote messages without the triggers.
    const raw = new DatabaseSync(file);
    raw.exec("DROP TRIGGER message_search_insert");
    raw.prepare("INSERT INTO messages (id, thread_id, role, content, created_at) VALUES ('m-late', ?, 'user', 'a quiet tambourine', '2026-12-17T00:00:00Z')").run(metronome.id);
    raw.close();

    const again = new HubDatabase(file);
    open.push(again);
    expect(again.messageSearch.search({ query: "tambourine" }).hits.map((h) => h.messageId)).toEqual(["m-late"]);
    again.addMessage({ threadId: metronome.id, role: "user", content: "and a cowbell" });
    expect(again.messageSearch.search({ query: "cowbell" }).hits).toHaveLength(1);
  });

  it("says when more messages matched than one search reads", () => {
    const db = memoryDb();
    db.upsertWorkspace({ id: "rhythm", name: "Rhythm", path: "/tmp/qa/rhythm", kind: "repo" });
    const busy = db.createThread({ workspaceId: "rhythm", title: "Busy" });
    for (let i = 0; i < 5_001; i++) db.addMessage({ threadId: busy.id, role: "user", content: `tick ${i}` });
    const many = db.messageSearch.search({ query: "tick" });
    expect(many.complete).toBe(false);
    expect(many.hits[0]!.matches).toBe(5_000);
    const few = db.messageSearch.search({ query: "4999" });
    expect(few.complete).toBe(true);
    expect(few.hits[0]!.matches).toBe(1);
  });

  it("cuts a long passage around the first match", () => {
    const long = `${"Intro words go here. ".repeat(20)}The headphones line is here. ${"Outro filler text. ".repeat(20)}`;
    const { snippet, ranges } = bestPassage(long, ["headphones"]);
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(143);
    expect(snippet.slice(...ranges[0]!)).toBe("headphones");
  });
});

describe("POST /api/search/messages", () => {
  it("answers from the hub's own index and logs nothing", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-search-route-"));
    dirs.push(root);
    const { server, db } = createAppServer({ adapters: [], hubDir: root, brainDir: path.join(root, "brain"), projectsRoot: path.join(root, "projects") });
    open.push(db);
    const { metronome } = seed(db);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("no address");
      const base = `http://127.0.0.1:${addr.port}`;
      const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
      const res = await fetch(`${base}/api/search/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "headphones" })
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = (await res.json()) as { hits: Array<{ threadId: string }> };
      expect(body.hits.map((h) => h.threadId)).toEqual([metronome.id]);
      for (const spy of spies) {
        expect(spy.mock.calls.flat().join(" ")).not.toContain("headphones");
        spy.mockRestore();
      }
      const bad = await fetch(`${base}/api/search/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "x", limit: "ten" })
      });
      expect(bad.status).toBe(400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
