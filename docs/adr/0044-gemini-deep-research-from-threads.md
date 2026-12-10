# ADR 0044 — Gemini Deep Research from a thread

- Date: 2026-12-10
- Status: Accepted, not built. The six existing report folders were renamed to the new layout in the same PR. Drafted as 0042 and renumbered, because #83 took 0042 and 0043.
- Deciders: Luka (10 interactive answers in two rounds), Claude Code
- Amends: ADR 0013 decision 6 ("Paid key: removed") and `AGENTS.md` rule 4, for one research-only key. Agent turns still never get a paid Google key.

## Context

Luka runs Gemini Deep Research by hand. An agent in a hub thread helps write the prompt. Luka pastes it into the Gemini app, waits, downloads the report and attaches it to a session, where it feeds a planning session in the repo. All six reports in `docs/research/` (2026-12-06 to 2026-12-09) came this way. He wants the thread to send the prompt and receive the report with no manual steps.

What research on 2026-12-10 found (sources at the end):

- **Deep Research is an official Gemini API agent.** There are two IDs, `deep-research-preview-04-2026` and `deep-research-max-preview-04-2026`. Both are built with Gemini 3.1 Pro and still in preview, and both are reached through the Interactions API.
  - A run happens in the background only (`background=True`) and is polled or streamed by interaction ID. It can take up to 60 minutes; most finish within 20.
  - It supports collaborative planning (it returns a plan first), follow-ups through `previous_interaction_id`, PDFs and files as input, File Search, URL context, MCP (preview) and native charts.
  - The report's format follows the prompt.
- **Google AI Pro pays for it.** AI Pro has included $10 a month in Gemini API credits since 2026-01-27 (Google Developer Program benefits). Google's AI Studio page says AI plans "do not include subscription quota for agents like Deep Research". Those agents "require a paid API key, which can draw from your claimed API credits".
  - Credits go only to the subscription's primary personal account, and from there to one Cloud Billing account. Each monthly grant lasts 12 months.
  - Claiming them needs a billing account with a $5 minimum prepaid deposit. The deposit stays as a balance because credits are drawn first.
  - A project can have a monthly spend cap.
