import type { ThreadContextUsage, ThreadRecord, TwoStepChainPreset } from "../types.ts";

export function formatChars(chars: number): string {
  if (chars >= 1000) {
    const k = chars / 1000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(chars);
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ts = new Date(iso).getTime();
  // Epoch (or near-epoch) timestamps are placeholders, not real edits.
  if (Number.isNaN(ts) || ts < 86_400_000) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 30) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export interface AgentVisualMeta {
  id: string;
  shortName: string;
  roleHint: string;
  /** Single-letter glyph used instead of colour to tell agents apart. */
  monogram: string;
}

export function getAgentVisual(agentId: string | null | undefined): AgentVisualMeta {
  const norm = (agentId ?? "claude").toLowerCase();
  if (norm === "claude") {
    return { id: "claude", shortName: "Claude", roleHint: "UI, architecture, writing", monogram: "C" };
  }
  if (norm === "antigravity") {
    return { id: "antigravity", shortName: "Antigravity", roleHint: "Code, repo edits, tests", monogram: "A" };
  }
  if (norm === "codex") {
    return { id: "codex", shortName: "Codex", roleHint: "Code on your ChatGPT plan", monogram: "X" };
  }
  if (norm.startsWith("grok")) {
    return { id: "grok", shortName: "Grok", roleHint: "Run the persona on Grok Bot", monogram: "G" };
  }
  if (norm === "persona") {
    return { id: "persona", shortName: "Persona", roleHint: "Role cards: pm, critic, ops", monogram: "P" };
  }
  if (norm === "luka" || norm === "user") {
    return { id: norm, shortName: "You", roleHint: "", monogram: "L" };
  }
  return { id: norm, shortName: norm, roleHint: "Agent", monogram: norm.slice(0, 1).toUpperCase() || "?" };
}

/**
 * Infers a model's context window size (in tokens) when the CLI does not report it.
 */
export function inferContextWindowClient(agentId: string | null | undefined, model?: string | null): number | undefined {
  const normAgent = (agentId ?? "").toLowerCase();
  const normModel = (model ?? "").toLowerCase();
  if (/gemini-(?:2\.5|3|4)|orchestrator/i.test(normModel)) {
    return 1_000_000;
  }
  if (/claude-(?:opus|sonnet)-5|(?:\[1m\]|\b1m\b)/i.test(normModel)) {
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
 * Validates a single-step context usage snapshot on the client, rejecting
 * cumulative/corrupt readings above 105% of the effective context window.
 */
export function sanitizeContextUsageClient(
  usage: ThreadContextUsage | null | undefined,
  agentId?: string | null,
  activeModel?: string | null
): ThreadContextUsage | null {
  if (!usage || typeof usage.usedTokens !== "number" || !Number.isFinite(usage.usedTokens)) {
    return null;
  }
  if (usage.usedTokens < 0) return null;
  const effectiveWindow =
    usage.contextWindow && usage.contextWindow > 0
      ? usage.contextWindow
      : inferContextWindowClient(agentId ?? usage.agent, usage.model ?? activeModel);
  if (effectiveWindow && effectiveWindow > 0 && usage.usedTokens > effectiveWindow * 1.05) {
    return null;
  }
  return usage;
}

/**
 * Resolves the active per-agent context window reading and clamped fill fraction
 * (`0..1`) for a thread + selected agent.
 */
export function resolveThreadContextUsage(
  thread: ThreadRecord | null,
  selectedAgent: string,
  activeModel?: string | null
): {
  usage: ThreadContextUsage | null;
  effectiveWindow: number | undefined;
  fraction: number;
  isEstimated: boolean;
} {
  const rawUsage =
    thread?.agentContextUsage?.[selectedAgent] ??
    (thread?.contextUsage && thread.contextUsage.agent === selectedAgent ? thread.contextUsage : null);
  const usage = sanitizeContextUsageClient(rawUsage, selectedAgent, activeModel);
  const effectiveWindow =
    usage?.contextWindow && usage.contextWindow > 0
      ? usage.contextWindow
      : inferContextWindowClient(selectedAgent, usage?.model ?? activeModel);
  const isEstimated = !(usage?.contextWindow && usage.contextWindow > 0);
  const fraction =
    usage && usage.usedTokens > 0 && effectiveWindow && effectiveWindow > 0
      ? Math.min(1, Math.max(0, usage.usedTokens / effectiveWindow))
      : usage && usage.usedTokens > 0
        ? Math.min(0.85, Math.max(0.08, usage.usedTokens / 1_000_000))
        : 0;
  return { usage, effectiveWindow, fraction, isEstimated };
}

const CLAUDE_ALIAS_LABELS: Record<string, string> = {
  opus: "Opus 5.5",
  fable: "Fable 5.2",
  sonnet: "Sonnet 5.5",
  haiku: "Haiku 5.5",
  opusplan: "Opus Plan"
};

const EFFORT_SHORT_LABELS: Record<string, string> = {
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "XHigh",
  max: "Max"
};

/**
 * Formats a CLI model id + optional effort into a concise human-readable pill label.
 */
export function formatModelBadge(model?: string | null, effort?: string | null): string | null {
  const raw = model?.trim();
  if (!raw) return null;
  const low = raw.toLowerCase();
  let label = CLAUDE_ALIAS_LABELS[low];
  if (!label) {
    label = raw
      .replace(/^gemini-pro-orchestrator(?:-([a-z]+))?$/i, (_, t) => (t ? `Orchestrator ${t}` : "Orchestrator"))
      .replace(/-(low|medium|high|xhigh|max)$/i, "")
      // The id the CLI answers with: "claude-haiku-5-5" or "claude-haiku-5-5-20260901" is "Haiku 5.5".
      .replace(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i, (_, name, major, minor) => `${name} ${major}${minor ? `.${minor}` : ""}`)
      .replace(/-/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      // An id is not a word (S25): "GPT 6.2 Sol", "o3", in the casing their maker uses.
      .replace(/\bGpt\b/gi, "GPT")
      .replace(/^O(?=\d)/, "o");
  }
  const eff = effort?.trim().toLowerCase();
  const effLabel = eff ? EFFORT_SHORT_LABELS[eff] : undefined;
  return effLabel ? `${label} · ${effLabel}` : label;
}

export type HealthTone = "ok" | "warn" | "err" | "idle";

export function getHonestTone(statusLabel: string, available: boolean): HealthTone {
  const lower = statusLabel.toLowerCase();
  // S12: an engine whose own check failed is no more ready than a missing one.
  if (!available || lower === "unavailable" || lower === "not ready") return "idle";
  if (lower.includes("rate-limited") || lower === "error") return "err";
  if (lower.includes("cooldown") || lower.includes("pending")) return "warn";
  return "ok";
}

export function toneDotClass(tone: HealthTone): string {
  if (tone === "ok") return "bg-success";
  if (tone === "warn") return "bg-attention";
  if (tone === "err") return "bg-danger";
  return "bg-fg-3";
}

export function getHonestDotClass(statusLabel: string, available: boolean): string {
  return toneDotClass(getHonestTone(statusLabel, available));
}

export function getToolDotClass(status: string): string {
  if (status === "ok") return toneDotClass("ok");
  if (status === "blocked") return toneDotClass("err");
  if (status === "unauthenticated" || status === "unconfigured") return toneDotClass("warn");
  return toneDotClass("idle");
}

export const CHAIN_PRESETS: TwoStepChainPreset[] = [
  {
    id: "claude-ux-to-agy-code",
    label: "Claude UX → Antigravity Code",
    description: "Design UI/architecture with Claude, pause for review, then implement with Antigravity.",
    step1Agent: "claude",
    step1Instruction:
      "Produce a concise architecture and UX implementation plan for the task below. Keep it actionable for a coding agent.",
    step2Agent: "antigravity",
    step2Instruction:
      "Implement the approved plan cleanly in this workspace. Summarize changed files and checks.",
    step2NeedsEdit: true
  },
  {
    id: "grok-critic-to-claude-arch",
    label: "Grok Critic → Claude Architecture",
    description: "Stress-test the idea with @grok-critic, pause for your reply/review, then refine with Claude.",
    step1Agent: "grok",
    step1Persona: "grok-critic",
    step1Instruction:
      "Critique risks, blind spots, and scope for this proposal concisely.",
    step2Agent: "claude",
    step2Instruction:
      "Synthesize the critique into a clean, resilient architecture and decision summary."
  },
  {
    id: "agy-plan-to-agy-edit",
    label: "Antigravity Plan → Antigravity Edit",
    description: "Inspect and plan in Ask mode, pause for approval, then execute in isolated worktree Edit mode.",
    step1Agent: "antigravity",
    step1Instruction:
      "Inspect the codebase and write a concrete file-by-file change plan (no edits yet).",
    step2Agent: "antigravity",
    step2Instruction:
      "Execute the approved plan inside the isolated worktree and verify builds/tests.",
    step2NeedsEdit: true
  }
];
