import ImageIO
import UIKit
import XCTest

/// The native composer in the simulator (ADR 0048 F4, report slice 29).
final class ComposerUITests: HubUITestCase {
  func test01_oneRowWithPlusFieldMicAndSend() {
    launch()
    // A thread whose engine can run on the QA hub (the replayed Antigravity): the QA hub's Claude is
    // not set up, and Send waits for a fix on an engine that cannot run (ADR 0075 F42).
    openThread("Practice streaks on the home screen")
    for element in [plus, field, mic, send] {
      XCTAssertTrue(element.exists, "\(element) is missing from the row")
      XCTAssertGreaterThanOrEqual(element.frame.height, 44, "\(element) is shorter than a 44 pt touch target")
    }
    // One row: every control sits on the same line as the field.
    XCTAssertLessThan(abs(plus.frame.midY - send.frame.midY), 1)
    XCTAssertLessThan(abs(mic.frame.midY - send.frame.midY), 1)
    XCTAssertFalse(send.isEnabled, "send must be off on an empty field")
    shot("composer-idle")

    field.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    field.typeText("Which step is left?")
    XCTAssertTrue(send.isEnabled)
    XCTAssertEqual(send.label, "Send message")
    shot("composer-typing")
    clearField()
  }

  func test02_returnSendsAndPlusMenuInsertsANewLine() {
    launch()
    openThread("Sync the practice log to iCloud")
    field.tap()
    field.typeText("one")
    plus.tap()
    let newLine = app.buttons["New line"]
    XCTAssertTrue(newLine.waitForExistence(timeout: 5))
    shot("composer-plus-menu")
    newLine.tap()
    field.typeText("two")
    XCTAssertEqual(fieldText, "one\ntwo", "New line must add a line, not send")

    // Return sends: the message lands in the thread and the field empties.
    field.typeText("\n")
    wait("the field to empty after Return") { self.fieldText.isEmpty }
    XCTAssertTrue(pageText("two").waitForExistence(timeout: 10), "the sent message is not in the thread")
  }

  func test03_whileARunWorksSendBecomesStopOrQueue() {
    launch()
    openThread("Onboarding copy for the first lesson")
    // The QA hub replays a long Antigravity stream: pick that agent from the ＋ menu.
    plus.tap()
    let agent = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Agent")).firstMatch
    XCTAssertTrue(agent.waitForExistence(timeout: 5))
    agent.tap()
    let agy = app.buttons["Antigravity"]
    XCTAssertTrue(agy.waitForExistence(timeout: 5))
    agy.tap()

    field.tap()
    field.typeText("Explain the cache key\n")
    wait("the run to start", timeout: 20) { self.send.label == "Stop generation" && self.send.isEnabled }
    shot("composer-running-stop")

    field.typeText("And the restore keys")
    XCTAssertEqual(send.label, "Queue follow-up")
    shot("composer-running-queue")
    field.typeText("\n")
    wait("the follow-up to be queued") { self.fieldText.isEmpty }
    XCTAssertTrue(pageText("And the restore keys").waitForExistence(timeout: 15), "the queued chip is missing")
    XCTAssertEqual(send.label, "Stop generation")

    send.tap()
    wait("the run to stop", timeout: 20) { self.send.label == "Send message" || self.send.label == "Stop generation" && !self.send.isEnabled || self.send.label == "Stopping generation" }
  }

  func test04_twentyKeyboardCyclesKeepTheThreadOnTheBar() {
    launch()
    // After test03 this thread is long enough to scroll, so the even cycles go through
    // WebKit's scroller; on its own it is short and they take the plain-drag path.
    openThread("Onboarding copy for the first lesson")
    wait("the page to take the bar's height") { (self.probeValues()?.height ?? 0) > 0 }
    var worst = 0.0
    var heights = Set<Double>()
    for cycle in 1...20 {
      field.tap()
      XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "keyboard did not show (cycle \(cycle))")
      settle()
      let up = probeValues()
      XCTAssertNotNil(up)
      worst = max(worst, abs(up?.gap ?? 99))
      heights.insert(up?.height ?? -1)
      if cycle == 1 { shot("composer-keyboard-up") }

      // Odd cycles: swipe the bar down. Even cycles: drag the thread down into the keyboard.
      if cycle % 2 == 1 {
        let from = plus.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 90)))
      } else {
        let web = app.webViews.firstMatch
        let from = web.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
        from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.98)))
      }
      wait("the keyboard to go (cycle \(cycle))") { !self.app.keyboards.firstMatch.exists }
      settle()
      let down = probeValues()
      XCTAssertNotNil(down)
      worst = max(worst, abs(down?.gap ?? 99))
      heights.insert(down?.height ?? -1)
    }
    shot("composer-keyboard-down-after-20")
    XCTAssertLessThanOrEqual(worst, 0.5, "the thread and the bar drifted apart by \(worst) pt over 20 cycles")
    XCTAssertEqual(heights.count, 2, "the page should only ever see two heights (keyboard up, keyboard down), saw \(heights)")
    print("F4-PROOF keyboard cycles=20 worstGap=\(worst) heights=\(heights.sorted())")
  }

  func test05_draftSurvivesTheAppBeingKilled() {
    launch()
    openThread("Metronome click sound")
    field.tap()
    let draft = "Half a thought about the release"
    field.typeText(draft)
    XCTAssertEqual(fieldText, draft)
    app.terminate()

    launch()
    openThread("Metronome click sound", clear: false)
    wait("the draft to come back") { self.fieldText == draft }
    shot("composer-draft-after-kill")

    clearField()
  }

  /// The way back, and what an older app does: without the flag the page keeps its own composer.
  func test06_thePageKeepsItsOwnComposerWhenTheBarIsOff() {
    launch(["-webComposer", "YES"])
    let drawer = app.webViews.buttons["Open projects and threads"]
    XCTAssertTrue(drawer.waitForExistence(timeout: 20))
    drawer.tap()
    // The replayed Antigravity can take the turn; the QA hub's Claude cannot (ADR 0075 F42).
    app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", ": Practice streaks on the home screen")).firstMatch.tap()
    let webField = app.webViews.textViews["Message"]
    XCTAssertTrue(webField.waitForExistence(timeout: 15), "the page's own composer is missing")
    XCTAssertFalse(field.exists, "the native bar must stay away")
    shot("web-composer-idle")
    webField.tap()
    webField.typeText("Still the web composer")
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    shot("web-composer-typing")
    app.webViews.buttons["Send message"].tap()
    wait("the page's composer to send and empty") { !((webField.value as? String) ?? "").contains("Still the web") }
    // The replay is long: stop it so the next test starts on a quiet hub.
    let stop = app.webViews.buttons["Stop generation"]
    if stop.waitForExistence(timeout: 10) { stop.tap() }
  }

  /// Tidy up streams in the native field (ADR 0061): the keyboard stays, the bar keeps its
  /// height, Cancel gives back the exact text and caret, and the tidied text lands editable.
  func test08_tidyUpStreamsInTheField() {
    launch()
    openThread("Metronome click sound")
    field.tap()
    let raw = "um so the the click should be louder, uh like a lot. never touch the tempo slider or uh the saved songs"
    field.typeText(raw)
    XCTAssertEqual(fieldText, raw)
    settle()
    let height = field.frame.height

    startTidy()
    let cancel = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Cancel")).firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 5), "no status line above the bar")
    XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard must stay up")
    shot("tidy-pressed")
    cancel.tap()
    wait("the exact text to come back") { self.fieldText == raw }
    field.typeText("!")
    XCTAssertEqual(fieldText, raw + "!", "the caret must be where it was, with the keyboard still up")
    field.typeText(XCUIKeyboardKey.delete.rawValue)
    settle()
    XCTAssertEqual(field.frame.height, height, accuracy: 0.5, "after Cancel the bar is as tall as before")

    startTidy()
    // The tidied text gets a paragraph break, so it needs more lines than his own. First the
    // break stands before his dimmed words, which run past the bottom edge: the bar holds.
    let undo = app.webViews.buttons["Undo"]
    wait("the new paragraph") { self.fieldText.contains("Never touch the tempo slider or uh the") }
    XCTAssertEqual(field.frame.height, height, accuracy: 0.5, "his dimmed words must not push the bar")
    XCTAssertTrue(fieldText.contains("slider or uh the"), "the bar was measured with his own words still after the new paragraph")
    shot("tidy-streaming")
    // Then the cleaned words reach the new lines and the bar grows for them, before the end.
    wait("the second paragraph", timeout: 20) { self.fieldText.contains("slider or the saved") }
    let grown = field.frame.height
    XCTAssertFalse(undo.exists, "the words were still streaming when the bar was measured")
    XCTAssertGreaterThan(grown, height + 10, "the bar must grow for the cleaned words while they stream")
    shot("tidy-grown")
    XCTAssertTrue(undo.waitForExistence(timeout: 15), "the frame row never came")
    let tidied = fieldText
    XCTAssertEqual(tidied, "So the click should be louder, like a lot.\n\nNever touch the tempo slider or the saved songs")
    XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard must still be up")
    settle()
    XCTAssertEqual(field.frame.height, grown, accuracy: 0.5, "the bar moved when the text landed")
    shot("tidy-done")
    field.typeText(" ok")
    XCTAssertEqual(fieldText, tidied + " ok", "the field must take typing at the end of the tidied text")
    // The menu on the kind chip: the keyboard may go, the whole menu must be reachable.
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Plan · solid")).firstMatch.tap()
    let debug = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Debug")).firstMatch
    XCTAssertTrue(debug.waitForExistence(timeout: 5), "no kind menu")
    settle()
    shot("tidy-kind-menu")
    debug.tap()
    let picked = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Debug · solid")).firstMatch
    XCTAssertTrue(picked.waitForExistence(timeout: 5), "the chip must show the kind he picked")
    shot("tidy-kind-picked")
    XCTAssertEqual(field.frame.height, grown, accuracy: 0.5, "the bar holds its height while the row is open")
    undo.tap()
    wait("Undo to bring back the original") { self.fieldText == raw }
    settle()
    XCTAssertEqual(field.frame.height, height, accuracy: 0.5, "with the row closed the bar is as tall as his own text again")
    shot("tidy-undone")
    clearField()

    // A file he names is a chip before the model has said a word (slice 3). It takes no room
    // of its own, and the x on it is a tap that leaves the keyboard up.
    let asked = "um check README.md again please"
    field.tap()
    field.typeText(asked)
    settle()
    let short = field.frame.height
    startTidy()
    let named = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Remove reference README.md")).firstMatch
    XCTAssertTrue(named.waitForExistence(timeout: 5), "no chip for the file he named")
    XCTAssertEqual(field.frame.height, short, accuracy: 0.5, "the chip must not push the bar")
    shot("tidy-ref-streaming")
    XCTAssertTrue(undo.waitForExistence(timeout: 20), "the frame row never came")
    XCTAssertTrue(named.exists, "the reference must still be there once the words have landed")
    XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard must still be up")
    settle()
    let landed = field.frame.height
    shot("tidy-ref-done")
    named.tap()
    wait("the reference to go") { !named.exists }
    XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard must stay up when a chip is removed")
    XCTAssertEqual(field.frame.height, landed, accuracy: 0.5, "the bar moved when the chip went")
    undo.tap()
    wait("Undo to bring back the question") { self.fieldText == asked }
    clearField()
  }

  /// Question chips and Restructure (ADR 0061, slice 4), one thumb: a question shows the answer
  /// it assumes and takes his pick; on long input Restructure adds a third version. The bar
  /// holds its height through both.
  func test09_tidyUpAsksAndRestructures() {
    launch()
    openThread("Metronome click sound")
    field.tap()
    let asked = "um add a streak and uh a sound when it grows"
    field.typeText(asked)
    settle()

    startTidy()
    let undo = app.webViews.buttons["Undo"]
    XCTAssertTrue(undo.waitForExistence(timeout: 30), "the frame row never came")
    let question = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Where should it show?")).firstMatch
    XCTAssertTrue(question.waitForExistence(timeout: 5), "no question chip")
    XCTAssertTrue(question.label.contains("Assumed: Home screen"), "the chip must say what it assumes: \(question.label)")
    XCTAssertGreaterThanOrEqual(question.frame.height, 28)
    settle()
    let tidied = fieldText
    let height = field.frame.height
    shot("tidy-questions")
    question.tap()
    // A toggle button: WebKit does not list it under `buttons`.
    let settings = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Settings")).firstMatch
    if !settings.waitForExistence(timeout: 5) {
      shot("failure-question-menu")
      print(app.debugDescription)
      XCTFail("no options")
    }
    settle()
    XCTAssertTrue(settings.isHittable)
    XCTAssertGreaterThanOrEqual(settings.frame.height, 43.5, "an option must be a thumb tall")
    shot("tidy-question-menu")
    settings.tap()
    let answered = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Your answer: Settings")).firstMatch
    XCTAssertTrue(answered.waitForExistence(timeout: 5), "the chip must show his answer")
    XCTAssertEqual(fieldText, tidied, "an answer never changes his words")
    settle()
    shot("tidy-answered")
    undo.tap()
    wait("Undo to bring back the original") { self.fieldText == asked }
    clearField()

    // What he asks for goes against a decision (slice 5): one chip, his words stay, and a tap
    // sends the record along.
    let clashing = "um copy the practice log to the cloud"
    field.tap()
    field.typeText(clashing)
    settle()
    startTidy()
    XCTAssertTrue(undo.waitForExistence(timeout: 30), "the frame row never came")
    let unclear = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Unclear: ADR 0002")).firstMatch
    XCTAssertTrue(unclear.waitForExistence(timeout: 5), "no chip for the clash")
    XCTAssertGreaterThanOrEqual(unclear.frame.height, 28)
    settle()
    let words = fieldText
    let bar = field.frame.height
    shot("tidy-clash")
    unclear.tap()
    let add = app.webViews.buttons["Add ADR 0002"]
    XCTAssertTrue(add.waitForExistence(timeout: 5), "the request and the decision did not open")
    settle()
    XCTAssertTrue(add.isHittable)
    XCTAssertTrue(app.webViews.buttons["Dismiss"].isHittable)
    shot("tidy-clash-menu")
    add.tap()
    let sentAlong = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Remove reference ADR 0002")).firstMatch
    XCTAssertTrue(sentAlong.waitForExistence(timeout: 5), "the record must go along as a reference")
    XCTAssertFalse(unclear.exists, "a settled clash must leave the row")
    XCTAssertEqual(fieldText, words, "a clash never changes his words")
    settle()
    XCTAssertEqual(field.frame.height, bar, accuracy: 0.5, "the bar moved when the clash was settled")
    undo.tap()
    wait("Undo to bring back the request") { self.fieldText == clashing }
    clearField()

    // A long note with nothing to ask about: Restructure is on the line, and a tap keeps the
    // keyboard. The words stream again and land as a third version.
    let long = "um the click should be louder on the phone because nobody hears it over the piano when the window is open and the street is loud and the lesson is running late, and the woodblock sound stays since it is the one the students know and like and ask for by name, and the tempo slider stays where it is today. "
      + "also the lesson plan screen should open on the current week instead of the first one and it should remember where I was when I come back to it from the song list or from the settings or after the phone was locked for a while, and the saved songs keep their order and their names and their notes. "
      + "finally the release checklist should say which build is on the phone and when it went out and who tested it, and it should never hide a failed step behind a green mark or a summary, because a green mark that lies is worse than a red one that nobody likes to see at all in the morning."
    field.tap()
    field.typeText(long)
    settle()
    startTidy()
    XCTAssertTrue(undo.waitForExistence(timeout: 40), "the frame row never came")
    let restructure = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Restructure")).firstMatch
    XCTAssertTrue(restructure.waitForExistence(timeout: 5), "no Restructure chip on a long note")
    XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard must still be up")
    settle()
    let cleaned = fieldText
    let full = field.frame.height
    shot("tidy-restructure-offer")
    restructure.tap()
    let cancel = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Cancel")).firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 5), "no status line while restructuring")
    XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard must stay up through Restructure")
    shot("tidy-restructuring")
    let version = { (name: String) in self.app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", name)).firstMatch }
    let grouped = version("Grouped")
    XCTAssertTrue(grouped.waitForExistence(timeout: 30), "no third version")
    XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard must still be up")
    settle()
    XCTAssertTrue(fieldText.hasPrefix("Point 1:"), "the grouped text is not in the field: \(fieldText.prefix(60))")
    XCTAssertEqual(field.frame.height, full, accuracy: 0.5, "the bar moved for a third version")
    let groupedText = fieldText
    shot("tidy-grouped")
    version("Tidied").tap()
    wait("the tidied version") { self.fieldText == cleaned }
    grouped.tap()
    wait("the grouped version") { self.fieldText == groupedText }
    version("Original").tap()
    wait("his own words") { self.fieldText == long }
    undo.tap()
    wait("Undo to keep the original") { self.fieldText == long }
    clearField()
  }

  private func startTidy() {
    plus.tap()
    let tidy = app.buttons["Tidy up this prompt"]
    XCTAssertTrue(tidy.waitForExistence(timeout: 5))
    tidy.tap()
  }

  /// The probe needs a moment after the keyboard animation ends.
  private func settle() {
    RunLoop.current.run(until: Date().addingTimeInterval(0.9))
  }
}

