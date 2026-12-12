# State

Updated: 2026-12-12T21:40:00.000Z

## Done
- **Guards (2026-12-12, `feat/usage-guards`)** Agents plan slice d, ADR 0057. A turn that runs out of usage gets a card: Continue on the engine with room, or Wait for reset. Cold-thread and model-change hints.
- **Tidy up v3 plan (2026-12-12, `docs/tidy-up-clean-and-frame-plan`)** ADR 0061, amends 0047. The model cleans the words, code builds the frame, one streamed Sonnet call on the subscription. Nine decisions, five slices. No code yet.
- **Measure and clock (2026-12-12, `feat/measure-and-clock`)** Agents plan slice c, ADR 0057. Warm or cold with the cause, the hub's own calls today in Usage, a one-shot reset clock and one gate for hub turns.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Luka: on the next genuine Claude sign-in, approve in Anthropic and confirm the personal account. Check phone return. Never force a logout.
- Changes slice 4, live review and phone: kickoff in `docs/ideas/2026-12-12-changes-slice-4-kickoff.md`.
- Next session: slice e ("Engine chain and failover") of the agents plan, on Fable 5.2 xhigh; kickoff under "Slice e" at the end of `docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md`.
- Next session: Tidy up v3 slice 1 (server only) on Fable 5.2 high (models per slice in the plan); kickoff at the end of `docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md`.
- Luka: check correction flags and hit counts after self-update.
- Next session: "Run the kickoff in `docs/ideas/2026-12-12-brain-core-gaps-kickoff.md`" (propose core.md edits for the replay gaps, Luka accepts, re-run the 40 cases).
- Luka, Sundays: the digest and the new health line on Home (two Sundays under 4 minutes, 40%+ accepted).
- Luka, phone and Mac checks for craft F4-F6 (list in the archive's 2026-12-12 Next).
- Threads v2 PR 3; Deep Research setup in Grok (ADR 0044). Auto-runs stay paused (ADR 0031, 0032).

## Open questions
- Deny-rule gaps: an interpreter still reads `.env`; Codex and Antigravity have no per-path deny. Sandbox later?
- Product onboarding: ask once whether to bypass permissions (`docs/ideas/2026-12-12-onboarding-permissions.md`).
- Codex MCP servers: same Allow / Block card as Claude?
- Most replay misses are small product calls; should per-repo decisions join the brain arm, or is the core the wrong lever?
