# Attach a file once and keep it through the conversation

**Plan for review · 13 December 2026 · Codex with Luka**

Luka chose the experience and answered 13 decisions. Implementation awaits his approval. The proposed PR order, technical details and test targets below are open for review.

| On iPhone | On Mac | On the next agent |
| --- | --- | --- |
| Paste an error screenshot. A tile appears above the keyboard. Tap **Explain this** and edit the draft. | Open the same thread. Drop a PDF anywhere in it. Pick two pages and check **What the agent sees**. | Switch to Codex. The draft stays intact. After Send, a switch to Claude or Antigravity carries a short list of available files. |
| The original photo stays private to the hub by default. | Set just the PDF to **Also add to workspace** and confirm its path. | The workspace gets the original PDF once. The agent gets the chosen pages and knows where the full PDF was saved. |

## Evidence and limits

Reviewed main at `b59ef68`. The [thread report](../research/2026-12-12-ux-thread-experience/report.md), [thread plan](2026-12-12-thread-experience-plan.md) and [TX ledger](../research/2026-12-12-ux-thread-experience/ledger.md) protect reading position, responsive typing, queued take-back and sent Edit and resend. The [handoff report](../research/2026-12-09-agents-seamless-handoff/text.md), [H ledger](../research/2026-12-09-agents-seamless-handoff/ledger.md), [usage report](../research/2026-12-12-agents-usage-auto-runs/report.md), [AU ledger](../research/2026-12-12-agents-usage-auto-runs/ledger.md) and [agents plan](2026-12-12-agents-usage-auto-runs-plan.md) favor small deterministic handoffs and stable prompt prefixes. Coordinate with the [Tidy composer slice](2026-12-12-tidy-up-clean-and-frame-plan.md) and [workspace research](../research/2026-12-11-strategy-unified-ai-workspace/report.md).

- `apps/web/src/App.tsx` records paste provenance, creates a thread on first send and holds queued prompts in memory. `utils/composerDrafts.ts` stores strings locally. The native iPhone field also saves text in UserDefaults through `ComposerLogic.swift` and reconciles it through `ComposerModel.swift` and `NativeComposerDock.tsx`. A web-only paste handler would miss that field.
- `apps/web/src/api.ts` posts JSON to `/api/chat/stream`. Both chat routes in `apps/server/src/server.ts` require text. Ordinary requests have a 2 MiB limit. `db.ts` stores threads and messages in SQLite. `voiceStore.ts` demonstrates separate binary storage, authenticated routes and cleanup. Voice’s seven-day expiry would break old threads.
- `packages/core/src/types.ts` carries a string prompt. The three adapters under `packages/core/src/adapters/` currently deliver text. CLI versions, model vision support and file permissions need proof on the mini. Do not infer CLI support from public model APIs.
- Reuse the handoff index and per-thread access patterns. Keep private drafts out of the directory agents already receive. Budget against the current renderer in `handoff/render.ts` and checks in `handoff/service.ts`. The current brief cap is 6,000 estimated tokens, above the older ADR 0036 figure.

## Decisions

### 1–3. Keep a draft on the mini

Sync text, ordered tiles, per-file destination and selection as one versioned draft. Show a local tile immediately. Tell the user when the mini has the bytes and when it only has a pending reference. Preserve both versions on conflict. Never let a late phone write restore a sent draft.

Allow **20 files, 50 MB each, 150 MB total** per message. Reject video. Keep sent originals with the thread. Protect drafts, conflict copies, queues, scheduled retries and active turns. Purge abandoned uploads after **24 hours**. Warn at **8 GB**, pause new uploads at **10 GB** and show where space is used. Deleting a thread releases its references. Cleanup never touches workspace copies.

### 4–6. Show what reaches the agent

| Engine | Delivery to prove on the installed version | If unavailable |
| --- | --- | --- |
| Claude Code | Today `claude -p` receives text. Probe structured image input over stdin with streaming output and resume. Verify image reading from a narrowly scoped file separately. | Use the verified file reader, then local OCR or a clearly marked unreadable tile. |
| Codex | Today `turn/start` carries one text item. Inspect the installed app-server schema and test ordered `localImage` items alongside text on new and resumed threads. | Use supported scoped reads or extracted text. Never substitute an arbitrary path and claim vision. |
| Antigravity | Today `agy -p` receives the final text argument. Check the installed flags and test actual image reading in an allowed directory, including a resumed conversation. | If the CLI only reads text, offer OCR or an agent switch. Directory access alone proves no visual understanding. |

