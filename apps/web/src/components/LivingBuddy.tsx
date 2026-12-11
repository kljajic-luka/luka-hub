import { ArrowDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from "react";
import { usePrefersReducedMotion } from "../mascot/PixelBuddyCanvas.tsx";
import type { PixelBuddyControls } from "../mascot/rig/renderer.ts";
import type {
  AgentActivityItem,
  FileChangeSummary,
  MascotState,
  PlanTodoItem,
  RunNarrationEntry
} from "../types.ts";
import {
  BUDDY_STEP_ANNOUNCEMENTS,
  createVerbBag,
  deriveBuddyStep,
  formatBuddyElapsed,
  isMomentStep,
  pickBuddyVerb,
  stepGroup,
  type BuddyStepKind
} from "../utils/buddyVerbs.ts";
import { haptic, hapticFor } from "../utils/haptics.ts";
import { deriveMascotMood } from "../utils/mascot.ts";
import { createNarratorHoldState, stepNarratorHold } from "../utils/narrator.ts";
import { deriveRunPhaseState, RUN_PHASES } from "../utils/runPhases.ts";
import { MascotSprite } from "./MascotSprite.tsx";
import { WhatsHappeningCard } from "./WhatsHappeningCard.tsx";

/*
 * The composer-edge buddy (ADR 0023). The pixel buddy lives on the top edge of the
 * composer card: it wanders along the edge while a run works, naps at the left end when
 * idle, hops on done, wobbles on error and waves when a question waits. A small pill
 * beside it names the real step with one whimsical verb for a few seconds on each real
 * change, then fades to just the buddy and a quiet timer. Tap (or long-press on iPhone)
 * opens the What's happening card.
 */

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
  /** The user is typing in the composer: the buddy holds still. */
  composerTyping?: boolean;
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
  /** Distill wrap-up offer shown in the pill after a run finishes. */
  wrapUpOfferText?: string | null;
  onAcceptWrapUpOffer?: () => void;
  phaseTrackSlot?: ReactNode;
  onJumpToBottom?: () => void;
  onJumpToQuestions?: () => void;
  onOpenFileDiff?: (filePath: string | null) => void;
  onOpenMascotLab?: () => void;
}

/** Buddy hit box; the 32 px sprite sits at its bottom, feet on the composer edge. */
const BUDDY_BOX_W = 44;
const SPRITE_PX = 32;
/** How long the verb pill stays before it fades to just the buddy. */
const PILL_MS = 3600;
const MOMENT_PILL_MS = 5200;
const OFFER_PILL_MS = 9000;
/** A step that runs this long earns one fresh verb. */
const LONG_STEP_MS = 20_000;
const FINISH_SETTLE_MS = 6000;
const DIZZY_CALM_MS = 2400;
const WAVE_REPEAT_MS = 20_000;
const LONG_PRESS_MS = 450;
/** Walking pace along the edge, px per second: an amble, never a dash. */
const WALK_PX_PER_S = 34;

