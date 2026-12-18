import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import {
  Activity,
  ArrowUp,
  Bot,
  Check,
  CircleAlert,
  Copy,
  Eraser,
  FileText,
  FlaskConical,
  Gauge,
  Globe,
  ListChecks,
  ListTree,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  SquareTerminal,
  Wrench,
  X,
  type LucideIcon
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CopyFieldButton } from "./CopyFieldButton.tsx";
import type {
  AgentActivityItem,
  BtwCard,
  BtwPreset,
  BtwStep,
  BtwStepKind,
  BtwVerdict,
  FileChangeSummary,
  MascotState,
  PlanTodoItem,
  RunNarrationEntry
} from "../types.ts";
import {
  btwHistoryKey,
  cancelBtwAsk,
  clearBtwHistory,
  runBtwAsk,
  useBtwHistory,
  type BtwAsk,
  type BtwExchange
} from "../utils/btwHistory.ts";
import { copyToClipboard, formatModelBadge, getAgentVisual } from "../utils/format.ts";
import { AgentIcon } from "./AgentIcon.tsx";
import { LiveFileChips } from "./LiveFileChips.tsx";
import { Markdown } from "./Markdown.tsx";
import { MascotSprite } from "./MascotSprite.tsx";
import { PhaseTrack } from "./PhaseTrack.tsx";
import { PlanChecklist } from "./PlanChecklist.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";
import { useNativeSheet } from "../hooks/useNativeSheet.ts";

export interface SoFarLine {
  status: "done" | "now" | "next";
  text: string;
}

interface WhatsHappeningCardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactNode;
  returnFocusTo?: () => HTMLElement | null;
  state: MascotState;
  narration: string;
  streaming: boolean;
  threadId?: string | null;
  workspaceId?: string;
  agent?: string | null;
  model?: string;
  effort?: string;
  runId?: string | null;
  activity: AgentActivityItem[];
  narrations?: RunNarrationEntry[];
  changedFiles?: FileChangeSummary[];
  todos?: PlanTodoItem[];
  gitFiles?: FileChangeSummary[];
  partialText?: string;
  startedAt?: string;
  phaseTrackSlot?: ReactNode;
  onOpenFileDiff?: (filePath: string | null) => void;
  onOpenMascotLab?: () => void;
  /** Popover alignment against the trigger (desktop). */
  align?: "start" | "center" | "end";
}

type AnswerAgent = "claude" | "antigravity";

const ANSWER_AGENTS: Array<{ id: AnswerAgent; name: string }> = [
  { id: "claude", name: "Claude" },
  { id: "antigravity", name: "Antigravity" }
];

const PRESET_CHIPS: Array<{ preset: BtwPreset; label: string; icon: LucideIcon }> = [
  { preset: "doing", label: "What's it doing?", icon: Activity },
  { preset: "stuck", label: "Is it stuck?", icon: Gauge },
  { preset: "summary", label: "Summarize so far", icon: ListTree }
];

const STEP_ICONS: Record<BtwStepKind, LucideIcon> = {
  command: SquareTerminal,
  read: FileText,
  edit: Pencil,
  search: Search,
  web: Globe,
  plan: ListChecks,
  agent: Bot,
  other: Wrench
};

const VERDICT_DOT: Record<BtwVerdict, string> = {
  active: "bg-success",
  slow: "bg-attention",
  idle: "bg-fg-3",
  error: "bg-danger"
};

const AGENT_PREF_KEY = "luka-hub.btw.answer-agent";

function agentName(id: string | null | undefined): string {
  return ANSWER_AGENTS.find((a) => a.id === id)?.name ?? (id ? getAgentVisual(id).shortName : "the agent");
}

function readAgentPref(): AnswerAgent | null {
  try {
    const v = localStorage.getItem(AGENT_PREF_KEY);
    return v === "claude" || v === "antigravity" ? v : null;
  } catch {
    return null;
  }
}

