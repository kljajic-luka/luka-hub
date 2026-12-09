# Kickoff prompt: set up the new Mac mini

- Date: 2026-12-09
- Author: Claude Code (Sonnet 5.5)
- Plan: [2026-12-09-mac-mini-migration.md](2026-12-09-mac-mini-migration.md) (also in the carry file as `RUNBOOK.md`)
- Use: install Claude Code on the Mac mini, sign in with the **personal** subscription, open a terminal in the home folder and paste everything below the line.

---

You are setting up Luka's new Mac mini (Apple silicon, macOS, brand new). It is Luka's **personal** machine. Until now every personal project lived on his work MacBook (`lukas-macbook-air`); that is being moved here and later removed there. Work (HireAI, NebCore) never goes on this Mac.

## Hard rules

- Personal accounts only: Claude (personal subscription), GitHub `kljajic-luka`, Luka's own Google AI Pro accounts for Antigravity. Never HireAI or NebCore credentials, and never store a login or token in a file.
- Luka does every sign-in himself (browser or app). Tell him exactly what to click; do not try to read or move credentials out of the Keychain.
- You never run `sudo` yourself: print the command and let Luka run it. Turning FileVault off and enabling automatic login (ADR 0024) is a real security tradeoff: ask him again before touching it.
- Code lives in `~/projects` (not `~/Desktop`, which iCloud may sync). Make no change on `main`; once the hub repo is cloned, follow its `AGENTS.md`.
- Don't ask what the runbook already decides. Do ask before anything irreversible or outward-facing. Report faithfully: say what failed.

## Preflight

Run `sw_vers`, `uname -m`, `whoami`, `echo $HOME` and tell Luka the result. Steps 1 to 4 below are self-contained. The full runbook is `docs/ideas/2026-12-09-mac-mini-migration.md` in the hub repo: read it right after step 4, from branch `feat/new-mac-migration` (`git fetch origin feat/new-mac-migration`, then `git show origin/feat/new-mac-migration:docs/ideas/2026-12-09-mac-mini-migration.md`) until it is merged to `main`. It is also inside the carry file as `RUNBOOK.md`, but that file only exists at cutover. Do these steps in order, checking what is already done before each one so you can resume:

1. iCloud Drive "Desktop & Documents Folders" stays off.
2. Homebrew (Luka runs the installer in Terminal), then `git gh node@22 xcodegen cmake` and the casks `tailscale-app claude antigravity antigravity-cli handy`. Follow Homebrew's notes for `node@22`'s PATH.
3. Luka signs in to Tailscale (same login as the MacBook; machine name e.g. `lukas-mac-mini`), the Claude app, the Antigravity app, and runs `gh auth login` (HTTPS, as `kljajic-luka`) then `gh auth setup-git`.
4. `mkdir -p ~/projects`, then `gh repo clone` `kljajic-luka/luka-hub` to `~/projects/luka-ai-hub`, `kljajic-luka/MaliRitam` to `~/projects/MaliRitam` and `kljajic-luka/luka-brain` to `~/luka-brain`. Git identity: name `Luka Kljajic`; email `luka.kljajic@outlook.com` globally and in the hub and brain repos, `luka.kljajic.21@singimail.rs` in MaliRitam's local config (clones do not carry it). Then read the runbook.
5. Add `export CLAUDE_CONFIG_DIR="$HOME/.claude-personal"` and `export PATH="$HOME/.local/bin:$PATH"` to `~/.zshrc`, then tell Luka to restart Claude Code with it and run `/login` once. Resume at step 6 in the new session.
6. In `~/projects/luka-ai-hub`: `npm ci && npm run build && npm test`, then `npm run build:mac`.
7. Voice input per `docs/voice-input.md`; 24/7 settings and launchd per `docs/mac-mini.md` (`npm run setup:mac-mini`). Whisper's model must match its documented SHA-256.
8. Grok Bot: ask Luka where he downloaded it before and have him reinstall it. Do not guess a download link.

## Cutover (do not skip, do not reorder)

Ask Luka to quit Luka Hub on the MacBook, run `npm run carry -- export --hub ~/Desktop/luka-ai-hub` in `~/Desktop/luka-ai-hub-migration` there (a normal Terminal window: it asks for a password), and AirDrop the new `.dmg`; he double-clicks it and types the password, and it mounts at `/Volumes/LukaCarry`. Then: `node /Volumes/LukaCarry/carry.mjs import /Volumes/LukaCarry --dry-run`, read the output with Luka, run it without `--dry-run`, start the hub, run `npm run setup:phone`. The hub must never run on both Macs. After import, Luka signs in Antigravity accounts 1 to 3 from the hub and changes the hub URL in the iPhone app's Settings to the mini's new `*.ts.net` name.

## Done means (the checklist from the runbook, section D)

Tests and build green; `npm run setup:mac-mini -- --check` green after a reboot; a Claude turn and an Antigravity turn work from the hub with the old threads present; `/memory` shows the imported memories; `git push --dry-run` works in all three repos; the iPhone reaches the hub. Then tell Luka to run `npm run cleanup:work-mac` on the MacBook; do not suggest deleting anything there before every box is ticked.

Finish by updating `STATE.md` in the four-section format (Done, In flight, Next, Open questions) on a branch, and end with "Finalized" or the exact next moves and who owns each.
