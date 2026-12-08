import type {
  AgentActivityItem,
  AgentAdapter,
  AgentResponse,
  FileChangeSummary,
  RunSummaryCheck,
  RunSummaryData
} from "@luka-ai-hub/core";
import type { AccountsService } from "./accounts.js";
import {
  buildBtwSteps,
  classifyTool,
  extractRunActivitySnapshot,
  resolveFlashNarratorModel,
  type BtwModelCatalog
} from "./btw.js";

export const NARRATOR_INTERVAL_MS = 25_000;
export const NARRATOR_PHASE_COOLDOWN_MS = 10_000;
export const NARRATOR_TIMEOUT_MS = 12_000;

export type NarratorPhase = "understanding" | "planning" | "changing" | "checking";

const EMOJI_RE = /\p{Extended_Pictographic}/gu;

const IRREGULAR_GERUNDS: Record<string, string> = {
  run: "running",
  get: "getting",
  set: "setting",
  put: "putting",
  cut: "cutting",
  stop: "stopping",
  plan: "planning",
  scan: "scanning",
  grep: "grepping",
  wrap: "wrapping",
  skip: "skipping",
  drop: "dropping",
  map: "mapping",
  be: "being",
  see: "seeing",
  go: "going",
  do: "doing"
};

function toGerund(rawVerb: string): string {
  const lower = rawVerb.toLowerCase();
  if (IRREGULAR_GERUNDS[lower]) return IRREGULAR_GERUNDS[lower]!;
  if (lower.endsWith("ing")) return lower;
  if (lower.endsWith("ie")) return `${lower.slice(0, -2)}ying`;
  if (lower.endsWith("e") && !lower.endsWith("ee") && lower.length > 2) {
    return `${lower.slice(0, -1)}ing`;
  }
  return `${lower}ing`;
}

/** Lightweight phase classification for triggering narrator rewrites on phase shifts. */
export function deriveNarratorPhase(activity: AgentActivityItem[]): NarratorPhase {
  let latest: NarratorPhase = "understanding";
  for (const item of activity) {
    if (item.kind === "thinking") {
      if (latest === "understanding") latest = "planning";
      continue;
    }
    const kind = classifyTool(item.title);
    if (kind === "plan") {
      latest = "planning";
    } else if (kind === "edit") {
      latest = "changing";
    } else if (kind === "command") {
      const detail = (item.detail ?? "").toLowerCase();
      if (/(test|vitest|jest|pytest|build|lint|eslint|tsc|typecheck|xcodebuild)/.test(detail)) {
        latest = "checking";
      }
    } else if (kind === "read" || kind === "search" || kind === "web") {
      if (latest === "understanding") latest = "understanding";
    }
  }
  return latest;
}

function clipOneSentence(raw: string, maxChars = 120): string | null {
  let text = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_~]+/g, "")
    .replace(EMOJI_RE, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim();
  if (!text) return null;

  // Reject obvious error/refusal boilerplate from the narrator model itself.
  if (/^(error|sorry|i cannot|i can't|unable to|as an ai)\b/i.test(text)) {
    return null;
  }

  // First sentence only.
  const first = /^(.+?[.!?])(?:\s|$)/.exec(text);
  if (first) text = first[1]!;

  // Remove "Let me" / "I'll" if model slipped.
  text = text.replace(/^(?:let me|i['’]ll|i will)\s+(?:now\s+)?([a-zA-Z]+)\b/i, (_m, verb: string) => {
    return `I'm ${toGerund(verb)}`;
  });
  text = text.replace(/!/g, ".");

  // Trim to ~18 words / maxChars.
  const words = text.split(/\s+/);
  if (words.length > 20) {
    text = `${words.slice(0, 18).join(" ").replace(/[.,;:!?-]+$/, "")}.`;
  }
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars - 1);
    const space = cut.lastIndexOf(" ");
    text = `${(space > 48 ? cut.slice(0, space) : cut).replace(/[.,;:!?-]+$/, "")}.`;
  }
  return text.length >= 6 ? text : null;
}

export function cleanServerNarration(raw: string): string | null {
  return clipOneSentence(raw, 120);
}

