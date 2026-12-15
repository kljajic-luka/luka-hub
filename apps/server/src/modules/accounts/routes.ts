/**
 * Subscription accounts: 5-hour and weekly usage, model and thinking pickers, the usage reset
 * check, Antigravity's Google accounts (ADR 0013) and the Claude sign-in screen.
 */
import { SelectionError, isAccountAgent } from "../../accounts.js";
import type { ClaudeConnection } from "../../claudeConnection.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import type { AccountSelections } from "./selection.js";

export interface AccountRouteDeps {
  selections: Pick<AccountSelections, "requireAccounts" | "saveThreadSelection">;
  connection?: ClaudeConnection;
  /** After a sign-in step, so work waiting on Claude looks again. */
  onConnectionChanged(): void;
}

function accountAgentParam(value: string) {
  if (!isAccountAgent(value)) throw new HttpError(404, `No subscription account for agent: ${value}`);
  return value;
}

/** A refused pick is the caller's mistake (400); anything else keeps its own status. */
async function selectionCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof SelectionError) throw new HttpError(400, err.message);
    throw err;
  }
}

export function registerAccountRoutes(infra: Pick<SharedRouteDeps, "app">, deps: AccountRouteDeps): void {
  const { app } = infra;
  const { requireAccounts, saveThreadSelection } = deps.selections;

  app.post("/api/accounts/claude/connection", async c => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    if (!deps.connection) return c.json({ state: "unavailable" });
    const origin = c.req.header("origin");
    const host = c.req.header("host");
    const local = /^(localhost|127[.]0[.]0[.]1|\[::1\])(:\d+)?$/.test(host ?? "");
    if (!host || !(origin === "https://" + host || (local && origin === "http://" + host)) ||
        (!local && c.get("auth").authMethod === "open") || !c.req.header("content-type")?.startsWith("application/json")) {
      return c.json({ state: "unknown" }, 403);
    }
    try {
      const { owner, action, value, id } = await c.req.json();
      if (typeof owner !== "string" || !/^[a-f0-9-]{36}$/.test(owner)) return c.json({ state: "unknown" }, 400);
      const res = await deps.connection.act(owner, action, value, id);
      deps.onConnectionChanged();
      return c.json(res);
    } catch {
      return c.json({ state: "unknown" }, 400);
    }
  });

  app.get("/api/accounts", async (c) => {
    return c.json({ accounts: await requireAccounts().snapshots() });
  });

  app.get("/api/accounts/:agent", async (c) => {
    const agent = accountAgentParam(c.req.param("agent"));
    return c.json(await requireAccounts().snapshot(agent));
  });

  app.post("/api/accounts/:agent/refresh", async (c) => {
    const agent = accountAgentParam(c.req.param("agent"));
    try {
      return c.json(await requireAccounts().refresh(agent));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, err instanceof Error ? err.message : "Usage check failed");
    }
  });

  app.put("/api/accounts/:agent/reset-check", async (c) => {
    const agent = accountAgentParam(c.req.param("agent"));
    const body = await readJsonBody<{ enabled?: unknown; automatic?: boolean; includedOnly?: boolean; personalQuotaProfile?: boolean }>(c);
    if (typeof body.enabled !== "boolean") throw new HttpError(400, "Expected enabled");
    if (body.automatic !== undefined && typeof body.automatic !== "boolean") throw new HttpError(400, "Expected automatic flag");
    if (agent === "codex" && body.enabled && body.automatic && body.personalQuotaProfile !== true) {
      throw new HttpError(400, "Confirm the dedicated personal Plus profile");
    }
    if (body.enabled && body.automatic && body.includedOnly !== true) throw new HttpError(400, "Confirm paid usage is off");
    const enabled = body.enabled;
    return c.json(await selectionCall(() => requireAccounts().setResetCheck(enabled, agent, body.automatic === true)));
  });

  app.put("/api/accounts/:agent/selection", async (c) => {
    const agent = accountAgentParam(c.req.param("agent"));
    const body = await readJsonBody<{ model?: unknown; effort?: unknown; threadId?: string }>(c);
    return c.json(await selectionCall(async () => {
      if (body.threadId !== undefined) {
        if (typeof body.threadId !== "string") throw new HttpError(400, "Invalid threadId");
        return saveThreadSelection(body.threadId, agent, body);
      }
      return requireAccounts().setSelection(agent, body);
    }));
  });

  // ADR 0013: which of Luka's Google accounts agy turns run on. Only ever on his click.
  app.put("/api/accounts/antigravity/active-account", async (c) => {
    const body = await readJsonBody<{ slot?: unknown }>(c);
    return c.json(await selectionCall(() => requireAccounts().setActiveAgyAccount(body.slot)));
  });

  // ADR 0013: prepares the next account folder and opens agy's own sign-in in Terminal.
  app.post("/api/accounts/antigravity/add-account", async (c) => {
    const body = await readJsonBody<{ slot?: unknown }>(c).catch(() => ({ slot: undefined }));
    return c.json(await selectionCall(() => requireAccounts().addAgyAccount(body.slot)));
  });
}
