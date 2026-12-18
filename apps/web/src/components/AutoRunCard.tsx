import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import { Bot, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Flag, Pause, Play, Search, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { approveQaFindings, fetchAutoRuns, reportFriction, requeueFinding, setAutoRunsPaused } from "../api.ts";
import { usePhoneLayout } from "../hooks/useMediaQuery.ts";
import { useNow } from "../hooks/useNow.ts";
import type { AutoRunGlance, AutoRunGlanceJob, AutoRunGlanceNeed, AutoRunJobPick, AutoRunPickOption, AutoRunState } from "../types.ts";
import { EFFORTS, NOTE_MAX, clockTime, effortWord, elapsed, foundLine, noteProblem, pendingTitle, pickChip, pickFor, pickLine, type PendingAdd } from "../utils/autoRun.ts";
import { AgentIcon } from "./AgentIcon.tsx";
import { ActionError, useActions } from "./AutoRunControls.tsx";
import { SegmentBar } from "./SegmentBar.tsx";
import { SheetGrabber } from "./SheetGrabber.tsx";
import { useNativeSheet } from "../hooks/useNativeSheet.ts";
import { VoiceButton, appendTranscriptText } from "./VoiceButton.tsx";

/**
 * Auto-runs in one small card (ADR 0065, look B): the pill in the header, and under it a
 * popover on the Mac or a bottom sheet on the iPhone. The running job is the whole story,
 * what needs Luka comes next, and what is finished folds into one line per day. Every line
 * is the server's (`state.glance`); this file draws it.
 */

/** A door that opens the card on its input: the flag, or "Queue as Auto Run" on a message. */
export interface AutoRunSeed {
  /** Changes on every request, so the same note can be queued twice. */
  nonce: number;
  note?: string;
  origin?: { threadId: string; messageId: string };
}

interface CardProps {
  glance: AutoRunGlance;
  phone: boolean;
  seed: AutoRunSeed | null;
  route: string;
  view: string;
  onState: (s: AutoRunState) => void;
  /** `write`: Luka has something to say there, so its message box takes the focus. */
  onOpenThread: (threadId: string, write?: boolean) => void;
  /** "Fix": a normal thread with what the run found in its message box. */
  onFix: (runId: string) => Promise<void>;
  onOpenUsage?: () => void;
}

const DOOR = "data-auto-run-door";

/** A half-typed note outlives the card closing; it goes when the job is added. */
let draft = "";

function PillFace({ glance }: { glance: AutoRunGlance }) {
  const { state, label, short } = glance.pill;
  return (
    <>
      {state === "needs-you" ? (
        <span className="glance-am" aria-hidden />
      ) : state === "building" ? (
        <span className="glance-spin" aria-hidden />
      ) : state === "paused" ? (
        <Pause className="h-3.5 w-3.5 text-fg-3" aria-hidden />
      ) : state === "fixed" ? (
        <Check className="h-3.5 w-3.5 text-fg-3" aria-hidden />
      ) : (
        <Bot className="h-3.5 w-3.5 text-fg-3" aria-hidden />
      )}
      {state !== "idle" && <span className="hidden sm:inline">{label}</span>}
      {short && <span className="tabular-nums sm:hidden">{short}</span>}
    </>
  );
}

export function AutoRunGlanceControl({
  state,
  open,
  onOpenChange,
  seed,
  route,
  view,
  onFlag,
  onState,
  onOpenThread,
  onFix,
  onOpenUsage,
  quiet = false
}: {
  state: AutoRunState | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  seed: AutoRunSeed | null;
  route: string;
  view: string;
  /** The flag: opens the card on its input. */
  onFlag: () => void;
  onState: (s: AutoRunState) => void;
  /** `write`: Luka has something to say there, so its message box takes the focus. */
  onOpenThread: (threadId: string, write?: boolean) => void;
  /** "Fix": a normal thread with what the run found in its message box. */
  onFix: (runId: string) => Promise<void>;
  onOpenUsage?: () => void;
  /**
   * Calm UI (ADR 0066): the pill shows only while a job builds, needs Luka or the hub is paused,
   * and the flag lives in the title menu. An empty anchor keeps the pill's place, so the same
   * card still opens from the title menu and the palette.
   */
  quiet?: boolean;
}) {
  const phone = usePhoneLayout();
  const content = useRef<HTMLDivElement>(null);
  // Whatever asked for the card gets the focus back when it closes.
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open]);
  const glance = state?.glance;
  // The iPhone app's one sheet (ADR 0075 F36, session 12). A door that asks for the input needs
  // the room above the keyboard; a look at the jobs is a half-height summary.
  const sheetRoot = useNativeSheet(phone && open && Boolean(glance), () => onOpenChange(false), { id: "auto-runs", detent: seed ? "large" : "medium" });
  if (!glance) return null;
  const hidePill = quiet && (glance.pill.state === "idle" || glance.pill.state === "fixed");

  const pillProps = {
    type: "button" as const,
    className: "glance-pill hit-44",
    "aria-label": glance.pill.state === "idle" ? "Auto-runs" : `Auto-runs: ${glance.pill.label}`,
    title: glance.pill.label
  };
  const card = <AutoRunCard glance={glance} phone={phone} seed={seed} route={route} view={view} onState={onState} onOpenThread={onOpenThread} onFix={onFix} {...(onOpenUsage ? { onOpenUsage } : {})} />;
  const flag = quiet ? null : (
    <span className="titlebar-mid contents">
      <button type="button" className="btn-icon" {...{ [DOOR]: "" }} aria-label="This got in my way" title="This got in my way: add it to Auto-runs" onClick={onFlag}>
        <Flag className="h-[17px] w-[17px]" />
      </button>
    </span>
  );
  // A door asked for the input: it takes the focus. A plain look leaves the keyboard down.
  const focusCard = (e: Event) => {
    e.preventDefault();
    content.current?.querySelector<HTMLElement>(seed ? "textarea" : "[data-glance-body]")?.focus({ preventScroll: true });
  };

  if (phone) {
    return (
      <>
        {!quiet && <button {...pillProps} data-state={open ? "open" : "closed"} aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(true)}>
          <PillFace glance={glance} />
        </button>}
        {flag}
        <Dialog.Root open={open} onOpenChange={onOpenChange} modal={!sheetRoot}>
          <Dialog.Portal container={sheetRoot ?? undefined}>
            {!sheetRoot && <Dialog.Overlay className="anim-overlay fixed inset-0 z-50 bg-[var(--scrim)]" />}
            <Dialog.Content
              ref={content}
              data-glance-sheet={sheetRoot ? "native" : "web"}
              className={sheetRoot ? "native-sheet-content native-sheet-overlay outline-none" : "glance-sheet anim-sheet"}
              aria-describedby={undefined}
              onOpenAutoFocus={focusCard}
              onInteractOutside={sheetRoot ? (e) => e.preventDefault() : undefined}
            >
              <Dialog.Title className="sr-only">Auto-runs</Dialog.Title>
              {sheetRoot ? <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 leading-[1.4]">{card}</div> : <><SheetGrabber />{card}</>}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
  }
  return (
    <>
      <Popover.Root open={open} onOpenChange={onOpenChange}>
        {hidePill ? (
          <Popover.Anchor asChild>
            <span data-glance-anchor aria-hidden className="h-8 w-0 shrink-0" />
          </Popover.Anchor>
        ) : (
          <Popover.Trigger asChild>
            <button {...pillProps}>
              <PillFace glance={glance} />
            </button>
          </Popover.Trigger>
        )}
        <Popover.Portal>
          <Popover.Content
            ref={content}
            side="bottom"
            align="end"
            sideOffset={8}
            collisionPadding={12}
            aria-label="Auto-runs"
            className="glance-card anim-pop"
            onOpenAutoFocus={focusCard}
            onCloseAutoFocus={(e) => {
              if (!hidePill) return;
              // Opened from the title menu, the row that opened it is gone: its button stands in.
              const back = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('[data-craft="title-menu"]');
              opener.current = null;
              if (!back) return;
              e.preventDefault();
              back.focus();
            }}
            // The flag sits outside the card and opens it; its click must not close it first.
            onInteractOutside={(e) => {
              if ((e.target as HTMLElement | null)?.closest?.(`[${DOOR}]`)) e.preventDefault();
            }}
          >
            {card}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {flag}
    </>
  );
}

