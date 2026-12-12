import type { ContextWindowUsage, UsageSignal } from "../types.js";

export const WORK_ENV_PATTERNS: readonly RegExp[] = [/^(HIREAI|NEBCORE|NEBGUARD)_/i];

/**
 * Scrubs work/company credentials and any extra blocked env keys before spawning
 * local CLIs or git subprocesses.
 */
export function scrubPersonalEnv(
  baseEnv: NodeJS.ProcessEnv,
  extraBlocked: readonly RegExp[] = []
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  const blocked = [...WORK_ENV_PATTERNS, ...extraBlocked];

  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (blocked.some((pattern) => pattern.test(key))) {
      continue;
    }
    clean[key] = value;
  }

  return clean;
}

function unitToSeconds(amount: number, unit: string): number {
  const norm = unit.toLowerCase();
  if (norm.startsWith("h")) return amount * 3600;
  if (norm.startsWith("m")) return amount * 60;
  return amount;
}

/**
 * Extracts concrete retry/reset timing from CLI errors or headers when present.
 * Never fabricates cooldowns or quota percentages.
 */
export function parseRetryAfterSeconds(
  text: string,
  now = new Date()
): { retryAfterSeconds?: number; cooldownUntil?: string } {
  if (!text.trim()) return {};

  const headerMatch = text.match(/\bretry-after\s*:\s*(\d+)/i);
  if (headerMatch) {
    const seconds = Number.parseInt(headerMatch[1], 10);
    if (Number.isFinite(seconds) && seconds > 0) {
      return {
        retryAfterSeconds: seconds,
        cooldownUntil: new Date(now.getTime() + seconds * 1000).toISOString()
      };
    }
  }

  const phraseMatch = text.match(
    /\b(?:retry\s+(?:after|in)|try\s+again\s+in|wait)\s+(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/i
  );
  if (phraseMatch) {
    const amount = Number.parseInt(phraseMatch[1], 10);
    if (Number.isFinite(amount) && amount > 0) {
      const seconds = unitToSeconds(amount, phraseMatch[2]);
      return {
        retryAfterSeconds: seconds,
        cooldownUntil: new Date(now.getTime() + seconds * 1000).toISOString()
      };
    }
  }

  const isoMatch = text.match(
    /\b(?:until|at|resets?(?:\s+at)?)\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))/i
  );
  if (isoMatch) {
    const parsed = new Date(isoMatch[1]);
    if (!Number.isNaN(parsed.getTime())) {
      const diffSeconds = Math.max(0, Math.ceil((parsed.getTime() - now.getTime()) / 1000));
      return {
        retryAfterSeconds: diffSeconds,
        cooldownUntil: parsed.toISOString()
      };
    }
  }

  // "resets 15:45", "resets 3:45pm" and "resets 3pm" (Claude Code at its session limit).
  const clockMatch = text.match(/\bresets?(?:\s+at)?\s+(?:(\d{1,2}):(\d{2})(?:\s*(am|pm))?|(\d{1,2})\s*(am|pm))\b/i);
  if (clockMatch) {
    let hours = Number.parseInt(clockMatch[1] ?? clockMatch[4], 10);
    const minutes = Number.parseInt(clockMatch[2] ?? "0", 10);
    const meridiem = (clockMatch[3] ?? clockMatch[5])?.toLowerCase();

    if (meridiem === "pm" && hours < 12) hours += 12;
    if (meridiem === "am" && hours === 12) hours = 0;

    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      const target = new Date(now.getTime());
      target.setHours(hours, minutes, 0, 0);
      if (target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
      }
      const diffSeconds = Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 1000));
      return {
        retryAfterSeconds: diffSeconds,
        cooldownUntil: target.toISOString()
      };
    }
  }

  return {};
}

/**
 * Formats an ISO cooldown timestamp into a concise local `Cooldown until HH:MM` label.
 */
export function formatCooldownLabel(cooldownUntil: string): string {
  const date = new Date(cooldownUntil);
  if (Number.isNaN(date.getTime())) {
    return "Rate-limited";
  }
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `Cooldown until ${hh}:${mm}`;
}

export function suggestHandoffTarget(agentId: string): string {
  if (agentId === "claude") return "antigravity";
  if (agentId === "antigravity") return "claude";
  return "claude";
}

/**
 * Infers a model's context window size (in tokens) when the CLI does not report it.
 */
export function inferContextWindow(agentId: string, model?: string): number | undefined {
  const normAgent = agentId.toLowerCase();
  const normModel = (model ?? "").toLowerCase();
  if (/gemini-(?:2\.5|3|4)|orchestrator/i.test(normModel)) {
    return 1_000_000;
  }
  if (/claude-(?:opus|sonnet|fable)-5|(?:\[1m\]|\b1m\b)/i.test(normModel)) {
    return 1_000_000;
  }
  if (normModel.startsWith("claude-")) {
    return 200_000;
  }
  if (normAgent === "antigravity") {
    return 1_000_000;
  }
  if (normAgent === "claude") {
    return 200_000;
  }
  return undefined;
}

