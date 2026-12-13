---
title: "Playful delight and motion: what makes a pro agent app fun to use and worth returning to"
date: 2026-12-13
area: ux
topic: playful-delight-motion
depth: max
engine: gemini-app/deep-research via grok-gemini
sent_by: claude
thread: 27f0adc5-e032-4418-936c-17d6ae996f65
parent: none
---

# Playful by Default, Quiet When It Counts: Motion, Character and Feel for a Pro AI Agent Workspace (macOS and iOS, late 2026)

A tool used for hours a day can be playful. It works when the play is earned, rare, carries true status and stops by itself. It fails when it decorates, interrupts or repeats. Your best move is to turn the soot ball into the app's status system and give it a small, varied, capped set of ambient behaviours. Spend the big flourishes on two or three real "peak and end" moments: a run finishing while you were away, a question that needs you, and a pull request merging.

## TL;DR

- **The evidence supports earned, rare play, not constant play.** The only published company experiment with a number is Duolingo's. In a January 2022 post on the Duolingo blog, Osman Mansur reported that its streak animations raised the chance that a brand-new learner was still active 7 days later by +1.7%. That is real but small, it comes from a consumer learning app, and it is tied to a milestone rather than to ambient motion. Peer-reviewed work supports the mechanisms: beauty raises perceived usability, and endings dominate memory (peak-end). It also supports the failure mode: Clippy failed because of when it interrupted, not because of how it looked. No controlled study yet shows that a mascot improves a developer tool.
- **Make the character the status layer, and run it on a governor.** Make three changes. First, replace spinners, badges and "running" dots with the character's pose plus one truthful text label. Second, animate at 8 frames per second, drawing only when a frame changes. Third, freeze while you type or read, and route every flourish through one budget (cooldowns, daily caps, randomised variants). Under WCAG 2.2.2, every ambient burst must end within 5 seconds or have a pause control. Your On/Quiet/Off setting is that control.
- **Your first five days:** (1) a flourish governor with local telemetry and an "annoying!" hotkey, (2) a power-safe character scheduler, (3) idle life (blink, glance, sleep, freeze on typing), (4) wait choreography (nothing for 400 ms, then truthful steps), (5) a variable-schedule finish celebration with a "welcome back" moment. Slices 3 and 5 reverse your old "motion only confirms" rule on purpose. Watch them through the annoyance log.

## Key Findings

### 1. Principles for play in a tool used all day

Each principle is graded: **[P]** peer-reviewed, **[C]** published company experiment or first-party write-up, **[O]** practitioner opinion or my inference.

1. **Deep delight first; play cannot paper over latency or bugs.** Nielsen Norman Group separates "surface delight" (animation, microcopy, imagery, sound) from "deep delight", which needs a product that is functional, reliable and usable first.\[1\] It warns that "UI embellishments can only produce surface delight" and that forced surface delight carries brand risk.\[2\] The aesthetic-usability effect is real but limited. Kurosu and Kashimura (CHI 1995, N = 252, 26 ATM layouts) found apparent usability correlated with beauty at r = 0.589, though only before anyone used the system.\[3\] Tractinsky, Katz and Ikar (2000, N = 132) found that aesthetics still shaped usability ratings after use.\[4\] Tuch et al. (2012) found the reverse direction too. *Test:* no flourish may add latency to any action. Measure send-to-render time with and without play enabled; the difference must be 0 ms. [P] + [O]

2. **Play must ride on true state.** Every ambient behaviour maps to something real, or is an idle behaviour that stops when anything real happens. Turnstone's own release note says its agents' "gestures show what they are doing".\[5\] Duolingo animates Duo as a state machine driven by product events.\[6\] Clippy is the counter-example: the Office team surfaced it with "a relatively simple rule-based system".\[7\] Horvitz et al.'s own Lumiere paper says that in the Office Assistant, providing assistance automatically "based on the likelihood that a user may need assistance" was not employed. *Test:* list every animation trigger; each must point to an event or an idle timer. [C] + [P, Swartz 2003 thesis; Baym et al. 2019]

3. **Never interrupt; be ambient and user-initiated.** A 2026 preprint on "agent micro-waits" (Pu et al., University of Toronto and Google DeepMind; N = 16 within-subjects plus 12 interviews; not yet peer-reviewed) reports that people want help during agent waits to be "user-initiated and ambient". They "did not want any interventions that might visually 'pop-up'".\[8\] Raycast's confetti is the model: it fires only when you, or a script you wrote, call it. *Test:* no flourish steals focus, moves the caret, or covers text. [O/preprint] + [C]

4. **Rarity and variation beat intensity: the hundredth-time rule.** Kano's "attractive quality" decays into expectation; Kano wrote about this slide himself in 2001.\[9\] Asana's celebration creatures "don't appear every time you complete a task", and its own forum shows users asking both for *more* and for *slower*.\[10\]\[11\] Duolingo's Lily rig combines 8 head and 8 body animations into 64+ neutral variants in a file under 1 MB.\[12\] *Test:* the same flourish variant never plays twice in a row, and each flourish has a per-hour cap. [C] + [O]

5. **Spend the budget at peaks and ends.** In Kahneman et al.'s 1993 cold-water study, 22 of 32 people (69%) chose to repeat the *longer* painful trial because it ended better.\[13\] Harrison et al. (UIST 2007) found that progress bars with pauses felt longer, while bars that sped up at the end were strongly preferred.\[14\] For you, the end of a run and your return to the app matter more than the middle. [P]

6. **Waits are where motion pays, as long as it stays truthful.** In Harrison, Yeo and Hudson (CHI 2010), a progress bar with backwards-moving, decelerating ribbing was perceived as about 11% shorter: a 5 s plain bar matched a 5.61 s ribbed bar.\[15\] But Claude Code's whimsical spinner verbs ("Flibbertigibbeting", "Clauding", 186 to 187 of them in 2026 builds, by independent counts from the binary) drew a GitHub issue titled "Spinner Status Words feel unprofessional and dismissive". It asks for "a plain description of what's actually happening". *Test:* during any wait longer than 3 s, the visible text names the real step. Flavour text is optional and secondary. [P] + [C]