function useLaneWidth(ref: RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** Isolated 1 s leaf timer so the rest of the buddy does not re-render every second. */
function BuddyTimer({ startedAt, active }: { startedAt?: string; active: boolean }) {
  const base = startedAt ? Date.parse(startedAt) : Number.NaN;
  const [sec, setSec] = useState(() => (Number.isFinite(base) ? (Date.now() - base) / 1000 : 0));
  useEffect(() => {
    if (!active || !Number.isFinite(base)) return;
    const update = () => setSec((Date.now() - base) / 1000);
    update();
    const t = window.setInterval(update, 1000);
    return () => window.clearInterval(t);
  }, [active, base]);
  if (!active || !Number.isFinite(base)) return null;
  return (
    <span className="buddy-timer font-mono tabular-nums" aria-hidden>
      {formatBuddyElapsed(sec)}
    </span>
  );
}

interface PillState {
  id: number;
  verb: string;
  kind: BuddyStepKind;
  until: number;
  leaving?: boolean;
}

/** Matches the CSS exit (easeOut 180 ms). */
const PILL_EXIT_MS = 180;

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
  composerTyping = false,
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
  wrapUpOfferText,
  onAcceptWrapUpOffer,
  phaseTrackSlot,
  onJumpToBottom,
  onJumpToQuestions,
  onOpenFileDiff,
  onOpenMascotLab
}: LivingBuddyProps) {
  const reducedMotion = usePrefersReducedMotion();
  const laneRef = useRef<HTMLDivElement | null>(null);
  const walkerRef = useRef<HTMLDivElement | null>(null);
  const buddyBtnRef = useRef<HTMLButtonElement | null>(null);
  const rigControlsRef = useRef<PixelBuddyControls | null>(null);
  const laneWidth = useLaneWidth(laneRef);
  const maxX = Math.max(0, laneWidth - BUDDY_BOX_W);

  const [cardOpen, setCardOpen] = useState(false);
  const [finishActive, setFinishActive] = useState(false);
  const [longWait, setLongWait] = useState(false);

  // ---- Mood (the 8 rig states, ADR 0018) -------------------------------------------

  useEffect(() => {
    if (!recentlyFinished) {
      setFinishActive(false);
      return;
    }
    setFinishActive(true);
    const t = window.setTimeout(() => setFinishActive(false), FINISH_SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [recentlyFinished]);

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
    const t = window.setTimeout(() => setLongWait(true), 15_000);
    return () => window.clearTimeout(t);
  }, [isRunningLongCommand, activity.length]);

  const needsAnswer = !streaming && pendingQuestionsCount > 0;

  const mood = useMemo(
    () =>
      deriveMascotMood({
        streaming,
        activity,
        elapsedSec: longWait ? 16 : 0,
        partialText,
        todos,
        hasError,
        recentlyFinished: finishActive,
        isPendingGrok,
        pendingQuestionsCount
      }),
    [streaming, activity, longWait, partialText, todos, hasError, finishActive, isPendingGrok, pendingQuestionsCount]
  );
  const rigState: MascotState = mood.state;

  useEffect(() => {
    if (rigState !== "dizzy") {
      rigControlsRef.current?.setCalm(false);
      return;
    }
    rigControlsRef.current?.setCalm(false);
    const t = window.setTimeout(() => rigControlsRef.current?.setCalm(true), DIZZY_CALM_MS);
    return () => window.clearTimeout(t);
  }, [rigState]);

  useEffect(() => {
    if (!needsAnswer) return;
    rigControlsRef.current?.triggerMoment("wave");
    const t = window.setInterval(() => rigControlsRef.current?.triggerMoment("wave"), WAVE_REPEAT_MS);
    return () => window.clearInterval(t);
  }, [needsAnswer]);

  // ---- Narrator sentence for the card (2.5 s hold, ADR 0018) -------------------------

  const holdRef = useRef(createNarratorHoldState("", Date.now()));
  const [cardLine, setCardLine] = useState("Ready when you are.");
  const latestServerNarration = narrations?.[narrations.length - 1]?.text;
  const urgent = Boolean(hasError || needsAnswer || finishActive || isPendingGrok);
  const candidateLine = !urgent && streaming && latestServerNarration ? latestServerNarration : mood.narration;
  const candidateSource: "free" | "server" | "urgent" = urgent
    ? "urgent"
    : streaming && latestServerNarration
      ? "server"
      : "free";
  useEffect(() => {
    const res = stepNarratorHold(holdRef.current, { text: candidateLine, source: candidateSource }, Date.now());
    holdRef.current = res.state;
    if (res.changed) setCardLine(res.state.shown);
  }, [candidateLine, candidateSource]);

  // ---- Step, verb pill, announcements and haptics -----------------------------------

  const step = deriveBuddyStep({
    streaming,
    activity,
    effort,
    hasError,
    needsAnswer,
    isPendingGrok,
    recentlyFinished: finishActive
  });
  const group = stepGroup(step);
  const phase = streaming ? deriveRunPhaseState({ activity, isRunning: true }).current : null;

  const bagRef = useRef(createVerbBag());
  const prevGroupRef = useRef<string>("idle");
  const prevStreamingRef = useRef(streaming);
  const pillIdRef = useRef(0);
  const [pill, setPill] = useState<PillState | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const prevPhaseRef = useRef<string | null>(null);

  const popVerb = useCallback((kind: BuddyStepKind, holdMs: number) => {
    const res = pickBuddyVerb(bagRef.current, kind);
    bagRef.current = res.bag;
    if (!res.verb) {
      setPill(null);
      return;
    }
    pillIdRef.current += 1;
    setPill({ id: pillIdRef.current, verb: res.verb, kind, until: Date.now() + holdMs });
  }, []);

  // A real change: the coarse step group moved (reading -> editing, running -> done...).
  useEffect(() => {
    const prev = prevGroupRef.current;
    const wasStreaming = prevStreamingRef.current;
    prevGroupRef.current = group;
    prevStreamingRef.current = streaming;
    if (group === prev) return;
    if (step === "idle") {
      setPill(null);
      return;
    }
    const hold =
      step === "done" && wrapUpOfferText ? OFFER_PILL_MS : isMomentStep(step) ? MOMENT_PILL_MS : PILL_MS;
    popVerb(step, hold);
    if (isMomentStep(step)) {
      setAnnouncement(BUDDY_STEP_ANNOUNCEMENTS[step]);
      if (step === "done" && wasStreaming) hapticFor("run-done");
      if (step === "error") hapticFor("run-error");
      if (step === "done") rigControlsRef.current?.boop();
    }
    // Depends on the group only: verbs change on real changes, not every activity tick.
  }, [group]);

  // Phase changes (Understanding -> Changing -> Checking) get one polite announcement.
  useEffect(() => {
    if (phase === prevPhaseRef.current) return;
    prevPhaseRef.current = phase;
    if (!phase) return;
    const label = RUN_PHASES.find((p) => p.id === phase)?.label;
    if (label) setAnnouncement(label);
  }, [phase]);

  // A long-running step earns one fresh verb after ~20 s.
  useEffect(() => {
    if (!streaming || isMomentStep(step)) return;
    const t = window.setTimeout(() => popVerb(step, PILL_MS), LONG_STEP_MS);
    return () => window.clearTimeout(t);
    // Restart only when the group changes.
  }, [group, streaming]);

  // Fade the pill after its hold: mark it leaving, then drop it once the exit has played.
  useEffect(() => {
    if (!pill) return;
    if (pill.leaving) {
      const t = window.setTimeout(() => setPill((p) => (p && p.id === pill.id ? null : p)), PILL_EXIT_MS);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(
      () => setPill((p) => (p && p.id === pill.id ? { ...p, leaving: true } : p)),
      Math.max(0, pill.until - Date.now())
    );
    return () => window.clearTimeout(t);
  }, [pill]);

  // ---- Walking along the edge -------------------------------------------------------

  const [walk, setWalk] = useState<{ x: number; facing: 1 | -1; ms: number }>({ x: 0, facing: 1, ms: 0 });
  const [moving, setMoving] = useState(false);
  const walkRef = useRef(walk);
  walkRef.current = walk;

  const currentX = useCallback((): number => {
    const el = walkerRef.current;
    if (!el || typeof window.getComputedStyle !== "function") return walkRef.current.x;
    const t = window.getComputedStyle(el).transform;
    if (!t || t === "none") return walkRef.current.x;
    try {
      return new DOMMatrixReadOnly(t).m41;
    } catch {
      return walkRef.current.x;
    }
  }, []);

  const walkTo = useCallback(
    (target: number) => {
      const from = currentX();
      const x = Math.max(0, Math.min(maxX, target));
      const dist = Math.abs(x - from);
      if (dist < 2) {
        setMoving(false);
        return 0;
      }
      const ms = Math.round((dist / WALK_PX_PER_S) * 1000);
      setWalk({ x, facing: x >= from ? 1 : -1, ms });
      setMoving(true);
      return ms;
    },
    [currentX, maxX]
  );

  const holdStill = useCallback(() => {
    setWalk((w) => ({ ...w, x: currentX(), ms: 0 }));
    setMoving(false);
  }, [currentX]);

  const wander = streaming && !hasError && !reducedMotion && !composerTyping && !cardOpen && maxX > 60;
  const napping = !streaming && step === "idle";

  // While a run works: short walks with pauses, never constant motion.
  useEffect(() => {
    if (!wander) return;
    let timer = 0;
    let cancelled = false;
    const rest = () => {
      if (cancelled) return;
      setMoving(false);
      timer = window.setTimeout(stroll, 1800 + Math.random() * 3600);
    };
    const stroll = () => {
      if (cancelled) return;
      const from = walkRef.current.x;
      let target = Math.random() * maxX;
      if (Math.abs(target - from) < 48) target = from > maxX / 2 ? from - 72 : from + 72;
      const ms = walkTo(target);
      timer = window.setTimeout(rest, ms);
    };
    timer = window.setTimeout(stroll, 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      // Stop mid-stride where it stands (done hops in place, typing freezes it).
      holdStill();
    };
  }, [wander, maxX, walkTo, holdStill]);

  // Typing in the composer: freeze where it stands, so nothing moves under the user.
  useEffect(() => {
    if (composerTyping || cardOpen) holdStill();
  }, [composerTyping, cardOpen, holdStill]);

  // Idle: amble home to the left end and nap there. Reduce Motion: no walking at all.
  useEffect(() => {
    if (reducedMotion) {
      setWalk({ x: 0, facing: 1, ms: 0 });
      setMoving(false);
      return;
    }
    if (!napping || composerTyping) return;
    let arrive = 0;
    const t = window.setTimeout(() => {
      const ms = walkTo(0);
      arrive = window.setTimeout(() => {
        setMoving(false);
        setWalk((w) => ({ ...w, facing: 1 }));
      }, ms);
    }, 900);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(arrive);
    };
  }, [napping, reducedMotion, composerTyping, walkTo]);

  // Keep the buddy inside the lane when the composer narrows.
  useEffect(() => {
    if (walkRef.current.x > maxX) setWalk((w) => ({ ...w, x: maxX, ms: 0 }));
  }, [maxX]);

  // ---- Hop on done (a single moment, Web Animations so the rig never remounts) -------

  const bodyRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!finishActive || reducedMotion) return;
    const el = bodyRef.current;
    if (!el || typeof el.animate !== "function") return;
    const anim = el.animate(
      [
        { transform: "none", offset: 0 },
        { transform: "scale(1.06, 0.9)", offset: 0.16 },
        { transform: "translateY(-9px) scale(0.97, 1.04)", offset: 0.44 },
        { transform: "translateY(0) scale(1.04, 0.95)", offset: 0.7 },
        { transform: "none", offset: 1 }
      ],
      { duration: 620, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", delay: 120 }
    );
    return () => anim.cancel();
  }, [finishActive, reducedMotion]);

  // ---- Tap and long-press -----------------------------------------------------------

  const pressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const clearPress = () => {
    if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = null;
  };
  useEffect(() => clearPress, []);

  // ---- Pill action -------------------------------------------------------------------

  let pillAction: (() => void) | null = null;
  let pillText = pill?.verb ?? "";
  let pillIcon: ReactNode = null;
  if (pill) {
    if (pill.kind === "waiting-you" && onJumpToQuestions) {
      pillAction = onJumpToQuestions;
    } else if (pill.kind === "done" && !isNearBottom && onJumpToBottom) {
      pillAction = onJumpToBottom;
      pillIcon = <ArrowDown className="h-3 w-3" strokeWidth={2.25} aria-hidden />;
    } else if (pill.kind === "done" && wrapUpOfferText && onAcceptWrapUpOffer) {
      pillAction = onAcceptWrapUpOffer;
      pillText = `${pill.verb} · ${wrapUpOfferText.replace(/^Done!?\s*/i, "")}`;
    }
  }

  const pillOnLeft = walk.x > maxX / 2;
  const tone =
    step === "error" ? "err" : step === "done" ? "ok" : step === "waiting-you" || step === "waiting-grok" ? "warn" : "neutral";

  const triggerButton = (
    <button
      ref={buddyBtnRef}
      type="button"
      aria-label="What's happening"
      aria-expanded={cardOpen}
      title="What's happening"
      onClick={() => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        setCardOpen((v) => !v);
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== "touch") return;
        longPressedRef.current = false;
        clearPress();
        pressTimerRef.current = window.setTimeout(() => {
          longPressedRef.current = true;
          haptic("selection");
          setCardOpen(true);
        }, LONG_PRESS_MS);
      }}
      onPointerUp={clearPress}
      onPointerLeave={clearPress}
      onPointerCancel={clearPress}
      onContextMenu={(e) => e.preventDefault()}
      className="buddy-button hit-44 pointer-events-auto"
      style={{ width: BUDDY_BOX_W }}
    >
      <span
        className="buddy-facing"
        style={{ transform: `scaleX(${walk.facing})` }}
        aria-hidden
      >
        <span ref={bodyRef} className={`buddy-body ${moving ? "is-walking" : ""}`}>
          <MascotSprite state={rigState} size={SPRITE_PX} mode="full" disableBoop rigControlsRef={rigControlsRef} />
        </span>
      </span>
    </button>
  );

  return (
    <div ref={laneRef} className="buddy-lane pointer-events-none" data-step={step}>
      {/* One polite live region: phase changes, done, error and waits only. */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>

      <div
        ref={walkerRef}
        className={`buddy-walker ${pillOnLeft ? "pill-left" : ""}`}
        style={{
          transform: `translate3d(${walk.x}px, 0, 0)`,
          transitionDuration: `${walk.ms}ms`
        }}
      >
        <WhatsHappeningCard
          open={cardOpen}
          onOpenChange={setCardOpen}
          trigger={triggerButton}
          returnFocusTo={() => buddyBtnRef.current}
          align="start"
          state={rigState}
          narration={cardLine}
          streaming={streaming}
          threadId={threadId}
          workspaceId={workspaceId}
          agent={agent}
          model={model}
          effort={effort}
          runId={runId}
          activity={activity}
          narrations={narrations}
          changedFiles={changedFiles}
          todos={todos}
          gitFiles={gitFiles}
          partialText={partialText}
          startedAt={startedAt}
          phaseTrackSlot={phaseTrackSlot}
          onOpenFileDiff={onOpenFileDiff}
          onOpenMascotLab={onOpenMascotLab}
        />

        <div className="buddy-side" aria-hidden={pillAction ? undefined : true}>
          <BuddyTimer startedAt={startedAt} active={streaming} />
          {pill &&
            (pillAction ? (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  haptic("selection");
                  pillAction?.();
                  setPill(null);
                }}
                className={`buddy-pill is-action hit-44 pointer-events-auto ${pill.leaving ? "is-leaving" : ""}`}
                data-tone={tone}
              >
                <span className="truncate">{pillText}</span>
                {pillIcon}
              </button>
            ) : (
              <span key={pill.id} className={`buddy-pill ${pill.leaving ? "is-leaving" : ""}`} data-tone={tone}>
                <span className="truncate">{pillText}</span>
              </span>
            ))}
        </div>
      </div>
    </div>
  );
}
