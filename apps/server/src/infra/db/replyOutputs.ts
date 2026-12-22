import type { DatabaseSync } from "node:sqlite";
import { countFamilies, type OutputTotals } from "@luka-ai-hub/core/runOutputs";

/**
 * A reply keeps its own copy of the files it draws and the totals of its run (ADR 0082). Drops
 * the ones deleted since, and counts the rest again so the totals stay real.
 */
export function withoutDeletedOutputs<M extends { metadata: Record<string, unknown> | null }>(db: DatabaseSync, message: M): M {
  const { outputs, outputTotals } = message.metadata ?? {};
  if (!Array.isArray(outputs)) return message;
  const exists = db.prepare(`SELECT 1 FROM run_outputs WHERE id = ?`);
  const kept = (outputs as Array<{ id: string }>).filter((o) => exists.get(o.id) !== undefined);
  const totals = outputTotals as OutputTotals | undefined;
  const saved = totals ? Number(db.prepare(`SELECT COUNT(*) AS n FROM run_outputs WHERE run_id = ?`).get(totals.runId)?.n ?? 0) : 0;
  if (kept.length === outputs.length && saved === (totals?.saved ?? 0)) return message;
  const counted = totals?.kinds && db.prepare(`SELECT kind, mime_type AS mimeType FROM run_outputs WHERE run_id = ?`).all(totals.runId);
  const kinds = counted ? { kinds: countFamilies(counted as unknown as Parameters<typeof countFamilies>[0]) } : {};
  return {
    ...message,
    metadata: {
      ...message.metadata,
      outputs: kept,
      ...(totals ? { outputTotals: { ...totals, saved, found: totals.found - (totals.saved - saved), ...kinds } } : {})
    }
  };
}
