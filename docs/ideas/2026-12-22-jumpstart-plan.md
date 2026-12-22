# Jumpstart: proof, a plan that runs, lessons that travel

2026-12-22 · Claude Code with Luka · Governs: [ADR 0081](../adr/0081-proof-and-lessons-in-every-project.md)

## What Luka will notice

| Today | After |
|---|---|
| An engine says "done" and you decide whether to believe it. | The thread says **Proven**, **Failed**, **Unchecked** or **Needs recheck**, from a check the hub ran. |
| You write a kickoff, open a session and pick a model for each step. | You approve a plan once. It goes on by itself and stops when it needs you. |
| A mistake fixed in one project comes back in another. | One tap opens a pull request with the same check in the other project. New projects are offered it too. |
| A new project is eight text files. | A new project opens, has one real test, and can go to a private GitHub repository. |

## Slices

One pull request each, in this order. Slice 03 also opens one in each project. A slice that outgrows one pull request is split, not trimmed. Every slice is useful if the work stops after it.

**Status:** 01 is built. Next: 02.

| # | Slice | Smallest useful change | Done when |
|---|---|---|---|
| 01 | The hub runs the check (done 2026-12-22) | One confirmed check command per project. The hub runs it after an editing turn, ties the result to the exact code and shows one state on the thread. The seeded `verify.sh` fails until a real check exists. | The planted faults below are all refused, and one real editing turn worked on each engine Luka is signed in to. |
| 02 | Proof opens the door | The hub's merge buttons follow the state. **Continue anyway** is there and recorded. A change of engine is never held: the handoff brief carries the hub's result along. An existing project is held only once Luka confirmed its check, a new one from the start. | An unproven merge is held on the server in both hub merge routes, not only in the button. An override shows in the thread and the brief. |
| 03 | Existing projects join | This repository and Mali Ritam get their check command. The shared agent guards land: this slice runs the kickoff in `docs/state/next/lesson-checks.md` and removes it. | Rehearsed on a scratch copy first. One yes and one pull request per project. A clash with a project's own hooks is reported, never overwritten. |
| 04 | Lessons travel | When a check lands, a card offers it to each other project it fits. | A check from one project is red on its planted bug in the second. A dropped offer does not come back. |
| **A** | **Stop gate** | One normal week in both projects. | See "Gates". |
| 05 | A starter that runs | After **Start building**, the hub runs the framework's create command and adds the kit: short rules, the approved behaviour (until slice 06, the first version on today's plan card), one verify command, one browser test at phone and desktop width, sample data. Each thread's worktree gets its own packages from the lockfile. The raw idea stays out of git. Accepted lessons land in the file the project names. | A fresh clone without the hub passes. A planted double save turns it red. |
| 06 | One proposal, one approval | The plan arrives as data, not parsed prose, and can be edited: what people can do, the look and feel, the riskiest assumption with its source, one alternative if it earns its place, what stays out, how it is checked, the steps, and checks offered from other projects. At most one question first. Any thread of a joined project can make this card, not only a new project's kickoff. | The kickoff turn cannot write files. The server refuses an old version of the plan, also from a card still open on the phone. |
| 07 | Open the app | **Open** starts the project's preview on a free port on the Mac, with one thing to try. The reply is kept beside the proof. | One tap, no terminal. Two projects run at once. Nothing is left running after closing. |
| 08 | The plan runs | The next step starts in a fresh engine session of the same thread and worktree once the last one is proven, with context, engine and effort filled in. The card now shows the limits before approval. These turns use the strict guards (`allowPrWorkflow: false`), so a step cannot push, open or merge a pull request. | A three-step plan finishes with nothing typed and nothing pushed. It stops when proof fails twice (one repair), on a question, at a limit, on Luka's Stop and after a hub restart. A running check or plan counts as busy, so the hub's own nightly update waits. |
| **B** | **Stop gate** | One real idea, twice. | See "Gates". |
| 09 | Put it on GitHub | One tap makes a private repository, pushes the first `main` from hub code and adds a CI file that runs the same verify command. | Works on a throwaway repository Luka approves. Before the push the card names the account and the repository, and says if the history holds a key or the raw idea. The agents' push guard is unchanged. Merging works before the first CI run exists. |

## Gates

The numbers are proposals. Luka can change them before the gate runs.

**A, after slice 04.** Extend the week until there were at least 20 checks and 5 merges through the hub. Then go on if fewer than 1 in 10 of those merges used **Continue anyway**, waiting for a check did not become the complaint, and at least one check travelled and still makes sense there. Report how often proof caught a false "done" (a turn that ended normally and failed its check), also if that is never. Otherwise fix or remove the part that failed first.

**B, after slice 08.** Take one real idea of Luka's through a coding engine alone and through the hub. Compare time to a usable app, manual steps, questions asked and failed checks. Then give each repository to a fresh agent with one change request and no other help. Stop here if the hub does not clearly win. One person's result supports a decision for that person only.

