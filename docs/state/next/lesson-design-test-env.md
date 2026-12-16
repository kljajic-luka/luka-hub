Lesson checks 03 (ADR 0072, design): tests run with a temporary home folder and without the hub session's variables, so a test can neither write into the real home nor fail only inside a hub thread. Opus 5.5 high.

Session title: Lesson checks 03 · Clean test env
Section: 5 · Lesson checks

From the lessons of 2026-12-11 (`GROK_BOT_WEBHOOK_*` and `GIT_CONFIG_*` broke about 13 tests in hub threads) and 2026-12-12 (a brain test overwrote the real `~/.codex`). Add a Vitest `setupFiles` entry in `vitest.config.ts` that points `HOME` (and `os.homedir()`) at a fresh temporary folder and removes the hub-session variables from `process.env`, so child processes inherit the clean env too. Planted proof: a test that writes to `os.homedir()` lands in the temp folder; a test that reads `GIT_CONFIG_COUNT` sees nothing. Run the full suite inside a hub thread with the variables set. When it lands, remove the 2026-12-11 hub-env line from `docs/LESSONS.md` and leave a pointer in the archive. Never unset the variables for `git push`.
