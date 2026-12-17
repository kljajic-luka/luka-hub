import {
  base64EncodedBytes,
  CODEX_IMAGE_PROFILE,
  type PreparedAttachmentImage
} from "../attachments.js";
import type {
  AgentAdapter,
  AgentCapability,
  AgentEvent,
  AgentId,
  AgentRequest,
  AgentResponse,
  HandoffPayload,
  ModelSelection,
  QuotaWindow
} from "../types.js";
import {
  hubContextUsage,
  hubItemEvents,
  hubPlanTodos,
  type HubFileChange,
  type HubItem,
  type HubThread,
  type HubTurnError
} from "../threadModel.js";
import { applyAgentGuards, editModeIdentityError } from "./agentGuards.js";
import { CodexAppServer, CodexRpcError } from "./codexAppServer.js";
import {
  CODEX_AHEAD_MAX_CHILDREN,
  CODEX_AHEAD_MAX_WAIT_MS,
  CodexWaitingChildren,
  codexAccountKey,
  codexChildKey,
  type CodexAheadDropReason
} from "./codexAhead.js";
import {
  collectStreamEvents,
  defaultCheckBinary,
  defaultSpawn,
  formatHandoffPrompt,
  formatPromptWithContext,
  refusedStream,
  type BinaryChecker,
  type SpawnLike
} from "./spawnUtils.js";
import { CodexRequestReader, hashPrefixPart, type PromptPrefix } from "./requestUsage.js";
import { classifyUsageSignal, formatCooldownLabel, scrubPersonalEnv } from "./usageParser.js";

/**
 * Codex through `codex app-server` (ADR 0051 A01, ADR 0052 T01).
 *
 * Luka's own ChatGPT sign-in (`codex login`) and the unmodified `codex` binary. The hub
 * never reads `~/.codex/auth.json` and never passes an OpenAI API key: a turn refuses to
 * run when the app-server reports an API-key account. Open source only: OpenAI's terms
 * bar a paid or hosted product from signing users in this way.
 *
 * One app-server child per turn, so every turn runs with its own guarded env (git
 * identity, push guard). Threads live in Codex's own store, so the next turn resumes by
 * id (`conversationId`). With `startAhead` on, the hub may start a thread's next child
 * before the turn (`codexAhead.ts`); the turn takes it over only when it would have built
 * the same child, and still runs its own sign-in check in it.
 */

/** Luka's picks (2026-12-12): the default model and effort for hub threads. */
export const CODEX_DEFAULT_MODEL = "gpt-6.2-sol";
export const CODEX_DEFAULT_EFFORT = "medium";

export interface CodexTurnImageItem {
  type: "image";
  url: string;
}

export type CodexTurnInputItem =
  | { type: "text"; text: string; text_elements: unknown[] }
  | CodexTurnImageItem;

/**
 * Turns prepared pictures into Codex app-server `UserInput` image data-URL items.
 * Leaves zero temporary files on disk, matches Claude's in-memory base64 transport, and
 * validates Codex's count, media-type, byte, dimension, and turn-total caps fail-closed.
 */
export function codexImageItems(
  images: readonly PreparedAttachmentImage[] | undefined
): CodexTurnImageItem[] {
  if (!images || images.length === 0) return [];
  const profile = CODEX_IMAGE_PROFILE;
  if (images.length > profile.maxPerRequest) {
    throw new Error(
      `${profile.displayName} allows at most ${profile.maxPerRequest} pictures per turn (${images.length} attached).`
    );
  }
  const items: CodexTurnImageItem[] = [];
  let totalBase64Bytes = 0;
  for (let i = 0; i < images.length; i += 1) {
    const img = images[i]!;
    if (img.mimeType !== "image/png" && img.mimeType !== "image/jpeg") {
      throw new Error(`Picture ${i + 1} has unsupported media type "${String(img.mimeType)}".`);
    }
    if (img.bytes.byteLength <= 0) {
      throw new Error(`Picture ${i + 1} is empty.`);
    }
    if (img.bytes.byteLength > profile.maxRawBytes) {
      throw new Error(`Picture ${i + 1} exceeds ${profile.displayName}'s ${profile.maxRawBytesLabel} raw limit.`);
    }
    if (
      img.width <= 0 ||
      img.height <= 0 ||
      img.width > profile.maxEdgePx ||
      img.height > profile.maxEdgePx
    ) {
      throw new Error(
        `Picture ${i + 1} exceeds ${profile.displayName}'s ${profile.maxEdgePx}px edge limit (${img.width}x${img.height}).`
      );
    }
    totalBase64Bytes += base64EncodedBytes(img.bytes.byteLength);
    if (totalBase64Bytes > profile.totalMaxBase64Bytes) {
      throw new Error(`Pictures exceed ${profile.displayName}'s ${profile.totalMaxBase64Label} turn limit.`);
    }
    const data = Buffer.from(img.bytes.buffer, img.bytes.byteOffset, img.bytes.byteLength).toString("base64");
    items.push({
      type: "image",
      url: `data:${img.mimeType};base64,${data}`
    });
  }
  return items;
}

