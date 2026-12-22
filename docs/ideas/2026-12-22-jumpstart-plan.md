# Jumpstart: proof, a plan that runs, lessons that travel

2026-12-22 · Claude Code with Luka · Governs: [ADR 0081](../adr/0081-proof-and-lessons-in-every-project.md)

## What Luka will notice

| Today | After |
|---|---|
| An engine says "done" and you decide whether to believe it. | The thread says **Proven**, **Failed**, **Unchecked** or **Needs recheck**, from a check the hub ran. |
| You write a kickoff, open a session and pick a model for each step. | You approve a plan once. It goes on by itself and stops when it needs you. |
| A mistake fixed in one project comes back in another. | One tap protects the other project too, and new projects start with it. |
| A new project is eight text files. | A new project opens, has one real test, and can go to a private GitHub repository. |

## Slices

One pull request each, in this order. Every slice is useful if the work stops after it.

| # | Slice | Smallest useful change | Done when |
|---|---|---|---|
| 01 | The hub runs the check | One confirmed check command per project. The hub runs it after a turn that changed files, ties the result to the exact code and shows one state on the thread. The seeded `verify.sh` fails until a real check exists. | The planted faults below are all refused, on each engine Luka is signed in to. |
| 02 | Proof opens the door | Merge and change of engine follow the state. **Continue anyway** is there and recorded. The handoff brief carries the hub's result. | An unproven merge is held on the server, not only in the button. An override shows in the thread and the brief. |
| 03 | Existing projects join | This repository and Mali Ritam get their check command. The shared agent guards land (this is the kickoff in `docs/state/next/lesson-checks.md`). | Rehearsed on a scratch copy first. One yes and one pull request per project. A clash with a project's own hooks is reported, never overwritten. |
| 04 | Lessons travel | When a check lands, a card offers it to each other project it fits. | A check from one project is red on its planted bug in the second. A dropped offer does not come back. |
| **A** | **Stop gate** | One normal week in both projects. | See "Gates". |
| 05 | A starter that runs | The hub runs the framework's create command and adds the kit: short rules, the approved behaviour, one verify command, one browser test at phone and desktop width, sample data. The raw idea stays out of git. Accepted lessons land in the file the project names. | A fresh clone without the hub passes. A planted double save turns it red. |
| 06 | One proposal, one approval | The plan arrives as data, not parsed prose, and can be edited: what people can do, the riskiest assumption with its source, one alternative if it earns its place, what stays out, how it is checked, the steps, the limits, and checks offered from other projects. At most one question first. | The kickoff turn cannot write files. The server refuses an old version of the plan, also from a card still open on the phone. |
| 07 | Open the app | **Open** starts the project's preview on a free port on the Mac, with one thing to try. The reply is kept beside the proof. | One tap, no terminal. Two projects run at once. Nothing is left running after closing. |
| 08 | The plan runs | The next step starts in a fresh session once the last one is proven, with context, engine and effort filled in. | A three-step plan finishes with nothing typed. It stops on two failed repairs, a question, a limit and a hub restart. |
| **B** | **Stop gate** | One real idea, twice. | See "Gates". |
| 09 | Put it on GitHub | One tap makes a private repository, pushes the first `main` from hub code and adds a CI file that runs the same verify command. | Works on a throwaway repository Luka approves. The agents' push guard is unchanged. Merging works before the first CI run exists. |

## Gates

The numbers are proposals. Luka can change them before the gate runs.

**A, after slice 04.** Go on if fewer than 1 in 10 proofs were overridden, waiting for a check did not become the complaint, and at least one check travelled and still makes sense there. Report how often proof caught a false "done", also if that is never. Otherwise fix or remove the part that failed first.

**B, after slice 08.** Take one real idea of Luka's through a coding engine alone and through the hub. Compare time to a usable app, manual steps, questions asked and failed checks. Then give each repository to a fresh agent with one change request and no other help. Stop here if the hub does not clearly win. One person's result supports a decision for that person only.

