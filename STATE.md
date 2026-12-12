# State

Updated: 2026-12-12T18:30:00.000Z

## Done
- **Switch like one agent (2026-12-12, `feat/switch-like-one-agent`):** agents plan slice b, ADR 0057. Decision brief (6,000 tokens), warm return per engine with a delta, "Send and continue on" on the card, one timeline line with View brief. Rehearsed with real Claude and Codex.
- **Thread experience (2026-12-12, `feat/thread-decisions`)** All six slices, TX01 to TX17. Touch actions, set-aside receipts, live status, immediate prose, prompt placement and review before sending. See `docs/ideas/2026-12-12-thread-experience-plan.md`.
- **Auto-run Start tells the truth (2026-12-12, `feat/auto-run-start-truth`):** agents plan slice a, ADR 0057. Start shows a checklist, then a run or reasons with one fix each. Queue-first sheet, Run on a finding, sweep off the click, "Queue as Auto Run". Rehearsed in dry runs on a scratch hub.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Next session: slice b2 ("Codex starts ahead") of the agents plan, on Opus 5.5 high; kickoff under "Slice b2" at the end of `docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md`. Then slice c.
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