function extractLatestBetweenStepSentence(partialText: string): string | null {
  if (!partialText.trim()) return null;
  const clean = partialText
    .replace(/```[\s\S]*?```/g, "\n")
    .replace(/```[\s\S]*$/g, "\n");
  const lines = clean
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 8 && !l.startsWith("{") && !l.startsWith("["));
  const last = lines[lines.length - 1];
  if (!last) return null;
  return last.slice(0, 200);
}

export function buildNarratorPrompt(opts: {
  userRequest: string;
  stepsText: string;
  latestSentence?: string | null;
}): string {
  const req = opts.userRequest.trim().replace(/\s+/g, " ").slice(0, 300);
  const parts = [
    "Rewrite what the coding agent is doing right now as ONE warm, plain-English sentence in first person.",
    "Rules:",
    "- First person, present tense (\"I'm reading...\", \"I'm updating...\", \"I'm checking...\").",
    "- At most 18 words. Say what and, when helpful, why.",
    "- Describe commands in words (\"running the tests\", \"checking git status\"), never paste raw commands.",
    "- Include file names only when helpful, with what they are (\"the sidebar code (WorkspaceSidebar.tsx)\").",
    "- Calm and honest if something failed. No emoji, no \"Let me\", no exclamation marks.",
    "- Output ONLY the single sentence, nothing else.",
    "",
    `Request: ${req || "(continuing task)"}`,
    `Recent steps:\n${opts.stepsText || "(just started)"}`
  ];
  if (opts.latestSentence) {
    parts.push(`Agent note: ${opts.latestSentence}`);
  }
  return parts.join("\n");
}

export interface RunNarratorController {
  notifyActivity(activity: AgentActivityItem[], partialText: string): void;
  stop(): void;
}

export interface CreateRunNarratorOptions {
  getRunId: () => string;
  userRequest: string;
  workspaceName: string;
  cwd: string;
  antigravityAdapter?: AgentAdapter;
  accounts?: AccountsService;
  emitNarration: (payload: { runId: string; text: string; phase: NarratorPhase; at: string }) => void;
  now?: () => number;
  intervalMs?: number;
  phaseCooldownMs?: number;
  timeoutMs?: number;
  logWarn?: (msg: string) => void;
  onUsage?: (res: AgentResponse) => void;
}

/**
 * Per-run Gemini Flash narrator (ADR 0018).
 * Runs at most one read-only `agy` side-question at a time every ~25 s or on phase change
 * when new steps arrived. Never retries in a loop and never blocks or slows the run.
 */
export function createRunNarrator(opts: CreateRunNarratorOptions): RunNarratorController {
  const now = opts.now ?? Date.now;
  const intervalMs = opts.intervalMs ?? NARRATOR_INTERVAL_MS;
  const phaseCooldownMs = opts.phaseCooldownMs ?? NARRATOR_PHASE_COOLDOWN_MS;
  const timeoutMs = opts.timeoutMs ?? NARRATOR_TIMEOUT_MS;
  const logWarn = opts.logWarn ?? ((msg: string) => console.warn(msg));

  let stopped = false;
  let inflight = false;
  let activeAbort: AbortController | null = null;
  let lastStepCount = 0;
  let lastCalledAt = 0;
  let lastPhase: NarratorPhase | null = null;
  let loggedSkipReason = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let latestActivity: AgentActivityItem[] = [];
  let latestPartialText = "";

  function logOnce(msg: string) {
    if (loggedSkipReason) return;
    loggedSkipReason = true;
    logWarn(msg);
  }

  async function maybeNarrate(forceOnPhaseChange: boolean): Promise<void> {
    if (stopped || inflight) return;
    const adapter = opts.antigravityAdapter;
    if (!adapter || adapter.stub) return;

    const toolCount = latestActivity.filter((a) => a.kind === "tool").length;
    const progressScore =
      latestActivity.length +
      latestActivity.filter((a) => a.status === "done" || a.status === "error").length;
    if (latestActivity.length === 0 || progressScore <= lastStepCount) return;

    const phase = deriveNarratorPhase(latestActivity);
    const tNow = now();
    const elapsedSinceCall = lastCalledAt === 0 ? Infinity : tNow - lastCalledAt;

    if (forceOnPhaseChange) {
      if (lastPhase === phase) return;
      if (lastCalledAt > 0 && elapsedSinceCall < phaseCooldownMs) return;
    } else if (lastCalledAt > 0 && elapsedSinceCall < intervalMs) {
      return;
    }

    if (opts.accounts?.isAgyGeminiLowQuota()) {
      logOnce("[narrator] Skipping Gemini Flash narration: active Google account Gemini quota is low.");
      return;
    }

    inflight = true;
    const snapshot = extractRunActivitySnapshot({
      fallbackActivity: latestActivity,
      fallbackPartialText: latestPartialText,
      nowMs: tNow
    });
    const steps = buildBtwSteps(snapshot, 12);
    const stepsText = steps
      .map(
        (s, i) =>
          `${i + 1}. ${s.verb}${s.target ? ` ${s.target}` : ""}${s.repeat && s.repeat > 1 ? ` (x${s.repeat})` : ""} [${s.state}]`
      )
      .join("\n");

    if (!stepsText && toolCount === 0 && latestActivity.every((a) => a.kind === "thinking" && a.title.length < 20)) {
      inflight = false;
      return;
    }

    lastStepCount = progressScore;
    lastCalledAt = tNow;
    lastPhase = phase;

    const ac = new AbortController();
    activeAbort = ac;
    const timeout = setTimeout(() => ac.abort(new Error("narrator timed out")), timeoutMs);

    try {
      const available = await adapter.available();
      if (!available || stopped) {
        if (!available) logOnce("[narrator] Antigravity unavailable; staying on free narrator lines.");
        return;
      }

      const catalog: BtwModelCatalog | undefined = opts.accounts
        ? await opts.accounts.modelCatalog("antigravity").catch(() => undefined)
        : undefined;
      if (stopped) return;

      const flash = resolveFlashNarratorModel(catalog);
      const prompt = buildNarratorPrompt({
        userRequest: opts.userRequest,
        stepsText,
        latestSentence: extractLatestBetweenStepSentence(latestPartialText)
      });

      const res = await adapter.send({
        prompt,
        cwd: opts.cwd,
        executionMode: "ask",
        workspaceName: opts.workspaceName,
        sideQuestion: true,
        signal: ac.signal,
        ...(flash.model ? { model: flash.model } : {}),
        ...(flash.effort ? { effort: flash.effort } : {})
      });
      opts.onUsage?.(res);

      if (stopped || ac.signal.aborted) return;
      if (res.error) {
        logOnce(`[narrator] Gemini Flash narration fell back to free layer: ${res.error.slice(0, 160)}`);
        return;
      }
      const cleaned = cleanServerNarration(res.text);
      if (!cleaned) return;
      opts.emitNarration({
        runId: opts.getRunId(),
        text: cleaned,
        phase,
        at: new Date(now()).toISOString()
      });
    } catch (err) {
      if (!stopped) {
        const msg = err instanceof Error ? err.message : String(err);
        logOnce(`[narrator] Gemini Flash narration skipped: ${msg.slice(0, 160)}`);
      }
    } finally {
      clearTimeout(timeout);
      if (activeAbort === ac) activeAbort = null;
      inflight = false;
    }
  }

  timer = setInterval(() => {
    void maybeNarrate(false);
  }, Math.min(intervalMs, 5000));
  timer.unref?.();

  return {
    notifyActivity(activity: AgentActivityItem[], partialText: string) {
      if (stopped) return;
      latestActivity = activity.map((item) => ({ ...item }));
      latestPartialText = partialText;
      const phase = deriveNarratorPhase(latestActivity);
      const phaseChanged = lastPhase !== null && phase !== lastPhase;
      const firstSubstantiveStep = lastCalledAt === 0 && latestActivity.some((a) => a.kind === "tool");
      if (phaseChanged || firstSubstantiveStep) {
        void maybeNarrate(phaseChanged);
      }
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      activeAbort?.abort(new Error("run finished"));
      activeAbort = null;
    }
  };
}

const CHECK_CMD_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(typecheck|tsc)\b/i, label: "Typecheck" },
  { pattern: /\b(lint|eslint)\b/i, label: "Lint" },
  { pattern: /\b(vitest|jest|pytest|node\s+--test|npm\s+test|tests?)\b/i, label: "Tests" },
  { pattern: /\b(build|vite\s+build)\b/i, label: "Build" }
];

/** Extracts passed/failed check status from the latest test/build/lint/typecheck steps. */
export function extractRunChecks(activity: AgentActivityItem[]): RunSummaryCheck[] {
  const latestByLabel = new Map<string, "passed" | "failed">();
  for (const item of activity) {
    if (item.kind !== "tool") continue;
    if (classifyTool(item.title) !== "command") continue;
    const detail = (item.detail ?? "").trim();
    if (!detail) continue;
    const status: "passed" | "failed" = item.status === "error" ? "failed" : "passed";
    let matchedAny = false;
    for (const rule of CHECK_CMD_PATTERNS) {
      if (rule.pattern.test(detail)) {
        latestByLabel.set(rule.label, status);
        matchedAny = true;
      }
    }
    if (!matchedAny && /\bcheck\b/i.test(detail)) {
      latestByLabel.set("Checks", status);
    }
  }
  return Array.from(latestByLabel.entries()).map(([label, status]) => ({ label, status }));
}

function summarizeFileListPlain(files: Array<{ path: string }>): string {
  const names = files.map((f) => f.path.split("/").pop() || f.path);
  if (names.length === 0) return "";
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]}, and ${names.length - 2} more`;
}

/** Deterministic free fallback summary (2-3 plain sentences) built from files, phases and checks. */
export function buildFallbackRunSummary(opts: {
  changedFiles: FileChangeSummary[];
  checks: RunSummaryCheck[];
  stepCount: number;
  userRequest: string;
}): string {
  const parts: string[] = [];
  if (opts.changedFiles.length > 0) {
    const names = summarizeFileListPlain(opts.changedFiles);
    const totalAdd = opts.changedFiles.reduce((sum, f) => sum + f.additions, 0);
    const totalDel = opts.changedFiles.reduce((sum, f) => sum + f.deletions, 0);
    parts.push(
      `I updated ${names} (${totalAdd} lines added, ${totalDel} removed) across ${opts.stepCount} steps.`
    );
  } else {
    parts.push(`I checked the workspace across ${opts.stepCount} steps without modifying files.`);
  }

  if (opts.checks.length > 0) {
    const passed = opts.checks.filter((c) => c.status === "passed").map((c) => c.label.toLowerCase());
    const failed = opts.checks.filter((c) => c.status === "failed").map((c) => c.label.toLowerCase());
    if (failed.length > 0) {
      parts.push(`Some checks need attention: ${failed.join(", ")} failed.`);
    } else if (passed.length > 0) {
      parts.push(`All checks passed (${passed.join(", ")}).`);
    }
  }
  return parts.join(" ");
}

function cleanRunSummaryText(raw: string): string | null {
  const stripped = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_~]+/g, "")
    .replace(EMOJI_RE, "")
    .replace(/[—–]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped || /^(error|sorry|i cannot|i can't|unable to|as an ai)\b/i.test(stripped)) {
    return null;
  }
  const sentences = stripped
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter(Boolean);
  const joined = (sentences.length > 0 ? sentences : [stripped]).slice(0, 3).join(" ").trim();
  return joined.length >= 16 ? joined.slice(0, 420) : null;
}

