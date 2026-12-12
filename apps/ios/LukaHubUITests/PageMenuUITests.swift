import XCTest

/// Menus that drop from a control in the page (ADR 0057): Send and continue on another engine,
/// then the timeline line and the brief in the app's own sheet.
final class PageMenuUITests: HubUITestCase {
  /// WebKit reports a button that opens a menu as a plain element, not as a button.
  private var chevron: XCUIElement {
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Send and continue on another engine")).firstMatch
  }
  /// The answer's receipt in the thread: a button since the decision review (PR #206).
  private var receipt: XCUIElement {
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "You chose")).firstMatch
  }
  private func menuRow(_ engine: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", engine)).firstMatch
  }

  /// The sample thread that waits on a question, with its first option picked.
  private func openCard() {
    launch()
    openThread("Metronome click sound")
    // An option is a pressed-or-not button, which WebKit reports as a switch.
    let option = app.webViews.switches.matching(NSPredicate(format: "label CONTAINS %@", "Woodblock")).firstMatch
    if !option.waitForExistence(timeout: 20) {
      shot("failure-question-card")
      print(app.debugDescription)
      return XCTFail("the question card never appeared")
    }
    option.tap()
    wait("the Send menu's button to take a tap") { self.chevron.exists && self.chevron.isEnabled }
  }

  func test01_theSendMenuIsARealMenuAndClosesClean() {
    openCard()
    let box = chevron.frame
    XCTAssertGreaterThanOrEqual(box.width, 44, "the chevron is \(box.width) points wide")
    XCTAssertGreaterThanOrEqual(box.height, 44, "the chevron is \(box.height) points high")
    chevron.tap()
    let row = menuRow("Antigravity")
    XCTAssertTrue(row.waitForExistence(timeout: 5), "no native menu opened")
    XCTAssertFalse(pageText("Send and continue on").exists, "the page must not draw its own menu as well")
    RunLoop.current.run(until: Date().addingTimeInterval(0.6))
    let rows = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Antigravity' OR label BEGINSWITH 'Codex'")).allElementsBoundByIndex
    XCTAssertEqual(rows.map(\.label).map { $0.components(separatedBy: " ").first ?? "" }, ["Codex", "Antigravity"], "the page's order")
    XCTAssertLessThan(rows[0].frame.minY, rows[1].frame.minY, "Codex is the upper row")
    print("F5-PROOF page menu rows=\(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Antigravity' OR label BEGINSWITH 'Codex' OR label BEGINSWITH 'Claude'")).allElementsBoundByIndex.map(\.label))")
    shot("page-menu-send-and-continue")

    // Closed with no choice: nothing is sent, and the button under the menu takes taps again.
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    wait("the menu to close") { !row.exists }
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    XCTAssertFalse(receipt.exists, "closing the menu must not send the answer")
    chevron.tap()
    XCTAssertTrue(row.waitForExistence(timeout: 5), "the menu did not open a second time")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    wait("the menu to close again") { !row.exists }
  }

  func test02_aChoiceSendsTheAnswerAndTheLineOpensTheBrief() {
    openCard()
    chevron.tap()
    let row = menuRow("Antigravity")
    XCTAssertTrue(row.waitForExistence(timeout: 5), "no native menu opened")
    row.tap()
    // The answer went out to the engine that was picked: its turn carries the line. (The
    // answered message itself scrolls off above the new prompt, out of reach of the test.)
    let line = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "View the brief that was sent")).firstMatch
    XCTAssertTrue(line.waitForExistence(timeout: 30), "no timeline line for the switch")
    XCTAssertTrue(line.label.hasPrefix("Claude to Antigravity"), "the line says \(line.label)")
    shot("page-menu-timeline-line")

    line.tap()
    XCTAssertTrue(app.staticTexts["Brief sent to Antigravity"].waitForExistence(timeout: 10), "the brief did not open in a sheet")
    XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Use the woodblock or the rimshot")).firstMatch.waitForExistence(timeout: 10), "the brief does not hold the answered question")
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    shot("page-menu-view-brief")
    // The sheet's own web view: tap by position, as the other sheet tests do.
    app.buttons["Close"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the sheet to close") { !self.app.staticTexts["Brief sent to Antigravity"].exists }
  }
}
