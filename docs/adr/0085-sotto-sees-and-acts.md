# 0085. Sotto: takes back words, sees the screen and acts

Accepted 2026-12-23 by Luka in a brainstorm with Claude Code (twelve interactive answers). Builds on [0083](0083-sotto-smart-dictation.md) and [0084](0084-sotto-speech-in-its-own-app.md). The slices and both kickoffs are in [the MVP plan](../ideas/2026-12-23-sotto-mvp-plan.md).

Sotto dictates, rewrites and researches. The ambition was parked behind three days of use and a 14-day gate. Luka dropped the wait: he wants to talk to Sotto as to somebody in the next seat, who sees what he sees and does the work, without leaving the app he is in.

## Decisions

1. **The MVP has five new abilities.** Words he takes back, what is on screen, work handed to agents, his connectors, and the iPhone. The first four are on the Mac and come first. The iPhone follows in a session of its own.
2. **Words he takes back leave the text, on the Mac.** After a phrase such as "no no no, not that", "scratch that" or "I mean", the Mac's built-in language model removes what was taken back. A take without such a phrase does not wait for it. Code accepts the answer only when it is his text with words removed: nothing added, changed or moved. Otherwise the text lands as he said it. The menu keeps the original.
3. **A direction may use the text on screen.** The selected text, or else the visible text of the front window, masked first and sent only after the undo window. Never for a plain take, never from a password field. A picture of the window comes later and needs its own decision.
4. **One key press before anything beyond typing.** The card shows exactly what will happen. Shift plus the key does it. What was shown is what runs, held in code.
5. **Agent work starts as a Claude Code session,** in the background, in its own worktree, on the personal login. Sotto's menu lists its sessions as working, needing him or done, and a click opens one in Terminal.
6. **Such a session may merge when the checks pass,** by the rules of the repository it works in. It never pushes to `main` and never runs with permissions bypassed.
7. **Connectors may read, draft, add events, send and invite.** Reading needs no press beyond the name. Everything that changes something needs the press of decision 4. Gmail, Google Calendar, Drive, Sheets and Microsoft 365 are allowed: Luka confirmed that both accounts are his own. The card shows the address a mail leaves from and every full recipient address. Deleting is not allowed.
8. **An answer meant for Luka stays on the card.** No spoken voice in the MVP. The key puts it at the cursor.
9. **Two sessions build it side by side,** one on Codex and one on Claude, each on that vendor's most capable model (Luka's pick). They own different files.

## What changes from earlier decisions

- **0083 boundaries, "Sotto types text at the cursor and nothing else. It never sends a message":** lifted for a direction, behind the press of decision 4. A plain take still only types, and Sotto still never presses Return or clicks.
- **0083 decision 4, "a plain take never leaves the Mac":** kept. This is why decision 2 runs on the Mac.
- **0084 decision 6, "no case for files, a shell or sending":** kept for rewrites and research. Actions get their own launcher with its own allow-list.

## Sessions that start by themselves (Luka, 2026-12-23)

Decision 4 puts a key press before a session. Luka wants that to be the way for now and not for good: after his own tests, a spoken task should start its session with no click. So the press is a switch, and the switch belongs to him.

- **The switch.** "Claude sessions start by themselves" in Sotto's menu. It is off as Sotto ships, and only his click in the menu turns it on. No take, no card and no other code can.
- **Off:** as decision 4 says. No press, no session.
- **On:** a card that knows its folder shows for three seconds and then starts its session. The card says so and shows the time running out. Esc or the cross in that time drops it, and Shift plus the key starts it at once.
- **What never starts by itself:** a card that has to ask for the folder (it waits for his pick, then counts its three seconds), a card with no project to offer, and a card whose start failed. After a failure only the press tries again.
- **What stays the same:** the folder is one he picked in the menu, the prompt is the one on the card, the session runs in its own worktree in permission mode `auto`, and the checks are never switched off.
- **Mail and calendar are not part of this.** A call that changes something keeps the press of decision 7.

A card keeps the way it was opened with, so flipping the switch never changes a card that is already on screen. The rules are in `ActionDeck`, and tests hold each of them with a planted change.

## Measured on the Mac mini, 2026-12-23

Ten made-up lines: six with words taken back, four where nothing may change. One run each.

| Model | Right | Median | Leaves the Mac |
|---|---|---|---|
| Built-in model, plain instructions | 2 of 10 | 0.24 s | No |
| Built-in model, five examples in the instructions | 9 of 10 | 0.31 s | No |
| Claude Haiku 5.5, a new CLI process per line | 9 of 10 | 1.9 s | Yes |

The one miss of the built-in model changed "don't" to "do not", which the rule in decision 2 refuses. The examples were written after the first run had failed on these same lines, so new lines have to confirm it.

Checked with CLI 2.1.340: `claude --bg` starts a session, `claude agents --json` lists sessions and `claude attach` opens one. In print mode the connectors load after the first line, which reports no servers and no tools. The model found them through the CLI's tool search in one of five runs, the one with user settings only. A run with the default sources, which include those, found none, so this may be a matter of time and not of the flag.

Two spikes on the same day, with made-up content and nothing sent, closed what was not tested.

- **A connector's call can be held until the press.** A print run with `--permission-prompt-tool stdio` and `--permission-mode manual` writes every connector call, reads too, to standard output as a `can_use_tool` request with the tool's name, its server and the exact input. The run waits for the answer on standard input. A call held for 100 seconds and then refused left nothing behind. An allowed call ran once. An answer that carried a changed input ran the changed input, so the host sends back exactly what the card showed. A real Gmail draft and a real calendar read were held and refused.
- **The connectors need a wait.** The first line reports no tools until the connectors have loaded, about two seconds. The host asks `mcp_status` until no server is pending and only then sends the take. After that the run sees all six servers.
- **The switches that keep a run bare remove the connectors.** `--safe-mode` and `--strict-mcp-config` both do. The action launcher uses `--setting-sources ""`, `--tools ""` and `--disable-slash-commands` instead, and code refuses a server that is not a claude.ai connector.
- **The hold is the SDK host's protocol,** not a documented contract of the CLI. A CLI update can change it, so a test holds the lines Sotto reads and writes.
- **A background session starts from a small Swift program.** `claude --bg --name <name> --worktree <name> --permission-mode <mode>` in the project folder, the prompt on standard input, on the personal profile. It prints the session's id. `claude agents --json --all` gives each session's state: working, blocked, done, stopped or failed.
- **A folder has to be trusted first.** In a folder where Luka never ran `claude`, the start fails and says so. Sotto shows that on the card and does not answer the question for him.
- **The session inherits the starter's environment.** With Sotto's short search path the project's own hooks could not find `node`. Sotto reads the search path from the login shell once and passes it on with the same short list of other variables.
- **Permission mode `auto`.** In `manual` the first tool call waits for Luka, so nothing finishes in the background. In `auto` a made-up task ran to done. By the CLI's documentation `auto` still stops before a force push, a new remote or a merge nobody approved, and the menu then shows the session as needing him. That was read, not tried.

## Not chosen

- **Claude for the words he takes back.** Slower, no better on these lines, and it breaks 0083 decision 4.
- **Cleaning every take** ("um", repeated words). Every take gets slower, with more chances to lose a word he meant.
- **Agent work as a thread in the hub.** It would show on the iPhone and run on any engine, but Sotto would need the hub. Reopen with the iPhone slice.
- **A spoken answer.** Talking over him and stopping it is a project of its own.
