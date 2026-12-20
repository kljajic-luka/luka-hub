import { GitCommit, GitMerge, GitPullRequest, ScanSearch, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { commitGitChanges, discardGitChanges, fetchBranchPr, mergeBranchPr, mergeWorktreeToMain, publishBranchPr, type BranchPrInfo } from "../../api.ts";
import type { ChangesPublication } from "../../shared/types/changes.ts";
import { confirmKey, finishPlan, mergeRequest, prMergeRequest, singleFlight, type FinishStep } from "../../utils/changesFinish.ts";
import { suggestCommitMessage } from "../../utils/diffReview.ts";
import { hapticFor } from "../../utils/haptics.ts";

const BTN = "btn btn-sm min-h-[44px] sm:min-h-0";

/**
 * Review through merge (iPhone audit F48): the end of the Changes list commits, discards, merges and
 * handles the pull request for exactly what is on screen. Every step that cannot be undone asks once,
 * for the head it names, and a second tap while one runs does nothing.
 */
export function ChangesFinish({ workspaceId, threadId, changes, pending, accept, writable, reload, onFinished, reviewDiff }: {
  workspaceId: string;
  threadId: string | null;
  changes: ChangesPublication | null;
  pending: boolean;
  accept: () => Promise<void> | void;
  writable: boolean;
  reload: () => Promise<void>;
  onFinished?: () => Promise<void> | void;
  reviewDiff?: { with?: string; run?: () => void; note?: string };
}) {
  const [pr, setPr] = useState<BranchPrInfo | null>(null);
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const flight = useRef(singleFlight()).current;
  const returnTo = useRef<HTMLButtonElement | null>(null);
  const plan = finishPlan({ changes, main: false, threadId, pending, writable, pr });
  const head = changes?.uncommitted?.head;
  const ahead = changes?.aheadCommits ?? 0;

  useEffect(() => {
    let live = true;
    setPr(null);
    if (plan.show && !plan.wait && threadId && ahead > 0) {
      void fetchBranchPr(workspaceId, threadId).then((res) => { if (live) setPr(res.pr); }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [workspaceId, threadId, plan.show, plan.wait, head, ahead]);

  if (!plan.show || !threadId) return null;
  const confirming = (step: FinishStep) => asking !== null && asking === confirmKey(step, plan);
  const ask = (step: FinishStep, from: HTMLButtonElement) => { returnTo.current = from; setError(null); setAsking(confirmKey(step, plan)); };
  const cancel = () => { setAsking(null); requestAnimationFrame(() => returnTo.current?.focus({ preventScroll: true })); };
  const act = (label: string, fn: () => Promise<string>) => flight.run(async () => {
    setRunning(label);
    setError(null);
    setNotice(null);
    try {
      setNotice(await fn());
      await reload();
      await onFinished?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : `${label} failed`);
    } finally {
      setAsking(null);
      setRunning(null);
    }
  }).catch(() => undefined);
  const busy = running !== null;
  const suggested = plan.commit ? suggestCommitMessage({ branch: plan.branch, files: changes?.uncommitted?.files }) : null;

  const commit = () => act("Commit", async () => {
    const res = await commitGitChanges({ id: plan.id!, workspaceId, threadId, message: message.trim(), all: true });
    setMessage("");
    hapticFor("commit");
    return `Committed on ${res.branch} (${res.sha}). Nothing is pushed.`;
  });
  const discard = () => act("Discard", async () => {
    await discardGitChanges({ id: plan.id!, workspaceId, threadId, all: true, includeUntracked: true });
    hapticFor("destructive");
    return "Discarded every uncommitted change.";
  });
  const merge = () => act("Merge", async () => {
    const res = await mergeWorktreeToMain({ workspaceId, ...mergeRequest(threadId, plan.merge!) });
    hapticFor("commit");
    return `Merged ${res.sourceBranch} into ${res.targetBranch} (${res.mergeSha}) on this Mac. Nothing is pushed.`;
  });
  const publish = () => act("Pull request", async () => {
    const res = await publishBranchPr({ workspaceId, threadId });
    setPr(res.pr);
    hapticFor("commit");
    return res.created ? `Opened pull request #${res.pr.number}.` : `Pushed ${plan.branch} to pull request #${res.pr.number}.`;
  });
  const mergePr = () => act("Merge pull request", async () => {
    const m = plan.mergePr;
    if (!pr || !m || !("reviewed" in m)) throw new Error("The pull request changed. Reload Changes.");
    const res = await mergeBranchPr({ workspaceId, ...prMergeRequest(threadId, pr.number, m) });
    setPr(res.pr);
    hapticFor("commit");
    return res.message;
  });

  const confirmRow = (text: string, go: () => void, verb: string, danger = false) => (
    <div role="group" aria-label={text} className="flex flex-wrap items-center gap-1.5">
      <span className="min-w-0 flex-1 text-meta text-fg-2 [overflow-wrap:anywhere]">{text}</span>
      <button type="button" autoFocus onClick={cancel} className={`${BTN} btn-ghost`}>Cancel</button>
      <button type="button" disabled={busy} onClick={go} className={`${BTN} ${danger ? "btn-danger-solid" : "btn-primary"}`}>{verb}</button>
    </div>
  );

  return (
    <section data-craft="changes-finish" aria-label="Finish" className="mb-3 space-y-2 rounded-lg bg-surface-raised p-3">
      <h3 className="text-meta font-medium text-fg">
        Finish <span className="font-mono font-normal text-fg-3">{plan.branch}{plan.target && ` → ${plan.target}`}</span>
      </h3>
      {(reviewDiff?.run || reviewDiff?.note) && (plan.commit || plan.merge || plan.pr) && (
        <div data-review-diff="" className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {reviewDiff.run && reviewDiff.with && (
            <button type="button" onClick={reviewDiff.run} className={`${BTN} btn-ghost bg-accent-tint text-accent-fg`}>
              <ScanSearch aria-hidden className="h-3.5 w-3.5" />Review diff with {reviewDiff.with}
            </button>
          )}
          {reviewDiff.note && <span className="text-meta text-fg-3">{reviewDiff.note}</span>}
        </div>
      )}
      {plan.done && <p className="text-meta text-fg-2" data-craft="finish-done">{plan.done}</p>}
      {plan.wait ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-meta text-fg-2" data-craft="finish-wait">{plan.wait}</p>
          {pending && <button type="button" className={`${BTN} hairline`} onClick={() => void accept()}>Show newest</button>}
        </div>
      ) : <>
        {plan.commit && <>
          {plan.unread.length > 0 && (
            <p className="text-meta text-fg-2 [overflow-wrap:anywhere]" data-craft="commit-unread">
              Commit includes files nobody can review here: {plan.unread.join(", ")}
            </p>
          )}
          {!message.trim() && suggested && (
            <button type="button" className={`${BTN} btn-ghost max-w-full`} onClick={() => setMessage(suggested)}>
              <span className="truncate font-mono">Use “{suggested}”</span>
            </button>
          )}
          <div className="flex items-center gap-2">
            <input type="text" className="field min-h-[44px] min-w-0 flex-1 sm:min-h-0" placeholder="Commit message" aria-label="Commit message" value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && message.trim() && !busy) { e.preventDefault(); void commit(); } }} />
            <button type="button" disabled={busy || !message.trim()} onClick={() => void commit()} className={`${BTN} btn-primary`} title="Commit on this Mac. Nothing is pushed.">
              <GitCommit aria-hidden className="h-3.5 w-3.5" />
              {running === "Commit" ? "Committing…" : "Commit"}
            </button>
          </div>
          {confirming("discard")
            ? confirmRow("Discard every uncommitted change? This cannot be undone.", () => void discard(), "Discard", true)
            : <button type="button" disabled={busy} onClick={(e) => ask("discard", e.currentTarget)} className={`${BTN} btn-danger`}>
                <Trash2 aria-hidden className="h-3.5 w-3.5" />Discard all…
              </button>}
        </>}
        {plan.merge && (confirming("merge")
          ? confirmRow(`Merge ${plan.merge.ahead} ${plan.merge.ahead === 1 ? "commit" : "commits"} from ${plan.branch} into ${plan.merge.targetBranch} on this Mac? Nothing is pushed.`, () => void merge(), "Merge")
          : <button type="button" disabled={busy} onClick={(e) => ask("merge", e.currentTarget)} className={`${BTN} hairline`}>
              <GitMerge aria-hidden className="h-3.5 w-3.5" />{running === "Merge" ? "Merging…" : `Merge into ${plan.merge.targetBranch}…`}
            </button>)}
        {plan.pr && (
          <div className="flex flex-wrap items-center gap-2" data-craft="finish-pr">
            <span className="min-w-0 flex-1 text-meta text-fg-2">
              {pr ? <a href={pr.url} target="_blank" rel="noreferrer" className="underline">Pull request #{pr.number}</a> : "No pull request yet"}
              {pr && ` · checks ${pr.checkStatus}`}
            </span>
            <button type="button" disabled={busy} onClick={() => void publish()} className={`${BTN} btn-ghost`}>
              <GitPullRequest aria-hidden className="h-3.5 w-3.5" />{running === "Pull request" ? "Pushing…" : plan.pr.kind === "open" ? "Open pull request" : "Push update"}
            </button>
          </div>
        )}
        {plan.mergePr && ("blocked" in plan.mergePr
          ? <p className="text-meta text-fg-2" data-craft="finish-pr-blocked">{plan.mergePr.blocked}</p>
          : confirming("mergePr")
            ? confirmRow(`${plan.mergePr.label} pull request #${pr?.number} at ${plan.mergePr.reviewed.head.slice(0, 8)} into ${plan.mergePr.reviewed.base}?`, () => void mergePr(), "Merge")
            : <button type="button" disabled={busy} onClick={(e) => ask("mergePr", e.currentTarget)} className={`${BTN} btn-primary`}>
                <GitMerge aria-hidden className="h-3.5 w-3.5" />{running === "Merge pull request" ? "Merging…" : `${plan.mergePr.label}…`}
              </button>)}
      </>}
      {error && <p role="alert" className="text-meta text-danger-fg [overflow-wrap:anywhere]">{error}</p>}
      <p role="status" className="text-meta text-fg-3 empty:hidden">{notice ?? ""}</p>
    </section>
  );
}
