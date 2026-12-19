import { UsageReadError } from "./quotaDiagnostics.js";
import { AutoRunLedger } from "./autoRun/ledger.js";
import { CLAUDE_SLOT } from "./autoRun/lanes.js";
import { checkGoogleHome, claudeArgs, claudeResult, claudeWindow, googleArgs, isolated, personalEnv, printOnce, providerWindow, scopeFor } from "./kickoffTurns.js";
import { hashAccount, type QuotaClock, type QuotaJobKind, type QuotaJobRunner, type QuotaWindowRow } from "./quotaClock.js";
import { codexWindow, type QuotaKickoff, type WindowCheck } from "./quotaKickoff.js";
import type { HubDatabase } from "./db.js";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  EFFORT_LEVELS,
  fitEffort,
  buildAntigravityChildEnv,
  claudeConfigIsolationError,
  isEffortLevel,
  CODEX_DEFAULT_EFFORT,
  CODEX_DEFAULT_MODEL,
  parseCodexRateLimits,
  parseAgyModels,
  parseAgyUsage,
  quotaGroupForModel,
  splitAgyModelId,
  type AgyModelOption,
  type AgyQuotaGroup,
  type ClaudeRateLimitSnapshot,
  type CodexRateLimitSnapshot,
  type EffortLevel,
  type ModelSelection,
  type QuotaWindow
} from "@luka-ai-hub/core";
import {
  AGY_ACCOUNT_SLOTS,
  agyAccountHome,
  agyAccountLabel,
  ensureAgyAccountHome,
  formatAgySignInCommand,
  isAgyAccountSlot,
  readAgyAccountEmail,
  syncAgyConversation,
  syncAgyConversationAsync,
  writeAgySignInScript,
  type AgyAccountSlot
} from "./agyAccounts.js";
import { guardHubTurn, type HubTurnVerdict } from "./usage/guard.js";
import type { UsageKind } from "./usage/kinds.js";
import { parseStatusLineFile } from "./watch/quota.js";

/**
 * Subscription accounts (Claude Code, Antigravity): live 5-hour / weekly usage,
 * the model catalog, and the user's saved model + thinking (effort) pick.
 *
 * Honesty rules (ADR 0004/0005/0008): every percentage comes from the provider.
 * - Antigravity: `agy usage --json`, read-only, no model turn, once per Google account
 *   (ADR 0013: two accounts, each in its own `.hub/agy-accounts/<n>/` folder).
 * - Claude: the `rate_limit_event` Claude Code emits on every run, saved as the
 *   last reading with its time. Refresh and automatic starts use the personal CLI /usage screen.
 */

export type AccountAgentId = "claude" | "antigravity" | "codex";
export const ACCOUNT_AGENTS: AccountAgentId[] = ["claude", "antigravity", "codex"];

/** What one short-lived `codex app-server` returns: limits, models and the account type. Free: no model turn. */
export interface CodexAccountRead {
  accountId?: string;
  allowed?: boolean;
  rateLimits: unknown;
  models: unknown;
  accountType: string | null;
  planType?: string | null;
}

export interface AccountModelOption {
  id: string;
  label: string;
  detail?: string;
  efforts: EffortLevel[];
  /** Effort the CLI uses for this model when none is passed. */
  defaultEffort?: EffortLevel;
  /** Quota group this model draws from (Antigravity). */
  quotaGroup?: string;
  /** Input modalities advertised by the provider (e.g. Codex `["text", "image"]`). */
  inputModalities?: string[];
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
  readOnlyRefresh?: boolean;
}

export interface AccountSnapshot {
  resetCheck?: ReturnType<QuotaKickoff["status"]> & { available: boolean; history: ReturnType<QuotaKickoff["history"]> };
  agent: AccountAgentId;
  displayName: string;
  quota: AccountQuota;
  models: AccountModelOption[];
  /** Saved pick, with defaults filled in, so the pickers always show what will run. */
  selection: { model: string; effort: EffortLevel | null };
  /** What the CLI itself uses when the hub passes no --model. */
  cliDefault: { model: string; label: string; effort: EffortLevel | null } | null;
  modelsError?: string;
  /**
   * Antigravity only (ADR 0013): the hub's Google accounts, one row per set-up slot.
   * `quota` above is the active account's (or the host login's when none is active).
   */
  agyAccounts?: AgyAccountInfo[];
  /** Slot agy turns run on; null = the host's own `~/.gemini` login. */
  activeAccount?: number | null;
}

export interface AgyAccountInfo {
  slot: number;
  /** Short badge: A1 or A3. */
  label: string;
  /** From agy's own sign-in log line; null until known. */
  email: string | null;
  signedIn: boolean;
  active: boolean;
  quota: AccountQuota;
}

export interface AddAgyAccountResult {
  slot: number;
  label: string;
  /** Run this in a terminal to sign in, if Terminal did not open. */
  command: string;
  /** Whether the hub opened a Terminal window for it. */
  opened: boolean;
  snapshot: AccountSnapshot;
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

export function resolveClaudeModelId(label: string): string | null {
  const lower = label.toLowerCase().trim();
  const exact = CLAUDE_LABEL_TO_ID[lower];
  if (exact) return exact;
  if (lower.includes("opus")) return "opus";
  if (lower.includes("fable")) return "fable";
  if (lower.includes("sonnet")) return "sonnet";
  if (lower.includes("haiku")) return "haiku";
  return null;
}

export { fitEffort };

interface Cached<T> {
  at: number;
  value: T;
}

export interface AccountsServiceOptions {
  /** Where selections and the last Claude reading are saved (`.hub/`). */
  stateDir: string;
  agyBin?: string;
  /** Child env for `agy`, pointed at one account's home folder (undefined = host login). */
  agyEnv?: (home?: string) => NodeJS.ProcessEnv;
  /** Where the account folders live. Default: `<stateDir>/agy-accounts`. */
  agyAccountsDir?: string;
  /** Luka's real home, whose git/ssh setup is linked into each account folder. */
  realHome?: string;
  /** Opens the sign-in script in a Terminal window. */
  openSignIn?: (scriptPath: string) => Promise<void>;
  claudeScope?: () => Promise<string | null>;
  claudeBin?: string;
  claudeEnv?: () => NodeJS.ProcessEnv;
  claudeUsage?: (bin: string, env: NodeJS.ProcessEnv) => Promise<ClaudeRateLimitSnapshot>;
  /** Path to Claude Code statusline bridge file (`~/.hub/claude-statusline.json` / `.hub/claude-statusline.json`). */
  statusLineFile?: string;
  /** Reads Codex's limits and models through `codex app-server` (ADR 0051 A01). Unset = Codex is not set up. */
  quotaLogin?: () => Promise<CodexAccountRead>;
  kickoffPrint?: typeof printOnce;
  codexKickoff?: (prompt: "Reply only OK", scope: string, guard: () => boolean) => Promise<number>;
  codexRead?: (quotaOnly?: boolean) => Promise<CodexAccountRead>;
  run?: CommandRunner;
  now?: () => number;
  usageTtlMs?: number;
  catalogTtlMs?: number;
}

type SelectionFile = Partial<Record<AccountAgentId, ModelSelection>>;
interface AgyAccountsFile {
  active?: number | null;
  /** Emails seen in agy's sign-in log, kept because agy rewrites its log on every run. */
  emails?: Record<string, string>;
}

type AgyUsage = { groups: AgyQuotaGroup[]; error?: string; signedOut?: boolean };
/** Cache key for one agy login: "host" or the slot number. */
type AgyKey = "host" | `${AgyAccountSlot}`;

const defaultOpenSignIn = (scriptPath: string) =>
  new Promise<void>((resolve, reject) => {
    execFile("open", ["-a", "Terminal", scriptPath], { timeout: 15_000 }, (err) => (err ? reject(err) : resolve()));
  });

/** An absolute path for `bin`, so the sign-in script works whatever PATH its shell gets. */
function resolveBin(bin: string, envPath = process.env.PATH ?? ""): string {
  if (bin.includes("/")) return bin;
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, bin);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return bin;
}

