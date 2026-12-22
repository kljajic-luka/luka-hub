import path from "node:path";
import type { HttpBindings } from "@hono/node-server";
import type {
  AgentAdapter,
  AgentAttachmentCapabilityRecord,
  AgentSummary,
  AttachmentEngineId,
  ContextStore,
  ExecutionMode,
  GrokBotAdapter,
  Orchestrator
} from "@luka-ai-hub/core";
import { Hono, type Context } from "hono";
import type { StillTools } from "../runFiles/stillTools.js";
import type { AuthConfig, AuthIdentity } from "./auth.js";
import type { TailscaleServeVerifier } from "./tailscaleAuth.js";
import { DEFAULT_SSE_HEARTBEAT_MS, pipeRunToSSE, type RunStreamSource } from "./sse.js";

export type AppEnv = {
  Bindings: HttpBindings;
  Variables: {
    auth: AuthIdentity;
  };
};

export type AppHono = Hono<AppEnv>;

/**
 * Core, non-domain server configuration options accepted by `createAppServer`.
 * Extended by `AppServerDeps` in `server.ts` with service/store overrides.
 */
export interface BaseServerDeps extends Omit<AuthConfig, "allowLocalFixture"> {
  adapters: AgentAdapter[];
  /** Storage for saved thread and turn history (ADR 0058, slice 3); default 512 MiB. */
  historyBudgetBytes?: number;
  contextStore?: ContextStore;
  grokBotAdapter?: GrokBotAdapter;
  expectedGithubUser?: string;
  personalGitName?: string;
  personalGitEmail?: string;
  cloudflareMcpUrl?: string;
  verifyTailscaleServe?: TailscaleServeVerifier;
  /** Extra Host names (exact, or ".suffix") accepted besides loopback and *.ts.net. */
  allowedHosts?: string[];
  /**
   * Every agent turn runs in Edit mode (full permissions: Claude bypassPermissions,
   * agy --dangerously-skip-permissions). Repos still edit inside the thread's worktree;
   * the Global Brain is edited in place. Ask requests are upgraded to Edit.
   */
  alwaysEdit?: boolean;
  /** Test-only gate for the file attachments feature (`HUB_ATTACHMENTS_TEST_ONLY=on`, default false). */
  attachmentsEnabled?: boolean;
  /** Files are saved while the run works (ADR 0082). Off unless set. */
  filesInReply?: boolean;
  /** Null: no small pictures and posters. Not set: what the system has. */
  stillTools?: StillTools | null;
  /** Optional runner to run a minimal live capability probe when Luka triggers verification. */
  probeAttachmentCapabilities?: (input: {
    agent: AttachmentEngineId;
    executionMode: ExecutionMode;
    model?: string;
  }) => Promise<AgentAttachmentCapabilityRecord>;
  hubDir?: string;
  dbPath?: string;
  brainDir?: string;
  projectsRoot?: string;
  extraAllowedRoots?: string[];
  workspaceRepos?: string[];
  contextMaxChars?: number;
  webDistDir?: string;
  getRemoteAddress?: (c: Context) => string | undefined;
  /** SSE keep-alive interval for long silent agent turns (ms). */
  sseHeartbeatMs?: number;
  /** Tidy up v3 timings and its neutral working folder (tests shorten and move them). */
  tidy?: { firstWordTimeoutMs?: number; callTimeoutMs?: number; cwd?: string };
  /** Override 7-day retention for `.hub/voice/` recordings (mainly for tests). */
  voiceRetentionMs?: number;
  /** Session retro idle scheduler (ADR 0025). Off unless set; index.ts turns it on. */
  retroScheduler?: boolean | { intervalMs?: number; idleMs?: number };
  /**
   * Background thread names (ADR 0038). Off unless set; index.ts turns it on. Tests pass
   * `adapter` to name with a fake model (stub adapters are always skipped).
   */
  threadNaming?: boolean | { adapter?: AgentAdapter; timeoutMs?: number };
  /** Hub's Tailscale/public URL for push deep links and action buttons. */
  publicUrl?: string;
  /** Push Open links go to the LukaHub app or the browser (HUB_PUSH_OPEN). */
  pushOpen?: "app" | "web";
  /** Threshold (ms) after which an active run with no new events fires a stalled push. */
  stallThresholdMs?: number;
  /** Default autonomous thread turn budget per Luka message (1..20, default 8; ADR 0040). */
  autonomousTurnBudget?: number;
}

