import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  EFFORT_LEVELS,
  isEffortLevel,
  parseAgyModels,
  parseAgyUsage,
  quotaGroupForModel,
  splitAgyModelId,
  type AgyModelOption,
  type AgyQuotaGroup,
  type ClaudeRateLimitSnapshot,
  type EffortLevel,
  type ModelSelection,
  type QuotaWindow
} from "@luka-ai-hub/core";

/**
 * Subscription accounts (Claude Code, Antigravity): live 5-hour / weekly usage,
 * the model catalog, and the user's saved model + thinking (effort) pick.
 *
 * Honesty rules (ADR 0004/0005/0008): every percentage comes from the provider.
 * - Antigravity: `agy usage --json`, read-only, no model turn.
 * - Claude: the `rate_limit_event` Claude Code emits on every run, saved as the
 *   last reading with its time. "Check now" spends one tiny Haiku turn to get a
 *   fresh one; nothing calls Anthropic APIs directly or reads OAuth tokens.
 */

export type AccountAgentId = "claude" | "antigravity";
export const ACCOUNT_AGENTS: AccountAgentId[] = ["claude", "antigravity"];

export interface AccountModelOption {
  id: string;
  label: string;
  detail?: string;
  efforts: EffortLevel[];
  /** Effort the CLI uses for this model when none is passed. */
  defaultEffort?: EffortLevel;
  /** Quota group this model draws from (Antigravity). */
  quotaGroup?: string;
}

export interface AccountQuotaGroup {
  name: string;
  windows: QuotaWindow[];
}

export interface AccountQuota {
  source: "live" | "last_run" | "none";
  observedAt: string | null;
  groups: AccountQuotaGroup[];
  /** The group the selected model draws from. */
  activeGroup: string | null;
  note?: string;
  error?: string;
  /** What "Check now" costs, when it is not free. */
  refreshCost?: string;
}

export interface AccountSnapshot {
  agent: AccountAgentId;
  displayName: string;
  quota: AccountQuota;
  models: AccountModelOption[];
  /** Saved pick, with defaults filled in, so the pickers always show what will run. */
  selection: { model: string; effort: EffortLevel | null };
  /** What the CLI itself uses when the hub passes no --model. */
  cliDefault: { model: string; label: string; effort: EffortLevel | null } | null;
  modelsError?: string;
}

export type CommandRunner = (
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv
) => Promise<{ stdout: string; stderr: string; code: number }>;

const defaultRunner: CommandRunner = (bin, args, env) =>
  new Promise((resolve) => {
    execFile(bin, args, { env, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), code });
    });
  });

/** Claude Code aliases offered in the picker (`claude -p /model` lists them; aliases track the latest version). */
export const CLAUDE_MODELS: AccountModelOption[] = [
  { id: "opus", label: "Opus 5.5", detail: "Most capable for everyday coding", efforts: [...EFFORT_LEVELS], defaultEffort: "medium" },
  { id: "fable", label: "Fable 5.2", detail: "Frontier model, uses the most quota", efforts: [...EFFORT_LEVELS], defaultEffort: "medium" },
  { id: "sonnet", label: "Sonnet 5.5", detail: "Fast, lighter on quota", efforts: [...EFFORT_LEVELS], defaultEffort: "medium" },
  { id: "haiku", label: "Haiku 5.5", detail: "Fastest, cheapest", efforts: [...EFFORT_LEVELS], defaultEffort: "medium" },
  { id: "opusplan", label: "Opus Plan", detail: "Opus plans, Sonnet edits", efforts: [...EFFORT_LEVELS], defaultEffort: "medium" }
];

const CLAUDE_LABEL_TO_ID: Record<string, string> = {
  "opus 5.5": "opus",
  "fable 5.2": "fable",
  "sonnet 5.5": "sonnet",
  "haiku 5.5": "haiku"
};

/** Highest supported level at or below `wanted`, else the lowest supported. */
export function fitEffort(wanted: EffortLevel | null | undefined, supported: EffortLevel[]): EffortLevel | null {
  if (supported.length === 0) return null;
  if (!wanted) return null;
  if (supported.includes(wanted)) return wanted;
  const order = EFFORT_LEVELS as readonly EffortLevel[];
  for (let i = order.indexOf(wanted); i >= 0; i--) {
    if (supported.includes(order[i])) return order[i];
  }
  return supported[0];
}