- **Cost.** Google estimates $1–3 per standard task and $3–7 per Max task (preview rates). $10 buys about 3–10 standard or 1–3 Max reports a month.
- **Privacy.** On the paid API tier Google doesn't use prompts or responses to improve its products. It keeps interactions for 55 days.
- **Ruled out:**
  - The Gemini Notebook API (NotebookLM's public preview) only handles notebooks and sources, not Deep Research.
  - Unofficial NotebookLM libraries need cookies taken from the browser.
  - Driving the Gemini app in Chrome has no supported interface and breaks whenever the page changes. It would also put at risk the Google accounts that run agy.
  - Community Deep Research MCP servers wrap the same paid API.

## Decisions

1. **Route: the official Gemini API Deep Research agent, paid from AI Pro credits.** The hub does not automate the Gemini app.
2. **One research-only key on one account, with a cap.** Luka claims the monthly credits on one AI Pro account, creates one key and sets the project's monthly spend cap to $10, so nothing beyond the credits is ever spent. The $5 deposit stays as a balance.
   - The key lives in the hub's `.env` as `HUB_DEEP_RESEARCH_API_KEY`. Only the hub's research service reads it. Both agent adapters strip it from every turn's environment, as they already do for `GEMINI_API_KEY`.
   - A second account is added only if one runs short, and Luka confirms the switch as in ADR 0013.
3. **A run starts when Luka says "send it".** Claude Code and Antigravity sessions both use this.
   - When Luka says to send (in any words), the agent ends its reply with a `hub-research` block holding the title, area, topic, depth and the final prompt. The hub parses the block and starts the run.
   - Agents never send on their own. Luka's "send it" is the money gate from ADR 0041 decision 7.
4. **The research plan is always accepted as proposed.** The hub asks for the plan (collaborative planning), shows it in the thread and approves it verbatim in the next call. No agent and no hub code changes it. The plan only restates the prompt, so the effort goes into the prompt.
5. **The report shows in the thread and is filed in the research library.**
   - In the thread it opens as a document: an Output card that opens in the artifact viewer.
   - It is also filed under `docs/research/` with a fixed folder and file layout (below) and a draft ledger, so later planning sessions can find it and build on it.
6. **Standard by default, Max when Luka asks.** "Max", "deep" or similar in Luka's request sets `depth: max`.
7. **Reports go into the thread's own repo.** They are filed in `docs/research/` of the repo the thread belongs to, where the planning session happens. That is never another repo, so ADR 0041's outside-repo gate doesn't apply. The first report in a repo creates its library: a `README.md` with an area list the thread's agent drafts for that repo.
8. **A report reaches `main` through its own docs PR.** After the ledger turn, the hub commits the folder on a `docs/research-<area>-<topic>` branch, opens a docs-only PR, waits for CI and squash-merges it (ADR 0039). The report is on `main` within minutes even when the thread never opens a PR of its own. The second-brain prompts were lost on an unmerged branch exactly that way.
9. **One naming layout everywhere, including the old reports.** The layout below applies to every report. The six existing hub reports were renamed to it, and every reference was updated.
10. **The global rule gets the same exception.** `luka-brain/AGENTS.md` names the one research-only key next to "no paid `GEMINI_API_KEY`", so agents in other repos don't refuse to send.

## Research library layout

One layout for every report, in every repo that has a library, so agents never have to guess paths.

### Folder: `<date>-<area>-<topic>`

Example: `docs/research/2026-12-14-ux-premium-motion-feel/`

- **`date`**: the day the report landed (`YYYY-MM-DD`). `ls` reads as a timeline.
- **`area`**: one word from the area list in the repo's `docs/research/README.md`. The hub's list is `strategy`, `agents`, `autorun`, `threads`, `ux`, `mobile`, `memory` and `infra`. Adding an area means editing that list on purpose. `ls docs/research | grep -- '-ux-'` shows every UX report.
- **`topic`**: 2–4 lowercase words that name the subject, not the question. For example `premium-motion-feel`, not `how-to-make-scrolling-smoother`. The whole folder name is at most 60 characters.
- **A deeper run on an earlier report** gets its own folder whose topic extends the parent's, for example `2026-12-20-ux-premium-motion-feel-scroll`. Its frontmatter sets `parent`.

### Title: `<Subject>: <the question it answers>`

For example "Premium motion feel: what makes a hybrid app feel native in 2026". The same title goes in the report frontmatter, the ledger heading and the index row.

### Files: the same names in every folder

| File | What it holds |
|---|---|
| `report.md` | The report exactly as delivered, with frontmatter on top and charts linked from `assets/` |
| `plan.md` | The research plan Deep Research proposed, accepted as is |
| `prompt.md` | The exact prompt sent, plus a list of what was attached |
| `sources.md` | Numbered sources: title, URL, date |
| `assets/fig-NN-<what>.png` | Charts and images, numbered in report order |
| `ledger.md` | The claim ledger (ADR 0030) |
| `run.json` | Machine facts: interaction IDs, agent ID, depth, who sent it (`claude` or `antigravity`), thread ID, start and end, tokens, estimated cost |

Frontmatter of `report.md`:

```yaml
title: "Premium motion feel: what makes a hybrid app feel native in 2026"
date: 2026-12-14
area: ux
topic: premium-motion-feel
depth: standard
engine: gemini-api/deep-research-preview-04-2026
sent_by: antigravity
thread: <thread id>
parent: none
```

`report.md` is both the original and the searchable text, so the library check accepts it in place of `text.md`. The README index gains `Area` and `Depth` columns. Older reports keep `report.pdf` or `report.md.gz` alongside `text.md`.

The six existing reports were renamed as follows:

| Before | After |
|---|---|
| `2026-12-06-hub-architecture-strategy` | `2026-12-06-strategy-hub-architecture` |
| `2026-12-07-mac-mini-local-agent` | `2026-12-07-infra-mac-mini-local-agent` |
| `2026-12-08-ai-native-hub-blueprint` | `2026-12-08-strategy-ai-native-blueprint` |
| `2026-12-08-verified-upgrade-loop` | `2026-12-08-autorun-verified-upgrade-loop` |
| `2026-12-09-seamless-agent-handoff` | `2026-12-09-agents-seamless-handoff` |
| `2026-12-09-second-brain` | `2026-12-09-memory-second-brain` |

## How a run works

1. **Draft.** Luka and the thread's agent write the prompt, as today. If the repo's library has ledgers, the hub attaches the output of `npm run research -- brief` as a document input: what exists and what was rejected, with names removed. This keeps the report from proposing things the ledgers already settled.
2. **Send.** Luka says "send it". The agent emits `hub-research`.
3. **Budget check.** The hub adds the month's estimated spend to the depth's upper estimate ($3 standard, $7 Max). If the total would pass $10, the hub doesn't send. The card says why and offers "Copy prompt for the Gemini app", which is today's manual path.
4. **Plan.** Deep Research returns its plan. The hub shows it in the thread and approves it verbatim.
5. **Research.** The run continues in the background. A live card streams Deep Research's progress notes and shows the estimated cost (from token counts) and the month's total.
   - The interaction ID is stored in SQLite, so a hub restart picks the run up again, the way `grokDrop.ts` picks up Grok replies.
6. **Land.** The hub writes the library folder, puts the report in the thread's outputs folder (an Output card that opens in ADR 0043's artifact viewer) and sends an ntfy push: "Report ready: <title>".
   - The thread's agent then gets one automatic turn to draft `ledger.md`, with rows marked `open` and checked against the code where it can.
   - The hub opens the docs PR and merges it once CI passes (decision 8).
