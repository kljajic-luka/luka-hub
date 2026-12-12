# Tidy up: how to turn spoken input into grounded, faithful agent prompts

- Report date: 2026-12-12
- Run: by hand in a deep research tool. Sources are linked inline in the report.
- Drafted by hand from the report's recommended pipeline, its experiments and its decision list (the report has no claims table). Every row starts as open until Luka decides.
- Related: [ADR 0047](../../adr/0047-tidy-up-intent-compiler.md), [Tidy up v2 research notes](../../ideas/2026-12-11-tidy-up-v2-research-and-kickoff.md).

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| TU01 | Build Tidy up as a conservative, single-call rewriter that never loses or invents a requirement, grounds vague mentions in the repo, and keeps every step visible and reversible. | open | Report recommendation and executive summary. Not checked against the code yet. |
| TU02 | Build a 30 to 50 case golden set from Luka's own past requests (plus about 20 synthetic cases) before any UI work, scored by code checks first and then binary LLM judges, and compare raw, light cleanup, full rewrite and rewrite plus review, with raw passthrough as the honest control. | open | Report experiments 2 and 3 and conclusion. Not checked against the code yet. |
| TU03 | A local pre-pass in code: snapshot the raw text, redact secrets, extract literals (numbers, versions, paths, identifiers, decision record ids, negations), match against repo vocabulary to produce hints rather than replacements, and pass short clear input through unchanged. | open | Report pipeline stage 2. Not checked against the code yet. |
| TU04 | Context pick: a cached manifest of every Markdown file (path, title, decision record number, status, aliases, when relevant) and 3 to 5 deterministic picks, excluding superseded and draft decision records and rules the target agent already auto-loads; cache the whole corpus instead if an audit shows it is small. | open | Report pipeline stage 3, "Context selection" and experiment 4. Not checked against the code yet. |
| TU05 | One streamed call to Claude Haiku 5.5 with thinking off, the manifest in a cached prefix, picked documents and `<raw_message>` after the breakpoint, and the cache pre-warmed on input focus; Sonnet 5.5 behind a "Stronger rewrite" action. | open | Report "Model choice" and decision 3; the report calls the model choice a hypothesis. Not checked against the code yet. |
| TU06 | Output plain Markdown in a fixed shape (Task with mode, Context, Requirements, Do not, Done when, Notes), only sections with content, no longer than the input, with no added scope, no invented done-check and no emphasis words; convert indirect phrasing into an explicit mode. | open | Report "Output format" and Q1. Not checked against the code yet. |
| TU07 | A meaning guard in code at stream end: check literals, negations, path existence, new proper nouns and length ratio, and show chips such as "Dropped: never" with one-tap restore. Prototype it against the golden set first. | open | Report pipeline stage 6 and experiment 6. Not checked against the code yet. |
| TU08 | Review UI: stream into the field dimmed until final, keep the original one keystroke away (Original toggle, Cmd/Ctrl+Z), show Used / Assumed / Unclear chips, an on-demand diff, Regenerate, and Send as the single primary action; never block Send and never auto-send. | open | Report "UI flow", Q4 and decisions 7 and 8. Not checked against the code yet. |
| TU09 | Clarifying questions capped at three, non-blocking, each with a recommended default, re-rendering the prompt when answered, and never asking what the repo answers. | open | Report Q3 and decision 5; the non-blocking variant is the researchers' synthesis with no shipped precedent. Not checked against the code yet. |
| TU10 | Conflicts with an accepted decision go to an "Unclear" chip, never silently resolved and never pasted into the prompt. | open | Report "Context selection" and experiment 7. Not checked against the code yet. |
| TU11 | Log raw text, sent text, edit distance, time to first token, cache tokens and accept, edit or reject, for the eval and any later learning; keep that data local to the Mac mini. | open | Report pipeline stage 8 and decision 9. Not checked against the code yet. |
| TU12 | Measure time to first token and total time on the real prompt from the Mac mini for Haiku 5.5, Sonnet 5.5 and the other candidates, cold and warm cache. | open | Report experiment 1. Not checked against the code yet. |
| TU13 | Capture stays on iOS keyboard dictation for now; an in-app mic with server speech recognition and repo keyterms is phase 2, after on-device tests of the standalone PWA. | open | Report pipeline stage 1, experiment 5 and decision 6. Not checked against the code yet. |
| TU14 | Keep a local model (Qwen3.5-9B) only as an offline and secret-bearing-input fallback. | open | Report "Model choice" and experiment 11. Not checked against the code yet. |
| TU15 | Set an eval pass bar that blocks a prompt or model change (promptfoo or a vitest harness). | open | Report decision 10. Not checked against the code yet. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Claude Haiku 5.5 costs $0.10 in and $0.50 out per million tokens, with a 5x price step above 100,000 prompt tokens | 2026-12-12 | 2027-03-12 |
| Haiku 5.5 streams about 215 to 257 tokens per second depending on effort (Artificial Analysis) | 2026-12-12 | 2027-03-12 |
| OpenAI's `whisper-1` and `gpt-4o-transcribe` shut down on 2027-02-26 | 2026-12-12 | 2027-02-26 |
