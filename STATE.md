# State

Updated: 2026-12-13T10:55:00.000Z

## Done
- **Tidy up v3 slice 2 (2026-12-13, `feat/tidy-composer`)** ADR 0061, composer on web and iOS. One press streams the cleaned words into the box; frame row with kind and guard chips, Restore, Changes, Undo. First words 0.76 s, nothing moves.
- **Changes slice 4 (2026-12-13, `feat/changes-s4-ship`)** ADR 0058, last slice. One shared watch, no polling, pinned reading with Updates available, full-screen files on the phone.
- **Engine chain and failover (2026-12-13, `feat/auto-run-failover`)** Agents plan slice e, ADR 0057. Seats in one stored chain; Codex seat behind a switch, off. A run moves one seat at a quota wall; an all-out queue restarts after the reset.

Older entries and full text: `docs/archive/state-log.md`

## In flight
- None

## Next
- Luka, iPhone over Tailscale: Changes after 10 s, 60 s and 10 min in the background, VoiceOver, touch comfort.
- Luka: on the next genuine Claude sign-in, approve in Anthropic and confirm the personal account. Check phone return. Never force a logout.
- From 2026-12-26: agents plan slice f ("Keep-warm, if justified"), Opus 5.5 high; kickoff under "Slice f" at the end of `docs/ideas/2026-12-12-agents-usage-auto-runs-plan.md`.
- Luka, real iPhone: Tidy up a dictated note.
- Next session: Tidy up v3 slice 3 (grounding) on Sonnet 5.5 high; kickoff at the end of `docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md`.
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
