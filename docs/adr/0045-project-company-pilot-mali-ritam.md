# 0045. Project company: a self-improving team inside every project, piloted on Mali Ritam

- Date: 2026-12-10
- Status: Accepted; slices 1 and 2 built (see "as built")
- Deciders: Luka (2 interactive rounds, 8 answers), Claude Code
- Builds on: ADR 0026 / 0031–0035 (auto-runs and the verified upgrade loop), ADR 0024 (Mac mini dispatcher), ADR 0025 (session retro), ADR 0030 (research ledgers), ADR 0039 (agents may open and merge PRs on personal repos), ADR 0042 (second brain; voice capture)

## Context

The hub's goal is that every project Luka starts (an iOS app, a web app, anything) works like a small AI-native company: it improves on its own or proposes how to improve, with great UX, UI and features out of the box.

Most of the self-improvement machinery already exists, but it only improves the hub itself. The auto-run loop, the QA sweep with screenshots, the findings queue, lessons that graduate into checks, and the research ledgers all target `luka-ai-hub`; nothing in `apps/server/src/autoRun/` points at another repo. "Start a project" (`apps/server/src/projects.ts`) seeds `AGENTS.md`, a charter and `STATE.md`, then leaves the project on its own. Mali Ritam (the iOS baby tracker, `kljajic-luka/MaliRitam`) gets no QA, proposals or digests from the hub.

## Decisions

| # | Topic | Decision (Luka's answers) |
|---|---|---|
| 1 | What next | **Project company** comes before finishing other new hub features: bring the hub's loop to every project. |
| 2 | First jobs of a project's team | **A QA and fix loop** (a nightly sweep with screenshots files bugs and polish items, then builds the fixes) **and product suggestions** (a PM role pitches features). A weekly digest and growth/launch work come later. |
| 3 | Autonomy | **Propose, then go on one tap.** The team finds and proposes; Luka taps Go; then it builds, opens a PR, waits for CI and merges (ADR 0039), under a small daily cap like the hub's (`DEFAULT_DAILY_CAP = 3`). Nothing merges without a Go. |
| 4 | Pilot | **Mali Ritam**, the hardest case first (iOS simulator QA, TestFlight). |
| 5 | Where it runs | **The Mac mini**, overnight. The Mac mini cutover (`docs/ideas/2026-12-09-mac-mini-migration.md`) and the Xcode personal Apple ID sign-in on the mini are therefore prerequisites. |
| 6 | PM inputs | **TestFlight feedback and App Store reviews** (real users first), **competitor apps** (their features, reviews and complaints) and **Luka's voice notes** filed to the project. In-app usage analytics are out for now (baby data; would need its own privacy and cost decision). |
| 7 | How proposals reach Luka | **One morning card per project, on Home and as a phone push**, with up to 3 proposals, each with screenshots and **Go / Later / Never**. "Never" is remembered so the same idea does not come back (like a `rejected` ledger row). |
| 8 | Reuse | **Build it for Mali Ritam first, then extract a "company pack"** (roles, QA config, lessons) that every new project gets from "Start a project" on day one. No generic design up front. |

## Proposed slices (to confirm before building)

0. **Prerequisite:** finish the Mac mini cutover, and sign the mini's Xcode in with the personal Apple ID so it can build Mali Ritam for the simulator.
1. **Project targets for auto-runs:** let a run target a registered repo other than the hub, with its own checks (`xcodebuild` build and test for Mali Ritam), its own worktrees and its own cap. Nightly simulator QA sweep → findings queue for Mali Ritam.
2. **Morning card and one-tap go:** the per-project card with screenshots and Go / Later / Never on Home and the phone push (`watch/push.ts`). Go starts the build run → PR → CI → merge on `kljajic-luka/MaliRitam`.
3. **PM role:** read TestFlight feedback and App Store reviews (App Store Connect API), scan competitors, pick up project voice notes, and write Shape Up style pitches with appetite and no-gos (research row `S27`) into the same card.
4. **Company pack:** extract what worked into a pack that "Start a project" installs, and offer it to existing projects.

## Consequences

- Hub auto-runs are paused today (ADR 0031/0032, kill switch on). The project company reuses that loop, so the loop's own open items (slice 6 PR, first real batch) come first or alongside slice 1.
- Mali Ritam has its own PR flow and rules (`AGENTS.md` in that repo); the team follows them, and its lessons go to that repo's `docs/LESSONS.md`.
- App Store Connect API access needs a key Luka creates himself; the hub never creates accounts or keys on his behalf.

## Follow-up answers (2026-12-11, round 3)

