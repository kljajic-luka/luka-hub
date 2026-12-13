# Tidy up v3: the model cleans your words, code builds the frame

**Approved by Luka on 12 December 2026. Recorded as [ADR 0061](../adr/0061-tidy-up-clean-words-code-frame.md). All five slices were built on 13 December 2026: see [Slice 1 result](#slice-1-result-2026-12-13), [Slice 2 result](#slice-2-result-2026-12-13), [Slice 3 result](#slice-3-result-2026-12-13), [Slice 4 result](#slice-4-result-2026-12-13) and [Slice 5 result](#slice-5-result-2026-12-13). The plan is finished.**

- Date: 2026-12-12
- Author: Claude Code (Fable 5.2) with Luka, nine interactive decisions
- Sources: [report](../research/2026-12-12-ux-tidy-up-prompts/report.md), [TU ledger](../research/2026-12-12-ux-tidy-up-prompts/ledger.md), [ADR 0047](../adr/0047-tidy-up-intent-compiler.md), [v2 notes](2026-12-11-tidy-up-v2-research-and-kickoff.md)
- Decision record: ADR 0061, which amends ADR 0047 decisions 6, 7 and 9.

| Today | After this plan |
| --- | --- |
| Two to three blind model calls. Median 15 s before the box changes. | One streamed call. First words in about 1 s, done in about 3 s for a normal prompt. |
| A model rewrites the whole text and writes the stance and ambition lines. | The model only cleans your words. Code adds the frame as chips you can drop. |
| Context is two Markdown excerpts and file names. | A code-built index resolves "the reading edge ADR" to a real, current file. |
| A warning line when a number or path is lost. | A chip with one-tap Restore, also for a lost "never". |
| May block with 1 to 3 questions. | Never blocks. Up to 3 optional chips with defaults. |

## Evidence and limits

Read at `d54b1d9`: `apps/server/src/promptTidy.ts`, `voiceTidy.ts`, the `/api/prompt/tidy` route, `apps/web/src/utils/promptTidy.ts`, `TidyPanel.tsx`, `ops/eval-tidy.mjs`.

- **Today's speed (measured, your usage log, 10 to 11 Dec).** Card pass (Haiku): median 5.7 s over 10 runs. Rewrite pass (Sonnet): median 10.0 s, slow end 16 to 18 s, over 19 runs. Nothing streams.
- **New path speed (measured, 12 Dec, this Mac, 3 runs each, one 900-character sample).** Through the unmodified `claude` CLI on the personal login, with `--system-prompt` replacing Claude Code's default prompt: Sonnet at low effort gave first words in 0.8 to 1.1 s and finished in 2.8 to 3.0 s. Haiku gave 1.1 to 1.2 s and 2.6 to 2.8 s. Today's flags gave 2.7 to 6.2 s and 4.2 to 7.4 s. Measured through the hub server in slice 1 (see Slice 1 result). Still thin: a cold cache after a long pause (one sample).
- **Corpus (measured).** 176 Markdown files, 3.2 MB, about 800k tokens. 8 have frontmatter. 45 of 59 ADRs have a `- Status:` line. Caching the whole corpus is out.
- **Quality (not measured).** The private set has 10 prompts and no ratings. Nothing yet proves that Sonnet keeps every hedge and every "never". The code guard is the only protection until slice 5.
- **Where the report did not fit.** It was written without ADR 0047 or the code. Its "never add a done check" rule contradicts ADR 0047 decision 1. Its paid API key clashes with killed idea ki-2026-006 and ADR 0051 decision 4b. Its iOS PWA microphone section does not apply, because the hub has a native iOS app and a local whisper server. Its reversible review already exists and is kept.

## Decisions

| # | Topic | Luka's decision | Notes |
| --- | --- | --- | --- |
| 1 | Core job | **Clean words plus a code frame.** The model cleans your own words, nearly lossless. Code adds stance, ambition and references. | Amends ADR 0047 decision 6. Decisions 1 to 5 and 8 stay; code now does the adding. |
| 2 | Engine | **Claude subscription, Sonnet as the default**, low effort, own short system prompt. | Recommended was Haiku. Cost of this pick: each tidy draws on the same 5-hour window as agent turns. Amends ADR 0047 decision 7. $0 extra. |
| 3 | Grounding | **Code shortlists, the same call confirms.** An FTS5 index per workspace. Exact hits are instant. Vague mentions are picked by the model from code's top 8 and checked by code. | No hand-written frontmatter or aliases. |
| 4 | Questions | **Up to 3 optional chips with defaults.** Never blocking. | Recommended was reference and clash chips only. Amends ADR 0047 decision 9 (2026-12-11), which limited asking to blockers in execute mode. |
| 5 | Review UI | **Stream in place, frame row below.** Original and Tidied toggle, Undo and Esc as today. Diff only on demand. | Send stays the one primary action. |
| 6 | Long input | **Restructure on request.** The clean pass never reorganizes. | One extra Sonnet call, only when tapped. |
| 7 | Voice | **One pipeline, started by your press.** The old voice tidy is retired. The index feeds whisper a short word list. | Auto-clean was turned down: it would send a raw transcript to a cloud engine without a press. |
| 8 | Learning | **Log now, learn later.** | Local only, in `.hub/hub.sqlite`. |
| 9 | Order | **Build first, measure after.** | Recommended was a small eval set first. Risk accepted: no baseline until slice 5. |

### Defaults approved with the plan

1. A question chip never tries to settle a doubt you voiced yourself. Your hedges go to the agent in your words (ADR 0047 decision 4).
2. A question chip you do not tap goes to the agent as an open question with "ask me before acting on this". Its default is not silently assumed.
3. In the thread, your sent message shows your words. The frame sits behind a "Frame" disclosure on the same message.
4. Secret-shaped strings are masked before the model call and put back after it.

## Pipeline

```text
press
  |  0 ms     snapshot, box read-only and dimmed
  v
pre-pass (code, a few ms)
  |          mask secrets; pull literals and negation words;
  |          exact reference hits -> chips now; FTS5 top 8 -> shortlist
  v
one streamed Sonnet call (subscription, low effort, no tools)
  |  ~1 s    cleaned words stream into the box
  |  ~3 s    trailer: kind, ambition, picked references, up to 3 questions
  v
guard (code, at stream end)
  |          literals, negations, length, unknown paths -> chips with Restore
  v
frame (code, instant)
  |          stance and ambition lines, References, Decided, Open
  v
you edit, tap chips, Send      -> log row
```

**Index (per workspace, code).** A `tidy_index` FTS5 table in `node:sqlite`, in the style of `packages/core/src/brain/brainFts.ts`. One row per tracked file: path, title from the H1, ADR number, status from the `- Status:` line, a superseded flag, and the first paragraph for Markdown. Rebuilt by content hash when files change. Zero-width and bidi characters are stripped at index time. Nothing is embedded.

**Pre-pass.** Literals are numbers, versions, paths, code spans, links and ADR ids (today's `mustKeepTokens` and `extractPaths`, kept). Negation words are new: not, never, don't, no, without, avoid, stop, and the Serbian ne, nikad, nemoj, bez. Exact hits are an ADR number or a file name you typed. Everything else goes to FTS5 for a shortlist of 8 lines (path, title, status).

**The call.** Through the Claude adapter, so the sign-in guard and env scrub still apply. Flags: `--system-prompt` with the Tidy up prompt, `--tools ""`, `--strict-mcp-config`, `--no-session-persistence`, model `sonnet`, effort `low`. Not `--bare`, so ADR 0051 decision 4 holds. The system prompt is fixed text, so the CLI's own cache hits. The user turn carries the shortlist, a recent-thread excerpt capped at 1,500 characters, and `<raw_message>` last. All of it is marked as data.

**Clean rules (the system prompt, in short).** Keep every idea, hedge, question, name, number and negation in your words and your language. Remove fillers and abandoned starts. Resolve a self-correction to the final intent only when it is clearly a replacement; otherwise keep both. Fix a misheard word only when the shortlist or the thread makes it certain. Add nothing. Do not answer. No headings. Clear input comes back unchanged.

**Trailer.** After the text, one sentinel line and one compact JSON object: `kind`, `ambition`, `refs` (what you said and which shortlist line it means), `questions` (at most 3, each with 2 or 3 options and one default). The client never shows the sentinel. Code drops any reference that is not in the shortlist, does not exist, or is superseded; a superseded match becomes a "superseded" chip instead.

**Guard.** Runs in code when the stream ends. A literal missing from the cleaned text, or fewer negation words than the original, becomes a chip naming it. Restore puts your original sentence back in place. A cleaned text under 60% of the original length gets a "Shortened a lot" chip. A path in the output that is in neither your text nor the index is flagged. There is no repair call.

**Frame.** Code composes it from the existing `STANCE_LINES` and `AMBITION_LINES`, plus References, Decided (tapped answers) and Open (untapped questions and unresolved references). It is rendered for the thread's agent at send time, per ADR 0047 decision 3: tagged sections for Claude Code, a terser inline form for Antigravity and Codex. Changing the kind chip, the ambition or the agent re-renders the frame with no model call.

**Restructure.** Offered at about 150 words or more. One Sonnet call at low effort (medium until slice 5, see [Slice 5 result](#slice-5-result-2026-12-13)) groups your points under short headings, merges repeats and adds nothing. The same guard runs. The toggle gains a third state.

**Voice.** A voice note lands in the box as raw text from the local whisper server. The same Tidy up handles it on your press. `/api/voice/tidy` and its prompt are removed. Whisper's `--prompt` gets a ranked word list from the index, tested at 0, 20 and 100 terms because long lists cause false hits.

**Removed.** The intent card call, the repair call, the blocking questions phase, the elapsed-time spinner, the second voice prompt.

## Model and cost

| Step | Model | When | Expected time |
| --- | --- | --- | --- |
| Clean | Sonnet, low effort | Every tidy | First words about 1 s, done about 3 s per 900 characters (measured) |
| Restructure | Sonnet, low effort | On tap, long input | First words about 1 s (measured in slice 5) |
| Frame, guard, chips | Code | Always | Instant |

- **Money:** $0 extra. No API key. Every call runs on the personal Claude login through the unmodified CLI.
- **Quota:** each clean is roughly 3k tokens in (mostly cached) and 250 to 300 out per 900 characters. It is recorded as `prompt_tidy` so the usage view shows Tidy up's share of the window.
- **Long input:** output is about as long as input. From the measured rates (Sonnet about 130 tokens a second, Haiku about 180), an 8,900-character note streams for about 18 s on Sonnet. It is visible from the first second.
- **Fallback, in order:** Claude Sonnet, Claude Haiku, Antigravity's fast model, then fail open. Fail open means your text is untouched and the frame holds only what code found.
- **Budgets:** first words within 1.5 s median and 3 s at the slow end. No first word by 4 s moves to the next runner once. The clean call is capped at 30 s, down from 180 s.
- **No pre-warm in slice 1.** If the first tidy after a long pause is slower than 2.5 s to first words, we decide then whether a focus pre-warm is worth its quota.

## UI behavior

```text
+----------------------------------------------+
| The tidy thing feels slow. Could we make it  |
| stream into the box? I don't know if Haiku   |   streams in place,
| is good enough for that though. Don't touch  |   dimmed until final
| the voice tidy.                              |
+----------------------------------------------+
 [Plan · solid v] [promptTidy.ts x] [voiceTidy.ts x]
 [Dropped: "never"  Restore]  [Stream where?  In the box v]
 [Original | Tidied]   Undo                    [ Send ]
```

- **Press.** ⌘⇧U or the button. Within 100 ms the button shows a pressed state and the box dims and becomes read-only. One status line says "Cleaning". No spinner unless nothing arrives for 3 s.
- **Stream.** Cleaned words replace the box content as they arrive. Esc or Cancel brings back your exact text.
- **Frame row.** One row under the box, two on the phone at most. Order: kind chip, guard chips, question chips, reference chips, Restructure. At most 3 chips that want a tap are visible; the rest fold into "+2".
- **Kind chip.** `Plan · solid`. Changing it is instant.
- **Reference chips.** File or ADR name with an x. "Which one?" appears when two docs match, with the candidates as options.
- **Guard chips.** Attention color plus an icon and plain text, never color alone. One tap restores.
- **Question chips.** Question and its default. Tap to pick another option or "Use defaults" for all.
- **What gets sent.** A disclosure shows the exact frame text that will follow your words.
- **Changes on demand.** "Show changes" opens a read-only view with removed words struck through. The box itself stays a plain text field.
- **Kept from today.** Original and Tidied toggle that keeps edits to both, Undo, the "you kept typing" protection, never auto-send, Send never blocked.
- **Failure.** Your text stays. One plain line says what happened. Retry is offered.
- **Native iOS composer.** Text reaches the native field through the existing `postNativeComposerText` bridge. Updates are batched to about 12 a second. If the native field flickers or the caret jumps on a real iPhone, iOS shows the status line and the text lands whole after about 3 s.
- **Accessibility.** One live region. Streamed words are not announced. One announcement at the end: "Tidied. 2 things to check." Chips are buttons with 44 pt targets. Reduced motion needs no change, because nothing animates beyond the existing rise.

## Log and eval set

**Log (slice 1).** A `tidy_runs` table, local only: raw text, cleaned text, what was sent, chips shown and dropped, guard hits and restores, answers, time to first words, total time, and the outcome (sent as is, edited, undone). A weekly line reports three numbers: sent-as-is rate, undo rate, median first words.

**Eval (slice 5).**

- **Set:** the 10 prompts in `.hub/tidy-eval/`, about 20 more taken from `tidy_runs`, and about 15 written to attack known failures: negations, numbers and versions, self-corrections, Serbian fragments, misheard identifiers, a request that clashes with an accepted ADR, a mention of a superseded ADR, pasted code, a secret.
- **Code checks, in vitest:** no lost literal, no lost negation, no unknown path, length within 60 to 105% of the original, no preamble, sentinel parsed.
- **Judge:** pairwise, new against the previous prompt version, both orders, a flip counts as a tie (ADR 0047 decision 10). One question per failure mode: dropped hedge, added requirement, flattened tone.
- **Gate from slice 5 on, for any prompt or model change:** zero lost literals or negations across the set, no net pairwise loss, median first words within 1.5 s.
- **Tool:** vitest and `ops/eval-tidy.mjs`. No promptfoo.
- **Dropped from the report:** the four-way strategy comparison and the two-week raw-versus-tidied A/B. The live log replaces them.

## Phases

One slice per session and pull request. Each ends with typecheck, lint, test and build.

| Slice | Scope | Done when | Stop here if |
| --- | --- | --- | --- |
| 1. Server (built 2026-12-13) | Adapter option for a replacement system prompt. Streaming endpoint. Clean prompt and trailer parser. Guard with negations. `tidy_runs`. Unit tests. The old endpoint stays. | A script streams a tidy through the hub and prints first-word and total times for the 10-prompt set. | Median first words through the server is over 1.5 s, or the guard fires falsely on more than 2 of the 10 prompts. |
| 2. Composer (built 2026-12-13) | Stream in place on web and iOS. Frame row with the kind chip and guard chips. Restore. Toggle and Undo on the new state. Show changes. Voice notes use the same button; `/api/voice/tidy` removed. | Craft checks pass at 1440 and 390 px, and a real iPhone run shows no flicker. | The native field flickers and the land-whole fallback also feels wrong. |
| 3. Grounding (built 2026-12-13) | `tidy_index`. Exact and shortlist references. Reference and "Which one?" chips. References block. Frame rendered per agent. Whisper word list. | "The reading edge ADR" resolves to the right file on the Hub and Rhythm workspaces. | More than 1 in 5 picked references is wrong on the set's reference cases. |
| 4. Questions and Restructure (built 2026-12-13) | Question chips with defaults, Decided and Open lines. Restructure action and third toggle state. | Both work from the phone with one thumb. | You dismiss question chips unanswered on most tidies in the first week (from the log). |
| 5. Eval and gate (built 2026-12-13) | The set, code checks, pairwise judge, weekly numbers. Clash chips, checked against the set. Ledger rows updated. | The gate runs in one command and blocks a deliberately bad prompt. | Clash chips are wrong more than 1 in 5 times; they stay off. |

### Build models

Chosen by Luka on 2026-12-12. Strong models go where the risk is; lighter ones follow the patterns those slices set. Every slice passes the same five checks and its own stop gate, whatever the model. This is about who builds each slice. The model Tidy up itself runs on stays Sonnet (decision 2).

| Slice | Model | Effort | Why |
| --- | --- | --- | --- |
| 1. Server | Fable 5.2 | high | Touches the sign-in guard and env scrub; sets the stream protocol and the clean prompt. |
| 2. Composer | Fable 5.2 | high | The feel of the feature: streaming into the web and native iOS fields, edits in flight, the craft gate. |
| 3. Grounding | Sonnet 5.5 | high | Follows `packages/core/src/brain/brainFts.ts`; chips reuse the slice 2 row. |
| 4. Questions and Restructure | Sonnet 5.5 | high | Reuses slice 2 components; one extra prompt. |
| 5. Eval and gate | Opus 5.5 | high | The harness is mechanical; the attack cases, judge rubric and clash chips take judgment. |

If a Sonnet slice hits its stop gate, rerun that slice on Opus 5.5 before changing the plan.

## Slice 1 result (2026-12-13)

Built on `feat/tidy-stream-server`, server only. The composer still uses the old `/api/prompt/tidy`, which is untouched.

**Measured through the server.** A scratch hub started from the branch on its own port and folder, on the personal Claude login, Sonnet at low effort. `node ops/tidy-timing.mjs` streamed the 10 private prompts (10 to 8,944 characters) twice, at a load average of about 2.8. What the other agent sessions on the Mac were doing at that moment was not checked.

| Run | First words, median | Fastest to slowest | Total, median | Longest prompt (8,944 characters) | Guard fired |
| --- | --- | --- | --- | --- | --- |
| 1 (first call after 7 idle hours) | 0.85 s | 0.73 to 1.42 s | 1.43 s | 14.7 s | 0 of 10 |
| 2 | 0.77 s | 0.70 to 1.10 s | 1.53 s | 14.3 s | 0 of 10 |

Both stop gates hold: the median is under 1.5 s, and the guard fired on none of the 10 prompts. All 20 trailers parsed. A word-level comparison of each cleaned text with its original showed only fillers and repeats removed; six of the ten prompts came back unchanged.

**What was built.**

- `AgentRequest.systemPrompt`: the Claude adapter passes `--system-prompt` for a side question only. A normal turn cannot use it. The sign-in guard, the env scrub, `--tools ""`, `--strict-mcp-config` and `--no-session-persistence` stay, and `--bare` is never passed (tests check each).
- `POST /api/prompt/tidy/stream` (SSE). Events, in order:

  | Event | Data | Meaning |
  | --- | --- | --- |
  | `runner` | `agent`, `agentName`, `modelLabel`, `attempt` | An attempt starts. Text streamed by an earlier attempt is void: clear it. |
  | `delta` | `text` | Cleaned words. The sentinel and half a secret placeholder are never sent. |
  | `trailer` | `kind`, `ambition`, `refs`, `questions`, `parsed` | After the text. `parsed: false` means the safe defaults (`unknown`, `solid`). |
  | `guard` | `hits` | `literal` and `negation` hits carry `token`, `sentence` (his original, to restore) and `replaces` (the cleaned sentence it became, or null). `shortened` carries `ratio`. `unknown_path` carries `token`. |
  | `done` | `status`, `text`, `runId`, `agent`, `agentName`, `modelLabel`, `firstWordMs`, `totalMs`, `error` | `text` is the final word: the cleaned text for `done`, his own text for `failed_open` and `cancelled`. |

- `POST /api/prompt/tidy/runs/:id/outcome` takes `sent_as_is`, `edited` or `undone` with the sent text and a small detail object. Nothing calls it yet; the composer will in slice 2.
- `tidy_runs`: one row per press, texts stored with secrets masked. Usage is recorded as `prompt_tidy` per attempt.
- Runner order: Claude Sonnet low, Claude Haiku low, Antigravity's fast model, then fail open. No first word by 4 s moves on once, and only when another runner can take over. One call is capped at 30 s.

**Found while building.**

- **Thinking was the whole delay.** With the first draft of the prompt, Sonnet at low effort thought before answering on most calls, and first words took 3 to 5 s. `MAX_THINKING_TOKENS=0`, `CLAUDE_CODE_DISABLE_THINKING=1` and `alwaysThinkingEnabled: false` did not stop it on Claude Code 2.1.340. Two fixed lines did: one at the end of the system prompt and one after `<raw_message>` in the user turn, both telling the model to start at once. After that, 0 of 23 direct calls thought first, and none of the 20 calls through the server took longer than 1.42 s to first words. So the user turn does not end with `<raw_message>`: one fixed closing line follows it.
- **The call runs in a neutral folder** (`luka-hub-tidy` in the temp folder), not in the project. The project's `CLAUDE.md` then stays out of a call that only cleans words: about 3,500 cached input tokens instead of 7,800, and no project rule can leak into the cleaned text. First words were the same either way.
- **The length floor skips short texts.** It applies from 120 characters, because a short prompt that only loses its fillers falls under 60% without losing anything.
- **Negations count by family.** "do not" becoming "don't" is not a loss. A spoken "no, wait" or "ne, ne" is a correction, not a negation, and is not counted. Serbian also covers negated verbs such as "nije" and "nemam".
- **The model's paragraph breaks are allowed.** It may split one long dictated block into paragraphs, in the same order. Everything else that rephrases is forbidden by the prompt ("a sentence may lose words but must not gain or swap any").
- **The kind varies.** The same long prompt came back as `plan` on some runs and `brainstorm` on others. The chip is editable, and slice 5 measures it.
- **A missing trailer happens.** 1 of about 60 calls ended with no trailer. The fallback worked: text only, kind `unknown`.

**Not verified.**

- Antigravity as the third runner: unit tests with a fake adapter only, no live call (the scratch hub had no Google account).
- Haiku through the server. Called directly it gave first words in 0.7 to 1.0 s, but on one sample it asked a question about a doubt Luka had voiced, which the prompt forbids.
- The first-word move at 4 s and the 30 s cap with the real CLI: unit tests only.
- A cold cache after a long pause: one sample (1.42 s after 7 idle hours).
- Whether the clean keeps every hedge on a larger set. That is slice 5.

## Slice 2 result (2026-12-13)

Built on `feat/tidy-composer`, web and iOS. The old `/api/prompt/tidy`, the intent card call, the repair call, the blocking questions and `/api/voice/tidy` are gone. One button does it all, for typed text and voice notes.

**Measured.**

| What | Result | How |
| --- | --- | --- |
| Pressed state and dimmed box | 10 to 17 ms after the pointer goes down (bar: 100 ms) | Scratch hub, real clean call, 6 presses at 1440 and 390 px |
| First cleaned words on screen | median 0.76 s, 0.73 to 0.91 s (bar: about 1 s) | Same 6 presses, Sonnet at low effort on the personal login |
| Text landed | median 1.5 s for a 390-character note | Same |
| Frames while the words stream | 271 frames, slowest 16.8 ms, none over 50 ms | Same, headless Chrome on the Mac mini |
| Layout | The box moved 0 px at the press and at the landing; the landed text matches the last streamed frame to under 0.3% of its pixels | Scripted stream, 1440 and 390 px, dark and light |
| iPhone simulator | The bar keeps its height while the words stream, the keyboard stays up, Cancel and Undo give back the exact text and caret | `ComposerUITests/test08_tidyUpStreamsInTheField`, plus a frame-by-frame recording of the first build |

`node ops/qa/rehearsals/tidy-composer.mjs` repeats the real-call numbers. The craft gate has a new check, `tidy-stream`, with the scripted stream. **No real iPhone run was done: that is Luka's check.**

**How it works.**

- **The draft is never touched while the words stream.** A layer lies exactly over the message field and shows the cleaned words, then his own words the stream has not reached yet, dimmed. The field underneath stays mounted, focused and unchanged, so Esc, Cancel, a failure or a reload lose nothing. Esc gives back the text, the caret and the scroll place.
- **Nothing moves.** The row under the box takes its full height at the press (38 px, 86 px on a phone). The box holds its height from the press until the row closes, so the landing, Original, Tidied and Undo do not move it.
- **A tidied text that needs more lines** (the model may add paragraph breaks) grows the box a line at a time as the cleaned words reach the new lines, the way it grows while typing. His dimmed words never push the box, and it never grows at the landing. A box at its limit scrolls with the words and stays there when they land. The real clean call showed this case; the first build grew the box at the landing.
- **The landing is one frame after the last painted words**, so the swap from layer to field changes no pixel that matters.
- **The client sends only `{kind, ambition}`.** The server builds the frame from `packages/core/src/tidyFrame.ts`, appends it for the agent and saves it on the message (`metadata.tidyFrame`). A retry, a wait for a reset, an engine switch and a persona turn send the same frame again. "No frame" or an unknown kind sends his words alone.
- **Reduce Motion:** nothing streams. His text stays dimmed and the tidied text lands whole.
- **iOS.** The page sends the words to the native field in batches (`composerTidy`: start, text, end, release). The field stays the first responder, takes each batch as the smallest edit to its text storage, and holds its height by the same rule as the web box. The frame row is drawn by the page directly above the native bar. Buttons in it that only change text carry `data-keeps-typing`: the page tells the app at touch-down and the field keeps the keyboard (`composerHold`). An older app build gets the text whole.

**State of the art: what was taken and what was left.**

| Taken | From |
| --- | --- |
| The result replaces the text in place, with the original one tap away | Apple Writing Tools, Raycast Quick Fix, Gmail Polish |
| Each change the guard flags can be put back on its own | Apple Proofread |
| Keep the original, undo, fail open | Wispr Flow |
| Changes on demand, inline and word-level, with `<del>` and `<ins>` | ChatGPT canvas, GitHub suggestions |
| One DOM write per frame, whole text under Reduce Motion | Current streaming UI guidance |

Left out: a preview card with Accept and Discard (Grammarly, Notion, Word Copilot), because it adds a step before Send; a side-by-side diff; Apple's limited-panel mode; red and green as the only signal.

**Differences from the spec above.**

- On iOS the frame row sits above the native bar, not under the box. The bar is native and the row is drawn by the page.
- The iOS text goes through a new message, `composerTidy`, not `postNativeComposerText`: a text message replaces the whole field and moves the caret. The land-whole fallback was not needed in the simulator.
- Esc after the text has landed goes back to Original and keeps the row. Undo closes it. ⌘Z is not wired to Tidy up.
- `ops/eval-tidy.mjs` is now an offline guard re-check with no model call. Live runs stay in `ops/tidy-timing.mjs`.

**Known gaps.**

- Editing a queued message drops its frame.
- A guard chip folded into "+N" whose sentence has no place in the tidied text is added at the end without asking where.
- While the bar holds its height on iOS, the last line of his dimmed words can be cut by the bar's edge for a moment.
- Auto-run steers get no frame and no kind chip.

**Not verified.**

- A real iPhone, and an iPad. Simulator only.
- Safari on the Mac. The measurements are from Chrome.
- A hardware keyboard on iOS during a tidy.
- VoiceOver, beyond the one announcement and the labels the tests read.

## Slice 3 result (2026-12-13)

Built on `feat/tidy-grounding`. A file or record he points at now becomes a chip, and code writes it under his words.

**Measured.**

| What | Result | How |
| --- | --- | --- |
| Reference cases | 27 of 27 as expected; 0 of 21 picked references wrong (stop gate: 1 in 5). One case asked "Which one?" with the right record among the options | `ops/qa/rehearsals/tidy-refs.mjs`: real calls, made-up prompts, clones of the hub and Rhythm |
| "The reading edge ADR" | Resolves on both, to a made-up record planted in each repository's own shape. On the repositories as they are, which have no such record, 0 references in 6 runs | Same; `--unplanted` |
| First cleaned words, shortlist in the call | median 0.79 s, 0.74 to 0.94 s over the 27 cases; one of the 6 unplanted runs took 1.67 s (budget: median 1.5 s) | Same, Sonnet at low effort |
| Index | First build 38 ms for 1,374 files (hub) and 25 ms for 1,247 (Rhythm); a refresh 7 to 8 ms; the pre-pass 2 ms or less | A read-only probe on the two repositories |

**Whisper's word list: none.** `ops/tidy-whisper-words.mjs` speaks made-up sentences with `say` and reads them with the hub's own transcriber, over both repositories, twice. False hits / names heard / word errors:

| Terms | Run 1 | Run 2 |
| --- | --- | --- |
| 0 | 0 / 138 of 154 / 62 | 0 / 132 of 146 / 58 |
| 20 | 2 / 134 of 154 / 59 | 0 / 130 of 146 / 55 |
| 100 | 0 / 141 of 154 / 65 | 0 / 130 of 146 / 62 |

No size had the fewest false hits and also did better in both runs, and 100 terms run past whisper's 224-token prompt. So the hub sends no list and voice is unchanged. **This does not build the last sentence of decision 7.** Synthetic voices are not Luka's: rerun on a set he records before reopening it.

**How it works.**

- **The index** (`apps/server/src/tidy/tidyIndex.ts`) is one FTS5 table per workspace under `.hub/tidy-index/`, built from tracked files only. `private/`, `.env` files and paths with invisible characters are left out. A decision log like Rhythm's `ios/DECISIONS.md` gets one row per record, so "ADR 21" resolves to `ios/DECISIONS.md#ADR-021`.
- **Superseded** means the whole record was replaced: its own status line says so, or a newer record in the same folder or log says "Supersedes ADR N" with nothing narrower after it. The hub's ADR 0056 is marked only that way, by 0059. A partial replacement leaves a record current.
- **Code's own hits** are record numbers, file names and paths, and names with a capital inside (`TidyRow`). They are chips before the model has said a word. Two current files for one name ask "Which one?".
- **The shortlist** puts the files that match the words around "ADR", "ledger" or "plan" first, then the rest of the message. The model's picks are dropped unless they are on the shortlist, exist, and answer words he really said.
- **The client sends paths, never frame text.** The server keeps only paths its index knows, that exist and are current, renders the block for the thread's agent (tagged for Claude Code, one line for Antigravity and Codex) and saves it on the message.

**Differences from the spec above.**

- A superseded chip also offers "Add ADR 0059", the record that replaced it.
- A file he names is referenced even when the clean call fails open or he sends while it streams.
- "No frame" sends only his words, so the reference chips hide with it.
- An untapped "Which one?" adds nothing yet. The "Open" lines are slice 4.

**Not verified.**

- A real iPhone, and an iPad. Simulator only.
- Whisper with Luka's own voice.
- A reference to a file of a third repository, or of a repository without ADRs in this layout.

## Slice 4 result (2026-12-13)

Built on `feat/tidy-questions`. A vague request now gets question chips, and a long one can be grouped under headings.

**Measured.**

| What | Result | How |
| --- | --- | --- |
| Clean, first cleaned word on screen | median 0.87 s (0.73 to 1.01 s), landed 1.81 s; no frame over 50 ms; nothing moved at the landing (budget: median 1.5 s) | `ops/qa/rehearsals/tidy-composer.mjs`: real calls, a scratch hub, a made-up note, 3 runs at 1440 and 390 px |
| Restructure, 186 words | first word 0.83 s (0.70 to 1.01 s), landed 2.14 s (max 2.45 s); guard fired on 0 of 6; grouped text 93 to 100% of the tidied length | Same, Sonnet at medium effort |
| Questions on a short, vague note | 2 sensible questions in each of 4 runs; 0 on clear, debugging and question-only prompts | Same, and one-off probes |
| Clean prompt on the 10 private prompts | 10 of 10 cleaned, first word median 0.82 s, total 1.59 s, guard fired on 0 | `ops/tidy-timing.mjs`, scratch hub |
| Reference cases (rerun because the clean prompt changed) | 27 of 27; 0 of 21 picked references wrong; first words median 0.84 s (0.72 to 1.54 s, with the simulator building) | `ops/qa/rehearsals/tidy-refs.mjs` |

**How it works.**

- **Questions** come from the trailer, at most 3, each with 2 or 3 options and a default. The chip shows the question and the assumed answer; a tap opens the options, "Use defaults", and "Don't send this question". Nothing waits on them.
- **Code drops a question about something he voiced doubt on** (`apps/server/src/tidy/questions.ts`). The prompt says never to ask it, and a real call asked anyway.
- **The frame** gains `Decided` (tapped answers) and `Open, ask me before acting on these` (untapped questions, and an untapped "Which one?"). The client sends the run id and the answers; the server builds the text from the questions it saved for that run.
- **Restructure** is offered when his text is 150 words or more, streams in place like Tidy up, and is checked by the same guard against his original words. The switch reads Original, Tidied, Grouped.

**Differences from the spec above.**

- "Use defaults" is in a question's menu and at the end of "+N", not a chip of its own.
- Question chips are neutral, not attention colour: nothing is wrong and nothing blocks.
- The clean prompt's rule for questions changed: as first worded it asked none.
- The Restructure prompt asks to join repeats. On the test note it puts the two sentences on one line and does not always fuse them.

**Not verified.**

- A real iPhone, and an iPad. Simulator only.
- Whether a question ever asks what the repository already answers. The clean call reads no file.
- Meaning lost in Restructure that has no number or negation. In one run before the prompt was tuned, "before the release" was lost from a split sentence and the guard could not see it. Slice 5's judge is the check.
- At 390 px on the web, a chip next to "+N" shows only the first letters of its question; the menu has the whole of it.
- The release gate (question chips dismissed unanswered on most tidies in the first week) needs a week of use.

## Slice 5 result (2026-12-13)

Built on `feat/tidy-eval`. One command now decides whether a prompt, model or effort change may merge, and a request that goes against an accepted decision shows as an "Unclear" chip. This was the last slice.

**Measured.** All calls were real, on the personal subscription.

| What | Result | How |
| --- | --- | --- |
| The shipped prompts (slice 4) against slice 3 | Blocked. No literal or negation was really lost, but Restructure's median first words were 2.32 s at medium effort, over the 1.5 s bar | `npm run eval:tidy`, first run, 135 calls |
| Restructure, low against medium effort | Low: median 1.02 s, 0 of 21 failed a check. Medium: 1.09 s, 2 of 21 failed, one lost an "if it's free", and up to 12 s on the longest notes. The judge called 21 of 21 pairs a tie | 7 notes, 3 runs each |
| The new prompts against the shipped ones | **Passed.** 0 lost literals, 0 lost negations, 56 ties, first words 0.76 s (clean) and 0.85 s (Restructure) | `npm run eval:tidy -- --accept`, 157 calls |
| Two versions the gate stopped on the way | Restructure at 1.51 s on the app's real path, and a "no thinking" line that dropped one "probably" | Same; then 84 runs of the final wording: 0 dropped hedges, first words 0.74 s |
| A deliberately bad prompt ("crisp and confident, no hedging") | **Blocked.** 5 lost negations, 2 texts too short, 9 losses to 0 wins | `--candidate`, 201 calls |
| The judge on 16 planted pairs | 16 of 16 right | `npm run eval:tidy -- --judge`, 32 calls |
| Clash chips, 50 made-up requests | 20 shown, **1 wrong (1 in 20)**, 19 of 24 clashes found, no chip on his own 30 prompts. The wrong one is in the half held back while tuning: 1 of 10 there on its first run, 2 of 11 on two later ones, before the ADR 0038 note below. That half alone comes close to the 1 in 5 limit, on a small sample | Same gate run |

**How it works.**

- **The set** is 53 prompts and 56 texts: his 10 private prompts, 20 more real ones, and 23 made-up ones in `ops/tidy-eval/cases.json`. Seven are Restructure runs. His own stay in `.hub/tidy-eval/`; the gate prints their ids, never their words.
- **Code checks** (`apps/server/src/tidy/evalGate.ts`): literals, negations, unknown paths, length, preamble, trailer, and what a made-up case expects. Restructure must keep 75 to 105% of the length, measured without its headings. A negation that Restructure seems to lose may be a joined repeat, so Opus gets one yes-or-no question about that sentence.
- **Restructure runs as in the app:** the text is tidied first, then grouped, and checked against his original words. Each note runs three times: all three texts are checked and the middle time counts, because one timing of 7 notes swings by seconds.
- **The judge** (Sonnet) compares new with previous in both orders, one question per failure: dropped hedge, added requirement, flattened tone. It has to quote the words, code checks that the quote is really there, and a flip is a tie. Pairs with the same words are not judged.
- **CI cannot be skipped past.** `--accept` writes `ops/tidy-eval/accepted.json` only when the run passes. `apps/server/test/tidyGate.test.ts` fails when the version there is not the one in the code, and checks the recorded made-up texts again with no call.
- **Clash chips** need no second call. Code finds up to 8 decision lines that share words with a sentence, from records that are accepted and not replaced. The clean call may name one. Code drops the pick if he did not say it, if he named that record himself, or if the line is not on the list.
- **A chip is only as right as the records.** One wrong chip quoted ADR 0038 decision 3, which ADR 0061 had replaced without a note in the old record. The note is there now, and code skips a line marked that way.
- **The chip** reads "Unclear: ADR 0015". A tap shows what he asks and what was decided, with Dismiss and "Add ADR 0015", which sends the record along as a reference. Nothing about the clash is sent otherwise: a real call also listed the clashing record as a reference, so code drops a reference that rests only on the words of the clashing request.
- **The week** is one line on Home: tidies, sent as is, undone, median first words, questions answered, left open and dismissed, clashes.

**Differences from the spec above.**

- `tidy_runs` was still empty in the live hub, so the 20 extra real prompts are messages he sent, read once from the same database, read only.
- Restructure moved from medium to low effort (ADR 0061 decision 6). Luka chose it on a question card.
- The Restructure prompt gained "without thinking first" (his longest note took 5 to 10 s in 4 of 6 runs without it) and names "probably" and "I guess" among the words that stay.
- The clean prompt gained two lines: copy pasted code and logs exactly, and write nothing after the trailer. The second fixed a remark the model sometimes added after the JSON.
- Two made-up cases were corrected during the runs, because the expectation was wrong and not the text: a question about a sound was read as one about the flame, and a shortened sentence still carried its condition.

**Not verified.**

- A real iPhone and an iPad. Simulator only.
- Why a Restructure call sometimes waits 1.5 to 3 s before the first word. It comes in clusters, from the model call and not the hub (which adds 10 to 20 ms).
- A note that says the same thing three times with different numbers still makes the model think for over 4 s, with the old prompt and the new one, and the hub then moves on to Haiku.
- How often the chips are wrong in daily use. The 50 requests are made up, and the records are this project's own. The log counts shown and dismissed.
- The gate cannot see a meaning change that has no number, negation or hedge, unless the judge catches it.

## Ledger and ADR changes

| Row | Outcome |
| --- | --- |
| TU01 | Build with a change: clean only, frame by code (slice 1). |
| TU02 | Moved after the build (slice 5). Strategy comparison and A/B rejected. |
| TU03 | Build (slice 1), vocabulary hints in slice 3. |
| TU04 | Build with a change: FTS5 index and a shortlist of 8, no document bodies in the call. Whole-corpus caching rejected (about 800k tokens). |
| TU05 | Rejected: no Messages API key (ki-2026-006, ADR 0051 decision 4b). Sonnet on the subscription instead. |
| TU06 | Rejected: no fixed Task and Requirements shape. "The model adds nothing" is kept. |
| TU07 | Build (slices 1 and 2). |
| TU08 | Build (slice 2). |
| TU09 | Build (slice 4). |
| TU10 | Build last, behind the eval (slice 5). |
| TU11 | Build (slice 1). |
| TU12 | Done for the CLI path on 2026-12-12. Measured again through the server in slice 1. |
| TU13 | Changed: the native app and local whisper already exist. Voice joins the one pipeline (slice 2). |
| TU14 | Parked. Too slow for this speed bar. Reopen for offline use. |
| TU15 | Build (slice 5), vitest only. |

ADR 0061 records decisions 1 to 9 above. ADR 0047 carries a note: decisions 6, 7 and 9 amended, slices 2 and 3 replaced by this plan.

## Slice 1 kickoff (done)

Built on 2026-12-13; the result is in "Slice 1 result" above. Kept for the record.

```text
Build slice 1 of Tidy up v3 (ADR 0061) in luka-ai-hub. Run it on Fable 5.2 at high effort.
First run `git fetch origin` and start the branch from origin/main: the local main on the
Mac can be behind and may not have ADR 0061 yet.

Read AGENTS.md, docs/LESSONS.md,
docs/adr/0061-tidy-up-clean-words-code-frame.md and
docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md first, then
apps/server/src/promptTidy.ts, the /api/prompt/tidy route in apps/server/src/server.ts,
and buildArgs in packages/core/src/adapters/claudeCodeAdapter.ts.

Scope for this PR (server only, no UI):
- Adapter: an AgentRequest option that replaces the system prompt for a side question
  (`--system-prompt`), keeping the sign-in guard, env scrub, `--tools ""`,
  `--strict-mcp-config` and `--no-session-persistence`. Never `--bare`.
- A streaming endpoint (hono streamSSE) next to the current one: events for text deltas,
  the parsed trailer, guard results and done. The current endpoint stays untouched.
- The clean prompt (rules in the plan's Pipeline section) and a trailer parser: one
  sentinel line, then JSON with kind, ambition, refs and questions. Strict parsing with a
  safe fallback (no trailer means text only, kind unknown).
- Guard in code: today's literal and path checks plus negation words (English and
  Serbian) and the 60% length floor. No repair call. Return which sentence to restore.
- Secret masking before the call and unmasking after.
- A local `tidy_runs` table and one row per run. Record usage as `prompt_tidy`.
- Runner order: Claude Sonnet low, Claude Haiku low, Antigravity fast, fail open.
  No first word by 4 s moves on once. Cap the call at 30 s.
- Unit tests for the parser, the guard, masking, the fallback order and the log row.
- A script in ops/ that streams the 10 private prompts through the running hub and
  prints first-word and total times.

Not in this slice: any web or iOS change, the index and references, question chips,
Restructure, removing /api/voice/tidy, the eval.

Stop and report instead of continuing if median first words through the server is over
1.5 s, or the guard fires falsely on more than 2 of the 10 prompts.

Work on a feat/<slug> branch; run typecheck, lint, test and build; open a PR with the
.github template.
```

## Slice 2 kickoff (done)

Paste this into a new Claude Code session in the hub, with the model set to Fable 5.2 and effort high.

```text
Build slice 2 of Tidy up v3 (ADR 0061) in luka-ai-hub: the composer. Run it on Fable 5.2 at
high effort. First run `git fetch origin` and start the branch from origin/main.

Read AGENTS.md, docs/LESSONS.md,
docs/adr/0061-tidy-up-clean-words-code-frame.md and
docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md first ("UI behavior" is the spec,
"Slice 1 result" has the stream protocol). Then apps/server/src/tidy/stream.ts and guard.ts,
the /api/prompt/tidy/stream and /api/prompt/tidy/runs/:id/outcome routes in
apps/server/src/server.ts, apps/web/src/utils/promptTidy.ts,
apps/web/src/components/TidyPanel.tsx, the composer, and the native iOS composer bridge
(postNativeComposerText).

Scope for this PR (web and iOS):
- Stream in place. On press the button shows a pressed state within 100 ms, the box dims
  and becomes read-only, and one status line says "Cleaning" (a spinner only if nothing
  arrives for 3 s). `runner` clears what was streamed, `delta` appends, and `done.text`
  replaces the box content as the final word. Esc or Cancel aborts the request and brings
  back the exact text. `failed_open` leaves the text, shows one plain line and offers Retry.
- Frame row under the box: the kind chip ("Plan · solid") from `trailer`, then guard chips.
  Changing the kind or the ambition re-renders the frame in code from STANCE_LINES and
  AMBITION_LINES, with no model call. A "What gets sent" disclosure shows the exact frame
  text. In the thread the sent message shows Luka's words, with the frame behind a "Frame"
  disclosure. `parsed: false` or kind `unknown` shows a chip that asks for the kind.
- Guard chips with one-tap Restore: a `literal` or `negation` hit puts `sentence` back in
  place of `replaces` (when `replaces` is null, show both and let him choose where). Also
  "Shortened a lot" and the unknown path. Attention colour plus an icon and plain text.
- Original and Tidied toggle that keeps edits to both, Undo, the "you kept typing"
  protection, never auto-send and Send never blocked, all on the new state.
- "Show changes": a read-only view with the removed words struck through.
- Report the outcome to /api/prompt/tidy/runs/:id/outcome (sent_as_is, edited or undone,
  the sent text, chips shown and dropped, restores).
- Voice notes land raw in the box and use the same button. Remove /api/voice/tidy and its
  prompt. Once the composer no longer calls the old /api/prompt/tidy, remove that route and
  the code only it uses (the intent card call, the repair call, the blocking questions);
  keep what the guard and the frame use (STANCE_LINES, AMBITION_LINES, mustKeepTokens,
  extractPaths, checkTidyResult). Update ops/eval-tidy.mjs or say in the PR why it stays.
- iOS: text reaches the native field through postNativeComposerText, batched to about 12
  updates a second. If the field flickers or the caret jumps, iOS shows the status line and
  the text lands whole.
- Accessibility: one live region, streamed words are not announced, one announcement at the
  end ("Tidied. 2 things to check."). Chips are buttons with 44 pt targets.

Not in this slice: the index and references (`refs` stays empty), question chips (ignore
`questions`), Restructure, clash chips, the eval, any change to the clean prompt.

A scratch hub refuses Claude turns until the personal account is confirmed (ADR 0060).
Use `confirmPersonalClaude` in ops/qa/rehearsals/personal-claude.mjs, which Luka allowed
for scratch hubs on this machine. Never run a rehearsal against the live hub.

Done when the craft checks pass at 1440 and 390 px and the iPhone simulator shows no
flicker. A real iPhone run is Luka's check: ask him with a card and say plainly if it was
not done. Stop and ask instead of continuing if the native field flickers and the
land-whole fallback also feels wrong.

Work on a feat/<slug> branch; merge origin/main, run `node ops/qa/checks.mjs`, update this
plan's status, ledger rows TU07, TU08 and TU11, and STATE.md; open a PR with the
.github template and add the slice 3 kickoff at the end of this plan.
```

## Slice 3 kickoff (done)

Paste this into a new Claude Code session in the hub, with the model set to Sonnet 5.5 and effort high.

```text
Build slice 3 of Tidy up v3 (ADR 0061) in luka-ai-hub: grounding. Run it on Sonnet 5.5 at
high effort. Work on your own until the PR is MERGED.

SETUP
Run `git fetch origin` and start `feat/tidy-grounding` from origin/main. Never edit, pull,
switch branch or build in the main checkout: it runs the live hub. In a worktree make
`@luka-ai-hub/*` resolve inside the worktree before you trust typecheck or tests. Unset
GROK_BOT_WEBHOOK_AUTH_HEADER and the GIT_CONFIG_* variables before tests.

READ FIRST
AGENTS.md, docs/LESSONS.md, docs/adr/0061-tidy-up-clean-words-code-frame.md and
docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md ("Pipeline" is the spec for the index,
the pre-pass, the trailer and the frame; "Slice 1 result" has the stream protocol; "Slice 2
result" says how the composer works). Then packages/core/src/brain/brainFts.ts (the pattern
for the index), packages/core/src/tidyFrame.ts, apps/server/src/tidy/ (stream.ts,
cleanPrompt.ts, guard.ts, runsStore.ts), apps/web/src/utils/promptTidy.ts,
apps/web/src/components/composer/TidyRow.tsx and apps/server/src/transcribe.ts.

SCOPE
- `tidy_index`: an FTS5 table per workspace in node:sqlite. One row per tracked file: path,
  title from the H1, ADR number, status from the `- Status:` line, a superseded flag, the
  first paragraph for Markdown. Rebuilt by content hash when files change. Zero-width and
  bidi characters are stripped at index time. Nothing is embedded.
- Pre-pass: an ADR number or a file name he typed is an exact hit and becomes a chip at
  once. Everything else goes to FTS5 for a shortlist of 8 lines (path, title, status) in
  the user turn, marked as data.
- Trailer `refs`: code drops any reference that is not in the shortlist, does not exist or
  is superseded. A superseded match becomes a "superseded" chip.
- Reference chips in the frame row: file or ADR name with an x. "Which one?" when two
  docs match, with the candidates as options. The row keeps at most 3 chips that want a
  tap in view (`tidyChipLayout`); the order is kind, guard, question, reference.
- A References block in the frame, built in code. The frame is rendered for the thread's
  agent at send time: tagged sections for Claude Code, a terser inline form for
  Antigravity and Codex (ADR 0047 decision 3). The client still sends choices, never
  frame text; the server builds it.
- The guard's unknown-path check uses the index.
- Whisper's `--prompt` gets a ranked word list from the index. Test 0, 20 and 100 terms
  and keep the size with the fewest false hits.

Not in this slice: question chips, Restructure, clash chips, the eval, any change to the
clean rules beyond what the shortlist needs, any change to how the box streams.

THE COMPOSER RULES FROM SLICE 2 (keep them)
- Nothing moves. The row's height is reserved from the press. A new chip must fit the
  reserved row or fold into "+N"; it must not make the row or the box taller.
- On iOS the row is drawn by the page above the native bar. A button in it that only
  changes text needs `data-keeps-typing`, or the tap takes the keyboard away.
- Chips are buttons with 44 pt targets, plain words, an icon plus colour, never colour
  alone. One announcement at the end.
- The proof is in ops/qa/scripts/prompt-tidy.mjs (every state at 1440 and 390 px, with a
  pixel comparison), the craft check `tidy-stream`, the simulator test
  `ComposerUITests/test08_tidyUpStreamsInTheField` and the real-call rehearsal
  ops/qa/rehearsals/tidy-composer.mjs. Extend them for the new chips; do not weaken them.
  Build the iPhone app and run the simulator suite after any change in apps/ios or in the
  bridge (`node ops/qa/iphone-sim.mjs`).

ASK LUKA ONLY IF
A choice changes what he sees and the plan does not settle it, or a stop gate fires. Ask
with a question card, recommended option first, and flag any clash with an ADR. Decide
everything else yourself and note it in the PR.

STOP GATE
Stop and ask instead of continuing if more than 1 in 5 picked references is wrong on the
reference cases, if median first words through the server goes over 1.5 s with the
shortlist in the call, or if a craft check fails for a reason in your own change.

SCRATCH HUB
Rehearse against a scratch hub started from your worktree on its own port and HUB_DIR,
never the live one. Confirm the personal Claude account there with `confirmPersonalClaude`
in ops/qa/rehearsals/personal-claude.mjs. The prompts in `.hub/tidy-eval/` are private:
never commit or quote them. Write your own reference cases for the Hub and Rhythm
workspaces, with made-up prompts.

DONE WHEN
"The reading edge ADR" resolves to the right file on the Hub and Rhythm workspaces, a
superseded ADR shows the superseded chip, and first words stay within the budget.

SHIP
Merge origin/main, run `node ops/qa/checks.mjs`, and update this plan's status, ledger
rows TU03 and TU04, and STATE.md (three Done entries, under 2,400 characters). Open the
PR with the .github template and the craft gallery table, run
`gh pr merge --squash --auto --delete-branch`, check `mergeable`, and wait with a
background watch until the state is MERGED. Never force-push, never push main, no paid
API key, never read a token file. If the usage limit gets close, commit, push and write a
short handoff instead of being cut off.

DONE
The PR is MERGED and your leftovers are cleared (scratch hub, scratch files, branch).
Your last message ends with, in this order:
1. The PR link, what was measured (how many reference cases resolved correctly, first
   words with the shortlist, the whisper word-list test), the real check results and what
   is not verified.
2. "Slice 3 is finished. Status: Finalized." or the open moves split into now, next
   session and Luka.
3. For slice 4, on separate lines "Model:" and "Thinking:" (from the plan's model table:
   Sonnet 5.5, high, unless you learned otherwise, then say why), followed by the slice 4
   kickoff prompt in one fenced block, ready to paste. Write that same kickoff at the end
   of the plan in your PR. It must contain this DONE section, adapted to its own slice, so
   every session passes the rule on. The last slice prints no kickoff.

Do not start slice 4.
```

## Slice 4 kickoff (done)

Built on 2026-12-13; the result is in "Slice 4 result" above. Kept for the record.

```text
Build slice 4 of Tidy up v3 (ADR 0061) in luka-ai-hub: question chips and Restructure. Run
it on Sonnet 5.5 at high effort. Work on your own until the PR is MERGED.

SETUP
Run `git fetch origin` and start `feat/tidy-questions` from origin/main. Never edit, pull,
switch branch or build in the main checkout: it runs the live hub. In a worktree make
`@luka-ai-hub/*` resolve inside the worktree before you trust typecheck or tests. Unset
GROK_BOT_WEBHOOK_AUTH_HEADER and the GIT_CONFIG_* variables before tests.

READ FIRST
AGENTS.md, docs/LESSONS.md, docs/adr/0061-tidy-up-clean-words-code-frame.md and
docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md ("Pipeline" and "UI behavior" are the
spec; "Slice 2 result" and "Slice 3 result" say how the composer and the chips work). Then
packages/core/src/tidyFrame.ts, apps/server/src/tidy/ (stream.ts, cleanPrompt.ts, where the
trailer's `questions` are already parsed, guard.ts, grounding.ts),
apps/web/src/utils/promptTidy.ts and apps/web/src/components/composer/TidyRow.tsx.

SCOPE
- Question chips from the trailer (at most 3, each with 2 or 3 options and one default):
  the question and its default, a tap picks another option, "Use defaults" takes them all.
  Nothing blocks Send.
- The frame gains Decided (tapped answers) and Open (untapped questions, and an untapped
  "Which one?" from slice 3), built in code and rendered per agent. The client still sends
  choices, never frame text.
- Restructure: offered at about 150 words or more, one Sonnet call at medium effort that
  groups his points under short headings, merges repeats and adds nothing, streamed the
  same way, checked by the same guard. The Original/Tidied switch gains a third state.

Not in this slice: clash chips, the eval, any change to grounding, any change to the clean
rules beyond what the questions need.

THE COMPOSER RULES FROM SLICES 2 AND 3 (keep them)
- Nothing moves. The row's height is reserved from the press. A new chip must fit the
  reserved row or fold into "+N"; it must not make the row or the box taller.
- At most 3 chips that want a tap are in view (`tidyChipLayout`); the order is kind, guard,
  question, reference, Restructure.
- On iOS the row is drawn by the page above the native bar. A button in it that only
  changes text needs `data-keeps-typing`, or the tap takes the keyboard away.
- Chips are buttons with 44 pt targets, plain words, an icon plus colour, never colour
  alone. One announcement at the end.
- The proof is in ops/qa/scripts/prompt-tidy.mjs (every state at 1440 and 390 px; its mock
  takes `window.__tidyMock.refs`, give it questions the same way), the craft check
  `tidy-stream`, the simulator test `ComposerUITests/test08_tidyUpStreamsInTheField` (its
  tidy answer comes from ops/qa/agy-replay.mjs) and the real-call rehearsals
  ops/qa/rehearsals/tidy-composer.mjs and tidy-refs.mjs. Extend them; do not weaken them.
  Esc with no menu open puts his original back, so a script closes a menu only when one is
  open. Build the iPhone app and run the whole simulator suite after any change in apps/ios
  or in the bridge (`node ops/qa/iphone-sim.mjs`).

ASK LUKA ONLY IF
A choice changes what he sees and the plan does not settle it, or a stop gate fires. Ask
with a question card, recommended option first, and flag any clash with an ADR. Decide
everything else yourself and note it in the PR.

STOP GATE
Stop and ask instead of continuing if median first words through the server goes over 1.5 s,
if the guard or the reference cases get worse (more than 1 in 5 wrong), or if a craft check
fails for a reason in your own change. After release, the plan's own gate is: he dismisses
question chips unanswered on most tidies in the first week (from the log).

SCRATCH HUB
Rehearse against a scratch hub started from your worktree on its own port and HUB_DIR,
never the live one. Confirm the personal Claude account there with `confirmPersonalClaude`
in ops/qa/rehearsals/personal-claude.mjs. The prompts in `.hub/tidy-eval/` are private:
never commit or quote them.

DONE WHEN
Question chips and Restructure both work from the phone with one thumb, Decided and Open
reach the agent, and first words stay within the budget.

SHIP
Merge origin/main, run `node ops/qa/checks.mjs`, and update this plan's status, ledger row
TU09 and STATE.md (three Done entries, under 2,400 characters). Open the PR with the
.github template and the craft gallery table, run
`gh pr merge --squash --auto --delete-branch`, check `mergeable`, and wait with a
background watch until the state is MERGED. Never force-push, never push main, no paid
API key, never read a token file. If the usage limit gets close, commit, push and write a
short handoff instead of being cut off.

DONE
The PR is MERGED and your leftovers are cleared (scratch hub, scratch files, branch).
Your last message ends with, in this order:
1. The PR link, what was measured (first words through the server, the Restructure time
   and what the guard found on it, the reference cases if you touched the clean prompt),
   the real check results and what is not verified.
2. "Slice 4 is finished. Status: Finalized." or the open moves split into now, next
   session and Luka.
3. For slice 5, on separate lines "Model:" and "Thinking:" (from the plan's model table:
   Opus 5.5, high, unless you learned otherwise, then say why), followed by the slice 5
   kickoff prompt in one fenced block, ready to paste. Write that same kickoff at the end
   of the plan in your PR. It must contain this DONE section, adapted to its own slice, so
   every session passes the rule on. The last slice prints no kickoff.

Do not start slice 5.
```

## Slice 5 kickoff (done)

Built on 2026-12-13; the result is in "Slice 5 result" above. Kept for the record.

```text
Build slice 5 of Tidy up v3 (ADR 0061) in luka-ai-hub: the eval, the gate and the clash
chips. Run it on Opus 5.5 at high effort. Work on your own until the PR is MERGED. This is
the last slice.

SETUP
Run `git fetch origin` and start `feat/tidy-eval` from origin/main. Never edit, pull, switch
branch or build in the main checkout: it runs the live hub. In a worktree make
`@luka-ai-hub/*` resolve inside the worktree before you trust typecheck or tests. Unset
GROK_BOT_WEBHOOK_AUTH_HEADER and the GIT_CONFIG_* variables before tests.

READ FIRST
AGENTS.md, docs/LESSONS.md, docs/adr/0061-tidy-up-clean-words-code-frame.md and
docs/ideas/2026-12-12-tidy-up-clean-and-frame-plan.md ("Log and eval set" is the spec,
"Phases" row 5 the bar; the four "Slice N result" sections say what was built and measured).
Then ops/eval-tidy.mjs, ops/tidy-timing.mjs, ops/qa/rehearsals/tidy-refs.mjs and its cases,
apps/server/src/tidy/ (cleanPrompt.ts, stream.ts, guard.ts, questions.ts, grounding.ts,
tidyIndex.ts, runsStore.ts), apps/web/src/utils/promptTidy.ts and
apps/web/src/components/composer/TidyRow.tsx.

SCOPE
- The set: the 10 prompts in `.hub/tidy-eval/`, about 20 more taken from `tidy_runs`, and
  about 15 made-up ones written to attack known failures: negations, numbers and versions,
  self-corrections, Serbian fragments, misheard identifiers, a request that clashes with an
  accepted ADR, a mention of a superseded ADR, pasted code, a secret. Add, from slice 4, a
  doubt he voices (no question chip may settle it) and long notes for Restructure with a
  point said twice and a "before X" that a split sentence must keep.
- Code checks in vitest: no lost literal, no lost negation, no unknown path, length within
  60 to 105% of the original (Restructure has its own floor: decide it from real runs), no
  preamble, sentinel parsed.
- The judge: pairwise, the new prompt version against the previous one, both orders, a flip
  is a tie (ADR 0047 decision 10). One question per failure mode: dropped hedge, added
  requirement, flattened tone. Run it through ops/eval-tidy.mjs. No promptfoo.
- One command that is the gate for any prompt or model change: zero lost literals or
  negations, no net pairwise loss, median first words within 1.5 s. It covers the clean
  prompt and the Restructure prompt.
- The weekly line from the log: sent-as-is rate, undo rate, median first words, and how many
  question chips were answered, left open or dismissed (`outcome_json.questions`).
- Clash chips: a conflict with an accepted decision shows as an "Unclear" chip, never
  resolved silently and never pasted into the prompt. Check them against the set.
- Ledger rows TU02, TU10 and TU15.

Not in this slice: any change to how the box streams, voice, a new engine, anything the
gate has not passed.

THE COMPOSER RULES (keep them, for the clash chip)
- Nothing moves. The row's height is reserved from the press. A new chip fits the reserved
  row or folds into "+N".
- At most 3 chips that want a tap are in view (`tidyChipLayout`); the order is kind, guard,
  clash, question, reference, Restructure.
- Chips are buttons with 44 pt targets, plain words, an icon plus colour, never colour
  alone. A button that only changes text needs `data-keeps-typing`.
- The proof is in ops/qa/scripts/prompt-tidy.mjs (every state at 1440 and 390 px), the craft
  check `tidy-stream`, the simulator tests `ComposerUITests/test08_tidyUpStreamsInTheField`
  and `test09_tidyUpAsksAndRestructures` and the real-call rehearsals in ops/qa/rehearsals/.
  Extend them; do not weaken them. Build the iPhone app and run the whole simulator suite
  after any change in apps/ios or in the bridge (`node ops/qa/iphone-sim.mjs`).

ASK LUKA ONLY IF
A choice changes what he sees and the plan does not settle it, or a stop gate fires. Ask
with a question card, recommended option first, and flag any clash with an ADR. Decide
everything else yourself and note it in the PR.

STOP GATE
Clash chips that are wrong more than 1 in 5 times stay off; say so. Stop and ask instead of
continuing if the current prompts themselves fail the gate (a lost literal or negation), if
median first words is over 1.5 s, or if a craft check fails for a reason in your own change.

PRIVACY
The set holds his real prompts. It stays under `.hub/tidy-eval/`: never commit, quote or
print a prompt or a cleaned text from it or from `tidy_runs`. Read the live hub's database
read only. Every judge call is a real call on the personal subscription: print how many the
gate made.

SCRATCH HUB
Rehearse against a scratch hub started from your worktree on its own port and HUB_DIR,
never the live one. Confirm the personal Claude account there with `confirmPersonalClaude`
in ops/qa/rehearsals/personal-claude.mjs.

DONE WHEN
The gate runs in one command and blocks a deliberately bad prompt.

SHIP
Merge origin/main, run `node ops/qa/checks.mjs`, and update this plan's status, the ADR
status, ledger rows TU02, TU10 and TU15, and STATE.md (three Done entries, under 2,400
characters). Open the PR with the .github template (and the craft gallery table if the
composer changed), run `gh pr merge --squash --auto --delete-branch`, check `mergeable`,
and wait with a background watch until the state is MERGED. Never force-push, never push
main, no paid API key, never read a token file. If the usage limit gets close, commit, push
and write a short handoff instead of being cut off.

DONE
The PR is MERGED and your leftovers are cleared (scratch hub, scratch files, branch).
Your last message ends with, in this order:
1. The PR link, what was measured (the gate's result on the current prompts and on the
   deliberately bad one, how often the clash chips were wrong, first words, how many real
   calls the gate takes), the real check results and what is not verified.
2. "Slice 5 is finished. Status: Finalized." or the open moves split into now, next
   session and Luka.
3. No kickoff: this is the last slice.
```
