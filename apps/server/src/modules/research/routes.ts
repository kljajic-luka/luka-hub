import fs from "node:fs/promises";
import path from "node:path";
import { resolveSafePath } from "@luka-ai-hub/core";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError } from "../../infra/http.js";
import { classifyOutputFile } from "../../outputs.js";
import type { ResearchService } from "../../research/service.js";

const RESEARCH_ASSET_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(?:png|jpe?g|gif|webp|svg)$/i;

interface ResearchRouteDeps {
  researchService: ResearchService | undefined;
  startResearchDecisionTurn: (runId: string) => Promise<"started" | "busy" | "skipped">;
  waitThenStartResearchDecisionTurn: (runId: string, queuedAt: number) => void;
}

export function registerResearchRoutes(
  { app }: Pick<SharedRouteDeps, "app">,
  { researchService, startResearchDecisionTurn, waitThenStartResearchDecisionTurn }: ResearchRouteDeps
): void {
  app.get("/api/research/runs", (c) => {
    const threadId = c.req.query("threadId")?.trim();
    if (!researchService) return c.json({ enabled: false, runs: [], weeklyRuns: 0 });
    if (!threadId) throw new HttpError(400, "threadId is required");
    return c.json({
      enabled: true,
      problem: researchService.problem,
      runs: researchService.list(threadId),
      weeklyRuns: researchService.weeklyRunCount()
    });
  });

  // Connection check (no research, no Gemini usage): wake, then poll the bot's status.json.
  app.post("/api/research/check", async (c) => {
    if (!researchService) throw new HttpError(404, "Deep Research is disabled");
    return c.json(await researchService.startCheck());
  });

  app.get("/api/research/check/:id", async (c) => {
    if (!researchService) throw new HttpError(404, "Deep Research is disabled");
    const id = c.req.param("id");
    if (!/^check-[A-Za-z0-9-]+$/.test(id)) throw new HttpError(400, "Invalid connection check id");
    const read = await researchService.readCheck(id);
    if (!read) return c.json({ id, answered: false });
    return read.ok ? c.json({ id, answered: true, status: read.status }) : c.json({ id, answered: true, error: read.reason });
  });

  app.post("/api/research/runs/:id/collect", async (c) => {
    if (!researchService) {
      throw new HttpError(404, "Deep Research is disabled");
    }
    const id = c.req.param("id");
    const existing = researchService.get(id);
    if (!existing) {
      throw new HttpError(404, `Unknown research run: ${id}`);
    }
    const run = await researchService.collectAgain(id);
    return c.json({ run, weeklyRuns: researchService.weeklyRunCount() });
  });

  // Decision cards for a landed report that has none yet (it waits if the thread is busy).
  app.post("/api/research/runs/:id/decide", async (c) => {
    if (!researchService) throw new HttpError(404, "Deep Research is disabled");
    const run = researchService.get(c.req.param("id"));
    if (!run) throw new HttpError(404, "Unknown research run");
    if (run.status !== "ready" || !run.stagedPath) throw new HttpError(409, "The report has not landed yet");
    if (run.decisionMessageId) return c.json({ outcome: "done", decisionMessageId: run.decisionMessageId });
    const outcome = await startResearchDecisionTurn(run.id);
    if (outcome === "busy") waitThenStartResearchDecisionTurn(run.id, Date.now());
    return c.json({ outcome: outcome === "busy" ? "queued" : outcome });
  });

  app.get("/api/research/runs/:id/assets/:name", async (c) => {
    if (!researchService) {
      throw new HttpError(404, "Deep Research is disabled");
    }
    const id = c.req.param("id");
    const name = c.req.param("name");
    if (!RESEARCH_ASSET_NAME.test(name)) {
      throw new HttpError(400, "Invalid research asset name");
    }
    const run = researchService.get(id);
    if (!run || !run.stagedPath) {
      throw new HttpError(404, "Research asset not found");
    }
    const absPath = resolveSafePath(path.join(run.stagedPath, "assets"), name);
    let content: Buffer;
    try {
      const stat = await fs.lstat(absPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new HttpError(403, "Asset must be a regular file");
      }
      content = await fs.readFile(absPath);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(404, "Research asset file not found");
    }
    const { mimeType } = classifyOutputFile(name);
    const headers: Record<string, string> = {
      "content-type": mimeType,
      "content-length": String(content.length),
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600"
    };
    if (mimeType.startsWith("image/svg+xml")) {
      headers["content-security-policy"] = "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data: blob:;";
    }
    return new Response(new Uint8Array(content), { status: 200, headers });
  });
}
