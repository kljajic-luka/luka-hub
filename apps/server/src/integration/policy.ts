import type {
  CandidateIdentity, CandidateObservation, CheckEvidence, ObservationReport,
  QueueEntry, RepositoryObservation, RequiredCheck
} from "./model.js";

export const REPAIR_LIMIT = 2;

export function checkEvidence(checks: CheckEvidence[], sha: string | null, required: RequiredCheck[], main: boolean): ObservationReport["mainHealth"] {
  if (!sha || !required.length) return "unknown";
  const results = required.map((gate) => {
    const matching = checks.filter((check) =>
      check.sha === sha && check.name === gate.name && check.appId === gate.appId &&
      check.workflow === gate.workflow && check.event === (main ? gate.mainEvent : gate.candidateEvent));
    // Multiple attempts with ambiguous precedence must also agree.
    if (matching.some((check) => check.status === "failed" && check.completedAt)) return "failed";
    if (matching.some((check) => check.status === "pending")) return "pending";
    return matching.length && matching.every((check) => check.status === "passed" && check.completedAt)
      ? "passed" : "unknown";
  });
  if (results.includes("failed")) return "failed";
  if (results.includes("unknown")) return "unknown";
  return results.includes("pending") ? "pending" : "passed";
}

function sameCandidate(a: CandidateIdentity | null, b: CandidateIdentity | null): boolean {
  return Boolean(a && b && a.sha === b.sha && a.baseSha === b.baseSha && a.headSha === b.headSha);
}

type Verdict = Pick<QueueEntry, "queueState" | "decision" | "reason">;

function wait(queueState: QueueEntry["queueState"], reason: string): Verdict {
  return { queueState, decision: "wait", reason };
}

function repair(pr: CandidateObservation, reason: string): Verdict {
  if (!pr.context?.agent || pr.context.repairCount >= REPAIR_LIMIT) {
    const detail = pr.context?.agent ? "Two repair attempts are used." : "The originating agent is unknown.";
    return { queueState: "blocked", decision: "ask-luka", reason: `${reason} ${detail}` };
  }
  return { queueState: "repairing", decision: "would-repair", reason };
}