Stopping at B saves only slice 09. So at gate A Luka chooses whether the run with a coding engine alone happens first, before slice 05. Parts of 05 to 08 that would not have removed a problem it showed can then be dropped.

## Slice 01 in detail

**Where it lives.** A new module `apps/server/src/modules/proof/` with its own store. `db.ts` is at its line limit, so new tables go in `apps/server/src/infra/db/`.

1. **Choosing the check.** `scanCheckSurfaces` finds candidates (`scripts/verify.sh`, `scripts/check.sh`, a `verify` or `check` script). A card shows the suggested command. Luka's tap runs it once on the thread's code, and he confirms it on its last lines and its time, also when it is red. No confirmed check means Unchecked.
2. **The exact code.** Use the manifest of a Changes boundary capture (`Reviews.boundary` in `uncommitted.ts`, ADR 0058): every path, mode and content, with protected files judged by metadata only. A refused capture means Unchecked. Do not use `git add` with a temporary index, because it stores protected files in the repository.
3. **Running it.** Chat, coding and persona turns all end in `finalizeCompletedTurn`. After an editing turn, queue the check off the chat path when the code differs from the last checked code. `changedFiles` alone is not enough: it is missing when a capture fails.
   - One check at a time on the Mac, in a private copy of the thread's worktree that lies outside the project (Luka, 2026-12-22). A worktree lies inside the project's main folder, so a check that ran there could find the main folder's packages and scripts, and files could move under it. Both gave a false Proven in review. The copy has a Git folder of its own, so settings, tags and stashes a check makes never reach the project. If the worktree is gone, the state is Unchecked. `commandTargets` falls back to the project folder, so do not reuse it.
   - Use `CommandRunner` with the strict guard always on (`applyAgentGuards` without `allowPrWorkflow`). Today it guards pushes only when the command text contains `git` or `gh`, and an agent can edit what the check script does.
   - The first try goes without what Git ignores, except installed packages, protected files and ignored scripts of the check (Luka, 2026-12-22). Old build output gave a false Proven in review.
   - A Node project with dependencies whose worktree has no `node_modules` of its own is Unchecked, with that reason. So is one whose installed packages are not the ones in its lockfile.
   - If the last run took over 60 seconds, the check waits for a tap. From slice 02 a merge starts it too, and from slice 08 the end of a plan step.
4. **States.** Proven, Failed, Unchecked, Needs recheck, and Checking while it runs.
   - Work out the state when it is shown, by comparing the current code with the stored result, so edits outside a turn count too.
   - If the code differs after the run, or a turn edited the folder meanwhile, the result counts for no code and the state is Needs recheck. If the check itself changed files, say so and name them.
   - A timeout (20 minutes to start with), a stop or a hub restart is Unchecked, never Proven. `CommandRunner` has no timeout and keeps logs in memory only, so this slice adds the limit and stores the result with the end of the log.
   - A failed check runs once more on the same code. If that passes, the state is Proven and says it needed a second try. If the first try went without ignored files, the second one has them. When only that one passes, a third try without them decides: green is Proven, red is Unchecked and names the files.
5. **A changed check.** Keep a fingerprint of the check script and its config from when Luka confirmed the check. While a thread's copy differs, say **Check changed** beside the state, until he confirms it again.
6. **Showing it.** One quiet part of the finished line (`RunFooter`), with the log one level deeper. It takes the place of today's "Tests ✓", which comes from commands the engine ran. A failure offers **Fix it**, which sends the first failing lines to the same engine.
7. **The seed.** `createProjectRepo` writes a `verify.sh` that exits 1 and says how to add the first real check. Existing projects are not touched.

**Planted faults, each refused or flagged.**

- A new project with no check.
- An engine that says "all tests pass" on a red check.
- A result from older code, and code changed outside a turn.
- An edit made during the run, undone afterwards.
- A hub restart in the middle.
- A check script edited in one turn is still flagged in the next.
- A worktree without its own `node_modules`, with a package broken only in the thread's copy.
- A check script that tries to push.
- Later, in slice 05: a run with zero tests.

**What it cannot see.** For an existing project the hub trusts the command's exit code. If that command skips something quietly, so does the proof. A change to a file Git ignores (`.env`, `node_modules`, a local database) does not change the state.

**Which projects can be Proven.** Node with npm, and plain shell scripts (Luka, 2026-12-22; ADR 0081). A green check that starts another kind of tool is Unchecked and says which one, and so is every project whose lockfile belongs to pnpm, Yarn or Bun. The hub reads this from the scripts of the check, so a tool or a script that is started in a hidden way is missed: from inside a test, from a package, by a name put together while it runs or kept in another file, through `find -exec` or `$(ls)`, or without a file ending behind a helper function. Such a check can be Proven although it uses another tool, and a change to such a script does not say Check changed.

Five reviews tried to get a false Proven. What they found is closed, except for these known limits:

