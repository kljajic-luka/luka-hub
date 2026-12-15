import type { Context, Env, Hono } from "hono";
import type { HubDatabase } from "../../db.js";
import { syncAutoRunOutcomeToRetro } from "../../retro.js";
import { FINDING_STATUSES, frictionFinding, parseJobPick, type FindingStatus } from "../../autoRun/findings.js";
import { OUTCOME_VERDICTS, type OutcomeVerdict } from "../../autoRun/outcomes.js";
import { findingView, type AutoRunService } from "../../autoRun/service.js";
import { body, fail } from "./request.js";

/**
 * The finding queue (ADR 0032, slice 2). Luka's one tap works whether or not auto-runs are
 * on in this hub: the finding waits in the queue for the next batch.
 */
export function registerFindingRoutes<E extends Env>(
  app: Hono<E>,
  db: HubDatabase,
  service: AutoRunService | undefined,
  now: () => Date = () => new Date(),
  opts: { /** Writes the job's short title in the background (ADR 0065). */ nameJob?: (id: number, note: string) => void } = {}
): void {
  const id = (c: Context) => {
    const n = Number(String(c.req.param("id") ?? "").replace(/^f/i, ""));
    return Number.isInteger(n) && n > 0 ? n : null;
  };

  app.get("/api/findings", (c) => {
    const status = c.req.query("status");
    const statuses = status ? (status.split(",").filter((s) => (FINDING_STATUSES as readonly string[]).includes(s)) as FindingStatus[]) : undefined;
    const invariant = c.req.query("invariant");
    const limit = Number(c.req.query("limit")) || 100;
    // `?invariant=craft`: the point-and-note queue a design session reads first (ADR 0048 A7).
    const list = db.findings.list({ ...(statuses ? { statuses } : {}), limit: invariant ? 1000 : limit });
    const picked = invariant ? list.filter((f) => f.invariant === invariant).slice(0, limit) : list;
    return c.json({ findings: picked.map(findingView) });
  });

  app.get("/api/findings/:id", (c) => {
    const n = id(c);
    const f = n ? db.findings.get(n) : null;
    if (!f) return c.json({ error: "Unknown finding." }, 404);
    const outcomes = db.outcomes.forFinding(f.id);
    const events = outcomes.flatMap((o) => db.outcomes.events(o.runId));
    return c.json({ finding: findingView(f), observations: db.findings.observations(f.id, 20), outcomes, events });
  });

  app.post("/api/findings/exposure", async (c) => {
    const b = await body(c);
    const route = typeof b.route === "string" && b.route.trim() ? b.route.slice(0, 300) : "/";
    const surface = typeof b.surface === "string" ? b.surface.slice(0, 40) : undefined;
    const updated = db.outcomes.recordExposure({ route, surface }, now());
    return c.json({ ok: true, updated });
  });

  app.post("/api/findings/:id/verdict", async (c) => {
    const n = id(c);
    const f = n ? db.findings.get(n) : null;
    if (!f) return c.json({ error: "Unknown finding." }, 404);
    const b = await body(c);
    const verdict = b.verdict as OutcomeVerdict;
    if (!(OUTCOME_VERDICTS as readonly string[]).includes(verdict)) {
      return c.json({ error: "verdict must be kept_noticed, kept_unnoticed, undo_dislike, or not_seen" }, 400);
    }
    const via = b.via === "brief" || b.via === "override" ? b.via : "receipt";
    const runId = typeof b.runId === "string" && b.runId.trim() ? b.runId.trim() : undefined;
    const reason = typeof b.reason === "string" ? b.reason.slice(0, 300) : undefined;
    const activeMs = typeof b.activeMs === "number" ? b.activeMs : undefined;
    const current = now();
    const outcome = db.outcomes.recordVerdict({
      findingId: f.id,
      runId,
      verdict,
      reason,
      via,
      partialReversal: b.partialReversal === true,
      activeMs,
      now: current
    });
    if (!outcome) return c.json({ error: "No run outcome recorded for this finding yet." }, 404);
    if (verdict === "undo_dislike" || b.partialReversal === true) {
      if (service) {
        service.syncOutcomeRetro(f.id, outcome.runId);
      } else {
        const wsId = db.listWorkspaces().find((w) => w.kind === "repo")?.id ?? db.listWorkspaces()[0]?.id;
        if (wsId) syncAutoRunOutcomeToRetro({ db, workspaceId: wsId, findingId: f.id, runId: outcome.runId, now: current });
      }
    }
    service?.findingsChanged();
    const freshFinding = db.findings.get(f.id) ?? f;
    return c.json({ outcome, finding: findingView(freshFinding), ...(service ? { state: service.state() } : {}) });
  });

  // "This got in my way": one tap from anywhere in the hub.
  app.post("/api/findings/friction", async (c) => {
    const b = await body(c);
    const pick = parseJobPick(b.pick);
    if (pick && "error" in pick) return c.json({ error: pick.error }, 400);
    // Written on the page of a finished job: the new one knows which fix it follows.
    const follows = typeof b.follows === "string" ? (service?.followUp(b.follows) ?? null) : null;
    const input = frictionFinding({
      note: typeof b.note === "string" ? b.note : "",
      route: follows ? follows.route : typeof b.route === "string" ? b.route.slice(0, 300) : "/",
      ...(follows ? { follows } : {}),
      ...(typeof b.view === "string" ? { view: b.view.slice(0, 200) } : {}),
      ...(typeof b.width === "number" && Number.isFinite(b.width) ? { width: Math.round(b.width) } : {}),
      ...(typeof b.theme === "string" ? { theme: b.theme.slice(0, 20) } : {}),
      ...(typeof b.threadId === "string" ? { threadId: b.threadId } : {}),
      ...(typeof b.messageId === "string" ? { messageId: b.messageId } : {}),
      ...(pick ? { pick } : {})
    });
    if ("error" in input) return c.json({ error: input.error }, 400);
    const { finding, created } = db.findings.observe(input, now());
    // The card shows the note's first words until a fast model has written a real title.
    if (!finding.shortTitle) opts.nameJob?.(finding.id, typeof b.note === "string" ? b.note : finding.title);
    const joined = !created && ["queued", "claimed", "building"].includes(finding.status);
    service?.findingsChanged({ wake: created ? "job_added" : false });
    return c.json({ finding: findingView(finding), created, ...(joined ? { joined: true, message: "Already working on it" } : {}) }, created ? 201 : 200);
  });

  /** Approves QA-kit sweep findings so they join the self-starting queue (ADR 0065 decision 13). */
  app.post("/api/findings/approve-qa", (c) => {
    if (!service) {
      const approved = db.findings.approveAllQa(now());
      return c.json({ approved: approved.map(findingView) });
    }
    const approved = service.approveQaFindings();
    return c.json({ approved: approved.map(findingView), state: service.state() });
  });

  app.post("/api/findings/:id/approve", (c) => {
    const n = id(c);
    if (!n) return c.json({ error: "Unknown finding." }, 404);
    try {
      if (!service) {
        const f = db.findings.approve(n, now());
        if (!f) return c.json({ error: "Unknown finding." }, 404);
        return c.json({ finding: findingView(f) });
      }
      const [f] = service.approveQaFindings(n);
      return c.json({ finding: findingView(f), state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/findings/:id/decline", async (c) => {
    const n = id(c);
    const b = await body(c);
    const f = n ? db.findings.decline(n, typeof b.reason === "string" ? b.reason.slice(0, 300) : "", now()) : null;
    if (!f) return c.json({ error: "Unknown finding." }, 404);
    if (f.status !== "declined") return c.json({ error: "A run is working on it; stop the run first." }, 409);
    service?.findingsChanged();
    return c.json({ finding: findingView(f), ...(service ? { state: service.state() } : {}) });
  });

  /** More about a job, or "Still happens": it runs again with Luka's words (ADR 0065, rows 2 and 4). */
  app.post("/api/findings/:id/detail", async (c) => {
    const n = id(c);
    if (!service) return c.json({ error: "Auto-runs are off on this hub." }, 404);
    if (!n) return c.json({ error: "Unknown finding." }, 404);
    const b = await body(c);
    try {
      const f = service.addDetail(n, { ...(typeof b.text === "string" ? { text: b.text } : {}), ...(typeof b.runId === "string" ? { runId: b.runId } : {}) });
      return c.json({ finding: findingView(f), state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/findings/:id/requeue", (c) => {
    const n = id(c);
    const f = n ? db.findings.requeue(n, now()) : null;
    if (!f) return c.json({ error: "Unknown finding." }, 404);
    if (f.status !== "queued") return c.json({ error: "A run is working on it; stop the run first." }, 409);
    service?.findingsChanged();
    return c.json({ finding: findingView(f), ...(service ? { state: service.state() } : {}) });
  });
}
