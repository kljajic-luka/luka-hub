# Start the next five-hour window one minute after reset

- Date: 2026-12-12
- Author: Codex, from Luka's experience with Claude Code
- Status: opt-in dispatch under [ADR 0055](../adr/0055-subscription-window-kickoff.md). Luka wants every eligible reset covered, including overnight.

## What Luka wants

At 1:00 pm the old window expires. If the next window starts with the first message and Luka returns at 3:00 pm, the next reset might be as late as 8:00 pm. Have the hub send one tiny message at 1:01 pm so the clock is already running when he returns. With an exact five-hour window, that would put the next reset at 6:01 pm. Use the time the provider actually reports, including any rounding.

This moves the next refill earlier. It adds no quota. Even a tiny turn can spend weekly allowance, and some overnight windows may go unused.

## Luka’s choices

- Give Claude Code, Codex and the active Antigravity account separate on/off switches in Usage. Apply the same eligibility checks to future subscriptions.
- After every eligible reset, including overnight, send exactly one prompt at reset plus one minute. The entire prompt is `Reply only OK`.
- Use a private background turn with no project, tools, brain context or chat history. Keep it out of the thread list. Show the result in Usage.
- Skip if Luka already started the window. If the hub cannot tell, show “unconfirmed” in Usage and wait for fresh data. This can mean missing a kickoff, especially when Claude Code last reported usage before the reset.

If Luka uses up the allowance between 3 and 5 pm in the example above, the wait falls from three hours to about one hour. Measure time spent waiting for resets, alongside the weekly cost of kickoffs, to tell whether this helps.

## First prove which subscriptions benefit

Start in observation mode. For each account and shared quota pool, compare the reset before expiry, the idle reading after expiry and the reset after the next ordinary user turn. Repeat with a different idle delay. If the clock advances on its own, the limit rolls continuously, or the evidence is ambiguous, show the reset only. Check current plan terms and support for unattended use before enabling a scheduled turn. A quota read or local hook alone is no proof the clock started.

| Subscription | Where to start | What to verify |
|---|---|---|
| Claude Code | [Watch quota reader](../../apps/server/src/watch/quota.ts) reads the personal status line and hub rate-limit events. | A cached reading from before expiry cannot establish that the account is still idle. If fresh evidence is unavailable, show “unconfirmed”. |
| Codex | [App-server adapter](../../packages/core/src/adapters/codexAdapter.ts) handles `account/rateLimits/read` and updates. | Inspect the raw duration. The parser labels any positive duration up to a day as `5h`. Keep manual selection unless the hub explicitly permits scheduled Codex turns. |
| Antigravity | Use `agy usage --json` and [the quota group reader](../../apps/server/src/autoRun/quota.ts). | Match the active personal account and model group. Models sharing a pool get one kickoff between them. Never switch accounts to run it. |

## Build brief for the hub agent

1. Add **Start after reset** to Usage for each eligible subscription, off until enabled. Show the provider reset, scheduled time, last result and reason for any skip. Cover every reset day and night while enabled. Respect the hub's pause controls.
2. Store a pending job in the hub database keyed by provider, account, pool and reset instant in UTC. Set a one-shot server timer for `resetsAt + 60 seconds`. Update it when quota events change the deadline. Reconcile on startup and wake. A five-hour cron drifts from real resets and a session hook cannot wake an idle hub.
3. At the deadline, refresh the reading and recheck user activity, sign-in, weekly headroom and pause state. Skip if the window already started, a turn is underway, data is stale or the account changed. After sleep, consider only the latest still-eligible reset. Never replay missed windows.
4. Atomically claim the job before dispatch. Send one isolated “Reply only OK” turn through the approved subscription adapter with tools, project context and brain injection disabled. No paid fallback. On timeout mark the result unknown and do not retry the message.
5. Confirm a new window from provider telemetry. Record its actual reset and schedule from that value. If the reset cannot be confirmed, wait for fresh evidence and show why. A successful reply alone does not count.

