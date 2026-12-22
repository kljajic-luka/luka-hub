import type { OutputTotals } from "@luka-ai-hub/core/runOutputs";
import { classifyStep, replyProgress, trimActivity } from "@luka-ai-hub/core/activity";
import { acceptCi, parseCi } from "@luka-ai-hub/core/ciEvidence";
import type {
  AgentActivityItem,
  ContextWindowUsage,
  InteractiveQuestion,
  PlanTodoItem,
  KickoffPlanData,
  MessageMetadata,
  RunOutputRecord,
  RunSummaryData,
  StreamEvent,
  ThreadContextUsage,
  ThreadMessage
} from "../types.ts";
import { sanitizeContextUsageClient } from "./format.ts";

const MAX_ACTIVITY_ITEMS = 200;
const MAX_THINKING_CHARS = 1600;

/**
 * Updates an assistant message's activity timeline in place (marking tools running -> done/error
 * with duration & output preview) and maintains a rolling window so long runs never freeze.
 */
export function upsertActivityItem(
  cur: AgentActivityItem[],
  evData: Record<string, unknown>,
  evType: "thinking" | "tool",
  maxItems = MAX_ACTIVITY_ITEMS,
  now = Date.now()
): AgentActivityItem[] {
  const next = [...cur];
  const text = typeof evData.text === "string" ? evData.text : "";

  if (evType === "thinking") {
    if (!text) return cur;
    const last = next[next.length - 1];
    if (last && last.kind === "thinking") {
      next[next.length - 1] = {
        ...last,
        title: last.title.length < MAX_THINKING_CHARS ? `${last.title}${text}`.slice(0, MAX_THINKING_CHARS) : last.title,
        ...(typeof last.startedAt === "number" ? { durationMs: Math.max(0, now - last.startedAt) } : {})
      };
      return next;
    }
    next.push({ kind: "thinking", title: text.slice(0, MAX_THINKING_CHARS), startedAt: now });
    trimActivity(next, maxItems);
    return next;
  }

  const toolId = typeof evData.toolId === "string" ? evData.toolId : undefined;
  const detail = typeof evData.toolDetail === "string" ? evData.toolDetail : undefined;
  const toolStatus =
    evData.toolStatus === "running" || evData.toolStatus === "done" || evData.toolStatus === "error"
      ? evData.toolStatus
      : undefined;
  const durationMs =
    typeof evData.toolDurationMs === "number" ? evData.toolDurationMs : undefined;
  const outputPreview = typeof evData.toolOutput === "string" ? evData.toolOutput : undefined;

  if (toolStatus === "done" || toolStatus === "error") {
    let matchIdx = -1;
    if (toolId) {
      matchIdx = next.findIndex((a) => a.kind === "tool" && a.id === toolId);
    } else if (text && text !== "tool_result") {
      for (let i = next.length - 1; i >= 0; i -= 1) {
        if (next[i]!.kind === "tool" && next[i]!.title === text && next[i]!.status === "running") {
          matchIdx = i;
          break;
        }
      }
    }
    if (matchIdx >= 0) {
      next[matchIdx] = {
        ...next[matchIdx]!,
        status: toolStatus,
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(outputPreview ? { outputPreview } : {})
      };
      return next;
    }
  }

  if (!text || text === "tool_result") return cur;
  // "Running" again for a step that is already listed is not a new step.
  if (toolId && next.some((a) => a.kind === "tool" && a.id === toolId)) return cur;

  next.push({
    ...(toolId ? { id: toolId } : {}),
    kind: "tool",
    title: text,
    ...(detail ? { detail } : {}),
    status: toolStatus ?? "running",
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(outputPreview ? { outputPreview } : {})
  });
  trimActivity(next, maxItems);
  return next;
}

interface ActivityEntry {
  key: string;
  items: AgentActivityItem[];
  inspectionPaths?: string[];
}

