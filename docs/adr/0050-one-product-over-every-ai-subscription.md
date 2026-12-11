# 0050. One product over every AI subscription: direction and research first

- Date: 2026-12-11
- Status: Accepted as a direction. Nothing is built from it yet; two Deep Research runs come first and their adopted findings get their own ADR
- Deciders: Luka (his brief and 4 interactive answers), Claude Code
- Builds on: ADR 0014 (owning the brain), ADR 0036 (switching inside a thread), ADR 0042 (second brain), ADR 0047 (Tidy up as an intent compiler), ADR 0044 (Deep Research from a thread)
- Amends: ADR 0014 decision 7 ("No Codex"), which is reopened, not reversed
- Prompts: [docs/ideas/2026-12-11-unified-workspace-research-prompts.md](../ideas/2026-12-11-unified-workspace-research-prompts.md)

## Context

On 2026-12-11 Luka described what the hub and the brain should add up to: one product that unifies the big AI products (Claude Code, Codex, Antigravity, Grok Bot, Claude's own apps) by combining every subscription a person has into one environment. The person chooses the engine per thread or inside the same thread, and all engines share data and one brain. He named Tidy up, one button that turns a raw prompt into a good one, as the kind of feature none of the vendors has.

Much of this exists: switching inside a thread (ADR 0036), per-thread state (ADR 0041), the quota-aware router and usage bars (ADR 0008, 0012), and the first slice of Tidy up (ADR 0047). The second brain is designed and not built (ADR 0042). Two earlier decisions pointed the other way: ADR 0014 decision 7 said no Codex adapter, and the first strategy report's "multi-user accounts, a server database or shared subscriptions" was rejected (ledger row S44).

The largest unknown is not engineering. Driving your own subscription through the vendor's own tool on your own Mac is one question; giving other people a product that does the same with theirs is a different question for each vendor.

## Decisions

| # | Topic | Decision (Luka's answer) |
|---|---|---|
| 1 | Product idea | **One environment over every AI subscription a person has:** any engine per thread or per turn, switching inside a thread, one brain shared by all engines, and features above the engines that no vendor offers. `AGENTS.md`'s Product North Star says so from now on. |
| 2 | Who it is for | **Luka first, built so others can install it later.** The personal-account and $0 rules stay as they are. Choices that would block other people from installing their own copy are named when they are made. |
| 3 | Engines | **Every major subscription is in scope: Claude, Codex and ChatGPT, Antigravity and Gemini, Grok.** ADR 0014 decision 7 is reopened: a Codex adapter is undecided until the research is in (ledger row S24 goes from `rejected` to `open`). No adapter is built from this ADR. |
| 4 | Shared subscriptions | **Still no.** No pooled, shared or resold subscriptions, no multi-user server and no custody of anyone's sign-in (S44 stays `rejected`). Other people installing their own copy with their own subscriptions is a new, open question. |
| 5 | Research before building | **Two Deep Research runs (ADR 0044), engineering first, then market and terms.** Run 1 goes deepest on one brain every engine reads natively, on cross-vendor intelligence (critique, councils, quota as a portfolio) and on the supported ways to drive each subscription. Run 2 goes deepest on the vendors' terms, quoted, and on competitors and where the vendors are heading. Run 2 is sharpened with run 1's findings before it is sent. |
| 6 | Sending | **Each run starts only when Luka says to send it** (ADR 0044 decision 3). |

## Consequences

- Proposals for a new engine or for a product-for-others feature are no longer turned down by pointing at S24 or S44 alone.
- The second brain (ADR 0042) is not started before run 1 lands, unless Luka says otherwise: the run may change how the brain is delivered to each engine.
- Each report lands with Adopt / Park / Reject cards. What Luka adopts becomes the next ADR and a build plan.

## Open questions

- Whether the product ever goes to other people, and under which terms, waits for run 2.
- The order in which engines are added waits for run 1.
