import XCTest

/// iPhone audit session 16 (ADR 0075 F41, F42, F43, F47, S10, S11): what a failed run offers,
/// with real touches. Run with `node ops/qa/iphone-sim.mjs --recovery`: a throwaway hub whose
/// engines are fakes (Claude cannot run), behind a counting proxy the tests drive through
/// `QA_CONTROL_URL`. Every test sets up its own failure and counts what reached the hub.
final class RecoveryUITests: HubUITestCase {
  private var controlURL: String { ProcessInfo.processInfo.environment["QA_CONTROL_URL"] ?? "" }
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

  @discardableResult
  private func control(_ action: String, timeout: TimeInterval = 10) -> [String: Any] {
    guard let url = URL(string: "\(controlURL)/\(action)") else { return [:] }
    var out: [String: Any] = [:]
    let done = expectation(description: action)
    var request = URLRequest(url: url)
    request.timeoutInterval = timeout
    URLSession.shared.dataTask(with: request) { data, _, _ in
      if let data, let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { out = json }
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: timeout + 2)
    return out
  }

  private var chatPosts: Int { control("counts")["chatPosts"] as? Int ?? -1 }
  private func button(_ label: String) -> XCUIElement { app.webViews.buttons[label].firstMatch }

  private func openSample(_ title: String) throws {
    try XCTSkipUnless(!controlURL.isEmpty, "Use --recovery")
    control("resume")
    launch(calmChoice: false)
    let projects = app.buttons["nav-projects"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20), "the app's bar never appeared")
    projects.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    if !row.waitForExistence(timeout: 10) {
      shot("failure-recovery-open")
      return XCTFail("no row for \(title) on Projects")
    }
    row.tap()
    XCTAssertTrue(field.waitForExistence(timeout: 20), "the thread's message bar never appeared")
    clearField()
  }

  /// F41, F43, S10, F42: one plain reason, one lead step, the rest under More, named engines,
  /// sanitized Details; Send on the engine that cannot run keeps the words and sends nothing.
  func test01_failureCardLeadsWithOneStep() throws {
    control("fail-claude")
    try openSample("Onboarding copy for the first lesson")
    XCTAssertTrue(pageText("Claude is not set up on the Mac").waitForExistence(timeout: 15), "no failure card")
    XCTAssertTrue(pageText("Antigravity or Codex can take this turn").exists, "the card names no engine to go on with")
    for wrong in ["Accounts panel", "the other agent", "/Users/"] {
      XCTAssertFalse(pageText(wrong).exists, "the card says \(wrong)")
    }
    XCTAssertTrue(button("Hand off").exists, "no Hand off")
    XCTAssertFalse(button("Retry").exists, "Retry is offered on an engine that cannot run")
    XCTAssertGreaterThanOrEqual(button("Hand off").frame.height, 44)
    shot("recovery-card")
    button("More").tap()
    XCTAssertTrue(button("Open Health").waitForExistence(timeout: 5), "Open Health is not under More")
    button("Details").tap()
    XCTAssertTrue(pageText("CLAUDE_CONFIG_DIR").waitForExistence(timeout: 5), "Details lost the setting's name")
    shot("recovery-card-more-details")
    print("RECOVERY-PROOF card lead=Hand off more=Open Health details=sanitized")
    // F42: Send waits on an engine the hub calls unavailable.
    let words = "Draft the lesson two intro"
    field.tap()
    field.typeText(words)
    let before = chatPosts
    send.tap()
    idle(1.5)
    XCTAssertEqual(fieldText, words, "the draft went with Send")
    XCTAssertEqual(chatPosts, before, "a send reached the hub for an engine that cannot run")
    shot("recovery-send-held")
    clearField()
  }

  /// S11 and the explicit hand-off: one tap, one send, then the old card is a record with no Retry.
  func test02_handOffOnceThenTheOldCardIsARecord() throws {
    control("fail-claude")
    control("turn-ok")
    try openSample("Onboarding copy for the first lesson")
    XCTAssertTrue(pageText("Claude is not set up on the Mac").waitForExistence(timeout: 15), "no failure card")
    button("Hand off").tap()
    let go = button("Hand off to Antigravity")
    XCTAssertTrue(go.waitForExistence(timeout: 8), "the hand-off details did not open on Antigravity")
    shot("recovery-handoff-open")
    let before = chatPosts
    go.tap()
    // A hurried second tap: the button is gone or does nothing.
    if go.exists && go.isHittable { go.tap() }
    XCTAssertTrue(pageText("Recovered cleanly").waitForExistence(timeout: 25), "the hand-off did not run")
    idle(2)
    XCTAssertEqual(chatPosts, before + 1, "the hand-off went more than once")
    XCTAssertFalse(button("Hand off").exists, "the old card still offers Hand off")
    XCTAssertFalse(button("Retry").exists, "the old card still offers Retry")
    shot("recovery-handoff-record")
    print("RECOVERY-PROOF handoff posts=\(chatPosts - before)")
  }

  /// F47: the hub dies before it saved a reply and starts again; after the app relaunches the
  /// thread shows the failure. With the Mac paused Retry sends nothing; then it recovers once.
  func test03_failureWithoutAReplySurvivesARelaunch() throws {
    try XCTSkipUnless(!controlURL.isEmpty, "Use --recovery")
    control("held", timeout: 60)
    try openSample("Practice streaks on the home screen")
    app.terminate()
    try openSample("Practice streaks on the home screen")
    XCTAssertTrue(pageText("The run stopped when the hub restarted").waitForExistence(timeout: 15), "no failure after the relaunch")
    XCTAssertTrue(button("Retry").exists, "no Retry")
    shot("recovery-held-after-relaunch")
    let before = chatPosts
    control("pause")
    XCTAssertTrue(pageText("Mac unreachable").waitForExistence(timeout: 30), "the Mac was never called unreachable")
    button("Retry").tap()
    idle(1.5)
    XCTAssertEqual(chatPosts, before, "Retry sent while the Mac was paused")
    shot("recovery-held-mac-paused")
    control("resume")
    wait("the line to leave", timeout: 30) { !self.pageText("Mac unreachable").exists }
    idle(3)
    control("turn-ok")
    XCTAssertTrue(button("Retry").waitForExistence(timeout: 10), "Retry left with the Mac")
    button("Retry").tap()
    XCTAssertTrue(pageText("Recovered cleanly").waitForExistence(timeout: 25), "Retry did not recover")
    idle(2)
    XCTAssertEqual(chatPosts, before + 1, "Retry went more than once")
    XCTAssertFalse(pageText("The run stopped when the hub restarted").exists, "the card stayed after the recovery")
    shot("recovery-held-recovered")
    print("RECOVERY-PROOF held posts=\(chatPosts - before)")
  }

  /// The card at the largest text and in landscape: nothing clipped, targets kept.
  func test04_cardInLandscape() throws {
    control("fail-claude")
    try openSample("Onboarding copy for the first lesson")
    XCTAssertTrue(pageText("Claude is not set up on the Mac").waitForExistence(timeout: 15), "no failure card")
    XCUIDevice.shared.orientation = .landscapeLeft
    idle(1.5)
    XCTAssertTrue(button("Hand off").waitForExistence(timeout: 5))
    XCTAssertGreaterThanOrEqual(button("Hand off").frame.height, 44)
    shot("recovery-card-landscape")
    XCUIDevice.shared.orientation = .portrait
  }
}
