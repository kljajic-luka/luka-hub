# Action parity

Start on clean Home. Count opening the destination or its actionable row, not entering data, permissions, picking among real files or confirming a consequential action. Each route below targets one or two actions. Prove it with a populated fixture, keyboard and touch. A hidden command, hover-only control or unlabeled glyph fails. A missing provider must show an honest unavailable state where relevant.

| ID | Existing capability | Mac pointer | iPhone | Keyboard or guard |
|---|---|---|---|---|
| R01 | Needs you, Running, failure | Status or Inbox → item | Same | ⌘1 then focused item. Context always available |
| R02 | Health and agent alerts | Inbox → Health | Same | Show degraded state above bar immediately |
| R03 | Morning plan, approve, edit, reject with reason | Review plan or Inbox → Morning brief | Same | Later leaves all verdicts untouched |
| R04 | Brain digest | Inbox → Brain digest | Same | Review each suggestion explicitly |
| R05 | Weekly tidy up | Inbox → Weekly tidy up | Same | Preserve archive and restore. Distinct from editing a prompt |
| R06 | Search or jump to | View → Search | Plus → Search | ⌘K preserves selection. No permanent search |
| R07 | Start a project | Plus → Start a project | Projects → Start a project | Intention required, name optional, allowed default agent |
| R08 | Project proposals | Project → Proposals | Projects → Proposals for that project | Project-scoped. Also review from Inbox |
| R09 | Hub update | Inbox → Hub update | Same | Show actual version and release notes. No background install on view |
| R10 | All, Follow up, Reviews, Auto-runs | Inbox → filter | Same | ⌘1, then named filters with selected state |
| R11 | Stopped, unsent draft, review update | Inbox → thread | Same | Resume the right revision and focus |
| R12 | Needs review | Inbox → review row | Same | Preserve review counts and file scope |
| R13 | Uncommitted | Inbox → diff row | Same | Preserve working tree, staged and other existing Changes scopes |
| R14 | Ready to merge | Inbox → PR review | Same | Revalidate head, checks, permissions and explicit confirmation |
| R15 | Auto-run attention | Inbox → job | Same | Supervisor owns pause, recovery, QA and retries |
| R16 | Pull requests and CI | Inbox → Pull requests and CI | Same | Link authoritative run, repo and head. Unknown never reads green |
| R17 | Open latest or any other thread | Sidebar row or project → thread | Projects → thread | Arrow navigation, Enter. No implicit latest on project selection |
| R18 | New thread in project | Project → New thread | Projects → New thread | ⌘N starts writing with visible destination |
| R19 | Edit file map | Project → File map | Projects → File map | Retain role validation, optional handoff, reset and failed-save recovery |
| R20 | Add discovered repository | Plus → Register repository | Projects → Register repository | Validate real path and duplicates. No hard-coded sample repository |
| R21 | Global Brain inspect, pull, push and existing sync | Plus → named action | Same | Show scope, conflicts and blocked files. Preserve confirmation before push |
| R22 | Usage and recovery | Warning or Inbox → Usage and limits | Same | 80% either window. Existing recovery and cost controls |
| R23 | Move current draft | Plus with project name → destination | Same | Preserve both drafts on conflict. Never confuse with R17 |
| R24 | Engine, model and effort | Engine · Model | Plus → Engine and model | Verify allowed engines, capability and explicit choice |
| R25 | Attachments | Plus → Attach | Same | Retain paste, drag where supported, strip, receipts and review |
| R26 | Dictation and Tidy up | Mic, or Plus → Tidy up | Same | Stop yields editable draft. Explicit Tidy up only. Audit ⇧⌘T before binding |
| R27 | Sidebar, thread actions, settings, theme and filter | Collapse, native menu or contextual control | Drawer, title or settings sheet | Maintain focus actions, keyboard equivalents and VoiceOver names |

## Interaction details

- Mac Inbox keeps a stable left queue (315 px at reference) beside an independently scrollable preview. Keep a persistent selection. Moving focus changes the preview without committing an action. Enter opens the item. Tab reaches preview controls. Escape closes the innermost overlay and returns focus to the stable invoker. Retain existing J/K and action keys in the right context. Never capture shortcuts in an editor, during IME composition or inside another modal. No key can confirm a destructive operation by accident.
- Phone opens a native sheet when available. Preserve the list, filter, selection and scroll through detail and back. Support cancellation of an interactive swipe. Restore the correct keyboard, selection and accessibility focus. Hide the background from assistive tech only while modal.
- All includes every source. Follow up includes human work, service health, reading and actionable outcomes. Reviews includes file changes, proposals and PR/CI review. Auto-runs uses supervisor attention, not ordinary thread classification. Retain existing filter semantics when an item belongs to more than one. Give empty filters a clear label and a route back to All.
- Inventory more than the prototype. Review every conditional prop in [CompanyHub](../../../apps/web/src/components/CompanyHub.tsx), including empty setup, missing account, no repository, blocked sync, read-only mode, new or discovered projects and system overrides. Wire the existing handler or add a tested adapter. Do not ship “Reviewed” stand-ins. Keep every displaced command available in the same PR that moves it.
