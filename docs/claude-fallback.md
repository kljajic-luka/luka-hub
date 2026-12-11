# Claude guard and the API-key fallback

ADR 0051 decision 4 and ADR 0052 decision 8 (ledger rows A04 and T05). This page is what the `--bare` alarm points to.

## What the hub does today

- **The `--bare` alarm.** The hub reads `claude --help` once per start (`ClaudeCodeAdapter.probeCli`). It decides that `-p` now runs bare if the CLI offers `--no-bare`, if the `--bare` entry calls itself a default, or if the `-p` entry mentions bare mode.
  - With `--no-bare` available, the hub passes it, so turns keep the personal sign-in, hooks and CLAUDE.md. It raises a warning.
  - Without that flag, Claude turns stop with an error, and the alarm is red.
  - Either way the alarm shows on Home, in the Mac menu bar (Needs you, and the Dock badge) and on the inspector's Health line.
- **Lost sign-in.** A turn that fails with "Not logged in", "Please run /login", "Invalid API key" or an expired OAuth token raises the same kind of alarm. The next turn that succeeds clears it. The hub never moves to an API key because of it.
- **Repo preflight.** Before each Claude turn the hub reads the repo's `.claude/settings.json` and `.claude/settings.local.json` hooks and its `.mcp.json` servers. Anything Luka hasn't allowed is off for that turn: `--settings {"disableAllHooks":true}` and `{"disabledMcpjsonServers":[…]}`. A card in the thread asks about each new item once. Decisions are kept in `.hub/repo-guard.json` for the repo's main checkout, so a thread's worktree shares them. The hub's own repo, `~/projects/MaliRitam` and anything in `HUB_TRUSTED_REPOS` start allowed. A changed hook or server counts as a new item and is asked about again.
- **Less traffic.** Every hub Claude turn runs with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.

## What was checked on Claude Code 2.1.340 (2026-12-11, Mac mini)

| Check | Result |
|---|---|
| `-p` default | `--bare` is opt-in; there is no `--no-bare`. No alarm. |
| `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` | The `rate_limit_event` the usage bars read still arrives. Sign-in unchanged (`apiKeySource: none`, the personal login). |
| Repo hooks in `-p` | Run with no approval (the trust dialog is skipped). |
| Repo `.mcp.json` servers in `-p` | Start with no approval, even when `--settings` passes `enableAllProjectMcpServers: false`. |
| `--settings {"disableAllHooks":true}` | No hook runs; the repo's CLAUDE.md still loads. |
| `--settings {"disabledMcpjsonServers":["x"]}` | Server `x` never starts. Claude Code also leaves the claude.ai connectors out of that turn (seen twice; `deniedMcpServers` does the same). |
| `--disallowedTools mcp__x` | The server still starts, so this is not used. |
| `--setting-sources user` | Drops the repo hooks but also the repo's CLAUDE.md, so it is not used. |
| `--safe-mode` | Keeps the personal sign-in and the usage events, but switches off CLAUDE.md, skills, plugins, hooks and MCP servers. Not adopted for hub turns: it would drop the repo's own rules. The hub's git guard does not depend on it (it works through git's `core.hooksPath`, not Claude hooks). |
| `--permission-mode dontAsk --allowedTools Read Edit Write Bash …` | Edits files and runs shell commands. It **denies writes to `.claude/`** even with Write allowed, and denies every tool not listed (MCP tools, web, subagents). Today's Edit mode, `bypassPermissions`, allows them. Luka kept `bypassPermissions` on 2026-12-12 (ADR 0051 decision 4a). |

## The fallback: an API key, prepared and not switched on

The pricing page, read on 2026-12-11 (`claude.com/pricing`; `anthropic.com/pricing` redirects there):

- **Pro:** no monthly API credits.
- **Max (5x):** "$100 a month in API credits to build on the Claude Platform".
- **Ultra (the 20x tier):** $200 a month in API credits.
- The page does not say whether those credits can be spent through a Console API key with Claude Code. The footnotes behind the "†" marks were not in the fetched text.

The fallback stays inside the $0 rule only if Luka's plan includes those credits and they cover Claude Code use through a key. If they do, this is how it would take over when the alarm fires:

1. **Luka** creates a key in the Claude Console on his personal account (never a company one) and sets a monthly spend limit equal to the included credits.
2. **Luka** adds `PERSONAL_ANTHROPIC_API_KEY=…` to the hub's `.env` and relaunches `/Applications/Luka Hub.app`. The adapter passes it as `ANTHROPIC_API_KEY` and nothing else (`buildClaudeChildEnv`).
3. With the key set and no `--no-bare`, turns run bare on the key, and the alarm stays on and says so. Bare mode reads no CLAUDE.md and no hooks. Until second brain Slice 3 compiles the rules into an `--append-system-prompt-file`, a fallback turn knows only what the hub's prompt context carries.

The hub never creates a key, never sets one and never switches to one on its own. Removing the line from `.env` switches the fallback off.

**Luka's decision on 2026-12-12 (ADR 0051 decision 4b): on paper only.** No key exists. If the alarm fires, he checks his plan's credits and decides then.
