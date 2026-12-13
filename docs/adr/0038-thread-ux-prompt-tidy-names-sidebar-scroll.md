# ADR 0038 — Tidy up, thread names, sidebar status and thread scrolling

Accepted 2026-12-10 by Luka in a brainstorm with Claude. ADR 0037 is already taken on another branch.

## What was true before

- **Tidy up** (ADR 0021) is offered only on voice notes of 25 words or more. It runs a fast model (Claude Haiku at low effort, or the selected Antigravity model at its lowest level) that is given the project name and the transcript, nothing else.
- **Thread titles** are the first 45 characters of the first prompt. **Branches** come from word filtering (`feat/when-we-record-hub-you`).
- **Sidebar rows** show `Edit` (the agent may change files, as opposed to `Ask`) on almost every idle thread.
- **Scrolling** stopped dead when the pointer was over a code block, table or activity box: `.thin-scroll` sets `overscroll-behavior: contain`, so the wheel never reached the thread. Reproduced in Chrome 159: 0 of 900 px moved, 900 of 900 without the rule.

## Decisions

1. **Tidy up works on any prompt**, typed or spoken, and never sends anything by itself.
2. **It uses Claude Sonnet on the personal login with context**: project rules, `STATE.md`, relevant file names and the recent thread. Antigravity is the fallback.
3. **Smart questions**: when something important is unclear it asks one to three tap-to-answer questions, then writes a prompt with goal, context, constraints and done criteria. The original stays one tap away. _Superseded by [ADR 0061](0061-tidy-up-clean-words-code-frame.md) decisions 1 and 4: no fixed shape, and question chips never block._
4. **Quality is proven on Luka's real prompts**: about ten past raw prompts, rated before and after, adjusted until Luka is satisfied, then kept as a regression set.
5. **Names come from a cheap model**: an instant placeholder, then a short title and a matching `<type>/<slug>` branch within seconds. Manual rename stays.
6. **The sidebar is status first**: groups for Needs you, Working, Done and Earlier. A row shows state, live step, progress and agent. `Edit` goes away; only read-only threads get a mark.
7. **Scrolling is fixed and gains prompt jumping**: nested boxes pass the wheel on to the thread, and Luka can jump between their own prompts with the keyboard or a slim marker rail.

## Order

Three pull requests: (1) scrolling and prompt jumping, (2) names and sidebar, (3) Tidy up.
