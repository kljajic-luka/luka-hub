# Cloud agent browsers: can a Cursor automation keep a Google sign-in for Gemini across runs?

- Report date: 2026-12-11
- Checked against code: not yet
- Drafted by the hub from claims.json. Every row starts as open until Luka decides.

## Claims

| ID | Recommendation | Status | Evidence / why |
|---|---|---|---|
| C01 | Run Gemini Deep Research locally on the Mac mini (or current laptop hub) using three separate non-default Chrome `user_data_dir` profiles serialized via the Hono SQLite queue without a heavy agent framework. | parked | Reopen when: two bot runs fail on sign-in or browser errors in 30 days, or the Mac mini runs 24/7. Report C01: recommendation, high confidence, sources 22, 27, 28, 29. Not checked against the code yet. |
| C02 | Isolate the three automated Google AI accounts from any primary personal Google account (Gmail, Drive, Photos, Workspace). | open | Adopted 2026-12-11, not built. Report C02: recommendation, high confidence, sources 13, 14, 18, 19. Not checked against the code yet. |
| C03 | When cloud automations must run remotely, use a persistent external browser profile with a sticky residential proxy or persistent cloud desktop instead of Cursor's Playwright MCP or `storageState` replay. | rejected | Rejected 2026-12-11: Costs money every month against the $0 rule, and the bot's persistent computer already keeps the sign-in. Report C03: recommendation, high confidence, sources 1, 3, 23, 24, 27, 29, 36. Not checked against the code yet. |
| C04 | Demote Grok Bot to a human-supervised live-view fallback rather than the primary unattended Deep Research runner until its `playwright-proxy` stability improves. | parked | Reopen when: a bot run fails on a playwright-proxy or browser error. Report C04: recommendation, medium confidence, sources 7, 8, 9, 10, 11. Not checked against the code yet. |
| C05 | Trigger a pause-and-notify circuit breaker via existing phone alerts on login, 2FA, or CAPTCHA challenges, closing the profile cleanly instead of scripting logins. | parked | Reopen when: the first sign-in or CAPTCHA failure happens. Report C05: recommendation, high confidence, sources 9, 14, 27, 36. Not checked against the code yet. |
| C06 | Start every Deep Research task in a fresh Gemini chat and pace runs around the 5-hour refresh and weekly cap without aggressive auto-retries. | open | Report C06: recommendation, high confidence, sources 19, 30, 31, 32, 33, 34. Not checked against the code yet. |
| C07 | Keep non-Deep-Research unattended Google tasks on unmodified Antigravity CLI rather than automating the Gemini web UI. | open | Report C07: recommendation, medium confidence, sources 13, 14, 18, 19. Not checked against the code yet. |
| C08 | Cursor Cloud Agents and Automations boot from mandatory environment Builds on isolated AWS Ubuntu VMs, and `cursor-playwright` MCP lacks persistent `storageState` or `userDataDir` configuration. | open | Report C08: fact, high confidence, sources 1, 3, 6, 23. Not checked against the code yet. |
| C09 | Grok Bot provides one persistent cloud computer shared across all Bots on an account, retaining browser sessions even after a Bot is deleted. | open | Report C09: fact, high confidence, sources 8, 9, 10. Not checked against the code yet. |
| C10 | Grok Bot users reported `playwright-proxy MCP server exited` outages, browser-task refusals, and computer-use stalls in November 2026. | open | Report C10: fact, medium confidence, sources 11. Not checked against the code yet. |
| C11 | Google blocks scripted Playwright logins due to headless checks, `Runtime.enable` leaks, datacenter IP reputation, and IP/device drift, while Chrome DBSC protects Google authentication cookies. | open | Report C11: fact, high confidence, sources 17, 22, 24, 27, 36. Not checked against the code yet. |
| C12 | Google's Terms of Service and Generative AI Prohibited Use Policy bar bypassing protective measures and automated data mining or scraping, and Reddit users report warnings and whole-account bans. | open | Report C12: fact, medium confidence, sources 13, 14, 18, 19. Not checked against the code yet. |
| C13 | Since May 17, 2026, personal Gemini AI plans use a compute-based 5-hour and weekly meter rather than fixed Deep Research report counts, falling back to Flash-Lite when exhausted. | open | Report C13: fact, high confidence, sources 30, 31, 33, 34. Not checked against the code yet. |
| C14 | Google does not publish its exact anti-bot thresholds, DBSC enforcement scope on `gemini.google.com`, or Deep Research compute formula, leaving low-volume ban probability unquantified. | open | Report C14: risk, high confidence, sources 13, 17, 33, 34. Not checked against the code yet. |
| C15 | Any code or agent sharing a Chrome `user_data_dir` or CDP endpoint can access all authenticated cookies inside that profile. | open | Report C15: risk, high confidence, sources 10, 27. Not checked against the code yet. |

## Facts that expire

| Fact | As of | Recheck by |
|---|---|---|