7. **Follow-ups.**
   - Questions about the report go to the thread's agent, which reads the file. That costs no credits.
   - Questions that need new web research start a new run chained with `previous_interaction_id` (possible within the 55 days Google keeps the run), filed as a child folder.

## Consequences

- `AGENTS.md` rule 4, `docs/research/constraints.md` and the global rule in `luka-brain` all name the one key exception.
- ADR 0030 sent reports about other projects to `luka-brain`. Under decision 7 they go into each project's own `docs/research/` instead.
- `ops/research/research.mjs` learns the new layout: `report.md` without `text.md`, the area list and the new index columns.
- CI never calls the API. Tests use recorded interaction fixtures.
- Google's Discount Exclusions list wasn't checked. The first real run confirms on the billing page that the credits paid for it.
- The API agent dates from April 2026 and the Gemini app may run something newer. The first real prompt runs both ways once so the quality can be compared.
- Each run costs credits even when the prompt was weak. The plan is never edited (decision 4), so prompt quality is the only lever.

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Google AI Pro includes $10 a month in Gemini API credits that can pay for Deep Research | 2026-12-10 | 2027-03-01 |
| Agent IDs `deep-research-preview-04-2026` and `deep-research-max-preview-04-2026`, preview | 2026-12-10 | 2027-02-01 |
| Google's estimate: $1–3 per standard task, $3–7 per Max task | 2026-12-10 | 2027-02-01 |
| Paid-tier interactions are kept 55 days | 2026-12-10 | 2027-02-01 |
| Claiming credits needs a $5 prepaid deposit kept as a balance | 2026-12-10 | 2027-03-01 |

## Sources

- [Google AI plans, AI Studio docs](https://aistudio.google.com/docs/google-ai-plans)
- [Google Developer Program benefits FAQ](https://developers.google.com/profile/help/benefits)
- [Google blog, 2026-01-27: Developer Program premium in AI Pro and Ultra](https://blog.google/innovation-and-ai/technology/developers-tools/gdp-premium-ai-pro-ultra/)
- [Deep Research agent docs](https://aistudio.google.com/docs/deep-research)
- [Interactions API overview](https://aistudio.google.com/docs/interactions-overview)
- [Google blog, 2026-04-21: Deep Research and Deep Research Max](https://blog.google/innovation-and-ai/models-and-research/gemini-models/next-generation-gemini-deep-research/)
- [Gemini Notebook API](https://developers.google.com/notebook/docs)
