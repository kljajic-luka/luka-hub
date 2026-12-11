# ADR 0044 — Gemini Deep Research from a thread, run by the Gemini Grok Bot

- Date: 2026-12-10, rewritten 2026-12-11 before merge
- Status: Accepted. Slice 1 (the server side on recorded `hub-drop` files) is built; slices 2 and 3 are not. The six existing report folders were renamed to the new layout in the same PR. Drafted as 0042 and renumbered, because #83 took 0042 and 0043.
- Deciders: Luka (16 interactive answers in four rounds), Claude Code
- Amends: nothing. The first draft (2026-12-10) amended ADR 0013 decision 6 for a research-only Gemini API key. Luka dropped the API route on 2026-12-11, so ADR 0013 stands as written: no paid Google key anywhere.

## Context

Luka runs Gemini Deep Research by hand. An agent in a hub thread helps write the prompt. Luka pastes it into the Gemini app, waits, downloads the report and attaches it to a session, where it feeds a planning session in the repo. All six reports in `docs/research/` (2026-12-06 to 2026-12-09) came this way. He wants the thread to send the prompt and get the report back with no manual steps.

The first draft of this ADR chose the official Gemini API Deep Research agent, paid from the $10 of monthly API credits included in Google AI Pro. It ruled out the Gemini app for three reasons: no supported interface, a script that breaks whenever the page changes, and a browser with Google sign-ins on the hub's Mac that puts the agy accounts at risk.

On 2026-12-11 Luka proposed another route: the **Gemini Grok Bot**. A Grok Bot has its own cloud computer, and this one already has the Gemini web app signed in. That changes the picture:

- **Nothing on the hub's Mac.** No key, no $5 deposit, no billing account, no browser sign-in. The hub only talks to the Grok Bot through the existing webhook and the `hub-drop` repo (ADR 0040).
- **An AI drives the page, not a script.** The Grok Bot reads the page and adapts when Gemini's layout changes.
- **Far more runs.** AI Pro includes about 20 Deep Research reports a day in the Gemini app (Google moved to compute-based limits in May 2026, so the number is approximate). The API credits buy about 3–10 a month.
- **The app is what Luka already uses and likes.** No quality comparison between the API agent and the app is needed.

What it costs instead:

- **Account risk stays.** Whichever Google account is signed in on the Grok Bot's computer could be flagged for automated use. Luka accepts that risk for the account signed in now (decision 2).
- **Grok's terms.** Inputs grant the company behind Grok (SpaceXSI) a perpetual license, and all of Luka's Grok Bots share one persistent cloud environment (verified 2026-12-09, `docs/research/2026-12-09-memory-second-brain/ledger.md`). Prompts and reports pass through it. Grok personas already work this way.
- **Consumer Gemini terms.** With Gemini Apps Activity on, which reopening a report by its link needs, Google may use the chats to improve its products. The API would not have. Luka accepts this (decision 14).
- **The Grok Bot feature is off.** #87 (2026-12-10) added `HUB_GROK_BOT`, off by default: no webhook fires and nothing is written to or read from `hub-drop`. Luka left the replacement open. This ADR is that pivot, for research only (decision 13).
- **It is slower and less predictable.** A wake takes minutes, and an AI clicking through a page can fail silently. Timeouts and a manual fallback cover that (How a run works, step 6).

## Decisions

1. **Engine: the Gemini Grok Bot only. The API key is dropped.** The hub never holds a Google key or a Google sign-in for research. If the Grok Bot route fails in practice, a new ADR decides what replaces it.
2. **The Google account signed in on the Grok Bot's computer stays as it is.** Luka accepts the risk that Google restricts it, as in ADR 0013. agy keeps using all three accounts.
3. **A run starts when Luka says "send it".** Claude Code and Antigravity sessions both use this.
   - When Luka says to send (in any words), the agent ends its reply with a `hub-research` block holding the title, area, topic, depth and the final prompt. The hub parses the block and wakes the Grok Bot.
   - Agents never send on their own. A run spends Luka's Gemini usage, so "send it" is the gate (ADR 0041 decision 7).
