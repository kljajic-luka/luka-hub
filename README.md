# luka-ai-hub

Personal multi-agent AI hub ("every project is one company") for **Luka** across **Laptop**, **iPad**, and **iPhone** over Tailscale HTTPS — unifying **Claude Code**, **Antigravity**, and multi-persona **Grok** with a decoupled Global Personal Brain (`~/luka-brain`) and isolated git worktree coding.

## Quick Start

```bash
cp .env.example .env
npm install
npm run build
npm run verify:host
npm run dev:server
```

Open `http://127.0.0.1:3001` locally (or `npm run dev:web` at `http://127.0.0.1:5173` during frontend dev). For always-on WSL2 + Tailscale Serve HTTPS + Mac Mini migration, see [docs/deployment-wsl2-tailscale.md](docs/deployment-wsl2-tailscale.md). To use the hub from your iPhone while the MacBook runs it, see [docs/phone-access.md](docs/phone-access.md) (`npm run setup:phone`). To keep voice notes recording while the iPhone is locked, install the small iPhone app: [docs/iphone-app.md](docs/iphone-app.md).

## Desktop App (Safari Dock App, Start/Stop by Hand)

On the MacBook, you can open **Luka Hub.app** directly from `/Applications` (no Terminal needed):

- **Start / Open:** Double-click `/Applications/Luka Hub.app` (starts `http://127.0.0.1:3001` in the background automatically if not already running, then opens the window; logs go to `.hub/server.log`).
- **Close window:** Click the red close button (or `Command + W`) to hide the window while background agent runs continue. Click the Dock icon to reopen it.
- **Quit & stop server:** Press `Command + Q` (asks for confirmation if an agent run is currently active, otherwise quits and stops port `3001` cleanly).
- **Rebuild after pulling changes:** Run `npm run build:mac` from this repo.

For manual Terminal development or a Safari Dock shortcut:

1. **Start the hub** on `http://127.0.0.1:3001` with personal credentials and registered repo roots:

   ```bash
   PATH="$HOME/.local/bin:$PATH" \
   CLAUDE_CONFIG_DIR="$HOME/.claude-personal" \
   PERSONAL_GIT_NAME='Luka Kljajic' \
   PERSONAL_GIT_EMAIL='luka.kljajic@outlook.com' \
   HUB_WORKSPACE_ROOTS="$HOME/Desktop/MaliRitam" \
   npm run dev:server
   ```

2. **Install as a Dock app (one-time)**: open `http://127.0.0.1:3001` in Safari → **File → Add to Dock…** → name it `Luka Hub`.
3. **Stop the hub**: press `Ctrl-C` in the terminal running `dev:server`, or run:

   ```bash
   lsof -tiTCP:3001 -sTCP:LISTEN | xargs kill
   ```

## Agents: Real vs Async Bridge (`$0` Extra Spend in v1)

| Agent | ID | Status | How it connects & boundaries |
| --- | --- | --- | --- |
| **Claude Code** | `claude` | **REAL** | Spawns unmodified `claude` CLI (`claude -p ... --output-format stream-json --verbose`) using Luka's personal login or `PERSONAL_ANTHROPIC_API_KEY` (all other `ANTHROPIC_*` / `CLAUDE_*` vars scrubbed). **Never** uses HireAI company credentials or stores Claude.ai OAuth tokens. |
| **Antigravity** | `antigravity` | **REAL** | Spawns `agy` CLI (flags verified via `agy --help` at startup, model only if `AGY_MODEL` is set; `ask` plan vs `edit` inside isolated `.hub/worktrees/<thread-id>` git worktrees) using Luka's two Google AI Pro accounts (A1, A3), one hub folder each, switched with one click when the active one runs low (ADR 0013, 0053). |
| **Grok Bot** | `grok` | **Off by default** (`HUB_GROK_BOT=on` turns it back on) | Custom Grok Bots have no public API. Supports named personas (`@grok-pm`, `@grok-critic`, `@grok-ops` + custom files in `BRAIN_DIR/personas/`), optional routine webhooks (`GROK_BOT_WEBHOOK_URL*`) with HMAC-SHA256 request signing (`GROK_BOT_WEBHOOK_AUTH_HEADER=hmac_t_v1` sending `X-Hub-Webhook-Signature: t=<unix>,v1=<hex>` keyed with `GROK_BOT_WEBHOOK_SECRET`, never sending the raw secret; signing is also the default when the variable is unset, and a named header such as `x-webhook-secret` sends the raw secret only when set explicitly), conditional GitHub drop-box polling (`HUB_DROP_REPO` / `HUB_DROP_GITHUB_TOKEN` via `ETag` / `If-None-Match` over `replies/<id>.md` with YAML frontmatter validation, SQLite consumed-ID tracking, and a loop cap: persona replies never trigger another persona and max 2 bot turns per user message), 1-tap **Copy Context-Packed Prompt**, and **Paste / Log Reply** directly into the thread. |
| **Grok Model** | `grok-model` | **Optional (`responses-api`)** | Calls `https://api.x.ai/v1/responses` with `XAI_API_KEY` (disabled unless key is set). |

