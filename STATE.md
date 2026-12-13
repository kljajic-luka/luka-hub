# State

Updated: 2026-12-13T18:00:00.000Z

## Done
- **Changes: a blocked file marks only itself (2026-12-13, `fix/changes-blocked-file`)** ADR 0058, amended. Protected and too large files keep a labelled row, unread; totals say partial. Ledgers of four tracks match the code.
- **Tidy up v3 slice 5 (2026-12-13, `feat/tidy-eval`)** ADR 0061, finished. `npm run eval:tidy -- --accept` gates every prompt, model or effort change (CI checks it); clash chips wrong 1 of 20; Restructure at low effort.
- **Tidy up v3 slice 4 (2026-12-13, `feat/tidy-questions`)** ADR 0061. Question chips and Restructure, web and iOS; Decided and Open reach the agent. First words 0.87 s; Restructure lands in 2.1 s.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Luka, iPhone over Tailscale: Changes after 10 s, 60 s and 10 min in the background, VoiceOver, touch comfort.
- Luka: on the next genuine Claude sign-in, approve in Anthropic and confirm the personal account. Check phone return. Never force a logout.
- From 2026-12-26: the rest of agents plan slice f (gate, terms, cards), Opus 5.5 high; kickoff under "Slice f" at the end of `docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md`.
- Luka, real iPhone: Tidy up a dictated note that names a file; answer a question chip; Restructure a long one; ask for something an ADR rules out.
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