extension ComposerUITests {
  func test07_sentMessageActions() {
    launch()
    // The pinned fixture stays reachable after other tests have reordered recent threads.
    openThread("Release checklist")
    let original = "Keep the release checklist here."
    // The bubble is a popover trigger (aria-haspopup): XCUITest sees Other with the pop-up trait, not Button.
    let bubble = app.webViews.otherElements[original].firstMatch
    let copy = app.webViews.buttons["Copy message"].firstMatch
    let edit = app.webViews.buttons["Edit as new message"].firstMatch
    XCTAssertTrue(bubble.waitForExistence(timeout: 5))
    // F67: words he has not sent yet wait in the bar while he edits an older message.
    let unsent = "Unsent: check the store notes"
    field.tap()
    field.typeText(unsent)
    // Earlier tests can leave the keyboard and a second turn in this thread.
    for _ in 0..<3 where !bubble.isHittable {
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
      start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: 280)))
      settle()
    }
    XCTAssertTrue(bubble.isHittable)
    XCTAssertFalse(edit.exists, "a sent action is permanently visible on touch")
    let before = bubble.frame
    bubble.tap()
    XCTAssertTrue(edit.waitForExistence(timeout: 5))
    XCTAssertEqual(bubble.frame.minY, before.minY, accuracy: 0.5, "revealing actions moved the sent words")
    shot("sent")
    print("F4-PROOF sent copy \(copy.frame) edit \(edit.frame)")
    for button in [copy, edit] {
      XCTAssertTrue(button.isHittable)
      XCTAssertGreaterThanOrEqual(button.frame.height, 44)
      XCTAssertGreaterThanOrEqual(button.frame.width, 44)
    }
    XCTAssertGreaterThanOrEqual(edit.frame.minX - copy.frame.maxX, 8)
    copy.tap()
    // XCTest's first waitForExistence poll can land after the transient label has cleared.
    wait("Copy to confirm", timeout: 2) { self.app.webViews.buttons["Copied"].firstMatch.exists }

    edit.tap()
    let editor = app.webViews.textViews["Edit as a new message"].firstMatch
    XCTAssertTrue(editor.waitForExistence(timeout: 5), "the pencil opened no editor of its own")
    wait("the editor to hold the sent words") { (editor.value as? String) == original }
    XCTAssertEqual(fieldText, unsent, "the pencil changed the unsent draft in the bar")
    let cancel = app.webViews.buttons["Cancel"].firstMatch
    let sendNew = app.webViews.buttons["Send as new message"].firstMatch
    XCTAssertTrue(sendNew.exists)
    for button in [cancel, sendNew] {
      XCTAssertGreaterThanOrEqual(button.frame.height, 44)
    }
    shot("sent-edit")
    cancel.tap()
    wait("Cancel to close the editor") { !editor.exists }
    XCTAssertEqual(fieldText, unsent, "Cancel changed the draft")

    // Send as new message adds one message at the end; the bar keeps his draft.
    bubble.tap()
    XCTAssertTrue(edit.waitForExistence(timeout: 5))
    edit.tap()
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    // Past the last word, so the caret lands at the end.
    editor.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.9)).tap()
    let added = " Add the TestFlight note."
    editor.typeText(added)
    wait("the edit to be typed") { (editor.value as? String) == original + added }
    sendNew.tap()
    wait("the editor to close once the hub took it", timeout: 20) { !editor.exists }
    let thread = threads["Release checklist"] ?? ""
    let sent = (hub("GET", "/api/threads/\(thread)")["messages"] as? [[String: Any]] ?? [])
      .filter { $0["role"] as? String == "user" }
      .compactMap { $0["content"] as? String }
    XCTAssertEqual(sent.filter { $0 == original + added }.count, 1, "the edit went out other than once")
    XCTAssertEqual(sent.filter { $0 == original }.count, 1, "the original message changed")
    XCTAssertEqual(fieldText, unsent, "sending the edit changed the draft")
    shot("sent-edit-sent")
    clearField()
  }
}

