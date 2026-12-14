# Mac mini: 24/7 hub and morning brief (ADR 0024 Phase 1)

Phase 1 runs the hub around the clock on the Mac mini M6 with plain script collectors and a 07:15 morning brief. There is no LLM yet. The MacBook keeps its interactive hub with the watch loop off.

Moving in from the work MacBook (repos, hub database, Claude memory, accounts)? Start with [the migration runbook](ideas/2026-12-09-mac-mini-migration.md): it clones from GitHub, restores one encrypted carry file (`npm run carry`) and then continues here.

Every step below is something Luka runs himself on the Mac mini. The scripts only print and check settings; they never run `sudo`.

```bash
npm run setup:mac-mini            # print the steps, then check this Mac
npm run setup:mac-mini -- --check # check only, exit 1 on any failure (also over SSH)
```

## Decisions (2026-12-08)

| Topic | Decision |
|---|---|
| Power | `sudo pmset -a sleep 0 autorestart 1 womp 1` |
| FileVault | **On** (amended 2026-12-09; it was off with automatic login). Luka chose an encrypted disk. The cost: after a restart or power cut the Mac waits at the login window until Luka unlocks it once, then the hub (a LaunchAgent in that session, since Claude Code's login lives in the Keychain) starts. Automatic login is not available with FileVault on. A UPS still helps by avoiding the restarts. |
| Where it runs | `HUB_MORNING_BRIEF=true` in `.env` on the Mac mini only. |
| Phone push | A self-hosted **ntfy** server on the Mac mini, built from source and run under launchd, reached over Tailscale. |
| Brief actions | Approve / Edit / Reject **only record a verdict** (SQLite, for Phase 3 scoring). Nothing is written to any repo. |

## 1. Hub under launchd

```bash
npm ci && npm run build
npm run setup:launchd -- --install       # ~/Library/LaunchAgents/com.luka.ai-hub.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.luka.ai-hub.plist
npm run setup:phone                      # tailscale serve → https://<mac-mini>.<tailnet>.ts.net
```

The plist hard-codes `HOST=127.0.0.1`, `KeepAlive`, the personal `CLAUDE_CONFIG_DIR` and `HUB_MORNING_BRIEF=true`. `--install` refuses on anything but a Mac mini (ADR 0020: no auto-start on the MacBook). After a code update: `npm run build && launchctl kickstart -k gui/$(id -u)/com.luka.ai-hub`.

### Nightly project sweeps (ADR 0045, 0046)

The hub runs them itself at `HUB_SWEEP_TIME` (02:30), on wherever the brief runs (`HUB_COMPANY_SWEEPS=on|off` overrides). It needs the clone (`~/projects/MaliRitam`, or `HUB_MALIRITAM_DIR`), Xcode.app, `brew install xcodegen` and `xcodebuild -downloadComponent MetalToolchain`. A sweep the machine breaks is retried once after 10 minutes, then pushed as "Mali Ritam sweep broke" and filed as a hub finding. By hand: `npm run company -- sweep maliritam --force`; the log is `.hub/company/maliritam/sweep/sweep.log`. The old `com.luka.company-sweep.*` launchd job is removed by the hub when it takes over.

### Go on a project card (ADR 0045)

Go starts one Antigravity run at a time, at most 3 a day, on a fresh branch of the project's `main`: the project's `scripts/check.sh`, the QA tests, a screenshot diff with `main`, then a pull request. The hub merges only docs; a change to the app waits for your merge on GitHub, under that repo's own rules. It needs `gh` signed in as `kljajic-luka`, a git identity in the clone and a signed-in Antigravity account with quota. The auto-run kill switch (`.hub/auto-run/STOP`) stops these too, and `HUB_COMPANY_RUNS=off` keeps the card without runs. Each run's log is in `.hub/company/maliritam/runs/<id>/`.

### Quiet-hour updates (ADR 0046)

From `HUB_UPDATE_TIME` (01:30) for 45 minutes the hub installs what merged into `main`, once no chat turn, auto-run or sweep is running (`HUB_AUTO_UPDATE=on|off` overrides). After any update, `ops/update-watchdog.mjs` waits for the restarted hub to answer `/api/health` with its database open; if it does not within 3 minutes, the checkout goes back to the previous commit, is rebuilt and restarted. The 07:15 brief says what changed and offers **Roll back**. Files: `.hub/update/` (receipt, watchdog log), `.hub/update.log` (the build). Rolling back restores code, not the database.

## 2. Collector inputs

- **GitHub:** create a fine-grained PAT on `kljajic-luka`, scoped to the watched repos only, with read-only **Actions**, **Contents**, **Pull requests** and **Metadata**, valid for 90 days. Contents is for `STATE.md`: the drift check reads it from `main` on GitHub, so it never lags the Mac mini's checkout. Put it in `.env` as `HUB_GITHUB_READ_TOKEN`. Every poll sends `If-None-Match`, so an unchanged answer is a 304 that costs no rate limit. The token is stripped from every agent's environment.
- **Claude quota:** add the statusLine to `~/.claude-personal/settings.json`:
  ```json
  "statusLine": { "type": "command", "command": "node /path/to/luka-ai-hub/ops/claude-statusline.mjs" }
  ```
  It writes `rate_limits` to `.hub/claude-statusline.json`. The hub also uses the reading from its own last Claude run, whichever is newer. Nothing polls `/api/oauth/usage`.
- **Antigravity quota:** the active account's cached reading only; the loop never runs `agy`.
- **STATE.md:** (for a watched repo that still writes one; this repo generates its state, ADR 0068) `In flight` items whose PRs (`#N`, `PR #N`, `#2-#8`, branch names) are all merged, read from `main` on GitHub (`HUB_WATCH_STATE_REPO`, default the first watched repo). A bare `#N` or branch name means a PR in that repo; write `repo#N` or `owner/repo#N` for another watched repo.
- **Machine:** free disk, `kern.memorystatus_vm_pressure_level`, swap in use.

Observations go to `.hub/watch.sqlite`, one row per idempotency key: polling an unchanged state only refreshes `last_seen_at`.

## 3. Phone push (self-hosted ntfy)

ntfy's own docs say its server is **not supported on macOS** ("Only the ntfy CLI is supported on macOS… you can build and run it for development"). Luka chose a native build anyway (about 20-30 MB of RAM against a Docker VM's 0.5-1 GB), so the setup is:

