# Seamless Cross-Agent Handoff Architecture

- Report date: 2026-12-09
- Decisions: [ADR 0036](../../adr/0036-seamless-cross-agent-handoff.md)

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| H01 | Cursor watermarks and ancestry-based invalidation | open | Accepted for ADR 0036. |
| H02 | Deterministic ledger and compaction | open | Accepted for ADR 0036. |
| H03 | Cache-aware switch router | open | Accepted for ADR 0036. |
| H04 | Hub-owned disclosure artifacts with line counts | open | Accepted for ADR 0036. |
| H05 | Continue, independent Critique, and Unstick | open | Accepted for ADR 0036. |
| H06 | Seam event and editable preview | open | Accepted for ADR 0036. |
| H07 | Qwen3.5-9B semantic worker | parked | Reopen when: Mac mini 24/7 cutover is complete and eval:handoff --live shows deterministic-only continuity gaps. |
| H08 | Offline handoff replay and manual live eval | open | Accepted for ADR 0036. |
| H09 | Harden CLI telemetry and evaluate persistent Antigravity | parked | Missing: Phase 5 ACP/stream pooling. Reopen when: live profiling shows a continuity or latency gap that justifies pooling. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
