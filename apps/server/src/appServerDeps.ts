import type { StillTools } from "./runFiles/stillTools.js";
import type { AttachmentEngineId } from "@luka-ai-hub/core";
import type { AttachmentEngineIdentity } from "./attachments/identities.js";
import type { DocumentLimits } from "./attachments/documents.js";
import type { ImageTools } from "./attachments/images.js";
import type { AccountsService } from "./accounts.js";
import type { AutoRunServiceOptions } from "./autoRun/service.js";
import type { BrainDeliveryService } from "./brainDelivery.js";
import type { WatchOptions } from "./checkoutWatch.js";
import type { ClaudeConnection } from "./claudeConnection.js";
import type { CommandRunnerOptions } from "./commandRuns.js";
import type { CompanyBuilderOptions } from "./company/builder.js";
import type { CompanySweepsOptions } from "./company/scheduler.js";
import type { saveCraftTokens } from "./craftLab.js";
import type { HubDatabase } from "./db.js";
import type { PrCommandRunner } from "./gitPr.js";
import type { GrokDropFetchLike } from "./grokDrop.js";
import type { BaseServerDeps } from "./infra/context.js";
import type { LocalChatModel } from "./localModel.js";
import type { RepoGuardStore } from "./repoGuard.js";
import type { WebhookFetch } from "./research/drop.js";
import type { RunManager } from "./runs.js";
import type { HubUpdaterOptions } from "./selfUpdate.js";
import type { PersonalToolsMonitor } from "./tools.js";
import type { Transcriber } from "./transcribe.js";
import type { PushSender } from "./watch/push.js";
import type { WatchService } from "./watch/service.js";

