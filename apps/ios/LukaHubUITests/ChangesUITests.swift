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
    // F51: hunk Comment opens the editor immediately at the first added line (no extra LineBar step).
    tap(comment)
    XCTAssertTrue(button("Add comment").waitForExistence(timeout: 10), "F51: Comment did not open the editor immediately")
    XCTAssertFalse(app.buttons["Close line tools"].exists, "F51: hunk Comment should skip the intermediate LineBar")
    XCTAssertFalse(app.buttons["Previous file"].exists, "bottom Previous/Next bar should hide while editing a comment")
    XCTAssertTrue(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Added line 1")).firstMatch.waitForExistence(timeout: 5),
      "editor did not show Added side and line number"
    )
    settle()
    shot("changes-comment")
    // The sheet does not shrink for the keyboard, so the box and its buttons must sit above it.
    let keyboard = app.keyboards.firstMatch
    if keyboard.exists {
      XCTAssertLessThan(button("Add comment").frame.maxY, keyboard.frame.minY, "the keyboard covers Add comment")
      print("S4-PROOF Add comment ends \(Int(keyboard.frame.minY - button("Add comment").frame.maxY)) pt above the keyboard")
    }
    // Cancel on a dirty draft asks before discarding.
    app.typeText("Simpler, please")
    tap(button("Cancel"))
    XCTAssertTrue(button("Keep editing").waitForExistence(timeout: 5), "Cancel silently dropped unsaved comment")
    tap(button("Keep editing"))
    tap(button("Add comment"))
    XCTAssertTrue(button("Edit comment: Simpler, please").waitForExistence(timeout: 10), "the comment was not kept")
    XCTAssertTrue(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Added line 1")).firstMatch.exists,
      "saved comment did not show side and line badge"
    )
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

  func test05_commentTargetsAddedLineTracksShiftAndShowsRevertUndo() throws {
    let streaksURL = folder.appendingPathComponent("src/streaks.ts")
    let original = try String(contentsOf: streaksURL, encoding: .utf8)
    defer { try? original.write(to: streaksURL, atomically: true, encoding: .utf8) }
    let modified = original
      .replacingOccurrences(of: "let n = 0;", with: "let count = 0;")
      .replacingOccurrences(of: "return n;", with: "return count;")
    XCTAssertNotEqual(modified, original, "expected streaks.ts fixture to contain let n = 0")
    try modified.write(to: streaksURL, atomically: true, encoding: .utf8)

    openReview()
    let row = button("streaks.ts")
    XCTAssertTrue(row.waitForExistence(timeout: 15), "modified streaks.ts did not appear")
    tap(row)
    wait("streaks.ts full screen") { self.sheetProbe.exists && self.sheetProbe.label.contains("review-file") }
    settle()

    // S14: Comment, Stage, and Revert are separated with touch-sized targets.
    let comment = button("Comment on lines")
    let stage = button("Stage lines")
    let revert = button("Revert lines")
    XCTAssertTrue(comment.waitForExistence(timeout: 10), "no hunk Comment button")
    XCTAssertTrue(stage.exists, "no Stage button on tracked modified file")
    XCTAssertTrue(revert.exists, "no Revert button on tracked modified file")
    for (el, name) in [(comment, "Comment"), (stage, "Stage"), (revert, "Revert")] {
      assertTouchSize(el, name)
    }
    XCTAssertGreaterThan(stage.frame.minX, comment.frame.maxX + 20, "S14: Stage sits too close to Comment")
    XCTAssertGreaterThanOrEqual(revert.frame.minX, stage.frame.maxX + 10, "S14: Revert sits too close to Stage")
    shot("s21-diff-syntax-and-actions")

    // F51 + S15: hunk Comment opens editor immediately targeting Added line (not Removed).
    tap(comment)
    XCTAssertTrue(button("Add comment").waitForExistence(timeout: 10), "F51: Comment did not open editor")
    let targetHeader = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Added line 2")).firstMatch
    XCTAssertTrue(targetHeader.waitForExistence(timeout: 5), "S15: Comment targeted removed line instead of added line 2")
    let switchRemoved = button("Switch to removed line")
    XCTAssertTrue(switchRemoved.exists, "no one-tap switch to removed line")
    let commentField = app.textViews.matching(NSPredicate(format: "label BEGINSWITH %@", "Comment on ")).firstMatch
    XCTAssertTrue(commentField.waitForExistence(timeout: 5), "comment textarea missing")
    let kb = app.keyboards.firstMatch
    if !kb.waitForExistence(timeout: 5) {
      tap(commentField)
      _ = kb.waitForExistence(timeout: 5)
    }
    settle(0.4)
    app.typeText("Keep clear")
    settle(0.2)
    XCTAssertEqual(commentField.value as? String, "Keep clear", "textarea did not receive typed draft before switch")
    tap(switchRemoved)
    XCTAssertTrue(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Removed old line 2")).firstMatch.waitForExistence(timeout: 5),
      "did not switch editor target to removed line"
    )
    XCTAssertEqual(commentField.value as? String, "Keep clear", "draft lost after switching to removed line")
    let switchAdded = button("Switch to added line")
    XCTAssertTrue(switchAdded.waitForExistence(timeout: 5), "no switch back to added line")
    tap(switchAdded)
    XCTAssertTrue(targetHeader.waitForExistence(timeout: 5), "did not switch back to added line 2")
    XCTAssertTrue(commentField.waitForExistence(timeout: 5), "comment textarea missing after switching back")
    XCTAssertEqual(commentField.value as? String, "Keep clear", "textarea lost draft text while switching back to added line")
    shot("s21-comment-editor-scope")
    tap(button("Add comment"))
    XCTAssertTrue(button("Edit comment: Keep clear").waitForExistence(timeout: 10), "saved comment missing after Add comment")
    XCTAssertTrue(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Added line 2")).firstMatch.exists,
      "saved comment did not land on Added line 2"
    )

    // S16: Insert 4 lines above the commented line; comment must NOT silently retarget and must show Now at line 6.
    let shifted = "// shift 1\n// shift 2\n// shift 3\n// shift 4\n" + modified
    try shifted.write(to: streaksURL, atomically: true, encoding: .utf8)
    XCTAssertTrue(button("Updates available").waitForExistence(timeout: 15), "Updates available did not appear after shift")
    tap(button("Updates available"))
    let moveBtn = button("Move to line 6")
    XCTAssertTrue(moveBtn.waitForExistence(timeout: 10), "earlier comment did not locate shifted line 6")
    XCTAssertTrue(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Now at line 6")).firstMatch.exists,
      "banner did not report Now at line 6"
    )
    shot("s21-shifted-comment-banner")
    tap(moveBtn)
    XCTAssertTrue(button("Edit comment: Keep clear").waitForExistence(timeout: 10), "re-anchor lost the comment")
    XCTAssertTrue(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Added line 6")).firstMatch.exists,
      "comment did not move explicitly onto Added line 6"
    )
    shot("s21-comment-moved-to-line-6")

    // Revert Undo stays visible inside ReviewFileScreen and restores the file.
    tap(button("Revert lines"))
    let undoBtn = app.buttons["Undo"].firstMatch
    XCTAssertTrue(undoBtn.waitForExistence(timeout: 10), "Revert Undo banner hidden behind ReviewFileScreen")
    shot("s21-revert-undo-visible")
    tap(undoBtn)
    settle(1.0)
    let afterUndo = try String(contentsOf: streaksURL, encoding: .utf8)
    XCTAssertEqual(afterUndo, shifted, "Undo did not restore the shifted file")
  }
}
