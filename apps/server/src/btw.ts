import type { AgentActivityItem, EffortLevel } from "@luka-ai-hub/core";
import type { MessageRecord } from "./db.js";
import type { RunEventRecord, RunSnapshot } from "./runs.js";

export type BtwPreset = "doing" | "stuck" | "summary";
export type BtwVerdict = "active" | "slow" | "idle" | "error";
export type BtwStepKind = "command" | "read" | "edit" | "search" | "web" | "plan" | "agent" | "other";

/** One tool step in plain English: "Reading `ios/CHANGELOG.md`". */
export interface BtwStep {
  kind: BtwStepKind;
  /** Verb phrase in the step's own tense: "Reading" while running, "Read" once done. */
  verb: string;
  /** What the step acted on: a short path, command or search pattern. */
  target?: string;
  state: "running" | "done" | "error";
  /** Consecutive identical steps folded into one. */
  repeat?: number;
}

/** A structured instant answer the popover renders as a card. */
export interface BtwCard {
  verdict: BtwVerdict;
  /** One line; `code` spans allowed. */
  headline: string;
  /** Short Markdown paragraph with the specifics. */
  body?: string;
  /** Small chips: "37s elapsed", "3 steps", "updated 11s ago". */
  facts: string[];
  steps: BtwStep[];
}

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
  /** What the newest event was, so "doing" can tell a running step from reply text. */
  lastKind?: "tool" | "thinking" | "text";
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
  let lastKind: BtwActivitySnapshot["lastKind"];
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
          lastKind = "thinking";
          const last = activity[activity.length - 1];
          if (last && last.kind === "thinking") {
            if (last.title.length < 1200) {
              last.title = `${last.title}${text}`.slice(0, 1200);
            }
          } else if (activity.length < 200) {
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
        if (title) lastKind = "tool";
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
        const before = partialText;
        partialText = appendPartialChunk(partialText, ev.event, data);
        if (partialText !== before && partialText.trim()) lastKind = "text";
      } else if (ev.event === "error") {
        hasError = true;
        if (typeof data.error === "string" && data.error.trim()) {
          errorMessage = data.error.trim();
        }
      }
    }
  } else {
    if (Array.isArray(opts.fallbackActivity)) {
      for (const item of opts.fallbackActivity.slice(-60)) {
        if (item && (item.kind === "thinking" || item.kind === "tool") && typeof item.title === "string") {
          activity.push({
            kind: item.kind,
            title: item.title.slice(0, 1200),
            ...(typeof item.detail === "string" ? { detail: item.detail } : {}),
            ...(item.status === "running" || item.status === "done" || item.status === "error"
              ? { status: item.status }
              : {}),
            ...(typeof item.durationMs === "number" ? { durationMs: item.durationMs } : {}),
            ...(typeof item.outputPreview === "string" ? { outputPreview: item.outputPreview.slice(0, 600) } : {})
          });
        }
      }
    }
    if (typeof opts.fallbackPartialText === "string") {
      partialText = opts.fallbackPartialText;
    }
    const lastItem = activity[activity.length - 1];
    lastKind = lastItem ? lastItem.kind : partialText.trim() ? "text" : undefined;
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

  // Without a server-side run, a step the client still shows as running means it is live.
  const clientSawRunningStep = activity.some((a) => a.kind === "tool" && a.status === "running");
  const status: BtwActivitySnapshot["status"] = opts.run
    ? opts.run.status
    : hasError
      ? "error"
      : clientSawRunningStep
        ? "running"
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
    partialText: partialText.slice(-3000),
    ...(lastKind ? { lastKind } : {})
  };
}

// ---- Plain-English steps ---------------------------------------------------

