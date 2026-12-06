import type {
  AgentAdapter,
  LayeredContextStore,
  WorkspaceContextSummary
} from "@luka-ai-hub/core";
import { CaptureHttpError, extractJsonObject } from "./capture.js";
import type {
  HubDatabase,
  ReviewItemRecord,
  ThreadRecord,
  WorkspaceRecord
} from "./db.js";

export interface ExtractedLesson {
  title: string;
  lesson: string;
  context?: string;
}

export interface InteractiveQuestionOption {
  label: string;
  reason?: string;
  recommended?: boolean;
}

export interface InteractiveQuestion {
  id: string;
  question: string;
  multiSelect?: boolean;
  options: InteractiveQuestionOption[];
}

export function buildInteractiveQuestionsHint(): string {
  return [
    "=== HUB INTERACTIVE QUESTIONS ===",
    "When brainstorming, clarifying requirements, or presenting a design/product choice, end your reply with a single fenced `hub-questions` JSON block so the hub renders clickable multiple-choice cards for Luka:",
    "```hub-questions",
    "[",
    '  {',
    '    "id": "q1",',
    '    "question": "Short clear question?",',
    '    "multiSelect": false,',
    '    "options": [',
    '      { "label": "Best option", "reason": "Why this is the strongest choice", "recommended": true },',
    '      { "label": "Alternative option", "reason": "When to prefer this instead" }',
    "    ]",
    "  }",
    "]",
    "```",
    "Rules: always include at least one `recommended: true` option listed first with a crisp `reason` explaining why; keep 2–4 concise options per question; omit this block when no decision is needed."
  ].join("\n");
}

/**
 * Builds per-turn prompt instructions for real adapters:
 * 1) Where to save visual/report artifacts (`outputDir`)
 * 2) Optional trailing `hub-lessons` block for after-turn lesson proposals
 * 3) Optional trailing `hub-questions` block for clickable brainstorming/decision cards
 */
export function buildTurnAugmentation(opts: {
  outputDir?: string;
  isIosProject?: boolean;
}): string {
  const parts: string[] = [];

  if (opts.outputDir) {
    const outputLines = [
      "=== HUB RUN OUTPUTS ===",
      `If you generate screenshots, HTML mockups, charts, or standalone reports for Luka to inspect, save them inside: ${opts.outputDir}`,
      "The hub automatically indexes files in that folder as Output cards in this thread and the Outputs panel."
    ];
    if (opts.isIosProject) {
      outputLines.push(
        `For iOS Simulator verification, save screenshots directly there (for example: xcrun simctl io booted screenshot "${opts.outputDir}/simulator.png").`
      );
    }
    parts.push(outputLines.join("\n"));
  }

  parts.push(
    [
      "=== HUB LESSON PROPOSALS ===",
      "If this turn reveals a reusable technical rule, pitfall, or workflow lesson worth remembering for future turns, append a single fenced block at the very end of your reply:",
      "```hub-lessons",
      '[{"title": "Short lesson title", "lesson": "Clear actionable rule", "context": "Brief why/where"}]',
      "```",
      "Only include this block when you have a genuinely useful lesson; otherwise omit it completely."
    ].join("\n")
  );

  parts.push(buildInteractiveQuestionsHint());

  return parts.join("\n\n");
}

function normalizeQuestionOption(raw: unknown): InteractiveQuestionOption | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const recMatch = trimmed.match(/^(?:\(Recommended\)|\[Recommended\])\s*(.+)$/i);
    if (recMatch) {
      return { label: recMatch[1].trim(), recommended: true };
    }
    return { label: trimmed };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawLabel = typeof obj.label === "string" ? obj.label.trim() : "";
  if (!rawLabel) return null;
  const recPrefix = rawLabel.match(/^(?:\(Recommended\)|\[Recommended\])\s*(.+)$/i);
  const label = recPrefix ? recPrefix[1].trim() : rawLabel;
  const reason = typeof obj.reason === "string" && obj.reason.trim() ? obj.reason.trim() : undefined;
  const recommended = Boolean(obj.recommended) || Boolean(recPrefix);
  return {
    label,
    ...(reason ? { reason } : {}),
    ...(recommended ? { recommended: true } : {})
  };
}

