import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { bodyLimit } from "hono/body-limit";
import { createAdaptorServer, type HttpBindings } from "@hono/node-server";
import {
  appendProgressText,
  classifyUsageSignal,
  endSession,
  finalTurnText,
  formatCooldownLabel,
  formatGrokPackedPrompt,
  LayeredContextStore,
  Orchestrator,
  routePrompt,
  type AdrInput,
  type AgentAdapter,
  type AgentSummary,
  type ContextStore,
  type ExecutionMode,
  type FileChangeSummary,
  type GrokBotAdapter,
  type GrokPersonaMeta,
  type IdeaInput,
  type PersonaEntry,
  type Plan,
  type SessionSummary,
  type UsageSignal
} from "@luka-ai-hub/core";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { checkRequestOrigin, evaluateAuth, type AuthIdentity } from "./auth.js";
import {
  CaptureHttpError,
  handleContextCapture,
  type CaptureRequestBody,
  type ResolvedWorkspaceContext
} from "./capture.js";
import {
  HubDatabase,
  type ThreadMode,
  type ThreadRecord,
  type UsageStatus,
  type WorkspaceRecord
} from "./db.js";
import {
  assertPersonalGitIdentity,
  commitGitChanges,
  discardGitChanges,
  ensureThreadWorktree,
  getBrainSyncStatus,
  getGitDiff,
  getGitStatus,
  GitError,
  isGitRepoWithHead,
  mergeThreadWorktreeToMain,
  syncGlobalBrain
} from "./git.js";
import { SelectionError, isAccountAgent, type AccountsService } from "./accounts.js";
import { RunManager } from "./runs.js";
import { PersonalToolsMonitor } from "./tools.js";
import {
  TranscriberUnavailableError,
  isWav,
  type Transcriber
} from "./transcribe.js";
import { WorkspaceRegistry, WorkspaceSecurityError } from "./workspaces.js";

export interface AppServerDeps {
  adapters: AgentAdapter[];
  contextStore?: ContextStore;
  grokBotAdapter?: GrokBotAdapter;
  toolsMonitor?: PersonalToolsMonitor;
  expectedGithubUser?: string;
  personalGitName?: string;
  personalGitEmail?: string;
  cloudflareMcpUrl?: string;
  hubToken?: string;
  tailscaleAllowedUser?: string;
  trustTailscaleHeader?: boolean;
  /** Extra Host names (exact, or ".suffix") accepted besides loopback and *.ts.net. */
  allowedHosts?: string[];
  /**
   * Every agent turn runs in Edit mode (full permissions: Claude bypassPermissions,
   * agy --dangerously-skip-permissions). Repos still edit inside the thread's worktree;
   * the Global Brain is edited in place. Ask requests are upgraded to Edit.
   */
  alwaysEdit?: boolean;
  db?: HubDatabase;
  dbPath?: string;
  brainDir?: string;
  projectsRoot?: string;
  extraAllowedRoots?: string[];
  workspaceRepos?: string[];
  contextMaxChars?: number;
  webDistDir?: string;
  getRemoteAddress?: (c: Context) => string | undefined;
  runs?: RunManager;
  /** SSE keep-alive interval for long silent agent turns (ms). */
  sseHeartbeatMs?: number;
  /** Local speech-to-text for the mic button (whisper.cpp). Absent: voice is off. */
  transcriber?: Transcriber;
  /** Subscription usage + model/thinking pickers (Claude Code, Antigravity). */
  accounts?: AccountsService;
}

/** ~5 minutes of 16 kHz mono 16-bit WAV, with headroom. */
const MAX_TRANSCRIBE_BYTES = 12 * 1024 * 1024;

type AppEnv = {
  Bindings: HttpBindings;
  Variables: {
    auth: AuthIdentity;
  };
};

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function readJsonBody<T>(c: Context, maxBytes = 2 * 1024 * 1024): Promise<T> {
  const raw = await c.req.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw new HttpError(413, "Request body too large");
  }
  const trimmed = raw.trim();
  if (!trimmed) return {} as T;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON request body");
  }
}

function classifyUsageStatus(opts: {
  pending?: boolean;
  error?: string;
  usage?: UsageSignal;
}): UsageStatus {
  if (opts.usage) return opts.usage.status;
  if (opts.pending) return "pending";
  if (opts.error) {
    return /429|rate.?limit|quota/i.test(opts.error) ? "rate_limited" : "error";
  }
  return "ok";
}

function toPersonaMeta(entry: PersonaEntry): GrokPersonaMeta {
  return {
    id: entry.id,
    handle: entry.handle,
    name: entry.name,
    role: entry.role,
    content: entry.content
  };
}

function resolvePersonaMeta(
  personaIdOrHandle: string | undefined,
  personas: PersonaEntry[]
): GrokPersonaMeta | undefined {
  if (!personaIdOrHandle?.trim()) return undefined;
  const normalized = personaIdOrHandle.trim().replace(/^@/, "").toLowerCase();
  const match = personas.find(
    (p) => p.id.toLowerCase() === normalized || p.handle.replace(/^@/, "").toLowerCase() === normalized
  );
  if (match) return toPersonaMeta(match);
  return {
    id: normalized,
    handle: `@${normalized}`,
    name: normalized,
    role: "Grok Persona"
  };
}

function resolveGrokAgentInput(
  rawAgent: string | undefined,
  rawPersona: string | undefined
): { agentInput?: string; explicitPersona?: string } {
  const personaHint = rawPersona?.trim().replace(/^@/, "").toLowerCase();
  const agentTrim = rawAgent?.trim();
  if (!agentTrim) {
    return {
      agentInput: personaHint ? "grok" : undefined,
      explicitPersona: personaHint || undefined
    };
  }
  const cleanAgent = agentTrim.replace(/^@/, "").toLowerCase();
  if (cleanAgent.startsWith("grok-") && cleanAgent !== "grok-model") {
    return {
      agentInput: "grok",
      explicitPersona: personaHint || cleanAgent
    };
  }
  if (cleanAgent === "grok") {
    return {
      agentInput: "grok",
      explicitPersona: personaHint || undefined
    };
  }
  return {
    agentInput: agentTrim,
    explicitPersona: personaHint || undefined
  };
}

function computeHonestStatusLabel(opts: {
  available: boolean;
  pendingCount?: number;
  lastStatus?: UsageStatus;
  lastCooldownUntil?: string | null;
}): string {
  if (!opts.available) return "Unavailable";
  if ((opts.pendingCount ?? 0) > 0) return "Pending";
  if (opts.lastStatus === "rate_limited") {
    if (opts.lastCooldownUntil) {
      const ts = new Date(opts.lastCooldownUntil);
      if (!Number.isNaN(ts.getTime()) && ts.getTime() > Date.now()) {
        return formatCooldownLabel(opts.lastCooldownUntil);
      }
    }
    return "Rate-limited";
  }
  if (opts.lastStatus === "error") return "Error";
  if (opts.lastStatus === "pending") return "Pending";
  return "Ready";
}

