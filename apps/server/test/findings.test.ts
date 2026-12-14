import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HubDatabase } from "../src/db.js";
import {
  findingOutcomeFor,
  findingScore,
  frictionFinding,
  jobTitle,
  normalizePath,
  normalizeText,
  shotsFindings,
  type FindingInput
} from "../src/autoRun/findings.js";

/** ADR 0032 slice 2: the finding queue in SQLite. */

const dbs: HubDatabase[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function store() {
  const db = new HubDatabase(":memory:");
  dbs.push(db);
  return db.findings;
}

const t0 = new Date("2026-12-09T10:00:00.000Z");
const later = (min: number) => new Date(t0.getTime() + min * 60_000);

function input(over: Partial<FindingInput> = {}): FindingInput {
  return {
    source: "qa-kit",
    journey: "/",
    action: "request /api/threads/:id",
    stateClass: "any",
    invariant: "http-4xx",
    title: "404 from /api/threads/:id on /",
    route: "/",
    evidence: "404 fetch http://127.0.0.1:4000/api/threads/abc1234",
    proofKind: "vitest",
    impact: 3,
    confidence: 5,
    effort: 2,
    ...over
  };
}

describe("finding store", () => {
  it("a second sighting adds an observation, not a finding", () => {
    const s = store();
    const a = s.observe(input(), t0);
    const b = s.observe(input({ evidence: "404 again" }), later(5));
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.finding.id).toBe(a.finding.id);
    expect(b.finding.frequency).toBe(2);
    expect(b.finding.score).toBeGreaterThan(a.finding.score);
    expect(s.list()).toHaveLength(1);
    expect(s.observations(a.finding.id).map((o) => o.evidence)).toEqual(["404 again", "404 fetch http://127.0.0.1:4000/api/threads/abc1234"]);
  });

  it("the unique index holds the canonical key in the database itself", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "findings-"));
    dirs.push(dir);
    const db = new HubDatabase(path.join(dir, "hub.sqlite"));
    dbs.push(db);
    db.findings.observe(input(), t0);
    // A second connection (the CLI fallback) sees the same queue and the same key.
    const other = new HubDatabase(path.join(dir, "hub.sqlite"));
    dbs.push(other);
    expect(other.findings.observe(input(), later(1)).created).toBe(false);
    expect(other.findings.list()).toHaveLength(1);
  });

  it("two slots claiming at once get different findings, and one finding is never claimed twice", () => {
    const s = store();
    const f1 = s.observe(input({ action: "request /a", impact: 5 }), t0).finding;
    const f2 = s.observe(input({ action: "request /b", impact: 2 }), t0).finding;
    const c1 = s.claim("a1-run", 1, later(1));
    const c2 = s.claim("a2-run", 2, later(1));
    const c3 = s.claim("a3-run", 3, later(1));
    expect(c1?.id).toBe(f1.id); // highest score first
    expect(c2?.id).toBe(f2.id);
    expect(c3).toBeNull();
    expect(s.get(f1.id)).toMatchObject({ status: "claimed", claimRunId: "a1-run", claimSlot: 1, fence: 1, attempts: 1 });
  });

  it("a claim for one chosen finding takes that finding with a new fence, and nothing once it is taken", () => {
    const s = store();
    const top = s.observe(input({ action: "request /a", impact: 5 }), t0).finding;
    const chosen = s.observe(input({ action: "request /b", impact: 2 }), t0).finding;
    const c = s.claim("claude-run", 9, later(1), undefined, chosen.id);
    expect(c).toMatchObject({ id: chosen.id, claim: { id: chosen.id, fence: 1 } });
    expect(s.get(chosen.id)).toMatchObject({ status: "claimed", claimRunId: "claude-run", claimSlot: 9, fence: 1, attempts: 1 });
    // The top finding was not touched, and the chosen one cannot be taken twice.
    expect(s.get(top.id)).toMatchObject({ status: "queued", fence: 0 });
    expect(s.claim("a1-run", 1, later(2), undefined, chosen.id)).toBeNull();
    expect(s.claim("a1-run", 1, later(2), undefined, 9999)).toBeNull();
    expect(s.holds(c!.claim, "claude-run")).toBe(true);
    // Once its lease has run out it can be taken again, with the next fence, like any claim.
    const again = s.claim("a3-run", 3, new Date(later(1).getTime() + 3 * 60 * 60_000), undefined, chosen.id);
    expect(again?.claim).toEqual({ id: chosen.id, fence: 2 });
    expect(s.holds(c!.claim, "claude-run")).toBe(false);
  });

  it("claims are atomic across two connections to the same file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "findings-"));
    dirs.push(dir);
    const hub = new HubDatabase(path.join(dir, "hub.sqlite"));
    const cli = new HubDatabase(path.join(dir, "hub.sqlite"));
    dbs.push(hub, cli);
    hub.findings.observe(input(), t0);
    const a = hub.findings.claim("a1-run", 1, later(1));
    const b = cli.findings.claim("a2-run", 2, later(1));
    expect(a).not.toBeNull();
    expect(b).toBeNull();
  });

  it("an expired lease is reclaimed with a new fencing token, and the old token is refused", () => {
    const s = store();
    const f = s.observe(input(), t0).finding;
    const old = s.claim("a1-run", 1, t0, 60_000);
    expect(old?.claim).toEqual({ id: f.id, fence: 1 });
    // Not expired yet: nobody else gets it.
    expect(s.claim("a2-run", 2, later(0.5), 60_000)).toBeNull();
    const fresh = s.claim("a2-run", 2, later(2), 60_000);
    expect(fresh?.claim).toEqual({ id: f.id, fence: 2 });
    expect(s.holds(old!.claim, "a1-run")).toBe(false);
    expect(s.renew(old!.claim, "a1-run", later(3))).toBe(false);
    expect(s.holds(fresh!.claim, "a2-run")).toBe(true);
    // The stale run's end changes nothing.
    expect(s.settle(old!.claim, "a1-run", { kind: "resolve", end: "merged", why: "merged" }, later(4))).toBeNull();
    expect(s.get(f.id)?.status).toBe("claimed");
  });

  it("renewing keeps the lease and moves the finding to building", () => {
    const s = store();
    s.observe(input(), t0);
    const c = s.claim("a1-run", 1, t0, 60_000)!;
    expect(s.renew(c.claim, "a1-run", later(0.9), { building: true, leaseMs: 60_000 })).toBe(true);
    expect(s.get(c.id)?.status).toBe("building");
    expect(s.claim("a2-run", 2, later(1.5), 60_000)).toBeNull();
  });

  it("a tombstone blocks re-queueing: resolved, declined and reverted stay put", () => {
    const s = store();
    const f = s.observe(input(), t0).finding;
    const c = s.claim("a1-run", 1, t0)!;
    s.settle(c.claim, "a1-run", { kind: "resolve", end: "merged", why: "Merged" }, later(1));
    const again = s.observe(input({ evidence: "seen again" }), later(2));
    expect(again.created).toBe(false);
    expect(again.finding.status).toBe("resolved");
    expect(again.finding.frequency).toBe(2);
    expect(s.claim("a2-run", 2, later(3))).toBeNull();

    const d = s.observe(input({ action: "request /declined" }), t0).finding;
    s.decline(d.id, "Not worth it", later(1));
    expect(s.observe(input({ action: "request /declined" }), later(2)).finding.status).toBe("declined");
    expect(s.claim("a2-run", 2, later(3))).toBeNull();
    expect(f.id).not.toBe(d.id);
  });

  it("the inverse of a declined finding goes to needs-luka", () => {
    const s = store();
    const friction = (note: string) => frictionFinding({ note, route: "/?autoRuns=1", width: 390 }) as FindingInput;
    const declined = s.observe(friction("Auto-run cards should collapse on the phone"), t0).finding;
    s.decline(declined.id, "I want them open", later(1));
    // Said to reverse it, explicitly:
    const inverse = s.observe({ ...friction("Auto-run cards should stay open"), reverses: declined.id }, later(2));
    expect(inverse.finding.status).toBe("needs-luka");
    expect(inverse.finding.outcome).toContain(`F${declined.id}`);
    // Same journey and action in another state class or invariant:
    const desktop = s.observe({ ...friction("Auto-run cards should collapse on the phone"), stateClass: "desktop" }, later(3));
    expect(desktop.finding.status).toBe("needs-luka");
    expect(s.claim("a1-run", 1, later(4))).toBeNull();
  });

  it("routes Luka's categories to him instead of the queue", () => {
    const s = store();
    const r = s.observe(input({ lukaCategory: "default" }), t0);
    expect(r.finding.status).toBe("needs-luka");
    expect(r.finding.outcome).toMatch(/changes a default/);
    expect(s.claim("a1-run", 1, later(1))).toBeNull();
  });

  it("claims browser findings now that slice 4 has qa-script proofs", () => {
    const s = store();
    const f = s.observe(input({ invariant: "contrast-aa", proofKind: "browser" }), t0).finding;
    expect(s.claim("a1-run", 1, later(1))?.id).toBe(f.id);
    expect(s.counts()).toMatchObject({ queued: 0, claimed: 1, waitingForBrowser: 0 });
  });

  it("a released finding goes back to the queue until it has had three runs", () => {
    const s = store();
    const f = s.observe(input(), t0).finding;
    for (let i = 1; i <= 3; i += 1) {
      const c = s.claim(`run-${i}`, 1, later(i))!;
      expect(c.id).toBe(f.id);
      s.settle(c.claim, `run-${i}`, { kind: "release", end: "retry", why: "failed" }, later(i));
    }
    expect(s.get(f.id)).toMatchObject({ status: "needs-luka", attempts: 3 });
    expect(s.get(f.id)).toMatchObject({ end: "tries-used", outcome: "3 tries did not get it done. Last: failed" });
    expect(s.requeue(f.id, later(9))).toMatchObject({ status: "queued", attempts: 0, end: null });
  });

  it("a refund queues the job again without counting the try; a park waits for Luka and is never claimed", () => {
    const s = store();
    const f = s.observe(input(), t0).finding;
    const c = s.claim("run-1", 1, later(1))!;
    expect(s.settle(c.claim, "run-1", { kind: "refund", end: "waiting-usage", why: "Out of usage." }, later(2))).toMatchObject({ status: "queued", attempts: 0, end: "waiting-usage" });
    const again = s.claim("run-2", 1, later(3))!;
    expect(again).toMatchObject({ id: f.id, attempts: 1, end: null });
    expect(s.settle(again.claim, "run-2", { kind: "park", end: "stopped", why: "Stopped" }, later(4))).toMatchObject({ status: "needs-luka", attempts: 1, end: "stopped" });
    expect(s.claim("run-3", 1, later(5))).toBeNull();
    // Luka asks again: the count starts over.
    expect(s.requeue(f.id, later(6))).toMatchObject({ status: "queued", attempts: 0, end: null });
  });

  it("a note may be 4,000 characters, and all of it is kept", () => {
    const note = `The input box stays tall. ${"It should shrink back when I clear it. ".repeat(100)}`.slice(0, 4000);
    const made = frictionFinding({ note, route: "/" });
    expect("error" in made).toBe(false);
    if ("error" in made) return;
    expect(made.evidence).toContain(note.replace(/\s+/g, " ").trim());
    expect(frictionFinding({ note: "x".repeat(4001), route: "/" })).toEqual({ error: "Keep it under 4,000 characters." });
    const s = store();
    const f = s.observe(made, t0).finding;
    expect(s.observations(f.id, 1)[0].evidence).toContain(note.replace(/\s+/g, " ").trim());
    // The card shows a short title: the note's first words until a naming call writes a better one.
    expect(jobTitle(f).length).toBeLessThanOrEqual(40);
    expect(s.setShortTitle(f.id, "Input box stays tall after clearing")?.shortTitle).toBe("Input box stays tall after clearing");
    expect(jobTitle(s.get(f.id)!)).toBe("Input box stays tall after clearing");
    // A second naming call never overwrites the first.
    expect(s.setShortTitle(f.id, "Something else")).toBeNull();
  });

  it("more detail queues the job again with a fresh count and is read after Luka's first words; a running job refuses it", () => {
    const s = store();
    const { finding } = s.observe(frictionFinding({ note: "the list jumps", route: "/" }) as FindingInput, t0);
    const claim = s.claim("r1", 1, t0)!.claim;
    expect(s.addDetail(finding.id, "Luka: on the phone", later(1))).toBeNull();
    s.settle(claim, "r1", { kind: "needs-luka", end: "cant-reproduce", why: "Two agents couldn't make it happen." }, later(2));
    expect(s.addDetail(finding.id, "Luka: on the phone, after I come back from a thread", later(3))).toMatchObject({ status: "queued", attempts: 0, end: null });
    expect(s.noteOf(finding.id)).toBe("the list jumps");
    expect(s.observations(finding.id, 5).map((o) => o.evidence).join("\n")).toContain("after I come back from a thread");
    expect(s.addDetail(999, "Luka: x", later(4))).toBeNull();
  });

  it("a later merge or revert of the same run still settles it after needs-luka", () => {
    const s = store();
    const f = s.observe(input(), t0).finding;
    const c = s.claim("a1-run", 1, t0)!;
    s.settle(c.claim, "a1-run", { kind: "needs-luka", end: "pr-open", why: "PR open" }, later(1));
    expect(s.settle(c.claim, "a1-run", { kind: "resolve", end: "merged", why: "Merged on GitHub" }, later(2))?.status).toBe("resolved");
    expect(s.settle(c.claim, "a1-run", { kind: "revert", end: "undone", why: "Undone" }, later(3))?.status).toBe("reverted");
    // Another run's end does not.
    expect(s.settle(c.claim, "a2-run", { kind: "resolve", end: "merged", why: "x" }, later(4))).toBeNull();
    expect(s.get(f.id)?.status).toBe("reverted");
  });
});

