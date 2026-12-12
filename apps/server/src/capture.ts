import {
  endSession,
  parseStateMarkdown,
  type AdrResult,
  type AgentAdapter,
  type LayeredContextStore,
  type SessionSummary,
  type WorkspaceContextSummary
} from "@luka-ai-hub/core";
import type { HubDatabase, MessageRecord, WorkspaceRecord } from "./db.js";

export type CaptureKind = "idea" | "adr" | "state";

export interface CaptureRequestBody {
  kind?: string;
  workspaceId?: string;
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
}

export interface CaptureResponsePayload {
  kind: CaptureKind;
  workspaceId: string;
  assisted: boolean;
  distilledBy?: string;
  idea?: { path: string; filename: string };
  adr?: AdrResult;
  state?: string;
  summary: WorkspaceContextSummary;
}

export class CaptureHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "CaptureHttpError";
  }
}

export interface ResolvedWorkspaceContext {
  workspace: WorkspaceRecord;
  store: LayeredContextStore;
}

/**
 * Extracts a plain JSON object from raw or markdown-fenced model output.
 */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  const tryParse = (raw: string): Record<string, unknown> | null => {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fall through to brace slicing
    }
    return null;
  };

  const direct = tryParse(candidate);
  if (direct) return direct;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParse(candidate.slice(firstBrace, lastBrace + 1));
  }
  return null;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

function dedupeMerge(existing: string[], incoming: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...existing, ...incoming]) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function deriveTitleFromText(text: string): string {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const clean = line.replace(/^#+\s*/, "").replace(/^[-*]\s+/, "").trim();
    if (!clean) continue;
    return clean.length > 80 ? `${clean.slice(0, 77)}...` : clean;
  }
  return "";
}

function parseAdrSections(text: string): {
  title?: string;
  context?: string;
  decision?: string;
  consequences?: string;
} {
  const headingMatch = text.match(/^#\s+(.+)$/m);
  const title = headingMatch?.[1]?.replace(/^\d{4}\.\s*/, "").trim();

  const sections: Record<string, string[]> = {};
  let current: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const h2 = rawLine.trim().match(/^##\s+(.+)$/);
    if (h2) {
      current = h2[1].trim().toLowerCase();
      sections[current] ??= [];
      continue;
    }
    if (current) {
      sections[current].push(rawLine);
    }
  }

  return {
    title: title || undefined,
    context: sections.context?.join("\n").trim() || undefined,
    decision: sections.decision?.join("\n").trim() || undefined,
    consequences: sections.consequences?.join("\n").trim() || undefined
  };
}

function buildSourceTranscript(
  messages: MessageRecord[],
  messageId: string | undefined,
  extraContent: string | undefined
): { sourceText: string; sourceAgent?: string } {
  const parts: string[] = [];
  let sourceAgent: string | undefined;

  if (messageId) {
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx === -1) {
      throw new CaptureHttpError(404, `Unknown message: ${messageId}`);
    }
    const target = messages[idx];
    if (idx > 0 && messages[idx - 1].role === "user") {
      parts.push(`[user]: ${messages[idx - 1].content}`);
    }
    const speaker = target.agent ? `${target.role}/${target.agent}` : target.role;
    parts.push(`[${speaker}]: ${target.content}`);
    sourceAgent = target.agent ?? undefined;
  } else if (messages.length > 0) {
    const recent = messages.slice(-20);
    for (const msg of recent) {
      const speaker = msg.agent ? `${msg.role}/${msg.agent}` : msg.role;
      parts.push(`[${speaker}]: ${msg.content}`);
      if (msg.role === "assistant" && msg.agent) {
        sourceAgent = msg.agent;
      }
    }
  }

  if (extraContent?.trim()) {
    parts.push(extraContent.trim());
  }

  return {
    sourceText: parts.join("\n\n").trim(),
    sourceAgent
  };
}