/** Text first, then pictures in exact tile order, for Codex `turn/start`. */
export function codexTurnInputItems(
  promptText: string,
  images?: readonly PreparedAttachmentImage[]
): CodexTurnInputItem[] {
  return [{ type: "text", text: promptText, text_elements: [] }, ...codexImageItems(images)];
}

/** One reading of Codex's own limits, from `account/rateLimits/*`. */
export interface CodexRateLimitSnapshot {
  observedAt: string;
  windows: QuotaWindow[];
  limitId?: string;
  planType?: string;
  /** Codex's verdict: false while the account may not run ordinary turns. */
  allowed?: boolean;
}

interface RateLimitWindowWire {
  usedPercent?: number;
  windowDurationMins?: number | null;
  resetsAt?: number | null;
}

/** Maps a `RateLimitSnapshot` (primary = 5 h, secondary = week) onto the hub's quota windows. */
export function parseCodexRateLimits(raw: unknown, observedAt = new Date().toISOString()): CodexRateLimitSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const snap = raw as { limitId?: string; primary?: RateLimitWindowWire | null; secondary?: RateLimitWindowWire | null; planType?: string | null };
  const windows: QuotaWindow[] = [];
  for (const w of [snap.primary, snap.secondary]) {
    if (!w || typeof w.usedPercent !== "number" || !Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100) continue;
    const mins = w.windowDurationMins ?? 0;
    if (mins !== 300 && mins !== 10080) continue;
    const epoch = w.resetsAt;
    const validReset = typeof epoch === "number" && Number.isSafeInteger(epoch) && epoch > 0 && epoch <= 8.64e12;
    windows.push({
      window: mins === 300 ? "5h" : "week",
      usedFraction: w.usedPercent / 100,
      resetsAt: validReset ? new Date(epoch * 1000).toISOString() : null,
      ...(w.usedPercent >= 100 ? { status: "rejected" } : {})
    });
  }
  if (windows.length === 0) return null;
  return { observedAt, windows, ...(snap.limitId ? { limitId: snap.limitId } : {}), ...(snap.planType ? { planType: snap.planType } : {}) };
}

/** Child env for `codex`: no API keys of any kind, so only Luka's ChatGPT sign-in can be used. */
export function buildCodexChildEnv(baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return scrubPersonalEnv(baseEnv, [/^OPENAI_/i, /^CODEX_API_KEY$/i, /^AZURE_OPENAI/i, /API_KEY$/i, /^ANTHROPIC_/i]);
}

export interface CodexConfig {
  bin?: string;
  cwd?: string;
  spawnFn?: SpawnLike;
  checkBinary?: BinaryChecker;
  baseEnv?: NodeJS.ProcessEnv;
  getSelection?: () => ModelSelection;
  /** Every rate-limit reading the app-server pushes during a turn (usage bars, ADR 0008). */
  onRateLimit?: (snapshot: CodexRateLimitSnapshot) => void;
  /** ADR 0039: commit, push `<type>/<slug>` and open PRs from Edit turns. */
  allowPrWorkflow?: boolean;
  personalGhConfigDir?: string;
  gitGuardHooksDir?: string;
  ghShimDir?: string;
  requestTimeoutMs?: number;
  /** How long Stop waits for Codex to confirm the interrupt before the child is killed. */
  interruptGraceMs?: number;
  /**
   * Starts a thread's next child ahead of time (ADR 0057, slice b2). Off unless set: only
   * the live hub's entry point turns it on.
   */
  startAhead?: boolean | { maxWaitMs?: number; maxChildren?: number };
  /** Why a waiting child was killed, for the hub's log. */
  onAheadDrop?: (threadId: string, reason: CodexAheadDropReason) => void;
}

