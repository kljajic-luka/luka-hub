# Seamless Cross-Agent Handoff Architecture

- Report date: 2026-12-09
- Decisions: [ADR 0036](../../adr/0036-seamless-cross-agent-handoff.md)

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| H01 | Cursor watermarks and ancestry-based invalidation | built | `apps/server/src/handoff/store.ts#CREATE TABLE IF NOT EXISTS agent_session_cursors`, `apps/server/src/handoff/capture.ts#gitCursorIsAncestor`. |
| H02 | Deterministic ledger and compaction | built | `apps/server/src/handoff/service.ts#captureHandoffLedger`, `apps/server/src/compact.ts#const method = "deterministic"`. |
| H03 | Cache-aware switch router | built | `apps/server/src/handoff/router.ts#export function chooseHandoffSyncMode`. |
| H04 | Hub-owned disclosure artifacts with line counts | built | `apps/server/src/handoff/capture.ts#export function getThreadHandoffDir`, `apps/server/src/handoff/render.ts#export function pointerLine`. |
| H05 | Continue, independent Critique, and Unstick | built | `apps/server/src/handoff/render.ts#Independent audit`, `apps/server/src/handoff/router.ts#suggestHandoffIntent`. |
| H06 | Seam event and editable preview | built | `apps/server/src/modules/turns/codingRun.ts#handoff.seam.prepared`, `apps/web/src/components/HandoffSeamBar.tsx#Preview / Edit handoff brief`. |
| H07 | Qwen3.5-9B semantic worker | parked | Reopen when: Mac mini 24/7 cutover is complete and eval:handoff --live shows deterministic-only continuity gaps. |
| H08 | Offline handoff replay and manual live eval | built | `ops/eval-handoff.mjs#golden scenarios passed`, `ops/eval-handoff.mjs#SQLite replay`, `ops/eval-handoff.mjs#Live handoff evaluation is manual only`. |
| H09 | Harden CLI telemetry and evaluate persistent Antigravity | partial | `packages/core/src/adapters/antigravityAdapter.ts#historicalDagError`, `packages/core/src/adapters/claudeCodeAdapter.ts#exclude-dynamic-system-prompt-sections`. Missing: Phase 5 ACP/stream pooling is parked. Reopen when: live profiling shows a continuity or latency gap that justifies pooling. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
