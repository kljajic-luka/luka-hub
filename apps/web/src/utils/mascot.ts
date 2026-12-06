import type { AgentActivityItem, MascotManifest, MascotState } from "../types.ts";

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

export const DEFAULT_MASCOT_MANIFEST: MascotManifest = {
  version: 1,
  name: "Obsidian Soot-Sprite",
  frameWidth: 64,
  frameHeight: 64,
  frames: 6,
  fps: 8,
  pixelated: true,
  states: {
    idle: { label: "Idle", fps: 6, frames: 6 },
    thinking: { label: "Thinking", fps: 8, frames: 6 },
    typing: { label: "Editing", fps: 12, frames: 6 },
    terminal: { label: "Terminal / Build", fps: 10, frames: 6 },
    searching: { label: "Searching", fps: 8, frames: 6 },
    waiting: { label: "Waiting", fps: 6, frames: 6 },
    celebrating: { label: "Celebrating", fps: 12, frames: 6 },
    dizzy: { label: "Hit a Snag", fps: 8, frames: 6 }
  }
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

export interface MascotPromptEntry {
  id: "master" | MascotState;
  title: string;
  filename?: string;
  subtitle: string;
  prompt: string;
}

export const MASCOT_PROMPT_PACK: MascotPromptEntry[] = [
  {
    id: "master",
    title: "Master Character Style Prompt",
    subtitle: "Use as base / character consistency reference",
    prompt:
      "Cute cozy obsidian soot-sprite / ink-blob coding companion character, matte charcoal-black fuzzy ink silhouette (#141418) with soft subtle violet-iris (#8b8cff) rim glow on the upper edge, two large expressive glowing iris-violet eyes (#8b8cff with #ededef pinpoint highlights), tiny detached floating obsidian hands, minimalist indie-game aesthetic (Hollow Knight meets Playdate / Studio Ghibli soot sprite), crisp clean silhouette readable at 24px, transparent background, consistent character proportions across every frame, no text, no watermark."
  },
  {
    id: "idle",
    title: "Idle",
    filename: "idle.png",
    subtitle: "Calm breathing bob & gentle blink",
    prompt:
      "Horizontal 6-frame pixel/illustrated sprite sheet strip (384x64 or 768x128, single row, 6 equal frames left to right, transparent PNG background). Cute cozy obsidian soot-sprite coding buddy with glowing violet-iris eyes (#8b8cff) and tiny hands: gentle idle breathing bob up and down 1-2px, soft ear-tuft sway, blinking cleanly on frame 4-5, calm friendly posture, centered in each cell, consistent proportions, no text."
  },
  {
    id: "thinking",
    title: "Thinking",
    filename: "thinking.png",
    subtitle: "Head tilt & orbiting iris spark",
    prompt:
      "Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): tilting head thoughtfully, one tiny hand tucked near chin, eyes glancing up-right, a tiny glowing iris-violet thought spark orbiting gently above its head across the 6 frames, centered per cell, no text."
  },
  {
    id: "typing",
    title: "Editing / Coding",
    filename: "typing.png",
    subtitle: "Rapid coding paws on mini keys",
    prompt:
      "Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): leaning slightly forward enthusiastically, tiny hands alternating rapidly tapping an invisible/minimal glowing miniature keyboard bar beneath its paws, focused determined eyes with subtle screen-glow reflection, centered per cell, no text."
  },
  {
    id: "terminal",
    title: "Terminal / Build",
    filename: "terminal.png",
    subtitle: "Safety visor & tiny welding sparks",
    prompt:
      "Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): wearing tiny translucent iris-tinted safety goggles pushed onto its forehead/eyes, operating a tiny terminal spark/wrench with 1-2 crisp violet and green (#4ade80) micro-sparks popping across the 6 frames, energetic studio vibe, centered per cell, no text."
  },
  {
    id: "searching",
    title: "Searching",
    filename: "searching.png",
    subtitle: "Sweeping magnifying glass",
    prompt:
      "Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): holding a tiny glowing-rimmed magnifying glass in one hand, leaning left-to-right scanning carefully across frames 1-6, eyes widening slightly when spotting a clue on frame 5, centered per cell, no text."
  },
  {
    id: "waiting",
    title: "Waiting",
    filename: "waiting.png",
    subtitle: "Sipping coffee while tests run",
    prompt:
      "Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): holding a tiny warm mug with a subtle wisp of steam rising across the 6 frames, relaxed patient half-lidded eyes, occasional gentle foot/body tap, cozy late-night coder vibe, centered per cell, no text."
  },
  {
    id: "celebrating",
    title: "Celebrating",
    filename: "celebrating.png",
    subtitle: "Happy ^_^ hop & emerald/iris confetti",
    prompt:
      "Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): joyful bouncy hop in the air, happy curved ^_^ eyes, both tiny hands raised cheering, 3 tiny emerald (#4ade80) and iris (#8b8cff) pixel-sparkles bursting around it across frames 2-5, centered per cell, no text."
  },
  {
    id: "dizzy",
    title: "Hit a Snag",
    filename: "dizzy.png",
    subtitle: "Gentle wobble & comical dizzy eyes",
    prompt:
      "Horizontal 6-frame sprite sheet strip (single row, 6 equal frames left to right, transparent PNG background). Same cozy obsidian soot-sprite with glowing violet-iris eyes (#8b8cff): gentle comical wobble side-to-side, cute spiral/crossed eyes tinted warm amber-coral (#f87171), tiny sweat drop or crooked little antenna spark, endearing oops expression rather than scary, centered per cell, no text."
  }
];
