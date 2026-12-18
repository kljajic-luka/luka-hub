# Claude Code execution protocol

**Read the current tree before writing.** At packaging, Calm 01 and 04 were merged. 05 had a dedicated owner and Luka's side-by-side review gate. Don't start another copy, approve it on his behalf or assume this handoff authorizes product rollout. [Readiness and all pasteable prompts](../kickoffs.md).

## One sequence

[Combined audit order](../../2026-12-16-iphone-and-mac-build-order.md) schedules 12b and 13 once each. Follow ADR 0075 for action placement.

Follow the [existing plan](../../2026-12-13-calm-and-fun-execution-plan.md). Run 05 with its explicit check-in, then 06, 02, 03, 07, 08 and 09 using that plan's original prompts. Keep the assigned owner where work is active. Compare Home compatibility during these steps without moving Home work forward. A shared bar must allow the two-row layout, scoped tones, native editor and a status slot, without forking its send logic.

Use the 13 prompts below in place of the broad 10, 11, 12, 13, 16 and 20 prompts. These are **thirteen scoped sessions within the existing rollout** (10e2 split from 10e on 2026-12-15). The remaining shared slices keep their existing prompts and order. No parallel edits to the same ownership boundary.

| Slice | PR boundary | After | Claude Code · high | Initial status |
|---|---|---|---|---|
| 10a | Unified Home state | 09 | Opus 5.5 | Built 2026-12-15 behind `calmUi`, no visible change. One projection over every Home source; see the plan's slice 10 |
| 10b | Draft routing and first dispatch | 10a | Opus 5.5 | Built 2026-12-15 behind `calmUi`. Per-project drafts, Browse and New make nothing, explicit move, one thread and one turn per first send; see the plan's slice 10 |
| 10c | Safe answers and retries | 10b | Opus 5.5 | Built 2026-12-15 behind `calmUi`, not drawn yet. Hub-decided one-tap answer (reply-only, read-only turn) and verified retry; see the plan's slice 10 |
| 10d | Morning delivery and verdicts | 10c | Opus 5.5 | Built 2026-12-15 behind `calmUi`, not drawn yet. One offer per local date across surfaces, Later and opening apart from verdicts, Home verdicts on the version they saw; see the plan's slice 10 |
| 10e | Mac Home composer and Flow | 10d | Fable 5.2 | Built 2026-12-15 behind `calmUi`. Home B on New: the centred bar, five controls, one story from Home's state, Flow under the bar; Inbox keeps the old Home until 10f; see the plan's slice 10 |
| 10e2 | Fuller Soot and apricot eyes | 10e | Fable 5.2 | Built behind `calmUi`. See slice 10 and the `mascotRig`, `idleLife` and `calm-home` checks |
| 10f | Mac Inbox and project parity | 10e and 10e2 | Fable 5.2 | Built behind `calmUi`. [Route record and checks](../inbox-proof.md) |
| 11 | Sidebar and mini Soot | 10f | Fable 5.2 | Built 2026-12-14, ahead of 10a to 10f at Luka's request. It reads no Home state. The Home batch supplies the draft destination and Inbox |
| 12a | iPhone root and sheets | 11 | Fable 5.2 | Built 2026-12-16 behind `calmUi`, iPhone default off. Web #317, native sheets and edge Back in the 12a native PR, checked on the simulator and an iPhone |
| 12b | Native composer, voice parity and iPhone Home travel (ADR 0073 M04) | 12a | Fable 5.2 | Session 09 in review. Keep physical VoiceOver, simulator and dispatch timing as explicit gates; not rollout approval. |
| 13 | Palette and native menus | 12b | Fable 5.2 | Built 2026-12-17 as session 10. Simulator, Mac app and craft checked; physical VoiceOver, hardware keyboard and IME are Luka's device check. No rollout change |
| 16 | Remaining send travel and attachment motion | 15 | Fable 5.2 | Planned |
| 20a | Mac default on | Luka's call, ahead of 14 to 19 | Opus 5.5 | Built 2026-12-15, [ADR 0071](../../../adr/0071-calm-default-on-the-mac.md). Calm is the Mac default, rollback kept, QA shows Calm without a flag. Shortens the 14 days to about three of Luka's own days |
| 20 | Release audit and rollout (the rest) | 19 | Opus 5.5 | Planned. Required craft checks, counter review and the annoyance cuts. The default and the window moved to 20a |
| 20b | Remove the Mac legacy layout | 20a | Opus 5.5 | Built 2026-12-18, plan slice 21. Luka waived the counter and VoiceOver gates ([ADR 0071](../../../adr/0071-calm-default-on-the-mac.md), amended). A wide window is always Calm; the switch stays for the iPhone and narrow windows, whose Calm default is next. Preflight keeps `calmUi` branches falling |
| 20c | Calm default on the iPhone and narrow windows | 20b, 12b, 13 | Opus 5.5 | Built 2026-12-18, plan slice 21, second step. With nothing stored the iPhone app and a window under 900 px are Calm; a stored `0` stays legacy and a stored `1` Calm. No legacy code deleted. Next: delete the iPhone and narrow legacy layout after Luka's few days of iPhone Calm use |