export class AccountsService {
  private readonly stateDir: string;
  private readonly selectionPath: string;
  private readonly claudeUsagePath: string;
  private readonly agyUsageCachePath: string;
  private readonly agyAccountsPath: string;
  private readonly agyAccountsDir: string;
  private readonly statusLineFile?: string;
  private readonly realHome: string;
  private activeAgy: AgyAccountSlot | null;
  private agyEmails: Record<string, string>;
  private readonly run: CommandRunner;
  private readonly now: () => number;
  private readonly usageTtlMs: number;
  private readonly catalogTtlMs: number;
  private selections: SelectionFile;
  private claudeReading: (ClaudeRateLimitSnapshot & { fromUsage?: boolean }) | null;
  private claudeReadError?: string;
  private agyUsage = new Map<AgyKey, Cached<AgyUsage>>();
  private agyModels = new Map<AgyKey, Cached<{ models: AgyModelOption[]; error?: string }>>();
  private agyDefault = new Map<AgyKey, Cached<{ id: string; label: string } | null>>();
  private claudeDefault: Cached<string | null> | null = null;
  private readonly codexUsagePath: string;
  private codexReading: CodexRateLimitSnapshot | null;
  private codexCatalog: Cached<{ models: AccountModelOption[]; defaultModel: string | null; accountType: string | null; error?: string }> | null = null;
  private inflight = new Map<string, Promise<unknown>>();

  constructor(private readonly opts: AccountsServiceOptions) {
    this.stateDir = opts.stateDir;
    this.selectionPath = path.join(opts.stateDir, "agent-models.json");
    this.claudeUsagePath = path.join(opts.stateDir, "claude-usage.json");
    this.agyUsageCachePath = path.join(opts.stateDir, "agy-usage-cache.json");
    this.agyAccountsPath = path.join(opts.stateDir, "agy-accounts.json");
    this.agyAccountsDir = opts.agyAccountsDir ?? path.join(opts.stateDir, "agy-accounts");
    this.statusLineFile = opts.statusLineFile;
    this.realHome = opts.realHome ?? os.homedir();
    this.run = opts.run ?? defaultRunner;
    this.now = opts.now ?? Date.now;
    this.usageTtlMs = opts.usageTtlMs ?? 60_000;
    this.catalogTtlMs = opts.catalogTtlMs ?? 30 * 60_000;
    this.selections = this.readJson<SelectionFile>(this.selectionPath) ?? {};
    this.claudeReading = this.readJson<ClaudeRateLimitSnapshot>(this.claudeUsagePath);
    this.codexUsagePath = path.join(opts.stateDir, "codex-usage.json");
    this.codexReading = this.readJson<CodexRateLimitSnapshot>(this.codexUsagePath);
    const savedAgyUsage = this.readJson<Record<string, Cached<AgyUsage>>>(this.agyUsageCachePath);
    if (savedAgyUsage && typeof savedAgyUsage === "object") {
      for (const [k, v] of Object.entries(savedAgyUsage)) {
        if ((k === "host" || isAgyAccountSlot(Number(k))) && v && typeof v.at === "number" && v.value) {
          this.agyUsage.set(k as AgyKey, v);
        }
      }
    }
    const savedAccounts = this.readJson<AgyAccountsFile>(this.agyAccountsPath);
    this.activeAgy = isAgyAccountSlot(savedAccounts?.active) ? savedAccounts.active : null;
    this.agyEmails = { ...(savedAccounts?.emails ?? {}) };
  }

