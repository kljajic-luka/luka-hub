import fs from "node:fs/promises";
import { StaleDecisionPredecessorError, textForAutomatedWrite } from "@luka-ai-hub/core";
import path from "node:path";
import {
  RepoHubStore,
  type AgentAdapter,
  type LayeredContextStore,
  type WorkspaceContextSummary
} from "@luka-ai-hub/core";
import { CaptureHttpError, extractJsonObject } from "./capture.js";
import {
  buildLessonProvenance,
  type LessonEvaluation,
  type LessonForm,
  type LessonProvenance
} from "./autoRun/lessonGovernance.js";
import type {
  HubDatabase,
  ReviewItemRecord,
  ThreadRecord,
  WorkspaceRecord
} from "./db.js";
import {
  appendAgentsRule,
  formatAgentsRuleLine,
  formatLessonLine,
  isFileRolePath,
  isIsoDate,
  parseLessonLine,
  parseLessonsMarkdown,
  readRoleFile,
  resolveRolePath,
  resolveWorkspaceRoles,
  todayIsoDate,
  type LessonLine
} from "./workspaceMap.js";
import { isPathWithinRoot } from "./workspaces.js";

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
    '      { "label": "Best option", "reason": "The concrete benefit and the cost", "recommended": true },',
    '      { "label": "Alternative option", "reason": "What improves and what you give up" }',
    "    ]",
    "  }",
    "]",
    "```",
    "Prefer two or three short choices. Put your recommendation first with recommended: true. Give each choice a concrete benefit and cost in its reason.",
    "Flag any conflict with a relevant ADR or research ledger in the reason. Give every question a unique id. Omit the block when no decision is needed."
  ].join("\n");
}

/**
 * Builds per-turn prompt instructions for real adapters:
 * 1) Where to save visual/report artifacts (`outputDir`)
 * 2) Optional trailing `hub-questions` block for clickable brainstorming/decision cards
 *
 * Lessons are no longer proposed per turn (ADR 0014, decision 10): Distill drafts them
 * at session end instead.
 */
export function buildTurnAugmentation(opts: {
  outputDir?: string;
  isIosProject?: boolean;
  researchHint?: string;
  /** The switch of ADR 0082: a file name in the reply is the file, so the reply has to name it. */
  filesInReply?: boolean;
}): string {
  const parts: string[] = [];

  if (opts.outputDir) {
    const outputLines = [
      "=== HUB RUN OUTPUTS ===",
      `If you generate screenshots, HTML mockups, charts, or standalone reports for Luka to inspect, save them inside: ${opts.outputDir}`,
      ...(opts.filesInReply
        ? [
            "The hub draws those files inside your reply, under the paragraph that first names them.",
            `- Link a file in the sentence about it, by its full path: [Short name](${opts.outputDir}/short-name.html).`,
            "- Keep a file's name when you make a new version of it.",
            "- Do not list the files again at the end: the hub adds that line itself."
          ]
        : ["The hub automatically indexes files in that folder as Output cards in this thread and the Outputs panel."])
    ];
    if (opts.isIosProject) {
      outputLines.push(
        `For iOS Simulator verification, save screenshots directly there (for example: xcrun simctl io booted screenshot "${opts.outputDir}/simulator.png").`
      );
    }
    parts.push(outputLines.join("\n"));
  }

  parts.push(buildInteractiveQuestionsHint());

  if (opts.researchHint?.trim()) {
    parts.push(opts.researchHint.trim());
  }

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
  const ids = new Set<string>();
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

        // A repeated id would let one tap answer two different questions. Keep the
        // first id and allocate an independent key for every ambiguous entry.
        let id = typeof obj.id === "string" ? obj.id.trim() : "";
        let next = questions.length + 1;
        while (!id || ids.has(id) || Object.hasOwn(Object.prototype, id)) id = `q${next++}`;
        ids.add(id);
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

/** At most this many lessons per Distill run; zero is the normal case. */
export const MAX_DRAFT_LESSONS = 3;

function lessonDedupeKey(mistake: string, rule: string): string {
  const norm = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
  return `${norm(mistake)}\u0000${norm(rule)}`;
}

/**
 * Parses the lessons a Distill run drafted. Each one is a line in the fixed format
 * `- YYYY-MM-DD: <mistake> → <rule>` (objects with `mistake`/`rule` are accepted too) and is
 * dated `today`. Drops malformed entries and lessons already in `existing`; caps at
 * {@link MAX_DRAFT_LESSONS}.
 */
export function parseDraftLessons(
  raw: unknown,
  today: string,
  existing: Array<{ mistake: string; rule: string }> = []
): LessonLine[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(existing.map((l) => lessonDedupeKey(l.mistake, l.rule)));
  const out: LessonLine[] = [];
  for (const entry of raw) {
    if (out.length >= MAX_DRAFT_LESSONS) break;
    let mistake = "";
    let rule = "";
    if (typeof entry === "string") {
      // Undated lines are accepted too; every draft is dated today anyway.
      const body = entry.trim().replace(/^[-*]\s*/, "");
      const parsed = parseLessonLine(`- ${body}`) ?? parseLessonLine(`- ${today}: ${body}`);
      if (parsed) {
        mistake = parsed.mistake;
        rule = parsed.rule;
      }
    } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      mistake = asNonEmptyString(obj.mistake);
      rule = asNonEmptyString(obj.rule);
    }
    if (!mistake || !rule) continue;
    const key = lessonDedupeKey(mistake, rule);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ date: today, mistake, rule });
  }
  return out;
}

