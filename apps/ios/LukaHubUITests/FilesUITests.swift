import XCTest

/// A tapped file fills the thread, and fingers go through the files (ADR 0082 slice 07).
/// Runs with `--files`: one reply with a picture, a page, a report and a picture, in that order.
/// What a drag means is in `apps/web/test/filesTouch.test.ts`; here are Safari's own fingers, the
/// native message bar with its keyboard, and the app's back swipe.
final class FilesUITests: HubUITestCase {
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
  /// Not `firstMatch`: that is the sheet, which waits out of sight.
  private var page: XCUIElementQuery { app.webViews }
  private func tile(_ name: String) -> XCUIElement {
    page.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Open \(name),")).firstMatch
  }
  private func file(_ said: String) -> XCUIElement {
    page.descendants(matching: .any).matching(NSPredicate(format: "label == %@", said)).firstMatch
  }
  private func selected(_ tab: String) -> Bool { app.buttons["nav-\(tab)"].exists && app.buttons["nav-\(tab)"].isSelected }
  private var closeButton: XCUIElement { page.buttons["Close preview"] }
  private var keyboard: XCUIElement { app.keyboards.firstMatch }

  private func shows(_ said: String, file place: StaticString = #filePath, line: UInt = #line) {
    wait("the file \(said)", timeout: 6, { self.file(said).exists }, file: place, line: line)
    idle(0.5)
  }
  private func closed(file place: StaticString = #filePath, line: UInt = #line) {
    wait("the file to close", timeout: 6, { !self.closeButton.exists }, file: place, line: line)
    idle(0.5)
  }

  /// A finger from one point of the screen to another, in points.
  private func drag(_ from: CGPoint, _ to: CGPoint, _ speed: XCUIGestureVelocity = .default, hold: TimeInterval = 0) {
    let zero = app.coordinate(withNormalizedOffset: .zero)
    zero.withOffset(CGVector(dx: from.x, dy: from.y))
      .press(forDuration: 0.02, thenDragTo: zero.withOffset(CGVector(dx: to.x, dy: to.y)), withVelocity: speed, thenHoldForDuration: hold)
  }
  private func swipe(_ from: CGFloat, _ to: CGFloat, at y: CGFloat? = nil) { drag(CGPoint(x: from, y: y ?? middle), CGPoint(x: to, y: y ?? middle)) }
  /// Where the file is, under the head. Large type and the keyboard leave less of it.
  private var room: CGRect {
    page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS ' of 4'"))
      .allElementsBoundByIndex.map(\.frame).max { $0.height < $1.height } ?? .zero
  }
  private var middle: CGFloat { room.midY }