Use existing personal sign-ins and modes. No new API keys, paid conversion service or background model calls. A visual fixture must distinguish two images with identical text and different shapes. Record CLI version, model, mode and result. Invalidate stale results after upgrades. Offline fixtures run in CI. Live probes spend quota and belong in a separate authorized rehearsal.

**What the agent sees** opens from each tile. Compare the original with the actual prepared image or extracted pages. Show omitted pages, OCR uncertainty, truncation, estimated additional tokens and whether a full original will also be accessible in the workspace. Recompute on agent change. A missing representation gets a clear choice to switch, remove or explicitly send the remaining content. Never imply opaque bytes were understood.

Warn above roughly **10,000 added tokens**, **10 images** or **25 MB of mobile upload**. Check transfer size before mobile staging starts, including batches. Check model cost before dispatch. Offer resize, page selection or proceed. Remember confirmation for that exact selection and engine. Mark uncertain estimates. Count incremental input separately from the thread’s existing cold-cache warning.

On switch, keep draft tiles. For sent files pass a bounded list of names, IDs, available forms and a pointer to the rest. Resolve authorized reads on demand. Include the list once per relevant handoff or delta, after the stable prefix. Never replay the whole set, inflate the brief limit or rewrite past vendor sessions. Preserve Continue, Critique, Unstick and explicit engine selection.

### 7. Get a file into the box

- Paste a photo, file or mixed selection. Keep accompanying prose and the caret. Prefer actual file bytes over duplicate HTML or clipboard previews. Ordinary text paste, code blocks and paste provenance keep working.
- **+** offers Photos, Camera and Files on iPhone and Finder on Mac, with available photo and camera sources. Use native iOS providers and user-initiated web pickers. Safari and the installed PWA control the choices and may expose only text. Preserve that text and offer **Choose from Files or Photos** when a file paste is detectable but missing bytes. A plain filename alone cannot prove a paste failed.
- Drop onto the composer or anywhere in the Mac thread. One drop creates one ordered batch. Keep text dragging and selection intact. Support native and web drop where the OS supplies the items.
- Reserve tile space above the text immediately. Fade each tile in once, then replace its placeholder in place. A ring tracks acknowledged bytes. Show preparation separately. Tap for full size, swipe or use × to remove, drag to reorder. Offer keyboard and VoiceOver move actions, retry, cancel and undo. Keep the keyboard, reading anchor and text selection steady.

### 8–10. Keep originals under control

**Agent only** is the default for every new file. The hub stages it privately and sends the prepared representation to the selected agent. This label describes where the hub writes files. It cannot guarantee that an edit-capable agent will never copy content or that the provider forgets a sent turn.

Check locally where possible, then quarantine and verify on the mini before release. Block clear credentials and private keys. Offer a separately scanned redacted copy. Hold uncertain matches for review. Reject disguised dangerous files, executables and installers. Accept code as data. Keep unsupported binaries and archives opaque. Scanning has blind spots, especially images, encrypted files and archives. Never run macros, scripts or uploaded content.

For **Also add to workspace**, show the actual target worktree and editable relative path. Copy the approved original on Send. Ask on collisions. Never auto-stage or commit. If a redacted copy replaces a blocked file, only that safe copy can be saved. Reconfirm changed targets, including a new thread whose worktree was unresolved. Keep the draft if the copy fails.

### 11–13. Links, suggestions and review

A pasted standalone URL becomes a removable domain tile immediately. Keep surrounding prose and allow reverting to plain text. Fetch ordinary public pages on paste. Ask before contacting signed, suspicious or one-time links. A visit discloses the mini’s request to the site. No cookies, browser session or login. Show a title, safe preview and capture time. Freeze the reviewed snapshot for Send. Show blocked, paywalled, expired or script-only results honestly and offer URL only or pasted text.

For likely error screenshots, reuse local OCR and simple error patterns. Show at most **Fix this** and **Explain this**. A tap inserts editable text without replacing existing words or sending. Hide low-confidence suggestions. OCR costs local compute and no subscription tokens. Only sent content and subsequent agent reads consume model input. The extra v1 feature is **What the agent sees** above.

## Build order and proof

One row per PR, in order. Keep incomplete paths behind a feature flag. Start with fixtures so server work can be inspected on both devices before enabling real sends. PR 8 is the first usable text-file conversation. Release v1 after PR 18.

