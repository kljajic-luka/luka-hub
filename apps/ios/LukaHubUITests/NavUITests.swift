import XCTest

/// Home, Thread and Projects in the app's bar (ADR 0073 NavA, F09, F10; ADR 0075 F52, F69).
/// Runs with `--calm idle`. The app's probe names each move ("home>projects slide", "swipe
/// cancelled"), so a move that happened without a slide, or did not happen, fails here.
final class NavUITests: HubUITestCase {
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
  private var navProbe: XCUIElement { app.staticTexts["nav-probe"] }
  private func tab(_ name: String) -> XCUIElement { app.buttons["nav-\(name)"] }
  private func back(_ to: String) -> XCUIElement { app.webViews.buttons["Back to \(to)"] }
  private var projectsHeading: XCUIElement { app.webViews.staticTexts["Projects"].firstMatch }
  private var bar: XCUIElement { app.otherElements["nav-bar"] }

  private func moved(_ expected: String, file: StaticString = #filePath, line: UInt = #line) {
    // Reduce Motion: the same change, at once instead of a slide (ADR 0073).
    let what = UIAccessibility.isReduceMotionEnabled ? expected.replacingOccurrences(of: " slide", with: " instant") : expected
    wait("the bar to report \(what)", timeout: 10, { self.navProbe.exists && self.navProbe.label.hasSuffix(what) }, file: file, line: line)
    print("NAV-PROOF \(navProbe.label)")
  }

  private func selected(_ name: String) -> Bool { tab(name).isSelected }

  /// F10 A: the live message bar never stands still over a moving screen. It waits, hidden, while
  /// its screen moves (`held`), or a picture of it rides the thread under the finger (`carried`).
  private func messageBar(_ expected: String, file: StaticString = #filePath, line: UInt = #line) {
    print("MSG-PROOF \(navProbe.label)")
    XCTAssertTrue(navProbe.label.contains("msg=\(expected)"), "message bar: \(navProbe.label)", file: file, line: line)
  }