After 13 run **14 then 15** from the original plan before 16. After 16 run **17, 18 and 19** before 20. Run **21** (20b) separately after the three-day observation gate (ADR 0071); built 2026-12-18 with the gates waived. Its second step, 20c (the iPhone and narrow default), is built; the delete step waits for a few days of Luka's iPhone Calm use. Attach a merged PR and tested evidence to each completed row. If a newer implementation already meets a contract, record proof and avoid rewriting it. If one PR grows beyond a reviewable boundary, split it with a passing compatibility checkpoint. Don't skip the remainder.

## Personal profile

Use the existing personal subscription. Check account and resolved model with `/status` before work. No API spend, work profile, silent switch or service upgrade. Suggested launches from the repository root, only if available on the personal plan:

```sh
CLAUDE_CONFIG_DIR="$HOME/.claude-personal" claude --model claude-opus-5-5 --effort high
CLAUDE_CONFIG_DIR="$HOME/.claude-personal" claude --model claude-fable-5-2 --effort high
```

Opus for state, persistence, race conditions and release evidence. Fable for visual implementation, Apple interaction and motion. This is an allocation recommendation matching the [shared handoff](../../2026-12-13-calm-and-fun-handoff.md). Versions and access can change. See [Claude Code model configuration](https://code.claude.com/docs/en/model-config) and [Opus 5.5](https://www.anthropic.com/claude-opus-5-5). These models are for engineering sessions only. The app's selected engine and Tidy pipeline are independent.

## Execution protocol for every implementation prompt

1. Read the repo rules, CLAUDE.md, STATE.md and docs/LESSONS.md. Verify personal git and model identity. Check current merged main, open PRs, working trees, dependency evidence and the [rollout](../../2026-12-13-calm-and-fun-execution-plan.md). Protect unrelated work and the live hub. Use one isolated branch PR from current main. If occupied, give the owner and exact dependency. Never merge someone else's change.
2. Read [0067](../../../adr/0067-home-workspace.md), [0066](../../../adr/0066-calm-and-fun.md), the [package index](../README.md), the original parent kickoff, shared gates and applicable ADRs. Search [calm](../../../research/2026-12-13-ux-calm-default-surface/ledger.md), [playful](../../../research/2026-12-13-ux-playful-delight-motion/ledger.md), [Tidy](../../../research/2026-12-12-ux-tidy-up-prompts/ledger.md) and other relevant ledgers. Extend built work, respect parked and rejected entries. Keep reads targeted. Load the HTML in a browser instead of feeding embedded fonts to the model.
3. Reproduce current behavior in a disposable fixture. Trace each action from visible target to authoritative owner and back. Write failing tests for the gap. Preserve legacy behavior behind `calmUi` and feature-specific flags. Keep old clients compatible. Use existing primitives. No fake success, agent calls for mock data, new cloud storage, private content, unrelated refactor or broad rule changes.
4. Implement only this boundary. Compare both device states at each step, including a regression check on the unchanged device. Read [design latitude](../README.md) before diverging. Resolve ordinary engineering details with tests. For a genuine product conflict use a clickable card, at most three options, best fit first labeled “(recommended)” with a trade-off. Keep it open until answered. Do not reopen settled choices.
5. Apply [proof.md](../proof.md) and parent stop gates. On failure fix within scope or stop with evidence. Update status here and in the original plan, ledger rows with tested references and STATE. No claims for unverified native behavior. Run all five checks using `node ops/qa/checks.mjs` before push. Follow repo PR, gallery and merge policy subject to explicit review gates. No direct main push, deploy or default flip outside the scheduled step.
6. Hand off only durable evidence. Give the base and PR, test results, missing device checks, design discrepancies, rollback path and next exact kickoff. Clean your own temporary resources. Do not pre-start the next session.