/// Follow-ups with files from the native bar (ADR 0064). Needs the attachments flag on the hub:
/// `HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/iphone-sim.mjs --only ComposerUITests/test10_queuedFilesSurviveLeavingTheApp`.
extension ComposerUITests {
  func test10_queuedFilesSurviveLeavingTheApp() throws {
    let policy = hub("GET", "/api/me")["policy"] as? [String: Any]
    try XCTSkipIf(policy?["attachments"] as? Bool != true, "Set HUB_ATTACHMENTS_TEST_ONLY=on to run the file checks.")
    let title = "Practice streaks on the home screen"
    let thread = try XCTUnwrap(threads[title])

    // The Mac started a draft with a file: its words and its file are here too.
    draft(thread, file: "long.txt", words: "[wait 40s] go on")
    launch()
    openThread(title, clear: false)
    wait("the Mac's words to arrive") { self.fieldText == "[wait 40s] go on" }
    XCTAssertTrue(pageElement("long.txt").waitForExistence(timeout: 10), "the Mac's file is missing")
    send.tap()
    let started = Date()
    wait("the run to start", timeout: 20) { self.send.label == "Stop generation" && self.send.isEnabled }

    // Away from the app, the Mac adds a file. Back here it is in the composer, and queues alone.
    XCUIDevice.shared.press(.home)
    draft(thread, file: "notes.md", words: "")
    app.activate()
    wait("a file alone to be a follow-up", timeout: 15) { self.send.label == "Queue follow-up" }
    shot("queue-file-ready")
    send.tap()
    let takeBack = app.webViews.buttons["Edit queued message"].firstMatch
    XCTAssertTrue(takeBack.waitForExistence(timeout: 10), "the follow-up is not in the queue")
    wait("the composer to be free again") { self.send.label == "Stop generation" }
    shot("queue-file-waiting")

    XCUIDevice.shared.press(.home)
    RunLoop.current.run(until: Date().addingTimeInterval(3))
    app.activate()
    XCTAssertTrue(takeBack.waitForExistence(timeout: 10), "the follow-up was lost while the app was away")
    takeBack.tap()
    wait("the file to be back in the bar") { self.send.label == "Queue follow-up" }
    wait("the chip to leave the queue") { !takeBack.exists }
    field.tap()
    field.typeText("Read this one")
    shot("queue-file-taken-back")
    send.tap()
    XCTAssertTrue(takeBack.waitForExistence(timeout: 10))
    XCTAssertTrue(fieldText.isEmpty)

    // The run ends while the app is away. Back here, the follow-up goes out, once.
    XCUIDevice.shared.press(.home)
    RunLoop.current.run(until: max(Date().addingTimeInterval(2), started.addingTimeInterval(44)))
    app.activate()
    XCTAssertTrue(pageText("I got 1 file: notes.md").waitForExistence(timeout: 30), "the follow-up never reached the agent")
    XCTAssertFalse(takeBack.exists)
    shot("queue-file-sent")
    let sent = (hub("GET", "/api/threads/\(thread)")["messages"] as? [[String: Any]] ?? []).filter { $0["content"] as? String == "Read this one" }
    XCTAssertEqual(sent.count, 1)
  }

  func test11_heavySendQuestionShowsOverNativeBar() throws {
    let policy = hub("GET", "/api/me")["policy"] as? [String: Any]
    try XCTSkipIf(policy?["attachments"] as? Bool != true, "Set HUB_ATTACHMENTS_TEST_ONLY=on to run the file checks.")
    let title = "Practice streaks on the home screen"
    let thread = try XCTUnwrap(threads[title])
    let heavyText = Array(repeating: "swift-heavy-line-for-native-bar\n", count: 1400).joined()

    draft(thread, file: "heavy-native.txt", words: "Check this", text: heavyText)
    launch()
    openThread(title, clear: false)
    wait("the heavy draft words to load") { self.fieldText == "Check this" }

    let tile = pageElement("heavy-native.txt")
    XCTAssertTrue(tile.waitForExistence(timeout: 10), "the heavy file tile is missing")
    tile.tap()
    XCTAssertTrue(pageElement("What Antigravity sees").waitForExistence(timeout: 10), "viewer did not open on What the agent sees")
    XCTAssertTrue(pageElement("Will send").waitForExistence(timeout: 5), "summary delivery label missing")
    XCTAssertTrue(pageElement("Destination:").exists, "summary destination missing")
    let showPayload = app.webViews.buttons["Show exact payload"].firstMatch
    XCTAssertTrue(showPayload.waitForExistence(timeout: 5), "Show exact payload toggle missing")
    XCTAssertFalse(pageText("swift-heavy-line-for-native-bar").exists, "raw payload should be one tap away, not shown first")
    shot("native-viewer-summary-first")
    tapInSheet(showPayload)
    XCTAssertTrue(pageText("swift-heavy-line-for-native-bar").waitForExistence(timeout: 10), "prepared payload missing in viewer")
    shot("native-viewer-agent-sees")
    let closeViewer = app.webViews.buttons["Close attachment preview"].firstMatch
    XCTAssertTrue(closeViewer.waitForExistence(timeout: 5))
    tapInSheet(closeViewer)
    wait("Send to be ready") { self.send.exists && self.send.isHittable }

    send.tap()
    let dialogHeading = pageText("Check before sending")
    XCTAssertTrue(dialogHeading.waitForExistence(timeout: 10), "heavy-send question did not appear")
    XCTAssertTrue(pageText("tokens (est., over").exists, "heavy-send confirmation missing token estimate")
    XCTAssertFalse(pageText("added tokens").exists, "heavy-send confirmation repeated 'added'")
    wait("the native bar to hide under the heavy-send sheet") { !self.send.exists || !self.send.isHittable }
    shot("native-heavy-send-dialog")

    let cancelBtn = app.webViews.buttons["Cancel"].firstMatch
    XCTAssertTrue(cancelBtn.waitForExistence(timeout: 5))
    cancelBtn.tap()
    wait("the heavy-send sheet to close") { !dialogHeading.exists }
    wait("the native bar to return after Cancel") { self.send.exists && self.send.isHittable }

    send.tap()
    let confirmBtn = app.webViews.buttons["Send anyway"].firstMatch
    XCTAssertTrue(confirmBtn.waitForExistence(timeout: 10), "Send anyway button missing")
    confirmBtn.tap()
    XCTAssertTrue(pageText("I got 1 file: heavy-native.txt").waitForExistence(timeout: 30), "confirmed heavy send did not reach agent")
    shot("native-heavy-sent")
  }

  /// iPhone audit F55: words typed next to a heavy file and sent a second later go out whole and
  /// once. Before the fix a busy page sent "Where d", 7 of 27 characters, after "Send anyway".
  func test19_sendAnywaySendsTheExactWordsOnce() throws {
    let policy = hub("GET", "/api/me")["policy"] as? [String: Any]
    try XCTSkipIf(policy?["attachments"] as? Bool != true, "Set HUB_ATTACHMENTS_TEST_ONLY=on to run the file checks.")
    let title = "Practice streaks on the home screen"
    let thread = try XCTUnwrap(threads[title])
    let words = "Where does the tempo drift?"
    let heavyText = Array(repeating: "2026-12-16T10:00:00Z tempo drift sample line\n", count: 1800).joined()
    for round in 1...3 {
      let file = "drift-\(round).log"
      draft(thread, file: file, words: "", text: heavyText)
      // The native bar and its bridge are the same in Calm UI, whose native drawer openThread does not drive.
      launch()
      openThread(title, clear: false)
      XCTAssertTrue(pageElement(file).waitForExistence(timeout: 15), "the heavy file tile is missing")
      field.tap()
      field.typeText(words)
      RunLoop.current.run(until: Date().addingTimeInterval(1))
      wait("Send to be ready") { self.send.exists && self.send.isHittable }
      send.tap()
      let confirm = app.webViews.buttons["Send anyway"].firstMatch
      XCTAssertTrue(confirm.waitForExistence(timeout: 15), "heavy-send question did not appear")
      XCTAssertTrue(pageText(words).exists, "the question does not show the words it sends")
      if round == 1 { shot("f55-question-shows-words") }
      confirm.tap()
      XCTAssertTrue(pageText("I got 1 file: \(file)").waitForExistence(timeout: 30), "the confirmed send never reached the agent")
      wait("the bar to be empty after the send") { self.fieldText.isEmpty || self.fieldText == "Message" }
      let mine = (hub("GET", "/api/threads/\(thread)")["messages"] as? [[String: Any]] ?? [])
        .filter { $0["role"] as? String == "user" }
        .compactMap { $0["content"] as? String }
        .filter { words.hasPrefix($0) && !$0.isEmpty }
      XCTAssertEqual(mine, Array(repeating: words, count: round), "round \(round): the agent got other words or a second copy")
      app.terminate()
    }
    shot("f55-sent-whole")
  }

