# 0047. Tidy up v2: an intent compiler that keeps curiosity

- Date: 2026-12-11
- Status: Accepted, slice 1 built (intent card and mode/ambition chip). Decisions 6, 7 and 9 amended and slices 2 and 3 replaced by [ADR 0061](0061-tidy-up-clean-words-code-frame.md) on 2026-12-12
- Deciders: Luka (12 interactive answers across three brainstorm rounds), Claude Code
- Builds on: ADR 0038 (Tidy up on any prompt), ADR 0021 (voice tidy)
- Research notes and slice 1 kickoff: [docs/ideas/2026-12-11-tidy-up-v2-research-and-kickoff.md](../ideas/2026-12-11-tidy-up-v2-research-and-kickoff.md)

## Context

Tidy up today (`apps/server/src/promptTidy.ts`, `POST /api/prompt/tidy`) works like this:

1. Code collects context: an excerpt of the project rules, the live sections of STATE.md, real file names that match the request, and the last 6 thread messages, about 14k characters in all.
2. One meta-prompt, the same for every request, asks Sonnet at medium effort (Antigravity as fallback) to rewrite the text as Luka. It may instead ask 1 to 3 multiple-choice questions.
3. A deterministic check catches invented files and dropped numbers, code spans and links, and allows one repair pass.

The prompt has one universal shape (Goal / Context / Constraints / Done when / Open questions). It doesn't know whether Luka wants an agent to *do* something or to *think with him*, and it doesn't know which agent will read the result.

Luka's main complaint is about stance, not facts. A tidied prompt loses his curiosity, his open uncertainty ("I don't know if…") and his invitation to be innovative. Brainstorm and plan requests come out reading like task specs, and his tone gets flattened.

Research backs this up (details in the ideas note):

- Vendors now recommend writing the prompt around the outcome and giving the model context, not following one template.
- The biggest difference between task types is an explicit "act" versus "advise" stance.
- Saying how ambitious the work should be gives the agent real information about scope. ALL-CAPS and "think hard" do not: how deep the model reasons depends on the effort setting.
- Rewriters often drift from what the user meant: they resolve ambiguity that should stay open, and they invent requirements.
- Agents are bad at telling when a request is underspecified.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Core job | **Intent compiler.** Tidy up keeps every one of Luka's ideas and compiles them into the shape that works best for this kind of task and this target agent. It adds done-criteria, verification and the right stance. It doesn't plan the work for the agent. |
| 2 | Task types | **Auto-detect plus a chip.** The intent card classifies the request as `execute`, `debug`, `plan`, `brainstorm`, `research` or `review`. The composer shows the guess as a chip (for example `Plan · frontier ▾`). Changing the chip renders the prompt again from the same card, with no new extraction. |
| 3 | Target agent | **Per-target adapter.** The intent stays the same, with small deltas per target: XML-tagged sections for Claude Code; a terser, outcome-first shape for Antigravity/Gemini with verification steps stated inline. Neither gets reasoning instructions in the text; effort is a setting. |
| 4 | Uncertainty and curiosity | **A first-class section.** Luka's hedges and open points stay in his own words under a section such as "What I'm unsure about, push me here". Tidy up never settles a question he left open; it hands it to the agent to explore. Questions are kept as questions. |
| 5 | Ambition | **A detected dial: `conservative`, `solid` or `frontier`.** Tidy up reads it from his words ("state of the art", "be innovative", "go deeper") and turns it into concrete scope lines, for example "survey current practice first, propose options beyond the obvious, say which is boldest and what it costs". No CAPS, no "think harder". The chip shows the dial and he can change it. |
| 6 | Pipeline | **Intent card, render, verify.** Pass 1 extracts a JSON intent card: `mode`, `goal`, `ambition`, `uncertainties[]`, `mustKeep[]` (facts, names, numbers, asides), `tone`, `stance`. Code picks the template for the mode and target. Pass 2 writes the prompt from the card and the original text. Verify checks deterministically that every `mustKeep` item and every uncertainty survived, keeps today's invented-file and dropped-token check, and allows one repair. |
| 7 | Models | **Haiku (low effort) writes the card; Sonnet (medium effort) renders the prompt.** The chip appears as soon as the card is ready, and total latency stays about where it is today. Antigravity remains the fallback for both passes. |
| 8 | Brainstorm and plan stance | **Advise, don't act, and interview Luka.** In `brainstorm` and `plan` modes the prompt tells the agent not to edit files, to research first, then to ask Luka interactive multiple-choice questions with a recommended option (AGENTS.md rule 5), and to record the outcome as an idea or ADR. In `execute` and `debug` modes it says the opposite: act by default, state assumptions, and finish on a named check with evidence (command output, screenshot). `research` asks for sources and confidence; `review` asks for findings with file:line references and no edits. |
| 9 | Asking Luka | **Only for blockers in execute mode.** Tidy up asks Luka questions before writing only when an `execute` or `debug` request has a choice that would change what gets built. In the explore modes (`plan`, `brainstorm`, `research`) uncertainty is a feature and goes to the agent. |
| 10 | Evaluation | **A pairwise judge on the private set.** Old and new outputs on Luka's real prompts in `.hub/tidy-eval/` are judged in both orders, and a flip counts as a tie. The rubric scores intent fidelity, how well curiosity and uncertainty survive, fit to the mode, and absence of invented requirements. We report the win rate, the flip rate and the deterministic check. GEPA-style offline tuning of the meta-prompts stays possible later; it is not in scope. |
| 11 | Delivery | **This ADR, then three PRs.** (1) The intent card and the mode/ambition chip, rendering through today's single template plus the stance and uncertainty sections. (2) Templates per mode and per target, verification against the card, and the narrower asking rule. (3) The pairwise eval in `ops/eval-tidy.mjs`. |

## Consequences

- Each tidy makes two model calls instead of one. The Haiku pass is cheap and fast, so cost rises a little and the chip shows up earlier than today's result.
- The card is a contract we can test: `mustKeep` and `uncertainties` turn "keeps nuance" into something a check can measure.
- Switching the chip is cheap, because the prompt is rendered again from the same card.
- Six modes and two targets mean up to twelve template variants. Keep them as small deltas over one base so they don't drift apart.
- The voice tidy (`/api/voice/tidy`, Haiku, transcript only) stays as it is; whether to merge the two is left open.

## Open questions

- Should the card also catch the emotional weight Luka puts on parts of a request ("really", "most important") and carry it into a priority order?
- Once slice 2 lands, should the voice tidy route through the intent card too?
