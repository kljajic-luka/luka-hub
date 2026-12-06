import * as Popover from "@radix-ui/react-popover";
import { ArrowUp, FlaskConical, Sparkles, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { askBtw } from "../api.ts";
import type {
  AgentActivityItem,
  BtwPreset,
  MascotManifestResponse,
  MascotState
} from "../types.ts";
import { playSound, triggerHaptic } from "../utils/feedback.ts";
import { MascotSprite } from "./MascotSprite.tsx";

interface BtwExchange {
  id: string;
  question: string;
  answer: string;
  mode: "instant" | "model";
  preset?: BtwPreset;
  agent?: string | null;
  durationMs?: number;
}

interface MascotBtwPopoverProps {
  trigger: ReactNode;
  state: MascotState;
  narration: string;
  manifest?: MascotManifestResponse | null;
  threadId?: string | null;
  workspaceId?: string;
  agent?: string | null;
  runId?: string | null;
  activity: AgentActivityItem[];
  partialText?: string;
  startedAt?: string;
  onOpenMascotLab?: () => void;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
}

const PRESET_CHIPS: Array<{ preset: BtwPreset; label: string }> = [
  { preset: "doing", label: "What's it doing?" },
  { preset: "stuck", label: "Is it stuck?" },
  { preset: "summary", label: "Summarize so far" }
];

export function MascotBtwPopover({
  trigger,
  state,
  narration,
  manifest,
  threadId,
  workspaceId,
  agent,
  runId,
  activity,
  partialText,
  startedAt,
  onOpenMascotLab,
  side = "bottom",
  align = "start"
}: MascotBtwPopoverProps) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exchanges, setExchanges] = useState<BtwExchange[]>([]);

  async function runBtw(opts: { preset?: BtwPreset; question?: string; label: string; forceModel?: boolean }) {
    if (loading) return;
    setLoading(true);
    setErrorMsg(null);
    playSound("tick");
    triggerHaptic("light");

    try {
      const res = await askBtw({
        threadId,
        runId,
        workspaceId,
        agent,
        preset: opts.preset,
        question: opts.question,
        activity,
        partialText,
        startedAt,
        forceModel: opts.forceModel
      });
      setExchanges((prev) => [
        ...prev.slice(-5),
        {
          id: `btw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          question: opts.label,
          answer: res.answer,
          mode: res.mode,
          preset: res.preset,
          agent: res.agent,
          durationMs: res.durationMs
        }
      ]);
      playSound("pop");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "/btw failed");
      playSound("error");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || loading) return;
    setQuestion("");
    void runBtw({ question: trimmed, label: trimmed });
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          playSound("pop");
          triggerHaptic("light");
        }
      }}
    >
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={12}
          className="anim-pop z-[65] w-[min(360px,calc(100vw-24px))] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5 shadow-[var(--shadow-elevated)] outline-none"
        >
          {/* Header */}
          <div className="flex items-start gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-card)] hairline">
              <MascotSprite state={state} size={32} manifest={manifest} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                  /btw check-in
                </span>
                <Popover.Close asChild>
                  <button
                    type="button"
                    aria-label="Close /btw"
                    className="btn-icon btn-icon-sm !h-6 !w-6"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </Popover.Close>
              </div>
              <p className="truncate text-[11.5px] text-[var(--text-muted)]">{narration}</p>
              <p className="text-[10.5px] text-[var(--text-subtle)]">
                Side-channel · won&apos;t interrupt run
              </p>
            </div>
          </div>

          {/* 1-tap zero-quota chips */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {PRESET_CHIPS.map((chip) => (
              <button
                key={chip.preset}
                type="button"
                disabled={loading}
                onClick={() => void runBtw({ preset: chip.preset, label: chip.label })}
                className="rounded-full bg-[var(--bg-card)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Exchanges */}
          {(exchanges.length > 0 || loading || errorMsg) && (
            <div className="mt-3 max-h-[210px] space-y-2.5 overflow-y-auto thin-scroll rounded-xl bg-[var(--bg-surface)] p-2.5 hairline">
              {exchanges.map((ex) => (
                <div key={ex.id} className="space-y-1 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--text-primary)]">{ex.question}</span>
                    <span className="shrink-0 rounded-full bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-subtle)]">
                      {ex.mode === "instant"
                        ? "Instant · 0 quota"
                        : `${ex.agent ?? "Model"} /btw`}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words leading-relaxed text-[var(--text-secondary)]">
                    {ex.answer}
                  </p>
                  {ex.mode === "instant" && ex.preset && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() =>
                        void runBtw({
                          preset: ex.preset,
                          label: `${ex.question} (deep check)`,
                          forceModel: true
                        })
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-fg)] hover:underline disabled:opacity-50"
                    >
                      <Sparkles className="h-3 w-3" />
                      Ask model deeper
                    </button>
                  )}
                </div>
              ))}

              {loading && (
                <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                  <span className="dot animate-pulse bg-[var(--accent)]" />
                  <span>Checking live run…</span>
                </div>
              )}

              {errorMsg && (
                <p className="text-[11.5px] text-[var(--status-err)]">{errorMsg}</p>
              )}
            </div>
          )}

          {/* Free-text /btw form */}
          <form onSubmit={handleSubmit} className="mt-3 flex items-center gap-1.5">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask /btw about this run…"
              className="field !py-1.5 !text-[16px] sm:!text-[13px]"
            />
            <button
              type="submit"
              disabled={!question.trim() || loading}
              aria-label="Send /btw question"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)] transition-opacity hover:opacity-85 disabled:bg-[var(--bg-active)] disabled:text-[var(--text-subtle)]"
            >
              <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.25} />
            </button>
          </form>

          {/* Footer */}
          {onOpenMascotLab && (
            <div className="mt-2.5 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2">
              <span className="text-[10.5px] text-[var(--text-subtle)]">
                Swap custom sprites anytime
              </span>
              <Popover.Close asChild>
                <button
                  type="button"
                  onClick={onOpenMascotLab}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <FlaskConical className="h-3 w-3" />
                  Mascot Lab
                </button>
              </Popover.Close>
            </div>
          )}

          <Popover.Arrow className="fill-[var(--bg-elevated)]" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