/** What a turn's child depends on, known before the turn. */
export type CodexTurnInputs = Pick<AgentRequest, "threadId" | "cwd" | "executionMode" | "gitIdentity">;

type QueueItem = { event: AgentEvent } | { end: true };

export class CodexAdapter implements AgentAdapter {
  readonly id = "codex";
  readonly displayName = "Codex";
  readonly capabilities: readonly AgentCapability[] = ["code", "chat", "edits-files", "refactor", "test", "summarize"];
  readonly stub = false;
  readonly mode = "app-server";

  private readonly bin: string;
  private readonly spawnFn: SpawnLike;
  private readonly checkBinary: BinaryChecker;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly ahead?: CodexWaitingChildren;

  constructor(private readonly config: CodexConfig = {}) {
    this.bin = config.bin?.trim() || "codex";
    this.spawnFn = config.spawnFn ?? defaultSpawn;
    this.checkBinary = config.checkBinary ?? defaultCheckBinary;
    this.baseEnv = config.baseEnv ?? process.env;
    if (config.startAhead) {
      const limits = typeof config.startAhead === "object" ? config.startAhead : {};
      this.ahead = new CodexWaitingChildren({
        maxWaitMs: limits.maxWaitMs ?? CODEX_AHEAD_MAX_WAIT_MS,
        maxChildren: limits.maxChildren ?? CODEX_AHEAD_MAX_CHILDREN,
        onDrop: config.onAheadDrop
      });
    }
  }

  /**
   * Starts the next turn's child for this thread now: spawn, `initialize` and the sign-in
   * check, then it waits (at most 5 minutes) and sends nothing. False when it is off or the
   * turn could not run anyway (an Edit turn without a git identity).
   */
  startAhead(inputs: CodexTurnInputs): boolean {
    if (!this.ahead || !inputs.threadId || editModeIdentityError(inputs.executionMode, inputs.gitIdentity)) return false;
    const cwd = inputs.cwd ?? this.config.cwd;
    const env = this.turnEnv(inputs);
    this.ahead.start(inputs.threadId, codexChildKey(this.bin, cwd, env), () => this.turnServer(cwd, env), async (server) => {
      await server.start();
      return this.checkSignIn(server);
    });
    return true;
  }

  /** Whether a child waits for this thread's next turn. */
  hasAhead(threadId: string): boolean {
    return this.ahead?.has(threadId) ?? false;
  }

  /**
   * The sign-in a fresh `account/read` just reported (the usage page's reads), as
   * `codexAccountKey` hashes it. A waiting child that checked another sign-in is killed.
   */
  noteAccountKey(key: string | null): void {
    this.ahead?.noteAccount(key);
  }

  /** Kills every waiting child; the hub calls this when it stops. */
  stopAhead(): void {
    this.ahead?.stop();
  }

  /** The guarded child env of one turn (ADR 0039 guards on top of the key scrub). */
  private turnEnv(inputs: CodexTurnInputs): NodeJS.ProcessEnv {
    return applyAgentGuards(buildCodexChildEnv(this.baseEnv), {
      gitIdentity: inputs.gitIdentity,
      allowPrWorkflow: this.config.allowPrWorkflow,
      personalGhConfigDir: this.config.personalGhConfigDir,
      gitGuardHooksDir: this.config.gitGuardHooksDir,
      ghShimDir: this.config.ghShimDir
    });
  }

  private turnServer(cwd: string | undefined, env: NodeJS.ProcessEnv): CodexAppServer {
    return new CodexAppServer({
      bin: this.bin,
      cwd,
      env,
      spawnFn: this.spawnFn,
      requestTimeoutMs: this.config.requestTimeoutMs ?? 60_000
    });
  }

  /**
   * The sign-in check every turn runs: Luka's own ChatGPT sign-in, never an API key.
   * Resolves to the sign-in's key; throws a refusal otherwise.
   */
  private async checkSignIn(server: CodexAppServer): Promise<string> {
    const res = (await server.request("account/read", {})) as { account?: { type?: string } | null } | undefined;
    const type = res?.account?.type;
    if (!type) {
      throw new SetupRefusal("Codex is not signed in. Run `codex login` once with your personal ChatGPT account.", "auth_error");
    }
    if (type !== "chatgpt") {
      throw new SetupRefusal(
        `Codex is signed in with ${type === "apiKey" ? "an API key" : type}. The hub only runs Codex on your personal ChatGPT sign-in: run \`codex logout\`, then \`codex login\`.`,
        "auth_error"
      );
    }
    return codexAccountKey(res.account) ?? type;
  }

