# 0059. Start idle subscription windows without percentage reserves

Accepted by Luka on 2026-12-12. Supersedes ADR 0056 and the reserve thresholds in ADRs 0024, 0032, 0053 and 0055.

Luka confirmed paid usage and automatic reload are off and accepts best-effort cost controls. Opt in per personal account in Usage. Send only `Reply only OK` when idle on enable or one minute after reset, including overnight. Catch up on wake with a fresh reading. A weekly reset checks for an idle session. A fixed future session deadline wins over rounded zero usage. Never replay an uncertain send.

Use the personal Claude Code /usage screen on this Mac (Python 3 PTY, English layout, credits off), the dedicated personal Codex Plus profile independently of the chat login, and the active Gemini group with credits disabled. No silent login changes. Account checks, pauses and concurrent activity still apply. An unreadable screen, external activity or provider refusal can prevent confirmation. Ordinary refresh never sends a turn.

Weekly percentages do not gate kickoff. Auto-runs and their reviews may use any remaining quota until exhaustion. Warnings are informational. Provider limits and spending controls remain in force.
