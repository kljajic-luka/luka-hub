# Personal AI Hub Architecture Strategy

- Report date: 2026-12-06 (Gemini deep research)
- Decisions: ADR 0014 agreed in part
- Checked against code: 2026-12-08 (`8c9166c`)
- Read with care: it cites many blogs, and several of its vendor claims were never verified.

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| S01 | Private GitHub repos for the hub and the brain, with CI | built | `.github/workflows/ci.yml#npm test`. ADR 0015. |
| S02 | Scan for secrets and hidden Unicode characters in CI | open | CI runs the four checks only. |
| S03 | Numbered database migrations instead of adding columns on start | open | Columns are still added at start by `ensureColumn` in the database module. |
| S04 | Back up the hub database itself | open | The report asked for continuous replication (rejected, ADR 0014). Git does not hold the database, and nothing else snapshots it. |
| S05 | Upgrade to Node 24 for full-text search | rejected | ADR 0014: full-text search already works on Node 22. |
| S06 | Sandbox every agent and deny access to credentials | rejected | ADR 0014: full access stays on a single-user Mac. |
| S07 | Check where requests come from and verify Tailscale identity | partial | `apps/server/src/infra/auth.ts#export function checkRequestOrigin`, `apps/server/src/infra/auth.ts#cameThroughTailscaleServe`. Missing: asking Tailscale who the caller is, and per-device tokens. |
| S08 | Persist every run event and run agents detached so restarts lose nothing | rejected | ADR 0014: event sourcing is overkill. Runs replay from memory and leave checkpoints for a "Continue session" card. |
| S09 | Split the large server module into domain modules | open | The server module has grown from about 3,100 to 4,200 lines. |
| S10 | Replay recorded agent streams in tests | built | `packages/core/test/adapters.test.ts#parses agy 1.5 stream-json` |
| S11 | Stop asking for lessons at the end of every turn | built | `apps/server/test/distillOutputs.test.ts#no longer asks for or extracts per-turn hub-lessons` |
| S12 | Log friction automatically and reflect on demand | built | `apps/server/src/retro.ts#export function extractFrictionSignals`, `apps/web/src/components/DistillReviewSheet.tsx#runThreadRetro` |
| S13 | Filter proposals hard and turn them into checks before prose | built | `apps/server/src/retro.ts#RETRO_MAX_LESSONS`, `apps/server/src/retro.ts#export function parseRetroProposals`, `apps/server/src/checkSurfaces.ts#export async function scanCheckSurfaces`, `apps/server/src/lessonChecks.ts#export function buildCheckKickoff`, `apps/server/src/modules/brain/lessonCheckRoutes.ts#/api/lesson-checks/:id/build`, `packages/core/src/brain/digest.ts#export const DIGEST_MAX_CARDS = 7`. ADR 0072: the retro proposes a design change, then a check on a surface the project already has (zero-quota scan), then a lesson line; one tap starts a session in that project that builds the check with a planted-bug test and lands a PR. Weekly batching exists for brain records (the Sunday digest, at most 7 cards). Not yet: the shared agent guards installed into each project. |
| S14 | Keep AGENTS.md short and link to detail | built | `AGENTS.md#Shared Agent Rules` |
| S15 | Full-text and vector hybrid search over the brain | rejected | ADR 0014: no data to justify it. |
| S16 | A nightly job that consolidates memory | rejected | ADR 0014: no data to justify it. |
| S17 | Guard memory writes: strip invisible characters, mark provenance, require approval | built | `packages/core/src/brain/sanitize.ts#export function sanitizeMemoryText`, `apps/server/src/distill.ts#approveReviewItem`. Built 2026-12-12 (second brain Slice 1): invisible and direction-changing characters are stripped, and refused when they could hide instructions, before any brain text reaches an engine. Memory writes still need Luka's approval. |
| S18 | Measure whether lessons help, including runs with and without them | partial | `apps/server/src/db.ts#learning_signals`, `apps/web/src/shared/api/learning.ts#graduatedCheckCount`, `ops/brain/replay.mjs#export async function replayCommand`. The Decision Replay (ADR 0042 Slice 5) runs 40 past decisions with and without the brain, blind-graded by Luka (first run: 17/40 vs 18/40, McNemar p = 1.00). Missing: a with-and-without run for the repo's `docs/LESSONS.md` lessons (the replay switches the brain core and killed ideas only). |
| S19 | Upgrade to Claude Max and run background calls on its API credits | parked | ADR 0014: the claim is unverified. Reopen when: Anthropic's own pricing page confirms the credits. |
| S20 | Drive Antigravity through its agent protocol server instead of command flags | open | The adapter still probes the command's flags. |
| S21 | Give Grok read-only GitHub access to the brain and turn its training off | open | The webhook bridge exists; the connector and the privacy setting are set inside Grok. |
| S22 | A short handoff brief and one-click review of a diff by a different model family | built | `apps/web/src/components/DiffDrawer.tsx#Review diff with {reviewWith}`, `apps/server/src/handoff/render.ts#Independent audit`, `apps/server/src/autoRun/review.ts#export async function runReview` (auto-runs). Since iPhone audit 16 (S19) the review goes to a ready engine, Claude first, and says why when Claude is not available (`apps/web/src/App.tsx#const reviewOrder`). Since iPhone audit 22 it is offered where Changes finishes (`apps/web/src/components/inspector/ChangesFinish.tsx#Review diff with {reviewDiff.with}`). |
| S23 | Remove the keyword router | rejected | ADR 0029 kept a deterministic router and added quota failover. |
| S24 | Add a Codex adapter | built | `packages/core/src/adapters/codexAdapter.ts#export class CodexAdapter`, `packages/core/src/router.ts#codex: "codex"`. Built 2026-12-12 (kickoff slice 2, ADR 0051 A01, ADR 0052 T01). Codex is picked by hand (an `@codex` mention or the picker), never the router's own choice, by Luka's call of 2026-12-12. Reopened 2026-12-11 (ADR 0050); ADR 0014 had said not a fourth engine. |
| S25 | Read each project's own state, decision and lesson files without changing their format | built | Role paths in the hub rather than a manifest in the repo (ADR 0014): `apps/server/src/workspaceMap.ts#WORKSPACE_ROLES` |
| S26 | Show pull requests and CI failures in the attention inbox | built | Mac Inbox behind Calm UI shows observed PR and CI failures, head, time and authoritative links. `apps/server/src/watch/github.ts#If-None-Match`, `apps/web/src/components/MacInbox.tsx#useWatchHistory`, `apps/web/test/homeState.test.ts`. |
| S27 | Shape Up style pitches with appetite and no-gos | open | |
| S28 | A weekly shipping digest and a deterministic "what next" | open | |
| S29 | A design token contract that keeps agents on style | built | `docs/ui-spec.md#--color-…`, `ops/qa/craft/lint.mjs#export function lintTokens`. The token contract is OKLCH v2 (ADR 0048) and `npm run craft` fails CI on raw colours, ad-hoc radii and contrast failures. |
| S30 | Push to the phone when a run finishes, fails or needs you | built | `apps/server/src/notifications.ts#export class HubNotificationService`, `apps/server/src/watch/push.ts#ntfy` (ADR 0024, ADR 0039). Pushes Needs you, Done, Error, Stalled, Quota wall, and PR ready/CI/merged with deep links, action buttons, presence suppression, and quiet hours. |
| S31 | A command palette with prefixes, highlighted matches and recency ranking | partial | `apps/web/src/commands/appCommands.ts#group: "Navigation"`, `apps/web/src/utils/localSearch.ts#export function rankCommands`, `apps/server/src/infra/db/messageSearch.ts#export class MessageSearchStore`. Audit 05 session 07 (2026-12-17): recent work first, local message search with passage jump, shared action words with More tools, developer commands kept out of the empty list. Session 10 adds scoped prefixes and fuzzy label highlights (`apps/web/src/utils/paletteModes.ts#export function fuzzyMatch`). Missing: physical device proof (VoiceOver, hardware keyboard). |
| S32 | Queue follow-ups while a run is working, and collapse tool activity | built | `apps/web/src/App.tsx#queuedPrompts`, `apps/web/src/components/thread/TurnActivity.tsx#export function TurnActivity` |
| S33 | Virtualize long streams and large diffs | open | |
| S34 | Fit the phone screen: dynamic height and safe areas | built | `apps/web/src/styles.css#100dvh`, `apps/web/src/styles.css#env(safe-area-inset-bottom)` |
| S35 | Add mascot states for blocked, rate limited and overnight | open | |
| S36 | Rebuild the mascot in Rive | parked | ADR 0016 ships a canvas renderer and keeps the Rive file buildable. Reopen when: the Rive account leaves the free plan, which adds a splash screen. |
| S37 | Install a pinned set of third-party agent skills | open | ADR 0014's rule applies: nothing is added because it might help. |
| S38 | Give the hub its own way to verify the running app | built | `ops/qa/shots.mjs#contrastRatio`, `ops/qa/checks.mjs#const ALL` |
| S39 | Scan, log and retire installed skills | parked | Reopen when: the hub installs third-party skills. |
| S40 | Put effort into the cross-provider brain and the founder cockpit, not into running agents | built | Agreed in `docs/adr/0014-repo-owned-loop-and-roadmap.md#owning the brain` |
| S41 | An in-browser code editor | rejected | On the report's own do-not-build list: pair with real editors (ADR 0014). |
| S42 | Notion sync, and removal of the stub that exists for it | partial | Sync is not being built (ADR 0014). `packages/core/src/store/notionStore.ts#is not implemented`. Missing: deleting the stub. |
| S43 | No native iPhone or Mac wrappers | rejected | Both were built: voice recording with a locked screen needs a native app (ADR 0019, ADR 0022). |
| S44 | Multi-user accounts, a server database or shared subscriptions | rejected | The report's own do-not-build list: no payoff for one person. Confirmed 2026-12-11 (ADR 0050); other people installing their own copy with their own subscriptions is a separate, open question. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Tailscale versions below 1.98.9 have a local privilege escalation | 2026-12-06 | 2027-01-06 |
| Antigravity documents an agent protocol server for outside clients | 2026-12-06 | 2027-03-01 |
| Subscription prices and plan limits for Claude, Google, Grok and ChatGPT | 2026-12-06 | 2027-02-01 |
| Competing tools that run agents (Happy, Emdash, Zed, Conductor) still have no shared memory across providers | 2026-12-06 | 2027-03-01 |
