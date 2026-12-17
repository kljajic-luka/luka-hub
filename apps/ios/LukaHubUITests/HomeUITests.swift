import XCTest

/// Home as the root, the project sheet and where the app reopens (ADR 0048 F5).
final class HomeUITests: HubUITestCase {
  private var onHome: Bool { app.webViews.buttons["Search or jump to…"].exists && !field.exists }
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

  /// A sheet's page is a second window that XCUITest cannot hit-test (isHittable is false and
  /// `tap()` refuses), though a real touch lands. Tap by position, as the other sheet tests do;
  /// the sheet closing afterwards is the proof that the touch reached the control.
  /// An icon button may draw smaller than 44 pt: touch devices extend its hit area with an
  /// `::after` box (`.btn-icon`), which XCUITest's frame does not include. For those, touch
  /// near the corner of the 44 pt square, outside the drawn box, so the hit area itself is tested.
  private func tapAtCentre(_ element: XCUIElement) {
    XCTAssertTrue(element.waitForExistence(timeout: 5))
    let frame = element.frame
    XCTAssertGreaterThanOrEqual(frame.width, 30, "\(element.label) is drawn too small")
    XCTAssertGreaterThanOrEqual(frame.height, 30, "\(element.label) is drawn too small")
    let reachX = max(0, (44 - frame.width) / 2 - 2)
    let reachY = max(0, (44 - frame.height) / 2 - 2)
    app.coordinate(withNormalizedOffset: .zero)
      .withOffset(CGVector(dx: frame.midX + reachX, dy: frame.midY + reachY)).tap()
  }

