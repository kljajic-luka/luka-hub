import type { TidyFrameChoice } from "@luka-ai-hub/core/tidyFrame";
import type {
  AttachmentBlobSummary,
  AttachmentDraftConflictRecord,
  AttachmentDraftConflictResolutionAction,
  AttachmentDraftItem,
  AttachmentDraftRecord,
  AttachmentImageSize,
  AttachmentSafetyReport,
  AttachmentSendItemInput,
  AttachmentSendPreview,
  AttachmentStorageSummary,
  AttachmentUploadRecord,
  QueuedFollowUp,
  QueuedFollowUpOptions
} from "@luka-ai-hub/core/attachments";
import type { TidyOutcomeReport, TidyStreamEvent } from "./utils/promptTidy.ts";
import type { QuotaWallView } from "./utils/quotaWall.ts";
import type {
  AccountAgentId,
  ProjectColor,
  AccountSnapshot,
  AddAgyAccountResult,
  SwitchCapacityResult,
  EffortLevel,
  AuthIdentity,
  BrainSyncResult,
  BrainSyncStatus,
  BtwRequest,
  BtwResponse,
  ContextBudgetMeta,
  ContextPayload,
  DecisionRecord,
  DecisionStatus,
  DiscoveredRepo,
  GitDiffResult,
  ChangesPublication,
  Uncommitted,
  GitStatusResult,
  PersonaEngine,
  PersonaInfo,
  GrokRequestRecord,
  LessonRecord,
  MorningBriefRecord,
  PendingReviewSummary,
  PersonalToolsSnapshot,
  ResearchRunRecord,
  ResearchRunsResponse,
  LessonEvaluation,
  LessonProvenance,
  LessonVersionRecord,
  ReviewItemRecord,
  SessionRetroRecord,
  ReviewItemStatus,
  RunOutputKind,
  RunOutputRecord,
  RunSnapshot,
  RunSnapshotWithState,
  StreamEvent,
  HandoffIntentMode,
  HandoffOptions,
  HandoffSeamPayload,
  TelemetryPayload,
  ThreadBatonState,
  ThreadMessage,
  ThreadMode,
  ThreadRecord,
  ThreadStateView,
  RoleSourceView,
  WorkspaceContextSummary,
  WorkspaceRolePaths,
  WorkspaceWithMeta,
  AutoRunCohortView,
  AutoRunFindingView,
  AutoRunOutcomeView,
  AutoRunJobPick,
  AutoRunState,
  AutoRunView,
  CommandIssue,
  CommandRunRecord,
  OutcomeVerdict,
  HubUpdateState,
  ProjectCompany,
  SayBackCard,
  DigestView,
  SayBackState
} from "./types.ts";

const TOKEN_STORAGE_KEY = "luka_hub_token";

export function getSavedToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setSavedToken(token: string): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...extra
  };
  const token = getSavedToken();
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  return headers;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The JSON the server sent with the error, when it sent any. */
    readonly body?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: buildHeaders(init?.headers as Record<string, string> | undefined)
  });
  let data: (T & { error?: string }) | null = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text) as T & { error?: string };
    } catch {
      if (!res.ok) {
        throw new ApiError(res.status, text || `Request failed (${res.status})`);
      }
      throw new ApiError(res.status, "Invalid JSON response from server");
    }
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data ?? undefined);
  }
  return (data ?? {}) as T;
}

export async function fetchMe(): Promise<AuthIdentity> {
  return (await fetchMeWithPolicy()).identity;
}

export interface HubPolicy {
  /** Every agent turn runs in Edit with full permissions; the Ask/Edit toggle is hidden. */
  alwaysEdit: boolean;
  /** Test-only flag enabling the attachments workflow (default false). */
  attachments: boolean;
}

export async function fetchMeWithPolicy(): Promise<{ identity: AuthIdentity; policy: HubPolicy }> {
  const data = await apiJson<{ identity: AuthIdentity; policy?: Partial<HubPolicy> }>("/api/me");
  return {
    identity: data.identity,
    policy: {
      alwaysEdit: Boolean(data.policy?.alwaysEdit),
      attachments: Boolean(data.policy?.attachments)
    }
  };
}

export async function fetchWorkspaces(discover = true): Promise<{
  workspaces: WorkspaceWithMeta[];
  discovered: DiscoveredRepo[];
}> {
  const query = discover ? "?discover=1" : "";
  const data = await apiJson<{
    workspaces: WorkspaceWithMeta[];
    discovered?: DiscoveredRepo[];
  }>(`/api/workspaces${query}`);
  return {
    workspaces: data.workspaces,
    discovered: data.discovered ?? []
  };
}

export async function registerWorkspace(payload: {
  path: string;
  name?: string;
  defaultAgent?: string;
}): Promise<WorkspaceWithMeta> {
  const data = await apiJson<{ workspace: WorkspaceWithMeta }>("/api/workspaces", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return data.workspace;
}

/** Day one: turns an intention into a repo + workspace + kickoff thread (server seeds STATE.md). */
export async function createProject(payload: {
  intention: string;
  name?: string;
  defaultAgent?: string;
}): Promise<{
  workspace: WorkspaceWithMeta;
  thread: ThreadRecord;
  kickoffPrompt: string;
}> {
  return apiJson("/api/projects", { method: "POST", body: JSON.stringify(payload) });
}

/** Saves a repo workspace's file map; `null` resets it to the preset or hub conventions. */
export async function updateWorkspaceRoles(
  id: string,
  roles: WorkspaceRolePaths | null
): Promise<WorkspaceWithMeta> {
  const data = await apiJson<{ workspace: WorkspaceWithMeta }>(
    `/api/workspaces/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ roles })
    }
  );
  return data.workspace;
}

/** Sets the project's optional sidebar dot (ADR 0048 B1); `null` clears it. */
export async function updateWorkspaceColor(id: string, color: ProjectColor | null): Promise<WorkspaceWithMeta> {
  const data = await apiJson<{ workspace: WorkspaceWithMeta }>(`/api/workspaces/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ color })
  });
  return data.workspace;
}

/** Commands Luka runs from a thread's code blocks (ADR 0054). */
export async function fetchCommandRuns(threadId: string): Promise<CommandRunRecord[]> {
  return (await apiJson<{ runs: CommandRunRecord[] }>(`/api/threads/${encodeURIComponent(threadId)}/commands`)).runs;
}

export async function startCommandRun(
  threadId: string,
  payload: { source: string; command: string; confirmed: boolean }
): Promise<{ run: CommandRunRecord } | { needs: CommandIssue }> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/commands`, { method: "POST", body: JSON.stringify(payload) });
}

/** Answers when there is output after `after`, when the run ended, or after about 20 s. */
export async function fetchCommandOutput(id: string, after: number): Promise<{ run: CommandRunRecord; text: string; next: number }> {
  return apiJson(`/api/commands/${encodeURIComponent(id)}/output?after=${after}`);
}

export async function stopCommandRun(id: string): Promise<void> {
  await apiJson(`/api/commands/${encodeURIComponent(id)}/stop`, { method: "POST" });
}

export async function removeWorkspace(id: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/workspaces/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
}

export async function fetchThreads(workspaceId?: string): Promise<ThreadRecord[]> {
  const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
  const data = await apiJson<{ threads: ThreadRecord[] }>(`/api/threads${query}`);
  return data.threads;
}

export async function createThread(payload: {
  workspaceId: string;
  title?: string;
  /** The server uses these words to make a temporary title. */
  titlePrompt?: string;
  activeAgent?: string;
  mode?: ThreadMode;
  /** "prompt": the title is the placeholder cut from the first prompt (ADR 0038). */
  titleSource?: "prompt";
  personaEngine?: PersonaEngine;
  /** Names the request: asking again with it gives the same thread back (Calm 10b). */
  clientCreateId?: string;
}): Promise<ThreadRecord> {
  return (await apiJson<{ thread: ThreadRecord }>("/api/threads", { method: "POST", body: JSON.stringify(payload) })).thread;
}

export async function fetchThread(id: string): Promise<{
  thread: ThreadRecord;
  messages: ThreadMessage[];
  activeRun?: RunSnapshotWithState | null;
  baton?: ThreadBatonState | null;
}> {
  return apiJson(`/api/threads/${encodeURIComponent(id)}`);
}

export async function fetchThreadState(id: string): Promise<ThreadStateView | null> {
  const data = await apiJson<{ state: ThreadStateView | null }>(
    `/api/threads/${encodeURIComponent(id)}/state`
  );
  return data.state;
}

export async function fetchThreadBaton(id: string): Promise<ThreadBatonState> {
  const data = await apiJson<{ baton: ThreadBatonState }>(
    `/api/threads/${encodeURIComponent(id)}/baton`
  );
  return data.baton;
}

export async function updateThreadBaton(
  id: string,
  patch: { enabled?: boolean; turnBudget?: number; sessionAgent?: "claude" | "antigravity" }
): Promise<ThreadBatonState> {
  const data = await apiJson<{ baton: ThreadBatonState }>(
    `/api/threads/${encodeURIComponent(id)}/baton`,
    {
      method: "PATCH",
      body: JSON.stringify(patch)
    }
  );
  return data.baton;
}

export async function stopThreadBaton(
  id: string
): Promise<{ baton: ThreadBatonState; cancelledRun: boolean }> {
  return apiJson(`/api/threads/${encodeURIComponent(id)}/baton/stop`, {
    method: "POST"
  });
}

export async function pollGrokDrop(): Promise<{
  configured?: boolean;
  polled: boolean;
  ingested: number;
  skipped: number;
  notModified: boolean;
}> {
  return apiJson("/api/agents/grok/poll", { method: "POST" });
}

export async function updateThread(
  id: string,
  patch: {
    title?: string;
    /** The server uses these words to name a thread that is still untitled. */
    titlePrompt?: string;
    activeAgent?: string;
    mode?: ThreadMode;
    titleSource?: "prompt";
    personaEngine?: PersonaEngine | "auto";
    /** ADR 0048 B4. */
    pinned?: boolean;
    archived?: boolean;
    workspaceId?: string;
    /** `had_preference_correction` (ADR 0042 decision 14). */
    preferenceCorrection?: boolean;
    /** The Brainstorm chip (ADR 0042). */
    kind?: "brainstorm" | "execution";
  }
): Promise<ThreadRecord> {
  const data = await apiJson<{ thread: ThreadRecord }>(`/api/threads/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch)
  });
  return data.thread;
}

export async function deleteThread(id: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/threads/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
}

export async function resetThreadSession(id: string, agent?: string): Promise<ThreadRecord> {
  const data = await apiJson<{ thread: ThreadRecord }>(
    `/api/threads/${encodeURIComponent(id)}/reset-session`,
    {
      method: "POST",
      body: JSON.stringify(agent ? { agent } : {})
    }
  );
  return data.thread;
}

