# AI-native engineering environment: architecture for a self-learning hub over many projects

- Report date: 2026-12-21
- Checked against code: 2026-12-22 (`2e8705c`)
- Decided in: [ADR 0081](../../adr/0081-proof-and-lessons-in-every-project.md). [ADR 0080](../../adr/0080-first-web-journey.md) used it a day earlier
- Read with care: some prices and formulas are garbled in the PDF. Its main sources were checked on 2026-12-22, and these points are wrong or go too far:
  - The study on repository context files (arXiv 2602.11988) was revised in September 2026. It now finds about 20% more cost and no significant change in success, not harm.
  - The AGENTS.md speed study (2601.20404) ran 10 repositories, not 89, and did not measure correctness.
  - The harness study behind "rules beat skills" (2610.14216) is one author, one test repository and a small model. The gain nearly vanished on a stronger model.
  - The paper cited for shared blind spots (2610.01471) does not test that. It found a second model adds coverage, and was not clearly better than a fresh session of the same one.
  - In the clarification study (2603.26233) an agent that was told details were missing, and made to ask first, did as well on Claude as the separate monitor the report recommends. One left to decide for itself did worse (61% against 69%), and on Kimi the forced version came last (47%).
  - Claude Code v2.1.337 is not the source of a ban on other harnesses, and Anthropic's legal page allows products that run the unmodified tool with each user's own plan, under conditions.

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| G01 | Enforce rules with checks, hooks and gates outside the model | partial | Strong in this repository: `apps/server/src/autoRun/proof.ts#export async function verifyProof`, `ops/hooks/bashGuard.mjs`, `ops/qa/checks.mjs`. In every project the hub runs the confirmed check after an editing turn and shows what it proves: `apps/server/src/modules/proof/service.ts#export class ProofService`. Missing: a merge that waits for it (Jumpstart 02). |
| G02 | Heavy inner-loop scaffolding for small models, a light one plus a final gate for strong ones | parked | ADR 0081 takes the light form: one check after the turn. Reopen when: proof results show a cheaper model failing far more often on the same kind of step. |
| G03 | A generator for five project types | parked | One web starter comes in Jumpstart 05. ADR 0045 decision 8 rules out generic design up front. Reopen when: a second real idea needs another stack. |
| G04 | One verify command that agents, hub and CI all run | partial | Every new project gets the file, and it fails until a real check is in it: `apps/server/src/projects.ts#verify: no checks yet`. The hub runs it once Luka confirmed it: `apps/server/src/modules/proof/service.ts#export class ProofService`. Missing: a first real test (Jumpstart 05). |
| G05 | A short AGENTS.md as a map, with a one-line CLAUDE.md | built | `apps/server/src/projects.ts#export function seedAgentsMarkdown` |
| G06 | Rules that load by file path, and skills, in every new project | parked | More instruction files cost tokens without proven benefit on strong models. Reopen when: the same mistake happens twice in a project and no check can catch it. |
| G07 | The same blocking hooks in every project | partial | `ops/hooks/askAsCard.mjs#export function decideStop`, `ops/hooks/bashGuard.mjs`. These catch a typed question and two bad shell commands, which is not the report's full fence. Secret files (Claude turns) and pushes to `main` are guarded in `packages/core/src/adapters/agentGuards.ts#export function applyAgentGuards` and its neighbours. Missing: the two hooks in other projects (Jumpstart 03), and a guard for tests and CI files outside Auto-runs (Jumpstart 01 only flags a changed check). A stop that blocks many times in a row is not adopted: ADR 0072 lets the second attempt through. |
| G08 | A WORKFLOW.md contract for the orchestrator | open | Same question as AU14: ask Luka before building it. ADR 0081 does not need it. |
| G09 | Isolate files, ports and databases per task | partial | Files: `apps/server/src/git.ts#export async function ensureThreadWorktree`. Missing: a free port for a preview (Jumpstart 07). Containers and database branches stay out (B25). |
| G10 | An eight-stage state machine for every task | rejected | ADR 0080's plan rules out a second task engine. A normal thread plus proof covers it. |
| G11 | A separate model that watches for unclear requests | rejected | A second agent on every task is more than the hub needs. The kickoff already invites questions (`apps/server/src/projects.ts#export function buildKickoffPrompt`). Known cost: an agent that decides for itself whether to ask did worse in the study than one with a monitor. |
| G12 | Living specs with a folder per change | rejected | Same as B24: more documentation than code, soon stale. One approved behaviour with its check is enough. |
| G13 | A blind review by another vendor's model | built | On demand, with the engine Luka picks: `apps/server/src/handoff/render.ts#export const CRITIQUE_HEADER`. Auto-runs always review with Claude, so work Claude wrote there gets another Claude model (ADR 0053). Making another vendor mandatory is not adopted (ADR 0080 follow-up 4 waits). |
| G14 | A model that grades how the app looks | parked | Screenshot checks exist in this repository. Reopen when: a proven app still looks generic and the browser test cannot say why. |
| G15 | Restore code, data and chat together | parked | Proof will record which exact code passed. Going back to that code is not planned. Reopen when: a project keeps data that a code restore would leave broken. |
| G16 | Stop after two failed repairs | partial | Auto-runs: `apps/server/src/autoRun/runner.ts#export const MAX_REPAIRS = 2`. Missing: a running plan stops when proof fails twice, one repair fewer than Auto-runs (ADR 0081, Jumpstart 08). |
| G17 | Run the recommended answer when the owner is away or a countdown ends | rejected | A question never times out into consent (ADR 0081). Consent is given beforehand, within limits. |
| G18 | Apple Watch controls and an encrypted push relay | parked | Reopen when: a paid Apple developer account exists and phone notifications are not enough. |
| G19 | A router that knows quotas, with reserve floors | built | `packages/core/src/router.ts#cooldownActive`. Reserve floors were removed on purpose (ADR 0059). |
| G20 | One policy file for budgets, models and effort per role | open | Same question as A13. Automatic fallback chains would clash with picking Codex by hand. |
| G21 | Rules that apply themselves after passing statistical gates | rejected | ADR 0035 and ADR 0072: one tap per check. The report itself says no benchmark validates this. |
| G22 | Move lessons toward checks, and from one project to all | partial | `apps/server/src/lessonChecks.ts#export function buildCheckKickoff`. Missing: offering a check to other and new projects (Jumpstart 04 and 06). |
| G23 | A studio for people who do not code, with click-to-annotate previews | parked | ADR 0080 speaks to developers. Reopen when: Mac preview was used on two real apps and has a separate address. |
| G24 | A launch readiness check before publishing | parked | Reopen when: Luka decides that a project may go live. |
| G25 | Tenant ids from day one for a public version | rejected | S44 and ADR 0050 decision 4. Team use means a repository each person can clone and check with their own sign-ins. The report's other half, an API route where people bring their own key, is not decided: the terms of a public version are still open (ADR 0052). |
| G26 | Set up GitHub on day one, with rulesets and a merge queue | partial | Pull requests work once a remote exists: `apps/server/src/gitPr.ts#mergeBranchPr`. Missing: creating a private repository on one tap (Jumpstart 09). Rulesets and queues wait for a team. |
| G27 | Measure reverts, first-pass proof and human waiting, not output volume | partial | Auto-runs record reverts and first-pass checks: `apps/server/src/autoRun/outcomes.ts#export class OutcomeStore`. Ratings and yield left the app (ADR 0065 decision 7). Missing: any count for project threads. Gate A of the Jumpstart plan counts a few by hand first. |
| G28 | Test rules and scaffolding again after a model upgrade and remove what no longer helps | open | Only the Tidy up prompt is tested again when its model changes (TU15). Lessons leave by age, not by effect (B13). Ask Luka before building it. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Anthropic, OpenAI and Google rules for products that drive a user's own subscription | 2026-12-22 | 2027-03-01 |
| Model rankings, prices and plan limits quoted in the report | 2026-12-21 | 2027-03-01 |
| No product was found that joins idea to app on a user's own subscriptions with proof kept in the repository | 2026-12-22 | 2027-03-01 |
