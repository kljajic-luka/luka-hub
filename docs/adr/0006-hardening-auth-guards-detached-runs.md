# 0006: Hardening after the v1 review (auth, agent guards, detached runs)

Date: 2026-12-06
Author: Claude Code (review requested by Luka)
Status: Accepted

## Context

A critical review of the v1 hub found seven problems that made it unsafe or unusable to test:

1. Open auth plus `Access-Control-Allow-Origin: *` let any website (or a DNS-rebinding domain) drive the agents on the host, which is effectively remote code execution.
2. Edit mode could run in the main checkout when a request had no thread.
3. Claude's final answer was lost; only the first step's narration was kept.
4. The spawned `claude` used the host's default `~/.claude`, which on a work-configured Mac is the company login.
5. Agents could commit with the global (work) git identity and could `git push` / use `gh`.
6. `agy` flags and the model name were guessed, not verified.
7. Locking the iPhone killed the SSE request and with it the running agent.

## Decision

- **Request boundary**: no CORS headers at all. Requests must carry an allowed `Host` (loopback, `*.ts.net`, `HUB_ALLOWED_HOSTS`); a present `Origin` must match it; `Sec-Fetch-Site: cross-site` is refused. Open mode (no token, no Tailscale user) admits only direct loopback clients with a loopback Host and no proxy headers.
- **Edit only in worktrees**: `resolveExecutionTarget` is the single place that turns a request into `{executionMode, cwd, gitIdentity}`. Edit without a thread is a 400, a repo without commits a 409, the Global Brain and stub agents are always ask.
- **Final text**: `finalTurnText(progress, done)` prefers the CLI's final result over accumulated step text, everywhere (adapters, server persistence, PWA).
- **Claude account isolation**: the adapter refuses to spawn unless `CLAUDE_CONFIG_DIR` is set and differs from `~/.claude`.
- **Agent guards** (`agentGuards.ts`): `pushInsteadOf` to a non-existent remote helper for every URL scheme, empty `GH_CONFIG_DIR`, GH/Cloudflare tokens stripped, `--disallowedTools` for push/gh/wrangler on Claude, and author/committer forced to the personal identity. Edit mode is refused without that identity.
- **agy probing**: parse `agy --help` once; refuse to run if `-p`/`--mode` or the configured modes are missing; pass optional flags only when listed; no default model.
- **Detached runs** (`RunManager`): `/api/chat/stream` starts a server-side run and pipes it to SSE. The client disconnecting only unsubscribes. Runs buffer events with sequence ids; clients reattach with `/api/runs/:id/stream?after=N`; Stop calls `/api/runs/:id/cancel`. Finished runs are kept 15 minutes, in memory.

## Options considered

- Keep CORS but restrict origins: rejected, the PWA is same-origin so CORS is unnecessary and the Host check is what stops rebinding.
- Rely on `--disallowedTools` alone for push protection: rejected, `agy` has no equivalent and Bash tool patterns are bypassable; the env-level git config applies to every child process.
- Persist runs in SQLite: deferred. In-memory is enough for one host; a server restart loses in-flight runs (the thread still has the user message).

## Consequences

- First use on a new host needs a one-time personal Claude login into `~/.claude-personal` and `PERSONAL_GIT_*` for Edit mode.
- Agents can commit in their worktree but only Luka can push or merge-and-push.
- If a future `agy` release renames flags, the Antigravity agent shows as unavailable with the reason instead of failing mid-run.
