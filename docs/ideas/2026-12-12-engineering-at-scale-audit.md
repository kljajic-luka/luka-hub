# Engineering at Scale repository audit

2026-12-12 · Codex · Phase 1 of [ADR 0062](../adr/0062-engineering-at-scale.md)

## Live GitHub findings

Read-only GitHub repository, branch, ruleset, PR, commit, check-run and Actions API calls were used. The live sample was collected on 2026-12-12 at `ca0dad7`.

| Capability | Observed |
| --- | --- |
| Owner and visibility | Personal user `kljajic-luka`, public repository. ADR 0015 and `AGENTS.md` describe intended private visibility. Phase 1 records the discrepancy and leaves visibility for Luka to decide separately. |
| Merge methods | Squash enabled, merge commit and rebase disabled. Auto-merge, Update branch and delete-on-merge enabled. |
| Ruleset | `protect-main` #28884819 is active on the default branch. It requires PRs, squash, linear history and resolved review conversations. It prohibits deletion and non-fast-forward updates. It requires zero normal approvals. |
| Required checks | `verify` is required with strict freshness **off**. No expected app is specified in the returned status check rule. No merge queue rule is present. |
| Bypass and classic protection | The ruleset detail returned an empty actor list. The separate classic protection endpoint returned HTTP 403. Full classic protection settings and effective bypass behavior across owner sessions, tokens and apps remain unverified. |
| Native queue | GitHub documents availability for public repositories owned by organizations and private repositories owned by GitHub Enterprise Cloud organizations. The current personal repo does not qualify under this published support matrix. |
| Other enforcement controls | Whether this personal repo can enforce an app-only update rule alongside the PR and strict-check rules was not tested. Actor isolation and ruleset edit rights need an effective access test before activation. |