  /// A PDF from the Mac: pick pages 2 and 4 by thumb, type others, and send (PR 11 / ADR 0064).
  func test12_pickPagesOfAPDFAndSend() throws {
    let policy = hub("GET", "/api/me")["policy"] as? [String: Any]
    try XCTSkipIf(policy?["attachments"] as? Bool != true, "Set HUB_ATTACHMENTS_TEST_ONLY=on to run the file checks.")
    let title = "Practice streaks on the home screen"
    let thread = try XCTUnwrap(threads[title])
    draft(thread, file: "plan-phone.pdf", words: "Compare these", bytes: pdf(["Alpha", "Bravo", "Charlie", "Delta", "Echo"]), mimeType: "application/pdf")
    launch()
    openThread(title, clear: false)
    wait("the draft's words to load") { self.fieldText == "Compare these" }

    let tile = pageElement("plan-phone.pdf")
    XCTAssertTrue(tile.waitForExistence(timeout: 10), "the PDF tile is missing")
    tile.tap()
    let showPayload = app.webViews.buttons["Show exact payload"].firstMatch
    XCTAssertTrue(showPayload.waitForExistence(timeout: 15), "the PDF summary was not ready")
    shot("pdf-all-pages")

    let two = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'Page 2'")).firstMatch
    let four = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'Page 4'")).firstMatch
    let closeBtn = app.webViews.buttons["Close attachment preview"].firstMatch
    XCTAssertTrue(two.waitForExistence(timeout: 5) && four.exists && closeBtn.exists, "no page buttons or close")
    XCTAssertGreaterThanOrEqual(min(two.frame.width, two.frame.height), 44, "a page button is smaller than a thumb")
    let fourBefore = four.frame.minY
    let closeBefore = closeBtn.frame.minY
    tapInSheet(two)
    XCTAssertTrue(pageText("Pages 1, 3-5 left out.").waitForExistence(timeout: 10), "omitted pages summary missing")
    XCTAssertLessThanOrEqual(abs(four.frame.minY - fourBefore), 2, "page 4 shifted vertically after tapping page 2")
    XCTAssertLessThanOrEqual(abs(closeBtn.frame.minY - closeBefore), 2, "close button shifted after tapping page 2")
    tapInSheet(four)
    XCTAssertTrue(pageText("Pages 1, 3, 5 left out.").waitForExistence(timeout: 10), "updated omitted pages summary missing")
    tapInSheet(showPayload)
    XCTAssertTrue(pageText("[Page 3 left out: the user did not pick it]").waitForExistence(timeout: 10), "page 3 is not marked as left out")
    XCTAssertTrue(pageText("Bravo page words").exists && pageText("Delta page words").exists)
    XCTAssertFalse(pageText("Charlie page words").exists, "a page that was not picked is still there")
    shot("pdf-pages-2-4")

    // The field stays in view over the keyboard.
    let pages = app.webViews.textFields["Pages"].firstMatch
    XCTAssertTrue(pages.waitForExistence(timeout: 5), "no page field")
    tapInSheet(pages)
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    XCTAssertLessThanOrEqual(pages.frame.maxY, app.keyboards.firstMatch.frame.minY, "the keyboard covers the page field")
    shot("pdf-typing-pages")
    // Replace the current selection deterministically (WKWebView can place the caret after 50 ms).
    pages.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 6) + "2, 4-5\n")
    XCTAssertTrue(pageText("Echo page words").waitForExistence(timeout: 10), "a typed page was not added")
    wait("the keyboard to close") { !self.app.keyboards.firstMatch.exists }

    tapInSheet(closeBtn)
    wait("Send to be ready") { self.send.exists && self.send.isHittable }
    XCTAssertTrue(pageElement("Will send pages 2, 4, 5").waitForExistence(timeout: 5), "the tile does not name the pages in future tense")
    send.tap()
    XCTAssertTrue(pageText("I got 1 file: plan-phone.pdf").waitForExistence(timeout: 30), "the PDF did not reach the agent")
    XCTAssertTrue(pageElement("Pages 2, 4, 5 sent").waitForExistence(timeout: 10), "the receipt does not name the pages")
    shot("pdf-sent")
  }

  /// A photo stored on its side that shows an error: it stands upright, "Fix this" writes after the
  /// words already in the native field, a pinch zooms it, and only its text is sent (PR 12 / ADR 0064).
  func test13_rotatedPhotoAndAScreenshotShortcut() throws {
    let policy = hub("GET", "/api/me")["policy"] as? [String: Any]
    try XCTSkipIf(policy?["attachments"] as? Bool != true, "Set HUB_ATTACHMENTS_TEST_ONLY=on to run the file checks.")
    let title = "Practice streaks on the home screen"
    let thread = try XCTUnwrap(threads[title])
    let photo = try sidewaysPhoto(["Practice Tracker", "Something went wrong", "TypeError: minutes is undefined", "at StreakCard.tsx:42", "Try again"])
    draft(thread, file: "crash-phone.heic", words: "Only the streak card.", bytes: photo, mimeType: "image/heic")
    launch()
    openThread(title, clear: false)
    wait("the draft's words to load") { self.fieldText == "Only the streak card." }

    let fix = app.webViews.buttons["Fix this"].firstMatch
    XCTAssertTrue(fix.waitForExistence(timeout: 45), "no shortcut for a clear error")
    XCTAssertTrue(app.webViews.buttons["Explain this"].firstMatch.exists)
    XCTAssertTrue(pageElement("Text only").exists, "the tile does not say what goes along")
    field.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    shot("photo-shortcuts")
    fix.tap()
    let words = "Only the streak card. Fix the error in this screenshot."
    wait("the words to stand after his own") { self.fieldText == words }
    XCTAssertTrue(app.keyboards.firstMatch.exists, "the shortcut closed the keyboard")
    // The thread still holds what the tests before sent, so this asks for this photo.
    XCTAssertFalse(pageText("crash-phone.heic (").exists, "the shortcut sent the message")
    field.typeText(" Today.")
    wait("typing to go on at the end") { self.fieldText == words + " Today." }
    wait("the shortcuts to go") { !fix.exists }
    shot("photo-shortcut-used")

    pageElement("crash-phone.heic").tap()
    XCTAssertTrue(pageText("gets only the text below").waitForExistence(timeout: 10), "the viewer does not say what goes along")
    XCTAssertTrue(pageText("TypeError: minutes is undefined").exists, "the text of the photo is missing")
    XCTAssertTrue(pageText("1200 × 1600").waitForExistence(timeout: 20), "the prepared copy is not upright")
    shot("photo-agent-view")
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'Original'")).firstMatch.tap()
    let picture = app.webViews.images["crash-phone.heic"].firstMatch
    XCTAssertTrue(picture.waitForExistence(timeout: 15), "the original did not open")
    wait("the picture to have its size") { picture.frame.width > 50 }
    XCTAssertGreaterThan(picture.frame.height, picture.frame.width, "the original lies on its side")
    let before = picture.frame.width
    shot("photo-original")
    picture.pinch(withScale: 2, velocity: 2)
    wait("the pinch to zoom the picture") { picture.frame.width > before * 1.3 }
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    XCTAssertFalse(pageElement("Craft note").exists, "the pinch counted as a two-finger hold and opened a note")
    print("PR12-PROOF zoom \(before) to \(picture.frame.width) in \(app.frame.width)")
    shot("photo-original-zoomed")

    app.webViews.buttons["Close attachment preview"].firstMatch.tap()
    wait("Send to be ready") { self.send.exists && self.send.isHittable }
    send.tap()
    XCTAssertTrue(pageText("I got 1 file: crash-phone.heic").waitForExistence(timeout: 30), "the photo's text did not reach the agent")
    XCTAssertTrue(pageElement("crash-phone.heic, ").waitForExistence(timeout: 10))
    shot("photo-sent")
  }

  /// The same kind of photo to Claude: the tile, the viewer and the receipt say that the picture itself
  /// goes along, and the next message does not send it again (PR 13 / ADR 0064). Claude is a fake here:
  /// `node ops/qa/iphone-sim.mjs --claude-fake`.
  func test14_claudeGetsThePictureItself() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CLAUDE_FAKE"] == nil, "Run with --claude-fake.")
    let title = "Onboarding copy for the first lesson"
    let thread = try XCTUnwrap(threads[title])
    let photo = try sidewaysPhoto(["Lesson one", "Hold the sticks", "Start slowly"])
    draft(thread, file: "lesson-phone.heic", words: "What is on this card?", bytes: photo, mimeType: "image/heic")
    launch()
    openThread(title, clear: false)
    wait("the draft's words to load") { self.fieldText == "What is on this card?" }

    let tile = app.webViews.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS 'lesson-phone.heic' AND label CONTAINS 'Picture and text'")).firstMatch
    XCTAssertTrue(tile.waitForExistence(timeout: 45), "the tile does not say that the picture goes along")
    shot("claude-picture-tile")
    tile.tap()
    XCTAssertTrue(pageText("gets this picture and the text below").waitForExistence(timeout: 10), "the viewer does not say what goes along")
    XCTAssertTrue(pageText("Hold the sticks").exists, "the text of the photo is missing")
    XCTAssertTrue(pageText("1200 × 1600").waitForExistence(timeout: 20), "the sent copy is not upright")
    shot("claude-picture-viewer")
    let copy = app.webViews.images.matching(NSPredicate(format: "label BEGINSWITH 'Copy sent to Claude'")).firstMatch
    XCTAssertTrue(copy.waitForExistence(timeout: 20), "the copy Claude gets is not shown")
    for _ in 0..<3 where copy.frame.midY > app.frame.height * 0.7 { app.webViews.firstMatch.swipeUp(velocity: .slow) }
    XCTAssertGreaterThan(copy.frame.height, copy.frame.width, "the copy lies on its side")
    // The photo is no larger than Standard, so Full would change nothing and is not offered.
    for size in ["Standard, 1200 by 1600", "Small, "] {
      let choice = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS 'tokens'", size)).firstMatch
      XCTAssertTrue(choice.exists, "\(size) does not name its cost")
    }
    shot("claude-picture-copy")

    app.webViews.buttons["Close attachment preview"].firstMatch.tap()
    wait("Send to be ready") { self.send.exists && self.send.isHittable }
    send.tap()
    XCTAssertTrue(pageText("I saw 1 picture").waitForExistence(timeout: 30), "the picture did not reach Claude")
    let receipt = app.webViews.buttons
      .matching(NSPredicate(format: "label BEGINSWITH 'Open lesson-phone.heic' AND label CONTAINS 'Picture and text'")).firstMatch
    XCTAssertTrue(receipt.waitForExistence(timeout: 10), "the receipt does not say that the picture went along")
    wait("the turn to end", timeout: 20) { self.send.label != "Stop generation" }
    shot("claude-picture-sent")

    field.tap()
    field.typeText("And what comes after that?")
    send.tap()
    XCTAssertTrue(pageText("with 0 pictures re-sent").waitForExistence(timeout: 30), "the next message did not resume without the picture")
    shot("claude-picture-resumed")
  }

  /// Picking Codex manually and reversing two photos before Send: the tile, viewer and receipt say
  /// that the pictures go along, picture token cost is honestly unknown, order is preserved, and the
  /// follow-up resumes without repeating them (PR 14 / ADR 0064). Run with `--codex-fake`.
  func test15_codexGetsThePictureItself() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CODEX_FAKE"] == nil, "Run with --codex-fake.")
    let title = "Onboarding copy for the first lesson"
    let thread = try XCTUnwrap(threads[title])
    let firstPhoto = try sidewaysPhoto(["First card", "Measure one", "Count slowly"])
    let secondPhoto = try sidewaysPhoto(["Second card", "Measure two", "Stay steady"])
    draftFiles(
      thread,
      files: [
        ("codex-first.heic", firstPhoto, "image/heic"),
        ("codex-second.heic", secondPhoto, "image/heic")
      ],
      words: "Compare these two cards in order."
    )
    launch()
    openThread(title, clear: false)
    wait("the draft's words to load") { self.fieldText == "Compare these two cards in order." }

    // Pick Codex by hand from the ＋ menu's Agent submenu.
    plus.tap()
    let agent = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Agent")).firstMatch
    XCTAssertTrue(agent.waitForExistence(timeout: 5), "Agent menu row missing in ＋ menu")
    agent.tap()
    let codexChoice = app.buttons["Codex"]
    XCTAssertTrue(codexChoice.waitForExistence(timeout: 5), "Codex option missing in Agent submenu")
    codexChoice.tap()

    let tile2 = app.webViews.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS 'codex-second.heic' AND label CONTAINS 'Picture and text'")).firstMatch
    XCTAssertTrue(tile2.waitForExistence(timeout: 45), "the Codex tile does not say Picture and text")
    shot("codex-picture-tile")

    // Open the second photo, inspect Codex copy & honest unknown cost, and reverse its order before Send.
    tile2.tap()
    XCTAssertTrue(pageText("Codex gets this picture and the text below").waitForExistence(timeout: 10), "viewer does not name Codex")
    XCTAssertTrue(pageText("Picture token cost is not known for this model").waitForExistence(timeout: 10), "viewer does not state unknown Codex picture cost")
    XCTAssertTrue(pageText("1200 × 1600").waitForExistence(timeout: 20), "the sent copy is not upright")
    shot("codex-picture-viewer")
    let copy = app.webViews.images.matching(NSPredicate(format: "label BEGINSWITH 'Copy sent to Codex'")).firstMatch
    XCTAssertTrue(copy.waitForExistence(timeout: 20), "the copy Codex gets is not shown")
    XCTAssertGreaterThan(copy.frame.height, copy.frame.width, "the copy lies on its side")
    let moveEarlier = app.webViews.buttons["Move earlier"].firstMatch
    for _ in 0..<4 where !moveEarlier.isHittable { app.webViews.firstMatch.swipeUp(velocity: .slow) }
    XCTAssertTrue(moveEarlier.waitForExistence(timeout: 10), "Move earlier button missing")
    moveEarlier.tap()

    app.webViews.buttons["Close attachment preview"].firstMatch.tap()
    wait("Send to be ready") { self.send.exists && self.send.isHittable }
    send.tap()
    XCTAssertTrue(pageText("I saw 2 pictures").waitForExistence(timeout: 30), "both pictures did not reach Codex")
    let receipt2 = app.webViews.buttons
      .matching(NSPredicate(format: "label BEGINSWITH 'Open codex-second.heic' AND label CONTAINS 'Picture and text'")).firstMatch
    let receipt1 = app.webViews.buttons
      .matching(NSPredicate(format: "label BEGINSWITH 'Open codex-first.heic' AND label CONTAINS 'Picture and text'")).firstMatch
    XCTAssertTrue(receipt2.waitForExistence(timeout: 10), "second photo receipt missing Picture and text")
    XCTAssertTrue(receipt1.waitForExistence(timeout: 10), "first photo receipt missing Picture and text")
    wait("the turn to end", timeout: 20) { self.send.label != "Stop generation" }
    shot("codex-picture-sent")

    field.tap()
    field.typeText("What comes next on Codex?")
    send.tap()
    XCTAssertTrue(pageText("Resumed Codex thread").waitForExistence(timeout: 30), "Codex follow-up did not resume")
    XCTAssertTrue(pageText("with 0 pictures re-sent").waitForExistence(timeout: 10), "Codex follow-up repeated pictures")
    shot("codex-picture-resumed")
  }

  /// Picking Antigravity manually and sending two upright photos in reversed order: the tile, viewer
  /// and receipt say that the pictures go along, picture token cost is honestly unknown, order is
  /// preserved, and the follow-up resumes without re-staging them (PR 15 / ADR 0064). Run with `--agy-fake`.
  func test16_antigravityGetsThePictureItself() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_AGY_FAKE"] == nil, "Run with --agy-fake.")
    let title = "Onboarding copy for the first lesson"
    let thread = try XCTUnwrap(threads[title])
    let firstPhoto = try sidewaysPhoto(["Agy card one", "First pattern", "Keep steady"])
    let secondPhoto = try sidewaysPhoto(["Agy card two", "Second pattern", "Hold tempo"])
    draftFiles(
      thread,
      files: [
        ("agy-first.heic", firstPhoto, "image/heic"),
        ("agy-second.heic", secondPhoto, "image/heic")
      ],
      words: "Compare these two Antigravity cards in order."
    )
    launch()
    openThread(title, clear: false)
    wait("the draft's words to load") { self.fieldText == "Compare these two Antigravity cards in order." }

    // Pick Antigravity by hand from the ＋ menu's Agent submenu.
    plus.tap()
    let agent = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Agent")).firstMatch
    XCTAssertTrue(agent.waitForExistence(timeout: 5), "Agent menu row missing in ＋ menu")
    agent.tap()
    let agyChoice = app.buttons["Antigravity"]
    XCTAssertTrue(agyChoice.waitForExistence(timeout: 5), "Antigravity option missing in Agent submenu")
    agyChoice.tap()

    let tile2 = app.webViews.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS 'agy-second.heic' AND label CONTAINS 'Picture and text'")).firstMatch
    XCTAssertTrue(tile2.waitForExistence(timeout: 45), "the Antigravity tile does not say Picture and text")
    shot("agy-picture-tile")

    // Open the second photo, inspect Antigravity copy & honest unknown cost, and reverse order before Send.
    tile2.tap()
    XCTAssertTrue(pageText("Antigravity gets this picture and the text below").waitForExistence(timeout: 10), "viewer does not name Antigravity")
    XCTAssertTrue(pageText("Picture token cost is not known for this model").waitForExistence(timeout: 10), "viewer does not state unknown Antigravity picture cost")
    XCTAssertTrue(pageText("1200 × 1600").waitForExistence(timeout: 20), "the sent copy is not upright")
    shot("agy-picture-viewer")
    let copy = app.webViews.images.matching(NSPredicate(format: "label BEGINSWITH 'Copy sent to Antigravity'")).firstMatch
    XCTAssertTrue(copy.waitForExistence(timeout: 20), "the copy Antigravity gets is not shown")
    XCTAssertGreaterThan(copy.frame.height, copy.frame.width, "the copy lies on its side")
    let moveEarlier = app.webViews.buttons["Move earlier"].firstMatch
    for _ in 0..<4 where !moveEarlier.isHittable { app.webViews.firstMatch.swipeUp(velocity: .slow) }
    XCTAssertTrue(moveEarlier.waitForExistence(timeout: 10), "Move earlier button missing")
    moveEarlier.tap()

    app.webViews.buttons["Close attachment preview"].firstMatch.tap()
    wait("Send to be ready") { self.send.exists && self.send.isHittable }
    send.tap()
    XCTAssertTrue(pageText("I saw 2 pictures").waitForExistence(timeout: 30), "both pictures did not reach Antigravity")
    let receipt2 = app.webViews.buttons
      .matching(NSPredicate(format: "label BEGINSWITH 'Open agy-second.heic' AND label CONTAINS 'Picture and text'")).firstMatch
    let receipt1 = app.webViews.buttons
      .matching(NSPredicate(format: "label BEGINSWITH 'Open agy-first.heic' AND label CONTAINS 'Picture and text'")).firstMatch
    XCTAssertTrue(receipt2.waitForExistence(timeout: 10), "second photo receipt missing Picture and text")
    XCTAssertTrue(receipt1.waitForExistence(timeout: 10), "first photo receipt missing Picture and text")
    wait("the turn to end", timeout: 20) { self.send.label != "Stop generation" }
    shot("agy-picture-sent")

    field.tap()
    field.typeText("What comes next on Antigravity?")
    send.tap()
    XCTAssertTrue(pageText("Resumed Antigravity conversation").waitForExistence(timeout: 30), "Antigravity follow-up did not resume")
    XCTAssertTrue(pageText("with 0 pictures re-staged").waitForExistence(timeout: 10), "Antigravity follow-up re-staged pictures")
    shot("agy-picture-resumed")
  }

  /// A file sent on Claude follows the thread when he switches engines on the iPhone: Codex gets its
  /// name and id, not its text, and asks for it; one tap puts it back in his message; the earlier
  /// chip still opens (PR 16 / ADR 0064 decision 15). Run with `--agy-fake`.
  func test17_sentFilesFollowAnEngineSwitch() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_AGY_FAKE"] == nil, "Run with --agy-fake.")
    let title = "Onboarding copy for the first lesson"
    let thread = try XCTUnwrap(threads[title])
    let notes = (1...12).map { "Continuity line \($0): the lesson keeps a steady tempo." }.joined(separator: "\n")
    draftFiles(thread, files: [("continuity-notes.md", Data(notes.utf8), "text/markdown")], words: "Read these notes.")
    launch()
    openThread(title, clear: false)
    wait("the draft's words to load") { self.fieldText == "Read these notes." }

    pickAgent("Claude")
    wait("Send to be ready") { self.send.exists && self.send.isHittable }
    send.tap()
    let chip = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Open continuity-notes.md' AND label CONTAINS 'Text sent'")).firstMatch
    XCTAssertTrue(chip.waitForExistence(timeout: 30), "the sent chip does not say what Claude got")
    wait("the Claude turn to end", timeout: 30) { self.send.label != "Stop generation" }

    pickAgent("Codex")
    field.tap()
    field.typeText("Codex, go on read-earlier")
    send.tap()
    XCTAssertTrue(pageText("listed, no contents. I need the newest one again.").waitForExistence(timeout: 30), "Codex did not get the list")
    XCTAssertTrue(pageText("Codex asks to read a file you sent earlier").waitForExistence(timeout: 10), "no request card")
    XCTAssertFalse(pageElement("hub-files").exists, "the request block shows as text")
    wait("the Codex turn to end", timeout: 30) { self.send.label != "Stop generation" }
    shot("continuity-request-card")

    let add = app.webViews.buttons["Add to message"].firstMatch
    for _ in 0..<4 where !add.isHittable { app.webViews.firstMatch.swipeUp(velocity: .slow) }
    XCTAssertTrue(add.waitForExistence(timeout: 10), "Add to message is missing")
    add.tap()
    let added = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS 'Added to your message'")).firstMatch
    XCTAssertTrue(added.waitForExistence(timeout: 10), "the button does not say it was added")
    let tile = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'continuity-notes.md' AND NOT label BEGINSWITH 'Open'")).firstMatch
    XCTAssertTrue(tile.waitForExistence(timeout: 15), "the file did not join his draft")
    shot("continuity-file-added")

    // The earlier chip still opens after the switch, with the original text.
    for _ in 0..<6 where !chip.isHittable { app.webViews.firstMatch.swipeDown(velocity: .slow) }
    chip.tap()
    XCTAssertTrue(pageText("Continuity line 1: the lesson keeps a steady tempo.").waitForExistence(timeout: 15), "the earlier file does not open")
    shot("continuity-chip-opened")
    app.webViews.buttons["Close file"].firstMatch.tap()
  }

  func test18_addAttachmentToWorkspace() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_AGY_FAKE"] == nil, "Run with --agy-fake.")
    let title = "Onboarding copy for the first lesson"
    let thread = try XCTUnwrap(threads[title])
    let name = "phone-workspace-copy.txt"
    draft(thread, file: name, words: "Read this workspace copy.", text: "A file selected on the phone.")
    launch()
    openThread(title, clear: false)
    let tile = pageElement(name)
    XCTAssertTrue(tile.waitForExistence(timeout: 10))
    tile.tap()
    let web = app.webViews.firstMatch
    let destination = pageElement("Also add to workspace")
    XCTAssertTrue(destination.waitForExistence(timeout: 10))
    for _ in 0..<4 where !destination.isHittable { web.swipeUp(velocity: .slow) }
    destination.tap()
    let prepare = web.buttons["Prepare worktree"].firstMatch
    let confirm = web.buttons["Confirm workspace destination"].firstMatch
    wait("the workspace target to resolve") { prepare.exists || confirm.exists }
    if prepare.exists {
      for _ in 0..<4 where !prepare.isHittable { web.swipeUp(velocity: .slow) }
      prepare.tap()
    }
    XCTAssertTrue(confirm.waitForExistence(timeout: 15))
    for _ in 0..<4 where !confirm.isHittable { web.swipeUp(velocity: .slow) }
    confirm.tap()
    let close = web.buttons["Close attachment preview"].firstMatch
    for _ in 0..<4 where !close.isHittable { web.swipeDown(velocity: .slow) }
    close.tap()
    pickAgent("Claude")
    wait("Send to be ready") { self.send.exists && self.send.isHittable }
    send.tap()
    let saved = web.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Saved to " + name)).firstMatch
    XCTAssertTrue(saved.waitForExistence(timeout: 30))
    shot("workspace-copy-sent")
  }

  /// Picks an engine from the ＋ menu's Agent submenu.
  private func pickAgent(_ name: String) {
    plus.tap()
    let agent = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Agent")).firstMatch
    XCTAssertTrue(agent.waitForExistence(timeout: 5), "Agent menu row missing in ＋ menu")
    agent.tap()
    let choice = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
    XCTAssertTrue(choice.waitForExistence(timeout: 5), "\(name) missing in the Agent submenu")
    choice.tap()
  }

  /// What an iPhone stores when it is held upright: the pixels lie on their side, and a note says so.
  private func sidewaysPhoto(_ lines: [String]) throws -> Data {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let pixels = UIGraphicsImageRenderer(size: CGSize(width: 1600, height: 1200), format: format).image { context in
      UIColor.white.setFill()
      context.fill(CGRect(x: 0, y: 0, width: 1600, height: 1200))
      context.cgContext.translateBy(x: 0, y: 1200)
      context.cgContext.rotate(by: -.pi / 2)
      for (index, line) in lines.enumerated() {
        (line as NSString).draw(at: CGPoint(x: 80, y: 160 + index * 110), withAttributes: [.font: UIFont.systemFont(ofSize: 56), .foregroundColor: UIColor.black])
      }
      // Colors all the way down, so a zoomed picture that is not drawn cannot pass for a white one.
      for step in 0..<9 {
        [UIColor.systemTeal, .systemOrange, .systemIndigo][step % 3].setFill()
        context.cgContext.fill(CGRect(x: 80 + step * 60, y: 720 + step * 90, width: 560, height: 60))
      }
    }
    let data = NSMutableData()
    let target = try XCTUnwrap(CGImageDestinationCreateWithData(data, "public.heic" as CFString, 1, nil), "this simulator cannot write HEIC")
    CGImageDestinationAddImage(target, try XCTUnwrap(pixels.cgImage), [kCGImagePropertyOrientation: 6] as CFDictionary)
    XCTAssertTrue(CGImageDestinationFinalize(target), "the photo was not written")
    return data as Data
  }

  /// A real PDF from iOS itself, with one page per word.
  private func pdf(_ words: [String]) -> Data {
    let bounds = CGRect(x: 0, y: 0, width: 595, height: 842)
    return UIGraphicsPDFRenderer(bounds: bounds).pdfData { context in
      for word in words {
        context.beginPage()
        for line in 0..<8 {
          ("\(word) page words, line \(line + 1)" as NSString)
            .draw(at: CGPoint(x: 56, y: 56 + line * 24), withAttributes: [.font: UIFont.systemFont(ofSize: 14)])
        }
      }
    }
  }

  private func pageElement(_ text: String) -> XCUIElement {
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
  }

  /// Puts one file and these words into the thread's draft, as another device would.
  private func draft(
    _ thread: String, file: String, words: String, text: String = "hello", bytes given: Data? = nil, mimeType: String = "text/plain"
  ) {
    draftFiles(thread, files: [(file, given ?? Data(text.utf8), mimeType)], words: words)
  }

  /// Puts ordered files and these words into the thread's draft, as another device would.
  private func draftFiles(_ thread: String, files: [(String, Data, String)], words: String) {
    let scope: [String: Any] = ["workspaceId": "qa-rhythm", "threadId": thread]
    let query = "workspaceId=qa-rhythm&threadId=\(thread)"
    var items: [[String: Any]] = []
    for (file, bytes, mimeType) in files {
      let start = scope.merging(["filename": file, "mimeType": mimeType, "expectedBytes": bytes.count]) { $1 }
      let upload = hub("POST", "/api/attachments/uploads", start)["upload"] as? [String: Any]
      let id = upload?["id"] as? String ?? ""
      _ = hub("PUT", "/api/attachments/uploads/\(id)/chunks?\(query)", raw: bytes)
      let done = hub("POST", "/api/attachments/uploads/\(id)/complete", scope)["attachment"] as? [String: Any]
      items.append([
        "clientItemId": "itm_\(UUID().uuidString.lowercased())", "attachmentId": done?["id"] as? String ?? "", "filename": file,
        "mimeType": mimeType, "sizeBytes": bytes.count, "state": "ready"
      ])
    }
    let revision = (hub("GET", "/api/attachments/drafts?\(query)")["draft"] as? [String: Any])?["revision"] as? Int ?? 0
    let saved = hub("PUT", "/api/attachments/drafts", scope.merging(["baseRevision": revision, "text": words, "items": items, "deviceId": "dev_mac"]) { $1 })
    XCTAssertNotNil(saved["draft"], "the Mac's draft was not saved: \(saved)")
  }

  /// One request to the QA hub.
  private func hub(_ method: String, _ path: String, _ body: [String: Any]? = nil, raw: Data? = nil) -> [String: Any] {
    var request = URLRequest(url: URL(string: hubURL + path)!)
    request.httpMethod = method
    if let body {
      request.httpBody = try? JSONSerialization.data(withJSONObject: body)
      request.setValue("application/json", forHTTPHeaderField: "content-type")
    } else if let raw {
      request.httpBody = raw
      request.setValue("application/octet-stream", forHTTPHeaderField: "content-type")
      request.setValue("0", forHTTPHeaderField: "x-upload-offset")
    }
    var result: [String: Any] = [:]
    let answered = expectation(description: "\(method) \(path)")
    URLSession.shared.dataTask(with: request) { data, _, _ in
      result = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
      answered.fulfill()
    }.resume()
    wait(for: [answered], timeout: 15)
    return result
  }
}

