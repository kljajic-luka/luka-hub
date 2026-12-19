import XCTest

/// iPhone audit session 15 (ADR 0073 F64 A, M08; ADR 0075 F30; S22): losing the Mac with real
/// touches. Run with `node ops/qa/iphone-sim.mjs --hub-loss`: a throwaway hub behind a counting
/// proxy that the test pauses (kill -STOP on the hub's own process) and refuses through
/// `QA_CONTROL_URL`. Every test checks that nothing was sent on its own.
final class HubLossUITests: HubUITestCase {
  private var controlURL: String { ProcessInfo.processInfo.environment["QA_CONTROL_URL"] ?? "" }
  private func idle(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

  /// One call to the harness: pause, resume, refuse, open or counts.
  @discardableResult
  private func control(_ action: String) -> [String: Any] {
    guard let url = URL(string: "\(controlURL)/\(action)") else { return [:] }
    var out: [String: Any] = [:]
    let done = expectation(description: action)
    URLSession.shared.dataTask(with: url) { data, _, _ in
      if let data, let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { out = json }
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: 10)
    return out
  }

  private var chatPosts: Int { control("counts")["chatPosts"] as? Int ?? -1 }
  /// `--old-page`: the page is a build from before session 15, with no reach setter.
  private var oldPage: Bool { ProcessInfo.processInfo.environment["QA_OLD_PAGE"] == "1" }

  /// The bar's one line, as VoiceOver reads it in the page.
  private var lostLine: XCUIElement {
    app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Mac unreachable", "Offline ·")).firstMatch
  }

  private func openSample(_ title: String) throws {
    try XCTSkipUnless(!controlURL.isEmpty, "Use --hub-loss")
    control("open")
    control("resume")
    launch(calmChoice: false)
    let projects = app.buttons["nav-projects"]
    XCTAssertTrue(projects.waitForExistence(timeout: 20), "the app's bar never appeared")
    projects.tap()
    let row = app.webViews.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    if !row.waitForExistence(timeout: 10) {
      shot("failure-loss-open")
      return XCTFail("no row for \(title) on Projects")
    }
    row.tap()
    XCTAssertTrue(field.waitForExistence(timeout: 20), "the thread's message bar never appeared")
    clearField()
  }

  /// F64, typing: the Mac freezes while a draft is written. One line within seconds, the send key
  /// keeps the words and sends nothing, and the line leaves once the Mac answers again.
  func test01_typingWhileTheMacFreezes() throws {
    try XCTSkipIf(oldPage, "An older page has no line of its own")
    try openSample("Onboarding copy for the first lesson")
    // F30: the title stands alone; usage never sits beside it.
    let title = app.descendants(matching: .any).matching(NSPredicate(format: "label ENDSWITH %@", "Thread menu")).firstMatch
    if !title.waitForExistence(timeout: 5) { print(app.debugDescription) }
    XCTAssertTrue(title.exists, "no thread title")
    XCTAssertFalse(title.label.localizedCaseInsensitiveContains("usage"), "the title carries usage: \(title.label)")
    let words = "Plan the streak copy for week two"
    field.tap()
    field.typeText(words)
    let before = chatPosts
    let t0 = Date()
    control("pause")
    XCTAssertTrue(lostLine.waitForExistence(timeout: 15), "no line said the Mac is unreachable")
    print("LOSS-PROOF typing line after \(String(format: "%.1f", Date().timeIntervalSince(t0))) s: \(lostLine.label)")
    XCTAssertTrue(lostLine.label.contains("Draft kept here"), lostLine.label)
    XCTAssertFalse(pageText("Couldn’t check Claude").exists, "Claude was blamed for a silent Mac")
    shot("loss-typing-lost")
    // The keyboard's send key: the words stay, nothing leaves, and the line shows the check.
    send.tap()
    idle(1)
    XCTAssertEqual(fieldText, words, "the draft went with the send key")
    shot("loss-typing-send-held")
    control("resume")
    wait("the line to leave", timeout: 20) { !self.lostLine.exists }
    idle(4)
    XCTAssertEqual(fieldText, words, "the draft changed after the return")
    XCTAssertEqual(chatPosts, before, "a send left on its own")
    shot("loss-typing-back")
  }

  /// F64, a send while the hub refuses (stopped): the words come back, no raw network text and no
  /// failed run; on return nothing is sent until Luka sends, and then once.
  func test02_sendWhileTheMacIsGone() throws {
    try XCTSkipIf(oldPage, "An older page has no line of its own")
    try openSample("Practice streaks on the home screen")
    let words = "Sent while the Mac is gone"
    field.tap()
    field.typeText(words)
    let before = chatPosts
    control("refuse")
    send.tap()
    XCTAssertTrue(lostLine.waitForExistence(timeout: 10), "no line said the Mac is unreachable")
    idle(1.5)
    shot("loss-refused-lost")
    XCTAssertEqual(fieldText, words, "the draft did not come back")
    for raw in ["Load failed", "Failed to fetch", "Bad Gateway", "The run failed", "hit a snag", "Failed · Run stopped"] {
      XCTAssertFalse(pageText(raw).exists, "the page shows \(raw)")
    }
    control("open")
    wait("the line to leave", timeout: 25) { !self.lostLine.exists }
    idle(6)
    XCTAssertEqual(chatPosts, before, "a send left on its own after the return")
    XCTAssertEqual(fieldText, words, "the draft changed after the return")
    shot("loss-refused-back")
    send.tap()
    wait("the one send", timeout: 15) { self.chatPosts == before + 1 }
    idle(2)
    XCTAssertEqual(chatPosts, before + 1, "the manual send went more than once")
    app.buttons["Stop generation"].tapIfExists()
  }

  /// F64 with the app away: a wake check that finds no hub keeps the page, its draft and place,
  /// and the page says it in one line; the full unreachable screen is only for a page that is gone.
  func test03_wakeCheckKeepsThePage() throws {
    try openSample("Onboarding copy for the first lesson")
    let words = "Kept across a wake"
    field.tap()
    field.typeText(words)
    idle(1)
    XCUIDevice.shared.press(.home)
    control("refuse")
    idle(7)
    app.activate()
    if oldPage {
      // The older bridge: a page without the setter still gets the app's own screen, in our words.
      XCTAssertTrue(app.staticTexts["Can't reach the hub"].waitForExistence(timeout: 15), "the older page got no unreachable screen")
      shot("loss-wake-old-page")
      XCTAssertEqual(app.staticTexts["offline-reason"].label, "Your Mac isn't answering.")
      control("open")
      app.buttons["Try again"].tap()
      XCTAssertTrue(field.waitForExistence(timeout: 30), "the page did not come back after Try again")
      return
    }
    XCTAssertTrue(lostLine.waitForExistence(timeout: 15), "no line said the Mac is unreachable after the wake")
    XCTAssertFalse(app.staticTexts["Can't reach the hub"].exists, "the full screen replaced the page")
    shot("loss-wake-lost")
    XCTAssertEqual(fieldText, words, "the draft went across the wake")
    control("open")
    wait("the line to leave", timeout: 25) { !self.lostLine.exists }
    shot("loss-wake-back")
  }

  /// F64 in landscape: the line and the draft survive a turn of the phone while the Mac is gone.
  func test05_landscapeKeepsTheLineAndTheDraft() throws {
    try XCTSkipIf(oldPage, "An older page has no line of its own")
    try openSample("Onboarding copy for the first lesson")
    let words = "Turned while the Mac is away"
    field.tap()
    field.typeText(words)
    control("refuse")
    XCTAssertTrue(lostLine.waitForExistence(timeout: 15), "no line said the Mac is unreachable")
    XCUIDevice.shared.orientation = .landscapeLeft
    idle(1.5)
    XCTAssertTrue(lostLine.exists, "the line left with the turn")
    XCTAssertEqual(fieldText, words, "the draft went with the turn")
    shot("loss-landscape")
    XCUIDevice.shared.orientation = .portrait
    idle(1)
    control("open")
    wait("the line to leave", timeout: 25) { !self.lostLine.exists }
    XCTAssertEqual(fieldText, words)
  }

  /// S22: an app that cannot load the hub at all says one sentence of ours, never the system's.
  func test04_unreachableScreenSaysOneSentence() throws {
    try XCTSkipUnless(!controlURL.isEmpty, "Use --hub-loss")
    app = XCUIApplication()
    // A loopback port nothing listens on (port 9 is one WebKit refuses by itself).
    app.launchArguments = ["-hubURL", "http://127.0.0.1:59999", "-calmUi", "YES"]
    app.launch()
    XCTAssertTrue(app.staticTexts["Can't reach the hub"].waitForExistence(timeout: 30), "no unreachable screen")
    print("LOSS-PROOF offline: \(app.staticTexts.allElementsBoundByIndex.map(\.label))")
    shot("loss-offline-screen")
    let reason = app.staticTexts["offline-reason"]
    XCTAssertTrue(reason.exists)
    XCTAssertEqual(reason.label, "Your Mac isn't answering.")
    XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Could not connect to the server")).firstMatch.exists,
                   "the system's sentence is still shown")
    XCTAssertTrue(app.buttons["Try again"].isHittable)
    XCTAssertGreaterThanOrEqual(app.buttons["Try again"].frame.height, 44)
  }
}

private extension XCUIElement {
  func tapIfExists() { if exists { tap() } }
}