/** The out-of-usage card's state for one failed reply (agents plan, slice d). */
export async function fetchQuotaWall(threadId: string, messageId: string): Promise<QuotaWallView> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/quota-wall/${encodeURIComponent(messageId)}`);
}

/** Wait for reset: the hub keeps the request and sends it once, one minute after the limit reopens. */
export async function waitForReset(threadId: string, messageId: string): Promise<QuotaWallView> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/quota-wall/${encodeURIComponent(messageId)}/wait`, { method: "POST" });
}

export async function cancelResetWait(threadId: string, messageId: string): Promise<QuotaWallView> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/quota-wall/${encodeURIComponent(messageId)}/wait`, { method: "DELETE" });
}

export async function compactThreadSession(
  id: string,
  agent?: string
): Promise<{
  thread: ThreadRecord;
  summary: string;
  message: ThreadMessage;
  method: "deterministic";
}> {
  return apiJson(`/api/threads/${encodeURIComponent(id)}/compact`, {
    method: "POST",
    body: JSON.stringify(agent ? { agent } : {})
  });
}

export function fetchHandoffPreview(
  id: string, to: AccountAgentId, intent: HandoffIntentMode, signal?: AbortSignal
): Promise<HandoffSeamPayload> {
  const query = new URLSearchParams({ to, intent });
  return apiJson(`/api/threads/${encodeURIComponent(id)}/handoff-preview?${query}`, { signal });
}

export async function fetchContext(workspaceId: string): Promise<ContextPayload> {
  return apiJson<ContextPayload>(`/api/context?workspaceId=${encodeURIComponent(workspaceId)}`);
}

export async function fetchContextBundle(workspaceId: string): Promise<
  ContextBudgetMeta & { workspaceId: string; bundle: string }
> {
  return apiJson(`/api/context/bundle?workspaceId=${encodeURIComponent(workspaceId)}`);
}

export async function captureContext(payload: {
  kind: "idea" | "adr" | "state";
  workspaceId: string;
  threadId?: string;
  messageId?: string;
  content?: string;
  assist?: boolean;
  agent?: string;
  title?: string;
  body?: string;
  context?: string;
  decision?: string;
  consequences?: string;
  done?: string[];
  inFlight?: string[];
  next?: string[];
  openQuestions?: string[];
  mergeState?: boolean;
}): Promise<{
  kind: "idea" | "adr" | "state";
  workspaceId: string;
  assisted: boolean;
  distilledBy?: string;
  idea?: { path: string; filename: string };
  adr?: { number: number; filename: string; path: string };
  state?: string;
  summary: WorkspaceContextSummary;
}> {
  return apiJson("/api/context/capture", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function updateStateDirect(payload: {
  workspaceId: string;
  done: string[];
  inFlight: string[];
  next: string[];
  openQuestions: string[];
}): Promise<{ state: string; summary: WorkspaceContextSummary }> {
  return apiJson("/api/context/state", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function appendIdeaDirect(payload: {
  workspaceId: string;
  agent: string;
  title: string;
  body: string;
}): Promise<{ path: string; filename: string }> {
  return apiJson("/api/context/ideas", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function addAdrDirect(payload: {
  workspaceId: string;
  title: string;
  context: string;
  decision: string;
  consequences: string;
}): Promise<{ number: number; filename: string; path: string }> {
  return apiJson("/api/context/adr", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

// ---- Decisions (with supersede history), Lessons, Distill & Review Queue, Outputs ----

export async function fetchDecisions(opts: {
  workspaceId: string;
  status?: DecisionStatus | "all";
}): Promise<{ decisions: DecisionRecord[]; source: RoleSourceView | null }> {
  const params = new URLSearchParams({ workspaceId: opts.workspaceId });
  if (opts.status) params.set("status", opts.status);
  const data = await apiJson<{ decisions: DecisionRecord[]; source?: RoleSourceView }>(
    `/api/decisions?${params.toString()}`
  );
  return { decisions: data.decisions, source: data.source ?? null };
}

export async function fetchDecisionHistory(opts: {
  workspaceId: string;
  topic: string;
}): Promise<DecisionRecord[]> {
  const params = new URLSearchParams({ workspaceId: opts.workspaceId, topic: opts.topic });
  const data = await apiJson<{ records: DecisionRecord[] }>(`/api/decisions/history?${params.toString()}`);
  return data.records;
}

export async function createDecision(payload: {
  workspaceId: string;
  topic: string;
  decision: string;
  why: string;
  supersedes?: string | null;
  changeSummary?: string | null;
  source?: string | null;
}): Promise<{
  record: DecisionRecord;
  superseded?: DecisionRecord;
  summary: WorkspaceContextSummary;
}> {
  return apiJson("/api/decisions", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchLessons(
  workspaceId: string
): Promise<{ lessons: LessonRecord[]; source: RoleSourceView | null }> {
  const data = await apiJson<{ lessons: LessonRecord[]; source?: RoleSourceView }>(
    `/api/lessons?workspaceId=${encodeURIComponent(workspaceId)}`
  );
  return { lessons: data.lessons, source: data.source ?? null };
}

export async function createLesson(payload: {
  workspaceId: string;
  title: string;
  lesson: string;
  context?: string | null;
}): Promise<{ record: LessonRecord; summary: WorkspaceContextSummary }> {
  return apiJson("/api/lessons", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchReviewItems(opts: {
  workspaceId?: string;
  threadId?: string;
  status?: ReviewItemStatus | "all";
}): Promise<ReviewItemRecord[]> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  if (opts.status) params.set("status", opts.status);
  const data = await apiJson<{ items: ReviewItemRecord[] }>(`/api/review-items?${params.toString()}`);
  return data.items;
}

export async function distillThread(opts: {
  threadId: string;
  agent?: string;
}): Promise<{
  workspaceId: string;
  threadId: string;
  distilledBy: string;
  items: ReviewItemRecord[];
}> {
  return apiJson(`/api/threads/${encodeURIComponent(opts.threadId)}/distill`, {
    method: "POST",
    body: JSON.stringify({ agent: opts.agent })
  });
}

/** End session (ADR 0025): run the session retro now. */
export async function runThreadRetro(threadId: string): Promise<{
  threadId: string;
  retro: SessionRetroRecord;
  items: ReviewItemRecord[];
}> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/retro`, { method: "POST" });
}

export async function fetchThreadRetro(threadId: string): Promise<{ threadId: string; retro: SessionRetroRecord | null }> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/retro`);
}

export async function approveReviewItem(opts: {
  id: string;
  title?: string;
  payload?: Record<string, unknown>;
}): Promise<{ item: ReviewItemRecord; written: unknown; summary: WorkspaceContextSummary }> {
  return apiJson(`/api/review-items/${encodeURIComponent(opts.id)}/approve`, {
    method: "POST",
    body: JSON.stringify({ title: opts.title, payload: opts.payload })
  });
}

export async function dropReviewItem(id: string): Promise<{ item: ReviewItemRecord }> {
  return apiJson(`/api/review-items/${encodeURIComponent(id)}/drop`, {
    method: "POST",
    body: JSON.stringify({})
  });
}

export async function graduateReviewItem(opts: {
  id: string;
  target?: "agents-rule" | "verify-check";
}): Promise<{ item: ReviewItemRecord; written: unknown; summary: WorkspaceContextSummary }> {
  return apiJson(`/api/review-items/${encodeURIComponent(opts.id)}/graduate`, {
    method: "POST",
    body: JSON.stringify({ target: opts.target ?? "agents-rule" })
  });
}

export async function evaluateReviewItem(opts: {
  id: string;
  title?: string;
  payload?: Record<string, unknown>;
}): Promise<{ evaluation: LessonEvaluation; provenance: LessonProvenance }> {
  return apiJson(`/api/review-items/${encodeURIComponent(opts.id)}/evaluate`, {
    method: "POST",
    body: JSON.stringify({ title: opts.title, payload: opts.payload })
  });
}

export async function fetchLessonVersions(workspaceId?: string): Promise<{
  workspaceId: string;
  maxRules: number;
  maxTokens: number;
  active: LessonVersionRecord[];
  versions: LessonVersionRecord[];
}> {
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
  return apiJson(`/api/lessons/versions${qs}`);
}

export async function rollbackLessonVersion(
  versionId: string,
  reason?: string
): Promise<{
  workspaceId: string;
  rolledBack: LessonVersionRecord;
  restored: LessonVersionRecord[];
  active: LessonVersionRecord[];
  versions: LessonVersionRecord[];
}> {
  return apiJson(`/api/lessons/versions/${encodeURIComponent(versionId)}/rollback`, {
    method: "POST",
    body: JSON.stringify({ ...(reason ? { reason } : {}) })
  });
}

export async function fetchLearningMetrics(workspaceId?: string): Promise<{
  workspaceId: string | null;
  metrics: { frictionCount: number; firstPassVerifyCount: number; graduatedCheckCount: number };
}> {
  const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
  return apiJson(`/api/learning/metrics${qs}`);
}

export async function fetchOutputs(opts: {
  workspaceId?: string;
  threadId?: string;
  kind?: RunOutputKind;
}): Promise<RunOutputRecord[]> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  if (opts.kind) params.set("kind", opts.kind);
  const data = await apiJson<{ outputs: RunOutputRecord[] }>(`/api/outputs?${params.toString()}`);
  return data.outputs;
}

export function getOutputContentUrl(id: string): string {
  return `/api/outputs/${encodeURIComponent(id)}/content`;
}

function notifyMissing(id: string) {
  window.dispatchEvent(new CustomEvent("hub-output-missing", { detail: id }));
}

// Image errors do not expose the HTTP status. Check before treating a decode
// failure as deletion. HEAD also guards iframe and download-only previews.
export async function outputAvailable(id: string): Promise<boolean> {
  try {
    const res = await fetch(getOutputContentUrl(id), { method: "HEAD", headers: buildHeaders(), cache: "no-store" });
    if (res.status === 404) notifyMissing(id);
    return res.status !== 404;
  } catch {
    return true; // A network failure is not evidence that the file disappeared.
  }
}

export async function fetchOutputText(id: string): Promise<string> {
  const token = getSavedToken();
  const res = await fetch(getOutputContentUrl(id), {
    cache: "no-store",
    headers: token ? { authorization: `Bearer ${token}` } : undefined
  });
  if (res.status === 404) notifyMissing(id);
  if (!res.ok) {
    throw new ApiError(res.status, await readErrorText(res));
  }
  return res.text();
}

export async function deleteOutput(id: string): Promise<void> {
  await apiJson(`/api/outputs/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function fetchTelemetry(
  workspaceId: string,
  refreshTools = false
): Promise<TelemetryPayload> {
  const params = new URLSearchParams({ workspaceId });
  if (refreshTools) params.set("refresh", "1");
  return apiJson<TelemetryPayload>(`/api/telemetry?${params.toString()}`);
}

