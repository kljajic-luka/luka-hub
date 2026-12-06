import * as Dialog from "@radix-ui/react-dialog";
import { Check, Copy, Eye, FlaskConical, Hand, RefreshCw, Sparkles, Upload, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import type { Gaze } from "../mascot/rig/motion.ts";
import type { PixelBuddyControls } from "../mascot/rig/renderer.ts";
import type { MascotManifestResponse, MascotState } from "../types.ts";
import { playSound, triggerHaptic } from "../utils/feedback.ts";
import { copyToClipboard } from "../utils/format.ts";
import { MASCOT_PROMPT_PACK, MASCOT_STATES } from "../utils/mascot.ts";
import { MascotSprite } from "./MascotSprite.tsx";

type LabRenderer = "rig" | "strip" | "svg";
const LAB_RENDERERS: { id: LabRenderer; label: string }[] = [
  { id: "rig", label: "Pixel rig" },
  { id: "strip", label: "PNG strip" },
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
  manifest: MascotManifestResponse | null;
  onReloadManifest: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function MascotLabModal({
  open,
  onOpenChange,
  manifest,
  onReloadManifest,
  onToast
}: MascotLabModalProps) {
  const [tab, setTab] = useState<"stage" | "prompts">("stage");
  const [activeState, setActiveState] = useState<MascotState>("idle");
  const [zoom, setZoom] = useState<(typeof LAB_ZOOMS)[number]>(4);
  const [renderer, setRenderer] = useState<LabRenderer>("rig");
  const [motionMode, setMotionMode] = useState<"system" | "reduced" | "full">("system");
  const [gaze, setGaze] = useState<Gaze | null>(null);
  const [redrawsPerSec, setRedrawsPerSec] = useState<number | null>(null);
  const rigControls = useRef<PixelBuddyControls | null>(null);
  const [fps, setFps] = useState(8);
  const [pixelated, setPixelated] = useState(true);
  const [stageBg, setStageBg] = useState<"dark" | "light">("dark");
  const [reloading, setReloading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [localPreviews, setLocalPreviews] = useState<Partial<Record<MascotState, string>>>({});
  const localPreviewsRef = useRef(localPreviews);
  localPreviewsRef.current = localPreviews;
  const [draggingOver, setDraggingOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      for (const url of Object.values(localPreviewsRef.current)) {
        if (url) URL.revokeObjectURL(url);
      }
    };
  }, []);

  function attachLocalPreview(state: MascotState, file: File) {
    if (!file.type.startsWith("image/")) {
      onToast("Drop a PNG/WebP/GIF sprite strip image");
      return;
    }
    setLocalPreviews((prev) => {
      const oldUrl = prev[state];
      if (oldUrl) URL.revokeObjectURL(oldUrl);
      return { ...prev, [state]: URL.createObjectURL(file) };
    });
    setActiveState(state);
    playSound("pop");
    onToast(`Previewing ${file.name} as "${state}"`);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDraggingOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) attachLocalPreview(activeState, file);
  }

  async function handleReload() {
    setReloading(true);
    try {
      await onReloadManifest();
      playSound("success");
      onToast("Reloaded mascot assets from disk");
    } catch {
      playSound("error");
      onToast("Could not reload mascot manifest");
    } finally {
      setReloading(false);
    }
  }

  async function handleCopyPrompt(id: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(id);
      playSound("tick");
      triggerHaptic("light");
      onToast("Prompt copied to clipboard");
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    }
  }

  // Redraw rate of the stage buddy, to keep an eye on idle cost.
  useEffect(() => {
    if (!open || tab !== "stage" || renderer !== "rig") {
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
  }, [open, tab, renderer]);

  useEffect(() => {
    rigControls.current?.setGaze(gaze);
  }, [gaze, activeState, zoom, renderer]);

  const reducedOverride = motionMode === "system" ? undefined : motionMode === "reduced";
  const stageSize = 32 * zoom;
  const activeSpec = manifest?.manifest.states?.[activeState];
  const activeCustom = Boolean(manifest?.states?.[activeState]?.custom);
  const activePreviewUrl = localPreviews[activeState] ?? null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />
        <Dialog.Content className="anim-dialog fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col overflow-hidden rounded-t-[20px] bg-[var(--bg-elevated)] shadow-[var(--shadow-elevated)] outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[86dvh] sm:w-[min(780px,calc(100vw-32px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl">
          <div className="sheet-grabber shrink-0 sm:hidden" />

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
                    Preview all 8 states on the pixel rig, test PNG strips, and grab generation prompts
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
                  Stage &amp; Drop-in
                </button>
                <button
                  type="button"
                  data-active={tab === "prompts"}
                  onClick={() => setTab("prompts")}
                  className="flex-1 whitespace-nowrap sm:flex-none"
                >
                  Prompt Pack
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
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDraggingOver(true);
                    }}
                    onDragLeave={() => setDraggingOver(false)}
                    onDrop={handleDrop}
                    className={`relative flex min-h-[320px] flex-col items-center justify-center overflow-hidden rounded-2xl border transition-colors ${
                      draggingOver
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border-hairline)]"
                    } ${stageBg === "dark" ? "bg-[#0b0b0d] text-[#ededef]" : "bg-[#fbfbfa] text-[#18181b]"}`}
                  >
                    <MascotSprite
                      key={`${renderer}-${zoom}`}
                      state={activeState}
                      size={stageSize}
                      manifest={manifest}
                      previewUrl={activePreviewUrl}
                      fpsOverride={fps}
                      pixelatedOverride={pixelated}
                      renderer={renderer}
                      reducedMotionOverride={reducedOverride}
                      immediate
                      rigControlsRef={rigControls}
                    />
                    <div className="mt-3 flex items-center gap-1.5 text-[11.5px] opacity-80">
                      <span className="font-semibold">{activeSpec?.label ?? activeState}</span>
                      <span>·</span>
                      <span>
                        {activePreviewUrl
                          ? "Local test PNG"
                          : renderer === "rig"
                            ? "Pixel rig · TS renderer, Rive-ready"
                            : renderer === "strip" && activeCustom
                              ? "Custom PNG"
                              : "Built-in SVG"}
                      </span>
                    </div>
                    <span className="mt-1 text-[10.5px] opacity-55">
                      {redrawsPerSec !== null
                        ? `${zoom}× · ${redrawsPerSec} redraw${redrawsPerSec === 1 ? "" : "s"}/s · drop a PNG strip to test`
                        : "Drop a 6-frame PNG strip here to test"}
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

                    <div
                      className={`flex flex-wrap items-center justify-between gap-3 ${renderer === "rig" ? "hidden" : ""}`}
                    >
                      <label className="flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
                        <span>Sprite FPS</span>
                        <input
                          type="range"
                          min={2}
                          max={16}
                          value={fps}
                          onChange={(e) => setFps(Number(e.target.value))}
                          className="accent-[var(--accent)]"
                        />
                        <span className="w-7 font-mono text-[11.5px] text-[var(--text-muted)]">
                          {fps}
                        </span>
                      </label>

                      <button
                        type="button"
                        onClick={() => setPixelated((v) => !v)}
                        className="btn btn-sm"
                      >
                        Rendering: {pixelated ? "Pixelated" : "Smooth"}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/webp,image/gif"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) attachLocalPreview(activeState, file);
                          e.target.value = "";
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="btn btn-sm"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Test PNG for &ldquo;{activeState}&rdquo;
                      </button>
                      {activePreviewUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            URL.revokeObjectURL(activePreviewUrl);
                            setLocalPreviews((prev) => {
                              const next = { ...prev };
                              delete next[activeState];
                              return next;
                            });
                          }}
                          className="btn btn-ghost btn-sm"
                        >
                          Clear local preview
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={reloading}
                        onClick={() => void handleReload()}
                        className="btn btn-primary btn-sm ml-auto"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${reloading ? "animate-spin" : ""}`} />
                        Reload assets from disk
                      </button>
                    </div>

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
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-[12.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      All 8 companion states
                    </h3>
                    <span className="font-mono text-[11px] text-[var(--text-subtle)]">
                      apps/web/public/mascot/&lt;state&gt;.png
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {MASCOT_STATES.map((st) => {
                      const spec = manifest?.manifest.states?.[st];
                      const isCustom = Boolean(manifest?.states?.[st]?.custom);
                      const hasLocal = Boolean(localPreviews[st]);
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
                            manifest={manifest}
                            previewUrl={localPreviews[st] ?? null}
                            fpsOverride={fps}
                            pixelatedOverride={pixelated}
                            renderer={renderer}
                            reducedMotionOverride={reducedOverride}
                          />
                          <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                            {spec?.label ?? st}
                          </div>
                          <div className="font-mono text-[10px] leading-tight text-[var(--text-subtle)]">
                            {hasLocal
                              ? `${st}.png · Local test`
                              : renderer === "rig"
                                ? "Pixel rig"
                                : renderer === "strip" && isCustom
                                  ? `${st}.png · Custom PNG`
                                  : "Built-in SVG"}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                <div className="rounded-xl bg-[var(--bg-surface)] p-3.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)] hairline">
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <Sparkles className="h-4 w-4 text-[var(--accent-fg)]" />
                    Sprite-sheet drop-in spec
                  </div>
                  <p className="mt-1 text-[var(--text-muted)]">
                    Generate <strong>6-frame single horizontal strips</strong> (
                    <code className="rounded bg-[var(--bg-card)] px-1 py-0.5 text-[11px]">
                      384×64
                    </code>{" "}
                    or{" "}
                    <code className="rounded bg-[var(--bg-card)] px-1 py-0.5 text-[11px]">
                      768×128
                    </code>{" "}
                    transparent PNG) with any image/sprite generator, save them to{" "}
                    <code className="rounded bg-[var(--bg-card)] px-1 py-0.5 text-[11px]">
                      apps/web/public/mascot/&lt;state&gt;.png
                    </code>
                    , then hit <strong>Reload assets from disk</strong> on the Stage tab.
                  </p>
                </div>

                {MASCOT_PROMPT_PACK.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl bg-[var(--bg-surface)] p-3.5 hairline"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                            {entry.title}
                          </span>
                          {entry.filename && (
                            <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--accent-fg)]">
                              {entry.filename}
                            </span>
                          )}
                        </div>
                        <p className="text-[11.5px] text-[var(--text-muted)]">{entry.subtitle}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyPrompt(entry.id, entry.prompt)}
                        className="btn btn-sm shrink-0"
                      >
                        {copiedId === entry.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copy prompt
                          </>
                        )}
                      </button>
                    </div>
                    <p className="mt-2 select-all rounded-lg bg-[var(--bg-card)] p-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                      {entry.prompt}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
