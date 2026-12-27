# Moving the personal setup from the work MacBook to the Mac mini

- Date: 2026-12-09
- Author: Claude Code (Sonnet 5.5), from Luka's request and answers the same day
- Status: prepared on `feat/new-mac-migration`; nothing has been removed from the work Mac
- Related: [ADR 0024](../adr/0024-mac-mini-local-dispatcher.md), [docs/mac-mini.md](../mac-mini.md) (the 24/7 setup this feeds into), [kickoff prompt](2026-12-09-mac-mini-migration-kickoff.md)

## Why this shape

Everything that matters is already on GitHub (the three repos, ADRs, `STATE.md`, lessons). Only a few things live nowhere else, and they are small: the hub database, the history files, the auto-run ledger and Claude's auto-memory. So the move is **clone from GitHub, restore one encrypted file, sign in again**. No cloning of disks, no iCloud for code, no copied logins.

Decisions (Luka, 2026-12-09):

| Topic | Decision |
|---|---|
| Unpushed work | Push every local-only branch to GitHub as a backup branch. **Done:** 9 MaliRitam branches pushed; the hub's slice 4 was pushed by its own session (PR #57, merged). |
| Hub history | Carry `hub.sqlite`, `turns.jsonl`, model and account settings, and the auto-run ledger (about 3 MB). Leave behind run logs, worktrees, browser profiles and the Whisper model. |
| Removing things here | Only after the Mac mini passes the checklist below and Luka says go. |
| Other apps | ChatGPT app and the Codex CLI leave this Mac and are not installed on the mini (the subscription is ending). |

## What is personal and what is work

| | Personal (moves to the Mac mini, leaves this Mac) | Work (stays, never touched) |
|---|---|---|
| Code | `luka-ai-hub`, `MaliRitam`, `luka-brain`, their scratch folders | `~/sources` (HireAI), `~/.nebcore`, `~/.aws`, `~/.kube`, `~/.config/argocd` |
| Claude | `~/.claude-personal` (personal subscription) | `~/.claude` (work profile, nebguard) |
| Antigravity | the app, `~/.gemini`, `agy`, three Google AI Pro accounts | |
| Other AI | Grok Bot, ChatGPT app, Codex CLI (removed, not reinstalled) | |
| Tools | Tailscale (personal tailnet), Handy, Luka Hub.app, whisper, xcodegen | Slack, Xcode, Safari, Logi Options+ |
| GitHub | `gh` login as `kljajic-luka`, SSH key `id_ed25519_malirhythm` | HireAI uses its own tokens |
| Git identity | repo-local identities (see below) | global `~/.gitconfig` is the work email, stays |

Needs Luka's call at cleanup time: **Warp**, **Google Chrome** (which profiles are signed in?), **uTorrent Web**.

