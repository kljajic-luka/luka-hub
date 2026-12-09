# 0024. Mac mini local dispatcher: a deterministic loop that triggers the big agents

- Date: 2026-12-08
- Status: Accepted (Phase 1 built on `feat/mac-mini-phase-1`, 2026-12-08)
- Deciders: Luka (four rounds of interactive answers), Claude Code
- Input: deep research report "Mac Mini Local Agent Architecture" (43 pages, Serbian, produced from the prompt in `docs/ideas/2026-12-06-mac-mini-local-agent-research-prompt.md`). Findings summarized in `docs/ideas/2026-12-08-mac-mini-local-agent-research-findings.md`.

## Context

The 2026-12-06 brainstorm scoped the Mac mini agent as **propose only**: a watchdog and a cheap router that writes reports, never code. The research report backs that scope: on a 16 GB Mac mini M6, a resident 9B model is good at choosing, classifying, summarizing and packing context, and bad at real code work (Qwen3.5-9B scores 0.5% on Terminal-Bench 4.0).

Luka took it one step further. The small model must still never write, but it may **dispatch**: pick a task, write the brief, and start Claude Code on Opus 5.5 or Antigravity on Gemini Neon to do the work. The big agents write; the small one decides what is worth their quota. That closes the loop into a self-improvement loop: the hub's own backlog, failures and lessons become tasks that big agents carry out while Luka sleeps.

Luka also wants the loop to be **deterministic AI**: the same inputs always give the same decision, and the decision can be replayed and checked.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Hardware and model | The **Mac mini M6 16 GB** Luka already owns. One resident model, no swapping: **Qwen3.5-9B Q4_K_M GGUF** on **`llama-server` (llama.cpp ≥ 1.0)**, `127.0.0.1:11435`, `--ctx-size 32768 --parallel 1 -ctk q8_0 -ctv q8_0 --cache-ram 1024 --flash-attn on`, thinking off. Fallback if memory pressure leaves green: Qwen3.5-4B. Not Ollama (hidden 8 GiB cache, JSON-schema hang bug on MLX, 2026 CVEs). |
| 2 | Role | The local model is a **dispatcher**. It never edits a repo, runs a shell or calls GitHub. It ranks candidate tasks, packs context, chooses agent / model / effort from closed lists and drafts the brief. **Opus 5.5** (Claude Code) and **Gemini Neon** (agy) do the work. |
| 3 | Determinism | **Fixed flow + repeatable model.** A TypeScript state machine owns every step: `collect → score → pick → brief → gate → dispatch → verify → report`. The model only fills grammar-constrained JSON slots with closed enums, at `temperature 0`, a fixed seed, `--parallel 1`, pinned weights (SHA-256) and a pinned llama.cpp version. Each decision stores the input hash, prompt version, model hash and output, so it can be replayed. Any change to the model, prompt or runtime must pass the golden set before it goes live. The big-agent runs themselves are not deterministic; they are judged by checks that leave no room for argument (CI green, tests, diff size). |
| 4 | Task sources | All four: **STATE.md "Next" + ideas**, **red CI on `main`**, **lessons / repeated failures**, and **its own improvement ideas**. Text written by third parties (PR comments, issues, Dependabot bodies, web pages) is never a task source. CI logs enter a brief only as quoted, trimmed data. |
| 5 | Autonomy ramp | **Stage A, shadow + tap-to-run:** it logs what it *would* dispatch, and Luka can tap to run any pick. **Stage B, auto within the nightly budget, per source:** a source is promoted after 2 weeks with ≥ 70% of its picks ones Luka would approve and zero injection-test failures (STATE "Next" likely first, "own ideas" last). **Stage C, fully auto:** later, and only through a new ADR. |
| 6 | Budget | **Fixed: at most 2 Opus + 2 Neon runs per night**, as a hard counter in SQLite. Nothing dispatches when Claude weekly use is above 60% or the active Google account is low. Raise it only after measuring the real quota cost. |
| 7 | Results | Each run gets its own worktree on a `<type>/<slug>` branch and runs `npm run typecheck`, `lint`, `test` and `build`. It then **pushes the branch and opens a draft PR**. It never merges, never marks a PR ready and never touches `main`. Merging stays Luka's decision. |
| 8 | Google accounts | **Keep the ADR 0013 switcher, never automate it.** The dispatcher uses whichever account is active, never switches, and never polls all three accounts. |
| 9 | Morning brief | **07:15**, a **hub card + phone push** (iPhone app over Tailscale) with Approve / Edit / Reject, plus a copy at `.hub/outbox/morning-brief-YYYY-MM-DD.md`. It lists overnight dispatches, their draft PRs and check results, shadow picks waiting for a tap, quota, and decisions waiting on Luka. It is the only standing job; the collectors exist to feed it and the dispatcher, with no separate alerting job. |
| 10 | Containment | The dispatcher worker runs as an unprivileged macOS user `hubwatch` inside Anthropic `srt` with an explicit `denyRead` outside its folder, plus a `pf` egress anchor (loopback plus `api.github.com` for the poller only). The LLM gets zero tools, and every output is validated with Zod. The audit log is a JSONL file owned by Luka with `chflags uappnd`. Kill switch: `.hub/STOP_AGENT` (a hub button), checked before every step. Brief cards render with no remote images (CSP `img-src 'self'`). The big agents are started by the hub under Luka's user, as today; only the hub's dispatch endpoint can start them, never the worker directly. |

