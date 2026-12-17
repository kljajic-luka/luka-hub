import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
// Carry is a plain Node ops script. The drill calls its actual SQLite snapshot and import paths.
// @ts-expect-error untyped .mjs
import { buildPathPairs, claudeProjectKey, mapPath, rewriteText, restore, snapshotDatabase } from "../../../ops/carry.mjs";
// @ts-expect-error untyped .mjs
import { humanSize } from "../../../ops/work-mac-cleanup.mjs";

const pairs = buildPathPairs({
  oldHome: "/Users/luka",
  newHome: "/Users/mini",
  projects: "/Users/mini/projects",
  repos: [
    { path: "/Users/luka/Desktop/luka-ai-hub" },
    { path: "/Users/luka/Desktop/MaliRitam" },
    { path: "/Users/luka/luka-brain" }
  ]
});

describe("carry: path mapping between Macs", () => {
  it("moves the repos under projects and keeps the brain at ~/luka-brain", () => {
    expect(mapPath("/Users/luka/Desktop/luka-ai-hub", pairs)).toBe("/Users/mini/projects/luka-ai-hub");
    expect(mapPath("/Users/luka/Desktop/MaliRitam/ios/App.swift", pairs)).toBe("/Users/mini/projects/MaliRitam/ios/App.swift");
    expect(mapPath("/Users/luka/luka-brain", pairs)).toBe("/Users/mini/luka-brain");
  });

  it("only swaps the home directory for anything else", () => {
    expect(mapPath("/Users/luka/.claude-personal/settings.json", pairs)).toBe("/Users/mini/.claude-personal/settings.json");
    expect(mapPath("/opt/elsewhere", pairs)).toBe("/opt/elsewhere");
  });

  it("matches on a path boundary, not a string prefix", () => {
    // A sibling folder that merely starts with the repo name must not be treated as the repo.
    expect(mapPath("/Users/luka/Desktop/luka-ai-hub-slice4", pairs)).toBe("/Users/mini/Desktop/luka-ai-hub-slice4");
  });

  it("rewrites free text on a boundary and leaves unrelated text alone", () => {
    const text = 'node /Users/luka/Desktop/luka-ai-hub/ops/x.mjs and /Users/luka/Desktop/luka-ai-hub-slice4 and "/Users/luka/luka-brain"';
    expect(rewriteText(text, pairs)).toBe(
      'node /Users/mini/projects/luka-ai-hub/ops/x.mjs and /Users/mini/Desktop/luka-ai-hub-slice4 and "/Users/mini/luka-brain"'
    );
  });

  it("is a no-op when the user name stays the same and only the folder moves", () => {
    const same = buildPathPairs({ oldHome: "/Users/luka", newHome: "/Users/luka", projects: "/Users/luka/projects", repos: [{ path: "/Users/luka/Desktop/MaliRitam" }] });
    expect(rewriteText("/Users/luka/.ssh /Users/luka/Desktop/MaliRitam", same)).toBe("/Users/luka/.ssh /Users/luka/projects/MaliRitam");
  });

  it("derives Claude's memory folder name from the project path", () => {
    expect(claudeProjectKey("/Users/luka/Desktop/luka-ai-hub")).toBe("-Users-luka-Desktop-luka-ai-hub");
    expect(claudeProjectKey("/Users/luka/luka-brain")).toBe("-Users-luka-luka-brain");
    expect(claudeProjectKey("/private/tmp/luka-hub-qa-pr2-repo")).toBe("-private-tmp-luka-hub-qa-pr2-repo");
  });
});

describe("work-mac cleanup: sizes", () => {
  it("prints readable sizes", () => {
    expect(humanSize(null)).toBe("-");
    expect(humanSize(400)).toBe("1 KB");
    expect(humanSize(12_000_000)).toBe("12 MB");
    expect(humanSize(2_600_000_000)).toBe("2.6 GB");
  });
});