Personal git identities, which `git clone` does not bring along (they live in each repo's `.git/config`): hub and brain use `you@example.com`, MaliRitam uses `you-app@example.com` (the example.com addresses in this note stand for your own). On the mini the global identity can simply be the personal one.

## The flow

The Mac mini work comes first and does not need the hub database. The database is moved last, at one cutover moment, so the hub here keeps running until then and the downtime is minutes.

### A. Prepared on the work Mac (done)

- Backup branches pushed (above). `npm run cleanup:work-mac` shows all three repo gates green.
- `ops/carry.mjs` (`export` and `import`) and `ops/work-mac-cleanup.mjs` (read-only inventory and gates), tested: a real export, then an import into a fake home with a different layout. Database integrity and row counts matched, workspace paths were rewritten, stale worktree paths cleared, Claude memory re-keyed.

### B. On the Mac mini (Luka and Claude together)

Paste the [kickoff prompt](2026-12-09-mac-mini-migration-kickoff.md) into Claude Code once it is installed and signed in (the branch must be pushed first, or the two doc files AirDropped). In short:

1. Create the macOS account. Short name `luka` is recommended, but nothing depends on it: every path is rewritten. Sign in to iCloud. In System Settings > Apple Account > iCloud > Drive, leave **Desktop & Documents Folders off**; code lives in `~/projects`, which iCloud does not touch.
2. Install Homebrew (Luka types the admin password in Terminal), then:
   ```bash
   brew install git gh node@22 xcodegen cmake
   brew install --cask tailscale-app claude antigravity antigravity-cli handy
   ```
   Casks verified against Homebrew's index on 2026-12-09. Follow Homebrew's note for `node@22` (it is keg-only: add it to `PATH`). `tailscale-app` is the direct-download build; `docs/mac-mini.md` says App Store, either works, and this avoids an App Store sign-in on a headless machine.
3. **Luka signs in** (these are browser or app logins only he can do): Tailscale (same login as the MacBook, name the machine e.g. `lukas-mac-mini`), Claude app, Antigravity app, `gh auth login` as `kljajic-luka` (HTTPS, then `gh auth setup-git`). Antigravity accounts 1 to 3 are signed in later, from the hub.
4. Clone, with the right identities:
   ```bash
   mkdir -p ~/projects
   gh repo clone kljajic-luka/luka-hub   ~/projects/luka-ai-hub
   gh repo clone kljajic-luka/MaliRitam  ~/projects/MaliRitam
   gh repo clone kljajic-luka/luka-brain ~/luka-brain
   git -C ~/projects/luka-ai-hub config user.email you@example.com
   git -C ~/luka-brain           config user.email you@example.com
   git -C ~/projects/MaliRitam   config user.email you-app@example.com
   ```
   Set `user.name` the same way. (The GitHub repo is called `luka-hub`, the folder `luka-ai-hub`.)
5. Shell: add `export CLAUDE_CONFIG_DIR="$HOME/.claude-personal"` and `export PATH="$HOME/.local/bin:$PATH"` to `~/.zshrc`. The mini has no work profile, so no per-folder wrapper is needed. Restart Claude Code with it and run `/login` once, so the CLI and the hub share one profile.
6. Build: `cd ~/projects/luka-ai-hub && npm ci && npm run build && npm test`, then `npm run build:mac` (installs Luka Hub.app).
7. Voice input, per `docs/voice-input.md` (whisper.cpp built from source, model checked against its SHA-256).
8. 24/7 settings and launchd, per `docs/mac-mini.md` (`npm run setup:mac-mini` prints them). **FileVault off with automatic login** was decided in ADR 0024 and is a real security tradeoff: Claude must ask Luka again before anything is turned off.
9. Grok Bot: the app has no download source Claude could verify (bundle id `com.anysphere.sand`). Luka re-downloads it from wherever he got it.

### C. Cutover (the one moment the database moves)

Pick a quiet moment: auto-runs are paused (ADR 0031/0032), and no thread should be mid-turn.

1. On the MacBook: quit **Luka Hub** (menu bar, Quit). Check `pgrep -fl "Luka Hub"` prints nothing.
2. In a normal Terminal window (it asks for a password, so not the `!` prefix):
   ```bash
   cd ~/Desktop/luka-ai-hub-migration
   npm run carry -- export --hub ~/Desktop/luka-ai-hub
   ```
   It refuses while the hub runs, takes a consistent snapshot, and writes `~/luka-carry/luka-carry-<date>.dmg` (about 3 MB, AES-256). Pick a password and keep it out of anything that syncs.
3. AirDrop that file to the Mac mini (neither Mac is MDM-managed, checked). A USB stick works too.
4. **Do not start the hub on the MacBook again.** If it is started, its database moves on and the carry file is stale: export again.
5. On the mini: double-click the file, type the password, then
   ```bash
   node /Volumes/LukaCarry/carry.mjs import /Volumes/LukaCarry --dry-run   # read what it will do
   node /Volumes/LukaCarry/carry.mjs import /Volumes/LukaCarry
   ```
   Then start the hub (`docs/mac-mini.md` section 1) and `npm run setup:phone`.
6. Sign in Antigravity accounts 1 to 3 from the hub (Add Google account). The hub's account list is already there; only the logins are new.
7. iPhone: the Tailscale name is new (`https://<mini>.tail4850c4.ts.net`). In the Luka Hub app, Settings sheet, change the hub URL (the build-time default in `Info.plist` is only a default). Re-add the home-screen web app. Re-signing the iOS app every 7 days with the free Apple ID now needs Xcode on the mini (a large download).

### D. Checklist: the mini is ready when all of this is true

- [ ] `npm test` and `npm run build` pass on the mini; `npm run setup:mac-mini -- --check` is all green after a reboot.
- [ ] A Claude turn and an Antigravity turn both work from the hub, and the old threads and the auto-run ledger are there.
- [ ] Claude Code on the mini shows its memories (`/memory`), and `git push --dry-run` works in all three repos as `kljajic-luka`.
- [ ] The iPhone reaches the hub through Tailscale.

### E. Clean the work Mac (only after D, and only on Luka's go)

`npm run cleanup:work-mac` lists every personal group with its size (about 13 GB) and runs the gates: every repo fully on GitHub, a real carry file newer than the hub database, the hub stopped. Then remove group by group, signing out before deleting:

1. Personal repos and scratch, `~/.claude-personal` and the duplicated `claude()` block in `~/.zshrc`.
2. Antigravity (app, `~/.gemini`, `agy`), ChatGPT and Codex, Grok Bot, Handy, Luka Hub.app, whisper and xcodegen binaries.
3. Tailscale last (log out first so the MacBook leaves the tailnet).
4. The `gh` login and the MaliRitam SSH key (also delete the key on GitHub).

Before logging `gh` out, make sure HireAI repos do not authenticate through it: the global `.gitconfig` points all `github.com` URLs at `gh auth git-credential`. Run `git fetch` in a HireAI checkout afterwards. Slack, Xcode, Safari, Logi Options+ and everything HireAI stay.

## Risks and notes

- **The hub changes under us.** Other sessions work in this repo (slice 4 was pushed and merged while this was being prepared). Re-run the gates right before cleanup.
- **Two hubs, one database.** Never run the hub on both Macs after the cutover: two supervisors would run auto-runs against the same repos.
- **Antigravity terms.** Three accounts on one machine is unchanged from today, and the ADR 0013 risk is Luka's to carry. Moving the logins is a fresh sign-in each, not a copy.
- **Nothing backs up `hub.sqlite` automatically** (a known gap from the ledgers, S04). `carry export` is a manual snapshot, not a backup job.
- **Grok Bot** download source is unverified (above).
- **The runbook and kickoff prompt also travel inside the carry file** (`RUNBOOK.md`, `KICKOFF.md`), but that file only exists at cutover. Before that, the mini reads them from the repo branch `feat/new-mac-migration` (or `main` once merged), which is why the branch should be pushed first.
