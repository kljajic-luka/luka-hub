# State

Updated: 2026-12-12T14:05:00.000Z

## Done
- **Quota checks (2026-12-12, `feat/quota-kickoff`):** Usage can check Plus at reset + 60s. No provider proves safe idle kickoff. Manual Codex only.
- **Second brain Slice 5 (2026-12-12, `feat/second-brain-slice-5-kickoff`):** 40 hard replay cases + `npm run brain -- replay` (clean no-brain arm, blind cards, McNemar). Luka's grades: 17/40 with brain, 18/40 without (p = 1.00), gate not met. "I had to re-explain myself" command, `brain_hits`, Sunday health check + Home line, `docs/LESSONS.md` cap of 40.
- **Second brain Slice 4 (2026-12-12, `feat/second-brain-slice-4`):** CLI deny rules on hub Claude turns; `source_trust` note and labels; "Copy Grok-safe pack". No compact hook (a real `/compact` kept the core once).

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Next session: slice a ("Start tells the truth") of the agents, usage and auto runs plan, approved 2026-12-12; kickoff at the end of `docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md`.
- Validate two idle Codex resets in Usage before revisiting automatic turns (subscription-window-kickoff idea).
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