  private func openThread() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_FILES"] == nil, "Run with --files.")
    launch(["-calmUi", "YES"])
    let id = try XCTUnwrap(threads["Onboarding copy for the first lesson"])
    app.open(try XCTUnwrap(URL(string: "lukahub://thread/\(id)")))
    wait("the thread") { self.selected("thread") && self.field.exists }
    wait("the picture in the reply", timeout: 12) { self.tile("Lagoon").exists }
    clearField()
    idle(1)
  }

  private func open(_ name: String, _ said: String) {
    for _ in 0..<5 where !tile(name).isHittable || tile(name).frame.midY > app.frame.height * 0.45 && keyboard.exists {
      drag(CGPoint(x: 200, y: 200), CGPoint(x: 200, y: tile(name).frame.midY < 150 ? 360 : 110), .slow, hold: 0.1)
      idle(0.4)
    }
    tile(name).tap()
    shows(said)
  }

  func test01_swipePinchAndClose() throws {
    try openThread()
    open("Lagoon", "Lagoon, picture, 1 of 4")
    XCTAssertTrue(field.isHittable, "the message bar stays under the file")
    for name in ["Previous file", "Next file", "Close preview"] { XCTAssertTrue(page.buttons[name].exists, name) }
    shot("file-picture")

    // Slowly, not far enough: it goes back.
    drag(CGPoint(x: 300, y: middle), CGPoint(x: 230, y: middle), .slow, hold: 0.3)
    shows("Lagoon, picture, 1 of 4")
    swipe(330, 60)
    shows("Page, design, 2 of 4")
    XCTAssertTrue(page.buttons["Run Page"].exists, "a swipe runs nothing")
    let poster = page.images["Page"].firstMatch
    if poster.exists { XCTAssertGreaterThan(poster.frame.width, app.frame.width * 0.8, "Safari draws the poster as large as the screen") }
    shot("file-page-asleep")
    swipe(60, 330)
    shows("Lagoon, picture, 1 of 4")

    page.descendants(matching: .any).matching(NSPredicate(format: "label == 'Lagoon, picture, 1 of 4'"))
      .allElementsBoundByIndex.max { $0.frame.height < $1.frame.height }?.pinch(withScale: 3, velocity: 3)
    idle(0.6)
    shot("file-zoomed")
    swipe(330, 60)
    idle(0.6)
    XCTAssertTrue(file("Lagoon, picture, 1 of 4").exists, "a zoomed picture pans")
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 200, dy: middle)).doubleTap()
    idle(0.6)
    shot("file-whole-again")
    swipe(330, 60)
    shows("Page, design, 2 of 4")
    drag(CGPoint(x: 200, y: room.minY + 30), CGPoint(x: 205, y: room.minY + 330))
    closed()
    shot("file-closed")
    XCTAssertTrue(tile("Lagoon").exists)
  }

  func test02_aPageRunsAndLetsASwipeThrough() throws {
    try openThread()
    open("Page", "Page, design, 2 of 4")
    try XCTSkipIf(room.height < 400, "Large type leaves no room for this page's own scrolling.")
    let log = page.buttons["Log a feed"]
    XCTAssertTrue(log.waitForExistence(timeout: 10), "the tap that opened it runs it")
    log.tap()
    XCTAssertTrue(page.buttons["Logged 1"].waitForExistence(timeout: 5), "a tap reaches the page")
    shot("page-runs")
    let row = page.buttons["Logged 1"].frame.maxY + 80
    swipe(330, 60, at: row)
    idle(0.6)
    XCTAssertTrue(page.buttons["Logged 1"].exists, "its own row scrolls")
    let free = row + 170
    // Slowly and held: it stands where the finger is, and lets go below half of the screen.
    drag(CGPoint(x: 330, y: free), CGPoint(x: 190, y: free), .slow, hold: 0.6)
    shows("Page, design, 2 of 4")
    drag(CGPoint(x: 340, y: free), CGPoint(x: 90, y: free), .slow, hold: 0.6)
    shows("Report, document, 3 of 4")
    shot("file-report")
    // Below the report's line of code, which scrolls by itself.
    swipe(60, 330, at: 520)
    shows("Page, design, 2 of 4")
    XCTAssertTrue(page.buttons["Run Page"].exists, "it waits for its own tap")
    page.buttons["Run Page"].tap()
    XCTAssertTrue(log.waitForExistence(timeout: 10))
    drag(CGPoint(x: 200, y: free), CGPoint(x: 200, y: free + 260))
    closed()
  }

  func test03_theKeyboardAndTheDraftStay() throws {
    try openThread()
    field.tap()
    wait("the keyboard") { self.keyboard.exists }
    field.typeText("A draft that stays")
    open("Lagoon", "Lagoon, picture, 1 of 4")
    XCTAssertTrue(keyboard.exists, "the keyboard stays")
    XCTAssertEqual(fieldText, "A draft that stays")
    shot("file-with-keyboard")
    if room.height < 100 {
      // Very large type: the project and engine rows leave no room for a finger. Close is there.
      closeButton.tap()
      closed()
      XCTAssertTrue(keyboard.exists)
      XCTAssertEqual(fieldText, "A draft that stays")
      return clearField()
    }
    swipe(330, 60)
    shows("Page, design, 2 of 4")
    XCTAssertTrue(keyboard.exists, "also after a swipe")
    field.typeText(", and grows")
    XCTAssertEqual(fieldText, "A draft that stays, and grows")
    drag(CGPoint(x: 200, y: room.minY + 12), CGPoint(x: 200, y: room.minY + 220))
    closed()
    XCTAssertTrue(keyboard.exists, "and after closing")
    XCTAssertEqual(fieldText, "A draft that stays, and grows")
    clearField()
  }

  func test04_theBackSwipeLeavesTheFileFirst() throws {
    try openThread()
    open("Lagoon", "Lagoon, picture, 1 of 4")
    drag(CGPoint(x: 2, y: middle), CGPoint(x: 70, y: middle), .slow, hold: 0.3)
    shows("Lagoon, picture, 1 of 4")
    drag(CGPoint(x: 2, y: middle), CGPoint(x: 320, y: middle))
    closed()
    shot("file-left-by-back-swipe")
    XCTAssertTrue(tile("Lagoon").exists, "the thread is still there")
    XCTAssertTrue(selected("thread"))
    // Without a file the same swipe leaves the thread, as before.
    drag(CGPoint(x: 2, y: 330), CGPoint(x: 320, y: 330))
    wait("Home") { self.selected("home") }
  }
}
