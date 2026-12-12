import XCTest

/// Home as the root, the project sheet and where the app reopens (ADR 0048 F5).
final class HomeUITests: HubUITestCase {
  private var onHome: Bool { app.webViews.buttons["Search or jump to…"].exists && !field.exists }
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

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
