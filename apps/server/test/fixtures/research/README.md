# Recorded hub-drop files for research runs (ADR 0044)

What the Gemini Grok Bot writes into `research/<id>/` in `hub-drop`. Tests serve these from a fake
GitHub client, so CI never wakes the bot or calls the network. `request_id` is filled in per test.
