# 0019. Native Mac app wrapper (`Luka Hub.app`)

- Date: 2026-12-07
- Status: Accepted
- Deciders: Luka (4 interactive answers), Antigravity

## Context

Luka wants to launch and quit Luka Hub cleanly as a native Mac app (`/Applications/Luka Hub.app`) without managing Terminal windows, while keeping its local `http://127.0.0.1:3001` endpoint running whenever the app is open (so Safari or Tailscale access still works during a session) and stopping the server cleanly on `Command + Q`.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | App wrapper | **Native Swift + AppKit + `WKWebView`** (`apps/mac/Sources/main.swift`), compiled locally with `swiftc` via `npm run build:mac` (~2 MB, zero Electron or Rust dependencies). |
| 2 | Window & quit lifecycle | **Standard Mac lifecycle:** clicking red X (or `Command + W`) hides the window so background agent runs keep executing, clicking the Dock icon reopens it, and `Command + Q` quits the app and stops the local server on `127.0.0.1:3001`. |
| 3 | Active-run guard on quit | **Confirm when busy:** on `Command + Q`, probe `GET http://127.0.0.1:3001/api/runs/active`; if any run has `status == "running"`, ask via a native `NSAlert` whether to keep running or quit and stop the server; otherwise quit immediately. |
| 4 | Location & install | Built and installed to **`/Applications/Luka Hub.app`** via `npm run build:mac` (`ops/build-mac-app.mjs`). |

## Consequences

- Double-clicking `/Applications/Luka Hub.app` ensures the server is running on `127.0.0.1:3001` with personal credentials (`CLAUDE_CONFIG_DIR="$HOME/.claude-personal"`, personal git identity, `HUB_WORKSPACE_ROOTS`, and Homebrew/local CLI `PATH`), writing logs to `.hub/server.log`.
- Quitting via `Command + Q` terminates the Node server cleanly (`SIGTERM`, with `SIGKILL` fallback after 2.5 s), freeing port `3001`.
- Optional environment overrides can be placed in `.hub/mac-app.env` (`KEY=value` lines) without editing app code.
