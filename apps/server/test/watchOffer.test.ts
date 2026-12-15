/**
 * The morning brief on Calm Home (ADR 0067, Calm slice 10d): one visible offer per local date,
 * Later and opening apart from verdicts, and Home's verdicts that land only on the version they
 * saw. A real WatchService on an in-memory store, a clock the test moves, and the real routes.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { briefActionLines, type MorningOfferView } from "../src/watch/offer.js";
import { OFFER_LEASE_MS } from "../src/watch/service.js";
import { WatchStore, type MorningBriefRecord } from "../src/watch/store.js";
import { watchHub, watchOff } from "./helpers/watchHub.js";

/** What the routes answer, loosely: each case reads the fields it needs. */
interface Reply {
  code?: string;
  token?: string;
  outcome?: string;
  offer: MorningOfferView;
  brief: MorningBriefRecord;
  revision: number;
  recent: Array<{ date: string }>;
}

// Local dates and the 07:15 schedule follow the Mac's zone. Pin one with DST for every case here.
const ORIGINAL_TZ = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Belgrade";
});
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

function hub(start: Date) {
  const h = watchHub(start);
  return {
    ...h,
    get: async (url: string) => (await h.call<Reply>(url)).body,
    offer: (date: string, body: Record<string, unknown>) => h.call<Reply>(`/api/morning-brief/${date}/offer`, body),
    verdict: (date: string, body: Record<string, unknown>) => h.call<Reply>(`/api/morning-brief/${date}/verdict`, body)
  };
}

/** Morning on 14 December in Belgrade. */
const MORNING = new Date(2026, 11, 14, 7, 20);

async function withBrief(start = MORNING) {
  const h = hub(start);
  await h.service.tick();
  return h;
}

/** Everything that would count as a verdict, so a test can prove nothing wrote one. */
function verdictTrace(h: ReturnType<typeof hub>, date: string) {
  const b = h.store.getBrief(date)!;
  const outbox = b.outboxPath ? fs.readFileSync(b.outboxPath, "utf8") : null;
  return { status: b.status, reason: b.reason, edited: b.editedMarkdown, at: b.verdictAt, verdicts: h.store.listVerdicts(date), revision: h.store.briefRevision(date), outbox };
}

describe("the brief's two action lines", () => {
  it("takes each project's first waiting proposal, in the brief's order, and stops at two", async () => {
    const h = await withBrief();
    const got = await h.get("/api/morning-brief");
    expect(got.offer.lines).toEqual([
      { project: "MaliRitam", projectId: "rhythm", action: "Verify Undo on iPhone" },
      { project: "Luka Hub", projectId: "hub", action: "Review Inbox shortcuts" }
    ]);
    expect(got.offer).toMatchObject({ date: "2026-12-14", state: "ready", status: "pending", revision: 0 });
  });

  it("uses fewer real lines when there are fewer, never filler", () => {
    const project = (title: string, lines: string[]) => ({ id: "project", projectId: title.toLowerCase(), title, level: "warn", lines });
    const decisions = (lines: string[]) => ({ id: "decisions", title: "Waiting on you", level: "warn", lines });
    // A project with nothing waiting adds no line; what waits on Luka fills in, without the proposal summary.
    expect(
      briefActionLines({
        data: {
          sections: [
            project("Quiet", ["✓ Swept main 2 h ago: nothing to propose."]),
            project("Busy", ["! 1 new, 4 waiting for Go, Later or Never.", "· Ship one-tap", "· and 3 more."]),
            decisions(["! Busy: 4 proposals waiting for Go, Later or Never.", "✗ Red CI on a/b main: CI. Fix or re-run?"])
          ]
        }
      })
    ).toEqual([
      { project: "Busy", projectId: "busy", action: "Ship one-tap" },
      { project: null, projectId: null, action: "Red CI on a/b main: CI. Fix or re-run?" }
    ]);
    expect(briefActionLines({ data: { sections: [decisions(["Nothing waiting."])] } })).toEqual([]);
    expect(briefActionLines({ data: null })).toEqual([]);
  });
});

