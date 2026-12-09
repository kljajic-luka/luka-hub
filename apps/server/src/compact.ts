import { execFile } from "node:child_process";
import type { HubDatabase, MessageRecord, ThreadRecord, WorkspaceRecord } from "./db.js";
import { captureHandoffLedger } from "./handoff/service.js";
import { makeLivingHandoffLedger } from "./handoff/capture.js";
import { renderLivingHandoffLedger } from "./handoff/render.js";

export interface CompactSessionResult {
  thread: ThreadRecord;
  summary: string;
  message: MessageRecord;
  method: "deterministic";
}

function clipText(raw: string, max: number): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

/** Deterministic fallback for a refused cross-account or stale CLI resume. */
export function buildResumeHandoffBrief(db: HubDatabase, thread: ThreadRecord, messages: MessageRecord[]): string {
  return db.handoffs.ledger(thread.id)?.markdown || thread.compactedSummary?.trim() ||
    renderLivingHandoffLedger(makeLivingHandoffLedger({
      title: thread.title,
      messages,
      git: { branch: null, head: null, base: null, treeHash: null, commits: [], files: [] }
    }), "continue");
}

/**
 * Formats recent thread turns into a compact continuation block when a fresh CLI
 * session starts on an existing thread that has no compacted handoff (e.g. after an
 * aborted first turn or switching coding agents in the composer).
 */
export function buildPriorThreadContext(
  messages: MessageRecord[],
  opts: { maxMessages?: number; maxChars?: number } = {}
): string | undefined {
  const maxMessages = opts.maxMessages ?? 12;
  const maxChars = opts.maxChars ?? 4000;
  const candidates = messages
    .filter((m) => m.content.trim() && (m.role !== "system" || !m.metadata?.compacted))
    .slice(-maxMessages);
  if (candidates.length === 0) return undefined;

  const lines: string[] = [];
  let total = 0;
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const m = candidates[i];
    const speaker = m.role === "user" ? "Luka" : m.agent ?? m.role;
    const entry = `[${speaker}]: ${clipText(m.content, 500)}`;
    if (lines.length > 0 && total + entry.length + 2 > maxChars) break;
    lines.unshift(entry);
    total += entry.length + 2;
  }
  return lines.length > 0 ? lines.join("\n\n") : undefined;
}

function compactAgyCliConversationInBackground(conversationId: string, env: NodeJS.ProcessEnv): void {
  const bin = process.env.AGY_BIN || "agy";
  try {
    const child = execFile(
      bin,
      ["conversations", "compact", "--yes", conversationId],
      { timeout: 20_000, env },
      () => undefined
    );
    child.unref?.();
  } catch {
    // Best-effort CLI cleanup; ignore errors
  }
}

export async function compactThreadSession(opts: {
  db: HubDatabase;
  thread: ThreadRecord;
  workspace: WorkspaceRecord;
  agent?: string;
  hubDir: string;
  /** Env for agy's best-effort cleanup after explicit compaction (ADR 0013). */
  agyEnv?: () => NodeJS.ProcessEnv;
}): Promise<CompactSessionResult> {
  const targetAgent = opts.agent?.trim() || opts.thread.activeAgent;
  const previousSessionId = opts.thread.agentSessions?.[targetAgent];
  const agentEntry = opts.thread.agentContextUsage?.[targetAgent] ??
    (opts.thread.contextUsage?.agent === targetAgent ? opts.thread.contextUsage : null);
  const previousUsedTokens = agentEntry?.usedTokens ?? null;
  const summary = await captureHandoffLedger({
    db: opts.db, hubDir: opts.hubDir, thread: opts.thread,
    cwd: opts.thread.worktreePath ?? opts.workspace.path,
    repoRoot: opts.workspace.kind === "repo" ? opts.workspace.path : undefined
  });
  const method = "deterministic";
  const compactedBy = "hub";
  if (targetAgent === "antigravity" && previousSessionId && opts.agyEnv) {
    compactAgyCliConversationInBackground(previousSessionId, opts.agyEnv());
  }

  const nextSessions = { ...opts.thread.agentSessions };
  delete nextSessions[targetAgent];
  const nextAgentContextUsage = { ...opts.thread.agentContextUsage };
  delete nextAgentContextUsage[targetAgent];
  const clearContext = !opts.thread.contextUsage || opts.thread.contextUsage.agent === targetAgent;
  const now = new Date().toISOString();

  return opts.db.withWriteTx(() => {
    opts.db.handoffs.clearCursors(opts.thread.id, targetAgent);
    const updatedThread =
      opts.db.updateThread(opts.thread.id, {
        agentSessions: nextSessions,
        agentContextUsage: nextAgentContextUsage,
        ...(clearContext ? { contextUsage: null } : {}),
        compactedSummary: summary,
        compactedAt: now
      }) ?? opts.thread;

    const dividerMessage = opts.db.addMessage({
      threadId: opts.thread.id,
      role: "system",
      agent: compactedBy,
      content: summary,
      metadata: {
        compacted: true,
        compactedBy,
        compactedAgent: targetAgent,
        method,
        ...(previousUsedTokens !== null ? { previousUsedTokens } : {})
      }
    });

    return {
      thread: updatedThread,
      summary,
      message: dividerMessage,
      method
    };
  });
}
