import fs from "node:fs/promises";
import type { Env, Hono } from "hono";
import { shotFile } from "./shots.js";
import type { CompanyTarget } from "./targets.js";

/** Project company endpoints (ADR 0045, 0046), mounted behind the hub's `/api/*` auth. */

export interface CompanyRoutesOptions {
  targets: CompanyTarget[];
  stateDir: string;
}

export function registerCompanyRoutes<E extends Env>(app: Hono<E>, company: CompanyRoutesOptions | undefined): void {
  app.get("/api/company/:project/shots/:sha/:name", async (c) => {
    const target = company?.targets.find((t) => t.id === c.req.param("project"));
    const file = target && shotFile(company!.stateDir, target.id, c.req.param("sha"), c.req.param("name"));
    if (!file) return c.json({ error: "No such screenshot." }, 404);
    return new Response(new Uint8Array(await fs.readFile(file)), {
      headers: { "content-type": "image/png", "cache-control": "private, max-age=86400" }
    });
  });
}
