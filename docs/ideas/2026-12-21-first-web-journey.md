# Start a project you can try in the first session

2026-12-21 · Codex · Design for review · [Six agreed choices in ADR 0080](../adr/0080-first-web-journey.md)

The example, interaction details, technical approach and build order below are proposals. No implementation has started.

## Walk through the experience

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

## Build order after review

One pull request per slice. Each row is planned. Stop at its exit test and fix a miss before expanding scope.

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

## Kickoff for slice 01

Run only after walkthrough review. Suggested model and effort are Codex, medium.

```text
Implement only slice 01 of docs/ideas/2026-12-21-first-web-journey.md after review approval. Read AGENTS.md, run npm run state, then use a fresh origin/main worktree on fix/starter-verification. Read ADR 0080, ledger B05, the relevant docs/LESSONS.md lines, apps/server/src/projects.ts and apps/server/test/projects.test.ts.

Add a regression test first. Use createProjectRepo with temporary paths and the test identity. Run ./scripts/verify.sh as an executable in the new project and in a fresh local clone. Assert nonzero status, actionable feedback about configuring a real check and clean git status. Prove it fails against the old seed. Change only the generated placeholder and any essential seed guidance. Keep creation successful and the script executable. Leave existing repos, UI, templates for web apps and engine behavior alone.

Run npm test -- apps/server/test/projects.test.ts and the full node ops/qa/checks.mjs. Stop if another workflow relies on the empty script succeeding and describe that dependency. Update this slice's status and docs/state/next/web-journey.md with the next kickoff. Follow the repository PR and cleanup rules. Report what passed and what was not tested. Do not begin slice 02.
```
