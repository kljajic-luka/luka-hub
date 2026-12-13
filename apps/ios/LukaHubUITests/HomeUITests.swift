import XCTest

/// Home as the root, the project sheet and where the app reopens (ADR 0048 F5).
final class HomeUITests: HubUITestCase {
  private var onHome: Bool { app.webViews.buttons["Search or jump to…"].exists && !field.exists }
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

  // Run with --calm. Inspect the actual combined tree, including SwiftUI controls.
  func testCalmControls() throws {
    let fixture = ProcessInfo.processInfo.environment["QA_CALM"] ?? ""
    try XCTSkipIf(fixture.isEmpty, "Use --calm to select a fixture")
    launch(["-calmUi", fixture == "legacy" ? "NO" : "YES"])
    XCTAssertTrue(app.webViews.buttons["Search or jump to…"].waitForExistence(timeout: 15))
    func measure(_ surface: String) throws {
      idle(1.5)
      shot("calm-\(fixture)-\(surface)")
      let probe = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'CalmWeb '")).firstMatch
      XCTAssertTrue(probe.waitForExistence(timeout: 5))
      let report = probe.label
      let web = try XCTUnwrap(Int(report.split(separator: " ")[1]))
      XCTAssertGreaterThan(web, 0)
      XCTAssertTrue(report.contains(fixture == "legacy" ? "flag=false" : "flag=true"))
      XCTAssertFalse(report.contains("composer"), "a duplicate web composer is visible")
      let tree = try app.snapshot()
      var controls: [String] = []
      func visit(_ node: XCUIElementSnapshot, web: Bool) {
        let web = web || node.elementType == .webView
        if !web, [.button, .link, .textView, .textField, .switch].contains(node.elementType),
           node.frame.width >= 2, node.frame.height >= 2,
           tree.frame.contains(CGPoint(x: node.frame.midX, y: node.frame.midY)) {
          controls.append(node.identifier.isEmpty ? node.label : node.identifier)
          return // SwiftUI menu buttons can wrap another button with the same frame.
        }
        for child in node.children { visit(child, web: web) }
      }
      visit(tree, web: false)
      print("CALM-PROOF \(surface) \(tree.frame.size) total=\(web + controls.count) \(report) native=\(controls)")
      if surface == "thread" {
        for element in [plus, field, mic, send] {
          XCTAssertTrue(element.exists)
          XCTAssertTrue(controls.contains(element.identifier))
          XCTAssertGreaterThanOrEqual(element.frame.height, 44)
        }
        XCTAssertTrue(plus.isHittable && field.isHittable)
        XCTAssertFalse(app.webViews.textViews["Message"].exists)
      }
    }
    try measure("home")
    app.webViews.buttons["Open projects and threads"].tap()
    let expand = app.webViews.buttons["Open Rhythm"]
    if expand.waitForExistence(timeout: 2) { expand.tap() }
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", ": Practice streaks on the home screen")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 6))
    row.tap()
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    try measure("thread")
  }

  func test01_homeListsNeedsYouFirstWithSearchAndProjects() {
    launch()
    let search0 = app.webViews.buttons["Search or jump to…"]
    if !search0.waitForExistence(timeout: 8) {
      // An earlier test left a thread open moments ago: the app is right to return to it.
      app.webViews.buttons["Open projects and threads"].tap()
      app.webViews.buttons["Home"].firstMatch.tap()
    }
    let needs = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Needs you")).firstMatch
    XCTAssertTrue(needs.waitForExistence(timeout: 20), "Home never appeared")
    let search = app.webViews.buttons["Search or jump to…"]
    let projects = app.webViews.staticTexts["Projects"]
    XCTAssertTrue(search.exists)
    XCTAssertTrue(projects.exists)
    XCTAssertLessThan(needs.frame.minY, search.frame.minY, "Needs you comes before search")
    XCTAssertLessThan(search.frame.minY, projects.frame.minY, "search comes before Projects")
    shot("home-root")

    // A project opens its threads in a half-height sheet; a thread opens from there.
    let project = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Rhythm")).firstMatch
    project.tap()
    let probe = app.staticTexts["sheet-probe"]
    wait("the project sheet") { probe.exists && probe.label.contains("sheet=project") && probe.label.contains("detent=medium") }
    idle(1)
    print("F5-PROOF project \(probe.label)")
    shot("home-project-sheet")
    // Home and the drawer have rows with the same title under the sheet: take the sheet's own.
    let sheetTop = probe.frame.minY
    let rows = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND NOT (label CONTAINS %@)", "Release checklist", "Unsent draft"))
    XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 5))
    guard let row = rows.allElementsBoundByIndex.first(where: { $0.frame.minY > sheetTop && $0.frame.minX >= 0 && $0.frame.width > 0 }) else {
      return XCTFail("no Release checklist row inside the project sheet")
    }
    row.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)).tap()
    wait("the thread to open and the sheet to go") { self.field.exists && !probe.exists }
    XCTAssertTrue(app.webViews.buttons["Release checklist"].exists)
  }

  func test02_backWithinTheLimitStaysInTheThreadLaterOpensHome() {
    launch(["-reopenAfterSeconds", "6"])
    openThread("Release checklist")
    XCUIDevice.shared.press(.home)
    idle(1.5)
    app.activate()
    idle(1.5)
    XCTAssertTrue(field.exists, "back after a moment: still in the thread")
    XCUIDevice.shared.press(.home)
    idle(8)
    app.activate()
    wait("Home after being away past the limit") { self.onHome }
    shot("home-after-away")
  }

  func test03_killedAndReopenedFollowsTheSameRule() {
    launch(["-reopenAfterSeconds", "6"])
    openThread("Release checklist")
    XCUIDevice.shared.press(.home)
    idle(1)
    app.terminate()
    launch(["-reopenAfterSeconds", "6"])
    wait("the last thread after a quick relaunch", timeout: 20) { self.field.exists }

    XCUIDevice.shared.press(.home)
    idle(1)
    app.terminate()
    idle(7)
    launch(["-reopenAfterSeconds", "6"])
    wait("Home after a late relaunch", timeout: 20) { self.onHome }
  }
}
