import XCTest

/// iPhone audit session 12 (ADR 0073 F02, F03, F05, F07; ADR 0075 F22, F36, F37, F38): the wait,
/// the queue and the finish of a replayed Antigravity turn on the Calm path, with real touches.
/// Run with `node ops/qa/iphone-sim.mjs --finish`: a read, an edit, the tests, then words.
final class WaitingUITests: HubUITestCase {
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
  private var sheetProbe: XCUIElement { app.staticTexts["sheet-probe"] }
  private var screen: CGRect { app.windows.firstMatch.frame }
  private func page(_ label: String, prefix: Bool = false) -> XCUIElement {
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: prefix ? "label BEGINSWITH %@" : "label == %@", label)).firstMatch
  }

  /// Every label in the page with where it is, read in one snapshot: a status that changes
  /// between two queries cannot fail the read.
  private func labels() -> [(label: String, frame: CGRect)] {
    // The whole app: its first web view is the sheet's warm window, not the page.
    guard let tree = try? app.snapshot() else { return [] }
    var out: [(String, CGRect)] = []
    func visit(_ node: XCUIElementSnapshot, web: Bool) {
      let web = web || node.elementType == .webView
      if web, !node.label.isEmpty { out.append((node.label, node.frame)) }
      for child in node.children { visit(child, web: web) }
    }
    visit(tree, web: false)
    return out
  }

  /// A fresh install is Calm. Projects is a screen in the app's bar (ADR 0073 NavA).
  private func openSample() throws {
    try XCTSkipUnless(ProcessInfo.processInfo.environment["QA_FINISH"] == "1", "Use --finish")
    launch(calmChoice: false)
    let projects = app.buttons["nav-projects"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20), "the app's bar never appeared")
    projects.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Practice streaks on the home screen")).firstMatch
    if !row.waitForExistence(timeout: 10) {
      shot("failure-waiting-open")
      print(app.debugDescription)
      return XCTFail("no row for the sample thread on Projects")
    }
    row.tap()
    XCTAssertTrue(field.waitForExistence(timeout: 20), "the thread's message bar never appeared")
    // An earlier test's run and its Done leave first: every test starts from a thread at rest.
    wait("the thread to be at rest", timeout: 90) { !self.running }
    idle(8)
  }

  private func say(_ text: String) {
    field.tap()
    field.typeText(text + "\n")
  }

  private var running: Bool { send.label == "Stop generation" }

  /// F02, F03, F05, F07, F38, S08, S25: one run from the send to the footer.
  func test01_waitEditAndFinishKeepTheirPlace() throws {
    try openSample()
    say("Count streak days in the device's time zone")
    wait("the run to start", timeout: 20) { self.running }
    // Every status of the run, as VoiceOver's tree has it, with where it sits.
    var seen: [String] = []
    var edges: [String: CGRect] = [:]
    var n = 0
    var ended: Date?
    let end = Date().addingTimeInterval(60)
    while Date() < end {
      let found = labels()
      for label in ["Starting Antigravity…", "Reading src/streak.ts", "Editing src/streak.ts", "Running npm test", "Writing reply", "Working", "Done"] {
        guard let hit = found.first(where: { label == "Done" ? $0.label.hasPrefix("Done") && $0.frame.minY > screen.height * 0.6 : $0.label == label }), !seen.contains(label) else { continue }
        seen.append(label)
        edges[label] = hit.frame
      }
      shot(String(format: "waiting-run-%02d", n))
      n += 1
      // Done comes a moment after Stop gives way: look for it for five more seconds.
      if seen.contains("Done") { break }
      if !running {
        ended = ended ?? Date()
        if Date().timeIntervalSince(ended!) > 5 { break }
      }
    }
    idle(0.8)
    shot("waiting-finished")
    print("WAIT-PROOF statuses=\(seen) frames=\(n)")
    XCTAssertTrue(seen.contains("Editing src/streak.ts") || seen.contains("Running npm test"), "no true step was shown: \(seen)")
    // F07: both edges of the Done label are on the screen.
    if let done = edges["Done"] {
      print("WAIT-PROOF done-label x=\(Int(done.minX))...\(Int(done.maxX)) of \(Int(screen.width))")
      XCTAssertGreaterThanOrEqual(done.minX, 8)
      XCTAssertLessThanOrEqual(done.maxX, screen.width - 8)
      XCTAssertGreaterThanOrEqual(done.width, 40, "the Done label is squeezed to \(Int(done.width)) pt")
    } else {
      XCTFail("Done never showed: \(seen)")
    }
    // S25 and the footer: the model's own casing, in the reply's last line.
    let footer = page("Gemini 4 Hydrogen", prefix: true)
    XCTAssertTrue(footer.waitForExistence(timeout: 5), "the footer does not name the model")
    print("WAIT-PROOF footer y=\(Int(footer.frame.minY)) \(footer.label)")
  }

  /// S09, F38: a follow-up queued during the run is one compact row with three named actions.
  func test02_queueRowNamesEditRemoveAndStop() throws {
    try openSample()
    say("Add a retry to the sync")
    wait("the run to start", timeout: 20) { self.running }
    say("Also log each retry with its attempt number and the delay before it")
    let edit = app.webViews.buttons["Edit queued message"].firstMatch
    XCTAssertTrue(edit.waitForExistence(timeout: 10), "the follow-up was not queued")
    let remove = app.webViews.buttons["Remove queued message"].firstMatch
    let stop = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Stop & send")).firstMatch
    XCTAssertTrue(remove.exists && stop.exists)
    idle(0.6)
    shot("waiting-queue-row")
    print("WAIT-PROOF queue edit=\(edit.frame) remove=\(remove.frame) stop=\(stop.frame)")
    XCTAssertGreaterThanOrEqual(stop.frame.minX - remove.frame.maxX, 44, "Stop & send does not stand apart")
    stop.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("the queued follow-up to go out", timeout: 20) { !edit.exists }
    idle(0.5)
    shot("waiting-queue-stopped")
    wait("the second run to end", timeout: 60) { !self.running }
  }

  /// F36 (session 05's one presenter): What's happening is the app's sheet, at half height; a
  /// touch outside closes it. F22: at rest a tap on Soot opens nothing.
  func test03_whatsHappeningIsTheNativeSheet() throws {
    try openSample()
    let soot = app.webViews.buttons["What's happening"].firstMatch
    say("Count streak days in the device's time zone")
    wait("the run to start", timeout: 20) { self.running }
    XCTAssertTrue(soot.waitForExistence(timeout: 10), "Soot offers What's happening during a run")
    soot.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    wait("What's happening in the app's sheet") { self.sheetProbe.exists && self.sheetProbe.label.hasPrefix("sheet=happening detent=medium paint=") }
    idle(0.6)
    shot("waiting-happening-sheet")
    print("WAIT-PROOF \(sheetProbe.label)")
    XCTAssertEqual(app.staticTexts.matching(identifier: "sheet-probe").count, 1)
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    wait("the sheet to go") { !self.sheetProbe.exists }
    wait("the run to end", timeout: 60) { !self.running }
    idle(8)
    shot("waiting-rest")
    XCTAssertFalse(soot.exists, "at rest Soot offers no sheet")
  }

  /// F36: the Auto-runs card is the same sheet, at half height for a look at the jobs.
  func test04_autoRunsIsTheNativeSheet() throws {
    try openSample()
    app.open(try XCTUnwrap(URL(string: "lukahub://auto-runs")))
    wait("Auto-runs in the app's sheet") { self.sheetProbe.exists && self.sheetProbe.label.hasPrefix("sheet=auto-runs detent=medium paint=") }
    idle(0.6)
    shot("waiting-auto-runs-sheet")
    print("WAIT-PROOF \(sheetProbe.label)")
    XCTAssertEqual(app.staticTexts.matching(identifier: "sheet-probe").count, 1)
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
    wait("the sheet to go") { !self.sheetProbe.exists }
  }
}