  async available(): Promise<boolean> {
    return this.checkBinary(this.bin);
  }

  async diagnose(): Promise<string | undefined> {
    if (!(await this.available())) return `Codex CLI not found (${this.bin}). Install it, then run \`codex login\` with your ChatGPT account.`;
    return undefined;
  }

  /** A short-lived app-server for reads that need no turn (limits, models, account). */
  async withServer<T>(fn: (server: CodexAppServer) => Promise<T>, cwd?: string): Promise<T> {
    const server = new CodexAppServer({
      bin: this.bin,
      cwd: cwd ?? this.config.cwd,
      env: buildCodexChildEnv(this.baseEnv),
      spawnFn: this.spawnFn,
      requestTimeoutMs: this.config.requestTimeoutMs ?? 30_000
    });
    try {
      await server.start();
      return await fn(server);
    } finally {
      server.close();
    }
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    return collectStreamEvents(this.id, this.stream(req), req.onToolEvent);
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return this.send({
      prompt: formatHandoffPrompt(from, payload),
      context: payload.context,
      conversationId: payload.conversationId,
      cwd: payload.cwd,
      executionMode: payload.executionMode,
      gitIdentity: payload.gitIdentity
    });
  }

  stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    const refusal = editModeIdentityError(req.executionMode, req.gitIdentity);
    if (refusal) return refusedStream(this.id, refusal);
    if (req.images?.length) {
      try {
        codexImageItems(req.images);
      } catch (err) {
        return refusedStream(this.id, err instanceof Error ? err.message : String(err));
      }
    }
    return this.runTurn(req);
  }

  private async *runTurn(req: AgentRequest): AsyncIterable<AgentEvent> {
    const agent = this.id;
    const selection = this.config.getSelection?.() ?? {};
    const model = req.model?.trim() || selection.model || CODEX_DEFAULT_MODEL;
    const effort = req.effort === null ? undefined : (req.effort ?? selection.effort ?? CODEX_DEFAULT_EFFORT);
    const readOnly = req.executionMode !== "edit" || Boolean(req.personaTools) || Boolean(req.sideQuestion);
    // Personas and /btw keep no saved session (ADR 0041).
    const ephemeral = Boolean(req.personaTools) || Boolean(req.sideQuestion);
    const cwd = req.cwd ?? this.config.cwd;

    const env = this.turnEnv(req);
    // A child started ahead for this thread, if it was built from exactly these inputs.
    const ahead =
      this.ahead && req.threadId && !ephemeral ? await this.ahead.take(req.threadId, codexChildKey(this.bin, cwd, env)) : undefined;
    const server = ahead ?? this.turnServer(cwd, env);

    const queue: QueueItem[] = [];
    let wake: (() => void) | undefined;
    const push = (item: QueueItem) => {
      queue.push(item);
      wake?.();
    };
    const emit = (event: AgentEvent) => push({ event });

    const turnState = new CodexTurnState(agent, (snapshot) => this.config.onRateLimit?.(snapshot));
    let threadId: string | undefined;
    let turnId: string | undefined;
    let finished = false;
    const finish = (event?: AgentEvent) => {
      if (finished) return;
      finished = true;
      if (event) emit(event);
      push({ end: true });
    };

    server.onServerRequest((method) => {
      // approvalPolicy is "never", so these should not come; decline rather than hang.
      if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
        return { decision: "decline" };
      }
      if (method === "execCommandApproval" || method === "applyPatchApproval") return { decision: "denied" };
      return undefined;
    });
    server.onNotification((method, params) => {
      if (finished) return;
      const p = (params ?? {}) as Record<string, unknown>;
      if (threadId && typeof p.threadId === "string" && p.threadId !== threadId) return;
      if (turnId && typeof p.turnId === "string" && p.turnId !== turnId) return;
      for (const event of turnState.handle(method, p, threadId)) emit(event);
      if (method === "turn/completed") {
        const turn = p.turn as { id?: string } | undefined;
        if (!turnId || turn?.id === turnId) finish();
      }
    });
    server.onExit((err) => {
      if (!finished) finish(errorEvent(agent, err.message, threadId, server.stderr));
    });

    let aborted = false;
    const onAbort = () => {
      aborted = true;
      if (threadId && turnId && !server.exited) {
        void server.request("turn/interrupt", { threadId, turnId }).catch(() => undefined);
        const grace = setTimeout(() => {
          finish(abortedEvent(agent, threadId));
          server.close();
        }, this.config.interruptGraceMs ?? 5000);
        grace.unref?.();
      } else {
        finish(abortedEvent(agent, threadId));
        server.close();
      }
    };

    const setup = (async () => {
      if (!ahead) await server.start();
      // Every turn runs its own sign-in check, in a child started ahead too.
      const account = await this.checkSignIn(server);
      // A new child read the sign-in from disk just now: one started ahead on another goes.
      if (!ahead) this.ahead?.noteAccount(account);

      const threadParams = {
        cwd: cwd ?? null,
        model,
        sandbox: readOnly ? "read-only" : "danger-full-access",
        approvalPolicy: "never",
        serviceName: "luka_hub"
      };
      let context = req.context;
      let resumedFresh = false;
      let thread: HubThread | undefined;
      if (req.conversationId && !ephemeral) {
        try {
          const res = (await server.request("thread/resume", {
            threadId: req.conversationId,
            ...threadParams,
            excludeTurns: true
          })) as Record<string, unknown>;
          thread = toHubThread(res, agent);
        } catch (err) {
          if (!req.resumeFallbackContext) throw err;
          context = req.resumeFallbackContext;
          resumedFresh = true;
        }
      }
      if (!thread) {
        const res = (await server.request("thread/start", { ...threadParams, ephemeral })) as Record<string, unknown>;
        thread = toHubThread(res, agent);
      }
      threadId = thread.id;
      turnState.threadModel = thread.model ?? model;
      emit({
        type: "start",
        agent,
        conversationId: threadId,
        model: thread.model ?? model,
        raw: { thread, ...(ahead ? { startedAhead: true } : {}) },
        promptPrefix: codexPromptPrefix({ cli: server.cliVersion, readOnly, cwd }),
        ...(resumedFresh ? { resumedFresh } : {})
      });

      const turn = (await server.request("turn/start", {
        threadId,
        input: codexTurnInputItems(formatPromptWithContext(req.prompt, context), req.images),
        cwd: cwd ?? null,
        model,
        ...(effort ? { effort } : {}),
        summary: "auto",
        approvalPolicy: "never",
        sandboxPolicy: readOnly ? { type: "readOnly", networkAccess: false } : { type: "dangerFullAccess" }
      })) as { turn?: { id?: string } };
      turnId = turn?.turn?.id;
    })();

    req.signal?.addEventListener("abort", onAbort, { once: true });
    if (req.signal?.aborted) onAbort();

    setup.catch((err: unknown) => {
      if (aborted) return;
      const message = err instanceof Error ? err.message : String(err);
      const code = err instanceof SetupRefusal ? err.code : undefined;
      finish(
        code
          ? { type: "error", agent, error: message, usage: { status: "error", code, label: "Sign in", hint: message } }
          : errorEvent(agent, err instanceof CodexRpcError ? `Codex ${message}` : message, threadId, server.stderr)
      );
      server.close();
    });

    try {
      while (true) {
        const next = queue.shift();
        if (!next) {
          await new Promise<void>((resolve) => (wake = resolve));
          wake = undefined;
          continue;
        }
        if ("end" in next) break;
        yield next.event;
      }
      if (!aborted) {
        if (turnState.wantsRateLimits() && !server.exited) {
          // The failed turn's own update may carry no window; one free read gives the reset time.
          const res = (await server.request("account/rateLimits/read").catch(() => undefined)) as { rateLimits?: unknown } | undefined;
          if (res?.rateLimits) turnState.handle("account/rateLimits/updated", { rateLimits: res.rateLimits }, threadId);
        }
        const final = turnState.finalEvent(threadId);
        if (final) yield final;
      }
    } finally {
      req.signal?.removeEventListener("abort", onAbort);
      server.close();
    }
  }
}