4. **The research plan is always started as proposed.** The Grok Bot saves the plan Deep Research shows into `plan.md` and clicks Start research without editing it. No agent and no hub code changes it. The plan only restates the prompt, so the effort goes into the prompt.
5. **Every prompt ends with a fixed report format.** The hub appends the output contract (below) to the prompt, so Gemini writes a report that agents can use directly. The Grok Bot copies the report as it is and never rewrites or converts it.
6. **The hub wakes the Grok Bot twice: start, then collect.** Wake A starts the run and saves the Gemini chat link. Wake B, repeated until done, opens the link and commits the report. No Grok Bot turn has to wait 20 minutes, and a hub restart loses nothing.
7. **A report turns into decisions, not just a file.**
   - The hub parses the report's claims table into `claims.json` and turns every claim into a ledger row with status `open` (ADR 0030). No agent turn is needed to draft the ledger.
   - The thread's agent then gets one automatic turn that ends with `hub-questions`: one card per top recommendation (at most five), each with **Adopt / Park / Reject**.
   - Luka's taps set the ledger row: Adopt stays `open` with "Adopted <date>, not built"; Park becomes `parked` with "Reopen when: <trigger>" (the agent proposes the trigger in the card); Reject becomes `rejected` with the card's reason. Adopted rows feed the ADR draft (ADR 0041 decision 11).
8. **Standard by default, Max when Luka asks.** "Max", "deep" or similar sets `depth: max`. The Gemini app has no Max agent, so `max` tells the Grok Bot to pick the strongest model or thinking option the app offers for Deep Research. The first real run checks what that is.
9. **Reports go into the thread's own repo.** They are filed in `docs/research/` of the repo the thread belongs to, where the planning session happens. That is never another repo, so ADR 0041's outside-repo gate doesn't apply. The first report in a repo creates its library: a `README.md` with an area list the thread's agent drafts for that repo.
10. **A report reaches `main` through its own docs PR.** After the decision cards are sent, the hub commits the folder on a `docs/research-<area>-<topic>` branch, opens a docs-only PR, waits for CI and squash-merges it (ADR 0039). Later Adopt / Park / Reject taps go in a small follow-up docs PR. The report is on `main` within minutes even when the thread never opens a PR of its own. The second-brain prompts were lost on an unmerged branch exactly that way.
11. **One naming layout everywhere, including the old reports.** The layout below applies to every report. The six existing hub reports were renamed to it, and every reference was updated.
12. **Roadmap: Venture Sprint, with at most two runs at once.** For a new product idea, one command starts two Deep Research runs in parallel (for example market and competitors, then state-of-the-art tech and premium UX feel). The hub merges both claims tables into one set of decision cards, then drafts an ADR and a build plan for Antigravity's first slice. Two, not three, because every run draws on the same Gemini usage Luka uses by hand. It is the research step at the start of ADR 0045's company pack ("Start a project"), and ADR 0045's PM role can use the same research loop for its competitor scans. It is built after the research loop works.
13. **Research has its own switch, `HUB_GROK_RESEARCH`, off by default.** With it on, the hub fires only the Gemini Grok Bot's webhook and reads and writes only `research/` in `hub-drop`. `HUB_GROK_BOT` (#87) stays off, so the Grok personas stay on the local engines. Either switch on makes the drop poller run; each one only handles its own files.
14. **Gemini Apps Activity stays on** for the account on the Grok Bot's computer. Follow-ups continue the same Gemini chat by its link. Luka accepts that Google may use those chats to improve its products; the prompts are product research, not personal data.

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
| `report.md` | The report as copied from the Gemini app, with frontmatter on top and charts linked from `assets/` |
| `plan.md` | The research plan Deep Research proposed, started as is |
| `prompt.md` | The exact prompt sent, plus a list of what was attached |
| `sources.md` | Numbered sources: title, URL, date |
| `assets/fig-NN-<what>.png` | Charts and images, numbered in report order |
| `ledger.md` | The claim ledger (ADR 0030) |
| `claims.json` | The report's claims table and ranked recommendations, parsed by the hub |
| `run.json` | Machine facts: Gemini chat link, Grok request IDs and wake times, depth, who sent it (`claude` or `antigravity`), thread ID, start and end |

Frontmatter of `report.md`:

