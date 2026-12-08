# Autonomous improvement runs (ADR 0026)

While Luka is at work, each signed-in Google account (A1 to A3) runs Antigravity on **Gemini 4 Hydrogen (High)**. Each run picks one gap in Luka Hub, builds the fix, verifies it and commits it. The runner then pushes the branch, opens a PR labelled `auto-run`, waits for the `verify` CI check, and squash-merges.

## Run it

```bash
npm run auto-run                       # every signed-in account, in parallel, within today's cap
npm run auto-run -- --accounts 1       # only A1
npm run auto-run -- --dry-run          # stop before pushing; the worktree stays for a look
npm run auto-run -- --no-merge         # open PRs, leave merging to Luka
npm run auto-run -- --status           # today's runs
```

Schedule it for weekdays at 09:41 (Mac mini; add `--force` on another Mac):

```bash
npm run build && npm run setup:launchd -- --auto-run --install
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.luka.auto-run.plist
```

The job runs the CLI from this checkout's `apps/server/dist`, so keep the checkout on `main` and rebuild after pulling. Logs go to `~/Library/Logs/luka-auto-run.*.log`.

**Kill switch:** `touch .hub/auto-run/STOP` stops every new run until you delete the file.

## How a run works

1. The runner refuses to start if the kill switch is on, if `gh` isn't signed in as `kljajic-luka`, if `origin` isn't `kljajic-luka/luka-hub`, or if today's cap (default 3, `AUTO_RUN_DAILY_CAP`) is used up. An account paused after a quota pushback is skipped. A run stops if `gemini-4-hydrogen-high` isn't in that account's `agy models`.
2. Each account gets its own lane, so parallel runs don't pick the same gap: A1 **Day one**, A2 **Coming back**, A3 **On the phone**. Runs also write their topic to `.hub/auto-run/claims/<day>/` and read the other runs' claims there.
3. agy runs in a fresh worktree from `origin/main` (`.hub/auto-run/worktrees/<id>`), using the account's own `HOME`. The hub's agent guards apply, so the agent can't push or use `gh`. It commits, then writes `result.json` (type, slug, title, PR body, phone notice).
4. The runner checks the diff. It holds the run if it touches `STATE.md`, `AGENTS.md`, `CLAUDE.md`, `.github/`, `docs/adr/`, `ops/prompts/`, the auto-run code, auth, agent guards, `package.json` or lockfiles, `.env*` or `.hub/`; if it is over 800 lines or 40 files; or if it has no commits. It then runs `npm ci`, typecheck, lint, test and build in the worktree.
5. Publishing goes one run at a time. The runner rebases on `main`, and if `main` moved, it re-checks the diff and runs the checks again. It then names the branch `<type>/auto-<slug>-a<n>-<yyyymmdd-hhmm>`, pushes, and opens the PR. It waits up to 40 minutes for `verify` and squash-merges only when the merge gate passes. Last, it posts a receipt comment with the merge commit.
6. A run that stops is recorded as **held** (nothing pushed), **ready** (PR open, waiting for Luka) or **failed** in `.hub/auto-run/ledger.json`, with the reasons. Its files stay in `.hub/auto-run/runs/<id>/`: `prompt.md`, `agy.log`, `checks.log`, `result.json`.

## Not built yet

- The Morning Brief and phone receipts with a Revert button. For now, the receipts are the PR comments plus `--status`.
- Branch protection on `main`. GitHub reports `main` as unprotected, so the runner's own merge gate is the only thing that requires a green `verify`.
