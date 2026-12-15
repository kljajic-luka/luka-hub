# 0067. Home uses Workspace B

- Accepted design, 2026-12-14. Luka chose the direction and refinements interactively. Codex recorded them. Implementation pending.
- Scope is the calm Home experience and its entry into a thread. Extends [0066](0066-calm-and-fun.md). The [package](../ideas/2026-12-14-home-workspace/README.md) contains the decisions, assets, engineering proposal and execution prompts.

## Decision

On New thread, show a centred, two-row composer. Always show where a draft will go. Selecting a project shows its threads. Moving a draft is a separate, explicit action. Keep the launch, deep-link and restore rules of 0066. Silence means the sources are current and nothing needs attention.

1. Use soft overhead iris, a long shadow, a 16 px rim radius and local Inter for this surface. Use 17 px draft text. Permit bundled licensed assets here while preserving the ban on remote fonts. Keep system fallbacks and native scaling. Dark defines the visual reference. Preserve light support.
2. Give Soot the Fuller silhouette on the original 32 grid at the left. Within this Home surface replace waiting amber with apricot for both copy and eyes, including its mini poses. Keep the semantic waiting token and truthful label. No global recolour or change to idle cadence, Quiet, Off or power rules.
3. Keep status in the bar-edge area. **One interaction exception to 0066** allows two direct choices and Context for one short, genuinely reversible question. Do not infer safety from short copy. Fall back to context when safe handling cannot be proved. Never inline approvals or irreversible work. Keep the current draft intact. The hub, not the app, decides what qualifies, and runs a Home answer as a reply-only turn: read-only whatever the thread's mode, so it can record the choice and reply but never edit, push or spend (Luka, 2026-12-15, slice 10c).
4. Name the project and step during work. Explain failures and offer a safe retry only when supported. Offer the brief once in the morning with two project lines. Once means one visible offer per local brief date across every surface: the surface that can draw it claims it, the hub records that it was shown, and Later or opening ends it for the day without a verdict (slice 10d). Keep the brief and digests in Inbox. Place urgent work first and reviews next. Mac shows a preview, iPhone uses a sheet.
5. Use Flow on an explicit Tidy up press, retaining [0061](0061-tidy-up-clean-words-code-frame.md). For a pointer or touch send from Home, move the composer into place in 260 ms, subject to immediate dispatch, interruption and the latency gate. This refines the 300 ms plan for that transition alone. Keyboard and reduced motion are instant.

## Trade-offs and boundaries

A second row costs height and a project chooser can cost a tap. Both reduce the risk of sending to the wrong place. A permanent overview would compete with writing. An empty canvas without reliable triage would hide work. Test the data and recovery paths before enabling the visual reduction. A denser A and the more prominent C remain comparison material only.

Keep the original rollout order, stop gates and rollback. The [session split](../ideas/2026-12-14-home-workspace/sessions/README.md) is an engineering recommendation. It grants no new sync, model, account, spend, repository or data authority. No feature ships with this decision.