7. **Humour is optional and never replaces information.** Claude Code added a `spinnerVerbs` setting so users can replace or extend the list.\[16\] Error states get no jokes. *Test:* a "Plain status" toggle removes every flavour line without losing any information. [C]

8. **Motion ends by itself and sleeps when unseen.** WCAG 2.2.2 (Level A) requires a pause, stop or hide mechanism for motion that starts automatically, lasts more than 5 s and runs alongside other content.\[17\] WebKit's own guidance is to "minimize continually animating content".\[18\] Torchbox's measurement on an M1 MacBook found continuous CSS or SVG animation draws "roughly around 200 milliwatts" (100–500 mW across browsers), against "roughly 25mW" for a browser idling on an empty page. *Test:* every ambient burst is 5 s or shorter, then rests on a still frame. Nothing draws while the window is hidden, unfocused or in Low Power Mode. [Standard] + [O, measured]

9. **Judge on day 30, not day 1.** Novelty fades and delighters decay, so the only honest measure of play in a daily tool is how often you turn it off or log annoyance after weeks of use. [O]

### 2. Benchmark: products people call fun

Rows marked † come from general product knowledge or my own inspection, not from sources verified in this research pass. Treat them as hypotheses to confirm by watching the app.

| Product | What it does | How often | What users say | Borrow / avoid |
|---|---|---|---|---|
| **Turnstone** (YC W26) | Since 0.7.0 (27 Sep 2026), agents "appear as Pebbles by default. Their gestures show what they are doing, and you can give them outfits." The release demo shows per-agent labels: "Thinking…", "Searching…", "Writing…". The release card shows "Six Pebbles cheering". 0.6.5 brought "the same lively Agent presence on iPhone".\[19\] Copy is warm and short: "Hey, this is your team!", "See you inside!"\[20\] | Continuous while agents work (inferred from changelog stills and text; I could not play the animation) | Product Hunt: "the cute little agents are a nice touch"; "feels super lightweight compared to other bloated automation tools"\[21\] | **Borrow:** one character per running agent; gesture = status; outfits as low-stakes personalisation; short, friendly copy. **Note:** "seeing great retention" in its changelog has no number.\[19\] |
| **Claude Code** (CLI) | A spinner plus a rotating whimsical gerund (186–187 built in, depending on the build), customisable via `spinnerVerbs` | Every wait | Loved by many; a public issue calls it "unprofessional and dismissive" for production work\[22\] | **Borrow:** personality in the wait. **Avoid:** flavour *instead of* status. Pair a real step with optional flavour. |
| **Raycast** | A built-in Confetti command plus a deeplink; one Raycast engineer wired it to fire after each AI agent response because he "got tired of getting distracted when running AI agents"\[23\]\[24\] | Only when invoked | Developers script it into test runs and agent hooks\[24\] | **Borrow:** celebration as a *notification of completion* for agent work, under user control. |
| **Asana** | Unicorn, narwhal, yeti, phoenix and otter fly across the screen after task completion; opt-in "Show occasional celebrations", plus an "extra delight" hack\[10\]\[25\]\[26\] | Occasional and random; never every time | Teams "erupt into cheers"; others ask them to "go a tiny bit slower"\[11\] | **Borrow:** variable schedule plus user dial. **Avoid:** effects that cross reading areas. A widely copied "20% of completions" and "7–13% more tasks" figure has no primary source.\[27\] |
| **Duolingo** | State-machine characters in Rive; streak-milestone animation; lip-sync; owl widgets that change mood\[28\]\[29\] | Every lesson end; milestones rarer | The +1.7% D7 result from milestone animations (Osman Mansur, Duolingo blog, January 2022) is the only first-party number; guilt-driven nudges are widely mocked | **Borrow:** modular rig for variation; celebrate milestones that are real. **Avoid:** loss aversion, guilt, streak pressure. These do not belong in a work tool. |
| **Clippy** (cautionary) | Animated assistant that offered help unprompted | Frequent and unrequested | 1,148 memes analysed (Baym et al. 2019): "too good at one kind [of intelligence], while lacking in another";\[30\] off by default from Office XP (2001)\[7\] | **Avoid:** unrequested appearances; anything that sits between you and the work.\[31\] |
| Things 3 † | A checkbox completion with a crisp, springy tick and subtle sound; Magic Plus button drag | Every completion | "Feels good" without being cute | **Borrow:** a high-frequency micro-moment that is tiny and physical. |
| Linear † | Near-instant, keyboard-first transitions; little to no decorative motion | Constant | "Fast" is the delight | **Borrow:** speed as deep delight; keyboard actions never animate (you already do this). |
| Arc / Dia † | Playful onboarding, sound and motion; calmer in daily use | Heavy at first, light later | Fondly remembered onboarding | **Borrow:** concentrate theatre in rare moments, such as first run or new thread. |
| Telegram † | Animated stickers and emoji, gesture-driven transitions, generous springs | User-triggered | Seen as the smoothest chat app | **Borrow:** interruptible, gesture-driven sheets with velocity handoff. |
| Family (wallet) † | Fluid shared-element transitions; elements morph rather than cut | Every navigation | Often cited by designers as a "feels alive" reference | **Borrow:** spatial continuity (things come from somewhere and go somewhere). |
| Finch / Headspace † | Pet or character growth tied to self-care; soft characters | Daily | Loved for warmth; Finch's pet growth is a streak in disguise | **Borrow:** seasonal and outfit variety. **Avoid:** growth meters that guilt you. |
| Slack † | Rotating loading messages; the "knock brush" notification sound | Every load; every message | The sound is iconic; loading lines are fondly recalled | **Borrow:** one signature sound, short and distinctive. |
| Apple, iOS 26 and macOS 26 † | Liquid Glass materials; spring-based system motion; Dynamic Island morphing | System-wide | Mixed early reception on legibility | **Borrow:** springs defined by duration and bounce; Dynamic Island as a "living" status surface. |

### 3. Motion storyboard, moment by moment

Shared rules apply to every row. Springs use Apple's duration/bounce model (bounce 0 by default, about 0.15 brisk, about 0.3 noticeable, above 0.4 "too exaggerated for a UI element").\[32\] On the web, generate them as CSS `linear()` easing from a closed-form solver.\[33\] Every movement is interruptible and retargets from current velocity. Keyboard-initiated actions never animate. The character runs at **8 fps (125 ms per frame)** with whole-pixel positions.

