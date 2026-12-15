import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LayeredContextStore,
  RepoHubStore,
  StaleDecisionPredecessorError,
  parseDecisionMarkdown,
  parseFrontmatter,
  serializeDecisionRecord
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("Decision records & lessons (core)", () => {
  it("round-trips frontmatter with colons, quotes, and nulls", () => {
    const md = serializeDecisionRecord({
      id: "2026-12-06-desktop-app",
      topic: "Desktop App: MacBook",
      topicSlug: "desktop-app-macbook",
      decision: 'Use Safari "Add to Dock" on http://127.0.0.1:3001',
      why: "Simple: no launchd needed yet",
      date: "2026-12-06",
      status: "current",
      supersedes: "2026-12-06-desktop-app-v1",
      supersededBy: null,
      changeSummary: "Replaced launchd with manual Dock app",
      source: "claude"
    });

    const parsed = parseDecisionMarkdown(md, {
      filename: "2026-12-06-desktop-app.md",
      path: "decisions/2026-12-06-desktop-app.md",
      slugify: (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    });

    expect(parsed.topic).toBe("Desktop App: MacBook");
    expect(parsed.decision).toBe('Use Safari "Add to Dock" on http://127.0.0.1:3001');
    expect(parsed.why).toBe("Simple: no launchd needed yet");
    expect(parsed.status).toBe("current");
    expect(parsed.supersedes).toBe("2026-12-06-desktop-app-v1");
    expect(parsed.supersededBy).toBeNull();
    expect(parsed.changeSummary).toBe("Replaced launchd with manual Dock app");
    expect(parseFrontmatter(md).meta.superseded_by).toBeNull();
  });

  it("auto-supersedes prior current decision on same topic and maintains bidirectional links", async () => {
    const dir = await makeTempDir("luka-dec-");
    const store = new RepoHubStore(dir);

    const first = await store.addDecision({
      topic: "Desktop App",
      decision: "Run via launchd plist on MacBook",
      why: "Always available on boot",
      date: "2026-12-05",
      source: "claude"
    });
    expect(first.record.status).toBe("current");
    expect(first.superseded).toBeUndefined();

    const second = await store.addDecision({
      topic: "Desktop App",
      decision: "Safari Add to Dock, started by hand",
      why: "Avoid background daemon on laptop",
      changeSummary: "Switched from launchd to manual Safari Dock app",
      date: "2026-12-06",
      source: "luka"
    });
    expect(second.record.status).toBe("current");
    expect(second.record.supersedes).toBe(first.record.id);
    expect(second.superseded?.status).toBe("superseded");
    expect(second.superseded?.supersededBy).toBe(second.record.id);

    const currentOnly = await store.listDecisions({ status: "current" });
    expect(currentOnly).toHaveLength(1);
    expect(currentOnly[0].id).toBe(second.record.id);

    const history = await store.getDecisionHistory("desktop-app");
    expect(history).toHaveLength(2);
    expect(history[0].status).toBe("current");
    expect(history[0].id).toBe(second.record.id);
    expect(history[1].status).toBe("superseded");
    expect(history[1].supersededBy).toBe(second.record.id);
  });

  it("rejects an update that names an already replaced predecessor, leaving one current decision", async () => {
    const dir = await makeTempDir("luka-dec-stale-");
    const store = new RepoHubStore(dir);

    const v3 = await store.addDecision({
      topic: "Launch date",
      decision: "14 May",
      why: "First plan",
      date: "2026-12-01"
    });
    const v4 = await store.addDecision({
      topic: "Launch date",
      decision: "21 May",
      why: "Approved",
      supersedes: v3.record.id,
      date: "2026-12-02"
    });

    // A form opened on v3 is submitted after v4 replaced it.
    const stale = store.addDecision({
      topic: "Launch date",
      decision: "28 May",
      why: "Stale edit",
      supersedes: v3.record.id,
      date: "2026-12-03"
    });
    await expect(stale).rejects.toBeInstanceOf(StaleDecisionPredecessorError);
    await expect(stale).rejects.toMatchObject({ predecessorId: v3.record.id, currentId: v4.record.id });

    const all = await store.listDecisions({ status: "all" });
    expect(all).toHaveLength(2);
    const current = await store.listDecisions({ status: "current" });
    expect(current.map((r) => r.id)).toEqual([v4.record.id]);
  });

  it("rejects an update that names a predecessor that does not exist", async () => {
    const dir = await makeTempDir("luka-dec-missing-");
    const store = new RepoHubStore(dir);
    await store.addDecision({ topic: "Pricing", decision: "12 a month", why: "Costs", date: "2026-12-01" });

    await expect(
      store.addDecision({
        topic: "Pricing",
        decision: "15 a month",
        why: "Guess",
        supersedes: "2026-12-01-no-such-decision",
        date: "2026-12-02"
      })
    ).rejects.toBeInstanceOf(StaleDecisionPredecessorError);
    expect(await store.listDecisions({ status: "current" })).toHaveLength(1);
  });

  it("keeps one current decision when two updates to the same topic arrive together", async () => {
    const dir = await makeTempDir("luka-dec-race-");
    const store = new RepoHubStore(dir);
    const base = await store.addDecision({ topic: "Scope", decision: "A", why: "w", date: "2026-12-01" });

    const results = await Promise.allSettled([
      store.addDecision({ topic: "Scope", decision: "B", why: "w", supersedes: base.record.id, date: "2026-12-02" }),
      store.addDecision({ topic: "Scope", decision: "C", why: "w", supersedes: base.record.id, date: "2026-12-02" })
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(await store.listDecisions({ status: "current" })).toHaveLength(1);
  });

  it("includes only current decisions and lessons in LayeredContextStore bundle", async () => {
    const brainDir = await makeTempDir("luka-brain-");
    const projectDir = await makeTempDir("luka-proj-");
    const store = new LayeredContextStore({ brainDir, projectDir });

    await store.globalStore.addDecision({
      topic: "Auth Policy",
      decision: "OLD_SECRET_POLICY_DO_NOT_INJECT",
      why: "Initial draft",
      date: "2026-12-05"
    });
    await store.globalStore.addDecision({
      topic: "Auth Policy",
      decision: "CURRENT_LOOPBACK_AND_TAILSCALE",
      why: "Hardened after review",
      changeSummary: "Replaced draft policy",
      date: "2026-12-06"
    });
    await store.globalStore.addLesson({
      title: "Global Lesson 1",
      lesson: "Always keep CLAUDE_CONFIG_DIR isolated",
      date: "2026-12-06"
    });

    await store.addDecision({
      topic: "Rhythm Persistence",
      decision: "Keep all baby data on device",
      why: "Zero third-party SDKs",
      date: "2026-12-06"
    });
    await store.addLesson({
      title: "Rhythm Build",
      lesson: "Verify with xcodebuild before reporting done",
      date: "2026-12-06"
    });

    const bundle = await store.buildContextBundleWithMeta(16000);
    expect(bundle.bundle).toContain("CURRENT_LOOPBACK_AND_TAILSCALE");
    expect(bundle.bundle).not.toContain("OLD_SECRET_POLICY_DO_NOT_INJECT");
    expect(bundle.bundle).toContain("Always keep CLAUDE_CONFIG_DIR isolated");
    expect(bundle.bundle).toContain("Keep all baby data on device");
    expect(bundle.bundle).toContain("Verify with xcodebuild before reporting done");

    const summary = await store.getSummary();
    expect(summary.decisionsCount).toBe(1);
    expect(summary.lessonsCount).toBe(1);
  });
});
