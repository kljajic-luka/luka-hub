# Start a project you can try in the first session

2026-12-21 · Codex · Design for review · [Product decisions in ADR 0080](../adr/0080-first-web-journey.md)

**The order of work here is replaced by the [Jumpstart plan](2026-12-22-jumpstart-plan.md) (ADR 0081).** The walkthrough and the decisions to test still inform its slices 05 to 08.

The example, interaction details, technical approach and build order below are proposals. No implementation has started.

## First milestone

**Can the Hub improve a real product decision, then leave the next agent a project it can safely change?** Demonstrate both before automating discovery, building a web starter or adding a new workflow. See the [follow-up decisions](../adr/0080-first-web-journey.md#what-makes-the-hub-worth-choosing).

### Proposed trial · Change the first milestone without losing the goal

Use a real change to this project. The original plan began with a fix to starter verification. The revised plan starts with a comparison and defers that fix. The first-session goal, web target and account boundaries stay intact. The developer must see what will happen next and what is no longer authorized.

The existing [plan card](../../apps/web/src/components/KickoffPlanCard.tsx) shows a goal, first step, **Review plan** and **Start building**. It provides no inline revision control. [The build prompt](../../packages/core/src/projectStart.ts) uses the starting step, summary and answered decisions. This explains why keeping a revision consistent matters. It gives no evidence yet that one editing interaction is faster.

| | Original approach | One alternative |
| --- | --- | --- |
| Interaction | Edit the full proposal in place, then review the updated plan. | Select the affected step and describe what changed. See the old and new step, affected check and deferred work together. Expand to inspect the entire plan. |
| What it makes easy | Broad changes with all the context visible. | Verifying the consequences of one decision without rereading unrelated text. |
| What could go wrong | The reader might miss an obsolete check further down. | A compact view might hide a change in scope or make a broad rewrite slower. |

For example, the alternative might show **First explore two ways to revise a plan** and **Check that a new agent can change the winner safely**. Under **Still later**, keep the starter fix. Preserve the approved boundaries when either version is edited. Show an unexpected permission change as a blocker. No implicit approval.

### How to run it

1. **Agree on the observation.** Before trying either version, confirm the real task and success signal with the developer. The proposed signal is whether the developer can correctly state the next action, its check and the deferred task in less time, without missing a changed boundary. Allow the original to win. Record any other change that would make the trial unfair.
2. **Challenge the premise.** For this consequential choice, offer one explicitly selected independent reviewer the same goal, observed constraints and source material, withholding the preferred solution. Ask what would change the decision. Only surface a material objection, for example that the user actually needs a broad rewrite. If unavailable, mark the independent check missing. Never choose another account automatically.
3. **Make a fair pair.** Build only two disposable, interactive local versions of the same task in one small standalone web repo. Match copy, starting data, visual care, input method, viewport and response delay. Both get a correct updated plan and a working review action. Use fixed local responses and a fake build destination so neither can launch work. The fake destination records an explicit approval once and rejects obsolete revisions. This isolates the interaction from model quality. Keep a short recording of each.
4. **Observe a real user.** Let the developer use both without coaching or preference labels. For the second task, move the phone preview ahead of the desktop polish while preserving both device checks. Reverse the order of the versions to check for practice effects. Time from seeing the task to correctly describing the revised plan. Record errors, backtracking and the choice after trying both. Include one deliberately stale check for each version. Separate those fault trials from the timed runs.
5. **Decide.** Keep the alternative for another trial only if it wins both matched timings, the developer prefers it and it introduces no missed boundaries, stale approvals or accidental starts. If the original wins, retain it and drop the added interaction. For split results, change one detail and retest or report insufficient evidence. One person's result supports a local decision only. No simulated user can establish this result.
6. **Prove transfer on the winner.** Give a fresh agent a clean local clone of the chosen prototype and one new requirement. Keep the assignment outside the clone until handoff. Use a fresh session with no earlier chat, inherited personal memory or author coaching. Verify the context boundary with a harmless marker present only in the prior session. If isolation cannot be established, record the limitation and withhold a pass.

### Engineering challenge

Give the fresh agent this proposed follow-up. **Let me undo my last revision without making an old approval valid again.** Include only the approved behavior, decision rationale, setup and runnable tests in the trial repo. Keep this evaluator brief and the original transcript outside it.

Count one attempt as one uninterrupted assignment through the first submitted change. The agent can run and repair its own tests. No hints or second assignment. An independent check must show that undo restores the text, the previous approval stays invalid, review never dispatches work, and a fresh approval dispatches the restored revision just once. Prove the check catches a deliberately reused approval. Test the submitted revision from a clean clone without Hub configuration. Record any setup fix or repeated context as a miss.

### What to bring back

One short comparison with the two recordings, raw timings and errors, user preference, recommendation and strongest contrary observation. Beside it show the fresh agent's first submission, verification command, planted fault result and any coaching. Keep **works as specified**, **benefits the user** and **safe to extend** separate.

Advance only after showing an interaction improvement over the baseline and an independent handoff pass. If the baseline wins, keep it and revisit the problem before assuming automation is worthwhile. If only the handoff fails, repair the repo guidance or checks and repeat with a fresh agent. A missing observation stays open. Even success earns a review of which steps deserve automation, never blanket approval for six PRs.

## Later release walkthrough

**Start a project** already suggests a bakery. Use it to see whether the Hub can turn a few words into a useful product without making the developer manage a sequence of prompts.

> I sell sourdough on Saturdays. Let people reserve a loaf for pickup from their phone.

The developer chooses a builder or keeps their current eligible choice. One quiet line in the thread says **Checking how pickup works**. The Hub looks for the fact most likely to change the interaction. Here, does the baker actually offer different pickup times?

For this rehearsal, supply a sample menu that says “Saturday pickup, 9 to 11. No appointments.” This is fictional test input. It should change the design.

### One editable proposal

> **Reserve a Saturday loaf**
>
> **What customers can do**<br>
> Pick a loaf, see the pickup window and reserve once. Refreshing shows the same confirmation number.
>
> **Why one window**<br>
> Your Saturday menu lists 9 to 11 with no appointments. Show the window before confirming and skip the time picker. [View menu]
>
> **Look and feel**<br>
> Like a handwritten bakery ticket. Lead with the loaf, keep the price and pickup time beside the thumb, then turn the ticket into the receipt.
>
> **Later**<br>
> Online payments, sign-in and stock limits. Use sample orders locally.
>
> **How we'll check**<br>
> Tap twice quickly. Reload. There should be one saved order with the same number on the receipt.
>
> **Start building** · Edit

If the menu is missing, show **Assumption · One pickup window. No schedule supplied.** Surface uncertainty when the evidence cannot settle the choice. Never invent a source or run an external research job in the background. A material conflict gets one focused question that waits for an answer. Opening a source or editing the card leaves it pending.

**Try changing the proposal.** Type “Actually, offer 9 or 10.” Keep the original menu attribution, show the owner's override, add the time picker and update the test to check that the selected time survives refresh. Show the revised lines together before approval. An older card still open on a phone cannot start the previous version.

### When there is a better idea to test

Suppose the baker supplies a log of repeat orders. Offer **Reserve last week’s loaf again** alongside the original form. It could save typing, but someone might repeat the wrong quantity. Show the loaf, quantity, price and date before confirmation. Without repeat-order evidence, keep this as a hypothesis.

Agree on the trial with the baker. Compare time to a correct reservation and mistaken orders among returning customers who try each path. Keep the old form available. Record the agreed observation period and decision rule before starting. If there are no returning customers to observe, leave the benefit unknown. Never infer demand from passing browser tests.

### Build, try, refine

**Start building** accepts the visible revision once and starts one writer in an isolated worktree. The same thread shows one current action, for example **Checking that a second tap can't place a second order**. Keep the diff and logs one level deeper.

When the checks pass, the result could read like this.

> **Try the Saturday pickup**
>
> One reservation saved after two taps. The confirmation survived a refresh.<br>
> Checked at phone and desktop widths. [See test and screenshots]
>
> **Open preview** · Request a change

The developer can actually reserve a loaf. “Make the pickup time larger on the receipt” changes this version in the same thread. Keep the reservation test, capture the revised receipt and rerun the checks. Leave the last working revision available while the change is underway.

If the test finds two orders, show **Two taps saved two orders. Last working version kept.** Offer **Fix duplicate orders** and show the failing step. On the first build say **No verified version yet**. Missing checks get **Unchecked**. A changed revision gets **Needs recheck**. A screenshot proves appearance only. A narrow browser window must never be described as a test on a real phone.

### Switch builders or hand it to a teammate

At a checkpoint, pick another available engine in the existing picker. Show the approved outcome, last result and next action before continuing. If the first engine runs out of quota mid-edit, preserve the diff, stop the writer and mark the work unverified. A second engine can inspect it after explicit selection. Never replay an approval or start a second writer.

A teammate with only the repo follows its setup instructions, runs `./scripts/verify.sh`, opens a local preview and can change the pickup window. They need no chat export, account belonging to the author or Hub service. Test this with a local clone. No remote or deployment is needed.

## What to extend

| Existing path | Change to test |
| --- | --- |
| `apps/web/src/components/StartProjectCard.tsx`, `apps/server/src/modules/repos/routes.ts`, `apps/server/src/projects.ts` | Keep one input and the builder picker. The current seed copies the intention into committed files. Keep raw input in the local thread from the start, including when deriving names. Only approved, shareable text belongs in project history. |
| `apps/web/src/components/KickoffPlanCard.tsx`, `packages/core/src/projectStart.ts`, `apps/server/src/modules/runs/projectStart.ts` | Extend the existing card, prompt builder and provenance checks. The current metadata check controls display. Authorize the approved revision on the server before dispatch. Preserve older cards and ordinary projects. |
| `apps/server/src/modules/worktrees/`, `apps/server/src/modules/turns/codingRun.ts`, `apps/server/src/handoff/` | Reuse worktrees and Continue. Keep one approved journey and its assertion in the charter, runnable checks in the project and a short next action in project state. Do not duplicate the chat. |
| `apps/server/src/autoRun/guardrails.ts` and the existing craft checks | Reuse applicable checks where they fit. Have the Hub run the journey independently of the builder's summary. A generated app must also carry a standalone test. |

Keep the small starter in [B05](../research/2026-12-08-strategy-ai-native-blueprint/ledger.md) and the handoff in [H01 to H08](../research/2026-12-09-agents-seamless-handoff/ledger.md). B24 and B25 rule out a heavy specification workflow and a cloud sandbox per task here. Preserve [0075 F34 and F42](../adr/0075-iphone-and-mac-interactions.md) for review and unavailable engines. The architecture report's portable projects, targeted research and visible proof fit this release. Defer five starter families, watch controls, automated rule promotion and multi-tenant infrastructure. Never time out a question into consent.

## Candidate slices after the comparison

All six slices are deferred. After reviewing both results, keep only the steps the evidence justifies. Use one pull request per retained slice and stop at its exit test.

| Slice | Smallest useful change | Exit test |
| --- | --- | --- |
| 01 · Honest verification | Make the unconfigured starter script exit unsuccessfully and tell the builder how to install the first real check. Keep it stack neutral. | Execute it in a newly seeded temp repo. It fails clearly, leaves a clean tree and remains executable after a local clone. Existing projects stay untouched. |
| 02 · Private kickoff | Keep raw input out of the new project's initial commit and names. Limit the planning turn to read-only research even when Edit is the default. | Plant a unique private string. Inspect all commits, paths and tracked files. Reject a preapproval write and a request to send Deep Research. Confirm ordinary kickoff still works. |
| 03 · One proposal | Extend the kickoff data and editable card with the journey, one assumption, source or uncertainty, consequence, design, exclusions and observable check. | Replay the menu, no menu and owner override. Inspect a compact before and after on phone and desktop. No dispatch on review, edits, silence or stale approvals. |
| 04 · One approved build | Bind approval to the saved revision and selected builder. Reuse the current worktree path. Supply a minimal web starter with locked dependencies, setup, local sample data and real browser tests. Leave visual design to the proposal. | Double submit and reconnect start one build. Confirm a local repo without a remote works. In a clean clone a real reservation persists. Plant a duplicate write and require the check to fail. |
| 05 · Proof and preview | Run the approved assertion outside the writer, record revision, test result and screenshots, and open a private preview. Keep a previous good revision when a requested change fails. | Reject missing tests, stale evidence and a builder claiming success after a failed check. Exercise a revision and a failure. Open on desktop and a real paired phone. Stop preview processes on close. |
| 06 · Independent continuation | Attach the approved outcome, current revision, portable test command, last result and next action to the existing handoff. | Switch engines once by hand. Separately clone into a new folder with no Hub configuration. Both must extend the journey without retyping it. Scan full history for private inputs. |

### Decisions to test in the slices

- **Research.** Prefer the developer's supplied evidence, then a small reproducible experiment or permitted source lookup. Record the source and the consequence separately. A claim about customer preference stays an assumption without evidence. If no research path is available, say so.
- **Proof.** Use an independent browser session and disposable data. Check the number of saved orders as well as the receipt. A green process with zero tests, a changed assertion or a different working tree cannot certify the journey. Bind results to the proposal revision and exact tested content. Keep personal logs local.
- **Preview.** Start with loopback on the Mac. Before phone access, demonstrate a separate origin with authenticated access, no Hub credentials available to generated code, no arbitrary host forwarding and reliable teardown. Block remote preview until those checks pass. A worktree alone does not isolate running code.
- **Scope.** Choose the smallest web stack that passes the clone test in slice 04. Add a dependency only for a demonstrated need. Avoid a shared backend, a new task engine or a fixed visual theme.

## Release rehearsal

Run the bakery example from an empty folder. Repeat with a different idea, such as a study timer that remembers a paused session after reload. In the second run withhold evidence to exercise uncertainty. Compare with today's kickoff using the same two prompts. Record time to a usable preview, manual setup actions, clarification turns, failed assertions and repeated instructions after a handoff. Report counts per run.

Release only when both journeys work at both widths, a real phone can open and use the preview, a planted regression is caught and a fresh clone can verify independently. Require zero manual terminal steps in the original developer's Hub flow and zero retyping of the goal at handoff. If either app still feels like the same template, revisit the design direction before adding another stack.

## Kickoff for the comparison

Suggested model and effort are Codex, high. This is a rehearsal with one developer. The product implementation stays on hold.

```text
Prepare the first comparison in docs/ideas/2026-12-21-first-web-journey.md. Read AGENTS.md, run npm run state and read ADR 0080 including its amendment, ADR 0075 F34 and F42, the comparison lessons in docs/LESSONS.md, KickoffPlanCard.tsx and packages/core/src/projectStart.ts. Use a fresh origin/main worktree for Hub documentation. Leave the live checkout and product code untouched.

Start with the actual decision to move the first milestone while keeping the goal. Show the proposed task and success signal in a clickable card. Wait for agreement before building any trial. Use only explicitly chosen engines. Keep the independent review blind to the recommendation. No new paid services, customer contact, deployment or real build dispatch.

Follow the trial protocol. Use disposable standalone local prototypes, two fair runs in opposite order, a real person and a separate clean-clone exercise for a fresh agent. Keep the evaluator brief outside the clone. If the user or fresh session is unavailable, mark the missing proof and keep the comparison open. Never invent a result.

Return one compact comparison, a keep, change, drop or inconclusive recommendation and the handoff result. Record only approved, shareable evidence in the plan. Update docs/state/next/web-journey.md, run the applicable repo checks and follow PR and cleanup rules. Stop for review. Do not start slice 01 or automate the workflow.
```
