import * as Dialog from "@radix-ui/react-dialog";
import { Eye, FastForward, FlaskConical, Hand, Sparkles, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { IdleBehaviour } from "../mascot/rig/life.ts";
import type { Gaze } from "../mascot/rig/motion.ts";
import type { PixelBuddyControls } from "../mascot/rig/renderer.ts";
import type { MascotState } from "../types.ts";
import { playSound, triggerHaptic } from "../utils/feedback.ts";
import { MASCOT_STATE_LABELS, MASCOT_STATES } from "../utils/mascot.ts";
import { MascotSprite } from "./MascotSprite.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";

type LabRenderer = "rig" | "svg";
const LAB_RENDERERS: { id: LabRenderer; label: string }[] = [
  { id: "rig", label: "Pixel rig" },
  { id: "svg", label: "SVG" }
];
const LAB_ZOOMS = [1, 2, 4, 8] as const;
const LAB_GAZES: { id: Gaze | null; label: string }[] = [
  { id: null, label: "Auto" },
  { id: "left", label: "Left" },
  { id: "up", label: "Up" },
  { id: "right", label: "Right" },
  { id: "centre", label: "Centre" }
];

const SAMPLE_LINES: Record<MascotState, string> = {
  idle: "Ready when you are.",
  thinking: "I'm working out the simplest way to make the sidebar hideable.",
  searching: "I'm reading the sidebar code to see how it hides on phones.",
  typing: "I'm adding a collapse button to the sidebar.",
  terminal: "I'm checking what changed in git before I go on.",
  waiting: "The tests take a while. I'm waiting for them to finish.",
  celebrating: "Done! The sidebar now folds into a slim rail.",
  dizzy: "A build step failed. I'm reading the error to fix it."
};

interface MascotLabModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MascotLabModal({ open, onOpenChange }: MascotLabModalProps) {
  const [tab, setTab] = useState<"stage" | "living">("stage");
  const [activeState, setActiveState] = useState<MascotState>("idle");
  const [zoom, setZoom] = useState<(typeof LAB_ZOOMS)[number]>(4);
  const [renderer, setRenderer] = useState<LabRenderer>("rig");
  const [motionMode, setMotionMode] = useState<"system" | "reduced" | "full">("system");
  const [gaze, setGaze] = useState<Gaze | null>(null);
  const [redrawsPerSec, setRedrawsPerSec] = useState<number | null>(null);
  const rigControls = useRef<PixelBuddyControls | null>(null);
  const livingControls = useRef<PixelBuddyControls | null>(null);
  const [stageBg, setStageBg] = useState<"dark" | "light">("dark");

  // Living buddy preview state
  const [livingState, setLivingState] = useState<MascotState>("idle");
  const [livingSize, setLivingSize] = useState<72 | 52 | 44>(72);
  const [livingLine, setLivingLine] = useState(SAMPLE_LINES.idle);
  const [fastForward, setFastForward] = useState(false);
  const [lastBehaviour, setLastBehaviour] = useState<IdleBehaviour | null>(null);
  const [livingRedrawsPerSec, setLivingRedrawsPerSec] = useState<number | null>(null);
  const momentTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (momentTimerRef.current !== null) window.clearTimeout(momentTimerRef.current);
    };
  }, []);

  // Redraw rate readout for the active tab's buddy.
  useEffect(() => {
    if (!open || (tab === "stage" && renderer !== "rig")) {
      setRedrawsPerSec(null);
      setLivingRedrawsPerSec(null);
      return;
    }
    const targetRef = tab === "stage" ? rigControls : livingControls;
    let source = targetRef.current;
    let last = source?.draws ?? 0;
    const id = window.setInterval(() => {
      const current = targetRef.current;
      const now = current?.draws ?? 0;
      const delta = current === source ? now - last : null;
      if (tab === "stage") setRedrawsPerSec(delta);
      else setLivingRedrawsPerSec(delta);
      source = current;
      last = now;
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, tab, renderer]);

  useEffect(() => {
    rigControls.current?.setGaze(gaze);
  }, [gaze, activeState, zoom, renderer]);

  const reducedOverride = motionMode === "system" ? undefined : motionMode === "reduced";
  const stageSize = 32 * zoom;

  function clearMomentTimer() {
    if (momentTimerRef.current !== null) {
      window.clearTimeout(momentTimerRef.current);
      momentTimerRef.current = null;
    }
  }

  function previewMoment(kind: "finish" | "error" | "needs_you" | "waiting" | "idle") {
    clearMomentTimer();
    livingControls.current?.setCalm(false);
    if (kind === "finish") {
      setLivingState("celebrating");
      setLivingSize(72);
      setLivingLine(SAMPLE_LINES.celebrating);
      momentTimerRef.current = window.setTimeout(() => {
        setLivingState("idle");
        setLivingSize(44);
        setLivingLine(SAMPLE_LINES.idle);
      }, 6000);
    } else if (kind === "error") {
      setLivingState("dizzy");
      setLivingSize(72);
      setLivingLine(SAMPLE_LINES.dizzy);
      momentTimerRef.current = window.setTimeout(() => {
        livingControls.current?.setCalm(true);
      }, 2400);
    } else if (kind === "needs_you") {
      setLivingState("waiting");
      setLivingSize(72);
      setLivingLine("I need your pick on 2 questions.");
      window.setTimeout(() => livingControls.current?.triggerMoment("wave"), 40);
    } else if (kind === "waiting") {
      setLivingState("waiting");
      setLivingSize(72);
      setLivingLine(SAMPLE_LINES.waiting);
    } else {
      setLivingState("idle");
      setLivingSize(44);
      setLivingLine(SAMPLE_LINES.idle);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-[20px] bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated)] outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[86dvh] sm:w-[min(780px,calc(100vw-32px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl">
          <SheetGrabber className="shrink-0 sm:hidden" />

          {/* Header */}
          <div className="flex shrink-0 flex-col gap-2.5 border-b border-[var(--border-hairline)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5">
            <div className="flex items-start justify-between gap-2.5 sm:items-center">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-fg)]">
                  <FlaskConical className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <Dialog.Title className="text-[15px] font-semibold text-[var(--text-primary)]">
                    Mascot Lab
                  </Dialog.Title>
                  <Dialog.Description className="text-[12px] text-[var(--text-muted)]">
                    Preview the pixel rig, idle shuffle bag, mood moments and bubble motion
                  </Dialog.Description>
                </div>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close Mascot Lab"
                  className="btn-icon btn-icon-sm shrink-0 sm:hidden"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>

            <div className="flex items-center justify-between gap-2 sm:justify-end">
              <div className="segmented w-full sm:w-auto">
                <button
                  type="button"
                  data-active={tab === "stage"}
                  onClick={() => setTab("stage")}
                  className="flex-1 whitespace-nowrap sm:flex-none"
                >
                  Stage
                </button>
                <button
                  type="button"
                  data-active={tab === "living"}
                  onClick={() => setTab("living")}
                  className="flex-1 whitespace-nowrap sm:flex-none"
                >
                  Living buddy
                </button>
              </div>
              <Dialog.Close asChild>
                <button
                  type="button"
                  aria-label="Close Mascot Lab"
                  className="btn-icon btn-icon-sm hidden shrink-0 sm:inline-flex"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 overflow-y-auto thin-scroll p-4 sm:p-5">
            {tab === "stage" ? (
              <div className="space-y-5">
                {/* Hero stage + controls */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-[288px_1fr]">
                  <div
                    className={`relative flex min-h-[300px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-[var(--border-hairline)] transition-colors ${
                      stageBg === "dark" ? "bg-[#0b0b0d] text-[#ededef]" : "bg-[#fbfbfa] text-[#18181b]"
                    }`}
                  >
                    <MascotSprite
                      key={`${renderer}-${zoom}`}
                      state={activeState}
                      size={stageSize}
                      renderer={renderer}
                      reducedMotionOverride={reducedOverride}
                      immediate
                      rigControlsRef={rigControls}
                    />
                    <div className="mt-3 flex items-center gap-1.5 text-[11.5px] opacity-80">
                      <span className="font-semibold">{MASCOT_STATE_LABELS[activeState]}</span>
                      <span>·</span>
                      <span>
                        {renderer === "rig" ? "Pixel rig · TS renderer, Rive-ready" : "Built-in SVG"}
                      </span>
                    </div>
                    <span className="mt-1 text-[10.5px] opacity-55">
                      {redrawsPerSec !== null
                        ? `${zoom}× · ${redrawsPerSec} redraw${redrawsPerSec === 1 ? "" : "s"}/s`
                        : `${zoom}×`}
                    </span>
                  </div>

                  {/* Stage controls */}
                  <div className="space-y-3 rounded-2xl bg-[var(--bg-surface)] p-4 hairline">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                        Pixel zoom &amp; backdrop
                      </span>
                      <div className="flex items-center gap-2">
                        <div className="segmented">
                          {LAB_ZOOMS.map((z) => (
                            <button
                              key={z}
                              type="button"
                              data-active={zoom === z}
                              onClick={() => setZoom(z)}
                            >
                              {z}×
                            </button>
                          ))}
                        </div>
                        <div className="segmented">
                          <button
                            type="button"
                            data-active={stageBg === "dark"}
                            onClick={() => setStageBg("dark")}
                          >
                            Dark
                          </button>
                          <button
                            type="button"
                            data-active={stageBg === "light"}
                            onClick={() => setStageBg("light")}
                          >
                            Light
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                        Renderer
                      </span>
                      <div className="segmented">
                        {LAB_RENDERERS.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            data-active={renderer === r.id}
                            onClick={() => setRenderer(r.id)}
                          >
                            {r.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {renderer === "rig" && (
                      <div className="space-y-2 rounded-xl bg-[var(--bg-card)] p-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              rigControls.current?.boop();
                              playSound("pop", true);
                              triggerHaptic("light");
                            }}
                            className="btn btn-sm"
                          >
                            <Hand className="h-3.5 w-3.5" />
                            Boop
                          </button>
                          <button
                            type="button"
                            onClick={() => rigControls.current?.blink(false)}
                            className="btn btn-sm"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Blink
                          </button>
                          <button
                            type="button"
                            onClick={() => rigControls.current?.blink(true)}
                            className="btn btn-sm"
                          >
                            Double blink
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11.5px] text-[var(--text-muted)]">Look</span>
                          <div className="segmented">
                            {LAB_GAZES.map((g) => (
                              <button
                                key={g.label}
                                type="button"
                                data-active={gaze === g.id}
                                onClick={() => setGaze(g.id)}
                              >
                                {g.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11.5px] text-[var(--text-muted)]">Motion</span>
                          <div className="segmented">
                            {(
                              [
                                ["system", "System"],
                                ["full", "Full"],
                                ["reduced", "Reduced"]
                              ] as const
                            ).map(([id, label]) => (
                              <button
                                key={id}
                                type="button"
                                data-active={motionMode === id}
                                onClick={() => setMotionMode(id)}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Sound FX check */}
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                      <span className="mr-1 inline-flex items-center gap-1 text-[11.5px] text-[var(--text-muted)]">
                        <Volume2 className="h-3.5 w-3.5" />
                        Test sounds:
                      </span>
                      {(["attention", "success", "error"] as const).map((snd) => (
                        <button
                          key={snd}
                          type="button"
                          onClick={() => playSound(snd, true)}
                          className="rounded-md bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        >
                          {snd}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 8-state grid */}
                <div>
                  <h3 className="mb-2 text-[12.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    All 8 companion states
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {MASCOT_STATES.map((st) => {
                      const selected = activeState === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setActiveState(st)}
                          className={`flex flex-col items-center gap-1.5 rounded-xl p-3 text-center transition-colors ${
                            selected
                              ? "bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]"
                              : "bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] hairline"
                          }`}
                        >
                          <MascotSprite
                            key={renderer}
                            state={st}
                            size={40}
                            renderer={renderer}
                            reducedMotionOverride={reducedOverride}
                          />
                          <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                            {MASCOT_STATE_LABELS[st]}
                          </div>
                          <div className="font-mono text-[10px] leading-tight text-[var(--text-subtle)]">
                            {renderer === "rig" ? "Pixel rig" : "Built-in SVG"}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Living buddy stage with bubble */}
                <div className="flex min-h-[200px] flex-col justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-[var(--accent-fg)]" />
                      <span>
                        {livingSize}px · {MASCOT_STATE_LABELS[livingState]}
                        {lastBehaviour ? ` · last idle: ${lastBehaviour}` : ""}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums">
                      {livingRedrawsPerSec !== null ? `${livingRedrawsPerSec} redraw/s` : "--"}
                    </span>
                  </div>

                  <div className="mt-6 flex flex-col-reverse items-end gap-2 sm:flex-row-reverse sm:items-end sm:gap-3">
                    <div
                      style={{
                        width: livingSize,
                        height: livingSize,
                        transition:
                          "width var(--dur-buddy-size) var(--ease-out), height var(--dur-buddy-size) var(--ease-out)"
                      }}
                      className="inline-flex shrink-0 items-center justify-center rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-[var(--shadow-soft)]"
                    >
                      <MascotSprite
                        state={livingState}
                        size={livingSize}
                        mode="full"
                        disableBoop
                        speedMultiplier={fastForward ? 4 : 1}
                        reducedMotionOverride={reducedOverride}
                        immediate
                        rigControlsRef={livingControls}
                        onIdleBehaviour={(b) => setLastBehaviour(b)}
                      />
                    </div>
                    <div className="flex max-w-[320px] items-center gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 shadow-[var(--shadow-soft)]">
                      <span
                        key={livingLine}
                        className="anim-bubble-swap line-clamp-2 text-[12.5px] leading-snug text-[var(--text-primary)]"
                      >
                        {livingLine}
                      </span>
                      <span className="w-[34px] shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--text-subtle)]">
                        14s
                      </span>
                    </div>
                  </div>
                </div>

                {/* Moment & idle-bag triggers */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-2.5 rounded-2xl bg-[var(--bg-surface)] p-3.5 hairline">
                    <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                      Mood moments
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" onClick={() => previewMoment("finish")} className="btn btn-sm">
                        Finish (6s settle)
                      </button>
                      <button type="button" onClick={() => previewMoment("error")} className="btn btn-sm">
                        Error wobble
                      </button>
                      <button type="button" onClick={() => previewMoment("needs_you")} className="btn btn-sm">
                        Needs you (wave)
                      </button>
                      <button type="button" onClick={() => previewMoment("waiting")} className="btn btn-sm">
                        Long tests
                      </button>
                      <button type="button" onClick={() => previewMoment("idle")} className="btn btn-sm">
                        Nap (44px)
                      </button>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11.5px] text-[var(--text-muted)]">Buddy size</span>
                      <div className="segmented">
                        {([72, 52, 44] as const).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            data-active={livingSize === sz}
                            onClick={() => setLivingSize(sz)}
                          >
                            {sz}px
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 rounded-2xl bg-[var(--bg-surface)] p-3.5 hairline">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                        Idle shuffle bag
                      </span>
                      <button
                        type="button"
                        onClick={() => setFastForward((v) => !v)}
                        data-active={fastForward}
                        className={`btn btn-sm ${fastForward ? "bg-[var(--accent-soft)] text-[var(--accent-fg)]" : ""}`}
                      >
                        <FastForward className="h-3.5 w-3.5" />
                        {fastForward ? "4× speed" : "1× speed"}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => livingControls.current?.triggerMoment("sigh")}
                        className="btn btn-sm"
                      >
                        Sigh
                      </button>
                      <button
                        type="button"
                        onClick={() => livingControls.current?.triggerMoment("settle")}
                        className="btn btn-sm"
                      >
                        Settle
                      </button>
                      <button
                        type="button"
                        onClick={() => livingControls.current?.slowBlink()}
                        className="btn btn-sm"
                      >
                        Slow blink
                      </button>
                      <button
                        type="button"
                        onClick={() => livingControls.current?.blink(true)}
                        className="btn btn-sm"
                      >
                        Double blink
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1 pt-1">
                      {MASCOT_STATES.map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            clearMomentTimer();
                            livingControls.current?.setCalm(false);
                            setLivingState(st);
                            setLivingSize(st === "idle" ? 44 : 72);
                            setLivingLine(SAMPLE_LINES[st]);
                          }}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                            livingState === st
                              ? "bg-[var(--accent-soft)] text-[var(--accent-fg)]"
                              : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
