import type { TwoStepChainPreset } from "../types.ts";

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
  if (norm.startsWith("grok")) {
    return { id: "grok", shortName: "Grok", roleHint: "Async PM, critic and ops personas", monogram: "G" };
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
  if (/gemini-(?:2\.5|3|4)|orchestrator/i.test(normModel) || normAgent === "antigravity") {
    return 1_000_000;
  }
  if (/claude-(?:opus|sonnet)-5|1m/i.test(normModel)) {
    return 1_000_000;
  }
  if (normAgent === "claude") {
    return 200_000;
  }
  return undefined;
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
      .replace(/-/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  const eff = effort?.trim().toLowerCase();
  const effLabel = eff ? EFFORT_SHORT_LABELS[eff] : undefined;
  return effLabel ? `${label} · ${effLabel}` : label;
}

export type HealthTone = "ok" | "warn" | "err" | "idle";

export function getHonestTone(statusLabel: string, available: boolean): HealthTone {
  const lower = statusLabel.toLowerCase();
  if (!available || lower === "unavailable") return "idle";
  if (lower.includes("rate-limited") || lower === "error") return "err";
  if (lower.includes("cooldown") || lower.includes("pending")) return "warn";
  return "ok";
}

export function toneDotClass(tone: HealthTone): string {
  if (tone === "ok") return "bg-[var(--status-ok)]";
  if (tone === "warn") return "bg-[var(--status-warn)]";
  if (tone === "err") return "bg-[var(--status-err)]";
  return "bg-[var(--status-idle)]";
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