/**
 * Validates a single-step context window reading and rejects impossible
 * cumulative aggregates (above 105% of the effective context window).
 */
export function sanitizeContextUsage(
  usage: ContextWindowUsage | null | undefined,
  agentId?: string,
  fallbackModel?: string
): ContextWindowUsage | null {
  if (!usage || typeof usage.usedTokens !== "number" || !Number.isFinite(usage.usedTokens)) {
    return null;
  }
  if (usage.usedTokens < 0) return null;
  const effectiveWindow =
    typeof usage.contextWindow === "number" && usage.contextWindow > 0
      ? usage.contextWindow
      : inferContextWindow(agentId ?? usage.source, usage.model ?? fallbackModel);
  if (effectiveWindow && effectiveWindow > 0 && usage.usedTokens > effectiveWindow * 1.05) {
    return null;
  }
  return usage;
}

/**
 * A subscription limit in an engine's own words. Claude Code 2.1.340 prints "You've hit your
 * session limit · resets 3:45pm" (also weekly, Opus and Sonnet) and exits; older versions said
 * "usage limit" and "hit your limit".
 */
export const HARD_LIMIT = /usage limit|hit your (?:[a-z0-9-]+ ){0,2}limit|(?:session|weekly|5-hour) limit/i;

export function classifyUsageSignal(opts: {
  agentId: string;
  error?: string;
  stderr?: string;
  pending?: boolean;
  exitCode?: number | null;
  rawUsage?: { inputTokens?: number; outputTokens?: number; costUsd?: number };
  now?: Date;
}): UsageSignal {
  if (opts.pending) {
    return {
      status: "pending",
      code: "pending",
      label: "Pending",
      hint: "Waiting for async reply"
    };
  }

  const stderrTail = opts.stderr ? opts.stderr.trim().slice(-800) : "";
  const combined = [opts.error, stderrTail].filter(Boolean).join("\n").trim();
  const hasFailure =
    combined.length > 0 ||
    (opts.exitCode !== undefined && opts.exitCode !== null && opts.exitCode !== 0);

  if (hasFailure) {
    const rateLimitRegex = new RegExp(
      `\\b429\\b|rate.?limit|too many requests|\\bquota\\b|resource_exhausted|overloaded|high demand|${HARD_LIMIT.source}`, "i");

    if (rateLimitRegex.test(combined)) {
      const { retryAfterSeconds, cooldownUntil } = parseRetryAfterSeconds(combined, opts.now);
      const isHardQuota = HARD_LIMIT.test(combined) || /quota\s*(?:exceeded|exhausted)|resource_exhausted/i.test(combined);
      const isTransientDemand = /\b429\b|too many requests|overloaded|high demand/i.test(combined);
      const code = isHardQuota
        ? "quota_exceeded"
        : isTransientDemand && /overloaded|high demand/i.test(combined)
          ? "overloaded"
          : "rate_limited";
      const label = cooldownUntil ? formatCooldownLabel(cooldownUntil) : "Rate-limited";
      const suggestedHandoffTo = suggestHandoffTarget(opts.agentId);
      const targetLabel =
        suggestedHandoffTo === "antigravity"
          ? "Antigravity"
          : suggestedHandoffTo === "claude"
            ? "Claude Code"
            : suggestedHandoffTo;

      return {
        status: "rate_limited",
        code,
        label,
        retryAfterSeconds,
        cooldownUntil,
        suggestedHandoffTo,
        hint: `${opts.agentId} hit a limit (${label}). Hand off to ${targetLabel} or Grok to keep moving.`,
        ...opts.rawUsage
      };
    }

    if (/401|unauthorized|not logged in|invalid api key|authentication failed|login required/i.test(combined)) {
      return {
        status: "error",
        code: "auth_error",
        label: "Error",
        hint: "Authentication required for personal CLI account.",
        ...opts.rawUsage
      };
    }

    if (/ENOENT|command not found|spawn .* ENOENT/i.test(combined)) {
      return {
        status: "error",
        code: "binary_missing",
        label: "Error",
        hint: "CLI binary not found on PATH.",
        ...opts.rawUsage
      };
    }

    if (/^aborted$/i.test(combined)) {
      return {
        status: "error",
        code: "aborted",
        label: "Error",
        hint: "Turn aborted.",
        ...opts.rawUsage
      };
    }

    return {
      status: "error",
      code: "exit_error",
      label: "Error",
      hint: combined || `Exited with code ${opts.exitCode ?? "unknown"}`,
      ...opts.rawUsage
    };
  }

  return {
    status: "ok",
    code: "ok",
    label: "Ready",
    ...opts.rawUsage
  };
}
