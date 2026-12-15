import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import { projectDigest, type ProjectDigest } from "../src/company/digest.js";
import type { CompanyFindingInput } from "../src/company/findings.js";
import type { UpdateReceipt } from "../src/updateReceipt.js";
import { sweepPaths } from "../src/company/iosSweep.js";
import { registerCompanyRoutes } from "../src/modules/company/index.js";
import { headlineShot, latestBaseline, shotFile, type Shot } from "../src/company/shots.js";
import { companyTargets } from "../src/company/targets.js";
import { buildMorningBrief, type WatchSnapshot } from "../src/watch/brief.js";
import { morningBriefPush, NtfyPushSender } from "../src/watch/push.js";

/** ADR 0046: the morning brief and its push carry a section per project, with a screenshot. */

const dbs: HubDatabase[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const SHA = "abc1234def5678";
const now = new Date("2026-12-12T06:15:00.000Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 60 * 60_000);
const [target] = companyTargets({}, "/Users/x");

function input(journey: string, title: string): CompanyFindingInput {
  return { source: "ios-sweep", journey, action: title.toLowerCase(), stateClass: "simulator", invariant: "test-failure", title, evidence: title, impact: 4, confidence: 4, effort: 3 };
}

const SHOTS: Shot[] = [
  { name: "01-onboarding-light.png", test: "FullAppTourUITests/testTour()", failure: false },
  { name: "03-home-populated-dark.png", test: "FullAppTourUITests/testTour()", failure: false },
  { name: "failure.png", test: "R9AccessibilityUITests/testWelcome()", failure: true }
];

function setup() {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "brief-company-"));
  dirs.push(stateDir);
  const db = new HubDatabase(":memory:");
  dbs.push(db);
  const p = sweepPaths(stateDir, target.id);
  const baseline = path.join(p.baselines, SHA);
  fs.mkdirSync(baseline, { recursive: true });
  for (const s of SHOTS) fs.writeFileSync(path.join(baseline, s.name), `png:${s.name}`);
  fs.writeFileSync(path.join(baseline, "shots.json"), JSON.stringify({ sha: SHA, shots: SHOTS }));
  fs.writeFileSync(p.stateFile, JSON.stringify({ status: "done", at: hoursAgo(3.5).toISOString(), sha: SHA }));
  return { stateDir, db, digest: () => projectDigest(target, { stateDir, store: db.companyFindings, now }) };
}