/** Existing lessons of a workspace, read from its mapped lessons file or record folder. */
export async function listWorkspaceLessons(
  store: LayeredContextStore,
  workspace: WorkspaceRecord
): Promise<Array<{ date: string; mistake: string; rule: string }>> {
  const { roles } = resolveWorkspaceRoles(workspace);
  if (workspace.kind === "repo" && isFileRolePath(roles.lessons)) {
    const view = await readRoleFile(workspace.path, roles.lessons, "lessons");
    return parseLessonsMarkdown(view.markdown, roles.lessons).map((l) => ({
      date: l.date,
      mistake: l.title,
      rule: l.lesson
    }));
  }
  const records = await store.listLessons();
  return records.map((l) => ({ date: l.date, mistake: l.title, rule: l.lesson }));
}

export async function distillThread(opts: {
  db: HubDatabase;
  store: LayeredContextStore;
  workspace: WorkspaceRecord;
  thread: ThreadRecord;
  adapterMap: Map<string, AgentAdapter>;
  requestedAgent?: string;
  now?: Date;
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

  const { roles } = resolveWorkspaceRoles(opts.workspace);
  // A repo whose decisions live in one Markdown file keeps them there; the hub only reads it.
  const decisionsInRepoFile = opts.workspace.kind === "repo" && isFileRolePath(roles.decisions);
  const today = todayIsoDate(opts.now);

  const [currentDecisions, existingLessons] = await Promise.all([
    decisionsInRepoFile ? Promise.resolve([]) : opts.store.listDecisions({ status: "current" }),
    listWorkspaceLessons(opts.store, opts.workspace)
  ]);

  const transcript = messages
    .map((m) => {
      // `source_trust`: pasted third-party text never becomes a decision, idea or lesson.
      const content = m.role === "user" ? textForAutomatedWrite(m.content, m.provenance) : m.content;
      const body = content.length > 1500 ? `${content.slice(0, 1499)}…` : content;
      return `[${m.agent ? `${m.role}/${m.agent}` : m.role}]: ${body}`;
    })
    .join("\n\n");

  const decisionSummary = decisionsInRepoFile
    ? `(kept in ${roles.decisions} in the repo)`
    : currentDecisions.length > 0
      ? currentDecisions
          .map((d) => `- id=${d.id} | topic="${d.topic}" | decision="${d.decision}"`)
          .join("\n")
      : "(none)";

  const lessonSummary =
    existingLessons.length > 0
      ? existingLessons
          .slice(0, 20)
          .map((l) => formatLessonLine(l))
          .join("\n")
      : "(none)";

  const prompt = [
    `Distill the thread below for workspace "${opts.workspace.name}" into candidate updates for Luka to review.`,
    "Return ONLY valid JSON with this exact shape:",
    "{",
    decisionsInRepoFile
      ? '  "decisions": [],'
      : '  "decisions": [{ "topic": "string", "decision": "string", "why": "string", "supersedes": "existing-decision-id or null", "changeSummary": "string or null" }],',
    '  "ideas": [{ "title": "string", "body": "string" }],',
    `  "lessons": ["- ${today}: <what went wrong> → <the rule that prevents it>"]`,
    "}",
    "Rules:",
    "- Only propose genuinely new or changed decisions and concrete ideas.",
    decisionsInRepoFile
      ? `- Decisions for this workspace live in ${roles.decisions} in the repo; always return "decisions": [].`
      : "- If a decision revises or replaces an existing current decision listed below, set `supersedes` to that decision's exact `id` and summarize why in `changeSummary`.",
    `- Lessons: at most ${MAX_DRAFT_LESSONS}, and only for real corrections: Luka corrected the agent, or the agent repeated a mistake. Zero lessons is normal; return [] when nothing qualifies.`,
    `- Write each lesson as one line in exactly this format: - ${today}: <mistake> → <rule>`,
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
    sideQuestion: true,
    signal: AbortSignal.timeout(60_000)
  });

  opts.db.recordAgentUsage({
    agent: adapter.id,
    workspaceId: opts.workspace.id,
    threadId: opts.thread.id,
    kind: "distill",
    response
  });

  if (response.error) {
    // Plain words reach the phone (ADR 0075 F43); the engine's own line stays in the usage record.
    throw new CaptureHttpError(502, `${adapter.displayName} could not save what we learned. Try again in a moment.`);
  }

  const parsed = extractJsonObject(response.text);
  if (!parsed) {
    throw new CaptureHttpError(502, `${adapter.displayName}'s answer could not be read as lessons. Try again.`);
  }

  const created: ReviewItemRecord[] = [];
  const rawDecisions =
    !decisionsInRepoFile && Array.isArray(parsed.decisions) ? parsed.decisions : [];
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

  for (const lesson of parseDraftLessons(parsed.lessons, today, existingLessons)) {
    created.push(
      opts.db.addReviewItem({
        workspaceId: opts.workspace.id,
        threadId: opts.thread.id,
        kind: "lesson",
        origin: "distill",
        title: lesson.mistake,
        payload: { ...lesson, line: formatLessonLine(lesson) },
        proposedBy: adapter.id
      })
    );
  }

  return { items: created, distilledBy: adapter.id };
}

