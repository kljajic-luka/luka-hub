# 0080. From a rough idea to one tested web journey

- Date 2026-12-21
- Product direction agreed in six interactive decisions. Implementation awaits review of the [walkthrough and plan](../ideas/2026-12-21-first-web-journey.md).
- Recorded by Codex. Extends [0050](0050-one-product-over-every-ai-subscription.md) and [0036](0036-seamless-cross-agent-handoff.md).

## First session

A developer should be able to try something a customer would actually do, change one detail and see whether it still works. The same promise should survive a new engine, a fresh checkout and a different developer.

1. Deliver one working, tested user journey in a new app.
2. Investigate the assumption most likely to change that journey. Show what the evidence changed and where doubt remains.
3. Show one editable proposal covering the journey, evidence, design direction and exclusions. One explicit approval starts the build. Reviewing or editing has no such effect.
4. Prove this on a responsive web app on phone and desktop first.
5. Choose one builder. At a checkpoint the developer can switch engines with the goal, code and verification evidence intact.
6. A teammate can clone, verify and continue with their own tools or Hub installation.

## What belongs where

The **project** carries the approved behavior, relevant decisions, source, setup, reproducible checks and enough information to resume. It must work without the Hub. The **Hub** keeps the private conversation, personal preferences, account bindings, approvals and local run details. An engine switch changes who continues the work. It grants no new permissions.

This keeps team use possible through ordinary version control. Each developer brings their own sign-ins. A shared service, pooled subscriptions, a new model router and a mandatory panel of reviewers are outside this release. [0044](0044-gemini-deep-research-from-threads.md) still requires an explicit request for Deep Research. The focused check here can use supplied material or a local experiment.

## Consequences

A successful build alone cannot establish that the customer journey works. Evidence must identify both the approved behavior and the code tested. Changes to either call for a new check. A preview can be useful even if a check fails, provided the failure stays visible.

The first release stops at a tested, revisable preview and a portable project. Publishing, taking payments and operating a production service need separate decisions. Revisit a second stack after a new developer can reproduce the first one independently.