interface Cached<T> {
  at: number;
  value: T;
}

export interface AccountsServiceOptions {
  /** Where selections and the last Claude reading are saved (`.hub/`). */
  stateDir: string;
  agyBin?: string;
  agyEnv?: () => NodeJS.ProcessEnv;
  claudeBin?: string;
  claudeEnv?: () => NodeJS.ProcessEnv;
  /** Runs one minimal Claude turn so Claude Code emits a fresh rate_limit_event. */
  claudeProbe?: () => Promise<void>;
  run?: CommandRunner;
  now?: () => number;
  usageTtlMs?: number;
  catalogTtlMs?: number;
}

type SelectionFile = Partial<Record<AccountAgentId, ModelSelection>>;

export class AccountsService {
  private readonly stateDir: string;
  private readonly selectionPath: string;
  private readonly claudeUsagePath: string;
  private readonly run: CommandRunner;
  private readonly now: () => number;
  private readonly usageTtlMs: number;
  private readonly catalogTtlMs: number;
  private selections: SelectionFile;
  private claudeReading: ClaudeRateLimitSnapshot | null;
  private agyUsage: Cached<{ groups: AgyQuotaGroup[]; error?: string }> | null = null;
  private agyModels: Cached<{ models: AgyModelOption[]; error?: string }> | null = null;
  private agyDefault: Cached<{ id: string; label: string } | null> | null = null;
  private claudeDefault: Cached<string | null> | null = null;
  private inflight = new Map<string, Promise<unknown>>();

  constructor(private readonly opts: AccountsServiceOptions) {
    this.stateDir = opts.stateDir;
    this.selectionPath = path.join(opts.stateDir, "agent-models.json");
    this.claudeUsagePath = path.join(opts.stateDir, "claude-usage.json");
    this.run = opts.run ?? defaultRunner;
    this.now = opts.now ?? Date.now;
    this.usageTtlMs = opts.usageTtlMs ?? 60_000;
    this.catalogTtlMs = opts.catalogTtlMs ?? 30 * 60_000;
    this.selections = this.readJson<SelectionFile>(this.selectionPath) ?? {};
    this.claudeReading = this.readJson<ClaudeRateLimitSnapshot>(this.claudeUsagePath);
  }

