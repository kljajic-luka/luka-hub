Calm 12a stays OPEN. After this PR lands, web half merged, native half open. Next on a Mac, Fable 5.2 high, run only the native half of 12a in `docs/ideas/2026-12-14-home-workspace/kickoffs.md`. Keep the existing composer until 12b.

Set `window.__lukaCalmRoot = 1` at document start only with `__lukaNativeSheet = 1` and the `lukaApp` handler. Keep `__lukaNativeCalmUi`, `__lukaNativeComposer` and the existing deep links. Without the opt-in an older app stays on its current layout. The page owns the visible targets and the shared React content in `about:blank#luka-sheet`. Do not add duplicate controls or fetch Home data again.

- Accept `{cmd:"sheet",open:true,id,detent,retarget}`, `{cmd:"sheet",open:false}` and `{cmd:"sheetPainted",id,ms}`. Projects and Inbox use `"projects"` and `"inbox"` at `"large"`, Inspector uses `"inspector"` at `"medium"`. Return `window.__lukaSheet({type:"detent",id,detent})` or `window.__lukaSheet({type:"dismissed",id})` only for committed user changes. Never echo a programmatic close or cancellation.
- Accept `{cmd:"calmBack",enabled,revision}`. On a completed edge swipe call `window.__lukaCalmBack?.({revision})` once with the revision at gesture start. Cancel on disable, replacement or interruption. Reset on navigation. The page handles Back.

Verify all Swift, cold and warm launch, notification priority, 9:59 and 10:00, VoiceOver, interrupted swipes and safe-area changes. Recheck Board 2 Thread C, native keyboard, focus, detents, rollback and the older bridge. Stop before 12b.

Open from slice 07: measure idle power against Companion Off in the Mac app, on a quiet Mac. Soot at rest now draws about 1.2 times a second (slice 03: 0.2), and slice 03's minutes were too noisy to prove 10%.

Waiting on Luka (not before 2026-12-18): 20b, remove the Mac legacy layout, after Luka confirms three days of daily use of the Mac Calm default (ADR 0071). Kickoff: `docs/ideas/2026-12-14-home-workspace/kickoffs.md`, section "20b". Opus 5.5 high. The iPhone and narrow windows stay legacy until 12b and 13.