/**
 * Parses and strips any `hub-questions` fenced JSON block from an assistant reply.
 * Never throws on malformed blocks; invalid blocks are preserved verbatim.
 */
export function extractHubQuestions(text: string): {
  cleanedText: string;
  questions: InteractiveQuestion[];
} {
  if (!text) return { cleanedText: "", questions: [] };

  const blockRe = /```hub-questions\s*\n([\s\S]*?)\n```/gi;
  const questions: InteractiveQuestion[] = [];
  const validRanges: Array<{ start: number; end: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(text)) !== null) {
    const rawJson = match[1].trim();
    if (!rawJson) {
      validRanges.push({ start: match.index, end: match.index + match[0].length });
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const rawList = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === "object" &&
            Array.isArray((parsed as Record<string, unknown>).questions)
          ? ((parsed as Record<string, unknown>).questions as unknown[])
          : null;

      if (!rawList) continue;

      let extractedAny = false;
      for (const item of rawList) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const obj = item as Record<string, unknown>;
        const qText = typeof obj.question === "string" ? obj.question.trim() : "";
        if (!qText || !Array.isArray(obj.options)) continue;
        const normalizedOpts = obj.options
          .map(normalizeQuestionOption)
          .filter((o): o is InteractiveQuestionOption => Boolean(o));
        if (normalizedOpts.length < 2) continue;

        // Always keep recommended options first while preserving relative order.
        const sortedOpts = [
          ...normalizedOpts.filter((o) => o.recommended),
          ...normalizedOpts.filter((o) => !o.recommended)
        ];

        const id =
          typeof obj.id === "string" && obj.id.trim()
            ? obj.id.trim()
            : `q${questions.length + 1}`;
        questions.push({
          id,
          question: qText,
          ...(obj.multiSelect === true ? { multiSelect: true } : {}),
          options: sortedOpts
        });
        extractedAny = true;
      }

      if (extractedAny || rawList.length === 0) {
        validRanges.push({ start: match.index, end: match.index + match[0].length });
      }
    } catch {
      // Malformed JSON: keep original text intact.
    }
  }

  if (validRanges.length === 0) {
    return { cleanedText: text, questions };
  }

  let cleaned = "";
  let cursor = 0;
  for (const range of validRanges) {
    cleaned += text.slice(cursor, range.start);
    cursor = range.end;
  }
  cleaned += text.slice(cursor);
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();

  return { cleanedText: cleaned, questions };
}

/**
 * Parses and strips any trailing `hub-lessons` fenced JSON block from an assistant reply.
 * Never throws on malformed blocks; invalid blocks are left untouched so nothing is lost.
 */
export function extractHubLessons(text: string): {
  cleanedText: string;
  lessons: ExtractedLesson[];
} {
  if (!text) return { cleanedText: "", lessons: [] };

  const blockRe = /```hub-lessons\s*\n([\s\S]*?)\n```/gi;
  const lessons: ExtractedLesson[] = [];
  const validRanges: Array<{ start: number; end: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(text)) !== null) {
    const rawJson = match[1].trim();
    if (!rawJson) {
      validRanges.push({ start: match.index, end: match.index + match[0].length });
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      let extractedAny = false;
      for (const item of list) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const obj = item as Record<string, unknown>;
        const title = typeof obj.title === "string" ? obj.title.trim() : "";
        const lesson = typeof obj.lesson === "string" ? obj.lesson.trim() : "";
        const context = typeof obj.context === "string" ? obj.context.trim() : undefined;
        if (title && lesson) {
          lessons.push({ title, lesson, ...(context ? { context } : {}) });
          extractedAny = true;
        }
      }
      if (extractedAny || (Array.isArray(parsed) && parsed.length === 0)) {
        validRanges.push({ start: match.index, end: match.index + match[0].length });
      }
    } catch {
      // Malformed JSON: preserve original text instead of discarding it silently.
    }
  }

  if (validRanges.length === 0) {
    return { cleanedText: text, lessons };
  }

  let cleaned = "";
  let cursor = 0;
  for (const range of validRanges) {
    cleaned += text.slice(cursor, range.start);
    cursor = range.end;
  }
  cleaned += text.slice(cursor);
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();

  return { cleanedText: cleaned, lessons };
}

