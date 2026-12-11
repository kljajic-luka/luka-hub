# 0046. Project company on autopilot: results come to Luka, the hub runs and updates itself

- Date: 2026-12-11
- Status: Accepted (decisions only; nothing is built)
- Deciders: Luka (1 interactive round, 4 answers), Claude Code
- Builds on / amends: ADR 0045 (project company; slice 1's launchd sweep), ADR 0028 decision 8 (one-tap updates, amended here), ADR 0024 (Mac mini, ntfy, morning brief), ADR 0039 (agents merge on personal repos)

## Context

Slice 1 of the project company (ADR 0045) works: the first real sweep of Mali Ritam found two real issues. But seeing them still needs Luka at a terminal (`npm run company -- list maliritam`), and the nightly launchd job runs whatever code the main checkout last built, so it waits on Luka's **Update now** tap (ADR 0028). On the Mac mini today:

- the ntfy server runs and is healthy (`127.0.0.1:2586`, deny-all), but `HUB_PUSH_NTFY_URL`, `HUB_PUSH_NTFY_TOPIC` and `HUB_PUSH_NTFY_TOKEN` are empty in the hub's `.env`, so nothing reaches the phone;
- `HUB_MORNING_BRIEF` is not set, so there is no 07:15 brief;
- the checkout was still at `669de24` after four merges, because nothing applies an update without Luka.

Luka's goal: none of this should need him except the decisions themselves.

## Decisions

| # | Topic | Decision (Luka's answers) |
|---|---|---|
| 1 | How results reach Luka | **Morning brief + phone push + the project's card.** Push and the 07:15 brief are turned on on the mini. The brief gets a section per project ("Mali Ritam: 2 new", with a screenshot), and tapping it opens the project's card on Home with Go / Later / Never (ADR 0045 slice 2). |
| 2 | What starts a sweep | **Nightly, inside the hub's own scheduler.** The hub runs each project's sweep at night, so a sweep always runs the hub's current code. The launchd job `com.luka.company-sweep.<id>` from slice 1 is removed. No sweep on every new commit for now. |
| 3 | Hub updates | **Automatic at a quiet hour; amends ADR 0028 decision 8.** When main has moved and nothing is running (no auto-run, chat turn or sweep), the hub applies the update in a quiet window before the nightly sweeps, with the existing supervised restart. After the restart it checks itself (it answers, its database opens) and rolls back to the previous commit if that fails. The morning brief lists the update with one-tap rollback. **Update now** stays for daytime. |
| 4 | When the sweep itself breaks | **Retry once, then alert.** A sweep that fails because of the machine (no simulator, Xcode changed, a crash), not the app, retries once after a short wait. If it fails again, the hub pushes "Mali Ritam sweep broke: \<reason\>" and files a hub finding, so a hub auto-run can fix the sweep code. |

## Order of work

1. **Push and brief on:** Luka creates the ntfy publish token himself (`ntfy token add --label=hub luka`, `docs/mac-mini.md` §3) and sets the four `HUB_PUSH_NTFY_*` / `HUB_PUBLIC_URL` values and `HUB_MORNING_BRIEF=true` in `.env`; agents never handle the token.
2. **Quiet-hour auto-update** with the post-restart check and rollback (`selfUpdate.ts`).
3. **Sweeps in the hub's scheduler**, retry once, alert and file a hub finding on a second failure; remove the launchd job and `setup:launchd --company`.
4. **The brief section and push** per project, linking to the card; the card itself is ADR 0045 slice 2.

## Consequences

- Luka's only routine touchpoint becomes the morning push and the card's Go / Later / Never.
- An update can now restart the hub at night without a tap. The quiet window, the idle check, the self-check with rollback, and the receipt in the brief are what make that safe; a failed self-check leaves the hub on the commit it ran before.
- Sweeps live in the hub process, so the hub has to be up for them to run (launchd's KeepAlive on the mini already keeps it up).

## Open questions

- The quiet window's exact times (proposal: updates from 01:30, sweeps from 02:30).