class SetupRefusal extends Error {
  constructor(
    message: string,
    readonly code: "auth_error"
  ) {
    super(message);
  }
}

function toHubThread(res: Record<string, unknown>, engine: string): HubThread {
  const thread = (res.thread ?? {}) as Record<string, unknown>;
  const id = typeof thread.id === "string" ? thread.id : "";
  if (!id) throw new Error("Codex did not return a thread id");
  return {
    id,
    engine,
    ...(typeof res.cwd === "string" ? { cwd: res.cwd } : {}),
    ...(typeof res.model === "string" ? { model: res.model } : typeof thread.model === "string" ? { model: thread.model } : {}),
    ...(typeof res.reasoningEffort === "string" ? { effort: res.reasoningEffort } : {}),
    ...(Array.isArray(res.instructionSources) ? { instructionSources: res.instructionSources.map(String) } : {})
  };
}

function abortedEvent(agent: string, conversationId?: string): AgentEvent {
  return {
    type: "error",
    agent,
    error: "Stopped",
    ...(conversationId ? { conversationId } : {}),
    usage: { status: "error", code: "aborted", label: "Stopped" }
  };
}

function errorEvent(agent: string, message: string, conversationId?: string, stderr?: string, code?: string): AgentEvent {
  const usage = classifyUsageSignal({ agentId: agent, error: `${message}${code ? ` (${code})` : ""}`, stderr });
  return { type: "error", agent, error: message, ...(conversationId ? { conversationId } : {}), usage };
}

