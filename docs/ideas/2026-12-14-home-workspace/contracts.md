# From the mock to a real Home

Engineering proposal by Codex. Validate names and invariants against current main first. These are observable contracts, not mandates to add a service, global store, new endpoints or vendor APIs. Keep one owner per existing capability. The presentation can be rolled back without losing a draft, undoing a verdict or dispatching twice.

## 10a · One projection, many inputs

Begin at [App.tsx](../../../apps/web/src/App.tsx) where `CompanyHub` receives `statusQueues`, `resumableThreads`, auto-run state, health, proposals, worktree and review callbacks. Inventory the actual query owners. Several cards currently load their own state. Removing a mounted card can remove its subscription. Extract the minimum shared selector or loader before retiring any surface. Do not grow App.tsx into a second implementation.

**Trap.** `inboxThreads` already filters out running and waiting threads. [statusQueues](../../../apps/web/src/utils/needsYou.ts) skips archived and auto-run threads. [resumableThreads](../../../apps/web/src/utils/resumableThreads.ts) selects one reason per thread. Rendering any one list loses information. Join independent facts by identity before choosing the primary action. Keep auto-run supervision distinct and use the same authoritative wait ID for badges and deep links.

Suggested pure boundary, with opaque existing identifiers rather than new generated row IDs:

```ts
type Freshness = "loading" | "current" | "stale" | "offline" | "unavailable"
type Target = { workspaceId: string, threadId?: string, runId?: string, messageId?: string }
type Fact = {
  source: string, key: string, target?: Target, revision: string,
  kind: string, since: number, freshness: Freshness, actions: readonly string[]
}
// Derive {primary, otherUrgent, warning, groups, counts, selectedKey} from snapshots.
// Dispatch a typed command from the authoritative action owner, never by parsing copy.
```

1. Match by stable source identity. Merge repeated events, not different jobs or reviews with the same title. One navigable thread row can expose a wait, a dirty diff and review actions together. Retain each independent review, proposal and CI failure with its own target. Filters operate on facts, not the visible headline. Exclude archived content from ordinary recents. Preserve explicit operational alerts even if their target becomes unavailable.
2. Reject older updates by existing sequence or generation. Abort or ignore stale selection fetches. On reconnect fetch a current snapshot and reconcile buffered events, deleted targets and wait resolutions before claiming healthy. Distinguish disabled or unsupported from failed. Show concise “Reconnecting · Last checked …” or an actionable error while uncertainty matters. Never manufacture idle, success, elapsed steps or ETA.
3. Suggested deterministic conflict policy within the chosen urgent-first rule: immediate safety or account blocker, pending human decision oldest first, unresolved failure, active work, eligible brief, clean. Expose other urgent types and counts in the same slot with a route to Inbox. Preserve cost, quota and changed-code access. A warning survives running, waiting and failure. If the slot can't fit the choices safely, collapse to one labeled detail action. A brief yields to urgent work and editing.
4. In All, urgent first, review work next, then remaining work and reading. Stable tie breaks by source time then key. Keep the focused key and scroll position while rows arrive. After resolution move to the next surviving neighbor or filter header. Do not make hover change a keyboard-focused preview. New activity must not steal focus. Count unique unresolved items with one badge owner.
5. Use actual elapsed and usage sources. Either window reaching 80% warns. Preserve stale, unknown, exhausted, reset time, money, provider restrictions and recovery. A warning alone never blocks. A blocked agent retains its real recovery controls. No implicit failover.

## 10b · Draft identity, project and first send

- [App.tsx](../../../apps/web/src/App.tsx) uses `draftKey = activeThreadId ?? "__hub__"` while `attachmentStripKey` can include a workspace. Audit `activeThreadIdRef`, `activeWorkspaceIdRef`, `selectedAgentByThread`, `handleNewThread`, Tidy keys and native echoes together. Cover [composerDrafts](../../../apps/web/src/utils/composerDrafts.ts) and [attachmentDraftSync](../../../apps/web/src/utils/attachmentDraftSync.ts). Don't derive the destination from the last rendered thread or an arriving status.
- **Browse** opens project threads, never resumes or creates as a side effect. **New** opens or restores a scoped unsent Home draft, no empty persisted conversation just for visiting. **Move this draft here** explicitly changes the target. Keep text, selection, undo, pending files and explicit compatible engine choice. If the destination already has a draft or files are scoped, preserve both and offer a clear choice or block the move with a reason. Revalidate ownership and references. Never silently copy across repositories, drop files or send to a different model.
- Bind a draft to workspace, optional thread, draft identity and revision. Migrate recoverable legacy drafts lazily. An unbound legacy draft needs destination confirmation before sending. Keep the old readable form for rollback without creating two independent mutable copies. Treat a newer native or server edit as a conflict. Navigation while recording or streaming must cancel safely or finish to the original identity.
- At commit take one immutable snapshot of target, revision, text, explicit agent/model, files in order, frame and selected answers. Check current availability, account, policy and attachment restrictions before dispatch. Deduplicate double click, Enter and native events synchronously. Preserve `flushDraftForSend` changed/taken/failed cases and `settleTakenDraft`. Clear only the acknowledged revision. A typed follow-up survives the earlier ACK. Focus the new thread only if the user is still following this transition.
- Trace `createThread`, `/api/chat/stream`, `findEarlierSend`, `clientSendId` and `observedQuestionId` in [server.ts](../../../apps/server/src/server.ts). Existing deduplication can depend on thread identity and the attachments switch. Prove behavior with that switch both ways, before thread creation and after an ACK is lost. Reuse the original ID and reservation for the same intent. Reject different payloads for that ID. If the create boundary has no stable reservation, add the smallest durable atomic mapping or reconcile first and withhold blind retry. Never delete an unrelated empty thread.
- Lost connection means **unknown**, not failed. Rehydrate via existing thread, run and event sequence before showing Retry. An ambiguous action stays inspectable. Preserve recoverable input and mark pending state in the actual thread. No second optimistic bubble on replay.

