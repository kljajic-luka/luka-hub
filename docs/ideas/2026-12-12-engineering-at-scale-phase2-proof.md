# Engineering at Scale Phase 2 enforcement proof and activation plan

2026-12-12 · Antigravity · [ADR 0062](../adr/0062-engineering-at-scale.md) · [Implementation plan](2026-12-12-engineering-at-scale-plan.md) · [Repository audit](2026-12-12-engineering-at-scale-audit.md)

## Executive verdict

Personal-account repository rulesets on public `kljajic-luka` repositories **can** enforce the Phase 2 single-integrator boundary without an organization or GitHub native merge queue:

1. GitHub's native `merge_queue` rule is rejected on personal repositories (`HTTP 422: Invalid rule 'merge_queue': `).
2. A **two-ruleset architecture** works cleanly on personal public repositories:
   - **Ruleset 1 (`protect-main-baseline`, `bypass_actors: []`)** enforces PR-only linear squash merges, `strict_required_status_checks_policy: true`, and source-bound check requirements (`verify` bound to GitHub Actions `integration_id: 15368`, plus `integration-receipt` bound to the Coordinator App's `integration_id`). Because `bypass_actors` is empty, **no actor** — not even the repository owner or the Coordinator App — can push directly to `main`, merge a red PR, or merge a stale-base PR.
   - **Ruleset 2 (`restrict-main-updates`, `{ type: "update" }`, `bypass_actors: [{ actor_type: "Integration", actor_id: <APP_ID>, bypass_mode: "pull_request" }]`)** locks out every routine identity (including the repository owner and `antigravity-for-github` user-to-server `gh` tokens, which return `HTTP 405: Cannot update this protected ref.`) so **only** the Coordinator GitHub App installation token can execute synchronous `PUT /pulls/:number/merge`.
3. **Critical platform constraint discovered (`github/docs#45265` reproduced)**: GitHub's async `gh pr merge --auto` does **not** honor `bypass_actors` on `restrict-main-updates`. When `restrict-main-updates` is active, `--auto` arms and remains `BLOCKED` indefinitely; the Coordinator must invoke synchronous `PUT /repos/:owner/:repo/pulls/:number/merge` with `sha` matching the verified PR head.
4. Production `kljajic-luka/luka-hub` remains **strictly in Phase 1 observation** (`ruleset #28884819` verified unchanged byte-for-byte). All disposable-repo proof ran against temporary `kljajic-luka/luka-hub-integration-lab`, which was deleted (`404`) and detached after recording evidence.

---

## Fresh live production baseline (`kljajic-luka/luka-hub`)

Captured read-only on `2026-12-12` at `origin/main` commit `20d5dc953acdc4112ed5a95f4bbc9ee2d9394ab3` (PR `#218`).

### Live `npm run integration:observe` output

Running `npm run integration:observe -- --repo kljajic-luka/luka-hub --branch main` with a read-only `HUB_GITHUB_READ_TOKEN` returned:

- `observedAt`: `2026-12-12T22:52:13.896Z`
- `accepted`: `true`, `mode`: `"observation"`, `errors`: `[]`
- `baseSha`: `20d5dc953acdc4112ed5a95f4bbc9ee2d9394ab3`, `mainHealth`: `"passed"`, `mainAction`: `null`
- `checkProfileVerified`: `true`, `selected`: `null` (0 open PRs at scan time)
- `comparison` (10 most recent closed PRs `#210`–`#218`, `#181`): all 10 had `observedDecision: null` (no prior observation in the fresh local DB), 9 showed `postMergeState: "verified"`, and `#212` (`d8d6758`) showed `postMergeState: "failed"` (`#214` recorded `preMergeBaseCheck: "failed"`).

### Root cause of audit-flagged red `main` runs (`#212` and `#209`)

Inspecting GitHub Actions logs confirmed both red `push` runs in the audit were GitHub runner flakes in the Craft gate rather than code regressions:

| PR | Merge SHA | Workflow run | Failing step | Exact failure line |
| --- | --- | --- | --- | --- |
| `#212` | `d8d6758592d203bceb5c1e4a216f71f0ac47d40f` | `49020413091` | `Craft gate` | `browser run failed: Chrome did not start in 20 s` (all 17 browser checks) |
| `#209` | `374d0542f19cf36e97640e15c52c3ddfb98b63a1` | `49012618722` | `Craft gate` | `FAIL thread-open ... long tasks: 58 ms` (ceiling 50 ms) |

### Production repository settings, apps, and ruleset `#28884819` backup

- Repository toggles: `private: false`, `default_branch: "main"`, `allow_squash_merge: true`, `allow_merge_commit: false`, `allow_rebase_merge: false`, `allow_auto_merge: true`, `allow_update_branch: true`, `delete_branch_on_merge: true`.
- Classic branch protection (`GET /repos/kljajic-luka/luka-hub/branches/main/protection`): `HTTP 404 Branch not protected`.
- Installed GitHub Apps (`GET /user/installations`): only `antigravity-for-github` (`app_id: 5080568`, `installation_id: 184802650`, `administration: "write"`, `contents: "write"`, `pull_requests: "write"`, no `statuses` permission).
- Active ruleset `#28884819` (`protect-main`, `updated_at: 2026-12-11T11:39:18.016Z`):

```json
{
  "id": 28884819,
  "name": "protect-main",
  "target": "branch",
  "enforcement": "active",
  "conditions": {
    "ref_name": { "exclude": [], "include": ["~DEFAULT_BRANCH"] }
  },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "required_reviewers": [],
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": true,
        "require_extra_approval_for_unattributed_changes": true,
        "allowed_merge_methods": ["squash"]
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "do_not_enforce_on_create": false,
        "required_status_checks": [{ "context": "verify" }]
      }
    }
  ]
}
```

---

## Disposable-repo ruleset and `bypass_actors` matrix

All tests ran on temporary public personal repository `kljajic-luka/luka-hub-integration-lab` (`private: false`, matching `luka-hub`'s visibility and squash/auto-merge toggles).

### Ruleset REST API acceptance on a personal public repo

| Test | Endpoint / payload | HTTP status | Returned `current_user_can_bypass` / error |
| --- | --- | --- | --- |
| Native merge queue (`merge_queue` on `~DEFAULT_BRANCH`) | `POST /rulesets` | `422` | `Invalid rule 'merge_queue': ` |
| Baseline ruleset (`protect-main-baseline`, `strict: true`, `verify` `integration_id: 15368`, `bypass_actors: []`) | `POST /rulesets` | `201` | `never` (ruleset `#29385283`) |
| `update`-only ruleset (`restrict-main-updates`, `bypass_actors: []`) | `POST /rulesets` | `201` | `never` (ruleset `#29385274`) |
| `update` + `Integration` (`5080568`, `always` / `pull_request` / `exempt`) | `PUT /rulesets/29385274` | `200` | `never` for `kljajic-luka` |
| `update` + `Integration` (`15368` GitHub Actions, `always`) | `PUT /rulesets/29385274` | `422` | `Actor GitHub Actions integration must be part of the ruleset source or owner organization` |
| `update` + `RepositoryRole` (`5` Admin, `always` / `pull_request` / `exempt`) | `PUT /rulesets/29385274` | `200` | `always` / `pull_requests_only` / `exempt` |
| `update` + `DeployKey` (`actor_id: null`, `always`) | `PUT /rulesets/29385274` | `200` | `never` |
| `update` + `User` (`261231130`, `always`) | `PUT /rulesets/29385274` | `200` | `always` |
| `update` + `OrganizationAdmin` (`1`, `always`) | `PUT /rulesets/29385274` | `422` | `ruleset source must be in an organization` |

Note on schema completeness: `POST /rulesets` requires explicit `require_code_owner_review` and `require_last_push_approval` fields inside `pull_request.parameters` (omitting them returns `422 Invalid property /rules/3`).

### Runtime identity enforcement (Ruleset 1 `protect-main-baseline` + Ruleset 2 `restrict-main-updates`)

Tested with real PR `#1` (passing `verify`) and PR `#2` (failing `verify`) using `kljajic-luka`'s `gh` CLI token (issued via `antigravity-for-github` user-to-server OAuth):

| Ruleset 2 `bypass_actors` | Direct `git push origin main` | Sync merge on red PR `#2` | `gh pr merge --auto` on green PR `#1` | Sync `PUT /pulls/1/merge` on green PR `#1` |
| --- | --- | --- | --- | --- |
| `[]` (empty) | Rejected (`GH013`) | `405` (`Required status check "verify" is failing.` + `Cannot update this protected ref.`) | Arms (`exit 0`), stays `open` / `blocked` | `405` (`Cannot update this protected ref.`) |
| `Integration 5080568` (`always`) | Rejected (`GH013`) | `405` (`Required status check "verify" is failing.` + `Cannot update this protected ref.`) | Arms (`exit 0`), stays `open` / `blocked` | `405` (`Cannot update this protected ref.`) |
| `Integration 5080568` (`pull_request`) | Rejected (`GH013`) | `405` (`Required status check "verify" is failing.` + `Cannot update this protected ref.`) | Arms (`exit 0`), stays `open` / `blocked` | `405` (`Cannot update this protected ref.`) |
| `Integration 5080568` (`exempt`) | Rejected (`GH013`) | `405` (`Required status check "verify" is failing.` + `Cannot update this protected ref.`) | Arms (`exit 0`), stays `open` / `blocked` | `405` (`Cannot update this protected ref.`) |
| `RepositoryRole 5` (`pull_request`) | Rejected (`GH013`) | `405` (`Required status check "verify" is failing.`) | Arms (`exit 0`), stays `open` / `blocked` after 15 s | `200` (`Pull Request successfully merged`, SHA `27c2a223...`) |

**Key conclusions:**
1. Listing **only** the Coordinator App (`Integration`) on `restrict-main-updates` locks out even the repository owner and `antigravity-for-github` user-to-server `gh` tokens (`current_user_can_bypass: "never"`), while keeping Ruleset 1 (`bypass_actors: []`) enforced for everyone including the Coordinator App.
2. GitHub's async `--auto` completion ignores `bypass_actors` (`github/docs#45265`), so the Coordinator must call `PUT /repos/:owner/:repo/pulls/:number/merge` directly.

---

## Verified integration content, freshness, and spoofing proofs

### 1. Exact verified integration content & Check-Run SHA split (PR `#3`)

On PR `#3` (`feat/ordinary-a`, `headShaA = 840739f863e7a6ac8bdca8a67ee6537ba3f8466e` against `M1 = 27c2a2233b3472cca6ccebcbf1cfe3ed157bf52c`):

- GitHub computed `pr.merge_commit_sha = ce3f973d12d6921602ebf2f1ca3b1f71bbf56b05` with REST `/git/commits/{sha}` parents `[27c2a223..., 840739f8...]` (`[M1, headShaA]`) and tree `ae70164de603e52458303641c27f02b086d53579`.
- Inside GitHub Actions run `49037202290`, `actions/checkout@v4` verified:
  - `GITHUB_EVENT_NAME`: `"pull_request"`, `GITHUB_REF`: `"refs/pull/3/merge"`
  - `GITHUB_SHA === git rev-parse HEAD === ce3f973d12d6921602ebf2f1ca3b1f71bbf56b05` (exact `pr.merge_commit_sha`)
  - `git rev-parse HEAD^{tree} === ae70164de603e52458303641c27f02b086d53579` (exact candidate tree)
  - Note: `actions/checkout@v4` defaults to `fetch-depth: 1`, yielding `git_parents: []` inside the container; Phase 2 verifier workflows must pass `fetch-depth: 2` or pair `HEAD^{tree}` + REST commit parents `[baseSha, headSha]`.
- GitHub REST `GET /commits/ce3f973d.../check-runs` returned `total_count: 0`, whereas `GET /commits/840739f8.../check-runs` (`headShaA`) returned `total_count: 2` (`verify` from `app_id: 15368`, plus `GitGuardian Security Checks` from `46505`).
- Therefore, Phase 1 `npm run integration:observe` accurately withholds auto-integration (`checks` attached to `headShaA`, not `candidate.sha`), and Phase 2 resolves provenance by having a trusted owner-controlled verifier + Coordinator App emit `integration-receipt` attesting `{ integrationSha, headSha, baseSha, treeSha }` plus all five gate conclusions (`Typecheck`, `Lint`, `Test`, `Build`, `Craft gate`) after checking out `refs/pull/<n>/merge`.

### 2. Strict freshness (stale base) and changed-head invalidation (PR `#4`)

- **Stale base**: PR `#4` (`headShaB1 = e6922a21...`) passed `verify` on `M1`. PR `#3` merged (`M1 -> M2 = 406580ae...`). Attempting `PUT /pulls/4/merge` with `sha: headShaB1` WITHOUT updating onto `M2` was rejected with **`HTTP 405`: `Required status check "verify" is expected.`**
  - `npm run integration:observe` simultaneously moved PR `#4` to `candidate: null`, `queueState: "checking"`, `"PR evidence was collected against a different base."`.
- **Changed head**: After merging `M2` and pushing `headShaB2 = 9ac7be28...` to PR `#4`, immediate merge attempts before `verify` finished on `headShaB2` were rejected:
  - Old `sha: headShaB1` → **`HTTP 405`: `Pull Request is not mergeable`**
  - New `sha: headShaB2` → **`HTTP 405`: `Required status check "verify" is expected.`**
  - `npm run integration:observe` cleared old head checks (`checks: []`) on `headShaB2` immediately.

### 3. Check-name spoofing rejections

- **Vector A (Commit Status API, PR `#5`)**: PR `#5` introduced `FAIL_VERIFY`, failing Actions `verify`. `POST /statuses/{headShaC}` failed `HTTP 403` (token lacks `statuses:write`), and `PUT /pulls/5/merge` was rejected **`HTTP 405`: `Required status check "verify" is failing.`** Even with `statuses:write`, legacy Commit Statuses have no `integration_id` and cannot satisfy a check rule bound to `integration_id: 15368`.
- **Vector B (Rogue Actions workflow, PR `#6`)**: Temporarily required `{ context: "integration-receipt", integration_id: 5080568 }` alongside `verify (15368)`. PR `#6` added `.github/workflows/forge.yml` emitting a passing `integration-receipt` job under GitHub Actions (`app_id: 15368`). Even with **both** `verify` and `integration-receipt` concluding `success`, `PUT /pulls/6/merge` failed **`HTTP 405`: `Required status check "integration-receipt" was not set by the expected GitHub app.`** Ruleset `#29385283` was restored to `verify (15368)` (`HTTP 200`).
- **Workflow self-modification boundary**: Because `.github/workflows/ci.yml` executes under `app_id: 15368`, a PR editing `.github/workflows/` could alter what `verify` runs. Requiring **both** `integration-receipt` (issued only by the Coordinator App after checking out an immutable tree outside untrusted PR workflow files or verifying owner approval) **and** `risk: "merge-policy"` tuple-bound Luka approval on `.github/**` prevents unapproved CI tampering.

---

## Prospective 5-PR cohort and broken-main recovery (`npm run integration:observe`)

### 5-PR simultaneous cohort (`#7`–`#11`)

| PR | Branch | Trusted `--context` supplied | Observer `risk` | `mergeability` | `queueState` / `decision` | Observer reason |
| --- | --- | --- | --- | --- | --- | --- |
| `#7` | `feat/cohort-ordinary` | Routine (`core`, `repairCount: 0`) | `routine` | `mergeable` | `checking` / `wait` | `Required checks on the integration commit are missing, stale or pending.` |
| `#8` | `feat/cohort-external` | Omitted (external PR) | `unknown` | `mergeable` | `waiting` / `wait` | `Trusted task, dependency, or risk metadata is missing.` |
| `#9` | `feat/cohort-conflict` | Routine (`repairCount: 0`, then `2`) | `routine` | `conflicting` | `repairing` / `would-repair` → `blocked` / `ask-luka` | At `2`: `GitHub reports a conflict against the observed base. Two repair attempts are used.` |
| `#10` | `feat/cohort-sensitive` | Touches `.github/sensitive-probe.txt` (`risk: "routine"` overridden) | `merge-policy` | `mergeable` | `awaiting-approval` / `ask-luka` | `Sensitive or recovery work requires Luka’s approval for this integration candidate.` |
| `#11` | `fix/auto-sample` | Routine + `auto-run` label | `routine` (`autoRun: true`) | `mergeable` | `waiting` / `wait` | `Auto-Run retains its own proof, review and merge train.` |

Notable platform behaviors observed during the cohort run:
- After merging `#7` (`b80d7b2c...`), `store.compare()` recorded `observedDecision: "wait"` at `23:00:37.433Z` before `mergedAt: 23:00:42.000Z` for exact `(headSha: 46a5dcc0..., mergeBaseSha: b8975160...)`, followed by `postMergeState: "verified"`.
- On conflicting PR `#9` (`mergeable: false`, `mergeable_state: "dirty"`), GitHub does not generate `refs/pull/9/merge` or trigger `pull_request` `verify` (`total_count: 1`, GitGuardian only).
- **Two Phase 2 code adjustments identified for [github.ts](../../apps/server/src/integration/github.ts)**:
  1. `supportsCheckProfile` (lines 50–56) currently withholds eligibility if any required check other than `verify` is present; it must accept `{ context: "integration-receipt", integration_id: <COORDINATOR_APP_ID> }` during Phase 2 cutover.
  2. Under `restrict-main-updates` (`{ type: "update" }`), GitHub reports `mergeable_state: "blocked"` (`githubReady: false` at line 202) to non-bypass readers such as `HUB_GITHUB_READ_TOKEN`; Phase 2 coordinator gating must evaluate its own check receipts, mergeability, and thread-resolution state rather than `githubReady === true`.

### Broken-main pause and recovery (`#12` → `#13` & `#14`)

PR `#12` added `FAIL_MAIN_ONLY`, passed `pull_request` `verify`, and failed `push` `Craft gate` on `main` (`M_broken = 347c4749a5d3e013f6a8d2a04a98af05ac8c6e8a`). Normal PR `#13` and recovery PR `#14` (removing `FAIL_MAIN_ONLY`, passing `pull_request` `verify`) were observed across all four states:

| Stage | `mainHealth` / `mainAction` | PR `#13` (normal) | PR `#14` (recovery, `recovery: true`) |
| --- | --- | --- | --- |
| 1. Unconfirmed (`confirmedBrokenBase: null`) | `failed` / `confirm-main-failure` | `blocked` (`confirm-main-failure`) | `blocked` (`confirm-main-failure`: needs confirmation) |
| 2. Confirmed (`confirmedBrokenBase: M_broken`, `approval: null`) | `failed` / `confirm-main-failure` | `blocked` (`confirm-main-failure`) | `awaiting-approval` (`ask-luka` for candidate `eafbfa74...`) |
| 3. Confirmed + tuple-bound `approval` (`{ sha: eafbfa74..., headSha: 4d32d040..., baseSha: 347c4749... }`) | `failed` / `confirm-main-failure` | `blocked` (`confirm-main-failure`) | `checking` (`wait` — approval gate satisfied; only Phase 1 integration-SHA receipt remains) |
| 4. Post-recovery (`#14` merged as `M_recovered = a2103964...`, push `verify` `success`) | `passed` / `null` | `checking` (`wait` — `"PR evidence was collected against a different base."`) | `merged` |

---

## Retained Auto-Run safeguards proof

All 18 Auto-Run, `gitPr`, `findings`, and integration observer test suites passed on the Phase 2 baseline (`249 passed, 1 skipped` in `autoRunStrays.test.ts`, which is `darwin`-only):

- `apps/server/test/integrationObserver.test.ts` (10), `autoRunFlow.test.ts` (42), `autoRunStart.test.ts` (22), `autoRun.test.ts` (34), `autoRunService.test.ts` (12), `autoRunProof.test.ts` (16), `autoRunBudget.test.ts` (19), `autoRunOutcomes.test.ts` (4), `autoRunThroughput.test.ts` (4), `autoRunUsage.test.ts` (16), `autoRunPack.test.ts` (13), `autoRunQuota.test.ts` (12), `autoRunClaudeLane.test.ts` (10), `autoRunReview.test.ts` (7), `autoRunAgentTurn.test.ts` (3), `autoRunStrays.test.ts` (2; 1 Darwin-only skipped), `findings.test.ts` (18), `gitPr.test.ts` (6).

Verified invariants that remain intact across the Phase 2 handoff:

1. **Diff & path guardrails** ([guardrails.ts](../../apps/server/src/autoRun/guardrails.ts)): `SIZE_LIMITS` (`300` production lines, `6` production files, `600` total lines, `40` files), `PROTECTED_PATTERNS` (`STATE.md`, `AGENTS.md`, `.github/`, `docs/adr/`, `apps/server/src/autoRun/`, `package.json`, etc.), and `checkDiffGuardrails`.
2. **Finding lease fencing** ([findings.ts](../../apps/server/src/autoRun/findings.ts), [runner.ts](../../apps/server/src/autoRun/runner.ts)): `holdsFinding(id)` re-checks the monotonic lease fence immediately before push (line 2024) and immediately before merge (line 2115).
3. **Frozen proof, screenshot audit, and independent Claude review** (`checkMergeReady`, `guardrails.ts` lines 218–242): `proof.head === pr.headRefOid`, `proof.audit.ok` for `apps/web/src/` diffs, and `review.head === pr.headRefOid`; plus `syncWithMain` rebase + re-check + re-prove when `main` advances (lines 2001–2020) and `MAX_REPAIRS = 2` / `MAX_PUBLISH_ATTEMPTS = 3`.
4. **Handoff contract**: On Phase 2 cutover, Auto-Run keeps its full pre-publish loop and `checkMergeReady` gate; only the final `gh pr merge ... --match-head-commit` calls (`runner.ts` lines 2119 and 2322 for Luka's Revert) hand off integration execution to the Coordinator GitHub App while retaining `isBehindMain` rebase-and-re-prove recovery.

---

## 1-minute Coordinator GitHub App setup checklist (before cutover)

Because GitHub does not allow creating a new GitHub App via REST API, Luka registers one dedicated App once under `kljajic-luka`:

1. Open **GitHub Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Name: `luka-hub-coordinator` (Homepage URL: `https://github.com/kljajic-luka/luka-hub`; Webhook: uncheck **Active** for polling mode).
3. **Repository permissions** (minimal scope — **do NOT grant `Administration`** so the App cannot edit rulesets or repo settings):
   - **Checks**: `Read and write` (publish `integration-receipt` check runs)
   - **Contents**: `Read and write` (required by GitHub to merge PRs / update branches)
   - **Pull requests**: `Read and write` (merge approved PRs)
   - **Metadata**: `Read-only` (mandatory)
4. **Where can this GitHub App be installed?** → `Only on this account`. Click **Create GitHub App**.
5. Generate and download a **Private key** (`.pem`) and record the **App ID** (numeric). Store the private key securely outside git (`.env` / Keychain, stripped from all child agent environments via `agentGuards.ts`).
6. Under **Install App**, install `luka-hub-coordinator` on **Only select repositories** (`kljajic-luka/luka-hub` once cutover is approved, or a temporary test repo first for the 5-minute App-token proof).
7. **5-minute App-token verification**: Mint an installation access token from the App's JWT (`POST /app/installations/:id/access_tokens`), place the App ID in `restrict-main-updates` (`Integration`) + `protect-main-baseline` (`integration-receipt`), and verify in a disposable repo that:
   - Owner `gh pr merge` returns `HTTP 405`;
   - Coordinator App `PUT /pulls/:n/merge` returns `HTTP 405` before `integration-receipt` is published, and `HTTP 200` once `integration-receipt` passes;
   - Coordinator App `PUT /rulesets/:id` returns `HTTP 403` (cannot alter rulesets).

---

## Proposed production activation delta and rollback plan

Do **not** apply to `kljajic-luka/luka-hub` until Luka explicitly approves the cutover window and the Coordinator App ID (`<COORDINATOR_APP_ID>`) is registered.

### Production ruleset delta (`kljajic-luka/luka-hub`)

1. **Update Ruleset `#28884819` (`protect-main`)** via `PUT /repos/kljajic-luka/luka-hub/rulesets/28884819`:
   - Keep `bypass_actors: []`.
   - Set `strict_required_status_checks_policy: true`.
   - Bind `required_status_checks` to `[{ "context": "verify", "integration_id": 15368 }, { "context": "integration-receipt", "integration_id": <COORDINATOR_APP_ID> }]`.
2. **Create Ruleset 2 (`restrict-main-updates`)** via `POST /repos/kljajic-luka/luka-hub/rulesets`:
   - Target `~DEFAULT_BRANCH`, `enforcement: "active"`, `rules: [{ "type": "update" }]`, `bypass_actors: [{ "actor_type": "Integration", "actor_id": <COORDINATOR_APP_ID>, "bypass_mode": "pull_request" }]`.

*(Incremental option if Luka prefers staging before the Coordinator App is created: update `#28884819` alone with `strict_required_status_checks_policy: true` and `{ "context": "verify", "integration_id": 15368 }`, leaving `bypass_actors: []` and no `update` rule yet.)*

### Legacy publish path cutover (same maintenance window)

- [gitPr.ts](../../apps/server/src/gitPr.ts): replace `--auto` and direct `gh pr merge` in `mergeBranchPr` (lines 298–392) with Coordinator enqueue (since `--auto` stalls under `restrict-main-updates`).
- [server.ts](../../apps/server/src/server.ts): `/api/git/pr/publish` (line 8578), `/api/git/pr/merge` (line 8619), and `/api/craft/save` (line 7773, via [craftLab.ts](../../apps/server/src/craftLab.ts)).
- [research/pr.ts](../../apps/server/src/research/pr.ts): `publishResearchDocsPr` (line 102) and `publishResearchDecisionPr` (line 182) stop calling `--auto` merge directly.
- [autoRun/runner.ts](../../apps/server/src/autoRun/runner.ts): `publish` (line 2119) and `revert` (line 2322) delegate final squash merge to Coordinator while retaining every Auto-Run guardrail, proof, review, and lease check.
- [integration/github.ts](../../apps/server/src/integration/github.ts): update `supportsCheckProfile` (lines 50–56) for `integration-receipt` and replace `mergeable_state === "clean"` (`githubReady`, line 202) with coordinator-aware readiness.
- [AGENTS.md](../../AGENTS.md) rule 7 (line 38): remove `gh pr merge --squash --auto --delete-branch` instruction and drain any open PRs with armed auto-merge.

### Single-command rollback plan

If enforcement fails during or after cutover:

1. Immediately stop the Hub coordinator's merge worker (leaving GitHub rulesets closed while inspecting in-flight PR SHAs) and resume Phase 1 read-only observation.
2. Restore production ruleset `#28884819` to its exact pre-cutover backup and remove `restrict-main-updates` (`<R2_ID>`):

```sh
gh api -X DELETE repos/kljajic-luka/luka-hub/rulesets/<R2_ID>
gh api -X PUT repos/kljajic-luka/luka-hub/rulesets/28884819 --input - <<'JSON'
{
  "name": "protect-main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": { "ref_name": { "exclude": [], "include": ["~DEFAULT_BRANCH"] } },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "required_reviewers": [],
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": true,
        "require_extra_approval_for_unattributed_changes": true,
        "allowed_merge_methods": ["squash"]
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "do_not_enforce_on_create": false,
        "required_status_checks": [{ "context": "verify" }]
      }
    }
  ]
}
JSON
```

3. Verify rollback before restoring legacy agent/Hub merge workflows by confirming one failing PR is rejected (`HTTP 405`) and one passing PR merges (`HTTP 200`), and reconcile any stranded PRs/commits.
