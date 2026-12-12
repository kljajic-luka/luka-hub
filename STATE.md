# State

Updated: 2026-12-12T17:47:06.000Z

## Done
- **Thread experience (2026-12-12, `feat/thread-decisions`)** All six slices, TX01 to TX17. Touch actions, set-aside receipts, live status, immediate prose, prompt placement and review before sending. See `docs/ideas/2026-12-12-thread-experience-plan.md`.
- **Auto-run Start tells the truth (2026-12-12, `feat/auto-run-start-truth`):** agents plan slice a, ADR 0057. Start shows a checklist, then a run or reasons with one fix each. Queue-first sheet, Run on a finding, sweep off the click, "Queue as Auto Run". Rehearsed in dry runs on a scratch hub.
- **Zero-spend quota checks (2026-12-12, `fix/zero-spend-kickoffs`):** ADR 0056 blocks all three prompt paths and Claude probes. Legacy opt-ins become read-only.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Changes view approved by Luka. Run the kickoff at the end of `docs/ideas/2026-12-12-changes-view-plan.md` on `docs/changes-view-plan`. Start with regression cases and the snapshot benchmark. Stop at the slice 1 gate.
- Next session: slice b ("Switch like one agent") of the agents plan, on Fable 5.2 xhigh; kickoff under "Slice b" at the end of `docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md`.
- Luka: check correction flags and hit counts after self-update.
- Next session: "Run the kickoff in `docs/ideas/2026-12-12-brain-core-gaps-kickoff.md`" (propose core.md edits for the replay gaps, Luka accepts, re-run the 40 cases).
- Luka, Sundays: the digest and the new health line on Home (two Sundays under 4 minutes, 40%+ accepted).
- Luka, phone and Mac checks for craft F4-F6 (list in the archive's 2026-12-12 Next).
- Tidy up v2 slice 2; Threads v2 PR 3; Deep Research setup in Grok (ADR 0044). Auto-runs stay paused (ADR 0031, 0032).

## Open questions
- Deny-rule gaps: an interpreter still reads `.env`; Codex and Antigravity have no per-path deny. Sandbox later?
- Product onboarding: ask once whether to bypass permissions (`docs/ideas/2026-12-12-onboarding-permissions.md`).
- Codex MCP servers: same Allow / Block card as Claude?
- Most replay misses are small product calls; should per-repo decisions join the brain arm, or is the core the wrong lever?