export function formatDuration(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

function shortLine(text: string, max = 140): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Backticks inside a `code` span would break it; swap them for plain quotes. */
function codeSafe(text: string): string {
  return text.replace(/`/g, "'");
}

/** Sorts a tool name from either agent (`Bash`, `run_command`, `Read`, `view_file`, …) into a step kind. */
export function classifyTool(title: string): BtwStepKind {
  const t = title.toLowerCase();
  if (/^(task|agent|subagent)$/.test(t) || t.includes("subagent")) return "agent";
  if (/todo|plan|task_boundary|notify_user/.test(t)) return "plan";
  if (/bash|shell|command|terminal|exec|run_/.test(t)) return "command";
  if (/web|url|fetch|browser|http/.test(t)) return "web";
  if (/grep|glob|search|find/.test(t)) return "search";
  if (/write|edit|replace|patch|create|insert|delete|remove|move|rename/.test(t)) return "edit";
  if (/read|view|list|^ls$|cat|open|outline|notebook/.test(t)) return "read";
  return "other";
}

/**
 * The gist of a shell command: its first real step, without `cd`/`echo` noise.
 * `git worktree list && echo "--- REMOTES ---" && git remote -v` → `git worktree list (+1 more)`.
 */
export function summarizeCommand(raw: string): string {
  const text = raw.trim();
  const parts = text
    .replace(/…$/, "")
    .split(/\s*(?:&&|\|\||;)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const real = parts.filter(
    (p) => !/^(echo|printf)\b/.test(p) && !/^cd\s/.test(p) && !/^(true|set\s+-[a-z]+)$/.test(p)
  );
  const list = real.length > 0 ? real : parts;
  const head = list[0] ?? text;
  const more = list.length - 1;
  const shown = shortLine(head, 56);
  return more > 0 ? `${shown} (+${more} more)` : shown;
}

function stepVerb(kind: BtwStepKind, title: string, running: boolean): string {
  const t = title.toLowerCase();
  const pick = (now: string, past: string) => (running ? now : past);
  switch (kind) {
    case "command":
      return pick("Running", "Ran");
    case "read":
      return /list|^ls$/.test(t) ? pick("Listing", "Listed") : pick("Reading", "Read");
    case "edit":
      if (/delete|remove/.test(t)) return pick("Deleting", "Deleted");
      if (/^write$|write_to|create/.test(t)) return pick("Writing", "Wrote");
      return pick("Editing", "Edited");
    case "search":
      return pick("Searching for", "Searched for");
    case "web":
      return /search/.test(t) ? pick("Searching the web for", "Searched the web for") : pick("Fetching", "Fetched");
    case "plan":
      return pick("Updating its plan", "Updated its plan");
    case "agent":
      return pick("Running a subagent", "Ran a subagent");
    default:
      return pick("Using", "Used");
  }
}

function stepTarget(kind: BtwStepKind, title: string, detail?: string): string | undefined {
  if (kind === "plan") return undefined;
  if (kind === "other") return codeSafe(detail ? `${title}: ${shortLine(detail, 40)}` : title);
  if (!detail?.trim()) return kind === "agent" ? undefined : codeSafe(title);
  if (kind === "command") return codeSafe(summarizeCommand(detail));
  return codeSafe(shortLine(detail, 56));
}

/** One activity item as a plain-English step. */
export function describeStep(item: Pick<AgentActivityItem, "title" | "detail">, state: BtwStep["state"]): BtwStep {
  const kind = classifyTool(item.title);
  const target = stepTarget(kind, item.title, item.detail);
  return {
    kind,
    verb: stepVerb(kind, item.title, state === "running"),
    ...(target ? { target } : {}),
    state
  };
}

/** The run's tool steps, newest last, with identical neighbours folded together. */
export function buildBtwSteps(snapshot: BtwActivitySnapshot, limit = 6): BtwStep[] {
  const tools = snapshot.activity.filter((a) => a.kind === "tool");
  const last = snapshot.activity[snapshot.activity.length - 1];
  const steps: BtwStep[] = [];
  tools.forEach((tool, i) => {
    const isLast = i === tools.length - 1;
    const running =
      snapshot.status === "running" &&
      tool.status !== "done" &&
      tool.status !== "error" &&
      (tool.status === "running" || (isLast && last === tool));
    const state: BtwStep["state"] = tool.status === "error" ? "error" : running ? "running" : "done";
    const step = describeStep(tool, state);
    const prev = steps[steps.length - 1];
    if (prev && prev.kind === step.kind && prev.target === step.target && prev.state === "done" && step.state === "done") {
      prev.repeat = (prev.repeat ?? 1) + 1;
      return;
    }
    steps.push(step);
  });
  return steps.slice(-limit);
}

function stepPhrase(step: BtwStep): string {
  return `${step.verb}${step.target ? ` \`${step.target}\`` : ""}`;
}

function countKinds(snapshot: BtwActivitySnapshot): Record<BtwStepKind, number> {
  const counts: Record<BtwStepKind, number> = {
    command: 0,
    read: 0,
    edit: 0,
    search: 0,
    web: 0,
    plan: 0,
    agent: 0,
    other: 0
  };
  for (const a of snapshot.activity) {
    if (a.kind === "tool") counts[classifyTool(a.title)] += 1;
  }
  return counts;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function uniqueTargets(snapshot: BtwActivitySnapshot, kind: BtwStepKind, max: number): string[] {
  const seen: string[] = [];
  for (const a of snapshot.activity) {
    if (a.kind !== "tool" || classifyTool(a.title) !== kind || !a.detail?.trim()) continue;
    const target = codeSafe(shortLine(a.detail, 48));
    if (!seen.includes(target)) seen.push(target);
  }
  return seen.slice(-max);
}

function runFacts(snapshot: BtwActivitySnapshot, opts: { lastUpdate?: boolean } = {}): string[] {
  const facts: string[] = [];
  if (snapshot.elapsedSeconds > 0) {
    facts.push(snapshot.status === "running" ? `${formatDuration(snapshot.elapsedSeconds)} elapsed` : `took ${formatDuration(snapshot.elapsedSeconds)}`);
  }
  if (snapshot.toolCount > 0) facts.push(plural(snapshot.toolCount, "step"));
  if (opts.lastUpdate && snapshot.status === "running") {
    facts.push(
      snapshot.lastEventAgeSeconds <= 2 ? "updated just now" : `updated ${formatDuration(snapshot.lastEventAgeSeconds)} ago`
    );
  }
  return facts;
}

function thoughtSnippet(text: string, max = 220): string {
  const firstPara = text.trim().split(/\n\s*\n/)[0] ?? text;
  return shortLine(firstPara, max);
}

function errorCard(snapshot: BtwActivitySnapshot, headline: string): BtwCard {
  return {
    verdict: "error",
    headline,
    body: snapshot.errorMessage
      ? `The agent reported: ${shortLine(snapshot.errorMessage, 260)}`
      : "The run ended with an error. Open the thread to see the details.",
    facts: runFacts(snapshot),
    steps: buildBtwSteps(snapshot, 3)
  };
}

function doingCard(snapshot: BtwActivitySnapshot, recentMessages: Pick<MessageRecord, "role" | "content">[]): BtwCard {
  if (snapshot.hasError) return errorCard(snapshot, "Stopped on an error");
  const steps = buildBtwSteps(snapshot, 5);
  const running = snapshot.status === "running";

  if (!running) {
    if (snapshot.activity.length === 0 && !snapshot.partialText.trim()) {
      const lastUser = [...recentMessages].reverse().find((m) => m.role === "user");
      return {
        verdict: "idle",
        headline: "Nothing is running right now",
        body: lastUser
          ? `The last request was: “${shortLine(lastUser.content, 160)}”`
          : "Send a message to start a run, then check in here anytime.",
        facts: [],
        steps: []
      };
    }
    const lastStep = steps[steps.length - 1];
    return {
      verdict: "idle",
      headline: snapshot.status === "cancelled" ? "The run was cancelled" : "The run has finished",
      body: lastStep ? `Its last step: ${stepPhrase(lastStep)}.` : undefined,
      facts: runFacts(snapshot),
      steps
    };
  }

  const last = snapshot.activity[snapshot.activity.length - 1];
  const beforeLast = snapshot.activity[snapshot.activity.length - 2];
  const current = steps[steps.length - 1];
  const facts = runFacts(snapshot, { lastUpdate: true });
  const replySoFar = snapshot.partialText.trim()
    ? `So far: “${shortLine(snapshot.partialText.slice(-400), 220)}”`
    : undefined;

  if (snapshot.lastKind === "text" && replySoFar) {
    return { verdict: "active", headline: "Writing its reply", body: replySoFar, facts, steps: steps.slice(-3) };
  }
  if (current?.state === "running") {
    const why = last?.kind === "tool" && beforeLast?.kind === "thinking" ? beforeLast.title : undefined;
    return {
      verdict: "active",
      headline: stepPhrase(current),
      ...(why ? { body: `Why: “${thoughtSnippet(why, 200)}”` } : {}),
      facts,
      steps
    };
  }
  if (last?.kind === "thinking") {
    return {
      verdict: "active",
      headline: steps.length > 0 ? "Thinking about the next step" : "Thinking through the task",
      body: `Latest thought: “${thoughtSnippet(last.title)}”`,
      facts,
      steps: steps.slice(-3)
    };
  }
  if (current) {
    return {
      verdict: "active",
      headline: "Deciding the next step",
      body: `Just finished: ${stepPhrase(current)}.`,
      facts,
      steps
    };
  }
  if (replySoFar) {
    return { verdict: "active", headline: "Writing its reply", body: replySoFar, facts, steps: [] };
  }
  return {
    verdict: "active",
    headline: "Starting up",
    body: "Waiting for the first step or reply. Agents often take a few seconds to load the project.",
    facts,
    steps: []
  };
}

const STUCK_QUIET_SECONDS = 45;
const LIKELY_STUCK_SECONDS = 180;

function isLongCommand(item?: Pick<AgentActivityItem, "title" | "detail">): boolean {
  if (!item) return false;
  const combined = `${item.title} ${item.detail ?? ""}`.toLowerCase();
  return /test|vitest|jest|pytest|build|xcodebuild|simctl|npm (run|ci|install)|tsc|install|cargo|gradle|docker|deploy|sleep/.test(combined);
}

function stuckCard(snapshot: BtwActivitySnapshot): BtwCard {
  if (snapshot.hasError) {
    return { ...errorCard(snapshot, "Not stuck: it stopped on an error") };
  }
  if (snapshot.status !== "running") {
    return {
      verdict: "idle",
      headline: "Not stuck: nothing is running",
      body:
        snapshot.toolCount > 0
          ? `The last run finished after ${plural(snapshot.toolCount, "step")}.`
          : "Start a run and check back here if it goes quiet.",
      facts: runFacts(snapshot),
      steps: []
    };
  }
  const steps = buildBtwSteps(snapshot, 3);
  const facts = runFacts(snapshot, { lastUpdate: true });
  const lastTool = [...snapshot.activity].reverse().find((a) => a.kind === "tool");

  if (snapshot.repeatedToolCount >= 3 && snapshot.latestTool) {
    const step = describeStep(snapshot.latestTool, "done");
    return {
      verdict: "slow",
      headline: "Possibly going in circles",
      body: `It ran ${step.target ? `\`${step.target}\`` : "the same step"} ${snapshot.repeatedToolCount} times in a row. If the next step repeats again, send it a nudge or cancel the run.`,
      facts,
      steps
    };
  }
  const quiet = snapshot.lastEventAgeSeconds;
  if (quiet >= STUCK_QUIET_SECONDS) {
    const current = steps[steps.length - 1];
    const quietFor = formatDuration(quiet);
    if (isLongCommand(lastTool) && current?.state === "running") {
      return {
        verdict: "slow",
        headline: `Busy with a long command (${quietFor} quiet)`,
        body: `${stepPhrase(current)} is still going. Builds and tests often print nothing for a while; give it another minute or two before cancelling.`,
        facts,
        steps
      };
    }
    if (quiet >= LIKELY_STUCK_SECONDS) {
      return {
        verdict: "slow",
        headline: `Probably stuck: no update for ${quietFor}`,
        body: "No new step, thought or text in a long time. It may be waiting on a hung command or a slow model call; cancelling and retrying is reasonable.",
        facts,
        steps
      };
    }
    return {
      verdict: "slow",
      headline: `Quiet for ${quietFor}`,
      body: "Probably waiting on a slow command or the model. If it stays quiet past three minutes, consider cancelling.",
      facts,
      steps
    };
  }
  return {
    verdict: "active",
    headline: "Not stuck: it's making progress",
    body:
      snapshot.toolCount > 0
        ? `Last update ${quiet <= 2 ? "just now" : `${formatDuration(quiet)} ago`}, ${plural(snapshot.toolCount, "step")} so far.`
        : `Last update ${quiet <= 2 ? "just now" : `${formatDuration(quiet)} ago`}.`,
    facts,
    steps: []
  };
}

function summaryCard(snapshot: BtwActivitySnapshot, recentMessages: Pick<MessageRecord, "role" | "content">[]): BtwCard {
  if (snapshot.hasError && snapshot.activity.length === 0) {
    return errorCard(snapshot, "Stopped on an error before its first step");
  }
  const running = snapshot.status === "running";
  if (snapshot.activity.length === 0 && !snapshot.partialText.trim()) {
    const lastAssistant = [...recentMessages].reverse().find((m) => m.role === "assistant" && m.content.trim());
    return {
      verdict: running ? "active" : "idle",
      headline: running ? "Nothing to summarize yet" : "No run to summarize",
      body: running
        ? "The run has only just started. Check back after its first few steps."
        : lastAssistant
          ? `The last reply began: “${shortLine(lastAssistant.content, 200)}”`
          : undefined,
      facts: runFacts(snapshot),
      steps: []
    };
  }

  const counts = countKinds(snapshot);
  const facts: string[] = [];
  if (counts.command) facts.push(plural(counts.command, "command"));
  if (counts.read) facts.push(plural(counts.read, "read"));
  if (counts.search) facts.push(plural(counts.search, "search", "searches"));
  if (counts.edit) facts.push(plural(counts.edit, "edit"));
  if (counts.web) facts.push(plural(counts.web, "web lookup"));
  if (counts.agent) facts.push(plural(counts.agent, "subagent"));
  if (snapshot.elapsedSeconds > 0) facts.push(formatDuration(snapshot.elapsedSeconds));

  const lines: string[] = [];
  const edited = uniqueTargets(snapshot, "edit", 4);
  const read = uniqueTargets(snapshot, "read", 4);
  if (edited.length > 0) lines.push(`**Changed:** ${edited.map((t) => `\`${t}\``).join(", ")}`);
  if (read.length > 0) lines.push(`**Looked at:** ${read.map((t) => `\`${t}\``).join(", ")}`);
  if (snapshot.partialText.trim()) {
    lines.push(`**Reply so far:** “${shortLine(snapshot.partialText.slice(-500), 200)}”`);
  } else if (snapshot.latestThinking) {
    lines.push(`**Latest thought:** “${thoughtSnippet(snapshot.latestThinking, 180)}”`);
  }

  const stepsText = snapshot.toolCount > 0 ? plural(snapshot.toolCount, "step") : "no tool steps";
  const headline = snapshot.hasError
    ? `Stopped on an error after ${stepsText}`
    : running
      ? `${stepsText[0]!.toUpperCase()}${stepsText.slice(1)} so far`
      : `Finished after ${stepsText}`;
  return {
    verdict: snapshot.hasError ? "error" : running ? "active" : "idle",
    headline,
    ...(lines.length > 0 ? { body: lines.join("  \n") } : {}),
    facts,
    steps: buildBtwSteps(snapshot, 6)
  };
}

/** The structured instant answer for a preset chip. */
export function buildInstantBtwCard(
  preset: BtwPreset,
  snapshot: BtwActivitySnapshot,
  recentMessages: Pick<MessageRecord, "role" | "content">[] = []
): BtwCard {
  if (preset === "doing") return doingCard(snapshot, recentMessages);
  if (preset === "stuck") return stuckCard(snapshot);
  return summaryCard(snapshot, recentMessages);
}

/** A card as Markdown, for copying and for clients that only read `answer`. */
export function btwCardToMarkdown(card: BtwCard): string {
  const lines = [`**${card.headline}**`];
  if (card.body) lines.push("", card.body);
  if (card.steps.length > 0) {
    lines.push("");
    for (const s of card.steps) {
      const suffix =
        (s.repeat && s.repeat > 1 ? ` ×${s.repeat}` : "") +
        (s.state === "running" ? " (in progress)" : s.state === "error" ? " (failed)" : "");
      lines.push(`- ${stepPhrase(s)}${suffix}`);
    }
  }
  if (card.facts.length > 0) lines.push("", card.facts.join(" · "));
  return lines.join("\n");
}

/**
 * Zero-quota instant `/btw` answers built straight from live run activity and recent
 * thread messages.
 */
export function buildInstantBtwSummary(
  preset: BtwPreset,
  snapshot: BtwActivitySnapshot,
  recentMessages: Pick<MessageRecord, "role" | "content">[] = []
): { answer: string; verdict: BtwVerdict; card: BtwCard } {
  const card = buildInstantBtwCard(preset, snapshot, recentMessages);
  return { answer: btwCardToMarkdown(card), verdict: card.verdict, card };
}

// ---- Model side questions --------------------------------------------------

const AGENT_NAMES: Record<string, string> = {
  claude: "Claude Code",
  antigravity: "Antigravity"
};

export function btwAgentName(agentId: string | null | undefined): string {
  if (!agentId) return "the agent";
  return AGENT_NAMES[agentId] ?? agentId.replace(/^grok-?/, "Grok ").trim();
}

/** The natural question behind each preset chip, for a deeper model answer. */
export function btwPresetQuestion(preset: BtwPreset): string {
  if (preset === "doing") return "What is the agent doing right now, and why?";
  if (preset === "stuck") return "Does the run look stuck, looping or healthy? What should I do, if anything?";
  return "Summarize what the run has done so far and what it is likely to do next.";
}

function stepLineForPrompt(item: AgentActivityItem, index: number, snapshot: BtwActivitySnapshot): string {
  const isLastTool = index === snapshot.activity.length - 1;
  const state: BtwStep["state"] =
    item.status === "error"
      ? "error"
      : snapshot.status === "running" && item.status !== "done" && (item.status === "running" || isLastTool)
        ? "running"
        : "done";
  const step = describeStep(item, state);
  const parts = [`${stepPhrase(step)}`];
  const meta = [
    `tool ${item.title}`,
    state === "running" ? "in progress" : state === "error" ? "failed" : "done",
    typeof item.durationMs === "number" ? `${(item.durationMs / 1000).toFixed(1)}s` : ""
  ].filter(Boolean);
  parts.push(`(${meta.join(", ")})`);
  if (item.detail && step.kind === "command" && item.detail.length > 0) {
    parts.push(`\n   command: ${shortLine(item.detail, 160)}`);
  }
  return parts.join(" ");
}

/**
 * The prompt for a side-channel `/btw` model call: what the run is for, what it has
 * done, and a strict answer format so replies come back short and structured.
 */
export function buildBtwModelPrompt(opts: {
  question: string;
  snapshot: BtwActivitySnapshot;
  recentMessages: Pick<MessageRecord, "role" | "agent" | "content">[];
  workspaceName?: string;
}): string {
  const { snapshot } = opts;
  const agentName = btwAgentName(snapshot.agent);
  const lastUser = [...opts.recentMessages].reverse().find((m) => m.role === "user");
  const earlier = opts.recentMessages
    .filter((m) => m !== lastUser)
    .slice(-4)
    .map((m) => `- ${m.role === "user" ? "Luka" : btwAgentName(m.agent ?? null)}: ${shortLine(m.content, 300)}`)
    .join("\n");

  const indexed = snapshot.activity.map((item, i) => ({ item, i }));
  const toolLines = indexed
    .filter(({ item }) => item.kind === "tool")
    .slice(-20)
    .map(({ item, i }, n) => `${n + 1}. ${stepLineForPrompt(item, i, snapshot)}`)
    .join("\n");
  const outputs = indexed
    .filter(({ item }) => item.kind === "tool" && item.outputPreview?.trim())
    .slice(-3)
    .map(({ item }) => `- ${item.title}${item.detail ? ` ${shortLine(item.detail, 60)}` : ""}:\n${item.outputPreview!.trim().slice(0, 400)}`)
    .join("\n");

  const statusLine = [
    `Agent: ${agentName}`,
    `status: ${snapshot.status}`,
    snapshot.elapsedSeconds > 0 ? `${formatDuration(snapshot.elapsedSeconds)} elapsed` : "",
    `${plural(snapshot.toolCount, "tool step")}`,
    snapshot.status === "running" ? `last update ${formatDuration(snapshot.lastEventAgeSeconds)} ago` : "",
    snapshot.repeatedToolCount >= 3 ? `same step repeated ${snapshot.repeatedToolCount}× in a row` : ""
  ]
    .filter(Boolean)
    .join(" · ");

  const sections = [
    `You answer a quick /btw side question in Luka's AI hub. A coding agent (${agentName}) is working on a task; you are not that agent, you are reading its live activity log below. Your answer never interrupts or changes the run.`,
    "",
    "How to answer:",
    "- Open with the direct answer in one sentence. No greeting, no preamble, no restating the question.",
    "- Then, only if they add something, up to 3 short bullets with the specifics: files, commands, results, what it will likely do next.",
    "- Stay under 110 words. Plain English. Put file paths, commands and tool names in `backticks`.",
    "- Use only the facts below. If the log doesn't show something, say so in a few words instead of guessing.",
    "- You can't run tools, read files or change the run, so never offer to or say you will.",
    "",
    "## The task",
    lastUser ? shortLine(lastUser.content, 1200) : "(No user message in this thread yet.)",
    opts.workspaceName ? `Workspace: ${opts.workspaceName}` : "",
    "",
    "## Run",
    statusLine,
    snapshot.hasError ? `Error: ${shortLine(snapshot.errorMessage ?? "the run reported an error", 400)}` : "",
    toolLines ? `\n## Steps (oldest first)\n${toolLines}` : "\n## Steps\n(none yet)",
    outputs ? `\n## Latest tool output\n${outputs}` : "",
    snapshot.latestThinking ? `\n## Latest thinking\n${shortLine(snapshot.latestThinking, 900)}` : "",
    snapshot.partialText.trim() ? `\n## Reply drafted so far\n${snapshot.partialText.trim().slice(-1200)}` : "",
    earlier ? `\n## Earlier in the thread\n${earlier}` : "",
    "",
    "## Luka's question",
    opts.question.trim()
  ];
  return sections.filter((s, i, arr) => s !== "" || (i > 0 && arr[i - 1] !== "")).join("\n");
}

export interface BtwModelOption {
  id: string;
  label: string;
  efforts: EffortLevel[];
}

export interface BtwModelCatalog {
  models: BtwModelOption[];
  selection?: { model?: string; effort?: EffortLevel | null };
}

export interface BtwModelChoice {
  model?: string;
  effort?: EffortLevel;
  /** "Haiku 5.5 · low", shown under the answer. */
  label?: string;
}

function lowestEffort(efforts: EffortLevel[]): EffortLevel | undefined {
  const order: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];
  return [...efforts].sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
}

