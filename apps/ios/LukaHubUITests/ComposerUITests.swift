import XCTest

/// The native composer in the simulator (ADR 0048 F4, report slice 29).
final class ComposerUITests: HubUITestCase {
  func test01_oneRowWithPlusFieldMicAndSend() {
    launch()
    openThread("Release checklist")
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
    app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", ": Release checklist")).firstMatch.tap()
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
    let copy = app.webViews.buttons["Copy message"].firstMatch
    let edit = app.webViews.buttons["Edit and resend"].firstMatch
    XCTAssertTrue(edit.waitForExistence(timeout: 5))
    // Earlier tests can leave a draft, the keyboard and a second turn in this thread.
    for _ in 0..<3 where !edit.isHittable {
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
      start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: 280)))
      settle()
    }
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
    wait("Edit to load the original prompt") {
      self.fieldText == "Keep the release checklist here."
    }
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    shot("sent-edit")
  }
}