function writeAgentPref(v: AnswerAgent): void {
  try {
    localStorage.setItem(AGENT_PREF_KEY, v);
  } catch {
    // Private mode: preference is not persisted.
  }
}

function prefersFinePointer(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches === true;
}

function useIsMobileSheet(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 639px)").matches
      : false
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return narrow;
}

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function HeaderElapsedLeaf({ startedAt, streaming }: { startedAt?: string; streaming: boolean }) {
  const [elapsed, setElapsed] = useState(() => {
    const ms = startedAt ? Date.parse(startedAt) : Number.NaN;
    return Number.isFinite(ms) ? Math.max(0, Math.floor((Date.now() - ms) / 1000)) : 0;
  });

  useEffect(() => {
    if (!startedAt) {
      setElapsed(0);
      return;
    }
    const base = Date.parse(startedAt);
    if (!Number.isFinite(base)) return;
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    if (!streaming) return;
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [startedAt, streaming]);

  if (!startedAt || elapsed <= 0) return null;
  return (
    <span className="inline-block w-[52px] shrink-0 text-right font-mono text-caption tabular-nums text-fg-3">
      {formatElapsed(elapsed)}
    </span>
  );
}

/** Builds 3-5 plain "So far" lines combining Flash narrations and activity milestones. */
export function buildSoFarLines(opts: {
  streaming: boolean;
  narration: string;
  narrations?: RunNarrationEntry[];
  activity: AgentActivityItem[];
}): SoFarLine[] {
  const lines: SoFarLine[] = [];
  const serverNotes = (opts.narrations ?? []).slice(-4);
  const tools = opts.activity.filter((a) => a.kind === "tool");

  if (serverNotes.length > 0) {
    serverNotes.forEach((entry, idx) => {
      const isLast = idx === serverNotes.length - 1;
      lines.push({
        status: opts.streaming && isLast ? "now" : "done",
        text: entry.text
      });
    });
  } else {
    const hasRead = tools.some((t) => /read|grep|glob|search|view/i.test(t.title));
    const hasEdit = tools.some((t) => /edit|write|create|patch|replace/i.test(t.title));
    const hasCheck = tools.some((t) => /test|vitest|build|lint|tsc/i.test(`${t.title} ${t.detail ?? ""}`));

    if (hasRead) {
      lines.push({
        status: !hasEdit && !hasCheck && opts.streaming ? "now" : "done",
        text: hasEdit || hasCheck || !opts.streaming ? "Read the relevant project files." : "Reading the relevant project files."
      });
    }
    if (hasEdit) {
      lines.push({
        status: !hasCheck && opts.streaming ? "now" : "done",
        text: hasCheck || !opts.streaming ? "Updated the code." : "Updating the code."
      });
    }
    if (hasCheck) {
      lines.push({
        status: opts.streaming ? "now" : "done",
        text: opts.streaming ? "Checking the changes with tests and build." : "Checked the changes."
      });
    }
  }

  if (opts.narration && !lines.some((l) => l.text === opts.narration)) {
    if (lines.length > 0 && lines[lines.length - 1]!.status === "now") {
      lines[lines.length - 1] = { ...lines[lines.length - 1]!, status: "done" };
    }
    lines.push({ status: opts.streaming ? "now" : "done", text: opts.narration });
  }

  if (opts.streaming) {
    const hasEdit = tools.some((t) => /edit|write|create|patch|replace/i.test(t.title));
    const hasCheck = tools.some((t) => /test|vitest|build|lint|tsc/i.test(`${t.title} ${t.detail ?? ""}`));
    if (!hasCheck) {
      lines.push({
        status: "next",
        text: hasEdit ? "Next: check changes and wrap up." : "Next: make edits and check them."
      });
    }
  }

  return lines.slice(-5);
}

function deriveTouchedFiles(
  changedFiles: FileChangeSummary[] | undefined,
  activity: AgentActivityItem[]
): Array<{ path: string; additions: number; deletions: number }> {
  if (changedFiles && changedFiles.length > 0) {
    return changedFiles.slice(0, 6).map((f) => ({
      path: f.path,
      additions: f.additions,
      deletions: f.deletions
    }));
  }
  const seen = new Set<string>();
  const out: Array<{ path: string; additions: number; deletions: number }> = [];
  for (const item of activity) {
    if (item.kind !== "tool" || !item.detail) continue;
    if (!/edit|write|create|patch|replace/i.test(item.title)) continue;
    if (seen.has(item.detail)) continue;
    seen.add(item.detail);
    out.push({ path: item.detail, additions: 0, deletions: 0 });
  }
  return out.slice(0, 6);
}

/** Renders `code` spans in a one-line string. */
function InlineCode({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g).filter(Boolean);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("`") && part.endsWith("`") && part.length > 2 ? (
          <code
            key={i}
            className="rounded-xs bg-surface-raised px-1 py-px font-mono text-[0.88em] text-fg"
          >
            {part.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

function StepRow({ step }: { step: BtwStep }) {
  const Icon = STEP_ICONS[step.kind] ?? Wrench;
  const running = step.state === "running";
  const failed = step.state === "error";
  return (
    <li className="flex min-w-0 items-center gap-2 text-meta leading-5">
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-sm ${
          running
            ? "bg-accent-tint text-accent-fg"
            : failed
              ? "bg-diff-del-bg text-danger-fg"
              : "bg-surface-raised text-fg-3"
        }`}
      >
        <Icon className="h-3 w-3" strokeWidth={2.1} />
      </span>
      <span className={`shrink-0 ${running ? "text-fg" : "text-fg-3"}`}>
        {step.verb}
      </span>
      {step.target && (
        <code
          title={step.target}
          className="min-w-0 truncate font-mono text-caption text-fg-2"
        >
          {step.target}
        </code>
      )}
      {step.repeat && step.repeat > 1 ? (
        <span className="shrink-0 rounded-full bg-surface-raised px-1.5 font-mono text-caption text-fg-3">
          x{step.repeat}
        </span>
      ) : null}
      {running && <span className="dot ml-auto shrink-0 animate-pulse bg-accent" aria-label="in progress" />}
      {failed && <span className="ml-auto shrink-0 text-caption font-medium text-danger-fg">failed</span>}
    </li>
  );
}

function CardView({ card, compact }: { card: BtwCard; compact?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="flex items-start gap-2">
        <span className={`mt-[6px] h-2 w-2 shrink-0 rounded-full ${VERDICT_DOT[card.verdict]}`} />
        <p className="min-w-0 break-words text-ui font-semibold leading-snug text-fg">
          <InlineCode text={card.headline} />
        </p>
      </div>
      {card.facts.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1 pl-4">
          {card.facts.map((f) => (
            <span
              key={f}
              className="rounded-full bg-surface-raised px-1.5 py-0.5 text-caption tabular-nums text-fg-3"
            >
              {f}
            </span>
          ))}
        </div>
      )}
      {card.body && (
        <Markdown size="sm" className="mt-1.5 pl-4 !text-meta text-fg-2">
          {card.body}
        </Markdown>
      )}
      {!compact && card.steps.length > 0 && (
        <ol className="mt-2 space-y-1 pl-4" aria-label="Recent steps">
          {card.steps.map((s, i) => (
            <StepRow key={`${i}-${s.verb}-${s.target ?? ""}`} step={s} />
          ))}
        </ol>
      )}
    </div>
  );
}

function ElapsedSeconds({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="tabular-nums">{Math.max(0, Math.floor((now - since) / 1000))}s</span>;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyToClipboard(text)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }
      }}
      aria-label={copied ? "Copied" : "Copy answer"}
      title={copied ? "Copied" : "Copy answer"}
      className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-success-fg" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

function LinkButton({
  onClick,
  icon: Icon,
  children
}: {
  onClick: () => void;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-caption font-medium text-accent-fg transition-colors hover:bg-accent-tint"
    >
      {Icon && <Icon className="h-3 w-3" />}
      {children}
    </button>
  );
}

function ExchangeView({
  ex,
  answerAgent,
  onAsk
}: {
  ex: BtwExchange;
  answerAgent: AnswerAgent;
  onAsk: (ask: BtwAsk) => void;
}) {
  const res = ex.response;
  const askedAgent = (ex.ask.answerAgent as AnswerAgent | undefined) ?? answerAgent;
  const otherAgent: AnswerAgent = askedAgent === "claude" ? "antigravity" : "claude";

  let answer: ReactNode;
  if (ex.status === "pending") {
    answer = (
      <div className="flex items-center gap-2 text-meta text-fg-3">
        {ex.kind === "model" ? (
          <AgentIcon agentId={askedAgent} size={16} className="animate-pulse" />
        ) : (
          <span className="dot animate-pulse bg-accent" />
        )}
        <span className="min-w-0 flex-1 truncate">
          {ex.kind === "model" ? `Asking ${agentName(askedAgent)}...` : "Reading the live run..."}
        </span>
        {ex.kind === "model" && (
          <>
            <span className="font-mono text-caption text-fg-3">
              <ElapsedSeconds since={ex.startedAt} />
            </span>
            <button
              type="button"
              onClick={() => cancelBtwAsk(ex.id)}
              className="rounded-sm px-1.5 py-0.5 text-caption font-medium text-fg-3 transition-colors hover:bg-surface-hover hover:text-fg"
            >
              Cancel
            </button>
          </>
        )}
      </div>
    );
  } else if (ex.failure || res?.error) {
    const cancelled = ex.failure === "Cancelled.";
    answer = (
      <div className="space-y-2">
        <div
          className={`flex items-start gap-2 rounded-md px-2.5 py-2 text-meta leading-snug ${
            cancelled
              ? "bg-surface-raised text-fg-3"
              : "bg-diff-del-bg text-fg"
          }`}
        >
          {!cancelled && <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-danger-fg" />}
          <span className="min-w-0 break-words" title={res?.errorDetail}>
            {ex.failure ?? res?.error}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <LinkButton icon={RotateCcw} onClick={() => onAsk(ex.ask)}>
            Retry
          </LinkButton>
          {ex.kind === "model" && (
            <LinkButton onClick={() => onAsk({ ...ex.ask, answerAgent: otherAgent })}>
              <AgentIcon agentId={otherAgent} size={12} />
              Ask {agentName(otherAgent)} instead
            </LinkButton>
          )}
        </div>
        {res?.card && !cancelled && (
          <div className="rounded-md border border-dashed border-hairline p-2">
            <p className="mb-1.5 text-caption font-medium uppercase tracking-wide text-fg-3">
              Meanwhile, from the live run
            </p>
            <CardView card={res.card} compact />
          </div>
        )}
      </div>
    );
  } else if (res?.mode === "instant" && res.card) {
    answer = (
      <div className="space-y-2">
        <CardView card={res.card} />
        <div className="flex items-center justify-between gap-2 pl-3">
          {ex.ask.preset ? (
            <LinkButton
              icon={Sparkles}
              onClick={() =>
                onAsk({
                  label: `${ex.ask.label} (in depth)`,
                  preset: ex.ask.preset,
                  forceModel: true,
                  answerAgent
                })
              }
            >
              Ask {agentName(answerAgent)} for more
            </LinkButton>
          ) : (
            <span />
          )}
          <CopyButton text={res.answer} />
        </div>
      </div>
    );
  } else if (res) {
    const meta = [res.modelLabel, res.durationMs ? `${(res.durationMs / 1000).toFixed(1)}s` : ""]
      .filter(Boolean)
      .join(" · ");
    answer = (
      <div className="space-y-2">
        {res.requestedAgent && res.agent !== res.requestedAgent && (
          <p className="text-caption text-fg-3">
            {agentName(res.requestedAgent)} isn&apos;t available, so {agentName(res.agent)} answered.
          </p>
        )}
        <Markdown size="sm" className="!text-ui">
          {res.answer}
        </Markdown>
        {res.warning && <p className="text-caption text-attention">{res.warning}</p>}
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-caption text-fg-3">
            <AgentIcon agentId={res.agent} size={13} />
            <span className="truncate">
              {res.agentName ?? agentName(res.agent)}
              {meta ? ` · ${meta}` : ""}
            </span>
          </span>
          <CopyButton text={res.answer} />
        </div>
      </div>
    );
  }

  return (
    <li className="space-y-2">
      <div className="flex justify-end">
        <p className="max-w-[85%] break-words rounded-xl rounded-br-sm bg-surface-raised px-2.5 py-1.5 text-meta leading-snug text-fg">
          {ex.ask.label}
        </p>
      </div>
      <div className="rounded-lg bg-surface-raised p-2.5 hairline">
        <div className="mb-1.5 flex items-center gap-1.5 text-caption font-medium uppercase tracking-wide text-fg-3">
          {ex.kind === "instant" ? (
            <>
              <span>Instant</span>
              <span aria-hidden>·</span>
              <span>from the live run, no quota</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3 w-3" />
              <span>Side question</span>
            </>
          )}
        </div>
        {answer}
      </div>
    </li>
  );
}

function WhatsHappeningBody({
  open,
  state,
  narration,
  streaming,
  threadId,
  workspaceId,
  agent,
  model,
  effort,
  runId,
  activity,
  narrations,
  changedFiles,
  todos,
  gitFiles,
  partialText,
  startedAt,
  phaseTrackSlot,
  onOpenFileDiff,
  onOpenMascotLab,
  onClose
}: Omit<WhatsHappeningCardProps, "trigger" | "returnFocusTo" | "onOpenChange" | "align"> & {
  onClose: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [agentPick, setAgentPick] = useState<AnswerAgent | null>(readAgentPref);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const key = btwHistoryKey(threadId, runId);
  const history = useBtwHistory(key);

  const runAgent: AnswerAgent | null = agent === "claude" || agent === "antigravity" ? agent : null;
  const answerAgent: AnswerAgent = agentPick ?? runAgent ?? "claude";
  const modelBadge = formatModelBadge(model, effort);

  const soFar = useMemo(
    () => buildSoFarLines({ streaming, narration, narrations, activity }),
    [streaming, narration, narrations, activity]
  );
  const touchedFiles = useMemo(
    () => deriveTouchedFiles(changedFiles, activity),
    [changedFiles, activity]
  );

  useEffect(() => {
    if (!open || !prefersFinePointer()) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const last = history[history.length - 1];
  const scrollSignal = `${history.length}:${last?.id ?? ""}:${last?.status ?? ""}`;
  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }));
  }, [scrollSignal, open]);

  function ask(next: BtwAsk) {
    void runBtwAsk(key, next, {
      threadId,
      runId,
      workspaceId,
      agent,
      activity,
      partialText,
      startedAt
    });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed) return;
    setQuestion("");
    ask({ label: trimmed, question: trimmed, answerAgent });
  }

  function pickAgent(id: AnswerAgent) {
    setAgentPick(id);
    writeAgentPref(id);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header */}
      <div className="flex shrink-0 items-start gap-2.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-raised hairline">
          <MascotSprite state={state} size={32} mode="still" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 whitespace-nowrap text-ui font-semibold text-fg">
                What&apos;s happening
              </span>
              {runAgent && (
                <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-caption font-medium text-fg-3">
                  <AgentIcon agentId={runAgent} size={13} />
                  <span>{agentName(runAgent)}</span>
                </span>
              )}
              {modelBadge && (
                <span className="hidden min-w-0 truncate whitespace-nowrap rounded-full bg-surface-raised px-1.5 py-0.5 text-caption font-medium text-fg-3 sm:inline-block">
                  {modelBadge}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <HeaderElapsedLeaf startedAt={startedAt} streaming={streaming} />
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearBtwHistory(key)}
                  aria-label="Clear /btw answers"
                  title="Clear answers"
                  className="btn-icon btn-icon-sm !h-7 !w-7"
                >
                  <Eraser className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close What's happening"
                className="btn-icon btn-icon-sm !h-7 !w-7"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <p className="mt-0.5 line-clamp-2 text-meta leading-snug text-fg-2">
            {narration}
          </p>
        </div>
      </div>

      {/* Scrollable body: Phase track + Plan checklist + So far + Files touched + /btw history */}
      <div ref={scrollRef} className="thin-scroll mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-0.5">
        {phaseTrackSlot ?? (
          <PhaseTrack
            activity={activity}
            streaming={streaming}
            hasError={state === "dizzy"}
            isDone={!streaming}
            compact
          />
        )}

        {todos && todos.length > 0 && <PlanChecklist todos={todos} defaultOpen />}

        {soFar.length > 0 && (
          <section aria-label="Story so far" className="rounded-lg bg-surface-raised p-2.5 hairline">
            <div className="mb-1.5 text-caption font-medium uppercase tracking-wide text-fg-3">
              So far
            </div>
            <ul className="space-y-1.5">
              {soFar.map((line, i) => (
                <li key={`${i}-${line.text}`} className="flex items-start gap-2 text-meta leading-snug">
                  <span
                    className={`mt-[2px] w-3.5 shrink-0 text-center text-caption font-semibold ${
                      line.status === "done"
                        ? "text-success-fg"
                        : line.status === "now"
                          ? "text-accent-fg"
                          : "text-fg-3"
                    }`}
                    aria-hidden
                  >
                    {line.status === "done" ? "✓" : line.status === "now" ? "●" : "○"}
                  </span>
                  <span
                    className={
                      line.status === "next" ? "text-fg-3" : "text-fg"
                    }
                  >
                    {line.text}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {touchedFiles.length > 0 && onOpenFileDiff && (
          <section aria-label="Files touched">
            <div className="mb-1.5 text-caption font-medium uppercase tracking-wide text-fg-3">
              Files touched
            </div>
            <LiveFileChips
              activity={activity}
              gitFiles={gitFiles ?? changedFiles}
              maxChips={5}
              onOpenFileDiff={(filePath) => {
                onOpenFileDiff(filePath);
                onClose();
              }}
            />
          </section>
        )}

        {/* /btw instant chips */}
        <div className="flex flex-wrap gap-1.5">
          {PRESET_CHIPS.map(({ preset, label, icon: Icon }) => (
            <button
              key={preset}
              type="button"
              onClick={() => ask({ label, preset })}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-surface-raised px-2.5 py-1 text-caption font-medium text-fg-2 press hover:bg-surface-hover hover:text-fg"
            >
              <Icon className="h-3 w-3 text-fg-3" />
              {label}
            </button>
          ))}
        </div>

        {/* /btw conversation */}
        {history.length > 0 && (
          <ol aria-live="polite" className="space-y-3">
            {history.map((ex) => (
              <ExchangeView key={ex.id} ex={ex} answerAgent={answerAgent} onAsk={ask} />
            ))}
          </ol>
        )}
      </div>

      {/* Free-text side question */}
      <form onSubmit={handleSubmit} className="mt-3 shrink-0">
        <div className="flex items-center gap-1.5 rounded-lg bg-surface-raised p-1 pl-2.5 transition-colors focus-within:bg-surface-raised focus-within:ring-1 focus-within:ring-accent-fg">
          <input
            ref={inputRef}
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={`Ask ${agentName(answerAgent)} about this run...`}
            aria-label="Ask a /btw question"
            enterKeyHint="send"
            className="min-w-0 flex-1 bg-transparent py-1 text-input text-fg outline-none placeholder:text-fg-3 sm:text-ui"
          />
          <CopyFieldButton value={question} label="/btw question" compact />
          <div
            role="radiogroup"
            aria-label="Which agent answers"
            className="flex shrink-0 items-center rounded-md bg-surface-canvas p-0.5"
          >
            {ANSWER_AGENTS.map((a) => {
              const selected = a.id === answerAgent;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`Answer with ${a.name}`}
                  title={`Answer with ${a.name}`}
                  onClick={() => pickAgent(a.id)}
                  className={`flex h-7 w-7 items-center justify-center rounded-sm transition-[background-color,opacity] ${
                    selected ? "bg-surface-selected opacity-100" : "opacity-45 hover:opacity-80"
                  }`}
                >
                  <AgentIcon agentId={a.id} size={15} />
                </button>
              );
            })}
          </div>
          <button
            type="submit"
            disabled={!question.trim()}
            aria-label="Send /btw question"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-fg text-surface-canvas transition-opacity hover:opacity-85 disabled:bg-surface-selected disabled:text-fg-3"
          >
            <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.25} />
          </button>
        </div>
      </form>

      {/* Footer */}
      {onOpenMascotLab && (
        <div className="mt-2.5 flex shrink-0 items-center justify-between border-t border-hairline pt-2">
          <span className="text-caption text-fg-3">Side questions never interrupt the run</span>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenMascotLab();
            }}
            className="inline-flex items-center gap-1 text-caption font-medium text-fg-3 hover:text-fg"
          >
            <FlaskConical className="h-3 w-3" />
            Mascot Lab
          </button>
        </div>
      )}
    </div>
  );
}

export function WhatsHappeningCard(props: WhatsHappeningCardProps) {
  const isMobile = useIsMobileSheet();
  const { open, onOpenChange, trigger, returnFocusTo } = props;
  // The iPhone app shows it in its one sheet, at half height (ADR 0075 F36, session 12): the
  // system's own detents, dimming and swipe, and no page dialog for that sheet to step aside for.
  const sheetRoot = useNativeSheet(open, () => onOpenChange(false), { id: "happening", detent: "medium" });

  if (isMobile || sheetRoot) {
    return (
      <>
        {trigger}
        <Dialog.Root open={open} onOpenChange={onOpenChange} modal={!sheetRoot}>
          <Dialog.Portal container={sheetRoot ?? undefined}>
            {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />}
            <Dialog.Content
              aria-describedby={undefined}
              data-happening-sheet={sheetRoot ? "native" : "web"}
              onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
              onCloseAutoFocus={(e) => {
                const target = returnFocusTo?.();
                if (target) {
                  e.preventDefault();
                  target.focus();
                }
              }}
              className={sheetRoot
                ? "native-sheet-content native-sheet-overlay px-4 outline-none"
                : "anim-sheet safe-pb fixed inset-x-0 bottom-0 z-50 flex max-h-[82dvh] flex-col rounded-t-2xl bg-surface-overlay px-4 pb-4 pt-1 shadow-[var(--shadow-elevated)] outline-none"}
            >
              {!sheetRoot && <SheetGrabber className="mb-1 shrink-0" />}
              <Dialog.Title className="sr-only">What&apos;s happening</Dialog.Title>
              <WhatsHappeningBody {...props} onClose={() => onOpenChange(false)} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align={props.align ?? "end"}
          sideOffset={10}
          collisionPadding={12}
          onCloseAutoFocus={(e) => {
            const target = returnFocusTo?.();
            if (target) {
              e.preventDefault();
              target.focus();
            }
          }}
          className="anim-pop z-[65] flex max-h-[min(640px,var(--radix-popover-content-available-height))] w-[min(420px,calc(100vw-24px))] flex-col rounded-xl border border-hairline-strong bg-surface-overlay p-3.5 shadow-[var(--shadow-elevated)] outline-none"
        >
          <WhatsHappeningBody {...props} onClose={() => onOpenChange(false)} />
          <Popover.Arrow className="fill-surface-overlay" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
