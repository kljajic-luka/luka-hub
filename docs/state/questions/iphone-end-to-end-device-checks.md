Audit 24 ran the safe journeys on the simulator, in Chrome and in the Mac app's web views; the result is PARTIAL. Only a real iPhone, Safari, the Home Screen web app and the Mac window can close it. Tick each item, or note what went wrong.

Use a test project and a thread on an idle engine. Never a real merge, push or discard, no real family files, and leave attachments and every default as they are: turning anything on is a separate decision. The accessibility items are in `iphone-accessibility-device-checks.md`; this list does not repeat them.

**Exact send (01) on the iPhone app**
- [ ] Type a sentence and tap Send within a second of the last key: the thread shows every word, once, and the box is empty.
- [ ] Same with the keyboard's Return, and once while a reply is still running (it queues, then goes once).

**Timing on a real network (12, 15)**
- [ ] Wi-Fi at home: the sent words appear at once, before the reply starts. Note roughly how long the reply takes to start.
- [ ] Over Tailscale away from home (mobile data): same check; note the start time.
- [ ] Airplane mode while typing: one "Mac unreachable" line, the draft stays, Send waits. Back online: nothing is sent on its own; Send goes once.
- [ ] Airplane mode right after Send: the line says the message is not confirmed; back online the message is in the thread exactly once.
- [ ] Lock the phone mid-reply for a minute, unlock: the thread catches up without a second copy of anything.

**Failed and interrupted actions (16)**
- [ ] Stop a running reply: it stops, the thread says so once, and the next send works.
- [ ] Send to an engine that is not available: Send is held with the reason and who else can take it; nothing goes.

**Theme, rotation and motion**
- [ ] Switch light and dark from Control Center inside a thread: one clean change, no colours fading on their own.
- [ ] Turn the phone in a thread, in the inspector and in Changes: nothing is cut off, the draft and scroll position stay.
- [ ] Reduce Motion on: screens change at once and Soot keeps still; swipes still follow the finger.
- [ ] Haptics on Send and on a finished run feel right, once each.

**History and protections (20, 21, 22)**
- [ ] Reply to an older turn's file: it opens that file at the first change, not another thread's.
- [ ] Comment on a line, then let the agent change the file: the comment stays on its line or offers Move to line N.
- [ ] Changes' Finish area on the test project: Commit, Discard all… and Merge… each ask first; Cancel leaves everything as it was; a second quick tap does nothing twice.

**Attachments consent (18, 19), only on the live hub where they are already on**
- [ ] Photos, Camera and Files on ＋ open the real system picker at once; Cancel adds nothing.
- [ ] A heavy file asks once before sending; Send anyway sends your exact words once (F55).
- [ ] The preview sheet shows what the agent will see; closing it keeps the tray.

**Other surfaces**
- [ ] Safari on the iPhone (not the app): Home, a thread, a send and the unreachable line work; nothing is hidden behind Safari's bars.
- [ ] The Home Screen web app (Add to Home Screen): same as Safari, plus it reopens in the thread you left.
- [ ] Mac app, narrow and wide window: a send, Stop, the inspector and Changes' Finish area; Escape closes what is open.

**Every tucked feature still has a way in**
- [ ] On the iPhone, find each without the Mac: Search, Usage, Settings, Transcript density, Rename and Pin (thread menu), Changes, Files, Auto-runs and Hub update. Each opens from a visible button or menu, not only a gesture.
- [ ] With a "not set up" card on Home, type a draft, scroll Home's list to its end, then tap More tools once with the keyboard up: it opens, and the engine stays the same.
