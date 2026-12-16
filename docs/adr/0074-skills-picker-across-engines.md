# 0074. One skills and commands picker across engines, with ported skills

- Date: 2026-12-16
- Status: Accepted by Luka (2026-12-16, three decisions in a brainstorm). Nothing is built yet. Slice 01 is a spike.
- Ledger rows: A06 in the [unified AI workspace ledger](../research/2026-12-11-strategy-unified-ai-workspace/ledger.md), CU19 in the [calm default surface ledger](../research/2026-12-13-ux-calm-default-surface/ledger.md), S37 and S39 in the [hub architecture ledger](../research/2026-12-06-strategy-hub-architecture/ledger.md).

## Context

Claude Code, Codex and Antigravity each let you call a skill or a command from their own composer. Claude uses `/` for both. The Codex app uses `$` for skills and `/` for built-in commands. Antigravity uses `/`. The hub composer has none of this: it only knows `@` mentions for routing (`@codex`, `@grok-…`, role cards).

The hub runs any engine per thread or per turn (ADR 0050), so a picker that only mirrors one vendor would feel native on one engine and broken on the others. The hub can do something no vendor does: run a skill from one engine on another.

What the engines already give us (seen in the code on 2026-12-16, not yet tested end to end):

- **Claude** reports its slash commands and skills when a session starts, and reads skill folders (`SKILL.md` plus optional `scripts/` and `references/`).
- **Codex** runs through `codex app-server` (`packages/core/src/adapters/codexAdapter.ts`), which has a skills list call and takes a skill as a turn input item.
- **Antigravity** takes slash commands in print mode: the hub already runs `agy -p "/model"` (`packages/core/src/adapters/antigravityAccount.ts`).
- All three read the same `SKILL.md` folder format. The compiled brain skills already ship to every engine (ledger A05).

## Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | Trigger | **`/` opens the picker on every engine. `$` opens the same picker**, so Codex habits still work. The hub turns the pick into the engine's own invocation. Nobody has to know which engine is active. |
| 2 | Cross-engine | **Port the skill.** The picker lists every engine's skills. Picking a skill the active engine lacks runs it on the active engine, not by switching engines. |
| 3 | Porting | **Stage on demand, invoke natively, inline only as fallback.** Only the picked skill is linked into a per-thread folder the target engine reads, then called the engine's own way. Nothing is written into the real engine homes (`~/.claude`, `~/.codex`), and no engine's skill list grows. |

### Defaults (Luka can veto any of these)

- **`/` and `⌘K` stay apart.** `/` lists what acts on this turn: skills, engine commands, and hub turn commands. `⌘K` stays the app palette for navigation and actions (CU19).
- **Order in the picker:** the active engine's own skills first, then other engines' skills with an engine and compatibility badge, then hub commands. Fuzzy match, highlights and recency ranking are shared with the CU19 palette work.
- **Built-in engine commands are owned by the hub**, not ported. One `/model`, `/compact` and `/clear` work on every engine by mapping to the hub's own model picker, compaction and new thread. Claude custom commands (`.claude/commands/*.md`) are prompt templates, so the hub expands them (with `$ARGUMENTS`) for any engine.
- **Picked skill shows as a chip** in the composer (`/review · ported from Codex`), removable before send, like the attachment tiles.
- **Phone:** the same picker as a bottom sheet, one tap to pick.
- **Ported skills never trigger on their own.** An engine only sees a ported skill on the turn it was picked. Automatic triggering by description stays with skills native to that engine.

## How porting works

1. **Index.** The server builds one skill index from every engine: Claude's skill folders plus the list its session reports, the Codex app-server skills list, and Antigravity's skill folders. Each entry keeps its owner engine, its folder path, its name, description and a content hash. The index refreshes when a folder changes or a session reports a new list.
2. **Compatibility check, in code.** A linter tags each skill, and the tag is the badge:
   - `portable`: Markdown and references only.
   - `portable · shell`: has scripts. Fine on all three coding CLIs.
   - `engine-bound`: uses tool names, hooks, `allowed-tools`, `context: fork` or an MCP server only its owner engine has. Shown, but marked, and run inlined with a warning.
3. **Stage.** For the picked skill only, the hub links its folder into a per-thread staging folder that the target engine loads:
   - Claude: a hub-generated plugin folder passed with `--plugin-dir` (to be proven in slice 01).
   - Codex: the skill input item pointing at the staged path (to be proven).
   - Antigravity: the skills folder inside the hub's per-account home `.hub/agy-accounts/<n>/` (to be proven).
4. **Invoke natively.** `/name` for Claude and Antigravity, the skill item for Codex.
5. **Fallback: inline.** If an engine cannot load a staged folder, the turn gets the `SKILL.md` body as a fenced block with its name, plus the absolute paths of its references so the engine can read them when it needs them.

### Guardrails (code, with tests)

- Only skills already installed for one of Luka's engines are ported. Third-party skills stay untrusted and are not installed by this feature (S37, S39).
- Nothing under the brain's `private/` folder is indexed or ported. Nothing is ported to Grok.
- The staging folder is per thread, under `.hub/`, and removed when the thread ends. Code that writes it takes its paths as options; tests pass temporary ones.
- A skill whose content hash changed since the index was built is re-linted before it runs.

## Slices

| # | Slice | Stop here if |
|---|---|---|
| 01 | **Spike:** prove staging and native invocation on each engine with one small test skill. Write the result into this ADR. | An engine cannot load a staged folder: that engine gets inline only, and the ADR says so. |
| 02 | **Index and linter:** server-side skill index over the three engines, compatibility tags, guardrails, an API route. | The engines' own lists disagree with the folders in ways the index cannot explain. |
| 03 | **Picker UI:** `/` and `$` in the composer, rows with engine and compatibility badges, keyboard first, chip on pick, phone sheet. Craft gate before and after. | The picker needs more than the composer's existing popover primitives. |
| 04 | **Staging and invocation:** turns carry the picked skill to the engine, hub-owned built-in commands, Claude custom command expansion. | A ported skill behaves differently from the native one on the spike's test skill. |

## Not decided

- Whether to also add a portable skills home (`.agents/skills/`, ledger A06) that the hub owns. This ADR only indexes what the engines already have.
- Whether the picker learns per-project skill favourites.
