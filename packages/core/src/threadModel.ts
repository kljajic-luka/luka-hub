import type { AgentEvent, ContextWindowUsage, PlanTodoItem } from "./types.js";

/**
 * One internal Thread / Turn / Item model for every engine (ADR 0051 A03).
 *
 * Engines that already speak in threads, turns and items (Codex's app-server) map onto
 * it directly; engines that stream lines (Claude's stream-json, agy's NDJSON) can move
 * onto it later through the same `hubItemEvents` bridge. The hub's run store, turn cards
 * and handoff ledger keep consuming `AgentEvent`s, so an adapter on this model needs no
 * server change beyond registering it.
 */

export type HubEngine = "claude" | "antigravity" | "codex" | (string & {});

export type HubItemStatus = "running" | "done" | "error";

export type HubItemKind =
  | "userMessage"
  | "agentMessage"
  | "reasoning"
  | "command"
  | "fileChange"
  | "toolCall"
  | "webSearch"
  | "compaction"
  | "other";

export interface HubFileChange {
  path: string;
  kind: "add" | "delete" | "update";
  /** Unified diff, when the engine reports one. */
  diff?: string;
}

export interface HubItem {
  /** The engine's own item id; stable across started/completed. */
  id: string;
  kind: HubItemKind;
  status: HubItemStatus;
  /** Message or reasoning text, or the tool's name. */
  text?: string;
  /** Short line for a turn card: the command, the file list, the query. */
  detail?: string;
  command?: string;
  path?: string;
  exitCode?: number;
  output?: string;
  durationMs?: number;
  files?: HubFileChange[];
  /** agentMessage only: commentary between steps, or the turn's answer. */
  phase?: "commentary" | "answer";
}

export type HubTurnStatus = "running" | "completed" | "interrupted" | "failed";

export interface HubTurnError {
  message: string;
  /** The engine's own error code (Codex `codexErrorInfo`, Claude `error.type`). */
  code?: string;
}

export interface HubTurn {
  id: string;
  threadId: string;
  engine: HubEngine;
  status: HubTurnStatus;
  items: HubItem[];
  error?: HubTurnError;
  durationMs?: number;
}

export interface HubThread {
  /** The engine's own thread id: what the hub stores as `conversationId`. */
  id: string;
  engine: HubEngine;
  cwd?: string;
  model?: string;
  effort?: string;
  /** Instruction files the engine loaded on its own (Codex: `AGENTS.md`). */
  instructionSources?: string[];
}

/** The `AgentEvent`s a hub item becomes when it starts or finishes. */
export function hubItemEvents(
  item: HubItem,
  phase: "started" | "completed",
  agent: string,
  conversationId?: string
): AgentEvent[] {
  const base = { agent, ...(conversationId ? { conversationId } : {}) };
  switch (item.kind) {
    case "userMessage":
    case "agentMessage":
    case "compaction":
    case "other":
      // Message text streams as deltas; the turn's `done` carries the final answer.
      if (item.kind === "compaction" && phase === "completed") {
        return [{ type: "start", ...base, sessionCompacted: true }];
      }
      return [];
    case "reasoning":
      if (phase !== "completed" || !item.text?.trim()) return [];
      return [{ type: "thinking", ...base, text: item.text }];
    case "command":
    case "fileChange":
    case "toolCall":
    case "webSearch": {
      const toolStatus = phase === "started" ? "running" : item.status === "error" ? "error" : "done";
      return [
        {
          type: "tool",
          ...base,
          text: phase === "started" ? (item.text ?? item.kind) : "tool_result",
          toolId: item.id,
          toolStatus,
          ...(item.detail ? { toolDetail: item.detail } : {}),
          ...(item.path ? { toolPath: item.path } : {}),
          ...(item.command ? { toolCommand: item.command } : {}),
          ...(phase === "completed" && item.output ? { toolOutput: clip(item.output, 500), rawToolOutput: item.output } : {}),
          ...(phase === "completed" && item.exitCode !== undefined ? { toolExitCode: item.exitCode } : {}),
          ...(phase === "completed" && item.durationMs !== undefined ? { toolDurationMs: item.durationMs } : {})
        }
      ];
    }
  }
}

/** Plan steps (Codex `turn/plan/updated`) as the hub's todo list. */
export function hubPlanTodos(steps: Array<{ step: string; status: string }>): PlanTodoItem[] {
  return steps
    .filter((s) => typeof s.step === "string" && s.step.trim())
    .map((s) => ({
      content: s.step.trim(),
      status: s.status === "completed" ? "completed" : s.status === "inProgress" ? "in_progress" : "pending"
    }));
}

export function hubContextUsage(
  source: string,
  usage: { inputTokens: number; cachedInputTokens?: number; outputTokens?: number; contextWindow?: number | null; model?: string }
): ContextWindowUsage {
  return {
    usedTokens: usage.inputTokens,
    ...(usage.contextWindow ? { contextWindow: usage.contextWindow } : {}),
    ...(usage.outputTokens !== undefined ? { outputTokens: usage.outputTokens } : {}),
    ...(usage.cachedInputTokens !== undefined ? { cacheReadTokens: usage.cachedInputTokens } : {}),
    ...(usage.model ? { model: usage.model } : {}),
    source
  };
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
