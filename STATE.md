# State

Updated: 2026-12-13T07:15:00.000Z

## Done
- **Tidy up v3 slice 1 (2026-12-13, `feat/tidy-stream-server`)** ADR 0061, server only. `/api/prompt/tidy/stream` cleans in one streamed Sonnet call with a guard, secret masking and `tidy_runs`. First words 0.8 s median on the 10 private prompts, guard fired on 0. Composer unchanged.
- **Guards (2026-12-12, `feat/usage-guards`)** Agents plan slice d, ADR 0057. A turn that runs out of usage gets a card: Continue on the engine with room, or Wait for reset. Cold-thread and model-change hints.
- **Engineering at Scale (2026-12-12, `docs/engineering-scale-phase2-proof`)** ADR 0062 Phase 1 live observation & Phase 2 enforcement proof complete; production stays in observation awaiting Luka's decision.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Luka: on the next genuine Claude sign-in, approve in Anthropic and confirm the personal account. Check phone return. Never force a logout.
- Changes slice 4, live review and phone: kickoff in `docs/ideas/2026-12-12-changes-slice-4-kickoff.md`.
- Next session: slice e ("Engine chain and failover") of the agents plan, on Fable 5.2 xhigh; kickoff under "Slice e" at the end of `docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md`.
- Next session: Tidy up v3 slice 2 (composer, web and iOS) on Fable 5.2 high; kickoff at the end of `docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md`.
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
