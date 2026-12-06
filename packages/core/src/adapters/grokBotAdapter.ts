import { randomUUID } from "node:crypto";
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
  HandoffPayload
} from "../types.js";
import { formatHandoffPrompt, type FetchLike } from "./spawnUtils.js";

export interface GrokBotConfig {
  hubDir?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  fetchFn?: FetchLike;
}

/**
 * Honest async-webhook / manual outbox adapter for Grok Bot.
 * Custom Grok Bots have no public api.x.ai endpoint, so this triggers a
 * configurable routine webhook (if GROK_BOT_WEBHOOK_URL is set) or writes
 * `.hub/outbox/grok-<id>.md` and reads results from `.hub/inbox/grok-<id>.md`
 * or `POST /api/agents/grok/reply`.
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
  private readonly fetchFn: FetchLike;

  constructor(config: GrokBotConfig = {}) {
    this.hubDir = path.resolve(config.hubDir || process.env.HUB_DIR || process.cwd());
    this.webhookUrl =
      config.webhookUrl ??
      (process.env.GROK_BOT_WEBHOOK_URL || process.env.GROK_WEBHOOK_URL || undefined);
    this.webhookSecret =
      config.webhookSecret ?? (process.env.GROK_BOT_WEBHOOK_SECRET || undefined);
    this.fetchFn = config.fetchFn ?? ((input, init) => fetch(input, init));
  }

  async available(): Promise<boolean> {
    return true;
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    const id = req.conversationId || `${Date.now()}-${randomUUID().slice(0, 6)}`;
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
    const outboxRel = `.hub/outbox/grok-${safeId}.md`;
    const inboxRel = `.hub/inbox/grok-${safeId}.md`;
    const outboxPath = resolveSafePath(this.hubDir, outboxRel);

    const outboxContent = [
      `# Grok Bot Request (${safeId})`,
      "",
      `- Created: ${new Date().toISOString()}`,
      `- Expected resultPath: ${inboxRel}`,
      "",
      "## Prompt",
      req.prompt,
      ...(req.context?.trim() ? ["", "## Context Bundle", req.context.trim()] : []),
      ""
    ].join("\n");

    await atomicWriteFile(outboxPath, outboxContent);

    if (this.webhookUrl) {
      const headers: Record<string, string> = {
        "content-type": "application/json"
      };
      if (this.webhookSecret) {
        headers["x-webhook-secret"] = this.webhookSecret;
      }
      const res = await this.fetchFn(this.webhookUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          id: safeId,
          prompt: req.prompt,
          context: req.context ?? "",
          resultPath: inboxRel
        }),
        signal: req.signal
      });
      if (!res.ok) {
        return {
          agent: this.id,
          conversationId: safeId,
          resultPath: inboxRel,
          pending: true,
          text: "",
          error: `Grok Bot webhook failed (${res.status} ${res.statusText}); prompt saved to ${outboxRel}`
        };
      }
      const immediateReply = await this.readReply(safeId);
      if (immediateReply !== null) {
        return {
          agent: this.id,
          conversationId: safeId,
          resultPath: inboxRel,
          pending: false,
          text: immediateReply
        };
      }
      return {
        agent: this.id,
        conversationId: safeId,
        resultPath: inboxRel,
        pending: true,
        text: `Webhook triggered for ${safeId}. Waiting for reply at ${inboxRel} or POST /api/agents/grok/reply.`
      };
    }

    return {
      agent: this.id,
      conversationId: safeId,
      resultPath: inboxRel,
      pending: true,
      text: `pending - wrote ${outboxRel}; paste reply via POST /api/agents/grok/reply (id: ${safeId}) or write ${inboxRel}`
    };
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    const response = await this.send(req);
    if (response.error) {
      yield {
        type: "error",
        agent: this.id,
        error: response.error,
        conversationId: response.conversationId,
        resultPath: response.resultPath
      };
      return;
    }
    if (response.pending) {
      yield {
        type: "pending",
        agent: this.id,
        text: response.text,
        conversationId: response.conversationId,
        resultPath: response.resultPath
      };
    } else {
      yield {
        type: "message",
        agent: this.id,
        text: response.text,
        conversationId: response.conversationId,
        resultPath: response.resultPath
      };
    }
    yield {
      type: "done",
      agent: this.id,
      conversationId: response.conversationId,
      resultPath: response.resultPath
    };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return this.send({
      prompt: formatHandoffPrompt(from, payload),
      context: payload.context,
      conversationId: payload.conversationId,
      metadata: payload.metadata
    });
  }

  async submitReply(id: string, reply: string): Promise<AgentResponse> {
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
      text: reply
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
