import XCTest

/// The Changes review in the app's own sheets (ADR 0058, slice 4): touch targets, the
/// full-screen file, updates that wait while reading, and coming back from the background.
final class ChangesUITests: HubUITestCase {
  private var folder: URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["QA_FOLDER"] ?? "/nowhere") }
  private var sheetProbe: XCUIElement { app.staticTexts["sheet-probe"] }

  /// The simulator shares the Mac's disk, so the test can edit files as an agent would.
  private func write(_ name: String, lines: Int, tag: String = "v1") {
    let text = (1...lines).map { "export const line\($0) = \"\(tag)\";" }.joined(separator: "\n") + "\n"
    try! text.write(to: folder.appendingPathComponent(name), atomically: true, encoding: .utf8)
  }

  override func setUpWithError() throws {
    try super.setUpWithError()
    for name in ["qa-new.ts", "qa-away.ts"] { try? FileManager.default.removeItem(at: folder.appendingPathComponent(name)) }
    for n in 1...6 { write("qa-\(n).ts", lines: 60) }
  }

  private func button(_ text: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
  }

  /// Web content in a second window: tap by position, as the other sheet tests do.
  private func tap(_ element: XCUIElement) {
    element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
  }

  private func assertTouchSize(_ element: XCUIElement, _ name: String, line: UInt = #line) {
    XCTAssertGreaterThanOrEqual(element.frame.width, 43.99, "\(name) is too narrow to touch", line: line)
    XCTAssertGreaterThanOrEqual(element.frame.height, 43.99, "\(name) is too short to touch", line: line)
  }

  private func settle(_ seconds: TimeInterval = 0.8) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

  /// No agent has edited in this thread, so This thread is empty and the badge, which follows the
  /// selected comparison, is not there yet (ADR 0058 decision 2). Uncommitted is chosen by hand
  /// first. The badge must then exist and open exactly that list.
  private func openReview() {
    launch()
    openThread("Onboarding copy for the first lesson")
    let badge = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Review changes. Uncommitted")).firstMatch
    app.webViews.buttons["Open inspector"].firstMatch.tap()
    XCTAssertTrue(app.buttons["Close inspector"].waitForExistence(timeout: 10), "the inspector never appeared")
    settle()
    // The inspector remembers its last view: this review, or the overview with its Changes card.
    if !button("More comparisons").exists {
      let card = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Changes")).firstMatch
      XCTAssertTrue(card.waitForExistence(timeout: 10), "no Changes card")
      tap(card)
    }
    let tab = button("Uncommitted")
    XCTAssertTrue(tab.waitForExistence(timeout: 15), "no Uncommitted tab")
    settle()
    tap(tab)
    XCTAssertTrue(button("qa-1.ts, 60 additions").waitForExistence(timeout: 15), "the list never appeared")
    tap(app.buttons["Close inspector"].firstMatch)
    wait("the inspector to go") { !self.sheetProbe.exists }
    XCTAssertTrue(badge.waitForExistence(timeout: 15), "no Changes badge")
    print("S4-PROOF badge \"\(badge.label)\"")
    badge.tap()
    XCTAssertTrue(button("qa-1.ts, 60 additions").waitForExistence(timeout: 15), "the badge did not open its list")
    settle()
  }

  func test01_reviewOpensAFileFullScreenAndComesBack() {
    openReview()
    shot("changes-list")
    let row = button("qa-1.ts, 60 additions")
    assertTouchSize(row, "the file's row")
    let before = row.frame
    // F50: on iPhone, tapping a file row opens straight to full height at the first change.
    tap(row)
    wait("the file to take its own sheet") { self.sheetProbe.exists && self.sheetProbe.label.contains("review-file") }
    settle()
    shot("changes-full-screen")
    for name in ["Previous file", "Next file", "Close full screen"] {
      let control = app.buttons[name].firstMatch
      XCTAssertTrue(control.exists, "no \(name)")
      assertTouchSize(control, name)
    }
    tap(app.buttons["Next file"].firstMatch)
    XCTAssertTrue(app.staticTexts["qa-2.ts"].waitForExistence(timeout: 10), "Next did not move on")
    settle()
    shot("changes-full-screen-next")
    tap(app.buttons["Previous file"].firstMatch)
    settle()
    tap(app.buttons["Close full screen"].firstMatch)
    wait("the file to close") { !self.app.buttons["Close full screen"].exists }
    settle()
    shot("changes-back-in-list")
    XCTAssertTrue(row.exists, "the list row was lost")
    XCTAssertEqual(row.frame.minY, before.minY, accuracy: 2, "the list moved")
    print("S20-PROOF direct full screen and back, row moved \(row.frame.minY - before.minY)")
  }

  func test02_moreMenuAndTouchCommentWorkInTheSheet() {
    openReview()
    tap(button("More comparisons"))
    XCTAssertTrue(button("Commits since the target").waitForExistence(timeout: 10), "the More menu did not open in the sheet")
    settle(0.4)
    shot("changes-more-menu")
    tap(button("What the latest turn changed"))
    settle()
    tap(button("Uncommitted"))
    XCTAssertTrue(button("qa-1.ts, 60 additions").waitForExistence(timeout: 10))
    tap(button("qa-1.ts, 60 additions"))
    wait("the file to take its own sheet") { self.sheetProbe.exists && self.sheetProbe.label.contains("review-file") }
    let comment = button("Comment on lines")
    XCTAssertTrue(comment.waitForExistence(timeout: 10), "no way to comment without hover")
    settle()
    // The button picks the first changed line. Its toolbar moves to another line or comments on it.
    tap(comment)
    XCTAssertTrue(app.buttons["Close line tools"].waitForExistence(timeout: 10), "the line's toolbar did not open")
    settle()
    shot("changes-line-tools")
    for name in ["Previous line", "Next line", "Close line tools"] { assertTouchSize(app.buttons[name].firstMatch, name) }
    tap(app.buttons["Next line"].firstMatch)
    settle(0.4)
    tap(app.buttons.matching(NSPredicate(format: "label == %@", "Comment")).firstMatch)
    XCTAssertTrue(button("Add comment").waitForExistence(timeout: 10), "the comment box did not open")
    settle()
    shot("changes-comment")
    // The sheet does not shrink for the keyboard, so the box and its buttons must sit above it.
    let keyboard = app.keyboards.firstMatch
    if keyboard.exists {
      XCTAssertLessThan(button("Add comment").frame.maxY, keyboard.frame.minY, "the keyboard covers Add comment")
      print("S4-PROOF Add comment ends \(Int(keyboard.frame.minY - button("Add comment").frame.maxY)) pt above the keyboard")
    }
    app.typeText("Simpler, please")
    tap(button("Add comment"))
    XCTAssertTrue(button("Edit comment: Simpler, please").waitForExistence(timeout: 10), "the comment was not kept")
    tap(app.buttons["Close full screen"].firstMatch)
    wait("the file to close") { !self.app.buttons["Close full screen"].exists }
    XCTAssertTrue(button("Send to agent").waitForExistence(timeout: 10), "nothing to send the comment with")
    settle()
    shot("changes-comment-saved")
  }

  func test03_updatesWaitWhileReadingAndArriveAfterTheBackground() {
    openReview()
    tap(button("qa-1.ts, 60 additions"))
    wait("the file to take its own sheet") { self.sheetProbe.exists && self.sheetProbe.label.contains("review-file") }
    settle()
    write("qa-new.ts", lines: 3)
    XCTAssertTrue(button("Updates available").waitForExistence(timeout: 10), "the waiting update was not shown")
    XCTAssertFalse(button("qa-new.ts").exists, "the list changed under the reader")
    shot("changes-updates-available")
    tap(button("Updates available"))
    wait("the update to apply") { self.app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "of 7")).firstMatch.exists }
    XCTAssertTrue(app.buttons["Close full screen"].exists, "the open file closed")

    // Close the file, so nothing is being read. Then leave, edit, and come back.
    tap(app.buttons["Close full screen"].firstMatch)
    wait("the file to close") { !self.app.buttons["Close full screen"].exists }
    settle()
    XCUIDevice.shared.press(.home)
    settle(10)
    write("qa-away.ts", lines: 5)
    let back = Date()
    app.activate()
    XCTAssertTrue(button("qa-away.ts, 5 additions").waitForExistence(timeout: 15), "the edit made while away never arrived")
    print("S4-PROOF back from 10 s in the background, the edit shown after \(String(format: "%.1f", Date().timeIntervalSince(back))) s")
    shot("changes-back-from-background")
  }

  func test04_legacyTurnNamesCheckoutAndOpensCurrentFile() {
    launch()
    openThread("Practice streaks on the home screen")
    let chip = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "streaks.ts")).firstMatch
    XCTAssertTrue(chip.waitForExistence(timeout: 15), "no streaks.ts chip on reply")
    chip.tap()
    let expired = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "not saved")).firstMatch
    XCTAssertTrue(expired.waitForExistence(timeout: 15), "legacy turn did not explain missing history")
    settle(0.4)
    shot("s20-f49-expired")

    // F49: Practice streaks has a clean worktree on the simulator fixture, so the card must say
    // there are no current changes in this thread's folder rather than offering a dead button.
    XCTAssertTrue(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "No current changes for streaks.ts in this thread's folder.")).firstMatch.waitForExistence(timeout: 10),
      "expected plain absence message naming this thread's folder"
    )
    XCTAssertFalse(button("Open current file").exists, "must not offer a dead Open current file button on a clean worktree")

    // S18: More menu avoids internal jargon ("no saved start", raw branch, "Read ").
    tap(button("More comparisons"))
    let facts = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Updated")).firstMatch
    XCTAssertTrue(facts.waitForExistence(timeout: 10), "no plain scope facts in More menu")
    XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] %@", "no saved start")).firstMatch.exists, "S18 internal text leaked")
    shot("s20-s18-more-menu")
  }
}
