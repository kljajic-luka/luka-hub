import type { AgentActivityItem, EffortLevel } from "@luka-ai-hub/core";
import type { MessageRecord } from "./db.js";
import type { RunEventRecord, RunSnapshot } from "./runs.js";

export type BtwPreset = "doing" | "stuck" | "summary";

export interface BtwActivitySnapshot {
  status: "running" | "done" | "error" | "cancelled" | "idle";
  agent: string | null;
  elapsedSeconds: number;
  lastEventAgeSeconds: number;
  toolCount: number;
  thinkingCount: number;
  repeatedToolCount: number;
  hasError: boolean;
  errorMessage?: string;
  latestTool?: { title: string; detail?: string };
  latestThinking?: string;
  recentTools: Array<{ title: string; detail?: string }>;
  activity: AgentActivityItem[];
  partialText: string;
}

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function appendPartialChunk(current: string, type: string, data: Record<string, unknown>): string {
  const txt = typeof data.text === "string" ? data.text : "";
  if (!txt) return current;
  if (type === "delta") return current + txt;
  if (type === "message") {
    return current ? `${current.replace(/\n?$/, "\n")}\n${txt}` : txt;
  }
  if (type === "done" && txt.trim()) return txt;
  return current;
}

function countTrailingRepeats(tools: Array<{ title: string; detail?: string }>): number {
  if (tools.length === 0) return 0;
  const tail = tools[tools.length - 1]!;
  const key = `${tail.title}::${tail.detail ?? ""}`;
  let count = 0;
  for (let i = tools.length - 1; i >= 0; i -= 1) {
    const item = tools[i]!;
    if (`${item.title}::${item.detail ?? ""}` === key) {
      count += 1;
    } else {
      break;
    }
  }
  return count;
}

/**
 * Builds a clean, normalized snapshot of a live or recent run from buffered RunManager
 * events, falling back smoothly to client-provided activity/partialText when no in-memory
 * run is found.
 */
