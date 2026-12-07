import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PixelBuddyControls } from "../mascot/rig/renderer.ts";
import type {
  AgentActivityItem,
  FileChangeSummary,
  MascotState,
  PlanTodoItem,
  RunNarrationEntry,
  RunSnapshot,
  ThreadRecord
} from "../types.ts";
import { deriveMascotMood } from "../utils/mascot.ts";
import {
  createAriaLiveState,
  createNarratorHoldState,
  stepAriaLiveAnnouncement,
  stepNarratorHold
} from "../utils/narrator.ts";
import { MascotSprite } from "./MascotSprite.tsx";
import { WhatsHappeningCard } from "./WhatsHappeningCard.tsx";

interface LivingBuddyProps {
  streaming: boolean;
  activity: AgentActivityItem[];
  partialText?: string;
  startedAt?: string;
  hasError?: boolean;
  recentlyFinished?: boolean;
  isPendingGrok?: boolean;
  pendingQuestionsCount?: number;
  isNearBottom?: boolean;
  threadId?: string | null;
  workspaceId?: string;
  agent?: string | null;
  model?: string;
  effort?: string;
  runId?: string | null;
  narrations?: RunNarrationEntry[];
  changedFiles?: FileChangeSummary[];
  todos?: PlanTodoItem[];
  gitFiles?: FileChangeSummary[];
  /** Background run in another thread when the current view is idle. */
  backgroundRun?: RunSnapshot | null;
  backgroundThread?: ThreadRecord | null;
  /** Optional custom bubble CTA (for example, PR 3 Distill wrap-up offer). */
  wrapUpOfferText?: string | null;
  onAcceptWrapUpOffer?: () => void;
  phaseTrackSlot?: ReactNode;
  onJumpToBottom?: () => void;
  onJumpToQuestions?: () => void;
  onJumpToThread?: (threadId: string) => void;
  onOpenFileDiff?: (filePath: string | null) => void;
  onOpenMascotLab?: () => void;
}

function useIsNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 639px)").matches
      : false
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

