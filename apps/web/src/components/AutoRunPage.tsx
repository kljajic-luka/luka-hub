import { Check, ChevronDown, ChevronRight, Square, Undo2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { addJobDetail, closeAutoRun, mergeAutoRun, requeueFinding, revertAutoRun, stopAutoRun } from "../api.ts";
import type { JobPageState } from "../hooks/useAutoRunPage.ts";
import { useMediaQuery } from "../hooks/useMediaQuery.ts";
import { useNow } from "../hooks/useNow.ts";
import type { AutoRunPage as Page, AutoRunPageAction, AutoRunState } from "../types.ts";
import { tookLine } from "../utils/autoRun.ts";
import { AgentIcon } from "./AgentIcon.tsx";
import { ActionError, useActions } from "./AutoRunControls.tsx";
import { SegmentBar } from "./SegmentBar.tsx";

/**
 * The job page (ADR 0065, slice 4): the result block on top of a job's thread. One sentence,
 * who and how long, before and after, one action, Details. Every line is the server's
 * (`run.page`); this file draws it. The conversation follows only under Details.
 */
export interface JobPageProps {
  job: JobPageState;
  onState: (s: AutoRunState) => void;
  onOpenThread: (threadId: string) => void;
  /** "Fix it in a thread": a normal thread with the diagnosis in its message box. */
  onFix: (runId: string) => Promise<void>;
  /** "Answer" and "Add detail": the message box below takes it. */
  onWrite: () => void;
}

export function AutoRunPage({ job, ...rest }: JobPageProps) {
  if (job.run?.page) return <ResultBlock key={job.run.id} page={job.run.page} job={job} {...rest} />;
  return job.missing ? null : (
    <p role="status" className="job-page text-ui text-fg-3">
      Loading…
    </p>
  );
}

function ResultBlock({ page, job, onState, onOpenThread, onFix, onWrite }: JobPageProps & { page: Page }) {
  const actions = useActions(onState);
  const phone = useMediaQuery("(max-width: 767px)");
  const now = useNow(20_000);
  const { by } = page;
  const key = (id: string) => `${id}:${page.runId}`;
  const act = (a: AutoRunPageAction) => {
    const k = key(a.id);
    const jobId = page.jobId;
    switch (a.id) {
      case "stop":
        return actions.run(k, () => stopAutoRun(page.runId));
      case "undo":
        return actions.run(k, () => revertAutoRun(page.runId));
      case "merge":
        return actions.run(k, () => mergeAutoRun(page.runId));
      case "close":
        return actions.run(k, () => closeAutoRun(page.runId));
      case "fix":
        return actions.run(k, () => onFix(page.runId));
      case "still-happens":
        return jobId !== undefined && actions.run(k, () => addJobDetail(jobId, { runId: page.runId }));
      case "try-again":
        return jobId !== undefined && actions.run(k, () => requeueFinding(jobId));
      case "answer":
      case "add-detail":
        return onWrite();
      case "open-thread":
      case "latest":
        return a.threadId && onOpenThread(a.threadId);
      case "link":
        return undefined;
    }
  };
  return (
    <section className="job-page" data-job-page={page.runId} aria-labelledby="job-title">
      <h2 id="job-title" className="job-title">
        {page.title}
      </h2>
      <div className="job-by">
        {by.mark === "check" && <Check className="h-[13px] w-[13px]" aria-hidden />}
        {by.mark === "needs-you" && <span className="glance-am" aria-hidden />}
        {by.mark === "spin" && <span className="glance-spin" aria-hidden />}
        {by.word && <span>{by.word}</span>}
        {by.agent && (
          <>
            <AgentIcon agentId={by.agent.engine} size={phone ? 17 : 14} />
            <span className="tabular-nums">
              {by.agent.model}
              {by.from && ` · ${tookLine(by.from, by.to, now)}`}
            </span>
          </>
        )}
      </div>
      {page.now && (
        <>
          <p className="job-text" data-now="">
            {page.now.text}
          </p>
          <SegmentBar step={page.now.step} steps={page.now.steps} />
        </>
      )}
      {page.text && <p className="job-text">{page.text}</p>}
      {page.pictures && <Pictures pictures={page.pictures} />}
      {page.tested && <p className="job-text">{page.tested}</p>}
      <div className="job-acts">
        {page.actions.map((a) =>
          a.id === "link" ? (
            <a key={a.id} className="glance-btn hit-44" href={a.url} target="_blank" rel="noreferrer" {...(a.primary ? {} : { "data-quiet": "" })}>
              {a.label}
            </a>
          ) : (
            <ActButton key={a.id} action={a} pending={actions.actions[key(a.id)]?.status === "pending"} onPress={() => act(a)} />
          )
        )}
        <button type="button" className="job-details-toggle hit-44" aria-expanded={job.open} aria-controls="job-details" onClick={() => job.setOpen(!job.open)}>
          Details
          {job.open ? <ChevronDown className="h-[13px] w-[13px]" aria-hidden /> : <ChevronRight className="h-[13px] w-[13px]" aria-hidden />}
        </button>
      </div>
      <ActionError actions={actions} keys={page.actions.map((a) => key(a.id))} />
      {job.open && (
        <dl id="job-details" className="job-details">
          {page.details.map((d) => (
            <div key={d.label}>
              <dt>{d.label}</dt>
              <dd>
                {d.url ? (
                  <a href={d.url} target="_blank" rel="noreferrer">
                    {d.value}
                  </a>
                ) : (
                  d.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

const ICONS: Partial<Record<AutoRunPageAction["id"], ReactNode>> = {
  stop: <Square className="h-[13px] w-[13px] scale-[0.8]" strokeWidth={2.5} aria-hidden />,
  undo: <Undo2 className="h-[13px] w-[13px]" aria-hidden />
};

/** One action. One that takes something back asks once, in the same button, for five seconds. */
function ActButton({ action, pending, onPress }: { action: AutoRunPageAction; pending: boolean; onPress: () => void }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const t = window.setTimeout(() => setAsking(false), 5000);
    return () => window.clearTimeout(t);
  }, [asking]);
  return (
    <button
      type="button"
      className="glance-btn hit-44"
      data-job-action={action.id}
      {...(action.primary ? {} : { "data-quiet": "" })}
      disabled={pending || Boolean(action.blocked)}
      aria-busy={pending}
      title={action.blocked}
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (action.confirm && !asking) return setAsking(true);
        setAsking(false);
        onPress();
      }}
    >
      {pending ? <span className="glance-spin" aria-hidden /> : ICONS[action.id]}
      {asking ? action.confirm : action.label}
    </button>
  );
}

/** Before and after side by side; a press puts them under each other at full width. */
function Pictures({ pictures }: { pictures: NonNullable<Page["pictures"]> }) {
  const [big, setBig] = useState(false);
  const [gone, setGone] = useState(false);
  if (gone) return null;
  return (
    <button type="button" className="job-pictures" data-big={big || undefined} aria-pressed={big} aria-label={big ? "Make the pictures small again" : "Make the pictures bigger"} onClick={() => setBig((b) => !b)}>
      {(["before", "after"] as const).map((side) => (
        <span key={side} className="job-picture">
          <span className="job-picture-frame">
            <img src={pictures[side]} width={pictures.w} height={pictures.h} alt={`${side === "before" ? "Before" : "After"}, ${pictures.where}`} onError={() => setGone(true)} />
          </span>
          <span className="job-picture-name">{side === "before" ? "Before" : "After"}</span>
        </span>
      ))}
    </button>
  );
}
