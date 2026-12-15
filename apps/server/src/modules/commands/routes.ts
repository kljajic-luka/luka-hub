import type { Context, Env, Hono } from "hono";
import { commandIssue, MAX_COMMAND_CHARS, MAX_RUNNING, type CommandRunner } from "../../commandRuns.js";

/** Run a thread's code block (ADR 0054), mounted behind the hub's `/api/*` auth and origin checks. */

export interface CommandTarget {
  cwd: string;
  folder: string;
  branch: string | null;
  /** Waits for an agent that is editing the folder (ADR 0058, slice 3). */
  wait?: (signal: AbortSignal, note: (text: string) => void) => Promise<void>;
}

const FOLLOW_MS = 20_000;

export function registerCommandRoutes<E extends Env>(
  app: Hono<E>,
  runner: CommandRunner,
  /** The thread's folder; throws the hub's own HTTP errors for a thread that can't run commands. */
  resolveTarget: (threadId: string) => Promise<CommandTarget>
): void {
  const missing = (c: Context) => c.json({ error: "That run is gone. The hub keeps runs until it restarts." }, 404);

  app.get("/api/threads/:id/commands", (c) => c.json({ runs: runner.list(c.req.param("id")) }));

  app.post("/api/threads/:id/commands", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { command?: unknown; source?: unknown; confirmed?: unknown };
    const command = typeof body.command === "string" ? body.command.trim() : "";
    if (!command) return c.json({ error: "command is required" }, 400);
    if (command.length > MAX_COMMAND_CHARS || command.includes("\0")) return c.json({ error: "That command is too long to run here." }, 400);
    const target = await resolveTarget(c.req.param("id"));
    const issue = commandIssue(command);
    if (issue && !(issue.kind === "risky" && body.confirmed === true)) return c.json({ needs: issue });
    if (runner.running >= MAX_RUNNING) return c.json({ error: `${MAX_RUNNING} commands are already running. Stop one first.` }, 409);
    const source = typeof body.source === "string" && body.source.length <= MAX_COMMAND_CHARS ? body.source : command;
    return c.json({ run: runner.start({ threadId: c.req.param("id"), source, command, ...target }) });
  });

  // Held open until there is new output, so a page that slept just asks again from where it was.
  app.get("/api/commands/:id/output", async (c) => {
    const after = Math.max(0, Number(c.req.query("after")) || 0);
    const out = await runner.follow(c.req.param("id"), after, FOLLOW_MS, c.req.raw.signal);
    return out ? c.json(out) : missing(c);
  });

  app.post("/api/commands/:id/stop", async (c) => {
    const run = await runner.stop(c.req.param("id"));
    return run ? c.json({ run }) : missing(c);
  });
}