export async function fetchTools(refresh = false): Promise<PersonalToolsSnapshot> {
  const data = await apiJson<{ tools: PersonalToolsSnapshot }>(
    `/api/tools${refresh ? "?refresh=1" : ""}`
  );
  return data.tools;
}

export async function fetchPersonas(workspaceId: string): Promise<PersonaInfo[]> {
  const data = await apiJson<{ personas: PersonaInfo[] }>(
    `/api/personas?workspaceId=${encodeURIComponent(workspaceId)}`
  );
  return data.personas;
}

export async function fetchGrokPending(opts: {
  workspaceId?: string;
  threadId?: string;
  status?: "pending" | "replied" | "all";
}): Promise<GrokRequestRecord[]> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  if (opts.status) params.set("status", opts.status);
  const data = await apiJson<{ requests: GrokRequestRecord[] }>(
    `/api/agents/grok/pending?${params.toString()}`
  );
  return data.requests;
}

/** "Copy Grok-Safe Pack" (ADR 0042 decision 11): the redacted core for a Grok Private Chat. */
export async function fetchGrokSafePack(): Promise<{ text: string; tokens: number; maxTokens: number }> {
  return apiJson("/api/brain/grok-pack");
}

export async function packGrokPrompt(payload: {
  prompt: string;
  persona?: string;
  workspaceId: string;
  threadId?: string;
  createRequest?: boolean;
}): Promise<{
  persona: PersonaInfo;
  packedPrompt: string;
  request?: GrokRequestRecord | null;
}> {
  return apiJson("/api/agents/grok/pack", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function submitGrokReply(payload: {
  id: string;
  reply: string;
  workspaceId?: string;
  threadId?: string;
  personaId?: string;
}): Promise<{
  response: { text: string };
  request: GrokRequestRecord | null;
  message: ThreadMessage | null;
}> {
  return apiJson("/api/agents/grok/reply", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchGitStatus(opts: {
  workspaceId?: string;
  threadId?: string;
}): Promise<GitStatusResult> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  return apiJson<GitStatusResult>(`/api/git/status?${params.toString()}`);
}

export async function fetchGitDiff(opts: {
  workspaceId?: string;
  threadId?: string;
  filePath?: string;
  staged?: boolean;
}): Promise<GitDiffResult> {
  const params = new URLSearchParams();
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  if (opts.filePath) params.set("filePath", opts.filePath);
  if (opts.staged) params.set("staged", "1");
  return apiJson<GitDiffResult>(`/api/git/diff?${params.toString()}`);
}

/** Where a publication stands in its folder's changes. Null when the hub can only poll that folder. */
export type ChangesMark = string | null;
export interface ChangesAnswer {
  /** Null when the hub answered "the same as you have". */
  changes: ChangesPublication | null;
  mark: ChangesMark;
  etag: string | null;
}

export async function fetchChanges(
  q: { workspaceId: string; threadId: string | null; branch: boolean; fresh: boolean; etag: string | null },
  signal: AbortSignal
): Promise<ChangesAnswer> {
  const params = new URLSearchParams({ workspaceId: q.workspaceId });
  if (q.threadId) params.set("threadId", q.threadId);
  if (q.branch) params.set("branch", "1");
  if (q.fresh) params.set("fresh", "1");
  const res = await fetch(`/api/git/changes?${params}`, {
    signal, cache: "no-store", headers: buildHeaders(q.etag ? { "if-none-match": q.etag } : undefined)
  });
  const mark = res.headers.get("x-changes-mark") || null;
  if (res.status === 304) return { changes: null, mark, etag: q.etag };
  if (!res.ok) throw new ApiError(res.status, (await readErrorText(res)) || `Request failed (${res.status})`);
  return { changes: (await res.json()) as ChangesPublication, mark, etag: res.headers.get("etag") };
}

/** Names the captures this page shows, so the hub keeps them readable. Survives the page going away. */
export function holdReviews(client: string, ids: string[], parked = false): Promise<{ missing: string[] }> {
  return apiJson("/api/git/changes/hold", { method: "POST", body: JSON.stringify({ client, ids, parked }), keepalive: true });
}

export interface ChangesEvents {
  /** The stream is up. Anything that happened before it is in the mark. */
  hello: (mark: ChangesMark) => void;
  dirty: (mark: ChangesMark) => void;
  /** Whether events are arriving right now. While they are not, the page has to ask. */
  live: (on: boolean) => void;
}

/**
 * Follows what changes in the visible folder (ADR 0058, slice 4). It carries no content. The
 * connection is given up while the page is hidden, and replaced when its heartbeats stop.
 */
export async function followChanges(
  q: { workspaceId: string; threadId: string | null }, on: ChangesEvents, signal: AbortSignal
): Promise<void> {
  const params = new URLSearchParams({ workspaceId: q.workspaceId });
  if (q.threadId) params.set("threadId", q.threadId);
  let failures = 0;
  while (!signal.aborted) {
    await waitUntilVisible(signal);
    if (signal.aborted) return;
    const visit = new AbortController();
    const leave = () => visit.abort();
    const onVisibility = () => { if (document.visibilityState === "hidden") leave(); };
    signal.addEventListener("abort", leave, { once: true });
    document.addEventListener("visibilitychange", onVisibility);
    try {
      const res = await withDeadline(fetch(`/api/git/changes/stream?${params}`, { headers: buildHeaders(), signal: visit.signal, cache: "no-store" }), 10_000, leave);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      for await (const frame of readSseFrames(res, visit.signal, CHANGES_STALL_MS)) {
        const type = frame.type as string;
        if (type === "hello") {
          failures = 0;
          on.live(true);
          on.hello((frame.data.mark as ChangesMark) ?? null);
        } else if (type === "git_dirty") on.dirty((frame.data.mark as ChangesMark) ?? null);
      }
    } catch {
      // Reconnect below. The page keeps what it shows and asks for the latest by itself.
    } finally {
      visit.abort();
      on.live(false);
      signal.removeEventListener("abort", leave);
      document.removeEventListener("visibilitychange", onVisibility);
    }
    if (signal.aborted) return;
    // Coming back to the page reconnects at once. A connection that just broke waits a little.
    if (document.visibilityState === "hidden") continue;
    failures += 1;
    await sleep(Math.min(15_000, 250 * 2 ** Math.min(failures, 6)), signal);
  }
}

async function withDeadline<T>(work: Promise<T>, ms: number, onLate: () => void): Promise<T> {
  const timer = setTimeout(onLate, ms);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
  }
}

/** Track from now, or Start fresh: This thread begins again at the files as they are. */
export function trackFromNow(threadId: string): Promise<{ ok: true }> {
  return apiJson("/api/git/track", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ threadId })
  });
}

/** Whose frozen capture a body is read from. */
export type BodySource = Pick<Uncommitted, "id" | "workspaceId" | "threadId">;

export function fetchReviewBody(summary: BodySource, key: string, whole: boolean, signal: AbortSignal) {
  const params = new URLSearchParams({ workspaceId: summary.workspaceId, id: summary.id, key });
  if (summary.threadId) params.set("threadId", summary.threadId);
  if (whole) params.set("whole", "1");
  return apiJson<{ id: string; key: string; diff: string; content?: string }>(`/api/git/body?${params}`, { signal, cache: "no-store" });
}

