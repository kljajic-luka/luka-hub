import fs from "node:fs/promises";
import type { HubDatabase, RunOutputKind } from "../../db.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError } from "../../infra/http.js";
import { markMissingOutputs, resolveOutputFilePath } from "../../outputs.js";

export function registerOutputRoutes(
  { app, hubDir }: Pick<SharedRouteDeps, "app" | "hubDir">,
  db: Pick<HubDatabase, "listRunOutputs" | "getRunOutput" | "deleteRunOutput">
): void {
  app.get("/api/outputs", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const kindParam = c.req.query("kind");
    const kind: RunOutputKind | undefined =
      kindParam === "image" ||
      kindParam === "mockup" ||
      kindParam === "report" ||
      kindParam === "file"
        ? kindParam
        : undefined;
    const outputs = db.listRunOutputs({ workspaceId, threadId, kind });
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
    let content: Buffer;
    try {
      const stat = await fs.lstat(absPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new HttpError(403, "Output must be a regular file");
      }
      if (c.req.raw.method === "HEAD") return c.body(null, 200);
      content = await fs.readFile(absPath);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(404, "Output file not found on disk");
    }

    const headers: Record<string, string> = {
      "content-type": record.mimeType,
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
    try {
      const absPath = resolveOutputFilePath(hubDir, record);
      await fs.rm(absPath, { force: true });
    } catch {
      // Ignore missing or invalid path during cleanup
    }
    db.deleteRunOutput(id);
    return c.json({ ok: true });
  });
}
