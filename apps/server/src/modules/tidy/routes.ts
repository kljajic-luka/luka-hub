import { streamSSE } from "hono/streaming";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { isAccountAgent } from "../../accounts.js";
import { type BtwModelCatalog, resolveFastBtwModel } from "../../btw.js";
import type { SharedRouteDeps } from "../../infra/context.js";
import { HttpError, readJsonBody } from "../../infra/http.js";
import { MAX_PROMPT_TIDY_CHARS } from "../../promptTidy.js";
import { groundTidyClashes } from "../../tidy/clashes.js";
import { TIDY_CLAUDE_RUNNERS } from "../../tidy/engine.js";
import { groundTidy } from "../../tidy/grounding.js";
import { maskSecrets } from "../../tidy/mask.js";
import { TIDY_OUTCOMES, type TidyRunOutcome, tidyWeekLine } from "../../tidy/runsStore.js";
import { adapterTidyRunner, runTidyClean, type TidyCleanRunner, type TidyStreamEvent } from "../../tidy/stream.js";
import type { TurnRouteDeps } from "../../turnRouteDeps.js";

/** Tidy up (ADR 0061): the streamed clean, its outcome and the week line for Home. */
export function registerTidyRoutes(infra: Pick<SharedRouteDeps, "app">, ctx: TurnRouteDeps) {
  const { app } = infra;
  const { adapterMap, db, deps, resolveWorkspaceContext, tidyIndexFor } = ctx;
  /**
   * Tidy up v3 (ADR 0061), server side: one streamed call that only cleans Luka's words.
   * Events: `runner` (an attempt starts; earlier text is void), `delta` (cleaned words),
   * `trailer` (kind, ambition, refs, questions), `guard` (hits with the sentence to restore)
   * and `done` (the final text, timings and the log row's id). It fails open: when no runner
   * answers, `done` carries his own text. Voice notes use it too: a transcript lands raw in the
   * box and is cleaned on the same press (decision 7).
   */
  app.post("/api/prompt/tidy/stream", async (c) => {
    const body = await readJsonBody<{ text?: string; workspaceId?: string; threadId?: string; mode?: string; source?: string }>(c);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) throw new HttpError(400, "text is required");
    if (body.mode !== undefined && body.mode !== "clean" && body.mode !== "restructure") throw new HttpError(400, "mode must be clean or restructure");
    // Restructure (decision 6): the same stream and the same guard, over a text already tidied.
    const restructure = body.mode === "restructure";
    const source = restructure && typeof body.source === "string" ? body.source.trim() : "";
    if (Math.max(text.length, source.length) > MAX_PROMPT_TIDY_CHARS) throw new HttpError(413, "This prompt is too long to tidy.");
    const thread = body.threadId ? db.getThread(body.threadId) : null;
    const { workspace } = resolveWorkspaceContext(body.workspaceId ?? thread?.workspaceId);

    // A folder with no project in or above it: the call cleans words and needs no rules.
    const tidyCwd = deps.tidy?.cwd ?? path.join(os.tmpdir(), "luka-hub-tidy");
    fsSync.mkdirSync(tidyCwd, { recursive: true });
    // ADR 0061 decision 2: Claude Sonnet at low effort, then Haiku, then Antigravity's fast model.
    const runners: TidyCleanRunner[] = [];
    const claude = adapterMap.get("claude");
    if (claude && !claude.stub && (await claude.available().catch(() => false))) {
      for (const { model, label, effort: efforts } of TIDY_CLAUDE_RUNNERS) {
        const effort = efforts[restructure ? "restructure" : "clean"];
        runners.push(adapterTidyRunner({ adapter: claude, name: `Claude ${label}`, model, effort, modelLabel: `${label} · ${effort}`, cwd: tidyCwd }));
      }
    }
    const agy = adapterMap.get("antigravity");
    if (agy && !agy.stub && (await agy.available().catch(() => false))) {
      runners.push({
        id: agy.id,
        name: "Antigravity",
        // The catalog is only read if the Claude runners have failed, so it never delays them.
        run: async (call) => {
          const catalog: BtwModelCatalog | undefined =
            deps.accounts && isAccountAgent(agy.id) ? await deps.accounts.modelCatalog(agy.id).catch(() => undefined) : undefined;
          const fast = resolveFastBtwModel(agy.id, catalog);
          return adapterTidyRunner({
            adapter: agy,
            name: "Antigravity",
            cwd: workspace.path,
            workspaceName: workspace.name,
            inlineSystem: true,
            ...(fast.model ? { model: fast.model } : {}),
            ...(fast.effort ? { effort: fast.effort } : {})
          }).run(call);
        }
      });
    }

    const recent = thread && !restructure
      ? db
          .listMessages(thread.id)
          .filter((m) => m.role === "user" || m.role === "assistant")
          .slice(-4)
          .map((m) => ({ role: m.role, content: m.content }))
      : [];
    // The pre-pass: exact hits and the shortlist, from the index (a few ms once built).
    const startedAt = Date.now();
    const index = await tidyIndexFor(workspace);
    const grounding = index && !restructure ? groundTidy(index, text) : undefined;
    const clashes = index && !restructure ? groundTidyClashes(index, text) : undefined;

    return streamSSE(c, async (stream) => {
      const abort = new AbortController();
      const onClientGone = () => abort.abort(new Error("cancelled"));
      stream.onAbort(onClientGone);
      c.req.raw.signal?.addEventListener("abort", onClientGone, { once: true });
      let writing: Promise<unknown> = Promise.resolve();
      const emit = (ev: TidyStreamEvent) => {
        writing = writing.then(() => stream.writeSSE({ event: ev.event, data: JSON.stringify(ev.data) })).catch(() => undefined);
      };
      try {
        await runTidyClean({
          text,
          ...(restructure ? { mode: "restructure" as const, source } : {}),
          thread: recent,
          runners,
          signal: abort.signal,
          emit,
          startedAt,
          ...(grounding ? { grounding } : {}),
          ...(clashes ? { clashes } : {}),
          repoFiles: index?.files() ?? [],
          ...(workspace.kind === "repo" ? { repoRoot: workspace.path } : {}),
          ...(deps.tidy?.firstWordTimeoutMs !== undefined ? { firstWordTimeoutMs: deps.tidy.firstWordTimeoutMs } : {}),
          ...(deps.tidy?.callTimeoutMs !== undefined ? { callTimeoutMs: deps.tidy.callTimeoutMs } : {}),
          onAttempt: (runner, reply, attempt) => {
            db.recordAgentUsage({
              agent: runner.id,
              workspaceId: workspace.id,
              threadId: thread?.id ?? null,
              model: runner.model ?? null,
              kind: "prompt_tidy",
              response: reply.response ?? reply,
              durationMs: attempt.durationMs
            });
          },
          onResult: (result) => {
            try {
              return db.tidyRuns.record(result, { workspaceId: workspace.id, threadId: thread?.id ?? null });
            } catch (err) {
              // The log is for learning later; losing a row must not cost him the tidy.
              console.warn(`[tidy] run not logged: ${err instanceof Error ? err.message : String(err)}`);
              return undefined;
            }
          }
        });
      } finally {
        c.req.raw.signal?.removeEventListener("abort", onClientGone);
        await writing;
      }
    });
  });

  /** What Luka did with a tidy (sent as is, edited, undone), for the local log. The composer reports it. */
  app.post("/api/prompt/tidy/runs/:id/outcome", async (c) => {
    const body = await readJsonBody<{ outcome?: string; sentText?: string; detail?: unknown }>(c);
    if (!(TIDY_OUTCOMES as readonly string[]).includes(body.outcome ?? "")) {
      throw new HttpError(400, `outcome must be one of ${TIDY_OUTCOMES.join(", ")}`);
    }
    const id = c.req.param("id");
    if (!db.tidyRuns.get(id)) throw new HttpError(404, "Unknown tidy run");
    const sentText = typeof body.sentText === "string" ? maskSecrets(body.sentText.slice(0, MAX_PROMPT_TIDY_CHARS)).masked : undefined;
    const detail = body.detail && typeof body.detail === "object" && !Array.isArray(body.detail) ? (body.detail as Record<string, unknown>) : undefined;
    const saved = db.tidyRuns.setOutcome(id, {
      outcome: body.outcome as TidyRunOutcome,
      ...(sentText !== undefined ? { sentText } : {}),
      ...(detail ? { detail } : {})
    });
    if (!saved) throw new HttpError(409, "This tidy run already has an outcome");
    return c.json({ ok: true });
  });

  /** The last seven days of Tidy up in one line for Home; no line when it was not used. */
  app.get("/api/prompt/tidy/week", (c) => {
    const week = db.tidyRuns.week(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
    return c.json({ ...week, line: tidyWeekLine(week) });
  });
}
