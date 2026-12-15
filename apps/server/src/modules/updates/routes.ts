import type { Env, Hono } from "hono";
import { UpdateError, type HubUpdater } from "../../selfUpdate.js";

/** `/api/hub/update`: behind the hub's `/api/*` auth like every other action. */
export function registerUpdateRoutes<E extends Env>(app: Hono<E>, updater: HubUpdater | undefined): void {
  app.get("/api/hub/update", (c) => c.json(updater ? updater.state() : { enabled: false }));

  app.post("/api/hub/update/check", async (c) => {
    if (!updater) return c.json({ error: "Updates are off on this hub." }, 404);
    await updater.refresh(true);
    return c.json(updater.state());
  });

  app.post("/api/hub/update", async (c) => {
    if (!updater) return c.json({ error: "Updates are off on this hub." }, 404);
    try {
      return c.json(await updater.apply(), 202);
    } catch (err) {
      if (err instanceof UpdateError) return c.json({ error: err.message, state: updater.state() }, err.status);
      throw err;
    }
  });

  app.post("/api/hub/update/rollback", async (c) => {
    if (!updater) return c.json({ error: "Updates are off on this hub." }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { to?: unknown };
    try {
      return c.json(await updater.rollback(typeof body.to === "string" ? body.to : undefined), 202);
    } catch (err) {
      if (err instanceof UpdateError) return c.json({ error: err.message, state: updater.state() }, err.status);
      throw err;
    }
  });
}
