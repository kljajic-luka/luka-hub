# Gemini Deep Research from a thread: build plan (ADR 0044)

- Date: 2026-12-10
- Author: Claude Code, from Luka's 10 answers recorded in [ADR 0044](../adr/0044-gemini-deep-research-from-threads.md)
- Goal: when Luka says "send it", the thread's prompt goes to Gemini Deep Research and the report comes back into the same thread and onto `main`, with no manual steps.

## Luka's one-time setup

Slice 1 can be built and tested on recorded fixtures without these steps. They are needed before the first real run. The labels come from Google's AI Studio page as of 2026-12-10.

1. Open [aistudio.google.com](https://aistudio.google.com) signed in as the AI Pro account that holds the subscription. Pick one of the three accounts.
2. In the left menu, click **Claim monthly credits**.
3. Keep the **Default Gemini Project**, or create one named `luka-hub-research`.
4. Click **Set up billing** and create a billing account with the $5 minimum prepaid deposit. The deposit stays as a balance; credits are used first.
5. Review the terms and click **Redeem and Continue**. Leave "Auto-apply future Google Developer Program credits to this billing account" checked.
6. Click **Select key** to create or link the project's API key.
7. Set the project's monthly spend cap to **$10**.
8. On the Mac mini, add `HUB_DEEP_RESEARCH_API_KEY=<key>` to the hub's `.env`. Never paste the key into a thread. Then relaunch `/Applications/Luka Hub.app`.

## The `hub-research` block

Any agent (Claude Code or Antigravity) ends its reply with this block, and only after Luka says to send. It uses a four-backtick fence so a prompt that contains code fences survives:

`````text
````hub-research
{ "title": "Premium motion feel: what makes a hybrid app feel native in 2026", "area": "ux", "topic": "premium-motion-feel", "depth": "standard", "parent": null }
---
<the final prompt, Markdown, exactly as Luka approved it>
````
`````

- `area` must be on the repo's area list, and `topic` must be 2–4 kebab-case words. If either is wrong, the hub asks the agent to repair the block once (the turn-card repair from ADR 0041), then fails visibly.
- `depth` is `standard` unless Luka asked for Max.
- `parent` names an earlier report's folder when this run goes deeper on it.

## Slices

### Slice 1: a research run end to end on the server

- **Modules (`apps/server/src/research/`):**
  - `block.ts`: parses and validates `hub-research`.
  - `client.ts`: the Interactions API calls. Create with `background: true` and `agent_config: { type: "deep-research", collaborative_planning, thinking_summaries: "auto" }`; get by ID; stream with reconnect from `last_event_id`.
  - `service.ts`: the run's life cycle. It requests the plan, accepts it verbatim with `collaborative_planning: false` and `previous_interaction_id`, follows the research and lands it. On hub start it resumes every unfinished run, the way `GrokDropPoller` does.
  - `budget.ts`: the month-to-date estimate from token counts, with the price constants and their as-of date in one place. A run doesn't start when the month's estimate plus $3 (standard) or $7 (Max) would pass the cap.
  - `library.ts`: writes the ADR 0044 folder layout (`report.md` with frontmatter, `plan.md`, `prompt.md`, `sources.md`, `assets/fig-NN-*.png` decoded from image steps, `run.json`) into the thread's repo.
- **Storage:** a `research_runs` table in `db.ts`, in the same migration style. Columns: id, thread, workspace, sent by, depth, agent ID, title, area, topic, parent, plan and run interaction IDs, status, times, tokens, estimated cost, folder, error.
- **Config (`config.ts`, `.env.example`):** `HUB_DEEP_RESEARCH_API_KEY`, `HUB_DEEP_RESEARCH_MONTHLY_CAP_USD` (default `10`), and both agent IDs (defaults `deep-research-preview-04-2026` and `deep-research-max-preview-04-2026`).
- **Key safety:** add `HUB_DEEP_RESEARCH_API_KEY` to the scrub lists in `packages/core/src/adapters/antigravityAdapter.ts` and `claudeCodeAdapter.ts`, with a test showing a turn's environment never contains it.
- **The brief:** when the repo's library has ledgers, `buildBrief` (from `ops/research/research.mjs`) goes along with the prompt. Send it as an inline document part if the API accepts one, otherwise under a clear heading at the end. Either way, `prompt.md` records exactly what was sent.
- **`ops/research/research.mjs`:**
  - Accept `report.md` without `text.md`.
  - Check new folder names against `<date>-<area>-<topic>` and the README's area list.
  - Add `Area` and `Depth` columns to the index.
  - Fix `addReport`: it puts the new index row after the *last* table in the README, which is how the handoff report ended up under the status table.
- **Tests:** recorded fixtures only, and no network in CI. Cover:
  - The plan is accepted verbatim.
  - A completed run lands every file.
  - A failed run.
  - A restart in the middle of a run resumes it.
  - Over budget doesn't send.
  - A bad block gets one repair.
  - The key is scrubbed.
- **Done when:** typecheck, lint, test and build pass, and a fixture run writes a folder that passes `npm run research -- check`.

### Slice 2: the thread experience and the PR

- **Agent instructions:** a `HUB DEEP RESEARCH` section in the shared hub context for both agents covers when to emit the block (only after Luka says to send), the format, the area list and the depth rule.
- **Research card in the thread:**
  - States: Planning → Plan accepted (the plan, folded) → Researching (streamed progress notes) → Report ready, or Failed, or Over budget.
  - It shows the run's cost and the month's total against $10.
  - It has Stop: cancel the interaction if the API supports that, otherwise stop following it and mark it abandoned.
  - Over budget, it offers "Copy prompt for the Gemini app".
- **Landing:**
  - The report goes into the thread's outputs folder as an Output card. It opens in ADR 0043's `ArtifactViewer` once that PR lands, and in today's Output preview until then.
  - An ntfy push goes out through `PushSender`: "Report ready: <title>".
  - The thread's agent gets one automatic turn to draft `ledger.md`.
  - The hub commits the folder on `docs/research-<area>-<topic>` and opens a docs-only PR with `gitPr.ts`, waits for CI and squash-merges it.
- **First report in another repo:** the agent drafts that repo's `docs/research/README.md` with its own area list in the same PR.
- **Proof:** screenshots at 1440 and 390 px, light and dark, for every card state, from a replayed fixture run.

### Slice 3: the first real run

- Run Luka's next real prompt both ways, through the API at standard depth and through the Gemini app, and compare the two reports.
- Confirm on the billing page that the credits paid for the run.
- Update the facts table in ADR 0044.

## Kickoff prompt for slice 1

```text
Build slice 1 of ADR 0044 (Gemini Deep Research from a thread) in luka-ai-hub.

Read first: AGENTS.md, docs/LESSONS.md, STATE.md, docs/adr/0044-gemini-deep-research-from-threads.md,
docs/ideas/2026-12-10-gemini-deep-research-build-plan.md (this plan), ADR 0030, ADR 0039 and
ADR 0041 (turn-card repair, money gate). Read apps/server/src/grokDrop.ts for the resume-after-restart
pattern, ops/research/research.mjs for the library, and the two adapter scrub lists.

Before calling any Google API shape from memory, read https://aistudio.google.com/docs/deep-research
and https://aistudio.google.com/docs/interactions-overview and follow them.

Scope: the "Slice 1" section of the plan, nothing from slice 2. CI and tests never call the network:
use recorded fixtures. Never print, log or commit the key; it lives only in .env as
HUB_DEEP_RESEARCH_API_KEY.

Branch: feat/deep-research-runs from the latest origin/main. Small Conventional Commits.
Before pushing: npm run typecheck, npm run lint, npm test, npm run build, npm run research -- check.
Then push, open the PR (template in .github/), wait for CI, squash-merge (ADR 0039), update STATE.md,
and end with the slice 2 kickoff prompt.
```