## 10c · Direct answers and retries

The board changes a local array. Production needs a real, explicit capability. Inspect [needsYou.ts](../../../apps/server/src/needsYou.ts), `/api/needs-you/:threadId/answer`, `/api/messages/:id/answers`, chat dispatch and [questionDrafts](../../../apps/web/src/utils/questionDrafts.ts). A route that records answers may differ from one that resumes a run. Trace the exact owner end to end. In particular, a menu answer can start a plan. Never route arbitrary Home choices through it.

| Condition | Required result |
|---|---|
| One short current single-choice question, exactly two valid options, safe reversible semantics verified by host | Render question, both options and Context. Keep a stable ID, target and expected revision. No selection on load |
| Multiple waits, free text, plan approval, account switch, permission, spend, external side effect, destructive or unknown semantics | Show waiting count or summary and open context. Never infer safety from title, model text or option count |
| Tap while another project has a draft | Send only the chosen question and option IDs to their owner. Never include the Home draft, default answers, files or a typed reply from another device |
| Pending | Lock duplicates, keep original question visible and announce once. Compare current wait and option set atomically. Validate workspace, thread, run, message and choice on the host |
| Accepted | Reconcile badge, Inbox, sidebar, status, Live Activity and originating thread from one accepted event. Show Running only on a real run event |
| Change answer | Provide only while the owner can atomically replace or cancel the pending choice. After consumption open context for an explicit follow-up. No simulated unsend |
| Conflict, timeout or rejection | Fetch current state. A competing answer wins once. Keep unsent input, show what changed and return focus. For unknown outcome reconcile before reissuing |

Land a real positive case with a test owner that supports replacement plus a real supported integration, or report the missing production capability as a blocker. Do not expand model privileges to make a sample pass. No timers that answer a question by default.

Retry must be offered by an existing, replay-safe operation with verifiable progress. Bind it to the specific failed attempt, confirm it is still failed and eligible, consume once, and reconcile a new attempt ID. Show the diagnosis, affected unit and known side effects. If the state of a write is unknown, use Inspect failure. Do not retry entire runs, merges or paid actions because a string mentions a transient error. Retain [0065](../../adr/0065-auto-runs-glance.md) retry policy.

## 10d · Morning and review ownership

[watch/routes.ts](../../../apps/server/src/modules/watch/routes.ts) already reads briefs by date and accepts approved, edited and rejected verdicts. Keep [MorningBriefCard](../../../apps/web/src/components/MorningBriefCard.tsx) semantics, including edit validation, rejection reason and competing verdict handling. Readiness, presentation, dismissal, read and verdict are distinct states.

- Use the watch service's local morning schedule and brief date. No ad hoc 24-hour timer. If the service is deliberately disabled, omit its offer. Do not generate a second brief on mount. Prefer two real project/next-action lines. Use fewer if needed. Keep the full content and older dates in Inbox.
- Proposed cross-device interpretation of “once” is one visible offer per owner and local brief date. Claim atomically when the foreground surface is eligible and ready to present. Release an unshown claim after a bounded lease. Record presentation once. Never claim on prerender or while editing. If offline, defer the interruption. Keep the last readable version labeled. Test simultaneous wake, DST, midnight and a lost presentation ACK. No second interruption after Later, opening, refresh or regeneration that day.
- Later dismisses the offer only. An edit must be nonempty and rejection needs a reason. Recheck the current version on save. Handle late push or a 409 with the authoritative result and preserve local edits for review. No verdict on close. Digest, weekly tidy and updates are separate Inbox items.

## 10e onward · Composition and bridges

Keep the existing web/native interface version-compatible. Validate native capability before suppressing web controls. Exactly one layer owns each target and draft. Use revision-tagged events for edits, selection, voice, attachment, submit and cancellation. Ignore echoes and callbacks for superseded sessions. Verify old shell with new web and unsupported combinations. A missing handler leaves its fallback usable.

For Tidy use [TidyRow](../../../apps/web/src/components/composer/TidyRow.tsx), [TidyStreamField](../../../apps/web/src/components/composer/TidyStreamField.tsx), [promptTidy](../../../apps/web/src/utils/promptTidy.ts) and the existing `/api/prompt/tidy/stream`. Local dictation stops to editable Original. Keep and Cancel make no Tidy call. A deliberate Tidy up press uses the existing approved pipeline. Never add automatic transcript transfer, new retention or raw voice to QA. Preserve the prior draft on permission denial, interruption and transcription failure.

Flow moves through streaming, review and explicit send. Abort leaves Original. A newer edit wins, with separate recovery of the suggestion. Preserve exact literals, paths, negations, optional question chips, untapped open questions, clash chips, removable code frame, grounded references, on-demand Changes, Original/Tidied, Esc, Undo and requested Restructure at about 150 words. No automatic send. Exercise file-only and file-plus-voice variants. No new rewriter, prompt or provider.

For each persistent addition document its owner, migration, uniqueness, expiry and rollback. Prefer the current local store and additive schema. Test upgrade from existing data, restart mid-operation, older clients and disabled flag. Instrument local counts and timings only, excluding content, identifiers, paths and account details. No new polling loop, analytics vendor, notification service or dependency without a demonstrated gap.