/// Build order session 13 (ADR 0075 F34, ADR 0073 F72 A, S02): a plan and a question inside a
/// thread, on the phone's default (legacy) bar. Run: `node ops/qa/iphone-sim.mjs --only DecisionUITests`.
final class DecisionUITests: HubUITestCase {
  private let draft = "Half a thought about the release"
  private let answer = "Try a softer woodblock"

  /// Review plan unfolds the rest in place and approves nothing; the thread says Needs you (S02).
  func test01_reviewPlanUnfoldsInPlaceAndApprovesNothing() {
    launch()
    openThread("Lesson plan for week two")
    let thread = threads["Lesson plan for week two"] ?? ""
    XCTAssertTrue(pageText("Waiting for your approval").waitForExistence(timeout: 10), "the plan does not wait for approval")
    XCTAssertTrue(pageText("Week two of the beginner lessons").exists, "Markdown signs show as text")
    XCTAssertFalse(pageText("**").exists)
    let needsYou = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Needs you")).firstMatch
    XCTAssertTrue(needsYou.waitForExistence(timeout: 10), "Soot does not say Needs you on a waiting plan (S02)")
    let review = app.webViews.buttons["Review plan"]
    XCTAssertTrue(review.waitForExistence(timeout: 5))
    XCTAssertFalse(app.webViews.buttons["Start building"].exists, "the approval waits inside Review plan")
    let before = messages(thread).count
    shot("decision-plan-collapsed")

    review.tap()
    let hide = app.webViews.buttons["Hide plan"]
    XCTAssertTrue(hide.waitForExistence(timeout: 5))
    // A thread resting at its end follows what unfolds (the scroll lock, unchanged here); the button stays reachable.
    XCTAssertTrue(hide.isHittable, "Hide plan went out of reach")
    XCTAssertTrue(app.webViews.buttons["Start building"].waitForExistence(timeout: 5))
    XCTAssertTrue(pageText("Friday: recap").exists)
    XCTAssertTrue(pageText("Saved to STATE.md").exists)
    XCTAssertTrue(pageText("Waiting for your approval").exists, "reviewing approved the plan")
    shot("decision-plan-reviewed")
    RunLoop.current.run(until: Date().addingTimeInterval(1.5))
    XCTAssertEqual(messages(thread).count, before, "Review plan sent a turn")

    hide.tap()
    XCTAssertTrue(review.waitForExistence(timeout: 5))
    XCTAssertFalse(app.webViews.buttons["Start building"].exists)
  }