describe("one visible offer per local date", () => {
  it("lets exactly one of two devices waking together show it, once", async () => {
    const h = await withBrief();
    const [mac, phone] = await Promise.all([
      h.offer("2026-12-14", { action: "claim", claimant: "mac" }),
      h.offer("2026-12-14", { action: "claim", claimant: "phone" })
    ]);
    expect([mac.status, phone.status].sort()).toEqual([200, 409]);
    const [winner, loser] = mac.status === 200 ? [mac, phone] : [phone, mac];
    expect(loser.body).toMatchObject({ code: "claimed", offer: { state: "claimed" } });

    expect((await h.offer("2026-12-14", { action: "present", token: winner.body.token })).body).toMatchObject({ outcome: "presented", offer: { state: "shown" } });
    // The other device, long after the lease, still may not interrupt: it was shown today.
    h.advance(OFFER_LEASE_MS * 10);
    expect((await h.offer("2026-12-14", { action: "claim", claimant: loser === mac ? "mac" : "phone" })).body.code).toBe("shown");
    expect((await h.get("/api/morning-brief")).offer).toMatchObject({ state: "shown", claimant: winner === mac ? "mac" : "phone" });
  });

  it("records a presentation once when its answer is lost and the device asks again", async () => {
    const h = await withBrief();
    const { body } = await h.offer("2026-12-14", { action: "claim", claimant: "mac" });
    const first = await h.offer("2026-12-14", { action: "present", token: body.token });
    const shownAt = first.body.offer.presentedAt;
    h.advance(5_000);
    const again = await h.offer("2026-12-14", { action: "present", token: body.token });
    expect(again.body).toMatchObject({ outcome: "presented", offer: { presentedAt: shownAt } });
    // A claim the same device makes again keeps its token instead of starting over.
    expect((await h.offer("2026-12-14", { action: "claim", claimant: "mac" })).body.code).toBe("shown");
  });

  it("frees a claim nobody showed (the app restarted), and refuses the dead surface's late present", async () => {
    const h = await withBrief();
    const dead = await h.offer("2026-12-14", { action: "claim", claimant: "mac-before-restart" });
    // Asking again within the lease keeps the same token: one surface, one claim.
    expect((await h.offer("2026-12-14", { action: "claim", claimant: "mac-before-restart" })).body.token).toBe(dead.body.token);
    expect((await h.offer("2026-12-14", { action: "claim", claimant: "mac-after-restart" })).status).toBe(409);
    h.advance(OFFER_LEASE_MS + 1);
    expect((await h.get("/api/morning-brief")).offer.state).toBe("ready");
    const live = await h.offer("2026-12-14", { action: "claim", claimant: "mac-after-restart" });
    expect(live.status).toBe(200);
    expect((await h.offer("2026-12-14", { action: "present", token: dead.body.token })).body.code).toBe("stale-token");
    expect((await h.offer("2026-12-14", { action: "present", token: live.body.token })).status).toBe(200);
  });

  it("gives back an unshown claim at once when Luka starts typing, and never a shown one", async () => {
    const h = await withBrief();
    const first = await h.offer("2026-12-14", { action: "claim", claimant: "mac" });
    expect((await h.offer("2026-12-14", { action: "release", token: first.body.token })).body.offer.state).toBe("ready");
    const phone = await h.offer("2026-12-14", { action: "claim", claimant: "phone" });
    expect(phone.status).toBe(200);
    await h.offer("2026-12-14", { action: "present", token: phone.body.token });
    await h.offer("2026-12-14", { action: "release", token: phone.body.token });
    expect((await h.get("/api/morning-brief")).offer.state).toBe("shown");
  });

  it.each(["later", "read"] as const)("after %s nothing interrupts again that day: refresh, regenerate, restart, other device", async (how) => {
    const h = await withBrief();
    const claim = await h.offer("2026-12-14", { action: "claim", claimant: "mac" });
    await h.offer("2026-12-14", { action: "present", token: claim.body.token });
    expect((await h.offer("2026-12-14", { action: how })).body).toMatchObject({ outcome: how, offer: { state: how } });
    // A refresh reads the same; regenerating returns the same row; a new process reads the same store.
    expect((await h.get("/api/morning-brief")).offer.state).toBe(how);
    await h.service.generateBrief();
    await h.service.tick();
    const restarted = h.restart();
    expect(restarted.offer()!.state).toBe(how);
    expect((await h.offer("2026-12-14", { action: "claim", claimant: "phone" })).body.code).toBe(how);
    expect(h.push.sent).toHaveLength(1);
  });

  it("opening the brief from a late push ends the offer before any surface shows it", async () => {
    const h = await withBrief();
    // The phone push arrives late; Luka opens it there, then the Mac wakes.
    h.advance(3 * 60 * 60_000);
    await h.offer("2026-12-14", { action: "read" });
    expect((await h.offer("2026-12-14", { action: "claim", claimant: "mac" })).body.code).toBe("read");
    expect(verdictTrace(h, "2026-12-14")).toMatchObject({ status: "pending", verdicts: [] });
  });

  it("offers a brief built late (the Mac slept through 07:15) once, the same day", async () => {
    const h = hub(new Date(2026, 11, 14, 6, 0));
    await h.service.tick();
    expect((await h.get("/api/morning-brief")).offer).toBeNull();
    h.at(new Date(2026, 11, 14, 10, 40));
    await h.service.tick();
    const claim = await h.offer("2026-12-14", { action: "claim", claimant: "mac" });
    expect(claim.status).toBe(200);
    await h.offer("2026-12-14", { action: "present", token: claim.body.token });
    await h.service.tick();
    expect((await h.offer("2026-12-14", { action: "claim", claimant: "phone" })).body.code).toBe("shown");
  });
});

