# 0009. One Brain, Rhythm First: Decisions with Supersede, Distill/Approve, and Outputs

- Date: 2026-12-06
- Status: Accepted — amends ADR 0007 (desktop launch on MacBook)
- Deciders: Luka, Claude Code (brainstorm), Antigravity (implementation choices)

## Context

Luka consolidated the hub's next phase around one unified personal + project brain (`docs/ideas/2026-12-06-one-brain-rhythm.md`) with **Rhythm** (`/Users/luka/Desktop/MaliRitam`) as the first real project workspace.

## Decisions

1. **Desktop App (Amends ADR 0007)**: On the MacBook, use Safari **File → Add to Dock…** on `http://127.0.0.1:3001`, started and stopped by hand (no `launchd` service on the MacBook for now).
2. **Rhythm Workspace**: Register `/Users/luka/Desktop/MaliRitam` via `HUB_WORKSPACE_ROOTS` as workspace `Rhythm` (`rhythm`), layering its project brain over Global Brain (`~/luka-brain`) with isolated git worktrees for edits.
3. **Decision Records with Supersede History**: Store decisions and lessons as one Markdown file per record with YAML frontmatter in `decisions/` and `lessons/` (`~/luka-brain/` for Global, `docs/` for projects). Each decision tracks `id`, `topic`, `topicSlug`, `date`, `status` (`current` | `superseded`), `supersedes`, `supersededBy`, and `changeSummary`. Recording a decision on an existing topic marks the prior `current` record `superseded` and links both ways. Context bundles inject **only `current` decisions** (plus lessons).
4. **Distill & Approve + After-Turn Lesson Proposals**:
   - A thread **Distill** action asks an available agent to draft `decision` (with `supersedes` links), `idea`, and `lesson` candidates into a SQLite review queue (`review_items`).
   - During regular turns, agents may append an optional trailing ```` ```hub-lessons ... ``` ```` JSON block. The server parses and strips it from the visible reply and queues those lessons for review (zero extra CLI/quota calls).
   - Luka approves, edits, or drops every queued item before it writes to the brain.
5. **Agent Outputs & Rhythm Verification**: Each run gets `.hub/runs/<runId>/outputs/` (communicated in the turn prompt, including `xcrun simctl` screenshot hints for iOS projects like Rhythm). Post-run indexing records images, HTML mockups, reports, and files into `run_outputs`, surfaces Output cards inline in the thread and in an Inspector **Outputs** panel, and serves HTML/SVG with `Content-Security-Policy: sandbox allow-scripts` (no `allow-same-origin`).