  private readJson<T>(file: string): T | null {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as T;
    } catch {
      return null;
    }
  }

  private writeJson(file: string, value: unknown): void {
    try {
      fs.mkdirSync(this.stateDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      // Saving is best effort; the in-memory value still applies.
    }
  }

  private once<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = fn().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  /** Read by the adapters at the start of every turn. */
  getSelection(agent: AccountAgentId): ModelSelection {
    return { ...(this.selections[agent] ?? {}) };
  }

  /** Called by the Claude adapter for every `rate_limit_event`. */
  recordClaudeRateLimit(snapshot: ClaudeRateLimitSnapshot): void {
    this.claudeReading = snapshot;
    this.writeJson(this.claudeUsagePath, snapshot);
  }

  // ---- Antigravity -------------------------------------------------------

  private agyEnv(): NodeJS.ProcessEnv {
    return this.opts.agyEnv?.() ?? process.env;
  }

  private async loadAgyUsage(force: boolean): Promise<{ groups: AgyQuotaGroup[]; error?: string }> {
    if (!force && this.agyUsage && this.now() - this.agyUsage.at < this.usageTtlMs) return this.agyUsage.value;
    return this.once("agy-usage", async () => {
      const bin = this.opts.agyBin ?? "agy";
      const res = await this.run(bin, ["usage", "--json"], this.agyEnv());
      let value: { groups: AgyQuotaGroup[]; error?: string };
      try {
        const groups = parseAgyUsage(JSON.parse(res.stdout));
        value = groups.length > 0 ? { groups } : { groups: [], error: firstLine(res.stderr) || "agy usage returned no quota groups" };
      } catch {
        value = { groups: [], error: firstLine(res.stderr) || firstLine(res.stdout) || `agy usage exited ${res.code}` };
      }
      this.agyUsage = { at: this.now(), value };
      return value;
    });
  }

  private async loadAgyModels(force: boolean): Promise<{ models: AgyModelOption[]; error?: string }> {
    if (!force && this.agyModels && this.now() - this.agyModels.at < this.catalogTtlMs) return this.agyModels.value;
    return this.once("agy-models", async () => {
      const res = await this.run(this.opts.agyBin ?? "agy", ["models"], this.agyEnv());
      const models = parseAgyModels(res.stdout);
      const value = models.length > 0 ? { models } : { models: [], error: firstLine(res.stderr) || "agy models returned no models" };
      // Retry failures sooner than the full catalog TTL.
      this.agyModels = { at: models.length > 0 ? this.now() : this.now() - this.catalogTtlMs + 60_000, value };
      return value;
    });
  }

  private async loadAgyDefault(force: boolean): Promise<{ id: string; label: string } | null> {
    if (!force && this.agyDefault && this.now() - this.agyDefault.at < this.catalogTtlMs) return this.agyDefault.value;
    return this.once("agy-default", async () => {
      const res = await this.run(this.opts.agyBin ?? "agy", ["-p", "/model", "--output-format", "json"], this.agyEnv());
      let value: { id: string; label: string } | null = null;
      try {
        const data = (JSON.parse(res.stdout) as { command?: { data?: { id?: unknown; label?: unknown } } }).command?.data;
        if (typeof data?.id === "string") value = { id: data.id, label: typeof data.label === "string" ? data.label : data.id };
      } catch {
        value = null;
      }
      this.agyDefault = { at: this.now(), value };
      return value;
    });
  }

  private async antigravitySnapshot(refresh: boolean): Promise<AccountSnapshot> {
    const [usage, catalog, def] = await Promise.all([
      this.loadAgyUsage(refresh),
      this.loadAgyModels(false),
      this.loadAgyDefault(false)
    ]);
    const models: AccountModelOption[] = catalog.models.map((m) => ({
      id: m.id,
      label: m.label,
      efforts: m.efforts,
      quotaGroup: quotaGroupForModel(usage.groups, m.label)?.name
    }));
    const cliDefault = def
      ? (() => {
          const split = splitAgyModelId(def.id);
          const base = models.find((m) => m.id === split.model);
          return { model: split.model, label: base?.label ?? def.label, effort: split.effort ?? null };
        })()
      : null;
    for (const m of models) {
      if (cliDefault && m.id === cliDefault.model && cliDefault.effort) m.defaultEffort = cliDefault.effort;
      else if (m.efforts.length > 0) m.defaultEffort = m.efforts.includes("high") ? "high" : m.efforts[m.efforts.length - 1];
    }
    const saved = this.getSelection("antigravity");
    const modelId = saved.model || cliDefault?.model || models[0]?.id || "";
    const model = models.find((m) => m.id === modelId);
    const effort = model ? fitEffort(saved.effort ?? model.defaultEffort, model.efforts) : (saved.effort ?? null);
    const activeGroup = model?.quotaGroup ?? usage.groups[0]?.name ?? null;
    return {
      agent: "antigravity",
      displayName: "Antigravity",
      quota: {
        source: usage.groups.length > 0 ? "live" : "none",
        observedAt: usage.groups.length > 0 && this.agyUsage ? new Date(this.agyUsage.at).toISOString() : null,
        groups: usage.groups.map((g) => ({ name: g.name, windows: g.windows })),
        activeGroup,
        error: usage.error
      },
      models,
      selection: { model: modelId, effort },
      cliDefault,
      modelsError: catalog.error
    };
  }

  // ---- Claude ------------------------------------------------------------

  private async loadClaudeDefault(): Promise<string | null> {
    if (this.claudeDefault && this.now() - this.claudeDefault.at < this.catalogTtlMs) return this.claudeDefault.value;
    if (!this.opts.claudeEnv) return null;
    return this.once("claude-default", async () => {
      // `/model` is a local slash command in print mode: no model turn, no usage.
      const res = await this.run(
        this.opts.claudeBin ?? "claude",
        ["-p", "/model", "--output-format", "json"],
        this.opts.claudeEnv!()
      );
      let value: string | null = null;
      try {
        const result = (JSON.parse(res.stdout) as { result?: unknown }).result;
        const m = typeof result === "string" ? result.match(/Current model:\s*`([^`(]+?)\s*(?:\(default\))?`/) : null;
        value = m ? m[1].trim() : null;
      } catch {
        value = null;
      }
      this.claudeDefault = { at: this.now(), value };
      return value;
    });
  }

  private async claudeSnapshot(): Promise<AccountSnapshot> {
    const defaultLabel = await this.loadClaudeDefault().catch(() => null);
    const defaultId = defaultLabel ? (CLAUDE_LABEL_TO_ID[defaultLabel.toLowerCase()] ?? null) : null;
    const models = CLAUDE_MODELS.map((m) => ({ ...m, efforts: [...m.efforts] }));
    const cliDefault = defaultLabel
      ? { model: defaultId ?? "", label: defaultLabel, effort: "medium" as EffortLevel }
      : null;
    const saved = this.getSelection("claude");
    const modelId = saved.model || defaultId || "opus";
    const model = models.find((m) => m.id === modelId);
    const effort = fitEffort(saved.effort ?? model?.defaultEffort ?? "medium", model?.efforts ?? [...EFFORT_LEVELS]);
    const reading = this.claudeReading;
    return {
      agent: "claude",
      displayName: "Claude Code",
      quota: {
        source: reading ? "last_run" : "none",
        observedAt: reading?.observedAt ?? null,
        groups: reading ? [{ name: "Claude subscription", windows: reading.windows }] : [],
        activeGroup: reading ? "Claude subscription" : null,
        note: reading
          ? "From Claude Code's own rate-limit report on the last run."
          : "No reading yet. It updates after the next Claude turn, or use Check now.",
        refreshCost: this.opts.claudeProbe ? "Runs one tiny Haiku turn (a fraction of a percent of the 5-hour limit)." : undefined
      },
      models,
      selection: { model: modelId, effort },
      cliDefault
    };
  }

  // ---- Public ------------------------------------------------------------

  async snapshot(agent: AccountAgentId, opts: { refresh?: boolean } = {}): Promise<AccountSnapshot> {
    return agent === "claude" ? this.claudeSnapshot() : this.antigravitySnapshot(Boolean(opts.refresh));
  }

  async snapshots(): Promise<AccountSnapshot[]> {
    return Promise.all(ACCOUNT_AGENTS.map((a) => this.snapshot(a)));
  }

  /** Fresh usage: free for Antigravity; one tiny Haiku turn for Claude. */
  async refresh(agent: AccountAgentId): Promise<AccountSnapshot> {
    if (agent === "claude") {
      if (!this.opts.claudeProbe) throw new Error("Claude usage check is not configured");
      await this.once("claude-probe", () => this.opts.claudeProbe!());
      return this.claudeSnapshot();
    }
    return this.antigravitySnapshot(true);
  }

  /** Validates and saves a pick. Effort is fitted to what the model supports. */
  async setSelection(agent: AccountAgentId, input: { model?: unknown; effort?: unknown }): Promise<AccountSnapshot> {
    const current = await this.snapshot(agent);
    const modelId = typeof input.model === "string" && input.model ? input.model : current.selection.model;
    const model = current.models.find((m) => m.id === modelId);
    if (!model) {
      throw new SelectionError(`Unknown ${current.displayName} model: ${String(input.model)}`);
    }
    if (input.effort !== undefined && input.effort !== null && !isEffortLevel(input.effort)) {
      throw new SelectionError(`Unknown thinking level: ${String(input.effort)}`);
    }
    const wanted = (input.effort as EffortLevel | undefined) ?? current.selection.effort ?? model.defaultEffort ?? null;
    const effort = fitEffort(wanted, model.efforts);
    this.selections = { ...this.selections, [agent]: { model: model.id, ...(effort ? { effort } : {}) } };
    this.writeJson(this.selectionPath, this.selections);
    return this.snapshot(agent);
  }
}

export class SelectionError extends Error {}

export function isAccountAgent(value: string): value is AccountAgentId {
  return (ACCOUNT_AGENTS as string[]).includes(value);
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((l) => l.trim()).find(Boolean)?.slice(0, 300) ?? "";
}
