import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile, resolveSafePath } from "../store/repoHubStore.js";
import type {
  AgentAdapter,
  AgentCapability,
  AgentEvent,
  AgentId,
  AgentRequest,
  AgentResponse,
  GrokBatonContext,
  GrokPersonaMeta,
  GrokTranscriptMode,
  HandoffPayload
} from "../types.js";
import {
  formatGrokPackedPrompt,
  formatHandoffPrompt,
  type FetchLike
} from "./spawnUtils.js";
import { classifyUsageSignal } from "./usageParser.js";

export const HUB_WEBHOOK_SIGNATURE_HEADER = "X-Hub-Webhook-Signature";
const DROP_WEBHOOK_PROMPT_MAX_CHARS = 1500;

function formatYamlScalar(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  const str = String(value);
  if (str === "") return '""';
  if (
    /[\n\r:#"'{}[\],&*!?|>%@`]/.test(str) ||
    str !== str.trim() ||
    str === "null" ||
    str === "true" ||
    str === "false"
  ) {
    return JSON.stringify(str);
  }
  return str;
}

function clipWebhookPrompt(prompt: string, requestPath: string): string {
  const trimmed = prompt.trim();
  if (trimmed.length <= DROP_WEBHOOK_PROMPT_MAX_CHARS) return trimmed;
  const suffix = `\n… (full prompt and transcript in ${requestPath})`;
  const sliceLen = Math.max(120, DROP_WEBHOOK_PROMPT_MAX_CHARS - suffix.length);
  return `${trimmed.slice(0, sliceLen).trimEnd()}${suffix}`;
}

export interface GrokDropRequestWriteInput {
  id: string;
  requestPath: string;
  resultPath: string;
  threadId?: string;
  workspaceName?: string;
  persona?: GrokPersonaMeta;
  prompt: string;
  packedPrompt: string;
  context?: string;
  transcript?: string;
  baton?: GrokBatonContext;
  markdown: string;
  /** Files written beside the request: `brief.md` and, when the request is shortened, the longer transcript. */
  sidecars: GrokDropSidecar[];
}

export interface GrokDropSidecar {
  path: string;
  markdown: string;
}

/** The rendered thread brief stored at `requests/<id>.brief.md` (ADR 0041). */
export function formatGrokBriefMarkdown(opts: {
  id: string;
  requestPath: string;
  threadState: string;
  transcriptPath?: string;
}): string {
  return [
    `# Thread brief (${opts.id})`,
    "",
    opts.threadState.trim(),
    "",
    "---",
    `Request: \`${opts.requestPath}\``,
    ...(opts.transcriptPath ? [`Longer transcript, if the brief is not enough: \`${opts.transcriptPath}\``] : []),
    ""
  ].join("\n");
}

export type GrokDropRequestWriter = (
  input: GrokDropRequestWriteInput
) => Promise<{ repo: string; requestPath: string } | null>;

/**
 * Formats the full Grok request markdown stored at `requests/<id>.md` in `hub-drop` (ADR 0040).
 */
export function formatGrokDropRequestMarkdown(opts: {
  id: string;
  requestPath: string;
  resultPath: string;
  threadId?: string;
  workspaceName?: string;
  persona?: GrokPersonaMeta;
  prompt: string;
  context?: string;
  transcript?: string;
  threadState?: string;
  briefPath?: string;
  /** Set when `transcript` is only the recent tail and the full one is at this path. */
  transcriptPath?: string;
  baton?: GrokBatonContext;
  createdAt?: string;
}): string {
  const createdAt = opts.createdAt ?? new Date().toISOString();
  const lines = [
    "---",
    `request_id: ${formatYamlScalar(opts.id)}`,
    `thread_id: ${formatYamlScalar(opts.threadId ?? null)}`,
    `workspace: ${formatYamlScalar(opts.workspaceName ?? null)}`,
    `persona: ${formatYamlScalar(opts.persona?.handle ?? null)}`,
    `request_path: ${formatYamlScalar(opts.requestPath)}`,
    `result_path: ${formatYamlScalar(opts.resultPath)}`,
    `transcript_mode: drop_pointer`,
    `baton_session_agent: ${formatYamlScalar(opts.baton?.sessionAgent ?? null)}`,
    `turns_used: ${formatYamlScalar(opts.baton?.turnsUsed ?? null)}`,
    `turn_budget: ${formatYamlScalar(opts.baton?.turnBudget ?? null)}`,
    `turns_left: ${formatYamlScalar(opts.baton?.turnsLeft ?? null)}`,
    `created_at: ${formatYamlScalar(createdAt)}`,
    "---",
    "",
    `# Grok Request (${opts.id})`,
    ""
  ];

  if (opts.baton) {
    lines.push(
      `- Autonomous turn: ${opts.baton.turnsUsed}/${opts.baton.turnBudget} (${opts.baton.turnsLeft} left after this reply)`,
      `- Active coding session agent (\`session\`): \`${opts.baton.sessionAgent}\``,
      ...(opts.baton.handoffNote?.trim() ? [`- Handoff note: ${opts.baton.handoffNote.trim()}`] : []),
      ""
    );
  }

  lines.push("## Prompt", opts.prompt.trim());

  if (opts.persona?.content?.trim()) {
    lines.push("", `## Persona Instructions (${opts.persona.handle})`, opts.persona.content.trim());
  }

  if (opts.threadState?.trim()) {
    lines.push("", "## Thread State", "Read this first.");
    if (opts.briefPath) lines.push(`Also at \`${opts.briefPath}\`.`);
    lines.push("", opts.threadState.trim());
  }

  if (opts.transcriptPath) {
    lines.push(
      "",
      "## Recent Messages",
      `A longer transcript is at \`${opts.transcriptPath}\`. Read it only if the state and these messages are not enough.`
    );
    if (opts.transcript?.trim()) lines.push("", opts.transcript.trim());
  } else if (opts.transcript?.trim()) {
    lines.push("", "## Thread Transcript", opts.transcript.trim());
  }

  if (opts.context?.trim()) {
    lines.push("", "## Shared Hub Context", opts.context.trim());
  }

  lines.push(
    "",
    "## Reply & Baton Protocol",
    `Write your reply markdown to \`${opts.resultPath}\` with YAML frontmatter:`,
    "```yaml",
    "---",
    `request_id: ${opts.id}`,
    `persona: ${opts.persona?.handle ?? "@grok-pm"}`,
    ...(opts.threadId ? [`thread_id: ${opts.threadId}`] : ["thread_id: null"]),
    `created_at: ${createdAt}`,
    "next: session # session | pm | critic | ops (local, fast) | grok-pm | grok-critic | grok-ops | luka | none",
    `turns_left: ${opts.baton ? Math.max(0, opts.baton.turnsLeft) : 0}`,
    "handoff_note: Brief 1-line note for the next speaker",
    "act: propose # propose | critique | approve | ask_luka | handoff | done",
    "confidence: 0.8 # 0 to 1",
    "artifacts: [] # files, PRs or links you produced, comma-separated",
    "---",
    "```",
    "- Omit `next` (or set `next: luka` / `next: none` / `turns_left: 0`) whenever Luka should weigh in next.",
    "- `act`, `confidence` and `artifacts` make this a turn card (ADR 0041). To record thread state, end the body with this fenced block:",
    "```hub-baton",
    '{ "state_ops": [{ "op": "add_decision", "text": "..." }] }',
    "```",
    '  Ops: `set_goal`, `add_decision`, `open_question` (each with `text`), `resolve_question` (with the `id` shown in Thread State) and `set_plan` (with `steps`).',
    "- If the hub cannot read your card, it asks you once to fix it; a second unreadable card hands the thread to Luka.",
    "- If you include a fenced `hub-questions` JSON block for Luka, the hub pauses and hands back to Luka automatically.",
    ""
  );

  return lines.join("\n");
}

/**
 * Computes `t=<unix seconds>,v1=<hex HMAC-SHA256>` over `<t>.<rawBody>` keyed with `secret`.
 */
export function buildHmacTv1Signature(
  secret: string,
  rawBody: string | Uint8Array,
  timestampSec = Math.floor(Date.now() / 1000)
): string {
  const hmac = createHmac("sha256", secret);
  hmac.update(`${timestampSec}.`, "utf8");
  if (typeof rawBody === "string") {
    hmac.update(rawBody, "utf8");
  } else {
    hmac.update(rawBody);
  }
  return `t=${timestampSec},v1=${hmac.digest("hex")}`;
}

/**
 * A secret pasted as a whole header line, as the automation's **Copy auth header** button
 * gives it: `Authorization: Bearer <key>`. Automation webhooks take only this header.
 */
const AUTH_HEADER_LINE = /^authorization:\s*(bearer\s+\S+)\s*$/i;

/**
 * Headers for a Grok Bot webhook POST. A secret that is a whole `Authorization: Bearer …`
 * line (or `Bearer …`) is sent as that header whatever the auth mode. Otherwise the body
 * is signed (`X-Hub-Webhook-Signature`) when the auth mode is `hmac_t_v1` or unset, so the
 * raw secret never travels by default. Only an explicitly named auth header carries the
 * secret as is. Returns an error when signing is asked for without a secret.
 */
export function grokWebhookHeaders(opts: {
  rawBody: string;
  secret?: string;
  authHeader?: string;
  nowMs: number;
}): { headers: Record<string, string>; error?: undefined } | { headers?: undefined; error: string } {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const secret = opts.secret?.trim();
  const line = secret ? AUTH_HEADER_LINE.exec(secret) : null;
  if (line || (secret && /^bearer\s+\S+$/i.test(secret))) {
    headers.Authorization = (line ? line[1] : secret!).replace(/^bearer\s+/i, "Bearer ");
    return { headers };
  }
  const authMode = opts.authHeader?.trim().toLowerCase();
  if (authMode === "hmac_t_v1" || (!authMode && opts.secret)) {
    if (!opts.secret) {
      return { error: 'Grok Bot webhook requires GROK_BOT_WEBHOOK_SECRET when webhookAuthHeader is "hmac_t_v1"' };
    }
    headers[HUB_WEBHOOK_SIGNATURE_HEADER] = buildHmacTv1Signature(
      opts.secret,
      opts.rawBody,
      Math.floor(opts.nowMs / 1000)
    );
  } else if (opts.secret) {
    headers[opts.authHeader!.trim()] = opts.secret;
  }
  return { headers };
}

export interface GrokBotConfig {
  hubDir?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  webhookAuthHeader?: string;
  personaWebhookUrls?: Record<string, string>;
  writeDropRequest?: GrokDropRequestWriter;
  fetchFn?: FetchLike;
  now?: () => number;
}

/**
 * Honest async-webhook / manual multi-persona bridge for Grok Bot.
 * Custom Grok Bots have no public api.x.ai endpoint, so this packs a
 * copy-ready persona prompt, optionally triggers a configured shared or
 * per-persona routine webhook, writes `.hub/outbox/grok-<id>.md`, and reads
 * results from `.hub/inbox/grok-<id>.md` or `POST /api/agents/grok/reply`.
 */
export class GrokBotAdapter implements AgentAdapter {
  readonly id = "grok";
  readonly displayName = "Grok Bot";
  readonly capabilities: readonly AgentCapability[] = [
    "research",
    "chat",
    "summarize",
    "ideas"
  ];
  readonly stub = true;
  readonly mode = "async-webhook";

  private readonly hubDir: string;
  private readonly webhookUrl?: string;
  private readonly webhookSecret?: string;
  private readonly webhookAuthHeader?: string;
  private readonly personaWebhookUrls: Record<string, string>;
  private dropRequestWriter?: GrokDropRequestWriter;
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;

  constructor(config: GrokBotConfig = {}) {
    this.hubDir = path.resolve(config.hubDir || process.env.HUB_DIR || process.cwd());
    this.webhookUrl =
      config.webhookUrl ??
      (process.env.GROK_BOT_WEBHOOK_URL || process.env.GROK_WEBHOOK_URL || undefined);
    this.webhookSecret =
      config.webhookSecret ?? (process.env.GROK_BOT_WEBHOOK_SECRET || undefined);
    this.webhookAuthHeader =
      (config.webhookAuthHeader ?? process.env.GROK_BOT_WEBHOOK_AUTH_HEADER)?.trim() || undefined;
    this.personaWebhookUrls = { ...(config.personaWebhookUrls ?? {}) };
    this.dropRequestWriter = config.writeDropRequest;
    this.fetchFn = config.fetchFn ?? ((input, init) => fetch(input, init));
    this.now = config.now ?? (() => Date.now());
  }

  setDropRequestWriter(writer?: GrokDropRequestWriter): void {
    this.dropRequestWriter = writer;
  }

  async available(): Promise<boolean> {
    return true;
  }

  getWebhookUrl(personaId?: string): string | undefined {
    if (personaId) {
      const normalized = personaId.replace(/^@/, "").toLowerCase();
      const specific = this.personaWebhookUrls[normalized];
      if (specific?.trim()) return specific.trim();
    }
    return this.webhookUrl?.trim() || undefined;
  }

  hasWebhookForPersona(personaId?: string): boolean {
    return Boolean(this.getWebhookUrl(personaId));
  }

  packPrompt(req: AgentRequest): { packedPrompt: string; persona?: GrokPersonaMeta } {
    const packedPrompt = formatGrokPackedPrompt({
      prompt: req.prompt,
      context: req.context,
      transcript: req.transcript,
      threadState: req.threadState,
      persona: req.persona,
      workspaceName: req.workspaceName,
      conversationId: req.conversationId
    });
    return { packedPrompt, persona: req.persona };
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    const id = req.conversationId || `${Date.now()}-${randomUUID().slice(0, 6)}`;
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
    const outboxRel = `.hub/outbox/grok-${safeId}.md`;
    const inboxRel = `.hub/inbox/grok-${safeId}.md`;
    const requestRel = `requests/${safeId}.md`;
    const dropReplyRel = `replies/${safeId}.md`;
    const outboxPath = resolveSafePath(this.hubDir, outboxRel);

    const { packedPrompt, persona } = this.packPrompt({
      ...req,
      conversationId: safeId
    });
    // A drop request can link files, so it carries the state and a short tail.
    const full = req.transcript?.trim();
    const recent = req.recentTranscript?.trim();
    const transcriptRel = full && recent && recent !== full ? `requests/${safeId}.transcript.md` : undefined;
    const briefRel = req.threadState?.trim() ? `requests/${safeId}.brief.md` : undefined;
    const sidecars: GrokDropSidecar[] = [];
    if (briefRel) {
      sidecars.push({
        path: briefRel,
        markdown: formatGrokBriefMarkdown({
          id: safeId,
          requestPath: requestRel,
          threadState: req.threadState!,
          transcriptPath: transcriptRel
        })
      });
    }
    if (transcriptRel) {
      sidecars.push({ path: transcriptRel, markdown: `# Thread transcript (${safeId})\n\n${full}\n` });
    }
    const requestMarkdown = formatGrokDropRequestMarkdown({
      id: safeId,
      requestPath: requestRel,
      resultPath: dropReplyRel,
      threadId: req.threadId,
      workspaceName: req.workspaceName,
      persona,
      prompt: req.prompt,
      context: req.context,
      transcript: transcriptRel ? recent : full,
      threadState: req.threadState,
      briefPath: briefRel,
      transcriptPath: transcriptRel,
      baton: req.baton
    });

    const outboxContent = [
      `# Grok Bot Request (${safeId})`,
      "",
      `- Created: ${new Date().toISOString()}`,
      ...(persona ? [`- Persona: ${persona.handle} (${persona.role})`] : []),
      ...(req.workspaceName ? [`- Workspace: ${req.workspaceName}`] : []),
      `- Expected resultPath: ${inboxRel}`,
      "",
      "## Copy-Ready Packed Prompt",
      packedPrompt,
      ""
    ].join("\n");

    await atomicWriteFile(outboxPath, outboxContent);

    const targetWebhookUrl = this.getWebhookUrl(persona?.id);
    if (targetWebhookUrl) {
      let dropResult: { repo: string; requestPath: string } | null = null;
      if (this.dropRequestWriter) {
        try {
          dropResult = await this.dropRequestWriter({
            id: safeId,
            requestPath: requestRel,
            resultPath: dropReplyRel,
            threadId: req.threadId,
            workspaceName: req.workspaceName,
            persona,
            prompt: req.prompt,
            packedPrompt,
            context: req.context,
            transcript: req.transcript,
            baton: req.baton,
            markdown: requestMarkdown,
            sidecars
          });
        } catch (err) {
          console.warn(
            `[grok-bot] drop request write failed for ${safeId}; falling back to inline: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
          dropResult = null;
        }
      }

      const transcriptMode: GrokTranscriptMode = dropResult ? "drop_pointer" : "inline";
      const webhookPayload =
        transcriptMode === "drop_pointer" && dropResult
          ? {
              id: safeId,
              request_id: safeId,
              threadId: req.threadId ?? null,
              thread_id: req.threadId ?? null,
              transcript_mode: "drop_pointer" as const,
              request_path: dropResult.requestPath,
              drop_path: dropResult.requestPath,
              requestPath: dropResult.requestPath,
              ...(briefRel ? { brief_path: briefRel } : {}),
              resultPath: dropReplyRel,
              result_path: dropReplyRel,
              drop_repo: dropResult.repo,
              workspaceName: req.workspaceName ?? null,
              persona: persona
                ? { id: persona.id, handle: persona.handle, name: persona.name, role: persona.role }
                : null,
              baton: req.baton ?? null,
              prompt: clipWebhookPrompt(req.prompt, dropResult.requestPath)
            }
          : {
              id: safeId,
              request_id: safeId,
              threadId: req.threadId ?? null,
              thread_id: req.threadId ?? null,
              transcript_mode: "inline" as const,
              request_path: null,
              drop_path: null,
              resultPath: dropReplyRel,
              result_path: dropReplyRel,
              workspaceName: req.workspaceName ?? null,
              persona: persona ?? null,
              baton: req.baton ?? null,
              prompt: req.prompt,
              packedPrompt
            };
      const rawBody = JSON.stringify(webhookPayload);
      const signed = grokWebhookHeaders({
        rawBody,
        secret: this.webhookSecret,
        authHeader: this.webhookAuthHeader,
        nowMs: this.now()
      });
      if (signed.error !== undefined) {
        const error = `${signed.error}; prompt saved to ${outboxRel}`;
        return {
          agent: this.id,
          conversationId: safeId,
          resultPath: inboxRel,
          requestPath: dropResult?.requestPath,
          transcriptMode,
          pending: true,
          text: "",
          error,
          packedPrompt,
          persona,
          webhookTriggered: false,
          usage: classifyUsageSignal({ agentId: this.id, error })
        };
      }
      const headers = signed.headers;
      const res = await this.fetchFn(targetWebhookUrl, {
        method: "POST",
        headers,
        body: rawBody,
        signal: req.signal
      });
      if (!res.ok) {
        const error = `Grok Bot webhook failed (${res.status} ${res.statusText}); prompt saved to ${outboxRel}`;
        return {
          agent: this.id,
          conversationId: safeId,
          resultPath: inboxRel,
          requestPath: dropResult?.requestPath,
          transcriptMode,
          pending: true,
          text: "",
          error,
          packedPrompt,
          persona,
          webhookTriggered: true,
          usage: classifyUsageSignal({ agentId: this.id, error })
        };
      }
      const immediateReply = await this.readReply(safeId);
      if (immediateReply !== null) {
        return {
          agent: this.id,
          conversationId: safeId,
          resultPath: inboxRel,
          requestPath: dropResult?.requestPath,
          transcriptMode,
          pending: false,
          text: immediateReply,
          packedPrompt,
          persona,
          webhookTriggered: true,
          usage: classifyUsageSignal({ agentId: this.id })
        };
      }
      const personaLabel = persona ? ` (${persona.handle})` : "";
      const requestHint = dropResult ? ` (prompt at ${dropResult.requestPath})` : "";
      return {
        agent: this.id,
        conversationId: safeId,
        resultPath: inboxRel,
        requestPath: dropResult?.requestPath,
        transcriptMode,
        pending: true,
        text: `Webhook triggered for ${safeId}${personaLabel}${requestHint}. Waiting for reply at ${dropReplyRel} or POST /api/agents/grok/reply.`,
        packedPrompt,
        persona,
        webhookTriggered: true,
        usage: classifyUsageSignal({ agentId: this.id, pending: true })
      };
    }

    const personaLabel = persona ? ` for ${persona.handle}` : "";
    return {
      agent: this.id,
      conversationId: safeId,
      resultPath: inboxRel,
      pending: true,
      text: `pending${personaLabel} - copy packed prompt for Grok, then paste reply via POST /api/agents/grok/reply (id: ${safeId}) or write ${inboxRel}`,
      packedPrompt,
      persona,
      webhookTriggered: false,
      usage: classifyUsageSignal({ agentId: this.id, pending: true })
    };
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id, persona: req.persona };
    const response = await this.send(req);
    if (response.error) {
      yield {
        type: "error",
        agent: this.id,
        error: response.error,
        conversationId: response.conversationId,
        resultPath: response.resultPath,
        requestPath: response.requestPath,
        transcriptMode: response.transcriptMode,
        packedPrompt: response.packedPrompt,
        persona: response.persona,
        usage: response.usage
      };
      return;
    }
    if (response.pending) {
      yield {
        type: "pending",
        agent: this.id,
        text: response.text,
        conversationId: response.conversationId,
        resultPath: response.resultPath,
        requestPath: response.requestPath,
        transcriptMode: response.transcriptMode,
        packedPrompt: response.packedPrompt,
        persona: response.persona,
        usage: response.usage
      };
    } else {
      yield {
        type: "message",
        agent: this.id,
        text: response.text,
        conversationId: response.conversationId,
        resultPath: response.resultPath,
        requestPath: response.requestPath,
        transcriptMode: response.transcriptMode,
        packedPrompt: response.packedPrompt,
        persona: response.persona,
        usage: response.usage
      };
    }
    yield {
      type: "done",
      agent: this.id,
      conversationId: response.conversationId,
      resultPath: response.resultPath,
      requestPath: response.requestPath,
      transcriptMode: response.transcriptMode,
      packedPrompt: response.packedPrompt,
      persona: response.persona,
      webhookTriggered: response.webhookTriggered,
      usage: response.usage
    };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return this.send({
      prompt: formatHandoffPrompt(from, payload),
      context: payload.context,
      conversationId: payload.conversationId,
      persona: payload.persona,
      workspaceName: payload.workspaceName,
      metadata: payload.metadata
    });
  }

  async submitReply(
    id: string,
    reply: string,
    persona?: GrokPersonaMeta
  ): Promise<AgentResponse> {
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) {
      throw new Error("Invalid Grok request id");
    }
    const inboxRel = `.hub/inbox/grok-${safeId}.md`;
    const inboxPath = resolveSafePath(this.hubDir, inboxRel);
    await atomicWriteFile(inboxPath, reply);
    return {
      agent: this.id,
      conversationId: safeId,
      resultPath: inboxRel,
      pending: false,
      text: reply,
      persona,
      usage: classifyUsageSignal({ agentId: this.id })
    };
  }

  async readReply(id: string): Promise<string | null> {
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) return null;
    const inboxPath = resolveSafePath(this.hubDir, `.hub/inbox/grok-${safeId}.md`);
    try {
      return await fs.readFile(inboxPath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw err;
    }
  }
}