/** Output closer together than this is one burst. */
const OUTPUT_BURST_MS = 1500;

/**
 * Folds one turn's notifications into hub items and `AgentEvent`s. Kept apart from the
 * transport so replay tests feed it recorded streams directly.
 */
export class CodexTurnState {
  threadModel?: string;
  private readonly items = new Map<string, HubItem>();
  private readonly messageOrder: string[] = [];
  private readonly messageText = new Map<string, string>();
  private readonly answerIds = new Set<string>();
  private readonly streamed = new Set<string>();
  private streamedAny = false;
  private turnError?: HubTurnError;
  private turnStatus?: string;
  private lastRateLimits?: CodexRateLimitSnapshot;
  private contextUsage?: AgentEvent["contextUsage"];
  private warnings: string[] = [];
  private readonly requests = new CodexRequestReader();
  private readonly outputAt = new Map<string, number>();

  constructor(
    private readonly agent: string,
    private readonly onRateLimit?: (snapshot: CodexRateLimitSnapshot) => void,
    private readonly now: () => number = Date.now
  ) {}

  handle(method: string, p: Record<string, unknown>, threadId?: string): AgentEvent[] {
    const agent = this.agent;
    const base = { agent, ...(threadId ? { conversationId: threadId } : {}) };
    switch (method) {
      case "turn/started":
        this.requests.turnStarted((p.turn as { id?: string } | undefined)?.id);
        return [];
      case "item/started":
      case "item/completed": {
        const item = toHubItem(p.item);
        if (!item) return [];
        const phase = method === "item/started" ? "started" : "completed";
        this.items.set(item.id, item);
        if (item.kind === "agentMessage") {
          if (phase === "started") {
            this.messageOrder.push(item.id);
            // Steps stream into one text; keep them apart like Claude's message blocks.
            if (this.streamedAny) return [{ type: "delta", ...base, text: "\n\n" }];
            return [];
          }
          if (item.text !== undefined) this.messageText.set(item.id, item.text);
          if (item.phase === "answer") this.answerIds.add(item.id);
          if (!this.messageOrder.includes(item.id)) this.messageOrder.push(item.id);
          // A message that arrived with no deltas still has to show up.
          if (!this.streamed.has(item.id) && item.text) {
            this.streamedAny = true;
            return [{ type: "delta", ...base, text: item.text }];
          }
          return [];
        }
        if (phase === "completed" && item.kind !== "userMessage" && item.kind !== "reasoning") this.requests.toolCompleted();
        return hubItemEvents(item, phase, agent, threadId);
      }
      case "item/agentMessage/delta": {
        const delta = typeof p.delta === "string" ? p.delta : "";
        const itemId = typeof p.itemId === "string" ? p.itemId : "";
        if (!delta) return [];
        this.streamed.add(itemId);
        this.messageText.set(itemId, (this.messageText.get(itemId) ?? "") + delta);
        this.streamedAny = true;
        return [{ type: "delta", ...base, text: delta }];
      }
      case "item/commandExecution/outputDelta": {
        // Only that something was printed, and at most once per burst window.
        const itemId = typeof p.itemId === "string" ? p.itemId : "";
        const at = this.now();
        if (!itemId || !p.delta || at - (this.outputAt.get(itemId) ?? Number.NEGATIVE_INFINITY) < OUTPUT_BURST_MS) return [];
        this.outputAt.set(itemId, at);
        return [{ type: "tool_output", ...base, toolId: itemId }];
      }
      case "item/reasoning/summaryTextDelta": {
        const delta = typeof p.delta === "string" ? p.delta : "";
        return delta ? [{ type: "thinking", ...base, text: delta }] : [];
      }
      case "turn/plan/updated": {
        const plan = Array.isArray(p.plan) ? (p.plan as Array<{ step: string; status: string }>) : [];
        const todos = hubPlanTodos(plan);
        return todos.length ? [{ type: "todos", ...base, todos }] : [];
      }
      case "thread/tokenUsage/updated": {
        const usage = p.tokenUsage as
          | { last?: { inputTokens?: number; cachedInputTokens?: number; outputTokens?: number }; modelContextWindow?: number | null }
          | undefined;
        if (!usage?.last || typeof usage.last.inputTokens !== "number") return [];
        this.contextUsage = hubContextUsage(agent, {
          inputTokens: usage.last.inputTokens,
          cachedInputTokens: usage.last.cachedInputTokens,
          outputTokens: usage.last.outputTokens,
          contextWindow: usage.modelContextWindow,
          model: this.threadModel
        });
        const request = this.requests.tokenCount(p.turnId, p.tokenUsage, this.threadModel);
        return [{ type: "delta", ...base, text: "", contextUsage: this.contextUsage, ...(request ? { request } : {}) }];
      }
      case "account/rateLimits/updated": {
        const snapshot = parseCodexRateLimits(p.rateLimits);
        if (snapshot) {
          this.lastRateLimits = snapshot;
          this.onRateLimit?.(snapshot);
        }
        return [];
      }
      case "thread/compacted":
        return [{ type: "start", ...base, sessionCompacted: true }];
      case "error": {
        const error = p.error as { message?: string; codexErrorInfo?: unknown } | undefined;
        if (p.willRetry === true) {
          if (error?.message) this.warnings.push(error.message);
          return [];
        }
        if (error?.message) this.turnError = { message: error.message, ...errorCode(error.codexErrorInfo) };
        return [];
      }
      case "turn/completed": {
        const turn = p.turn as { status?: string; error?: { message?: string; codexErrorInfo?: unknown } | null } | undefined;
        this.turnStatus = turn?.status;
        if (turn?.error?.message) this.turnError = { message: turn.error.message, ...errorCode(turn.error.codexErrorInfo) };
        return [];
      }
      default:
        return [];
    }
  }

