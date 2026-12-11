---
id: 2026-12-10-hub-and-agent-pr-open-and-merge-permissions
topic: Hub and agent PR open and merge permissions
topic_slug: hub-and-agent-pr-open-and-merge-permissions
date: 2026-12-10
status: current
supersedes: null
superseded_by: null
change_summary: null
source: antigravity
---

# Decision: Hub and agent PR open and merge permissions

## Decision
Allow the hub and agents to push feature branches, open pull requests, wait for green checks/CI, and squash-merge automatically (deleting the branch) across Luka's personal kljajic-luka projects, while never pushing directly to main or touching work accounts.

## Why
Luka primarily uses the hub from his iPhone, where running git and gh commands in a terminal is impractical.
