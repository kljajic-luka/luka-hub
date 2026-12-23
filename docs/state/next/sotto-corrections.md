Sotto corrections by voice (ADR 0087): the spoken gate reads 16 to 17 of 20 corrections and 1 of 20 plain lines changed, below the bar of 18 and none. Next: one round on plain lines, with a fresh blind spoken set. High effort; Luka picks the model.

Session title: Sotto 12 · Plain lines kept
Section: 8 · Sotto

Start from `npm run sotto:golden -- --takebacks` and `docs/adr/0087-sotto-the-model-decides-what-he-took-back.md`. The held-back half in `ops/sotto/spoken-held.json` is used now: have another agent write 80 new lines blind with `ops/sotto/spoken.mjs` before tuning anything. Ideas that were measured and where they stood are in the ADR's second table. Not tried: an offer on the cue panel when the two answers disagree, and the pause before the cue from the speech library's timings.