describe("what a run's end means for its finding", () => {
  it("maps run statuses", () => {
    // A run from before ADR 0065 has no `end`: its status and first reason are read the closest honest way.
    expect(findingOutcomeFor({ id: "r", status: "merged", prUrl: "u" })).toMatchObject({ kind: "resolve", end: "merged" });
    expect(findingOutcomeFor({ id: "r", status: "merged", revert: { status: "merged" } })).toMatchObject({ kind: "revert", end: "undone", why: "Undone" });
    expect(findingOutcomeFor({ id: "r", status: "held", proof: { status: "already-satisfied" } })).toMatchObject({ kind: "resolve", end: "already-fixed" });
    expect(findingOutcomeFor({ id: "r", status: "ready", prUrl: "u", reasons: ["No valid proof"] })).toMatchObject({ kind: "needs-luka", end: "pr-open", why: "No valid proof" });
    expect(findingOutcomeFor({ id: "r", status: "held", reasons: ["The agent found nothing to change."] })).toMatchObject({ kind: "needs-luka", end: "cant-reproduce" });
    expect(findingOutcomeFor({ id: "r", status: "failed", reasons: ["agy timed out"] })).toMatchObject({ kind: "release", end: "retry" });
    // A job Luka stopped never starts again by itself.
    expect(findingOutcomeFor({ id: "r", status: "stopped" })).toMatchObject({ kind: "park", end: "stopped", why: "Stopped" });
    expect(findingOutcomeFor({ id: "r", status: "held", dryRun: true })).toMatchObject({ kind: "refund", end: "dry-run" });
    expect(findingOutcomeFor({ id: "r", status: "running" })).toBeNull();
    // A run that wrote its ending: the ending decides, whatever the status is.
    expect(findingOutcomeFor({ id: "r", status: "held", end: { kind: "second-opinion", sentence: "Claude could not make it happen. Another agent tries." } })).toMatchObject({
      kind: "release",
      why: "Claude could not make it happen. Another agent tries."
    });
  });
});

