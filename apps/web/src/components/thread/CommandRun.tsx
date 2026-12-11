import { Check, Copy, MessageSquarePlus, Play, RotateCw, Square, Wrench, X } from "lucide-react";
import { createContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CommandIssue, CommandRunRecord } from "../../types.ts";
import { hideBlock, runBlock, stopBlock, useBlockRun, type BlockRun } from "../../utils/commandRuns.ts";
import { copyToClipboard } from "../../utils/format.ts";
import { ansiSpans, durationText, outputMessage, plainOutput } from "../../utils/runCommand.ts";

/** Set around a thread's finished replies: only there can a code block run (ADR 0054). */
export interface RunCommandScope {
  threadId: string;
  /** Puts the output in the message box; Luka sends it. */
  onUseOutput: (text: string) => void;
}
export const RunCommandContext = createContext<RunCommandScope | null>(null);

type Review = { issue: CommandIssue; draft: string };

export interface CommandRunState {
  block: BlockRun | null;
  review: Review | null;
  error: string | null;
  starting: boolean;
  run: (command: string, confirmed?: boolean) => Promise<void>;
  setReview: (review: Review | null) => void;
}

export function useCommandRun(scope: RunCommandScope | null, source: string): CommandRunState {
  const block = useBlockRun(scope?.threadId ?? null, source);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const run = async (command: string, confirmed = false) => {
    if (!scope || starting) return;
    setStarting(true);
    setError(null);
    try {
      const issue = await runBlock(scope.threadId, source, command, confirmed);
      setReview(issue ? { issue, draft: command } : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The command did not start.");
    } finally {
      setStarting(false);
    }
  };
  return { block, review, error, starting, run, setReview };
}

export function RunButton({ command, state }: { command: string; state: CommandRunState }) {
  const running = state.block?.run.status === "running" && !state.block.lost;
  if (running) return <StopButton run={state.block!.run} />;
  const again = Boolean(state.block);
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost"
      disabled={state.starting || Boolean(state.review)}
      title={again ? "Run it again in this thread's folder" : "Run it in this thread's folder"}
      onClick={() => void state.run(state.block?.run.command ?? command)}
    >
      {again ? <RotateCw className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      {again ? "Run again" : "Run"}
    </button>
  );
}

function StopButton({ run }: { run: CommandRunRecord }) {
  const [stopping, setStopping] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost"
      disabled={stopping}
      onClick={() => {
        setStopping(true);
        stopBlock(run).catch(() => setStopping(false));
      }}
    >
      <Square className="h-3 w-3 fill-current" />
      {stopping ? "Stopping…" : "Stop"}
    </button>
  );
}

/** Everything under the code: the check before a run, an error, or the run itself. */
export function CommandPanel({ scope, source, state }: { scope: RunCommandScope; source: string; state: CommandRunState }) {
  if (state.review) return <ReviewCard review={state.review} state={state} />;
  return (
    <>
      {state.error ? <p role="alert" className="md-run-note text-danger-fg">{state.error}</p> : null}
      {state.block ? <Output scope={scope} source={source} block={state.block} /> : null}
    </>
  );
}

function ReviewCard({ review, state }: { review: Review; state: CommandRunState }) {
  const { issue, draft } = review;
  const filled = draft.trim() !== "";
  return (
    <form
      className="md-run-review"
      onSubmit={(e) => {
        e.preventDefault();
        // Yes covers exactly what is in the box; the hub still refuses what can't run here.
        void state.run(draft, issue.kind === "risky");
      }}
    >
      <p className="text-fg">{issue.reason}</p>
      {issue.kind !== "terminal" ? (
        <textarea
          aria-label="Command to run"
          className="md-run-input thin-scroll"
          rows={Math.min(8, draft.split("\n").length)}
          value={draft}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(e) => state.setReview({ issue, draft: e.target.value })}
        />
      ) : null}
      {state.error ? <p role="alert" className="text-danger-fg">{state.error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {issue.kind !== "terminal" ? (
          <button type="submit" className={`btn btn-sm ${issue.kind === "risky" ? "btn-danger" : "btn-primary"}`} disabled={!filled || state.starting}>
            {issue.kind === "risky" ? "Run anyway" : "Run"}
          </button>
        ) : null}
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => state.setReview(null)}>
          {issue.kind === "terminal" ? "Close" : "Cancel"}
        </button>
      </div>
    </form>
  );
}