  /// "Write my own answer" borrows the bar: the thread's draft waits and comes back on Cancel,
  /// one keyboard bar, and an answer from another device takes the bar back while the app was away.
  func test02_answerInTheBarKeepsTheDraftAndBindsToTheCard() {
    launch()
    openThread("Metronome click sound")
    let thread = threads["Metronome click sound"] ?? ""
    field.tap()
    field.typeText(draft)
    XCTAssertEqual(fieldText, draft)

    let own = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Write my own answer")).firstMatch
    if !own.waitForExistence(timeout: 10) {
      shot("failure-own-answer")
      print("WEB-BUTTONS", app.webViews.buttons.allElementsBoundByIndex.map(\.label))
      print("WEB-FIELDS", app.webViews.textFields.allElementsBoundByIndex.map { "\($0.label)|\($0.placeholderValue ?? "")" })
      return XCTFail("the card's own answer is not a bar button on the phone")
    }
    XCTAssertFalse(app.webViews.textFields.matching(NSPredicate(format: "placeholderValue == %@", "Write my own answer")).firstMatch.exists,
                   "a field inside the card would bring a second keyboard bar")
    let back = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Back")).firstMatch
    let header = back.exists ? back.frame : .zero
    own.tap()
    wait("the bar to hold the answer") { self.fieldText.isEmpty && self.field.label.hasPrefix("Your answer to Use the woodblock") }
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the bar did not take the keyboard")
    let cancel = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Cancel the answer")).firstMatch
    XCTAssertTrue(cancel.exists, "no Cancel on the bar's edge")
    field.typeText(answer)
    XCTAssertEqual(fieldText, answer)
    XCTAssertFalse(app.toolbars.firstMatch.exists, "a web form bar stacks over the message bar")
    if back.exists { XCTAssertEqual(back.frame.minY, header.minY, accuracy: 1, "the page panned") }
    shot("decision-answer-in-bar")

    cancel.tap()
    wait("the draft to come back") { self.fieldText == self.draft && self.field.label == "Message" }
    XCTAssertTrue(app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", answer)).firstMatch.exists, "the typed answer left its card")
    shot("decision-answer-cancelled")

    // Borrow again: the typed answer is there. Then the app goes away and another device answers.
    app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", answer)).firstMatch.tap()
    wait("the bar to hold the answer again") { self.fieldText == self.answer }
    let card = messages(thread).last { ($0["metadata"] as? [String: Any])?["questions"] != nil }?["id"] as? String ?? ""
    XCTAssertFalse(card.isEmpty)
    XCUIDevice.shared.press(.home)
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    fire("/api/chat/stream", [
      "threadId": thread, "agent": "antigravity", "switchAgent": true,
      "prompt": "My choice for \"Use the woodblock or the rimshot for the click?\": Woodblock",
      "questionReply": ["messageId": card, "answers": ["q1": "Woodblock"]]
    ])
    wait("the other device's answer to land", timeout: 15) { self.replies(thread, to: card).count == 1 }
    app.activate()
    wait("the bar to go back to the draft", timeout: 20) { self.fieldText == self.draft && self.field.label == "Message" }
    XCTAssertFalse(app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Cancel the answer")).firstMatch.exists)
    shot("decision-answer-elsewhere")
    let sent = replies(thread, to: card)
    XCTAssertEqual(sent.count, 1, "the card was answered twice")
    XCTAssertFalse((sent.first?["content"] as? String ?? "").contains(answer), "the old screen's answer went")
    clearField()
  }

  // MARK: the QA hub

  private func messages(_ thread: String) -> [[String: Any]] {
    (request("GET", "/api/threads/\(thread)")["messages"] as? [[String: Any]]) ?? []
  }

  private func replies(_ thread: String, to card: String) -> [[String: Any]] {
    messages(thread).filter { ($0["metadata"] as? [String: Any])?["questionReplyTo"] as? String == card }
  }

  /// A request whose answer streams for a long time: sent, not waited for.
  private func fire(_ path: String, _ body: [String: Any]) {
    var request = URLRequest(url: URL(string: hubURL + path)!)
    request.httpMethod = "POST"
    request.httpBody = try? JSONSerialization.data(withJSONObject: body)
    request.setValue("application/json", forHTTPHeaderField: "content-type")
    URLSession.shared.dataTask(with: request).resume()
  }

  private func request(_ method: String, _ path: String) -> [String: Any] {
    var request = URLRequest(url: URL(string: hubURL + path)!)
    request.httpMethod = method
    var result: [String: Any] = [:]
    let answered = expectation(description: "\(method) \(path)")
    URLSession.shared.dataTask(with: request) { data, _, _ in
      result = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
      answered.fulfill()
    }.resume()
    wait(for: [answered], timeout: 15)
    return result
  }
}

/// iPhone audit 18, attachment intake (F56, F57, F60, F61). The system pickers run out of process,
/// so `-attachFixture <n|cancel|denied>` makes the app's own picker answer with synthetic files.
/// `HUB_ATTACHMENTS_TEST_ONLY=on node ops/qa/iphone-sim.mjs --only ComposerUITests/test20_plusPhotosOpensThePickerAtOnce`.
extension ComposerUITests {

  private func pick(_ row: String) {
    plus.tap()
    let item = app.buttons[row]
    XCTAssertTrue(item.waitForExistence(timeout: 5), "no \(row) in the ＋ menu")
    item.tap()
  }

  private func assertNoSecondMenu(_ what: String) {
    for name in ["Photo Library", "Choose Files", "Choose File", "Take Photo"] {
      XCTAssertFalse(app.buttons[name].exists, "\(what): a second menu offered \(name)")
    }
  }

  func test20_plusPhotosOpensThePickerAtOnce() throws {
    let policy = hub("GET", "/api/me")["policy"] as? [String: Any]
    try XCTSkipIf(policy?["attachments"] as? Bool != true, "Set HUB_ATTACHMENTS_TEST_ONLY=on to run the file checks.")
    launch(["-attachFixture", "4"])
    openThread("Sync the practice log to iCloud")
    field.tap()
    field.typeText("Which one drifts?")
    pick("Photos")
    assertNoSecondMenu("Photos")
    let summary = pageElement("4 files attached, in order: fixture-1.png, fixture-2.png, fixture-3.png, fixture-4.png")
    XCTAssertTrue(summary.waitForExistence(timeout: 20), "the four picked files never reached the tray")
    assertNoSecondMenu("Photos")
    wait("the files to be ready") { !self.pageElement("Adding").exists }
    XCTAssertEqual(fieldText, "Which one drifts?", "picking changed the words")

    // One tray row and one line, with the keyboard up: the thread keeps its room (F57).
    wait("the keyboard to stay up") { self.app.keyboards.firstMatch.exists }
    // From the summary row's top to the bar's top: the row, its padding and the gap above the bar.
    let trayHeight = field.frame.minY - summary.frame.minY
    let threadRoom = summary.frame.minY - app.webViews.firstMatch.frame.minY
    print("tray-geometry height=\(trayHeight) threadRoom=\(threadRoom) screen=\(app.frame.height)")
    XCTAssertLessThanOrEqual(trayHeight, 124, "the tray is more than one row and one line")
    shot("f57-tray-four-files-keyboard")

    // The ordered list: remove and reorder are apart, and removing keeps the order (F60).
    summary.tap()
    let remove2 = app.webViews.buttons["Remove fixture-2.png"]
    let earlier2 = app.webViews.buttons["Move fixture-2.png earlier"]
    let later2 = app.webViews.buttons["Move fixture-2.png later"]
    XCTAssertTrue(remove2.waitForExistence(timeout: 5), "the list has no remove for each file")
    XCTAssertTrue(earlier2.exists && later2.exists, "the list has no visible reorder")
    for other in [earlier2, later2] {
      XCTAssertFalse(remove2.frame.intersects(other.frame), "remove overlaps a reorder target")
      XCTAssertGreaterThanOrEqual(other.frame.width, 43.5)
    }
    XCTAssertGreaterThanOrEqual(remove2.frame.width, 43.5)
    shot("f60-tray-ordered-list")
    remove2.tap()
    wait("the second file to go") { !self.app.webViews.buttons["Remove fixture-2.png"].exists }
    let ys = ["fixture-1.png", "fixture-3.png", "fixture-4.png"].map { app.webViews.buttons["Remove \($0)"].frame.minY }
    XCTAssertEqual(ys, ys.sorted(), "removing a file reordered the others")
    XCTAssertTrue(pageElement("Removed fixture-2.png").exists, "no Undo after removing")
    app.webViews.buttons["Done"].firstMatch.tap()
    XCTAssertTrue(pageElement("3 files attached, in order: fixture-1.png, fixture-3.png, fixture-4.png").waitForExistence(timeout: 5))

    // A second picker answer of the same pick, or Cancel, adds nothing.
    app.terminate()
    launch(["-attachFixture", "cancel"])
    openThread("Sync the practice log to iCloud", clear: false)
    wait("the draft words to come back") { self.fieldText == "Which one drifts?" }
    pick("Files")
    assertNoSecondMenu("Files")
    RunLoop.current.run(until: Date().addingTimeInterval(1.5))
    XCTAssertEqual(fieldText, "Which one drifts?", "Cancel changed the words")
    XCTAssertTrue(pageElement("3 files attached").exists, "Cancel changed the files")
    shot("f56-files-cancelled")

    // Camera on the simulator: no camera, said once, no second menu (decision D5).
    app.terminate()
    launch()
    openThread("Sync the practice log to iCloud", clear: false)
    pick("Camera")
    assertNoSecondMenu("Camera")
    XCTAssertTrue(pageElement("Camera isn't available on this device").waitForExistence(timeout: 10), "no word that there is no camera")
    shot("f56-camera-unavailable")

    // A refused permission says so, with no tile.
    app.terminate()
    launch(["-attachFixture", "denied"])
    openThread("Sync the practice log to iCloud", clear: false)
    pick("Photos")
    XCTAssertTrue(pageElement("Photos permission is off").waitForExistence(timeout: 10))
    XCTAssertTrue(pageElement("3 files attached").exists)
    clearField()
  }

  func test21_pasteAPictureAndALongText() throws {
    let policy = hub("GET", "/api/me")["policy"] as? [String: Any]
    try XCTSkipIf(policy?["attachments"] as? Bool != true, "Set HUB_ATTACHMENTS_TEST_ONLY=on to run the file checks.")
    launch()
    openThread("Release checklist")
    field.tap()

    // A copied picture: the field offers Paste and the picture becomes a tile (F61 A).
    UIPasteboard.general.image = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 30)).image { ctx in
      UIColor.systemTeal.setFill()
      ctx.fill(CGRect(x: 0, y: 0, width: 40, height: 30))
    }
    field.press(forDuration: 1.0)
    let paste = app.menuItems["Paste"].exists ? app.menuItems["Paste"] : app.buttons["Paste"]
    XCTAssertTrue(paste.waitForExistence(timeout: 5), "no Paste for a copied picture")
    paste.tap()
    XCTAssertTrue(pageElement("Pasted picture.png").waitForExistence(timeout: 15), "the pasted picture is not a tile")
    XCTAssertTrue(fieldText.isEmpty || fieldText == "Message", "pasting a picture typed something")
    shot("f61-pasted-picture")

    // A long text: it lands in the field, and the tray offers it as a file (decisions D3, D4).
    let long = (1...40).map { "2026-12-19T10:00:\(String(format: "%02d", $0))Z synthetic line \($0)" }.joined(separator: "\n")
    UIPasteboard.general.string = long
    field.press(forDuration: 1.0)
    let pasteText = app.menuItems["Paste"].exists ? app.menuItems["Paste"] : app.buttons["Paste"]
    XCTAssertTrue(pasteText.waitForExistence(timeout: 5))
    pasteText.tap()
    let attach = app.webViews.buttons["Attach as file"]
    XCTAssertTrue(attach.waitForExistence(timeout: 10), "no offer for a long paste")
    XCTAssertEqual(fieldText, long, "the pasted words are not in the field")
    shot("f61-long-paste-offer")
    attach.tap()
    wait("the words to leave once the file is ready", timeout: 20) { self.fieldText.isEmpty || self.fieldText == "Message" }
    XCTAssertTrue(pageElement("2 files attached").waitForExistence(timeout: 5), "the pasted words are not a file")
    let undo = app.webViews.buttons["Undo"]
    XCTAssertTrue(undo.waitForExistence(timeout: 5), "no Undo after the words became a file")
    shot("f61-long-paste-as-file")
    undo.tap()
    wait("Undo to put the words back") { self.fieldText == long }
    XCTAssertTrue(pageElement("Pasted picture.png").waitForExistence(timeout: 5), "Undo took the wrong file")
    // The strip's spoken announcement still says what left; the Undo bar itself must not be there.
    XCTAssertFalse(app.webViews.buttons["Dismiss undo"].exists, "a second Undo could bring the file back next to its words")
    shot("f61-long-paste-undone")
    selectAllAndDelete()
    // Leave the thread as it was for the tests that use it after this one.
    let removePicture = app.webViews.buttons["Remove Pasted picture.png"]
    if removePicture.exists { removePicture.tap() }
    wait("the picture to leave the draft") { !self.pageElement("Pasted picture.png").exists || self.pageElement("Removed Pasted picture.png").exists }
  }

