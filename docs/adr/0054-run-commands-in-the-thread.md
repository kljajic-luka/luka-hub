# 0054. Run a command from its code block, in the thread

- Date: 2026-12-12
- Status: Accepted, implemented
- Deciders: Luka (asked for the Run button), Claude Code (the defaults below, which Luka can override)
- Builds on: ADR 0015 and 0039 (what may be pushed), ADR 0027 (auto-run threads go through the runner)

## Context

Agents often answer with a command to run. The code block had a Copy button, so trying it meant opening Terminal, finding the right worktree, pasting, and copying the output back. On the iPhone it was not possible at all. Luka asked for a Run button with the output in the thread, as Claude Code has, and better.

**Acceptance test.** Today, when a reply says "run `npm test`", I leave the thread to do it and paste the result back. After this change, I tap Run, watch it there, and one tap turns a failure into a request for a fix.

## Decision

1. **Run sits next to Copy** on shell code blocks in finished replies. Blocks in other languages, and replies still being written, have none. A block written as a session (`$ npm test` and its output) runs only the typed lines.
2. **It runs in the thread's own folder:** its worktree when it has one, else the project folder. The output names the project and branch.
3. **The output is live,** under the code, with colours, time, exit code, Stop, Run again and Copy. Runs are kept by the hub until it restarts, so a reload or the phone shows the same output.
4. **The output feeds the next step.** "Ask for a fix" (after a failure) or "Add to message" puts the command, how it ended and the last 120 lines in the message box. Luka sends it.
5. **Nothing runs without Luka's click, and an agent's text is not trusted.** The hub, not the page, checks each command:
   - Commands that delete, push, publish, stop programs or change GitHub or the Mac show what they do and wait for "Run anyway". The command can be edited there.
   - `<placeholders>` must be filled in first.
   - `sudo`, editors and sign-ins are refused with the reason: they need a real terminal.
   - This is a list of known patterns. It catches mistakes; it is not a sandbox.
6. **The environment is a fresh Terminal's, not the hub's.** No hub tokens, keys or port. Luka's personal git identity, `gh` profile and Claude profile apply. Git commands keep the hub's push guard: never `main`, only personal remotes.
7. **Nothing is left running unseen.** Stop ends everything the command started. What a finished command left in the background is stopped with it, and so is everything when the hub stops or the thread is deleted. At most 6 run at once.
8. **Auto-run threads have no Run button.** Their work goes through the runner.

## Consequences

- Commands that ask questions as they go get no input and end. Terminal is the place for those.
- A hub update restarts the hub, which stops running commands, such as a dev server.
- The Mac and iPhone apps show the hub's own page, so both get this with the hub update, without a new app build.