function statusOf(block: BlockRun, now: number): { text: string; tone: "live" | "ok" | "bad" | "calm" } {
  const { run } = block;
  if (block.lost) return { text: "The hub restarted, so this run ended", tone: "calm" };
  const took = durationText((run.endedAt ? Date.parse(run.endedAt) : now) - Date.parse(run.startedAt));
  if (run.status === "running") return { text: `Running · ${took}`, tone: "live" };
  if (run.status === "stopped") return { text: `Stopped · ${took}`, tone: "calm" };
  if (run.status === "failed") return { text: `Did not start: ${run.error ?? "unknown error"}`, tone: "bad" };
  return run.exitCode === 0 ? { text: `Done · ${took}`, tone: "ok" } : { text: `Failed, exit code ${run.exitCode ?? "unknown"} · ${took}`, tone: "bad" };
}

const DOT = { live: "bg-accent", ok: "bg-success", bad: "bg-danger", calm: "bg-fg-3" } as const;
const TEXT = { red: "text-danger-fg", green: "text-success-fg", yellow: "text-attention", blue: "text-accent-fg", dim: "text-fg-3" } as const;

function Output({ scope, source, block }: { scope: RunCommandScope; source: string; block: BlockRun }) {
  const { run, output } = block;
  const live = run.status === "running" && !block.lost;
  const [now, setNow] = useState(Date.now);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const spans = useMemo(() => ansiSpans(output), [output]);
  const status = statusOf(block, now);
  const failed = status.tone === "bad";

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  // Stay on the newest line unless Luka scrolled up to read.
  useLayoutEffect(() => {
    if (box.current && follow.current) box.current.scrollTop = box.current.scrollHeight;
  }, [spans]);

  return (
    <section className="md-run" aria-label="Command output">
      <div className="md-run-head">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[status.tone]}`} aria-hidden="true" />
        {/* The seconds tick by silently; only a change of state is announced. */}
        <span className={failed ? "text-danger-fg" : "text-fg-2"}>{status.text}</span>
        <span className="sr-only" role="status">{live ? "Command running" : status.text}</span>
        <span className="min-w-0 truncate" title={`Ran in ${run.folder}${run.branch ? ` on ${run.branch}` : ""}`}>
          {run.folder}{run.branch ? ` · ${run.branch}` : ""}
        </span>
        <button type="button" className="btn-icon btn-icon-sm ml-auto" aria-label={copied ? "Output copied" : "Copy output"} disabled={!output}
          onClick={async () => {
            if (await copyToClipboard(plainOutput(output))) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }
          }}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
        {!live ? (
          <button type="button" className="btn-icon btn-icon-sm" aria-label="Hide output" onClick={() => hideBlock(scope.threadId, source)}>
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
      {run.command !== source.trim() ? <pre className="md-run-command thin-scroll">{run.command}</pre> : null}
      {run.dropped > 0 ? <p className="md-run-note">Only the newest output is kept.</p> : null}
      {spans.length > 0 ? (
        <pre
          ref={box}
          tabIndex={0}
          aria-label="Output"
          className="md-run-output thin-scroll"
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {spans.map((s, i) => (
            <span key={i} className={`${s.color ? TEXT[s.color] : ""} ${s.bold ? "font-semibold" : ""}`}>{s.text}</span>
          ))}
        </pre>
      ) : !live ? <p className="md-run-note">It printed nothing.</p> : null}
      {!live ? (
        <div className="md-run-foot">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => scope.onUseOutput(outputMessage(run, output))}>
            {failed ? <Wrench className="h-3.5 w-3.5" /> : <MessageSquarePlus className="h-3.5 w-3.5" />}
            {failed ? "Ask for a fix" : "Add to message"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