/**
 * Reads a lesson from a review item payload. Accepts the session-end draft shape
 * (`date`, `mistake`, `rule`) and the older per-turn shape (`title`, `lesson`).
 */
function lessonFromPayload(
  payload: Record<string, unknown>,
  fallbackTitle: string,
  today: string
): LessonLine | null {
  const mistake =
    asNonEmptyString(payload.mistake) || asNonEmptyString(payload.title) || fallbackTitle.trim();
  const rule = asNonEmptyString(payload.rule) || asNonEmptyString(payload.lesson);
  if (!mistake || !rule) return null;
  const date = isIsoDate(payload.date) ? payload.date.trim() : today;
  return { date, mistake, rule };
}

const NO_WORKTREE_MESSAGE =
  "This lesson's thread has no worktree, so there is nowhere to commit it with the work. " +
  "Run the thread in Edit mode first, or drop the lesson.";

/** The thread worktree a lesson is written into (committed with the work, never by the hub). */
export async function resolveLessonWorktree(
  db: HubDatabase,
  workspace: WorkspaceRecord,
  item: ReviewItemRecord
): Promise<string> {
  const thread = item.threadId ? db.getThread(item.threadId) : null;
  const worktreePath = thread?.worktreePath;
  if (!worktreePath) {
    throw new CaptureHttpError(409, NO_WORKTREE_MESSAGE);
  }
  try {
    const stat = await fs.stat(worktreePath);
    if (!stat.isDirectory()) throw new Error("not a directory");
  } catch {
    throw new CaptureHttpError(409, NO_WORKTREE_MESSAGE);
  }
  if (!isPathWithinRoot(worktreePath, workspace.path)) {
    throw new CaptureHttpError(409, "The thread's worktree is outside this workspace's repo.");
  }
  return fs.realpath(worktreePath);
}

const approvingReviewIds = new Set<string>();