export function groupToolActivity(activity: AgentActivityItem[]): ActivityEntry[] {
  const entries: ActivityEntry[] = [];
  for (const [index, item] of activity.entries()) {
    const key = item.id ?? String(item.startedAt ?? index);
    const detail = item.detail?.trim() ?? "";
    const readOnly = item.kind === "tool" && ["read", "search", "web"].includes(classifyStep(item));
    if (!readOnly) {
      entries.push({ key, items: [item] });
      continue;
    }

    const previous = entries.at(-1);
    const cluster = previous?.inspectionPaths
      ? previous
      : { key, items: [], inspectionPaths: [] };
    if (cluster !== previous) entries.push(cluster);
    cluster.items.push(item);
    const paths = cluster.inspectionPaths!;
    if (detail && /^(?:read|view)(?:$|[_ -])/i.test(item.title) && !paths.includes(detail)) {
      paths.push(detail);
    }
  }
  return entries;
}

export interface StreamReduceResult {
  msg: ThreadMessage;
  liveContextUsage?: ThreadContextUsage;
  worktreeBranch?: string;
  gitDirty?: boolean;
  error?: string;
}

function parseContextUsage(
  raw: unknown,
  agentFallback: string | null | undefined
): { ctx: ContextWindowUsage; threadCtx: ThreadContextUsage } | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const u = raw as Record<string, unknown>;
  if (typeof u.usedTokens !== "number" || !Number.isFinite(u.usedTokens)) return undefined;
  const ctx: ContextWindowUsage = {
    usedTokens: u.usedTokens,
    ...(typeof u.contextWindow === "number" && u.contextWindow > 0
      ? { contextWindow: u.contextWindow }
      : {}),
    ...(typeof u.outputTokens === "number" ? { outputTokens: u.outputTokens } : {}),
    ...(typeof u.cacheReadTokens === "number" ? { cacheReadTokens: u.cacheReadTokens } : {}),
    ...(typeof u.cacheCreationTokens === "number"
      ? { cacheCreationTokens: u.cacheCreationTokens }
      : {}),
    ...(typeof u.model === "string" ? { model: u.model } : {}),
    source: typeof u.source === "string" ? u.source : (agentFallback ?? "agent")
  };
  const threadCtxRaw: ThreadContextUsage = {
    usedTokens: ctx.usedTokens,
    contextWindow: ctx.contextWindow ?? null,
    outputTokens: ctx.outputTokens ?? null,
    cacheReadTokens: ctx.cacheReadTokens ?? null,
    cacheCreationTokens: ctx.cacheCreationTokens ?? null,
    model: ctx.model ?? null,
    agent: ctx.source || agentFallback || "claude",
    updatedAt: new Date().toISOString()
  };
  const threadCtx = sanitizeContextUsageClient(
    threadCtxRaw,
    threadCtxRaw.agent,
    threadCtxRaw.model
  );
  if (!threadCtx) return undefined;
  return { ctx, threadCtx };
}

