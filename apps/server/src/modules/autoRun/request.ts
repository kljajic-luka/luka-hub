import type { Context } from "hono";
import { RunnerError } from "../../autoRun/runner.js";

/** The JSON object a request sent, or an empty one. */
export async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await c.req.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A runner refusal with its own status; anything else is a 500. */
export function fail(c: Context, err: unknown) {
  if (err instanceof RunnerError) return c.json({ error: err.message }, err.status);
  return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
}
