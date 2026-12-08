# Session retro: every worktree is a small AI-native company that learns

- Date: 2026-12-08
- Agent: Claude Code (brainstorm with Luka, 10 interactive answers)
- Decision record: `docs/adr/0024-session-retro-learning-loop.md`

## The idea

When a session ends anywhere, a cheap model looks back at it and proposes the few practices that would make the next session better. Luka approves them in one tap and they land in the repo the agents already read. Over time each project, and then the whole "company" across projects, compounds its know-how instead of repeating mistakes.

## Luka's framing

> We're really making AI-native little companies inside these worktrees. Not just any session's lessons: real best practices that improve future workflows and are meaningful, without over-engineering.

## Shape (locked)

1. **Trigger:** natural boundaries (idle after a finished run, End session; later PR merged, worktree removed).
2. **Cascade:** free friction gate → `gemini-4-hydrogen` low triage → Claude Sonnet 5.5 medium writer.
3. **Evidence:** corrections, failed tools, failed checks, run errors and repeat failures, with clickable receipts.
4. **Lesson ladder:** LESSONS.md line → AGENTS.md rule → skill → hook/lint → regression test (enforcement beats advice).
5. **Retro deck:** one card at a time, Accept / Edit / Drop; later a phone push.
6. **Living lessons:** track violations, escalate up the ladder, merge duplicates, retire stale ones.
7. **Coverage:** hub runs, then plain `claude` CLI and Antigravity transcripts.
8. **Scope:** repo first; promote to `~/luka-brain` when a lesson shows up in 2+ repos.
9. **Budget:** capacity-aware (Sonnet only with ≥30% of Claude's 5h window left; otherwise queued).
10. **Rollout:** slice 1, measure on Rhythm for a week, then slices 2 and 3.

## Later ideas to keep in mind (not decided)

- A weekly "company playbook" view: the lessons that moved up the ladder this week, and which ones stopped recurring.
- Retro-of-retros: if Luka drops most proposals of one kind, the writer prompt learns to stop proposing them.
