import fs from "node:fs/promises";
import type { Context, Env, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { HubDatabase } from "../db.js";
import { syncAutoRunOutcomeToRetro } from "../retro.js";
import { FINDING_STATUSES, frictionFinding, parseJobPick, type FindingStatus } from "./findings.js";
import { parseLane } from "./lanes.js";
import { OUTCOME_VERDICTS, type OutcomeVerdict } from "./outcomes.js";
import { RunnerError } from "./runner.js";
import { findingView, type AutoRunService, type AutoRunState } from "./service.js";

/**
 * Auto-run supervisor endpoints (ADR 0027), mounted behind the hub's `/api/*` auth
 * (Tailscale identity or HUB_TOKEN, ADR 0020). Every action answers at once; the work
 * itself shows up in the state stream.
 */

const MAX_STEER = 4000;

async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await c.req.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function fail(c: Context, err: unknown) {
  if (err instanceof RunnerError) return c.json({ error: err.message }, err.status);
  return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
}

function slots(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.map(parseLane).filter((n) => n !== undefined);
  return [...new Set(out)];
}

/** "F12", "12" or 12: the finding Luka tapped Run on. */
function findingId(value: unknown): number | undefined {
  const n = Number(String(value ?? "").replace(/^f/i, ""));
  return value !== undefined && value !== null && value !== "" && Number.isInteger(n) && n > 0 ? n : undefined;
}

export function registerAutoRunRoutes<E extends Env>(app: Hono<E>, service: AutoRunService | undefined, opts: { heartbeatMs?: number } = {}): void {
  const off = { error: "Auto-runs are off on this hub." };

  app.get("/api/auto-runs", (c) => {
    if (!service) return c.json({ enabled: false });
    return c.json(service.state());
  });

  app.get("/api/auto-runs/outcomes", (c) => {
    if (!service) return c.json({ enabled: false });
    return c.json(service.outcomesView());
  });

  app.get("/api/auto-runs/stream", (c) => {
    if (!service) return c.json(off, 404);
    return streamSSE(c, async (stream) => {
      let writing: Promise<unknown> = Promise.resolve();
      const write = (event: string, data: unknown) => {
        writing = writing.then(() => stream.writeSSE({ event, data: JSON.stringify(data) })).catch(() => undefined);
      };
      write("state", service.state());
      const unsubscribe = service.subscribe((state: AutoRunState) => write("state", state));
      const heartbeat = setInterval(() => write("ping", {}), opts.heartbeatMs ?? 15_000);
      await new Promise<void>((resolve) => {
        stream.onAbort(() => resolve());
      });
      clearInterval(heartbeat);
      unsubscribe();
      await writing;
    });
  });

  app.post("/api/auto-runs/start", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    try {
      const batch = await service.startRuns({
        ...(slots(b.accounts) ? { accounts: slots(b.accounts) } : {}),
        ...(findingId(b.findingId) !== undefined ? { findingId: findingId(b.findingId) } : {}),
        ...(b.max === 1 ? { max: 1 } : {}),
        dryRun: b.dryRun === true,
        noMerge: b.noMerge === true
      });
      return c.json({ ...batch, state: service.state() }, batch.runs.length ? 202 : 200);
    } catch (err) {
      // A check that failed is a step in the start state too, so the sheet gets it with the error.
      if (err instanceof RunnerError) return c.json({ error: err.message, state: service.state() }, err.status);
      return fail(c, err);
    }
  });

  app.post("/api/auto-runs/stop-all", (c) => {
    if (!service) return c.json(off, 404);
    return c.json({ stopped: service.stopAll(), state: service.state() });
  });

  app.post("/api/auto-runs/seen", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string").slice(0, 100) : [];
    const activeMs = typeof b.activeMs === "number" ? b.activeMs : undefined;
    service.markSeen(ids, activeMs);
    return c.json({ ok: true });
  });

  app.put("/api/auto-runs/kill-switch", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    if (typeof b.on !== "boolean") return c.json({ error: "on must be true or false" }, 400);
    return c.json({ ...service.setKillSwitch(b.on), state: service.state() });
  });

  app.put("/api/auto-runs/pause", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    if (typeof b.paused !== "boolean") return c.json({ error: "paused must be true or false" }, 400);
    return c.json({ ...service.setPaused(b.paused), state: service.state() });
  });

  app.put("/api/auto-runs/cap", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    try {
      return c.json({ ...service.setCap(Number(b.cap)), state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
  });

  /** The seat chain: Luka's order and the Codex switch (ADR 0057, slice e). */
  app.put("/api/auto-runs/seats", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    try {
      return c.json({ ...service.setSeats({ order: b.order, codex: b.codex }), state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.put("/api/auto-runs/accounts/:slot/pause", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    try {
      const account = service.pause(parseLane(c.req.param("slot")) ?? 0, {
        ...(typeof b.hours === "number" ? { hours: b.hours } : {}),
        resume: b.resume === true
      });
      return c.json({ account, state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/auto-runs/:id/stop", (c) => {
    if (!service) return c.json(off, 404);
    try {
      return c.json({ ...service.stopRun(c.req.param("id")), state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/auto-runs/:id/steer", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    const message = typeof b.message === "string" ? b.message.trim() : "";
    if (!message) return c.json({ error: "message is required" }, 400);
    if (message.length > MAX_STEER) return c.json({ error: `Keep the steer under ${MAX_STEER} characters.` }, 413);
    const activeMs = typeof b.activeMs === "number" ? b.activeMs : undefined;
    try {
      return c.json({ ...(await service.steer(c.req.param("id"), message, activeMs)), state: service.state() }, 202);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/auto-runs/:id/discard", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    const activeMs = typeof b.activeMs === "number" ? b.activeMs : undefined;
    try {
      await service.discard(c.req.param("id"), activeMs);
      return c.json({ ok: true, state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/auto-runs/:id/attention", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    const activeMs = typeof b.activeMs === "number" && Number.isFinite(b.activeMs) ? b.activeMs : 0;
    if (activeMs <= 0) return c.json({ error: "activeMs must be positive" }, 400);
    const outcome = service.recordAttention(c.req.param("id"), activeMs);
    if (!outcome) return c.json({ error: "Unknown run outcome." }, 404);
    return c.json({ outcome, state: service.state() });
  });

  // ---- The job page (ADR 0065, slice 4) ----

  /** One run with its page. The state holds two days; an older job opens through this. */
  app.get("/api/auto-runs/:id", (c) => {
    if (!service) return c.json(off, 404);
    const run = service.runView(c.req.param("id"));
    return run ? c.json({ run }) : c.json({ error: "Unknown run." }, 404);
  });

  for (const what of ["merge", "close"] as const) {
    app.post(`/api/auto-runs/:id/${what}`, async (c) => {
      if (!service) return c.json(off, 404);
      try {
        await service.decide(c.req.param("id"), what);
        return c.json({ ok: true, state: service.state() });
      } catch (err) {
        return fail(c, err);
      }
    });
  }

  app.get("/api/auto-runs/:id/fix", (c) => {
    if (!service) return c.json(off, 404);
    try {
      return c.json(service.fixThread(c.req.param("id")));
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/auto-runs/:id/fix", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    if (typeof b.threadId !== "string" || !b.threadId) return c.json({ error: "threadId is required" }, 400);
    try {
      service.handOver(c.req.param("id"), b.threadId);
      return c.json({ ok: true, state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/api/auto-runs/:id/pictures/:file", async (c) => {
    if (!service) return c.json(off, 404);
    const file = service.picturePath(c.req.param("id"), c.req.param("file").replace(/\.png$/, ""));
    const data = file ? await fs.readFile(file).catch(() => null) : null;
    if (!data) return c.json({ error: "No such picture." }, 404);
    return c.body(new Uint8Array(data), 200, { "content-type": "image/png", "cache-control": "private, max-age=86400, immutable", "x-content-type-options": "nosniff" });
  });

  // A run's visual receipt (ADR 0028): PNGs from its own shots folder, nothing else.
  app.get("/api/auto-runs/:id/shots/:file", async (c) => {
    if (!service) return c.json(off, 404);
    const file = service.shotPath(c.req.param("id"), c.req.param("file"));
    if (!file) return c.json({ error: "No such screenshot." }, 404);
    try {
      const data = await fs.readFile(file);
      return c.body(new Uint8Array(data), 200, {
        "content-type": "image/png",
        "cache-control": "private, max-age=86400, immutable",
        "x-content-type-options": "nosniff"
      });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return c.json({ error: "No such screenshot." }, 404);
      }
      throw err;
    }
  });

  app.post("/api/auto-runs/:id/revert", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    const activeMs = typeof b.activeMs === "number" ? b.activeMs : undefined;
    try {
      return c.json({ ...service.revert(c.req.param("id"), activeMs), state: service.state() }, 202);
    } catch (err) {
      return fail(c, err);
    }
  });
}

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
