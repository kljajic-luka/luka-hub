# State

Updated: 2026-12-12T20:30:00.000Z

## Done
- **Measure and clock (2026-12-12, `feat/measure-and-clock`)** Agents plan slice c, ADR 0057. Warm or cold with the cause, the hub's own calls today in Usage, a one-shot reset clock and one gate for hub turns.
- **Claude reconnect (2026-12-12)** ADR 0060. Personal login check, inline browser handoff and optional one-time code. Drafts stay local. No replay.
- **Changes slice 3 (2026-12-12, `feat/changes-s3`)** Opens on This thread, through commits and engine switches. Last turn and Branch under More, one hub writer per folder, bounded history. See `docs/research/2026-12-12-ux-changes-view/slice-3.md`.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Luka: on the next genuine Claude sign-in, approve in Anthropic and confirm the personal account. Check phone return. Never force a logout.
- Changes slice 4, live review and phone: kickoff in `docs/ideas/2026-12-12-changes-slice-4-kickoff.md`.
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
