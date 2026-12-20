import XCTest

/// Home as the root, the project sheet and where the app reopens (ADR 0048 F5).
final class HomeUITests: HubUITestCase {
  private var onHome: Bool { app.webViews.buttons["Search or jump to…"].exists && !field.exists }
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
  /// Calm Home's More tools row (NavA): on Home whatever waits, unlike View all.
  private var moreTools: XCUIElement { app.webViews.buttons["More tools"] }
  /// The bar hides while typing (NavA): put the keyboard away, as a reader would.
  private func putKeyboardAway() {
    guard app.keyboards.firstMatch.exists else { return }
    let bar = app.otherElements["composer-bar"]
    bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
      .press(forDuration: 0.05, thenDragTo: bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 2.5)))
    wait("the keyboard to go") { !self.app.keyboards.firstMatch.exists }
    idle(0.5)
  }

  /// Home's list scrolls in its own room above the bar (home.css). Phone B's two-row bar and its
  /// Project and Agent row leave less room, so with a card More tools can start at the room's faded
  /// edge, half under that row. Scroll it fully above the row first, as a reader would.
  private func revealAboveBar(_ element: XCUIElement) {
    let row = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Project:")).firstMatch
    let bar = app.otherElements["composer-bar"]
    guard row.exists || bar.exists else { return }
    func floor() -> CGFloat { row.exists ? row.frame.minY : bar.frame.minY }
    for _ in 0..<3 where element.exists && element.frame.maxY > floor() {
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
      start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -(element.frame.maxY - floor() + 40))))
      idle(0.6)
    }
    // A held engine's card (iPhone audit 16) sits in the page's footer above the bar and can cover
    // the list's last rows, More tools among them: scroll the list to its end, until it stops.
    guard app.webViews.buttons["Open Health"].exists else {
      XCTAssertLessThanOrEqual(element.frame.maxY, floor(), "\(element.label) cannot be scrolled above the bar")
      return
    }
    for _ in 0..<4 where element.exists {
      let before = element.frame.minY
      let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
      start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -160)))
      idle(0.6)
      if abs(element.frame.minY - before) < 1 { break }
    }
    XCTAssertLessThanOrEqual(element.frame.maxY, floor(), "\(element.label) cannot be scrolled above the bar")
  }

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

  /// Calm slice 21 (ADR 0071): with no Calm UI choice stored, as on a fresh install, the app opens
  /// in Calm UI, and the way back stays in sight: Home's gear opens Settings with the switch on.
  func testCalmIsTheDefault() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["QA_CALM"] == "idle", "Use --calm idle")
    launch(calmChoice: false)
    let probe = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'CalmWeb '")).firstMatch
    XCTAssertTrue(probe.waitForExistence(timeout: 20))
    idle(2)
    shot("default-portrait")
    XCUIDevice.shared.orientation = .landscapeLeft
    idle(2)
    shot("default-landscape")
    XCUIDevice.shared.orientation = .portrait
    idle(2)
    print("CALM-PROOF default \(probe.label)")
    XCTAssertTrue(probe.label.contains("flag=true"), "no stored choice must read as Calm: \(probe.label)")
    let gear = app.webViews.buttons["Settings"]
    XCTAssertTrue(gear.waitForExistence(timeout: 5), "Home shows the Settings gear")
    XCTAssertTrue(gear.isHittable)
    tapAtCentre(gear)
    let toggle = app.switches["Calm UI"].firstMatch
    XCTAssertTrue(toggle.waitForExistence(timeout: 5), "Settings offers the Calm UI switch")
    XCTAssertEqual(toggle.value as? String, "1")
    shot("default-settings")
  }

  /// The real native field, not another web textarea, owns its selection and newline.
  /// A keyboard, draft and destination can be checked here; this is not physical VoiceOver proof.
  func testPhoneBEditingKeepsDestinationAndNewline() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["QA_CALM"] == "idle", "Use --calm idle")
    launch(["-calmUi", "YES"])
    XCTAssertTrue(moreTools.waitForExistence(timeout: 15))
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    clearField()
    field.tap()
    field.typeText("one")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    // Both chips are popover triggers (aria-haspopup): XCUITest sees Other with the pop-up trait, not Button.
    let project = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Project:")).firstMatch
    let engine = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Agent:")).firstMatch
    for target in [project, engine, plus, field, mic, send] {
      XCTAssertTrue(target.exists)
      XCTAssertGreaterThanOrEqual(target.frame.width, 44)
      XCTAssertGreaterThanOrEqual(target.frame.height, 44)
    }
    XCTAssertFalse(app.webViews.textViews["Message"].exists)
    plus.tap()
    let newLine = app.buttons["New line"]
    XCTAssertTrue(newLine.waitForExistence(timeout: 5))
    newLine.tap()
    field.typeText("two")
    wait("New line inserted into the same draft without sending") { self.fieldText == "one\ntwo" }
    XCTAssertTrue(moreTools.exists)
    shot("phone-b-home-keyboard-destination")
    clearField()
  }

  // Run with --calm. Inspect the actual combined tree, including SwiftUI controls.
  func testCalmControls() throws {
    let fixture = ProcessInfo.processInfo.environment["QA_CALM"] ?? ""
    try XCTSkipIf(fixture.isEmpty, "Use --calm to select a fixture")
    let options = ["-calmUi", fixture == "legacy" ? "NO" : "YES", "-reopenAfterSeconds", "8"]
    launch(options)
    let calm = fixture != "legacy"
    let home = calm ? moreTools : app.webViews.buttons["Search or jump to…"]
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
      // More tools can sit under the keyboard when Home has a card: put it away first.
      putKeyboardAway()
      revealAboveBar(home)
      tapAtCentre(home)
      checkSheet("tools", "large")
      tapAtCentre(app.buttons["Close More tools"])
      wait("More tools to release its sheet") {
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
    // Craft Lab stays hidden behind a long press on the title (ADR 0048 §4, ADR 0075 F35);
    // the release opens no thread menu.
    menu.firstMatch.press(forDuration: 1.0)
    let lab = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'Craft Lab'")).firstMatch
    XCTAssertTrue(lab.waitForExistence(timeout: 6), "a long press on the title opens Craft Lab")
    XCTAssertFalse(app.buttons["Rename"].exists, "the long press opens no thread menu")
    // The hidden lab's close button predates the 30-point check; a plain tap closes it.
    app.webViews.buttons["Close Craft Lab without saving"].firstMatch.tap()
    wait("Craft Lab to close") { !lab.exists }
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
    // Quarantined (slice 21): "Home after the cutoff" times out now and then, on main as well
    // (paired runs in #360). It runs only with TEST_RUNNER_QA_CUTOFF=1 until it is fixed;
    // `--boundary` (testCalmReturnBoundary) proves the real ten-minute return.
    if ProcessInfo.processInfo.environment["QA_CUTOFF"] == "1" {
      XCUIDevice.shared.press(.home)
      idle(11)
      app.activate()
      wait("Home after the cutoff") { home.exists && !back.exists }
    }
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
    let viewAll = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "View all")).firstMatch
    let moreTools = app.webViews.buttons["More tools"]
    let projects = app.buttons["nav-projects"]
    let homeTab = app.buttons["nav-home"]
    let projectsPage = app.webViews.staticTexts["Projects"].firstMatch
    let probe = app.staticTexts["sheet-probe"]
    XCTAssertTrue(moreTools.waitForExistence(timeout: 15))
    XCTAssertFalse(app.webViews.buttons["Inbox"].exists, "no Inbox label on the phone (NavA)")
    func button(_ label: String, prefix: Bool = false) -> XCUIElement {
      app.webViews.buttons.matching(NSPredicate(format: prefix ? "label BEGINSWITH %@" : "label == %@", label)).firstMatch
    }
    func dialog(_ label: String) -> XCUIElement {
      app.otherElements.matching(NSPredicate(format: "label == %@", label + ", web dialog")).firstMatch
    }
    func sheet(_ id: String, from opener: XCUIElement) {
      if id == "tools" { revealAboveBar(opener) }
      tapAtCentre(opener)
      wait("the \(id) sheet") { probe.exists && probe.label.hasPrefix("sheet=\(id) ") }
      idle(0.6)
    }
    func openProjects() {
      projects.tap()
      wait("the Projects screen") { projectsPage.exists && !probe.exists }
    }
    func close(_ label: String) {
      tapAtCentre(button(label))
      wait("\(label) to close") { !probe.exists }
    }
    func backHome() {
      homeTab.tap()
      wait("Home") { moreTools.exists && !probe.exists }
      idle(0.6)
    }

    // R01 R11 (F17, F23): Home's one action opens the thread at the question, in one tap.
    let card = button("Allow a rest day?", prefix: true)
    XCTAssertTrue(card.waitForExistence(timeout: 10), "the question is Home's one action")
    shot("route-home")
    tapAtCentre(card)
    wait("R01 the thread", timeout: 15) { self.field.exists && self.pageText("Allow a rest day?").exists }
    print("CALM-PROOF route R01 R11 card taps=1")
    backHome()

    // R10 and R12: All work (View all) with its filters; a review row opens its thread directly.
    sheet("inbox", from: viewAll)
    shot("route-All-work")
    for name in ["Follow up", "Reviews", "Auto-runs", "All"] {
      let filter = app.webViews.switches[name]
      tapAtCentre(filter)
      wait("filter \(name) selected") { (filter.value as? String) == "1" }
    }
    print("CALM-PROOF route R10 filters")
    let row = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", "Practice streaks", "Uncommitted")).firstMatch
    tapAtCentre(row)
    wait("R12 R13 the thread", timeout: 15) { !probe.exists && self.field.exists }
    print("CALM-PROOF route R12 R13 taps=2")
    backHome()

    // More tools (F24): each tool's page opens in the same sheet, with Back to the list.
    let tools: [(String, String, String, String?)] = [
      ("R03", "brief", "Morning brief", "No morning brief available."),
      ("R16", "ci", "Pull requests and CI", "Watch service unavailable."),
      ("R02", "health", "Health", "No agent alerts."),
      ("R22", "usage", "Usage and limits", "Claude · Current"),
      ("R15", "jobs", "Auto-runs", nil),
      ("R04", "digest", "Brain digest", nil),
      ("R05", "tidy", "Weekly tidy up", "Tap tempo · Rhythm"),
      ("R09", "update", "Hub update", "Update information unavailable."),
      ("R21", "brain", "Global Brain", "Global Brain · Markdown across all projects")
    ]
    func findTool(_ words: String) {
      let find = app.webViews.searchFields["Find a tool"].firstMatch
      tapAtCentre(find)
      wait("the keyboard") { self.app.keyboards.firstMatch.exists }
      app.typeText(words)
      idle(0.4)
    }
    sheet("tools", from: moreTools)
    shot("route-More-tools")
    for (route, _, title, text) in tools {
      // The last tools sit below the fold: found by name, as a reader would.
      if route == "R21" { findTool("brain") }
      tapAtCentre(button(title, prefix: true))
      wait("\(route) \(title)") { button("Back to tools").exists }
      if let text {
        XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 5), "\(route): \(text)")
        // S04: a page says its state once.
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label == %@", text)).count, 1, "\(route) says it once")
      }
      XCTAssertTrue(probe.label.hasPrefix("sheet=tools "), "\(route) stays in the sheet")
      shot("route-" + title.replacingOccurrences(of: " ", with: "-"))
      print("CALM-PROOF route \(route) \(title) taps=2")
      // R21 keeps its actions on its page: Pull, Sync and Push with a git brain (none here), and Inspect.
      if route == "R21" { XCTAssertTrue(button("Inspect Global Brain").exists) }
      tapAtCentre(button("Back to tools"))
      XCTAssertTrue(button(title, prefix: true).waitForExistence(timeout: 5), "\(route) returns to the list")
    }
    close("Close More tools")

    // R06, R27 and the inspector: the page's own dialogs, from More tools.
    for (route, key, heading, closer) in [("R06", "Search or jump to…", "Command palette", "Close command palette"),
                                          ("R27", "Projects and threads", "Companies and threads", "Home")] {
      sheet("tools", from: moreTools)
      if route == "R27" { findTool("sidebar") }
      tapAtCentre(button(key, prefix: true))
      let search = app.searchFields["Search threads, messages and actions"]
      wait("\(route) \(heading)", timeout: 10) { (route == "R06" ? search.exists : dialog(heading).exists) && !probe.exists }
      idle(1.2)
      shot("route-" + heading.replacingOccurrences(of: " ", with: "-"))
      print("CALM-PROOF route \(route) \(key) taps=2")
      tapAtCentre(route == "R06" ? app.buttons["Cancel"] : button(closer))
      wait("Home after \(heading)", timeout: 15) { !dialog(heading).exists && !probe.exists && moreTools.exists }
    }
    sheet("tools", from: moreTools)
    findTool("inspector")
    tapAtCentre(button("Inspector", prefix: true))
    wait("R27 Inspector") { probe.exists && probe.label.hasPrefix("sheet=inspector ") }
    print("CALM-PROOF route Inspector taps=2")
    tapAtCentre(app.buttons["Close inspector"].firstMatch)
    wait("Inspector to close") { !probe.exists }

    // Projects (F26): one creation entry, a project's tools in its menu, Back to Projects.
    let pages: [(String, String, String, String)] = [
      ("R07", "New", "Start a project", "Start a project"),
      ("R20", "New", "Register repository", "Register repository"),
      ("R08", "Rhythm actions", "Proposals", "Proposals"),
      ("R19", "Rhythm actions", "File map", "File map")
    ]
    // A menu's button (aria-haspopup) reaches XCUITest as a plain element, not a button.
    func menuButton(_ label: String) -> XCUIElement {
      app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }
    openProjects()
    shot("route-Projects")
    for (route, menu, item, heading) in pages {
      tapAtCentre(menuButton(menu))
      // The app's own pull-down menu (ADR 0057), outside the page.
      let choice = app.buttons.matching(NSPredicate(format: "label == %@", item)).firstMatch
      XCTAssertTrue(choice.waitForExistence(timeout: 5), "\(route) \(item)")
      idle(0.5)
      choice.tap()
      wait("\(route) \(heading)") { button("Back to Projects").exists && self.app.webViews.staticTexts[heading].exists }
      shot("route-" + heading.replacingOccurrences(of: " ", with: "-"))
      print("CALM-PROOF route \(route) \(menu) \(item) taps=3")
      tapAtCentre(button("Back to Projects"))
      wait("Projects after \(route)") { projectsPage.exists && !probe.exists && menuButton("New").exists }
    }

    // R17 and R18: a thread from Projects; New thread writes in the chosen project, creating nothing yet.
    tapAtCentre(menuButton("Rhythm actions"))
    let newThread = app.buttons.matching(NSPredicate(format: "label == %@", "New thread")).firstMatch
    XCTAssertTrue(newThread.waitForExistence(timeout: 5))
    idle(0.5)
    newThread.tap()
    wait("New thread to leave Projects") { !probe.exists && !projectsPage.exists }
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    print("CALM-PROOF route R18 taps=3")
  }

  /// The real ten-minute rule with the app genuinely suspended (no shortened interval): back in
  /// the last thread at about 9:59, on Home at about 10:00. Opt in with `--boundary`; it takes
  /// about 21 minutes. The test's clock is the reference, so each return is logged with the
  /// seconds the app was away, accurate to about half a second.
  func testCalmReturnBoundary() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_BOUNDARY"] != "1", "Opt in with --boundary (about 21 minutes)")
    launch(["-calmUi", "YES"])
    XCTAssertTrue(moreTools.waitForExistence(timeout: 15))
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
    wait("Home after \(late) s", timeout: 20) { self.moreTools.exists && menu.count == 0 }
    // The app is still growing back from the switcher: shoot the settled frame.
    idle(1.5)
    shot("boundary-10-01-home")
    print("BOUNDARY-PROOF resumed=\(early) home=\(late)")
  }

  /// Local search (ADR 0075 F29, audit 05 session 07): an empty search starts with recent work,
  /// a word only a reply says finds its thread with the words around it, and opening the result
  /// lands in that thread at the reply. Developer commands stay out of the empty list.
  func testLocalSearch() throws {
    let fixture = ProcessInfo.processInfo.environment["QA_CALM"] ?? ""
    try XCTSkipIf(fixture != "idle" && fixture != "active", "Search runs on the idle or active fixture")
    launch(["-calmUi", "YES"])
    XCTAssertTrue(moreTools.waitForExistence(timeout: 15))
    let probe = app.staticTexts["sheet-probe"]
    revealAboveBar(moreTools)
    tapAtCentre(moreTools)
    wait("More tools") { probe.exists && probe.label.hasPrefix("sheet=tools ") }
    idle(0.6)
    tapAtCentre(app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Search or jump to")).firstMatch)
    let palette = app.searchFields["Search threads, messages and actions"]
    wait("one native search field", timeout: 10) { palette.exists && self.app.webViews.searchFields.count == 0 }
    // A native cell's own label is empty; its title and its "group · detail" line are texts in it.
    let rows = app.tables.cells
    func row(_ words: String) -> XCUIElement {
      rows.containing(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }
    XCTAssertTrue(row("Recent").waitForExistence(timeout: 5), "an empty search starts with recent work")
    XCTAssertFalse(row("Ask @").exists)
    shot("search-empty")
    if !app.keyboards.firstMatch.exists { tapAtCentre(palette) }
    wait("the keyboard") { self.app.keyboards.firstMatch.exists }
    app.typeText("consecutive")
    let result = row("Count consecutive practice days")
    wait("a passage from the reply", timeout: 8) { result.exists }
    let lines = result.staticTexts.allElementsBoundByIndex.map(\.label)
    XCTAssertTrue(lines.contains { $0.hasPrefix("In messages") }, "the passage is under In messages: \(lines)")
    shot("search-passage")
    print("SEARCH-PROOF passage=\(lines.joined(separator: " | "))")

    tapAtCentre(result)
    wait("the thread at the reply", timeout: 15) { !palette.exists && self.pageText("Count consecutive practice days. A missed day resets the streak.").exists }
    idle(0.8)
    shot("search-jumped")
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
    let inbox = moreTools
    let projects = calm ? app.buttons["nav-projects"] : app.webViews.buttons["Open projects and threads"]
    let probe = app.staticTexts["sheet-probe"]
    // Legacy Home has no field since the native bar (session 09): the draft goes in a thread.
    if calm { XCTAssertTrue(inbox.waitForExistence(timeout: 15)) } else { openThread("Practice streaks on the home screen") }
    clearField()
    field.tap()
    field.typeText("Rotate draft")
    if calm {
      // With the keyboard up, a held engine's card (iPhone audit 16) sits above the field and can
      // cover More tools, the list's last row, while the list scrolls in its own room above it.
      // Scroll the list to its end, as a reader would, then one tap with the keyboard still up
      // opens More tools, and the engine stays as it was (the touch did not reach the card).
      let engine = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "Agent:")).firstMatch
      XCTAssertTrue(engine.waitForExistence(timeout: 5), "the Agent row above the field")
      let engineBefore = engine.label
      for _ in 0..<4 {
        let before = inbox.frame.minY
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.22))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -100)))
        idle(0.6)
        if abs(inbox.frame.minY - before) < 1 { break }
      }
      XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard stays up while the list scrolls")
      shot("rotation-keyboard-up")
      tapAtCentre(inbox)
      wait("More tools") { probe.exists && probe.label.hasPrefix("sheet=tools ") }
      print("CALM-PROOF rotation engine before=\(engineBefore) after=\(engine.label)")
      XCTAssertEqual(engine.label, engineBefore, "the tap reached More tools, not the held engine's card")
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
      if probe.exists { tapAtCentre(app.buttons["Close More tools"]) }
      wait("the sheet to close") { !probe.exists }
      // The draft may take its keyboard back, and the bar steps aside for it (NavA).
      idle(0.8)
      putKeyboardAway()
      wait("Home after the turn") { projects.exists && inbox.exists }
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

  /// Phone Home with real work (ADR 0073 NavA; ADR 0075 F14, F16, F17, F23, F24, F25, F26, F65).
  /// Runs with `--calm attention`: a plan waiting, a question with changes, two failures in two
  /// projects and a replayed Antigravity run. Every row opens its object in one tap.
  func testHomeAttention() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CALM"] != "attention", "Use --calm attention")
    launch(["-calmUi", "YES"])
    func button(_ label: String, prefix: Bool = false) -> XCUIElement {
      app.webViews.buttons.matching(NSPredicate(format: prefix ? "label BEGINSWITH %@" : "label == %@", label)).firstMatch
    }
    let probe = app.staticTexts["sheet-probe"]
    let homeTab = app.buttons["nav-home"]
    let projectsTab = app.buttons["nav-projects"]
    func goHome() {
      putKeyboardAway()
      XCTAssertTrue(homeTab.waitForExistence(timeout: 5))
      homeTab.tap()
      wait("Home", timeout: 10) { button("View all", prefix: true).exists }
      idle(0.8)
    }

    // F17: one direct action with its project, the whole row one 44 pt target.
    let card = button("Review plan Rhythm · Lesson plan for week two")
    XCTAssertTrue(card.waitForExistence(timeout: 20), "the plan is Home's one action")
    XCTAssertGreaterThanOrEqual(card.frame.height, 44)
    XCTAssertFalse(app.webViews.buttons["Inbox"].exists, "no Inbox label on the phone (NavA)")
    let settings = button("Settings")
    XCTAssertTrue(settings.exists, "Settings stays visible on Home")
    // F16: two recents, unique, none of them the card's thread.
    let recents = app.webViews.buttons.matching(NSPredicate(format: "label MATCHES %@", ".* (Rhythm|Studio) · (Just now|[0-9]+ (min|h) ago|Yesterday)")).allElementsBoundByIndex
    print("CALM-PROOF recents \(recents.map(\.label))")
    XCTAssertLessThanOrEqual(recents.count, 2)
    XCTAssertFalse(recents.contains { $0.label.hasPrefix("Lesson plan") }, "the card's thread is not repeated")
    // A failed thread is never a plain recent: it is in View all with its state (F16, F14).
    for failed in ["Tap tempo", "Session notes"] {
      XCTAssertFalse(recents.contains { $0.label.hasPrefix(failed) }, "\(failed) is not a plain recent")
    }
    // F17: View all with the actual count.
    let viewAll = button("View all", prefix: true)
    XCTAssertTrue(viewAll.exists)
    print("CALM-PROOF view-all \(viewAll.label)")
    shot("attention-home")

    // F23 and F24: All work holds work, and a row opens its thread at once, no relay page.
    tapAtCentre(viewAll)
    wait("All work", timeout: 10) { probe.exists && probe.label.hasPrefix("sheet=inbox ") }
    idle(1)
    shot("attention-all-work")
    XCTAssertFalse(button("Health", prefix: true).exists, "tools are not work (F24)")
    func sheetRow(_ title: String, _ words: String) -> XCUIElement {
      app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", title, words)).firstMatch
    }
    let failedRow = sheetRow("Tap tempo", "Failed")
    XCTAssertTrue(failedRow.waitForExistence(timeout: 5))
    // F14: each failure can be dismissed from its row, also behind the waiting plan.
    for failed in ["Tap tempo", "Session notes"] {
      let dismiss = button("Dismiss failure: \(failed)")
      XCTAssertTrue(dismiss.exists, "\(failed) has Dismiss")
      XCTAssertGreaterThanOrEqual(dismiss.frame.height, 44)
    }
    print("CALM-PROOF failed-row \(failedRow.label)")
    tapAtCentre(failedRow)
    wait("Tap tempo opens directly", timeout: 15) { !probe.exists && self.field.exists && self.pageText("Claude needs a fresh sign-in").exists }
    print("CALM-PROOF route R01 failure taps=2")
    // F14: the thread's failure card offers Dismiss too, quiet and last.
    XCTAssertTrue(button("Dismiss").waitForExistence(timeout: 5), "the failure card has Dismiss")
    idle(0.5)
    shot("attention-thread-failure")
    // Seeing the failure for more than a second, and writing a draft beside it (F14).
    idle(2)
    clearField()
    field.tap()
    field.typeText("ok")
    goHome()

    // F14: after a relaunch the failure and the draft are both still there.
    app.terminate()
    launch(["-calmUi", "YES"])
    wait("Home again", timeout: 20) { button("View all", prefix: true).exists }
    tapAtCentre(button("View all", prefix: true))
    wait("All work again", timeout: 10) { probe.exists && probe.label.hasPrefix("sheet=inbox ") }
    let both = sheetRow("Tap tempo", "Failed")
    XCTAssertTrue(both.waitForExistence(timeout: 5))
    print("CALM-PROOF F14 \(both.label)")
    XCTAssertTrue(both.label.contains("Failed") && both.label.contains("Unsent draft"), "draft and failure together: \(both.label)")
    shot("attention-failure-and-draft")
    // F14: Dismiss settles one failure; the other, with its draft, stays.
    tapAtCentre(button("Dismiss failure: Session notes"))
    wait("Session notes' failure to leave", timeout: 10) { !self.sheetRowExists("Session notes", "Failed") }
    XCTAssertTrue(sheetRow("Tap tempo", "Failed").exists, "the other failure stays")
    idle(0.8)
    shot("attention-dismissed")
    // S03: an empty filter says so, its buttons apart.
    // A pressed filter reads as a toggle to XCUITest, not a button: find it by its name.
    func filter(_ name: String) -> XCUIElement {
      app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType != %d", name, XCUIElement.ElementType.staticText.rawValue)).firstMatch
    }
    tapAtCentre(filter("Auto-runs"))
    XCTAssertTrue(app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Nothing in Auto-runs'")).firstMatch.waitForExistence(timeout: 5))
    idle(0.5)
    shot("attention-empty-filter")
    tapAtCentre(filter("All"))
    tapAtCentre(button("Close All work"))
    wait("All work to close") { !probe.exists }

    // F65: a run started in a thread shows on Home as one line beside Soot that opens it.
    projectsTab.tap()
    // Projects opens with Home's project unfolded and the others folded (F26).
    let studio = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Studio' AND NOT (label CONTAINS 'actions')")).firstMatch
    XCTAssertTrue(studio.waitForExistence(timeout: 10))
    let rehearsal = sheetRow("Arrange a rehearsal", "Antigravity")
    XCTAssertFalse(rehearsal.exists, "Studio starts folded")
    shot("attention-projects")
    tapAtCentre(studio)
    XCTAssertTrue(rehearsal.waitForExistence(timeout: 5))
    tapAtCentre(rehearsal)
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    clearField()
    field.tap()
    field.typeText("Plan the rehearsal")
    send.tap()
    wait("the message to be sent", timeout: 20) { self.pageText("Plan the rehearsal").exists }; idle(6)
    goHome()
    let running = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Running. Studio")).firstMatch
    XCTAssertTrue(running.waitForExistence(timeout: 15), "the running line on Home")
    print("CALM-PROOF F65 \(running.label)")
    idle(2.5)
    shot("attention-running")
    tapAtCentre(running)
    wait("the run's thread", timeout: 15) { self.field.exists && self.pageText("Plan the rehearsal").exists }
    print("CALM-PROOF route R01 running taps=1")
    goHome()

    // F24: More tools, found by a familiar word.
    tapAtCentre(button("More tools"))
    wait("More tools", timeout: 10) { probe.exists && probe.label.hasPrefix("sheet=tools ") }
    idle(1)
    shot("attention-more-tools")
    let find = app.webViews.searchFields["Find a tool"].firstMatch
    XCTAssertTrue(find.waitForExistence(timeout: 5))
    // The sheet's page is a second window XCUITest cannot hit-test: touch by position, then type.
    tapAtCentre(find)
    wait("the keyboard") { self.app.keyboards.firstMatch.exists }
    app.typeText("quota")
    XCTAssertTrue(button("Usage and limits", prefix: true).waitForExistence(timeout: 5))
    XCTAssertFalse(button("Health", prefix: true).exists)
    tapAtCentre(button("Close More tools"))
    wait("More tools to close") { !probe.exists }

    // F26: Projects searches every project and keeps its search and folds after a thread.
    projectsTab.tap()
    let search = app.webViews.searchFields["Search projects and threads"].firstMatch
    XCTAssertTrue(search.waitForExistence(timeout: 10))
    search.tap()
    search.typeText("tempo")
    let tempo = sheetRow("Tap tempo", "Claude ·")
    XCTAssertTrue(tempo.waitForExistence(timeout: 5))
    XCTAssertFalse(sheetRow("Session notes", "Claude ·").exists)
    shot("attention-projects-search")
    tapAtCentre(tempo)
    XCTAssertTrue(field.waitForExistence(timeout: 15))
    app.webViews.buttons["Back to Projects"].tap()
    wait("Projects with its search", timeout: 10) { (search.value as? String) == "tempo" }
    print("CALM-PROOF F26 search kept")
  }

  private func sheetRowExists(_ title: String, _ words: String) -> Bool {
    app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", title, words)).firstMatch.exists
  }
}
