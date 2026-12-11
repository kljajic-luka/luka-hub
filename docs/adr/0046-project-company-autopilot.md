# 0046. Project company on autopilot: results come to Luka, the hub runs and updates itself

- Date: 2026-12-11
- Status: Accepted; built (see "As built")
- Deciders: Luka (1 interactive round, 4 answers), Claude Code
- Builds on / amends: ADR 0045 (project company; slice 1's launchd sweep), ADR 0028 decision 8 (one-tap updates, amended here), ADR 0024 (Mac mini, ntfy, morning brief), ADR 0039 (agents merge on personal repos)

## Context

Slice 1 of the project company (ADR 0045) works: the first real sweep of Mali Ritam found two real issues. But seeing them still needs Luka at a terminal (`npm run company -- list maliritam`), and the nightly launchd job runs whatever code the main checkout last built, so it waits on Luka's **Update now** tap (ADR 0028). On the Mac mini today:

- phone push already works: the ntfy server runs (`127.0.0.1:2586`, deny-all), the hub's `.env` has `HUB_PUSH_NTFY_URL`, `HUB_PUSH_NTFY_TOPIC` (`morning-brief`), `HUB_PUSH_NTFY_TOKEN` (the `hub` token) and `HUB_PUBLIC_URL`, and the 07:15 morning brief is on (`HUB_MORNING_BRIEF=true` in the hub's launchd job) and went out on 2026-12-11;
- the brief knows nothing about projects, so the sweep's findings never reach it;
- the checkout was still at `669de24` after four merges, because nothing applies an update without Luka.

Luka's goal: none of this should need him except the decisions themselves.

## Decisions

| # | Topic | Decision (Luka's answers) |
|---|---|---|
| 1 | How results reach Luka | **Morning brief + phone push + the project's card.** Push and the 07:15 brief already run on the mini. The brief gets a section per project ("Mali Ritam: 2 new", with a screenshot), and tapping it opens the project's card on Home with Go / Later / Never (ADR 0045 slice 2). |
| 2 | What starts a sweep | **Nightly, inside the hub's own scheduler.** The hub runs each project's sweep at night, so a sweep always runs the hub's current code. The launchd job `com.luka.company-sweep.<id>` from slice 1 is removed. No sweep on every new commit for now. |
| 3 | Hub updates | **Automatic at a quiet hour; amends ADR 0028 decision 8.** When main has moved and nothing is running (no auto-run, chat turn or sweep), the hub applies the update in a quiet window before the nightly sweeps, with the existing supervised restart. After the restart it checks itself (it answers, its database opens) and rolls back to the previous commit if that fails. The morning brief lists the update with one-tap rollback. **Update now** stays for daytime. |
| 4 | When the sweep itself breaks | **Retry once, then alert.** A sweep that fails because of the machine (no simulator, Xcode changed, a crash), not the app, retries once after a short wait. If it fails again, the hub pushes "Mali Ritam sweep broke: \<reason\>" and files a hub finding, so a hub auto-run can fix the sweep code. |

## Order of work

1. **Quiet-hour auto-update** with the post-restart check and rollback (`selfUpdate.ts`).
2. **Sweeps in the hub's scheduler**, retry once, alert and file a hub finding on a second failure; remove the launchd job and `setup:launchd --company`.
3. **The brief section and push** per project, linking to the card; the card itself is ADR 0045 slice 2.

Push and the brief need no setup: they already run on the mini.

## Consequences

- Luka's only routine touchpoint becomes the morning push and the card's Go / Later / Never.
- An update can now restart the hub at night without a tap. The quiet window, the idle check, the self-check with rollback, and the receipt in the brief are what make that safe; a failed self-check leaves the hub on the commit it ran before.
- Sweeps live in the hub process, so the hub has to be up for them to run (launchd's KeepAlive on the mini already keeps it up).

## As built

### Sweeps in the hub (2026-12-11)

- `apps/server/src/company/scheduler.ts` sweeps each project once a night at `HUB_SWEEP_TIME` (02:30); a night the hub slept through still starts within 4.5 hours. On where the brief runs; `HUB_COMPANY_SWEEPS=on|off` overrides.
- A failed sweep means the machine: no clone or simulator, a timeout, a crash, a hub that died under it, or `xcodebuild` breaking with no failing test. It is retried once after 10 minutes. A clean shutdown does not spend an attempt.
- The second failure pushes "<project> sweep broke" and files a hub finding (journey `company-sweep/<id>`, source `qa-kit`, so it is queued without a tap).
- A running sweep blocks **Update now**, and no sweep starts while an update builds.
- The hub removes the slice 1 launchd job as it takes over, so there is never a night with both or neither. `setup:launchd --company` is gone.
- The project's build and tests no longer see the hub's tokens, keys or webhooks.

### In the morning brief (2026-12-11)

- Each project gets the first section of the brief: how many proposals are new, up to three of them, what the last sweep did, and one screenshot from main's newest baseline. The headline reads "Mali Ritam: N new".
- When a project has proposals, tapping the push opens the project (`hubLink`), the screenshot is attached to the push, and "Open brief" is still a button. The picture is served by the hub at `/api/company/<project>/shots/<sha>/<file>`, so it needs `HUB_PUBLIC_URL`; with `HUB_TOKEN` set the phone could not fetch it.

### Quiet-hour updates (2026-12-11)

- The window is 01:30 to 02:15 (`HUB_UPDATE_TIME`), before the 02:30 sweeps. Automatic updates need the launchd hub; elsewhere **Update now** stays the way.
- Every restart, automatic or tapped, is checked by `ops/update-watchdog.mjs`, copied out of the checkout before the update changes it: one new boot must answer `/api/health` (which now opens the database) four times in a row within 3 minutes. Otherwise it goes back, rebuilds and restarts. Only a rollback that itself fails pushes an alert.
- A commit that was taken back, or rolled back by hand, is not installed again by itself; the next commit on `main` is.
- Rollback restores code, not the database. The hub's migrations only add columns and tables.
- A failed build goes back to the commit that is running, even if something else pulled the folder first (a running commit that is not on `main` is never put there). Like the self-check, it leaves a folder alone that someone changed meanwhile, and says to build by hand.
- Tried for real under a temporary launchd job: a good update, the one-tap rollback, and a build that dies on start, which was taken back.

### The project card (2026-12-11)

ADR 0045 slice 2, described there under "Slice 2 as built".

## Open questions

- Whether 01:30 and 02:30 suit Luka (built as proposed; `HUB_UPDATE_TIME` and `HUB_SWEEP_TIME` change them).
