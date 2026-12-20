Audit 23 ran every automated accessibility check on the simulator and in Chrome. What only a real iPhone and Mac can show is open: VoiceOver by ear, Switch Control and a hardware keyboard. Tick each item below on the device, or note what went wrong.

The automated checks read the accessibility tree; they hear nothing. Use a test project and a fake or idle engine, and never a real merge, push or discard while checking.

**VoiceOver on iPhone (Calm UI on)**
- [ ] Home, a thread, Projects and Changes: the page is named after the screen you are on (the thread's title in a thread), never another thread that needs you (F53).
- [ ] The thread menu: each row is read once, and a swipe moves to the next row, not to the page behind.
- [ ] The inspector sheet and the file viewer: only the sheet is read; nothing from the page behind (F36).
- [ ] Changes' Finish area: "Finish", the branch, Review diff, the commit message, Commit and Discard all… in that order; Discard asks first and focus returns to Discard after Cancel.
- [ ] After closing a sheet, focus lands back on the button that opened it.
- [ ] A PDF with All pages picked: each page chip says whether it is selected.
- [ ] Switch to a healthy thread after one that failed: no hidden "The run failed" is read there (S23).
- [ ] A finished run's notification is announced once, with the thread's name.
- [ ] The tab bar: Home, Thread, Projects read as tabs, the selected one says so, and a long press at the largest text size shows the Large Content Viewer.
- [ ] The quota banner reads its whole sentence, including who still has room.

**Switch Control on iPhone**
- [ ] Item scanning reaches Send, +, the microphone, the tab bar and every Finish button without getting stuck in the page.
- [ ] A sheet holds the scan until it closes.

**Hardware keyboard (iPad or iPhone with a keyboard, and the Mac)**
- [ ] Tab and Shift-Tab move through a thread, the inspector and Finish with a visible ring.
- [ ] Escape closes the open sheet or menu and returns focus to what opened it; ⌘↩ sends review comments.

**Mac with VoiceOver**
- [ ] The window title still shows "Needs you · …" for another thread: this slice changed the page's name on the iPhone only.
- [ ] Narrow and wide windows: the inspector, Changes and Finish read in visual order.
