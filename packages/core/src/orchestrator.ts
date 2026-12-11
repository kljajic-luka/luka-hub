import { formatHandoffPrompt } from "./adapters/spawnUtils.js";
import { routePrompt } from "./router.js";
import type { ContextStore } from "./store/contextStore.js";
import type {
  AgentAdapter,
  AgentId,
  AgentRequest,
  ExecutionMode,
  GitIdentity,
  GrokPersonaMeta,
  Plan,
  PlanResult,
  StepResult
} from "./types.js";

export interface OrchestratorConfig {
  adapters: AgentAdapter[] | Record<string, AgentAdapter>;
  contextStore: ContextStore;
  selectionForAgent?: (agent: AgentId) => Pick<AgentRequest, "model" | "effort"> | undefined;
}

export function renderStepTemplate(template: string, vars: { prev: string; context: string }): string {
  return template
    .replaceAll("{{prev}}", vars.prev)
    .replaceAll("{{context}}", vars.context);
}

export class Orchestrator {
  private readonly adapterMap: Map<string, AgentAdapter>;
  private readonly contextStore: ContextStore;

  private readonly selectionForAgent?: OrchestratorConfig["selectionForAgent"];

  constructor(config: OrchestratorConfig) {
    this.selectionForAgent = config.selectionForAgent;
    this.contextStore = config.contextStore;
    this.adapterMap = new Map();
    if (Array.isArray(config.adapters)) {
      for (const adapter of config.adapters) {
        this.adapterMap.set(adapter.id, adapter);
      }
    } else {
      for (const [id, adapter] of Object.entries(config.adapters)) {
        this.adapterMap.set(id, adapter);
      }
    }
  }

  getAdapter(id: string): AgentAdapter | undefined {
    return this.adapterMap.get(id);
  }

  async getAvailableAgentIds(): Promise<string[]> {
    const entries = await Promise.all(
      Array.from(this.adapterMap.entries()).map(async ([id, adapter]) => ({
        id,
        ok: await adapter.available().catch(() => false)
      }))
    );
    return entries.filter((e) => e.ok).map((e) => e.id);
  }

  async runPlan(
    plan: Plan,
    options?: {
      signal?: AbortSignal;
      initialPrev?: string;
      cwd?: string;
      executionMode?: ExecutionMode;
      gitIdentity?: GitIdentity;
      persona?: GrokPersonaMeta;
      workspaceName?: string;
    }
  ): Promise<PlanResult> {
    const results: StepResult[] = [];
    let prev = options?.initialPrev ?? "";

    for (let i = 0; i < plan.steps.length; i += 1) {
      const step = plan.steps[i];
      const context = await this.contextStore.buildContextBundle();
      const renderedPrompt = renderStepTemplate(step.prompt, { prev, context });

      let resolvedAgent: string = step.agent;
      let reason: string | undefined;

      if (step.agent === "auto") {
        const availableAgents = await this.getAvailableAgentIds();
        const decision = routePrompt(renderedPrompt, { availableAgents });
        resolvedAgent = decision.agentId;
        reason = decision.reason;
      }

      const adapter = this.adapterMap.get(resolvedAgent);
      if (!adapter) {
        const error = `Unknown agent "${resolvedAgent}" at step ${i}`;
        results.push({
          stepIndex: i,
          requestedAgent: step.agent,
          resolvedAgent,
          reason,
          prompt: renderedPrompt,
          error
        });
        return {
          ok: false,
          results,
          finalOutput: prev,
          failedStepIndex: i,
          error
        };
      }

      try {
        const response = await adapter.send({
          ...this.selectionForAgent?.(resolvedAgent),
          prompt: renderedPrompt,
          context,
          cwd: options?.cwd,
          executionMode: adapter.stub ? "ask" : options?.executionMode,
          gitIdentity: options?.gitIdentity,
          persona: resolvedAgent === "grok" ? options?.persona : undefined,
          workspaceName: options?.workspaceName,
          signal: options?.signal
        });

        if (response.error) {
          results.push({
            stepIndex: i,
            requestedAgent: step.agent,
            resolvedAgent,
            reason,
            prompt: renderedPrompt,
            response,
            error: response.error
          });
          return {
            ok: false,
            results,
            finalOutput: prev,
            failedStepIndex: i,
            error: response.error
          };
        }

        await this.contextStore.recordTurn?.({
          timestamp: new Date().toISOString(),
          agent: resolvedAgent,
          prompt: renderedPrompt,
          output: response.text
        });

        prev = response.text;
        results.push({
          stepIndex: i,
          requestedAgent: step.agent,
          resolvedAgent,
          reason,
          prompt: renderedPrompt,
          response
        });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        results.push({
          stepIndex: i,
          requestedAgent: step.agent,
          resolvedAgent,
          reason,
          prompt: renderedPrompt,
          error
        });
        return {
          ok: false,
          results,
          finalOutput: prev,
          failedStepIndex: i,
          error
        };
      }
    }

    return {
      ok: true,
      results,
      finalOutput: prev
    };
  }

  /**
   * Handoff is modeled as a one-step plan from the previous agent's output to the target agent.
   */
  async handoff(opts: {
    from: AgentId;
    to: AgentId | "auto";
    output: string;
    instruction?: string;
    cwd?: string;
    executionMode?: ExecutionMode;
    gitIdentity?: GitIdentity;
    persona?: GrokPersonaMeta;
    workspaceName?: string;
    signal?: AbortSignal;
  }): Promise<PlanResult> {
    const prompt = formatHandoffPrompt(opts.from, {
      output: "{{prev}}",
      instruction: opts.instruction
    });
    return this.runPlan(
      {
        steps: [{ agent: opts.to, prompt }]
      },
      {
        signal: opts.signal,
        initialPrev: opts.output,
        cwd: opts.cwd,
        executionMode: opts.executionMode,
        gitIdentity: opts.gitIdentity,
        persona: opts.persona,
        workspaceName: opts.workspaceName
      }
    );
  }
}