| # | Topic | Decision (Luka's answers) |
|---|---|---|
| 9 | Order | **Build slice 1 now** on the MacBook (tested with fixtures), and switch it on once the Mac mini cutover is done. |
| 10 | When a Mali Ritam change counts as checked | **Tests plus a screenshot diff with main:** core and UI tests pass, and the screenshots the existing UI tests attach (`LittleRhythmVisualQATests`, `FullAppTourUITests`) are compared with main's, with the diff shown on the card. The accessibility audit runs in the nightly sweep, not on every change. |
| 11 | PM cadence | **Weekly** pitches; QA proposals still come every day. |
| 12 | Competitors | **The agent picks the top 5** baby trackers by App Store rank and reviews; Luka prunes the list later. |

## Slice 1 as built

- `apps/server/src/company/targets.ts`: the projects the hub improves (Mali Ritam first; its clone path is `HUB_MALIRITAM_DIR`, else `~/projects/MaliRitam`).
- `apps/server/src/company/findings.ts`: the `company_findings` table, apart from the hub's auto-run queue so the hub's runner can never claim a project finding. Statuses `proposed`, `approved` (Go), `later`, `never` (a tombstone), `building`, `resolved`; a resolved finding seen again is proposed again as a regression.
- `apps/server/src/company/iosSweep.ts`: the nightly sweep. On a fresh worktree of `origin/main` it runs XcodeGen, picks an available iPhone simulator, runs the visual QA matrix, the app tour and the standard-size accessibility audit, proposes failing tests (read from `xcresulttool get test-results summary`, as Mali Ritam's own CI does) and a main that does not build, and keeps the attached screenshots as that commit's baseline (`.hub/company/maliritam/baselines/<sha>/`, a week kept).
- `npm run company -- sweep|list|status|targets`. The nightly run was a launchd job; since ADR 0046 the hub starts it itself.

First real sweep (2026-12-11, Mac mini, Xcode 27.2, iPhone 18 Pro simulator, Mali Ritam `3a83943`): 8 minutes, 54 screenshots kept, 2 proposals: the screenshot matrix test still waits for the old welcome line, so it captures none of its 11 scenarios, and the accessibility audit fails contrast on four welcome-screen elements (both privacy/terms links, the dot between them, and the CSV import line). The `xcresulttool` summary and attachment formats matched the parsers; the sweep log folder had to exist before the first command (fixed).

To switch it on, on the Mac mini after the cutover:

1. Clone `kljajic-luka/MaliRitam` to `~/projects/MaliRitam` (done by the Mac mini move; or set `HUB_MALIRITAM_DIR` in the hub's `.env`). The sweep runs `xcodebuild` with `DEVELOPER_DIR` set to Xcode.app when that is not set already, because the mini's `xcode-select` points at the Command Line Tools.
2. `brew install xcodegen`, then `xcodebuild -downloadComponent MetalToolchain` once (Mali Ritam's Metal shader needs it).
3. `npm run company -- sweep maliritam` once by hand, and check `npm run company -- list maliritam` and the screenshots in `.hub/company/maliritam/baselines/`. The nightly sweeps then run in the hub (ADR 0046).

## Slice 2 as built

- Home has one card per project: up to three proposals (new ones first) with the failing test's screenshot and **Go / Later / Never**, then what each Go became. Never takes a second tap. A push or `lukahub://project/<id>` lands on it.
- `apps/server/src/company/builder.ts`: one run at a time, at most 3 a day. It sweeps `main` if it moved; a proposal that no longer fails is closed without an agent. Otherwise an agy turn (the auto-runs' model, an account with quota) works on a fresh branch. It cannot push or use `gh`.
- A change is checked when the repo's `scripts/check.sh` passes, the QA tests have no failure `main` does not have, and the proposal's own test passes. Files an agent may not touch (`legacy-web/`, CI, signing, secrets) and changes over 800 lines stop the run.
- The screenshots are compared with `main`'s baseline below the status bar; the card shows main, new and changed side by side. This includes the accessibility audit's screens, since a run uses the same tests as the sweep. Scroll steps stop a few points apart each time, so they are lined up first and the strip scrolled into view is not compared; the animated mascot can still show as about 0.1% on the welcome screen.
- The gate and the QA tests get a second try, and the pull request says when one was needed: a Mali Ritam core test (the legacy backup-exclusion flags) fails about one run in eight.
- Then the hub pushes the branch, opens the pull request from the repo's template and waits for its checks. **It merges only docs.** Mali Ritam's rules give the merge of app code to the Product Owner, so those wait for Luka on GitHub; the card follows the pull request until it is merged or closed.
- A failed run puts the proposal back with the reason. **Later** returns after a week if the sweep still sees it.
- The auto-run kill switch also stops these runs, and a run blocks **Update now** and the nightly sweep while it works.

Rehearsed on the Mac mini (2026-12-11) with the real simulator and agent against a local copy of Mali Ritam, GitHub faked. The first run showed the flaky test; the second fixed the screenshot matrix test (it still waited for the old welcome line), passed the gate and the QA tests, brought back 14 screens and ended ready to merge in 12 minutes. A Go that reaches the real GitHub is still to come.

## Open questions

- Which 5 competitors the PM role starts with (it proposes them in slice 3).
