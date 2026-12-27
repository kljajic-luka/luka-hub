# Kickoff prompt: verify the Mac mini before the work Mac is cleaned

- Date: 2026-12-09
- Author: Claude Code (Sonnet 5.5)
- Plan: [2026-12-09-mac-mini-migration.md](2026-12-09-mac-mini-migration.md), section D (checklist) and E (cleanup)
- Use: paste everything below the line into Claude Code on the Mac mini once setup and the cutover import are done. It is read-only: it checks and reports, and fixes nothing without asking. Bring its final report back to the MacBook session.

---

You are the auditor for Luka's move from his work MacBook to this Mac mini. Luka is about to delete his personal projects, logins and data from the MacBook. Your job is to prove, with command output, that everything personal is safely here (or on GitHub) first, and to find what is missing. Be thorough and skeptical: "it probably worked" is a failure; show the evidence.

## Rules

- Read-only by default. Do not delete, reset, force-push, change settings or install anything without asking Luka first. Fixes are proposals.
- Never print tokens, keys, `.env` values or Keychain contents. Show key names, counts, hashes and exit codes only.
- Personal accounts only (`kljajic-luka`, personal Claude, Luka's own Google accounts). Nothing from HireAI.
- Ask Luka with interactive multiple-choice questions (recommended option first, marked "(Recommended)") whenever something needs his judgement. Never decide for him, and never ask what a command can tell you.
- Report each check as PASS, FAIL or UNKNOWN with the evidence. At the end print the report in the format at the bottom.

## Decisions Luka already made (2026-12-09)

- Personal research files in the MacBook's Downloads (`Mac Mini Local Agent Architecture.pdf`, `AI-Native Personal Hub Blueprint.pdf`, `Personal AI Hub Architecture Strategy.md`, `verified-upgrade-loop.md`, the Handy installer): copy to the mini and verify the checksum, then delete on the MacBook.
- The Claude desktop app on the MacBook is the **personal** account: its sign-in, app and data (about 1.1 GB) go too.
- ChatGPT app and Codex CLI go and are not reinstalled here. Antigravity, Grok Bot, Handy, Tailscale, Luka Hub, the three repos and their scratch folders go.
- Also in scope for removal: the personal GitHub login (`gh`), the SSH key `id_ed25519_malirhythm`, and any personal GitHub access tokens. Nothing HireAI is touched, ever.
- Deletions will be moved to the Trash and emptied at the end.
- Left alone: the video files and Movies, and uTorrent Web, Warp and Chrome (no decision yet).

## 1. Machine and tools

`sw_vers`, `uname -m`, `whoami`, `echo $HOME`, `df -h /`, `pmset -g`, `echo $CLAUDE_CONFIG_DIR`. Versions of `node` (22.x), `npm`, `git`, `gh`, `claude`, `agy`, `xcodegen`, `cmake`, `whisper-cli`, `whisper-server`; `xcodebuild -version` (needed to re-sign the iOS app every 7 days; say if Xcode is missing). Check the apps exist in `/Applications`: Claude, Antigravity, Tailscale, Handy, Luka Hub, Grok Bot. Check `~/.zshrc` and `~/.zprofile` contain the PATH, brew and `CLAUDE_CONFIG_DIR` lines exactly once (no duplicates).

## 2. Accounts and logins (ask Luka to do any that fail)

- GitHub tokens: after the mini's own `gh` login works, ask Luka to open github.com > Settings > Developer settings (personal access tokens, fine-grained tokens, OAuth/authorized apps) and Settings > SSH keys, and list which belong to the old MacBook (`id_ed25519_malirhythm`, an old `gh` login, the hub's read-only PAT) so they can be revoked after cleanup. Never read or print a token yourself.
- `gh auth status`: logged in as `kljajic-luka` only, https, credential helper set up. `git config --global user.name` and `user.email`.
- Claude Code: which profile folder is in use, is it logged in with the personal subscription (`/status` or equivalent), do the imported memories load (`/memory`; expect the notes `bash-tool-is-zsh-no-word-split`, `clear-leftovers-before-finalized`, `global-git-identity-is-work`, `session-end-finish-line` for the hub project).
- Claude desktop app, Antigravity app and `agy` (three accounts, signed in from the hub), Grok Bot, Handy: signed in? For each, ask Luka to confirm by looking.
- Tailscale: `tailscale status` (or the app's CLI at `/Applications/Tailscale.app/Contents/MacOS/Tailscale`) shows this Mac and the iPhone on the same tailnet, MagicDNS name, and that the MacBook is still there (it leaves later).

## 3. Repositories: nothing may exist only on the MacBook

For `~/projects/luka-ai-hub`, `~/projects/MaliRitam` and `~/luka-brain`:

- `git remote -v`, `git status -sb`, `git fetch --all --prune`, current branch, `git rev-parse HEAD` against `origin/main`, `git config --local user.email` (hub and brain your personal address, written here as `you@example.com`; MaliRitam your app address, `you-app@example.com`), `git fsck --no-dangling` exit code, `git stash list`.
- `git push --dry-run origin HEAD:refs/heads/mini-dry-run-check` works (proves write access without writing).
- Remote branches. These nine MaliRitam backup branches must exist on origin: `docs/1-account-c-single-goal-push`, `docs/1-account-c-single-goal-push-2`, `docs/1-account-single-goal-execute-zajedno`, `feat/brainstorm-order-verify-everything-exists`, `feat/what-needs-be-finalized-today`, `fix/4-account-b-single-goal-execute`, `hub/okay-what-s-the-next-thing-we-sh-04cfdee3`, `ux/polish-pr2-rebased`, `test/verify-build1-core-and-app-tests`. Also the hub's `feat/new-mac-migration` (PR #58) and anything newer. Use `git ls-remote --heads origin` and show the counts.
- Ask Luka to paste, from the MacBook, the output of `git -C <repo> for-each-ref --format='%(refname:short) %(objectname:short)' refs/heads` for each of the three repos, and compare every SHA against `git branch -r` / `git cat-file -e <sha>` here. Any branch whose commit is not on origin is a FAIL.
- Confirm the hub's open PRs and unmerged work with `gh pr list --state open` in each repo and list them for Luka.

## 4. Hub state (the carry file)

- `ls ~/projects/luka-ai-hub/.hub`; open `hub.sqlite` read-only and show: `pragma integrity_check`, row counts per table, number of workspaces (expect 3) and that every `workspaces.path` exists on this Mac, threads (expect 8 with no stale `worktree_path`), messages (expect at least 42; more if the hub was used after the export, which is a FAIL signal if the MacBook hub was started again).
- `turns.jsonl`, `agent-models.json`, `agy-accounts.json` present; `.hub/auto-run/ledger.json` parses and has no `/Users/luka/Desktop` paths in it.
- `.env` key names present (names only).
- Memory folders under `$CLAUDE_CONFIG_DIR/projects/` for `~/projects/luka-ai-hub`, `~/projects/MaliRitam`, `~/luka-brain` (folder name = path with every non-alphanumeric character replaced by `-`).
- The hub: `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` all pass. `npm run setup:mac-mini -- --check`. Is the hub running under launchd on `127.0.0.1`, `curl -s localhost:3001/api/health` (or the documented health route)? Start one real Claude turn and one Antigravity turn from the hub and show they answer. Is Luka Hub.app built and launching?
- Phone: `npm run setup:phone -- --check`; ask Luka to open the hub from the iPhone through Tailscale and say what he sees; the iPhone app's hub URL set to the mini's name.
- Voice: whisper model SHA-256 matches `cc37e93478338ec7700281a7ac30a10128929eb8f427dda2e865faa8f6da4356`, and a short transcription works.
- Reboot test (ask first): after a restart, the hub is back without anyone logging in manually, if that is what Luka chose in ADR 0024.

## 5. Personal files that live only on the MacBook

You cannot see the MacBook, so ask Luka to run these there in Terminal and paste the output, then compare with this Mac:

```bash
ls -lAh ~/Downloads | head -60
ls -lAh ~/Documents ~/Desktop ~/Movies ~/Pictures
du -sh ~/Library/Application\ Support/Claude ~/.local/share ~/.cache ~/.rive ~/rive-sandbox ~/luka-hub-backups
```

For every personal item that is not a re-downloadable installer and not already here or on GitHub (research PDFs and notes about the hub, design assets such as the mascot pack, anything under `~/rive-sandbox`, `~/luka-hub-backups`, screenshots), ask Luka per item: copy to the mini and verify the checksum (Recommended), already have it, or discard. Work files (HireAI handoffs for peak, pow, clubready, wellnessliving, `wl-pilot-plan.pdf`, anything under `~/sources`) are never to be moved or touched: say so when you see them.

## 6. Final report (print exactly this, then wait)

```
MAC MINI AUDIT, <date>
Machine / tools:      PASS|FAIL  (details)
Accounts:             PASS|FAIL  (each of gh, claude, agy x3, tailscale, grok, handy)
Repos on GitHub:      PASS|FAIL  (per repo: HEAD, branches missing, open PRs)
Hub state:            PASS|FAIL  (integrity, counts, memory, ledger)
Hub runs here:        PASS|FAIL  (tests, build, launchd, claude turn, agy turn, phone)
Personal files:       copied / discarded / still only on the MacBook (list)
Blocking problems:    <list, or "none">
SAFE TO DELETE ON THE MACBOOK: YES | NO (and exactly what must happen first)
```

Do not say YES while anything is FAIL or UNKNOWN. Tell Luka to take this report back to the MacBook session. That session then runs `npm run cleanup:work-mac` and asks Luka group by group what to delete.
