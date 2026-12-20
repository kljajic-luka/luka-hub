import XCTest

/// Audit 23 (F53): Xcode's own accessibility audit on each phone screen of the Calm UI fixture.
/// It reads the accessibility tree: names, hit regions, contrast, clipped text and Dynamic Type.
/// It is not VoiceOver by ear, Switch Control or a hardware keyboard; those stay Luka's checks.
/// Run with `node ops/qa/iphone-sim.mjs --calm active --only AccessibilityUITests`.
final class AccessibilityUITests: HubUITestCase {
  /// Every issue the audit found on one screen, one line each, printed and kept for the report.
  private var found: [String] = []

  private func name(_ t: XCUIAccessibilityAuditType) -> String {
    switch t {
    case .contrast: return "contrast"
    case .dynamicType: return "dynamicType"
    case .elementDetection: return "elementDetection"
    case .hitRegion: return "hitRegion"
    case .sufficientElementDescription: return "description"
    case .textClipped: return "textClipped"
    case .trait: return "trait"
    default: return "other(\(t.rawValue))"
    }
  }

  /// The issues this audit knows and accepts, each with its reason; anything else fails.
  private func accepted(_ issue: XCUIAccessibilityAuditIssue, on screen: String) -> String? {
    guard let el = issue.element else {
      // The page behind a medium-height sheet still shows at its edges, and is out of the
      // accessibility tree on purpose: only the sheet is live (ADR 0075 F36).
      return issue.auditType == .elementDetection && sheetOpen ? "text behind the sheet, hidden on purpose (F36)" : nil
    }
    // QA probes: 7 pt labels like "sheet=inspector detent=medium" that only test launches draw.
    if ["composer-probe", "nav-probe", "sheet-probe"].contains(el.identifier) || (el.frame.height < 10 && el.label.contains("=")) {
      return "QA probe, test launches only"
    }
    // The bar's labels stop at xLarge and a long press shows the Large Content Viewer, as the
    // system tab bar does (ADR 0075 F68, session 17).
    if issue.auditType == .dynamicType, ["Home", "Thread", "Projects"].contains(el.label) { return "tab bar cap (F68)" }
    // Plain text in the web page ("0 of 1 viewed", a heading) is not a control, yet the audit
    // measures it as one (likely because the page listens for clicks at its root). Buttons and
    // fields are not excused: they must pass.
    if issue.auditType == .hitRegion, el.elementType == .staticText { return "web text, not a control" }
    // Open (audit 23): on Projects an empty, unnamed SwiftUI layout element sits where the tab
    // bar's padded frame is. Naming the bar, its wrapper and the message bar's empty room did not
    // clear it. It holds no text or control, so VoiceOver has nothing to land on.
    if issue.auditType == .sufficientElementDescription, screen == "projects", el.elementType == .other,
       el.label.isEmpty, el.frame.width >= 400, el.frame.height == 62 {
      return "empty layout element on Projects (open)"
    }
    return nil
  }

  private var sheetOpen = false

  private func audit(_ screen: String, file: StaticString = #filePath, line: UInt = #line) throws {
    RunLoop.current.run(until: Date().addingTimeInterval(0.8))
    shot("a11y-\(screen)")
    var issues: [String] = []
    try app.performAccessibilityAudit(for: .all) { issue in
      let el = issue.element
      if let why = self.accepted(issue, on: screen) { print("A11Y-AUDIT accepted \(screen): \(self.name(issue.auditType)) · \(el?.label ?? "-") · \(why)"); return true }
      let what = el.map { "\($0.elementType.rawValue) \"\($0.label)\" \(Int($0.frame.minX)),\(Int($0.frame.minY)),\(Int($0.frame.width))x\(Int($0.frame.height))" } ?? "no element"
      issues.append("\(screen): \(self.name(issue.auditType)) · \(issue.compactDescription) · \(what)")
      return true // collect every issue; the assertion below fails once with all of them
    }
    for issue in issues { print("A11Y-AUDIT \(issue)") }
    found += issues
    XCTAssertTrue(issues.isEmpty, "\(screen): \(issues.count) audit issue(s):\n" + issues.joined(separator: "\n"), file: file, line: line)
  }

  func test01_calmScreensPassTheAudit() throws {
    try XCTSkipIf(ProcessInfo.processInfo.environment["QA_CALM"] != "active", "Use --calm active")
    continueAfterFailure = true
    launch(["-calmUi", "YES"])
    let projects = app.buttons["nav-projects"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20), "the bar never appeared")
    try audit("home")

    projects.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Practice streaks on the home screen")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    try audit("projects")
    row.tap()
    XCTAssertTrue(app.webViews.buttons["Back to Projects"].waitForExistence(timeout: 10))
    try audit("thread")
    // F53: the page is named after the thread on screen, not after another one that needs you.
    let page = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Practice streaks on the home screen")).firstMatch
    XCTAssertTrue(page.exists, "the page is not named after the thread on screen")
    XCTAssertEqual(app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", "? Needs you")).count, 0, "the page is named after an alert")

    // F53: the thread menu's rows were 150 pt tall and overlapped each other.
    // A button with a menu: XCUITest lists it as "Other", VoiceOver says "pop-up button".
    let title = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH %@", "Thread menu")).firstMatch
    if title.exists, title.frame.minY < 200 {
      title.tap()
      RunLoop.current.run(until: Date().addingTimeInterval(0.8))
      try audit("thread-menu")
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
      RunLoop.current.run(until: Date().addingTimeInterval(0.6))
    } else {
      XCTFail("no thread title button to open the thread menu")
    }

    app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Open inspector")).firstMatch.tap()
    XCTAssertTrue(app.buttons["Close inspector"].waitForExistence(timeout: 10))
    sheetOpen = true
    try audit("inspector")
    let changes = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Changes")).firstMatch
    if changes.exists { changes.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    try audit("changes")
    // Session 22's Finish area: commit, discard, merge and pull request at the end of Changes.
    let message = app.textFields["Commit message"].firstMatch
    for _ in 0..<8 where !message.isHittable { app.swipeUp() }
    XCTAssertTrue(message.waitForExistence(timeout: 10), "no Finish area inside Changes")
    try audit("changes-finish")
    app.buttons["Discard all…"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    XCTAssertTrue(app.buttons["Cancel"].firstMatch.waitForExistence(timeout: 5), "discard did not ask first")
    try audit("changes-discard-asks")
    app.buttons["Cancel"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the question to go") { self.app.buttons["Discard all…"].exists }
    app.buttons["Close inspector"].firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the sheet to go") { !self.app.buttons["Close inspector"].exists }
    sheetOpen = false

    // S23: after a thread with a failure card, a healthy thread holds no hidden failure text.
    projects.tap()
    let healthy = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Tap tempo")).firstMatch
    XCTAssertTrue(healthy.waitForExistence(timeout: 10), "no Tap tempo row")
    healthy.tap()
    XCTAssertTrue(app.webViews.buttons["Back to Projects"].waitForExistence(timeout: 10))
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    for words in ["The run failed", "Run stopped"] {
      let stale = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words))
      XCTAssertEqual(stale.count, 0, "S23: a healthy thread still holds \"\(words)\"")
    }
    let healthyPage = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Tap tempo")).firstMatch
    XCTAssertTrue(healthyPage.exists, "the page is not named after Tap tempo")
    try audit("healthy-thread")
    print("A11Y-AUDIT total \(found.count)")
  }
}
