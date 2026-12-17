Changes now stays in the 340 px inspector, so the split diff view (needs a 900 px pane) never shows. Remove it, or give it a home in the full-screen file view?

Split view still exists: `splitViewFor` in `utils/changesReview.ts`, `splitRows` in `utils/diffParse.ts` and its unit tests. Nothing reaches it today, because the inspector tops out at 480 px. Ledger row U18 says so. Raised by the PR that dropped the wide Changes pane (ADR 0048 decision 5, amended 2026-12-17).