async function selectDistillAdapter(opts: {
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
        `Thread distill requires a non-stub adapter; "${opts.requestedAgent}" is a stub`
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

  throw new CaptureHttpError(400, "Thread distill requires an available non-stub adapter");
}

function asNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function distillThread(opts: {
  db: HubDatabase;
  store: LayeredContextStore;
  workspace: WorkspaceRecord;
  thread: ThreadRecord;
  adapterMap: Map<string, AgentAdapter>;
  requestedAgent?: string;
}): Promise<{ items: ReviewItemRecord[]; distilledBy: string }> {
  const messages = opts.db.listMessages(opts.thread.id).slice(-30);
  if (messages.length === 0) {
    throw new CaptureHttpError(400, "Thread has no messages to distill yet");
  }

  const adapter = await selectDistillAdapter({
    requestedAgent: opts.requestedAgent,
    preferredAgents: [opts.thread.activeAgent, "claude", "antigravity"],
    adapterMap: opts.adapterMap
  });

  const [currentDecisions, existingLessons] = await Promise.all([
    opts.store.listDecisions({ status: "current" }),
    opts.store.listLessons()
  ]);

  const transcript = messages
    .map((m) => `[${m.agent ? `${m.role}/${m.agent}` : m.role}]: ${m.content}`)
    .join("\n\n");

  const decisionSummary =
    currentDecisions.length > 0
      ? currentDecisions
          .map((d) => `- id=${d.id} | topic="${d.topic}" | decision="${d.decision}"`)
          .join("\n")
      : "(none)";

  const lessonSummary =
    existingLessons.length > 0
      ? existingLessons
          .slice(0, 20)
          .map((l) => `- ${l.title}: ${l.lesson}`)
          .join("\n")
      : "(none)";

  const prompt = [
    `Distill the thread below for workspace "${opts.workspace.name}" into candidate brain updates.`,
    "Return ONLY valid JSON with this exact shape:",
    "{",
    '  "decisions": [{ "topic": "string", "decision": "string", "why": "string", "supersedes": "existing-decision-id or null", "changeSummary": "string or null" }],',
    '  "ideas": [{ "title": "string", "body": "string" }],',
    '  "lessons": [{ "title": "string", "lesson": "string", "context": "string or null" }]',
    "}",
    "Rules:",
    "- Only propose genuinely new or changed decisions, concrete ideas, or reusable lessons.",
    "- If a decision revises or replaces an existing current decision listed below, set `supersedes` to that decision's exact `id` and summarize why in `changeSummary`.",
    "- Do NOT duplicate unchanged decisions or lessons already listed below.",
    "- Use empty arrays [] for categories with nothing worth saving.",
    "",
    "Existing current decisions:",
    decisionSummary,
    "",
    "Existing lessons:",
    lessonSummary,
    "",
    "Thread transcript:",
    transcript
  ].join("\n");

  const response = await adapter.send({
    prompt,
    cwd: opts.workspace.path,
    executionMode: "ask",
    workspaceName: opts.workspace.name,
    threadId: opts.thread.id
  });

  if (response.error) {
    throw new CaptureHttpError(502, `Thread distill failed (${adapter.id}): ${response.error}`);
  }

  const parsed = extractJsonObject(response.text);
  if (!parsed) {
    throw new CaptureHttpError(502, `Agent (${adapter.id}) returned non-JSON distill output`);
  }

  const created: ReviewItemRecord[] = [];
  const rawDecisions = Array.isArray(parsed.decisions) ? parsed.decisions : [];
  for (const entry of rawDecisions) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const topic = asNonEmptyString(obj.topic);
    const decision = asNonEmptyString(obj.decision);
    const why = asNonEmptyString(obj.why) || "Captured from thread distillation.";
    const supersedes = asNonEmptyString(obj.supersedes) || null;
    const changeSummary = asNonEmptyString(obj.changeSummary) || null;
    if (!topic || !decision) continue;
    created.push(
      opts.db.addReviewItem({
        workspaceId: opts.workspace.id,
        threadId: opts.thread.id,
        kind: "decision",
        origin: "distill",
        title: topic,
        payload: { topic, decision, why, supersedes, changeSummary },
        proposedBy: adapter.id
      })
    );
  }

  const rawIdeas = Array.isArray(parsed.ideas) ? parsed.ideas : [];
  for (const entry of rawIdeas) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const title = asNonEmptyString(obj.title);
    const body = asNonEmptyString(obj.body);
    if (!title || !body) continue;
    created.push(
      opts.db.addReviewItem({
        workspaceId: opts.workspace.id,
        threadId: opts.thread.id,
        kind: "idea",
        origin: "distill",
        title,
        payload: { title, body, agent: adapter.id },
        proposedBy: adapter.id
      })
    );
  }

  const rawLessons = Array.isArray(parsed.lessons) ? parsed.lessons : [];
  for (const entry of rawLessons) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const title = asNonEmptyString(obj.title);
    const lesson = asNonEmptyString(obj.lesson);
    const context = asNonEmptyString(obj.context) || null;
    if (!title || !lesson) continue;
    created.push(
      opts.db.addReviewItem({
        workspaceId: opts.workspace.id,
        threadId: opts.thread.id,
        kind: "lesson",
        origin: "distill",
        title,
        payload: { title, lesson, context },
        proposedBy: adapter.id
      })
    );
  }

  return { items: created, distilledBy: adapter.id };
}

