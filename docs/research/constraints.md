# What the next researcher should know

- A single-user personal hub that runs coding agents (Claude Code CLI, Google Antigravity CLI, OpenAI Codex through `codex app-server`, and a Grok bot over an async webhook and files) from a web UI, wrapped in a native Mac app and a native iPhone app, reached over a private Tailscale network.
- TypeScript monorepo: a Hono server on Node 22 with the built-in `node:sqlite`, a React and Vite web app, and plain Markdown in git as the shared memory (rules, state, decisions, lessons).
- Personal subscriptions only: unmodified official CLIs, no paid API keys. Up to three of the owner's Google AI accounts. Codex runs on the owner's own ChatGPT sign-in (no OpenAI API key, its token file is never read) and is picked by hand, never by the router. Gemini Deep Research runs in the Gemini web app on a Grok Bot's own cloud computer, not through an API key.
- Agents run with full access on the owner's Mac. That risk is accepted.
- Unattended improvement runs (default three a day) are paused while their loop is redesigned. Until now typecheck, lint, tests, build and a diff-size limit had to pass before one merged; in the redesign a run also needs a check that fails before its change and passes after.
- A Mac mini (M6, 16 GB) is planned as the always-on host. The laptop runs the hub today.
- Direction since 2026-12-11: one product over every AI subscription a person has (Claude, OpenAI, Google, Grok), with any engine per thread or turn and one shared brain. Built for the owner first, so that others could later install their own copy with their own subscriptions. No pooled, shared or resold subscriptions.
- The owner builds this beside a day job. Something earns its place only if it saves time every week; vector databases, agent frameworks and enterprise infrastructure have not.