  /** A usage-limit failure with no reset time known yet. */
  wantsRateLimits(): boolean {
    return this.turnError?.code === "usageLimitExceeded" && !this.lastRateLimits;
  }

  /** The `done` (or `error`) that closes the turn. */
  finalEvent(threadId?: string): AgentEvent | undefined {
    const base = { agent: this.agent, ...(threadId ? { conversationId: threadId } : {}) };
    const model = this.threadModel;
    if (this.turnStatus === "completed") {
      return {
        type: "done",
        ...base,
        text: this.answerText(),
        usage: classifyUsageSignal({ agentId: this.agent }),
        ...(this.contextUsage ? { contextUsage: this.contextUsage } : {}),
        ...(this.contextUsage?.contextWindow ? { contextWindow: this.contextUsage.contextWindow } : {}),
        ...(model ? { model } : {})
      };
    }
    if (this.turnStatus === "interrupted") return abortedEvent(this.agent, threadId);
    if (this.turnStatus === "failed" || this.turnError) {
      const message = this.turnError?.message ?? "Codex turn failed";
      const event = errorEvent(this.agent, message, threadId, undefined, this.turnError?.code);
      const reset = this.lastRateLimits?.windows.find((w) => w.usedFraction >= 1 && w.resetsAt)?.resetsAt;
      if (this.turnError?.code === "usageLimitExceeded" && event.usage) {
        event.usage = {
          ...event.usage,
          status: "rate_limited",
          code: "quota_exceeded",
          ...(reset ? { cooldownUntil: reset, label: formatCooldownLabel(reset) } : {})
        };
      }
      return event;
    }
    return undefined;
  }

