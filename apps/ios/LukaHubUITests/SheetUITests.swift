import XCTest

/// Native sheets that show the page's inspector and file previews (ADR 0048 F5).
final class SheetUITests: HubUITestCase {
  var sheetProbe: XCUIElement { app.staticTexts["sheet-probe"] }

  func sheetValues() -> (id: String, detent: String, paint: Double)? {
    guard sheetProbe.exists else { return nil }
    var out: [String: String] = [:]
    for part in sheetProbe.label.split(separator: " ") {
      let kv = part.split(separator: "=", maxSplits: 1).map(String.init)
      if kv.count == 2 { out[kv[0]] = kv[1] }
    }
    guard let id = out["sheet"], let detent = out["detent"], let paint = Double(out["paint"] ?? "") else { return nil }
    return (id, detent, paint)
  }

  private func openInspector() {
    app.webViews.buttons["Open inspector"].firstMatch.tap()
    XCTAssertTrue(app.buttons["Close inspector"].waitForExistence(timeout: 10), "the inspector never appeared")
    // The inspector remembers a drill-in per project: go back to the overview.
    let back = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Session")).firstMatch
    if !app.staticTexts["Session"].exists, back.exists { back.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    XCTAssertTrue(app.staticTexts["Session"].waitForExistence(timeout: 10), "the Session overview never appeared")
    wait("the sheet to report its paint") { self.sheetValues()?.id == "inspector" }
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
  }

  private var sheetTop: CGFloat { app.staticTexts["Session"].frame.minY }
  private var screen: CGRect { app.windows.firstMatch.frame }

  /// ADR 0075 F36: only the sheet is live. The page behind is out of reach (touch and VoiceOver),
  /// and a touch there closes the sheet without doing anything else.
  func test01_inspectorOpensAtHalfHeightAndOnlyTheSheetIsLive() {
    launch()
    openThread("Onboarding copy for the first lesson")
    openInspector()
    let v = sheetValues()!
    XCTAssertEqual(v.detent, "medium")
    XCTAssertLessThan(v.paint, 200, "the sheet's content took \(v.paint) ms to paint")
    XCTAssertGreaterThan(sheetTop, screen.height * 0.4, "the sheet should start at half height")
    print("F5-PROOF inspector detent=\(v.detent) paint=\(Int(v.paint))ms top=\(Int(sheetTop))/\(Int(screen.height))")
    shot("sheet-inspector-medium")

    // A touch on the page's own drawer button, dimmed behind the sheet: it closes the sheet,
    // the page hears it once, and the drawer does not open. (XCUITest calls web content behind a
    // sheet hittable, so the touch itself is the check.)
    let drawer = app.webViews.buttons["Open projects and threads"].frame
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: drawer.midX, dy: drawer.midY)).tap()
    wait("the sheet to go") { !self.sheetProbe.exists }
    wait("the page to hear and unmount the inspector") { !self.app.staticTexts["Session"].exists }
    RunLoop.current.run(until: Date().addingTimeInterval(0.6))
    XCTAssertFalse(app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", ": Lesson plan for week two")).firstMatch.exists,
                   "the touch went through to the page")
    shot("sheet-touch-outside-closed")
    // Had the page not heard, it would still think the inspector is open and this would do nothing.
    openInspector()
  }

  func test02_swipeDownClosesItAndThePageKnows() {
    launch()
    openThread("Onboarding copy for the first lesson")
    openInspector()
    let grab = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: sheetTop - 22))
    grab.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99)))
    wait("the sheet to go") { !self.sheetProbe.exists }
    shot("sheet-after-swipe-down")
    wait("the page to hear and unmount the inspector") { !self.app.staticTexts["Session"].exists }
    // Had the page not heard, it would still think the inspector is open and this tap would do nothing.
    openInspector()
    // The content's own close button closes the native sheet.
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the sheet to close from the page") { !self.sheetProbe.exists }
  }

  func test03_dragUpGoesFullHeightAndFilesOpenLarge() {
    launch()
    // The sample's files belong to this thread; another thread's Files lists none (test05).
    openThread("Metronome click sound")
    openInspector()
    let grab = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: sheetTop - 22))
    grab.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)))
    wait("the sheet to reach full height") { self.sheetTop < self.screen.height * 0.2 }
    shot("sheet-inspector-large")

    // A file opens in its own full-height sheet, over the inspector.
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Files")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let report = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "click-sounds.md")).firstMatch
    XCTAssertTrue(report.waitForExistence(timeout: 10))
    shot("sheet-files")
    report.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)).tap()
    wait("the file preview to take the sheet") { self.sheetValues()?.id == "output" }
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    let v = sheetValues()!
    XCTAssertEqual(v.detent, "large")
    XCTAssertLessThan(v.paint, 200)
    print("F5-PROOF file preview detent=\(v.detent) paint=\(Int(v.paint))ms")
    shot("sheet-file-preview")
  }

  /// Files stay in their thread, and the viewer keeps Delete under More (ADR 0075 F40, F71).
  func test05_filesStayInTheirThreadAndDeleteWaitsUnderMore() {
    launch()
    let filesCard = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Files")).firstMatch
    let sketch = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "waveform.svg")).firstMatch
    let any = { (label: String) in self.app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch }

    openThread("Lesson plan for week two")
    openInspector()
    filesCard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(pageText("No outputs recorded yet").waitForExistence(timeout: 10), "Files did not open")
    XCTAssertFalse(sketch.exists, "another thread's file is listed")
    shot("files-scope-other-thread")
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the inspector to close") { !self.sheetProbe.exists }

    openThread("Metronome click sound")
    openInspector()
    filesCard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(sketch.waitForExistence(timeout: 10), "its own thread lists the sketch")
    shot("files-scope-own-thread")
    sketch.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)).tap()
    wait("the viewer to take the sheet") { self.sheetValues()?.id == "output" }
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    XCTAssertTrue(pageText("waveform.svg · Image · Claude").exists, "the subtitle names file, kind and engine")
    let close = app.buttons["Close preview"].firstMatch
    XCTAssertTrue(close.exists)
    let closeAt = close.frame
    XCTAssertFalse(any("Delete waveform.svg").exists, "Delete is not beside Close")
    shot("viewer-header")

    // aria-haspopup makes it a pop-up button to XCUITest, not a Button.
    any("More for waveform.svg").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let delete = any("Delete waveform.svg…")
    XCTAssertTrue(delete.waitForExistence(timeout: 5), "More lists Delete")
    XCTAssertTrue(any("Show full path").exists, "More offers the full path")
    shot("viewer-more")
    // In the sheet's web view, WebKit reports a menu row's frame with the right corner but about
    // twice its height, so its middle lies below the menu: tap near the row's top instead.
    let row = CGVector(dx: 0.2, dy: 0.25)
    any("Show full path").coordinate(withNormalizedOffset: row).tap()
    XCTAssertTrue(pageText(".hub/runs/qa-run-click-1/outputs/waveform.svg").waitForExistence(timeout: 5), "the full path shows on demand")
    XCTAssertEqual(close.frame, closeAt, "Close moved")
    shot("viewer-path")
    any("More for waveform.svg").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(delete.waitForExistence(timeout: 5), "More lists Delete again")
    delete.coordinate(withNormalizedOffset: row).tap()
    if !pageText("Delete waveform.svg?").waitForExistence(timeout: 5) {
      shot("failure-viewer-confirm")
      print(app.debugDescription)
      return XCTFail("Delete asks about the exact file")
    }
    XCTAssertEqual(close.frame, closeAt, "Close moved")
    let cancel = app.buttons["Cancel"].firstMatch
    XCTAssertGreaterThanOrEqual(cancel.frame.height, 44, "Cancel is a 44 pt target")
    XCTAssertGreaterThan(cancel.frame.minY, app.windows.firstMatch.frame.height * 0.7, "the question sits at the bottom, away from Close")
    shot("viewer-confirm")
    cancel.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the question to go") { !self.pageText("Delete waveform.svg?").exists }
    XCTAssertTrue(close.exists, "the viewer stays after Cancel")
    XCTAssertEqual(close.frame, closeAt, "Close moved")
  }

  /// ADR 0073 F11 and M03, ADR 0075 F36 and F40, in Calm with the app's bar (`--calm idle`).
  /// One sheet at a time, content kept until the sheet is gone, half height for a quick look,
  /// full height for Files and Changes, the thread behind left where it was.
  func test06_oneSheetOwnsTheScreen() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CALM"] != "idle", "Use --calm idle")
    launch(["-calmUi", "YES"])
    let projects = app.buttons["nav-projects"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20), "the bar never appeared")
    projects.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Practice streaks on the home screen")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()
    let back = app.webViews.buttons["Back to Projects"]
    XCTAssertTrue(back.waitForExistence(timeout: 10))
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    // Something in the thread, to see that it stays where it was.
    let anchor = app.webViews.staticTexts["How should we count practice days?"].firstMatch
    XCTAssertTrue(anchor.waitForExistence(timeout: 5))
    let anchorAt = anchor.frame
    let inspectorButton = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Open inspector")).firstMatch

    func openQuick() {
      inspectorButton.tap()
      XCTAssertTrue(app.buttons["Close inspector"].waitForExistence(timeout: 10), "the inspector never appeared")
      let session = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Session")).firstMatch
      if !app.staticTexts["Session"].exists, session.exists { session.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
      XCTAssertTrue(app.staticTexts["Session"].waitForExistence(timeout: 10))
      wait("the inspector at half height") { self.sheetValues()?.id == "inspector" && self.sheetValues()?.detent == "medium" }
      RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    }

    // F40: a quick look at half height; the thread behind did not move.
    openQuick()
    XCTAssertGreaterThan(sheetTop, screen.height * 0.4)
    XCTAssertEqual(anchor.frame.minY, anchorAt.minY, accuracy: 1, "the thread behind moved when the inspector opened")
    shot("own-inspector-half")
    // F11: a swipe that does not go far enough is cancelled. The same sheet stays, with the
    // same content, and the page is told nothing.
    let paintedAt = sheetValues()?.paint
    let grab = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: screen.midX, dy: sheetTop - 22))
    grab.press(forDuration: 0.1, thenDragTo: grab.withOffset(CGVector(dx: 0, dy: 70)), withVelocity: .slow, thenHoldForDuration: 0.3)
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    XCTAssertEqual(sheetValues()?.id, "inspector", "a cancelled swipe closed the sheet")
    XCTAssertEqual(sheetValues()?.paint, paintedAt, "a cancelled swipe replaced the sheet's content")
    XCTAssertTrue(app.buttons["Close inspector"].exists, "the page closed the inspector after a cancelled swipe")
    // F36: only the sheet is live. VoiceOver does not reach the page or the bar behind it.
    print("F36-PROOF behind the sheet: back exists=\(back.exists) hittable=\(back.exists && back.isHittable) bar exists=\(projects.exists)")
    print(app.debugDescription.split(separator: "\n").filter { $0.contains("Back to Projects") || $0.contains("nav-projects") || $0.contains("Sheet") }.joined(separator: "\n"))

    // F11: the page's own Close. The sheet leaves with its content: the web view stays in it,
    // under a picture of what the page has already taken away, until the sheet is gone.
    print("F11-MARK close \(Date().timeIntervalSince1970)")
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    var leaving: [String] = []
    let until = Date().addingTimeInterval(2)
    while Date() < until, sheetProbe.exists {
      let label = sheetProbe.label
      if label.hasPrefix("sheet=closing") { leaving.append(label) }
    }
    print("F11-PROOF while leaving: \(Set(leaving))")
    XCTAssertTrue(leaving.allSatisfy { $0 == "sheet=closing host=sheet cover=1" }, "the sheet lost its content while leaving: \(Set(leaving))")
    wait("the sheet to go") { !self.sheetProbe.exists }
    XCTAssertEqual(anchor.frame.minY, anchorAt.minY, accuracy: 1, "the thread behind moved when the inspector closed")

    // F36: a touch outside closes it. It goes once, and the touch does nothing else: here the
    // touch lands on the page's Back, which must not go back.
    openQuick()
    // The next sheet's probe says how the last one left: its content in it, as a picture.
    print("F11-PROOF after the page's close: \(sheetProbe.label)")
    XCTAssertTrue(sheetProbe.label.hasSuffix("left=sheet+cover"), "the closed sheet left empty: \(sheetProbe.label)")
    let backAt = back.frame
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: backAt.midX, dy: backAt.midY)).tap()
    wait("the sheet to go") { !self.sheetProbe.exists }
    wait("the page to hear") { !self.app.buttons["Close inspector"].exists }
    RunLoop.current.run(until: Date().addingTimeInterval(0.6))
    XCTAssertTrue(back.exists, "the touch outside went through to the page's Back")
    XCTAssertTrue(app.buttons["nav-thread"].isSelected, "still the same thread")
    XCTAssertEqual(anchor.frame.minY, anchorAt.minY, accuracy: 1)

    // F40: Files and Changes take the whole screen, in place; going back keeps it.
    openQuick()
    print("F11-PROOF after a touch outside: \(sheetProbe.label)")
    XCTAssertTrue(sheetProbe.label.hasSuffix("left=sheet"), "the dismissed sheet left empty: \(sheetProbe.label)")
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Files")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("Files at full height") { self.sheetValues()?.id == "inspector" && self.sheetValues()?.detent == "large" }
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    XCTAssertLessThan(app.buttons["Close inspector"].firstMatch.frame.minY, screen.height * 0.25, "Files did not take the screen")
    shot("own-files-full")
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Session")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(app.staticTexts["Session"].waitForExistence(timeout: 5))
    XCTAssertEqual(sheetValues()?.detent, "large", "going back does not shrink it under the finger")

    // F36: Settings from inside the sheet (Health, iPhone app settings). One sheet at a time:
    // the inspector steps aside, Settings shows, and the inspector comes back after.
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Health")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let appSettings = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "iPhone app settings")).firstMatch
    XCTAssertTrue(appSettings.waitForExistence(timeout: 5))
    for _ in 0..<6 where !appSettings.isHittable { app.swipeUp() }
    appSettings.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let settings = app.navigationBars["Settings"]
    XCTAssertTrue(settings.waitForExistence(timeout: 5), "Settings did not open from the sheet")
    XCTAssertFalse(sheetProbe.exists, "two sheets at once")
    shot("own-settings-over-inspector")
    app.buttons["Close"].tap()
    wait("Settings to close") { !settings.exists }
    wait("the inspector to come back") { self.sheetValues()?.id == "inspector" }
    XCTAssertTrue(app.buttons["Close inspector"].exists)
    // And a second time: the inspector stepping aside again is still not a close.
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    for _ in 0..<6 where !appSettings.isHittable { app.swipeUp() }
    appSettings.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(settings.waitForExistence(timeout: 5), "Settings did not open from the sheet a second time")
    app.buttons["Close"].tap()
    wait("Settings to close") { !settings.exists }
    wait("the inspector to come back a second time") { self.sheetValues()?.id == "inspector" }
    XCTAssertTrue(app.buttons["Close inspector"].exists)
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the sheet to go") { !self.sheetProbe.exists }
    XCTAssertTrue(back.exists, "still the same thread")
    XCTAssertEqual(anchor.frame.minY, anchorAt.minY, accuracy: 1)
  }

  /// ADR 0075 F36 and F40 with a real change (`--calm active`): Changes opens full height and
  /// finishes the work itself (iPhone audit F48). No second review sheet opens over it.
  func test07_changesFinishesInTheOneSheet() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CALM"] != "active", "Use --calm active")
    launch(["-calmUi", "YES"])
    let projects = app.buttons["nav-projects"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20), "the bar never appeared")
    projects.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Practice streaks on the home screen")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()
    XCTAssertTrue(app.webViews.buttons["Back to Projects"].waitForExistence(timeout: 10))
    app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Open inspector")).firstMatch.tap()
    XCTAssertTrue(app.buttons["Close inspector"].waitForExistence(timeout: 10))
    wait("the inspector") { self.sheetValues()?.id == "inspector" }
    let changes = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Changes")).firstMatch
    if changes.exists { changes.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    wait("Changes at full height") { self.sheetValues()?.detent == "large" }
    let message = app.textFields["Commit message"].firstMatch
    for _ in 0..<8 where !message.isHittable { app.swipeUp() }
    XCTAssertTrue(message.waitForExistence(timeout: 10), "no commit inside Changes")
    XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Commit…")).firstMatch.exists, "the second review path is still offered")
    XCTAssertTrue(app.buttons["Discard all…"].exists, "discard is not inside Changes")
    RunLoop.current.run(until: Date().addingTimeInterval(0.6))
    shot("own-changes-finish")
    // Discard asks first; Cancel changes nothing and the sheet stays the inspector's.
    app.buttons["Discard all…"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    let cancel = app.buttons["Cancel"].firstMatch
    XCTAssertTrue(cancel.waitForExistence(timeout: 5), "discard did not ask first")
    shot("own-changes-discard-asks")
    cancel.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the question to go") { self.app.buttons["Discard all…"].exists }
    XCTAssertTrue(message.exists, "the work is still there")
    XCTAssertEqual(sheetValues()?.id, "inspector")
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the sheet to go") { !self.app.buttons["Close inspector"].exists }
  }

  /// The one sheet on its side (ADR 0075 F40, build order 05). Turning the phone keeps the same
  /// sheet with the same content, Files still takes the whole height, and turning back keeps it.
  func test08_theSheetTurnsWithThePhone() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CALM"] != "idle", "Use --calm idle")
    addTeardownBlock { XCUIDevice.shared.orientation = .portrait }
    launch(["-calmUi", "YES"])
    let projects = app.buttons["nav-projects"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20), "the bar never appeared")
    projects.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Practice streaks on the home screen")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()
    XCTAssertTrue(app.webViews.buttons["Back to Projects"].waitForExistence(timeout: 10))
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Open inspector")).firstMatch.tap()
    XCTAssertTrue(app.buttons["Close inspector"].waitForExistence(timeout: 10), "the inspector never appeared")
    let session = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Session")).firstMatch
    if !app.staticTexts["Session"].exists, session.exists { session.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    XCTAssertTrue(app.staticTexts["Session"].waitForExistence(timeout: 10))
    wait("the inspector") { self.sheetValues()?.id == "inspector" }
    let paintedAt = sheetValues()?.paint

    XCUIDevice.shared.orientation = .landscapeLeft
    RunLoop.current.run(until: Date().addingTimeInterval(1.5))
    shot("own-inspector-landscape")
    XCTAssertEqual(sheetValues()?.id, "inspector", "turning the phone closed the sheet")
    XCTAssertEqual(sheetValues()?.paint, paintedAt, "turning the phone replaced the sheet's content")
    // XCUITest calls web content in landscape unhittable; the frame says where it is.
    let closeAt = app.buttons["Close inspector"].firstMatch.frame
    print("F40-PROOF landscape window=\(screen) close=\(closeAt)")
    XCTAssertGreaterThan(screen.width, screen.height, "the phone did not turn")
    XCTAssertTrue(screen.contains(closeAt), "Close is off the screen on its side")
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Files")).firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("Files at full height") { self.sheetValues()?.detent == "large" }
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    shot("own-files-landscape")

    XCUIDevice.shared.orientation = .portrait
    RunLoop.current.run(until: Date().addingTimeInterval(1.5))
    XCTAssertEqual(sheetValues()?.id, "inspector", "turning back closed the sheet")
    XCTAssertEqual(sheetValues()?.detent, "large", "turning back shrank Files")
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the sheet to go") { !self.sheetProbe.exists }
  }

  /// The way back, and what an older app does: the page draws its own bottom sheet.
  func test04_thePageKeepsItsOwnSheetWhenNativeSheetsAreOff() {
    launch(["-webSheets", "YES"])
    openThread("Onboarding copy for the first lesson")
    app.webViews.buttons["Open inspector"].firstMatch.tap()
    RunLoop.current.run(until: Date().addingTimeInterval(1.5))
    shot("web-sheet-inspector")
    XCTAssertTrue(app.webViews.buttons["Close inspector"].waitForExistence(timeout: 10), "the page's own sheet is missing")
    XCTAssertFalse(sheetProbe.exists, "no native sheet may appear")
    shot("web-sheet-inspector")
  }
}