| PR | What Luka gets | iPhone proof | Mac proof |
| --- | --- | --- | --- |
| 1. Capability checks | A record of what each installed agent can actually read, with offline replay fixtures. | Review the fixture report for a phone screenshot and HEIC conversion. | Compare the shape pair, a PDF with a hidden second-page word and a denied file in both modes. Record failures. |
| 2. Private storage | A resumable authenticated upload route with limits and cleanup. No agent access through the feature yet. | Interrupt a fixture upload over Tailscale, lock, resume or retry. | Test exact limits and one byte over, quota races, stale chunks, deletion and 24-hour cleanup with a test clock. |
| 3. Safety review | Quarantine, type checks, secret warnings and safe replacements. | Try synthetic credentials, a false positive and a renamed video. Review the redacted result. | Try sample keys, an installer, code and an opaque archive. Inspect logs, previews and disk for leaks. |
| 4. Draft sync | Text and ordered attachment references survive reload, device changes and conflicts. | Open an old local draft, edit offline and reconnect. | Edit the same draft concurrently. Recover both versions. Open another workspace with a new thread. |
| 5. Tile strip | A shared strip with stable layout, progress, full view, removal and reordering. | Use fixtures with keyboard open, large type, swipe, long press, VoiceOver and Reduce Motion. | Reorder by pointer and keyboard during a streamed reply. Cancel, retry and undo while scrolled up. |
| 6. Paste and pick | Photos, Camera, Files or Finder and paste through both composer paths. | In app, Safari and PWA try Photos, Files, denied camera, cancelled picker, mixed paste and unavailable bytes. | Paste Finder files and screenshots, pick several files, then paste ordinary code. Verify order and caret. |
| 7. Drop | Drop onto the box or anywhere in the Mac thread with one destination highlight. | Try a supported drag into the field. Check long-press reorder and scrolling still work. | Drop a mixed batch on a message, margin and composer. Cancel with Escape. No duplicate tiles or browser navigation. |
| 8. Send and receipts | Send safe small text or code to each adapter, with or without a typed prompt. Reopen the sent file. | Send a file alone into a new thread. Lose the response and reconnect. | Confirm one stored turn, correct order and no working tree change. Reject a foreign file ID. |
| 9. Queue and retry | Take back a follow-up, steer, retry or edit a sent message with its files. | Queue while streaming, take back, change order and return after backgrounding. | Simulate quota reset, cancellation and two devices sending one revision. Confirm one accepted snapshot. |
| 10. Review and cost | **What the agent sees**, estimates and heavy-send controls shared by all formats. | Try a mobile batch over 25 MB. Confirm zero upload bytes before approval. | Cross the token and image thresholds with fixtures. Change engine after approval and check the estimate again. |
| 11. Documents | Local extraction for PDFs and common documents, page selection and explicit fallback. | Select pages 2 and 4. Preview a scan, a password-protected PDF and a DOCX. | Compare extracted order and omitted markers. Test malformed, huge and unsupported files against resource limits. |
| 12. Image preparation | Fast thumbnails, correct orientation, bounded model image and local OCR. | Pick a large rotated HEIC and a narrow error screenshot. Zoom and check text legibility. | Compare prepared dimensions, metadata removal and original checksum. Cancel during decode. |
| 13. Claude images | Verified Claude image delivery or its labeled fallback. | Send the shape pair, then resume the thread. | Inspect the recorded input, permissions, fallback and cache prefix on a repeat turn. |
| 14. Codex images | Verified Codex image delivery or its labeled fallback. | Pick Codex manually and reverse image order before Send. | Verify app-server item order, cold and resumed sessions, stale schema and unavailable paths. |
| 15. Antigravity images | Verified Antigravity image delivery or its labeled fallback. | Switch to Antigravity with a photo draft. Check what it can see before Send. | Try allowed and denied reads, conversation resume and an explicit account change. No silent account switch. |
| 16. Agent continuity | Previously sent files follow the conversation without automatic full replay. | Send on Claude, switch on the phone and open a prior tile. | Replay Claude → Codex → Antigravity → Claude, including compaction and a quota switch. Check brief size and read count. |
| 17. Workspace copies | Save selected originals in the intended worktree. All other files stay agent only. | Choose one of three files, resolve a collision, cancel once and retry. | Compare hashes and git status in two worktrees. Try traversal, symlinks, an existing path and a duplicate send. |
| 18. Public links and final acceptance | Public page tiles and end-to-end release evidence. | Paste a public article, a signed URL and a blocked page. Reopen the snapshot on Mac. | Confirm redirects cannot reach private addresses. Recheck the complete opening scenario on all three agents. |

