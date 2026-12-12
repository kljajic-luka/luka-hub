# State

Updated: 2026-12-12T18:44:51.000Z

## Done
- **Changes slice 2 (2026-12-12, `feat/changes-s2`)** One Uncommitted revision, folded rows, separate staging and guarded actions. Temporary trees only. See `docs/research/2026-12-12-ux-changes-view/slice-2.md`.
- **Changes slice 1 (2026-12-12, `test/changes-s1-verify`)** Four Chrome contradictions. Frozen 149 ms, live 78 ms p95 for 25 files. ADR 0058. Stopped before production storage and UI.
- **Switch like one agent (2026-12-12, `feat/switch-like-one-agent`):** agents plan slice b, ADR 0057. Decision brief (6,000 tokens), warm return per engine with a delta, "Send and continue on" on the card, one timeline line with View brief. Rehearsed with real Claude and Codex.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Changes slice 3 is separate. See ADR 0058 and the approved Changes plan for thread and turn boundaries.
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