## Phase 1 decisions (2026-12-08, Luka's answers)

| # | Topic | Decision |
|---|---|---|
| P1 | Phone push | **Self-hosted ntfy** on the Mac mini, reached over Tailscale, with the ntfy iOS app. The free Apple ID can't use APNs. ntfy.sh only gets a poll request (message id), never the text. ntfy has no supported macOS server build, so it is **built from source and run under launchd** (about 20-30 MB of RAM), not in a Docker VM. |
| P2 | FileVault | **Off, with automatic login and a UPS.** Claude Code's login lives in the Keychain, so the hub is a LaunchAgent in a logged-in session that comes back unattended after a power cut. |
| P3 | Hub placement | The collectors and the brief run **only where `HUB_MORNING_BRIEF=true`** (the Mac mini). The MacBook keeps its interactive hub with them off. |
| P4 | Brief actions | Approve / Edit / Reject **record a verdict only** (SQLite verdict log for Phase 3 scoring). No repo writes. The push's Approve button posts the same verdict, but only while the brief is still pending, so a late tap never replaces a verdict given on the card. |
| P5 | STATE drift source (2026-12-08) | The drift check reads **`STATE.md` from the default branch on GitHub** (Contents API, ETag-cached), not the Mac mini checkout, so it never lags what is merged. The read-only PAT gains **Contents: read**. A bare `#N` or branch name in STATE.md means a PR in that repo (`HUB_WATCH_STATE_REPO`, default the first watched repo); other repos need `repo#N`. |

Phase 1 also settled the report defaults below: a fine-grained read-only PAT (`HUB_GITHUB_READ_TOKEN`, stripped from agent envs) with ETag polling every 5 minutes, and the `statusLine` quota file. Setup is in `docs/mac-mini.md`.

## Defaults from the report, not yet confirmed by Luka

