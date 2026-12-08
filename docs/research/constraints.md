# What the next researcher should know

- A single-user personal hub that runs coding agents (Claude Code CLI, Google Antigravity CLI, and a Grok bot over an async webhook and files) from a web UI, wrapped in a native Mac app and a native iPhone app, reached over a private Tailscale network.
- TypeScript monorepo: a Hono server on Node 22 with the built-in `node:sqlite`, a React and Vite web app, and plain Markdown in git as the shared memory (rules, state, decisions, lessons).
- Personal subscriptions only: unmodified official CLIs, no paid API keys. Up to three of the owner's Google AI accounts.
- Agents run with full access on the owner's Mac. That risk is accepted.
- Unattended improvement runs make up to three small changes a day; typecheck, lint, tests, build and a diff-size limit must pass before one merges.
- A Mac mini (M6, 16 GB) is planned as the always-on host. The laptop runs the hub today.
- The owner builds this beside a day job. Something earns its place only if it saves time every week; vector databases, agent frameworks and enterprise infrastructure have not.