[Repository metadata](https://api.github.com/repos/kljajic-luka/luka-hub) · [Active rules for main](https://api.github.com/repos/kljajic-luka/luka-hub/rules/branches/main) · [Ruleset](https://github.com/kljajic-luka/luka-hub/rules/28884819) · [GitHub merge queue availability](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)

## Ways to publish, merge or change a checkout

| Path | Current behavior and coordination gap |
| --- | --- |
| Ordinary agent turns | ADR 0039 permits branch pushes, PR creation and GitHub auto-merge on Luka’s personal repos. `packages/core/src/adapters/agentGuards.ts` constrains publish commands and applies a pre-push hook. ADR 0054 terminal commands and supported agent/external CLI sessions can invoke Git/GitHub where their credentials allow. Process guards have no effect on other machines or external credentials. |
| External GitHub UI, CLI/API and apps | Luka, agents on his personal login, collaborators and automation with effective rights can open PRs and invoke merge or auto-merge independently. Dependabot opens PRs. Repository rules are the common boundary. An app or owner with ruleset edit rights is an administrative trust boundary. |
| Hub Changes UI | `server.ts` routes `/api/git/pr/publish` and `/api/git/pr/merge` call `gitPr.ts`. It verifies the personal remote and login, pushes a branch and opens a PR. It can also merge or ask GitHub to auto-merge based on the PR rollup. It has no repository-wide scheduler. |
| Hub local Git actions | `/api/git/merge` runs `mergeThreadWorktreeToMain` against the workspace checkout and may delete the worktree/branch. `/api/git/commit` commits to the selected checkout subject to guards. The local merge can move the checked-out branch locally and never pushes it. Hub change review stages, discards and reverts local hunks. `WriterQueue` serializes Hub edits per checkout, and `withRepoGitLock` protects local worktree operations. Both have local scope. |
| Auto-Runs | `autoRun/runner.ts` verifies in isolated worktrees, refreshes against `main`, enforces diff limits and frozen regression proof with UI receipts where needed, and obtains independent review on the current head. Its in-process publish train serializes its own runs, waits for GitHub CI and uses a head-matched squash merge. It has two repair turns, bounded publish retries and restart reconciliation. `guardrails.ts` and `throughput.ts` already define restrictive proof, check and review gates and measure train wait, service, repairs and CI consumption. The train cannot serialize externally merged PRs. |
| Auto-Run recovery | Luka’s Revert action enters the train, opens a tested revert PR and attempts a head-matched merge. Restart recovery checks PR state and may clean leftover branches/worktrees. The ordinary PR path can also ship a hand-written revert or fix. No repository-wide pause on red main exists. |
| Self-update and rollback | `selfUpdate.ts` fetches and fast-forwards a clean local main, builds and restarts. On failure it can reset/rebuild the local previous running commit. It never repairs remote main. |
| Automated docs | Research result and decision PRs in `research/pr.ts` use the same publish/merge helpers, or update an existing docs branch. Craft Lab publishes a style PR via the Hub helper. QA gallery publishing pushes its gallery branch. The Grok exchange uses its own drop repo and the report reaches Luka Hub through the research docs PR. |
| Shared context | `endSession` in `contextStore.ts` writes through the layered repo store. `/api/context/state`, thread kickoff state sync and ordinary file edits can change workspace files. Kickoff state sync writes the workspace file, and `commitLocalFileIfClean` can commit it only in a clean repo with no remotes and then fast-forward an idle local worktree. Watch detects handoff drift. Concurrent sessions still contend on `STATE.md` and its archive. |
| Other repo operations | Company builder and brain sync can publish to their own configured repositories. QA rehearsals that initialize/push `main` use disposable fixture repositories. They are outside this repository’s integration scope. |
| CI and review | `ci.yml` runs one `verify` job with all five gates for PRs, pushes to main and manual dispatch. Its token has read-only contents and there is no `merge_group` trigger. Ordinary PRs have GitHub conversation resolution, optional review and no mandatory owner approval. |

Sources in the checkout include [ADR 0039](../adr/0039-iphone-pr-workflow-notifications-copy-ux.md), [ADR 0028](../adr/0028-merge-train-repair-turns-and-one-tap-update.md), [ADR 0058](../adr/0058-changes-review.md) and [CI](../../.github/workflows/ci.yml).

## Real activity compared with the observer

The running observer queried recent closed PRs and found no open PRs in its first scan. Current main’s push `verify` passed. All ten sampled closed PRs were merged. The API reported their PR check commits as head SHAs. None had an archived pre-merge observer decision for the exact head and actual squash parent. The observer reports that gap instead of replaying a decision from later evidence.

| Actual GitHub activity | Observer interpretation of available evidence |
| --- | --- |
| #216 merged at 21:20:21 UTC, three seconds after `verify` reported success for head `3c156b4`. Push CI verified resulting commit `ca0dad7`. | Post-merge verified. The head check alone cannot prove verification of the precise proposed integration commit. |
| #213 merged at 20:30:37 on `87dff7a`, with successful PR-head and post-merge CI. | Post-merge verified. The journal has no exact pre-merge decision. |
| #212 merged at 20:08:36 after successful PR-head CI. Push CI on `d8d6758` failed at the Craft gate at 20:10:27. #214 then merged onto that commit at 20:19:12 and its post-merge CI passed. | #212 is failed after merge. The available base result for #214 was red before it merged. Under the approved policy that result would trigger a pause and confirmation; there is no proof of a recovery decision or approval. The checks alone do not establish the failure’s root cause. |
| #209 also had green PR-head CI and red post-merge CI. #207 merged subsequently onto that failed commit. | A second red-base sequence in the sample. Investigate the actual gate failures before treating this as a recurring code regression. |

[PR #216](https://github.com/kljajic-luka/luka-hub/pull/216) · [PR #213](https://github.com/kljajic-luka/luka-hub/pull/213) · [PR #212](https://github.com/kljajic-luka/luka-hub/pull/212) · [Failed push CI](https://github.com/kljajic-luka/luka-hub/actions/runs/49020413091) · [PR #214](https://github.com/kljajic-luka/luka-hub/pull/214) · [PR #209](https://github.com/kljajic-luka/luka-hub/pull/209) · [PR #207](https://github.com/kljajic-luka/luka-hub/pull/207)

Deterministic fixtures exercise simultaneous readiness, conflicts, explicit dependencies and contract contention, stale evidence, incomplete external metadata, approvals, restart and competing observers. Those are simulated outcomes. Eligibility and throughput for a genuinely ready production PR require a longer prospective observation period and evidence for the integration tuple.