function formatTimerSec(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

/** Isolated 1 s timer leaf so parent components do not re-render every second. */
function BuddyElapsedTimer({ startedAt, active }: { startedAt?: string; active: boolean }) {
  const [sec, setSec] = useState(() => {
    const base = startedAt ? Date.parse(startedAt) : Number.NaN;
    return Number.isFinite(base) ? Math.max(0, Math.floor((Date.now() - base) / 1000)) : 0;
  });

  useEffect(() => {
    if (!active || !startedAt) {
      setSec(0);
      return;
    }
    const base = Date.parse(startedAt);
    if (!Number.isFinite(base)) return;
    const update = () => setSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    update();
    const t = window.setInterval(update, 1000);
    return () => window.clearInterval(t);
  }, [active, startedAt]);

  if (!active || !startedAt) return null;
  return (
    <span
      className="inline-block w-[46px] shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--text-subtle)]"
      aria-hidden
    >
      {formatTimerSec(sec)}
    </span>
  );
}

const FINISH_SETTLE_MS = 6000;
const DIZZY_CALM_MS = 2400;
const WAVE_REPEAT_MS = 20_000;

export function LivingBuddy({
  streaming,
  activity,
  partialText,
  startedAt,
  hasError,
  recentlyFinished,
  isPendingGrok,
  pendingQuestionsCount = 0,
  isNearBottom = true,
  threadId,
  workspaceId,
  agent,
  model,
  effort,
  runId,
  narrations,
  changedFiles,
  todos,
  gitFiles,
  backgroundRun,
  backgroundThread,
  wrapUpOfferText,
  onAcceptWrapUpOffer,
  phaseTrackSlot,
  onJumpToBottom,
  onJumpToQuestions,
  onJumpToThread,
  onOpenFileDiff,
  onOpenMascotLab
}: LivingBuddyProps) {
  const [cardOpen, setCardOpen] = useState(false);
  const [hoveredOrFocused, setHoveredOrFocused] = useState(false);
  const [finishActive, setFinishActive] = useState(false);
  const [longWait, setLongWait] = useState(false);
  const buddyBtnRef = useRef<HTMLButtonElement | null>(null);
  const rigControlsRef = useRef<PixelBuddyControls | null>(null);
  const holdRef = useRef(createNarratorHoldState("", Date.now()));
  const ariaRef = useRef(createAriaLiveState(Date.now()));
  const [displayedLine, setDisplayedLine] = useState("Ready when you are.");
  const [ariaAnnouncement, setAriaAnnouncement] = useState("");
  const isNarrow = useIsNarrowScreen();

  // Hold celebrate state for ~6 s after finish before settling to idle nap.
  useEffect(() => {
    if (!recentlyFinished) {
      setFinishActive(false);
      return;
    }
    setFinishActive(true);
    const t = window.setTimeout(() => setFinishActive(false), FINISH_SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [recentlyFinished]);

  // Trigger calm waiting threshold when a command/test runs past ~15 s without extra per-second re-renders.
  const latestTool = [...activity].reverse().find((a) => a.kind === "tool");
  const isRunningLongCommand =
    streaming &&
    latestTool?.status === "running" &&
    /(test|vitest|jest|pytest|build|xcodebuild|simctl|tsc|npm run)/i.test(
      `${latestTool.title} ${latestTool.detail ?? ""}`
    );

  useEffect(() => {
    if (!isRunningLongCommand) {
      setLongWait(false);
      return;
    }
    const base = startedAt ? Date.parse(startedAt) : Date.now();
    const alreadyMs = Number.isFinite(base) ? Date.now() - base : 0;
    if (alreadyMs >= 15_000) {
      setLongWait(true);
      return;
    }
    const t = window.setTimeout(() => setLongWait(true), 15_000 - alreadyMs);
    return () => window.clearTimeout(t);
  }, [isRunningLongCommand, startedAt, activity.length]);

  const activeBackground = !streaming && !hasError && !finishActive && Boolean(backgroundRun);
  const needsAnswer = !streaming && pendingQuestionsCount > 0;
  const effectiveElapsedSec = longWait ? 16 : 0;

  const derived = useMemo(
    () =>
      deriveMascotMood({
        streaming,
        activity,
        elapsedSec: effectiveElapsedSec,
        partialText,
        todos,
        hasError,
        recentlyFinished: finishActive,
        isPendingGrok,
        pendingQuestionsCount
      }),
    [
      streaming,
      activity,
      effectiveElapsedSec,
      partialText,
      todos,
      hasError,
      finishActive,
      isPendingGrok,
      pendingQuestionsCount
    ]
  );

  // Error moment: wobble briefly (~2.4 s) then stay calm.
  useEffect(() => {
    if (derived.state !== "dizzy") {
      rigControlsRef.current?.setCalm(false);
      return;
    }
    rigControlsRef.current?.setCalm(false);
    const t = window.setTimeout(() => {
      rigControlsRef.current?.setCalm(true);
    }, DIZZY_CALM_MS);
    return () => window.clearTimeout(t);
  }, [derived.state]);

  // Needs-your-answer moment: wave on entry, repeating at most once every 20 s.
  useEffect(() => {
    if (!needsAnswer) return;
    rigControlsRef.current?.triggerMoment("wave");
    const t = window.setInterval(() => {
      rigControlsRef.current?.triggerMoment("wave");
    }, WAVE_REPEAT_MS);
    return () => window.clearInterval(t);
  }, [needsAnswer]);

  // Determine the highest-priority state, line, and bubble action.
  const latestServerNarration = narrations?.[narrations.length - 1]?.text;
  let state: MascotState = derived.state;
  let candidateLine = derived.narration;
  let candidateSource: "free" | "server" | "urgent" = "free";
  let bubbleAction: (() => void) | null = null;

  if (hasError || needsAnswer || finishActive || isPendingGrok) {
    candidateSource = "urgent";
    if (needsAnswer && onJumpToQuestions) {
      bubbleAction = onJumpToQuestions;
    } else if (finishActive && !isNearBottom && onJumpToBottom) {
      candidateLine = "Done, take a look ↓";
      bubbleAction = onJumpToBottom;
    } else if (finishActive && wrapUpOfferText && onAcceptWrapUpOffer) {
      candidateLine = wrapUpOfferText;
      bubbleAction = onAcceptWrapUpOffer;
    }
  } else if (streaming) {
    if (latestServerNarration) {
      candidateLine = latestServerNarration;
      candidateSource = "server";
    }
  } else if (activeBackground && backgroundRun) {
    state = "terminal";
    const bgTitle = backgroundThread?.title;
    const bgLine = backgroundRun.latestNarration?.text;
    candidateLine = bgLine
      ? bgTitle
        ? `Over in ${bgTitle}: ${bgLine}`
        : bgLine
      : bgTitle
        ? `Over in ${bgTitle} I'm working on the task.`
        : "I'm working on another thread right now.";
    candidateSource = "urgent";
    if (backgroundRun.threadId && onJumpToThread) {
      const targetId = backgroundRun.threadId;
      bubbleAction = () => onJumpToThread(targetId);
    }
  } else if (wrapUpOfferText && onAcceptWrapUpOffer) {
    candidateLine = wrapUpOfferText;
    candidateSource = "urgent";
    bubbleAction = onAcceptWrapUpOffer;
  }

  // Apply 2.5 s hold controller and throttled aria-live announcer.
  useEffect(() => {
    const now = Date.now();
    const res = stepNarratorHold(holdRef.current, { text: candidateLine, source: candidateSource }, now);
    holdRef.current = res.state;
    if (res.changed) {
      setDisplayedLine(res.state.shown);
      const aria = stepAriaLiveAnnouncement(
        ariaRef.current,
        res.state.shown,
        now,
        candidateSource === "urgent"
      );
      ariaRef.current = aria.state;
      if (aria.announce) {
        setAriaAnnouncement(aria.announce);
      }
    }
  }, [candidateLine, candidateSource]);

  const isWorkingSize =
    streaming ||
    activeBackground ||
    finishActive ||
    Boolean(hasError) ||
    needsAnswer ||
    Boolean(isPendingGrok) ||
    Boolean(wrapUpOfferText);

  const buddySize = isWorkingSize ? (isNarrow ? 52 : 72) : 44;
  const showBubble =
    isWorkingSize || cardOpen || hoveredOrFocused || (!isNearBottom && finishActive);

  const activeStart = streaming ? startedAt : activeBackground ? backgroundRun?.startedAt : undefined;
  const timerActive = streaming || activeBackground;

  const triggerButton = (
    <button
      ref={buddyBtnRef}
      type="button"
      onClick={() => setCardOpen((v) => !v)}
      onMouseEnter={() => setHoveredOrFocused(true)}
      onMouseLeave={() => setHoveredOrFocused(false)}
      onFocus={() => setHoveredOrFocused(true)}
      onBlur={() => setHoveredOrFocused(false)}
      aria-label="What's happening"
      aria-expanded={cardOpen}
      title="What's happening"
      style={{
        width: Math.max(44, buddySize),
        height: Math.max(44, buddySize),
        transition:
          "width var(--dur-buddy-size) var(--ease-out), height var(--dur-buddy-size) var(--ease-out), transform var(--dur-press) var(--ease-out)"
      }}
      className={`pointer-events-auto relative inline-flex shrink-0 items-center justify-center rounded-2xl border bg-[var(--bg-elevated)] shadow-[var(--shadow-soft)] active:scale-[0.97] ${
        hasError
          ? "border-[var(--status-err)]/45"
          : finishActive
            ? "border-[var(--status-ok)]/45"
            : needsAnswer
              ? "border-[var(--status-warn)]/45"
              : isWorkingSize
                ? "border-[var(--border-strong)]"
                : "border-[var(--border-hairline)] opacity-90 hover:opacity-100"
      }`}
    >
      <MascotSprite state={state} size={buddySize} mode="full" disableBoop rigControlsRef={rigControlsRef} />
    </button>
  );

  return (
    <div className="pointer-events-none relative flex flex-col-reverse items-end gap-1.5 sm:flex-row-reverse sm:items-end sm:gap-2.5">
      {/* Throttled screen-reader narration live region */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {ariaAnnouncement}
      </span>

      <WhatsHappeningCard
        open={cardOpen}
        onOpenChange={setCardOpen}
        trigger={triggerButton}
        returnFocusTo={() => buddyBtnRef.current}
        state={state}
        narration={displayedLine}
        streaming={streaming}
        threadId={activeBackground ? (backgroundRun?.threadId ?? threadId) : threadId}
        workspaceId={activeBackground ? (backgroundRun?.workspaceId ?? workspaceId) : workspaceId}
        agent={activeBackground ? (backgroundRun?.agent ?? agent) : agent}
        model={model}
        effort={effort}
        runId={activeBackground ? (backgroundRun?.id ?? runId) : runId}
        activity={activity}
        narrations={narrations}
        changedFiles={changedFiles}
        todos={todos}
        gitFiles={gitFiles}
        partialText={partialText}
        startedAt={activeStart ?? startedAt}
        phaseTrackSlot={phaseTrackSlot}
        onOpenFileDiff={onOpenFileDiff}
        onOpenMascotLab={onOpenMascotLab}
      />

      {showBubble && (
        <button
          type="button"
          onClick={() => {
            if (bubbleAction) bubbleAction();
            else setCardOpen((v) => !v);
          }}
          className="pointer-events-auto flex max-w-[min(320px,calc(100vw-32px))] items-center gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-left shadow-[var(--shadow-soft)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] active:scale-[0.98]"
        >
          <span
            key={displayedLine}
            className="anim-bubble-swap min-w-0 flex-1 line-clamp-2 text-[12.5px] leading-snug text-[var(--text-primary)]"
          >
            {displayedLine}
          </span>
          <BuddyElapsedTimer startedAt={activeStart} active={timerActive} />
        </button>
      )}
    </div>
  );
}
