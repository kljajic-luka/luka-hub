import { execFile } from "node:child_process";
import type { AgentAdapter, FileChangeSummary } from "@luka-ai-hub/core";
import { resolveFastBtwModel } from "./btw.js";
import type { HubDatabase, MessageRecord, ThreadRecord, WorkspaceRecord } from "./db.js";
import { getGitStatus, isGitRepoWithHead } from "./git.js";

export interface CompactSessionResult {
  thread: ThreadRecord;
  summary: string;
  message: MessageRecord;
  method: "model" | "fallback";
}

function clipText(raw: string, max: number): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

function buildFallbackCompactSummary(opts: {
  thread: ThreadRecord;
  messages: MessageRecord[];
  changedFiles: FileChangeSummary[];
}): string {
  const recent = opts.messages.filter((m) => m.role !== "system" || !m.metadata?.compacted);
  const firstUser = recent.find((m) => m.role === "user" && m.content.trim());
  const latestUsers = recent
    .filter((m) => m.role === "user" && m.content.trim())
    .slice(-2);
  const latestAssistants = recent
    .filter((m) => m.role === "assistant" && m.content.trim() && !m.metadata?.error)
    .slice(-4);

  const lines: string[] = [];
  if (firstUser) {
    lines.push(`**Goal:** ${clipText(firstUser.content, 240)}`);
  } else {
    lines.push(`**Goal:** ${opts.thread.title}`);
  }

  if (latestUsers.length > 0 && latestUsers[latestUsers.length - 1]?.id !== firstUser?.id) {
    lines.push(`**Latest request:** ${clipText(latestUsers[latestUsers.length - 1]!.content, 240)}`);
  }

  if (latestAssistants.length > 0) {
    lines.push("**Completed & Key Findings:**");
    for (const msg of latestAssistants) {
      lines.push(`- ${clipText(msg.content, 280)}`);
    }
  }

  if (opts.changedFiles.length > 0) {
    lines.push("**Files Touched:**");
    for (const f of opts.changedFiles.slice(0, 12)) {
      lines.push(`- \`${f.path}\` (+${f.additions} −${f.deletions})`);
    }
  }

  lines.push("**Next Steps:** Continue from this compacted handoff state in the fresh CLI session.");
  return lines.join("\n").slice(0, 2500);
}