const HUB_QUESTIONS_LANGUAGE = "hub-questions";
const FENCE_LINE = /^[ ]{0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/gm;

/** Keeps streamed choices out of the prose renderer until the server sends the question card. */
export function maskStreamingHubQuestions(
  content: string,
  isStreaming: boolean
): { displayText: string; preparingQuestions: boolean } {
  if (!isStreaming || !content.includes("`")) {
    return { displayText: content, preparingQuestions: false };
  }

  let fence: { marker: string; questions: boolean; start: number } | undefined;
  const visible: string[] = [];
  let cursor = 0;

  for (const match of content.matchAll(FENCE_LINE)) {
    const [line, marker = "", info = ""] = match;
    const start = match.index;
    if (fence) {
      if (marker[0] !== fence.marker[0] || marker.length < fence.marker.length || info.trim()) continue;
      if (fence.questions) {
        visible.push(content.slice(cursor, fence.start));
        cursor = start + line.length;
      }
      fence = undefined;
      continue;
    }
    if (marker[0] === "`" && info.includes("`")) continue;

    const language = info.trim().toLowerCase();
    const partial = start + line.length === content.length && language.length > 0 &&
      HUB_QUESTIONS_LANGUAGE.startsWith(language);
    const questions = marker[0] === "`" && (language === HUB_QUESTIONS_LANGUAGE || partial);
    fence = { marker, questions, start };
  }

  if (fence?.questions) {
    visible.push(content.slice(cursor, fence.start));
  } else if (visible.length > 0) {
    visible.push(content.slice(cursor));
  }

  return visible.length > 0
    ? { displayText: visible.join("").trimEnd(), preparingQuestions: true }
    : { displayText: content, preparingQuestions: false };
}

const ACTIVITY_EVENTS = new Set<StreamEvent["type"]>([
  "run", "start", "route", "thinking", "tool", "delta", "narration", "todos", "context", "done", "error"
]);

export function applyStreamEventToMessage(
  msg: ThreadMessage,
  ev: StreamEvent,
  receivedAt = Date.now()
): StreamReduceResult {
  if (ev.type === "outputs" && Array.isArray(ev.data.outputs)) {
    return { msg: { ...msg, metadata: { ...msg.metadata, outputs: ev.data.outputs as RunOutputRecord[], outputTotals: ev.data.outputTotals as OutputTotals | undefined } } };
  }
  if (ev.type === "handoff.seam.prepared") {
    const { syncMode, decisionReason, intent } = ev.data;
    if (
      (syncMode !== "fresh_ledger" && syncMode !== "resume_delta") ||
      typeof decisionReason !== "string" ||
      (intent !== "continue" && intent !== "critique" && intent !== "unstick")
    ) return { msg };
    const provenance = (ev.data.provenance ?? {}) as Record<string, unknown>;
    const budget = (ev.data.budget ?? {}) as Record<string, unknown>;
    const handoff: NonNullable<MessageMetadata["handoff"]> = {
      syncMode,
      decisionReason,
      intent,
      ...(typeof provenance.fromAgent === "string" || provenance.fromAgent === null ? { fromAgent: provenance.fromAgent } : {}),
      ...(typeof provenance.toAgent === "string" ? { toAgent: provenance.toAgent } : {}),
      ...(typeof provenance.turnSeq === "number" ? { turnSeq: provenance.turnSeq } : {}),
      ...(typeof budget.estimatedTokens === "number" ? { estimatedTokens: budget.estimatedTokens } : {}),
      ...(ev.data.fellBack === true ? { fellBack: true } : {})
    };
    return { msg: { ...msg, metadata: { ...msg.metadata, handoff } } };
  }

  if (ev.type === "reconnecting") {
    return { msg: { ...msg, metadata: { ...msg.metadata, lostAt: msg.metadata?.lostAt ?? receivedAt } } };
  }
  if (msg.metadata?.lostAt !== undefined) msg = { ...msg, metadata: { ...msg.metadata, lostAt: undefined } };
  if (ev.type === "reconnected") return { msg };
  if (ev.type === "ci") {
    const seen = parseCi(ev.data);
    if (!seen) return { msg };
    const ci = acceptCi(msg.metadata?.ci, { ...seen, observedAt: receivedAt });
    return { msg: ci === msg.metadata?.ci ? msg : { ...msg, metadata: { ...msg.metadata, ci } } };
  }

  if (ACTIVITY_EVENTS.has(ev.type)) {
    msg = { ...msg, metadata: { ...msg.metadata, lastEventAt: receivedAt } };
  }
  // Only the model's own events move the waiting line (C4): the hub's run, route and
  // narration events would hide a stalled model.
  const progress = replyProgress(msg.metadata ?? undefined, ev.type, ev.data, receivedAt, msg.content.length);
  if (progress) msg = { ...msg, metadata: { ...msg.metadata, ...progress } };
  if (ev.type === "done" || ev.type === "error" || ev.type === "end") {
    msg = { ...msg, metadata: { ...msg.metadata, streamEnded: true } };
  }
  if (ev.type === "done" || ev.type === "error") {
    const elapsed = receivedAt - Date.parse(msg.createdAt);
    if (Number.isFinite(elapsed) && elapsed >= 0) {
      msg = { ...msg, metadata: { ...msg.metadata, activityDurationMs: elapsed } };
    }
  }
  if (ev.type === "route") {
    const routedAgent = typeof ev.data.agentId === "string" ? ev.data.agentId : msg.agent;
    const reason = typeof ev.data.reason === "string" ? ev.data.reason : undefined;
    const model = typeof ev.data.model === "string" ? ev.data.model : undefined;
    const effort = typeof ev.data.effort === "string" ? ev.data.effort : undefined;
    const personaId = typeof ev.data.personaId === "string" ? ev.data.personaId : undefined;
    const personaHandle =
      typeof ev.data.personaHandle === "string" ? ev.data.personaHandle : undefined;
    const personaRole = typeof ev.data.personaRole === "string" ? ev.data.personaRole : undefined;
    return {
      msg: {
        ...msg,
        agent: routedAgent,
        metadata: {
          ...msg.metadata,
          ...(reason ? { routeReason: reason } : {}),
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
          ...(personaId ? { personaId } : {}),
          ...(personaHandle ? { personaHandle } : {}),
          ...(personaRole ? { personaRole } : {})
        }
      }
    };
  }

  if (ev.type === "start") {
    const model = typeof ev.data.model === "string" ? ev.data.model : undefined;
    if (!model) return { msg };
    return {
      msg: {
        ...msg,
        metadata: { ...msg.metadata, model }
      }
    };
  }

  if (ev.type === "context") {
    const parsed = parseContextUsage(
      ev.data.contextUsage,
      typeof ev.data.agent === "string" ? ev.data.agent : msg.agent
    );
    if (!parsed) return { msg };
    return {
      msg: {
        ...msg,
        metadata: {
          ...msg.metadata,
          contextUsage: parsed.ctx,
          ...(parsed.ctx.model ? { model: parsed.ctx.model } : {})
        }
      },
      liveContextUsage: parsed.threadCtx
    };
  }

  if (ev.type === "git_dirty") {
    return { msg, gitDirty: true };
  }

  if (ev.type === "narration") {
    const text = typeof ev.data.text === "string" ? ev.data.text.trim() : "";
    if (!text) return { msg };
    const entry = {
      text,
      ...(typeof ev.data.phase === "string" && ev.data.phase ? { phase: ev.data.phase } : {}),
      at: typeof ev.data.at === "string" && ev.data.at ? ev.data.at : new Date().toISOString()
    };
    const cur = Array.isArray(msg.metadata?.narrations) ? msg.metadata.narrations : [];
    const next = [...cur, entry].slice(-12);
    return {
      msg: {
        ...msg,
        metadata: {
          ...msg.metadata,
          narrations: next
        }
      }
    };
  }

  if (ev.type === "todos") {
    const todos = Array.isArray(ev.data.todos) ? (ev.data.todos as PlanTodoItem[]) : null;
    if (!todos || todos.length === 0) return { msg };
    return {
      msg: {
        ...msg,
        metadata: {
          ...msg.metadata,
          todos
        }
      }
    };
  }

  if (ev.type === "thinking" || ev.type === "tool") {
    const curActivity = Array.isArray(msg.metadata?.activity) ? msg.metadata.activity : [];
    const nextActivity = upsertActivityItem(curActivity, ev.data, ev.type, MAX_ACTIVITY_ITEMS, receivedAt);
    const parsedCtx = parseContextUsage(ev.data.contextUsage, msg.agent);
    if (nextActivity === curActivity && !parsedCtx) return { msg };
    return {
      msg: {
        ...msg,
        metadata: {
          ...msg.metadata,
          activity: nextActivity,
          ...(parsedCtx ? { contextUsage: parsedCtx.ctx } : {})
        }
      },
      ...(parsedCtx ? { liveContextUsage: parsedCtx.threadCtx } : {})
    };
  }

  if (ev.type === "delta") {
    const chunk = typeof ev.data.text === "string" ? ev.data.text : "";
    const parsedCtx = parseContextUsage(ev.data.contextUsage, msg.agent);
    if (!chunk && !parsedCtx) return { msg };
    return {
      msg: {
        ...msg,
        content: chunk ? msg.content + chunk : msg.content,
        ...(parsedCtx
          ? {
              metadata: {
                ...msg.metadata,
                contextUsage: parsedCtx.ctx
              }
            }
          : {})
      },
      ...(parsedCtx ? { liveContextUsage: parsedCtx.threadCtx } : {})
    };
  }

  if (ev.type === "message" || ev.type === "done") {
    const txt = typeof ev.data.text === "string" ? ev.data.text : "";
    let nextContent = msg.content;
    if (ev.type === "message" && txt) {
      nextContent = nextContent
        ? nextContent.endsWith("\n\n")
          ? `${nextContent}${txt}`
          : `${nextContent.replace(/\n?$/, "\n")}\n${txt}`
        : txt;
    } else if (ev.type === "done" && txt.trim().length > 0) {
      nextContent = txt;
    }

    const changedFiles = Array.isArray(ev.data.changedFiles)
      ? (ev.data.changedFiles as NonNullable<ThreadMessage["metadata"]>["changedFiles"])
      : undefined;
    const review = ev.data.review && typeof ev.data.review === "object"
      ? (ev.data.review as NonNullable<ThreadMessage["metadata"]>["review"])
      : undefined;
    const worktreeBranch =
      typeof ev.data.worktreeBranch === "string" ? ev.data.worktreeBranch : undefined;
    const evOutputs = Array.isArray(ev.data.outputs)
      ? (ev.data.outputs as RunOutputRecord[])
      : undefined;
    const evQuestions = Array.isArray(ev.data.questions)
      ? (ev.data.questions as InteractiveQuestion[])
      : undefined;
    const evTodos = Array.isArray(ev.data.todos) ? (ev.data.todos as PlanTodoItem[]) : undefined;
    const evSummary =
      ev.type === "done" && ev.data.runSummary && typeof ev.data.runSummary === "object"
        ? (ev.data.runSummary as RunSummaryData)
        : undefined;
    const evKickoffPlan =
      ev.type === "done" && ev.data.kickoffPlan && typeof ev.data.kickoffPlan === "object"
        ? (ev.data.kickoffPlan as KickoffPlanData)
        : undefined;
    const model = typeof ev.data.model === "string" ? ev.data.model : undefined;
    const effort = typeof ev.data.effort === "string" ? ev.data.effort : undefined;
    const serverMessageId =
      ev.type === "done" && typeof ev.data.messageId === "string" && ev.data.messageId
        ? ev.data.messageId
        : undefined;
    const parsedCtx = parseContextUsage(ev.data.contextUsage, msg.agent);

    return {
      msg: {
        ...msg,
        ...(serverMessageId ? { id: serverMessageId, clientKey: msg.clientKey ?? msg.id } : {}),
        content: nextContent,
        metadata: {
          ...msg.metadata,
          ...(changedFiles ? { changedFiles } : {}),
          ...(review ? { review } : {}),
          ...(worktreeBranch ? { worktreeBranch } : {}),
          ...(evOutputs ? { outputs: evOutputs, outputTotals: ev.data.outputTotals as OutputTotals | undefined } : {}),
          ...(evQuestions ? { questions: evQuestions } : {}),
          ...(evTodos ? { todos: evTodos } : {}),
          ...(evSummary ? { runSummary: evSummary } : {}),
          ...(evKickoffPlan ? { kickoffPlan: evKickoffPlan } : {}),
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
          ...(parsedCtx ? { contextUsage: parsedCtx.ctx } : {})
        }
      },
      ...(parsedCtx ? { liveContextUsage: parsedCtx.threadCtx } : {}),
      ...(worktreeBranch ? { worktreeBranch } : {})
    };
  }

  if (ev.type === "pending") {
    const txt = String(ev.data.text ?? "");
    const grokRequestId =
      typeof ev.data.conversationId === "string" ? ev.data.conversationId : undefined;
    const resultPath = typeof ev.data.resultPath === "string" ? ev.data.resultPath : undefined;
    const packedPrompt =
      typeof ev.data.packedPrompt === "string" ? ev.data.packedPrompt : undefined;
    const personaRaw =
      ev.data.persona && typeof ev.data.persona === "object" && !Array.isArray(ev.data.persona)
        ? (ev.data.persona as Record<string, unknown>)
        : null;
    const personaId = typeof personaRaw?.id === "string" ? personaRaw.id : undefined;
    const personaHandle =
      typeof personaRaw?.handle === "string" ? personaRaw.handle : undefined;
    const personaRole = typeof personaRaw?.role === "string" ? personaRaw.role : undefined;
    return {
      msg: {
        ...msg,
        content: txt,
        metadata: {
          ...msg.metadata,
          pending: true,
          grokRequestId,
          resultPath,
          packedPrompt,
          ...(personaId ? { personaId } : {}),
          ...(personaHandle ? { personaHandle } : {}),
          ...(personaRole ? { personaRole } : {})
        }
      }
    };
  }

  if (ev.type === "error") {
    const errText = String(ev.data.error ?? "Agent error");
    return {
      msg: {
        ...msg,
        metadata: {
          ...msg.metadata,
          error: errText
        }
      },
      error: errText
    };
  }

  return { msg };
}