function Row({ onClick, label, children, two = false, selected = false }: { onClick?: () => void; label?: string; children: ReactNode; two?: boolean; selected?: boolean }) {
  const attrs = { ...(two ? { "data-two": "" } : {}), ...(selected ? { "data-selected": "" } : {}) };
  return onClick ? (
    <button type="button" className="glance-row" onClick={onClick} {...(label ? { "aria-label": label } : {})} {...attrs}>
      {children}
    </button>
  ) : (
    <div className="glance-row" {...attrs}>
      {children}
    </div>
  );
}

function AutoRunCard({ glance, phone, seed, route, view, onState, onOpenThread, onFix, onOpenUsage }: CardProps) {
  const actions = useActions(onState);
  const now = useNow(20_000);
  const icon = phone ? 17 : 14;
  const [note, setNoteState] = useState(seed?.note ?? draft);
  const setNote = useCallback((next: string | ((cur: string) => string)) => {
    setNoteState((cur) => {
      draft = typeof next === "function" ? next(cur) : next;
      return draft;
    });
  }, []);
  const [origin, setOrigin] = useState(seed?.origin);
  const [pick, setPick] = useState<AutoRunJobPick | null>(null);
  const [menu, setMenu] = useState<null | "agents" | AutoRunJobPick["agent"]>(null);
  const [day, setDay] = useState<"today" | "yesterday" | null>(null);
  const [moreNeeds, setMoreNeeds] = useState(false);
  const [pending, setPending] = useState<PendingAdd[]>([]);
  const [hint, setHint] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  // A door opened the card on its input: start from its note, and remember where it came from.
  const seedNonce = seed?.nonce;
  const firstSeed = useRef(seedNonce);
  useEffect(() => {
    if (seedNonce === undefined || seedNonce === firstSeed.current) return;
    firstSeed.current = seedNonce;
    if (seed?.note) setNote(seed.note);
    setOrigin(seed?.origin);
    setMenu(null);
    input.current?.focus({ preventScroll: true });
  }, [seedNonce, seed, setNote]);

  // The input grows with the text.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [note, menu]);

  const send = useCallback(
    (add: PendingAdd) => {
      setPending((list) => [{ ...add, status: "sending" as const }, ...list.filter((p) => p.id !== add.id)]);
      const drop = () => setPending((list) => list.filter((p) => p.id !== add.id));
      const theme = document.documentElement.getAttribute("data-theme") ?? undefined;
      reportFriction({ note: add.note, route, view, width: window.innerWidth, ...(theme ? { theme } : {}), ...(add.origin ?? {}), ...(add.pick ? { pick: add.pick } : {}) })
        .then(async (res) => {
          if (res.joined || !res.created) {
            // The same thing twice joins the job that exists; say so for a moment.
            setPending((list) => list.map((p) => (p.id === add.id ? { ...p, status: "joined" as const, error: res.message ?? "Already on the list" } : p)));
            timers.current.push(window.setTimeout(drop, 2600));
            return;
          }
          // The real row replaces this one in the same paint.
          const fresh = await fetchAutoRuns().catch(() => null);
          if (fresh && fresh.enabled) onState(fresh);
          drop();
        })
        .catch((err: unknown) => {
          setPending((list) => list.map((p) => (p.id === add.id ? { ...p, status: "failed" as const, error: err instanceof Error ? err.message : String(err) } : p)));
        });
    },
    [route, view, onState]
  );

  const handleTranscript = useCallback(
    (text: string) => {
      setHint(null);
      setNote((cur) => appendTranscriptText(cur, text));
      requestAnimationFrame(() => {
        const el = input.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      });
    },
    [setNote]
  );

  const add = () => {
    const problem = noteProblem(note);
    if (problem) {
      setHint(note.trim() ? problem : null);
      return;
    }
    setHint(null);
    send({ id: `add-${Date.now()}-${Math.round(Math.random() * 1e6)}`, note: note.trim(), pick, ...(origin ? { origin } : {}), status: "sending" });
    // The pick is for this one job only.
    setNote("");
    setOrigin(undefined);
    setPick(null);
    setMenu(null);
  };

  const pauseKey = "pause";
  const togglePause = () => actions.run(pauseKey, () => setAutoRunsPaused(!glance.paused));
  const pauseButton = (
    <button
      type="button"
      className="glance-ib hit-44"
      aria-label={glance.paused ? "Resume: waiting jobs start again" : "Pause: the running job finishes, nothing new starts"}
      title={glance.paused ? "Resume" : "Pause"}
      aria-pressed={glance.paused}
      disabled={actions.actions[pauseKey]?.status === "pending"}
      onClick={togglePause}
    >
      {glance.paused ? <Play className="h-3.5 w-3.5" aria-hidden /> : <Pause className="h-3.5 w-3.5" aria-hidden />}
    </button>
  );

  const open = (job: AutoRunGlanceJob) => (job.threadId ? () => onOpenThread(job.threadId as string) : undefined);
  const [first, ...others] = glance.running;
  const needs = moreNeeds ? [...glance.needsYou, ...(glance.otherNeeds ?? [])] : glance.needsYou;
  const actionKeys = [pauseKey, "found", ...needs.map((n) => `need:${n.key}`)];

  const needButton = (n: AutoRunGlanceNeed) => {
    const key = `need:${n.key}`;
    const { action, jobId, runId, threadId } = n;
    const act =
      action === "try-again" && jobId !== undefined
        ? () => actions.run(key, () => requeueFinding(jobId))
        : action === "fix" && runId
          ? () => actions.run(key, () => onFix(runId))
          : (action === "answer" || action === "add-detail") && threadId
            ? () => onOpenThread(threadId, true)
            : open(n);
    if (!act) return null;
    return (
      <button type="button" className="glance-btn hit-44" disabled={actions.actions[key]?.status === "pending"} onClick={act}>
        {n.label}
      </button>
    );
  };

  const body = menu ? (
    <PickMenu options={glance.picks} pick={pick} icon={icon} level={menu} onLevel={setMenu} onPick={setPick} onDone={() => setMenu(null)} />
  ) : (
    <>
      {first ? (
        <div className="glance-hero">
          <div className="glance-who">
            <AgentIcon agentId={first.agent?.engine} size={icon} />
            <span className="min-w-0 flex-1 truncate">{first.agent?.model}</span>
            <span>{elapsed(first.startedAt, now)}</span>
            {pauseButton}
          </div>
          <button type="button" className="glance-open" disabled={!first.threadId} onClick={open(first)} aria-label={`${first.title}. ${first.now}. Open the job`}>
            <div className="glance-big">{first.title}</div>
            <div className="glance-now">{first.now}</div>
            <SegmentBar step={first.step} steps={first.steps} />
          </button>
        </div>
      ) : glance.calm ? (
        <div className="glance-hero glance-calm">
          <div className="min-w-0 flex-1">
            <div className="glance-big">{glance.calm.title}</div>
            <div className="glance-now">{glance.calm.sub}</div>
          </div>
          {glance.calm.button === "resume" ? (
            <button type="button" className="glance-btn hit-44" disabled={actions.actions[pauseKey]?.status === "pending"} onClick={togglePause}>
              Resume
            </button>
          ) : glance.calm.button === "sign-in" && onOpenUsage ? (
            <button type="button" className="glance-btn hit-44" onClick={onOpenUsage}>
              Sign in
            </button>
          ) : (
            pauseButton
          )}
        </div>
      ) : null}
      <div className="glance-div" />

      {others.map((r) => (
        <Row key={r.key} onClick={open(r)}>
          <span className="glance-g">
            <span className="glance-spin" aria-hidden />
          </span>
          <span className="glance-t">{r.title}</span>
          <span className="glance-m">
            <AgentIcon agentId={r.agent?.engine} size={icon} />
            {elapsed(r.startedAt, now)}
          </span>
        </Row>
      ))}

      {(glance.moreRunning ?? 0) > 0 && (
        <Row>
          <span className="glance-g" />
          <span className="glance-t text-fg-3">{glance.moreRunning} more building</span>
        </Row>
      )}

      {pending.map((p) => (
        <div key={p.id} className="glance-row" {...(p.status === "sending" ? {} : { "data-two": "" })} role={p.status === "failed" ? "alert" : "status"}>
          <span className="glance-g">{p.status === "sending" ? <span className="glance-spin" aria-hidden /> : <Clock className="h-3.5 w-3.5" aria-hidden />}</span>
          <div className="min-w-0 flex-1">
            <div className="glance-t">{pendingTitle(p.note)}</div>
            {p.status === "failed" && <div className="glance-sub">Not added: {p.error}</div>}
            {p.status === "joined" && <div className="glance-sub">{p.error}</div>}
          </div>
          {p.status === "failed" && (
            <>
              <button type="button" className="glance-btn hit-44" data-quiet="" onClick={() => send(p)}>
                Retry
              </button>
              <button
                type="button"
                className="glance-ib hit-44"
                aria-label="Take it back into the input"
                title="Take it back into the input"
                onClick={() => {
                  setPending((list) => list.filter((x) => x.id !== p.id));
                  setNote((cur) => cur || p.note);
                  setPick(p.pick);
                  setOrigin(p.origin);
                  input.current?.focus();
                }}
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </>
          )}
        </div>
      ))}

      {glance.waiting.map((w, i) => (
        <Row key={w.key}>
          <span className="glance-g">
            <Clock className="h-3.5 w-3.5" aria-hidden />
          </span>
          <span className="glance-t">{w.title}</span>
          {i === 0 && <span className="glance-m">Next</span>}
        </Row>
      ))}
      {glance.moreWaiting > 0 && (
        <Row>
          <span className="glance-g" />
          <span className="glance-t text-fg-3">{glance.moreWaiting} more waiting</span>
        </Row>
      )}

      {needs.map((n) => (
        <div key={n.key} className="glance-row" data-two="">
          <button type="button" className="glance-main" disabled={!n.threadId} onClick={open(n)}>
            <span className="glance-g">
              <span className="glance-am" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="glance-t block">{n.title}</span>
              <span className="glance-sub block">{n.why}</span>
            </span>
          </button>
          {needButton(n)}
        </div>
      ))}
      {glance.moreNeedYou > 0 && !moreNeeds && (
        <Row onClick={() => setMoreNeeds(true)}>
          <span className="glance-g">
            <span className="glance-am" aria-hidden />
          </span>
          <span className="glance-t">{glance.moreNeedYou} more need you</span>
          <span className="glance-m">
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </span>
        </Row>
      )}

      {glance.found > 0 && (
        <Row>
          <span className="glance-g">
            <Search className="h-3.5 w-3.5" aria-hidden />
          </span>
          <span className="glance-t text-fg-2">{foundLine(glance.found)}</span>
          <button
            type="button"
            className="glance-btn hit-44"
            data-quiet=""
            title="Fix what the hub found by itself"
            disabled={actions.actions.found?.status === "pending"}
            onClick={() => actions.run("found", () => approveQaFindings())}
          >
            Fix
          </button>
        </Row>
      )}

      {glance.days.map((d) => (
        <div key={d.day}>
          <Row onClick={() => setDay(day === d.day ? null : d.day)} label={`${d.label}. ${day === d.day ? "Fold" : "Unfold"}`}>
            <span className="glance-g">
              <Check className="h-3.5 w-3.5" aria-hidden />
            </span>
            <span className="glance-t">{d.label}</span>
            <span className="glance-m">{day === d.day ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden />}</span>
          </Row>
          {day === d.day &&
            d.jobs.map((j) => (
              <Row key={j.key} onClick={open(j)}>
                <span className="glance-g" />
                <span className="glance-t">{j.title}</span>
                <span className="glance-m">
                  {j.word ? <span>{j.word}</span> : <AgentIcon agentId={j.agent?.engine} size={icon} />}
                  {clockTime(j.at)}
                </span>
              </Row>
            ))}
        </div>
      ))}
      <ActionError actions={actions} keys={actionKeys} />
    </>
  );

  return (
    <div data-glance-body tabIndex={-1} className="outline-none">
      {body}
      <form
        className="glance-add"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <textarea
          ref={input}
          rows={1}
          value={note}
          maxLength={NOTE_MAX}
          enterKeyHint="send"
          placeholder="What should be fixed?"
          aria-label="What should be fixed?"
          aria-describedby={hint ? "glance-add-hint" : undefined}
          onChange={(e) => {
            setNote(e.target.value);
            if (hint) setHint(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add();
            } else if (e.key === "Escape" && menu) {
              e.stopPropagation();
              setMenu(null);
            }
          }}
        />
        <div className="glance-add-actions">
          <button type="button" className="glance-chip hit-44" aria-haspopup="menu" aria-expanded={menu !== null} aria-label={`Agent for this job: ${pickChip(pick, glance.picks)}`} onClick={() => setMenu(menu ? null : "agents")}>
            {pickChip(pick, glance.picks)}
            <ChevronDown className="h-3 w-3" aria-hidden />
          </button>
          <VoiceButton plain onTranscript={handleTranscript} onError={setHint} />
        </div>
      </form>
      {hint && (
        <p id="glance-add-hint" role="alert" className="px-3 pb-1 pt-1.5 text-meta text-fg-3">
          {hint}
        </p>
      )}
    </div>
  );
}