function resolveLessonProvenance(
  existing: ReviewItemRecord,
  mergedPayload: Record<string, unknown>,
  lesson: LessonLine,
  form: LessonForm
): LessonProvenance {
  const raw = mergedPayload.provenance as Partial<LessonProvenance> | undefined;
  const findingId = typeof mergedPayload.findingId === "number" ? mergedPayload.findingId : undefined;
  const runId = typeof mergedPayload.runId === "string" ? mergedPayload.runId : undefined;
  return buildLessonProvenance({
    source: raw?.source ?? (mergedPayload.autoRunOutcome ? "auto-run-outcomes" : mergedPayload.source === "retro" ? "retro" : "distill"),
    findingId,
    findingIds: raw?.findingIds,
    runId,
    runIds: raw?.runIds,
    retroKey: raw?.retroKey ?? asNonEmptyString(mergedPayload.autoRunKey) ?? asNonEmptyString(mergedPayload.retroId) ?? undefined,
    regressionFixtureRef: raw?.regressionFixtureRef ?? (asNonEmptyString(mergedPayload.regressionFixtureRef) || undefined),
    scope: asNonEmptyString(mergedPayload.scope) || raw?.scope || "global",
    lessonKey: asNonEmptyString(mergedPayload.lessonKey) || raw?.lessonKey || undefined,
    trigger: lesson.mistake,
    rule: lesson.rule,
    form,
    createdAt: raw?.createdAt ?? existing.createdAt
  });
}

/** Previews frozen regression evaluation & before/after diff for one review item without mutating state. */
export function evaluateReviewItemCandidate(opts: {
  db: HubDatabase;
  itemId: string;
  edits?: { title?: string; payload?: Record<string, unknown> };
  now?: Date;
}): { evaluation: LessonEvaluation; provenance: LessonProvenance } {
  const existing = opts.db.getReviewItem(opts.itemId);
  if (!existing) throw new CaptureHttpError(404, `Unknown review item: ${opts.itemId}`);
  if (existing.kind !== "lesson") throw new CaptureHttpError(400, "Only lesson review items support frozen case evaluation");
  const mergedPayload: Record<string, unknown> = { ...existing.payload, ...(opts.edits?.payload ?? {}) };
  const nextTitle = opts.edits?.title?.trim() || existing.title;
  const lesson = lessonFromPayload(mergedPayload, nextTitle, todayIsoDate(opts.now));
  if (!lesson) throw new CaptureHttpError(400, "Lesson evaluation requires a trigger/mistake and a rule");
  const form: LessonForm = mergedPayload.form === "agents-rule" ? "agents-rule" : "lesson";
  const provenance = resolveLessonProvenance(existing, mergedPayload, lesson, form);
  const evaluation = opts.db.lessonGovernance.evaluateCandidate({
    workspaceId: existing.workspaceId,
    trigger: lesson.mistake,
    rule: lesson.rule,
    form,
    provenance,
    replacesVersionId: asNonEmptyString(mergedPayload.replacesVersionId) || undefined,
    now: opts.now
  });
  return { evaluation, provenance };
}