async function selectDistillationAdapter(opts: {
  requestedAgent?: string;
  preferredAgents: Array<string | undefined>;
  adapterMap: Map<string, AgentAdapter>;
}): Promise<AgentAdapter> {
  if (opts.requestedAgent) {
    const explicit = opts.adapterMap.get(opts.requestedAgent);
    if (!explicit) {
      throw new CaptureHttpError(404, `Unknown agent: ${opts.requestedAgent}`);
    }
    if (explicit.stub) {
      throw new CaptureHttpError(
        400,
        `Agent-assisted capture requires a non-stub adapter; "${opts.requestedAgent}" is a stub`
      );
    }
    const ok = await explicit.available().catch(() => false);
    if (!ok) {
      throw new CaptureHttpError(400, `Agent "${opts.requestedAgent}" is not available`);
    }
    return explicit;
  }

  const seen = new Set<string>();
  const candidates: AgentAdapter[] = [];
  for (const id of opts.preferredAgents) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const adapter = opts.adapterMap.get(id);
    if (adapter) candidates.push(adapter);
  }
  for (const adapter of opts.adapterMap.values()) {
    if (!seen.has(adapter.id)) {
      seen.add(adapter.id);
      candidates.push(adapter);
    }
  }

  for (const candidate of candidates) {
    if (candidate.stub) continue;
    const ok = await candidate.available().catch(() => false);
    if (ok) return candidate;
  }

  throw new CaptureHttpError(
    400,
    "Agent-assisted capture requires an available non-stub adapter"
  );
}

function buildDistillationPrompt(opts: {
  kind: CaptureKind;
  sourceText: string;
  existingState: string;
  hints: CaptureRequestBody;
}): string {
  const schemaInstruction =
    opts.kind === "idea"
      ? 'Return ONLY a JSON object with keys: {"title": string, "body": string}.'
      : opts.kind === "adr"
        ? 'Return ONLY a JSON object with keys: {"title": string, "context": string, "decision": string, "consequences": string}.'
        : 'Return ONLY a JSON object with keys: {"done": string[], "inFlight": string[], "next": string[], "openQuestions": string[]}.';

  const hintLines: string[] = [];
  if (opts.hints.title) hintLines.push(`Hint title: ${opts.hints.title}`);
  if (opts.hints.context) hintLines.push(`Hint context: ${opts.hints.context}`);
  if (opts.hints.decision) hintLines.push(`Hint decision: ${opts.hints.decision}`);
  if (opts.hints.consequences) hintLines.push(`Hint consequences: ${opts.hints.consequences}`);

  return [
    `Distill the following conversation/notes into a clean ${opts.kind.toUpperCase()} record.`,
    schemaInstruction,
    "Do not include markdown prose outside the JSON object.",
    opts.kind === "state" && opts.existingState.trim()
      ? `\nExisting STATE.md:\n${opts.existingState.trim()}`
      : "",
    hintLines.length > 0 ? `\nUser hints:\n${hintLines.join("\n")}` : "",
    opts.sourceText ? `\nSource material:\n${opts.sourceText}` : ""
  ]
    .filter(Boolean)
    .join("\n");
}

