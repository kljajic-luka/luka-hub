/*
 * Buddy Voice Guide (ADR 0018):
 * - First person, present tense, warm, plain. Say what and, when it helps, why.
 * - Describe commands in words: "running the tests", "checking what changed in git",
 *   "installing packages", never raw CLI commands like `npx vitest run`.
 * - File names only when they help, with what they are: "the sidebar code (WorkspaceSidebar.tsx)".
 * - Honest and calm on failure, never blaming: "That test failed. I'm looking at why."
 * - No emoji, no "Let me", at most one exclamation mark and only on finish.
 */
import type { AgentActivityItem, MascotState, PlanTodoItem } from "../types.ts";
import { coalesceActivityBurst, extractAgentSentence, sanitizeNarratorLine } from "./narrator.ts";
import { getActiveTodoNarration } from "./planChecklist.ts";

export const MASCOT_STATES: MascotState[] = [
  "idle",
  "thinking",
  "typing",
  "terminal",
  "searching",
  "waiting",
  "celebrating",
  "dizzy",
  "sitting"
];

export const MASCOT_STATE_LABELS: Record<MascotState, string> = {
  idle: "Idle",
  thinking: "Thinking",
  typing: "Editing",
  terminal: "Terminal / Build",
  searching: "Searching",
  waiting: "Waiting",
  celebrating: "Celebrating",
  dizzy: "Hit a Snag",
  sitting: "Long run"
};

export interface MascotMood {
  state: MascotState;
  narration: string;
  detail?: string;
  tone: "iris" | "emerald" | "amber" | "rose";
}