export async function approveReviewItem(opts: {
  db: HubDatabase;
  store: LayeredContextStore;
  workspace: WorkspaceRecord;
  itemId: string;
  edits?: {
    title?: string;
    payload?: Record<string, unknown>;
  };
  now?: Date;
}): Promise<{
  item: ReviewItemRecord;
  written: unknown;
  summary: WorkspaceContextSummary;
}> {
  if (approvingReviewIds.has(opts.itemId)) {
    throw new CaptureHttpError(409, `Review item ${opts.itemId} is already being approved`);
  }
  approvingReviewIds.add(opts.itemId);
  try {
    const existing = opts.db.withWriteTx(() => {
      const found = opts.db.getReviewItem(opts.itemId);
      if (!found) {
        throw new CaptureHttpError(404, `Unknown review item: ${opts.itemId}`);
      }
      if (found.status !== "pending") {
        throw new CaptureHttpError(409, `Review item ${opts.itemId} is already ${found.status}`);
      }
      return found;
    });

    const mergedPayload: Record<string, unknown> = {
      ...existing.payload,
      ...(opts.edits?.payload ?? {})
    };
    let nextTitle = opts.edits?.title?.trim() || existing.title;
    let written: unknown;
    const { roles } = resolveWorkspaceRoles(opts.workspace);
    const isRepo = opts.workspace.kind === "repo";

    if (existing.kind === "decision") {
      if (isRepo && isFileRolePath(roles.decisions)) {
        throw new CaptureHttpError(
          409,
          `Decisions for ${opts.workspace.name} live in ${roles.decisions}; the hub doesn't write that file. Edit it in the repo, or drop this item.`
        );
      }
      const topic = asNonEmptyString(mergedPayload.topic) || nextTitle;
      const decision = asNonEmptyString(mergedPayload.decision);
      const why = asNonEmptyString(mergedPayload.why) || "Approved from review queue.";
      const supersedes = asNonEmptyString(mergedPayload.supersedes) || null;
      const changeSummary = asNonEmptyString(mergedPayload.changeSummary) || null;
      if (!topic || !decision) {
        throw new CaptureHttpError(400, "Decision approval requires non-empty topic and decision");
      }
      nextTitle = topic;
      written = await opts.store
        .addDecision({
          topic,
          decision,
          why,
          supersedes,
          changeSummary,
          source: existing.proposedBy ?? existing.origin
        })
        .catch((err: unknown) => {
          if (err instanceof StaleDecisionPredecessorError) throw new CaptureHttpError(409, err.message);
          throw err;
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
      const lesson = lessonFromPayload(mergedPayload, nextTitle, todayIsoDate(opts.now));
      if (!lesson) {
        throw new CaptureHttpError(400, "Lesson approval requires a mistake and a rule");
      }
      nextTitle = lesson.mistake;
      Object.assign(mergedPayload, { ...lesson, line: formatLessonLine(lesson) });
      const source = existing.proposedBy ?? existing.origin;

      const form: LessonForm = mergedPayload.form === "agents-rule" ? "agents-rule" : "lesson";
      const provenance = resolveLessonProvenance(existing, mergedPayload, lesson, form);
      const evaluation = opts.db.lessonGovernance.evaluateCandidate({
        workspaceId: opts.workspace.id,
        trigger: lesson.mistake,
        rule: lesson.rule,
        form,
        provenance,
        replacesVersionId: asNonEmptyString(mergedPayload.replacesVersionId) || undefined,
        now: opts.now
      });
      if (!evaluation.passed) {
        throw new CaptureHttpError(409, evaluation.blockerReason ?? "Candidate lesson failed frozen regression evaluation.");
      }

      let worktreePath: string | null = null;
      let storeWrite: unknown = null;
      let writeFileInActivate = false;
      if (!isRepo) {
        // Global Brain: cross-project lessons stay records in ~/luka-brain/lessons plus versioned governance.
        storeWrite = await opts.store.addLesson({
          title: lesson.mistake,
          lesson: lesson.rule,
          context: asNonEmptyString(mergedPayload.context) || null,
          date: lesson.date,
          source
        });
      } else {
        try {
          worktreePath = await resolveLessonWorktree(opts.db, opts.workspace, existing);
        } catch (err) {
          if (mergedPayload.autoRunOutcome !== true) throw err;
        }
        if (worktreePath && form !== "agents-rule" && !isFileRolePath(roles.lessons)) {
          resolveRolePath(worktreePath, roles.lessons, "lessons");
          const worktreeStore = new RepoHubStore(worktreePath, { lessonsDir: roles.lessons });
          const record = await worktreeStore.addLesson({
            title: lesson.mistake,
            lesson: lesson.rule,
            date: lesson.date,
            source
          });
          storeWrite = { record, worktreePath };
        } else {
          writeFileInActivate = true;
        }
      }

      const activated = await opts.db.lessonGovernance.activateCandidate({
        workspaceId: opts.workspace.id,
        workspaceKind: isRepo ? "repo" : "global",
        reviewItemId: existing.id,
        trigger: lesson.mistake,
        rule: lesson.rule,
        form,
        provenance,
        evaluation,
        replacesVersionId: asNonEmptyString(mergedPayload.replacesVersionId) || undefined,
        worktreePath: writeFileInActivate ? worktreePath : null,
        lessonsRelPath: roles.lessons,
        date: lesson.date,
        now: opts.now
      });
      Object.assign(mergedPayload, {
        provenance,
        evaluation,
        versionId: activated.version.id,
        versionLabel: activated.version.versionLabel,
        scope: provenance.scope,
        lessonKey: provenance.lessonKey
      });
      if (!isRepo) {
        written = { ...(typeof storeWrite === "object" && storeWrite ? storeWrite : { added: storeWrite }), version: activated.version };
      } else if (storeWrite) {
        written = { ...(storeWrite as Record<string, unknown>), version: activated.version };
      } else if (!worktreePath) {
        written = {
          pendingCommit: true,
          target: form === "agents-rule" ? "AGENTS.md" : roles.lessons,
          line: mergedPayload.line,
          version: activated.version
        };
      } else {
        written = { ...(activated.written as Record<string, unknown>), version: activated.version };
      }
    }

    const updated = opts.db.updateReviewItem(existing.id, {
      title: nextTitle,
      payload: mergedPayload,
      status: "approved",
      resolvedAt: new Date().toISOString()
    })!;

    const summary = await opts.store.getSummary();
    return { item: updated, written, summary };
  } finally {
    approvingReviewIds.delete(opts.itemId);
  }
}

/**
 * Graduates a lesson review item into an `AGENTS.md` rule (or check proposal) and logs a
 * `graduated_check` signal in `learning_signals` (ADR 0025 learning ladder).
 */
export async function graduateReviewItem(opts: {
  db: HubDatabase;
  store: LayeredContextStore;
  workspace: WorkspaceRecord;
  itemId: string;
  target?: "agents-rule" | "verify-check";
  now?: Date;
}): Promise<{
  item: ReviewItemRecord;
  written: unknown;
  summary: WorkspaceContextSummary;
}> {
  if (approvingReviewIds.has(opts.itemId)) {
    throw new CaptureHttpError(409, `Review item ${opts.itemId} is already being processed`);
  }
  approvingReviewIds.add(opts.itemId);
  try {
    const existing = opts.db.getReviewItem(opts.itemId);
    if (!existing) {
      throw new CaptureHttpError(404, `Unknown review item: ${opts.itemId}`);
    }
    if (existing.kind !== "lesson") {
      throw new CaptureHttpError(400, "Only lesson review items can be graduated into permanent rules or checks");
    }
    if (existing.status === "dropped") {
      throw new CaptureHttpError(409, "Dropped review items cannot be graduated");
    }
    const lesson = lessonFromPayload(existing.payload, existing.title, todayIsoDate(opts.now));
    if (!lesson) {
      throw new CaptureHttpError(400, "Lesson requires a mistake and a rule before graduating");
    }

    const target = opts.target ?? "agents-rule";
    let written: unknown;
    if (opts.workspace.kind === "repo") {
      const worktreePath = await resolveLessonWorktree(opts.db, opts.workspace, existing);
      const appended = await appendAgentsRule({
        root: worktreePath,
        lesson:
          target === "verify-check"
            ? { ...lesson, rule: `[Check] ${lesson.rule}` }
            : lesson
      });
      written = { ...appended, worktreePath, target };
    } else {
      const agentsPath = path.join(opts.workspace.path, "AGENTS.md");
      const ruleLesson =
        target === "verify-check"
          ? { ...lesson, rule: `[Check] ${lesson.rule}` }
          : lesson;
      const line = formatAgentsRuleLine(ruleLesson);
      let cur = "";
      try {
        cur = await fs.readFile(agentsPath, "utf8");
      } catch {
        cur = "# Global Brain\n";
      }
      if (!cur.includes(line)) {
        const prefix = cur.includes("## Learned rules") ? "" : "\n## Learned rules\n\n";
        await fs.writeFile(agentsPath, `${cur.trimEnd()}${prefix}${prefix ? "" : "\n"}${line}\n`, "utf8");
      }
      written = { path: agentsPath, appended: true, target };
    }

    const nextPayload = {
      ...existing.payload,
      ...lesson,
      form: "agents-rule",
      graduatedTo: target,
      graduatedAt: new Date().toISOString()
    };
    const updated = opts.db.updateReviewItem(existing.id, {
      payload: nextPayload,
      status: "approved",
      resolvedAt: existing.resolvedAt ?? new Date().toISOString()
    })!;
    opts.db.recordLearningSignal({
      workspaceId: opts.workspace.id,
      kind: "graduated_check",
      signature: `${target}:${lesson.mistake.slice(0, 80)}`
    });
    const summary = await opts.store.getSummary();
    return { item: updated, written, summary };
  } finally {
    approvingReviewIds.delete(opts.itemId);
  }
}