describe("dates, midnight and DST on the watch service's clock", () => {
  it("never offers yesterday's brief after midnight, and offers today's once it is built", async () => {
    const h = await withBrief(new Date(2026, 11, 14, 23, 50));
    expect((await h.get("/api/morning-brief")).offer.state).toBe("ready");
    h.at(new Date(2026, 11, 15, 0, 0, 1));
    // Still waiting for a verdict, so it stays in Inbox, but it never interrupts a new day.
    expect((await h.get("/api/morning-brief")).offer).toMatchObject({ date: "2026-12-14", state: "past", status: "pending" });
    expect((await h.offer("2026-12-14", { action: "claim", claimant: "mac" })).body.code).toBe("past");
    await h.service.tick();
    expect(h.store.getBrief("2026-12-15")).toBeNull();
    h.at(new Date(2026, 11, 15, 7, 15));
    await h.service.tick();
    expect((await h.get("/api/morning-brief")).offer).toMatchObject({ date: "2026-12-15", state: "ready" });
    expect((await h.get("/api/morning-brief")).recent.map((r: { date: string }) => r.date)).toEqual(["2026-12-15", "2026-12-14"]);
  });

  it("keeps one date and one offer through the autumn hour that happens twice", async () => {
    // 25 October 2026: 03:00 CEST goes back to 02:00 CET. Build the brief at 07:15 local.
    const h = await withBrief(new Date(2026, 9, 25, 7, 15));
    expect(h.store.getBrief("2026-10-25")).not.toBeNull();
    const claim = await h.offer("2026-10-25", { action: "claim", claimant: "mac" });
    await h.offer("2026-10-25", { action: "present", token: claim.body.token });
    // Through the rest of the 25-hour day the date and the offer do not move.
    for (const hour of [12, 18, 23]) {
      h.at(new Date(2026, 9, 25, hour, 59));
      await h.service.tick();
      expect(h.service.today()).toBe("2026-10-25");
      expect((await h.offer("2026-10-25", { action: "claim", claimant: "phone" })).body.code).toBe("shown");
    }
    h.at(new Date(2026, 9, 26, 0, 0, 1));
    expect(h.service.today()).toBe("2026-10-26");
  });

  it("builds one brief on the spring day with no 02:00 to 03:00, and offers it once", async () => {
    // 28 March 2027: 02:00 CET jumps to 03:00 CEST. From local midnight, walk the night in UTC steps.
    const h = hub(new Date(Date.UTC(2027, 2, 27, 23, 0)));
    const seen = new Set<string>();
    for (let i = 0; i < 12 * 4; i += 1) {
      h.advance(15 * 60_000);
      seen.add(h.service.today());
      await h.service.tick();
    }
    expect([...seen]).toEqual(["2027-03-28"]);
    expect(h.store.recentBriefs(5).map((b) => b.date)).toEqual(["2027-03-28"]);
    expect(h.push.sent).toHaveLength(1);
    const a = await h.offer("2027-03-28", { action: "claim", claimant: "mac" });
    const b = await h.offer("2027-03-28", { action: "claim", claimant: "phone" });
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });
});