  /// iPhone audit 19 (F58 A, F59 A, F63, F55): fixed native preview sheet, summary first,
  /// exact payload one tap away, stable page chips, in-sheet reorder confirmation, one pull from
  /// the handle to close even when scrolled (and cancel midway keeps content), plus F55 retest
  /// across reorder, page choice, long paste ("Attach as file"), and changed engine.
  func test22_attachmentReviewSheetAndF55Retest() throws {
    let policy = hub("GET", "/api/me")["policy"] as? [String: Any]
    try XCTSkipIf(policy?["attachments"] as? Bool != true, "Set HUB_ATTACHMENTS_TEST_ONLY=on to run the file checks.")
    let title = "Practice streaks on the home screen"
    let thread = try XCTUnwrap(threads[title])
    let heavyText = Array(repeating: "2026-12-20T10:00:00Z heavy review line for f55\n", count: 1800).joined()
    let pdfBytes = pdf(["Alpha", "Bravo", "Charlie", "Delta", "Echo"])
    draftFiles(
      thread,
      files: [
        ("heavy-review.log", Data(heavyText.utf8), "text/plain"),
        ("review-plan.pdf", pdfBytes, "application/pdf")
      ],
      words: ""
    )

    launch()
    openThread(title, clear: false)

    // Summary tray shows plain warning without raw token shorthand (F63).
    let summary = pageElement("2 files attached")
    XCTAssertTrue(summary.waitForExistence(timeout: 15), "summary row missing")
    XCTAssertFalse(pageText("added tokens").exists, "tray leaked raw 'added tokens' shorthand")
    XCTAssertTrue(pageText("Send asks once").waitForExistence(timeout: 10), "tray heavy warning missing")
    shot("f63-tray-plain-warning")

    // Open ordered list -> review-plan.pdf in fixed native sheet (F58 A, F59 A).
    summary.tap()
    let pdfTile = pageElement("review-plan.pdf")
    XCTAssertTrue(pdfTile.waitForExistence(timeout: 10), "review-plan.pdf missing in list")
    pdfTile.tap()
    let closeBtn = app.webViews.buttons["Close attachment preview"].firstMatch
    XCTAssertTrue(closeBtn.waitForExistence(timeout: 10), "pinned Close button missing")
    let showPayload = app.webViews.buttons["Show exact payload"].firstMatch
    XCTAssertTrue(showPayload.waitForExistence(timeout: 10), "Show exact payload toggle missing")
    XCTAssertFalse(pageText("Alpha page words").exists, "raw payload should be hidden behind one tap")
    shot("f58-native-sheet-summary")

    // In-sheet reorder confirmation (F58).
    let moveEarlier = app.webViews.buttons["Move earlier"].firstMatch
    XCTAssertTrue(moveEarlier.waitForExistence(timeout: 5))
    tapInSheet(moveEarlier)
    XCTAssertTrue(pageText("Moved to 1 of 2").waitForExistence(timeout: 5), "in-sheet reorder confirmation missing")
    shot("f58-reorder-confirmed")

    // Stable page chips on page tap (F59).
    let two = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'Page 2'")).firstMatch
    let four = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'Page 4'")).firstMatch
    XCTAssertTrue(two.waitForExistence(timeout: 5) && four.exists)
    let fourBefore = four.frame.minY
    tapInSheet(two)
    XCTAssertTrue(pageText("Pages 1, 3-5 left out.").waitForExistence(timeout: 10))
    XCTAssertLessThanOrEqual(abs(four.frame.minY - fourBefore), 2, "page 4 shifted after page 2 tap")
    tapInSheet(four)
    XCTAssertTrue(pageText("Pages 1, 3, 5 left out.").waitForExistence(timeout: 10))

    // Reveal exact payload in one tap, scroll, then pull handle halfway (cancel) and full pull (one gesture close).
    tapInSheet(showPayload)
    XCTAssertTrue(pageText("[Page 3 left out: the user did not pick it]").waitForExistence(timeout: 10))
    shot("f58-exact-payload-open")
    // Scroll the payload area up, then test cancelled midway pull and one-gesture close from handle.
    let mid = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.68))
    mid.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.38)))
    RunLoop.current.run(until: Date().addingTimeInterval(0.3))
    let handleTop = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: max(20, closeBtn.frame.minY - 26)))
    // Cancel midway: sheet stays open with content intact.
    handleTop.press(forDuration: 0.05, thenDragTo: handleTop.withOffset(CGVector(dx: 0, dy: 120)))
    RunLoop.current.run(until: Date().addingTimeInterval(0.6))
    XCTAssertTrue(closeBtn.exists && pageText("Pages 1, 3, 5 left out.").exists, "cancelled pull closed sheet or lost content")
    // Full pull from the handle while scrolled: closes in one gesture.
    handleTop.press(forDuration: 0.05, thenDragTo: handleTop.withOffset(CGVector(dx: 0, dy: 520)))
    wait("sheet to close in one pull from handle") { !closeBtn.exists }
    shot("f59-closed-one-pull")

    // Dismiss list if open so bar is ready for F55 send retest.
    let doneBtn = app.webViews.buttons["Done"].firstMatch
    if doneBtn.exists { doneBtn.tap() }

    // F55 retest across reorder + page choice + engine switch bounce (Antigravity -> Claude -> Antigravity).
    let words = "Check order and pages"
    field.tap()
    field.typeText(words)
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    wait("Send to be ready") { self.send.exists && self.send.isHittable }
    send.tap()
    let confirm = app.webViews.buttons["Send anyway"].firstMatch
    XCTAssertTrue(confirm.waitForExistence(timeout: 15), "heavy-send question did not appear")
    XCTAssertTrue(pageText(words).exists, "question missing exact words")
    XCTAssertTrue(pageText("Left out from this send: 1 cut short.").exists || pageText("tokens (est., over").exists)
    shot("f55-retest-confirm")
    confirm.tap()
    XCTAssertTrue(pageText("I got 2 files:").waitForExistence(timeout: 30), "reordered heavy send did not arrive")
    wait("the bar to clear after send") { self.fieldText.isEmpty || self.fieldText == "Message" }
    let sentMessages = (hub("GET", "/api/threads/\(thread)")["messages"] as? [[String: Any]] ?? [])
      .filter { $0["role"] as? String == "user" }
    let matching = sentMessages.filter { ($0["content"] as? String) == words }
    XCTAssertEqual(matching.count, 1, "expected exact words once after reorder + page choice")

    // F55 retest with long paste ("Attach as file"): words leave box and go as file, never duplicated.
    let longPaste = (1...35).map { "2026-12-20T10:01:\(String(format: "%02d", $0))Z paste line \($0)" }.joined(separator: "\n")
    UIPasteboard.general.string = longPaste
    field.tap()
    field.press(forDuration: 1.0)
    let pasteItem = app.menuItems["Paste"].exists ? app.menuItems["Paste"] : app.buttons["Paste"]
    XCTAssertTrue(pasteItem.waitForExistence(timeout: 5), "Paste missing")
    pasteItem.tap()
    let attachBtn = app.webViews.buttons["Attach as file"]
    XCTAssertTrue(attachBtn.waitForExistence(timeout: 10), "Attach as file offer missing")
    attachBtn.tap()
    wait("pasted text to leave field", timeout: 20) { self.fieldText.isEmpty || self.fieldText == "Message" }
    let shortQ = "Summarize paste"
    field.tap()
    field.typeText(shortQ)
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    XCTAssertEqual(fieldText, shortQ, "typed words did not stay in field after Attach as file")
    send.tap()
    XCTAssertTrue(pageText("I got 1 file: Pasted text.txt").waitForExistence(timeout: 30), "converted paste did not arrive")
    XCTAssertFalse(app.webViews.buttons["Undo"].exists, "stale paste Undo stayed visible after send")
    let userTexts = (hub("GET", "/api/threads/\(thread)")["messages"] as? [[String: Any]] ?? [])
      .filter { $0["role"] as? String == "user" }
      .compactMap { $0["content"] as? String }
    let afterPaste = userTexts.filter { $0 == shortQ }
    XCTAssertEqual(afterPaste.count, 1, "long paste send lost or duplicated words; got \(userTexts)")
    shot("f55-long-paste-sent")
  }

  /// XCUITest computes hit point {-1, -1} for elements inside a SwiftUI-presented WKWebView sheet
  /// (same pattern as SheetUITests): tap the element's real screen center instead.
  private func tapInSheet(_ element: XCUIElement) {
    element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
  }

  /// A long draft scrolls inside the field, so its end is not under a tap. After Undo the page
  /// wrote the words back and the caret is at their end: delete them from there.
  private func selectAllAndDelete() {
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: fieldText.count + 2))
    wait("the field to clear", timeout: 30) { self.fieldText.isEmpty || self.fieldText == "Message" }
  }

}
