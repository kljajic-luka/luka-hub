# Claude fallback: the API credits included in the plan (prepared, not switched on)

- Date: 2026-12-11
- Agent: Claude Code
- Decision: [ADR 0052](../adr/0052-unified-workspace-terms-and-open-core.md) decision 8 (T05). Kickoff slice 1.
- Status: prepared. No key exists, nothing is linked, and the hub never switches on its own. Luka's choice (ADR 0052 decision 11): get a key only when the alarm fires.

## What Anthropic says (checked 2026-12-11)

- [claude.com/pricing](https://claude.com/pricing): Max includes "$100 a month in API credits to build on the Claude Platform" and Ultra "$200 a month". Pro has none.
- [Help article 17154008](https://support.claude.com/en/articles/17154008):
  - "To claim your credit, you link a Claude Console organization to your plan. Credits go to that organization each month." You can link only one organization, and you can't change it yourself later.
  - The credits cover "The Claude API (Messages API and Message Batches API)" and the Claude Agent SDK. They don't cover "Interactive Claude Code in the terminal, IDE, desktop, or web".
  - "Doesn't roll over. Unused credits expire at the end of each billing cycle."
  - "If the organization has no other credits, API requests stop until your next monthly credits arrive. Usage is never charged to your Claude plan."

So the fallback stays inside the $0 rule only if the Console organization has **no purchased credits and auto-reload off**. When the credits run out, requests stop.

Open point: headless `claude -p` run with an API key is neither "interactive Claude Code" nor clearly the Agent SDK. Before relying on the credits for hub turns, read the Supplemental Credit Terms or ask Anthropic support.

## How it would take over

The alarm fires when `claude --help` shows that `-p` defaults to bare mode (`packages/core/src/adapters/claudeGuard.ts`). In bare mode Claude Code reads only `ANTHROPIC_API_KEY`, never the OAuth sign-in. Three cases:

1. **A keep-sign-in flag exists** (e.g. `--no-bare`). The hub passes it and nothing else changes; the alarm says so.
2. **No such flag, and no `PERSONAL_ANTHROPIC_API_KEY`.** Claude turns pause with the alarm's text, and the router moves work to Antigravity (and to Codex once slice 2 lands).
3. **Luka switches the fallback on:**
   1. In claude.ai → Settings → Billing → API credits, select Link organization. Use a new, empty Console organization with auto-reload off.
   2. In that organization, create one API key named `luka-hub`.
   3. Put it in the hub's `.env` as `PERSONAL_ANTHROPIC_API_KEY=` followed by the key, then restart the hub.

   `buildClaudeChildEnv` passes it to `claude` as `ANTHROPIC_API_KEY`, and the alarm line says that turns use it.

Note: while `PERSONAL_ANTHROPIC_API_KEY` is set, every Claude turn uses the key, even before bare mode arrives (Claude Code prefers an API key over the sign-in). So set it only when the alarm fires, not ahead of time.

## Not done

- No organization linked, no key created: by Luka's choice, that waits for the alarm.
- Usage bars for API-key turns: the `rate_limit_event` subscription windows won't apply. The Console balance would need its own reader.
