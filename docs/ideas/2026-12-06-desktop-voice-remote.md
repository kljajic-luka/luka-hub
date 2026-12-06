# Desktop app, voice input, remote runs — brainstorm

- **Date:** 2026-12-06
- **Author:** Claude Code (Opus 5.5), side session started from the main hub session, for Luka
- **Status:** Decided. See ADR 0007 (voice first, Dock app, sandbox-branch push policy). Voice input is built (`docs/voice-input.md`).
- **Sources checked:** the repo (`apps/server/src/auth.ts`, `runs.ts`, `packages/core/src/adapters/*`, `ops/macos/com.luka.ai-hub.plist`, `docs/deployment-wsl2-tailscale.md`), `agy --help` / `agy acp --help` / `agy mic-serve --help` / `agy changelog` (agy 1.5.25), `claude --help` (2.1.337, run with `CLAUDE_CONFIG_DIR=~/.claude-personal`), and these official docs: [Antigravity Remote Agents](https://antigravity.google/docs/remote-agents), [Antigravity Remote Control](https://antigravity.google/docs/remote-control), [Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web), [Claude Code Remote Control](https://code.claude.com/docs/en/remote-control), [Claude Code voice dictation](https://code.claude.com/docs/en/voice-dictation), [Claude Code self-hosted environments](https://code.claude.com/docs/en/self-hosted-environments), [WebKit bug 225298](https://bugs.webkit.org/show_bug.cgi?id=225298) and [WebKit bug 239816](https://bugs.webkit.org/show_bug.cgi?id=239816) (Web Speech in standalone web apps and WKWebView).
- **Not verified:** anything marked *(to verify)* below. Nothing here ran `--remote-agent`, `--cloud` or Remote Control, since those create cloud resources or register devices on Luka's accounts.

---

## 1. A real Mac app instead of "a localhost tab"

### What we have

- The server can run as a launchd agent (`ops/macos/com.luka.ai-hub.plist`, `RunAtLoad` + `KeepAlive`). The plist expects the repo at `~/projects/luka-ai-hub` and `node` in `~/.local/bin`; on this Mac the repo is on the Desktop and the hub is started from `.claude/launch.json`, so the plist is not in use here yet.
- The PWA is served by the same server at `http://127.0.0.1:3001` and already has a manifest, icons and a service worker.
- Auth (`apps/server/src/auth.ts`): with no `TAILSCALE_ALLOWED_USER` / `HUB_TOKEN`, the hub is open **only** to direct loopback clients (loopback socket, loopback `Host`, no proxy headers). It also refuses any `Origin` that is not the same host (`checkRequestOrigin`). That matters for wrappers (see below).

### Options

| | A. Safari "Add to Dock" / Chrome "Install" | B. Tauri v2 wrapper | C. Electron wrapper | D. iPhone/iPad home-screen app over `tailscale serve` |
|---|---|---|---|---|
| What you get | Own window, Dock icon, ⌘-Tab entry, separate storage, notifications (Safari web apps) | A + menu-bar icon, global hotkey (e.g. ⌥Space quick composer), launch at login, single instance, native notifications, server health check | Same as B | Full-screen app icon on the home screen, same PWA |
| Code | None | Small Rust/TS shell (~200 lines) + Rust toolchain | Small JS shell, no Rust | None (deployment guide already covers `tailscale serve`) |
| App size | 0 | ~10 MB (uses the system WKWebView) | ~150–200 MB (ships Chromium) | 0 |
| Web engine | Safari or Chrome | WKWebView (Safari engine) | Chromium | iOS Safari engine |
| Mic in the page | Yes (per-site permission) | Yes with `NSMicrophoneUsageDescription`; **Web Speech API is not enabled for WKWebView apps** (WebKit 239816) | Yes; Web Speech goes to Google | Yes over HTTPS (`*.ts.net`); Web Speech unreliable in home-screen apps |
| Auth changes | None on the same Mac (it is a direct loopback client) | None **if** the window loads `http://127.0.0.1:3001` itself. If it bundled the UI and called the API from `tauri://localhost`, `checkRequestOrigin` would reject it ("Cross-origin … blocked"), so don't bundle the UI | None if it loads the server URL | Needs `TAILSCALE_ALLOWED_USER` (preferred) or `HUB_TOKEN`; `tailscale serve` adds `Tailscale-User-Login`, which the hub trusts only on a loopback socket |
| Effort | 10 minutes | 1–2 days | ~1 day | 1–2 hours (part of the Mac Mini setup) |

### Auto-start of the server

Leave it to **launchd**, not the wrapper. The plist already restarts the server if it dies and survives the app being quit, which is what keeps detached runs (iPhone lock, SSE replay) alive. A wrapper should only check `GET /api/health` and, if it is down, run `launchctl kickstart -k gui/$UID/com.luka.ai-hub` and show "Hub is starting…". Electron's temptation to run the Node server inside the app process would tie runs to the window. Avoid it.

### The Mac Mini

Once the hub lives on the Mini:

- On the **Mini itself** nothing changes (loopback, open mode).
- From the **MacBook**, the hub is no longer loopback. Use `https://<mini>.<tailnet>.ts.net` through `tailscale serve` with `TAILSCALE_ALLOWED_USER` set. Safari "Add to Dock" works on that URL just like on localhost; a Tauri wrapper takes the URL as a setting. Never `tailscale funnel`.
- The hotkey/tray wrapper then runs on the MacBook and only talks to the Mini; the Mini needs no GUI app at all.
- Fix the plist before the move: point `WorkingDirectory` / `ProgramArguments` at the real checkout and make sure the env carries `CLAUDE_CONFIG_DIR=~/.claude-personal` and `PERSONAL_GIT_NAME` / `PERSONAL_GIT_EMAIL` (today the plist sets only `NODE_ENV` and `PATH`; the rest must come from `.env`).

### iPhone / iPad

`tailscale serve --bg http://127.0.0.1:3001` on the Mini, the Tailscale app on the phone (VPN "on demand" so it reconnects), then Safari → Share → Add to Home Screen on the `ts.net` URL. HTTPS comes free from `tailscale serve`, which also unlocks the microphone (needs a secure context) and **Web Push** for home-screen apps (iOS 16.4+), the most useful addition: "run finished" notifications while the phone is locked. Web Push needs VAPID keys and a push subscription endpoint on the server (~1 day).

### Recommendation

1. **Now:** Safari → File → Add to Dock on `http://127.0.0.1:3001`. Zero code; tells us whether a separate window is already "enough app".
2. **With the Mac Mini:** `tailscale serve` + `TAILSCALE_ALLOWED_USER`, Add to Home Screen on iPhone/iPad, then Web Push for run completion.
3. **Only if the hotkey matters:** a **Tauri v2** menu-bar wrapper on the MacBook (tray, ⌥Space quick composer, launch at login, health check + `launchctl kickstart`), loading the server URL directly. Tauri over Electron for size and because it uses the same engine as Safari; the one real loss (no Web Speech in WKWebView) does not matter if voice goes through the hub (question 2).

### Open questions for Luka

1. Is a global hotkey / menu-bar quick composer something you'd use daily, or is a Dock app enough?
2. Will the MacBook keep running its own hub, or only point at the Mini once it exists? (Two hubs means two sets of worktrees and threads.)
3. Do you want Web Push notifications on the iPhone (run finished / needs input)?

---

## 2. Voice input in every hub chat

### Honest answer first: the desktop apps' transcription can't be reused

- **Antigravity desktop app / `agy /voice`:** dictation is a feature of agy's own TUI and of the Remote Control browser view. The changelog describes it as transcribing "speech straight into the prompt" via Google's service, limited to one live dictation stream per account. There is no flag, subcommand, ACP method or API that returns a transcript to another program. It is also unavailable in `--remote-agent` sessions and with `GEMINI_API_KEY` sign-in.
- **`agy mic-serve`:** "Serve this machine's microphone to a CLI on another host", listening on `127.0.0.1:4713`. It exists so that an `agy` running on a remote host over SSH can use your local mic for its own `/voice`. It forwards **audio to agy**, not text to us, and its protocol is undocumented. Using it would mean running an interactive agy TUI just to transcribe and scraping its screen, or reverse-engineering the stream. Not recommended: fragile, would hold the account's single dictation stream, and is outside any documented use.
- **`agy acp`:** the ACP stdio server exposes sessions, prompts, tool calls and permission requests. Nothing in `--help` or the changelog mentions audio. It does not help with voice (it does help with question 3).
- **Claude Code `/voice` and the Claude desktop app's dictation:** the docs describe `/voice` as a CLI feature (claude.ai login, local mic, not in cloud or SSH sessions) with no API and no way for other apps to use it. The desktop app's dictation works only in its own window. Neither is exposed outside its app.

So: neither app can be the hub's transcriber. The good news is that the options below match or beat them.

### Options

| | A. macOS / iOS system Dictation | B. Web Speech API in the PWA | C. Local Whisper behind a hub endpoint |
|---|---|---|---|
| How | Press the Dictation shortcut (Fn/🌐 twice, or Control twice, configurable) in the hub's text box; on iPhone, the mic key on the keyboard | `SpeechRecognition` / `webkitSpeechRecognition` started by a mic button in the composer | Mic button → `MediaRecorder` → `POST /api/transcribe` → `whisper.cpp` server (Metal) on the Mac/Mini → text into the composer |
| Code | None (maybe a hint in the composer placeholder) | ~0.5 day | ~1–2 days |
| Mac | Works in Safari, Chrome, a Dock web app and any wrapper; on-device on Apple silicon | Chrome: audio goes to Google. Safari: works in the browser; not in WKWebView wrappers | Works everywhere the page can open the mic |
| iPhone / iPad | Works in the home-screen app (it's the keyboard) | **Not reliable in home-screen web apps** (WebKit 225298: unavailable in standalone web apps; status for current iOS not confirmed) | Works in the home-screen app over `tailscale serve` HTTPS; transcription runs on the Mini |
| Privacy | Apple, on-device where supported | Google (Chrome) or Apple | Fully local, no account, no quota |
| Quality | Good for prose, weaker on code words and mixed languages | Similar | Very good with `large-v3-turbo`; handles mixed language and technical words better, can be primed with a prompt (project names, "worktree", "agy") |
| Extras | — | Live partial text | Long dictation, voice memos straight into the Global Brain (`/api/context/capture`), same quality on every device |

Note on C: `getUserMedia` needs a secure context. `http://127.0.0.1` counts, and on iPhone the `ts.net` HTTPS URL counts; a plain LAN IP over HTTP would not. Model size: `large-v3-turbo` (~1.6 GB) transcribes a 30-second clip in ~1–2 s on an M-series Mac. A small model can serve as fallback on weaker hosts.

A fourth route only makes sense if we build the Tauri wrapper: Apple's on-device speech framework called from a small native plugin. It's Mac-only, so it would not cover the iPhone. Not recommended over C.

### Recommendation

1. **Today, zero code:** use system Dictation (A) on the Mac and the keyboard mic on iPhone. Add a one-line hint in the composer.
2. **Next:** build **C, a hub mic button backed by local whisper.cpp** on the host (Mac now, Mini later). It gives the same experience in every chat, on every device, privately, with no account quota, and makes "talk to the brain" captures possible.
3. **Skip B.** It fails exactly where voice matters most (the iPhone home-screen app) and sends audio to Google in Chrome.

### Open questions for Luka

1. Which languages do you dictate in (English only, or mixed with Croatian/German/…)? That decides the model size and whether to set a language or auto-detect.
2. Should voice **auto-send** after a pause, or always fill the box for you to review and send?
3. Want "voice memo → Global Brain" capture as well, or only dictation into chats?
4. OK to install `whisper.cpp` (Homebrew or built from source) and download a ~1.6 GB model on the Mac/Mini?

---

## 3. Using Claude Code and Antigravity to the fullest, including remote runs

### What "remote" can mean here

1. **The hub on the Mac Mini, driven from MacBook/iPhone.** For "execute something in our repository while I'm away", this is already the design: the run happens on the Mini, in a thread worktree, with all hub guards (push blocked, `gh` logged out, tokens stripped, personal identity). Needs only the Mini setup.
2. **Vendor cloud runs**: a sandbox in Google's or Anthropic's cloud works on a copy of the GitHub repo.
3. **Remote Control**: a run on our machine that you steer from the vendor's web/mobile UI.

### What the CLIs offer (verified against `--help` and docs)

**Antigravity (`agy` 1.5.25)**

- `--remote-agent [--project <id|name>] [--new-project]`: conversations run on Google-managed remote agents in a cloud project. Projects get code from **GitHub Repositories** connected in the app/web, plus uploads/Drive files; a per-project setup script or `.agents/environment.json` prepares the sandbox. Eligible plans: Google AI Pro/Ultra on a personal account. **Limitations (docs):** no print mode (`-p`), no `/diff`, `/fork`, `/rewind`, no voice. Results are reviewed in the web Review Changes pane, where you stage, commit and push. **No API, ACP or REST interface for remote agents is documented.**
- `agy remote-control start|status|stop` (daemon, on macOS starts at login) or `--remote-control` (one session): drive this machine's agy sessions from `https://antigravity.google.com`, which can be added to the iPhone home screen and sends push notifications. Execution stays local. Its browser view has its own voice dictation. Status here: daemon not running.
- `agy acp`: an **Agent Client Protocol** JSON-RPC stdio server: sessions, `session/prompt`, `session/fork`, `set_mode` / `set_model`, `tool_call` notifications, `session/request_permission` (with `autoReview` metadata), `--process-per-session`, `--sandbox`. A much richer integration surface than `-p` output parsing.

**Claude Code (2.1.337, personal config)**

- `--cloud [description|session_id|url]`: cloud sessions (Pro supports them). Code arrives either from the GitHub remote at the **current pushed branch** (via the Claude GitHub App, or `/web-setup`, which sends your local `gh` token to your Claude account), or as a **bundle upload** of the local repo when there is no GitHub access, or forced with `CCR_FORCE_BUNDLE=1`: under 100 MB, untracked files and `.env`/keys left out. Sessions push their own branch through Anthropic's GitHub proxy and can open PRs; credentials never enter the VM. Follow-ups: `claude -p "msg" --cloud <session-id>`, which with `--output-format json` returns `{ok, session_id, url}`. **No stream-json for cloud sessions and no documented status API.** Bring the result home with `claude --teleport <id>` (needs a clean tree, the same repo, the branch pushed, the same claude.ai account).
- `--environment <ccpool_…>`: self-hosted cloud runners. **Team/Enterprise only (public beta)**, so not for a Pro account.
- `--remote-control [name]` / `claude remote-control`: steer a local session from claude.ai/code or the Claude iOS app; needs claude.ai login (works with `~/.claude-personal`, Pro).
- `--bg`, `claude agents [--json]`, `attach`, `logs`, `stop`, `rm`, `-w/--worktree`: local background sessions in their own worktrees.
- `ultrareview`: a cloud multi-agent review of a branch or PR.

### How the hub could start, track and hand off remote runs

Today `RunManager` (`apps/server/src/runs.ts`) keeps runs **in memory** for 15 minutes after they finish, and each run is a local child process. Remote runs last hours and outlive server restarts, so:

1. **Persist runs.** Add a `runs` table in `db.ts`: `id, thread_id, workspace_id, agent, location ('local' | 'mini' | 'claude-cloud' | 'agy-remote'), external_id, external_url, remote_branch, status, started_at, finished_at`. Local runs keep their in-memory event buffer; remote runs store their status in the table.
2. **A "Run in cloud" option in the composer** (Claude only at first). The adapter runs, in the thread worktree, with the personal config and guards:
   `CLAUDE_CONFIG_DIR=~/.claude-personal claude --cloud "<prompt>" …` *(to verify: which flags return the new session's id/URL as JSON at creation time; the docs show JSON only for follow-ups)*.
   The run emits `remote_started {url, sessionId}`; the PWA shows a card with **Open in Claude**, a **follow-up** box (`claude -p … --cloud <id>`) and **Stop tracking**.
3. **Tracking without a status API.** Poll the cheap, documented, read-only thing: `git ls-remote origin 'refs/heads/claude/*'` (fetch is allowed; only push is blocked) every minute or two, matching the session's branch. When the branch appears or moves, emit `branch_updated`. The run stays "running" until Luka marks it done or a PR is detected. *(To verify: the branch-naming scheme cloud sessions use.)*
4. **Results as a diff.** On `branch_updated`, `git fetch origin <branch>` into the thread worktree's repo and show `main...origin/<branch>` in the existing **DiffDrawer**. Then:
   - **Take it locally:** check the branch out into the thread worktree (or `claude --teleport <id>` there) to keep working with local agents.
   - **PR:** opening and merging stays with Luka in GitHub (or the session opens it, if allowed, see the push policy below). The hub never calls `gh`.
5. **Antigravity remote agents:** without print mode or an API, the hub can't run them headless. The honest integration is **link-out + branch tracking**: a "Continue in Antigravity" handoff that copies the hub's handoff brief and opens `antigravity.google.com`, then the same `ls-remote`/fetch/DiffDrawer loop once a branch is pushed from the Review pane. Driving `agy --remote-agent -i` through a pseudo-terminal would be screen-scraping a TUI: fragile, not recommended.
6. **Use `agy acp` for local Antigravity runs.** Swap the `-p` text parsing in `antigravityAdapter.ts` for an ACP client: proper streaming events, multi-turn sessions in one process, `session/fork` for "try another approach", and real permission requests. That would let the hub offer an **approve-on-phone** mode as an alternative to `--dangerously-skip-permissions`, if Luka ever wants it. Medium effort, high payoff, no new accounts.
7. **Remote Control as a hand-off target.** On the Mini, `agy remote-control start` and/or a Claude Remote Control session would let you pick up a hub thread in the vendor's own mobile UI (with its own voice dictation). **Caveat:** sessions started by those daemons do **not** get the hub's guards (`pushInsteadOf`, logged-out `gh`, stripped tokens, personal identity) because the hub doesn't spawn them. Run them only on the Mini, under a macOS user whose global git config has no push credentials and sets the personal identity, or keep them off.

### How this fits "agents never push"

Local hub runs keep the rule exactly as today. Vendor cloud runs **can't** follow it literally: their only way to return work is to push a branch (Claude through its GitHub proxy; Antigravity through its GitHub connection). Three ways to handle it:

| | Policy | Trade-off |
|---|---|---|
| **P1. Strict** | No GitHub connection for cloud sessions at all; Claude cloud only via bundle upload (`CCR_FORCE_BUNDLE=1`); results copied back by hand from the web UI | Rule stays literal, but results are awkward to get back (teleport needs a pushed branch *(to verify for bundle sessions)*), and Antigravity remote agents become nearly useless |
| **P2. Sandbox branches only (recommended)** | Amend the rule (new ADR): "agents never push to protected branches and never deploy". Cloud agents may push **only** their own branches (`claude/*`, `agy/*`). Enforce it **in GitHub**, not in prompts: a repository ruleset on `main` (and deploy branches) requiring a PR, blocking direct and force pushes, with no bypass for apps; Cloudflare deploys only from `main`; no auto-merge. Install the Claude GitHub App on **selected repositories only**, and don't run `/web-setup` (it would hand your `gh` token to the Claude account). Luka merges every PR himself. | One rule change; the GitHub-side protection also backstops local mistakes and the Remote Control daemons. |
| **P3. Mirror repo** | Cloud agents work in a private fork/mirror; the hub fetches from the mirror and Luka moves changes to the real repo | Fully separates agent pushes from the real repo, at the cost of mirror upkeep |

### Recommendation

1. **First, get the most from what's local:** Mac Mini as the "remote" host (it already satisfies "run it remotely in our repo while I'm away") and the **`agy acp` adapter** for richer Antigravity runs.
2. **Then, Claude cloud runs under P2**: persisted runs, "Run in cloud", `ls-remote` tracking, fetch → DiffDrawer, Luka merges. Write the policy change as ADR 0007 first.
3. **Antigravity remote agents: link-out only** until Google ships print mode or an API for them. Re-check `agy changelog` on updates.
4. **Remote Control daemons:** optional, Mini only, after the GitHub rulesets exist.

### Effort

| Item | Effort |
|---|---|
| Mac Mini as remote host (plist fix, `tailscale serve`, `verify:host`) | 0.5 day |
| Persisted `runs` table + remote run card in the PWA | 1 day |
| Claude `--cloud` start/follow-up + `ls-remote` tracking + fetch → DiffDrawer | 1–2 days |
| `agy acp` adapter (replacing `-p` parsing, keeping `-p` as fallback) | 2–3 days |
| Antigravity remote link-out + branch tracking (reuses the above) | 0.5 day |
| GitHub rulesets + ADR 0007 | 1–2 hours (Luka does the GitHub part) |

### Open questions for Luka

1. Push policy: **P1, P2 or P3**? (P2 is recommended; it needs an ADR, since it changes a rule you set.)
2. Which repositories may cloud agents see? (Claude GitHub App on selected repos only.)
3. Is the Mini enough as "remote", or do you specifically want vendor cloud sandboxes (runs while every machine of yours is off)?
4. Should the hub ever offer approve-on-phone permissions through ACP, or stay full-access (`HUB_ALWAYS_EDIT`) forever?
5. Remote Control daemons on the Mini: yes, no, or later?

---

## Summary of recommendations

| Question | Do now | Next | Skip |
|---|---|---|---|
| Desktop app | Safari "Add to Dock" | Mini + `tailscale serve` + iPhone home screen + Web Push; Tauri menu-bar wrapper only if you want the hotkey | Electron; running the server inside the app |
| Voice | System Dictation (Mac + iPhone keyboard) | Hub mic button → local whisper.cpp | Web Speech API; reusing agy/Claude dictation (not exposed); `agy mic-serve` |
| Remote runs | Mini as remote host; `agy acp` adapter | Claude cloud runs with persisted runs, branch tracking and DiffDrawer, under push policy P2 (ADR 0007) | Headless Antigravity remote agents (no print mode/API) |