  private effectiveClaudeReading(): ClaudeRateLimitSnapshot | null {
    let best = this.claudeReading;
    if (this.statusLineFile) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.statusLineFile, "utf8")) as unknown;
        const parsed = parseStatusLineFile(raw);
        if (parsed) {
          const slMs = Date.parse(parsed.observedAt);
          const hubMs = best ? Date.parse(best.observedAt) : -1;
          if (!best || (Number.isFinite(slMs) && slMs >= hubMs)) {
            best = {
              observedAt: parsed.observedAt, windows: parsed.windows,
              ...(this.claudeReading?.usingOverage !== undefined ? { usingOverage: this.claudeReading.usingOverage } : {})
            };
          }
        }
      } catch {
        // Ignore missing/unreadable statusline file.
      }
    }
    return best;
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
    this.claudeReadError = undefined;
    this.claudeReading = snapshot;
    this.recordDeadlines("claude", snapshot.windows);
    this.recordWindows("claude", "subscription", snapshot.windows, snapshot.observedAt);
    this.writeJson(this.claudeUsagePath, snapshot);
  }

  /** Latest Claude quota reading (statusLine or last hub run), or null when unavailable. */
  claudeQuotaSnapshot(): ClaudeRateLimitSnapshot | null {
    return this.effectiveClaudeReading();
  }

  /**
   * The share of Claude's 5-hour window still left, from the last reading (ADR 0025 retro
   * budget). Null when there is no reading yet. A reading whose window has already reset
   * counts as a full window.
   */
  claudeFiveHourLeft(now: Date = new Date()): { left: number; resetsAt: string | null } | null {
    const window = this.effectiveClaudeReading()?.windows.find((w) => w.window === "5h");
    if (!window) return null;
    if (window.resetsAt && Date.parse(window.resetsAt) <= now.getTime()) {
      return { left: 1, resetsAt: null };
    }
    const left = window.status === "rejected" ? 0 : Math.max(0, Math.min(1, 1 - window.usedFraction));
    return { left, resetsAt: window.resetsAt };
  }

  // ---- Antigravity accounts (ADR 0013) -----------------------------------

  private saveAgyAccounts(): void {
    this.writeJson(this.agyAccountsPath, {
      active: this.activeAgy,
      ...(Object.keys(this.agyEmails).length > 0 ? { emails: this.agyEmails } : {})
    } satisfies AgyAccountsFile);
  }

  /** The account's email from agy's log, remembered once seen. */
  private agyAccountEmail(slot: AgyAccountSlot): string | null {
    const seen = readAgyAccountEmail(this.slotHome(slot));
    if (seen && this.agyEmails[slot] !== seen) {
      this.agyEmails = { ...this.agyEmails, [slot]: seen };
      this.saveAgyAccounts();
    }
    return seen ?? this.agyEmails[slot] ?? null;
  }

  private slotHome(slot: AgyAccountSlot): string {
    return agyAccountHome(this.agyAccountsDir, slot);
  }

  private homeFor(key: AgyKey): string | undefined {
    return key === "host" ? undefined : this.slotHome(Number(key) as AgyAccountSlot);
  }

  /** Slots with a folder, i.e. "Add Google account" was used for them. */
  private addedSlots(): AgyAccountSlot[] {
    return AGY_ACCOUNT_SLOTS.filter((slot) => fs.existsSync(this.slotHome(slot)));
  }

  /** The active slot, if its folder still exists. */
  activeAgySlot(): AgyAccountSlot | null {
    return this.activeAgy && fs.existsSync(this.slotHome(this.activeAgy)) ? this.activeAgy : null;
  }

  private activeKey(): AgyKey {
    const slot = this.activeAgySlot();
    return slot ? (`${slot}` as AgyKey) : "host";
  }

  private agyEnv(home?: string): NodeJS.ProcessEnv {
    if (this.opts.agyEnv) return this.opts.agyEnv(home);
    return buildAntigravityChildEnv(process.env, { home });
  }

  /** Child env for agy housekeeping (e.g. `conversations compact`) on the active account. */
  agyTurnEnv(): NodeJS.ProcessEnv {
    return this.agyEnv(this.homeFor(this.activeKey()));
  }

  /**
   * Whether the hub may start a turn of this kind on its own, from cached readings only
   * (`usage/guard.ts`). Every automatic call asks here first; a turn Luka starts does not.
   */
  guardHubTurn(agent: string, kind: UsageKind, now: Date = new Date()): HubTurnVerdict {
    const slot = agent === "claude" ? CLAUDE_SLOT : agent === "antigravity" ? this.activeAgySlot() : null;
    const pausedUntil = slot ? this.autoRunLedger().pausedUntil(slot) : null;
    if (agent === "claude") {
      return guardHubTurn({ agent, kind }, { pausedUntil, signedIn: null, windows: this.effectiveClaudeReading()?.windows ?? [] }, now);
    }
    if (agent === "codex") {
      const account = this.codexCatalog?.value.accountType;
      const signedIn = !this.codexCatalog || this.codexCatalog.value.error ? null : account === "chatgpt";
      return guardHubTurn({ agent, kind }, { pausedUntil, signedIn, windows: this.codexReading?.windows ?? [] }, now);
    }
    // The hub's own Antigravity calls all run on Gemini.
    const usage = agent === "antigravity" ? this.agyUsage.get(this.activeKey())?.value : undefined;
    const windows = usage?.groups.find((g) => g.name.toLowerCase().includes("gemini"))?.windows ?? [];
    return guardHubTurn({ agent, kind }, { pausedUntil, signedIn: usage?.signedOut ? false : null, windows }, now);
  }

  private ledgerReader?: AutoRunLedger;
  private autoRunLedger(): AutoRunLedger {
    return (this.ledgerReader ??= new AutoRunLedger(path.join(this.stateDir, "auto-run", "ledger.json")));
  }

  /**
   * The active Google account's last cached `agy usage` reading, or null. Never runs
   * agy: the watch loop (ADR 0024) reads quota, it doesn't spend or poll it, and it
   * never looks at the accounts that are not active.
   */
  cachedAgyQuota(): { label: string; observedAt: string; groups: AgyQuotaGroup[]; signedOut: boolean } | null {
    const key = this.activeKey();
    const cached = this.agyUsage.get(key);
    // A sign-out reading also carries an error; it is still a reading (signed out).
    if (!cached || (cached.value.error && !cached.value.signedOut)) return null;
    return {
      label: key === "host" ? "host login" : agyAccountLabel(Number(key) as AgyAccountSlot),
      observedAt: new Date(cached.at).toISOString(),
      groups: cached.value.groups,
      signedOut: Boolean(cached.value.signedOut)
    };
  }

  /**
   * Called by the Antigravity adapter at the start of every turn: the active account's
   * home folder (undefined = host login), with the conversation's newest local files
   * copied in first so `--conversation` can try to resume there.
   */
  prepareAgyTurn(conversationId?: string): string | undefined {
    const slot = this.activeAgySlot();
    if (!slot) return undefined;
    const home = this.slotHome(slot);
    if (conversationId) {
      const sources = [this.realHome, ...this.addedSlots().filter((s) => s !== slot).map((s) => this.slotHome(s))];
      syncAgyConversation(conversationId, home, sources);
    }
    return home;
  }

  /** Non-blocking variant of `prepareAgyTurn` for request handlers. */
  async prepareAgyTurnAsync(conversationId?: string): Promise<string | undefined> {
    const slot = this.activeAgySlot();
    if (!slot) return undefined;
    const home = this.slotHome(slot);
    if (conversationId) {
      const sources = [this.realHome, ...this.addedSlots().filter((s) => s !== slot).map((s) => this.slotHome(s))];
      await syncAgyConversationAsync(conversationId, home, sources);
    }
    return home;
  }

  private async loadAgyUsage(key: AgyKey, force: boolean): Promise<AgyUsage> {
    const cached = this.agyUsage.get(key);
    if (!force && cached && this.now() - cached.at < this.usageTtlMs) return cached.value;
    return this.once(`agy-usage:${key}`, async () => {
      const bin = this.opts.agyBin ?? "agy";
      const res = await this.run(bin, ["usage", "--json"], this.agyEnv(this.homeFor(key)));
      let value: AgyUsage;
      const signedOut = /sign in/i.test(`${res.stdout}\n${res.stderr}`);
      try {
        const groups = parseAgyUsage(JSON.parse(res.stdout));
        value =
          groups.length > 0
            ? { groups }
            : { groups: [], signedOut, error: firstLine(res.stderr) || "agy usage returned no quota groups" };
      } catch {
        value = {
          groups: [],
          signedOut,
          error: firstLine(res.stderr) || firstLine(res.stdout) || `agy usage exited ${res.code}`
        };
      }
      this.agyUsage.set(key, { at: this.now(), value });
      this.recordAgyWindows(key);
      try {
        this.writeJson(this.agyUsageCachePath, Object.fromEntries(this.agyUsage.entries()));
      } catch {
        // Cache persistence is best-effort.
      }
      return value;
    });
  }

  private async loadAgyModels(key: AgyKey, force: boolean): Promise<{ models: AgyModelOption[]; error?: string }> {
    const cached = this.agyModels.get(key);
    if (!force && cached && this.now() - cached.at < this.catalogTtlMs) return cached.value;
    return this.once(`agy-models:${key}`, async () => {
      const res = await this.run(this.opts.agyBin ?? "agy", ["models"], this.agyEnv(this.homeFor(key)));
      const models = parseAgyModels(res.stdout);
      const value = models.length > 0 ? { models } : { models: [], error: firstLine(res.stderr) || "agy models returned no models" };
      // Retry failures sooner than the full catalog TTL.
      this.agyModels.set(key, { at: models.length > 0 ? this.now() : this.now() - this.catalogTtlMs + 60_000, value });
      return value;
    });
  }

  private async loadAgyDefault(key: AgyKey, force: boolean): Promise<{ id: string; label: string } | null> {
    const cached = this.agyDefault.get(key);
    if (!force && cached && this.now() - cached.at < this.catalogTtlMs) return cached.value;
    return this.once(`agy-default:${key}`, async () => {
      const res = await this.run(
        this.opts.agyBin ?? "agy",
        ["-p", "/model", "--output-format", "json"],
        this.agyEnv(this.homeFor(key))
      );
      let value: { id: string; label: string } | null = null;
      try {
        const data = (JSON.parse(res.stdout) as { command?: { data?: { id?: unknown; label?: unknown } } }).command?.data;
        if (typeof data?.id === "string") value = { id: data.id, label: typeof data.label === "string" ? data.label : data.id };
      } catch {
        value = null;
      }
      this.agyDefault.set(key, { at: this.now(), value });
      return value;
    });
  }

  private agyQuota(key: AgyKey, usage: AgyUsage, activeGroup: string | null): AccountQuota {
    const at = this.agyUsage.get(key)?.at;
    return {
      source: usage.groups.length > 0 ? "live" : "none",
      observedAt: usage.groups.length > 0 && at !== undefined ? new Date(at).toISOString() : null,
      groups: usage.groups.map((g) => ({ name: g.name, windows: g.windows })),
      activeGroup: usage.groups.some((g) => g.name === activeGroup) ? activeGroup : (usage.groups[0]?.name ?? null),
      ...(usage.error ? { error: usage.error } : {})
    };
  }

  /** Cached Antigravity quota groups for one slot (read-only, no CLI spawn). */
  agyQuotaSnapshot(slot: AgyAccountSlot): { at: string; groups: AgyUsage["groups"] } | null {
    const cached = this.agyUsage.get(`${slot}` as AgyKey);
    if (!cached || cached.value.error || cached.value.groups.length === 0) return null;
    return { at: new Date(cached.at).toISOString(), groups: cached.value.groups };
  }

  private async antigravitySnapshot(refresh: boolean): Promise<AccountSnapshot> {
    const key = this.activeKey();
    const slots = this.addedSlots();
    const [usage, activeCatalog, activeDef, slotUsages] = await Promise.all([
      this.loadAgyUsage(key, refresh),
      this.loadAgyModels(key, false),
      this.loadAgyDefault(key, false),
      Promise.all(slots.map((slot) => this.loadAgyUsage(`${slot}` as AgyKey, refresh)))
    ]);
    // Every account sees the same catalog: if the active one can't list it right now,
    // the host login's list keeps the pickers working.
    const catalog =
      activeCatalog.models.length === 0 && key !== "host" ? await this.loadAgyModels("host", false) : activeCatalog;
    const def = activeDef ?? (key !== "host" ? await this.loadAgyDefault("host", false) : null);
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
    const activeSlot = this.activeAgySlot();
    const google = this.googleWindow();
    if (google || usage.signedOut) this.checks.antigravity?.observe(google);
    const agyAccounts: AgyAccountInfo[] = slots.map((slot, i) => {
      const slotUsage = slotUsages[i]!;
      return {
        slot,
        label: agyAccountLabel(slot),
        email: this.agyAccountEmail(slot),
        signedIn: slotUsage.groups.length > 0,
        active: slot === activeSlot,
        quota: this.agyQuota(`${slot}` as AgyKey, slotUsage, activeGroup)
      };
    });
    return {
      agent: "antigravity",
      displayName: "Antigravity",
      resetCheck: this.resetStatus("antigravity", !!google),
      quota: this.agyQuota(key, usage, activeGroup),
      models,
      selection: { model: modelId, effort },
      cliDefault,
      modelsError: catalog.error,
      agyAccounts,
      activeAccount: activeSlot
    };
  }

  /**
   * Makes `slot` the account agy turns run on. Only a signed-in account can be picked,
   * and only by Luka: nothing in the hub calls this on its own (ADR 0013).
   */
  async setActiveAgyAccount(slot: unknown): Promise<AccountSnapshot> {
    if (!isAgyAccountSlot(slot)) throw new SelectionError(`Unknown Google account slot: ${String(slot)}`);
    if (!fs.existsSync(this.slotHome(slot))) {
      throw new SelectionError(`${agyAccountLabel(slot)} is not set up yet. Use Add Google account first.`);
    }
    const usage = await this.loadAgyUsage(`${slot}` as AgyKey, true);
    if (usage.groups.length === 0) {
      throw new SelectionError(
        `${agyAccountLabel(slot)} is not signed in${usage.error ? ` (${usage.error})` : ""}. Finish its sign-in first.`
      );
    }
    if (slot !== this.activeAgy) this.checks.antigravity?.select(null);
    this.activeAgy = slot;
    this.saveAgyAccounts();
    return this.snapshot("antigravity");
  }

  /**
   * Prepares the next free slot (or `slot`, to redo a sign-in) and opens a Terminal
   * window running agy's own sign-in in that account's folder.
   */
  async addAgyAccount(slotInput?: unknown): Promise<AddAgyAccountResult> {
    let slot: AgyAccountSlot | undefined;
    if (slotInput !== undefined && slotInput !== null) {
      if (!isAgyAccountSlot(slotInput)) throw new SelectionError(`Unknown Google account slot: ${String(slotInput)}`);
      slot = slotInput;
    } else {
      for (const candidate of AGY_ACCOUNT_SLOTS) {
        if (!fs.existsSync(this.slotHome(candidate))) {
          slot = candidate;
          break;
        }
        const usage = await this.loadAgyUsage(`${candidate}` as AgyKey, true);
        if (usage.groups.length === 0) {
          slot = candidate;
          break;
        }
      }
    }
    if (!slot) throw new SelectionError("Both Google accounts are already signed in.");
    const home = this.slotHome(slot);
    ensureAgyAccountHome(home, this.realHome);
    const agyBin = resolveBin(this.opts.agyBin ?? "agy");
    const script = writeAgySignInScript({ accountsDir: this.agyAccountsDir, slot, home, agyBin });
    let opened = false;
    try {
      await (this.opts.openSignIn ?? defaultOpenSignIn)(script);
      opened = true;
    } catch {
      opened = false;
    }
    this.agyUsage.delete(`${slot}` as AgyKey);
    return {
      slot,
      label: agyAccountLabel(slot),
      command: formatAgySignInCommand(home, agyBin),
      opened,
      snapshot: await this.snapshot("antigravity")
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

  /** Share concurrent PTY reads only. A saved reading never authorizes a new turn. */
  private readClaudeUsage() {
    return this.once("claude-usage", async () => {
      const env = this.opts.claudeEnv?.();
      const scope = await this.claudeIdentity().catch(() => null);
      if (!scope || !env || env.ANTHROPIC_API_KEY || claudeConfigIsolationError(env.CLAUDE_CONFIG_DIR)) {
        throw new UsageReadError("identity");
      }
      const snapshot = await this.opts.claudeUsage!(this.opts.claudeBin ?? "claude", env).catch(error => {
        if (error instanceof UsageReadError) throw error;
        throw new UsageReadError("format");
      });
      const observed = Date.parse(snapshot?.observedAt ?? "");
      const now = this.now();
      const reading = snapshot && providerWindow(scope, snapshot.windows, observed);
      if (!snapshot || !reading || observed > now || now - observed >= 60_000 ||
          !reading.weekly || reading.weekly <= now || reading.state === "unknown" ||
          (reading.reset !== null && !(reading.reset > now)) ||
          !snapshot.windows.every(w => w.usedFraction >= 0 && w.usedFraction <= 1)) {
        throw new UsageReadError("format");
      }
      if (await this.claudeIdentity().catch(() => null) !== scope) {
        throw new UsageReadError("changed");
      }
      if (Date.parse(this.effectiveClaudeReading()?.observedAt ?? "") > observed) {
        throw new UsageReadError("newer");
      }
      const saved = { ...snapshot, fromUsage: true };
      this.recordClaudeRateLimit(saved);
      return { ...reading, includedOnly: snapshot.usingOverage === false };
    });
  }

  private async claudeSnapshot(refresh = false): Promise<AccountSnapshot> {
    if (refresh && this.opts.claudeUsage) {
      await this.readClaudeUsage().catch(err => {
        this.claudeReadError = err instanceof UsageReadError ? err.message : "Claude /usage unavailable.";
      });
    }
    const defaultLabel = await this.loadClaudeDefault().catch(() => null);
    const defaultId = defaultLabel ? resolveClaudeModelId(defaultLabel) : null;
    const models = CLAUDE_MODELS.map((m) => ({ ...m, efforts: [...m.efforts] }));
    const cliDefault = defaultLabel
      ? { model: defaultId ?? "", label: defaultLabel, effort: "medium" as EffortLevel }
      : null;
    const saved = this.getSelection("claude");
    const modelId = saved.model || defaultId || "opus";
    const model = models.find((m) => m.id === modelId);
    const effort = fitEffort(saved.effort ?? model?.defaultEffort ?? "medium", model?.efforts ?? [...EFFORT_LEVELS]);
    const reading = this.effectiveClaudeReading();
    if (reading) this.recordDeadlines("claude", reading.windows);
    const fromUsage = reading && reading === this.claudeReading && this.claudeReading?.fromUsage;
    const live = fromUsage && this.now() - Date.parse(reading.observedAt) < 60_000 && !this.claudeReadError;
    return {
      agent: "claude",
      resetCheck: this.resetStatus("claude", !!this.opts.claudeUsage || (!!reading && reading.usingOverage === false)),
      displayName: "Claude Code",
      quota: {
        source: live ? "live" : reading ? "last_run" : "none",
        readOnlyRefresh: !!this.opts.claudeUsage && !!this.opts.claudeEnv,
        error: this.claudeReadError,
        observedAt: reading?.observedAt ?? null,
        groups: reading ? [{ name: "Claude subscription", windows: reading.windows }] : [],
        activeGroup: reading ? "Claude subscription" : null,
        note: fromUsage ? "Claude Code /usage · all models" : reading
          ? "From Claude Code's last rate-limit report."
          : "No reading yet. It updates after the next Claude turn, or use Check now.",
      },
      models,
      selection: { model: modelId, effort },
      cliDefault
    };
  }

  // ---- Codex -------------------------------------------------------------

  // Only the live Hub wires these callbacks. A normal quota read never starts a turn.
  private checks: Partial<Record<AccountAgentId, QuotaKickoff>> = {};
  private window: WindowCheck | null = null;

  private async claudeIdentity() {
    if (this.opts.claudeScope) return this.opts.claudeScope();
    const env = this.opts.claudeEnv?.();
    if (!env || env.ANTHROPIC_API_KEY || !env.CLAUDE_CONFIG_DIR || claudeConfigIsolationError(env.CLAUDE_CONFIG_DIR)) return null;
    const response = await this.run(this.opts.claudeBin ?? "claude", ["auth", "status", "--json"], personalEnv(env));
    if (response.code) return null;
    const auth = JSON.parse(response.stdout);
    if (!auth.loggedIn || auth.authMethod !== "claude.ai" || !auth.email || !["pro", "max"].includes(auth.subscriptionType)) return null;
    return scopeFor("claude", auth.email, "subscription");
  }

  private googleWindow() {
    const slot = this.activeAgySlot();
    const usage = this.cachedAgyQuota();
    const group = usage?.groups.find(g => /gemini/i.test(g.name) && g.models.some(m => /hydrogen/i.test(m)));
    if (!slot || !usage || usage.signedOut || !group) return null;
    const email = readAgyAccountEmail(this.slotHome(slot));
    return email ? providerWindow(scopeFor("antigravity", email, "gemini"), group.windows, Date.parse(usage.observedAt)) : null;
  }

  private async preflight(agent: AccountAgentId, due: number, automatic = false) {
    if (agent === "codex" && automatic) {
      const login = await this.opts.quotaLogin?.().catch(() => null);
      return login ? codexWindow(login) : null;
    }
    if (agent === "codex") return this.opts.codexRead ? codexWindow(await this.opts.codexRead(true)) : null;
    if (agent === "claude") {
      if (this.opts.claudeUsage) {
        const reading = await this.readClaudeUsage();
        if (!reading.includedOnly) throw new UsageReadError("credits");
        return reading;
      }
      const scope = await this.claudeIdentity();
      return scope ? claudeWindow(scope, this.effectiveClaudeReading(), due) : null;
    }
    const slot = this.activeAgySlot();
    if (!slot) return null;
    await this.loadAgyUsage(String(slot) as AgyKey, true);
    return slot === this.activeAgySlot() ? this.googleWindow() : null;
  }

  private async kickoff(agent: AccountAgentId, prompt: "Reply only OK", scope: string, guard: () => boolean) {
    if (agent === "codex") {
      if (!this.opts.codexKickoff) throw new Error("Codex unavailable");
      return this.opts.codexKickoff(prompt, scope, guard);
    }
    return isolated(async cwd => {
      const print = this.opts.kickoffPrint ?? printOnce;
      if (agent === "claude") {
        const env = this.opts.claudeEnv?.();
        if (!env?.CLAUDE_CONFIG_DIR || env.ANTHROPIC_API_KEY || await this.claudeIdentity() !== scope || !guard()) throw new Error("Claude unavailable");
        const output = await print(this.opts.claudeBin ?? "claude", claudeArgs(prompt),
          { ...env, CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" }, cwd);
        return claudeResult(output, snapshot => this.recordClaudeRateLimit(snapshot));
      }
      const slot = this.activeAgySlot();
      if (!slot || this.googleWindow()?.scope !== scope || !guard()) throw new Error("Google account changed");
      const home = this.slotHome(slot);
      checkGoogleHome(home);
      const output = await print(this.opts.agyBin ?? "agy", googleArgs(prompt), this.agyEnv(home), cwd);
      const usage = JSON.parse(output).usage;
      return Number(usage?.inputTokens ?? usage?.input_tokens ?? 0) + Number(usage?.outputTokens ?? usage?.output_tokens ?? 0);
    });
  }

  private clock?: QuotaClock;
  /** Which ChatGPT sign-in the last full read named, hashed. */
  private codexAccount: string | null = null;

  /** The reset clock; only the live hub opens it. Slices d and e add jobs here. */
  get quotaClock(): QuotaClock | undefined {
    return this.clock;
  }

  /** The clock's key for a Claude, Codex or Google window. An account is always hashed. */
  private clockAccount(agent: AccountAgentId, agyKey: AgyKey = this.activeKey()): string | null {
    if (agent === "claude") return hashAccount(this.opts.claudeEnv?.().CLAUDE_CONFIG_DIR ?? "default");
    if (agent === "codex") return this.codexAccount;
    const slot = agyKey === "host" ? null : (Number(agyKey) as AgyAccountSlot);
    return hashAccount((slot && this.agyAccountEmail(slot)) || `google:${agyKey}`);
  }

  /**
   * What the clock holds for the account a turn on this engine runs on now, across its pools.
   * Null without a clock or while the hub does not know the account.
   */
  wallRows(agent: AccountAgentId, agySlot?: AgyAccountSlot): { key: { provider: string; account: string }; rows: QuotaWindowRow[] } | null {
    const account = agySlot ? this.clockAccount(agent, String(agySlot) as AgyKey) : this.clockAccount(agent);
    if (!this.clock || !account) return null;
    return {
      key: { provider: agent, account },
      rows: this.clock.windows().filter((row) => row.provider === agent && row.account === account)
    };
  }

  /**
   * A Google seat's quota as the auto-run runner just read it, for the reset clock: a run
   * that stops at a wall can then wait for that account's own reset (ADR 0057, slice e).
   */
  recordSeatReading(slot: AgyAccountSlot, reading: { at: string; group: string; windows: QuotaWindow[] }): void {
    this.recordWindows("antigravity", reading.group, reading.windows, reading.at, String(slot) as AgyKey);
  }

  /**
   * S12: an engine whose command is there but whose own last read failed (Codex's app-server
   * exited), in one short line, or null. Never runs a read: telemetry shows what Usage last saw.
   */
  readinessError(agent: string): string | null {
    if (agent !== "codex") return null;
    const error = this.codexCatalog?.value.error;
    if (!error) return null;
    const line = error.split("\n")[0]!.trim();
    return line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line;
  }

  /** What the last account read said about the Codex sign-in, without a new read; null before the first one. */
  codexSignedInSeen(): boolean | null {
    const catalog = this.codexCatalog?.value;
    return !catalog || catalog.error ? null : catalog.accountType === "chatgpt";
  }

  /** Whether Codex is signed in with a ChatGPT plan, from a fresh account read (no model call, no token read). */
  async codexSignedIn(): Promise<boolean> {
    await this.loadCodex(true);
    const catalog = this.codexCatalog?.value;
    return Boolean(catalog && !catalog.error && catalog.accountType === "chatgpt");
  }

  private recordWindows(agent: AccountAgentId, pool: string, windows: QuotaWindow[], observedAt: string, agyKey?: AgyKey): void {
    if (!this.clock) return;
    const account = this.clockAccount(agent, agyKey);
    if (account) this.clock.observe({ provider: agent, account, pool }, windows, Date.parse(observedAt));
  }

  private recordAgyWindows(key: AgyKey): void {
    const usage = this.agyUsage.get(key);
    for (const group of usage?.value.groups ?? []) {
      this.recordWindows("antigravity", group.name, group.windows, new Date(usage!.at).toISOString(), key);
    }
  }

  startResetChecks(
    db: HubDatabase,
    busy: (agent: AccountAgentId) => boolean,
    runners?: Partial<Record<QuotaJobKind, QuotaJobRunner>>
  ) {
    const ledger = this.autoRunLedger();
    this.clock = db.openQuotaClock(runners);
    const claude = this.effectiveClaudeReading();
    if (claude) this.recordWindows("claude", "subscription", claude.windows, claude.observedAt);
    for (const key of this.agyUsage.keys()) this.recordAgyWindows(key);
    for (const agent of ACCOUNT_AGENTS) {
      if (agent === "codex" && !this.opts.codexRead) continue;
      if (agent === "claude" && !this.opts.claudeEnv) continue;
      this.checks[agent] = db.startQuotaChecks({
        provider: agent,
        read: due => this.preflight(agent, due, this.checks[agent]?.status().automatic),
        send: async (prompt, scope, guard) => {
          const startedAt = Date.now();
          const record = (tokens: number | null, error?: string) => db.recordAgentUsage({
            agent, kind: "kickoff", durationMs: Date.now() - startedAt,
            ...(tokens !== null ? { inputTokens: tokens } : {}),
            response: { text: "", ...(error ? { error } : {}) }
          });
          try {
            const tokens = await this.kickoff(agent, prompt, scope, guard);
            record(tokens);
            return tokens;
          } catch (err) {
            // Sent but not confirmed still counts; a kickoff refused before it was sent does not.
            const message = err instanceof Error ? err.message : String(err);
            if (message.startsWith("Unconfirmed")) record(null, message);
            throw err;
          }
        },
        blocked: () => {
          const slot = agent === "claude" ? CLAUDE_SLOT : agent === "antigravity" ? this.activeAgySlot() : null;
          // The Codex kickoff runs on its own sign-in, and a reset check reads the window afresh,
          // so only the pause and the sign-in count here, not the last reading's percentage.
          const verdict = this.guardHubTurn(agent, "kickoff");
          if (!verdict.ok && verdict.code === "paused") return "Automation paused";
          if (!verdict.ok && verdict.code === "not_signed_in" && agent !== "codex") return "Not signed in";
          if (slot && ledger.runs().some(r => r.slot === slot && r.status === "running")) return "Automation running";
          return busy(agent) ? "Turn running" : null;
        }
      });
    }
  }

  /** Everything that waits for a reset: the opt-in kickoffs and the clock. */
  get resetChecks(): Array<{ stop(): void; reconcileWake(): void }> {
    return [...Object.values(this.checks), ...(this.clock ? [this.clock] : [])];
  }

  noteActivity(agent: string) {
    if (agent === "codex" && this.checks.codex?.status().automatic &&
        this.checks.codex.selectedScope() !== this.window?.scope) return;
    if (isAccountAgent(agent)) this.checks[agent]?.activity();
  }

  private resetStatus(agent: AccountAgentId, available: boolean) {
    const check = this.checks[agent];
    return check ? { ...check.status(), available, history: check.history() } : undefined;
  }

  async setResetCheck(enabled: boolean, agent: AccountAgentId = "codex", automatic = false) {
    const check = this.checks[agent];
    if (!check) throw new SelectionError("Quota checks unavailable");
    const reading = enabled ? await this.preflight(agent, 0, automatic).catch(error => {
      if (error instanceof UsageReadError) throw new SelectionError(error.message);
      throw error;
    }) : null;
    if (enabled && (!reading || !reading.weekly || (automatic && reading.hasCredits))) {
      throw new SelectionError("Check sign-in, subscription credits and weekly usage first.");
    }
    if (reading && agent === "antigravity" && automatic) {
      const slot = this.activeAgySlot();
      if (!slot) throw new SelectionError("Choose a Google account.");
      try { checkGoogleHome(this.slotHome(slot)); }
      catch { throw new SelectionError("Google home has custom instructions, hooks or MCP servers."); }
    }
    check.select(reading, automatic);
    if (automatic && reading) await check.startIfIdle(reading);
    return this.snapshot(agent);
  }

  private recordDeadlines(agent: AccountAgentId, windows: QuotaWindow[]) {
    const at = (kind: QuotaWindow["window"]) => Date.parse(windows.find(w => w.window === kind)?.resetsAt ?? "") || null;
    this.checks[agent]?.updateReset(at("5h"), at("week"));
  }

  /** Sparse events may move the deadline but never authorize a kickoff. */
  recordCodexRateLimit(snapshot: CodexRateLimitSnapshot): void {
    if (snapshot.limitId && snapshot.limitId !== "codex") return;
    if (snapshot.limitId === "codex" && !this.checks.codex?.status().automatic) this.recordDeadlines("codex", snapshot.windows);
    // Rolling updates can be sparse; keep the windows a previous reading had.
    const prev = this.codexReading;
    const windows = [...snapshot.windows];
    for (const w of prev?.windows ?? []) if (!windows.some((x) => x.window === w.window)) windows.push(w);
    this.codexReading = { ...snapshot, windows, planType: snapshot.planType ?? prev?.planType };
    this.recordWindows("codex", "codex", snapshot.windows, snapshot.observedAt);
    this.writeJson(this.codexUsagePath, this.codexReading);
  }

  codexQuotaSnapshot(): CodexRateLimitSnapshot | null {
    return this.codexReading;
  }

  private async loadCodex(force: boolean): Promise<void> {
    const read = this.opts.codexRead;
    if (!read) return;
    const fresh = this.codexCatalog && this.now() - this.codexCatalog.at < this.catalogTtlMs;
    const usageFresh = this.codexReading && this.now() - Date.parse(this.codexReading.observedAt) < this.usageTtlMs;
    if (!force && fresh && usageFresh) return;
    await this.once("codex-read", async () => {
      try {
        const res = await read();
        this.window = codexWindow(res);
        if (!this.checks.codex?.status().automatic) this.checks.codex?.observe(this.window);
        const snap = parseCodexRateLimits(res.rateLimits, new Date(this.now()).toISOString());
        if (snap && res.accountType === "chatgpt") {
          this.codexReading = { ...snap, ...(res.planType ? { planType: res.planType } : {}) };
          this.codexAccount = res.accountId ? hashAccount(res.accountId) : null;
          this.recordWindows("codex", "codex", snap.windows, snap.observedAt);
          this.writeJson(this.codexUsagePath, this.codexReading);
        } else this.codexReading = null;
        const { models, defaultModel } = parseCodexModels(res.models);
        this.codexCatalog = { at: this.now(), value: { models, defaultModel, accountType: res.accountType } };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.window = null;
        this.codexCatalog = { at: this.now(), value: { models: this.codexCatalog?.value.models ?? [], defaultModel: null, accountType: null, error } };
      }
    });
  }

  private async codexSnapshot(refresh: boolean): Promise<AccountSnapshot> {
    await this.loadCodex(refresh);
    const catalog = this.codexCatalog?.value;
    const models = catalog?.models.length ? catalog.models : [fallbackCodexModel()];
    const saved = this.getSelection("codex");
    const modelId = saved.model && models.some((m) => m.id === saved.model) ? saved.model : CODEX_DEFAULT_MODEL;
    const model = models.find((m) => m.id === modelId) ?? models[0];
    const effort = fitEffort(saved.effort ?? (CODEX_DEFAULT_EFFORT as EffortLevel), model.efforts);
    const reading = this.codexReading;
    const signedOut = catalog && catalog.accountType !== "chatgpt" && !catalog.error;
    return {
      agent: "codex",
      displayName: "Codex",
      resetCheck: this.resetStatus("codex", !!this.opts.quotaLogin),
      quota: {
        source: reading ? "live" : "none",
        observedAt: reading?.observedAt ?? null,
        groups: reading ? [{ name: reading.planType ? `ChatGPT ${capitalize(reading.planType)}` : "ChatGPT", windows: reading.windows }] : [],
        activeGroup: reading ? (reading.planType ? `ChatGPT ${capitalize(reading.planType)}` : "ChatGPT") : null,
        note: signedOut
          ? catalog?.accountType === "apiKey"
            ? "Codex is signed in with an API key. Run `codex logout`, then `codex login` with your ChatGPT account."
            : "Codex is not signed in. Run `codex login` once with your personal ChatGPT account."
          : reading
            ? "From Codex's own rate-limit report (free to check)."
            : "No reading yet.",
        ...(catalog?.error ? { error: catalog.error } : {})
      },
      models,
      selection: { model: model.id, effort },
      cliDefault: catalog?.defaultModel
        ? { model: catalog.defaultModel, label: models.find((m) => m.id === catalog.defaultModel)?.label ?? catalog.defaultModel, effort: null }
        : null,
      ...(catalog?.error ? { modelsError: catalog.error } : {})
    };
  }

  // ---- Public ------------------------------------------------------------

  async snapshot(agent: AccountAgentId, opts: { refresh?: boolean } = {}): Promise<AccountSnapshot> {
    if (agent === "codex") return this.codexSnapshot(Boolean(opts.refresh));
    return agent === "claude" ? this.claudeSnapshot(Boolean(opts.refresh)) : this.antigravitySnapshot(Boolean(opts.refresh));
  }

  /**
   * The model list and saved pick, without the quota reads `snapshot` does. `/btw` uses
   * it to pick a fast model the CLI accepts.
   */
  async modelCatalog(agent: AccountAgentId): Promise<{ models: AccountModelOption[]; selection: ModelSelection }> {
    if (agent === "codex") {
      await this.loadCodex(false);
      const models = this.codexCatalog?.value.models.length ? this.codexCatalog.value.models : [fallbackCodexModel()];
      return { models: models.map((m) => ({ ...m, efforts: [...m.efforts] })), selection: this.getSelection("codex") };
    }
    if (agent === "claude") {
      return { models: CLAUDE_MODELS.map((m) => ({ ...m, efforts: [...m.efforts] })), selection: this.getSelection("claude") };
    }
    const key = this.activeKey();
    const active = await this.loadAgyModels(key, false);
    const catalog = active.models.length === 0 && key !== "host" ? await this.loadAgyModels("host", false) : active;
    return {
      models: catalog.models.map((m) => ({ id: m.id, label: m.label, efforts: [...m.efforts] })),
      selection: this.getSelection("antigravity")
    };
  }

  async snapshots(): Promise<AccountSnapshot[]> {
    // Codex shows only once it is set up on this machine.
    const agents = ACCOUNT_AGENTS.filter((a) => a !== "codex" || this.opts.codexRead);
    return Promise.all(agents.map((a) => this.snapshot(a)));
  }

  /** No quota refresh may run a prompt. */
  async refresh(agent: AccountAgentId): Promise<AccountSnapshot> {
    if (agent === "claude") {
      return this.claudeSnapshot(true);
    }
    if (agent === "codex") return this.codexSnapshot(true);
    return this.antigravitySnapshot(true);
  }

  /** Validates and saves a pick. Effort is fitted to what the model supports. */
  async setSelection(agent: AccountAgentId, input: { model?: unknown; effort?: unknown }): Promise<AccountSnapshot> {
    const current = await this.snapshot(agent);
    const { model, effort } = validatedSelection(current, input);
    this.selections = { ...this.selections, [agent]: { model, ...(effort ? { effort } : {}) } };
    this.writeJson(this.selectionPath, this.selections);
    return this.snapshot(agent);
  }
}

export function validatedSelection(
  current: AccountSnapshot, input: { model?: unknown; effort?: unknown },
  previous = current.selection
): AccountSnapshot["selection"] {
  const modelId = typeof input.model === "string" && input.model ? input.model : previous.model;
  const model = current.models.find((m) => m.id === modelId);
  if (!model) {
    throw new SelectionError(`Unknown ${current.displayName} model: ${String(input.model)}`);
  }
  if (input.effort !== undefined && input.effort !== null && !isEffortLevel(input.effort)) {
    throw new SelectionError(`Unknown thinking level: ${String(input.effort)}`);
  }
  const wanted = (input.effort as EffortLevel | undefined) ?? previous.effort ?? model.defaultEffort ?? null;
  const effort = fitEffort(wanted, model.efforts);
  return { model: model.id, effort };
}

export class SelectionError extends Error {}

export function isAccountAgent(value: string): value is AccountAgentId {
  return (ACCOUNT_AGENTS as string[]).includes(value);
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((l) => l.trim()).find(Boolean)?.slice(0, 300) ?? "";
}

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/** Shown until the first `model/list` read: Luka's default. */
function fallbackCodexModel(): AccountModelOption {
  return { id: CODEX_DEFAULT_MODEL, label: "GPT-6.2-Sol", efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "low" };
}

/** `model/list` → picker options. Efforts outside the hub's levels (Codex's `ultra`) are left out. */
export function parseCodexModels(raw: unknown): { models: AccountModelOption[]; defaultModel: string | null } {
  const data = (raw as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return { models: [], defaultModel: null };
  const models: AccountModelOption[] = [];
  let defaultModel: string | null = null;
  for (const entry of data as Array<Record<string, unknown>>) {
    const id = typeof entry.id === "string" ? entry.id : typeof entry.model === "string" ? entry.model : "";
    if (!id || entry.hidden === true) continue;
    const efforts = (Array.isArray(entry.supportedReasoningEfforts) ? entry.supportedReasoningEfforts : [])
      .map((e) => (e as { reasoningEffort?: unknown }).reasoningEffort)
      .filter(isEffortLevel);
    const defaultEffort = isEffortLevel(entry.defaultReasoningEffort) ? entry.defaultReasoningEffort : undefined;
    const inputModalities = Array.isArray(entry.inputModalities)
      ? entry.inputModalities.filter((m): m is string => typeof m === "string")
      : undefined;
    models.push({
      id,
      label: typeof entry.displayName === "string" && entry.displayName ? entry.displayName : id,
      ...(typeof entry.description === "string" && entry.description ? { detail: entry.description } : {}),
      efforts: efforts.length ? efforts : [...EFFORT_LEVELS],
      ...(defaultEffort ? { defaultEffort } : {}),
      ...(inputModalities ? { inputModalities } : {})
    });
    if (entry.isDefault === true) defaultModel = id;
  }
  return { models, defaultModel };
}
