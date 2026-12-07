import * as Dialog from "@radix-ui/react-dialog";
import { Eye, FlaskConical, Hand, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Gaze } from "../mascot/rig/motion.ts";
import type { PixelBuddyControls } from "../mascot/rig/renderer.ts";
import type { MascotState } from "../types.ts";
import { playSound, triggerHaptic } from "../utils/feedback.ts";
import { MASCOT_STATE_LABELS, MASCOT_STATES } from "../utils/mascot.ts";
import { MascotSprite } from "./MascotSprite.tsx";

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

interface MascotLabModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MascotLabModal({ open, onOpenChange }: MascotLabModalProps) {
  const [activeState, setActiveState] = useState<MascotState>("idle");
  const [zoom, setZoom] = useState<(typeof LAB_ZOOMS)[number]>(4);
  const [renderer, setRenderer] = useState<LabRenderer>("rig");
  const [motionMode, setMotionMode] = useState<"system" | "reduced" | "full">("system");
  const [gaze, setGaze] = useState<Gaze | null>(null);
  const [redrawsPerSec, setRedrawsPerSec] = useState<number | null>(null);
  const rigControls = useRef<PixelBuddyControls | null>(null);
  const [stageBg, setStageBg] = useState<"dark" | "light">("dark");

  // Redraw rate of the stage buddy, to keep an eye on idle cost.
  useEffect(() => {
    if (!open || renderer !== "rig") {
      setRedrawsPerSec(null);
      return;
    }
    // A zoom or renderer change remounts the buddy, which restarts its count.
    let source = rigControls.current;
    let last = source?.draws ?? 0;
    const id = window.setInterval(() => {
      const current = rigControls.current;
      const now = current?.draws ?? 0;
      setRedrawsPerSec(current === source ? now - last : null);
      source = current;
      last = now;
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, renderer]);

  useEffect(() => {
    rigControls.current?.setGaze(gaze);
  }, [gaze, activeState, zoom, renderer]);

  const reducedOverride = motionMode === "system" ? undefined : motionMode === "reduced";
  const stageSize = 32 * zoom;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-[20px] bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated)] outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[86dvh] sm:w-[min(780px,calc(100vw-32px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl">
          <div className="sheet-grabber shrink-0 sm:hidden" />

          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-fg)]">
                <FlaskConical className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <Dialog.Title className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Mascot Lab
                </Dialog.Title>
                <Dialog.Description className="text-[12px] text-[var(--text-muted)]">
                  Preview all 8 states on the pixel rig and check idle motion
                </Dialog.Description>
              </div>
            </div>

            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close Mascot Lab"
                className="btn-icon btn-icon-sm shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 overflow-y-auto thin-scroll p-4 sm:p-5">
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
                            playSound("pop");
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
                    {(["tick", "pop", "success", "error"] as const).map((snd) => (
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
                        onClick={() => {
                          setActiveState(st);
                          playSound("tick");
                        }}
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
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
