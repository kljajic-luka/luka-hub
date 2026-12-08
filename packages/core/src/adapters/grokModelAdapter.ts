import type {
  AgentAdapter,
  AgentCapability,
  AgentEvent,
  AgentId,
  AgentRequest,
  AgentResponse,
  HandoffPayload
} from "../types.js";
import {
  classifyUsageSignal
} from "./usageParser.js";
import {
  formatHandoffPrompt,
  formatPromptWithContext,
  type FetchLike
} from "./spawnUtils.js";

export interface GrokModelConfig {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  fetchFn?: FetchLike;
}

/**
 * Optional adapter for raw Grok model calls via api.x.ai Responses API
 * using XAI_API_KEY (prepaid credits, separate from SuperGrok).
 * Disabled unless XAI_API_KEY is set.
 */
export class GrokModelAdapter implements AgentAdapter {
  readonly id = "grok-model";
  readonly displayName = "Grok Model (xAI API)";
  readonly capabilities: readonly AgentCapability[] = [
    "chat",
    "research",
    "summarize",
    "ideas"
  ];
  readonly stub = true;
  readonly mode = "responses-api";

  private readonly apiKey?: string;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchFn: FetchLike;

  constructor(config: GrokModelConfig = {}) {
    this.apiKey = config.apiKey ?? (process.env.XAI_API_KEY || undefined);
    this.model = config.model || "grok-3";
    this.baseUrl = config.baseUrl || "https://api.x.ai/v1/responses";
    this.fetchFn = config.fetchFn ?? ((input, init) => fetch(input, init));
  }

  async available(): Promise<boolean> {
    return Boolean(this.apiKey);
  }

  async send(req: AgentRequest): Promise<AgentResponse> {
    if (!this.apiKey) {
      return {
        agent: this.id,
        text: "",
        error: "GrokModelAdapter is disabled: XAI_API_KEY is not set."
      };
    }

    const input = formatPromptWithContext(req.prompt, req.context);
    const res = await this.fetchFn(this.baseUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({
        model: req.model || this.model,
        input
      }),
      signal: req.signal
    });

    if (!res.ok) {
      const error = `xAI Responses API error: ${res.status} ${res.statusText}`;
      return {
        agent: this.id,
        text: "",
        error,
        usage: classifyUsageSignal({ agentId: this.id, error, exitCode: res.status })
      };
    }

    const data = (await res.json()) as {
      id?: string;
      output_text?: string;
      output?: Array<{ content?: Array<{ text?: string }> }>;
    };

    const text =
      data.output_text ??
      data.output
        ?.flatMap((item) => item.content ?? [])
        .map((c) => c.text ?? "")
        .join("") ??
      "";

    return {
      agent: this.id,
      text,
      conversationId: data.id,
      usage: classifyUsageSignal({ agentId: this.id }),
      raw: data
    };
  }

  async *stream(req: AgentRequest): AsyncIterable<AgentEvent> {
    yield { type: "start", agent: this.id };
    const response = await this.send(req);
    if (response.error) {
      yield { type: "error", agent: this.id, error: response.error };
      return;
    }
    yield {
      type: "message",
      agent: this.id,
      text: response.text,
      conversationId: response.conversationId
    };
    yield { type: "done", agent: this.id, conversationId: response.conversationId };
  }

  async handoff(from: AgentId, payload: HandoffPayload): Promise<AgentResponse> {
    return this.send({
      prompt: formatHandoffPrompt(from, payload),
      context: payload.context,
      conversationId: payload.conversationId,
      metadata: payload.metadata
    });
  }
}
