Dock and Reply (ADR 0079): code and replay are done. Left for Luka: a two-minute supervised check of dictation into a question, once in the Mac app's Reply and once in a question card on the iPhone, with his own voice and microphone.

The replay (`ops/qa/scripts/dock-replay.mjs`) proves the rest in headless Chrome with the hub's local whisper.cpp and a synthetic voice. Not proven there: the Mac app's native sidebar window and recorder, VoiceOver speech, and a real phone.

On the Mac: fold a project with a waiting question, press its Reply, pick an option, press the microphone, say a sentence that names the project, Stop, check the words, Send. The thread on screen should not move.

On the iPhone: open the question from Home, pick an option, add a spoken note through the message bar's microphone, Send. The receipt should show the pick and the note.
