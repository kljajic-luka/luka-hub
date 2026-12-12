# 0060. Reconnect personal Claude Code in place

Accepted by Luka on 2026-12-12. Extends ADRs 0006, 0048, 0051, 0052 and 0059. Applies to Luka's own Mac mini.

1. Use the official CLI's browser flow. If Anthropic shows a one-time code, Luka may paste it in Hub. Pass it in memory to that waiting child only. No credential files, OAuth implementation, subscription tokens, API keys or terminal automation in Hub.
2. Share connection state across threads and devices. Unsent drafts and attachment references stay on the original device. Leave accepted turns in the thread. Never replay a send on reconnect. Pause affected queued work for manual review.
3. In a Claude thread, show a dismissible Renew hint during the last three days before the CLI's estimated upper bound. Leave Send usable while verified. No notifications. Keep Usage separate from sign-in.

## Implementation and limits

The [official status command](https://code.claude.com/docs/en/cli-reference) is a local reading. An explicit provider rejection overrides it. Unknown readings fail closed without asserting expiry. Confirm the personal identity once and pin only its scope hash. An unexpected subscription or account is refused. The CLI can store the chosen account in the personal profile before the hub can check it. Choose the personal account in the browser.

One in-memory attempt expires after five minutes. The authenticated initiating page alone receives the validated [CLI link](https://code.claude.com/docs/en/authentication) and can submit a code or cancel. Other views observe status. If the initiator is lost, wait for timeout. Browser suppression uses macOS sandbox-exec for the login child. No device grant or cross-device redirect guarantee. Keep Codex and Antigravity separate.

Acceptance requires isolated status, ownership, cancellation, expiry, no-replay and browser checks. The first genuine approval remains a user action. Do not log out to rehearse it. Roll back by reverting the PR. The optional scope hash is inert without this feature.
