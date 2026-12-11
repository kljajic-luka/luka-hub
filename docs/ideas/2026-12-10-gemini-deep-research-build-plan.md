# Gemini Deep Research from a thread: build plan (ADR 0044)

- Date: 2026-12-10, rewritten 2026-12-11 for the Gemini Grok Bot route
- Author: Claude Code, from Luka's 16 answers recorded in [ADR 0044](../adr/0044-gemini-deep-research-from-threads.md)
- Goal: when Luka says "send it", the thread's prompt goes to Deep Research in the Gemini app on the Gemini Grok Bot's computer. The report comes back into the same thread, its claims become ledger rows and decision cards, and the report reaches `main`. No manual steps, nothing set up on the Mac.

## Luka's one-time setup, in Grok only

Slice 1 is built and tested on recorded `hub-drop` files without this. It is needed before the first real run.

1. In the Gemini Grok Bot's instructions in Grok, paste the bot instructions that slice 2 writes to `docs/grok/gemini-research-bot.md` (start and collect steps, file names, never edit the plan, copy the report as is).
2. Give the bot a webhook trigger like the persona bots and write access to `kljajic-luka/hub-drop`.
3. Put its webhook URL in the hub's `.env` as `GROK_BOT_WEBHOOK_URL_GROK_GEMINI`, add `HUB_GROK_RESEARCH=on`, then relaunch `/Applications/Luka Hub.app`.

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
- `parent` names an earlier report's folder when this run goes deeper on it. The Grok Bot then continues that report's Gemini chat.
- The agent doesn't write the output contract. The hub appends it.

## Slices

### Slice 1: a research run end to end on the server, on recorded files

- **Modules (`apps/server/src/research/`):**
  - `block.ts`: parses and validates `hub-research`.
  - `contract.ts`: the output contract text (ADR 0044) and `parseClaims(report)`, which reads the claims table and the ranked recommendations into `claims.json`. It returns a clear miss when the table is absent or malformed.
  - `drop.ts`: writes `research/<id>/request.md` to `hub-drop` and fires the Gemini Grok Bot's webhook with `kind: research-start` or `research-collect`. It reuses the `GrokBotAdapter` signing and the `GrokDropPoller` GitHub client. It reads `status.json`, `plan.md`, `report.md`, `sources.md` and `assets/`.
  - `service.ts`: the run's life cycle. Wake A, then Wake B at +15 minutes and every 10 after. Timeouts: 10 minutes with nothing started, 90 minutes researching. On hub start it resumes every unfinished run, the way `GrokDropPoller` does.
  - `library.ts`: writes the ADR 0044 folder (`report.md` with frontmatter, `plan.md`, `prompt.md`, `sources.md`, `assets/`, `claims.json`, `run.json`) and drafts `ledger.md` from `claims.json`: one `open` row per claim, with a 1–2 letter prefix no other ledger in the repo uses.
- **Storage:** a `research_runs` table in `db.ts`, in the same migration style. Columns: id, thread, workspace, sent by, depth, title, area, topic, parent, Gemini chat link, status, wake times, folder, error.
- **Config (`config.ts`, `.env.example`):** `HUB_GROK_RESEARCH` (default off; ADR 0044 decision 13: when on, the drop poller runs and handles only `research/`, independent of `HUB_GROK_BOT`, with a test that personas stay off), `GROK_BOT_WEBHOOK_URL_GROK_GEMINI`, `HUB_RESEARCH_COLLECT_FIRST_MINUTES` (default `15`), `HUB_RESEARCH_COLLECT_EVERY_MINUTES` (default `10`), `HUB_RESEARCH_TIMEOUT_MINUTES` (default `90`).
- **The brief:** when the repo's library has ledgers, `buildBrief` (from `ops/research/research.mjs`) goes under its own heading before the output contract. `prompt.md` records exactly what was sent.
- **`ops/research/research.mjs`:**
  - Accept `report.md` without `text.md`, and `claims.json`.
  - Check new folder names against `<date>-<area>-<topic>` and the README's area list.
  - Add `Area` and `Depth` columns to the index.
  - Fix `addReport`: it puts the new index row after the *last* table in the README, which is how the handoff report ended up under the status table.
- **Tests:** recorded `hub-drop` files only, and no network or webhook in CI. Cover:
  - Wake A writes the request with the contract and fires `research-start`.
  - A `status.json` in progress keeps collecting; a done one lands every file.
  - The claims table parses into `claims.json` and `ledger.md`; a broken table falls back cleanly.
  - Both timeouts.
  - A restart in the middle of a run resumes it.
  - A bad block gets one repair.
