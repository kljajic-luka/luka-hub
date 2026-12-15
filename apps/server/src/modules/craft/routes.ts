import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { AppServerDeps } from "../../appServerDeps.js";
import { craftNoteFinding } from "../../autoRun/findings.js";
import { findingView, type AutoRunService } from "../../autoRun/service.js";
import { CraftLabError, saveCraftTokens, validateCraftSave } from "../../craftLab.js";
import type { HubDatabase } from "../../db.js";
import { GitError } from "../../git.js";
import { publishBranchPr } from "../../gitPr.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";

/** Point-and-note findings and Craft Lab saves (ADR 0048 A6, A7). */
export function registerCraftRoutes(
  { app, hubDir, expectedGithubUser }: Pick<SharedRouteDeps, "app" | "hubDir" | "expectedGithubUser">,
  { db, autoRun, craftLabSave }: { db: HubDatabase; autoRun: AutoRunService | undefined; craftLabSave: AppServerDeps["craftLabSave"] }
): void {
  /**
   * Point-and-note (ADR 0048 A7): a note on one element, with a PNG of its area, becomes a
   * finding tagged `craft`. Screenshots live in `.hub/craft-notes/` (never committed).
   */
  const craftNotesDir = path.join(hubDir, ".hub", "craft-notes");
  app.post("/api/findings/craft-note", async (c) => {
    const b = await readJsonBody<Record<string, unknown>>(c);
    let screenshot: string | undefined;
    if (typeof b.image === "string" && b.image) {
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(b.image);
      const bytes = m ? Buffer.from(m[1], "base64") : null;
      if (!bytes || bytes.length > 6 * 1024 * 1024 || !bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        throw new HttpError(400, "image must be a PNG data URL under 6 MB");
      }
      const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.png`;
      await fs.mkdir(craftNotesDir, { recursive: true });
      await fs.writeFile(path.join(craftNotesDir, name), bytes);
      screenshot = `.hub/craft-notes/${name}`;
    }
    const rectIn = b.rect as Record<string, unknown> | undefined;
    const rect =
      rectIn && ["x", "y", "width", "height"].every((k) => typeof rectIn[k] === "number" && Number.isFinite(rectIn[k]))
        ? { x: rectIn.x as number, y: rectIn.y as number, width: rectIn.width as number, height: rectIn.height as number }
        : undefined;
    const input = craftNoteFinding({
      note: typeof b.note === "string" ? b.note : "",
      route: typeof b.route === "string" ? b.route.slice(0, 300) : "/",
      component: typeof b.component === "string" ? b.component : "",
      ...(typeof b.view === "string" ? { view: b.view.slice(0, 200) } : {}),
      ...(typeof b.width === "number" && Number.isFinite(b.width) ? { width: Math.round(b.width) } : {}),
      ...(typeof b.theme === "string" ? { theme: b.theme.slice(0, 20) } : {}),
      ...(screenshot ? { screenshot } : {}),
      ...(rect ? { rect } : {})
    });
    if ("error" in input) throw new HttpError(400, input.error);
    const { finding, created } = db.findings.observe(input, new Date());
    autoRun?.findingsChanged();
    return c.json({ finding: findingView(finding), created, screenshot: screenshot ?? null }, created ? 201 : 200);
  });

  app.get("/api/craft-notes/:file", async (c) => {
    const file = c.req.param("file");
    if (!/^[\w-]+\.png$/.test(file)) throw new HttpError(400, "Bad file name");
    try {
      const bytes = await fs.readFile(path.join(craftNotesDir, file));
      return c.body(new Uint8Array(bytes), 200, { "content-type": "image/png", "x-content-type-options": "nosniff" });
    } catch {
      throw new HttpError(404, "No such note screenshot");
    }
  });

  /** Craft Lab Save (ADR 0048 A6): token edits become a PR from a throwaway worktree. */
  app.post("/api/craft/save", async (c) => {
    let save;
    try {
      save = validateCraftSave(await readJsonBody<unknown>(c));
    } catch (err) {
      if (err instanceof CraftLabError) throw new HttpError(err.status, err.message);
      throw err;
    }
    try {
      const result = await (craftLabSave ?? saveCraftTokens)({
        repoDir: hubDir,
        save,
        publish: async (cwd, title, body) => {
          const res = await publishBranchPr(cwd, { expectedUser: expectedGithubUser, title, body });
          return { url: res.pr?.url ?? null };
        }
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof CraftLabError) throw new HttpError(err.status, err.message);
      if (err instanceof GitError) throw new HttpError(err.status, err.message);
      throw err;
    }
  });
}
