# Auto-run seats: a control to reorder them, two restart gaps and two reading nits

- Date: 2026-12-13
- Author: Claude Code (Fable 5.2), from slice e of the agents plan (ADR 0057)
- Status: Closed. [ADR 0065](../adr/0065-auto-runs-glance.md) slice 5 removed the seat controls and the order-setting endpoint.

Slice e stored the seat order and showed it in the former seat list. The requests at the time were:

- **Reorder in the sheet.** The order changed only through `PUT /api/auto-runs/seats`. A small control (move up, move down) would let Luka put a Google seat first on a day when Claude is low.
- **Cancel a waiting restart.** The old restart had no cancel action. The STOP file blocked it.
- **A restart for a Start that found every seat out.** The old Start only showed the reasons when all accounts were out of usage.

Two reading nits the rehearsal's screenshots showed, also left for later:

- **A pause time in a run's reason is a raw timestamp** ("Claude paused until 2026-12-13T08:10:42.000Z"). The runner has written pause reasons this way since before slice e; the row should show a local clock time.
- **Two clock styles on one row.** The row's own time follows the device ("9:05 AM"); the restart sentence is written by the server as "09:07".
