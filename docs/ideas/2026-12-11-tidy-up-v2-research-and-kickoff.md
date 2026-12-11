# Tidy up v2: research notes and slice 1 kickoff

- Date: 2026-12-11
- Author: Claude Code (Opus 5.5), from a brainstorm with Luka
- Decision: [ADR 0047](../adr/0047-tidy-up-intent-compiler.md)

## Research notes

These come from a quick web pass of about 12 searches. Three official pages were read in full; the rest are search summaries and are marked as unverified.

1. **Act or advise is the main thing that changes between task types.** Anthropic publishes two opposite blocks: `<default_to_action>` and `<do_not_act_before_instructions>`. https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices
2. **Stop using CAPS, "CRITICAL" and "think harder".** Newer models over-apply them. Claude Code's docs say how deep the model reasons is set by effort, not wording; rules that must never bend belong in hooks. https://code.claude.com/docs/en/best-practices
3. **Ambition is information about scope.** Claude reads requests conservatively, so "be ambitious" still helps because it says how far the work should reach. https://code.claude.com/docs/en/best-practices
4. **Always give a way to verify the work, and ask for evidence** (command output, screenshot) rather than a claim that it passed. Same source.
5. **Write at the "right altitude"**, explain why behind rules, start minimal. https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
6. **OpenAI:** make reasonable, reversible assumptions and state them; ask only about blockers or decisions only the user can make. https://developers.openai.com/api/docs/guides/prompt-guidance.md (the "outcome-first" summary is unverified)
7. **Gemini 3** answers tersely by default and wants verification steps stated in the prompt. https://docs.cloud.google.com/vertex-ai/generative-ai/docs/start/gemini-3-prompting-guide
8. **Optimizers such as DSPy MIPROv2 and GEPA need a dataset and a score.** They can't run per request, but they can tune the rewriter's own prompt offline. GEPA: https://arxiv.org/abs/2507.19457
9. **Rewriting helps on average but can hurt.** BPO (https://arxiv.org/abs/2311.04155) and Rephrase-and-Respond (https://arxiv.org/abs/2311.04205) show gains. 2026 papers on single-pass rewriting losses and on agent intent drift were seen only as summaries (unverified).
10. **Agents ask good questions but can't tell when to ask.** Ambig-SWE: https://arxiv.org/abs/2502.13069
11. **Evaluate with a pairwise LLM judge in both orders**, with flips counted as ties. https://arxiv.org/html/2406.07791v9

## Mode skeletons (starting point for slice 2)

- **execute:** goal → context the agent can't see → constraints and ambition → done = a named check with evidence → act by default and state assumptions.
- **debug:** symptom, exact error, how to reproduce → where to look → failing test first → root cause and evidence that the test now passes.
- **plan:** problem → constraints and non-goals → don't edit files → options with trade-offs, a recommendation and open questions → interview Luka with multiple-choice questions → ADR.
- **brainstorm:** topic → what's decided or ruled out → Luka's open uncertainties, verbatim → ambition lines → no implementation → interview Luka → idea doc.
- **research:** question → what a good answer looks like → sources to include or exclude → hypotheses with confidence → cite and flag anything unverified.
- **review:** target → criteria and severity threshold → findings with file:line and confidence → no edits.

## Slice 1 kickoff (copy-paste)

```text
Build slice 1 of ADR 0047 (Tidy up v2 intent compiler) in luka-ai-hub. Read docs/adr/0047-tidy-up-intent-compiler.md and docs/ideas/2026-12-11-tidy-up-v2-research-and-kickoff.md first, then apps/server/src/promptTidy.ts, the /api/prompt/tidy route in apps/server/src/server.ts, apps/web/src/utils/promptTidy.ts and apps/web/src/components/TidyPanel.tsx.

Scope for this PR:
- Pass 1: a Haiku (low effort) call that returns a JSON intent card {mode: execute|debug|plan|brainstorm|research|review, goal, ambition: conservative|solid|frontier, stance: act|advise, uncertainties[], mustKeep[], tone}. Parse it strictly, with a safe fallback (mode "execute", ambition "solid") when it fails. Antigravity is the fallback runner.
- Pass 2: today's Sonnet render, now also given the card. It adds a "What I'm unsure about" section that keeps Luka's hedges in his words, ambition scope lines (no CAPS, no "think harder"), and the act-or-advise stance line. In plan and brainstorm modes the stance line tells the agent to research and then interview Luka with multiple-choice questions.
- Return the card with the result and show a chip in the composer ("Plan · frontier ▾"). Changing mode or ambition renders again from the same card, with no new extraction.
- Keep the current invented-file and dropped-token check and its repair pass.
- Tests for card parsing, the fallback, and rendering again from a changed chip.

Not in this slice: per-target templates, verification against the card, the narrower asking rule, the pairwise eval (slices 2 and 3).

Work on a feat/<slug> branch; run typecheck, lint, test and build; open a PR.
```

## Slice 2 kickoff (copy-paste)

Slice 1 is built: `extractIntentCard`, `parseIntentCard`, `intentCardRenderLines`, `STANCE_LINES` and `AMBITION_LINES` in `apps/server/src/promptTidy.ts`, the card and chip in `POST /api/prompt/tidy`, and the `IntentChip` in `apps/web/src/components/TidyPanel.tsx`.

```text
Build slice 2 of ADR 0047 (Tidy up v2 intent compiler) in luka-ai-hub. Read AGENTS.md, docs/LESSONS.md, docs/adr/0047-tidy-up-intent-compiler.md and this note (docs/ideas/2026-12-11-tidy-up-v2-research-and-kickoff.md, the mode skeletons) first, then apps/server/src/promptTidy.ts (intent card, STANCE_LINES, AMBITION_LINES, intentCardRenderLines, runPromptTidy) and the /api/prompt/tidy route in apps/server/src/server.ts.

Scope for this PR:
- Templates per mode and per target, kept as small deltas over one base: the six mode skeletons from this note; XML-tagged sections for Claude Code, a terser outcome-first shape with inline verification steps for Antigravity/Gemini. The target is the thread's active agent. No reasoning instructions in the text.
- Verification against the card: deterministically check that every mustKeep item and every uncertainty survived the render (allow light normalisation), next to today's invented-file and dropped-token check, with the same single repair pass and warnings.
- The narrower asking rule (decision 9): Tidy up asks Luka questions only in execute and debug modes, and only for a choice that would change what gets built; in plan, brainstorm and research the uncertainty goes to the agent.
- Tests for each mode/target template, the card verification and its repair, and the asking rule.

Not in this slice: the pairwise eval (slice 3; ops/eval-tidy.mjs still calls runPromptTidy without a card).

Work on a feat/<slug> branch; run typecheck, lint, build, then test; open a PR with the .github template.
```
