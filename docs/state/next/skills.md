Skills 01 (ADR 0074): spike that proves a skill from one engine can be staged and called natively on Claude, Codex and Antigravity, before any picker is built. Opus 5.5 high. Kickoff below.

Session title: Skills 01 · Staging spike
Section: 6 · Skills

Start from fresh `origin/main` in a worktree. Read ADR 0074, `packages/core/src/adapters/claudeCodeAdapter.ts`, `packages/core/src/adapters/codexAdapter.ts`, `packages/core/src/adapters/codexAppServer.ts`, `packages/core/src/adapters/antigravityAdapter.ts` and `grep -i skill docs/LESSONS.md`.

1. Write one tiny test skill (`SKILL.md` plus one file under `references/` and one script) in a temporary folder. It answers with a fixed marker word only when its reference and its script were used.
2. For each engine, prove the staged path from ADR 0074 "How porting works" step 3: Claude with `--plugin-dir` in the hub's headless mode, Codex with the app-server skill input item pointing outside its own folders, Antigravity with a skills folder in a temporary account home. Record the exact flags, request shapes and versions.
3. Also record how each engine lists its skills (Claude's session start list, Codex skills list, Antigravity folders) and paste one trimmed example of each into the ADR.
4. Write the results into ADR 0074 under "As built: slice 01", and turn the three "to be proven" notes into facts. Keep any probe script under `ops/` with a test that uses temporary paths only.
5. Stop here if an engine cannot load a staged folder: that engine gets inline only. Say so in the ADR and in this file's next step.

Use only the personal logins (ADR 0013, Codex rules in `AGENTS.md`). Never read Codex or Claude tokens. Next step after merge: Skills 02, index and linter.
