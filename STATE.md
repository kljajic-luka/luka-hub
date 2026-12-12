# State

Updated: 2026-12-12T20:30:00.000Z

## Done
- **Measure and clock (2026-12-12, `feat/measure-and-clock`)** Agents plan slice c, ADR 0057. Warm or cold with the cause, the hub's own calls today in Usage, a one-shot reset clock and one gate for hub turns.
- **Codex starts ahead (2026-12-12, `feat/codex-starts-ahead`)** Agents plan slice b2, ADR 0057. The next turn's own child waits, checked. Request to engine start 79 to 121 ms, was 1.4 s.
- **Quota kickoff (2026-12-12, `fix/claude-clock`)** ADR 0059 restores opt-in starts on Claude, dedicated Codex Plus and active Gemini. Auto-runs use remaining quota until exhausted.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Changes slice 3 is separate. See ADR 0058 and the approved Changes plan for thread and turn boundaries.
- Next session: slice d ("Guards") of the agents plan, on Fable 5.2 high; kickoff under "Slice d" at the end of `docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md`.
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
