import { collectGitHub, type GitHubSourceOptions } from "./github.js";
import { VERIFY, type ObservationReport } from "./model.js";
import { planObservation } from "./policy.js";
import type { ObservationStore } from "./store.js";

export async function observeRepository(
  reader: Parameters<typeof collectGitHub>[0], store: ObservationStore, repo: string, branch: string,
  options: GitHubSourceOptions = {}
): Promise<{ report: ObservationReport | null; accepted: boolean; comparison: ReturnType<ObservationStore["compare"]> }> {
  const id = store.beginPoll(repo, branch);
  const observation = await collectGitHub(reader, repo, branch, { ...options, tracked: store.trackedOpen(repo, branch) }).catch(() => ({
    repo, branch, observedAt: (options.now ?? (() => new Date()))().toISOString(), baseSha: null,
    prs: [], mainChecks: [], checkProfileVerified: false, errors: ["Repository reconciliation failed. No previous decision can be reused."]
  }));
  const report = planObservation(observation, [VERIFY]);
  const accepted = store.publish(id, report);
  const current = accepted ? report : store.latest(repo, branch);
  return { report: current, accepted, comparison: current ? store.compare(current) : [] };
}
