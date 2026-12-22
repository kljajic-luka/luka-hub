# 0081. Every project gets the hub's discipline: proof, a plan that runs, lessons that travel

- Date: 2026-12-22
- Status: Accepted by Luka (six interactive answers). Slice 01 of the plan is built; the plan has the status of each slice
- Deciders: Luka, Claude Code
- Amends: [0080](0080-first-web-journey.md) (order of work and finish line, below) and the Day-1 kit in [0029](0029-deterministic-harness-calm-inbox-and-native-craft.md) decision 1. Extends [0072](0072-lessons-into-checks.md): a check accepted in one project is offered to the others. Builds the first part of [0041](0041-threads-v2-live-personas-protocol.md) decision 6. Narrows Soot's flag in [0078](0078-soot-at-work.md)
- Plan: [docs/ideas/2026-12-22-jumpstart-plan.md](../ideas/2026-12-22-jumpstart-plan.md)
- Report: [docs/research/2026-12-21-strategy-ai-native-engineering/](../research/2026-12-21-strategy-ai-native-engineering/ledger.md) (rows G01 to G28)

## Context

Luka's goal in his words: AI governance in a multi-subscription, self-improving environment with great extra features, without over-engineering. The hub's own repository already works that way: real checks, planted-bug tests, guards, lessons that become code. Other projects get little of it: Mali Ritam has nightly sweeps and checked fixes (ADR 0045), but only for what the hub itself found. A new project starts with a `scripts/verify.sh` that prints a message and passes. Nothing starts step two of its plan. A lesson learned in one repository stays there.

## Decisions

| # | Topic | Decision (Luka's answer) |
|---|---|---|
| 1 | What the hub is for | **The place every project lives in**, with the same enforced rules on any engine, and each project making the next one better. |
| 2 | The first rule | **No "done" without proof.** The project's own check must have passed on that exact code before the hub offers a merge or starts the next step of a plan. |
| 3 | Autonomy | **The hub runs an approved plan by itself.** Each step starts in a fresh session when the one before it is proven. It stops when proof fails twice, a real question comes up, or a limit he set is reached. Work stays on a branch, and nothing is merged or published. |
| 4 | Headline extra | **Lessons travel between projects.** A check accepted in one project is offered to the others, and to new ones, with one tap. |
| 5 | Order | **Existing projects first** (this repository and Mali Ritam, each with Luka's yes), then new projects. |
| 6 | Finish line for a new project | **A proven app on the Mac, plus a private GitHub repository** made with one tap. Publishing to the internet stays out. |

## Rules that follow

Claude Code's reading of the six answers. Luka can override any of them.

- **The hub is not a general app builder.** It does not compete on hosting, templates or visual editing.
- **The hub runs the check, not the engine.** This works the same for Claude, Codex and Antigravity and needs no hook file per engine. The result belongs to one exact state of the code, so any later change to a file Git does not ignore means "Needs recheck".
- **"Proven" only for kinds of project the hub was tried with** (Luka, 2026-12-22, after three reviews of slice 01). The hub runs the check of every project. A green one counts as Proven for Node with npm and for plain shell scripts. With Python, Go, Swift, CMake, Docker and others it is Unchecked and says, for example, "Passed, but the hub cannot vouch for Python yet", because their caches and links lead back to older code or to the main folder. A kind joins when its faults were planted and caught with the real tool: Swift in slice 03. The list is in `apps/server/src/modules/proof/kinds.ts`.
- **Old files prove nothing** (Luka, 2026-12-22). The check first runs without what Git ignores, such as old build output, because a clean copy of the code would not have it. Installed packages, protected files like `.env` and ignored scripts of the check itself stay. Empty folders are left out too, because Git keeps none, and Git in the copy lists new files as after a commit. A check that passes only with such files is Unchecked and names them. The way out is a check that makes them itself, or adding them to Git.
- **A change of engine is never held.** It carries the state along, so the one-tap switch when a quota runs out (ADR 0057) keeps working.
- **Luka can always continue anyway.** The override is recorded and shown. A plan that runs by itself never gets it.
- **Say what proof is worth.** It covers work done through the hub, and only what the project's tests cover. Work done outside the hub, and a merge an engine makes itself during a turn (ADR 0039), is covered only by the project's CI.
- **A question never times out into consent.** Small reversible choices are made and listed as assumptions. Approval covers the steps that were visible when it was given. Editing the plan ends it.
- **No rule promotes itself.** One tap per check per project, as in 0072.
- **One writer.** A second subscription is used only when Luka picks it.
- **A new project stays small.** The framework's own create command, plus a few files. A file stays only if removing it makes a test or the clone check worse.
- **A GitHub repository is created only on Luka's tap for that project**, private, by hub code, which also makes the one first push of `main` to the empty repository. The guard that stops agents pushing to `main` stays as it is.

## What changes in 0080

- "Compare before automating" (follow-up 7) no longer comes first. The proof layer fixes faults that exist whatever a comparison shows. The comparison moves to the plan's second gate and gets bigger: one real idea, once with a coding engine alone and once through the hub.
- Improving the idea (follow-up 1) stays in the proposal card, after proof.
- The finish line moves from a tested preview to a private repository.
- The second engine's independent view (follow-up 4) waits. The plan's "Left out" table says what brings it back.
- The rest stands: web first, one editable proposal, one explicit approval, one builder, and a project that works without the hub.

## Consequences

- Two stop gates decide whether the work goes on. The plan names what each must show.
- Every merge made with the hub's own buttons in a joined project waits for a check. If that wait annoys more than it protects, gate A says so before anything else is built on top.