function choice(model: BtwModelOption): BtwModelChoice {
  const effort = lowestEffort(model.efforts);
  return { model: model.id, ...(effort ? { effort } : {}), label: effort ? `${model.label} · ${effort}` : model.label };
}

/**
 * A fast, cheap model for side questions, and only flags the CLI accepts:
 * - Claude: Haiku at low effort.
 * - Antigravity: the saved model at its lowest level. Orchestrators have no levels and
 *   are slow, so their Gemini sibling ("Orchestrator (Neon)" → "Gemini 4 Neon") answers
 *   instead. Without a model list, nothing is overridden (agy rejects `--effort` for
 *   models without levels).
 */
export function resolveFastBtwModel(agentId: string, catalog?: BtwModelCatalog): BtwModelChoice {
  if (agentId === "claude") {
    const haiku = catalog?.models.find((m) => m.id === "haiku");
    return { model: "haiku", effort: "low", label: `${haiku?.label ?? "Haiku"} · low` };
  }
  if (agentId !== "antigravity" || !catalog || catalog.models.length === 0) return {};
  const withLevels = catalog.models.filter((m) => m.efforts.length > 0);
  const saved = catalog.models.find((m) => m.id === catalog.selection?.model);
  if (saved && saved.efforts.length > 0) return choice(saved);
  if (saved) {
    const family = /\(([^)]+)\)\s*$/.exec(saved.label)?.[1]?.toLowerCase();
    const sibling = family
      ? withLevels.find((m) => m.label.toLowerCase().includes(family) || m.id.toLowerCase().includes(family))
      : undefined;
    if (sibling) return choice(sibling);
  }
  const gemini = withLevels.find((m) => m.id.startsWith("gemini"));
  if (gemini) return choice(gemini);
  if (withLevels[0]) return choice(withLevels[0]);
  return saved ? { model: saved.id, label: saved.label } : {};
}

