> **Historical.** The first scaffolding brief, kept for reference. Its rules on commits, paid Gemini and `STATE.md` no longer hold. Follow `AGENTS.md`; don't read this at the start of a session.

# Task: scaffold "luka-ai-hub" (personal unified AI hub)

## Goal
A personal PWA web app (for Luka, used from iPad/iPhone/WSL2) where he chats/codes with all his AI agents
(Grok Bot, Claude Code, Antigravity) from one space. He picks an agent or a router picks the best fit.
Agents can hand off / chain tasks. A shared "base" (context store) is read/written by all agents.

## Stack (keep simple)
TypeScript npm-workspaces monorepo, Node >= 20 (box has Node 24, npm 11):
- `packages/core`: types, AgentAdapter interface, router, orchestrator (typed plans), ContextStore interface + RepoHubStore + NotionStore stub. Pure TS, vitest tests.
- `apps/server`: Node HTTP server (Hono or plain node http; minimal deps) exposing REST + SSE: list agents, chat/stream to an agent, route, run plan, read/write shared context. Hosts the adapters. Serves built web assets.
- `apps/web`: Vite + React PWA (manifest, service worker via simple hand-written SW or vite-plugin-pwa), mobile-first chat UI: agent picker (incl. "Auto"), message stream, handoff button, shared-base panel (STATE/ideas).
Prefer few dependencies. No auth libs yet (document: single-user, bind 127.0.0.1 by default, token via HUB_TOKEN env).

## Requirements
1. AgentAdapter: `id`, `displayName`, `capabilities` (e.g. code, chat, research, longContext, edits-files), `available()`, `send(req)`, `stream(req)` (async iterable of events), `handoff(from, payload)`.
2. Adapters:
   - `ClaudeCodeAdapter` (REAL): spawns `claude -p <prompt> --output-format stream-json --verbose` (parse NDJSON). Uses Luka's PERSONAL Anthropic account: env `PERSONAL_ANTHROPIC_API_KEY` is mapped to `ANTHROPIC_API_KEY` for the child and the child env is scrubbed of any other Claude/Anthropic vars; optional `CLAUDE_CONFIG_DIR` pointing to a personal config dir. NEVER use the HireAI company Claude login — document in README/AGENTS.md/ADR. `available()` checks binary exists. Make spawn injectable for tests.
   - `AntigravityAdapter` (REAL): spawns `agy -p <prompt> --model $AGY_MODEL --mode accept-edits --output-format stream-json` (json for non-stream), supports `--conversation <id>` for follow-ups, cwd = configurable workspace. Parse NDJSON defensively (unknown event shapes -> raw text events). Injectable spawn.
   - `GrokBotAdapter` (STUB, honest): no public programmatic API. Implement as manual/outbox mode: writes the prompt to `.hub/outbox/grok-<id>.md` and returns a "pending - paste reply via POST /api/agents/grok/reply" result; plus optional `GROK_WEBHOOK_URL` placeholder that is NOT called unless set (log TODO). Mark clearly `stub: true` in capabilities/metadata.
3. Router: heuristic scoring by keywords/capabilities (code/edit/refactor/test -> claude or antigravity; research/quick Q/summarize/ideas -> grok; large repo scan -> antigravity), explicit `@agent` mention override, returns chosen agent + reason. Pure and unit-tested.
4. Orchestrator: typed `Plan = { steps: Step[] }`, `Step = { agent: AgentId | "auto"; prompt: string (template with {{prev}} and {{context}}); }`. Runs steps sequentially, each step's output is appended to shared context (via ContextStore) and fed to the next as {{prev}}. Handoff = a one-step plan from the current agent's output to another agent. Stop on error with partial results. Unit-tested with fake adapters.
5. ContextStore interface: `readRules()`, `readState()`, `writeState(session summary: {done, inFlight, next, openQuestions})` (rewrites STATE.md), `appendIdea({agent, title, body})` (-> `docs/ideas/YYYY-MM-DD-slug.md` or `IDEAS.md`), `listIdeas()`, `addAdr({title, context, decision, consequences})` (-> docs/adr/NNNN-slug.md auto-numbered), `buildContextBundle()` (rules + state + recent ideas, size-capped, injected as the context for every agent call), `recordTurn` optional.
   - `RepoHubStore` (REAL, default): operates on a configurable hub dir (default the repo root itself, env `HUB_DIR`). Files: AGENTS.md (shared rules), CLAUDE.md first line `@AGENTS.md`, STATE.md, docs/adr/. Path-traversal safe, atomic writes.
   - `NotionStore` (STUB): implements the interface by throwing `NotImplementedError` with a pointer to the official Notion MCP `https://mcp.notion.com/mcp` and a short design note in ADR-0002 (optional) / README.
