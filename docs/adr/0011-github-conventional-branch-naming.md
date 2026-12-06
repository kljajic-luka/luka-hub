# 0011. Conventional GitHub Branch Naming & Inline Branch Rename

- Date: 2026-12-06
- Status: Accepted — amends ADR 0005 (`hub/<slug>-<short-id>`)
- Deciders: Luka, Antigravity (brainstorm & implementation)

## Context

Previously, isolated `Edit`-mode thread worktrees created branches formatted as `hub/<thread-slug>-<8-char-uuid>`. That made local/GitHub branch lists look noisy and generic (e.g. `hub/quick-task-a1b2c3d4`), and did not reflect standard GitHub conventions or the session's actual goal when a thread started from `"New thread"` / `"Quick task"`.

## Decisions

1. **Conventional GitHub Format (`<type>/<concise-slug>`)**:
   - Every session worktree branch uses standard lowercase GitHub Conventional naming:
     - Types: `feat`, `fix`, `refactor`, `docs`, `test`, `perf`, `style`, `ci`, `chore`.
     - Optional issue prefix preserved automatically when mentioned (`fix/42-login-loop`, `feat/rit-18-dark-mode`), while ignoring CSS hex colors (`#8b8cff`).
     - Clean numeric suffixes (`-2`, `-3`) are appended **only** if a local branch with that name already exists — no random UUID/hex IDs.
2. **Deterministic Zero-Quota Intent Parser (`apps/server/src/branchName.ts`)**:
   - Infers branch type from explicit prefixes (`fix:`, `refactor(git):`) or intent keywords (`fix`/`bug`, `refactor`/`cleanup`, `docs`/`readme`, `test`/`vitest`, `perf`/`optimize`, `ci`/`workflow`, `style`/`css`, `chore`/`bump`/`upgrade`, defaulting to `feat`).
   - Strips conversational filler (`"hey can you please help me..."`), deduplicates redundant leading type verbs (`refactor/git-worktree` instead of `refactor/refactor-git-worktree`), and keeps 3–5 clean kebab-case words broken on word boundaries.
3. **Automatic Placeholder Upgrade**:
   - If a worktree was opened before the first real prompt (so its branch is a placeholder like `chore/new-session` or legacy `hub/new-thread-*`), sending the first substantive prompt automatically renames the worktree branch via `git branch -m` to the newly derived Conventional branch name.
4. **Click-to-Rename in `DiffDrawer` + `POST /api/git/branch/rename`**:
   - Users can click the branch pill in `DiffDrawer` to rename any thread worktree branch cleanly (`git branch -m`), validated strictly against Git/GitHub ref rules and protecting `main`/`master`/`develop`/`production`/`HEAD`.
