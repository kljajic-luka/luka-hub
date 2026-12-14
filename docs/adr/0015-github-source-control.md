# 0015. GitHub source control: private repo, protected main, branch + PR

- Date: 2026-12-06
- Status: Accepted
- Deciders: Luka, Claude Code
- Builds on: ADR 0011 (conventional branch names), ADR 0014 roadmap step 1 (backup)

## Context

The hub had seven local commits on `main`, about 80 uncommitted files, no remote and no CI. Luka created `kljajic-luka/luka-hub` on his personal GitHub account and asked for proper source control from this session on. The repository was public and empty at that point; the code, `STATE.md` and the ADRs (including ADR 0013's three-account rotation) are personal and should not be public.

## Decisions (asked 2026-12-06)

1. **Private repository** on Luka's personal account `kljajic-luka`. (Public since 2026-12-14 by Luka's decision, until the product is good. It was found public that day with no record of when it changed. Why, and what going private needs first: [0069](0069-docs-only-ci-and-effort.md).) Never the HireAI company GitHub organisation, and never NebCore's per-repo GitHub App tokens (`nebcli github`).
2. **Branch + PR, protected main.** `main` only changes through a pull request:
   - a ruleset on `main`: no deletion, no force push, pull request required, the `verify` CI check must pass, linear history (squash merge);
   - every change starts on a branch named `<type>/<slug>` (ADR 0011 types: `feat`, `fix`, `refactor`, `docs`, `test`, `perf`, `style`, `ci`, `chore`);
   - commits follow Conventional Commits (`feat(server): ...`);
   - PRs are squash merged and the branch is deleted after merge.
3. **First push:** the existing seven commits go up as `main` unchanged. The uncommitted work goes on one branch as a few logical commits (core, server, web, docs, ops, state) and lands through one PR.
4. **CI** (`.github/workflows/ci.yml`): `npm ci`, typecheck, lint, test, build on Node 22 for every PR and every push to `main`. Read-only token permissions. (Docs-only changes take a shorter path since [0069](0069-docs-only-ci-and-effort.md).)
5. **Agents** (Claude Code, Antigravity, Grok) commit on branches only. They push a branch and open a PR when Luka asks. Merging into `main` is Luka's decision. No agent force-pushes or pushes to `main` directly.
6. **Identity:** commits use Luka's personal git identity; `gh` is signed in as `kljajic-luka`.

## Consequences

- GitHub enforces decision 2: ruleset `protect-main` (active on the default branch) blocks deletion and force pushes, requires linear history, a pull request (squash only, review threads resolved, no approval count since Luka is the only reviewer) and a passing, up-to-date `verify` check. The repository allows squash merges only and deletes the branch after merge.
- The first push of `main` (the existing history) was made by Luka from his terminal, before the ruleset existed.
- Dependabot opens grouped monthly update PRs for npm and Actions.
- `STATE.md` keeps being committed with the work it describes.