export function extractRunActivitySnapshot(opts: {
  run?: RunSnapshot;
  events?: RunEventRecord[];
  fallbackActivity?: AgentActivityItem[];
  fallbackPartialText?: string;
  fallbackStartedAt?: string;
  fallbackAgent?: string | null;
  nowMs?: number;
}): BtwActivitySnapshot {
  const nowMs = opts.nowMs ?? Date.now();
  const events = opts.events ?? [];
  const activity: AgentActivityItem[] = [];
  let partialText = "";
  let hasError = false;
  let errorMessage: string | undefined;
  let lastEventTs: number | undefined;
  let agent = opts.run?.agent ?? opts.fallbackAgent ?? null;

  if (events.length > 0) {
    for (const ev of events) {
      if (typeof ev.ts === "number") lastEventTs = ev.ts;
      const data = parseJsonSafe(ev.data);
      if (!data) continue;
      if (ev.event === "route" && typeof data.agentId === "string") {
        agent = data.agentId;
      } else if (ev.event === "thinking") {
        const text = typeof data.text === "string" ? data.text : "";
        if (text) {
          const last = activity[activity.length - 1];
          if (last && last.kind === "thinking") {
            if (last.title.length < 1200) {
              last.title = `${last.title}${text}`.slice(0, 1200);
            }
          } else if (activity.length < 40) {
            activity.push({ kind: "thinking", title: text.slice(0, 1200) });
          }
        }
      } else if (ev.event === "tool") {
        const title = typeof data.text === "string" ? data.text : "";
        const detail = typeof data.toolDetail === "string" ? data.toolDetail : undefined;
        const toolId = typeof data.toolId === "string" ? data.toolId : undefined;
        const toolStatus =
          data.toolStatus === "running" || data.toolStatus === "done" || data.toolStatus === "error"
            ? data.toolStatus
            : undefined;
        const durationMs =
          typeof data.toolDurationMs === "number" ? data.toolDurationMs : undefined;
        const outputPreview = typeof data.toolOutput === "string" ? data.toolOutput : undefined;
        if (toolStatus === "done" || toolStatus === "error") {
          const matchIdx = toolId
            ? activity.findIndex((a) => a.kind === "tool" && a.id === toolId)
            : title !== "tool_result"
              ? [...activity].reverse().findIndex((a) => a.kind === "tool" && a.title === title && a.status === "running")
              : -1;
          const resolvedIdx =
            toolId ? matchIdx : matchIdx >= 0 ? activity.length - 1 - matchIdx : -1;
          if (resolvedIdx >= 0) {
            activity[resolvedIdx] = {
              ...activity[resolvedIdx]!,
              status: toolStatus,
              ...(durationMs !== undefined ? { durationMs } : {}),
              ...(outputPreview ? { outputPreview } : {})
            };
            continue;
          }
        }
        if (title && title !== "tool_result") {
          activity.push({
            ...(toolId ? { id: toolId } : {}),
            kind: "tool",
            title,
            ...(detail ? { detail } : {}),
            ...(toolStatus ? { status: toolStatus } : {}),
            ...(durationMs !== undefined ? { durationMs } : {}),
            ...(outputPreview ? { outputPreview } : {})
          });
          if (activity.length > 200) activity.splice(0, activity.length - 200);
        }
      } else if (ev.event === "delta" || ev.event === "message" || ev.event === "done") {
        partialText = appendPartialChunk(partialText, ev.event, data);
      } else if (ev.event === "error") {
        hasError = true;
        if (typeof data.error === "string" && data.error.trim()) {
          errorMessage = data.error.trim();
        }
      }
    }
  } else {
    if (Array.isArray(opts.fallbackActivity)) {
      for (const item of opts.fallbackActivity.slice(-40)) {
        if (item && (item.kind === "thinking" || item.kind === "tool") && typeof item.title === "string") {
          activity.push({
            kind: item.kind,
            title: item.title,
            ...(typeof item.detail === "string" ? { detail: item.detail } : {})
          });
        }
      }
    }
    if (typeof opts.fallbackPartialText === "string") {
      partialText = opts.fallbackPartialText;
    }
  }

  const startedAtRaw = opts.run?.startedAt ?? opts.fallbackStartedAt;
  const startedMs = startedAtRaw ? Date.parse(startedAtRaw) : Number.NaN;
  const elapsedSeconds = Number.isFinite(startedMs)
    ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
    : 0;
  const lastEventAgeSeconds =
    typeof lastEventTs === "number"
      ? Math.max(0, Math.floor((nowMs - lastEventTs) / 1000))
      : elapsedSeconds;

  const tools = activity
    .filter((a) => a.kind === "tool")
    .map((a) => ({ title: a.title, ...(a.detail ? { detail: a.detail } : {}) }));
  const thinkingItems = activity.filter((a) => a.kind === "thinking");

  const status: BtwActivitySnapshot["status"] = opts.run
    ? opts.run.status
    : hasError
      ? "error"
      : activity.length > 0 || partialText
        ? "done"
        : "idle";

  return {
    status,
    agent,
    elapsedSeconds,
    lastEventAgeSeconds,
    toolCount: tools.length,
    thinkingCount: thinkingItems.length,
    repeatedToolCount: countTrailingRepeats(tools),
    hasError: hasError || opts.run?.status === "error",
    ...(errorMessage ? { errorMessage } : {}),
    ...(tools.length > 0 ? { latestTool: tools[tools.length - 1] } : {}),
    ...(thinkingItems.length > 0
      ? { latestThinking: thinkingItems[thinkingItems.length - 1]!.title }
      : {}),
    recentTools: tools.slice(-4),
    activity,
    partialText: partialText.slice(-3000)
  };
}

