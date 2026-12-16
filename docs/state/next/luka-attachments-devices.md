Luka: decide whether to turn on `HUB_ATTACHMENTS_TEST_ONLY=on` for the live hub. Physical-device acceptance of Attachments v1 passed on 2026-12-16 (iPhone app, Safari, installed PWA, Mac rollback).

Turning it on is feature activation (ADR 0064 decisions 1 and 16): add the variable to the live hub's launch environment and restart it. Rolling back is the same switch off; stored drafts and files stay and come back when it is on again.
