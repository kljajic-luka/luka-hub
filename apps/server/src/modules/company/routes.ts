import fs from "node:fs/promises";
import type { Context, Env, Hono } from "hono";
import type { CompanyBuilder } from "../../company/builder.js";
import type { CompanyDecision, CompanyFindingStore } from "../../company/findings.js";
import { runShotFile } from "../../company/runs.js";
import { shotFile } from "../../company/shots.js";
import type { CompanyTarget } from "../../company/targets.js";
import { projectView } from "../../company/view.js";

/** Project company endpoints (ADR 0045, 0046), mounted behind the hub's `/api/*` auth. */

export interface CompanyRoutesOptions {
  targets: CompanyTarget[];
  workspaceFor?: (dir: string) => string | undefined;
  stateDir: string;
  store: CompanyFindingStore;
  builder?: () => CompanyBuilder | undefined;
  now?: () => Date;
}

/** Luka's words on the card. */
const DECISIONS: Record<string, CompanyDecision> = { go: "approved", later: "later", never: "never" };

export function registerCompanyRoutes<E extends Env>(app: Hono<E>, company: CompanyRoutesOptions | undefined): void {
  const now = () => company?.now?.() ?? new Date();
  const view = (target: CompanyTarget) => ({ workspaceId: company?.workspaceFor?.(target.repoDir), ...projectView(target, { stateDir: company!.stateDir, store: company!.store, builder: company!.builder?.(), now: now() }) });
  const targetOf = (id: string) => company?.targets.find((t) => t.id === id);
  const png = async (c: Context, file: string | null | undefined) =>
    file
      ? new Response(new Uint8Array(await fs.readFile(file)), { headers: { "content-type": "image/png", "cache-control": "private, max-age=86400" } })
      : c.json({ error: "No such screenshot." }, 404);

  app.get("/api/company", (c) => c.json({ enabled: Boolean(company), projects: company ? company.targets.map(view) : [] }));

  app.post("/api/company/:project/findings/:id/decision", async (c) => {
    const target = targetOf(c.req.param("project"));
    const finding = target && company!.store.get(Number(c.req.param("id")));
    if (!target || !finding || finding.project !== target.id) return c.json({ error: "No such proposal." }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { decision?: unknown };
    const decision = typeof body.decision === "string" ? DECISIONS[body.decision] : undefined;
    if (!decision) return c.json({ error: "decision is go, later or never." }, 400);
    if (finding.status === "building" || finding.status === "resolved") return c.json({ error: "That one is already being built or done.", project: view(target) }, 409);
    company!.store.decide(finding.id, decision, now());
    // Start now rather than at the next minute; the answer does not wait for it.
    if (decision === "approved") void company!.builder?.()?.tick();
    return c.json({ project: view(target) });
  });

  app.get("/api/company/:project/shots/:sha/:name", (c) => {
    const target = targetOf(c.req.param("project"));
    return png(c, target && shotFile(company!.stateDir, target.id, c.req.param("sha"), c.req.param("name")));
  });

  app.get("/api/company/:project/runs/:run/shots/:name", (c) => {
    const target = targetOf(c.req.param("project"));
    return png(c, target && runShotFile(company!.stateDir, target.id, c.req.param("run"), c.req.param("name")));
  });
}
