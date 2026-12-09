# Autonomous improvement runs (ADR 0026, ADR 0027, ADR 0028, ADR 0032, ADR 0033)

While Luka is at work, each signed-in Google account (A1 to A3) runs Antigravity on **Gemini 4 Hydrogen (High)**. Each run claims one finding from the hub's finding queue (a problem Luka marked or the QA kit saw), writes a test that fails today because of it, builds the fix and commits it. The runner then proves the change itself (the test fails on `main` and passes on the change), pushes the branch, opens a PR labelled `auto-run`, waits for the `verify` CI check, has Claude review the whole diff, and squash-merges only when all of that holds. Anything less leaves the PR open for Luka (ADR 0032).

Auto-runs are paused (kill switch on) until Luka turns them off. With an empty finding queue, Start does nothing.

Since ADR 0027, the hub server owns the runner (`AutoRunService` in `apps/server/src/autoRun/service.ts`) so the Mac and iPhone apps can watch, stop, steer, discard and revert runs live.

## Supervisor (Mac and iPhone)

- **Header pill and sheet:** A pill in the top bar next to the usage pill shows one line across A1 to A3 ("3 building", "A2 needs you", "2 merged today"). Tapping it opens the supervisor (a bottom sheet on phones, a right-side sheet on wider screens) with one card per account (its claimed finding, topic, acceptance test, live `now` step, phase, elapsed time, files touched), Start all, Stop all, per-account Pause/Resume, today's cap, the finding queue (below) and the kill switch.
- **Go inside:** Each run creates a hidden hub thread on the Luka Hub repo workspace (`threads.auto_run_id`) whose worktree is the run's worktree. Opening a run shows the activity panel, phase track, file chips, narrator, What's happening card and `/btw`. Auto-run threads are kept out of the regular thread lists; `/api/chat/stream` and normal git edits refuse them so turns cannot bypass the guardrails.
- **Diff budget, repairs and the merge queue (ADR 0028):** Each working card shows the run's diff against `main` as a thin meter ("120 of 300 production lines · 2 of 6 files · 340 of 600 in total", amber from 80 percent of any limit), the repair turn the runner sent it on ("Repair 1 of 2: Fixing a red check: npm run lint failed"), and its place in the publish queue in the now line ("Next in line to merge"). The now line is the newest of the narrator's sentence and the agent's last step.
- **Token budget and quota (ADR 0032, slice 3):** A working card also shows the running turn against its ceilings ("212k of 900k input · 31k of 130k output · 74 of 200 tool calls"), with a tick where the report's target for a fix sits, amber from 80 percent of a ceiling. An idle card shows what is left in its account's limiting Gemini window ("41% of the weekly Gemini window left") or, under 20 percent, "Waiting for quota". A finished run's receipt says what its turns used and how far the account's windows moved while it ran.
- **Today / Yesterday timeline and Revert:** Finished runs appear with their reasons, PR link, a receipt (diff size, repairs, and the run's screenshots as a strip that opens a lightbox), and **Discard** (removes a kept worktree) or **Revert** (for merged runs: opens a revert PR labelled `auto-run`, waits for `verify`, and squash-merges under the same merge gate).
- **Notifications and Morning Brief:** ntfy pushes only on a run that needs Luka (`ready` or `failed`) plus one calm batch summary when a batch finishes (linking to `/?autoRuns=1`). The 07:15 Morning Brief includes an **Auto-runs** section covering the last 24 hours and any paused accounts.

## The finding queue (ADR 0032, slice 2)

Runs no longer choose their own topic. Each run claims one real, de-duplicated finding, and the merge gate still decides whether its fix is proved.

- **Where findings come from.** (1) **This got in my way:** the flag in the header on every screen. Luka writes a line; the hub adds the screen, the width and the theme (`POST /api/findings/friction`). (2) **The QA kit's sweep of main:** before a batch claims anything, the runner checks out `origin/main` in `.hub/auto-run/sweep/tree` (dependencies cloned, a fresh build), runs `ops/qa/shots.mjs --no-fail` on it and turns `shots.json` into findings: console errors and HTTP errors become `vitest` findings; overflow and contrast issues become `browser` findings, which stay queued and ranked but are not claimed until browser proofs exist (slice 4). The sweep is skipped when `main` has not moved since the last one (`.hub/auto-run/sweep.json`), and a failed sweep never blocks the batch.
- **One finding per problem.** Findings live in the hub's SQLite file (`findings`, `finding_observations`, `apps/server/src/autoRun/findings.ts`). The canonical key is (journey, normalized action, state class, invariant family) with a unique index: the route with ids removed, the note or issue with numbers, ids and punctuation removed, the state (`any`, `phone`, `desktop`, a theme) and the invariant (`friction`, `console-error`, `http-4xx`, `http-5xx`, `no-horizontal-overflow`, `contrast-aa`). A second sighting adds an observation and raises the frequency; it never adds a finding. Luka's notes are keyed by their words, not the device.
- **Ranking.** Eligible findings are claimed by `impact x frequency x confidence / effort` (frequency counts up to 10 sightings), then oldest first. Luka's notes start at impact 4, confidence 5, effort 3; the QA kit's at 3, 4 to 5, 1 to 2.
- **The claim.** `startBatch` claims one finding per free slot in one write transaction (`BEGIN IMMEDIATE`) on the shared SQLite file, so the hub and the CLI fallback never claim the same finding. A claim carries a 3-hour lease (renewed on every run update) and a fencing token that grows on every claim. A finding whose lease expired can be claimed again with a new token; the runner checks its token before it pushes and before it merges, so a run that lost its claim stops there (held, or its PR left for Luka). A slot with nothing to claim does not start; there is no fallback topic.
- **What a run's end does to its finding.** Merged resolves it. A merged revert marks it `reverted`. `main` already passing the proof resolves it. A PR left open (or closed without merging) and a held run (no change, oversize, could not reproduce) send it to Luka (`needs-luka`) with the reason. A run that broke or was stopped before pushing gives it back to the queue; after 3 such runs it goes to Luka. A steer on a finished run takes its finding back if nobody else has it.
- **Tombstones and Luka's calls.** `resolved`, `declined` and `reverted` findings stay: a matching sighting adds an observation and changes nothing. A new finding on the same journey and action as a declined one, or one marked as reversing it, goes to Luka instead of the queue, and so does a finding that would add a permanent control, change a default, delete data, change what a feature means or is a matter of taste. The prompt lists declined findings on the same route and tells the agent to stop with "Needs Luka:" in those cases.
- **In the supervisor.** Each card shows its run's finding; an idle card says what Start would claim. The **Finding queue** section shows the counts, the QA kit's last sweep, the next findings (Decline) and the ones that wait for Luka (Queue again, Decline). `npm run auto-run -- --status` prints the counts too.

## Budgets, usage and quota (ADR 0032 slice 3, ADR 0033)

- **What is counted.** agy's stream reports usage on every model call and a final counter that is cumulative for the whole conversation. A turn's own cost is the sum of its steps (`usage.ts`), so a repair turn that resumes the conversation is never counted twice; on the seven 2026-12-08 runs that logged usage, the steps added up to the final counters every time. Each ledger record keeps, per turn and in total: uncached input, output (thinking is listed apart but counted inside output), cache reads (shown, never charged to a budget), tool calls and time, with the model and effort. `usage_events` gets `input_tokens` and `output_tokens` too.
- **Stage ceilings (`budget.ts`).** Agent turn: 900k input, 130k output, 200 tool calls, 45 minutes. Repair turn: 450k, 65k, 120, 20 minutes, but never more than what is left of the attempt envelope of 1.2M input and 170k output (a repair needs 100k and 15k left, or the run is held with "no budget is left for a repair"). Wrap-up turn: 60k, 10k, 30, 10 minutes. The four local checks 20 minutes per script, one proof run 10 minutes, the Claude review 10 minutes. A steer from Luka starts a new attempt. These start at about 1.3 times the worst turn measured on the 2026-12-08 runs, because the report's own envelope (160k and 24k) is 2 to 7 times below what those runs used. The report's targets (90k input, 14k output, 35 tool calls for a fix) are shown next to the ceilings and never stop anything. The numbers live in `apps/server/src/autoRun/`, which an auto-run cannot edit.
- **What a stop becomes.** The agent turn is stopped at the step that crosses a token or tool-call ceiling (and at the time ceiling). The runner then looks at what the run proved, with checks that spend no model tokens (`triageBreach`): (a) no valid red test frozen: the finding goes back to the queue ranked lower (effort plus one, at most 9) and the worktree is removed; (b) a red test that the change does not turn green: held with its worktree and the finding goes to Luka; (c) the proof, the size limits and the four checks hold: one short wrap-up turn writes `result.json` (or none is needed when it already exists), then proof, CI and review decide as always. Every stop raises the finding's effort by one, so an expensive finding sinks, and after 3 stops it goes to Luka. Every stop also carries a cost autopsy: the tool calls by kind, the files it read most, and its last step ("201 tool calls (read_file 90, run_command 60); read most often: read_file src/App.tsx x9; last step: run_command npm test.").
- **Quota per account.** Before a slot claims, the runner runs `agy usage --json` with that slot's own `HOME` (read-only, no model turn) and takes the smallest share left across the Gemini group's weekly and 5-hour windows. A slot under 20 percent does not start ("the Gemini Models weekly window has 13% left (a run needs 20%), it resets ..."); the other slots still claim. An account whose usage cannot be read starts anyway and the log says so. The reading before and after each run is on its ledger record. The pause after a Google pushback is unchanged and is checked first.
- **The fixer pack (`pack.ts`).** From the fresh worktree, with no model call, the runner maps the finding's route, query keys and words to files and exported symbols (with line ranges), the handler when the route is an API route, one neighbouring test (the test that imports the file) and one or two ADRs, and puts that under "Where to look" in the prompt. The prompt puts the instructions every run shares first and this run's paths, finding, pack and PR list last. The task part is capped at 16,000 characters, about 4,000 tokens at 4 characters per token (a rule of thumb; agy's counts after the turn show how close it is). The pack is about 300 tokens on this repo. The shared instructions are about 3,100 tokens, above the report's 1k preamble target. The prompt no longer asks a routine fix to read `STATE.md`: only a finding about something Luka decided or left open searches it, by range.
- **Measuring past runs.** `node ops/auto-run-usage.mjs [--state <.hub folder>]` prints tokens, tool steps, time, repairs and outcome per run from each run's `agy.log` and the ledger, against the report's envelope. It only reads, so it is safe on the live `.hub`.

## Stop and Steer

- **Stop:** Sends `SIGTERM` to `agy`'s whole process group and `SIGKILL` after 5 s (`agentTurn.ts`), then waits for the group to exit. The worktree and commits stay so Luka can steer or discard. During publishing (`git push`, `gh pr create`, `gh pr merge`), Stop is never called mid-command: it waits for the active step and checks between steps, so nothing is ever half-merged (an already-opened PR becomes `ready`). Stopping during the CI wait ends the wait right away.
- **Steer:** Interrupts a live run in `preparing`, `building`, or `checking` (or resumes a `held`, `stopped`, or `failed` run that still has its worktree and conversation) and runs `agy --conversation <id>` on the same account in the same worktree with Luka's message. If resume fails, it falls back once to a fresh conversation with a handoff brief. Steered runs go through the same diff guardrails, local checks and merge gate, and stay on their claimed finding (the proof is frozen for it).

## Kill switch and daily cap

- **Kill switch:** Turning on the kill switch in the supervisor (or `touch .hub/auto-run/STOP`) stops every live run and blocks new ones until turned off. Turning it off only allows new runs.
- **Daily cap:** Default 3 real runs per day (`AUTO_RUN_DAILY_CAP`, valid 0 to 15). Dry runs do not count against the cap. The cap can be changed from the supervisor; that setting is saved in `.hub/auto-run/ledger.json` and wins over `AUTO_RUN_DAILY_CAP`.

## Update the hub from the app (ADR 0028)

When auto-runs (or anyone) merge into `main`, Home shows **N improvements merged since this version** with the PR links and **Update now**. The hub pulls fast-forward only, runs `npm ci` only when the lockfile changed, builds, and restarts under its supervisor: the Mac app starts the new server when it exits with code 75, and launchd (KeepAlive) does the same on the Mac mini. Open pages reload on their own; the iPhone app is a web view of the same page. A failed build puts the checkout back and keeps the running version. The log is `.hub/update.log`.

The button waits while auto-runs or chats are working, and refuses on a checkout that isn't a clean `main` or on a hub started by hand (nothing would start it again). When an update also changes `apps/mac` or `apps/ios`, the card says to rebuild that app (`npm run build:mac`, or reinstall from Xcode).

## Run it from the CLI

`npm run auto-run` asks the running hub (`POST /api/auto-runs/start`) so the app can watch and steer the batch. If the hub is unreachable or `HUB_AUTO_RUNS=off`, the CLI falls back to running the batch in its own process, and the hub displays those runs read-only from `.hub/auto-run/ledger.json`.

```bash
npm run auto-run                       # ask the hub; all signed-in accounts
npm run auto-run -- --accounts 1,3     # only A1 and A3
npm run auto-run -- --dry-run          # stop before pushing (worktrees stay in .hub/auto-run)
npm run auto-run -- --no-merge         # open PRs, leave merging to Luka
npm run auto-run -- --wait             # follow the batch from the terminal until every run finishes
npm run auto-run -- --local            # run in this CLI process even when the hub is up
npm run auto-run -- --cap 5            # daily cap for a local run (the hub uses its own cap)
npm run auto-run -- --status           # today's runs from the ledger
node ops/auto-run-usage.mjs            # what past runs cost (tokens, tool steps, time), read-only
```

Schedule it for weekdays at 09:41 (Mac mini; add `--force` on another Mac):

```bash
npm run build && npm run setup:launchd -- --auto-run --install
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.luka.auto-run.plist
```

The job runs the CLI from this checkout's `apps/server/dist`, so keep the checkout on `main` and rebuild after pulling. Logs go to `~/Library/Logs/luka-auto-run.*.log`.

## Server routes

All routes live in `apps/server/src/autoRun/routes.ts` behind the hub's `/api/*` auth (loopback only unless `HUB_TOKEN` or `TAILSCALE_ALLOWED_USER` is set).

- `GET /api/auto-runs`: current state snapshot (accounts, cap, kill switch, today/yesterday runs). Returns `{ "enabled": false }` when `HUB_AUTO_RUNS=off`.
- `GET /api/auto-runs/stream`: SSE stream emitting `state` snapshots and `ping` heartbeats.
- `POST /api/auto-runs/start`: start a batch (`{ accounts?, dryRun?, noMerge? }`).
- `POST /api/auto-runs/stop-all`: stop every live hub-driven run.
- `POST /api/auto-runs/seen`: mark finished runs seen (`{ ids }`).
- `POST /api/auto-runs/:id/stop`: stop one live run.
- `POST /api/auto-runs/:id/steer`: steer a live or finished run (`{ message }`).
- `POST /api/auto-runs/:id/discard`: remove a finished run's worktree and local branch.
- `POST /api/auto-runs/:id/revert`: start a revert PR for a merged run.
- `PUT /api/auto-runs/accounts/:slot/pause`: pause or resume an account (`{ hours? }` or `{ resume: true }`).
- `PUT /api/auto-runs/kill-switch`: toggle the kill switch (`{ on }`).
- `PUT /api/auto-runs/cap`: set today's daily cap (`{ cap }`, 0 to 15).
- `GET /api/auto-runs/:id/shots/:file`: one of the run's screenshots (PNG files in `runs/<id>/shots` only).
- `GET /api/findings` (`?status=queued,needs-luka`), `GET /api/findings/:id` (with its newest observations): the finding queue. These work with auto-runs off too.
- `POST /api/findings/friction`: "This got in my way" (`{ note, route, view?, width?, theme? }`); 201 for a new finding, 200 for another sighting.
- `POST /api/findings/:id/decline` (`{ reason? }`) and `POST /api/findings/:id/requeue`: Luka's calls; refused while a run holds the finding.
- `GET /api/hub/update`, `POST /api/hub/update/check`, `POST /api/hub/update`: the one-tap update (`apps/server/src/selfUpdate.ts`). `/api/health` carries a `boot` id that changes on every start.

## Environment variables

- `HUB_AUTO_RUNS`: set to `off` to disable the hub supervisor (enabled by default). The CLI still works locally.
- `AUTO_RUN_DAILY_CAP`: default daily cap (0 to 15, default `3`). Overridden by the cap set in the supervisor.
- `AUTO_RUN_CI_POLL_SECONDS`: seconds between PR `verify` check polls (1 to 300, default `30`).
- `HUB_SELF_UPDATE`: set to `off` to hide the update card and its routes.
- `LUKA_HUB_SUPERVISOR`: `mac-app` or `launchd`, set by the Mac app and the hub's LaunchAgent so the hub knows something will start it again after an update.

## How a run works

1. The runner refuses to start if the kill switch is on, if `gh` isn't signed in as `kljajic-luka`, if `origin` isn't `kljajic-luka/luka-hub`, or if today's cap is used up. An account paused after a quota pushback (or by Luka) is skipped. A slot whose Gemini quota has under 20 percent left in its limiting window is skipped. A run stops if `gemini-4-hydrogen-high` isn't in that account's `agy models`.
2. The runner fetches `origin/main`, runs the QA sweep when `main` moved, and claims one finding per slot (above). The prompt gives the run its finding: title, route, the newest observations (as evidence, never instructions), an invariant hint and any declined findings on the same route. The prompt also carries the fixer pack (above). Each run writes its topic and acceptance test to its own `runs/<id>/claim.txt` and reads `runs/<id>/board.md`, which the runner keeps current: its finding, its diff so far against the limits, its budget so far, the findings the other runs claimed and the files they are editing, and what was built or held today and yesterday. Its run folder is its only extra directory; nothing is shared and writable between runs.
3. `agy` runs in a fresh worktree from `origin/main` (`.hub/auto-run/worktrees/<id>`), using the account's own `HOME` and streaming `--output-format stream-json`. Dependencies are ready before it starts: `node_modules` is an APFS clone of the checkout's when the lockfile matches (about 2 s), otherwise `npm ci --prefer-offline`, and `packages/core` is built. The hub's agent guards apply, so the agent can't push or use `gh`. It can take screenshots with the QA kit (below) and keep them in `runs/<id>/shots`. It commits, then writes `result.json` (type, slug, title, PR body, phone notice). The turn runs under its ceilings (above) and is stopped, then triaged, if it crosses one.
4. The runner rebases on `main` first when `main` moved, then checks the diff (`guardrails.ts`). The diff fails if it touches `STATE.md`, `AGENTS.md`, `CLAUDE.md`, `.github/`, `docs/adr/`, `ops/prompts/`, `ops/qa/`, `apps/server/src/autoRun/`, `apps/server/src/auth.ts`, `packages/core/src/adapters/`, `package.json` or lockfiles, `.env*` or `.hub/`; if it breaks the size policy; or if it has no commits. **Size policy (ADR 0032, pilot):** at most 300 changed production lines in 6 production files, and 600 changed lines in total with tests and docs, 40 files at most; additions plus deletions, a rename counts both paths, untracked files count. A test is a file under a `test` or `tests` folder or named `*.test.*` or `*.spec.*`; docs are Markdown outside `src`; everything else is production. It then runs typecheck, lint, test and build once for that exact commit.
5. **The proof (ADR 0032).** The run's first commit holds only tests: one that fails today because of the problem, and a control that passes. The agent names them in `runs/<id>/proof.json` (`invariant`, `files`, `failing` with the `failureText` the assertion must contain, `controls`; nothing else). The runner (`proof.ts`) checks the red commit changes only test paths, checks the proof files are byte-identical at head, then checks out `main` into a clean temporary worktree, adds the proof files from the red commit and runs them with Vitest's JSON reporter: the failing tests must fail with an `AssertionError` containing the `failureText`, the controls must pass. A file that does not load, a timeout, a skipped or missing test or another error is INVALID, not red. Then it runs the same files on a clean checkout of the head: everything must pass. Proofs run one at a time across all runs. The receipt (base, head and red commit, proof and environment hashes, both results, the controls, duration) is saved in `runs/<id>/proof/proof-receipt.json`, stored on the ledger record and summarized in a **Proof** section of the PR body. The pair runs again after every rebase; when `main` already passes a proof that failed on an earlier `main`, the run ends **held** as already satisfied (its PR, if any, is closed), with no merge and no credit. `{"untestable": "why"}` says no test can express the problem (a rendered page, a screenshot, native code): the PR then waits for Luka. `node ops/proof-replay.mjs` runs the same verifier on two real trees of the repo.
6. **Repair turns (ADR 0028).** A conflict with `main`, a red check, a failed guardrail, an edited proof file, a proof that does not pass on head, or a blocking review resumes the same agy conversation with the reason: the conflicting files, the last 40 lines of the failing check, the proof's verdict or the reviewer's findings. After the fix the whole gate runs again. After 2 repair turns that still fail, or when the attempt has too little budget left for another, the run is held with its worktree (or left `ready` when its PR is open).
7. Publishing goes one run at a time (the merge train). The runner rebases on `main` again if it moved, re-checks and re-proves, checks the finding's fencing token, names the branch `<type>/auto-<slug>-a<n>-<yyyymmdd-hhmm>`, pushes, and opens the PR, whose body names the finding (`## Finding`). Without a valid proof receipt for the pushed head it stops there: the PR stays open as `ready` with the reason. Otherwise it waits up to 40 minutes for `verify` on the pushed commit.
8. **Review and merge (ADR 0032).** When everything else holds, Claude Sonnet reviews the whole diff (`review.ts`): one chunk per file, a manifest the runner builds, the proof receipt and the red test, and it names a user-visible counterexample first and judges whether the red test captures the claimed problem. The answer must be one strict JSON object (`verdict`, `coveredFiles`, `findings`, `missing`, `counterexampleChecked`). A file counts as covered only if the runner delivered its chunk and the reviewer lists it. `block` with findings is a repair turn; anything else that is not a complete approval (an error, a timeout, bad JSON, missing coverage, `inconclusive`, no Claude, Claude's 5-hour quota under 30 percent, a diff too large for one review) leaves the PR `ready` with "Review did not run: <reason>". The merge gate (`checkMergeReady`) needs a receipt and a review approval for the PR's exact head; a new head invalidates both. It squash-merges with `--match-head-commit`. If `main` moved in the meantime, it rebases, pushes the same PR with `--force-with-lease`, re-proves, waits for `verify` and reviews again (up to 3 attempts). Last, it posts a receipt comment with the merge commit. A revert PR (Luka pressed Revert) needs neither proof nor review. The CLI fallback has no reviewer, so runs it drives never merge on their own.
9. Each phase (`preparing`, `building`, `checking`, `publishing`, `waiting-ci`, `reviewing`, `merging`) and final status (`merged`, `ready`, `held`, `failed`, `stopped`) is saved in `.hub/auto-run/ledger.json`. On hub startup, crash recovery kills orphaned `agy` process groups owned by the hub, reconciles any open PRs on GitHub, marks interrupted runs `stopped`, and prunes unowned worktrees. A run left `ready` settles once GitHub has decided its PR, at hub start and before each batch: merged becomes `merged` (so Revert works), closed becomes `stopped`, and its worktree and local branch go. Run files stay in `.hub/auto-run/runs/<id>/`: `prompt.md`, `board.md`, `claim.txt`, `agy.log`, `checks.log`, `result.json`, `proof.json`, `proof/` (Vitest reports and the receipt), `proof.log`, `pr-body.md` and `shots/`. Proof checkouts live in `.hub/auto-run/proof-trees/<id>/` only while a proof runs; crash recovery removes leftovers. The QA sweep's checkout lives in `.hub/auto-run/sweep/tree` only while it runs; its screenshots, `shots.json` and `sweep.log` stay in `.hub/auto-run/sweep/`.

## QA kit (ADR 0028)

Runs and Luka's own sessions use the same two tools, with no extra dependencies:

```bash
node ops/qa/shots.mjs --out /tmp/shots                     # Home at 1440, 390, 320 px, light and dark
node ops/qa/shots.mjs --route "/?autoRuns=1" --auto-runs   # the supervisor with sample runs
node ops/qa/shots.mjs --click-text "Rhythm" --reduced-motion --widths 390
node ops/qa/shots.mjs --help                                # every option, incl. --script and --serve
node ops/qa/checks.mjs                                      # typecheck, lint, test, build: one line each
```

`shots.mjs` builds the checkout if a source is newer than its build, boots a throwaway hub on a free port with its own temp state and sample data (a project repo with `STATE.md`, two threads, optionally three auto-runs), and drives headless Chrome over the DevTools protocol. It never touches the real `.hub` or port 3001.

Agent turns have no macOS keychain (their `HOME` is a Google account folder, ADR 0013), so every browser must start through `launchChrome` in `ops/qa/cdp.mjs`, which passes `--use-mock-keychain`. A plain Chrome launch there shows a "Keychain Not Found" dialog. agy starts each command in its own process group, so after every turn (and in crash recovery) the runner also stops orphaned processes still working in the run's worktree or run folder, and notes them in `agy.log`.

`checks.mjs` writes the full output to a log file and prints only the failing tail.

## Branch protection

The repository ruleset `protect-main` requires the `verify` check with strict status checks (the branch must be up to date), squash merges only and linear history. GitHub's classic branch protection API still reports `main` as unprotected because rulesets are a separate system. The runner's merge gate and the ruleset both have to pass.
