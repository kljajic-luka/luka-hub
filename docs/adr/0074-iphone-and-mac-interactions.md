# 0074. Finding tools and keeping your place on iPhone and Mac

Accepted on 2026-12-16 by Luka in session 04 with Codex. Planning only. [Audit evidence](../ideas/2026-12-16-iphone-audit-findings.md) and [combined build order](../ideas/2026-12-16-iphone-and-mac-build-order.md).

Keep **all 22 motion decisions and Navigation A** in [0073](0073-iphone-motion.md). The later test setup change in #336 changes no product behaviour. This decision covers the remaining findings and the shared Mac interactions. The reference frames use sample content and illustrate placement. The tables govern behaviour. Device proof remains open.

## One action, two ways to find it

Give each action one name, one target and the same consequences everywhere. Show one clear primary action. Keep frequent actions beside the object they affect. Also index them in [More tools on iPhone and the Mac command palette](https://github.com/kljajic-luka/luka-hub/blob/d2de8b1cfc05b5df9ecaba96136614a9732da4bf/iphone-audit/decisions/find.png). Match familiar synonyms such as “quota” for Usage and “diff” for Changes. Lead with relevant actions and keep the rest in stable groups. Never reorder a target under a finger or keyboard selection. Preserve disabled reasons and all access and confirmation checks.

On iPhone keep Home, Thread and Projects with interactive slides. On Mac keep the existing sidebar, native menus, Inbox, ⌘K and keyboard focus rules of 0066 §§1, 7 and 8. Do not add a second permanent toolbar. Opening a file, diff or report from a reply targets its exact content in the [existing Inspector](https://github.com/kljajic-luka/luka-hub/blob/d2de8b1cfc05b5df9ecaba96136614a9732da4bf/iphone-audit/decisions/workspace.png). Expand on demand. Preserve narrow-window overlay behaviour. Escape backs out one level, restoring the originating message, focus and selection. Protect unsaved input. A closed Inspector remains closed until requested.

Give immediate press feedback. Keep valid content in place for the same scope and revision while refreshing. At 400 ms name the pending action in its existing space. On failure show a local reason and a safe retry. Never show another thread’s content, claim success early, silently repeat a mutation or enable an action against stale data. Preserve 0073's reply timings, user-controlled springs, keyboard and Reduce Motion rules. No animation should compete with reading.

## Home and discovery

| Finding | Decision |
| --- | --- |
| F14 | Keep failures until success or explicit dismissal, including across relaunch. A saved draft can coexist. Opening a thread or starting a retry does not resolve a failure. This enforces 0066 §2. |
| F15 | Keep project and engine visible while composing. Tap either to choose explicitly. Respect routing, draft ownership and account boundaries. Amend the phone placement in 0067 and 0048 §18. |
| F16 | Show up to two unique recent threads on iPhone. Skip work already displayed. Reuse the resume route from F66. Omit empty groups. |
| F17 | Make one waiting action tappable across its whole row. For multiple items add “View all” with the actual count. Keep urgent work first and the safe-answer limits of 0067 §3. |
| F18 | Updates live in Settings. A dot on the gear means an update is ready. Remove the idle header action and keep explicit update confirmation. |
| F19 | Replace the fixed phone hints in the 0067 package with “Ask anything” on Home and “Reply” in a thread. Keep the target separate from the hint. |
| F20 | Tapping an unavailable mic explains the actual reason and offers one useful next step. No automatic recording or permission request. |
| F21 | Photos, Camera and Files lead + when enabled. Writing tools follow. Move engine and model access to the destination control. Preserve newline and active run actions from 0048 §18. |
| F22 | At rest a tap gives a tiny Soot reaction only. Use a still pose for reduced motion. Respect Quiet, Off and the existing flourish limits. |
| F23 | Open the exact question, change or failure, with context in place. Skip relay pages. Preserve targeting for R01 and R11 including draft revisions. |
| F24 | Phone View all and Mac Inbox contain real work and fresh reports. Keep the underlying brief, digest and CI sources of 0066 §7 and 0067 §4. Empty utilities remain searchable. |
| F25 | Restore phone scroll without a persistent selection tint. Retain actual keyboard focus on Mac. |
| F26 | Expand the current project and fold others initially. Search across all authorized projects. Keep one creation entry and restore search and expansion on Back. |
| F27 | Start a project from one sentence. Keep Start above the keyboard and allow manual engine choice including Codex. Browsing creates nothing. |
| F28 | A user bubble contains only the user’s words. “View full prompt” discloses the composed user-facing request separately. Never disclose secrets or privileged instructions. |
| F29 | Search titles and message text locally across authorized threads. Open the matched passage. Start empty queries with recent work. Invalidate removed or inaccessible content, including snippets and counts. Do not send queries to a model. |

## Reading and composing

[Thread study](https://github.com/kljajic-luka/luka-hub/blob/d2de8b1cfc05b5df9ecaba96136614a9732da4bf/iphone-audit/decisions/thread.png)

| Finding | Decision |
| --- | --- |
| F30 | Title alone between Back and Inspector. Put the 0066 §9 usage warning by the engine at 80% and keep details available on demand. |
| F31 | Tint sent bubbles. Tap for Copy and Edit without a layout shift. Supersede the always-visible touch row in TX14 and TX15. Preserve text selection, 44 pt targets, VoiceOver actions and Mac hover and keyboard access. Keep assistant reply actions. |
| F32 | Soot shares the existing composer edge with destination and status. No reserved empty band. Preserve the last readable line and selection. |
| F33 | Dock Jump to latest at the bar edge after one viewport of separation, sooner if new output is unread. A tap explicitly resumes following. Never cover text. |
| F34 | A plan leads with goal, first step and Review plan. Expand the rest inline. Render Markdown and keep approval status consistent. Reviewing never starts work by itself. |
| F35 | Limit the title menu to thread actions led by Rename, Pin and Changes. Move other commands to their own surfaces and search. Keep Craft Lab hidden per 0048 §4. |
| F36 | Amend 0048 §19. Use one native sheet presenter on iPhone, with existing web content when appropriate. Only the top destination is interactive or accessible. Preserve portal state through dismissal and retain a compatible web fallback. |
| F37 | Replace the sent handoff panel with a single thread entry naming both engines and offering “View brief”. |
| F38 | Do not repeat visible state changes in a toast. Retain actionable errors, Undo and meaningful accessible confirmation. |
| F39 | Native search and rename first. Remove duplicate keyboard controls on other forms while keeping a reachable Done and focus navigation. |
| F40 | Quick Inspector starts at half height. Files and Changes open full height. Preserve the underlying thread. Resolve files only in the selected context, including from Home. |

## Trust and recovery

| Finding | Decision |
| --- | --- |
| F41 | One plain reason and the most useful verified action. Put alternatives under More. Never point to a missing Accounts panel. |
| F42 | Flag confirmed unavailability by the engine. Pause Send and Start building for Fix or Choose another. Preserve input. Unknown quota alone never blocks dispatch. No silent handoff or account change. |
| F43 | Use plain language on both devices. Keep precise tools, paths and sanitized diagnostics in Details. Preserve the information needed for informed approval. |
| F44 | Distinguish Mac connection from engine health. Name the affected engine, interrupt only for relevant problems and never claim all healthy on conflicting evidence. |
| F45 | Show allowance left and reset time by engine, including unknown or stale states. Provide an obvious close and full detail on demand. |
| F46 | Request notification permission only after “Notify me when done” on an active task. Respect denial. No prompt during failure or launch. This does not authorize a push service or change tool permissions. |
| F47 | First reproduce with a real persisted failure and relaunch in isolation. If confirmed, restore the same card with actions revalidated. If the fixture lacked the error, correct the fixture and retain regression proof. Never invent a cause. |

## Review and access

[Changes study](https://github.com/kljajic-luka/luka-hub/blob/d2de8b1cfc05b5df9ecaba96136614a9732da4bf/iphone-audit/decisions/changes.png)

| Finding | Decision |
| --- | --- |
| F48 | Changes owns review through commit, PR, merge and discard. Retire the second review path of 0048 §19 only after parity. Confirm each operation separately against its actual scope, checkout and revision. Preserve protections and rollback. |
| F49 | Explain when the historic diff is missing. Offer an explicit “Open current file” naming the checkout when available. Keep it separate from history under 0058. No silent substitution or protected-file bypass. |
| F50 | Amend 0058 §4 and CV14 on iPhone. Open at the first change full height with Previous, Next and exact return to the list. Keep inline Mac review. |
| F51 | Comment immediately focuses an editor at the selected line or block. Show the side and allow scope correction before submission. |
| F52 | Already settled by NavA. Settings is visible on Home. Retain access while unreachable and through native Mac commands. |
| F53 | Fix accessibility in every phase. Run a dedicated VoiceOver pass before release. Verify page names, accessible bounds, modal isolation, focus return, selected PDF pages and absence of stale announcements. |
| F54 | Keep attachments off pending F55 and a separate activation decision. Original physical acceptance is [recorded](../state/next/luka-attachments-devices.md). No activation in this plan. |
| F55 | Fix the observed truncated send before activation. Extend 0064 §9 to bind the confirmed words as well as files, order, choices and engine. Preserve newer input and dispatch once. Reproduce before attributing the cause. |

## Files, drafts and device changes

| Finding | Decision |
| --- | --- |
| F60 | Keep F57’s one row. Show count and a few thumbnails. Tap for the ordered list. Separate remove and reorder targets. Describe pending delivery in future tense. |
| F61 | On explicit Paste, turn pictures into tiles. Keep long text editable and offer “Attach as file”. Preserve the original on failure and existing limits, consent and link protections. |
| F62 | Explain incompatibility beside the engine and disabled Send. Offer one resolution without switching silently. |
| F63 | Refine 0064 §§5 and 9. Put estimates in preview and heavy-send confirmation. Surface cuts and name-only delivery before Send in plain words. Preserve all thresholds and the exact payload. |
| F67 | Use a separate editor with Cancel and “Send as new message”. The original draft, files and selection survive. No fork, history rewrite or rewind. Keep queued editing distinct. |
| F68 | Honour native text sizes throughout, including web content. Reflow rows instead of clipping or capping text. This enforces 0067 §1 and P15. |
| F69 | Keep phone navigation in landscape. Preserve the destination, draft and reading position across rotation and keyboard changes. |
| F71 | Move Delete into More. Confirm the filename and keep Close still. Offer Undo only if recovery is real. |

All [28 small findings](../ideas/2026-12-16-iphone-audit-findings.md#small-things) are accepted for verification within their owning slices. Check each against current evidence first. A fixture issue needs corrected proof. Avoid speculative product changes.