## Slice 01 in detail

**Where it lives.** A new module `apps/server/src/modules/proof/` with its own store. `db.ts` is at its line limit, so new tables go in `apps/server/src/infra/db/`.

1. **Choosing the check.** `scanCheckSurfaces` suggests a command (`scripts/verify.sh`, `scripts/check.sh`, a `verify` or `check` script). A card shows it with the last lines of a first run, and Luka confirms. No confirmed check means Unchecked.
2. **The exact code.** Identify the worktree by a Git tree id that includes uncommitted and new files, built with a temporary index. Never touch the real index.
3. **Running it.** Chat, coding and persona turns all end in `finalizeCompletedTurn`. After a turn that changed files, queue the check off the chat path, through `CommandRunner` with its guarded environment. One check at a time on the Mac. If the last run took over 60 seconds, it waits for a tap, or from slice 02 for a merge.
4. **States.** Proven, Failed, Unchecked, Needs recheck, and Checking while it runs. A timeout, a stop or a hub restart is Unchecked, never Proven. If the code changes during a run, the result counts for the old code only.
5. **A changed check.** If the turn also edited the check script or its config, say **Check changed** beside the state.
6. **Showing it.** One quiet part of the finished line (`RunFooter`), with the log one level deeper. A failure offers **Fix it**, which sends the first failing lines to the same engine.
7. **The seed.** `createProjectRepo` writes a `verify.sh` that exits 1 and says how to add the first real check. Existing projects are not touched.

**Planted faults, each refused.** A new project with no check. An engine that says "all tests pass" on a red check. A result from older code. An edit made during the run. A hub restart in the middle. A check script edited in the same turn is flagged. Later, in slice 05, a run with zero tests.

**What it cannot see.** For an existing project the hub trusts the command's exit code. If that command skips something quietly, so does the proof.

**Stop here if** the state is wrong even once in the planted faults. A false Proven is worse than none.

## How every slice runs

- Fresh worktree from `origin/main`, one branch, one pull request, the checks and merge steps in `AGENTS.md` rule 7.
- Decide small reversible things and list them in the pull request. Ask Luka with a card only for a new permission, a change to a decision in ADR 0081, or something that costs money.
- Extend what the slice names. A new dependency, a second task engine or a new settings page needs his yes.
- Execution, permissions and merging are touched in 01, 02, 03, 08 and 09, so those use high effort and get their own safety rehearsal.
- At the end: set the slice's status here, update the ledger rows it changed, write the next kickoff into `docs/state/next/jumpstart.md`, and give Luka the engine, the effort and the prompt.

## Chosen for Luka, easy to change

- **Default stack for slice 05:** Vite, React, a small Hono server and one local SQLite file. It is close to this repository, runs without an account and keeps checks reusable. There is no direct proof that agents do better with it than with Next.js, so the clone check decides.
- **Limits for a plan that runs:** the steps on the card, a number of hours and a floor for the quota left. All three are shown before approval.
- **Codex:** picked by hand, as today.

## Left out, and what would bring it back

| Left out | Comes back when |
|---|---|
| Other starters and a template gallery | A second real idea needs another stack. |
| Live preview on the phone, and tapping an element to change it | Mac preview was used on two real apps. It also needs its own address first: the iPhone app recognises the hub by host name only, so another port would count as the hub. |
| Publishing to the internet | Luka wants a proven app to go live. It needs its own decision. |
| A second engine that proves a project is easy to continue | Gate B shows it finds problems a clean clone does not. |
| A second engine that challenges the idea | A wrong assumption ruins a real build. |
| Opening Auto-runs to other projects | Three projects have reliable checks and Luka wants unattended work there. |

Everything else the report suggests has a row in its [ledger](../research/2026-12-21-strategy-ai-native-engineering/ledger.md).

## Needed from Luka

- Before gate B: one real idea he would use every week, with one main action and something saved.
- In slices 03 and 09: a yes for each project.