export async function approveReviewItem(opts: {
  db: HubDatabase;
  store: LayeredContextStore;
  itemId: string;
  edits?: {
    title?: string;
    payload?: Record<string, unknown>;
  };
}): Promise<{
  item: ReviewItemRecord;
  written: unknown;
  summary: WorkspaceContextSummary;
}> {
  const existing = opts.db.getReviewItem(opts.itemId);
  if (!existing) {
    throw new CaptureHttpError(404, `Unknown review item: ${opts.itemId}`);
  }
  if (existing.status !== "pending") {
    throw new CaptureHttpError(409, `Review item ${opts.itemId} is already ${existing.status}`);
  }

  const mergedPayload: Record<string, unknown> = {
    ...existing.payload,
    ...(opts.edits?.payload ?? {})
  };
  let nextTitle = opts.edits?.title?.trim() || existing.title;
  let written: unknown;

  if (existing.kind === "decision") {
    const topic = asNonEmptyString(mergedPayload.topic) || nextTitle;
    const decision = asNonEmptyString(mergedPayload.decision);
    const why = asNonEmptyString(mergedPayload.why) || "Approved from review queue.";
    const supersedes = asNonEmptyString(mergedPayload.supersedes) || null;
    const changeSummary = asNonEmptyString(mergedPayload.changeSummary) || null;
    if (!topic || !decision) {
      throw new CaptureHttpError(400, "Decision approval requires non-empty topic and decision");
    }
    nextTitle = topic;
    written = await opts.store.addDecision({
      topic,
      decision,
      why,
      supersedes,
      changeSummary,
      source: existing.proposedBy ?? existing.origin
    });
  } else if (existing.kind === "idea") {
    const title = asNonEmptyString(mergedPayload.title) || nextTitle;
    const body = asNonEmptyString(mergedPayload.body);
    const agent = asNonEmptyString(mergedPayload.agent) || existing.proposedBy || "luka";
    if (!title || !body) {
      throw new CaptureHttpError(400, "Idea approval requires non-empty title and body");
    }
    nextTitle = title;
    written = await opts.store.appendIdea({ title, body, agent });
  } else {
    const title = asNonEmptyString(mergedPayload.title) || nextTitle;
    const lesson = asNonEmptyString(mergedPayload.lesson);
    const context = asNonEmptyString(mergedPayload.context) || null;
    if (!title || !lesson) {
      throw new CaptureHttpError(400, "Lesson approval requires non-empty title and lesson");
    }
    nextTitle = title;
    written = await opts.store.addLesson({
      title,
      lesson,
      context,
      source: existing.proposedBy ?? existing.origin
    });
  }

  const updated = opts.db.updateReviewItem(existing.id, {
    title: nextTitle,
    payload: mergedPayload,
    status: "approved",
    resolvedAt: new Date().toISOString()
  })!;

  const summary = await opts.store.getSummary();
  return { item: updated, written, summary };
}