  private func putKeyboardAway() {
    guard app.keyboards.firstMatch.exists else { return }
    let bar = app.otherElements["composer-bar"]
    bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2))
      .press(forDuration: 0.05, thenDragTo: bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 2.5)))
    wait("the keyboard to go") { !self.app.keyboards.firstMatch.exists }
    idle(0.5)
  }

  private func type(_ text: String) {
    field.tap()
    wait("the keyboard") { self.app.keyboards.firstMatch.exists }
    field.typeText(text)
  }

  /// Edge swipe from the left: `distance` in points, slowly, so the finger is followed.
  private func edgeSwipe(_ distance: CGFloat) {
    let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.45))
    edge.press(forDuration: 0.1, thenDragTo: edge.withOffset(CGVector(dx: distance, dy: 0)),
               withVelocity: .slow, thenHoldForDuration: 0.1)
  }

  /// Shortened clock on an isolated fixture. The separate --boundary run uses wall time.
  func testReturnKeepsExactDraftWithKeyboardDown() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CALM"] != "idle", "Use --calm idle")
    launch(["-calmUi", "YES", "-reopenAfterSeconds", "8"])
    let id = try XCTUnwrap(threads["Practice streaks on the home screen"])
    let link = try XCTUnwrap(URL(string: "lukahub://thread/\(id)"))
    app.open(link)
    wait("the linked conversation") { self.selected("thread") && self.field.exists }
    clearField()
    let draft = "Unsent test draft"
    type(draft)
    wait("the exact draft") { self.fieldText == draft }
    XCUIDevice.shared.press(.home)
    idle(1)
    app.activate()
    wait("a short return to the thread") { self.selected("thread") && self.fieldText == draft }
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    shot("return-short")
    XCUIDevice.shared.press(.home)
    idle(9)
    app.activate()
    wait("Home after the cutoff") { self.selected("home") && self.field.exists }
    XCTAssertNotEqual(fieldText, draft)
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    shot("return-long")
    tab("thread").tap()
    wait("one tap back to the draft") { self.selected("thread") && self.fieldText == draft }
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    clearField()
  }

  func testNativeDestinations() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CALM"] != "idle", "Use --calm idle")
    launch(["-calmUi", "YES"])
    XCTAssertTrue(tab("home").waitForExistence(timeout: 20), "the bar never appeared")
    wait("Home selected") { self.selected("home") }
    for name in ["home", "thread", "projects"] {
      XCTAssertGreaterThanOrEqual(tab(name).frame.height, 44, "\(name) is a 44 pt target")
      XCTAssertGreaterThanOrEqual(tab(name).frame.width, 44)
    }
    // F52: Settings is one visible tap from Home, not a two-finger press.
    let gear = app.webViews.buttons["Settings"]
    XCTAssertTrue(gear.waitForExistence(timeout: 5))
    XCTAssertTrue(gear.isHittable)
    XCTAssertFalse(app.webViews.buttons["Open projects and threads"].exists, "Projects lives in the bar")
    clearField()
    shot("nav-home")

    // A draft on Home; the bar steps aside for the keyboard and comes back after.
    type("Home draft")
    wait("the bar to step aside while typing") { !self.tab("home").exists }
    putKeyboardAway()
    XCTAssertTrue(tab("home").waitForExistence(timeout: 3))

    // Projects slides in from the right. The message bar is not there.
    tab("projects").tap()
    moved("home>projects slide")
    messageBar("held")
    XCTAssertTrue(selected("projects"))
    XCTAssertTrue(projectsHeading.waitForExistence(timeout: 5))
    wait("no message bar on Projects") { !self.field.exists }
    idle(0.6)
    shot("nav-projects")

    // F10: a thread from Projects. Projects stays painted until the thread is, then slides.
    let title = "Practice streaks on the home screen"
    // The Projects row names its engine; Home's recent row behind names the project instead.
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS 'Claude'", title)).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 6))
    row.tap()
    moved("projects>thread slide")
    messageBar("held")
    XCTAssertTrue(back("Projects").waitForExistence(timeout: 5), "Back names where it goes")
    XCTAssertTrue(selected("thread"))
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertEqual(fieldText, "", "the Home draft stays on Home")
    type("Thread draft")
    putKeyboardAway()
    idle(0.5)
    shot("nav-thread-from-projects")

    // F09: a short pull is cancelled. Nothing in the page changed: same thread, same draft.
    edgeSwipe(60)
    moved("swipe cancelled")
    XCTAssertTrue(navProbe.label.contains("under=picture"), "Projects itself, not a blank, lies under the thread")
    messageBar("carried")
    XCTAssertTrue(field.isHittable, "the message bar is back after a cancelled swipe")
    XCTAssertTrue(back("Projects").exists)
    XCTAssertEqual(fieldText, "Thread draft")
    // A long one goes back to Projects, where the thread came from.
    edgeSwipe(app.frame.width * 0.7)
    moved("thread>projects swiped")
    messageBar("held")
    // The bar picks Projects as the swipe is released, not once the spring's tail has settled.
    XCTAssertTrue(navProbe.label.contains("bar=projects"), "the bar lagged the screen: \(navProbe.label)")
    XCTAssertTrue(projectsHeading.waitForExistence(timeout: 5))
    XCTAssertTrue(selected("projects"))
    shot("nav-back-to-projects")

    // The Thread tab brings the same conversation and its draft back.
    tab("thread").tap()
    moved("projects>thread slide")
    messageBar("held")
    wait("the thread's draft") { self.fieldText == "Thread draft" }
    XCTAssertTrue(field.isHittable, "the message bar came in with its thread")
    XCTAssertTrue(back("Projects").exists)

    // Home keeps its own draft.
    tab("home").tap()
    moved("thread>home slide")
    wait("the Home draft") { self.fieldText == "Home draft" }

    // Taps while a slide runs: each carries on from where the last one is, ending on the last.
    tab("projects").tap()
    tab("thread").tap()
    tab("projects").tap()
    moved("thread>projects slide")
    XCTAssertTrue(selected("projects"))
    idle(0.6)
    XCTAssertTrue(projectsHeading.exists)
    tab("home").tap()
    moved("projects>home slide")
    wait("the Home draft after the taps") { self.fieldText == "Home draft" }

    // F69: turning the phone keeps the phone's screens, the bar and the draft.
    tab("thread").tap()
    moved("home>thread slide")
    XCUIDevice.shared.orientation = .landscapeLeft
    idle(2)
    shot("nav-thread-landscape")
    XCTAssertTrue(tab("thread").exists, "the bar stays in landscape")
    XCTAssertTrue(selected("thread"))
    // Opened from Home by its tab, so Back goes Home.
    XCTAssertTrue(back("Home").exists, "the phone's thread, not the Mac layout")
    XCTAssertFalse(app.webViews.buttons["Toggle sidebar"].exists)
    XCTAssertEqual(fieldText, "Thread draft")
    print("NAV-PROOF landscape frame=\(app.frame.size) \(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'CalmWeb'")).firstMatch.label)")
    XCUIDevice.shared.orientation = .portrait
    idle(2)
    XCTAssertTrue(back("Home").exists)
    XCTAssertEqual(fieldText, "Thread draft")
    clearField()
    putKeyboardAway()

    // A notification's link (the same handler) opens its thread; Back from it goes Home.
    tab("home").tap()
    moved("thread>home slide")
    let other = try XCTUnwrap(threads["Tap tempo"])
    app.open(try XCTUnwrap(URL(string: "lukahub://thread/\(other)")))
    moved("home>thread slide")
    XCTAssertTrue(back("Home").waitForExistence(timeout: 5))
    back("Home").tap()
    moved("thread>home slide")
    wait("the Home draft after the link") { self.fieldText == "Home draft" }
    clearField()
    putKeyboardAway()

    // F52 and S21: the gear opens Settings, named Settings, with signing under Details.
    gear.tap()
    let settings = app.navigationBars["Settings"]
    XCTAssertTrue(settings.waitForExistence(timeout: 5))
    XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Signing expires'")).firstMatch.exists,
                   "signing waits under Details")
    shot("nav-settings")
    let details = app.buttons["Details"].firstMatch
    for _ in 0..<8 where !details.isHittable { app.swipeUp() }
    details.tap()
    let signing = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Signing expires'")).firstMatch
    // At the largest text sizes the rows below Details load only once scrolled to.
    for _ in 0..<4 where !signing.waitForExistence(timeout: 1) { app.swipeUp() }
    XCTAssertTrue(signing.exists)
    shot("nav-settings-details")
    app.buttons["Close"].tap()
    wait("Settings to close") { !settings.exists }
  }

  /// The older bridge: with the bar off (`webNav`, as an app without it), the page keeps its own
  /// Projects button, the Projects sheet and Back. Nothing of the bar is drawn.
  func testOlderBridgeKeepsThePagesOwnNavigation() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CALM"] != "idle", "Use --calm idle")
    launch(["-calmUi", "YES", "-webNav", "YES"])
    let projects = app.webViews.buttons["Open projects and threads"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20))
    XCTAssertFalse(tab("home").exists, "no bar without the page's reports")
    XCTAssertFalse(app.webViews.buttons["Settings"].exists, "the gear comes with the bar")
    projects.tap()
    let probe = app.staticTexts["sheet-probe"]
    wait("the Projects sheet") { probe.exists && probe.label.hasPrefix("sheet=projects ") }
    shot("nav-older-bridge-projects")
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS 'Claude'", "Practice streaks on the home screen")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 6))
    let frame = row.frame
    app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: frame.midX, dy: frame.midY)).tap()
    let back = app.webViews.buttons["Back"]
    wait("the thread with the page's own Back") { back.exists && !probe.exists }
    XCTAssertFalse(tab("thread").exists)
    back.tap()
    wait("Home again") { projects.exists }
  }
}