  private answerText(): string {
    const ids = this.answerIds.size > 0 ? this.messageOrder.filter((id) => this.answerIds.has(id)) : this.messageOrder.slice(-1);
    return ids
      .map((id) => this.messageText.get(id) ?? "")
      .filter((t) => t.trim())
      .join("\n\n");
  }
}

/** What decides Codex's cached prefix, as far as the hub sets it. */
export function codexPromptPrefix(turn: { cli?: string; readOnly: boolean; cwd?: string }): PromptPrefix {
  return {
    ...(turn.cli ? { cli: turn.cli } : {}),
    mode: turn.readOnly ? "read-only" : "full access",
    ...(turn.cwd ? { folder: hashPrefixPart(turn.cwd) } : {})
  };
}

function errorCode(info: unknown): { code?: string } {
  if (typeof info === "string") return { code: info };
  if (info && typeof info === "object") {
    const key = Object.keys(info)[0];
    if (key) return { code: key };
  }
  return {};
}

/** One Codex `ThreadItem` as a hub item. */
export function toHubItem(raw: unknown): HubItem | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === "string" ? item.id : "";
  if (!id) return undefined;
  const durationMs = typeof item.durationMs === "number" ? item.durationMs : undefined;
  const status = (s: unknown): HubItem["status"] =>
    s === "inProgress" ? "running" : s === "failed" || s === "declined" ? "error" : "done";
  switch (item.type) {
    case "userMessage":
      return { id, kind: "userMessage", status: "done" };
    case "agentMessage":
      return {
        id,
        kind: "agentMessage",
        status: "done",
        ...(typeof item.text === "string" ? { text: item.text } : {}),
        ...(item.phase === "final_answer" ? { phase: "answer" } : item.phase === "commentary" ? { phase: "commentary" } : {})
      };
    case "reasoning": {
      const summary = Array.isArray(item.summary) ? item.summary.filter((s) => typeof s === "string").join("\n\n") : "";
      return { id, kind: "reasoning", status: "done", ...(summary ? { text: summary } : {}) };
    }
    case "commandExecution": {
      const command = typeof item.command === "string" ? item.command : "";
      const exitCode = typeof item.exitCode === "number" ? item.exitCode : undefined;
      return {
        id,
        kind: "command",
        text: "Bash",
        status: exitCode !== undefined && exitCode !== 0 ? "error" : status(item.status),
        command,
        detail: command,
        ...(typeof item.aggregatedOutput === "string" ? { output: item.aggregatedOutput } : {}),
        ...(exitCode !== undefined ? { exitCode } : {}),
        ...(durationMs !== undefined ? { durationMs } : {})
      };
    }
    case "fileChange": {
      const changes = Array.isArray(item.changes) ? (item.changes as Array<Record<string, unknown>>) : [];
      const files: HubFileChange[] = changes
        .filter((c) => typeof c.path === "string")
        .map((c) => {
          const kind = (c.kind as { type?: string } | undefined)?.type;
          return {
            path: c.path as string,
            kind: kind === "add" ? "add" : kind === "delete" ? "delete" : "update",
            ...(typeof c.diff === "string" ? { diff: c.diff } : {})
          };
        });
      return {
        id,
        kind: "fileChange",
        text: "Edit",
        status: status(item.status),
        files,
        ...(files[0] ? { path: files[0].path } : {}),
        detail: files.map((f) => f.path).join(", ")
      };
    }
    case "mcpToolCall":
    case "dynamicToolCall": {
      const tool = typeof item.tool === "string" ? item.tool : "tool";
      const server = typeof item.server === "string" ? item.server : typeof item.namespace === "string" ? item.namespace : "";
      const args = item.arguments === undefined ? "" : JSON.stringify(item.arguments);
      return {
        id,
        kind: "toolCall",
        text: server ? `${server}.${tool}` : tool,
        status: status(item.status),
        ...(args && args !== "{}" && args !== "null" ? { detail: args.length > 160 ? `${args.slice(0, 159)}…` : args } : {}),
        ...(durationMs !== undefined ? { durationMs } : {})
      };
    }
    case "webSearch":
      return { id, kind: "webSearch", text: "WebSearch", status: "done", ...(typeof item.query === "string" && item.query ? { detail: item.query } : {}) };
    case "contextCompaction":
      return { id, kind: "compaction", status: "done" };
    default:
      return { id, kind: "other", status: "done" };
  }
}
