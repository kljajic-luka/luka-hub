# 0063. Recover idle quota windows after a missed check

Accepted by Luka on 2026-12-13. Extends ADR 0059.

Keep automatic accounts enabled. Show the personal billing confirmation inline for eligible read-only accounts. One click enables them. Never infer consent from a read-only setting.

Check the earlier five-hour or weekly boundary one minute after reset. Combine coincident checks. Only an idle, verified account may receive “Reply only OK”. A fixed future session deadline takes priority.

Persist a two-minute lease before reading. Retry transient preflight failures after 1, 3, 10 and 30 minutes, then hourly while unresolved. A provider deadline takes priority over later retries. Record possible dispatch before calling the transport. After that point, recover the deadline through reads alone, even across restarts. This favors avoiding duplicates if the server crashes immediately before sending. Legacy claims without a session deadline also recover through reads only.

Usage shows the next check or retry, last result and countdown. Pulse once on confirmation and respect reduced motion. The server still needs to run or wake to execute checks.

## Recovery evidence (2026-12-13)

On Claude Code 2.1.340 the broad traffic switch blocked a fresh usage read even though warm readings worked. Only the read-only usage process uses [individual opt-outs](https://code.claude.com/docs/en/data-usage) for telemetry, error reporting, feedback and updates. Keep feature flags, automatic marketplace setup, memory and instructions off. This allows the usage request and can allow other CLI startup checks. All Claude turns keep ADR 0052's broad switch.

On the Claude usage error panel, try its own retry key once within the same time limit. Reject incomplete or failed redraws. Keep the bounded second CLI read. A fixed future reset reported during the Claude turn can confirm the window without another screen read. A reply by itself cannot.

Usage shows recent checks from a short local SQLite history per account and pool. Store the existing hashed scope, boundary, timestamp and fixed outcomes. Keep terminal contents, provider exceptions and account details out of it. When another turn supplies the deadline during recovery, show the active window and keep the earlier failure in history.