## Acceptance checks

Use a fake clock and stub adapters. A 1:00 pm reset sends nothing at 1:00:59 and exactly one turn at 1:01, including across a restart or duplicate event. Repeat at 1:00 am. A user turn at 1:00:30 cancels the kickoff. A reported 6:00 pm reset schedules 6:01 pm. Fixed windows, missing resets, paused automation and exhausted weekly budgets send nothing.

Related research: [AU13 on live quota readings](../research/2026-12-12-agents-usage-auto-runs/ledger.md) and [A10 on using spare capacity before expiry](../research/2026-12-11-strategy-unified-ai-workspace/ledger.md). This idea concerns the first turn **after** expiry.

## Initial read-only implementation (superseded by ADR 0055), 2026-12-12 (Codex)

Observation only. No live prompt was sent. Usage → Codex → Check after reset opts the current personal Plus account into one quota read per observed active window. The other providers have no verified idle signal. There is no live send callback or change to manual selection.

| Provider | Documented | Observed on this Mac | Remaining blocker |
|---|---|---|---|
| Claude Code 2.1.340 | [First message starts five hours](https://support.claude.com/en/articles/11647753), with plan exceptions. [Status line](https://code.claude.com/docs/en/statusline) drops expired windows. [Signed-in print mode](https://support.claude.com/en/articles/15036540) draws subscription allowance. | Personal Hub cache has 5h and weekly resets. The existing refresh runs a Haiku turn. | Absence cannot prove inactivity. A probe would itself spend allowance. [Claude Code rules](https://code.claude.com/docs/en/legal-and-compliance) and [consumer terms](https://www.anthropic.com/legal/consumer-terms) do not establish a specific exception for quota priming. |
| Codex 0.175.0 | [Shared Work and Codex](https://help.openai.com/en/articles/20001516) starts on the first message. Plus has both limits. Pro tiers listed there lack 5h. [App-server](https://learn.chatgpt.com/docs/app-server) reports bucket, duration, percentage and epoch seconds. | Read-only personal ChatGPT Plus response had one codex bucket, 300 and 10080 minutes, ordinary usage allowed and no credits. Generated CLI types make reset nullable. | Neither zero percent nor a missing or elapsed reset establishes inactivity. [Scheduled tasks](https://learn.chatgpt.com/docs/automations) exist, but manual selection still applies. No verified guarantee of tool-free, included-only kickoff. |
| Antigravity 1.5.30 | [Google AI Pro](https://antigravity.google/docs/plans/) has five-hour and weekly limits and configurable credit overage. [Model groups](https://antigravity.google/docs/cli/commands/usage/) share limits. [Terms](https://antigravity.google/terms/) permit headless CLI use. | Active account cache showed a Gemini group at zero usage with a reset about five hours out and less than 20% weekly headroom. | A future reset alone cannot distinguish a moving estimate from a started window. No documented first-message trigger found. No switching. |

The observation uses the existing account reader without model listing, thread creation or a turn. A positive 300-minute reading arms one unreferenced timer. SQLite retains a hashed account and pool key, opt-in, next reset, last claimed reset and result. The existing heartbeat notices overdue timers after sleep. Claim before reading. Skip a minute or more late, then wait for fresh activity. No recurring quota poll.

Compare the last reset and check outcome against the next ordinary turn's reset over two different idle delays. Record whether a fresh read shows an absent, previous or future reset. A zero reading alone must never authorize sending. Before any live enablement verify isolation, paid-credit exclusion, exact plan and automation approval. [Pricing](https://developers.openai.com/codex/pricing/) suggests Luna for small Codex tasks. Haiku is the existing Claude probe model. No cheapest qualifying model or full request overhead is verified for any pool. The 13-byte prompt would be only part of the input. At exactly 301 minutes between kickoffs there could be up to 34 turns in seven days.
