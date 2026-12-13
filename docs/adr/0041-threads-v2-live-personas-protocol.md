# ADR 0041 — Threads v2: role-card personas, turn cards, shared thread state, router and gates

- Date: 2026-12-10
- Status: Accepted; build steps 1 (turn card) and 2 (thread state) are built, and so is part 1 of step 3 (role cards on local engines, [PR 84](https://github.com/kljajic-luka/luka-hub/pull/84), 2026-12-10). Open in step 3: the presence stages, the Rescue link instead of the reply box, and the pre-wake on `@`. Steps 4 to 7 are not built
- Deciders: Luka (12 interactive answers), Claude Code

## Context

ADR 0040 made threads autonomous: Grok personas are woken through the Cursor webhook and the `hub-drop` repo, the baton moves between speakers through `hub-baton` blocks and `replies/<id>.md` frontmatter, and an 8-turn cap stops loops. Live use still shows four problems:

1. Waking a Grok Bot persona takes minutes and can't stream. While it runs, the composer and its reply box are the only sign that anything is happening.
2. Every wake sends the whole transcript (around 60 KB) and gets cut off.
3. The next speaker comes from a loose baton hint, so a missing or wrong hint stalls the thread or sends it to the wrong agent.
4. There is no single autonomy setting, no gate before risky actions, no way for a session to consult a persona mid-turn, and no measure of whether a thread run got better or worse.

Luka brainstormed a seven-step proposal (live personas, shared thread state, structured turn notes, a router, an autonomy dial, `ask_persona`, run metrics) and answered 12 questions. This ADR records the answers.

## Decisions

1. **Personas are role cards; any engine can run one.** A persona (`pm`, `critic`, `ops`, …) becomes a role sheet: voice, duties, allowed tools. It is separate from the engine that runs it. By default the hub runs a persona on a fast local engine (Claude Sonnet via the personal CLI login, or Antigravity), so replies start in seconds and stream. Luka can pin a turn or a thread to Grok Bot when he wants a different model family. The presence avatar shows the real stage for either engine (woken → reading → writing → done, or for Grok: dropped → automation woke → reading → reply committed). The reply box is removed. A small **Rescue** link (paste a reply by hand) appears only when a persona has been silent for 10 minutes. The paid `grok-model` API stays off: personal subscriptions only.
2. **Shared thread state, written as ops.** Each thread has a small typed state: goal, decisions, plan, open questions, holder/next. Agents never rewrite it. Their turn card carries ops (`add_decision`, `open_question`, `resolve_question`, `set_plan`, `set_goal`), and the hub applies them in order and stores every version in SQLite. This makes rewinding a thread possible later. Agents read the state first and fetch the full transcript only when they need it. For Grok, the hub writes a rendered `brief.md` into `hub-drop` beside the request. The handoff ledger (ADR 0036) is the starting point.
3. **Typed turn card, one repair.** The `hub-baton` block grows into a validated turn card: `act` (`propose | critique | approve | ask_luka | handoff | done`), `confidence` (0–1), `artifacts`, `next`, `turns_left`, `note`, `state_ops`. Old `next`/`turns_left` blocks and Grok frontmatter keep working. An invalid card gets one repair request to the same agent; if that fails too, the thread is handed back to Luka. Each card shows in the thread as a small chip.
4. **Router: rules on the card, with an LLM tiebreak.** A deterministic router reads the card and the state. For example: `propose` → critic; `critique` with low confidence → the proposer revises; `approve` from two roles → Luka; `ask_luka` or `hub-questions` → stop. Only when no rule fits does a cheap Sonnet call pick the next speaker, and it logs its reasoning. The router runs in shadow mode first, logging its choice beside what happened, and takes over once the shadow log agrees. This narrows, and does not overturn, ledger row B26 (no model-based router): the model only breaks ties.
5. **Council mode shows a debate card.** The router can ask several personas at once (for example PM and Critic). The hub shows one card: points of agreement, then disagreements side by side, each with a one-tap pick. A pick becomes a `decision` in the thread state.
6. **Autonomy dial for each thread: watch only / ask me at gates / full auto within a budget.** The budget counts **turns + wall-clock time + quota** (the live quota meters, e.g. stop before Claude passes 70% of its 5-hour window). Whichever runs out first pauses the thread, and the push names which one.
7. **Gates (in `ask me at gates`): merges, money, outside repos.** Squash-merges, anything that spends money or prepaid credits, and writes to any repo other than the thread's own stop for Approve / Stop. Code edits and opening a PR run freely, because CI and the merge gate already catch bad code.
8. **Gate surface: ntfy now, Live Activity later.** Gates use ntfy action buttons through the existing `PushSender` (ADR 0039): Approve / Stop / Open, a one-line diff summary and a risk note. When the paid Apple Developer account is active, they move to APNs with a Live Activity that shows the holder, the turn count and the budget.
9. **`ask_persona` through a small hub MCP server: a ticket, answered inline when fast.** Claude Code and Antigravity get `ask_persona(persona, question)`. The answer comes back inline if it arrives within about 45 s (local engines). Otherwise the call returns a ticket, the session keeps working, and `await_persona(ticket)`, or the hub's next turn, delivers the answer. Personas get read-only tools of their own: read the repo, read the thread state, open an issue. This is the hub's own server, not the GitHub MCP server or an agent framework (ledger M18 stays rejected).
10. **Evals: recorded replay on every PR, live each night.** `npm run eval:threads` replays about five standard scenarios (the baton test, propose→critique→revise, council disagreement, a gate, a persona timeout) from recorded persona replies. It runs offline and the same every time, in CI, like `eval:handoff`. Once the Mac mini is always on, it runs the same scenarios live each night. Each thread run logs its turns, time to decision, Luka's interventions, and tokens and quota used.
11. **Extras on the roadmap:**
    - **Decision → ADR autopilot:** when the thread state marks a decision final, the hub drafts the `docs/adr` or `docs/ideas` file and opens a docs-only PR.
    - **Pre-wake on typing `@`:** when a mention would wake Grok Bot, the hub writes the drop and starts the Cursor wake as soon as `@grok…` is typed, saving about a minute. It is thrown away if the message isn't sent.
    - Not chosen this time: forking and rewinding threads, and answering gates by voice. Versioned state (decision 2) keeps forking possible later.

## Build order

Protocol first, as small PRs, each with tests and an `eval:threads` scenario once that exists:

1. **Turn card:** schema, parser with backward compatibility, the one-repair loop, the card chip in the UI.
2. **Thread state:** ops, versioned storage, `brief.md` for Grok, agents read the state first (removes the 60 KB dump).
3. **Role cards + live presence:** split persona from engine, local engine by default, presence avatar and streaming, remove the reply box, the 10-minute Rescue link, pre-wake on `@`.
4. **Router in shadow mode**, then live, plus the council debate card.
5. **Autonomy dial + gates** (ntfy actions, turn + time + quota budget).
6. **Hub MCP server** with `ask_persona` / `await_persona` and the persona tools.
7. **`eval:threads`** with recorded replays and run metrics, then the nightly live run on the Mac mini; then the ADR autopilot.

## Consequences

- `@grok-*` mentions keep working; they map to role cards pinned to the Grok Bot engine.
- Persona turns on local engines use Luka's Claude and Antigravity quota, so the quota part of the budget matters from PR 3 on.
- The research ledgers change only when something is built: B26 and M11 get updated in the router PR.
