import { isEffortLevel, type EffortLevel, type QuotaWindow } from "../types.js";

/**
 * Parsers for agy's read-only account commands. None of these start a model turn:
 * - `agy usage --json`: per model-group 5-hour and weekly quota (remaining_fraction, reset_time)
 * - `agy models`: `id<TAB>label` lines, where the id suffix is the reasoning level
 * - `agy -p "/model" --output-format json`: the model agy uses when none is passed
 */

export interface AgyQuotaGroup {
  /** e.g. "Gemini Models", "Claude and GPT models" */
  name: string;
  /** Model labels the group covers, from agy's own description. */
  models: string[];
  windows: QuotaWindow[];
}

export interface AgyModelOption {
  /** Base id passed as `--model` (the level suffix is chosen with `--effort`). */
  id: string;
  label: string;
  /** Levels this model offers; empty when the model has a fixed level. */
  efforts: EffortLevel[];
}

const LEVEL_SUFFIX = /-(low|medium|high|xhigh|max)$/;
const LEVEL_LABEL = /\s*\((low|medium|high|xhigh|max)\)\s*$/i;
const EFFORT_ORDER: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

function bucketWindow(bucket: Record<string, unknown>): QuotaWindow["window"] | undefined {
  const w = String(bucket.window ?? bucket.id ?? "").toLowerCase();
  if (w === "5h" || w.endsWith("-5h") || w.includes("five")) return "5h";
  if (w === "weekly" || w.endsWith("-weekly") || w.includes("week")) return "week";
  return undefined;
}

/** Parses `agy usage --json`. Reset times at the Unix epoch mean the window is unused. */
export function parseAgyUsage(json: unknown): AgyQuotaGroup[] {
  const root = json as { command?: { data?: { groups?: unknown } } } | undefined;
  const groups = root?.command?.data?.groups;
  if (!Array.isArray(groups)) return [];
  const out: AgyQuotaGroup[] = [];
  for (const g of groups as Array<Record<string, unknown>>) {
    if (typeof g?.name !== "string") continue;
    const description = typeof g.description === "string" ? g.description : "";
    const models = description
      .replace(/^[^:]*:\s*/, "")
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean);
    const windows: QuotaWindow[] = [];
    for (const b of Array.isArray(g.buckets) ? (g.buckets as Array<Record<string, unknown>>) : []) {
      const window = bucketWindow(b);
      const remaining = typeof b.remaining_fraction === "number" ? b.remaining_fraction : undefined;
      if (!window || remaining === undefined || !Number.isFinite(remaining)) continue;
      const reset = typeof b.reset_time === "string" ? Date.parse(b.reset_time) : Number.NaN;
      windows.push({
        window,
        usedFraction: Math.min(1, Math.max(0, 1 - remaining)),
        resetsAt: Number.isFinite(reset) && reset > 0 ? new Date(reset).toISOString() : null
      });
    }
    windows.sort((a, b) => (a.window === b.window ? 0 : a.window === "5h" ? -1 : 1));
    out.push({ name: g.name, models, windows });
  }
  return out;
}

/**
 * Groups `agy models` output by base model: `gemini-4-neon-high` + `gemini-4-neon-low`
 * become one option `gemini-4-neon` with efforts [low, high]. Ids without a level
 * suffix (orchestrators) are options with no efforts.
 */
export function parseAgyModels(text: string): AgyModelOption[] {
  const byId = new Map<string, AgyModelOption>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || !line.includes("\t")) continue;
    const [id, ...rest] = line.split("\t");
    const label = rest.join(" ").trim();
    if (!id || !/^[\w.-]+$/.test(id)) continue;
    const m = id.match(LEVEL_SUFFIX);
    const baseId = m ? id.slice(0, -m[0].length) : id;
    const baseLabel = m ? label.replace(LEVEL_LABEL, "") : label;
    const existing = byId.get(baseId) ?? { id: baseId, label: baseLabel || baseId, efforts: [] };
    const level = m?.[1];
    if (isEffortLevel(level) && !existing.efforts.includes(level)) existing.efforts.push(level);
    byId.set(baseId, existing);
  }
  const options = [...byId.values()];
  for (const o of options) o.efforts.sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));
  return options;
}

/** Splits a level id (`gemini-4-neon-high`) into base model and effort. */
export function splitAgyModelId(id: string): { model: string; effort?: EffortLevel } {
  const m = id.match(LEVEL_SUFFIX);
  if (!m) return { model: id };
  return { model: id.slice(0, -m[0].length), effort: m[1] as EffortLevel };
}

/** Finds the quota group whose description lists this model's label. */
export function quotaGroupForModel(groups: AgyQuotaGroup[], label: string): AgyQuotaGroup | undefined {
  const plain = label.replace(LEVEL_LABEL, "").trim().toLowerCase();
  return groups.find((g) => g.models.some((m) => m.toLowerCase() === plain));
}
