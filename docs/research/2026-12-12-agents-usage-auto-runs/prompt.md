# Prompt

- Sent: 2026-12-12, by hand in the Gemini app (Deep Research, Neon with Thinking set to High), depth —
- Gemini chat: https://gemini.google.com/u/3/app/56a8de4377831b57
- Google Doc copy: https://docs.google.com/document/u/3/d/1cCfO8Kx_be1H5RFdXzLBjKbtQvqGjVtkxcxs-P1zb5k/edit
- Attached: nothing

---

I'm building a personal AI hub: one app where I run several coding agents (Claude Code, OpenAI Codex, Google Antigravity/Gemini) in threads and sessions, on my own subscriptions. Research how this can best be done and report back.

Problems to research:
1. Switching agents inside one thread. Example: Claude asks me interactive questions, I answer, then I switch to a Codex model that is better at design to carry out what I decided. Switching should feel like the same agent continuing: the new agent gets exactly the right context and instructions, with no lag or glitches. The same applies when one agent's usage runs out mid-thread.
2. Losing the prompt cache. When a heavy session pauses (waiting on me or on something else), its cache goes cold and my next message makes it reread the whole conversation, which burns usage. I want cache keep-alive hooks that work for every agent, not just Claude. Also find other smart ways to cut usage and cost across agents.
3. Auto runs. I queue a reported bug or improvement and an agent should pick it up and do it in the background. Today auto runs are tied to one provider, pressing Start does nothing, and when that provider is out of usage I can't route the job to another agent. Research how the full feature should work.

How it should look and feel: premium, state of the art, seamless, efficient and innovative, with impeccable UX and UI. Nothing laggy, glitchy or bloated.

Sources: start with Claude Code, Cursor, OpenAI Codex, Google Antigravity, Linear and Raycast, then find newer tools on your own. Prefer official docs, engineering blogs and real user feedback over SEO listicles.

Output: for each problem, a recommended approach plus the other strong options, each with drawbacks, caveats and trade-offs. Treat this as input for a brainstorming session with a coding agent, not as the only answer.
