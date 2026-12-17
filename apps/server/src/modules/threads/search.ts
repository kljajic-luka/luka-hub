import type { HubDatabase } from "../../db.js";
import type { AppHono } from "../../infra/context.js";
import { HttpError, readJsonBody, readOptionalString } from "../../infra/http.js";

/**
 * Local search across thread messages (ADR 0075 F29). A POST, so the words never sit in a URL,
 * a history or an access log; the hub logs neither the query nor what it found.
 */
export function registerMessageSearchRoute(app: AppHono, db: HubDatabase) {
  const index = db.messageSearch;
  app.post("/api/search/messages", async (c) => {
    const body = await readJsonBody<{ query?: unknown; workspaceId?: unknown; limit?: unknown }>(c, 8 * 1024);
    const query = readOptionalString(body.query, "query") ?? "";
    const workspaceId = readOptionalString(body.workspaceId, "workspaceId");
    if (body.limit !== undefined && (typeof body.limit !== "number" || !Number.isInteger(body.limit))) {
      throw new HttpError(400, "limit must be a whole number");
    }
    const result = index.search({ query, workspaceId, limit: body.limit as number | undefined });
    c.header("cache-control", "no-store");
    return c.json(result);
  });
}
