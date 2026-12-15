import type { Context, Env, Hono } from "hono";
import type { BriefVerdict } from "../../watch/store.js";
import type { OfferAction, WatchService } from "../../watch/service.js";

/**
 * Morning brief + watch endpoints (ADR 0024 Phase 1). Mounted behind the hub's
 * normal `/api/*` auth. When the watch loop is off (HUB_MORNING_BRIEF unset, e.g.
 * on the MacBook) the GET answers `enabled: false` and everything else is 404.
 */

const VERDICTS: readonly BriefVerdict[] = ["approved", "edited", "rejected"];
const MAX_MARKDOWN = 64 * 1024;
const MAX_REASON = 2000;
const OFFER_ACTIONS: readonly OfferAction[] = ["claim", "present", "release", "later", "read"];
const MAX_ID = 128;

async function jsonObject(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await c.req.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function id(value: unknown): string | null {
  return typeof value === "string" && value.trim() && value.length <= MAX_ID ? value.trim() : null;
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function registerWatchRoutes<E extends Env>(app: Hono<E>, watch: WatchService | undefined): void {
  const off = { error: "The watch loop is off on this hub (set HUB_MORNING_BRIEF=true on the Mac mini)." };

  /** A POST about one brief date: the watch loop, the date and a JSON object body, or the refusal. */
  const dated = async (c: Context<E>): Promise<{ watch: WatchService; date: string; body: Record<string, unknown> } | Response> => {
    if (!watch) return c.json(off, 404);
    const date = c.req.param("date") ?? "";
    if (!isDate(date)) return c.json({ error: "Date must be YYYY-MM-DD" }, 400);
    const body = await jsonObject(c);
    if (!body) return c.json({ error: "The request body must be a JSON object" }, 400);
    return { watch, date, body };
  };

  app.get("/api/morning-brief", (c) => {
    if (!watch) return c.json({ enabled: false, brief: null });
    // `offer` and `recent` are for Calm Home (slice 10d); older clients read `brief` only.
    return c.json({ enabled: true, brief: watch.latestBrief(), offer: watch.offer(), recent: watch.recent() });
  });

  // Calm slice 10d: claim, show, give back, put off or open the day's Home offer. Never a verdict.
  app.post("/api/morning-brief/:date/offer", async (c) => {
    const req = await dated(c);
    if (req instanceof Response) return req;
    const { watch, date, body } = req;
    const action = body.action as OfferAction;
    if (!OFFER_ACTIONS.includes(action)) return c.json({ error: "action must be claim, present, release, later or read" }, 400);
    const claimant = id(body.claimant);
    const token = id(body.token);
    if (action === "claim" && !claimant) return c.json({ error: "A claim needs the claimant" }, 400);
    if ((action === "present" || action === "release") && !token) return c.json({ error: `${action} needs the claim's token` }, 400);
    const result = watch.offerAction(date, action, { claimant: claimant ?? undefined, token: token ?? undefined });
    if (!result.ok) return c.json({ code: result.code, offer: result.offer }, result.code === "no-brief" ? 404 : 409);
    return c.json(result);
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
    return c.json({ brief, verdicts: watch.store.listVerdicts(date), revision: watch.store.briefRevision(date) });
  });

  app.post("/api/morning-brief/:date/verdict", async (c) => {
    const req = await dated(c);
    if (req instanceof Response) return req;
    const { watch, date, body } = req;
    const verdict = body.verdict as BriefVerdict;
    if (!VERDICTS.includes(verdict)) return c.json({ error: "verdict must be approved, edited or rejected" }, 400);
    const markdown = typeof body.markdown === "string" ? body.markdown : undefined;
    if (verdict === "edited" && !markdown?.trim()) return c.json({ error: "An edit needs the edited markdown" }, 400);
    if (markdown && markdown.length > MAX_MARKDOWN) return c.json({ error: "Edited brief is too long" }, 413);
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, MAX_REASON) || null : null;
    const via = body.via === "push" ? "push" : body.via === "home" ? "home" : "card";
    // Calm Home (slice 10d) names the version it saw and always gives a reason to reject.
    const expected = body.expectedRevision;
    if (via === "home" && !(typeof expected === "number" && Number.isInteger(expected) && expected >= 0)) {
      return c.json({ error: "A verdict from Home names the revision it saw" }, 400);
    }
    if (via === "home" && verdict === "rejected" && !reason) return c.json({ error: "Say why you reject the brief" }, 400);
    const brief = watch.setVerdict(date, {
      verdict,
      editedMarkdown: verdict === "edited" ? markdown : undefined,
      reason,
      via,
      ...(via === "home" ? { expectedRevision: expected as number } : {})
    });
    if (!brief) {
      const current = watch.getBrief(date);
      if (!current) return c.json({ error: "No brief for that date" }, 404);
      const revision = watch.store.briefRevision(date);
      if (via === "home") return c.json({ code: "changed", error: "The brief changed since you opened it.", brief: current, revision }, 409);
      // A late tap on the push's Approve never replaces a verdict given on the card.
      return c.json({ error: `This brief is already ${current.status}; change it on the hub card.`, brief: current }, 409);
    }
    return c.json({ brief, revision: watch.store.briefRevision(date) });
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
