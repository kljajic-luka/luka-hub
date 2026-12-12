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

  private func settle(_ seconds: TimeInterval = 0.8) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

  private func openReview() {
    launch()
    openThread("Onboarding copy for the first lesson")
    let badge = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "uncommitted")).firstMatch
    XCTAssertTrue(badge.waitForExistence(timeout: 15), "no Changes badge")
    badge.tap()
    XCTAssertTrue(button("qa-1.ts, 60 additions").waitForExistence(timeout: 15), "the list never appeared")
    settle()
  }

  func test01_reviewOpensAFileFullScreenAndComesBack() {
    openReview()
    shot("changes-list")
    tap(button("qa-1.ts, 60 additions"))
    let full = button("Full screen qa-1.ts")
    XCTAssertTrue(full.waitForExistence(timeout: 10), "the file did not open in place")
    settle()
    shot("changes-open-file")
    XCTAssertGreaterThanOrEqual(full.frame.width, 43.5)
    XCTAssertGreaterThanOrEqual(full.frame.height, 43.5)
    let before = full.frame
    tap(full)
    wait("the file to take its own sheet") { self.sheetProbe.exists && self.sheetProbe.label.contains("review-file") }
    settle()
    shot("changes-full-screen")
    for name in ["Previous file", "Next file", "Close full screen"] {
      let control = app.buttons[name].firstMatch
      XCTAssertTrue(control.exists, "no \(name)")
      XCTAssertGreaterThanOrEqual(control.frame.height, 43.5, name)
    }
    tap(app.buttons["Next file"].firstMatch)
    XCTAssertTrue(app.staticTexts["qa-2.ts"].waitForExistence(timeout: 10), "Next did not move on")
    settle()
    shot("changes-full-screen-next")
    tap(app.buttons["Previous file"].firstMatch)
    settle()
    tap(app.buttons["Close full screen"].firstMatch)
    wait("the file's sheet to go") { !self.sheetProbe.label.contains("review-file") }
    settle()
    shot("changes-back-in-list")
    let after = button("Full screen qa-1.ts")
    XCTAssertTrue(after.exists, "the open file was lost")
    XCTAssertEqual(after.frame.minY, before.minY, accuracy: 2, "the list moved")
    print("S4-PROOF full screen and back, control \(Int(before.width))x\(Int(before.height)), row moved \(after.frame.minY - before.minY)")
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
    let comment = button("Comment on lines")
    XCTAssertTrue(comment.waitForExistence(timeout: 10), "no way to comment without hover")
    settle()
    tap(comment)
    XCTAssertTrue(button("Add comment").waitForExistence(timeout: 10), "the comment box did not open")
    settle()
    shot("changes-comment")
  }

  func test03_updatesWaitWhileReadingAndArriveAfterTheBackground() {
    openReview()
    tap(button("qa-1.ts, 60 additions"))
    XCTAssertTrue(button("Full screen qa-1.ts").waitForExistence(timeout: 10))
    settle()
    write("qa-new.ts", lines: 3)
    XCTAssertTrue(button("Updates available").waitForExistence(timeout: 10), "the waiting update was not shown")
    XCTAssertFalse(button("qa-new.ts").exists, "the list changed under the reader")
    shot("changes-updates-available")
    tap(button("Updates available"))
    XCTAssertTrue(button("qa-new.ts, 3 additions").waitForExistence(timeout: 10), "the update did not apply")
    XCTAssertTrue(button("Full screen qa-1.ts").exists, "the open file closed")

    // Close the row, so nothing is being read. Then leave, edit, and come back.
    tap(button("qa-1.ts, 60 additions"))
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
}