function formatDuration(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

function isLongCommandTool(tool?: { title: string; detail?: string }): boolean {
  if (!tool) return false;
  const combined = `${tool.title} ${tool.detail ?? ""}`.toLowerCase();
  return /test|vitest|jest|pytest|build|xcodebuild|simctl|npm run|tsc|install|cargo/.test(combined);
}

function shortLine(text: string, max = 140): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Zero-quota, warm studio-buddy instant `/btw` summaries built straight from live
 * run activity and recent thread messages.
 */
export function buildInstantBtwSummary(
  preset: BtwPreset,
  snapshot: BtwActivitySnapshot,
  recentMessages: Pick<MessageRecord, "role" | "content">[] = []
): { answer: string; verdict: "active" | "slow" | "idle" | "error" } {
  const recentToolsText = snapshot.recentTools
    .slice(-3)
    .map((t) => (t.detail ? `\`${t.title}\` (${shortLine(t.detail, 48)})` : `\`${t.title}\``))
    .join(" → ");

  if (preset === "doing") {
    if (snapshot.hasError) {
      return {
        verdict: "error",
        answer: `Hit a snag${snapshot.errorMessage ? `: ${shortLine(snapshot.errorMessage, 180)}` : "."} Nothing else is running right now.`
      };
    }
    if (snapshot.status !== "running" && snapshot.activity.length === 0) {
      const lastUser = [...recentMessages].reverse().find((m) => m.role === "user");
      return {
        verdict: "idle",
        answer: lastUser
          ? `Nothing is running right now. Last prompt was: "${shortLine(lastUser.content, 100)}".`
          : "All quiet here — ready whenever you want to kick off a task."
      };
    }
    if (snapshot.latestTool) {
      const target = snapshot.latestTool.detail
        ? ` on \`${shortLine(snapshot.latestTool.detail, 70)}\``
        : "";
      const trail =
        snapshot.recentTools.length > 1 ? ` Recent steps: ${recentToolsText}.` : "";
      const timing = snapshot.elapsedSeconds > 0 ? ` (${formatDuration(snapshot.elapsedSeconds)} in)` : "";
      return {
        verdict: "active",
        answer: `${snapshot.status === "running" ? "Currently running" : "Most recently ran"} \`${snapshot.latestTool.title}\`${target}${timing}.${trail}`
      };
    }
    if (snapshot.latestThinking) {
      return {
        verdict: "active",
        answer: `Thinking through the next move${snapshot.elapsedSeconds > 0 ? ` (${formatDuration(snapshot.elapsedSeconds)} in)` : ""}: "${shortLine(snapshot.latestThinking, 160)}".`
      };
    }
    if (snapshot.partialText.trim()) {
      return {
        verdict: "active",
        answer: `Writing out the response${snapshot.elapsedSeconds > 0 ? ` (${formatDuration(snapshot.elapsedSeconds)} in)` : ""}: "${shortLine(snapshot.partialText, 140)}".`
      };
    }
    return {
      verdict: snapshot.status === "running" ? "active" : "idle",
      answer:
        snapshot.status === "running"
          ? `Warming up the run (${formatDuration(snapshot.elapsedSeconds)} in) — waiting on the first tool or token.`
          : "Turn finished cleanly."
    };
  }

  if (preset === "stuck") {
    if (snapshot.hasError) {
      return {
        verdict: "error",
        answer: `It hit an error${snapshot.errorMessage ? ` (${shortLine(snapshot.errorMessage, 120)})` : ""}, so it's stopped rather than stuck.`
      };
    }
    if (snapshot.status !== "running") {
      return {
        verdict: "idle",
        answer: "No run is active right now, so nothing is stuck."
      };
    }
    if (snapshot.repeatedToolCount >= 3 && snapshot.latestTool) {
      return {
        verdict: "slow",
        answer: `Heads up: it ran \`${snapshot.latestTool.title}\` ${snapshot.repeatedToolCount} times in a row. Worth asking a quick /btw question or nudging it if the next step repeats.`
      };
    }
    if (snapshot.lastEventAgeSeconds >= 45) {
      const longCmd = isLongCommandTool(snapshot.latestTool);
      return {
        verdict: "slow",
        answer: longCmd
          ? `No new events for ${formatDuration(snapshot.lastEventAgeSeconds)}, likely because \`${snapshot.latestTool?.title ?? "command"}\` is a slow build/test command. Give it another minute before cancelling.`
          : `Quiet for ${formatDuration(snapshot.lastEventAgeSeconds)} without a new event. Might be waiting on a subprocess or API response.`
      };
    }
    return {
      verdict: "active",
      answer: `Looks healthy — last activity was ${formatDuration(snapshot.lastEventAgeSeconds)} ago (${snapshot.toolCount} tool ${snapshot.toolCount === 1 ? "step" : "steps"} so far, ${formatDuration(snapshot.elapsedSeconds)} elapsed).`
    };
  }

  // preset === "summary"
  const parts: string[] = [];
  if (snapshot.toolCount > 0) {
    parts.push(
      `Ran ${snapshot.toolCount} tool ${snapshot.toolCount === 1 ? "step" : "steps"}${recentToolsText ? ` (${recentToolsText})` : ""}.`
    );
  } else if (snapshot.thinkingCount > 0) {
    parts.push(`Spent ${formatDuration(snapshot.elapsedSeconds)} reasoning through the plan.`);
  }
  if (snapshot.partialText.trim()) {
    parts.push(`Drafting: "${shortLine(snapshot.partialText, 180)}"`);
  } else if (snapshot.latestThinking) {
    parts.push(`Latest thought: "${shortLine(snapshot.latestThinking, 160)}"`);
  }
  if (parts.length === 0) {
    const lastAssistant = [...recentMessages].reverse().find((m) => m.role === "assistant" && m.content.trim());
    return {
      verdict: snapshot.status === "running" ? "active" : "idle",
      answer: lastAssistant
        ? `No live steps yet. Last reply covered: "${shortLine(lastAssistant.content, 160)}".`
        : "Not much to summarize yet — the run has barely started!"
    };
  }
  return {
    verdict: snapshot.hasError ? "error" : snapshot.status === "running" ? "active" : "idle",
    answer: parts.join(" ")
  };
}

/**
 * Builds a compact read-only prompt for a side-channel `/btw` model call.
 */
export function buildBtwModelPrompt(opts: {
  question: string;
  snapshot: BtwActivitySnapshot;
  recentMessages: Pick<MessageRecord, "role" | "agent" | "content">[];
  workspaceName?: string;
}): string {
  const recent = opts.recentMessages
    .slice(-4)
    .map((m) => `[${m.role}${m.agent ? `:${m.agent}` : ""}]: ${shortLine(m.content, 400)}`)
    .join("\n");

  const steps = opts.snapshot.activity
    .slice(-12)
    .map((a) =>
      a.kind === "tool"
        ? `- tool ${a.title}${a.detail ? ` (${shortLine(a.detail, 120)})` : ""}`
        : `- thought: ${shortLine(a.title, 200)}`
    )
    .join("\n");

  return [
    "You are Luka's cozy obsidian coding companion answering a quick side-channel `/btw` check-in.",
    "RULES:",
    "- Answer ONLY Luka's `/btw` question directly in 2-4 crisp, friendly, plain-English sentences.",
    "- Do NOT edit files, run destructive commands, or restate instructions.",
    "- Ground your answer strictly in the live run snapshot and thread context below; if something isn't shown, say so.",
    opts.workspaceName ? `Workspace: ${opts.workspaceName}` : "",
    `Run status: ${opts.snapshot.status} (${opts.snapshot.elapsedSeconds}s elapsed, ${opts.snapshot.toolCount} tool steps)`,
    recent ? `\nRecent thread messages:\n${recent}` : "",
    steps ? `\nRecent live run activity:\n${steps}` : "",
    opts.snapshot.partialText.trim()
      ? `\nPartial assistant output so far:\n${opts.snapshot.partialText.slice(-1200)}`
      : "",
    `\nLuka's /btw question: ${opts.question.trim()}`
  ]
    .filter(Boolean)
    .join("\n");
}

/** Fast, low-cost model & effort overrides for side-channel `/btw` calls. */
export function resolveFastBtwModel(agentId: string): { model?: string; effort?: EffortLevel } {
  if (agentId === "claude") {
    return { model: "haiku", effort: "low" };
  }
  if (agentId === "antigravity") {
    return { effort: "low" };
  }
  return {};
}
