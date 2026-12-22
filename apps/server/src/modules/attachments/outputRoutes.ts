import fs from "node:fs/promises";
import type { HubDatabase, RunOutputKind } from "../../db.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError } from "../../infra/http.js";
import { markMissingOutputs, outputFileState, resolveOutputFilePath } from "../../outputs.js";

export function registerOutputRoutes(
  { app, hubDir }: Pick<SharedRouteDeps, "app" | "hubDir">,
  db: Pick<HubDatabase, "listRunOutputs" | "getRunOutput" | "deleteRunOutput">
): void {
  app.get("/api/outputs", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const runId = c.req.query("runId") || undefined;
    // One file of a run, by the path it has in the run's folder: how a link in a reply opens.
    const relPath = c.req.query("path") || undefined;
    const kindParam = c.req.query("kind");
    const kind: RunOutputKind | undefined =
      kindParam === "image" ||
      kindParam === "mockup" ||
      kindParam === "report" ||
      kindParam === "file"
        ? kindParam
        : undefined;
    const outputs = db.listRunOutputs({ workspaceId, threadId, runId, kind })
      .filter((o) => relPath === undefined || o.relPath === relPath);
    await markMissingOutputs(hubDir, outputs);
    return c.json({ workspaceId: workspaceId ?? null, outputs });
  });

  app.get("/api/outputs/:id/content", async (c) => {
    const id = c.req.param("id");
    const record = db.getRunOutput(id);
    if (!record) {
      throw new HttpError(404, `Unknown output: ${id}`);
    }
    let absPath: string;
    try {
      absPath = resolveOutputFilePath(hubDir, record);
    } catch {
      throw new HttpError(403, "Output path is outside the run outputs directory");
    }
    // Every folder on the way must still be a real one inside the run's outputs, not a link.
    const state = await outputFileState(hubDir, record);
    if (state === "protected") throw new HttpError(403, "Output must be a regular file");
    if (state === "absent") throw new HttpError(404, "Output file not found on disk");
    let content: Buffer;
    try {
      if (c.req.raw.method === "HEAD") return c.body(null, 200);
      content = await fs.readFile(absPath);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(404, "Output file not found on disk");
    }

    const headers: Record<string, string> = {
      // Clips, PDFs and packages have no viewer yet, only Download. They go out as plain bytes:
      // the iPhone app would leave the hub for a type it can show (HubWebView has no downloads).
      "content-type": record.kind === "file" ? "application/octet-stream" : record.mimeType,
      "content-length": String(content.length),
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600"
    };
    if (record.mimeType.startsWith("text/html") || record.mimeType.startsWith("image/svg+xml")) {
      headers["content-security-policy"] =
        "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data: blob:;";
    }
    return new Response(new Uint8Array(content), { status: 200, headers });
  });

  app.delete("/api/outputs/:id", async (c) => {
    const id = c.req.param("id");
    const record = db.getRunOutput(id);
    if (!record) {
      throw new HttpError(404, `Unknown output: ${id}`);
    }
    // Only the run's own regular file goes. A link, a folder or a path that now leads
    // elsewhere stays where it is, and so does its row (ADR 0075 F71). There is no Undo.
    const state = await outputFileState(hubDir, record);
    if (state === "protected") {
      throw new HttpError(409, `The hub left ${record.filename} in place: its path now leads to a link or out of the run's folder.`);
    }
    if (state === "file") {
      try {
        await fs.unlink(resolveOutputFilePath(hubDir, record));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
          throw new HttpError(500, `The hub could not delete ${record.filename}.`);
        }
      }
    }
    db.deleteRunOutput(id);
    return c.json({ ok: true });
  });
}