/**
 * Shared route-level infrastructure dependencies composed once by the server
 * and passed into vertical route modules (ADR 0070 slices A2–A8).
 */
export interface SharedRouteDeps {
  app: AppHono;
  hubDir: string;
  heartbeatMs: number;
  alwaysEdit: boolean;
  attachmentsEnabled: boolean;
  filesInReply: boolean;
  expectedGithubUser: string;
  defaultMaxChars: number;
  adapterMap: ReadonlyMap<string, AgentAdapter>;
  orchestrator: Orchestrator;
  pipeRunToSSE: (c: Context, runId: string, afterSeq: number) => Response;
  listAgentSummaries: () => Promise<AgentSummary[]>;
}

export function resolveHubDir(deps: Pick<BaseServerDeps, "hubDir" | "dbPath">): string {
  return path.resolve(
    deps.hubDir ??
      (deps.dbPath && deps.dbPath !== ":memory:"
        ? path.dirname(path.resolve(deps.dbPath))
        : process.cwd())
  );
}

export function resolveNotificationStateDir(
  deps: Pick<BaseServerDeps, "hubDir" | "dbPath">,
  hubDir: string
): string | undefined {
  return deps.hubDir
    ? path.join(hubDir, ".hub")
    : deps.dbPath && deps.dbPath !== ":memory:"
      ? path.dirname(path.resolve(deps.dbPath))
      : undefined;
}

function listAgentSummaries(adapters: readonly AgentAdapter[]): Promise<AgentSummary[]> {
  return Promise.all(
    adapters.map(async (a) => {
      const available = await a.available().catch(() => false);
      const unavailableReason = available
        ? undefined
        : await (a.diagnose?.() ?? Promise.resolve(undefined)).catch(() => undefined);
      const alerts = a.guardAlerts?.() ?? [];
      return {
        id: a.id,
        displayName: a.displayName,
        capabilities: a.capabilities,
        stub: a.stub,
        mode: a.mode,
        available,
        ...(unavailableReason ? { unavailableReason } : {}),
        ...(alerts.length > 0 ? { alerts } : {})
      };
    })
  );
}

export function createSharedRouteDeps(opts: {
  deps: BaseServerDeps;
  hubDir: string;
  expectedGithubUser: string;
  defaultMaxChars: number;
  adapterMap: ReadonlyMap<string, AgentAdapter>;
  orchestrator: Orchestrator;
  runs: RunStreamSource;
}): SharedRouteDeps {
  const app = new Hono<AppEnv>();
  const heartbeatMs = opts.deps.sseHeartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS;
  return {
    app,
    hubDir: opts.hubDir,
    heartbeatMs,
    alwaysEdit: Boolean(opts.deps.alwaysEdit),
    attachmentsEnabled: Boolean(opts.deps.attachmentsEnabled),
    filesInReply: Boolean(opts.deps.filesInReply),
    expectedGithubUser: opts.expectedGithubUser,
    defaultMaxChars: opts.defaultMaxChars,
    adapterMap: opts.adapterMap,
    orchestrator: opts.orchestrator,
    pipeRunToSSE: (c, runId, afterSeq) => pipeRunToSSE(c, opts.runs, runId, afterSeq, heartbeatMs),
    listAgentSummaries: () => listAgentSummaries(opts.deps.adapters)
  };
}