| Moment | Trigger | What moves (from → to) | Timing | Haptic (iPhone) | Sound (default) | Reduce Motion | Frequency cap |
|---|---|---|---|---|---|---|---|
| **Send** | Enter or send tap | Bubble renders optimistically and rises from composer to thread (shared element). Character: 1-frame dip (anticipation), 1-frame lift, back to rest | Bubble spring 0.30 s, bounce 0.1; character 3 frames = 375 ms | light impact (existing) | "sent" (off) | Bubble cross-fades in place, 150 ms; character still | Character dip at most once per 10 s |
| **Wait for first word** | Request in flight | 0–400 ms: nothing new. 400 ms on: character eyes go to thread, "thinking" loop. At 3 s: one placeholder line with backwards-decelerating ribbing. At 10 s: character glances at you once. At 30 s: truthful line ("Reading 14 files") | Loop 4 frames, 500 ms; ribbing period 1.2 s | none | none | Placeholder static; text step only | Glance once per wait |
| **Text streams** | Tokens arrive | Only new text at the tail fades in; nothing already rendered moves; auto-scroll only if pinned to bottom; reserved min-height prevents jumps. Character: eyes track the tail (3 quantised positions) | Fade 150 ms (existing) | none | none | Fade kept, at most 100 ms | Eye change at most every 250 ms |
| **Step changes** | Agent tool/step event | Step label cross-fades with a 4 px upward slide; character changes pose | 120 ms label; pose change on next frame | none | none | Cross-fade only | Debounce poses 1.5 s; label at most 1 per 1 s |
| **Agent asks you** | Question or approval event | Character: amber eyes, hand rises with 1 bounce, holds. Mac: if app inactive, Dock badge (bounce once only if you opt in). iPhone: Live Activity and Dynamic Island switch to raised-hand pose | Spring 0.4 s, bounce 0.3, once | custom "knock-knock" (see §6) | "needs you" (on when app unfocused) | Pose change, no bounce | One alert per question; one re-nudge after 5 min, then silence |
| **Finishes** | Run complete | Celebrate pose (12-frame hop, 1.5 s). Rare variant adds a 6-particle sparkle. If you were away, the "welcome back" signature moment plays on return | 12 frames at 8 fps | success (existing) | "done" (on when unfocused) | Single happy still pose | Celebrate only if run ≥ 20 s or you were away; big variant at most 1 per 30 min |
| **Fails** | Error event | Dizzy pose; 3 one-pixel stars orbit once, then stop; no bounce | 1.2 s, then still | warning or error (existing) | none | Dim still pose | No repeat for the same error |
| **Switch threads** | Click or swipe | Content cross-fades with an 8 px slide in sidebar order; character blinks once | 150 ms; spring 0.25 s, bounce 0 | none (selection on long-press only) | none | Instant swap | n/a; keyboard switch = instant |
| **Open sidebar or sheet** | Click, gesture or shortcut | Existing springs; on iPhone, gesture-driven with velocity handoff on release; the character rides the bar edge | Sheet about 0.30 s, bounce 0 | none | none | Fade | n/a |
| **New thread** | ⌘N or + | Composer clears; character "dusts off" (6 frames); empty state shows one greeting line | 750 ms character | none | none | Still | Greeting pool: no repeat within 7 days |
| **Attach file** | Drop or pick | File chip travels from drop point to composer (shared element); character's mittens go up for 2 frames ("catch") | Spring 0.25 s, bounce 0.15 | light impact | none | Chip appears in place | Catch at most 3 per 10 s |
| **Dictate** | Mic on | Character "listening" pose; tufts bob 1 px, quantised to mic level; waveform in bar | Level sampled at 8 Hz | light on start/stop | none | Static listening pose plus level meter | n/a |
| **PR merges** | Merge webhook or event | Signature "flag plant" (see §5) | 2.0 s | custom "merge" (see §6) | "merged" (off) | Still pose with flag | At most 1 big per 30 min; batch merges collapse to one |

### 4. Character behaviour spec

**Role.** One character: the workspace's familiar and narrator, not the face of any one model. Several engines are shown by a 2–4 pixel accessory tint (a scarf or band) per engine: Claude, Codex, Antigravity, other. Concurrent runs appear as 16×16 mini-sprites in the sidebar row of each thread, in the same way Turnstone gives each agent its own Pebble.\[5\] This answers "one or many" without fragmenting identity.

**Carrying status (livelier and quieter).** Remove the spinner, the "running" badge and the step dot. Status becomes pose + one text label + an `aria-live` text equivalent. Per thread, a mini-sprite replaces the coloured status dot. The net count of moving or attention-seeking elements goes *down*.

**States (existing nine kept, plus additions):**

| State | Pose | Loop (frames @ 8 fps) | Exits on |
|---|---|---|---|
| Rest (idle) | Neutral, eyes open | Breath: 2-frame rise and fall across 6 s (existing); blink every 3–7 s, random | Any event |
| Attentive (you are typing) | Eyes on composer, **frozen** | 0 frames (no motion while you type) | 1.5 s after last keystroke |
| Reading (you scrolled within the last 3 s) | Eyes down | Blink only | 3 s of no scroll |
| Thinking / working variants | Eyes look by step type (existing) | 4-frame loop, 500 ms | Step event |
| Typing (agent writing) | Mittens tap (existing) | 2-frame tap, 250 ms | Stream end |
| Needs you | Amber eyes, hand raised (existing) | Hold; 2-frame wave every 20 s, at most 3 times | Your reply |
| Celebrating | Happy eyes, both hands up | 12-frame hop | Auto, 1.5 s |
| Dizzy | Slumped, dim eyes | 1.2 s stars, then still | Next run |
| Sitting (long run) | Sitting, slow breath (existing) | 1 breath per 6 s; slow blink | Run end |
| **Sleeping (new)** | Eyes closed, 1 px "z" | One "z" particle every 2.5 s, 3 s burst then rest | Any input |
| **Listening (new)** | Tufts up | Level-driven 1 px bob | Mic off |