export async function applyGitHunk(payload: {
  id: string;
  key: string;
  workspaceId?: string;
  threadId: string;
  filePath: string;
  hunkIndex: number;
  hunkHeader: string;
  action: "stage" | "unstage" | "revert";
}): Promise<{ token?: string; expires?: number }> {
  return apiJson("/api/git/hunk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
}

/** Undo a hunk revert by applying its patch again. */
export async function undoGitHunkRevert(payload: {
  workspaceId?: string;
  threadId: string;
  token: string;
}): Promise<{ ok: true }> {
  return apiJson("/api/git/hunk/undo", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function fetchGitFile(opts: {
  workspaceId?: string;
  threadId?: string;
  filePath: string;
}): Promise<{ path: string; content: string; sizeBytes: number }> {
  const params = new URLSearchParams({ filePath: opts.filePath });
  if (opts.workspaceId) params.set("workspaceId", opts.workspaceId);
  if (opts.threadId) params.set("threadId", opts.threadId);
  return apiJson<{ path: string; content: string; sizeBytes: number }>(
    `/api/git/file?${params.toString()}`
  );
}

export async function ensureWorktree(payload: {
  workspaceId?: string;
  threadId: string;
  prompt?: string;
  branch?: string;
}): Promise<{
  thread: ThreadRecord | null;
  worktreePath: string;
  worktreeBranch: string;
  baseBranch: string;
  created: boolean;
}> {
  return apiJson("/api/git/worktree", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function renameWorktreeBranch(payload: {
  workspaceId?: string;
  threadId: string;
  branch: string;
}): Promise<{
  ok: boolean;
  oldBranch: string;
  branch: string;
  renamed: boolean;
  thread: ThreadRecord | null;
}> {
  return apiJson("/api/git/branch/rename", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function discardGitChanges(payload: {
  id: string;
  workspaceId?: string;
  threadId?: string;
  paths?: string[];
  all?: boolean;
  includeUntracked?: boolean;
}): Promise<GitStatusResult> {
  return apiJson("/api/git/discard", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function commitGitChanges(payload: {
  id: string;
  workspaceId?: string;
  threadId?: string;
  message: string;
  paths?: string[];
  all?: boolean;
}): Promise<{ sha: string; branch: string; message: string; summary: string }> {
  return apiJson("/api/git/commit", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function mergeWorktreeToMain(payload: {
  workspaceId?: string;
  threadId: string;
  message?: string;
  cleanupWorktree?: boolean;
}): Promise<{
  merged: boolean;
  targetBranch: string;
  sourceBranch: string;
  mergeSha: string;
  cleanedUp: boolean;
}> {
  return apiJson("/api/git/merge", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function fetchBrainSyncStatus(): Promise<BrainSyncStatus> {
  const data = await apiJson<{ status: BrainSyncStatus }>("/api/brain/sync");
  return data.status;
}

export async function triggerBrainSync(payload: {
  action: "status" | "pull" | "push" | "sync";
  commitMessage?: string;
  confirmPush?: boolean;
}): Promise<BrainSyncResult> {
  return apiJson<BrainSyncResult>("/api/brain/sync", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

async function readErrorBody(res: Response): Promise<{ text: string; body?: unknown }> {
  const raw = await res.text().catch(() => "");
  if (!raw) return { text: res.statusText };
  try {
    const body = JSON.parse(raw) as { error?: string };
    return { text: body.error || raw, body };
  } catch {
    return { text: raw };
  }
}

async function readErrorText(res: Response): Promise<string> {
  return (await readErrorBody(res)).text;
}

/** The hub's short name for an error, when it sent one. */
export function errorCode(err: unknown): string | undefined {
  const code = err instanceof ApiError ? (err.body as { code?: unknown } | undefined)?.code : undefined;
  return typeof code === "string" ? code : undefined;
}

interface SseFrame {
  type: StreamEvent["type"];
  data: Record<string, unknown>;
  id?: number;
}

/** The hub sends a heartbeat every 15 s on runs and 10 s on changes. Silence for longer is a dead connection. */
const STREAM_STALL_MS = 45_000;
const CHANGES_STALL_MS = 25_000;

/**
 * Cancels a reader that has gone silent. A phone that slept can keep a dead connection open for
 * minutes without an error, so coming back to the page checks the clock as well.
 */
function stallWatchdog(ms: number, onStall: () => void) {
  let heard = Date.now();
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    clearTimeout(timer);
    const left = heard + ms - Date.now();
    if (left <= 0) onStall();
    else timer = setTimeout(check, left);
  };
  const onVisibility = () => { if (document.visibilityState === "visible") check(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  timer = setTimeout(check, ms);
  return {
    heard: () => { heard = Date.now(); },
    stop: () => {
      clearTimeout(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}

async function* readSseFrames(res: Response, signal?: AbortSignal, stallMs = STREAM_STALL_MS): AsyncIterable<SseFrame> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const watchdog = stallWatchdog(stallMs, () => void reader.cancel().catch(() => undefined));
  const decoder = new TextDecoder();
  let buffer = "";
  let reachedEof = false;
  let seenEnd = false;
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    while (!signal?.aborted) {
      let readRes: ReadableStreamReadResult<Uint8Array>;
      if (seenEnd) {
        // Give the server a brief moment to close the HTTP body cleanly after `end`
        // so Chrome does not report net::ERR_ABORTED on an early reader.cancel().
        readRes = await Promise.race([
          reader.read(),
          sleep(300, signal).then(() => ({ done: true as const, value: undefined }))
        ]);
      } else {
        readRes = await reader.read();
      }
      const { done, value } = readRes;
      if (done) {
        reachedEof = true;
        break;
      }
      watchdog.heard();
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        if (!frame.trim()) continue;
        let eventType: StreamEvent["type"] = "message";
        let dataStr = "";
        let id: number | undefined;
        for (const line of frame.split("\n")) {
          if (line.startsWith("event:")) {
            eventType = line.slice(6).trim() as StreamEvent["type"];
          } else if (line.startsWith("data:")) {
            dataStr += line.slice(5).trim();
          } else if (line.startsWith("id:")) {
            const parsed = Number.parseInt(line.slice(3).trim(), 10);
            if (Number.isFinite(parsed)) id = parsed;
          }
        }
        if (dataStr) {
          if (eventType === "end") seenEnd = true;
          try {
            const parsed = JSON.parse(dataStr) as Record<string, unknown>;
            yield { type: eventType, data: parsed, id };
          } catch {
            // Skip malformed or keepalive SSE payloads without aborting stream
          }
        }
      }
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    watchdog.stop();
    if (!reachedEof && signal?.aborted) {
      void reader.cancel().catch(() => undefined);
    }
  }
}

/** Removes its abort listener either way: a stream that lives all day waits thousands of times. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Resolves once the page is visible again (iOS suspends hidden PWAs). */
function waitUntilVisible(signal?: AbortSignal): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState === "visible") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = () => {
      document.removeEventListener("visibilitychange", onChange);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const onChange = () => { if (document.visibilityState === "visible") done(); };
    document.addEventListener("visibilitychange", onChange);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Follows a server-side run until it ends, re-attaching after dropped connections
 * (screen lock, app switch, flaky network) and replaying only missed events.
 * Aborting `signal` stops listening; it does NOT cancel the run (use cancelRun).
 */
async function* followRun(
  firstResponse: Response | null,
  runIdHint: string | undefined,
  signal?: AbortSignal,
  afterSeq = 0
): AsyncIterable<StreamEvent> {
  let runId = runIdHint;
  let lastSeq = afterSeq;
  let response = firstResponse;
  let failures = 0;

  while (!signal?.aborted) {
    if (!response) {
      if (!runId) return;
      await waitUntilVisible(signal);
      if (signal?.aborted) return;
      try {
        response = await fetch(`/api/runs/${encodeURIComponent(runId)}/stream?after=${lastSeq}`, {
          headers: buildHeaders(),
          signal
        });
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        response = null;
      }
      if (response && response.status === 404) {
        // Run expired from the server buffer; its result is already persisted.
        yield { type: "end", data: { runId, status: "expired" } };
        return;
      }
      if (!response || !response.ok) {
        response = null;
        failures += 1;
        if (failures > 120) {
          throw new ApiError(0, "Lost connection to the hub; the agent keeps running on the server.");
        }
        await sleep(Math.min(1000 * failures, 5000), signal);
        continue;
      }
    }

    let ended = false;
    try {
      for await (const frame of readSseFrames(response, signal)) {
        failures = 0;
        if (frame.id !== undefined) lastSeq = Math.max(lastSeq, frame.id);
        if (frame.type === "run" && typeof frame.data.runId === "string") {
          runId = frame.data.runId;
        }
        if (frame.type === "ping") continue;
        if (frame.type === "end") ended = true;
        yield { type: frame.type, data: frame.data };
      }
      if (ended) return;
    } catch (err) {
      if ((err as Error).name === "AbortError" || signal?.aborted) return;
    }
    response = null;
    if (!ended && runId) {
      yield { type: "reconnecting", data: { runId } };
    }
    if (!runId) return;
  }
}

export async function* streamChat(
  req: {
    agent: string;
    persona?: string;
    prompt: string;
    conversationId?: string;
    threadId?: string;
    workspaceId?: string;
    mode?: ThreadMode;
    /** Dictated, typed or pasted (ADR 0042); walk capture reads only Luka's own turns. */
    provenance?: "owner_voice" | "owner_text" | "third_party";
    observedQuestionId?: string | null;
    clientSendId?: string;
    questionReply?: { messageId: string; answers: Record<string, string | string[]> };
    /** `agent` is final: mentions quoted inside the prompt do not reroute it. */
    explicitTarget?: boolean;
    /** Send and continue on another engine (ADR 0057): the thread moves to `agent` with this turn. */
    switchAgent?: boolean;
    /** Tidy up's frame (ADR 0061): the choice only; the server builds the lines and adds them. */
    tidyFrame?: TidyFrameChoice;
    /** Files by id, in order (ADR 0064). Their contents never go through this request. */
    attachments?: AttachmentSendItemInput[];
    /** The draft these came from: the hub clears that revision once it accepts the message. */
    draftRevision?: number;
    preThreadKey?: string;
    /** Approval key matching the heavy-send check when Luka confirmed sending it. */
    heavySendApproval?: string;
    /** Approval keys for masked pictures Luka chose to send natively. */
    pictureSecretApprovals?: string[];
    /** A follow-up the hub holds: it sends its own copy. `auto`: the page sends it, not a tap. */
    followUp?: { id: string; auto: boolean };
  } & HandoffOptions,
  signal?: AbortSignal
): AsyncIterable<StreamEvent> {
  const res = await fetch("/api/chat/stream", {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify(req),
    signal
  });
  if (!res.ok || !res.body) {
    const { text, body } = await readErrorBody(res);
    throw new ApiError(res.status, text || `Stream failed (${res.status})`, body);
  }
  yield* followRun(res, undefined, signal);
}

export interface SentHandoffBrief {
  markdown: string;
  syncMode: "fresh_ledger" | "resume_delta";
  decisionReason: string;
  intent: string;
  fromAgent: string | null;
  toAgent: string;
  turnSeq: number;
  estimatedTokens: number;
  maxTokens: number;
}

/** The brief exactly as one turn's engine received it (ADR 0057). */
export async function fetchSentHandoffBrief(threadId: string, turnSeq: number, fellBack = false): Promise<SentHandoffBrief> {
  return apiJson<SentHandoffBrief>(
    `/api/threads/${encodeURIComponent(threadId)}/handoffs/${turnSeq}${fellBack ? "?fellBack=1" : ""}`
  );
}

/** Re-attaches to a run that is still executing on the server (e.g. after an app reload). */
export function streamRun(runId: string, signal?: AbortSignal, afterSeq = 0): AsyncIterable<StreamEvent> {
  return followRun(null, runId, signal, afterSeq);
}

/** `nextFollowUpId`: the follow-up that goes next (Steer). Without it, what waits is paused. */
export async function cancelRun(runId: string, nextFollowUpId?: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/cancel`, {
    method: "POST",
    body: JSON.stringify(nextFollowUpId ? { nextFollowUpId } : {})
  });
}

const followUpsPath = (threadId: string, id?: string) =>
  `/api/threads/${encodeURIComponent(threadId)}/follow-ups${id ? `/${encodeURIComponent(id)}` : ""}`;

/** Hands a follow-up with files to the hub (ADR 0064). The same id again returns the first one. */
export async function queueFollowUp(threadId: string, payload: {
  id: string;
  text: string;
  attachments: AttachmentSendItemInput[];
  options: QueuedFollowUpOptions;
  deviceId: string;
  draftRevision?: number;
}): Promise<{ item: QueuedFollowUp | null; sent: boolean }> {
  return apiJson(followUpsPath(threadId), { method: "POST", body: JSON.stringify(payload) });
}

/** Back into the draft. `item: null`: it was gone already; `draft` then says whether it is in the composer. */
export async function takeBackFollowUp(threadId: string, id: string, deviceId: string):
  Promise<{ item: QueuedFollowUp | null; draft: AttachmentDraftRecord; sent: boolean }> {
  return apiJson(`${followUpsPath(threadId, id)}/take-back`, { method: "POST", body: JSON.stringify({ deviceId }) });
}

export async function removeFollowUp(threadId: string, id: string): Promise<{ removed: boolean; sent: boolean }> {
  return apiJson(followUpsPath(threadId, id), { method: "DELETE" });
}

export async function fetchActiveRun(threadId: string): Promise<RunSnapshotWithState | null> {
  const data = await apiJson<{ run: RunSnapshotWithState | null }>(
    `/api/threads/${encodeURIComponent(threadId)}/run`
  );
  return data.run;
}

// Voice input (ADR 0007): local whisper.cpp on the hub host.

export interface VoiceStatus {
  available: boolean;
  running: boolean;
  model?: string;
  language?: string;
  reason?: string;
}

export async function fetchVoiceStatus(): Promise<VoiceStatus> {
  return apiJson<VoiceStatus>("/api/transcribe/status");
}

/** Loads the speech model while the user is still talking. Errors are ignored. */
export async function warmVoice(): Promise<void> {
  try {
    await apiJson<{ ok: boolean }>("/api/transcribe/warm", { method: "POST" });
  } catch {
    // The transcribe call reports any real problem.
  }
}

/**
 * Tidy up v3 (ADR 0061): one streamed call that only cleans the words. Yields the server's
 * events as they come; never sends anything to an agent. Aborting the signal cancels the call.
 */
export async function* streamTidy(
  /** `mode: "restructure"` groups an already tidied text; `source` is the text before Tidy up. */
  req: { text: string; workspaceId?: string; threadId?: string; mode?: "restructure"; source?: string },
  signal?: AbortSignal
): AsyncIterable<TidyStreamEvent> {
  const res = await fetch("/api/prompt/tidy/stream", {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify(req),
    ...(signal ? { signal } : {})
  });
  if (!res.ok || !res.body) {
    const errText = await readErrorText(res);
    throw new ApiError(res.status, errText || `Tidy up failed (${res.status})`);
  }
  for await (const frame of readSseFrames(res, signal)) {
    yield { event: frame.type as string, data: frame.data } as unknown as TidyStreamEvent;
  }
}

/** The last seven days of Tidy up in one line, or null when it was not used. */
export async function fetchTidyWeek(): Promise<string | null> {
  return (await apiJson<{ line: string | null }>("/api/prompt/tidy/week")).line;
}

/** What Luka did with a tidy (sent as is, edited, undone), for the run log. Best effort. */
export async function reportTidyOutcome(runId: string, report: TidyOutcomeReport): Promise<void> {
  try {
    await apiJson(`/api/prompt/tidy/runs/${encodeURIComponent(runId)}/outcome`, { method: "POST", body: JSON.stringify(report) });
  } catch {
    // The first report wins (409 after); the log is never worth an error in the composer.
  }
}

/** `missedSeconds`: speech the engine heard but couldn't turn into words, even on a second pass. */
export async function transcribeAudio(wav: Blob): Promise<{ text: string; ms: number; missedSeconds?: number }> {
  return apiJson<{ text: string; ms: number; missedSeconds?: number }>("/api/transcribe", {
    method: "POST",
    headers: { "content-type": "audio/wav" },
    body: wav
  });
}

export type HubVoiceRecordingStatus = "uploaded" | "transcribed" | "silent" | "error";

export interface HubVoiceRecording {
  id: string;
  createdAt: string;
  mimeType: string;
  audioFile: string;
  sizeBytes: number;
  seconds?: number;
  status: HubVoiceRecordingStatus;
  transcript?: string;
  lastError?: string;
  workspaceId?: string;
  threadId?: string;
  transcribedAt?: string;
}

export async function fetchVoiceRecordings(): Promise<{
  recordings: HubVoiceRecording[];
  retentionDays: number;
}> {
  return apiJson("/api/voice/recordings");
}

export async function saveVoiceRecording(
  audio: Blob,
  meta?: {
    mimeType?: string;
    createdAt?: number | string;
    seconds?: number;
    workspaceId?: string;
    threadId?: string;
  }
): Promise<HubVoiceRecording> {
  const mimeType = meta?.mimeType || audio.type || "audio/webm";
  const params = new URLSearchParams();
  params.set("mimeType", mimeType);
  if (meta?.createdAt !== undefined) params.set("createdAt", String(meta.createdAt));
  if (typeof meta?.seconds === "number" && Number.isFinite(meta.seconds)) {
    params.set("seconds", String(meta.seconds));
  }
  if (meta?.workspaceId) params.set("workspaceId", meta.workspaceId);
  if (meta?.threadId) params.set("threadId", meta.threadId);
  const data = await apiJson<{ recording: HubVoiceRecording }>(`/api/voice/recordings?${params.toString()}`, {
    method: "POST",
    headers: { "content-type": mimeType },
    body: audio
  });
  return data.recording;
}

export async function updateVoiceRecording(
  id: string,
  patch: {
    status?: HubVoiceRecordingStatus;
    seconds?: number;
    transcript?: string;
    lastError?: string | null;
    transcribedAt?: string;
  }
): Promise<HubVoiceRecording> {
  const data = await apiJson<{ recording: HubVoiceRecording }>(
    `/api/voice/recordings/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch)
    }
  );
  return data.recording;
}

export async function fetchVoiceRecordingBlob(id: string): Promise<Blob> {
  const headers: Record<string, string> = {};
  const token = getSavedToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`/api/voice/recordings/${encodeURIComponent(id)}/audio`, { headers });
  if (!res.ok) {
    throw new ApiError(res.status, `Could not load recording audio (${res.status})`);
  }
  return res.blob();
}

export async function deleteVoiceRecording(id: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/voice/recordings/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
}

// ---- Subscription accounts ----

export async function fetchAccounts(): Promise<AccountSnapshot[]> {
  return (await apiJson<{ accounts: AccountSnapshot[] }>("/api/accounts")).accounts ?? [];
}

export interface BackgroundSpendRow {
  agent: string;
  kind: string;
  calls: number;
  /** Null when no call reported its tokens. */
  tokens: number | null;
  models: string[];
}

/** The hub's own model calls today, by engine and kind. */
export async function fetchBackgroundSpend(): Promise<BackgroundSpendRow[]> {
  return (await apiJson<{ rows: BackgroundSpendRow[] }>("/api/usage/background")).rows;
}

export async function refreshAccount(agent: AccountAgentId): Promise<AccountSnapshot> {
  return apiJson<AccountSnapshot>(`/api/accounts/${agent}/refresh`, { method: "POST" });
}

export function setAutoStart(agent: AccountAgentId, enabled: boolean) {
  return apiJson<AccountSnapshot>(`/api/accounts/${agent}/reset-check`, {
    method: "PUT",
    body: JSON.stringify({ enabled, automatic: true, includedOnly: enabled, personalQuotaProfile: agent === "codex" && enabled })
  });
}

export async function saveAccountSelection(
  agent: AccountAgentId,
  selection: { model?: string; effort?: EffortLevel | null },
  threadId?: string
): Promise<AccountSnapshot> {
  return apiJson<AccountSnapshot>(`/api/accounts/${agent}/selection`, {
    method: "PUT",
    body: JSON.stringify({ ...selection, threadId })
  });
}

/** ADR 0013: run agy turns on this Google account (only on Luka's click). */
export async function setActiveAgyAccount(slot: number): Promise<AccountSnapshot> {
  return apiJson<AccountSnapshot>("/api/accounts/antigravity/active-account", {
    method: "PUT",
    body: JSON.stringify({ slot })
  });
}

/** ADR 0013: prepare the next account folder and open agy's sign-in in Terminal. */
export async function addAgyAccount(slot?: number): Promise<AddAgyAccountResult> {
  return apiJson<AddAgyAccountResult>("/api/accounts/antigravity/add-account", {
    method: "POST",
    body: JSON.stringify(slot ? { slot } : {})
  });
}

/**
 * Smart Capacity Switcher (ADR 0012 + 0013): agy pool hop or Google account switch in
 * place, or a compacted cross-agent handoff.
 */
export async function switchThreadCapacity(
  threadId: string,
  opts: { targetAgent: AccountAgentId; model?: string; effort?: EffortLevel | null; account?: number }
): Promise<SwitchCapacityResult> {
  return apiJson<SwitchCapacityResult>(`/api/threads/${encodeURIComponent(threadId)}/switch-capacity`, {
    method: "POST",
    body: JSON.stringify(opts)
  });
}

// ---- Mascot & Side-Channel /btw ----

export async function askBtw(req: BtwRequest, signal?: AbortSignal): Promise<BtwResponse> {
  return apiJson<BtwResponse>("/api/btw", {
    method: "POST",
    body: JSON.stringify(req),
    signal
  });
}

export interface UnseenThreadUpdate {
  threadId: string;
  kind: "review" | "stopped";
  headline: string;
  finishedAt: string;
}

export interface ThreadQuestionPreview {
  threadId: string;
  question: string;
  askedAt: string;
}

export interface ThreadNameUpdate {
  threadId: string;
  title: string;
  titleSource: ThreadRecord["titleSource"];
  worktreeBranch: string | null;
  at: number;
}

/** Five-state thread status from the hub (ADR 0048 A5); threads not listed are idle. */
export type ThreadStatus = "working" | "needs-you" | "done-unreviewed" | "error" | "idle";

export interface ThreadStatusView {
  threadId: string;
  status: ThreadStatus;
  /** The wait kind ("question" or "plan") or the error in a line. */
  reason: string | null;
  since: string;
}

export async function postThreadStatus(threadId: string, event: "reviewed" | "dismissed"): Promise<void> {
  await apiJson(`/api/threads/${encodeURIComponent(threadId)}/status`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event })
  });
}

/** Craft Lab Save (ADR 0048 A6): the hub commits the tokens on a branch and opens a PR. */
export async function saveCraftLab(body: unknown): Promise<{ branch: string; url: string | null; changes: string[] }> {
  return apiJson("/api/craft/save", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

export async function fetchRunActivity() {
  return apiJson<{
    runs: RunSnapshot[];
    needsReplyThreadIds: string[];
    /** The first open question per thread waiting for Luka (ADR 0038 sidebar). */
    needsReply?: ThreadQuestionPreview[];
    threadStatuses?: ThreadStatusView[];
    /** Names the background namer wrote in the last few minutes (ADR 0038). */
    threadNames?: ThreadNameUpdate[];
    unseenUpdates: UnseenThreadUpdate[];
    batonThreads?: ThreadBatonState[];
    pendingReviewItems?: PendingReviewSummary[];
    /** Follow-ups with files that wait, in every thread (ADR 0064). Missing: the feature is off. */
    followUps?: QueuedFollowUp[];
  }>("/api/runs/active");
}

export async function markThreadReviewed(threadId: string): Promise<void> {
  await apiJson(`/api/threads/${encodeURIComponent(threadId)}/reviewed`, { method: "POST" });
}

// ---- Morning brief (ADR 0024) -------------------------------------------------

export async function fetchMorningBrief(date?: string): Promise<{ enabled: boolean; brief: MorningBriefRecord | null }> {
  if (!date) return apiJson("/api/morning-brief");
  try {
    const data = await apiJson<{ brief: MorningBriefRecord }>(`/api/morning-brief/${encodeURIComponent(date)}`);
    return { enabled: true, brief: data.brief };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { enabled: true, brief: null };
    throw error;
  }
}

export async function setMorningBriefVerdict(
  date: string,
  input: { verdict: "approved" | "edited" | "rejected"; markdown?: string; reason?: string }
): Promise<MorningBriefRecord> {
  const data = await apiJson<{ brief: MorningBriefRecord }>(`/api/morning-brief/${encodeURIComponent(date)}/verdict`, {
    method: "POST",
    body: JSON.stringify({ ...input, via: "card" })
  });
  return data.brief;
}

// ---- One-tap hub update (ADR 0028) ----

export type HubUpdateStateOrOff = HubUpdateState | { enabled: false };

export async function fetchHubUpdate(): Promise<HubUpdateStateOrOff> {
  return apiJson<HubUpdateStateOrOff>("/api/hub/update");
}

export async function checkHubUpdate(): Promise<HubUpdateState> {
  return apiJson<HubUpdateState>("/api/hub/update/check", { method: "POST" });
}

export async function applyHubUpdate(): Promise<HubUpdateState> {
  return apiJson<HubUpdateState>("/api/hub/update", { method: "POST" });
}

export async function fetchCompany(): Promise<{ enabled: boolean; projects: ProjectCompany[] }> {
  return apiJson<{ enabled: boolean; projects: ProjectCompany[] }>("/api/company");
}

export async function decideProposal(project: string, id: number, decision: "go" | "later" | "never"): Promise<ProjectCompany> {
  const res = await apiJson<{ project: ProjectCompany }>(`/api/company/${encodeURIComponent(project)}/findings/${id}/decision`, {
    method: "POST",
    body: JSON.stringify({ decision })
  });
  return res.project;
}

export async function rollbackHubUpdate(to: string): Promise<HubUpdateState> {
  return apiJson<HubUpdateState>("/api/hub/update/rollback", { method: "POST", body: JSON.stringify({ to }) });
}

/** The server's boot id: a new one means it restarted. Public, so it works mid-restart. */
export async function fetchHealthBoot(): Promise<string | null> {
  const res = await fetch("/api/health", { cache: "no-store" });
  if (!res.ok) return null;
  const data = (await res.json()) as { boot?: string };
  return data.boot ?? null;
}

// ---- Auto-run supervisor (ADR 0027) ----

export type AutoRunStateOrOff = AutoRunState | { enabled: false };

export async function fetchAutoRuns(): Promise<AutoRunStateOrOff> {
  return apiJson<AutoRunStateOrOff>("/api/auto-runs");
}

/**
 * Follows the supervisor's state stream, reconnecting after dropped connections and
 * waiting while the page is hidden (iOS suspends hidden web views). Each snapshot is
 * complete, so nothing has to be replayed. Resolves when `signal` aborts.
 */
/**
 * How the auto-run stream stands, for Home's freshness (Calm slice 10a): `live` once a snapshot
 * arrives, `off` when this hub has no auto-runs (404), `down` while it cannot be reached.
 */
export type AutoRunLink = "live" | "off" | "down";

export async function followAutoRuns(onState: (state: AutoRunState) => void, signal: AbortSignal, onLink?: (link: AutoRunLink) => void): Promise<void> {
  let failures = 0;
  while (!signal.aborted) {
    await waitUntilVisible(signal);
    if (signal.aborted) return;
    try {
      const res = await fetch("/api/auto-runs/stream", { headers: buildHeaders(), signal });
      if (res.status === 404 || res.status === 401) {
        // Off on this hub, or not signed in: check again much later.
        onLink?.(res.status === 404 ? "off" : "down");
        await sleep(60_000, signal);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      for await (const frame of readSseFrames(res, signal)) {
        failures = 0;
        if ((frame.type as string) === "state") {
          onState(frame.data as unknown as AutoRunState);
          onLink?.("live");
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    onLink?.("down");
    failures += 1;
    await sleep(Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)), signal);
  }
}

type WithState<T> = T & { state?: AutoRunState };

export async function stopAutoRun(id: string) {
  return apiJson<WithState<{ phase?: string; waits: boolean }>>(`/api/auto-runs/${encodeURIComponent(id)}/stop`, { method: "POST" });
}

export async function steerAutoRun(id: string, message: string, activeMs?: number) {
  return apiJson<WithState<{ mode: "live" | "resumed" }>>(`/api/auto-runs/${encodeURIComponent(id)}/steer`, {
    method: "POST",
    body: JSON.stringify({ message, ...(activeMs ? { activeMs } : {}) })
  });
}

export async function discardAutoRun(id: string, activeMs?: number) {
  return apiJson<WithState<{ ok: true }>>(`/api/auto-runs/${encodeURIComponent(id)}/discard`, {
    method: "POST",
    body: JSON.stringify(activeMs ? { activeMs } : {})
  });
}

export async function revertAutoRun(id: string, activeMs?: number) {
  return apiJson<WithState<{ status: "running" }>>(`/api/auto-runs/${encodeURIComponent(id)}/revert`, {
    method: "POST",
    body: JSON.stringify(activeMs ? { activeMs } : {})
  });
}

/** One run with its page; null when the hub does not know it. The state stream carries only two days. */
export async function fetchAutoRun(id: string): Promise<AutoRunView | null> {
  const res = await fetch(`/api/auto-runs/${encodeURIComponent(id)}`, { headers: buildHeaders(), cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { run: AutoRunView }).run;
}

/** Luka's decision on a pull request a run left for him (ADR 0065, row 7). */
export async function mergeAutoRun(id: string) {
  return apiJson<WithState<{ ok: true }>>(`/api/auto-runs/${encodeURIComponent(id)}/merge`, { method: "POST" });
}

export async function closeAutoRun(id: string) {
  return apiJson<WithState<{ ok: true }>>(`/api/auto-runs/${encodeURIComponent(id)}/close`, { method: "POST" });
}

/** What "Fix it in a thread" starts from; `threadId` when a thread has the job already. */
export async function fetchAutoRunFix(id: string) {
  return apiJson<{ workspaceId: string; title: string; draft: string; threadId?: string }>(`/api/auto-runs/${encodeURIComponent(id)}/fix`);
}

/** The thread has the job now: it leaves "Needs you". */
export async function handAutoRunToThread(id: string, threadId: string) {
  return apiJson<WithState<{ ok: true }>>(`/api/auto-runs/${encodeURIComponent(id)}/fix`, { method: "POST", body: JSON.stringify({ threadId }) });
}

/** More about a job, or "Still happens" with no words: it runs again and the next agent reads it. */
export async function addJobDetail(jobId: number, detail: { text?: string; runId?: string }) {
  return apiJson<WithState<{ finding: AutoRunFindingView }>>(`/api/findings/${jobId}/detail`, { method: "POST", body: JSON.stringify(detail) });
}

/** Pause: running jobs finish, nothing new starts. Resume lifts it (ADR 0065). */
export async function setAutoRunsPaused(paused: boolean) {
  return apiJson<WithState<{ paused: boolean }>>("/api/auto-runs/pause", { method: "PUT", body: JSON.stringify({ paused }) });
}

/** Luka accepts what the hub found by itself: those jobs start like his own (ADR 0065, decision 13). */
export async function approveQaFindings() {
  return apiJson<WithState<{ approved: AutoRunFindingView[] }>>("/api/findings/approve-qa", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

/** One job for Auto-runs, from the card's input (ADR 0065). `joined`: the same thing is already being worked on. */
export async function reportFriction(payload: {
  note: string;
  route: string;
  view?: string;
  width?: number;
  theme?: string;
  threadId?: string;
  messageId?: string;
  pick?: AutoRunJobPick;
  /** The finished run this one follows: the new job knows what that run did. */
  follows?: string;
}) {
  return apiJson<{ finding: AutoRunFindingView; created: boolean; joined?: boolean; message?: string }>("/api/findings/friction", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

/** Point-and-note (ADR 0048 A7): a note on one element becomes a finding tagged `craft`. */
export async function reportCraftNote(payload: {
  note: string;
  route: string;
  component: string;
  view?: string;
  width?: number;
  theme?: string;
  rect?: { x: number; y: number; width: number; height: number };
  image?: string;
}) {
  return apiJson<{ finding: AutoRunFindingView; created: boolean; screenshot: string | null }>("/api/findings/craft-note", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function declineFinding(id: number, reason = "") {
  return apiJson<WithState<{ finding: AutoRunFindingView }>>(`/api/findings/${id}/decline`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason })
  });
}

export async function requeueFinding(id: number) {
  return apiJson<WithState<{ finding: AutoRunFindingView }>>(`/api/findings/${id}/requeue`, { method: "POST" });
}

export async function submitFindingVerdict(
  findingId: number,
  payload: {
    verdict: OutcomeVerdict;
    runId?: string;
    reason?: string;
    via: "receipt" | "brief" | "override";
    partialReversal?: boolean;
    activeMs?: number;
  }
) {
  return apiJson<WithState<{ outcome: AutoRunOutcomeView; finding: AutoRunFindingView }>>(
    `/api/findings/${findingId}/verdict`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }
  );
}

export async function reportFindingExposure(payload: { route: string; surface?: string }): Promise<void> {
  await apiJson("/api/findings/exposure", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function fetchAutoRunOutcomes(): Promise<AutoRunCohortView | { enabled: false }> {
  return apiJson<AutoRunCohortView | { enabled: false }>("/api/auto-runs/outcomes");
}

// ---- Branch Pull Requests (ADR 0039) ----

export type PrCheckStatus = "passing" | "pending" | "failing" | "none";

export interface BranchPrInfo {
  number: number;
  url: string;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED" | string;
  isDraft: boolean;
  mergeable: string;
  headRefName: string;
  baseRefName: string;
  checkStatus: PrCheckStatus;
  failingChecks: string[];
  totalChecks: number;
  passedChecks: number;
}

export async function fetchBranchPr(workspaceId: string, threadId?: string | null): Promise<{
  branch: string;
  pr: BranchPrInfo | null;
}> {
  const params = new URLSearchParams({ workspaceId });
  if (threadId) params.set("threadId", threadId);
  return apiJson(`/api/git/pr?${params.toString()}`);
}

export async function publishBranchPr(payload: {
  workspaceId: string;
  threadId?: string | null;
  title?: string;
  body?: string;
  draft?: boolean;
}): Promise<{
  workspaceId: string;
  threadId: string | null;
  created: boolean;
  branch: string;
  pr: BranchPrInfo;
}> {
  return apiJson("/api/git/pr/publish", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function mergeBranchPr(payload: {
  workspaceId: string;
  threadId?: string | null;
  prNumber?: number;
  waitForChecks?: boolean;
}): Promise<{
  workspaceId: string;
  threadId: string | null;
  status: "merged" | "auto_merge_enabled" | "pending";
  branch: string;
  pr: BranchPrInfo;
  message: string;
}> {
  return apiJson("/api/git/pr/merge", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

// ---- iPhone Push Notifications (ADR 0039) ----

export interface NotificationSettings {
  enabled: boolean;
  events: {
    needsYou: boolean;
    done: boolean;
    error: boolean;
    stalled: boolean;
    quota: boolean;
    pr: boolean;
  };
  quietHours: {
    enabled: boolean;
    start: string;
    end: string;
    allowUrgent: boolean;
  };
}

export type NotificationSettingsPatch = {
  enabled?: boolean;
  events?: Partial<NotificationSettings["events"]>;
  quietHours?: Partial<NotificationSettings["quietHours"]>;
};

export async function fetchNotificationSettings(): Promise<{
  settings: NotificationSettings;
  configured: boolean;
  provider: string;
}> {
  return apiJson("/api/notifications/settings");
}

export async function saveNotificationSettings(patch: NotificationSettingsPatch): Promise<{
  settings: NotificationSettings;
  configured: boolean;
  provider: string;
}> {
  return apiJson("/api/notifications/settings", {
    method: "PUT",
    body: JSON.stringify(patch)
  });
}

export async function sendTestNotification(): Promise<{ ok: boolean }> {
  return apiJson("/api/notifications/test", { method: "POST" });
}

export async function reportNotificationPresence(threadId: string | null, visible: boolean): Promise<void> {
  try {
    await apiJson("/api/notifications/presence", {
      method: "POST",
      body: JSON.stringify({ threadId, visible })
    });
  } catch {
    // Presence updates are best-effort.
  }
}

export async function fetchResearchRuns(threadId: string): Promise<ResearchRunsResponse> {
  return apiJson<ResearchRunsResponse>(`/api/research/runs?threadId=${encodeURIComponent(threadId)}`);
}

export async function collectResearchRun(
  runId: string
): Promise<{ run: ResearchRunRecord; weeklyRuns: number }> {
  return apiJson<{ run: ResearchRunRecord; weeklyRuns: number }>(
    `/api/research/runs/${encodeURIComponent(runId)}/collect`,
    { method: "POST" }
  );
}

// ---- Memory files and the memory journal (ADR 0048 D5) ----

export type MemoryWriteSource = "edit" | "state" | "idea" | "adr" | "lesson" | "decision" | "capture" | "review";

export interface MemoryJournalView {
  id: string;
  at: string;
  threadId: string | null;
  source: MemoryWriteSource;
  layer: "global" | "project";
  relPath: string;
  created: boolean;
  charsDelta: number;
  undone: boolean;
}

export async function fetchMemoryFile(opts: {
  workspaceId: string;
  layer: "global" | "project";
  path: string;
}): Promise<{ exists: boolean; content: string }> {
  const q = new URLSearchParams({ workspaceId: opts.workspaceId, layer: opts.layer, path: opts.path });
  return apiJson(`/api/context/memory-file?${q.toString()}`);
}

export async function saveMemoryFile(payload: {
  workspaceId: string;
  threadId?: string | null;
  layer: "global" | "project";
  path: string;
  content: string;
}): Promise<{ entry: MemoryJournalView | null }> {
  return apiJson("/api/context/memory-file", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
}

export async function fetchMemoryJournal(workspaceId: string, since?: string | null): Promise<{ entries: MemoryJournalView[] }> {
  const q = new URLSearchParams({ workspaceId });
  if (since) q.set("since", since);
  return apiJson(`/api/context/journal?${q.toString()}`);
}

export async function undoMemoryWrite(id: string): Promise<{ entry: MemoryJournalView }> {
  return apiJson(`/api/context/journal/${encodeURIComponent(id)}/undo`, { method: "POST" });
}

/** Allow or block one of a repo's hooks or MCP servers for Claude turns (ADR 0051 decision 4). */
export async function decideRepoGuard(messageId: string, itemId: string, decision: "allow" | "block"): Promise<{ message: ThreadMessage }> {
  return apiJson("/api/repo-guard/decide", {
    method: "POST",
    body: JSON.stringify({ messageId, itemId, decision })
  });
}

// ---------------------------------------------------------------------------
// End-of-Walk Say-Back (ADR 0042 decision 8)

export async function fetchSayBack(threadId: string): Promise<SayBackState> {
  return apiJson(`/api/threads/${encodeURIComponent(threadId)}/say-back`);
}

export async function startSayBack(threadId: string): Promise<SayBackCard> {
  const data = await apiJson<{ card: SayBackCard }>(`/api/threads/${encodeURIComponent(threadId)}/say-back`, {
    method: "POST",
    body: "{}"
  });
  return data.card;
}

export async function sayBackAction(threadId: string, action: "file" | "revert", key: string): Promise<SayBackCard> {
  const data = await apiJson<{ card: SayBackCard }>(
    `/api/threads/${encodeURIComponent(threadId)}/say-back/${action}`,
    { method: "POST", body: JSON.stringify({ key }) }
  );
  return data.card;
}

// ---------------------------------------------------------------------------
// The Sunday review (ADR 0042 decisions 8 and 10)

export async function fetchBrainDigest(force = false): Promise<DigestView> {
  return apiJson(`/api/brain/digest${force ? "?force=1" : ""}`);
}

export async function markBrainDigestSeen(shown: number): Promise<void> {
  await apiJson("/api/brain/digest/seen", { method: "POST", body: JSON.stringify({ shown }) });
}

export async function brainDigestAction(id: string, action: "accept" | "edit" | "drop", statement?: string): Promise<DigestView> {
  return apiJson(`/api/brain/digest/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    body: JSON.stringify(statement !== undefined ? { statement } : {})
  });
}

export async function undoBrainDigestAction(actionId: string): Promise<DigestView> {
  return apiJson("/api/brain/digest/undo", { method: "POST", body: JSON.stringify({ actionId }) });
}

export type ClaudeStatus = {
  state: "unavailable" | "ready" | "confirm" | "missing" | "blocked" | "waiting" | "unknown";
  id?: string; url?: string; sent?: boolean; expires?: number; email?: string; failure?: string;
};

export function claudeConnection(owner: string, action: string, id?: string, value?: string) {
  return apiJson<ClaudeStatus>("/api/accounts/claude/connection", {
    method: "POST", cache: "no-store", referrerPolicy: "same-origin", redirect: "error", signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ owner, action, id, value })
  });
}

// ---------------------------------------------------------------------------
// Attachment draft sync (PR 4 / ADR 0064)

export interface AttachmentDraftTargetInput {
  workspaceId: string;
  threadId?: string | null;
  preThreadKey?: string | null;
}

export interface AttachmentDraftStatePayload {
  draft: AttachmentDraftRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftImportPayload {
  outcome: "imported" | "unchanged" | "conflict_preserved" | "ignored_cleared";
  draft: AttachmentDraftRecord;
  conflict: AttachmentDraftConflictRecord | null;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftPromotePayload {
  promoted: boolean;
  draft: AttachmentDraftRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftResolveConflictPayload {
  draft: AttachmentDraftRecord;
  conflict: AttachmentDraftConflictRecord;
  conflicts: AttachmentDraftConflictRecord[];
}

export interface AttachmentDraftConflictErrorPayload {
  code: string;
  draft: AttachmentDraftRecord | null;
  conflict: AttachmentDraftConflictRecord | null;
  conflicts: AttachmentDraftConflictRecord[];
}

export class AttachmentDraftConflictError extends ApiError {
  readonly code = "draft_conflict";
  readonly draft: AttachmentDraftRecord | null;
  readonly conflict: AttachmentDraftConflictRecord | null;
  readonly conflicts: AttachmentDraftConflictRecord[];

  constructor(
    status: number,
    message: string,
    payload: AttachmentDraftConflictErrorPayload,
    body?: unknown
  ) {
    super(status, message, body);
    this.name = "AttachmentDraftConflictError";
    this.draft = payload.draft;
    this.conflict = payload.conflict;
    this.conflicts = payload.conflicts;
  }
}

export class AttachmentDraftAlreadySentError extends ApiError {
  readonly code = "draft_already_sent";
  readonly draft: AttachmentDraftRecord | null;
  readonly conflict: AttachmentDraftConflictRecord | null;
  readonly conflicts: AttachmentDraftConflictRecord[];

  constructor(
    status: number,
    message: string,
    payload: AttachmentDraftConflictErrorPayload,
    body?: unknown
  ) {
    super(status, message, body);
    this.name = "AttachmentDraftAlreadySentError";
    this.draft = payload.draft;
    this.conflict = payload.conflict;
    this.conflicts = payload.conflicts;
  }
}

function buildDraftTargetQuery(target: AttachmentDraftTargetInput): string {
  const q = new URLSearchParams({ workspaceId: target.workspaceId });
  if (target.threadId) q.set("threadId", target.threadId);
  if (target.preThreadKey) q.set("preThreadKey", target.preThreadKey);
  return q.toString();
}

function rethrowDraftError(err: unknown): never {
  if (
    err instanceof ApiError &&
    err.status === 409 &&
    err.body &&
    typeof err.body === "object" &&
    !Array.isArray(err.body)
  ) {
    const body = err.body as Record<string, unknown>;
    const payload: AttachmentDraftConflictErrorPayload = {
      code: typeof body.code === "string" ? body.code : "draft_conflict",
      draft: (body.draft as AttachmentDraftRecord | null | undefined) ?? null,
      conflict: (body.conflict as AttachmentDraftConflictRecord | null | undefined) ?? null,
      conflicts: Array.isArray(body.conflicts)
        ? (body.conflicts as AttachmentDraftConflictRecord[])
        : []
    };
    if (body.code === "draft_already_sent") {
      throw new AttachmentDraftAlreadySentError(err.status, err.message, payload, err.body);
    }
    if (body.code === "draft_conflict") {
      throw new AttachmentDraftConflictError(err.status, err.message, payload, err.body);
    }
  }
  throw err;
}

export async function fetchAttachmentDraft(
  target: AttachmentDraftTargetInput
): Promise<AttachmentDraftStatePayload> {
  return apiJson<AttachmentDraftStatePayload>(`/api/attachments/drafts?${buildDraftTargetQuery(target)}`);
}

export async function saveAttachmentDraft(input: {
  target: AttachmentDraftTargetInput;
  baseRevision: number;
  text: string;
  items: AttachmentDraftItem[];
  deviceId?: string | null;
}): Promise<AttachmentDraftStatePayload> {
  try {
    return await apiJson<AttachmentDraftStatePayload>("/api/attachments/drafts", {
      method: "PUT",
      body: JSON.stringify({
        workspaceId: input.target.workspaceId,
        threadId: input.target.threadId ?? undefined,
        preThreadKey: input.target.preThreadKey ?? undefined,
        baseRevision: input.baseRevision,
        text: input.text,
        items: input.items,
        ...(input.deviceId ? { deviceId: input.deviceId } : {})
      })
    });
  } catch (err) {
    rethrowDraftError(err);
  }
}

export async function importLegacyAttachmentDraft(input: {
  target: AttachmentDraftTargetInput;
  text: string;
  deviceId?: string | null;
}): Promise<AttachmentDraftImportPayload> {
  return apiJson<AttachmentDraftImportPayload>("/api/attachments/drafts/import", {
    method: "POST",
    body: JSON.stringify({
      workspaceId: input.target.workspaceId,
      threadId: input.target.threadId ?? undefined,
      preThreadKey: input.target.preThreadKey ?? undefined,
      text: input.text,
      ...(input.deviceId ? { deviceId: input.deviceId } : {})
    })
  });
}

export async function promotePreThreadAttachmentDraft(input: {
  workspaceId: string;
  preThreadKey: string;
  threadId: string;
  deviceId?: string | null;
}): Promise<AttachmentDraftPromotePayload> {
  return apiJson<AttachmentDraftPromotePayload>("/api/attachments/drafts/promote", {
    method: "POST",
    body: JSON.stringify({
      workspaceId: input.workspaceId,
      preThreadKey: input.preThreadKey,
      threadId: input.threadId,
      ...(input.deviceId ? { deviceId: input.deviceId } : {})
    })
  });
}

export async function resolveAttachmentDraftConflict(input: {
  target: AttachmentDraftTargetInput;
  conflictId: string;
  action: AttachmentDraftConflictResolutionAction;
  baseRevision?: number;
  mergedText?: string;
  mergedItems?: AttachmentDraftItem[];
  deviceId?: string | null;
}): Promise<AttachmentDraftResolveConflictPayload> {
  try {
    return await apiJson<AttachmentDraftResolveConflictPayload>(
      `/api/attachments/drafts/conflicts/${encodeURIComponent(input.conflictId)}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({
          workspaceId: input.target.workspaceId,
          threadId: input.target.threadId ?? undefined,
          preThreadKey: input.target.preThreadKey ?? undefined,
          action: input.action,
          ...(input.baseRevision !== undefined ? { baseRevision: input.baseRevision } : {}),
          ...(input.mergedText !== undefined ? { mergedText: input.mergedText } : {}),
          ...(input.mergedItems !== undefined ? { mergedItems: input.mergedItems } : {}),
          ...(input.deviceId ? { deviceId: input.deviceId } : {})
        })
      }
    );
  } catch (err) {
    rethrowDraftError(err);
  }
}

export async function clearAttachmentDraft(input: {
  target: AttachmentDraftTargetInput;
  reason?: "user_clear" | "sent";
  expectedRevision?: number;
  deviceId?: string | null;
}): Promise<AttachmentDraftStatePayload> {
  try {
    return await apiJson<AttachmentDraftStatePayload>("/api/attachments/drafts", {
      method: "DELETE",
      body: JSON.stringify({
        workspaceId: input.target.workspaceId,
        threadId: input.target.threadId ?? undefined,
        preThreadKey: input.target.preThreadKey ?? undefined,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.expectedRevision !== undefined ? { expectedRevision: input.expectedRevision } : {}),
        ...(input.deviceId ? { deviceId: input.deviceId } : {})
      })
    });
  } catch (err) {
    rethrowDraftError(err);
  }
}

export interface AttachmentUploadScopeInput {
  workspaceId: string;
  threadId?: string | null;
}

export interface InitAttachmentUploadPayload {
  upload: AttachmentUploadRecord;
  quota: AttachmentStorageSummary;
  idempotent: boolean;
}

export interface FetchAttachmentUploadPayload {
  upload: AttachmentUploadRecord;
}

export interface CompleteAttachmentUploadPayload {
  attachment: AttachmentBlobSummary;
  safetyReport: AttachmentSafetyReport | null;
  upload: AttachmentUploadRecord;
  quota: AttachmentStorageSummary;
  idempotent: boolean;
}

export interface AbortAttachmentUploadPayload {
  upload: AttachmentUploadRecord;
}

function buildUploadScopeQuery(scope: AttachmentUploadScopeInput): string {
  const params = new URLSearchParams();
  params.set("workspaceId", scope.workspaceId);
  if (scope.threadId) {
    params.set("threadId", scope.threadId);
  }
  return params.toString();
}

export async function initAttachmentUpload(
  input: {
    workspaceId: string;
    threadId?: string | null;
    filename: string;
    mimeType?: string;
    expectedBytes: number;
    expectedSha256?: string | null;
    clientUploadKey?: string | null;
    chunkSize?: number;
  },
  signal?: AbortSignal
): Promise<InitAttachmentUploadPayload> {
  return apiJson<InitAttachmentUploadPayload>("/api/attachments/uploads", {
    method: "POST",
    signal,
    body: JSON.stringify({
      workspaceId: input.workspaceId,
      threadId: input.threadId ?? undefined,
      filename: input.filename,
      ...(input.mimeType ? { mimeType: input.mimeType } : {}),
      expectedBytes: input.expectedBytes,
      ...(input.expectedSha256 ? { expectedSha256: input.expectedSha256 } : {}),
      ...(input.clientUploadKey ? { clientUploadKey: input.clientUploadKey } : {}),
      ...(input.chunkSize !== undefined ? { chunkSize: input.chunkSize } : {})
    })
  });
}

export async function fetchAttachmentUploadStatus(
  uploadId: string,
  scope: AttachmentUploadScopeInput,
  signal?: AbortSignal
): Promise<FetchAttachmentUploadPayload> {
  return apiJson<FetchAttachmentUploadPayload>(
    `/api/attachments/uploads/${encodeURIComponent(uploadId)}?${buildUploadScopeQuery(scope)}`,
    { signal }
  );
}

export async function uploadAttachmentChunk(input: {
  uploadId: string;
  scope: AttachmentUploadScopeInput;
  offset: number;
  chunk: ArrayBuffer;
  signal?: AbortSignal;
}): Promise<FetchAttachmentUploadPayload> {
  const headers: Record<string, string> = {
    "content-type": "application/octet-stream",
    "x-upload-offset": String(input.offset)
  };
  const token = getSavedToken();
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  const res = await fetch(
    `/api/attachments/uploads/${encodeURIComponent(input.uploadId)}/chunks?${buildUploadScopeQuery(input.scope)}`,
    {
      method: "PUT",
      headers,
      body: input.chunk,
      signal: input.signal
    }
  );
  const text = await res.text();
  let data: (FetchAttachmentUploadPayload & { error?: string }) | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as FetchAttachmentUploadPayload & { error?: string };
    } catch {
      if (!res.ok) {
        throw new ApiError(res.status, text || `Chunk upload failed (${res.status})`);
      }
      throw new ApiError(res.status, "Invalid JSON response from chunk upload");
    }
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `Chunk upload failed (${res.status})`, data ?? undefined);
  }
  return (data ?? {}) as FetchAttachmentUploadPayload;
}

export async function completeAttachmentUpload(input: {
  uploadId: string;
  scope: AttachmentUploadScopeInput;
  expectedSha256?: string | null;
  signal?: AbortSignal;
}): Promise<CompleteAttachmentUploadPayload> {
  return apiJson<CompleteAttachmentUploadPayload>(
    `/api/attachments/uploads/${encodeURIComponent(input.uploadId)}/complete`,
    {
      method: "POST",
      signal: input.signal,
      body: JSON.stringify({
        workspaceId: input.scope.workspaceId,
        threadId: input.scope.threadId ?? undefined,
        ...(input.expectedSha256 ? { expectedSha256: input.expectedSha256 } : {})
      })
    }
  );
}

async function fetchAttachmentBlob(path: string, cache: RequestCache, failed: string, signal?: AbortSignal): Promise<Blob> {
  const token = getSavedToken();
  const res = await fetch(`/api/attachments/${path}`, {
    cache,
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    signal
  });
  if (!res.ok) throw new ApiError(res.status, (await readErrorText(res)) || `${failed} (${res.status})`);
  return res.blob();
}

/** The original of a sent file. The sign-in goes in a header, never in the address. */
export function fetchAttachmentContentBlob(
  attachmentId: string,
  scope: { workspaceId: string; threadId?: string | null },
  signal?: AbortSignal
): Promise<Blob> {
  return fetchAttachmentBlob(`${encodeURIComponent(attachmentId)}/content?${buildUploadScopeQuery(scope)}`, "no-store", "Could not open this file", signal);
}

/** A picture the hub made of an attachment: upright, bounded and without metadata. */
export function fetchAttachmentPictureBlob(
  attachmentId: string,
  what: "thumbnail" | AttachmentImageSize,
  scope: { workspaceId: string; threadId?: string | null },
  signal?: AbortSignal
): Promise<Blob> {
  const query = buildUploadScopeQuery(scope);
  const path = what === "thumbnail" ? `thumbnail?${query}` : `picture?size=${what}&${query}`;
  return fetchAttachmentBlob(`${encodeURIComponent(attachmentId)}/${path}`, "default", "Could not open this picture", signal);
}

export async function abortAttachmentUpload(
  uploadId: string,
  scope: AttachmentUploadScopeInput
): Promise<AbortAttachmentUploadPayload> {
  return apiJson<AbortAttachmentUploadPayload>(
    `/api/attachments/uploads/${encodeURIComponent(uploadId)}?${buildUploadScopeQuery(scope)}`,
    { method: "DELETE" }
  );
}

/** Read-only "What the agent sees" preview built on the hub from the real send formatter. */
export async function previewAttachmentSend(
  input: {
    workspaceId: string;
    threadId?: string | null;
    agent: string;
    persona?: string;
    mode?: ThreadMode;
    prompt?: string;
    explicitTarget?: boolean;
    switchAgent?: boolean;
    attachments: AttachmentSendItemInput[];
    pictureSecretApprovals?: string[];
  },
  signal?: AbortSignal
): Promise<AttachmentSendPreview> {
  return apiJson<AttachmentSendPreview>("/api/attachments/preview", {
    method: "POST",
    signal,
    body: JSON.stringify({
      workspaceId: input.workspaceId,
      threadId: input.threadId ?? undefined,
      agent: input.agent,
      ...(input.persona ? { persona: input.persona } : {}),
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
      ...(input.explicitTarget ? { explicitTarget: true } : {}),
      ...(input.switchAgent ? { switchAgent: true } : {}),
      ...(input.pictureSecretApprovals?.length
        ? { pictureSecretApprovals: input.pictureSecretApprovals }
        : {}),
      attachments: input.attachments
    })
  });
}


