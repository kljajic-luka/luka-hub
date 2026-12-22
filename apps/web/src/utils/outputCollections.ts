import { partitionOutputs, type OutputTotals, type OutputView } from "@luka-ai-hub/core/runOutputs";
import type { RunOutputRecord as Output } from "../types.ts";
import { groupOutputsByRun } from "./contextBreakdown.ts";

function safePath(path: string) {
  return !/[\\\p{Cc}]/u.test(path) && !/^[a-z]:/i.test(path) && path.split("/").every(part => part && !part.startsWith("."));
}

/** "2,310 files", "1 image": what a count is of. */
function counted(n: number, view: OutputView, of = n) {
  const unit = view === "designs" ? "mockup" : view === "images" ? "image" : "file";
  return `${n.toLocaleString("en-US")}${of > n ? ` of ${of.toLocaleString("en-US")}` : ""} ${unit}${of === 1 ? "" : "s"}`;
}

/**
 * What a reply draws for one run. With `totals` the reply holds only some of the files, so the
 * hub's own split and counts apply and the list loads the rest (ADR 0082 decision 6).
 */
export function presentRun(files: Output[], artifacts: string[] = [], totals?: OutputTotals) {
  const pending = files.some(f => f.generating);
  if (pending) return { pending, direct: [], collection: files, totals, label: "Files detected", summary: "Previews after the run" };
  const split = partitionOutputs(files, artifacts);
  const { view } = totals ?? split;
  const direct = totals ? files.filter(f => totals.direct.includes(f.id)) : split.direct;
  const collection = totals ? files.filter(f => !direct.includes(f)) : split.collection;
  const logs = collection.filter(f => f.filename === "shots.json").length;
  const label = view === "visual" ? "Visual checks" : view === "designs" ? "Designs" : "Files";
  const shots = collection.length - logs;
  const summary = totals ? counted(totals.saved, view, totals.found)
    : view === "visual" ? `${shots} screenshot${shots === 1 ? "" : "s"} · ${logs} log${logs === 1 ? "" : "s"}`
    : counted(collection.length, view);
  return { pending, direct, collection, totals, label, summary };
}

export function outputRuns(outputs: Output[], live: boolean) {
  const unique = new Map<string, Output>();
  const indexed = new Set(outputs.filter(o => !o.generating).map(o => o.runId));
  for (const o of outputs) {
    if (o.generating && (!live || indexed.has(o.runId))) continue;
    if (!safePath(o.relPath)) continue;
    unique.set(JSON.stringify([o.runId, o.relPath]), o);
  }
  return groupOutputsByRun([...unique.values()], () => null);
}