export async function handleContextCapture(opts: {
  body: CaptureRequestBody;
  db: HubDatabase;
  resolveWorkspaceContext: (workspaceId?: string) => ResolvedWorkspaceContext;
  adapterMap: Map<string, AgentAdapter>;
}): Promise<{ status: 200 | 201; payload: CaptureResponsePayload }> {
  const { body, db, resolveWorkspaceContext, adapterMap } = opts;
  const kind = body.kind;
  if (kind !== "idea" && kind !== "adr" && kind !== "state") {
    throw new CaptureHttpError(400, "kind must be 'idea', 'adr', or 'state'");
  }

  const thread = body.threadId ? db.getThread(body.threadId) : null;
  if (body.threadId && !thread) {
    throw new CaptureHttpError(404, `Unknown thread: ${body.threadId}`);
  }
  if (body.messageId && !body.threadId) {
    throw new CaptureHttpError(400, "threadId is required when messageId is provided");
  }

  const resolvedWorkspaceId = body.workspaceId ?? thread?.workspaceId ?? "global";
  const { workspace, store } = resolveWorkspaceContext(resolvedWorkspaceId);

  const messages = thread ? db.listMessages(thread.id) : [];
  const { sourceText, sourceAgent } = buildSourceTranscript(
    messages,
    body.messageId,
    body.content
  );

  if (body.assist) {
    const hasStructuredHints = Boolean(
      body.title?.trim() ||
        body.body?.trim() ||
        body.context?.trim() ||
        body.decision?.trim() ||
        (Array.isArray(body.done) && body.done.length > 0) ||
        (Array.isArray(body.inFlight) && body.inFlight.length > 0) ||
        (Array.isArray(body.next) && body.next.length > 0) ||
        (Array.isArray(body.openQuestions) && body.openQuestions.length > 0)
    );
    if (!sourceText && !hasStructuredHints) {
      throw new CaptureHttpError(
        400,
        "Agent-assisted capture requires threadId, messageId, content, or structured hints"
      );
    }

    const adapter = await selectDistillationAdapter({
      requestedAgent: body.agent?.trim() || undefined,
      preferredAgents: [thread?.activeAgent, workspace.defaultAgent],
      adapterMap
    });

    const [bundleResult, existingState] = await Promise.all([
      store.buildContextBundleWithMeta(),
      kind === "state" ? store.readState() : Promise.resolve("")
    ]);

    const prompt = buildDistillationPrompt({
      kind,
      sourceText,
      existingState,
      hints: body
    });

    const startedAt = Date.now();
    const response = await adapter.send({
      prompt,
      context: bundleResult.bundle,
      cwd: workspace.kind === "repo" ? workspace.path : undefined
    });
    const durationMs = Date.now() - startedAt;

    db.recordUsage({
      threadId: thread?.id ?? null,
      workspaceId: workspace.id,
      agent: adapter.id,
      status: response.error
        ? /429|rate.?limit|quota/i.test(response.error)
          ? "rate_limited"
          : "error"
        : "ok",
      contextChars: bundleResult.usedChars,
      outputChars: response.text?.length ?? 0,
      durationMs,
      detail: response.error ?? "capture:assist",
      kind: "capture",
      ...(response.requests ? { requests: response.requests } : {})
    });

    if (response.error) {
      throw new CaptureHttpError(502, `Agent distillation failed: ${response.error}`);
    }

    const parsed = extractJsonObject(response.text);
    if (!parsed) {
      throw new CaptureHttpError(
        502,
        "Agent distillation did not return valid structured JSON"
      );
    }

    if (kind === "idea") {
      const title =
        body.title?.trim() ||
        (typeof parsed.title === "string" ? parsed.title.trim() : "");
      const ideaBody =
        body.body?.trim() ||
        (typeof parsed.body === "string" ? parsed.body.trim() : "");
      if (!title || !ideaBody) {
        throw new CaptureHttpError(
          502,
          "Agent distillation JSON for idea must include non-empty title and body"
        );
      }
      const idea = await store.appendIdea({
        agent: sourceAgent || adapter.id,
        title,
        body: ideaBody
      });
      return {
        status: 201,
        payload: {
          kind,
          workspaceId: workspace.id,
          assisted: true,
          distilledBy: adapter.id,
          idea,
          summary: await store.getSummary()
        }
      };
    }

    if (kind === "adr") {
      const title =
        body.title?.trim() ||
        (typeof parsed.title === "string" ? parsed.title.trim() : "");
      const decision =
        body.decision?.trim() ||
        (typeof parsed.decision === "string" ? parsed.decision.trim() : "");
      const context =
        body.context?.trim() ||
        (typeof parsed.context === "string" ? parsed.context.trim() : "") ||
        sourceText ||
        "Captured from hub thread.";
      const consequences =
        body.consequences?.trim() ||
        (typeof parsed.consequences === "string" ? parsed.consequences.trim() : "") ||
        "None noted.";
      if (!title || !decision) {
        throw new CaptureHttpError(
          502,
          "Agent distillation JSON for adr must include non-empty title and decision"
        );
      }
      const adr = await store.addAdr({ title, context, decision, consequences });
      return {
        status: 201,
        payload: {
          kind,
          workspaceId: workspace.id,
          assisted: true,
          distilledBy: adapter.id,
          adr,
          summary: await store.getSummary()
        }
      };
    }

    // kind === "state"
    let summaryPayload: SessionSummary = {
      done: Array.isArray(body.done) ? toStringArray(body.done) : toStringArray(parsed.done),
      inFlight: Array.isArray(body.inFlight)
        ? toStringArray(body.inFlight)
        : toStringArray(parsed.inFlight),
      next: Array.isArray(body.next) ? toStringArray(body.next) : toStringArray(parsed.next),
      openQuestions: Array.isArray(body.openQuestions)
        ? toStringArray(body.openQuestions)
        : toStringArray(parsed.openQuestions)
    };
    if (body.mergeState) {
      const prev = parseStateMarkdown(existingState);
      summaryPayload = {
        done: dedupeMerge(prev.done, summaryPayload.done),
        inFlight: dedupeMerge(prev.inFlight, summaryPayload.inFlight),
        next: dedupeMerge(prev.next, summaryPayload.next),
        openQuestions: dedupeMerge(prev.openQuestions, summaryPayload.openQuestions)
      };
    }
    const result = await endSession(store, summaryPayload);
    return {
      status: 200,
      payload: {
        kind,
        workspaceId: workspace.id,
        assisted: true,
        distilledBy: adapter.id,
        state: result.state,
        summary: await store.getSummary()
      }
    };
  }

  // Direct / heuristic mode
  if (kind === "idea") {
    const title = body.title?.trim() || deriveTitleFromText(sourceText);
    const ideaBody = body.body?.trim() || sourceText;
    if (!title || !ideaBody) {
      throw new CaptureHttpError(
        400,
        "Direct idea capture requires title/body or non-empty content/thread source"
      );
    }
    const idea = await store.appendIdea({
      agent: body.agent?.trim() || sourceAgent || "user",
      title,
      body: ideaBody
    });
    return {
      status: 201,
      payload: {
        kind,
        workspaceId: workspace.id,
        assisted: false,
        idea,
        summary: await store.getSummary()
      }
    };
  }

  if (kind === "adr") {
    const parsedFromText = parseAdrSections(sourceText);
    const title = body.title?.trim() || parsedFromText.title || "";
    const decision = body.decision?.trim() || parsedFromText.decision || "";
    const context =
      body.context?.trim() ||
      parsedFromText.context ||
      sourceText ||
      "Captured from hub thread.";
    const consequences =
      body.consequences?.trim() || parsedFromText.consequences || "None noted.";
    if (!title || !decision) {
      throw new CaptureHttpError(
        400,
        "Direct ADR capture requires title and decision (either in payload or ## Decision section)"
      );
    }
    const adr = await store.addAdr({ title, context, decision, consequences });
    return {
      status: 201,
      payload: {
        kind,
        workspaceId: workspace.id,
        assisted: false,
        adr,
        summary: await store.getSummary()
      }
    };
  }

  // kind === "state"
  const hasExplicitArrays =
    Array.isArray(body.done) ||
    Array.isArray(body.inFlight) ||
    Array.isArray(body.next) ||
    Array.isArray(body.openQuestions);

  if (!hasExplicitArrays && !sourceText) {
    throw new CaptureHttpError(
      400,
      "Direct state capture requires done/inFlight/next/openQuestions arrays or STATE markdown content"
    );
  }

  const parsedTextState = parseStateMarkdown(sourceText);
  let nextState: SessionSummary = hasExplicitArrays
    ? {
        done: toStringArray(body.done),
        inFlight: toStringArray(body.inFlight),
        next: toStringArray(body.next),
        openQuestions: toStringArray(body.openQuestions)
      }
    : {
        done: parsedTextState.done,
        inFlight: parsedTextState.inFlight,
        next: parsedTextState.next,
        openQuestions: parsedTextState.openQuestions
      };

  if (body.mergeState) {
    const existingRaw = await store.readState();
    const prev = parseStateMarkdown(existingRaw);
    nextState = {
      done: dedupeMerge(prev.done, nextState.done),
      inFlight: dedupeMerge(prev.inFlight, nextState.inFlight),
      next: dedupeMerge(prev.next, nextState.next),
      openQuestions: dedupeMerge(prev.openQuestions, nextState.openQuestions)
    };
  }

  const result = await endSession(store, nextState);
  return {
    status: 200,
    payload: {
      kind,
      workspaceId: workspace.id,
      assisted: false,
      state: result.state,
      summary: await store.getSummary()
    }
  };
}
