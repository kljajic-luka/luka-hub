import { ArrowDown, Check } from "lucide-react";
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
import { askFlourish, watchDecorationHold } from "../motion/governor.ts";
import { calmHopsForRun, durationToken, hopsForRun } from "../motion/tokens.ts";
import type { Gaze } from "../mascot/rig/motion.ts";
import { useSceneOnStage } from "../mascot/scenes/stage.ts";
import type { FinishClip } from "../mascot/rig/idleSpec.ts";
import type { PixelBuddyControls } from "../mascot/rig/renderer.ts";
import type {
  AgentActivityItem,
  FileChangeSummary,
  MascotState,
  PlanTodoItem,
  RunNarrationEntry
} from "../types.ts";
import { deriveBuddyStep, formatBuddyElapsed } from "../utils/buddyVerbs.ts";
import {
  companionCursorFor,
  companionEvents,
  companionNeedsYouText,
  type CompanionCursor,
  type CompanionSnapshot
} from "../utils/companionEvents.ts";
import {
  COMPANION_MODE_LABELS,
  hideCompanionForSession,
  useCompanionPrefs,
  writeCompanionMode
} from "../utils/companionMode.ts";
import {
  COMPANION_MODES,
  COMPANION_TIMING,
  companionShouldSit,
  createCompanionPolicy,
  flushCompanion,
  isUrgentCompanionEvent,
  nextCompanionWake,
  offerCompanionEvent,
  setCompanionMode,
  type CompanionPill
} from "../utils/companionPolicy.ts";
import type { ReturnOutcome } from "../utils/returnResult.ts";
import { waitingSoot } from "../utils/waitingTimeline.ts";
import { useCalmUi } from "../utils/calmUi.ts";
import { haptic, hapticFor, hasNativeApp, runEndHaptic } from "../utils/haptics.ts";
import { playSound, runEndSound } from "../utils/sounds.ts";
import { deriveMascotMood } from "../utils/mascot.ts";
import { createNarratorHoldState, stepNarratorHold } from "../utils/narrator.ts";
import { showNativeMenu } from "../commands/nativeMenus.ts";
import { MascotSprite } from "./MascotSprite.tsx";
import { WhatsHappeningCard } from "./WhatsHappeningCard.tsx";

/*
 * The composer-edge companion (ADR 0023, behaviour from ADR 0048 decision 7 and ADR 0049).
 * It lives on the top edge of the composer card: it wanders along the edge for the first
 * seconds of a run, then sits; it naps at the left end when idle, hops on done, wobbles on
 * error and waves when a question waits. A small pill beside it speaks only on real run
 * events (started, a change of step, needs you, failed, done), in plain words built from
 * the event, at most once per 30 s and never while Luka types (utils/companionPolicy.ts).
 * Tap (or long-press on iPhone) opens the What's happening card; right-click sets
 * On / Quiet / Off or hides it for the session.
 * With Calm UI on a finish is one short clip of Soot's, and coming back to finished work wakes
 * him once with a small card (ADR 0066 decision 6).
 */

interface LivingBuddyProps {
  streaming: boolean;
  activity: AgentActivityItem[];
  partialText?: string;
  startedAt?: string;
  hasError?: boolean;
  /** The error is a state Luka can recover from (rate limit, quota, full context): a warning, not a failure. */
  errorRecoverable?: boolean;
  recentlyFinished?: boolean;
  isPendingGrok?: boolean;
  pendingQuestionsCount?: number;
  /** A plan waits for approval and no question is open (S02): Needs you, like a question. */
  planWaiting?: boolean;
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
  /**
   * Calm UI (ADR 0066 decisions 2 and 17): Soot stands still at the left of the bar's edge and
   * the one status line sits beside it. No pills, no timer, no walking. In Quiet and Off the
   * line stands alone as a plain capsule. At idle Soot is a picture, not a control.
   */
  calm?: boolean;
  /** The status line of the calm slot. It holds the slot's one live region. */
  calmSlot?: ReactNode;
  /** Phone Home's running line beside Soot (ADR 0075 F65): in place of the timer and pill. */
  homeLine?: ReactNode;
  /** A status is showing: Soot opens What's happening. */
  calmActive?: boolean;
  /**
   * The phone's edge above the message bar. The line beside Soot is the thread's one status, so
   * no pill and no second announcement; and with no status a tap is answered by Soot alone
   * (ADR 0075 F22): What's happening has nothing to say at rest.
   */
  phoneEdge?: boolean;
  /** Luka is back and the line says what ended meanwhile (slice 09): its worst outcome, one id per return. */
  returned?: { id: string; kind: ReturnOutcome; animates: boolean } | null;
  /** Home B (Calm slice 10e): the pose of Home's story, not of the empty draft. */
  pose?: MascotState;
}

