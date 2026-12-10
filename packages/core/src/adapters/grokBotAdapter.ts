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
  GrokPersonaMeta,
  HandoffPayload
} from "../types.js";
import {
  formatGrokPackedPrompt,
  formatHandoffPrompt,
  type FetchLike
} from "./spawnUtils.js";
import { classifyUsageSignal } from "./usageParser.js";

export const HUB_WEBHOOK_SIGNATURE_HEADER = "X-Hub-Webhook-Signature";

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

export interface GrokBotConfig {
  hubDir?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  webhookAuthHeader?: string;
  personaWebhookUrls?: Record<string, string>;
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
    this.fetchFn = config.fetchFn ?? ((input, init) => fetch(input, init));
    this.now = config.now ?? (() => Date.now());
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
    const dropReplyRel = `replies/${safeId}.md`;
    const outboxPath = resolveSafePath(this.hubDir, outboxRel);

    const { packedPrompt, persona } = this.packPrompt({
      ...req,
      conversationId: safeId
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
      const rawBody = JSON.stringify({
        id: safeId,
        threadId: req.threadId ?? null,
        prompt: req.prompt,
        packedPrompt,
        context: req.context ?? "",
        persona: persona ?? null,
        workspaceName: req.workspaceName ?? null,
        resultPath: dropReplyRel
      });
      const headers: Record<string, string> = {
        "Content-Type": "application/json"
      };
      const authMode = this.webhookAuthHeader?.toLowerCase();
      if (authMode === "hmac_t_v1") {
        if (!this.webhookSecret) {
          const error = `Grok Bot webhook requires GROK_BOT_WEBHOOK_SECRET when webhookAuthHeader is "hmac_t_v1"; prompt saved to ${outboxRel}`;
          return {
            agent: this.id,
            conversationId: safeId,
            resultPath: inboxRel,
            pending: true,
            text: "",
            error,
            packedPrompt,
            persona,
            webhookTriggered: false,
            usage: classifyUsageSignal({ agentId: this.id, error })
          };
        }
        const timestampSec = Math.floor(this.now() / 1000);
        headers[HUB_WEBHOOK_SIGNATURE_HEADER] = buildHmacTv1Signature(
          this.webhookSecret,
          rawBody,
          timestampSec
        );
      } else if (this.webhookSecret) {
        const headerName = this.webhookAuthHeader || "x-webhook-secret";
        headers[headerName] = this.webhookSecret;
      }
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
          pending: false,
          text: immediateReply,
          packedPrompt,
          persona,
          webhookTriggered: true,
          usage: classifyUsageSignal({ agentId: this.id })
        };
      }
      const personaLabel = persona ? ` (${persona.handle})` : "";
      return {
        agent: this.id,
        conversationId: safeId,
        resultPath: inboxRel,
        pending: true,
        text: `Webhook triggered for ${safeId}${personaLabel}. Waiting for reply at ${dropReplyRel} or POST /api/agents/grok/reply.`,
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