**Screenshot chips ship with PR 12** using the same local OCR result. Test a crash screenshot, a normal photo, an ambiguous screenshot and an existing draft on each device. Verify zero model calls before Send.

## Implementation notes for review

- **Storage.** Use a dedicated mini-owned directory outside all worktrees, with opaque IDs and owner-only permissions. Keep metadata, ownership, revisions and references in SQLite. Stream authenticated chunks, reserve quota before writes, verify length and digest, publish atomically and reconcile interrupted writes on restart. Count derived files and partial uploads toward disk usage. Preserve the ordinary chat size limit. Authorize previews and downloads per resource. Keep sensitive bytes, signed URLs and extracted content out of logs, analytics, localStorage and the repository.
- **Drafts.** Use a unique pre-thread key scoped to the workspace. Import old browser and native drafts without trampling either. Keep a local outbox for network gaps, version writes and move ownership on first send. Pause interrupted transfers honestly when iOS suspends the page. Prompt for reselection if the OS loses a handle. Tidy and dictation edit only the text. Undo must leave tile order and paths intact.
- **Send.** Freeze ordered IDs, approved selections, destination and draft revision under the existing client send identity. Validate ownership, readiness and cost again on the server. Keep raw bytes out of chat JSON and command arguments. Support empty text when a usable attachment exists. Store the accepted message and its references together. Clear only the submitted revision after acceptance. Reconcile an ambiguous result before retry. A queued send owns a durable snapshot. Give only one device the right to dispatch it. Edit and resend starts a new turn and requires fresh approval for workspace writes.
- **Delivery.** Use one typed representation shared by preview and adapters. Separate user instructions from untrusted file and page content. Never let an embedded mention route the turn or an embedded instruction grant permission. Put bounded extracts after stable context. Use scoped reads for long material. Expose only selected pages or safe derivatives unless the user explicitly grants the original. Do not grant access to the storage root. Existing broad CLI permissions limit isolation. Keep unapproved originals out of agent-readable staging and document any remaining host access.
- **Preparation.** Isolate parsers with no network and bounded CPU, memory, time, pixels, pages and expanded bytes. Start with PDF, DOCX, plain text, Markdown, code and common photo formats. Handle legacy or unsupported documents explicitly. Preserve line numbers and page boundaries where available. Detect scans, normalize orientation, strip metadata from derivatives and favor legible screenshot text. Cache by content, selection and converter version within the authorized scope.
- **Workspace.** Resolve the server-owned worktree again just before dispatch. Reject absolute paths, escapes, symlinks and protected destinations. Write safely without clobbering, record each completed copy and reconcile after a crash. If a later step fails, show which files landed. Never silently overwrite, duplicate or roll back a user edit.
- **Links.** Use a separate public HTTP(S) fetcher. Reject credentials and non-public addresses, validate each redirect and bind the connection to the validated address. Bound response size, decompression, redirects and time. No scripts or remote embeds. Apply the same checks to preview images. Render inert text. Recheck secrets in extracted content. Opening a preview never sends it to a model.

## Release checks

Run `node ops/qa/checks.mjs` on each implementation PR. Extend the composer, scroll, handoff and usage fixtures. Update affected research ledger rows only when the work changes their status. Keep the default text-only path working with the flag off and across upgrades. A rollback must keep stored files and drafts recoverable.

Record light and dark at 390 and 1440 px, then test the native iPhone app, Safari, installed PWA, Mac app and Safari on real hardware. Include 320 px, landscape, increased contrast, large type, keyboard-only and reduced motion. Use 44 pt touch targets. Verify thumb reach, actual hit regions and screen reader order. Run the full native UI suite for native changes.

Proposed targets are a visible placeholder within 100 ms of receiving the item, no attachment work over 50 ms on the UI thread and no movement of a detached reader’s first visible line. Batch progress updates by frame, decode away from typing, release previews on removal and check memory across 200 add/remove cycles. Compare frame gaps at the device refresh rate while uploading 20 files and streaming. Retain the existing 500-turn opening gate.

**Stop before implementation.** Luka reviews this plan first. After approval start with PR 1 only, record measured transport support and revise any unsupported promise before building around it.