describe("carry: DB-only recovery in a disposable household", () => {
  it("recovers committed WAL data twice; an incomplete carry cannot replace a good target", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-carry-drill-"));
    const source = path.join(root, "source.sqlite");
    const pack = path.join(root, "bundle");
    const snap = path.join(pack, "hub", "hub.sqlite");
    fs.mkdirSync(path.dirname(snap), { recursive: true });
    const writer = new HubDatabase(source);
    try {
      const oldHome = path.join(root, "from");
      const project = path.join(oldHome, "projects", "demo");
      writer.upsertWorkspace({ id: "synthetic", path: project, name: "Demo", kind: "repo" });
      const thread = writer.createThread({ workspaceId: "synthetic", title: "Fixture" });
      // Make the on-disk main DB a known boundary; keep the writer open when we snapshot.
      const probe = new DatabaseSync(source);
      try { probe.exec("pragma wal_checkpoint(truncate)"); } finally { probe.close(); }
      const message = writer.addMessage({ threadId: thread.id, role: "user", content: "Synthetic WAL-only message." });
      expect(fs.statSync(source + "-wal").size).toBeGreaterThan(32);
      const before = path.join(root, "main-file-only.sqlite");
      fs.copyFileSync(source, before);
      const missingWal = new DatabaseSync(before, { readOnly: true });
      try { expect(missingWal.prepare("select id from messages where id=?").get(message.id)).toBeUndefined(); }
      finally { missingWal.close(); }

      const { rows, integrity } = snapshotDatabase(source, snap);
      const manifest = { format: 1, source: { home: oldHome, host: "fixture" }, repos: [{ path: project }], files: {
        "hub/hub.sqlite": { sha256: createHash("sha256").update(fs.readFileSync(snap)).digest("hex") }
      }, db: { integrity, rows } };
      const manifestPath = path.join(pack, "manifest.json");
      const save = () => fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      save();
      const target = (n: number) => path.join(root, "restored-" + n);
      const dbPath = (n: number) => path.join(target(n), ".hub", "hub.sqlite");
      const run = (n: number, force = false) => {
        fs.mkdirSync(target(n), { recursive: true });
        const projects = path.join(target(n), "projects");
        restore(pack, { args: { "claude-dir": path.join(root, "unused-settings") }, dryRun: false, force,
          newHome: target(n), projects, hubTarget: target(n) });
      };
      const assertRecovered = (n: number) => {
        const db = new HubDatabase(dbPath(n));
        try {
          expect(db.getWorkspace("synthetic")?.path).toBe(path.join(target(n), "projects", "demo"));
          expect(db.getThread(thread.id)?.workspaceId).toBe("synthetic");
          expect(db.listMessages(thread.id)).toMatchObject([{ id: message.id, threadId: thread.id, content: message.content }]);
        } finally { db.close(); }
      };
      for (const n of [1, 2]) { run(n); assertRecovered(n); }
      const hash = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      const goodTarget = hash(dbPath(1));
      // The DB hash still matches; it is the contents of the purported backup that are incomplete.
      manifest.db.rows = { ...rows, messages: rows.messages + 1 };
      save();
      expect(() => run(1, true)).toThrow(/row count/i);
      expect(hash(dbPath(1))).toBe(goodTarget);
      expect(fs.readdirSync(path.dirname(dbPath(1)))).not.toContainEqual(expect.stringContaining(".pre-import-"));
      expect(() => run(3)).toThrow(/row count/i);
      expect(fs.existsSync(dbPath(3))).toBe(false);
      // Row counts still match if a relation is broken. Even a matching checksum is not proof.
      const invalid = new DatabaseSync(snap);
      try {
        invalid.exec("pragma foreign_keys=OFF");
        invalid.prepare("update messages set thread_id=? where id=?").run("absent-thread", message.id);
      } finally { invalid.close(); }
      manifest.files["hub/hub.sqlite"].sha256 = hash(snap);
      manifest.db.rows = rows;
      save();
      expect(() => run(1, true)).toThrow(/foreign key/i);
      expect(hash(dbPath(1))).toBe(goodTarget);
      assertRecovered(1);
      expect(writer.listMessages(thread.id)[0]?.content).toBe(message.content);
    } finally {
      writer.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