- A check that is written to pass: one that swallows its own errors, or that moves its tests away, puts them back and then writes into that folder.
- A development server that is already open, when neither the check's scripts nor the Playwright or Cypress settings it uses name the port, for example a port that stands only in a test file. If they do name it, the run is refused and says which port. The hub also sets `CI`, so Playwright does not share a server.
- A command that `npm link` made in the main folder, when the check calls it by its name. It runs the main folder's code.
- Containers a check leaves running, and a process that changed to another folder and went into the background. Everything else a check leaves running is ended.
- Code that a tool writes inside an installed package. It stays with the package, so a check that does not write it again tests the older one. The hidden folders beside the packages, like Prisma's client in `node_modules/.prisma`, are left out with the other generated files.
- A workspace that got another name in its `package.json`, while another one still asks for the old name. The installed links keep the old name.
- An ignored file that the check already used when Luka confirmed it. It stays, although a fresh copy of the code would not have it. When it changes, the state says Check changed.

Some good code does not get Proven, which is the safe side:

- **Files that `npm install` makes** through the project's own `postinstall`, such as `.nuxt/` or a Prisma client. The hub does not install, so the check is Unchecked until it makes them itself.
- **A check that writes a committed file again,** also with the same content, such as a generated client or a committed `dist/`. The result is void, because the hub cannot tell this from a check that changes the code. Only npm's lockfiles are compared by content.
- **A check that asks for a clean `git status`.** New and changed files are staged in the copy, not committed, so a check of what changed still finds them.
- **Git submodules.** The hub cannot read such code yet and says so.

`CI=true` has a price: with a dev server open on the same port, a Playwright check is Failed or refused and says that the port is used. The starter of slice 05 should pick a free port.

**Stop here if** the state is wrong even once in the planted faults. A false Proven is worse than none. Luka, 2026-12-22: in reviews, a false Proven in ordinary use stops the slice. A rarer one is fixed with a test or goes on the list above.

## Notes for slice 03

- **This repository:** suggest `node ops/qa/checks.mjs --only typecheck,lint,test`. The full run takes about 10 minutes and fails whenever `main` has moved, which says nothing about the thread's code. CI still runs everything. The hub fills the worktree's packages first, as `prepareDeps` in `autoRun/runner.ts` does.
- **Mali Ritam:** the hub already sweeps it at night and checks its own fixes there (ADR 0045). Reuse `projectCommandEnv` from `company/targets.ts`, or Xcode commands fail, and wait for a running sweep.
- **Swift joins the kinds that can be Proven.** Its check runs `swift test`, SwiftLint and a few Python scripts, so today it is Unchecked when green. Plant the faults with the real tools first: a build made in the thread's folder and copied along, a package linked from the main folder, a test that reads a file outside its package. Then take Swift out of `modules/proof/kinds.ts`, and decide the same for the Python scripts it runs.

## How every slice runs

- Fresh worktree from `origin/main`, one branch, the checks and merge steps in `AGENTS.md` rule 7.
- Decide small reversible things and list them in the pull request. Ask Luka with a card only for a new permission, a change to a decision in ADR 0081, or something that costs money.
- Extend what the slice names. A new dependency, a second task engine or a new settings page needs his yes.
- Execution, permissions and merging are touched in 01, 02, 03 and 06 to 09, so those use high effort and get their own safety rehearsal.
- At the end: set the slice's status here, update the ledger rows it changed, write the next kickoff into `docs/state/next/jumpstart.md`, and give Luka the model, the effort and the prompt.

## Chosen for Luka, easy to change

- **Default stack for slice 05:** Vite, React, a small Hono server and one local SQLite file. It is close to this repository, runs without an account and keeps checks reusable. There is no direct proof that agents do better with it than with Next.js, so the clone check decides.
- **Limits for a plan that runs:** the steps on the card and a number of hours, both shown before approval. A floor for the quota left applies only if Luka sets one, because ADR 0059 removed reserves.
- **Codex:** picked by hand, as today.

## Left out, and what would bring it back

| Left out | Comes back when |
|---|---|
| Other starters and a template gallery | A second real idea needs another stack. |
| Live preview on the phone, and tapping an element to change it | Mac preview was used on two real apps. It also needs its own address first: the iPhone app recognises the hub by host name only, so another port would count as the hub. |
| Publishing to the internet | Luka wants a proven app to go live. It needs its own decision. |
| A second engine that proves a project is easy to continue | Gate B shows it finds problems a clean clone does not. |
| A second engine that challenges the idea (ADR 0080 follow-up 4) | A wrong assumption ruins a real build. |
| Opening Auto-runs to other projects | Three projects have reliable checks and Luka wants unattended work there. |

The report's other main suggestions have a verdict in its [ledger](../research/2026-12-21-strategy-ai-native-engineering/ledger.md). One without a row there or in an older ledger is undecided.

## Needed from Luka

- At gate A: whether the run with a coding engine alone happens before slice 05.
- Before that run: one real idea he would use every week, with one main action and something saved.
- In slices 03 and 09: a yes for each project.