```yaml
title: "Premium motion feel: what makes a hybrid app feel native in 2026"
date: 2026-12-14
area: ux
topic: premium-motion-feel
depth: standard
engine: gemini-app/deep-research via grok-gemini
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

## Output contract

The hub appends this to every prompt, under the heading `Report format (required)`. It asks Gemini for:

1. **Fixed headings, in this order:** Summary (at most 10 lines), Findings, Recommendations, Risks and unknowns, What would change these conclusions, Claims, Sources.
2. **Ranked recommendations:** a numbered list, most valuable first, each one sentence plus why.
3. **A claims table** in Markdown, exactly these columns:

   ```text
   | ID | Claim or recommendation | Kind | Confidence | Sources |
   |---|---|---|---|---|
   | C01 | ... | recommendation | high | 3, 7 |
   ```

   `Kind` is `fact`, `recommendation` or `risk`. `Confidence` is `high`, `medium` or `low`. `Sources` are numbers from the source list. Every ranked recommendation appears in the table.
4. **A numbered source list:** title, URL and date for each.
5. **Charts as images with a caption,** so the Grok Bot can save them to `assets/`.

If the claims table is missing or doesn't parse, the report is still filed, and the thread's agent drafts the ledger by hand as a fallback.

## How a run works

1. **Draft.** Luka and the thread's agent write the prompt. The agent builds it from the thread state (goal, decisions, open questions) and the thread's outputs. If the repo's library has ledgers, the output of `npm run research -- brief` (what exists and what was rejected, with names removed) is added under its own heading, so the report doesn't propose what the ledgers already settled.
2. **Send.** Luka says "send it". The agent emits `hub-research`. The hub validates it (one repair, as for turn cards) and appends the output contract.
3. **Wake A, start.**
   - The hub writes `research/<id>/request.md` to `hub-drop`: the prompt with the contract, the depth and the bot's steps.
   - It fires the Gemini Grok Bot's webhook (`GROK_BOT_WEBHOOK_URL_GROK_GEMINI`, next to the persona webhooks) with `kind: research-start`.
   - The Grok Bot opens a new Deep Research chat, pastes the prompt, saves the proposed plan to `plan.md`, clicks Start research, and commits `status.json` with `state: researching` and the chat link.
4. **Wake B, collect.** The hub fires `kind: research-collect` 15 minutes after the start, then every 10 minutes.
   - Not done yet: the Grok Bot updates `status.json` with Gemini's latest progress note.
   - Done: it copies the report into `report.md`, the sources into `sources.md` and any charts into `assets/`, then commits `status.json` with `state: done`.
   - The hub reads these files with the existing `GrokDropPoller` and keeps the run in a `research_runs` table, so a hub restart picks it up again.
5. **The thread card** shows: Sent → Plan started (the plan, folded) → Researching (latest note) → Report ready, or Failed.
6. **Failure.** If nothing has started 10 minutes after Wake A, or the report isn't done 90 minutes after it started, the card turns Failed and offers **Collect again** and **Copy prompt for the Gemini app**, which is today's manual path.
7. **Land.**
   - The hub adds frontmatter, writes the library folder and `claims.json`, and turns the claims into ledger rows (decision 7).
   - The report goes into the thread's outputs folder (an Output card that opens in ADR 0043's artifact viewer), and an ntfy push goes out: "Report ready: <title>".
   - The thread's agent gets one turn for the decision cards. The hub opens and merges the docs PR (decision 10).
8. **Follow-ups.**
   - Questions about the report go to the thread's agent, which reads the file and uses no Gemini usage.
   - Questions that need new research continue the same Gemini chat from the link in `run.json` and are filed as a child folder with `parent` set.

## Consequences

- `AGENTS.md` rule 4, `docs/research/constraints.md` and the global rule in `luka-brain` no longer name a Gemini API key exception. The first draft's exception in `luka-brain` (its PR #1) is removed again.
- ADR 0030 sent reports about other projects to `luka-brain`. Under decision 9 they go into each project's own `docs/research/` instead.
- `ops/research/research.mjs` learns the new layout: `report.md` without `text.md`, `claims.json`, the area list and the new index columns.
- The Gemini Grok Bot needs its own instructions on Grok's side (the start and collect steps, the file names in `hub-drop`) and a webhook like the persona bots. That is Luka's one setup step, done in Grok, not on the Mac.
- Runs share Luka's Gemini usage with his own use of the app. The thread card shows how many runs went out this week.
- CI never wakes the Grok Bot. Tests use recorded `hub-drop` files.
- Report quality now depends only on the prompt and the output contract. Gemini can ignore the contract, which is why a fallback exists.

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
| Google AI Pro includes about 20 Deep Research reports a day in the Gemini app; limits became compute-based on 2026-05-17 | 2026-12-11 | 2027-03-01 |
| Grok Bots for one user share one persistent cloud environment; inputs grant SpaceXSI a perpetual license | 2026-12-09 | 2027-03-01 |
| The Gemini web app shows a research plan with a Start research button before a Deep Research run | 2026-12-11 | first real run |

## Sources

- [Gemini Apps limits and upgrades for Google AI subscribers](https://support.google.com/gemini/answer/16275805)
- [Use Deep Research in Gemini Apps](https://support.google.com/gemini/answer/15719111)
- [9to5Google, 2026-05-25: Google AI Plus, Pro and Ultra Gemini features](https://9to5google.com/2026/05/25/google-ai-plus-pro-ultra-gemini-features/)
- First draft's API research (2026-12-10), kept for a future comparison: [Deep Research agent docs](https://aistudio.google.com/docs/deep-research), [Google AI plans in AI Studio](https://aistudio.google.com/docs/google-ai-plans)