/** What `createAppServer` takes: the live hub's settings, or a test's fakes (ADR 0070 A8). */
export interface AppServerDeps extends BaseServerDeps {
  /** Timings of the Changes watcher (tests). */
  changesWatch?: WatchOptions;
  /** The Claude repo preflight's allowlist (ADR 0051 decision 4). */
  repoGuard?: RepoGuardStore;
  /** Settings for commands Luka runs from a thread (ADR 0054). */
  commands?: CommandRunnerOptions;
  /** The hub-run check of a project (ADR 0081; tests). */
  proof?: {
    /** A check that runs longer than this is stopped, and says nothing about the code. */
    timeoutMs?: number;
    /** A check whose last run took longer than this waits for a tap. */
    longMs?: number;
    /** Where the private copies a check runs in are made. Default: a folder of this hub in the system's temporary one. */
    copies?: string;
  };
  toolsMonitor?: PersonalToolsMonitor;
  /** Optional runtime/test provider for active CLI versions and model ids when evaluating cached capabilities. */
  resolveAttachmentIdentities?: () =>
    | Promise<Partial<Record<AttachmentEngineId, AttachmentEngineIdentity>>>
    | Partial<Record<AttachmentEngineId, AttachmentEngineIdentity>>;
  /** Storage & quota options for private attachments (PR 2+, mainly for tests with fake clocks or tight quotas). */
  /** Null: no small pictures and posters of a run's files. Not set: what the system has. */
  stillTools?: StillTools | null;
  attachmentsStorage?: {
    rootDir?: string;
    maxFileBytes?: number;
    warnBytes?: number;
    hardCapBytes?: number;
    abandonedTtlMs?: number;
    now?: () => number;
    cleanupIntervalMs?: number;
    documentLimits?: Partial<DocumentLimits>;
    /** Null: this system cannot open pictures. Not set: what the system has. */
    imageTools?: ImageTools | null;
  };
  /** Tests replace the Craft Lab's git and PR work (ADR 0048 A6). */
  craftLabSave?: typeof saveCraftTokens;
  db?: HubDatabase;
  /** How each engine gets the brain core (ADR 0051 decision 5). Absent: the core rides in every bundle. */
  brainDelivery?: BrainDeliveryService;
  /**
   * End-of-Walk Say-Back (ADR 0042 decision 8). `fileProvisional` writes records into
   * `brainDir`; only the live hub's entry point turns it on.
   */
  brainCapture?: {
    model?: LocalChatModel;
    modelName?: string;
    fileProvisional?: boolean;
    /** Start the Say-Back by itself after this many quiet minutes (Slice 3; the live hub: 10). */
    quietMinutes?: number;
  };
  runs?: RunManager;
  /** Local speech-to-text for the mic button (whisper.cpp). Absent: voice is off. */
  transcriber?: Transcriber;
  /** Subscription usage + model/thinking pickers (Claude Code, Antigravity). */
  connection?: ClaudeConnection;
  accounts?: AccountsService;
  /** Mac mini watch loop + morning brief (ADR 0024). Absent: the brief is off on this hub. */
  watch?: WatchService;
  /**
   * Autonomous runs driven by the hub (ADR 0027). Absent: the supervisor is off and
   * `/api/auto-runs` answers `enabled: false`.
   */
  autoRun?: Omit<AutoRunServiceOptions, "db" | "runs" | "ensureWorkspace" | "resolveGitIdentity" | "narratorAdapter" | "accounts">;
  /** One-tap update from main (ADR 0028); the server adds what would block a restart. */
  selfUpdate?: Omit<HubUpdaterOptions, "busy">;
  /** Runs a Go on a project (needs `companySweeps`). */
  companyRuns?: Omit<CompanyBuilderOptions, "targets" | "stateDir" | "store" | "holdOff">;
  /** Nightly project sweeps (ADR 0046); absent where the hub runs none. */
  companySweeps?: Omit<CompanySweepsOptions, "store" | "hubFindings" | "holdOff">;
  /** Conditional GitHub polling for Grok replies (`HUB_DROP_REPO`). */
  grokDrop?: {
    repo: string;
    token: string;
    /** Poll `replies/` for persona replies (`HUB_GROK_BOT`); false serves `research/` only. */
    replies?: boolean;
    pollMs?: number;
    apiBase?: string;
    fetch?: GrokDropFetchLike;
    log?: (msg: string) => void;
  };
  /**
   * Gemini Deep Research by the Gemini Grok Bot (ADR 0044, `HUB_GROK_RESEARCH`). Needs
   * `grokDrop`; absent: a `hub-research` block in a reply does nothing.
   */
  research?: {
    webhookUrl?: string;
    webhookSecret?: string;
    webhookAuthHeader?: string;
    /** Webhook fetch (tests); the real one otherwise. */
    fetch?: WebhookFetch;
    /** Default `<hubDir>/.hub/research`. */
    stagingDir?: string;
    collectFirstMs?: number;
    collectEveryMs?: number;
    startTimeoutMs?: number;
    timeoutMs?: number;
    tickMs?: number;
    now?: () => number;
    /** Default: `buildBrief` from `ops/research/research.mjs` in the hub checkout. */
    buildBrief?: (repoRoot: string) => Promise<string>;
    /** Injectable command runner for automatic docs PRs (tests). */
    runPrCmd?: PrCommandRunner;
    /** Open/merge docs PRs automatically on landing and decisions (default true). */
    autoPr?: boolean;
    /** Run the automatic decision-cards turn when a report lands (default true). */
    autoDecisionTurn?: boolean;
    /**
     * A report that lands while the thread is busy waits for it: the decision turn is
     * retried every `decisionRetryMs` (default 30 s) for up to `decisionWaitMs` (default 60 min).
     */
    decisionRetryMs?: number;
    decisionWaitMs?: number;
    log?: (msg: string) => void;
  };
  /** Push notification sender (ntfy today, native APNs later; ADR 0039). */
  push?: PushSender;
  /** Injectable command runner for PR publish/merge endpoints (tests). */
  prRunner?: PrCommandRunner;
}