/**
 * Generates an end-of-run summary for qualifying runs (files changed or > 6 tool steps).
 * Uses Gemini Flash once with a deterministic free fallback if unavailable or slow.
 */
/** Zero-latency deterministic run summary used when closing SSE without waiting on an LLM turn. */
export function buildDeterministicRunSummary(opts: {
  userRequest: string;
  activity: AgentActivityItem[];
  changedFiles: FileChangeSummary[];
}): RunSummaryData | null {
  const toolCount = opts.activity.filter((a) => a.kind === "tool").length;
  if (opts.changedFiles.length === 0 && toolCount <= 6) {
    return null;
  }
  const checks = extractRunChecks(opts.activity);
  const stepCount = opts.activity.length;
  const files = opts.changedFiles.map((f) => ({
    path: f.path,
    additions: f.additions,
    deletions: f.deletions
  }));
  const fallback = buildFallbackRunSummary({
    changedFiles: opts.changedFiles,
    checks,
    stepCount,
    userRequest: opts.userRequest
  });
  return { summary: fallback, source: "rules", files, checks, stepCount };
}

export async function summarizeCompletedRun(opts: {
  getAntigravityAdapter: () => AgentAdapter | undefined;
  accounts?: AccountsService;
  userRequest: string;
  finalResponseText: string;
  activity: AgentActivityItem[];
  changedFiles: FileChangeSummary[];
  cwd?: string;
  workspaceName?: string;
  timeoutMs?: number;
  onUsage?: (res: AgentResponse) => void;
}): Promise<RunSummaryData | null> {
  const toolCount = opts.activity.filter((a) => a.kind === "tool").length;
  if (opts.changedFiles.length === 0 && toolCount <= 6) {
    return null;
  }

  const checks = extractRunChecks(opts.activity);
  const stepCount = opts.activity.length;
  const files = opts.changedFiles.map((f) => ({
    path: f.path,
    additions: f.additions,
    deletions: f.deletions
  }));
  const fallback = buildFallbackRunSummary({
    changedFiles: opts.changedFiles,
    checks,
    stepCount,
    userRequest: opts.userRequest
  });

  const adapter = opts.getAntigravityAdapter();
  const canUseFlash =
    adapter &&
    !adapter.stub &&
    !(opts.accounts?.isAgyGeminiLowQuota() ?? false);

  if (!canUseFlash) {
    return { summary: fallback, source: "rules", files, checks, stepCount };
  }

  const ac = new AbortController();
  const timeout = setTimeout(() => ac.abort(new Error("summary timed out")), opts.timeoutMs ?? NARRATOR_TIMEOUT_MS);
  try {
    const available = await adapter.available();
    if (!available) {
      return { summary: fallback, source: "rules", files, checks, stepCount };
    }
    const catalog: BtwModelCatalog | undefined = opts.accounts
      ? await opts.accounts.modelCatalog("antigravity").catch(() => undefined)
      : undefined;
    const flash = resolveFlashNarratorModel(catalog);
    const fileLines = files.slice(0, 8).map((f) => `- ${f.path} (+${f.additions}/-${f.deletions})`).join("\n");
    const checkLines = checks.map((c) => `- ${c.label}: ${c.status}`).join("\n");
    const prompt = [
      "Summarize what was just done in 2 or 3 short plain sentences for the user.",
      "Rules: friendly first person (\"I ...\"), focus on what changed and why, no jargon, no raw CLI commands, no bullet lists, no markdown, no emoji, and no em dashes.",
      `User request: ${opts.userRequest.slice(0, 260)}`,
      fileLines ? `Changed files:\n${fileLines}` : "Changed files: none",
      checkLines ? `Checks:\n${checkLines}` : "",
      opts.finalResponseText ? `Agent reply excerpt:\n${opts.finalResponseText.slice(0, 500)}` : "",
      "Return ONLY the 2 or 3 sentence summary."
    ]
      .filter(Boolean)
      .join("\n\n");

    const res = await adapter.send({
      prompt,
      cwd: opts.cwd,
      executionMode: "ask",
      workspaceName: opts.workspaceName,
      sideQuestion: true,
      signal: ac.signal,
      ...(flash.model ? { model: flash.model } : {}),
      ...(flash.effort ? { effort: flash.effort } : {})
    });
    opts.onUsage?.(res);
    const cleaned = !res.error ? cleanRunSummaryText(res.text) : null;
    if (cleaned) {
      return { summary: cleaned, source: "flash", files, checks, stepCount };
    }
  } catch {
    // Fall back silently so completed turns never delay or fail on summary errors.
  } finally {
    clearTimeout(timeout);
  }
  return { summary: fallback, source: "rules", files, checks, stepCount };
}