- **Done when:** typecheck, lint, test and build pass, and a fixture run writes a folder that passes `npm run research -- check`.

#### Slice 1 as built (2026-12-11, `feat/deep-research-runs`)

Built as planned, with these choices for slice 2 to build on:

- **Landed folders wait in staging.** `library.ts` writes the folder to `.hub/research/<run id>/<folder>/`, never into a checkout, so the live hub's main checkout stays clean for the quiet-hour update. `installReportFolder(repoRoot, stagedDir, indexRowFor(...))` copies it into a repo's `docs/research/` and adds the index row; slice 2's docs PR calls it on its `docs/research-<area>-<topic>` branch. `research_runs.staged_path` and `folder` point at it.
- **The send gate is checked by the hub too.** A block is only sent when the reply answers a Luka message directly (or answers the hub's repair request). A block from an autonomous baton turn gets a notice and is not sent.
- **The repair** reuses the turn-card path: a system notice with `researchRepair: true`, then `dispatchBatonToCodingAgent` with the repair prompt. A second bad block ends with a notice; nothing is sent.
- **Thread notices, not a card.** Each step (`sent`, `researching`, `ready`, `failed`) adds one short system message with `metadata.researchRun` and `researchEvent`. Slice 2's card can key off them or replace them. `GET /api/research/runs?threadId=` lists a thread's runs.
- **Timeouts count from Wake A**: 10 minutes with no `researching` status, 90 minutes with no `done`. A collect wake that fails is tried again at the next slot.
- **`status.json`** is `{ request_id, state: researching | done | failed, chat_url, note, error, updated_at }`. Only a `https://gemini.google.com/` link is kept as the chat link. `request.md` carries the steps for both wakes and ends with the prompt after a `<!-- prompt -->` marker; slice 2's bot instructions must match these names.
- **The brief** is `buildBrief` from `ops/research/research.mjs` without its title and its "How to report back" section, which the contract replaces.
- **Ledger rows** get IDs `<prefix>01…`, and the report's own ID stays in the evidence ("Report C03: …"). `research.mjs` now accepts 1–2 letter prefixes.

### Slice 2: the thread experience, the bot's instructions and the PR

- **Agent instructions:** a `HUB DEEP RESEARCH` section in the shared hub context for both agents: when to emit the block (only after Luka says to send), the format, the area list, the depth rule, and how to build the prompt from the thread state.
- **Bot instructions:** `docs/grok/gemini-research-bot.md`, the text Luka pastes into the Gemini Grok Bot in Grok: the start and collect steps, `status.json` fields, never edit the plan, copy the report exactly, save charts, and what `depth: max` means.
- **Research card in the thread:**
  - States: Sent → Plan started (the plan, folded) → Researching (latest progress note) → Report ready, or Failed.
  - Failed offers **Collect again** and **Copy prompt for the Gemini app**.
  - It shows how many runs went out this week.
- **Landing:**
  - The report goes into the thread's outputs folder as an Output card that opens in ADR 0043's `ArtifactViewer`.
  - An ntfy push goes out through `PushSender`: "Report ready: <title>".
  - The thread's agent gets one automatic turn that ends with `hub-questions`: one Adopt / Park / Reject card per top recommendation (at most five), with a proposed reopen trigger for Park.
  - The answers update `ledger.md`. The hub commits the folder on `docs/research-<area>-<topic>`, opens a docs-only PR with `gitPr.ts`, waits for CI and squash-merges it. Taps that come after the merge go in a small follow-up docs PR.
- **First report in another repo:** the agent drafts that repo's `docs/research/README.md` with its own area list in the same PR.
- **Proof:** screenshots at 1440 and 390 px, light and dark, for every card state, from a replayed fixture run.

#### Slice 2 as built (2026-12-11, `feat/deep-research-thread`)

Built as planned:

- **Guidance & bot instructions:** `apps/server/src/research/guidance.ts` injects `=== HUB DEEP RESEARCH ===` into Claude and Antigravity turns only when `HUB_GROK_RESEARCH=on` (keeping Grok personas off). `docs/grok/gemini-research-bot.md` holds the copy-paste instructions for the Gemini Grok Bot.
- **Thread card & recovery:** `apps/web/src/components/ResearchCard.tsx` renders all five states (`Sent`, `Plan started` with folded plan disclosure, `Researching`, `Report ready`, `Failed` with **Collect again** and **Copy prompt for the Gemini app**) and the weekly run count; `POST /api/research/runs/:id/collect` re-checks `status.json` or re-wakes the bot and resets the timeout anchor (`retry_anchor_at`).
- **Landing, decisions & docs PR:** `onResearchReady` in `apps/server/src/server.ts` writes the Output card once (opening in `OutputPreviewModal`, the hub's current viewer for ADR 0043), serves chart assets at `/api/research/runs/:id/assets/:name`, sends `"Report ready: <title>"` through `PushSender`, runs one automatic decision turn for Adopt / Park / Reject `hub-questions` cards, and opens/auto-merges a docs-only PR via `apps/server/src/research/pr.ts` + `gitPr.ts` (drafting `docs/research/README.md` on a repo's first report). Answering the cards updates `ledger.md` via `decisions.ts` and updates the open PR or opens a small follow-up docs PR.
- **Proof:** `ops/qa/research-shots.mjs` replays `apps/server/test/fixtures/research/` through the built hub and captures 1440px and 390px light/dark screenshots for all five states with zero console, HTTP, overflow, or contrast errors.

### Slice 3: the first real run

- Luka does the Grok setup above. Run his next real prompt through the bot.
- Check that the plan was started unedited, the report was copied whole, the claims table parsed, and the cards made sense.
- Find out what `depth: max` maps to in the app, and update the facts table in ADR 0044.

### Later: Venture Sprint (ADR 0044 decision 12)

For a new product idea, one command starts **two** runs in parallel (never three: they share Luka's Gemini usage), merges both claims tables into one set of decision cards, then drafts an ADR and a build plan for Antigravity's first slice. Plan it after slice 3.

## Kickoff prompt for slice 1

```text
Build slice 1 of ADR 0044 (Gemini Deep Research from a thread, run by the Gemini Grok Bot) in luka-ai-hub.

Read first: AGENTS.md, docs/LESSONS.md, STATE.md, docs/adr/0044-gemini-deep-research-from-threads.md,
docs/ideas/2026-12-10-gemini-deep-research-build-plan.md (this plan), ADR 0030, ADR 0039, ADR 0040 and
ADR 0041 (turn-card repair, send gate). Read apps/server/src/grokDrop.ts and
packages/core/src/adapters/grokBotAdapter.ts for the hub-drop writes, webhook signing and the
resume-after-restart pattern, and ops/research/research.mjs for the library.

Scope: the "Slice 1" section of the plan, nothing from slice 2. No Google API, no Google key, no browser
on the Mac. CI and tests never call the network or a webhook: use recorded hub-drop files.

Branch: feat/deep-research-runs from the latest origin/main. Small Conventional Commits.
Before pushing: npm run typecheck, npm run lint, npm test, npm run build, npm run research -- check.
Then push, open the PR (template in .github/), wait for CI, squash-merge (ADR 0039), update STATE.md,
and end with the slice 2 kickoff prompt.
```

## Kickoff prompt for slice 2

```text
Build slice 2 of ADR 0044 (Gemini Deep Research from a thread, run by the Gemini Grok Bot) in luka-ai-hub.

Read first: AGENTS.md, docs/LESSONS.md, STATE.md, docs/adr/0044-gemini-deep-research-from-threads.md,
docs/ideas/2026-12-10-gemini-deep-research-build-plan.md ("Slice 1 as built" and "Slice 2"), ADR 0039,
ADR 0041 (turn cards, hub-questions, ADR autopilot) and ADR 0043 (ArtifactViewer). Read
apps/server/src/research/ (block, contract, drop, service, library, reply), the research hooks in
apps/server/src/server.ts (onResearchReply, announceResearch, GET /api/research/runs), gitPr.ts,
outputs.ts and watch/push.ts.

Scope: the "Slice 2" section of the plan, nothing from slice 3. Still behind HUB_GROK_RESEARCH
(off by default; Grok personas stay off). No Google API, no Google key, no browser on the Mac.
CI and tests never call the network or a webhook: replay the recorded hub-drop files in
apps/server/test/fixtures/research/.

Branch: feat/deep-research-thread from the latest origin/main. Small Conventional Commits.
Before pushing: npm run typecheck, npm run lint, npm test, npm run build, npm run research -- check.
Screenshots at 1440 and 390 px, light and dark, for every card state from a replayed fixture run.
Then push, open the PR (template in .github/), wait for CI, squash-merge (ADR 0039), update STATE.md,
and end with the slice 3 steps for Luka.
```