describe("Later, closing and verdicts stay apart", () => {
  it("Later, opening and a give-back never write a verdict or touch the outbox copy", async () => {
    const h = await withBrief();
    const before = verdictTrace(h, "2026-12-14");
    const claim = await h.offer("2026-12-14", { action: "claim", claimant: "mac" });
    await h.offer("2026-12-14", { action: "release", token: claim.body.token });
    await h.offer("2026-12-14", { action: "later" });
    await h.offer("2026-12-14", { action: "read" });
    expect(verdictTrace(h, "2026-12-14")).toEqual(before);
    expect(before).toMatchObject({ status: "pending", verdicts: [], revision: 0, at: null });
  });

  it("refuses an empty edit and a rejection without a reason from Home, and writes nothing", async () => {
    const h = await withBrief();
    const before = verdictTrace(h, "2026-12-14");
    expect((await h.verdict("2026-12-14", { verdict: "edited", markdown: "  \n ", via: "home", expectedRevision: 0 })).status).toBe(400);
    expect((await h.verdict("2026-12-14", { verdict: "rejected", reason: "   ", via: "home", expectedRevision: 0 })).status).toBe(400);
    expect((await h.verdict("2026-12-14", { verdict: "approved", via: "home" })).status).toBe(400);
    expect(verdictTrace(h, "2026-12-14")).toEqual(before);
  });

  it("lands a Home verdict only on the version it saw, and answers a stale one with the current brief", async () => {
    const h = await withBrief();
    const ok = await h.verdict("2026-12-14", { verdict: "rejected", reason: "Too long", via: "home", expectedRevision: 0 });
    expect(ok.body).toMatchObject({ brief: { status: "rejected", reason: "Too long" }, revision: 1 });
    // A second device still on revision 0 tries to approve: nothing changes, it gets what won.
    const stale = await h.verdict("2026-12-14", { verdict: "approved", via: "home", expectedRevision: 0 });
    expect(stale).toMatchObject({ status: 409, body: { code: "changed", brief: { status: "rejected", reason: "Too long" }, revision: 1 } });
    // Seen the current one, it may change its mind on purpose.
    const edit = await h.verdict("2026-12-14", { verdict: "edited", markdown: "# Shorter", via: "home", expectedRevision: 1 });
    expect(edit.body).toMatchObject({ brief: { status: "edited", editedMarkdown: "# Shorter" }, revision: 2 });
    expect(h.store.listVerdicts("2026-12-14").map((v) => [v.verdict, v.via])).toEqual([["rejected", "home"], ["edited", "home"]]);
  });

  it("a late push Approve never replaces Home's rejection or edit, and the reason and edit are kept", async () => {
    const h = await withBrief();
    await h.verdict("2026-12-14", { verdict: "edited", markdown: "# Mine", via: "home", expectedRevision: 0 });
    await h.verdict("2026-12-14", { verdict: "rejected", reason: "Wrong order", via: "home", expectedRevision: 1 });
    const late = await h.verdict("2026-12-14", { verdict: "approved", via: "push" });
    expect(late.status).toBe(409);
    expect(verdictTrace(h, "2026-12-14")).toMatchObject({ status: "rejected", reason: "Wrong order", edited: "# Mine", revision: 2 });
  });

  it("keeps the old card's verdicts as they were: no revision needed, reason optional", async () => {
    const h = await withBrief();
    expect((await h.verdict("2026-12-14", { verdict: "rejected" })).body.brief).toMatchObject({ status: "rejected", reason: null });
    expect((await h.verdict("2026-12-14", { verdict: "approved" })).body.brief.status).toBe("approved");
    expect(h.store.listVerdicts("2026-12-14").map((v) => v.via)).toEqual(["card", "card"]);
    // Decided: nothing left to offer.
    expect((await h.offer("2026-12-14", { action: "claim", claimant: "mac" })).body.code).toBe("decided");
  });
});

