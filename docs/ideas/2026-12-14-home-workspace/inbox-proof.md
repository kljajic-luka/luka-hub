# Mac Inbox route record

Calm 10f, base `1f9a975`, opt-in `calmUi`. The [route contract](routes.md) defines the action count. The [queue](../../../apps/web/src/components/MacInbox.tsx) and [project views](../../../apps/web/src/components/MacProjects.tsx) share the [app callbacks](../../../apps/web/src/App.tsx) with CompanyHub. The phone and flag-off paths retain CompanyHub. This records the source and destination audit. It does not imply physical touch or spoken VoiceOver coverage.

| Route | Visible path from New | Data and effect | Check |
|---|---|---|---|
| R01 | Story or Inbox → thread | Activity, questions, failures and runs via homeSources. onResumeThread or onOpenThread opens context. | P04, calm-inbox, home-composer |
| R02 | Inbox → Health | Telemetry alerts and source freshness. Open Health inspector routes to openInspector. | homeState, calm-inbox |
| R03 | Review plan or Inbox → Morning brief | useMorningOffer dates, MorningBriefCard, versioned Home verdict. Later is independent. | P07, morningOffer, watchOffer, home-composer |
| R04 | Inbox → Brain digest | Explicit open requests BrainDigestCard. Its owner handles Accept, Edit, Drop and Undo. | brainDigest, calm-inbox |
| R05 | Inbox → Weekly tidy up | TidyWeekLine reads the local log. handleArchiveThread patches archive and restore on the chosen ID. | calm-inbox, calmSidebar |
| R06 | View → Search or jump to, or Plus → Search | Command palette, same ⌘K command. | calm-rollback, appCommands |
| R07 | Plus → Start a project | StartProjectCard, accounts and telemetry, handleStartProject. Requires intention. Empty setup uses the same form. | dayOne, calm-inbox |
| R08 | Project actions → Proposals | Company API maps the configured clone to the registered workspace. ProjectCard owns decisions. openReviewForScope loads pending lessons. | companyRuns, homeState |
| R09 | Inbox → Hub update | HubUpdateCard reads the running version and changes. Install remains explicit. | hubUpdate, calm-inbox |
| R10 | Inbox → named filter | inboxEntries uses HomeProjection keys. Shared rows keep all reasons. Arrow keys and J/K select. Enter opens. 1 resumes and 2 reviews. | P13, calm-inbox, calm-home |
| R11 | Inbox → thread | Status store, unseen updates and composer drafts. Resume draft preserves its position. | homeState, draft-routing |
| R12 | Inbox → Needs review | Pending review IDs grouped by thread and counted. onReviewProposals loads the exact workspace and thread. | homeState, brainReview |
| R13 | Inbox → Uncommitted | Worktree summary and onReviewWorktree. Select the owning thread before mounting DiffDrawer. The Changes inspector retains the other scopes. | calm-home, changesReview |
| R14 | Inbox → Ready to merge | Live branch PR via DiffDrawer. Confirm the head and base. mergeBranchPr rechecks the account, branch and checks and pins the GitHub command to the head. | P20, gitPr with fake runner |
| R15 | Inbox → auto-run | Supervisor glance supplies job and run IDs. onOpenAutoRuns opens its existing recovery and QA controls. | autoRun, homeState |
| R16 | Inbox → Pull requests and CI | Watch status observations with timestamps, hashes and GitHub links. Refresh rereads history. No merge from observations. | P20, homeState, watchBrief |
| R17 | Sidebar thread or Project actions → Browse threads | Registered workspace ID and unarchived threads. Only a chosen thread invokes handleSelectThread. | P08, draft-routing, calm-inbox |
| R18 | Project actions → New thread or ⌘N | handleNewThread and openNewDraft use explicit workspace IDs. First send creates the thread. | P01, draft-routing |
| R19 | Project actions → File map | RoleMapForm and handleSaveWorkspaceRoles. Optional handoff, server validation, reset and retained form on failure. | workspaceMap, calm-inbox |
| R20 | Plus → Register repository | Discovery omits registered paths. handleRegisterRepo calls the real-path registry. Repeated registration returns the existing record. | P20, workspaces, calm-inbox |
| R21 | Plus → named Global Brain action | Status, blocked files, onOpenBrainTab and handleSyncBrain. Only Confirm push supplies confirmPush. Pull and Sync keep it false. | calm-inbox, server sync tests |
| R22 | Story warning or Inbox → Usage and limits | Account snapshots, usageOpenSignal, UsageHeaderPill and capacity controls. Unavailable providers stay explicit. | P14, usageWarning, calm-title-bar |
| R23 | Plus → Move this draft here | moveDraftHere keeps draft identity, checks occupancy and file scope. | P08, draft-routing |
| R24 | Engine and model | AgentStatusBar and account selection retain the explicit model, engine and effort controls. | calm-message-bar |
| R25 | Plus → Attach | AttachmentPlusMenu uses the original file picker, strip and send review. | attachmentDraftSync, composer |
| R26 | Mic or Plus → Tidy up | Existing voice controls and handleStartTidy. No new shortcut. | P10, home-composer, tidy-stream |
| R27 | Sidebar, project and thread actions, Plus, View and Settings | CalmSidebar, ThreadTitleMenu and appCommands retain collapse, pin, filter, appearance and settings. Inspector remains in Plus and View on New. | P14, calmSidebar, calm-title-bar, calm-rollback |

## Reproduction

Use a disposable hub. Run `node ops/qa/shots.mjs --route / --widths 1200,1440,390 --themes dark,light --script ops/qa/scripts/calm-inbox.mjs`. The deleted-target case deliberately requests `missing-qa` and checks the loaded thread list and expects visible recovery. The script asserts against the rendered alert and thread count. Run the separate draft-routing and home-composer recipes in those scripts for lost answers, draft conflicts, fake CLI turns and the watch loop.

The craft gate checks the shared dirty thread under All and Reviews, both themes, accessibility, focus return and the five composer controls. The native probe counts the two WKWebViews and AppKit separately. See the PR for measured totals, gallery, recording and open device checks.

## Rollback

Turn Calm UI off in Settings or the palette. Reopen to check the legacy hub, drafts and original routes. Selection and scroll live only in this window. There is no persistent migration or new scheduler. Older clients omit the optional reviewed PR snapshot. An older server with no head or brief revision cannot accept a guarded Mac confirmation through this UI.
