# Auto-run seats: a control to reorder them, two restart gaps and two reading nits

- Date: 2026-12-13
- Author: Claude Code (Fable 5.2), from slice e of the agents plan (ADR 0057)
- Status: closed on 2026-12-13 by [ADR 0065](../adr/0065-auto-runs-glance.md): seats stop being a control, a waiting job is stopped from its page, and every job waits by itself when usage is out. The two reading nits go with the old sheet.

Slice e stores the seat order and shows it as numbers in the seat list. Three things were left out on purpose:

- **Reorder in the sheet.** The order changes only through `PUT /api/auto-runs/seats`. A small control (move up, move down) would let Luka put a Google seat first on a day when Claude is low.
- **Cancel a waiting restart.** A restart that waits for a reset has no cancel action. The kill switch stops it from starting anything, and the run's row says so.
- **A restart for a Start that found every seat out.** Only a run that stopped at a quota wall leaves a restart. A Start click that finds every seat used up still only shows its reasons.

Two reading nits the rehearsal's screenshots showed, also left for later:

- **A pause time in a run's reason is a raw timestamp** ("Claude paused until 2026-12-13T08:10:42.000Z"). The runner has written pause reasons this way since before slice e; the row should show a local clock time.
- **Two clock styles on one row.** The row's own time follows the device ("9:05 AM"); the restart sentence is written by the server as "09:07".