1. Build the server from source following <https://docs.ntfy.sh/develop/> (Go toolchain). Put the binary somewhere stable, e.g. `~/.local/bin/ntfy`.
2. Write `~/.config/ntfy/server.yml`:
   ```yaml
   base-url: "https://<mac-mini>.<tailnet>.ts.net:8443"
   listen-http: "127.0.0.1:2586"
   cache-file: "/Users/<you>/.local/share/ntfy/cache.db"
   auth-file: "/Users/<you>/.local/share/ntfy/user.db"
   auth-default-access: "deny-all"
   # iOS instant delivery: ntfy.sh only gets a poll request (message id, body "New message"), never the text.
   upstream-base-url: "https://ntfy.sh"
   ```
3. Create a user for the phone and a token for the hub:
   ```bash
   ntfy user add --role=admin luka
   ntfy token add --label="hub" luka     # → tk_…  (HUB_PUSH_NTFY_TOKEN)
   ```
4. Run it under launchd and expose it on the tailnet only:
   ```bash
   npm run setup:launchd -- --ntfy --ntfy-bin ~/.local/bin/ntfy --install
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.luka.ntfy.plist
   tailscale serve --bg --https=8443 http://127.0.0.1:2586
   ```
5. In `.env` on the Mac mini:
   ```bash
   HUB_PUSH_NTFY_URL=http://127.0.0.1:2586
   HUB_PUSH_NTFY_TOPIC=morning-brief
   HUB_PUSH_NTFY_TOKEN=tk_…
   HUB_PUBLIC_URL=https://<mac-mini>.<tailnet>.ts.net
   HUB_PUSH_OPEN=app          # Open buttons open the LukaHub iPhone app, not Safari
   ```
6. On the iPhone: install the ntfy app, add the server `https://<mac-mini>.<tailnet>.ts.net:8443`, sign in as `luka`, and subscribe to `morning-brief`. Tailscale must be on.

Each push carries **Open brief**, which opens the hub at `/?brief=YYYY-MM-DD`, and **Approve**, which the phone POSTs to the hub through `tailscale serve`, so Tailscale identity auth applies. Edit and Reject happen on the card.

## 4. The brief

At 07:15 local time (or on the first tick after it, if the hub was down), the hub:

1. runs every collector once;
2. stores one brief for the date in `.hub/watch.sqlite`. A second run that day returns the same brief and never pushes twice;
3. writes `.hub/outbox/morning-brief-YYYY-MM-DD.md` (rewritten with the verdict once Luka gives one);
4. pushes once through ntfy. If the push fails, the error is shown on the card.

The brief's sections are: overnight dispatches (none until Phase 4), pull requests, CI on main, shadow picks (none until Phase 2), quota and the dispatch gate (closed above 60% weekly Claude use or when the Google account is low), what waits on Luka, and the machine. Third-party text such as PR titles is escaped and shown as plain text: no links and no remote images.

Useful endpoints (behind normal hub auth): `GET /api/morning-brief`, `POST /api/morning-brief/generate`, `POST /api/morning-brief/:date/verdict`, `GET /api/watch/status`, `POST /api/watch/collect`.

## 5. Reboot test

Restart (`sudo shutdown -r now`), unlock the Mac once at the FileVault login window, wait three minutes, then from another machine:

```bash
ssh <mac-mini> 'cd ~/projects/luka-ai-hub && npm run setup:mac-mini -- --check'
```

Every line should be ✓, and "Last boot" should show the new time.

**Phase 1 stop check (ADR 0024):** if the brief alone covers what Luka needs, stop here.