async function readStaticFile(reqPath: string, webDistDir: string): Promise<Response | null> {
  const cleanRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  const root = path.resolve(webDistDir);
  const candidate = path.resolve(root, cleanRel);
  if (candidate !== root && !candidate.startsWith(root + path.sep)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  let fileToServe = candidate;
  try {
    const stat = await fs.stat(fileToServe);
    if (stat.isDirectory()) {
      fileToServe = path.join(fileToServe, "index.html");
      await fs.access(fileToServe);
    }
  } catch {
    if (!path.extname(cleanRel)) {
      fileToServe = path.join(root, "index.html");
      try {
        await fs.access(fileToServe);
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }

  const ext = path.extname(fileToServe).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const content = await fs.readFile(fileToServe);
  return new Response(new Uint8Array(content), {
    status: 200,
    headers: {
      "content-type": contentType,
      "content-length": String(content.length)
    }
  });
}

// Keep unused serveStatic import prevented or remove if readStaticFile handles everything cleanly.
void serveStatic;

export function createAppServer(deps: AppServerDeps) {
  const db = deps.db ?? new HubDatabase(deps.dbPath ?? ":memory:");
  const workspaces = new WorkspaceRegistry({
    db,
    brainDir: deps.brainDir ?? path.join(os.homedir(), "luka-brain"),
    projectsRoot: deps.projectsRoot ?? path.join(os.homedir(), "projects"),
    extraAllowedRoots: deps.extraAllowedRoots,
    workspaceRepos: deps.workspaceRepos
  });
  workspaces.ensureGlobalWorkspace();

  const defaultMaxChars = deps.contextMaxChars ?? 16000;
  const expectedGithubUser = deps.expectedGithubUser || "kljajic-luka";
  const toolsMonitor =
    deps.toolsMonitor ??
    new PersonalToolsMonitor({
      expectedGithubUser,
      cloudflareMcpUrl: deps.cloudflareMcpUrl,
      personalGitName: deps.personalGitName,
      personalGitEmail: deps.personalGitEmail
    });

  const resolveWorkspaceContext = (workspaceId?: string): ResolvedWorkspaceContext => {
    const targetId = workspaceId?.trim() || "global";
    const workspace = workspaces.getWorkspace(targetId);
    if (!workspace) {
      throw new HttpError(404, `Unknown workspace: ${targetId}`);
    }
    const safePath = workspaces.assertWorkspaceAllowed(workspace);
    const store = new LayeredContextStore({
      brainDir: workspaces.brainDir,
      projectDir: workspace.kind === "repo" ? safePath : undefined,
      defaultMaxChars
    });
    return { workspace, store };
  };

  /**
   * Resolves where (cwd) and how (ask/edit) an agent turn runs.
   * Edit mode on a real CLI ALWAYS runs inside the thread's isolated worktree with a
   * verified personal git identity; it is refused otherwise (never the main checkout).
   */
  const defaultMode: ThreadMode = deps.alwaysEdit ? "edit" : "ask";

  const resolveExecutionTarget = async (opts: {
    workspace: WorkspaceRecord;
    thread: ThreadRecord | null;
    requestedMode?: string;
    adapterIsStub: boolean;
  }): Promise<{
    executionMode: ExecutionMode;
    cwd?: string;
    worktreePath?: string;
    worktreeBranch?: string;
    gitIdentity?: { name: string; email: string };
    activeThread: ThreadRecord | null;
  }> => {
    const requested = opts.requestedMode ?? opts.thread?.mode ?? defaultMode;
    if (requested !== "ask" && requested !== "edit") {
      throw new HttpError(400, "mode must be 'ask' or 'edit'");
    }
    const rawMode: ExecutionMode = deps.alwaysEdit ? "edit" : requested;

    if (opts.workspace.kind !== "repo") {
      // Global Brain (Markdown, no worktree). Read-only unless alwaysEdit is on, in which
      // case agents edit the brain in place with the personal git identity.
      if (rawMode === "edit" && !opts.adapterIsStub && deps.personalGitName && deps.personalGitEmail) {
        return {
          executionMode: "edit",
          cwd: workspaces.brainDir,
          gitIdentity: { name: deps.personalGitName, email: deps.personalGitEmail },
          activeThread: opts.thread
        };
      }
      return { executionMode: "ask", cwd: workspaces.brainDir, activeThread: opts.thread };
    }

    if (rawMode === "ask" || opts.adapterIsStub) {
      return { executionMode: "ask", cwd: opts.workspace.path, activeThread: opts.thread };
    }

    let activeThread = opts.thread;
    if (!activeThread && deps.alwaysEdit) {
      // Every edit needs its own worktree, which hangs off a thread: create one.
      activeThread = db.createThread({
        workspaceId: opts.workspace.id,
        title: "Quick task",
        activeAgent: opts.workspace.defaultAgent,
        mode: "edit"
      });
    }
    if (!activeThread) {
      throw new HttpError(
        400,
        "Edit mode needs a thread (each thread gets its own isolated git worktree). Create a thread or use Ask mode."
      );
    }
    if (!(await isGitRepoWithHead(opts.workspace.path))) {
      throw new HttpError(
        409,
        "Edit mode needs a git repo with at least one commit so it can create an isolated worktree."
      );
    }
    const gitIdentity = await assertPersonalGitIdentity(opts.workspace.path, {
      name: deps.personalGitName,
      email: deps.personalGitEmail
    });
    const wt = await ensureThreadWorktree({
      repoPath: opts.workspace.path,
      threadId: activeThread.id,
      threadTitle: activeThread.title,
      existingWorktreePath: activeThread.worktreePath,
      existingWorktreeBranch: activeThread.worktreeBranch
    });
    if (
      activeThread.worktreePath !== wt.worktreePath ||
      activeThread.worktreeBranch !== wt.worktreeBranch
    ) {
      activeThread =
        db.updateThread(activeThread.id, {
          worktreePath: wt.worktreePath,
          worktreeBranch: wt.worktreeBranch
        }) ?? activeThread;
    }
    return {
      executionMode: "edit",
      cwd: wt.worktreePath,
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch,
      gitIdentity,
      activeThread
    };
  };

  const resolveRepoGitDir = async (opts: {
    workspaceId?: string;
    threadId?: string;
  }): Promise<{ workspace: WorkspaceRecord; thread: ThreadRecord | null; targetDir: string }> => {
    const thread = opts.threadId ? db.getThread(opts.threadId) : null;
    if (opts.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${opts.threadId}`);
    }
    const resolvedWsId = opts.workspaceId || thread?.workspaceId;
    if (!resolvedWsId) {
      throw new HttpError(400, "workspaceId or threadId is required");
    }
    const { workspace } = resolveWorkspaceContext(resolvedWsId);
    if (workspace.kind !== "repo") {
      throw new HttpError(400, "Git worktree operations are only valid for repo workspaces");
    }
    let targetDir = workspace.path;
    if (thread?.worktreePath) {
      try {
        const stat = await fs.stat(thread.worktreePath);
        if (stat.isDirectory()) {
          targetDir = thread.worktreePath;
        }
      } catch {
        // Fallback to workspace root if worktree was removed
      }
    }
    return { workspace, thread, targetDir };
  };

  const globalContextStore =
    deps.contextStore ??
    new LayeredContextStore({
      brainDir: workspaces.brainDir,
      defaultMaxChars
    });

  const adapterMap = new Map<string, AgentAdapter>(
    deps.adapters.map((adapter) => [adapter.id, adapter])
  );
  const orchestrator = new Orchestrator({
    adapters: deps.adapters,
    contextStore: globalContextStore
  });

  const listAgentSummaries = async (): Promise<AgentSummary[]> =>
    Promise.all(
      deps.adapters.map(async (a) => {
        const available = await a.available().catch(() => false);
        const unavailableReason = available
          ? undefined
          : await (a.diagnose?.() ?? Promise.resolve(undefined)).catch(() => undefined);
        return {
          id: a.id,
          displayName: a.displayName,
          capabilities: a.capabilities,
          stub: a.stub,
          mode: a.mode,
          available,
          ...(unavailableReason ? { unavailableReason } : {})
        };
      })
    );

  const app = new Hono<AppEnv>();
  const runs = deps.runs ?? new RunManager();
  const heartbeatMs = deps.sseHeartbeatMs ?? 15_000;

  /**
   * Streams a detached run to one client: replays events after `afterSeq`, then live
   * events, with heartbeats. A client disconnect only unsubscribes; the run continues.
   */
  const pipeRunToSSE = (c: Context, runId: string, afterSeq: number) =>
    streamSSE(c, async (stream) => {
      const snapshot = runs.get(runId);
      await stream.writeSSE({
        event: "run",
        data: JSON.stringify({ runId, status: snapshot?.status ?? "unknown", lastSeq: snapshot?.lastSeq ?? 0 })
      });
      if (!snapshot) {
        await stream.writeSSE({ event: "end", data: JSON.stringify({ runId, status: "unknown" }) });
        return;
      }
      await new Promise<void>((resolve) => {
        let writing: Promise<unknown> = Promise.resolve();
        const heartbeat = setInterval(() => {
          writing = writing
            .then(() => stream.writeSSE({ event: "ping", data: "{}" }))
            .catch(() => undefined);
        }, heartbeatMs);
        const finish = () => {
          clearInterval(heartbeat);
          void writing.finally(() => resolve());
        };
        const unsubscribe = runs.subscribe(runId, afterSeq, (rec) => {
          if (!rec) {
            finish();
            return;
          }
          writing = writing
            .then(() => stream.writeSSE({ event: rec.event, data: rec.data, id: String(rec.seq) }))
            .catch(() => undefined);
        });
        stream.onAbort(() => {
          unsubscribe();
          finish();
        });
      });
    });

  // No CORS: the PWA is served same-origin. Block cross-site browser requests
  // (CSRF) and foreign Host headers (DNS rebinding) before anything else runs.
  app.use("*", async (c, next) => {
    const rejection = checkRequestOrigin(c.req.raw.headers, deps.allowedHosts ?? []);
    if (rejection) {
      return c.json({ error: rejection }, 403);
    }
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.use("/api/*", async (c, next) => {
    if (c.req.path === "/api/health") {
      await next();
      return;
    }
    const remoteAddress = deps.getRemoteAddress
      ? deps.getRemoteAddress(c)
      : c.env?.incoming?.socket?.remoteAddress;
    const identity = evaluateAuth(c.req.raw.headers, remoteAddress, {
      tailscaleAllowedUser: deps.tailscaleAllowedUser,
      trustTailscaleHeader: deps.trustTailscaleHeader,
      hubToken: deps.hubToken
    });
    if (!identity) {
      return c.json({ error: "Unauthorized: valid Tailscale identity or HUB_TOKEN required" }, 401);
    }
    c.set("auth", identity);
    await next();
  });

  app.get("/api/me", (c) => {
    return c.json({ identity: c.get("auth"), policy: { alwaysEdit: Boolean(deps.alwaysEdit) } });
  });

  app.get("/api/agents", async (c) => {
    const agents = await listAgentSummaries();
    return c.json({ agents });
  });

  app.post("/api/route", async (c) => {
    const body = await readJsonBody<{ prompt?: string; workspaceId?: string }>(c);
    if (!body.prompt?.trim()) {
      throw new HttpError(400, "prompt is required");
    }
    const { store } = resolveWorkspaceContext(body.workspaceId);
    const [availableAgents, personas] = await Promise.all([
      orchestrator.getAvailableAgentIds(),
      store.listPersonas()
    ]);
    const decision = routePrompt(body.prompt, {
      availableAgents,
      knownPersonaIds: personas.map((p) => p.id)
    });
    return c.json(decision);
  });

  app.post("/api/chat", async (c) => {
    const body = await readJsonBody<{
      agent?: string;
      persona?: string;
      prompt?: string;
      conversationId?: string;
      includeContext?: boolean;
      threadId?: string;
      workspaceId?: string;
      mode?: string;
    }>(c);
    if (!body.prompt?.trim()) {
      throw new HttpError(400, "prompt is required");
    }

    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    const resolvedWorkspaceId = body.workspaceId ?? thread?.workspaceId;
    const { workspace, store } = resolveWorkspaceContext(resolvedWorkspaceId);

    const { agentInput, explicitPersona } = resolveGrokAgentInput(
      body.agent || thread?.activeAgent,
      body.persona
    );
    const requested = agentInput || "auto";
    const [availableAgents, personas] = await Promise.all([
      orchestrator.getAvailableAgentIds(),
      store.listPersonas()
    ]);

    const route =
      requested === "auto"
        ? routePrompt(body.prompt, {
            availableAgents,
            knownPersonaIds: personas.map((p) => p.id)
          })
        : {
            agentId: requested,
            reason: "Explicit selection",
            scores: {},
            explicitOverride: true,
            personaId: explicitPersona,
            personaHandle: explicitPersona ? `@${explicitPersona}` : undefined
          };
    const adapter = adapterMap.get(route.agentId);
    if (!adapter) {
      throw new HttpError(404, `Unknown agent: ${route.agentId}`);
    }

    const personaMeta =
      adapter.id === "grok"
        ? resolvePersonaMeta(explicitPersona ?? route.personaId ?? "grok-pm", personas)
        : undefined;

    const target = await resolveExecutionTarget({
      workspace,
      thread,
      requestedMode: body.mode,
      adapterIsStub: adapter.stub
    });

    if (target.activeThread) {
      db.addMessage({
        threadId: target.activeThread.id,
        role: "user",
        content: body.prompt
      });
    }

    const bundleResult =
      body.includeContext === false ? undefined : await store.buildContextBundleWithMeta();
    const context = bundleResult?.bundle;
    const startedAt = Date.now();
    const rawResponse = await adapter.send({
      prompt: body.prompt,
      context,
      conversationId: body.conversationId,
      cwd: target.cwd,
      executionMode: target.executionMode,
      persona: personaMeta,
      workspaceName: workspace.name,
      threadId: target.activeThread?.id,
      gitIdentity: target.gitIdentity
    });
    const durationMs = Date.now() - startedAt;

    let changedFiles: FileChangeSummary[] | undefined;
    if (
      target.executionMode === "edit" &&
      target.cwd &&
      !adapter.stub &&
      (await isGitRepoWithHead(target.cwd))
    ) {
      const gitStat = await getGitStatus(target.cwd, {
        worktreePath: target.worktreePath,
        worktreeBranch: target.worktreeBranch
      });
      changedFiles = gitStat.files;
    }

    const usageSignal =
      rawResponse.usage ??
      classifyUsageSignal({
        agentId: adapter.id,
        pending: rawResponse.pending,
        error: rawResponse.error
      });

    const response = {
      ...rawResponse,
      usage: usageSignal,
      changedFiles: changedFiles ?? rawResponse.changedFiles,
      worktreePath: target.worktreePath ?? rawResponse.worktreePath,
      worktreeBranch: target.worktreeBranch ?? rawResponse.worktreeBranch,
      persona: personaMeta ?? rawResponse.persona
    };

    if (adapter.id === "grok" && response.pending && response.conversationId && response.resultPath) {
      db.createGrokRequest({
        id: response.conversationId,
        workspaceId: workspace.id,
        threadId: target.activeThread?.id ?? null,
        personaId: personaMeta?.id ?? "grok-pm",
        personaHandle: personaMeta?.handle ?? "@grok-pm",
        personaRole: personaMeta?.role ?? "Product Manager",
        prompt: body.prompt,
        packedPrompt:
          response.packedPrompt ??
          formatGrokPackedPrompt({
            prompt: body.prompt,
            context,
            persona: personaMeta,
            workspaceName: workspace.name,
            conversationId: response.conversationId
          }),
        resultPath: response.resultPath,
        webhookTriggered: response.webhookTriggered
      });
    }

    if (target.activeThread) {
      db.addMessage({
        threadId: target.activeThread.id,
        role: "assistant",
        agent: adapter.id,
        content: response.error ? `Error: ${response.error}` : response.text,
        metadata: response.error
          ? { error: response.error, usage: usageSignal }
          : {
              ...(response.pending
                ? {
                    pending: true,
                    resultPath: response.resultPath,
                    grokRequestId: response.conversationId,
                    packedPrompt: response.packedPrompt
                  }
                : {}),
              ...(personaMeta
                ? {
                    personaId: personaMeta.id,
                    personaHandle: personaMeta.handle,
                    personaRole: personaMeta.role
                  }
                : {}),
              ...(changedFiles ? { changedFiles } : {}),
              ...(target.worktreePath
                ? {
                    worktreePath: target.worktreePath,
                    worktreeBranch: target.worktreeBranch
                  }
                : {}),
              usage: usageSignal
            }
      });
    }

    db.recordUsage({
      threadId: target.activeThread?.id ?? null,
      workspaceId: workspace.id,
      agent: adapter.id,
      status: classifyUsageStatus({
        pending: response.pending,
        error: response.error,
        usage: usageSignal
      }),
      signalCode: usageSignal.code,
      cooldownUntil: usageSignal.cooldownUntil ?? null,
      hint: usageSignal.hint ?? null,
      suggestedHandoffTo: usageSignal.suggestedHandoffTo ?? null,
      inputTokens: usageSignal.inputTokens ?? null,
      outputTokens: usageSignal.outputTokens ?? null,
      contextChars: bundleResult?.usedChars ?? 0,
      outputChars: response.text?.length ?? 0,
      durationMs,
      detail: response.error ?? null
    });

    if (!response.error && response.text) {
      await store.recordTurn({
        timestamp: new Date().toISOString(),
        agent: personaMeta ? personaMeta.id : adapter.id,
        prompt: body.prompt,
        output: response.text
      });
    }
    return c.json({ route, response }, response.error ? 502 : 200);
  });

  app.post("/api/chat/stream", async (c) => {
    const body = await readJsonBody<{
      agent?: string;
      persona?: string;
      prompt?: string;
      conversationId?: string;
      includeContext?: boolean;
      threadId?: string;
      workspaceId?: string;
      mode?: string;
    }>(c);
    if (!body.prompt?.trim()) {
      throw new HttpError(400, "prompt is required");
    }

    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    const resolvedWorkspaceId = body.workspaceId ?? thread?.workspaceId;
    const { workspace, store } = resolveWorkspaceContext(resolvedWorkspaceId);

    const { agentInput, explicitPersona } = resolveGrokAgentInput(
      body.agent || thread?.activeAgent,
      body.persona
    );
    const requested = agentInput || "auto";
    const [availableAgents, personas] = await Promise.all([
      orchestrator.getAvailableAgentIds(),
      store.listPersonas()
    ]);

    const route =
      requested === "auto"
        ? routePrompt(body.prompt, {
            availableAgents,
            knownPersonaIds: personas.map((p) => p.id)
          })
        : {
            agentId: requested,
            reason: "Explicit selection",
            scores: {},
            explicitOverride: true,
            personaId: explicitPersona,
            personaHandle: explicitPersona ? `@${explicitPersona}` : undefined
          };
    const adapter = adapterMap.get(route.agentId);
    if (!adapter) {
      throw new HttpError(404, `Unknown agent: ${route.agentId}`);
    }

    const personaMeta =
      adapter.id === "grok"
        ? resolvePersonaMeta(explicitPersona ?? route.personaId ?? "grok-pm", personas)
        : undefined;

    const target = await resolveExecutionTarget({
      workspace,
      thread,
      requestedMode: body.mode,
      adapterIsStub: adapter.stub
    });

    const promptText = body.prompt;
    if (target.activeThread) {
      db.addMessage({
        threadId: target.activeThread.id,
        role: "user",
        content: promptText
      });
    }

    const bundleResult =
      body.includeContext === false ? undefined : await store.buildContextBundleWithMeta();
    const context = bundleResult?.bundle;

    const run = runs.start(
      {
        threadId: target.activeThread?.id ?? null,
        workspaceId: workspace.id,
        agent: adapter.id
      },
      async (emitRaw, signal) => {
        const emit = async (frame: { event: string; data: string }) => {
          emitRaw(frame.event, frame.data);
        };

        await emit({
          event: "route",
          data: JSON.stringify(route)
        });

        const startedAt = Date.now();
        let fullText = "";
        let progressText = "";
        let doneText: string | undefined;
        let pendingText: string | undefined;
        let pending = false;
        let errorMsg: string | undefined;
        let resultPath: string | undefined;
        let grokRequestId: string | undefined;
        let packedPrompt: string | undefined;
        let streamUsage: UsageSignal | undefined;

        try {
          for await (const ev of adapter.stream({
            prompt: promptText,
            context,
            conversationId: body.conversationId,
            cwd: target.cwd,
            executionMode: target.executionMode,
            persona: personaMeta,
            workspaceName: workspace.name,
            threadId: target.activeThread?.id,
            gitIdentity: target.gitIdentity,
            signal
          })) {
            if (ev.conversationId) grokRequestId = ev.conversationId;
            if (ev.packedPrompt) packedPrompt = ev.packedPrompt;
            if (ev.usage) streamUsage = ev.usage;
            if (ev.type === "delta" || ev.type === "message") {
              progressText = appendProgressText(progressText, ev);
            }
            if (ev.type === "done" && ev.text) doneText = ev.text;
            if (ev.type === "pending") {
              pending = true;
              if (ev.resultPath) resultPath = ev.resultPath;
              if (ev.text) pendingText = ev.text;
            }
            fullText = finalTurnText(progressText, doneText) || pendingText || "";
            if (ev.type === "error" && ev.error) {
              errorMsg = ev.error;
            }

            if (ev.type === "done") {
              let changedFiles: FileChangeSummary[] | undefined;
              if (
                target.executionMode === "edit" &&
                target.cwd &&
                !adapter.stub &&
                (await isGitRepoWithHead(target.cwd))
              ) {
                const gitStat = await getGitStatus(target.cwd, {
                  worktreePath: target.worktreePath,
                  worktreeBranch: target.worktreeBranch
                });
                changedFiles = gitStat.files;
              }
              const enrichedDone = {
                ...ev,
                changedFiles: changedFiles ?? ev.changedFiles,
                worktreePath: target.worktreePath ?? ev.worktreePath,
                worktreeBranch: target.worktreeBranch ?? ev.worktreeBranch,
                persona: personaMeta ?? ev.persona,
                usage:
                  streamUsage ??
                  classifyUsageSignal({
                    agentId: adapter.id,
                    pending,
                    error: errorMsg
                  })
              };
              emit({
                event: ev.type,
                data: JSON.stringify(enrichedDone)
              });
              continue;
            }

            emit({
              event: ev.type,
              data: JSON.stringify(ev)
            });
          }
        } catch (err) {
          errorMsg = err instanceof Error ? err.message : "Stream error";
          streamUsage = classifyUsageSignal({ agentId: adapter.id, error: errorMsg });
          emit({
            event: "error",
            data: JSON.stringify({
              type: "error",
              agent: adapter.id,
              error: errorMsg,
              usage: streamUsage
            })
          });
        }

        const durationMs = Date.now() - startedAt;
        const finalUsage =
          streamUsage ??
          classifyUsageSignal({
            agentId: adapter.id,
            pending,
            error: errorMsg
          });

        let postTurnChangedFiles: FileChangeSummary[] | undefined;
        if (
          target.executionMode === "edit" &&
          target.cwd &&
          !adapter.stub &&
          (await isGitRepoWithHead(target.cwd))
        ) {
          const gitStat = await getGitStatus(target.cwd, {
            worktreePath: target.worktreePath,
            worktreeBranch: target.worktreeBranch
          });
          postTurnChangedFiles = gitStat.files;
        }

        if (adapter.id === "grok" && pending && grokRequestId && resultPath) {
          db.createGrokRequest({
            id: grokRequestId,
            workspaceId: workspace.id,
            threadId: target.activeThread?.id ?? null,
            personaId: personaMeta?.id ?? "grok-pm",
            personaHandle: personaMeta?.handle ?? "@grok-pm",
            personaRole: personaMeta?.role ?? "Product Manager",
            prompt: promptText,
            packedPrompt:
              packedPrompt ??
              formatGrokPackedPrompt({
                prompt: promptText,
                context,
                persona: personaMeta,
                workspaceName: workspace.name,
                conversationId: grokRequestId
              }),
            resultPath
          });
        }

        if (target.activeThread && (fullText || errorMsg)) {
          db.addMessage({
            threadId: target.activeThread.id,
            role: "assistant",
            agent: adapter.id,
            content: errorMsg ? `Error: ${errorMsg}` : fullText,
            metadata: errorMsg
              ? { error: errorMsg, usage: finalUsage }
              : {
                  ...(pending
                    ? { pending: true, resultPath, grokRequestId, packedPrompt }
                    : {}),
                  ...(personaMeta
                    ? {
                        personaId: personaMeta.id,
                        personaHandle: personaMeta.handle,
                        personaRole: personaMeta.role
                      }
                    : {}),
                  ...(postTurnChangedFiles ? { changedFiles: postTurnChangedFiles } : {}),
                  ...(target.worktreePath
                    ? {
                        worktreePath: target.worktreePath,
                        worktreeBranch: target.worktreeBranch
                      }
                    : {}),
                  usage: finalUsage
                }
          });
        }

        db.recordUsage({
          threadId: target.activeThread?.id ?? null,
          workspaceId: workspace.id,
          agent: adapter.id,
          status: classifyUsageStatus({ pending, error: errorMsg, usage: finalUsage }),
          signalCode: finalUsage.code,
          cooldownUntil: finalUsage.cooldownUntil ?? null,
          hint: finalUsage.hint ?? null,
          suggestedHandoffTo: finalUsage.suggestedHandoffTo ?? null,
          inputTokens: finalUsage.inputTokens ?? null,
          outputTokens: finalUsage.outputTokens ?? null,
          contextChars: bundleResult?.usedChars ?? 0,
          outputChars: fullText.length,
          durationMs,
          detail: errorMsg ?? null
        });

        if (fullText) {
          await store.recordTurn({
            timestamp: new Date().toISOString(),
            agent: personaMeta ? personaMeta.id : adapter.id,
            prompt: promptText,
            output: fullText
          });
        }
      }
    );

    return pipeRunToSSE(c, run.id, 0);
  });

  app.get("/api/runs/:id/stream", (c) => {
    const id = c.req.param("id");
    if (!runs.get(id)) {
      throw new HttpError(404, `Unknown or expired run: ${id}`);
    }
    const after = Number.parseInt(c.req.query("after") ?? "0", 10);
    return pipeRunToSSE(c, id, Number.isFinite(after) && after > 0 ? after : 0);
  });

  app.get("/api/runs/:id", (c) => {
    const run = runs.get(c.req.param("id"));
    if (!run) {
      throw new HttpError(404, `Unknown or expired run: ${c.req.param("id")}`);
    }
    return c.json({ run });
  });

  app.post("/api/runs/:id/cancel", (c) => {
    const cancelled = runs.cancel(c.req.param("id"));
    return c.json({ ok: cancelled });
  });

  app.get("/api/threads/:id/run", (c) => {
    return c.json({ run: runs.activeForThread(c.req.param("id")) ?? null });
  });

  app.post("/api/handoff", async (c) => {
    const body = await readJsonBody<{
      from?: string;
      to?: string;
      persona?: string;
      output?: string;
      instruction?: string;
      workspaceId?: string;
      threadId?: string;
      mode?: string;
    }>(c);
    if (!body.from || !body.to || !body.output) {
      throw new HttpError(400, "from, to, and output are required");
    }
    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    const { workspace, store } = resolveWorkspaceContext(body.workspaceId ?? thread?.workspaceId);
    const personas = await store.listPersonas();
    const { agentInput, explicitPersona } = resolveGrokAgentInput(body.to, body.persona);
    const targetId = agentInput || body.to;
    const personaMeta =
      targetId === "grok"
        ? resolvePersonaMeta(explicitPersona ?? "grok-pm", personas)
        : undefined;
    const adapter = adapterMap.get(targetId);
    if (!adapter) {
      throw new HttpError(404, `Unknown agent: ${targetId}`);
    }
    const target = await resolveExecutionTarget({
      workspace,
      thread,
      requestedMode: body.mode,
      adapterIsStub: adapter.stub
    });

    const scopedOrchestrator = new Orchestrator({
      adapters: deps.adapters,
      contextStore: store
    });
    const result = await scopedOrchestrator.handoff({
      from: body.from,
      to: targetId,
      output: body.output,
      instruction: body.instruction,
      cwd: target.cwd,
      executionMode: target.executionMode,
      gitIdentity: target.gitIdentity,
      persona: personaMeta,
      workspaceName: workspace.name
    });
    return c.json(result, result.ok ? 200 : 502);
  });

  app.post("/api/plan", async (c) => {
    const body = await readJsonBody<
      Plan & { workspaceId?: string; threadId?: string; mode?: string }
    >(c);
    if (!Array.isArray(body.steps) || body.steps.length === 0) {
      throw new HttpError(400, "steps array is required");
    }
    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    const { workspace, store } = resolveWorkspaceContext(body.workspaceId ?? thread?.workspaceId);
    const target = await resolveExecutionTarget({
      workspace,
      thread,
      requestedMode: body.mode,
      adapterIsStub: false
    });
    const scopedOrchestrator = new Orchestrator({
      adapters: deps.adapters,
      contextStore: store
    });
    const result = await scopedOrchestrator.runPlan(body, {
      cwd: target.cwd,
      executionMode: target.executionMode,
      gitIdentity: target.gitIdentity,
      workspaceName: workspace.name
    });
    return c.json(result, result.ok ? 200 : 502);
  });

  app.get("/api/agents/grok/personas", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const { store } = resolveWorkspaceContext(workspaceId);
    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    const personas = await store.listPersonas();
    return c.json({
      personas: personas.map((p) => ({
        ...p,
        webhookConfigured: grok?.hasWebhookForPersona?.(p.id) ?? false
      }))
    });
  });

  app.get("/api/agents/grok/pending", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const statusParam = c.req.query("status");
    const status =
      statusParam === "all"
        ? undefined
        : statusParam === "replied"
          ? "replied"
          : "pending";
    const requests = db.listGrokRequests({ workspaceId, threadId, status });
    return c.json({ requests });
  });

  app.post("/api/agents/grok/pack", async (c) => {
    const body = await readJsonBody<{
      prompt?: string;
      persona?: string;
      workspaceId?: string;
      threadId?: string;
      includeContext?: boolean;
      createRequest?: boolean;
    }>(c);
    if (!body.prompt?.trim()) {
      throw new HttpError(400, "prompt is required");
    }
    const thread = body.threadId ? db.getThread(body.threadId) : null;
    if (body.threadId && !thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    const { workspace, store } = resolveWorkspaceContext(body.workspaceId ?? thread?.workspaceId);
    const personas = await store.listPersonas();
    const personaMeta = resolvePersonaMeta(body.persona || "grok-pm", personas)!;
    const bundleResult =
      body.includeContext === false ? undefined : await store.buildContextBundleWithMeta();

    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    if (body.createRequest && grok) {
      const response = await grok.send({
        prompt: body.prompt,
        context: bundleResult?.bundle,
        persona: personaMeta,
        workspaceName: workspace.name,
        threadId: thread?.id
      });
      const reqRecord =
        response.conversationId && response.resultPath
          ? db.createGrokRequest({
              id: response.conversationId,
              workspaceId: workspace.id,
              threadId: thread?.id ?? null,
              personaId: personaMeta.id,
              personaHandle: personaMeta.handle,
              personaRole: personaMeta.role,
              prompt: body.prompt,
              packedPrompt: response.packedPrompt ?? body.prompt,
              resultPath: response.resultPath,
              webhookTriggered: response.webhookTriggered
            })
          : null;
      return c.json({
        persona: personaMeta,
        packedPrompt: response.packedPrompt,
        request: reqRecord,
        response
      });
    }

    const packedPrompt = formatGrokPackedPrompt({
      prompt: body.prompt,
      context: bundleResult?.bundle,
      persona: personaMeta,
      workspaceName: workspace.name
    });
    return c.json({
      workspaceId: workspace.id,
      persona: personaMeta,
      packedPrompt,
      contextChars: bundleResult?.usedChars ?? 0,
      webhookConfigured: grok?.hasWebhookForPersona?.(personaMeta.id) ?? false
    });
  });

  app.post("/api/agents/grok/reply", async (c) => {
    const grok = deps.grokBotAdapter ?? (adapterMap.get("grok") as GrokBotAdapter | undefined);
    if (!grok || typeof grok.submitReply !== "function") {
      throw new HttpError(404, "GrokBotAdapter not registered");
    }
    const body = await readJsonBody<{
      id?: string;
      reply?: string;
      workspaceId?: string;
      threadId?: string;
      personaId?: string;
    }>(c);
    if (!body.id || !body.reply) {
      throw new HttpError(400, "id and reply are required");
    }

    const existingReq = db.getGrokRequest(body.id);
    const targetWorkspaceId = body.workspaceId ?? existingReq?.workspaceId;
    const targetThreadId = body.threadId ?? existingReq?.threadId ?? undefined;
    const { workspace, store } = resolveWorkspaceContext(targetWorkspaceId);
    const personas = await store.listPersonas();
    const personaMeta = resolvePersonaMeta(
      body.personaId ?? existingReq?.personaId,
      personas
    );

    const response = await grok.submitReply(body.id, body.reply, personaMeta);
    const updatedReq = existingReq ? db.markGrokRequestReplied(body.id, body.reply) : null;

    let injectedMessage = null;
    if (targetThreadId) {
      const targetThread = db.getThread(targetThreadId);
      if (targetThread) {
        injectedMessage = db.addMessage({
          threadId: targetThread.id,
          role: "assistant",
          agent: "grok",
          content: body.reply,
          metadata: {
            bridge: "grok",
            grokRequestId: body.id,
            resultPath: response.resultPath,
            personaId: personaMeta?.id ?? existingReq?.personaId ?? "grok-pm",
            personaHandle: personaMeta?.handle ?? existingReq?.personaHandle ?? "@grok-pm",
            personaRole: personaMeta?.role ?? existingReq?.personaRole ?? "Product Manager"
          }
        });
      }
    }

    db.recordUsage({
      threadId: targetThreadId ?? null,
      workspaceId: workspace.id,
      agent: "grok",
      status: "ok",
      signalCode: "ok",
      outputChars: body.reply.length,
      detail: `reply:${personaMeta?.handle ?? "grok"}`
    });

    await store.recordTurn({
      timestamp: new Date().toISOString(),
      agent: personaMeta?.id ?? existingReq?.personaId ?? "grok",
      prompt: existingReq?.prompt ?? `(reply for ${body.id})`,
      output: body.reply
    });

    return c.json({
      response,
      request: updatedReq,
      message: injectedMessage
    });
  });

  app.get("/api/context", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const maxCharsParam = c.req.query("maxChars");
    let maxChars: number | undefined;
    if (maxCharsParam !== undefined) {
      const parsed = Number.parseInt(maxCharsParam, 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new HttpError(400, "maxChars must be a positive integer");
      }
      maxChars = parsed;
    }

    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const [rules, profile, state, ideas, adrs, personas, summary, bundleResult] =
      await Promise.all([
        store.readRules(),
        store.readProfile(),
        store.readState(),
        store.listIdeas(),
        store.listAdrs(),
        store.listPersonas(),
        store.getSummary(),
        store.buildContextBundleWithMeta(maxChars)
      ]);
    return c.json({
      workspaceId: workspace.id,
      workspace,
      rules,
      profile,
      state,
      ideas,
      adrs,
      personas,
      summary,
      bundle: bundleResult.bundle,
      bundleMeta: {
        usedChars: bundleResult.usedChars,
        maxChars: bundleResult.maxChars,
        truncated: bundleResult.truncated,
        sources: bundleResult.sources
      }
    });
  });

  app.get("/api/context/bundle", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const maxCharsParam = c.req.query("maxChars");
    let maxChars: number | undefined;
    if (maxCharsParam !== undefined) {
      const parsed = Number.parseInt(maxCharsParam, 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new HttpError(400, "maxChars must be a positive integer");
      }
      maxChars = parsed;
    }

    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const bundleResult = await store.buildContextBundleWithMeta(maxChars);
    return c.json({
      workspaceId: workspace.id,
      ...bundleResult
    });
  });

  app.post("/api/context/state", async (c) => {
    const body = await readJsonBody<
      Partial<SessionSummary> & { adr?: AdrInput; workspaceId?: string }
    >(c);
    const workspaceId = body.workspaceId ?? c.req.query("workspaceId") ?? undefined;
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const summary: SessionSummary = {
      done: Array.isArray(body.done) ? body.done : [],
      inFlight: Array.isArray(body.inFlight) ? body.inFlight : [],
      next: Array.isArray(body.next) ? body.next : [],
      openQuestions: Array.isArray(body.openQuestions) ? body.openQuestions : []
    };
    const result = await endSession(store, summary, body.adr);
    return c.json({
      workspaceId: workspace.id,
      ...result,
      summary: await store.getSummary()
    });
  });

  app.post("/api/context/ideas", async (c) => {
    const body = await readJsonBody<Partial<IdeaInput> & { workspaceId?: string }>(c);
    if (!body.title?.trim() || !body.body?.trim()) {
      throw new HttpError(400, "title and body are required");
    }
    const workspaceId = body.workspaceId ?? c.req.query("workspaceId") ?? undefined;
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const created = await store.appendIdea({
      agent: body.agent || "user",
      title: body.title,
      body: body.body
    });
    return c.json({ workspaceId: workspace.id, ...created }, 201);
  });

  app.post("/api/context/adr", async (c) => {
    const body = await readJsonBody<Partial<AdrInput> & { workspaceId?: string }>(c);
    if (!body.title?.trim() || !body.context?.trim() || !body.decision?.trim()) {
      throw new HttpError(400, "title, context, and decision are required");
    }
    const workspaceId = body.workspaceId ?? c.req.query("workspaceId") ?? undefined;
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const created = await store.addAdr({
      title: body.title,
      context: body.context,
      decision: body.decision,
      consequences: body.consequences || "None noted."
    });
    return c.json({ workspaceId: workspace.id, ...created }, 201);
  });

  // Voice input (ADR 0007): the PWA records, converts to 16 kHz mono WAV and posts
  // it here; a local whisper.cpp server turns it into text. Audio stays on this host.
  app.get("/api/transcribe/status", (c) => {
    if (!deps.transcriber) {
      return c.json({ available: false, running: false, reason: "Voice input is not configured on this hub" });
    }
    return c.json(deps.transcriber.status());
  });

  app.post("/api/transcribe/warm", async (c) => {
    if (!deps.transcriber) throw new HttpError(503, "Voice input is not configured on this hub");
    try {
      await deps.transcriber.warm();
    } catch (err) {
      if (err instanceof TranscriberUnavailableError) throw new HttpError(503, err.message);
      throw err;
    }
    return c.json({ ok: true });
  });

  app.post(
    "/api/transcribe",
    bodyLimit({
      maxSize: MAX_TRANSCRIBE_BYTES,
      onError: (c) => c.json({ error: "Recording too long" }, 413)
    }),
    async (c) => {
    if (!deps.transcriber) throw new HttpError(503, "Voice input is not configured on this hub");
    const audio = Buffer.from(await c.req.arrayBuffer());
    if (audio.length > MAX_TRANSCRIBE_BYTES) throw new HttpError(413, "Recording too long");
    if (!isWav(audio)) throw new HttpError(400, "Expected a WAV recording");
    try {
      const result = await deps.transcriber.transcribe(audio);
      return c.json(result);
    } catch (err) {
      if (err instanceof TranscriberUnavailableError) throw new HttpError(503, err.message);
      throw new HttpError(502, err instanceof Error ? err.message : "Transcription failed");
    }
    }
  );

  // Subscription accounts: 5-hour / weekly usage and model + thinking pickers.
  function requireAccounts(): AccountsService {
    if (!deps.accounts) throw new HttpError(503, "Account usage is not configured on this hub");
    return deps.accounts;
  }

  function accountAgentParam(value: string) {
    if (!isAccountAgent(value)) throw new HttpError(404, `No subscription account for agent: ${value}`);
    return value;
  }

  app.get("/api/accounts", async (c) => {
    return c.json({ accounts: await requireAccounts().snapshots() });
  });

  app.get("/api/accounts/:agent", async (c) => {
    const agent = accountAgentParam(c.req.param("agent"));
    return c.json(await requireAccounts().snapshot(agent));
  });

  app.post("/api/accounts/:agent/refresh", async (c) => {
    const agent = accountAgentParam(c.req.param("agent"));
    try {
      return c.json(await requireAccounts().refresh(agent));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, err instanceof Error ? err.message : "Usage check failed");
    }
  });

  app.put("/api/accounts/:agent/selection", async (c) => {
    const agent = accountAgentParam(c.req.param("agent"));
    const body = await readJsonBody<{ model?: unknown; effort?: unknown }>(c);
    try {
      return c.json(await requireAccounts().setSelection(agent, body));
    } catch (err) {
      if (err instanceof SelectionError) throw new HttpError(400, err.message);
      throw err;
    }
  });

  app.post("/api/context/capture", async (c) => {
    const body = await readJsonBody<CaptureRequestBody>(c);
    const result = await handleContextCapture({
      body,
      db,
      resolveWorkspaceContext,
      adapterMap
    });
    return c.json(result.payload, result.status);
  });

  // Phase 1 & 2: Workspaces (with live context summaries), Threads, Usage

  app.get("/api/workspaces", async (c) => {
    const list = workspaces.listWorkspaces();
    const enriched = await Promise.all(
      list.map(async (ws) => {
        const pendingGrokCount = db.countPendingGrokRequests(ws.id);
        let summary;
        try {
          const { store } = resolveWorkspaceContext(ws.id);
          summary = await store.getSummary();
        } catch {
          summary = {
            stateHeadline: "Unavailable",
            openQuestionsCount: 0,
            ideasCount: 0,
            adrsCount: 0,
            lastUpdated: null
          };
        }
        let gitChangedCount = 0;
        if (ws.kind === "repo") {
          try {
            if (await isGitRepoWithHead(ws.path)) {
              const gitStatus = await getGitStatus(ws.path);
              gitChangedCount = gitStatus.changedCount;
            }
          } catch {
            gitChangedCount = 0;
          }
        }
        return {
          ...ws,
          summary,
          pendingGrokCount,
          gitChangedCount
        };
      })
    );
    const discover = c.req.query("discover") === "1";
    if (discover) {
      return c.json({ workspaces: enriched, discovered: workspaces.discoverRepos() });
    }
    return c.json({ workspaces: enriched });
  });

  app.post("/api/workspaces", async (c) => {
    const body = await readJsonBody<{
      name?: string;
      path?: string;
      defaultAgent?: string;
    }>(c);
    if (!body.path?.trim()) {
      throw new HttpError(400, "path is required");
    }
    try {
      const workspace = workspaces.registerWorkspace({
        name: body.name,
        path: body.path,
        defaultAgent: body.defaultAgent
      });
      return c.json({ workspace }, 201);
    } catch (err) {
      if (err instanceof WorkspaceSecurityError) {
        return c.json({ error: err.message }, 403);
      }
      throw new HttpError(400, err instanceof Error ? err.message : "Invalid workspace");
    }
  });

  app.delete("/api/workspaces/:id", (c) => {
    const id = c.req.param("id");
    if (id === "global") {
      throw new HttpError(400, "Cannot remove the global workspace");
    }
    const removed = workspaces.removeWorkspace(id);
    if (!removed) {
      throw new HttpError(404, `Unknown workspace: ${id}`);
    }
    return c.json({ ok: true });
  });

  app.get("/api/threads", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threads = db.listThreads(workspaceId);
    return c.json({ threads });
  });

  app.post("/api/threads", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      title?: string;
      activeAgent?: string;
      mode?: string;
    }>(c);
    const workspaceId = body.workspaceId || "global";
    const workspace = workspaces.getWorkspace(workspaceId);
    if (!workspace) {
      throw new HttpError(404, `Unknown workspace: ${workspaceId}`);
    }
    const mode = (deps.alwaysEdit ? "edit" : (body.mode ?? "ask")) as ThreadMode;
    if (mode !== "ask" && mode !== "edit") {
      throw new HttpError(400, "mode must be 'ask' or 'edit'");
    }
    const thread = db.createThread({
      workspaceId: workspace.id,
      title: body.title?.trim() || "New thread",
      activeAgent: body.activeAgent?.trim() || workspace.defaultAgent,
      mode
    });
    return c.json({ thread }, 201);
  });

  app.get("/api/threads/:id", (c) => {
    const id = c.req.param("id");
    const thread = db.getThread(id);
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    const messages = db.listMessages(id);
    return c.json({ thread, messages });
  });

  app.patch("/api/threads/:id", async (c) => {
    const id = c.req.param("id");
    const body = await readJsonBody<{
      title?: string;
      activeAgent?: string;
      mode?: string;
    }>(c);
    if (body.mode !== undefined && body.mode !== "ask" && body.mode !== "edit") {
      throw new HttpError(400, "mode must be 'ask' or 'edit'");
    }
    const thread = db.updateThread(id, {
      title: body.title?.trim() || undefined,
      activeAgent: body.activeAgent?.trim() || undefined,
      mode: (deps.alwaysEdit && body.mode !== undefined ? "edit" : body.mode) as ThreadMode | undefined
    });
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    return c.json({ thread });
  });

  app.delete("/api/threads/:id", (c) => {
    const id = c.req.param("id");
    const deleted = db.deleteThread(id);
    if (!deleted) {
      throw new HttpError(404, `Unknown thread: ${id}`);
    }
    return c.json({ ok: true });
  });

  app.get("/api/usage", (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const summary = db.getUsageSummary(workspaceId);
    return c.json({ summary });
  });

  // Phase 3: Git / Worktree, Brain Sync, Host Tools & Honest Telemetry

  app.get("/api/git/status", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const { workspace, thread, targetDir } = await resolveRepoGitDir({ workspaceId, threadId });
    const status = await getGitStatus(targetDir, {
      worktreePath: thread?.worktreePath ?? null,
      worktreeBranch: thread?.worktreeBranch ?? null
    });
    return c.json({ workspaceId: workspace.id, threadId: thread?.id ?? null, ...status });
  });

  app.get("/api/git/diff", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const threadId = c.req.query("threadId") || undefined;
    const filePath = c.req.query("filePath") || undefined;
    const staged = c.req.query("staged") === "1" || c.req.query("staged") === "true";
    const { workspace, thread, targetDir } = await resolveRepoGitDir({ workspaceId, threadId });
    const diff = await getGitDiff(targetDir, { filePath, staged });
    return c.json({
      workspaceId: workspace.id,
      threadId: thread?.id ?? null,
      worktreePath: thread?.worktreePath ?? null,
      worktreeBranch: thread?.worktreeBranch ?? null,
      ...diff
    });
  });

  app.post("/api/git/worktree", async (c) => {
    const body = await readJsonBody<{ workspaceId?: string; threadId?: string }>(c);
    if (!body.threadId) {
      throw new HttpError(400, "threadId is required");
    }
    const thread = db.getThread(body.threadId);
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    const { workspace } = resolveWorkspaceContext(body.workspaceId ?? thread.workspaceId);
    if (workspace.kind !== "repo") {
      throw new HttpError(400, "Worktrees are only supported for repository workspaces");
    }
    const wt = await ensureThreadWorktree({
      repoPath: workspace.path,
      threadId: thread.id,
      threadTitle: thread.title,
      existingWorktreePath: thread.worktreePath,
      existingWorktreeBranch: thread.worktreeBranch
    });
    const updatedThread = db.updateThread(thread.id, {
      mode: "edit",
      worktreePath: wt.worktreePath,
      worktreeBranch: wt.worktreeBranch
    });
    return c.json({
      workspaceId: workspace.id,
      thread: updatedThread,
      ...wt
    });
  });

  app.post("/api/git/discard", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      threadId?: string;
      paths?: string[];
      all?: boolean;
      includeUntracked?: boolean;
    }>(c);
    const { workspace, thread, targetDir } = await resolveRepoGitDir({
      workspaceId: body.workspaceId,
      threadId: body.threadId
    });
    const status = await discardGitChanges(targetDir, {
      paths: body.paths,
      all: body.all,
      includeUntracked: body.includeUntracked
    });
    return c.json({ workspaceId: workspace.id, threadId: thread?.id ?? null, ...status });
  });

  app.post("/api/git/commit", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      threadId?: string;
      message?: string;
      paths?: string[];
      all?: boolean;
    }>(c);
    if (!body.message?.trim()) {
      throw new HttpError(400, "message is required");
    }
    const { workspace, thread, targetDir } = await resolveRepoGitDir({
      workspaceId: body.workspaceId,
      threadId: body.threadId
    });
    const result = await commitGitChanges(targetDir, {
      message: body.message,
      paths: body.paths,
      all: body.all,
      personalGitName: deps.personalGitName,
      personalGitEmail: deps.personalGitEmail
    });
    return c.json({ workspaceId: workspace.id, threadId: thread?.id ?? null, ...result });
  });

  app.post("/api/git/merge", async (c) => {
    const body = await readJsonBody<{
      workspaceId?: string;
      threadId?: string;
      message?: string;
      cleanupWorktree?: boolean;
    }>(c);
    if (!body.threadId) {
      throw new HttpError(400, "threadId is required");
    }
    const thread = db.getThread(body.threadId);
    if (!thread) {
      throw new HttpError(404, `Unknown thread: ${body.threadId}`);
    }
    const { workspace } = resolveWorkspaceContext(body.workspaceId ?? thread.workspaceId);
    if (workspace.kind !== "repo") {
      throw new HttpError(400, "Merge is only valid for repository workspaces");
    }
    if (!thread.worktreePath || !thread.worktreeBranch) {
      throw new HttpError(400, "Thread does not have an active isolated worktree to merge");
    }
    const mergeResult = await mergeThreadWorktreeToMain({
      repoPath: workspace.path,
      worktreePath: thread.worktreePath,
      worktreeBranch: thread.worktreeBranch,
      message: body.message,
      cleanupWorktree: body.cleanupWorktree,
      personalGitName: deps.personalGitName,
      personalGitEmail: deps.personalGitEmail
    });
    if (mergeResult.cleanedUp) {
      db.updateThread(thread.id, { worktreePath: null, worktreeBranch: null });
    }
    return c.json({
      workspaceId: workspace.id,
      threadId: thread.id,
      ...mergeResult
    });
  });

  app.get("/api/brain/sync", async (c) => {
    const status = await getBrainSyncStatus(workspaces.brainDir, { expectedGithubUser });
    return c.json({ status });
  });

  app.post("/api/brain/sync", async (c) => {
    const body = await readJsonBody<{
      action?: string;
      commitMessage?: string;
      confirmPush?: boolean;
    }>(c);
    const action = body.action || "sync";
    if (action !== "status" && action !== "pull" && action !== "push" && action !== "sync") {
      throw new HttpError(400, "action must be 'status', 'pull', 'push', or 'sync'");
    }
    const result = await syncGlobalBrain(workspaces.brainDir, {
      action,
      commitMessage: body.commitMessage,
      confirmPush: Boolean(body.confirmPush),
      expectedGithubUser,
      personalGitName: deps.personalGitName,
      personalGitEmail: deps.personalGitEmail
    });
    return c.json(result);
  });

  app.get("/api/tools", async (c) => {
    const refresh = c.req.query("refresh") === "1" || c.req.query("refresh") === "true";
    const tools = await toolsMonitor.getStatus(refresh);
    return c.json({ tools });
  });

  app.get("/api/telemetry", async (c) => {
    const workspaceId = c.req.query("workspaceId") || undefined;
    const refreshTools = c.req.query("refresh") === "1";
    const { workspace, store } = resolveWorkspaceContext(workspaceId);
    const [agentSummaries, usageSummary, bundleMeta, personas, tools] = await Promise.all([
      listAgentSummaries(),
      Promise.resolve(db.getUsageSummary(workspace.id)),
      store.buildContextBundleWithMeta(),
      store.listPersonas(),
      toolsMonitor.getStatus(refreshTools)
    ]);

    const usageByAgent = new Map(usageSummary.map((u) => [u.agent, u]));
    const pendingGrokCount = db.countPendingGrokRequests(workspace.id);

    const agents = agentSummaries.map((agent) => {
      const usage = usageByAgent.get(agent.id);
      const pendingCount = agent.id === "grok" ? pendingGrokCount : 0;
      const statusLabel = computeHonestStatusLabel({
        available: agent.available,
        pendingCount,
        lastStatus: usage?.lastStatus,
        lastCooldownUntil: usage?.lastCooldownUntil
      });
      return {
        ...agent,
        turns: usage?.turns ?? 0,
        rateLimitedCount: usage?.rateLimitedCount ?? 0,
        errorCount: usage?.errorCount ?? 0,
        totalContextChars: usage?.totalContextChars ?? 0,
        totalOutputChars: usage?.totalOutputChars ?? 0,
        lastStatus: usage?.lastStatus ?? "ok",
        lastSignalCode: usage?.lastSignalCode ?? "ok",
        lastCooldownUntil: usage?.lastCooldownUntil ?? null,
        lastHint: usage?.lastHint ?? null,
        suggestedHandoffTo: usage?.suggestedHandoffTo ?? null,
        lastUsedAt: usage?.lastUsedAt ?? null,
        pendingCount,
        statusLabel
      };
    });

    return c.json({
      workspaceId: workspace.id,
      agents,
      contextBudget: {
        usedChars: bundleMeta.usedChars,
        maxChars: bundleMeta.maxChars,
        truncated: bundleMeta.truncated,
        sources: bundleMeta.sources
      },
      grok: {
        pendingCount: pendingGrokCount,
        personas: personas.map((p) => ({
          id: p.id,
          handle: p.handle,
          name: p.name,
          role: p.role
        }))
      },
      tools
    });
  });

  app.all("/api/*", (c) => {
    return c.json({ error: `Unknown API route: ${c.req.method} ${c.req.path}` }, 404);
  });

  app.get("*", async (c) => {
    if (deps.webDistDir) {
      const staticRes = await readStaticFile(c.req.path, deps.webDistDir);
      if (staticRes) return staticRes;
    }
    return c.json({ error: "Not found" }, 404);
  });

  app.onError((err, c) => {
    if (err instanceof HttpError || err instanceof CaptureHttpError || err instanceof GitError) {
      return c.json(
        { error: err.message },
        err.status as 400 | 401 | 403 | 404 | 409 | 413 | 500 | 502 | 503
      );
    }
    if (err instanceof WorkspaceSecurityError) {
      return c.json({ error: err.message }, 403);
    }
    const message = err instanceof Error ? err.message : "Internal server error";
    return c.json({ error: message }, 500);
  });

  const server = createAdaptorServer({ fetch: app.fetch });

  return { app, server, db, workspaces, orchestrator, adapterMap, runs };
}
