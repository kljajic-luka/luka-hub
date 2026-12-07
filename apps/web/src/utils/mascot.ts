import type { AgentActivityItem, MascotState } from "../types.ts";

export const MASCOT_STATES: MascotState[] = [
  "idle",
  "thinking",
  "typing",
  "terminal",
  "searching",
  "waiting",
  "celebrating",
  "dizzy"
];

export const MASCOT_STATE_LABELS: Record<MascotState, string> = {
  idle: "Idle",
  thinking: "Thinking",
  typing: "Editing",
  terminal: "Terminal / Build",
  searching: "Searching",
  waiting: "Waiting",
  celebrating: "Celebrating",
  dizzy: "Hit a Snag"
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
  return last.length > 36 ? `${last.slice(0, 35)}…` : last;
}

function shortSnippet(raw: string, max = 64): string {
  const oneLine = raw.trim().replace(/\s+/g, " ");
  if (!oneLine) return "";
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

/**
 * Translates raw streaming activity + timing into a mascot animation state and warm,
 * plain-English studio narration.
 */
export function deriveMascotMood(opts: {
  streaming: boolean;
  activity: AgentActivityItem[];
  elapsedSec: number;
  hasError?: boolean;
  recentlyFinished?: boolean;
  isPendingGrok?: boolean;
}): MascotMood {
  if (opts.hasError) {
    return {
      state: "dizzy",
      narration: "oof, hit a snag — click me for /btw",
      tone: "rose"
    };
  }

  if (opts.isPendingGrok) {
    return {
      state: "waiting",
      narration: "waiting on Grok's reply…",
      tone: "amber"
    };
  }

  if (!opts.streaming) {
    if (opts.recentlyFinished) {
      return {
        state: "celebrating",
        narration: "all wrapped up!",
        tone: "emerald"
      };
    }
    const toolCount = opts.activity.filter((a) => a.kind === "tool").length;
    if (toolCount > 0) {
      return {
        state: "idle",
        narration: `finished in ${toolCount} ${toolCount === 1 ? "step" : "steps"}`,
        tone: "iris"
      };
    }
    return {
      state: "idle",
      narration: "ready when you are",
      tone: "iris"
    };
  }

  const latest = opts.activity[opts.activity.length - 1];
  if (!latest) {
    return {
      state: "thinking",
      narration: opts.elapsedSec >= 8 ? "warming up the gears…" : "thinking it through…",
      tone: "iris"
    };
  }

  if (latest.kind === "thinking") {
    const firstLine = latest.title.trim().split(/\r?\n/)[0] ?? "";
    const snippet = shortSnippet(firstLine, 60);
    return {
      state: "thinking",
      narration: snippet || "mulling over the plan…",
      tone: "iris"
    };
  }

  const lowTitle = latest.title.toLowerCase();
  const lowDetail = (latest.detail ?? "").toLowerCase();
  const combined = `${lowTitle} ${lowDetail}`;
  const targetName = basename(latest.detail);

  // Tests & builds
  if (/(vitest|jest|pytest|npm test|xcodebuild test|cargo test|\btest\b)/.test(combined)) {
    if (opts.elapsedSec >= 15) {
      return {
        state: "waiting",
        narration: "still waiting on tests… grabbing coffee",
        detail: latest.detail,
        tone: "amber"
      };
    }
    return {
      state: "terminal",
      narration: "running tests… fingers crossed",
      detail: latest.detail,
      tone: "iris"
    };
  }

  if (
    lowTitle.includes("bash") ||
    lowTitle.includes("command") ||
    lowTitle.includes("terminal") ||
    lowTitle.includes("run_")
  ) {
    if (/\bgit\b/.test(lowDetail)) {
      return {
        state: "terminal",
        narration: "checking git status & diffs",
        detail: latest.detail,
        tone: "iris"
      };
    }
    if (/(build|tsc|vite|xcodebuild|simctl|compile)/.test(lowDetail)) {
      return {
        state: "terminal",
        narration: "building the app… sparks flying",
        detail: latest.detail,
        tone: "iris"
      };
    }
    return {
      state: "terminal",
      narration: "running a CLI command",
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
    return {
      state: "typing",
      narration: targetName ? `patching ${targetName}` : "writing code…",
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
    return {
      state: "searching",
      narration: targetName ? `searching for ${targetName}` : "hunting through the codebase",
      detail: latest.detail,
      tone: "iris"
    };
  }

  if (
    lowTitle.includes("read") ||
    lowTitle.includes("view") ||
    lowTitle.includes("list") ||
    lowTitle.includes("ls")
  ) {
    return {
      state: "searching",
      narration: targetName ? `reading ${targetName}` : "inspecting project files",
      detail: latest.detail,
      tone: "iris"
    };
  }

  return {
    state: "terminal",
    narration: targetName ? `working on ${targetName}` : `running ${latest.title}`,
    detail: latest.detail,
    tone: "iris"
  };
}