describe("sources", () => {
  it("normalizes routes and text so the same problem gets the same key", () => {
    expect(normalizePath("/thread/3f2a9c1e-1111-2222-3333-444455556666?x=1")).toBe("/thread/:id");
    expect(normalizePath("http://127.0.0.1:3077/api/auto-runs/a1-20261209-1f8180/shots/x.png")).toBe("/api/auto-runs/:id/shots/x.png");
    expect(normalizePath("/settings/general")).toBe("/settings/general");
    expect(normalizeText("Can't find the  'Resume' button (3 times!)")).toBe("cant find the resume button n times");
    expect(normalizeText("TypeError at abc1234f: x is undefined")).toBe("typeerror at :id: x is undefined");
  });

  it("turns Luka's one tap into a finding with the route and what was on screen", () => {
    const f = frictionFinding({ note: "Had to scroll to find Resume", route: "/?autoRuns=1", view: "Auto-runs", width: 390, theme: "dark" });
    expect(f).toMatchObject({ source: "luka", journey: "/", stateClass: "any", invariant: "friction", proofKind: "vitest", title: "Had to scroll to find Resume" });
    expect((f as FindingInput).evidence).toContain("Width: 390px, dark");
    // The same words from the Mac are the same finding.
    const mac = frictionFinding({ note: "had to scroll to find resume.", route: "/", width: 1440 }) as FindingInput;
    expect([mac.journey, mac.action, mac.stateClass, mac.invariant]).toEqual([(f as FindingInput).journey, (f as FindingInput).action, "any", "friction"]);
    expect((f as FindingInput).evidence).toContain("On screen: Auto-runs");
    expect(frictionFinding({ note: " ", route: "/" })).toEqual({ error: expect.any(String) });
  });

  it("a follow-up knows the fix it follows, and the same words after two fixes are two jobs", () => {
    const s = store();
    const after = (runId: string, text: string) => frictionFinding({ note: "make it bigger", route: "/", follows: { runId, text } }) as FindingInput;
    const one = s.observe(after("a1-1", '"The box shrinks back", merged as feedc0de.'), t0);
    const two = s.observe(after("a1-2", '"The list keeps its place".'), t0);
    expect(two.finding.id).not.toBe(one.finding.id);
    expect(s.observe(after("a1-1", "again"), t0).finding.id).toBe(one.finding.id);
    const [first] = s.observations(one.finding.id, 1);
    expect(first.evidence).toContain("Luka: make it bigger");
    expect(after("a1-1", "x").evidence).toContain("Follow-up to a finished job: x");
    expect(s.noteOf(one.finding.id)).toBe("make it bigger");
  });

  it("reads the QA kit's shots.json: one finding per key, browser-only issues marked", () => {
    const found = shotsFindings({
      consoleErrors: ["TypeError: Cannot read properties of undefined (reading 'map')\n    at App.tsx:12", "TypeError: Cannot read properties of undefined (reading 'map')\n    at App.tsx:40"],
      httpErrors: [
        { url: "http://127.0.0.1:4123/api/threads/abc12345", status: 404, type: "fetch" },
        { url: "http://127.0.0.1:4123/api/threads/abc12345", status: 404, type: "fetch" }
      ],
      overflowIssues: [{ route: "/", width: 320, theme: "dark", scrollWidth: 344 }],
      contrastIssues: [
        { route: "/", width: 1440, theme: "light", text: "Idle", ratio: 3.9 },
        { route: "/", width: 390, theme: "light", text: "Paused", ratio: 4.1 }
      ]
    });
    expect(found.map((f) => [f.invariant, f.proofKind])).toEqual([
      ["console-error", "vitest"],
      ["http-4xx", "vitest"],
      ["no-horizontal-overflow", "browser"],
      ["contrast-aa", "browser"]
    ]);
    expect(found[0].evidence.split("\n").filter((l) => l.startsWith("TypeError"))).toHaveLength(2);
    expect(found[1].action).toBe("request /api/threads/:id");
    expect(found[1].evidence).toBe("404 fetch http://127.0.0.1:4123/api/threads/abc12345");
    expect(found[3].evidence).toContain('"Paused" ratio 4.1');

    const routed = shotsFindings({
      consoleErrors: [{ route: "/?autoRuns=1", width: 390, theme: "dark", message: "ReferenceError: x is not defined" }],
      httpErrors: [{ route: "/thread", width: 320, theme: "light", url: "http://127.0.0.1:4123/api/threads/abc12345", status: 500, type: "fetch" }]
    });
    expect(routed.map((f) => [f.journey, f.route, f.invariant])).toEqual([
      ["/", "/?autoRuns=1", "console-error"],
      ["/thread", "/thread", "http-5xx"]
    ]);
  });

  it("scores impact x frequency x confidence / effort", () => {
    expect(findingScore({ impact: 4, frequency: 2, confidence: 5, effort: 2 })).toBe(20);
    expect(findingScore({ impact: 4, frequency: 50, confidence: 5, effort: 2 })).toBe(100);
  });
});
