import fs from "node:fs/promises";
import type { Context, Env, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { RunnerError } from "./runner.js";
import type { AutoRunService, AutoRunState } from "./service.js";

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
  const out = value.map((v) => Number(String(v).replace(/^a/i, ""))).filter((n) => [1, 2, 3].includes(n));
  return [...new Set(out)];
}

export function registerAutoRunRoutes<E extends Env>(app: Hono<E>, service: AutoRunService | undefined, opts: { heartbeatMs?: number } = {}): void {
  const off = { error: "Auto-runs are off on this hub." };

  app.get("/api/auto-runs", (c) => {
    if (!service) return c.json({ enabled: false });
    return c.json(service.state());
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
        dryRun: b.dryRun === true,
        noMerge: b.noMerge === true
      });
      return c.json({ ...batch, state: service.state() }, batch.runs.length ? 202 : 200);
    } catch (err) {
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
    service.markSeen(ids);
    return c.json({ ok: true });
  });

  app.put("/api/auto-runs/kill-switch", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    if (typeof b.on !== "boolean") return c.json({ error: "on must be true or false" }, 400);
    return c.json({ ...service.setKillSwitch(b.on), state: service.state() });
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

  app.put("/api/auto-runs/accounts/:slot/pause", async (c) => {
    if (!service) return c.json(off, 404);
    const b = await body(c);
    try {
      const account = service.pause(Number(c.req.param("slot").replace(/^a/i, "")), {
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
    try {
      return c.json({ ...(await service.steer(c.req.param("id"), message)), state: service.state() }, 202);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/auto-runs/:id/discard", async (c) => {
    if (!service) return c.json(off, 404);
    try {
      await service.discard(c.req.param("id"));
      return c.json({ ok: true, state: service.state() });
    } catch (err) {
      return fail(c, err);
    }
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

  app.post("/api/auto-runs/:id/revert", (c) => {
    if (!service) return c.json(off, 404);
    try {
      return c.json({ ...service.revert(c.req.param("id")), state: service.state() }, 202);
    } catch (err) {
      return fail(c, err);
    }
  });
}