function assess(pr: CandidateObservation, report: Omit<ObservationReport, "selected" | "entries">,
  byNumber: Map<number, CandidateObservation>, required: RequiredCheck[]): Verdict {
  if (pr.state === "merged") {
    const result = checkEvidence(pr.checks, pr.mergeSha, required, true);
    if (result === "passed") return { queueState: "verified", decision: "none", reason: "Post-merge checks passed on the actual merge commit." };
    if (result === "failed") return { queueState: "failed", decision: "none", reason: "Post-merge checks failed on the actual merge commit." };
    return { queueState: "merged", decision: "none", reason: "GitHub reports a merge; exact post-merge evidence is incomplete." };
  }
  if (pr.state === "out-of-scope") return { queueState: "failed", decision: "none", reason: "The PR now targets another branch." };
  if (pr.state === "closed") return { queueState: "failed", decision: "none", reason: "GitHub closed the PR without merging." };
  if (pr.state === "unknown" || !pr.headSha) return wait("discovered", "PR state or head is unavailable.");
  if (pr.draft !== false) return wait("waiting", "PR is a draft or its draft status is unavailable.");
  if (!report.checkProfileVerified) return wait("checking", "Effective GitHub rules do not confirm the supported required check profile.");
  if (report.mainHealth === "failed" && !pr.context?.recovery) {
    return { queueState: "blocked", decision: "confirm-main-failure", reason: "Current main checks failed. Confirm the failure before preparing a tested, owner-approved recovery." };
  }
  if (report.mainHealth !== "passed" && report.mainHealth !== "failed") return wait("waiting", "Current base health is unverified.");
  if (pr.baseSha !== report.baseSha) return wait("checking", "PR evidence was collected against a different base.");
  if (pr.context?.recovery && report.mainHealth === "failed" && pr.context.confirmedBrokenBase !== report.baseSha) {
    return { queueState: "blocked", decision: "confirm-main-failure", reason: "Recovery needs independent confirmation of the current base failure." };
  }
  const approved = sameCandidate(pr.candidate, pr.context?.approval ?? null);
  if ((pr.context?.recovery || (pr.risk !== "routine" && pr.risk !== "unknown")) && !approved) {
    return { queueState: "awaiting-approval", decision: "ask-luka", reason: "Sensitive or recovery work requires Luka’s approval for this integration candidate." };
  }
  if (!pr.context || pr.risk === "unknown") return wait("waiting", "Trusted task, dependency, or risk metadata is missing.");
  if (pr.autoRun === null) return wait("checking", "PR labels are unavailable.");
  if (pr.autoRun) return wait("waiting", "Auto-Run retains its own proof, review and merge train.");
  const dependency = pr.context.dependencies.find((number) => byNumber.get(number)?.state !== "merged");
  if (dependency !== undefined) return wait("blocked", `Dependency #${dependency} has no observed merge into this branch.`);
  if (pr.context.repairing) return wait("repairing", "The originating agent is already repairing this PR.");
  if (pr.mergeability === "conflicting") return repair(pr, "GitHub reports a conflict against the observed base.");
  if (pr.mergeability !== "mergeable") return wait("checking", "GitHub mergeability is unavailable.");
  if (!pr.candidate || pr.candidate.headSha !== pr.headSha || pr.candidate.baseSha !== report.baseSha) {
    return wait("checking", "No integration commit is proven for this head and base.");
  }
  const checks = checkEvidence(pr.checks, pr.candidate.sha, required, false);
  if (checks === "failed") return repair(pr, "Required checks failed on the integration commit.");
  if (checks !== "passed") return wait("checking", "Required checks on the integration commit are missing, stale or pending.");
  if (!sameCandidate(pr.candidate, pr.context.targetedVerification)) {
    return wait("checking", "Applicable regression, UI and contract verification have not been attested for this candidate.");
  }
  if (pr.githubReady !== true) return wait("waiting", "GitHub has not reported a clean merge state.");
  return wait("ready", "Integration evidence is current.");
}

/** A proposed slot belongs to this observed base only. A newer poll evaluates all candidates again. */
export function planObservation(snapshot: RepositoryObservation, required: RequiredCheck[]): ObservationReport {
  const { prs, ...repo } = snapshot;
  const mainHealth = checkEvidence(repo.mainChecks, repo.baseSha, required, true);
  const report: Omit<ObservationReport, "entries" | "selected"> = {
    ...repo, mode: "observation", mainHealth, mainAction: mainHealth === "failed" ? "confirm-main-failure" : null
  };
  const byNumber = new Map(prs.map((pr) => [pr.number, pr]));
  const ordered = [...byNumber.values()].sort((a, b) =>
    (a.createdAt ?? "\uffff").localeCompare(b.createdAt ?? "\uffff") || a.number - b.number);
  const active = ordered.filter((pr) => pr.state === "open");
  const entries: QueueEntry[] = ordered.map((pr) => {
    const verdict = assess(pr, report, byNumber, required);
    const warnings: string[] = [];
    if (pr.state !== "open" || !pr.context) return { ...pr, ...verdict, warnings };
    const peers = active.filter((other) => other.number !== pr.number && other.context);
    for (const peer of peers) {
      if (peer.context?.modules.some((id) => pr.context?.modules.includes(id))) warnings.push(`Module overlap with #${peer.number}.`);
    }
    const competitor = peers.find((peer) =>
      peer.context?.contracts.some((id) => pr.context?.contracts.includes(id)));
    if (competitor && verdict.queueState === "ready") {
      return { ...pr, ...wait("blocked", `Competing contract change in #${competitor.number}.`), warnings };
    }
    return { ...pr, ...verdict, warnings };
  });
  const next = entries.find((entry) => entry.queueState === "ready");
  if (next) Object.assign(next, {
    queueState: "integrating", decision: "would-integrate", reason: "First eligible PR for this base in observation order."
  });
  return { ...report, selected: next?.number ?? null, entries };
}
