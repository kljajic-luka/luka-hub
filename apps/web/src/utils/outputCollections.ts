import type { RunOutputRecord as Output } from "../types.ts";
import { groupOutputsByRun } from "./contextBreakdown.ts";

export function raster(output: Output) {
  return output.kind === "image" && /^image\/(png|jpeg|webp)$/i.test(output.mimeType);
}

export function folder(output: Output) {
  return output.relPath.slice(0, Math.max(0, output.relPath.lastIndexOf("/")));
}

function safePath(path: string) {
  return !/[\\\p{Cc}]/u.test(path) && !/^[a-z]:/i.test(path) && path.split("/").every(part => part && !part.startsWith("."));
}

// The index classifies by extension. Only a manifest AND sibling capture variants
// establish visual evidence. Never classify every JSON report as a deliverable.
function evidence(files: Output[]) {
  const logs = new Set(files.filter(f => f.filename === "shots.json").map(folder));
  const captures = files.filter(f => logs.has(folder(f)) && raster(f) &&
    /[-_]\d+[-_](light|dark)(?:[-_]reduced)?\.[^.]+$/i.test(f.filename));
  const dirs = new Set(captures.map(folder));
  return new Set([...captures, ...files.filter(f => f.filename === "shots.json" && dirs.has(folder(f)))]);
}

function deliverable(file: Output, artifacts: string[]) {
  if (artifacts.includes(file.relPath) || artifacts.includes(file.id)) return true;
  // An indexed HTML mock associated with the reply, or a titled Markdown report.
  if (file.kind === "mockup") return Boolean(file.messageId) && file.mimeType.startsWith("text/html");
  return file.kind === "report" && file.mimeType.startsWith("text/markdown") && /^#\s+\S/m.test(file.previewText ?? "");
}

export function presentRun(files: Output[], artifacts: string[] = []) {
  const pending = files.some(f => f.generating);
  const checks = pending ? new Set<Output>() : evidence(files);
  const results = files.filter(f => !checks.has(f) && deliverable(f, artifacts));
  const direct = !pending && results.length <= 3 ? results : [];
  const collection = files.filter(f => !direct.includes(f));
  const visual = checks.size > 0 && checks.size === collection.length;
  const designs = !pending && collection.length > 3 && collection.every(f => f.kind === "mockup" && deliverable(f, artifacts));
  const count = collection.length;
  const logs = collection.filter(f => f.filename === "shots.json").length;
  const label = pending ? "Files detected" : visual ? "Visual checks" : designs ? "Designs" : "Files";
  const unit = designs ? "mockup" : collection.every(f => f.kind === "image") ? "image" : "file";
  const summary = pending ? "Previews after the run"
    : visual ? `${count - logs} screenshot${count - logs === 1 ? "" : "s"} · ${logs} log${logs === 1 ? "" : "s"}`
    : `${count} ${unit}${count === 1 ? "" : "s"}`;
  return { pending, direct, collection, label, summary };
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