/**
 * Picks the fastest Flash-class Gemini model found in the real `agy models` catalog
 * for background run narration. Never guesses an ID outside the catalog and never
 * passes `--effort` for models that do not advertise effort levels.
 */
export function resolveFlashNarratorModel(catalog?: BtwModelCatalog): BtwModelChoice {
  if (!catalog || catalog.models.length === 0) return {};
  const nonOrchestrator = catalog.models.filter(
    (m) => !m.id.toLowerCase().includes("orchestrator") && !m.label.toLowerCase().includes("orchestrator")
  );
  const geminiPool = nonOrchestrator.filter(
    (m) => m.id.toLowerCase().includes("gemini") || m.label.toLowerCase().includes("gemini")
  );
  const pool = geminiPool.length > 0 ? geminiPool : nonOrchestrator;
  if (pool.length === 0) return resolveFastBtwModel("antigravity", catalog);

  const pickLowest = (m: BtwModelOption): BtwModelChoice =>
    m.efforts.length > 0 ? choice(m) : { model: m.id, label: m.label };

  const flashOrLite = pool.find((m) => /\b(flash|lite)\b/i.test(`${m.id} ${m.label}`));
  if (flashOrLite) return pickLowest(flashOrLite);

  // Lightest Gemini tiers in current agy catalogs (e.g. Gemini 4 Hydrogen -> Carbon).
  const hydrogen = pool.find((m) => /hydrogen/i.test(`${m.id} ${m.label}`));
  if (hydrogen) return pickLowest(hydrogen);

  const carbon = pool.find((m) => /carbon/i.test(`${m.id} ${m.label}`));
  if (carbon) return pickLowest(carbon);

  const withLevels = pool.filter((m) => m.efforts.length > 0);
  if (withLevels[0]) return choice(withLevels[0]);

  return pickLowest(pool[0]!);
}

/** A short, human reason for a failed side question. */
export function friendlyBtwError(agentId: string, raw: string): string {
  const name = btwAgentName(agentId);
  const text = raw.trim();
  if (/^aborted$/i.test(text) || /cancel/i.test(text)) return "Cancelled.";
  if (/timed? ?out/i.test(text)) return `${name} took too long to answer, so the question was dropped.`;
  if (/not found on path|enoent/i.test(text)) return `${name} isn't installed on this Mac (its CLI wasn't found).`;
  if (/--effort is not supported|invalid model selection/i.test(text)) {
    return `${name} rejected the model or thinking level picked for side questions.`;
  }
  if (/quota|rate.?limit|exhausted|429|usage limit|limit reached/i.test(text)) {
    return `${name} is out of quota right now. Try the other agent.`;
  }
  if (/sign.?in|log.?in|auth|credential|unauthori[sz]ed|401|403/i.test(text)) {
    return `${name} needs you to sign in again before it can answer.`;
  }
  const firstLine = text.split(/\r?\n/).find((l) => l.trim()) ?? text;
  return `${name} couldn't answer: ${shortLine(firstLine, 200)}`;
}