**Ambient life (the part that reverses your old rule).** Every burst is 5 s or shorter, then rests on a still frame, which satisfies WCAG 2.2.2 alongside On/Quiet/Off.
- *Blink:* open → half (1 frame) → closed (1 frame) → half (1 frame) → open; every 3–7 s, random; double-blink 1 time in 6.
- *Glance:* every 20–40 s at rest, look toward the sidebar, the window edge or the cursor for 1.5 s, then back.
- *Fidget:* every 2–4 min at rest, pick one of 8 micro-actions without repeating (tuft wiggle, stretch, yawn, look up, scratch, sway, hop-in-place, mitten wave). Each is 6–16 frames.
- *Notice a long wait:* at 10 s, one glance at you; at 60 s, switch to sitting.
- *Cursor:* eyes follow the pointer only when it is within 120 px of the character and you are not typing, quantised to 3 positions, updated every 250 ms or less often.
- *Night:* between 23:00 and 06:00 local time, fall asleep after 3 min of rest (10 min by day). Never sleep while a run is active.
- *Hard freezes:* typing, scrolling or reading, text selection, window unfocused, document hidden, Low Power Mode, Quiet setting (Quiet keeps state poses but drops all fidgets, glances and particles).

**Effects.** Up to 8 one-pixel particles, each living at most 1 s, drawn in the same canvas. Allowed: sparkle (finish, rare), dust (new thread), stars (dizzy), "z" (sleep), flag (merge). No full-screen effects, and nothing crosses text.

**Growth and surprise (no manipulation).**
- *Yes:* seasonal looks by date (scarf in December, tiny umbrella on the first rainy-day weather check only if you opt in), outfits you choose (Turnstone ships outfits), rare idles (1-in-50 fidget slot), click-the-character easter egg (5 clicks = spin).\[5\]
- *Yes, and earned:* milestones that mark real work, such as a permanent 1 px badge at the 100th merged PR.
- *No:* streaks, loss-aversion copy, a sad character when you have been away, or growth that requires daily use. These are Duolingo's retention mechanics, and they turn a tool into an obligation.\[34\]

**Placement.**
- *Mac:* top edge of the message bar (primary, existing). Optional menu bar extra: a 16×16 template-image head showing state, useful when the app is hidden; off by default. Dock: badge count only; no animated Dock tile by default.
- *iPhone:* message bar edge (primary). Live Activity and Dynamic Island: a static pose frame per state (working, needs you, done, failed) beside the step and elapsed time. A pose swap on each state change reads as alive without continuous animation. Widgets: static current-state pose. Alternate app icons: seasonal heads, chosen manually.

