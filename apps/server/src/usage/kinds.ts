/**
 * What a model call was for (agents plan, slice c). `thread` is Luka's own turn; everything
 * else is a call the hub makes around it, and the meter in Usage counts those.
 */
export const USAGE_KINDS = [
  "thread",
  "side_question",
  "narrator",
  "summary",
  "naming",
  "retro",
  "tidy",
  "persona",
  "probe",
  "auto_run",
  "kickoff",
  "distill",
  "capture",
  "handoff",
  "plan",
  "other"
] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

/** The names recorders already write into `detail`, and the kind each one belongs to. */
const KIND_OF: Record<string, UsageKind> = {
  btw: "side_question",
  run_summary: "summary",
  thread_name: "naming",
  retro_triage: "retro",
  retro_write: "retro",
  voice_tidy: "tidy",
  prompt_tidy: "tidy",
  prompt_tidy_card: "tidy",
  autorun: "auto_run",
  autorun_premerge_review: "auto_run"
};

export function usageKind(name: string): UsageKind {
  return KIND_OF[name] ?? ((USAGE_KINDS as readonly string[]).includes(name) ? (name as UsageKind) : "other");
}

/** One line of the meter: the hub's calls of one kind on one engine today. */
export interface BackgroundSpendRow {
  agent: string;
  kind: UsageKind;
  calls: number;
  /** New input and output; what came from the cache is left out. Null when no call reported any. */
  tokens: number | null;
  /** The models that answered, most used first. */
  models: string[];
}

/** Midnight today in the hub's own time zone. */
export function startOfLocalDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}