- Tier 2 fallback for low-confidence picks: `claude -p --safe-mode --restricted --tools "" --model haiku --effort low --no-session-persistence --json-schema …` on the personal login, at most 10 a day. The flags exist in the installed CLI (2.1.339, checked 2026-12-08).
- GitHub access for the collectors: a fine-grained PAT (90 days) or a GitHub App, read-only on selected repos, polled every 5 minutes with ETag / `If-None-Match` (a 304 doesn't count against the rate limit). The dispatched big-agent runs push with Luka's existing `gh` login.
- Claude quota is read from a `statusLine` script that writes `rate_limits` to a local JSON file. Never poll `/api/oauth/usage`, which returns persistent 429 errors.

## Rollout

Every phase ends with a stop check. Stopping is a valid result.

1. **Phase 1, Mac mini + scripts, no LLM.** 24/7 setup (`pmset -a sleep 0 autorestart 1 womp 1`, SSH, Tailscale, a FileVault choice, one unattended reboot test). Hub under launchd. Read-only GitHub token, `statusLine` quota file, script collectors (CI, PRs, STATE.md vs merged PRs, quota, disk/memory). Morning brief card + push. *Stop if* the brief alone covers what Luka needs.
2. **Phase 2, local model + Stage A.** `llama-server` with Qwen3.5-9B; a 24 h memory soak with real `claude` and `agy` sessions running. `hubwatch` user, `srt`, `pf`, audit log, kill switch. Deterministic state machine plus the shadow dispatcher, with picks shown in the brief and tap-to-run. *Stop if* memory pressure leaves green or swap goes over ~500 MB (try 4B first), or if replaying the same input gives a different pick.
3. **Phase 3, golden set + scoring.** 45-50 historical cases (past tasks with the agent and effort they really needed, CI failures, STATE drifts) plus 5-10 injection samples. Two weeks of per-source scoring against Luka's taps. *Stop if* agreement stays under 70% or it keeps underrating hard tasks.
4. **Phase 4, Stage B.** Promote sources that pass. Worktree runner, draft PRs, nightly budget, kill-switch drill. *Stop if* the runs use more than ~5% of weekly quota for little merged value, or any provider warns or returns a 429.

## Consequences

- **ADR 0015 amended for dispatched runs only:** they push their branch and open a draft PR without being asked each time. Interactive sessions keep the old rule (push and open a PR only when Luka asks). `AGENTS.md` rule 7 needs a line for this once Phase 4 is built.
- **ADR 0020 decision 4 (no auto-start) applies to the MacBook.** On the Mac mini, the hub, `llama-server` and the worker start under launchd.
- The 2026-12-06 "propose only" scope still holds for the local model; it now covers starting big agents too, behind the gate, sources and budget above.
- **Injection risk is back on the table:** a dispatcher that can start a write-capable agent is the "lethal trifecta" the report warns about. Mitigations: trusted task sources only, quoted CI data, a closed-enum output, a draft PR as the furthest point, the budget, and the kill switch. "Red CI on main" and "own ideas" are the riskiest sources and get promoted last.
- **Terms risk.** The report says unmodified `claude -p` and `agy -p` in personal scheduled jobs are currently allowed. It also says Google's 2026-11-30 Antigravity terms ban automatic account rotation and parallel use of 2+ paid consumer accounts on one machine. Luka keeps the manual switcher (ADR 0013) and accepts that risk. Nightly Opus runs are heavier than "moderate automation"; the fixed budget keeps them modest. Both points come from the report and were not checked against the live terms pages.

## Open

- Stage C (fully auto) criteria: a new ADR when Stage B has run for a while.
- Tier 2 Haiku fallback: keep or drop?
- ~~Does the whole hub move to the Mac mini?~~ Settled for Phase 1 (P3): the MacBook keeps an interactive hub with the watch loop off.
- ~~FileVault on the Mac mini?~~ Settled (P2): off, with automatic login and a UPS. **Amended 2026-12-09: on.** See "Amendment" below.
- ~~Should STATE drift read the local checkout or GitHub?~~ Settled (P5): GitHub's default branch.

## Amendment 2026-12-09: FileVault stays on

Luka set the Mac mini up with FileVault **on** and decided to keep it, reversing P2. The hub is still a LaunchAgent in a logged-in session (Claude Code's login lives in the Keychain). Automatic login is not possible with FileVault on, so after a restart or power cut the Mac waits at the login window until Luka unlocks it once; the hub starts after that. An unattended reboot is therefore not a goal, and Phase 1's "unattended reboot test" becomes "restart, unlock, confirm the hub is back". Verified on the Mac mini during the migration audit (reboot, manual unlock, hub back). `npm run setup:mac-mini` now checks for FileVault on instead of off and no longer expects automatic login. The rest of P2's reasoning (the Keychain, the LaunchAgent) is unchanged.