**Pixel-art craft on a 32×32 grid.**
- Animate "on holds", not tweens. Use 8 fps as the base and hold key poses for 2–4 frames. The 60 fps cap on `requestAnimationFrame` in the web view is irrelevant to the character.
- *Squash and stretch:* 1 px only. On landing, use height −1 and width +1 for 1 frame. Anticipation is a 1-frame dip; follow-through is tufts lagging the body by 1 frame.
- *No sub-pixel movement.* Snap to integer pixels and render with `image-rendering: pixelated` at integer scale. Slow motion comes from holding frames, not fractional moves. For a whole-body hop, you may move the *canvas* with a CSS transform in whole device pixels.
- *Tooling comparison:*
  - The **rule-drawn code rig** you have is the best fit for one developer. It gives infinite variants, zero assets and exact state binding. Its limit is expressive, hand-feel moves.
  - **Hand-drawn sprite strips** fill that gap for 6–10 special moves (celebrate, merge, fidgets). Free, open-source editors such as Pixelorama or LibreSprite can export PNG strips. Composite them over the rig.
  - **Rive** has an open-source runtime and a state machine (Duolingo's choice), but it is vector-first and fights a pixel grid.\[6\]
  - **Lottie** in practice needs After Effects, which is paid.
  - *Cheapest good path:* keep the code rig, add a small keyframe table format, and hand-author a few strips. Paid tools are not required for this style.

**Performance.**
- Draw only when the frame index changes; use a `setTimeout` scheduler, not a continuous `requestAnimationFrame` loop. At rest that is about 0.2 draws/s (blinks). Working is 8 draws/s.
- Target 0.5 ms or less per draw and no long tasks.
- Pause on `visibilitychange`, window blur (existing), iOS Low Power Mode and thermal pressure, which the bridge reports from the native shell.
- Budget it with `powermetrics` on the Mac. With the character on and idle, the app's package power should stay within about 10% of character-off, measured against the roughly 25 mW idle-page baseline Torchbox recorded on M1.\[35\]

### 5. Signature moments

1. **"Welcome back" (the end that you remember).**
   - *Trigger:* a run finished while the window was unfocused or the phone locked, and you return within 2 hours.
   - *Sequence:*
     1. On focus, the character (asleep or sitting) wakes: 2-frame eye open.
     2. 1-frame anticipation dip, then a 12-frame celebrate hop.
     3. It holds up a tiny pixel "card" for 1 s while the run's one-line summary pill appears ("Done in 7m: 3 files changed, tests pass").
   - *Haptic:* success, iPhone only, on unlock-and-open.
   - *Sound:* none (you are already looking).
   - *Reduce Motion:* happy still pose plus pill.
   - *Cap:* once per return; if several runs finished, one combined pill ("2 done, 1 needs you").
   - This applies peak-end directly: the end of the experience is what gets remembered.

2. **"Raised hand, everywhere" (needs you).** The same pose appears on every surface at once: the Mac bar edge, the iPhone message bar, the Live Activity, the Dynamic Island compact leading view, and the menu bar extra if enabled. The hand rises with one 0.4 s bounce, and a "knock-knock" haptic and sound play once if the app is unfocused. When you answer anywhere, the hand drops everywhere: 2-frame lower plus a small nod. That "it noticed" moment is the signature. It is useful, so it survives the hundredth time.

3. **"Flag plant" (PR merged).**
   - *Sequence:*
     1. The character hops (anticipation 1 frame, air 3 frames).
     2. It plants a 5×7 px pennant beside itself (3 frames).
     3. An 8-particle burst rises at most 12 px and fades.
     4. The pennant stays for the rest of the session, stacking to at most 3.
   - *Duration:* 2.0 s.
   - *Haptic:* custom "merge" rising triple.
   - *Sound:* "merged", off by default.
   - *Cap:* batch merges collapse into one; big version at most once per 30 min.
   - *Variation:* 4 pennant colours and 3 hop variants, never the same combination twice running.

4. **Optional, low intensity: "First word".** When the first token arrives after a wait of 2 s or more, the character's eyes brighten for 1 frame (lilac to white and back). It is tiny because it happens dozens of times a day. It is the Things-checkbox equivalent for an agent app.

### 6. Sound and haptic set

**Sound (4 sounds; one family, one key, each under 300 ms):**

| Sound | Event | Default | Notes |
|---|---|---|---|
| sent | Send | Off | Softest; 3 pitch variants chosen at random |
| needs you | Question or approval | **On when app unfocused**, off when focused | The one sound worth keeping on, because it carries information |
| done | Run finished | **On when unfocused**, off when focused | 2 variants; longer runs get the warmer one |
| merged | PR merge | Off | The "celebration" sound; opt in |

Rationale: sounds people keep on are the ones that carry information you would otherwise miss (Slack's message sound †). Sound when you are already looking is redundant, so gate by focus.

**Haptics (iPhone).** Keep the existing map. It follows Apple's HIG: system patterns used for their documented meanings, used consistently, complementing visuals, short, optional.\[36\] Add two custom Core Haptics (AHAP) patterns and nothing else:
- *Knock-knock* (needs you): two transients 90 ms apart, intensity 0.6 then 0.8, sharpness 0.5.
- *Merge*: three transients at 0, 90 and 180 ms, intensity 0.4, 0.6, 0.9, sharpness rising 0.3 to 0.7. Sync the audio as Apple did for the Apple Pay check mark.\[37\]
- *Never:* streaming, step changes, thread switches, idle life.
- Keep the rate limit. Custom patterns have their own 30 s cooldown.

**Mac trackpad haptics.** `NSHapticFeedbackManager` feedback is felt only while the user is touching the trackpad (from AppKit behaviour, not verified in this pass). Use `.alignment` only when a dragged attachment snaps into the composer and when a sheet passes its detent during a trackpad gesture. Nothing else.

### 7. Decisions for the owner (recommended option first)

1. **One character or one per engine?** → *One character with per-engine accessory tint, plus mini-sprites per running thread.* Alternative: distinct characters per engine (more charm, more assets, identity split).
2. **Sound default?** → *"needs you" and "done" on only when the app is unfocused; others off.* Alternative: everything off (the current state).
3. **Celebration frequency?** → *Variable: runs of 20 s or more or while away; big variant at most 1 per 30 min.* Alternatives: every finish; never.
4. **Ambient life default?** → *On, with fidgets every 2–4 min.* Alternative: Quiet by default, with life only at rest.
5. **Cursor-following eyes?** → *On within 120 px only.* Alternative: off.
6. **Night sleep by clock?** → *Yes.*
7. **Seasonal looks?** → *Yes, date-based, with opt-out.*
8. **Mac menu bar extra?** → *Off by default, offered in settings.*
9. **Unlock 120 Hz in the Mac web view via WebKit's private preference?** → *Experiment only, not for any App Store build.* The character does not need it.
10. **Streaks or usage milestones?** → *No streaks; work milestones only (merged PRs).*

## Details

### A. What the evidence actually says

**Peer-reviewed findings:**
- *Aesthetic-usability:* Kurosu and Kashimura 1995 (r = 0.589, N = 252);\[3\] Tractinsky's CHI '97 Israeli replication (r = 0.92 in Experiment 1, 0.83 in Experiment 2 with 81 students, and 0.92 in Experiment 3); Tractinsky et al. 2000 (N = 132), where aesthetics shaped post-use usability ratings and actual usability did not.\[4\] Tuch et al. 2012 argues the arrow also runs from usability to beauty.
- *Peak-end:* Kahneman et al. 1993 (69% chose the longer trial with the better ending).\[38\]
- *Perceived wait:* Harrison et al. 2007 (pauses feel longer; acceleration at the end preferred) and 2010 (ribbed backwards-decelerating bars feel about 11% shorter).\[14\]\[39\]
- *Agents:* Swartz's 2003 Stanford thesis (not peer-reviewed) found labels, appearance and behaviour, including obeying social etiquette, shape responses to interface agents.\[40\]\[41\] Baym et al. 2019 analysed 1,148 Clippy memes.\[30\]
- **Gap:** no peer-reviewed controlled study (2018–2026) measures how an animated mascot in a developer or productivity tool affects performance or distraction. The nearest are a 2026 preprint on agent micro-waits (ambient, user-initiated help preferred) and CHI 2026 extended-abstract work on Big Five personalities for coding agents, where "no universal 'best' personality emerged".\[8\]\[42\]

**Company-published:**
- Duolingo: +1.7% 7-day retention for new learners from streak animations, in its own blog (Osman Mansur, January 2022). It has run 600+ streak experiments; in the same January 2022 post, Duolingo reported that allowing up to two Streak Freezes at a time raised the relative number of daily active learners by +0.38%.
- Duolingo's Rive pipeline: modular head and body states, files under 1 MB.\[43\]
- Asana: occasional, opt-in celebrations, and its own account that the unicorn began as an April Fool's joke users loved.\[25\]
- Turnstone: "seeing great retention" with no figure.\[19\]

**Unsourced numbers to ignore:** "mascots drive +40% engagement", "4.5× DAU from Duo",\[44\] and Asana "20% of completions / 7–13% more tasks / neural network" all circulate on marketing blogs with no primary source.

**Pro-tool specific evidence** is thin and mostly behavioural. Developers wire Raycast confetti to agent completions themselves, which shows appetite for completion celebration in agent work.\[23\] The Claude Code spinner-verb issue shows the limit: humour that displaces status reads as dismissive in production work.\[22\]

### B. The hundredth-time problem

From the sources and the principles above, the behaviours that survive repetition are:
- **Tiny and physical** (a 1-frame eye flash, a press scale).
- **Informative** (the raised hand).
- **Rare and earned** (merge flag).
- **Varied from a pool** (fidgets, Duolingo's 64 combinations).
- **User-controlled** (Raycast, the Asana toggle).

What wears out:
- Big effects on every completion.
- Jokes in status text.
- Motion in peripheral vision while you read.
- Anything that delays an action.

The governor in Recommendations encodes this.

### C. Seamlessness and the web view in late 2026

**Perceived speed:**
- Render the sent message optimistically before the network call.
- Show nothing for waits under 400 ms (a spinner that flashes reads as slower).
- Reserve heights so streamed content never shifts what you are reading.
- Preload the last 3 threads' transcripts.
- Never use a full-view spinner.

**Platform features:**
- Safari 26 shipped CSS scroll-driven animations; 26.4 moved them to the compositor thread.\[45\]
- Same-document View Transitions are available, cross-document transitions shipped in 18.2, and 26.2 added `document.activeViewTransition`.\[46\] Use View Transitions for send, attach and thread-switch shared elements.
- Express springs as `linear()` generated from Apple's duration/bounce equations. An open-source project fitted iOS sheets at bounce 0 with about a 0.30 s perceptual duration in 13 `linear()` stops.\[33\]

**Frame rate (a conflict to resolve on your own hardware):**
- WKWebView paces `requestAnimationFrame` near 60 fps by default via the `PreferPageRenderingUpdatesNear60FPSEnabled` preference. Compositor-driven CSS transitions and scrolling can run at the native rate.\[47\]
- One plugin's documentation says Apple removed the cap in macOS 26. A developer measured it still in place on macOS 27.0.1 (60 fps by default, about 120 with the flag off).\[48\]\[49\]
- On iOS, composited CSS animations can reach 120 Hz with the right Info.plist key, but `requestAnimationFrame` stays at 60.\[50\]
- *Implication:* animate UI with CSS transforms and opacity (compositor), not JS loops. The 8 fps pixel character is unaffected either way.

### D. Accessibility and control

**Reduce Motion:**
- Keep fades (existing) and state poses as still frames.
- Remove hops, particles, glances, fidgets and shared-element travel.
- Keep the raised-hand *pose*, because it carries information.

**Photosensitivity:** nothing flashes more than 3 times per second (WCAG 2.3.1), so the "first word" eye flash is a single frame, never repeated within 1 s.

**Pause control:** On/Quiet/Off is the 2.2.2 mechanism. Add a right-click "Quiet for 1 hour" on the character, and automatic Quiet during macOS Focus modes. On iPhone, Focus status is available to apps only with permission. Treat it as a later slice.

## Recommendations

Ranked slices of about a day each. **★ = first 3–5 days. ⟲ = reverses "motion only confirms".**

1. ★ **Flourish governor and local telemetry.**
   - *What changes:* one module through which every non-essential animation, sound and haptic must request permission. It applies a cooldown per flourish, an hourly and daily cap, a "never the same variant twice" rule, global Quiet/Off, and freezes while typing or reading. It logs every fire and suppression to a local file. It adds a global hotkey (for example ⌥⌘X) that logs "annoying" with the last flourish ID.
   - *Checks:* a unit test replays a recorded 8-hour event log ("synthetic day") and asserts at most 6 big celebrations, at most 1 per 30 min, zero flourishes during typing windows, and no repeated variant.
   - *Depends on:* nothing.

2. ★ **Power-safe character scheduler.**
   - *What changes:* draw only on frame change at 8 fps; a `setTimeout` scheduler; pause on hidden, blur, Low Power Mode and thermal state (bridge from the native shell); integer-scale pixelated canvas.
   - *Checks:* the character draws 0.3 times per second or fewer at rest; draw time p95 is 0.5 ms or less; no long tasks over 50 ms attributable to it; package power with character idle is within 10% of character off, measured with `powermetrics` over 60 s.
   - *Depends on:* nothing.

3. ★ ⟲ **Idle life v1.**
   - *What changes:* blink (3–7 s), glance (20–40 s), fidget pool of 8 (2–4 min), sleep (3 or 10 min, by clock), attentive freeze while typing, reading freeze after scroll, cursor eyes within 120 px. Every burst is 5 s or shorter.
   - *Checks:* a Playwright/WebKit test asserts no canvas draw while synthetic keystrokes run; every burst is 5 s or shorter; fidgets never repeat consecutively.
   - *Depends on:* 1, 2.

4. ★ **Wait choreography.**
   - *What changes:* nothing for 400 ms; truthful step label; ribbed placeholder at 3 s; a single "notice" glance at 10 s; sitting at 60 s; a "Plain status" toggle that removes flavour text.
   - *Checks:* no indicator ever appears for waits under 400 ms (test with a mocked 300 ms response); the step text is never empty after 3 s; layout shift in the reading viewport during streaming is 0. Measure with the Layout Instability API in a Chromium build of the same React app, because WebKit does not expose it.
   - *Depends on:* 2.

5. ★ ⟲ **Finish celebration and "Welcome back".**
   - *What changes:* a 12-frame hop; a rare sparkle variant; the welcome-back sequence and combined pill on refocus; gated by run length and the governor.
   - *Checks:* a synthetic day shows celebrations only for runs of 20 s or more or while away; a big variant at most 1 per 30 min; the Reduce Motion snapshot test shows only still poses.
   - *Depends on:* 1–3.

6. **Status consolidation.**
   - *What changes:* remove the spinner, the running badge and the per-thread dots; add 16×16 per-thread mini-sprites; add an `aria-live` text equivalent.
   - *Checks:* a count of animated DOM or canvas elements on screen during a run goes down; VoiceOver announces each state change once.
   - *Depends on:* 2.

7. **Shared-element send and attach (View Transitions).**
   - *What changes:* the bubble rises from the composer; the attachment chip travels to the composer; the 1-frame character dip and catch.
   - *Checks:* send-to-first-paint latency is unchanged (±0 ms against baseline, p95 over 50 sends); the transition is interruptible by a second send; keyboard sends do not animate.
   - *Depends on:* 1.

8. ⟲ **"Raised hand, everywhere".**
   - *What changes:* pose sync to the Live Activity, the Dynamic Island compact view and the optional menu bar extra; knock-knock haptic and sound when unfocused; a hand-drop and nod on reply.
   - *Checks:* one alert per question, with a single re-nudge after 5 min (governor log); the pose clears on all surfaces within 2 s of a reply.
   - *Depends on:* 1, 6.

9. ⟲ **"Flag plant" merge moment.**
   - *What changes:* sprite strip (hand-drawn in a free editor), merge AHAP, optional sound, batch collapse.
   - *Checks:* 5 merges in 1 minute produce 1 celebration; at most 3 pennants are shown.
   - *Depends on:* 1, 2.

10. **Microcopy pools.**
    - *What changes:* greetings by time of day (around 12 per slot, no repeat within 7 days), completions that lead with the result, errors with no humour, optional flavour lines under the true step.
    - *Checks:* a repeat-window unit test; a lint that blocks flavour strings in error components.
    - *Depends on:* 4.

11. ⟲ **Seasonal looks, outfits and easter egg.**
    - *What changes:* date-based accessories, a user-picked outfit, a 1-in-50 rare idle, a 5-click spin.
    - *Checks:* the rare idle's frequency over 10,000 simulated rest periods is between 1.5% and 2.5%.
    - *Depends on:* 3.

12. **120 Hz experiment (Mac, non-App Store build only).**
    - *What changes:* toggle the WebKit preference behind a debug flag.
    - *Checks:* `requestAnimationFrame` rate is measured; power delta is recorded. Keep it only if sheet gestures feel better *and* power stays within budget.
    - *Depends on:* 2.

**Review after day 5 and day 30.** Read the governor log and the annoyance log together. Any flourish with more than one annoyance mark per 50 fires gets its cap halved or is cut.

## Risks and unknowns

- **Peripheral motion while reading is the most likely irritant.** Glances and fidgets sit at the edge of the reading area. Early signal: annoyance-hotkey marks cluster on "glance" or "fidget", or you switch to Quiet within the first week. Mitigation: the reading freeze (slice 3), and longer fidget intervals.
- **Celebrations on bad days.** A run "finishes" but the result is wrong; a hop then feels mocking. Signal: annoyance marks right after "done". Mitigation: celebrate only when the run reports success *and* tests passed if known; otherwise use a neutral nod.
- **Humour decay.** Flavour lines and greetings will feel stale within weeks, as the Claude Code issue shows. Signal: you turn on Plain status. Mitigation: large pools, long no-repeat windows, and make Plain status the default for errors.
- **Notification fatigue across devices.** "Raised hand everywhere" plus sound plus haptic can stack. Signal: you silence the Live Activity or mute the app. Mitigation: governor-level deduplication across devices (one alert per question).
- **Battery and thermals.** A forgotten loop, such as a particle that never ends, will cost power silently. Signal: the `powermetrics` regression check in CI, or Activity Monitor's energy impact rising. Mitigation: the scheduler's draw-count assertion.
- **Web view frame-rate uncertainty.** Sources conflict on whether macOS 26/27 removed the 60 fps `requestAnimationFrame` cap. Measure on your machine before designing anything that depends on it.
- **Evidence gap.** Nothing in the literature proves that a mascot makes a pro tool more pleasant over months. Your own ABAB weeks (play on, Quiet, on, Quiet) with a daily 1–5 rating ("Did I look forward to opening it?") and the annoyance log are the most honest evidence you will get. Treat the first week's delight as novelty, and judge on weeks 3–4.
- **Turnstone specifics are partly inferred.** I could read its changelog, site copy and Product Hunt comments, but I could not play its animations. Frame counts and timings for Pebbles are unknown. Watch the app directly before copying any specific behaviour.

## Sources

1. [6 Ways UX Design Builds Stronger Customer Relationships :: UXmatters](https://www.uxmatters.com/mt/archives/2023/05/6-ways-ux-design-builds-stronger-customer-relationships.php)
2. [A Theory of User Delight: Why Usability Is the Foundation for Delightful Experiences - NN/G](https://www.nngroup.com/articles/theory-user-delight/)
3. [Apparent Usability vs. Inherent Usability Experimental analysis on the determinants of the apparent usability](http://prior.sigchi.org/chi95/Electronic/documnts/shortppr/mk_bdy.htm)
4. [Noam Tractinsky - Research - Aesthetics](https://www.ise.bgu.ac.il/faculty/noam/Research/aesthetics.html)
5. [What’s new in Turnstone](https://myturnstone.ai/changelog)
6. [Engineering Interactive Mascots with Rive's State Machine and Runtime Architecture - DEV Community](https://dev.to/uianimation/engineering-interactive-mascots-with-rives-state-machine-and-runtime-architecture-4e2h)
7. [Why Clippy Failed: Microsoft Office's Paperclip Assistant](https://aayushjain.com/graveyard/clippy)
8. [Too Long to Watch, Too Short to Leave: Designing for Agent Micro-Waits](https://arxiv.org/pdf/2610.27170)
9. [Kano Model Guide (2026): Categories, Survey, Table](https://uxcrush.com/kano-model)
10. [Celebrations revamped: Meet the unicorn's new team - The Asana Blog • Asana](https://blog.asana.com/2016/03/new-celebrations/)
11. [Additional and customizable Asana celebrations - Product Ideas - Asana Community](https://forum.asana.com/t/additional-and-customizable-asana-celebrations/3715)
12. [Duolingo-Style Animation in Mobile Apps 2026 : How It Works and What a Rive Animator Brings to Developers](https://uianimation.medium.com/duolingo-style-animation-in-mobile-apps-2026-how-it-works-and-what-a-rive-animator-brings-to-53f21ab79cbc)
13. [Peak-End Rule: Definition and Examples - UX Pickle](https://uxpickle.com/glossary/peak-end-rule/)
14. [Rethinking the Progress Bar](https://chrisharrison.net/projects/progressbars/ProgBarHarrison.pdf)
15. [The History of the Progress Bar](https://jonathanrreed.com/blog/history-progress-bar/)
16. [Clauding, Recombobulating, and the Funny Little Circle](https://krishnaclouds.github.io/2026/04/01/clauding-and-other-verbs/)
17. [Understanding Success Criterion 2.2.2: Pause, Stop, Hide](https://www.w3.org/WAI/WCAG21/Understanding/pause-stop-hide.html)
18. [How Web Content Can Affect Power Usage](https://webkit.org/blog/8970/how-web-content-can-affect-power-usage/)
19. [Turnstone 0.7.0: Meet Pebbles](https://myturnstone.ai/changelog/0.7.0)
20. [Turnstone AI: A Team of AI Agents on Your Own AI Plan](https://myturnstone.ai/)
21. [Turnstone: Grok Bot alternative that runs on your AI, completely free](https://www.producthunt.com/products/turnstone)
22. [\[Bug Report\] Spinner Status Words feel unprofessional and dismissive · Issue #23430 · anthropics/claude-code · GitHub](https://github.com/anthropics/claude-code/issues/23430)
23. [Petr Nikolaev on X: "🎊 Custom emojis in confetti 🎊 Did a tiny hack in confetti deeplink. Now you can pass "&emojis=" parameter to it to customize it. Up to 6 emojis. Here's inspo for the next AWS outage notification: raycast://extensions/raycast/raycast/confetti?emojis=💻💻🔥🔥 Available in v1… / X](https://x.com/pitnikola/status/1980648136570806517)
24. [til/mac/launch-some-confetti.md at master · jbranchaud/til · GitHub](https://github.com/jbranchaud/til/blob/master/mac/launch-some-confetti.md)
25. [Cause for celebration. Asana’s celebration creatures get a…](https://medium.com/asana-design/cause-for-celebration-dd4cfbb01fa0)
26. [More Unicorns when completing tasks - Ask the Community - Asana Community](https://forum.asana.com/t/more-unicorns-when-completing-tasks/88031)
27. [Spark Joy and Stay Motivated with Asana‘s Celebration Creatures - Greasy Guide](https://www.greasyguide.com/marketing/spark-joy-and-stay-motivated-with-asanas-celebration-creatures/)
28. [Duo the Owl: How Duolingo Uses Its Mascot](https://www.appmascot.ai/blog/duolingo-duo-mascot-review)
29. [world character visemes](https://blog.duolingo.com/world-character-visemes)
30. [Intelligent Failures: Clippy Memes and the Limits of Digital Assistants - Microsoft Research](https://www.microsoft.com/en-us/research/publication/intelligent-failures-clippy-memes-and-the-limits-of-digital-assistants/)
31. [Clippy at 30: Microsoft's Excuses, and the Copilot Warning - Office Watch](https://office-watch.com/2026/microsoft-clippy-history-copilot/)
32. [Physical UX in Angular, from CSS springs to easter eggs on a CV site - DEV Community](https://dev.to/_er2es_/physical-ux-in-angular-from-css-springs-to-easter-eggs-on-a-cv-site-5f73)
33. [improve(ui): mobile sheets move with iOS-style springs, flicks and swipe-to-dismiss by roboclaw-bot · Pull Request #188162 · openclaw/openclaw · GitHub](https://github.com/openclaw/openclaw/pull/188162)
34. [Duolingo's Habit-Forming Reminders: A UX Breakdown](https://www.digia.tech/post/duolingo-habit-forming-reminders-retention-architecture/)
35. [How much power do web assets use?](https://torchbox.com/wagtail-cms-services/blog/how-much-power-do-web-assets-use/)
36. [Haptic Feedback UX: iOS and Android Guidelines](https://www.exodeui.com/learn/haptic-feedback-mobile-ux/)
37. [View in English](https://developer.apple.com/videos/play/wwdc2019/810)
38. [(PDF) When More Pain Is Preferred to Less: Adding a Better End](https://www.academia.edu/106158175/When_More_Pain_Is_Preferred_to_Less_Adding_a_Better_End)
39. [\[PDF\] Faster progress bars: manipulating perceived duration with visual augmentations](https://www.semanticscholar.org/paper/Faster-progress-bars:-manipulating-perceived-with-Harrison-Yeo/6baec2ac838469f40b7533e69fc61c8a527d8920)
40. [Clippy turned 30, and Microsoft still hasn’t learned its lesson](https://www.makeuseof.com/clippy-turned-30-and-microsoft-still-hasnt-learned-its-lesson/)
41. [Why People Hate the Paperclip: Labels, Appearance, Behavior, and Social Responses to User Interface Agents - Jerz's Literacy Weblog (est. 1999)](https://jerz.setonhill.edu/blog/2005/08/25/3662/)
42. [Personality-Driven AI Agents: Operationalizing OCEAN Traits for Human-AI Collaboration in the Coding Domain](https://dl.acm.org/doi/10.1145/3772363.3798372)
43. [Duolingo’s AI-powered Video Call brings Lily to life with Rive](https://rive.app/blog/duolingo-s-ai-powered-video-call-brings-lily-to-life)
44. [The Duolingo Effect: Mascots Drive +40% Engagement](https://ziggle.art/the-duolingo-effect)
45. [CSS scroll-driven: what you can already use with no JS](https://zumkai.com/en/post/css-scroll-driven-animations-no-js)
46. [WebKit Features for Safari 26.2](https://webkit.org/blog/17640/webkit-features-for-safari-26-2/?amp=&amp=)
47. [\[bug\] Runs at only 60fps on macOS. · Issue #13978 · tauri-apps/tauri · GitHub](https://github.com/tauri-apps/tauri/issues/13978)
48. [feat(app): View \> High Refresh Rate lifts WebKit's 60 fps cap (off by default) by YuriiMurha · Pull Request #125 · YuriiMurha/grooviq · GitHub](https://github.com/YuriiMurha/grooviq/pull/125)
49. [tauri-plugin-macos-fps - crates.io: Rust Package Registry](https://crates.io/crates/tauri-plugin-macos-fps)
50. [GitHub - anthonyjuarezsolis/capacitor-high-refresh-rate: Capacitor plugin to unlock 120Hz ProMotion / high refresh rate on iOS WKWebView and Android WebView. Combines CADisplayLink pacing, WebKit private API, and adaptive mode for battery savings. · GitHub](https://github.com/anthonyjuarezsolis/capacitor-high-refresh-rate)
