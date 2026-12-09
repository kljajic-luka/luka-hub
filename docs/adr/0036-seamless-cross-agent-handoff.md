# ADR 0036 — Seamless cross-agent handoff

Accepted 2026-12-09 by Luka. ADR 0035 was the kickoff's proposed number. The latest main already assigned it to auto-run throughput and lesson governance.

1. Start cross-agent returns fresh with a deterministic ledger by default. Antigravity always uses this route. Claude may resume only with a saved cursor, outside Critique, on an uncompacted session and the same branch with the previous HEAD still an ancestor. The idle limit is 3,300 seconds on subscription and 270 seconds on credits. Cap the prior context at 40,000 tokens and the delta at six intervening turns and 2,000 tokens.
2. Invalidate every file changed since the receiving cursor, including committed and dirty changes. Require a re-read before editing. Persist cursor and turn watermarks in SQLite.
3. Compile the Living Handoff Ledger from Git evidence, verbatim answered question cards, exact verification receipts, line-counted pointers, and the last four user and assistant digests. Aim for 900–1,400 tokens and cap inline material at 1,500. Offload tool output over 4 KB. Record `deterministic_only` and provide a no-op semantic extractor.
4. Default to Continue. Explicit Critique starts fresh with an independent audit of the goal, pinned choices, cumulative patch and verification, without outgoing analysis. Suggest Unstick after an error or cancellation and retain the complete failure trace via inline output or a disk pointer.
5. Store manifests, latest ledgers, turn digests, patches and artifacts under the hub's `.hub/threads/<id>/`. Give both CLIs access through `--add-dir`.
6. Keep one Antigravity cursor across A1/A2/A3. Preserve ADR 0013's account synchronization and try-resume flow, with a ledger for fresh retries.
7. Use deterministic compaction for cross-provider capacity switches and explicit compaction, with no blocking model call. Clear stale session IDs and persist a deterministic divider. Explicit Antigravity compaction can still schedule best-effort CLI cleanup.
8. Expose handoff preview, editable briefs and a pre-spawn seam event. Record user overrides. Offer intent and preview controls in the composer and one-click Claude Critique from the diff drawer.
9. Capture unclipped CLI tool evidence separately from display fields. Guard Claude's dynamic system prompt flag by CLI capability, and ignore historical Antigravity failures when the active turn succeeded.
10. Replay curated handoffs offline and allow read-only SQLite replay. Reserve live CLI evaluation for manual measurement. Reopen Qwen3.5-9B only after the Mac mini cutover and evidence from live evaluation.

## Exclusions

Scope excludes a local Qwen worker, read-file tracking and stale-file ratios, private transcript injection or masking, target-worktree artifact storage, changes to ADR 0032's autonomous review, persistent Antigravity ACP or stream pooling, embedded diffs over 2 KB, prefetched source blobs, and Claude session forking.