6. End-of-session: a server endpoint + core function `endSession(summary)` rewriting STATE.md with sections Done / In flight / Next / Open questions, plus an ADR helper.
7. Config via env (`.env.example`, no real secrets): PORT, HOST (default 127.0.0.1), HUB_TOKEN, HUB_DIR, PERSONAL_ANTHROPIC_API_KEY, CLAUDE_CONFIG_DIR, CLAUDE_BIN, AGY_BIN, AGY_MODEL (default gemini-4-hydrogen-high), AGY_WORKSPACE, GROK_WEBHOOK_URL.

## Repo docs to create
README.md (what it is, quick start, how each agent connects: real vs stubbed + limits, handoff/chaining, shared base, iPad access notes, security), AGENTS.md (shared rules for all agents; repo conventions; how to use STATE.md/ADRs), CLAUDE.md (first line exactly `@AGENTS.md`), STATE.md (initial state in the 4-section format), docs/adr/0001-architecture.md (architecture decision: PWA + Node server, adapter seam, repo-as-hub default, personal-vs-company Claude separation, Notion seam), .env.example, .gitignore (node_modules, dist, .env, .hub/).

## Acceptance criteria
- `npm install` succeeds at root; `npm run typecheck`, `npm run lint` (eslint or tsc-based, keep it light), `npm test`, `npm run build` all pass.
- Unit tests (vitest) cover: router (incl. @mention override, fallbacks), orchestrator chaining/handoff/error-stop with fake adapters, RepoHubStore (state rewrite, idea append, ADR numbering, path safety, CLAUDE.md starts with @AGENTS.md), and adapter NDJSON parsing/env scrubbing with a fake spawn.
- Server starts (`npm run dev:server`) and `GET /api/agents` lists all three with real/stub flags (verify with a quick node script if you can; do not leave processes running).
- No real secrets, no network calls at test time, nothing written outside /workspace/luka-ai-hub.

## Constraints
- Do NOT run `git commit`/`git push` or create any remote. The supervisor commits.
- Do not run curl or sudo. Keep files compact; don't over-engineer. Keep it a scaffold: stubs are fine where noted.
- At the end, print a concise summary: what is real vs stub, commands to run, and any known gaps.

## Amendments (supervisor, supersede conflicting text above)
- Claude Code adapter: drive the UNMODIFIED `claude` CLI (`claude -p --output-format stream-json --verbose`) after Luka signs in himself on the host, OR (config option) the Claude Agent SDK / CLI with a personal ANTHROPIC_API_KEY. Do NOT implement Claude.ai OAuth and do NOT store subscription tokens in the hub (Anthropic policy forbids it). Document in README + ADR-0001.
- Grok Bot adapter: custom bots are NOT exposed by api.x.ai. Model it as webhook-trigger: POST to configurable `GROK_BOT_WEBHOOK_URL` (a Grok Bot routine webhook that starts a run; optional `GROK_BOT_WEBHOOK_SECRET` header) with the prompt + context bundle + a `resultPath`; results come back through the shared repo base (a file the run writes, e.g. `.hub/inbox/grok-<id>.md` or an idea/STATE entry; adapter polls/reads that file or exposes `POST /api/agents/grok/reply`). Not live chat; mark `stub: true` / mode "async-webhook"; with no URL set fall back to outbox file. Never call the network in tests (inject fetch). ALSO add an optional separate `GrokModelAdapter` (id `grok-model`) as a stub/config option for the raw Grok model via api.x.ai Responses API with bearer `XAI_API_KEY` (prepaid credits, billed separately from SuperGrok); disabled unless key set.
- Antigravity: either the `agy` CLI signed in with Luka's Google login, or one paid Gemini API key. No multi-account key rotation (Google APIs ToS 2(d)); document.
- README + ADR-0001: add an "Alternatives considered" section mentioning LiteLLM (MIT, for raw model calls) and CloudCLI / claudecodeui (AGPL, web/mobile UI for Claude Code) as a possible base instead of building from scratch.
- Update .env.example accordingly (GROK_BOT_WEBHOOK_URL, GROK_BOT_WEBHOOK_SECRET, XAI_API_KEY, GEMINI_API_KEY optional). AGY_MODEL default: gemini-4-hydrogen-high.
