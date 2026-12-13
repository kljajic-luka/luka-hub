# 0061. Tidy up v3: the model cleans the words, code builds the frame

- Date: 2026-12-12
- Status: Accepted, all five slices built on 2026-12-13: server, composer (web and iOS), grounding, question chips and Restructure, and the eval with its gate and the clash chips. Decision 6 amended the same day: Restructure runs at low effort, see below. Decision 7's word list for whisper was measured and not turned on: no size helped (plan, "Slice 3 result")
- Deciders: Luka (nine interactive answers), Claude Code
- Amends: ADR 0047 decisions 6, 7 and 9, and replaces its slices 2 and 3. Builds on ADR 0038 and ADR 0021.
- Plan, measurements and slice 1 kickoff: [docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md](../ideas/2026-12-12-tidy-up-clean-and-frame-plan.md)
- Research: [report](../research/2026-12-12-ux-tidy-up-prompts/report.md), [TU ledger](../research/2026-12-12-ux-tidy-up-prompts/ledger.md)

## Context

Tidy up (ADR 0047, slice 1) makes two to three model calls and returns nothing until the last one ends. Luka's usage log for 10 to 11 December shows a median of 5.7 s for the intent card and 10.0 s for the rewrite, so the box changes after about 15 s.

The model rewrites the whole text and also writes the stance and ambition lines, which are fixed strings in code. The context is two Markdown excerpts and matching file names, so a spoken mention of a decision record cannot be resolved.

A research report proposed a conservative single-call rewriter. It was written without ADR 0047 or the code. Three of its points did not fit: a fixed Task and Requirements shape (it flattens tone, the complaint behind ADR 0047), a paid API key (killed idea ki-2026-006, ADR 0051 decision 4b), and an iOS PWA microphone plan (the hub has a native app and a local whisper server).

A timing run on 2026-12-12 showed that the subscription path is fast enough once Claude Code's default system prompt is replaced with a short one: Sonnet at low effort gave first words in 0.8 to 1.1 s and finished a 900-character sample in 2.8 to 3.0 s.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Core job | **Clean words plus a code frame.** The model only cleans Luka's own words, nearly lossless: fillers, abandoned starts, clear mishearings. It adds nothing and does not reorganize. Code adds the frame: stance and ambition lines, references, decided and open points. Every frame item is visible and removable. |
| 2 | Engine | **Claude subscription through the unmodified CLI, Sonnet at low effort, one streamed call** with its own short system prompt (`--system-prompt`, never `--bare`). No API key. Fallback order: Claude Haiku, Antigravity's fast model, then fail open with the text untouched. |
| 3 | Grounding | **Code shortlists, the same call confirms.** A hash-built FTS5 index per workspace (path, title, record number, status, first paragraph). Exact hits become references at once. For vague mentions code passes its top 8 candidates and the model names the match in a trailer after the text. Code drops any pick that is not in the shortlist, does not exist or is superseded. |
| 4 | Questions | **Up to three optional chips with defaults, never blocking.** A chip never tries to settle a doubt Luka voiced himself. An untapped chip goes to the agent as an open question. |
| 5 | Review UI | **Stream in place with a frame row below.** The Original and Tidied toggle, Undo, Esc, the "you kept typing" protection and no auto-send stay as built. A dropped literal or negation shows as a chip with one-tap restore. A diff is shown only on demand. |
| 6 | Long input | **Restructure on request.** Offered at about 150 words or more; one extra Sonnet call (medium effort; low since slice 5, see "Amended in slice 5") that groups points under short headings and adds nothing. |
| 7 | Voice | **One pipeline, started by Luka's press.** `/api/voice/tidy` is retired. The index feeds the local whisper server a short ranked word list. No automatic clean, because that would send a raw transcript to a cloud engine without a press. |
| 8 | Learning | **Log now, learn later.** Each run is recorded locally (raw, cleaned, sent, chips, guard hits, timings, outcome). No past pairs reach the model until the eval shows a gain, and any learned rule is proposed for Luka to accept. |
| 9 | Order | **Build first, measure after.** Five slices; the eval set and the gate come in slice 5. From then on a prompt or model change must show zero lost literals or negations, no net pairwise loss and median first words within 1.5 s. |

## Amended in slice 5 (2026-12-13)

- **Decision 6, effort.** The first run of the gate blocked Restructure as shipped: median first words were 2.32 s against the 1.5 s bar, because medium effort thinks first on long notes (up to 12 s). Over 21 runs each, low effort gave 1.02 s and no failed check, medium 1.09 s and one lost condition, and the judge called all 21 pairs a tie. Luka picked low effort on a question card. The prompt now also says not to think first, which keeps the longest notes near 1 s.
- **Decision 9, how the gate is enforced.** `npm run eval:tidy -- --accept` writes `ops/tidy-eval/accepted.json` only when the run passes. A test compares that version with the prompts, models and efforts in the code, so CI stops a change that skipped the gate.
- **Clash chips** (TU10). Code shortlists up to 8 decision lines from accepted records, the same clean call names a line the request would break, and code checks the pick. Only Luka sees the chip: it is never part of the frame. He can dismiss it or send the record along as a reference.

## Consequences

- Each tidy is one model call instead of two or three. Changing the kind, the ambition or the target agent re-renders the frame in code with no call.
- There is no repair call. A guard miss is shown to Luka with a restore action instead of being fixed by a second rewrite.
- Every tidy draws on the same 5-hour Claude window as agent turns. Calls are recorded as `prompt_tidy` so the usage view shows the share.
- Until slice 5 nothing measured whether Sonnet keeps every hedge and negation. Since then a prompt, model or effort change costs about 160 real calls and a few minutes before it can merge.
- ADR 0047 decisions 1 to 5, 8 and 10 stay. Stance, ambition and per-target shape are now applied by code, not written by a model.

## Open questions

- Does the first tidy after a long pause stay under 2.5 s to first words, or is a pre-warm on composer focus worth its quota? One sample so far (slice 1, after 7 idle hours, through the server): 1.42 s.
- Does streaming into the native iOS text field stay free of flicker, or does iOS get the land-whole fallback?