  // Run with --calm. Inspect the actual combined tree, including SwiftUI controls.
  func testCalmControls() throws {
    let fixture = ProcessInfo.processInfo.environment["QA_CALM"] ?? ""
    try XCTSkipIf(fixture.isEmpty, "Use --calm to select a fixture")
    let options = ["-calmUi", fixture == "legacy" ? "NO" : "YES", "-reopenAfterSeconds", "8"]
    launch(options)
    let calm = fixture != "legacy"
    let home = app.webViews.buttons[calm ? "Inbox" : "Search or jump to…"]
    XCTAssertTrue(home.waitForExistence(timeout: 15))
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
      if calm || surface == "thread" {
        for element in [plus, field, mic, send] {
          XCTAssertTrue(element.exists)
          XCTAssertEqual(controls.filter { $0 == element.identifier }.count, 1)
          XCTAssertGreaterThanOrEqual(element.frame.height, 44)
        }
        XCTAssertTrue(plus.isHittable && field.isHittable)
        XCTAssertFalse(app.webViews.textViews["Message"].exists)
      }
    }
    try measure("home")
    // Calm: Projects is a screen in the app's bar (ADR 0073 NavA). Legacy keeps the drawer.
    let projects = calm ? app.buttons["nav-projects"] : app.webViews.buttons["Open projects and threads"]
    let projectsPage = app.webViews.staticTexts["Projects"].firstMatch
    let probe = app.staticTexts["sheet-probe"]
    func checkSheet(_ id: String, _ detent: String) {
      wait("a painted " + id) { probe.exists && probe.label.hasPrefix("sheet=\(id) detent=\(detent) paint=") }
      idle(0.5)
      shot("calm-\(fixture)-\(id)")
      print("CALM-PROOF \(probe.label)")
      XCTAssertEqual(self.app.staticTexts.matching(identifier: "sheet-probe").count, 1)
    }
    if calm {
      for control in [projects, home] {
        XCTAssertTrue(control.isHittable)
        XCTAssertGreaterThanOrEqual(control.frame.height, 44)
        XCTAssertGreaterThanOrEqual(control.frame.width, 44)
      }
      field.tap()
      field.typeText("Home draft")
      home.tap()
      checkSheet("inbox", "large")
      tapAtCentre(app.buttons["Close Inbox"])
      wait("Inbox to release the keyboard and sheet") {
        !probe.exists && projects.isHittable && !self.app.keyboards.firstMatch.exists
      }
      XCTAssertEqual(fieldText, "Home draft")
    }
    projects.tap()
    if calm {
      wait("the Projects screen") { projectsPage.exists && !probe.exists }
      idle(0.5)
      shot("calm-\(fixture)-projects")
    } else {
      let expand = app.webViews.buttons["Open Rhythm"]
      if expand.waitForExistence(timeout: 2) { expand.tap() }
    }
    let title = "Practice streaks on the home screen"
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", calm ? title : ": " + title)).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 6))
    if calm { tapAtCentre(row) } else { row.tap() }
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    // Back says where it goes: the thread came from Projects.
    let back = app.webViews.buttons[calm ? "Back to Projects" : "Back"]
    if calm { wait("Thread C") { back.exists && !probe.exists } }
    try measure("thread")
    guard calm else { return }
    XCTAssertEqual(fieldText, "", "the Home draft must not appear in the thread (draft isolation)")
    // `aria-haspopup` makes WebKit expose the title menu as an "Other" element, not a Button.
    let menu = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ AND label ENDSWITH 'Thread menu'", title))
    let inspector = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Open inspector'"))
    XCTAssertEqual(menu.count, 1)
    XCTAssertEqual(inspector.count, 1)
    XCTAssertEqual(app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Back'")).count, 1)
    for element in [back, menu.firstMatch, inspector.firstMatch] {
      XCTAssertTrue(element.isHittable)
      XCTAssertGreaterThanOrEqual(element.frame.height, 44)
      XCTAssertGreaterThanOrEqual(element.frame.width, 44)
    }
    inspector.firstMatch.tap()
    checkSheet("inspector", "medium")
    tapAtCentre(app.buttons["Close inspector"].firstMatch)
    wait("Inspector to close") { !probe.exists && back.isHittable }
    let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.45))
    edge.press(forDuration: 0.1, thenDragTo: edge.withOffset(CGVector(dx: 42, dy: 0)))
    idle(0.5)
    XCTAssertTrue(back.isHittable)
    shot("calm-\(fixture)-interrupted")
    edge.press(forDuration: 0.1, thenDragTo: edge.withOffset(CGVector(dx: app.frame.width * 0.75, dy: 0)))
    // Back to where the thread came from, Projects; Home keeps its draft.
    wait("edge Back to return to Projects") { projectsPage.exists && !back.exists }
    shot("calm-\(fixture)-returned")
    app.buttons["nav-home"].tap()
    wait("Home and its draft") { home.exists && !projectsPage.exists && self.fieldText == "Home draft" }
    clearField()

    // Open through the same URL handler used by notification taps. Keep the real
    // notification delivery and the exact ten-minute boundary as device checks.
    guard fixture == "idle" else { return }
    let first = try XCTUnwrap(threads[title])
    let second = try XCTUnwrap(threads["Tap tempo"])
    let firstURL = try XCTUnwrap(URL(string: "lukahub://thread/\(first)"))
    let secondURL = try XCTUnwrap(URL(string: "lukahub://thread/\(second)"))
    app.open(firstURL)
    wait("the link to open the requested thread") { menu.count == 1 }
    XCUIDevice.shared.press(.home)
    idle(1)
    app.activate()
    idle(1)
    XCTAssertEqual(menu.count, 1)
    XCUIDevice.shared.press(.home)
    idle(11)
    app.open(secondURL)
    let other = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Tap tempo' AND label ENDSWITH 'Thread menu'"))
    wait("the notification route to beat Home") { other.count == 1 }
    idle(1)
    XCTAssertEqual(other.count, 1)
    shot("calm-link-after-away")
    XCUIDevice.shared.press(.home)
    idle(11)
    app.activate()
    wait("Home after the cutoff") { home.exists && !back.exists }
    app.terminate()
    app.open(firstURL)
    wait("cold link after termination", timeout: 20) { menu.count == 1 }
    idle(1.5)  // the capture is the settled thread, not the frame the page is still painting
    XCTAssertEqual(menu.count, 1)
    shot("calm-cold-link")
  }


  /// Action parity on the phone (routes.md R01-R27): each route is reached from clean Home with
  /// real touches in at most two taps (open Inbox or Projects, then the row or button), lands on
  /// what the route promises, and comes back to the list it left. The Inbox lives in a sheet,
  /// so every touch is by position; Projects is a screen in the app's bar (ADR 0073 NavA).
  func testCalmRoutes() throws {
    let fixture = ProcessInfo.processInfo.environment["QA_CALM"] ?? ""
    try XCTSkipIf(fixture != "active", "Routes run on the active fixture")
    launch(["-calmUi", "YES"])
    let inbox = app.webViews.buttons["Inbox"]
    let projects = app.buttons["nav-projects"]
    let projectsPage = app.webViews.staticTexts["Projects"].firstMatch
    let probe = app.staticTexts["sheet-probe"]
    XCTAssertTrue(inbox.waitForExistence(timeout: 15))
    func button(_ label: String, prefix: Bool = false) -> XCUIElement {
      app.webViews.buttons.matching(NSPredicate(format: prefix ? "label BEGINSWITH %@" : "label == %@", label)).firstMatch
    }
    func dialog(_ label: String) -> XCUIElement {
      app.otherElements.matching(NSPredicate(format: "label == %@", label + ", web dialog")).firstMatch
    }
    func open(_ id: String) {
      if id == "projects" {
        projects.tap()
        wait("the Projects screen") { projectsPage.exists && !probe.exists }
        return
      }
      tapAtCentre(inbox)
      wait("the \(id) sheet") { probe.exists && probe.label.hasPrefix("sheet=\(id) ") }
    }
    /// Scroll until the control is inside the visible part, clear of the app's bar at the bottom.
    func reveal(_ label: String) {
      for _ in 0..<4 {
        let frame = button(label).frame
        let bottom = projects.exists ? projects.frame.minY - 12 : app.frame.height - 30
        if frame.minY > 150 && frame.maxY < bottom { return }
        let down = frame.minY >= 150
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? 0.8 : 0.3))
          .press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? 0.2 : 0.8)))
        idle(0.6)
      }
    }
    func close(_ label: String) {
      tapAtCentre(button(label))
      wait("\(label) to close") { !button(label).exists }
    }

    // Inbox: one tap on a row opens its detail inside the same sheet; Back returns to the list.
    open("inbox")
    let rows: [(String, String, String?)] = [
      ("R01 R11", "Practice streaks on the home screen", nil), ("R22", "5h 95%", "Usage warning"),
      ("R03", "Morning brief", "No morning brief available."), ("R16", "Pull requests and CI", "Watch service unavailable."),
      ("R02", "Health", "No agent alerts."), ("R22", "Usage and limits", "claude · current"),
      ("R15", "Auto-runs", nil), ("R04", "Brain digest", nil),
      ("R05", "Weekly tidy up", "Tap tempo · Rhythm"), ("R09", "Hub update", "Update information unavailable.")
    ]
    for (route, title, text) in rows {
      tapAtCentre(button(title, prefix: true))
      wait("\(route) \(title) detail") { button("Back to Inbox").exists }
      if let text { XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 5), "\(route): \(text)") }
      XCTAssertTrue(probe.label.hasPrefix("sheet=inbox "), "\(route) stays in the Inbox sheet")
      shot("route-" + title.replacingOccurrences(of: " ", with: "-"))
      print("CALM-PROOF route \(route) \(title) taps=2")
      close("Back to Inbox")
      XCTAssertTrue(button(title, prefix: true).waitForExistence(timeout: 5), "\(route) returns to the list")
    }
    // R10: the four filters, each with its selected state.
    for name in ["Follow up", "Reviews", "Auto-runs", "All"] {
      let filter = app.webViews.switches[name]
      tapAtCentre(filter)
      wait("filter \(name) selected") { (filter.value as? String) == "1" }
    }
    print("CALM-PROOF route R10 filters")
    close("Close Inbox")
    wait("Inbox to close") { !probe.exists }

    // Projects: each tool opens as a page of the Projects screen, and Back gives the list back.
    let dialogs: [(String, String, String)] = [
      ("R07", "Start a project", "Start a project"), ("R20", "Register repository", "Register repository"),
      ("R08", "Proposals for Rhythm", "Proposals"), ("R19", "File map for Rhythm", "File map"),
      ("R21", "Global Brain", "Global Brain")
    ]
    open("projects")
    for (route, label, heading) in dialogs {
      reveal(label)
      tapAtCentre(button(label))
      wait("\(route) \(heading)") { button("Back to Projects").exists && self.app.webViews.staticTexts[heading].exists }
      shot("route-" + label.replacingOccurrences(of: " ", with: "-"))
      print("CALM-PROOF route \(route) \(label) taps=2")
      close("Back to Projects")
      wait("Projects after \(route)") { projectsPage.exists && !probe.exists }
    }
    // R21 keeps the Brain actions; they are checked, not run: pull, sync and push touch a remote.
    reveal("Push Global Brain")
    for name in ["Pull Global Brain", "Sync Global Brain", "Push Global Brain"] {
      XCTAssertTrue(button(name).exists, name)
      XCTAssertGreaterThanOrEqual(button(name).frame.height, 44)
    }
    // R06 and R27: Search and the drawer are page dialogs. Choosing one leaves Projects first, so
    // cancelling lands on Home (not back in Projects) with no sheet and no dialog left behind.
    for (route, label, heading, closer) in [("R06", "Search or jump to…", "Command palette", "Close command palette"),
                                            ("R27", "Open drawer", "Companies and threads", "Home")] {
      reveal(label)
      tapAtCentre(button(label))
      wait("\(route) \(heading)") { dialog(heading).exists && !probe.exists }
      idle(1.5)  // settled: nothing of the page's own bar may show through the dialog
      shot("route-" + heading.replacingOccurrences(of: " ", with: "-"))
      print("CALM-PROOF route \(route) \(label) taps=3")
      tapAtCentre(button(closer))
      wait("Home after \(heading)", timeout: 15) { !dialog(heading).exists && !probe.exists && !projectsPage.exists && projects.isHittable }
      open("projects")
    }
    reveal("Inspector")
    tapAtCentre(button("Inspector"))
    wait("R27 Inspector") { probe.exists && probe.label.hasPrefix("sheet=inspector ") }
    print("CALM-PROOF route Inspector")
    tapAtCentre(app.buttons["Close inspector"].firstMatch)
    wait("Inspector to close") { !probe.exists }

    // R18: New thread leaves Projects and writes in the chosen project, creating nothing yet.
    open("projects")
    // Projects keeps its place between visits, like any tab: bring the row into view first.
    reveal("New thread in Rhythm")
    tapAtCentre(button("New thread in Rhythm"))
    wait("New thread to leave Projects") { !probe.exists && !projectsPage.exists }
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    print("CALM-PROOF route R18 taps=2")
  }

  /// The real ten-minute rule with the app genuinely suspended (no shortened interval): back in
  /// the last thread at about 9:59, on Home at about 10:00. Opt in with `--boundary`; it takes
  /// about 21 minutes. The test's clock is the reference, so each return is logged with the
  /// seconds the app was away, accurate to about half a second.
  func testCalmReturnBoundary() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_BOUNDARY"] != "1", "Opt in with --boundary (about 21 minutes)")
    launch(["-calmUi", "YES"])
    XCTAssertTrue(app.webViews.buttons["Inbox"].waitForExistence(timeout: 15))
    let title = "Practice streaks on the home screen"
    let url = try XCTUnwrap(URL(string: "lukahub://thread/\(try XCTUnwrap(threads[title]))"))
    let menu = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@ AND label ENDSWITH 'Thread menu'", title))
    func away(_ seconds: TimeInterval) -> TimeInterval {
      app.open(url)
      wait("the thread") { menu.count == 1 }
      XCUIDevice.shared.press(.home)
      let left = Date()
      idle(seconds - 0.5)
      let start = Date().timeIntervalSince(left)
      app.activate()
      let back = Date().timeIntervalSince(left)
      print("BOUNDARY-PROOF target=\(seconds) activate-start=\(String(format: "%.2f", start)) foreground=\(String(format: "%.2f", back))")
      return back
    }
    let early = away(599)
    idle(2.5)
    XCTAssertEqual(menu.count, 1, "back in the thread after \(early) s")
    shot("boundary-9-59-thread")
    let late = away(601)
    wait("Home after \(late) s", timeout: 20) { self.app.webViews.buttons["Inbox"].exists && menu.count == 0 }
    // The app is still growing back from the switcher: shoot the settled frame.
    idle(1.5)
    shot("boundary-10-01-home")
    print("BOUNDARY-PROOF resumed=\(early) home=\(late)")
  }

  /// Rotation with a draft and an open sheet: nothing is lost on the way back. In landscape the
  /// page is 874 pt wide; with Calm UI it keeps the phone's screens and bar (ADR 0075 F69), and
  /// legacy draws its wide layout as before. Portrait before and after must keep the draft, the
  /// sheet and every control.
  func testCalmRotation() throws {
    let fixture = ProcessInfo.processInfo.environment["QA_CALM"] ?? ""
    try XCTSkipIf(fixture != "idle" && fixture != "legacy", "Rotation runs on the idle and legacy fixtures")
    let calm = fixture == "idle"
    launch(["-calmUi", calm ? "YES" : "NO"])
    let inbox = app.webViews.buttons["Inbox"]
    let projects = calm ? app.buttons["nav-projects"] : app.webViews.buttons["Open projects and threads"]
    let probe = app.staticTexts["sheet-probe"]
    XCTAssertTrue((calm ? inbox : field).waitForExistence(timeout: 15))
    clearField()
    field.tap()
    field.typeText("Rotate draft")
    if calm {
      tapAtCentre(inbox)
      wait("Inbox") { probe.exists && probe.label.hasPrefix("sheet=inbox ") }
    }
    XCUIDevice.shared.orientation = .landscapeLeft
    idle(2)
    shot("rotation-\(fixture)-landscape")
    print("CALM-PROOF rotation \(fixture) landscape field=\(field.exists) sheet=\(probe.exists) frame=\(app.frame.size)")
    XCUIDevice.shared.orientation = .portrait
    idle(2)
    shot("rotation-\(fixture)-portrait")
    print("CALM-PROOF rotation \(fixture) portrait page=\(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'CalmWeb'")).firstMatch.label)")
    if calm {
      // The landscape page is still the phone's (F69), so the sheet may stay; it must not come
      // back half-alive. Home is whole and its controls are usable.
      print("CALM-PROOF rotation sheet after turning back: \(probe.exists ? probe.label : "closed")")
      if probe.exists { tapAtCentre(app.buttons["Close Inbox"]) }
      wait("Home after the turn") { !probe.exists && projects.exists && inbox.exists }
      for control in [projects, inbox] {
        XCTAssertGreaterThanOrEqual(control.frame.height, 44)
        XCTAssertGreaterThanOrEqual(control.frame.width, 44)
      }
    }
    for control in [plus, field, send] { XCTAssertTrue(control.waitForExistence(timeout: 5), control.identifier) }
    XCTAssertEqual(fieldText, "Rotate draft", "the draft survives the turn")
    clearField()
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
    // The app is still growing back from the switcher: shoot the settled frame.
    idle(1.5)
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