/** The pick behind "Auto", for this one job: the agent, then its model and thinking. */
function PickMenu({
  options,
  pick,
  icon,
  level,
  onLevel,
  onPick,
  onDone
}: {
  options: AutoRunPickOption[];
  pick: AutoRunJobPick | null;
  icon: number;
  level: "agents" | AutoRunJobPick["agent"];
  onLevel: (level: "agents" | AutoRunJobPick["agent"]) => void;
  onPick: (pick: AutoRunJobPick | null) => void;
  onDone: () => void;
}) {
  const option = level === "agents" ? undefined : options.find((o) => o.agent === level);
  if (option) {
    const cur = pickFor(option, pick);
    return (
      <div role="menu" aria-label={`${option.name}: model and thinking`} className="p-1">
        <Row onClick={() => onLevel("agents")} label="Back to the agents">
          <span className="glance-g">
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
          </span>
          <span className="glance-t font-medium">{option.name}</span>
        </Row>
        {option.models.length > 1 && (
          <>
            <div className="glance-label">Model</div>
            {option.models.map((m) => (
              <button key={m.id} type="button" role="menuitemradio" aria-checked={cur.model === m.id} className="glance-row" onClick={() => onPick({ ...cur, model: m.id })}>
                <span className="glance-g">{cur.model === m.id && <Check className="h-3.5 w-3.5" aria-hidden />}</span>
                <span className="glance-t">{m.label}</span>
              </button>
            ))}
          </>
        )}
        <div className="glance-label">Thinking</div>
        {EFFORTS.map((e) => (
          <button key={e} type="button" role="menuitemradio" aria-checked={cur.effort === e} className="glance-row" onClick={() => onPick({ ...cur, effort: e })}>
            <span className="glance-g">{cur.effort === e && <Check className="h-3.5 w-3.5" aria-hidden />}</span>
            <span className="glance-t">{effortWord(e)}</span>
          </button>
        ))}
      </div>
    );
  }
  return (
    <div role="menu" aria-label="Agent for this job" className="p-1">
      <button
        type="button"
        role="menuitemradio"
        aria-checked={pick === null}
        className="glance-row"
        {...(pick === null ? { "data-selected": "" } : {})}
        onClick={() => {
          onPick(null);
          onDone();
        }}
      >
        <span className="glance-g">{pick === null && <Check className="h-3.5 w-3.5" aria-hidden />}</span>
        <span className="glance-t">Auto</span>
        <span className="glance-m">Best free agent</span>
      </button>
      <div className="glance-div" />
      {options.map((o) => (
        <div key={o.agent} className="glance-row" {...(pick?.agent === o.agent ? { "data-selected": "" } : {})}>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={pick?.agent === o.agent}
            className="glance-main self-stretch"
            onClick={() => {
              onPick(pickFor(o, pick));
              onDone();
            }}
          >
            <span className="glance-g">
              <AgentIcon agentId={o.agent} size={icon} />
            </span>
            <span className="glance-t">{o.name}</span>
            <span className="glance-m">{pickLine(o, pick)}</span>
          </button>
          <button type="button" className="glance-ib hit-44" data-flat="" aria-label={`${o.name}: choose the model and thinking`} title="Model and thinking" onClick={() => onLevel(o.agent)}>
            <ChevronRight className="h-3 w-3" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