## Architecture & Key Features

Looking for the code behind something? [docs/MAP.md](docs/MAP.md) lists where each responsibility starts.

- **Adaptive Monochrome Studio PWA (`apps/web`)**: Dark Graphite default + 1-tap Light Mode toggle across Desktop (`>= 1024px`), iPad (`768px–1023px`), and iPhone (`< 768px`, `100dvh`, safe-area padding, bottom sheets).
- **Company Hub**: `Global Brain` hero card (`~/luka-brain`) with manual Markdown-only `Sync Brain` + registered repo cards + 1-tap `+ Register` for discovered `.git` repos under `PROJECTS_ROOT`.
- **Two-Layer Context & Hybrid SQLite (`node:sqlite`)**: Raw multi-agent threads, messages, Grok requests, and usage telemetry persist locally in `.hub/hub.sqlite`, while clean Markdown (`STATE.md`, `ideas/`, `adr/`, `personas/`) lives in `~/luka-brain` and each project's `docs/`.
- **Honest Agent Status Bar & Decision Popover**: Shows real CLI statuses (`Ready`, `Pending`, `Rate-limited`, `Cooldown until HH:MM`, `Error`, `Unavailable`), session turn counts, merged context chars (`usedChars / maxChars`), personal host tools (`gh` as `kljajic-luka`, Cloudflare `wrangler`/MCP, `git`), and 1-tap Cross-Agent Handoff — **never** fabricated quota percentage bars.
- **Isolated Worktree Edit Mode & Diff Drawer**: `Edit` mode executes autonomously inside `.hub/worktrees/<thread-id>` on `hub/<slug>-<short-id>`, with inline file-change pills opening a Diff & Worktree Drawer (`Discard`, `Local Commit`, `Merge worktree → main`; strictly no auto-push).
- **Usage bars and model pickers**: the selected account's 5-hour and weekly usage sits above the composer (provider numbers only: `agy usage --json`, Claude Code's own rate-limit report), with Model and Thinking (`--effort`) pickers for Claude Code and Antigravity. See [ADR 0008](docs/adr/0008-subscription-usage-and-model-pickers.md).
- **Local Voice Input**: tap-to-talk mic in every chat (⌘⇧Space on Mac); the hub transcribes on the host with whisper.cpp (`medium.en`, Metal), and the text fills the composer for review. No cloud, no account quota. Setup: [`docs/voice-input.md`](docs/voice-input.md).
- **1-Tap Captures, 2-Step Chains & `⌘K` Palette**: In-thread `Hand off →`, `Save Idea`, `Draft ADR`, `Update STATE`, `Copy for Grok`, pause-for-review 2-step chains, and `⌘K` / mobile `+` Quick Action Sheet.

## Security & Tailscale Serve Auth

- Binds `127.0.0.1` by default.
- Over Tailscale (`tailscale serve --bg http://127.0.0.1:3001`), authenticates via the `Tailscale-User-Login` header matching `TAILSCALE_ALLOWED_USER`, trusted only on a loopback socket with the `tailscale serve` markers (`*.ts.net` Host, Tailscale-address last `X-Forwarded-For` hop); a deliberate local process can still forge these, so `HUB_TOKEN` is the hard guard — no `localStorage` bearer-token prompt required on iOS/iPadOS Safari.
- `HUB_TOKEN` remains available as an optional fallback in Inspector -> Usage -> Auth for non-Tailscale local dev.
- With no `HUB_TOKEN` / `TAILSCALE_ALLOWED_USER` the hub is in open mode: only direct local clients (loopback socket and Host, no proxy headers) are let in. Requests with a foreign `Host` (DNS rebinding) or a cross-site `Origin` are refused with 403; there is no wildcard CORS. Add extra hostnames with `HUB_ALLOWED_HOSTS`.
- Claude runs only with an isolated `CLAUDE_CONFIG_DIR` (e.g. `~/.claude-personal`), never the host's default `~/.claude`.
- `HUB_ALWAYS_EDIT=true` (default): every turn runs in Edit with full permissions: Claude `bypassPermissions`, Antigravity `--dangerously-skip-permissions` ("turbo"). The Ask/Edit toggle is replaced by a "Full access" label. Set `HUB_ALWAYS_EDIT=false` to bring Ask back.
- Edit mode always runs in the thread's worktree and needs `PERSONAL_GIT_NAME` / `PERSONAL_GIT_EMAIL` (or a personal repo-local identity). Agents cannot push or use `gh`/Cloudflare credentials.
- Agent runs live on the server: locking the iPhone or closing the PWA does not stop them. The PWA reconnects and replays the run; Stop cancels it on the server.

See [ADR-0001](docs/adr/0001-architecture.md), [ADR-0003](docs/adr/0003-hub-v1-design-decisions.md), [ADR-0004](docs/adr/0004-ux-ui-design.md), [ADR-0005](docs/adr/0005-review-amendments-telemetry-worktrees-brain-sync.md), and [docs/ui-spec.md](docs/ui-spec.md) for the complete architectural record.