describe("the offer routes", () => {
  it("say nothing to offer while the watch loop is off, and accept nothing", async () => {
    const app = watchOff();
    expect(await (await app.request("/api/morning-brief")).json()).toEqual({ enabled: false, brief: null });
    const res = await app.request("/api/morning-brief/2026-12-14/offer", { method: "POST", body: JSON.stringify({ action: "later" }) });
    expect(res.status).toBe(404);
  });

  it("check the action, the claimant and the token, and 404 a date with no brief", async () => {
    const h = await withBrief();
    expect((await h.offer("2026-12-14", { action: "approve" })).status).toBe(400);
    expect((await h.offer("2026-12-14", { action: "claim" })).status).toBe(400);
    expect((await h.offer("2026-12-14", { action: "present" })).status).toBe(400);
    expect((await h.offer("2026-12-13", { action: "later" })).status).toBe(404);
    expect((await h.offer("2026-12-14", { action: "present", token: "never-issued" })).body.code).toBe("stale-token");
  });
});

describe("rolling back (P18)", () => {
  it("adds only its own table: the brief and verdict tables keep their columns, and the old paths read them", async () => {
    const h = await withBrief();
    const file = path.join(h.dir, "watch.sqlite");
    const store = new WatchStore(file, () => new Date(2026, 11, 14, 7, 30));
    store.insertBrief({ date: "2026-12-14", headline: "h", level: "info", markdown: "# m", data: null });
    const claim = store.claimOffer("2026-12-14", "mac", "tok", OFFER_LEASE_MS);
    expect(claim.granted).toBe(true);
    store.presentOffer("2026-12-14", "tok");
    store.closeOffer("2026-12-14", "later");
    store.setVerdict("2026-12-14", { verdict: "edited", editedMarkdown: "# e", via: "home", expectedRevision: 0 });
    store.close();
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(file);
    const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols("morning_briefs")).toEqual(["date", "created_at", "headline", "level", "markdown", "data_json", "status", "edited_markdown", "reason", "verdict_at", "outbox_path", "push_status", "push_error", "pushed_at"]);
    expect(cols("morning_brief_verdicts")).toEqual(["id", "date", "verdict", "reason", "via", "created_at"]);
    // What a build without slice 10d reads: the brief as decided, Later nowhere in it.
    expect(db.prepare("SELECT status, edited_markdown FROM morning_briefs WHERE date = '2026-12-14'").get()).toEqual({ status: "edited", edited_markdown: "# e" });
    db.close();
    // Reopened, the old card's verdict still lands with no revision named.
    const reopened = new WatchStore(file);
    expect(reopened.setVerdict("2026-12-14", { verdict: "approved" })?.status).toBe("approved");
    reopened.close();
  });
});