function buildCompactPrompt(opts: {
  thread: ThreadRecord;
  workspace: WorkspaceRecord;
  messages: MessageRecord[];
  changedFiles: FileChangeSummary[];
}): string {
  const transcript = opts.messages
    .slice(-24)
    .map((m) => {
      const speaker = m.role === "user" ? "Luka" : m.agent ?? m.role;
      return `[${speaker}]: ${clipText(m.content, 800)}`;
    })
    .join("\n\n");

  const filesText =
    opts.changedFiles.length > 0
      ? opts.changedFiles
          .slice(0, 20)
          .map((f) => `- ${f.status} ${f.path} (+${f.additions} -${f.deletions})`)
          .join("\n")
      : "None";

  return [
    "Summarize this coding/brainstorming session into a crisp, high-signal handoff brief for a fresh CLI session.",
    "Do NOT edit files or run commands. Reply ONLY with the Markdown summary (max 2200 characters) using these exact sections:",
    "1. **Goal**",
    "2. **Completed**",
    "3. **Key Decisions & Constraints**",
    "4. **Files Touched**",
    "5. **Next Steps**",
    "",
    `Workspace: ${opts.workspace.name}`,
    `Thread: ${opts.thread.title}`,
    opts.thread.worktreeBranch ? `Branch: ${opts.thread.worktreeBranch}` : "",
    "",
    "Working tree changes:",
    filesText,
    "",
    "Recent transcript:",
    transcript
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * A deterministic handoff brief from the thread's own messages (no model turn). Used when
 * agy refuses to resume a conversation on another Google account (ADR 0013).
 */
export function buildResumeHandoffBrief(thread: ThreadRecord, messages: MessageRecord[]): string {
  return thread.compactedSummary?.trim() || buildFallbackCompactSummary({ thread, messages: messages.slice(-24), changedFiles: [] });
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
  adapters: AgentAdapter[];
  /**
   * Agent to try first for the summary turn. A capacity switch passes the incoming
   * agent, since the outgoing one is often the one out of quota.
   */
  summarizeWith?: string;
  /** Env for agy's own cleanup, pointed at the active Google account (ADR 0013). */
  agyEnv?: () => NodeJS.ProcessEnv;
}): Promise<CompactSessionResult> {
  const targetAgent = opts.agent?.trim() || opts.thread.activeAgent;
  const previousSessionId = opts.thread.agentSessions?.[targetAgent];
  const agentEntry =
    opts.thread.agentContextUsage?.[targetAgent] ??
    (opts.thread.contextUsage?.agent === targetAgent ? opts.thread.contextUsage : null);
  const previousUsedTokens = agentEntry ? agentEntry.usedTokens : null;

  const allMessages = opts.db.listMessages(opts.thread.id);
  const recentMessages = allMessages.slice(-24);

  let changedFiles: FileChangeSummary[] = [];
  if (opts.workspace.kind === "repo") {
    const targetDir = opts.thread.worktreePath || opts.workspace.path;
    try {
      if (await isGitRepoWithHead(targetDir)) {
        const st = await getGitStatus(targetDir, {
          worktreePath: opts.thread.worktreePath,
          worktreeBranch: opts.thread.worktreeBranch
        });
        changedFiles = st.files;
      }
    } catch {
      changedFiles = [];
    }
  }

  // Pick a real non-stub adapter for fast summarization (prefer summarizeWith, then targetAgent, else claude, else antigravity)
  const candidates = [
    ...new Set([opts.summarizeWith?.trim(), targetAgent, "claude", "antigravity"].filter((id): id is string => Boolean(id)))
  ];
  let chosenAdapter: AgentAdapter | undefined;
  for (const id of candidates) {
    const candidate = opts.adapters.find((a) => a.id === id && !a.stub);
    if (candidate && (await candidate.available().catch(() => false))) {
      chosenAdapter = candidate;
      break;
    }
  }

  let summary = "";
  let method: "model" | "fallback" = "fallback";
  let compactedBy = "hub";

  if (chosenAdapter && recentMessages.length > 0) {
    try {
      const fast = resolveFastBtwModel(chosenAdapter.id);
      const res = await chosenAdapter.send({
        prompt: buildCompactPrompt({
          thread: opts.thread,
          workspace: opts.workspace,
          messages: recentMessages,
          changedFiles
        }),
        cwd: opts.workspace.kind === "repo" ? opts.workspace.path : undefined,
        executionMode: "ask",
        workspaceName: opts.workspace.name,
        ...(fast.model ? { model: fast.model } : {}),
        ...(fast.effort ? { effort: fast.effort } : {})
      });
      opts.db.recordAgentUsage({
        agent: chosenAdapter.id,
        workspaceId: opts.workspace.id,
        threadId: opts.thread.id,
        model: fast.model ?? null,
        kind: "compact",
        response: res
      });
      if (!res.error && res.text.trim().length > 20) {
        summary = res.text.trim().slice(0, 2500);
        method = "model";
        compactedBy = chosenAdapter.id;
      }
    } catch {
      // Fall back cleanly to deterministic summary
    }
  }

  if (!summary) {
    summary = buildFallbackCompactSummary({
      thread: opts.thread,
      messages: recentMessages,
      changedFiles
    });
  }

  if (targetAgent === "antigravity" && previousSessionId) {
    compactAgyCliConversationInBackground(previousSessionId, opts.agyEnv?.() ?? process.env);
  }

  const nextSessions = { ...opts.thread.agentSessions };
  delete nextSessions[targetAgent];
  const nextAgentContextUsage = { ...opts.thread.agentContextUsage };
  delete nextAgentContextUsage[targetAgent];
  const clearContext = !opts.thread.contextUsage || opts.thread.contextUsage.agent === targetAgent;
  const now = new Date().toISOString();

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
}
