import fs from "node:fs/promises";
import type { Env, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { parseLane } from "../../autoRun/lanes.js";
import { RunnerError } from "../../autoRun/runner.js";
import type { AutoRunService, AutoRunState } from "../../autoRun/service.js";
import { body, fail } from "./request.js";

/**
 * Auto-run supervisor endpoints (ADR 0027), mounted behind the hub's `/api/*` auth
 * (Tailscale identity or HUB_TOKEN, ADR 0020). Every action answers at once; the work
 * itself shows up in the state stream.
 */

const MAX_STEER = 4000;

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