/** Buddy hit box; the 32 px sprite sits at its bottom, feet on the composer edge. */
const BUDDY_BOX_W = 44;
const SPRITE_PX = 32;
/** The wrap-up offer needs longer to read than a status pill. */
const OFFER_PILL_MS = 9000;
const FINISH_SETTLE_MS = 6000;
const DIZZY_CALM_MS = 2400;
const WAVE_REPEAT_MS = 20_000;
const LONG_PRESS_MS = 450;
/** A failure or a question elsewhere never wears the happy face. */
const RETURN_POSE: Record<ReturnOutcome, MascotState> = { "needs-you": "waiting", failed: "dizzy", done: "celebrating" };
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

interface PillState extends CompanionPill {
  leaving?: boolean;
  /** The wrap-up offer this Done pill carries, fixed when it appears so the text never changes under the reader. */
  offer?: string;
}

/** Matches the CSS exit (easeOut 180 ms). */
const PILL_EXIT_MS = 180;

export function LivingBuddy({
  streaming,
  activity,
  partialText,
  startedAt,
  hasError,
  errorRecoverable,
  recentlyFinished,
  isPendingGrok,
  pendingQuestionsCount: questionsWaiting = 0,
  planWaiting = false,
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
  onOpenMascotLab,
  calm = false,
  calmSlot = null,
  homeLine = null,
  calmActive = false,
  phoneEdge = false,
  pose,
  returned = null
}: LivingBuddyProps) {
  // What waits on Luka: the open questions, or one plan waiting for approval (S02).
  const pendingQuestionsCount = questionsWaiting > 0 ? questionsWaiting : planWaiting ? 1 : 0;
  const reducedMotion = usePrefersReducedMotion();
  // Calm UI limits every optional effect here (ADR 0066 slice 02); without it they play as before.
  const limited = useCalmUi();
  const limitedRef = useRef(limited);
  limitedRef.current = limited;
  // One run, one question: what an effect is about, so it never plays twice for the same news.
  const about = threadId && startedAt ? `${threadId}:${startedAt}` : undefined;
  const aboutRef = useRef(about);
  aboutRef.current = about;
  const laneRef = useRef<HTMLDivElement | null>(null);
  const walkerRef = useRef<HTMLDivElement | null>(null);
  const buddyBtnRef = useRef<HTMLButtonElement | null>(null);
  const rigControlsRef = useRef<PixelBuddyControls | null>(null);
  const laneWidth = useLaneWidth(laneRef);
  const maxX = Math.max(0, laneWidth - BUDDY_BOX_W);

  const prefs = useCompanionPrefs();
  const shown = prefs.mode !== "off" && !prefs.hiddenThisSession && (!calm || prefs.mode === "on");
  const [cardOpen, setCardOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sitting, setSitting] = useState(false);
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
        pendingQuestionsCount: questionsWaiting,
        planWaiting
      }),
    [streaming, activity, longWait, partialText, todos, hasError, finishActive, isPendingGrok, questionsWaiting, planWaiting]
  );
  // Calm UI's wait (ADR 0066 decision 5): Soot stays as he was for 400 ms, looks at Luka once at
  // 10 s and sits at 60 s, not 12. Each change comes on its own timer, never a polling tick.
  const sentMs = calm && streaming && startedAt ? Date.parse(startedAt) : Number.NaN;
  const [, setWaitTick] = useState(0);
  const wait = Number.isFinite(sentMs) ? waitingSoot(sentMs, Date.now()) : null;
  const waitNextAt = wait?.nextAt ?? null;
  useEffect(() => {
    if (waitNextAt === null) return;
    const t = window.setTimeout(() => setWaitTick((n) => n + 1), Math.max(0, waitNextAt - Date.now()));
    return () => window.clearTimeout(t);
  }, [waitNextAt]);

  // A long run: sit and blink, progress lives in the status line (report 5.5).
  const sits = calm ? wait?.phase === "sitting" : sitting;
  const ownState: MascotState = pose ?? (sits && streaming && !hasError ? "sitting" : mood.state);
  // Back after a while: his pose is the worst of what the line says, unless a run works here.
  const liveState: MascotState = returned && !streaming ? RETURN_POSE[returned.kind] : ownState;
  const shownStateRef = useRef<MascotState>(liveState);
  const rigState: MascotState = wait?.phase === "quiet" ? shownStateRef.current : liveState;
  shownStateRef.current = rigState;

  // No word of the reply yet: his eyes are on the thread, and on Luka once (the glance is
  // optional, so it asks the limits and is dropped while Luka types, reads or is away).
  const awaitingWords = wait?.phase === "working" && !partialText;
  const glancing = Boolean(awaitingWords && wait?.glance);
  const glanceRef = useRef<{ about?: string; granted: boolean }>({ granted: false });
  const gazeRef = useRef<{ soot: PixelBuddyControls | null; gaze: Gaze | null }>({ soot: null, gaze: null });
  useEffect(() => {
    const soot = rigControlsRef.current;
    if (!soot) return;
    let gaze: Gaze | null = null;
    if (awaitingWords) {
      if (glancing && glanceRef.current.about !== about) {
        glanceRef.current = { about, granted: askFlourish("wait-glance", { event: about }).granted };
      }
      gaze = glancing && glanceRef.current.about === about && glanceRef.current.granted ? "centre" : "up";
    }
    // Only a change is told: a gaze costs Soot a draw.
    if (gazeRef.current.soot === soot && gazeRef.current.gaze === gaze) return;
    gazeRef.current = { soot, gaze };
    soot.setGaze(gaze);
    // For the checks: where his eyes are is drawn on a canvas, so the lane says it too.
    if (gaze) laneRef.current?.setAttribute("data-gaze", gaze);
    else laneRef.current?.removeAttribute("data-gaze");
  }, [awaitingWords, glancing, about, rigState]);

  // One Soot moves at a time: the one at work under the reply (ADR 0078). Told after every render,
  // because a new canvas brings new controls; the same answer costs nothing.
  const yielding = useSceneOnStage();
  useEffect(() => rigControlsRef.current?.setYielding(yielding));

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
    // Only the wave is optional: the raised hand, the amber eyes and the line stay.
    const wave = () => {
      const soot = rigControlsRef.current;
      if (soot && askFlourish("needs-you-wave", { event: aboutRef.current }).granted) soot.triggerMoment("wave");
    };
    wave();
    const t = window.setInterval(wave, WAVE_REPEAT_MS);
    return () => window.clearInterval(t);
  }, [needsAnswer]);

  // ---- Narrator sentence for the card (2.5 s hold, ADR 0018) -------------------------

  const holdRef = useRef(createNarratorHoldState("", Date.now()));
  const [cardLine, setCardLine] = useState("Ready when you are.");
  /** For the checks: Soot is drawn on a canvas, so the lane counts the taps he answered. */
  const [restBoops, setRestBoops] = useState(0);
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

  // ---- Events, the pill, announcements and haptics (companionPolicy) -----------------

  const step = deriveBuddyStep({
    streaming,
    activity,
    effort,
    hasError,
    needsAnswer,
    isPendingGrok,
    recentlyFinished: finishActive
  });

  const snapshot: CompanionSnapshot = {
    streaming,
    activity,
    effort,
    hasError: Boolean(hasError),
    pendingQuestions: pendingQuestionsCount,
    isPendingGrok: Boolean(isPendingGrok),
    recentlyFinished: finishActive,
    changedFiles: changedFiles?.length ?? 0
  };
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const policyRef = useRef(createCompanionPolicy(prefs.mode));
  const cursorRef = useRef<CompanionCursor | null>(null);
  const seenThreadRef = useRef(threadId);
  const typingRef = useRef(composerTyping);
  typingRef.current = composerTyping;
  const wakeRef = useRef(0);
  const [pill, setPill] = useState<PillState | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [lastStatus, setLastStatus] = useState("");

  // App marks typing for 1.5 s after each keystroke, so "typing now" is the last keystroke.
  const policyCtx = () => {
    const now = Date.now();
    return { now, lastKeystrokeAt: typingRef.current ? now : null };
  };

  const offerRef = useRef(wrapUpOfferText);
  offerRef.current = wrapUpOfferText;
  const calmRef = useRef(calm);
  calmRef.current = calm || phoneEdge;
  const atRest = phoneEdge && !calmActive;
  const resting = atRest && !cardOpen;
  const restTap = () => {
    if (!askFlourish("rest-boop").granted) return;
    rigControlsRef.current?.boop();
    setRestBoops((n) => n + 1);
  };
  const present = useCallback((next: CompanionPill | null) => {
    if (!next) return;
    setLastStatus(next.text);
    // With the limits on, the run's one celebration is picked when it ends, not when a pill shows.
    if (next.kind === "done" && !limitedRef.current) rigControlsRef.current?.boop();
    // Calm UI: the slot's own line says it, once. No pill and no second announcement.
    if (calmRef.current) return;
    setPill({ ...next, offer: next.kind === "done" ? (offerRef.current ?? undefined) : undefined });
    // VoiceOver hears needs you, done and failed only.
    if (next.announce) setAnnouncement(next.text);
  }, []);
  useEffect(() => {
    if (calm || phoneEdge) setPill(null);
  }, [calm, phoneEdge]);

  /** Filled in below, next to the hop it plays. */
  const celebrateRef = useRef<(runMs: number) => void>(() => undefined);

  /** One timer for whatever the policy holds back (the rate limit); typing re-arms it. */
  const scheduleWake = useCallback(() => {
    window.clearTimeout(wakeRef.current);
    if (typingRef.current) return;
    const wake = nextCompanionWake(policyRef.current, { now: Date.now(), lastKeystrokeAt: null });
    if (wake === null) return;
    wakeRef.current = window.setTimeout(() => {
      const res = flushCompanion(policyRef.current, policyCtx());
      policyRef.current = res.policy;
      present(res.pill);
      scheduleWake();
    }, Math.max(0, wake - Date.now()));
  }, [present]);
  useEffect(() => () => window.clearTimeout(wakeRef.current), []);

  useEffect(() => {
    const now = Date.now();
    const snap = snapshotRef.current;
    if (cursorRef.current === null || seenThreadRef.current !== threadId) {
      // A thread coming into view has no news: a run already going is not "started" again.
      seenThreadRef.current = threadId;
      cursorRef.current = companionCursorFor(snap);
      const startedMs = startedAt ? Date.parse(startedAt) : Number.NaN;
      policyRef.current = {
        ...createCompanionPolicy(policyRef.current.mode),
        nextId: policyRef.current.nextId,
        runStartedAt: snap.streaming ? (Number.isFinite(startedMs) ? startedMs : now) : null
      };
      setPill(null);
      // The one thing worth saying on arrival: this thread waits for Luka.
      if (cursorRef.current.needsYou) {
        const res = offerCompanionEvent(
          policyRef.current,
          { kind: "needs-you", at: now, text: companionNeedsYouText(snap.pendingQuestions) },
          policyCtx()
        );
        policyRef.current = res.policy;
        present(res.pill);
      }
      scheduleWake();
      return;
    }
    const { cursor, events } = companionEvents(cursorRef.current, snap, now);
    cursorRef.current = cursor;
    for (const event of events) {
      // A new run: the last run's pill is old news, whatever the mode.
      if (event.kind === "started") setPill(null);
      if (event.kind === "done" || event.kind === "failed") {
        // Once per run, and only when Luka was waiting for it in the foreground (report 4.8).
        const started = policyRef.current.runStartedAt;
        const ended = runEndHaptic({
          outcome: event.kind,
          runMs: started === null ? 0 : now - started,
          foreground: document.visibilityState === "visible" && document.hasFocus(),
          recoverable: errorRecoverable
        });
        // Two sends that fail before a reply exists both point at the older reply, so a failure
        // goes without a name: better felt twice than taken for a repeat.
        const tap = () => (event.kind === "done" ? askFlourish("finish-tap", { event: aboutRef.current }) : askFlourish("failed-tap"));
        if (ended && hasNativeApp() && tap().granted) hapticFor(ended);
        if (event.kind === "done") celebrateRef.current(started === null ? 0 : now - started);
      }
      if (event.kind === "done" || event.kind === "failed" || event.kind === "needs-you") {
        // The optional sounds follow the haptics: same moments, same rule (ADR 0048 E4).
        const started = policyRef.current.runStartedAt;
        const sound = runEndSound({
          outcome: event.kind,
          runMs: started === null ? 0 : now - started,
          foreground: document.visibilityState === "visible" && document.hasFocus()
        });
        if (sound) playSound(sound, { about: aboutRef.current });
      }
      const res = offerCompanionEvent(policyRef.current, event, policyCtx());
      policyRef.current = res.policy;
      present(res.pill);
    }
    if (events.length) scheduleWake();
    // The snapshot is read from a ref; these are the inputs that can make an event.
  }, [threadId, streaming, activity, hasError, pendingQuestionsCount, isPendingGrok, finishActive, startedAt, present, scheduleWake]);

  // Typing ended: show what was held back.
  useEffect(() => {
    scheduleWake();
  }, [composerTyping, scheduleWake]);

  // Quiet and Off take effect at once.
  useEffect(() => {
    policyRef.current = setCompanionMode(policyRef.current, prefs.mode);
    if (prefs.mode !== "on") setPill((p) => (p && !isUrgentCompanionEvent(p.kind) ? null : p));
    scheduleWake();
  }, [prefs.mode, scheduleWake]);

  // Sit once the run is a long run.
  useEffect(() => {
    if (!streaming) {
      setSitting(false);
      return;
    }
    const started = policyRef.current.runStartedAt ?? Date.now();
    const wait = started + COMPANION_TIMING.sitAfterMs - Date.now();
    setSitting(wait <= 0);
    if (wait <= 0) return;
    const t = window.setTimeout(() => setSitting(companionShouldSit(policyRef.current, Date.now())), wait);
    return () => window.clearTimeout(t);
  }, [streaming, threadId]);

  // Fade the pill after its hold: mark it leaving, then drop it once the exit has played.
  useEffect(() => {
    if (!pill) return;
    if (pill.leaving) {
      const t = window.setTimeout(() => setPill((p) => (p && p.id === pill.id ? null : p)), PILL_EXIT_MS);
      return () => window.clearTimeout(t);
    }
    const until = pill.offer ? pill.shownAt + OFFER_PILL_MS : pill.until;
    const t = window.setTimeout(
      () => setPill((p) => (p && p.id === pill.id ? { ...p, leaving: true } : p)),
      Math.max(0, until - Date.now())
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

  const wander = !calm && streaming && !sitting && !hasError && !reducedMotion && !composerTyping && !cardOpen && !menuOpen && maxX > 60;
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
      if (!askFlourish("stroll").granted) return rest();
      const from = walkRef.current.x;
      let target = Math.random() * maxX;
      if (Math.abs(target - from) < 48) target = from > maxX / 2 ? from - 72 : from + 72;
      const ms = walkTo(target);
      timer = window.setTimeout(rest, ms);
    };
    const begin = () => {
      timer = window.setTimeout(stroll, 700);
    };
    // Calm UI: stop mid-stride on the same signal as the rig, and wait without a timer.
    const unwatch = limited
      ? watchDecorationHold((hold) => {
          window.clearTimeout(timer);
          if (hold) holdStill();
          else begin();
        })
      : undefined;
    if (!limited) begin();
    return () => {
      cancelled = true;
      unwatch?.();
      window.clearTimeout(timer);
      // Stop mid-stride where it stands (done hops in place, typing freezes it).
      holdStill();
    };
  }, [wander, maxX, walkTo, holdStill, limited]);

  // Typing in the composer: freeze where it stands, so nothing moves under the user.
  useEffect(() => {
    if (composerTyping || cardOpen) holdStill();
  }, [composerTyping, cardOpen, holdStill]);

  // Idle: amble home to the left end and nap there. Reduce Motion: no walking at all.
  useEffect(() => {
    if (reducedMotion || calm) {
      setWalk({ x: 0, facing: 1, ms: 0 });
      setMoving(false);
      return;
    }
    if (!napping || composerTyping) return;
    let arrive = 0;
    let t = 0;
    const home = () => {
      const ms = walkTo(0);
      arrive = window.setTimeout(() => {
        setMoving(false);
        setWalk((w) => ({ ...w, facing: 1 }));
      }, ms);
    };
    const stop = () => {
      window.clearTimeout(t);
      window.clearTimeout(arrive);
    };
    const begin = () => {
      t = window.setTimeout(home, 900);
    };
    if (!limited) {
      begin();
      return stop;
    }
    const unwatch = watchDecorationHold((hold) => {
      stop();
      if (hold) holdStill();
      else begin();
    });
    return () => {
      unwatch();
      stop();
    };
  }, [napping, reducedMotion, calm, composerTyping, walkTo, holdStill, limited]);

  // Keep the buddy inside the lane when the composer narrows.
  useEffect(() => {
    if (walkRef.current.x > maxX) setWalk((w) => ({ ...w, x: maxX, ms: 0 }));
  }, [maxX]);

  // ---- Hop on done (report 4.6): one moment, only after a run of over a minute -------
  // Web Animations so the rig never remounts. Up on ease-out, down on the hop spring
  // (`--moment-hop`, `--bounce-hop`): the landing overshoots a little, which reads as a squash.

  const bodyRef = useRef<HTMLSpanElement | null>(null);
  const runStartRef = useRef<number | null>(null);
  const lastRunMsRef = useRef(0);
  useEffect(() => {
    if (streaming) {
      if (runStartRef.current === null) {
        const started = startedAt ? Date.parse(startedAt) : Number.NaN;
        runStartRef.current = Number.isFinite(started) ? started : Date.now();
      }
      return;
    }
    if (runStartRef.current !== null) {
      lastRunMsRef.current = Date.now() - runStartRef.current;
      runStartRef.current = null;
    }
  }, [streaming, startedAt]);
  const hop = useCallback((): Animation | null => {
    const el = bodyRef.current;
    if (!el || typeof el.animate !== "function") return null;
    const css = getComputedStyle(document.documentElement);
    const landing = css.getPropertyValue("--spring-hop").trim() || "ease-out";
    return el.animate(
      [
        { transform: "none", offset: 0, easing: css.getPropertyValue("--ease-out").trim() || "ease-out" },
        { transform: "translateY(-9px) scale(0.97, 1.04)", offset: 0.3, easing: landing },
        { transform: "none", offset: 1 }
      ],
      { duration: durationToken("--moment-hop", 400) * 1000, delay: 120 }
    );
  }, []);
  useEffect(() => {
    if (limited || !finishActive || reducedMotion) return;
    if (!hopsForRun(lastRunMsRef.current)) return;
    const anim = hop();
    return () => anim?.cancel();
  }, [limited, finishActive, reducedMotion, hop]);
  // With the limits on a finish is one clip of the rig (slice 09): the hop after a run of 20 s or
  // more, or the nod when the run was short or the hop is used up. The line has already said Done.
  // For the checks: the clip is drawn on a canvas, so the lane says which one played.
  const playFinish = useCallback((effect: "finish-hop" | "finish-nod" | "return-card", event: string | undefined) => {
    const play = (clip: FinishClip) => {
      if (rigControlsRef.current?.playFinish(clip)) laneRef.current?.setAttribute("data-finish", clip);
    };
    if (effect !== "finish-nod") {
      const answer = askFlourish(effect, { event });
      if (answer.granted) play(effect === "return-card" ? "return" : "hop");
      if (answer.held !== "cap" && answer.held !== "cooldown") return;
    }
    if (askFlourish("finish-nod", { event }).granted) play("nod");
  }, []);
  celebrateRef.current = (runMs) => {
    if (!limited || !bodyRef.current) return;
    // Something else still waits or failed: the line leads with that, so this finish stays quiet.
    if (returned && returned.kind !== "done") return;
    playFinish(calmHopsForRun(runMs) ? "finish-hop" : "finish-nod", about);
  };
  // Back to finished work: one wake, hop and card for all of it, or the nod when that is used up.
  const returnClip = returned?.animates ? returned.id : null;
  useEffect(() => {
    if (returnClip) playFinish("return-card", returnClip);
  }, [returnClip, playFinish]);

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
  let pillText = pill?.text ?? "";
  let pillIcon: ReactNode = null;
  if (pill) {
    if (pill.kind === "needs-you" && onJumpToQuestions) {
      pillAction = onJumpToQuestions;
    } else if (pill.kind === "done" && !isNearBottom && onJumpToBottom) {
      pillAction = onJumpToBottom;
      pillIcon = <ArrowDown className="h-3 w-3" strokeWidth={2.25} aria-hidden />;
    } else if (pill.kind === "done" && pill.offer && onAcceptWrapUpOffer) {
      pillAction = onAcceptWrapUpOffer;
      pillText = `${pill.text} · ${pill.offer.replace(/^Done!?\s*/i, "")}`;
    }
  }

  const pillOnLeft = walk.x > maxX / 2;
  const tone =
    pill?.kind === "failed" ? "err" : pill?.kind === "done" ? "ok" : pill?.kind === "needs-you" ? "warn" : "neutral";

  // ---- Right-click menu: On / Quiet / Off, Hide for this session ----------------------

  const menuRef = useRef<HTMLDivElement | null>(null);
  const touchRef = useRef(false);
  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const close = () => {
      setMenuOpen(false);
      buddyBtnRef.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("button") ?? [])];
      if (!items.length) return;
      e.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]!.focus();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen]);

  const companionMenu = menuOpen ? (
    <div ref={menuRef} role="menu" aria-label="Companion" className="buddy-menu pointer-events-auto">
      {COMPANION_MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="menuitemradio"
          aria-checked={prefs.mode === m}
          className="buddy-menu-item"
          onClick={() => {
            writeCompanionMode(m);
            setMenuOpen(false);
          }}
        >
          <span>{COMPANION_MODE_LABELS[m]}</span>
          {prefs.mode === m && <Check className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />}
        </button>
      ))}
      <div className="buddy-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="buddy-menu-item"
        onClick={() => {
          hideCompanionForSession();
          setMenuOpen(false);
        }}
      >
        Hide for this session
      </button>
    </div>
  ) : null;

  const sprite = (
    <span className="buddy-facing" style={{ transform: `scaleX(${walk.facing})` }} aria-hidden>
      <span ref={bodyRef} className={`buddy-body ${moving ? "is-walking" : ""}`}>
        <MascotSprite state={rigState} size={SPRITE_PX} mode="full" disableBoop rigControlsRef={rigControlsRef} />
      </span>
    </span>
  );
  const triggerButton = (
    <button
      ref={buddyBtnRef}
      type="button"
      // At rest there is nothing to open: Soot is a picture that answers a tap.
      role={resting ? "img" : undefined}
      aria-label={resting ? "Soot" : "What's happening"}
      aria-expanded={resting ? undefined : cardOpen}
      tabIndex={resting ? -1 : undefined}
      data-rest-boops={phoneEdge ? restBoops : undefined}
      title={`${lastStatus ? `${lastStatus} · ` : ""}Companion · ${COMPANION_MODE_LABELS[prefs.mode]} · Change in Settings`}
      onClick={() => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        if (resting) return restTap();
        setCardOpen((v) => !v);
      }}
      onPointerDown={(e) => {
        touchRef.current = e.pointerType === "touch";
        if (e.pointerType !== "touch" || atRest) return;
        longPressedRef.current = false;
        clearPress();
        pressTimerRef.current = window.setTimeout(() => {
          longPressedRef.current = true;
          hapticFor("long-press");
          setCardOpen(true);
        }, LONG_PRESS_MS);
      }}
      onPointerUp={clearPress}
      onPointerLeave={clearPress}
      onPointerCancel={clearPress}
      onContextMenu={(e) => {
        e.preventDefault();
        // A long press on iPhone opens the card; the menu is for right-click.
        if (touchRef.current) return;
        setCardOpen(false);
        const native = showNativeMenu({ x: e.clientX, y: e.clientY }, [
          ...COMPANION_MODES.map((m) => ({ label: COMPANION_MODE_LABELS[m], checked: prefs.mode === m, run: () => writeCompanionMode(m) })),
          "separator",
          { label: "Hide for This Session", run: hideCompanionForSession }
        ]);
        if (!native) setMenuOpen(true);
      }}
      className={`buddy-button hit-44 pointer-events-auto${calm ? " calm-over" : ""}`}
      style={{ width: BUDDY_BOX_W }}
    >
      {/* Calm UI draws Soot once, under this button, so a status coming or going never redraws it. */}
      {!calm && sprite}
    </button>
  );

  // Calm UI: Soot is a picture; while a status shows, a clear button over it opens What's
  // happening. Right-click changes the companion either way.
  const passiveBuddy = (
    <span
      className="buddy-button calm-passive pointer-events-auto"
      style={{ width: BUDDY_BOX_W }}
      data-rest-boops={restBoops}
      // At rest a tap is answered by Soot alone, with one small squash (ADR 0075 F22): no sheet,
      // no words. The limits hold it like any flourish; with Reduce Motion he stays as he is.
      onClick={() => {
        if (!calmActive) restTap();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const native = showNativeMenu({ x: e.clientX, y: e.clientY }, [
          ...COMPANION_MODES.map((m) => ({ label: COMPANION_MODE_LABELS[m], checked: prefs.mode === m, run: () => writeCompanionMode(m) })),
          "separator",
          { label: "Hide for This Session", run: hideCompanionForSession }
        ]);
        if (!native) setMenuOpen(true);
      }}
    >
      {sprite}
    </span>
  );
  const cardHere = !calm || calmActive || cardOpen;

  // Off, or hidden for this session: nothing on the composer edge. Calm UI keeps the lane for
  // the plain status line (Quiet and Off), so a status never moves the page.
  if (!shown) {
    return calm ? (
      <div className="buddy-lane calm-lane is-plain pointer-events-none" data-step={step} data-companion={prefs.mode}>
        {calmSlot}
      </div>
    ) : homeLine ? (
      // Soot off: the running line stays, the same truth as text.
      <div className="buddy-lane is-plain pointer-events-none" data-companion={prefs.mode}>
        <div className="buddy-side">{homeLine}</div>
      </div>
    ) : null;
  }

  return (
    <div ref={laneRef} className={`buddy-lane pointer-events-none${calm ? " calm-lane" : ""}`} data-motion="ambient" data-step={step} data-companion={prefs.mode} data-rig={rigState}>
      {/* One polite live region: needs you, done and failed only. Calm UI: the slot has it. */}
      {!calm && !phoneEdge && (
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </span>
      )}

      <div
        ref={walkerRef}
        className={`buddy-walker ${pillOnLeft ? "pill-left" : ""}`}
        style={{
          transform: `translate3d(${walk.x}px, 0, 0)`,
          transitionDuration: `${walk.ms}ms`
        }}
      >
        {calm && passiveBuddy}
        {cardHere && <WhatsHappeningCard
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
        />}

        {companionMenu}

        {calm ? <div className="buddy-side">{calmSlot}</div> : homeLine ? <div className="buddy-side">{homeLine}</div> : <div className="buddy-side" aria-hidden={pillAction ? undefined : true}>
          <BuddyTimer startedAt={startedAt} active={streaming && !isNearBottom} />
          {pill && !(isNearBottom && pill.kind === "phase") &&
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
        </div>}
      </div>
    </div>
  );
}
