# Phase 5 Guide: Always-On WSL2 + Tailscale Serve HTTPS & Mac Mini Portability

References: `ADR-0003`, `ADR-0004`, `ADR-0005`, `docs/ui-spec.md`.

This guide covers running `luka-ai-hub` 24/7 on Luka's personal Windows/WSL2 PC today over Tailscale HTTPS (`https://<host>.<tailnet>.ts.net`), installing the PWA on iPhone/iPad Safari, syncing `~/luka-brain` with `kljajic-luka/luka-brain`, and migrating cleanly to the Mac Mini (Apple Silicon) later.

---

## 1. Strict Personal-Only Host Isolation

Before starting the server on any host:
- **GitHub (`gh` CLI)**: Authenticate strictly as `kljajic-luka` (`gh auth login`). Never log into HireAI / NebCore / NebGuard work accounts on this user profile.
- **Git Identity**:
  ```bash
  git config --global user.name "Luka Kljajic"
  git config --global user.email "luka.kljajic@outlook.com"
  ```
- **Claude Code (`claude` CLI)**: Sign in with Luka's personal Anthropic account (`claude`).
- **Antigravity (`agy` CLI)**: Sign in with Luka's single personal Google AI Pro account (`agy`). Never rotate across multiple Google accounts (Google APIs ToS 2(d)).

---

## 2. Windows + WSL2 Keepalive Setup (Today's Always-On Host)

1. **Disable Windows sleep** on AC power (`Settings -> System -> Power & battery` or `powercfg /change standby-timeout-ac 0`).
2. **Enable WSL2 keepalive (`vmIdleTimeout=-1`)**:
   Copy [`ops/wsl/.wslconfig.example`](../ops/wsl/.wslconfig.example) to `C:\Users\<YourWindowsUser>\.wslconfig`, then restart WSL from PowerShell:
   ```powershell
   wsl --shutdown
   ```
3. **Enable systemd inside WSL2**:
   In `/etc/wsl.conf`:
   ```ini
   [boot]
   systemd=true
   ```
   Restart WSL (`wsl --shutdown`) and enable user linger so background services stay alive:
   ```bash
   sudo loginctl enable-linger "$USER"
   ```
4. **Install Node 22 LTS + Build `luka-ai-hub`**:
   ```bash
   mkdir -p ~/projects ~/luka-brain
   # Clone or copy luka-ai-hub into ~/projects/luka-ai-hub
   cd ~/projects/luka-ai-hub
   cp .env.example .env
   ```
   Configure `.env` (minimum required for Tailscale Serve):
   ```dotenv
   HOST=127.0.0.1
   PORT=3001
   TAILSCALE_ALLOWED_USER=<your-tailscale-login-email-or-github-handle>
   TRUST_TAILSCALE_HEADER=true
   EXPECTED_GITHUB_USER=kljajic-luka
   BRAIN_DIR=~/luka-brain
   PROJECTS_ROOT=~/projects
   ```
   Build & install the systemd service:
   ```bash
   npm install
   npm run build
   npm run verify:host
   mkdir -p ~/.config/systemd/user
   cp ops/systemd/luka-ai-hub.service ~/.config/systemd/user/luka-ai-hub.service
   systemctl --user daemon-reload
   systemctl --user enable --now luka-ai-hub.service
   systemctl --user status luka-ai-hub.service
   ```

---

## 3. Tailscale Serve HTTPS + iPhone / iPad Safari PWA

1. Enable HTTPS certificates in your Tailscale Admin DNS settings (`MagicDNS` + `HTTPS Certificates`).
2. Inside WSL2 (or Windows host), expose the loopback hub over Tailscale HTTPS:
   ```bash
   tailscale serve --bg http://127.0.0.1:3001
   tailscale serve status
   ```
   - `tailscale serve` terminates TLS on `https://<host>.<tailnet>.ts.net` and proxies to `http://127.0.0.1:3001` with the verified `Tailscale-User-Login` header.
   - `apps/server` only trusts `Tailscale-User-Login` when the TCP socket is loopback (`127.0.0.1` / `::1`), the request carries the `tailscale serve` markers (`*.ts.net` Host, last `X-Forwarded-For` hop in 100.64.0.0/10 or fd7a:115c:a1e0::/48) and the user matches `TAILSCALE_ALLOWED_USER`. A plain `127.0.0.1` request with the header is not trusted.
3. **iPhone & iPad Verification Checklist**:
   - Open `https://<host>.<tailnet>.ts.net` in iOS/iPadOS Safari.
   - Confirm `/api/me` succeeds automatically with no `localStorage` bearer-token prompt.
   - Tap **Share -> Add to Home Screen** to install the standalone PWA (`manifest.webmanifest` + `/sw.js` Service Worker require Tailscale HTTPS).
   - Verify Safe Area insets (`100dvh`, `env(safe-area-inset-top/bottom)`), Dark Graphite + Light Mode toggle, Company Hub, Agent Status Bar, `Ask / Edit` worktree toggle, and Diff Drawer.

---

## 4. Private `kljajic-luka/luka-brain` GitHub Sync (Manual / User-Confirmed)

1. Initialize `~/luka-brain` as a git repo if not already initialized:
   ```bash
   cd ~/luka-brain
   git init -b main
   git add *.md ideas adr personas
   git commit -m "brain: initial personal brain seed"
   ```
2. When you are ready to create the private GitHub repo (explicitly confirmed by Luka):
   ```bash
   gh repo create kljajic-luka/luka-brain --private --source=. --remote=origin --push
   ```
3. From then on, use the **Sync Brain** button in the Company Hub or Brain tab (`POST /api/brain/sync` pulls & commits Markdown only — never `.env` or `.sqlite` — and requires explicit **Confirm Push** before pushing).

---

## 5. Mac Mini (16 GB Apple Silicon) Portability Checklist

When migrating from the Windows/WSL2 PC to the personal Mac Mini:
1. Create a dedicated personal macOS account (isolated from any work tools/accounts).
2. Install Homebrew, Node 22 LTS, `git`, `gh` (`kljajic-luka`), `claude`, `agy`, and Tailscale (`brew install --cask tailscale` or App Store).
3. Copy `~/luka-brain` (or clone `kljajic-luka/luka-brain`), `~/projects/`, and your `.env` + `.hub/hub.sqlite` if preserving local thread history.
4. Run `npm ci && npm run build && npm run verify:host`.
5. Install [`ops/macos/com.luka.ai-hub.plist`](../ops/macos/com.luka.ai-hub.plist) to `~/Library/LaunchAgents/com.luka.ai-hub.plist` (replacing `__HOME__` with `/Users/<you>`), then start with:
   ```bash
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.luka.ai-hub.plist
   tailscale serve --bg http://127.0.0.1:3001
   ```
