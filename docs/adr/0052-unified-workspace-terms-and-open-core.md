# 0052. Unified workspace, run 2: terms, open core, and the build order

- Date: 2026-12-11
- Status: Accepted. Nothing built yet
- Deciders: Luka (5 answers on the report's cards, 3 follow-up answers), Claude Code
- Builds on: ADR 0050 (one product over every AI subscription), ADR 0051 (run 1 decisions)
- Amends: ADR 0051's order of work; ADR 0013 in practice (two Google accounts are signed in, not three)
- Report: [docs/research/2026-12-11-strategy-ai-subscription-terms-market/](../research/2026-12-11-strategy-ai-subscription-terms-market/ledger.md) (rows T01–T08)

## Context

Run 2 of ADR 0050's research (market and terms, Max depth) landed on 2026-12-11. Its main findings:

- **Own use is allowed.** Each of the four vendors allows driving its own unmodified tool locally from another program with one personal account (`claude -p`, `agy -p` / `agy acp`, `codex app-server`, `grok`).
- **OpenAI draws the line at money.** Its app-server docs say local and open-source apps may use app-server sign-in, and that it "has never been permitted for commercial or hosted services". Paid or hosted use goes through Sign in with ChatGPT, which is in a limited trial with an interest form (`openai.com/form/sign-in-with-chatgpt-interest/`, linked from `developers.openai.com/siwc/token-sharing-open-source`; both pages read on 2026-12-11).
- **Two of today's practices carry risk:** a bot driving the Gemini web app for Deep Research, and several Google accounts on one Mac.
- **The idea is not unique.** Free MIT orchestrators are popular, and at least two products already combine memory shared across vendors with switching inside a thread. What stays distinctive is quality: a compiled brain, Tidy up as an intent compiler, a calm native Mac and iPhone cockpit for thinking and coding.

Luka has a ChatGPT trial until 2026-12-25 and wants the product to be open source and, later, something people pay for.

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Codex adapter (T01) | **Build it on `codex app-server`, on the ChatGPT trial, before 2026-12-25.** Quota comes from `account/rateLimits/read` and `account/usage/read`, not from log files. The hub never reads `~/.codex/auth.json`. Luka's personal ChatGPT account only. |
| 2 | How the product earns money | **Open core.** The server, the engine adapters and the brain compiler are MIT-licensed and free. People pay for what never touches a vendor sign-in: the native Mac and iPhone apps and phone sync. The Codex adapter is never put behind a paid tier without OpenAI's approval. |
| 3 | OpenAI's commercial route | **Luka files the Sign in with ChatGPT interest form now,** so the answer is in hand before a paid tier exists. Filing commits to nothing. |
| 4 | Deep Research route (T02) | **Parked.** The Gemini Grok Bot route stays (ADR 0044). Reopen when the Google account signed in on the Grok Bot gets any warning or restriction, or two runs fail in a row. |
| 5 | Google accounts (T03) | **Parked, with two accounts.** Luka cancelled one subscription; its slot (A2) was removed from the hub on 2026-12-11, and A1 and A3 remain, with his one-click confirm on every switch. Reopen when an account gets a warning or lock, when Google's terms name several personal accounts, or when a public version is prepared. |
| 6 | Rule for a public version | **It follows every vendor's rules, strictly.** If that means one account per vendor and no account switching, that is what ships. What Luka accepts as his own risk while building is never a default for other people. |
| 7 | Training and telemetry (T04) | **Off on every account,** including ChatGPT's "Improve the model for everyone", Codex's "Include environments" and OpenAI's privacy form. The hub sets `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` for Claude turns. Brain content is redacted before it reaches Grok (ADR 0042 decision 12). Exception: Gemini history stays on for the research account, because follow-up runs continue the same chat (ADR 0044 decision 14). |
| 8 | Claude fallback (T05) | **Keep the `--bare` alarm, test `--safe-mode`, and prepare the API credits included in the Claude plan as a fallback** through `PERSONAL_ANTHROPIC_API_KEY`, checked against Anthropic's pricing page first. It stays inside the $0 rule only if the credits really are included. |
| 9 | Build order | **Claude guard (A04, T05), then the Codex adapter (A01, A03, T01), then second brain Slice 1 with the compile step (A05).** Kickoff: [docs/ideas/2026-12-11-unified-workspace-build-kickoff.md](../ideas/2026-12-11-unified-workspace-build-kickoff.md). |

### Slice 1 answers (2026-12-11)

After slice 1 tested the flags on `claude` 2.1.340, Luka chose:

| # | Topic | Decision |
|---|---|---|
| 10 | Edit mode | **Keep `bypassPermissions` for edit turns for now.** `dontAsk` with an explicit tool list kept Write and Bash working, but it denies every unlisted tool without asking (WebFetch in the test). The disallowed-tools list, the git hooks and the repo preflight stay the guard. |
| 11 | API-credits fallback | **Get a key only when the alarm fires.** While `PERSONAL_ANTHROPIC_API_KEY` is set, every turn uses it, so it is not set ahead of time. Steps: [docs/ideas/2026-12-11-claude-api-credits-fallback.md](../ideas/2026-12-11-claude-api-credits-fallback.md). |
| 12 | Safe mode | **Persona and /btw turns run with `--safe-mode`**, so no plugins, skills, hooks or MCP servers. Edit and ask turns keep the repo's own Claude setup. The sign-in, the turn's own tools and the usage event survive (checked). |

## Consequences

- The split between free and paid follows the code layout: `packages/core` and `apps/server` on the open side, `apps/mac` and `apps/ios` on the paid side. New code keeps vendor sign-ins out of the native apps.
- When the Codex adapter is built, `AGENTS.md` rule 4 gets a Codex line (personal ChatGPT account, unmodified `codex`, no token reading).
- T06 (how to drive Grok's CLI later) and T08 (safe defaults before anyone else installs it) stay `open`. T07 is decided in part: open core is chosen, the date of a paid launch is not.

## Open questions

- **Publishing the open part.** This repository is private and its history holds personal notes and account names. Whether the open core is published from a new repository with a clean history is undecided.
- **Anthropic and a paid product.** Its documents disagree about third-party products that run Claude Code on a user's own subscription, and its consumer terms for the EEA and Switzerland allow non-commercial use only. Needs a closer look before any paid launch.
- **After the trial.** Whether Luka keeps a ChatGPT plan after 2026-12-25.
- **A hub bug found on the way:** the hub pushed this report's branch but opened no pull request, and the decisions step then failed because the report was not on `main`. The report and these decisions went in through one PR by hand.