describe("a project's news", () => {
  it("counts what is new since yesterday, apart from what has been waiting longer", () => {
    const { db, digest } = setup();
    db.companyFindings.observe("maliritam", input("OldUITests", "Old failure"), hoursAgo(50));
    db.companyFindings.observe("maliritam", input("R9AccessibilityUITests", "Contrast fails"), hoursAgo(4));
    expect(digest()).toMatchObject({
      name: "Mali Ritam",
      newCount: 1,
      waiting: 2,
      titles: ["Contrast fails", "Old failure"],
      sweep: { status: "done", sha: SHA },
      shot: { sha: SHA, name: "failure.png" }
    });
  });

  it("counts a resolved finding that came back as new, and drops answered ones", () => {
    const { db, digest } = setup();
    const f = db.companyFindings.observe("maliritam", input("OldUITests", "Back again"), hoursAgo(200)).finding;
    (db as unknown as { db: { prepare(sql: string): { run(...a: unknown[]): void } } }).db
      .prepare(`UPDATE company_findings SET status = 'resolved' WHERE id = ?`)
      .run(f.id);
    expect(digest()).toMatchObject({ newCount: 0, waiting: 0, shot: { name: "03-home-populated-dark.png" } });
    db.companyFindings.observe("maliritam", input("OldUITests", "Back again"), hoursAgo(4));
    expect(digest()).toMatchObject({ newCount: 1, waiting: 1 });
    db.companyFindings.decide(f.id, "never", hoursAgo(1));
    expect(digest()).toMatchObject({ newCount: 0, waiting: 0, titles: [] });
  });

  it("picks a proposal's own screenshot, else the home screen, and only serves the sweep's PNGs", async () => {
    const { stateDir } = setup();
    expect(headlineShot(SHOTS, ["Nothing", "R9AccessibilityUITests"])?.name).toBe("failure.png");
    expect(headlineShot(SHOTS, [])?.name).toBe("03-home-populated-dark.png");
    expect(latestBaseline(stateDir, "maliritam")?.sha).toBe(SHA);
    expect(shotFile(stateDir, "maliritam", "..", "failure.png")).toBeNull();
    expect(shotFile(stateDir, "maliritam", SHA, "shots.json")).toBeNull();
    expect(shotFile(stateDir, "maliritam", SHA, "..%2F..%2Fsweep.json")).toBeNull();

    const app = new Hono();
    registerCompanyRoutes(app, { targets: [target], stateDir });
    const ok = await app.request(`/api/company/maliritam/shots/${SHA}/failure.png`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(await ok.text()).toBe("png:failure.png");
    expect((await app.request(`/api/company/other/shots/${SHA}/failure.png`)).status).toBe(404);
    expect((await app.request(`/api/company/maliritam/shots/${SHA}/%2E%2E%2F%2E%2E%2Fsweep.json`)).status).toBe(404);
  });
});

const empty: WatchSnapshot = {
  collectedAt: now.toISOString(),
  repos: [],
  githubConfigured: false,
  ci: [],
  openPrs: [],
  mergedPrs: [],
  stateDrift: [],
  quota: { claude: null, antigravity: null, gate: { open: true, reasons: [] } },
  system: null,
  pendingReviewItems: 0,
  errors: []
};

const news: ProjectDigest = {
  id: "maliritam",
  name: "Mali Ritam",
  newCount: 2,
  waiting: 3,
  titles: ["UI test fails: <b>Tour</b>", "Contrast fails", "Third"],
  sweep: { status: "done", at: hoursAgo(3.5).toISOString(), sha: SHA },
  shot: { sha: SHA, name: "failure.png" }
};

describe("the brief's project section", () => {
  it("leads the brief, names the news in the headline and the push, and opens the project's card", () => {
    const brief = buildMorningBrief({ ...empty, projects: [news] }, "2026-12-12");
    expect(brief.sections[0]).toMatchObject({
      id: "project",
      projectId: "maliritam",
      title: "Mali Ritam",
      level: "warn",
      image: `/api/company/maliritam/shots/${SHA}/failure.png`
    });
    expect(brief.sections[0].lines[0]).toBe("! 2 new, 3 waiting for Go, Later or Never.");
    expect(brief.sections[0].lines[1]).toBe("· UI test fails: bTour/b");
    expect(brief.headline.startsWith("Mali Ritam: 2 new · 1 thing waiting on you")).toBe(true);
    expect(brief.pushLines).toEqual(["Mali Ritam: 2 new"]);
    expect(brief.markdown).toContain("## Mali Ritam");
    expect(brief.markdown).not.toContain("![");

    const push = morningBriefPush({ date: "2026-12-12", headline: brief.headline, lines: brief.pushLines, level: brief.level, publicUrl: "https://mini.tail.ts.net", open: "app", project: brief.pushProject });
    expect(push.clickUrl).toBe("lukahub://project/maliritam");
    expect(push.attachUrl).toBe(`https://mini.tail.ts.net/api/company/maliritam/shots/${SHA}/failure.png`);
    expect(push.actions?.map((a) => [a.label, a.url])).toEqual([
      ["Mali Ritam", "lukahub://project/maliritam"],
      ["Open brief", "lukahub://brief/2026-12-12"],
      ["Approve", "https://mini.tail.ts.net/api/morning-brief/2026-12-12/verdict"]
    ]);
    expect(new NtfyPushSender({ url: "http://x", topic: "t" }).payload(push).attach).toBe(push.attachUrl);

    const web = morningBriefPush({ date: "2026-12-12", headline: "h", lines: [], level: "ok", publicUrl: "https://mini.tail.ts.net", project: brief.pushProject });
    expect(web.clickUrl).toBe("https://mini.tail.ts.net/?project=maliritam");
  });

  it("says so when a quiet night found nothing, and when the sweep broke", () => {
    const quiet = buildMorningBrief({ ...empty, projects: [{ ...news, newCount: 0, waiting: 0, titles: [] }] }, "2026-12-12");
    expect(quiet.sections[0]).toMatchObject({ level: "ok", lines: ["✓ Swept main of abc1234 3 h 30 min ago: nothing to propose."] });
    expect(quiet.pushLines).toEqual([]);
    expect(quiet.pushProject).toBeUndefined();
    expect(quiet.headline).not.toContain("Mali Ritam");

    const waiting = buildMorningBrief({ ...empty, projects: [{ ...news, newCount: 0 }] }, "2026-12-12");
    expect(waiting.pushLines).toEqual(["Mali Ritam: 3 waiting"]);
    expect(waiting.pushProject?.id).toBe("maliritam");

    const broken = buildMorningBrief(
      { ...empty, projects: [{ ...news, newCount: 0, waiting: 0, titles: [], shot: null, sweep: { status: "failed", at: hoursAgo(3).toISOString(), reason: "No iPhone simulator." } }] },
      "2026-12-12"
    );
    expect(broken.sections[0]).toMatchObject({ level: "fail", lines: ["✗ The last sweep failed 3 h ago: No iPhone simulator."] });
    expect(broken.sections[0].image).toBeUndefined();
    expect(buildMorningBrief(empty, "2026-12-12").sections.some((s) => s.id === "project")).toBe(false);
  });
});

const receipt: UpdateReceipt = {
  kind: "update",
  status: "ok",
  auto: true,
  from: "1111111aaaaaaa",
  to: "2222222bbbbbbb",
  at: "2026-12-12T00:32:00.000Z",
  changes: [{ sha: "2222222", subject: "fix(web): <b>one</b>", pr: 101 }],
  native: { mac: false, ios: true }
};

describe("the brief's hub update section (ADR 0046)", () => {
  it("lists what the quiet hour installed and offers the rollback", () => {
    const brief = buildMorningBrief({ ...empty, update: receipt }, "2026-12-12");
    expect(brief.sections[0]).toEqual({
      id: "update",
      title: "Hub update",
      level: "ok",
      lines: ["✓ Updated overnight to 2222222: 1 change.", "· fix(web): bone/b (#101)", "· The iPhone app changed too and needs its own rebuild."],
      rollback: receipt.to
    });
    expect(brief.pushLines).toEqual(["Hub updated: 1 change"]);
    expect(brief.headline).not.toContain("Hub update");
  });

  it("says why an update was taken back, with nothing to roll back", () => {
    const brief = buildMorningBrief({ ...empty, update: { ...receipt, status: "rolled-back", reason: "2222222 failed its self-check: it does not answer." } }, "2026-12-12");
    expect(brief.sections[0]).toMatchObject({ level: "fail", lines: ["✗ Rolled back to 1111111. 2222222 failed its self-check: it does not answer."] });
    expect(brief.sections[0].rollback).toBeUndefined();
    expect(brief.headline).toContain("Hub update failed");

    const failed = buildMorningBrief({ ...empty, update: { ...receipt, status: "failed", reason: "npm run build failed (see .hub/update.log)." } }, "2026-12-12");
    expect(failed.sections[0].lines).toEqual(["✗ The update to 2222222 failed: npm run build failed (see .hub/update.log).", "· The hub still runs 1111111."]);

    const back = buildMorningBrief({ ...empty, update: { ...receipt, kind: "rollback" } }, "2026-12-12");
    expect(back.sections[0]).toMatchObject({ level: "info", lines: ["· You rolled the hub back to 2222222. It will not take that update again by itself."] });
  });
});