function basename(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/['"`]/g, "");
  if (!trimmed) return undefined;
  const cleaned = trimmed.split(/\s+/)[0] ?? trimmed;
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  const last = parts[parts.length - 1];
  if (!last) return undefined;
  return last.length > 36 ? `${last.slice(0, 35)}...` : last;
}

function describeTargetWithRole(filename?: string): string | undefined {
  if (!filename) return undefined;
  const low = filename.toLowerCase();
  if (low.includes("sidebar")) return `the sidebar code (${filename})`;
  if (low.includes("messagelist")) return `the message list (${filename})`;
  if (low.includes("app.tsx")) return `the main app (${filename})`;
  if (low.includes("server.ts")) return `the server (${filename})`;
  if (low.includes("styles.css")) return `the styles (${filename})`;
  if (low.includes("test")) return `the tests (${filename})`;
  return filename;
}

function describeShellCommand(detail: string): { kind: "test" | "build" | "git" | "install" | "lint" | "other"; line: string } {
  const low = detail.toLowerCase();
  if (/(vitest|jest|pytest|npm test|xcodebuild test|cargo test|\btest\b)/.test(low)) {
    return { kind: "test", line: "I'm running the tests to check my changes." };
  }
  if (/\bgit\b/.test(low)) {
    return { kind: "git", line: "I'm checking what changed in git before I go on." };
  }
  if (/(npm install|npm ci|pnpm install|yarn install|brew install|pip install)/.test(low)) {
    return { kind: "install", line: "I'm installing packages for the project." };
  }
  if (/(lint|eslint|typecheck|tsc\b)/.test(low)) {
    return { kind: "lint", line: "I'm checking types and lint rules." };
  }
  if (/(build|vite|xcodebuild|simctl|compile)/.test(low)) {
    return { kind: "build", line: "I'm building the app to make sure everything compiles." };
  }
  return { kind: "other", line: "I'm running a shell command for this task." };
}

/**
 * Translates raw streaming activity, optional partial text, and timing into a
 * mascot animation state and warm, plain-English first-person narration.
 */
export function deriveMascotMood(opts: {
  streaming: boolean;
  activity: AgentActivityItem[];
  elapsedSec: number;
  partialText?: string;
  todos?: PlanTodoItem[];
  hasError?: boolean;
  recentlyFinished?: boolean;
  isPendingGrok?: boolean;
  pendingQuestionsCount?: number;
  /** A plan waits for approval and no question is open (S02). */
  planWaiting?: boolean;
}): MascotMood {
  if (opts.hasError) {
    const lastTool = [...opts.activity].reverse().find((a) => a.kind === "tool");
    const lastCombined = `${lastTool?.title ?? ""} ${lastTool?.detail ?? ""}`.toLowerCase();
    const narration = /(test|vitest|jest|build|tsc|lint)/.test(lastCombined)
      ? "A build or test step failed. I'm reading the error to fix it."
      : "Something hit a snag. I'm looking at the error.";
    return {
      state: "dizzy",
      narration: sanitizeNarratorLine(narration),
      tone: "rose"
    };
  }

  if (opts.pendingQuestionsCount && opts.pendingQuestionsCount > 0) {
    const n = opts.pendingQuestionsCount;
    return {
      state: "waiting",
      narration: `I need your pick on ${n} ${n === 1 ? "question" : "questions"}.`,
      tone: "amber"
    };
  }

  if (opts.planWaiting) {
    return { state: "waiting", narration: "The plan is ready. Review it before I start.", tone: "amber" };
  }

  if (opts.isPendingGrok) {
    return {
      state: "waiting",
      narration: "I'm waiting on Grok's reply.",
      tone: "amber"
    };
  }

  if (!opts.streaming) {
    if (opts.recentlyFinished) {
      return {
        state: "celebrating",
        narration: "Done! Everything is wrapped up.",
        tone: "emerald"
      };
    }
    return {
      state: "idle",
      narration: "Ready when you are.",
      tone: "iris"
    };
  }

  const latest = opts.activity[opts.activity.length - 1];
  const todoLine = getActiveTodoNarration(opts.todos);
  const agentLine = opts.partialText ? extractAgentSentence(opts.partialText) : null;

  if (!latest) {
    return {
      state: "thinking",
      narration: agentLine ?? "I'm working out the best way to tackle this.",
      tone: "iris"
    };
  }

  if (latest.kind === "thinking") {
    const thoughtLine = extractAgentSentence(latest.title);
    return {
      state: "thinking",
      narration: thoughtLine ?? agentLine ?? "I'm working out the next step.",
      tone: "iris"
    };
  }

  const lowTitle = latest.title.toLowerCase();
  const lowDetail = (latest.detail ?? "").toLowerCase();
  const combined = `${lowTitle} ${lowDetail}`;
  const targetName = basename(latest.detail);
  const targetRole = describeTargetWithRole(targetName);

  // Planning / todo tools
  if (/todo|plan|task_boundary|notify_user/.test(lowTitle)) {
    return {
      state: "thinking",
      narration: todoLine ?? agentLine ?? "I'm updating the plan for the next steps.",
      detail: latest.detail,
      tone: "iris"
    };
  }

  // Tests & builds (escalate to waiting when running past ~15 s)
  if (/(vitest|jest|pytest|npm test|xcodebuild test|cargo test|\btest\b)/.test(combined)) {
    const stepElapsedSec =
      typeof latest.durationMs === "number" ? latest.durationMs / 1000 : opts.elapsedSec;
    if (latest.status === "running" && stepElapsedSec >= 15) {
      return {
        state: "waiting",
        narration: "The tests take a while. I'm waiting for them to finish.",
        detail: latest.detail,
        tone: "amber"
      };
    }
    return {
      state: "terminal",
      narration: "I'm running the tests to verify the changes.",
      detail: latest.detail,
      tone: "iris"
    };
  }

  if (
    lowTitle.includes("bash") ||
    lowTitle.includes("command") ||
    lowTitle.includes("terminal") ||
    lowTitle.includes("exec") ||
    lowTitle.includes("run_")
  ) {
    const cmd = describeShellCommand(latest.detail ?? "");
    if (cmd.kind === "build" && latest.status === "running" && opts.elapsedSec >= 15) {
      return {
        state: "waiting",
        narration: "The build takes a moment. I'm waiting for it to finish.",
        detail: latest.detail,
        tone: "amber"
      };
    }
    return {
      state: "terminal",
      narration: sanitizeNarratorLine(cmd.line),
      detail: latest.detail,
      tone: "iris"
    };
  }

  // File editing & writing
  if (
    lowTitle.includes("edit") ||
    lowTitle.includes("write") ||
    lowTitle.includes("create") ||
    lowTitle.includes("patch") ||
    lowTitle.includes("replace")
  ) {
    const burst = coalesceActivityBurst(opts.activity);
    const line = burst ?? agentLine ?? (targetRole ? `I'm updating ${targetRole}.` : "I'm editing the code.");
    return {
      state: "typing",
      narration: sanitizeNarratorLine(line),
      detail: latest.detail,
      tone: "iris"
    };
  }

  // Searching & reading
  if (
    lowTitle.includes("grep") ||
    lowTitle.includes("glob") ||
    lowTitle.includes("search") ||
    lowTitle.includes("find")
  ) {
    const burst = coalesceActivityBurst(opts.activity);
    const line =
      burst ??
      agentLine ??
      (targetName ? `I'm searching the project for ${targetName}.` : "I'm searching the codebase.");
    return {
      state: "searching",
      narration: sanitizeNarratorLine(line),
      detail: latest.detail,
      tone: "iris"
    };
  }

  if (
    lowTitle.includes("read") ||
    lowTitle.includes("view") ||
    lowTitle.includes("list") ||
    lowTitle === "ls"
  ) {
    const burst = coalesceActivityBurst(opts.activity);
    const line =
      burst ??
      agentLine ??
      (targetRole ? `I'm reading ${targetRole}.` : "I'm reading through the project files.");
    return {
      state: "searching",
      narration: sanitizeNarratorLine(line),
      detail: latest.detail,
      tone: "iris"
    };
  }

  return {
    state: "terminal",
    narration: sanitizeNarratorLine(
      agentLine ?? (targetRole ? `I'm working on ${targetRole}.` : "I'm working through the next step.")
    ),
    detail: latest.detail,
    tone: "iris"
  };
}
