Audit: the four slices are built (ADR 0069). The affected-check selector stays in observation until 10 full runs in `luka-qa/affected.jsonl` (shared Git folder) had a narrower selection and no real miss.

Count them with `grep -c '"full":null' "$(git rev-parse --git-common-dir)/luka-qa/affected.jsonl"`. On 2026-12-14 there were none. Explain every `missed` entry before relying on the selector.
