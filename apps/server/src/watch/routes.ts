import type { Env, Hono } from "hono";
import type { BriefVerdict } from "./store.js";
import type { WatchService } from "./service.js";

/**
 * Morning brief + watch endpoints (ADR 0024 Phase 1). Mounted behind the hub's
 * normal `/api/*` auth. When the watch loop is off (HUB_MORNING_BRIEF unset, e.g.
 * on the MacBook) the GET answers `enabled: false` and everything else is 404.
 */

const VERDICTS: readonly BriefVerdict[] = ["approved", "edited", "rejected"];
const MAX_MARKDOWN = 64 * 1024;
const MAX_REASON = 2000;

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function registerWatchRoutes<E extends Env>(app: Hono<E>, watch: WatchService | undefined): void {
  const off = { error: "The watch loop is off on this hub (set HUB_MORNING_BRIEF=true on the Mac mini)." };

  app.get("/api/morning-brief", (c) => {
    if (!watch) return c.json({ enabled: false, brief: null });
    return c.json({ enabled: true, brief: watch.latestBrief() });
  });

  app.post("/api/morning-brief/generate", async (c) => {
    if (!watch) return c.json(off, 404);
    const brief = await watch.generateBrief();
    return c.json({ brief });
  });

  app.get("/api/morning-brief/:date", (c) => {
    if (!watch) return c.json(off, 404);
    const date = c.req.param("date");
    if (!isDate(date)) return c.json({ error: "Date must be YYYY-MM-DD" }, 400);
    const brief = watch.getBrief(date);
    if (!brief) return c.json({ error: "No brief for that date" }, 404);
    return c.json({ brief, verdicts: watch.store.listVerdicts(date) });
  });

  app.post("/api/morning-brief/:date/verdict", async (c) => {
    if (!watch) return c.json(off, 404);
    const date = c.req.param("date");
    if (!isDate(date)) return c.json({ error: "Date must be YYYY-MM-DD" }, 400);
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON request body" }, 400);
    }
    const verdict = body.verdict as BriefVerdict;
    if (!VERDICTS.includes(verdict)) return c.json({ error: "verdict must be approved, edited or rejected" }, 400);
    const markdown = typeof body.markdown === "string" ? body.markdown : undefined;
    if (verdict === "edited" && !markdown?.trim()) return c.json({ error: "An edit needs the edited markdown" }, 400);
    if (markdown && markdown.length > MAX_MARKDOWN) return c.json({ error: "Edited brief is too long" }, 413);
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, MAX_REASON) || null : null;
    const brief = watch.setVerdict(date, {
      verdict,
      editedMarkdown: verdict === "edited" ? markdown : undefined,
      reason,
      via: body.via === "push" ? "push" : "card"
    });
    if (!brief) return c.json({ error: "No brief for that date" }, 404);
    return c.json({ brief });
  });

  app.get("/api/watch/status", (c) => {
    if (!watch) return c.json({ enabled: false });
    return c.json({
      enabled: true,
      ...watch.status(),
      latest: {
        ci: watch.store.latest("ci"),
        prs: watch.store.latest("prs"),
        stateDrift: watch.store.latest("state_drift"),
        quota: watch.store.latest("quota"),
        system: watch.store.latest("system")
      }
    });
  });

  app.post("/api/watch/collect", async (c) => {
    if (!watch) return c.json(off, 404);
    return c.json({ snapshot: await watch.collect() });
  });
}
